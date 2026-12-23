//! TCP connections to a port on a USB-connected iPhone or iPad through Apple's usbmuxd, and a
//! loopback forward built on them. usbmuxd ships with macOS, with Apple Devices or iTunes on
//! Windows, and as `usbmuxd` on Linux. This is how the host reaches WebDriverAgent on a device:
//! the forward listens on 127.0.0.1 only, and devices connected over the network are not used.

use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use crate::error::{Error, Result};
use crate::plist::Plist;
use crate::problem::Problem;
use crate::same_udid;

/// usbmuxd's plist protocol: version 1, message type 8.
const VERSION: u32 = 1;
const PLIST_MESSAGE: u32 = 8;
/// No usbmuxd reply is this large; a bigger length is a broken stream.
const MAX_MESSAGE: u32 = 4 << 20;

/// How long usbmuxd may take to answer a request; what a device sends afterwards may take any time.
const ANSWER_WAIT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UsbmuxConnection {
    Usb,
    Network,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UsbmuxDevice {
    /// usbmuxd's number for the device; it changes when the device is plugged in again.
    pub device_id: i64,
    pub udid: String,
    pub connection: UsbmuxConnection,
}

#[derive(Debug, Clone)]
enum Address {
    /// Windows' usbmuxd, and the tests' fake one.
    #[cfg(any(not(unix), test))]
    Tcp(std::net::SocketAddr),
    #[cfg(unix)]
    Unix(std::path::PathBuf),
}

/// Where usbmuxd listens.
#[derive(Debug, Clone)]
pub struct Usbmux {
    address: Address,
}

enum Stream {
    Tcp(TcpStream),
    #[cfg(unix)]
    Unix(std::os::unix::net::UnixStream),
}

impl Stream {
    fn try_clone(&self) -> io::Result<Stream> {
        Ok(match self {
            Self::Tcp(s) => Self::Tcp(s.try_clone()?),
            #[cfg(unix)]
            Self::Unix(s) => Self::Unix(s.try_clone()?),
        })
    }

    fn set_read_timeout(&self, wait: Option<Duration>) -> io::Result<()> {
        match self {
            Self::Tcp(s) => s.set_read_timeout(wait),
            #[cfg(unix)]
            Self::Unix(s) => s.set_read_timeout(wait),
        }
    }

    fn shutdown_write(&self) {
        let _ = match self {
            Self::Tcp(s) => s.shutdown(Shutdown::Write),
            #[cfg(unix)]
            Self::Unix(s) => s.shutdown(Shutdown::Write),
        };
    }
}

impl Read for Stream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Self::Tcp(s) => s.read(buf),
            #[cfg(unix)]
            Self::Unix(s) => s.read(buf),
        }
    }
}

impl Write for Stream {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self {
            Self::Tcp(s) => s.write(buf),
            #[cfg(unix)]
            Self::Unix(s) => s.write(buf),
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        match self {
            Self::Tcp(s) => s.flush(),
            #[cfg(unix)]
            Self::Unix(s) => s.flush(),
        }
    }
}

impl Usbmux {
    /// The system's usbmuxd.
    pub fn system() -> Self {
        #[cfg(unix)]
        let address = Address::Unix("/var/run/usbmuxd".into());
        #[cfg(not(unix))]
        let address = Address::Tcp(std::net::SocketAddr::from(([127, 0, 0, 1], 27015)));
        Self { address }
    }

    fn open(&self) -> Result<Stream> {
        let stream = match &self.address {
            #[cfg(any(not(unix), test))]
            Address::Tcp(a) => TcpStream::connect(a).map(Stream::Tcp),
            #[cfg(unix)]
            Address::Unix(p) => std::os::unix::net::UnixStream::connect(p).map(Stream::Unix),
        };
        let stream = stream.map_err(|_| Error::Problem(Problem::NoUsbmuxd))?;
        stream.set_read_timeout(Some(ANSWER_WAIT))?;
        Ok(stream)
    }

    pub fn devices(&self) -> Result<Vec<UsbmuxDevice>> {
        let mut s = self.open()?;
        send(&mut s, &request("ListDevices", vec![]))?;
        let reply = receive(&mut s)?;
        let list = reply.get("DeviceList").and_then(Plist::as_array).ok_or_else(|| Error::Protocol("usbmuxd reply without DeviceList".into()))?;
        Ok(list
            .iter()
            .filter_map(|d| {
                let props = d.get("Properties")?;
                Some(UsbmuxDevice {
                    device_id: d.get("DeviceID").or_else(|| props.get("DeviceID"))?.as_int()?,
                    udid: props.get("SerialNumber")?.as_str()?.to_string(),
                    connection: match props.get("ConnectionType")?.as_str()? {
                        "USB" => UsbmuxConnection::Usb,
                        _ => UsbmuxConnection::Network,
                    },
                })
            })
            .collect())
    }

