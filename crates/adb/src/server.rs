//! The ADB server's smart-socket protocol on loopback: every request is a 4-digit hex length
//! and the request text; every answer starts with `OKAY` or with `FAIL` and a length-prefixed
//! reason. Device services first switch the connection to one device's transport.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use anyhow::{anyhow, bail, ensure, Context, Result};

use crate::devices::{parse_devices, DeviceInfo, Tracker};
use crate::stream::{Limit, Stream};

/// The port the ADB server listens on unless told otherwise.
pub const DEFAULT_PORT: u16 = 5037;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
/// The server answers at once; a stuck one must not hang the caller.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

/// The local ADB server. Always reached on 127.0.0.1.
#[derive(Clone, Debug)]
pub struct Adb {
    port: u16,
}

impl Default for Adb {
    fn default() -> Self {
        Self::new(DEFAULT_PORT)
    }
}

impl Adb {
    pub fn new(port: u16) -> Self {
        Self { port }
    }

    fn dial(&self) -> Result<TcpStream> {
        let address = SocketAddr::from((Ipv4Addr::LOCALHOST, self.port));
        let stream = TcpStream::connect_timeout(&address, CONNECT_TIMEOUT)
            .with_context(|| format!("the ADB server is not running on port {}", self.port))?;
        stream.set_nodelay(true)?;
        stream.set_read_timeout(Some(REQUEST_TIMEOUT))?;
        stream.set_write_timeout(Some(REQUEST_TIMEOUT))?;
        Ok(stream)
    }

    /// Sends `request` on a new connection and checks that the server accepted it. `what` names
    /// the request in errors, which never quote the request itself (it may hold a serial, a
    /// command or a pairing code). The server's own reason may still name the device, which
    /// [`Device::open`] keeps to itself.
    fn open(&self, request: &str, what: &str) -> Result<TcpStream> {
        let mut stream = self.dial()?;
        send_request(&mut stream, request)?;
        read_status(&mut stream).with_context(|| format!("adb {what}"))?;
        Ok(stream)
    }

    /// A request answered with one length-prefixed string.
    fn query(&self, request: &str, what: &str) -> Result<String> {
        let mut stream = self.open(request, what)?;
        read_string(&mut stream)
    }

    /// The server's protocol version.
    pub fn version(&self) -> Result<u32> {
        let version = self.query("host:version", "version")?;
        u32::from_str_radix(&version, 16).with_context(|| format!("unexpected adb version {version:?}"))
    }

    /// Starts the server when it is not running, with the `adb` program at `program` or found by
    /// [`find_adb`]. The server it starts listens on loopback only. Returns the server's version.
    pub fn ensure_running(&self, program: Option<&Path>) -> Result<u32> {
        if let Ok(version) = self.version() {
            return Ok(version);
        }
        let adb = find_adb(program).context("adb was not found; install Android platform-tools")?;
        let mut command = Command::new(&adb);
        command.args(["-P", &self.port.to_string(), "start-server"]);
        command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
        hide_window(&mut command);
        let output = command.output().with_context(|| format!("could not run {}", adb.display()))?;
        ensure!(
            output.status.success(),
            "adb start-server failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        );
        self.version()
    }

    /// The devices the server knows now.
    pub fn devices(&self) -> Result<Vec<DeviceInfo>> {
        Ok(parse_devices(&self.query("host:devices-l", "devices")?))
    }

    /// The device list, again every time it changes.
    pub fn track_devices(&self) -> Result<Tracker> {
        let stream = self.open("host:track-devices-l", "track-devices")?;
        stream.set_read_timeout(None)?;
        Ok(Tracker::new(stream))
    }

    /// Pairs with a device's wireless debugging at `address` (`host:port` of its pairing
    /// service) using the six-digit `code` it shows. Returns the server's message.
    pub fn pair(&self, address: &str, code: &str) -> Result<String> {
        self.query(&pair_request(address, code)?, "pair")
    }

    /// Connects to a device's wireless debugging at `address` (`host:port`). The server answers
    /// with a message even when the connection fails; the device list shows the outcome.
    pub fn connect(&self, address: &str) -> Result<String> {
        self.query(&format!("host:connect:{}", checked_address(address)?), "connect")
    }

    pub fn disconnect(&self, address: &str) -> Result<String> {
        self.query(&format!("host:disconnect:{}", checked_address(address)?), "disconnect")
    }

    pub fn device(&self, target: Target) -> Device {
        Device { adb: self.clone(), target }
    }
}

/// How a device is addressed: always one device, never "the only one".
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Target {
    Serial(String),
    TransportId(u64),
}

impl Target {
    fn transport_request(&self) -> String {
        match self {
            Target::Serial(serial) => format!("host:transport:{serial}"),
            Target::TransportId(id) => format!("host:transport-id:{id}"),
        }
    }

