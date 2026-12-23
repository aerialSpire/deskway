//! An ADB server for tests, on loopback at a port of its own: it lists what a test plugs in,
//! answers device services as the test says, and can hang as a phone does. It needs only `std`:
//! the host's tests include this file too.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

/// What a device does with one service.
#[derive(Clone)]
pub enum Answer {
    /// `shell,v2`: this on stdout, then this exit status.
    Shell(String, u8),
    /// The service starts and says nothing more.
    Hang,
    /// The service is refused; the server's reason names the device, as adb's do.
    Refuse,
    /// The test plays the service on the connection itself.
    Play(Arc<dyn Fn(TcpStream) + Send + Sync>),
}

type Device = Arc<dyn Fn(&str) -> Answer + Send + Sync>;

#[derive(Default)]
struct State {
    /// By transport id: the line of the device list without it, and what the device answers.
    devices: Vec<(u64, String, Device)>,
    next: u64,
    /// The services asked for, by transport id.
    asked: HashMap<u64, Vec<String>>,
}

#[derive(Clone, Default)]
pub struct Server {
    state: Arc<(Mutex<State>, Condvar)>,
    pub port: u16,
}

impl Server {
    pub fn start() -> Server {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let server = Server { port: listener.local_addr().unwrap().port(), ..Server::default() };
        let serving = server.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let server = serving.clone();
                std::thread::spawn(move || server.serve(stream));
            }
        });
        server
    }

    /// Lists a device as `serial` in `state` (`device`, `unauthorized`, `offline`); its transport id.
    pub fn plug(&self, serial: &str, state: &str, device: impl Fn(&str) -> Answer + Send + Sync + 'static) -> u64 {
        let mut all = self.state.0.lock().unwrap();
        all.next += 1;
        let id = all.next;
        all.devices.push((id, format!("{serial}\t{state}"), Arc::new(device)));
        self.state.1.notify_all();
        id
    }

    pub fn unplug(&self, id: u64) {
        self.state.0.lock().unwrap().devices.retain(|d| d.0 != id);
        self.state.1.notify_all();
    }

    /// The services asked of one connection so far.
    pub fn asked(&self, id: u64) -> Vec<String> {
        self.state.0.lock().unwrap().asked.get(&id).cloned().unwrap_or_default()
    }

    fn list(state: &State) -> String {
        state.devices.iter().map(|(id, line, _)| format!("{line} transport_id:{id}\n")).collect()
    }

    fn serve(&self, mut stream: TcpStream) -> Option<()> {
        let mut chosen: Option<(u64, Device)> = None;
        loop {
            let request = request(&mut stream)?;
            if let Some((id, device)) = &chosen {
                self.state.0.lock().unwrap().asked.entry(*id).or_default().push(request.clone());
                return answer(stream, device(&request));
            }
            match request.as_str() {
                "host:version" => return stream.write_all(b"OKAY00040029").ok(),
                "host:devices-l" => return stream.write_all(&[b"OKAY", &string(&Self::list(&self.state.0.lock().unwrap()))[..]].concat()).ok(),
                "host:track-devices-l" => return self.track(stream),
                _ if request.ends_with(":features") => return stream.write_all(&[b"OKAY", &string("shell_v2,cmd,stat_v2,ls_v2")[..]].concat()).ok(),
                _ => {
                    let id: u64 = request.strip_prefix("host:transport-id:")?.parse().ok()?;
                    let found = self.state.0.lock().unwrap().devices.iter().find(|d| d.0 == id).map(|d| d.2.clone());
                    let Some(device) = found else { return refuse(&mut stream) };
                    stream.write_all(b"OKAY").ok()?;
                    chosen = Some((id, device));
                }
            }
        }
    }

    /// Sends the list now and after each change, until the client is gone.
    fn track(&self, mut stream: TcpStream) -> Option<()> {
        stream.write_all(b"OKAY").ok()?;
        let mut sent = None;
        let mut state = self.state.0.lock().unwrap();
        loop {
            let list = Self::list(&state);
            if sent.as_ref() != Some(&list) {
                stream.write_all(&string(&list)).ok()?;
                sent = Some(list);
            }
            state = self.state.1.wait(state).unwrap();
        }
    }
}

fn request(stream: &mut TcpStream) -> Option<String> {
    let mut length = [0u8; 4];
    stream.read_exact(&mut length).ok()?;
    let mut text = vec![0u8; usize::from_str_radix(std::str::from_utf8(&length).ok()?, 16).ok()?];
    stream.read_exact(&mut text).ok()?;
    String::from_utf8(text).ok()
}

fn string(text: &str) -> Vec<u8> {
    format!("{:04x}{text}", text.len()).into_bytes()
}

fn refuse(stream: &mut TcpStream) -> Option<()> {
    stream.write_all(&[b"FAIL", &string("device 'SECRET-SERIAL' not found")[..]].concat()).ok()
}

fn answer(mut stream: TcpStream, answer: Answer) -> Option<()> {
    match answer {
        Answer::Refuse => refuse(&mut stream),
        Answer::Play(play) => {
            stream.write_all(b"OKAY").ok()?;
            play(stream);
            Some(())
        }
        Answer::Hang => {
            stream.write_all(b"OKAY").ok()?;
            // Until the client gives up.
            stream.set_read_timeout(Some(Duration::from_secs(60))).ok()?;
            while stream.read(&mut [0u8; 1024]).ok()? > 0 {}
            Some(())
        }
        Answer::Shell(text, status) => {
            let packet = |id: u8, data: &[u8]| [&[id][..], &(data.len() as u32).to_le_bytes(), data].concat();
            stream.write_all(&[b"OKAY".to_vec(), packet(1, text.as_bytes()), packet(3, &[status])].concat()).ok()
        }
    }
}