    /// The USB device `udid`; a device seen only over the network is not used.
    fn usb_device(&self, udid: &str) -> Result<UsbmuxDevice> {
        let found: Vec<UsbmuxDevice> = self.devices()?.into_iter().filter(|d| same_udid(&d.udid, udid)).collect();
        match found.iter().find(|d| d.connection == UsbmuxConnection::Usb) {
            Some(d) => Ok(d.clone()),
            None if found.is_empty() => Err(Error::Transport("the device is not connected".into())),
            None => Err(Error::Unsupported("the device is connected over the network only; connect it by USB".into())),
        }
    }

    /// A connection to `port` on the USB device `udid`.
    fn connect(&self, udid: &str, port: u16) -> Result<Stream> {
        let device = self.usb_device(udid)?;
        let mut s = self.open()?;
        send(&mut s, &request("Connect", vec![("DeviceID".into(), Plist::Integer(device.device_id)), ("PortNumber".into(), Plist::Integer(i64::from(port.swap_bytes())))]))?;
        let reply = receive(&mut s)?;
        match reply.get("Number").and_then(Plist::as_int) {
            Some(0) => {
                s.set_read_timeout(None)?;
                Ok(s)
            }
            Some(3) => Err(Error::Transport(format!("nothing listens on port {port} on the device"))),
            Some(2) => Err(Error::Transport("the device went away".into())),
            other => Err(Error::Protocol(format!("usbmuxd Connect answered {other:?}"))),
        }
    }
}

fn request(kind: &str, mut fields: Vec<(String, Plist)>) -> Plist {
    fields.insert(0, ("MessageType".into(), Plist::String(kind.into())));
    fields.push(("ClientVersionString".into(), Plist::String("deskway".into())));
    fields.push(("ProgName".into(), Plist::String("deskway".into())));
    Plist::Dict(fields)
}

fn send(s: &mut impl Write, message: &Plist) -> Result<()> {
    let body = message.to_xml().into_bytes();
    let mut packet = Vec::with_capacity(16 + body.len());
    for n in [16 + body.len() as u32, VERSION, PLIST_MESSAGE, 1] {
        packet.extend_from_slice(&n.to_le_bytes());
    }
    packet.extend_from_slice(&body);
    s.write_all(&packet).map_err(|e| Error::Transport(format!("usbmuxd: {e}")))
}

fn receive(s: &mut impl Read) -> Result<Plist> {
    let mut header = [0u8; 16];
    s.read_exact(&mut header).map_err(|e| Error::Transport(format!("usbmuxd: {e}")))?;
    let length = u32::from_le_bytes(header[..4].try_into().unwrap());
    if !(16..=MAX_MESSAGE).contains(&length) {
        return Err(Error::Protocol(format!("usbmuxd message of {length} bytes")));
    }
    let mut body = vec![0u8; length as usize - 16];
    s.read_exact(&mut body).map_err(|e| Error::Transport(format!("usbmuxd: {e}")))?;
    Plist::parse(&String::from_utf8_lossy(&body))
}

/// A loopback port that leads to a port on a USB device: every connection to
/// `127.0.0.1:local_port` is joined to a new usbmuxd connection. It stops when dropped.
pub struct Forward {
    port: u16,
    stop: Arc<AtomicBool>,
}

impl Forward {
    /// Forwards `127.0.0.1:local_port` (0 picks a free port) to `device_port` on the USB device
    /// `udid`. Fails at once if the device is not connected by USB.
    pub fn start(usbmux: Usbmux, udid: &str, device_port: u16, local_port: u16) -> Result<Self> {
        usbmux.usb_device(udid)?;
        let listener = TcpListener::bind(("127.0.0.1", local_port))?;
        let port = listener.local_addr()?.port();
        let stop = Arc::new(AtomicBool::new(false));
        let s = stop.clone();
        let udid = udid.to_string();
        thread::spawn(move || {
            for conn in listener.incoming() {
                if s.load(Ordering::Relaxed) {
                    return;
                }
                let Ok(conn) = conn else { continue };
                let (usbmux, udid) = (usbmux.clone(), udid.clone());
                thread::spawn(move || {
                    // A device that went away refuses the connection; the client sees it close.
                    if let Ok(device) = usbmux.connect(&udid, device_port) {
                        join(conn, device);
                    }
                });
            }
        });
        Ok(Self { port, stop })
    }