    fn features_request(&self) -> String {
        match self {
            Target::Serial(serial) => format!("host-serial:{serial}:features"),
            Target::TransportId(id) => format!("host-transport-id:{id}:features"),
        }
    }
}

/// One device on the local ADB server.
#[derive(Clone, Debug)]
pub struct Device {
    adb: Adb,
    target: Target,
}

impl Device {
    pub fn target(&self) -> &Target {
        &self.target
    }

    /// Opens `service` (`shell,v2,raw:…`, `exec:…`, `sync:`, `localabstract:…`) on the device.
    /// The errors go to other computers and AI clients, so they say what is wrong without the
    /// server's words, which name the device by its serial or address.
    pub(crate) fn open(&self, service: &str, limit: Limit) -> Result<Stream> {
        let mut stream = self.adb.dial()?;
        send_request(&mut stream, &self.target.transport_request())?;
        read_status(&mut stream).map_err(|e| anyhow!(unreachable(&e.to_string())))?;
        send_request(&mut stream, service)?;
        read_status(&mut stream).map_err(|_| anyhow!("the device refused adb {}", service_name(service)))?;
        Ok(Stream::new(stream, limit))
    }

    /// What the device's adbd supports (`shell_v2`, `cmd`, `stat_v2`, `ls_v2`, …).
    pub fn features(&self) -> Result<Vec<String>> {
        let features = self.adb.query(&self.target.features_request(), "features").map_err(|e| anyhow!(unreachable(&format!("{e:#}"))))?;
        Ok(features.split(',').filter(|f| !f.is_empty()).map(str::to_string).collect())
    }

    /// A connection to the abstract Unix socket `name` on the device.
    pub(crate) fn local_abstract(&self, name: &str, limit: Limit) -> Result<Stream> {
        self.open(&format!("localabstract:{name}"), limit)
    }
}

/// Why a device cannot be reached, from the server's `reason`.
fn unreachable(reason: &str) -> &'static str {
    if reason.contains("unauthorized") {
        "the device has not allowed this computer; unlock it and allow USB debugging"
    } else if reason.contains("offline") {
        "the device is offline"
    } else {
        "the device is not connected"
    }
}

pub(crate) fn encode_request(request: &str) -> Result<Vec<u8>> {
    ensure!(request.len() <= 0xffff, "adb request too long");
    let mut bytes = format!("{:04x}", request.len()).into_bytes();
    bytes.extend_from_slice(request.as_bytes());
    Ok(bytes)
}

fn send_request(stream: &mut TcpStream, request: &str) -> Result<()> {
    stream.write_all(&encode_request(request)?)?;
    Ok(())
}

/// `OKAY`, or the reason after `FAIL` as the error.
pub(crate) fn read_status(stream: &mut impl Read) -> Result<()> {
    let mut status = [0u8; 4];
    stream.read_exact(&mut status).context("the ADB server closed the connection")?;
    match &status {
        b"OKAY" => Ok(()),
        b"FAIL" => bail!("{}", read_string(stream)?),
        _ => bail!("unexpected adb status {:?}", String::from_utf8_lossy(&status)),
    }
}

/// A 4-digit hex length and that many bytes of text.
pub(crate) fn read_string(stream: &mut impl Read) -> Result<String> {
    let mut length = [0u8; 4];
    stream.read_exact(&mut length)?;
    let length = std::str::from_utf8(&length)
        .ok()
        .and_then(|l| usize::from_str_radix(l, 16).ok())
        .with_context(|| format!("unexpected adb length {:?}", String::from_utf8_lossy(&length)))?;
    let mut text = vec![0u8; length];
    stream.read_exact(&mut text)?;
    Ok(String::from_utf8_lossy(&text).into_owned())
}

/// What a device service is, for error messages, without its arguments.
fn service_name(service: &str) -> &str {
    service.split([':', ',']).next().unwrap_or(service)
}

fn checked_address(address: &str) -> Result<&str> {
    ensure!(
        !address.is_empty() && address.len() <= 255 && address.bytes().all(|b| b.is_ascii_graphic()),
        "invalid device address"
    );
    Ok(address)
}

fn pair_request(address: &str, code: &str) -> Result<String> {
    ensure!(code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit()), "a pairing code is six digits");
    Ok(format!("host:pair:{code}:{}", checked_address(address)?))
}

/// The `adb` program: `explicit` if given, else the first found on PATH, in `ANDROID_HOME` or in
/// `ANDROID_SDK_ROOT` (`platform-tools/adb`).
pub fn find_adb(explicit: Option<&Path>) -> Option<PathBuf> {
    if let Some(path) = explicit {
        return path.is_file().then(|| path.to_path_buf());
    }
    let path_dirs = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect::<Vec<_>>()).unwrap_or_default();
    let sdk_dirs = ["ANDROID_HOME", "ANDROID_SDK_ROOT"]
        .iter()
        .filter_map(std::env::var_os)
        .map(|sdk| PathBuf::from(sdk).join("platform-tools"));
    path_dirs.into_iter().chain(sdk_dirs).map(|dir| dir.join(crate::platform_tools::PROGRAM)).find(|p| p.is_file())
}

#[cfg(windows)]
fn hide_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_window(_: &mut Command) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_are_framed_with_a_hex_length() {
        assert_eq!(encode_request("host:version").unwrap(), b"000chost:version");
        assert_eq!(encode_request("").unwrap(), b"0000");
        assert!(encode_request(&"x".repeat(0x10000)).is_err());
    }

    #[test]
    fn devices_are_addressed_explicitly() {
        let serial = Target::Serial("emulator-5554".into());
        assert_eq!(serial.transport_request(), "host:transport:emulator-5554");
        assert_eq!(serial.features_request(), "host-serial:emulator-5554:features");
        let id = Target::TransportId(7);
        assert_eq!(id.transport_request(), "host:transport-id:7");
        assert_eq!(id.features_request(), "host-transport-id:7:features");
    }

    #[test]
    fn status_and_strings_are_read() {
        assert!(read_status(&mut &b"OKAY"[..]).is_ok());
        let error = read_status(&mut &b"FAIL0010device not found"[..]).unwrap_err();
        assert_eq!(error.to_string(), "device not found");
        assert!(read_status(&mut &b"WHAT"[..]).is_err());
        assert!(read_status(&mut &b"OK"[..]).is_err());
        assert_eq!(read_string(&mut &b"0004002a"[..]).unwrap(), "002a");
        assert!(read_string(&mut &b"zzzz"[..]).is_err());
        assert!(read_string(&mut &b"0005abc"[..]).is_err(), "short body");
    }

    #[test]
    fn wireless_requests_are_framed_and_checked() {
        assert_eq!(pair_request("192.168.0.2:37099", "123456").unwrap(), "host:pair:123456:192.168.0.2:37099");
        assert_eq!(
            encode_request(&pair_request("[fe80::1]:5555", "000000").unwrap()).unwrap(),
            b"001fhost:pair:000000:[fe80::1]:5555"
        );
        for code in ["12345", "1234567", "12a456", ""] {
            assert!(pair_request("h:1", code).is_err(), "{code}");
        }
        for address in ["", "a b:1", "a\n:1"] {
            assert!(checked_address(address).is_err(), "{address:?}");
        }
    }

    #[test]
    fn errors_name_the_service_without_its_arguments() {
        assert_eq!(service_name("shell,v2,raw:rm -rf secret"), "shell");
        assert_eq!(service_name("sync:"), "sync");
        assert_eq!(service_name("localabstract:scrcpy_1"), "localabstract");
    }

    #[test]
    fn a_device_that_hangs_is_given_up_and_never_named() {
        use crate::fake::{Answer, Server};
        let server = Server::start();
        let adb = Adb::new(server.port);
        let id = server.plug("SECRET-SERIAL", "device", |service| match service {
            "shell,v2,raw:true" => Answer::Shell("hi\n".into(), 0),
            "sync:" => Answer::Refuse,
            "exec:screencap" => Answer::Play(std::sync::Arc::new(|mut stream| stream.write_all(b"no picture").unwrap())),
            _ => Answer::Hang,
        });
        let device = adb.device(adb.devices().unwrap()[0].target());
        assert_eq!(device.target(), &Target::TransportId(id));
        assert_eq!(device.shell("true").unwrap().stdout_text(), "hi\n");

        let begun = std::time::Instant::now();
        let hung = device.shell_within("sleep", Duration::from_millis(200)).unwrap_err();
        assert!(crate::timed_out(&hung) && begun.elapsed() < Duration::from_secs(5), "{hung:#}");
        let refused = device.stat("/x").unwrap_err();
        let picture = device.frame().unwrap_err();
        assert_eq!(server.asked(id), ["shell,v2,raw:true", "shell,v2,raw:sleep", "sync:", "exec:screencap"]);
        server.unplug(id);
        // The same serial on another cable is not the device this one reaches.
        server.plug("SECRET-SERIAL", "device", |_| Answer::Hang);
        let gone = device.shell("true").unwrap_err();
        assert_eq!(gone.to_string(), "the device is not connected");
        for error in [hung, refused, picture, gone] {
            assert!(!format!("{error:#}").contains("SECRET"), "{error:#}");
        }
    }
}