    pub fn local_port(&self) -> u16 {
        self.port
    }

    /// `http://127.0.0.1:<local port>`
    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }
}

impl Drop for Forward {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        // Wakes the accept loop so it sees the flag and closes the listener.
        let _ = TcpStream::connect(("127.0.0.1", self.port));
    }
}

/// Copies both ways until either side closes.
fn join(client: TcpStream, device: Stream) {
    let (Ok(mut client_read), Ok(mut device_read)) = (client.try_clone(), device.try_clone()) else { return };
    let (mut client_write, mut device_write) = (client, device);
    let up = thread::spawn(move || {
        let _ = io::copy(&mut client_read, &mut device_write);
        device_write.shutdown_write();
    });
    let _ = io::copy(&mut device_read, &mut client_write);
    let _ = client_write.shutdown(Shutdown::Write);
    let _ = up.join();
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A usbmuxd on loopback TCP that knows the fixture's devices; after a Connect it echoes.
    fn fake_usbmuxd() -> Usbmux {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = Address::Tcp(listener.local_addr().unwrap());
        thread::spawn(move || {
            for conn in listener.incoming() {
                let Ok(mut conn) = conn else { continue };
                thread::spawn(move || {
                    let Ok(req) = receive(&mut conn) else { return };
                    match req.get("MessageType").and_then(Plist::as_str) {
                        Some("ListDevices") => {
                            let _ = send(&mut conn, &Plist::parse(include_str!("../tests/fixtures/usbmuxd-devices.plist")).unwrap());
                        }
                        Some("Connect") => {
                            let port = req.get("PortNumber").and_then(Plist::as_int).map(|p| (p as u16).swap_bytes());
                            let ok = req.get("DeviceID").and_then(Plist::as_int) == Some(3) && port == Some(8100);
                            let _ = send(&mut conn, &Plist::Dict(vec![("MessageType".into(), Plist::String("Result".into())), ("Number".into(), Plist::Integer(if ok { 0 } else { 3 }))]));
                            if ok {
                                let mut back = conn.try_clone().unwrap();
                                let _ = io::copy(&mut conn, &mut back);
                            }
                        }
                        _ => {}
                    }
                });
            }
        });
        Usbmux { address }
    }

    #[test]
    fn devices_are_listed_with_their_connection() {
        let _exclusive = crate::test_support::exclusive();
        let devices = fake_usbmuxd().devices().unwrap();
        assert_eq!(
            devices,
            [
                UsbmuxDevice { device_id: 3, udid: "00008110-001A2B3C4D5E801E".into(), connection: UsbmuxConnection::Usb },
                UsbmuxDevice { device_id: 7, udid: "00008103-000A1B2C3D4E001E".into(), connection: UsbmuxConnection::Network },
            ]
        );
    }

    #[test]
    fn a_forward_joins_loopback_connections_to_the_device_port() {
        let _exclusive = crate::test_support::exclusive();
        let mux = fake_usbmuxd();
        let forward = Forward::start(mux.clone(), "00008110001a2b3c4d5e801e", 8100, 0).unwrap();
        let mut conn = TcpStream::connect(("127.0.0.1", forward.local_port())).unwrap();
        conn.write_all(b"GET /status").unwrap();
        conn.shutdown(Shutdown::Write).unwrap();
        let mut echoed = String::new();
        conn.read_to_string(&mut echoed).unwrap();
        assert_eq!(echoed, "GET /status");

        assert!(matches!(mux.connect("00008110-001A2B3C4D5E801E", 9999), Err(Error::Transport(_))));
        assert!(matches!(Forward::start(mux.clone(), "00008103-000A1B2C3D4E001E", 8100, 0), Err(Error::Unsupported(_))), "network-only devices are refused");
        assert!(matches!(Forward::start(mux, "nope", 8100, 0), Err(Error::Transport(_))));
    }

    #[test]
    fn a_missing_usbmuxd_is_a_known_problem() {
        let _exclusive = crate::test_support::exclusive();
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let gone = Usbmux { address: Address::Tcp(port) };
        assert_eq!(gone.devices().unwrap_err().problem(), Some(Problem::NoUsbmuxd));
    }
}
