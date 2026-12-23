//! WebDriverAgent as the tests need it: an HTTP server on loopback that plays one device with a
//! 390×844 point screen, keeps what it was asked to do, and streams one picture as MJPEG.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::link::Link;

/// What the device shows and how it behaves; tests change it at any time.
pub struct Device {
    /// The app in front, as `x, y, w, h` in points of the screen as it is turned.
    pub app: [i32; 4],
    pub landscape: bool,
    /// Its UI tree, as WebDriverAgent's JSON source.
    pub source: Value,
    /// Where the element with the keyboard's focus is.
    pub focus: Option<[i32; 4]>,
    /// What the next touch does to it.
    pub on_touch: Option<fn(&mut Device)>,
    /// How long typing takes.
    pub typing: Duration,
    /// The size of the picture it streams; None breaks the stream.
    pub picture: Option<(usize, usize)>,
}

pub struct Fake {
    pub device: Mutex<Device>,
    asked: Mutex<Vec<(String, Value)>>,
    program: AtomicBool,
    url: String,
}

/// The commands that do something to the device: the others only read it or set up the session.
const ACTS: &[&str] = &["/actions", "/wda/keys", "/keyboardInput", "/wda/pressButton", "/clear", "/value", "/url", "/wda/apps/launch", "/wda/apps/terminate"];

impl Fake {
    pub fn start() -> Arc<Fake> {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let device = Device { app: [0, 0, 390, 844], landscape: false, source: json!({}), focus: None, on_touch: None, typing: Duration::ZERO, picture: Some((195, 422)) };
        let fake = Arc::new(Fake { device: Mutex::new(device), asked: Mutex::default(), program: AtomicBool::new(true), url: format!("http://{}", listener.local_addr().unwrap()) });
        let served = Arc::downgrade(&fake);
        std::thread::spawn(move || {
            for conn in listener.incoming().flatten() {
                let Some(fake) = served.upgrade() else { return };
                std::thread::spawn(move || fake.serve(conn));
            }
        });
        fake
    }

    /// A link to it, as `Start` makes one.
    pub fn link(self: &Arc<Self>) -> wda::Result<Link> {
        self.program.store(true, Ordering::SeqCst);
        let me = self.clone();
        Link::open(Box::new(move || me.program.load(Ordering::SeqCst)), &self.url, format!("{}/mjpeg", self.url), None)
    }

    /// The program WebDriverAgent runs in ends.
    pub fn stop_program(&self) {
        self.program.store(false, Ordering::SeqCst);
    }

    /// What it was asked to do, once that is at least `n` things.
    pub fn acts(&self, n: usize) -> Vec<(String, Value)> {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let acts: Vec<_> = self.asked.lock().unwrap().clone();
            if acts.len() >= n {
                return acts;
            }
            assert!(Instant::now() < deadline, "only {acts:?}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn serve(&self, conn: TcpStream) {
        let mut reader = BufReader::new(conn);
        let mut line = String::new();
        let _ = reader.read_line(&mut line);
        let path = line.split(' ').nth(1).unwrap_or_default().to_string();
        let mut length = 0;
        loop {
            let mut header = String::new();
            if reader.read_line(&mut header).unwrap_or(0) == 0 || header == "\r\n" {
                break;
            }
            if let Some(n) = header.to_ascii_lowercase().strip_prefix("content-length:") {
                length = n.trim().parse().unwrap();
            }
        }
        let mut body = vec![0; length];
        let _ = reader.read_exact(&mut body);
        let mut conn = reader.into_inner();
        if path == "/mjpeg" {
            return self.stream(conn);
        }
        let path = path.strip_prefix("/session/S").unwrap_or(&path);
        let (status, value) = match self.answer(path, serde_json::from_slice(&body).unwrap_or_default()) {
            Ok(value) => ("200 OK", value),
            Err(error) => ("404 Not Found", json!({ "error": error, "message": "", "traceback": "" })),
        };
        let reply = json!({ "value": value, "sessionId": "S" }).to_string();
        let _ = conn.write_all(format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len()).as_bytes());
    }

    fn answer(&self, path: &str, body: Value) -> Result<Value, &'static str> {
        if ACTS.iter().any(|act| path.ends_with(act)) {
            self.asked.lock().unwrap().push((path.to_string(), body));
        }
        let rect = |[x, y, w, h]: [i32; 4]| json!({ "x": x, "y": y, "width": w, "height": h });
        let mut device = self.device.lock().unwrap();
        Ok(match path {
            "/status" => json!({ "ready": true }),
            "/session" => json!({ "sessionId": "S" }),
            "/wda/screen" => json!({ "screenSize": { "width": 390, "height": 844 }, "scale": 3 }),
            "/window/rect" => rect(device.app),
            "/orientation" => json!(if device.landscape { "LANDSCAPE" } else { "PORTRAIT" }),
            "/wda/activeAppInfo" => json!({ "bundleId": "com.example.app", "name": "App", "pid": 7 }),
            "/source?format=json" => device.source.clone(),
            "/element/active" => device.focus.map(|_| json!({ "ELEMENT": "F" })).ok_or("no such element")?,
            "/element/F/rect" => rect(device.focus.ok_or("stale element reference")?),
            "/actions" => {
                if let Some(change) = device.on_touch.take() {
                    change(&mut device);
                }
                Value::Null
            }
            "/wda/keys" => {
                let typing = device.typing;
                drop(device);
                std::thread::sleep(typing);
                Value::Null
            }
            _ => Value::Null,
        })
    }

    fn stream(&self, mut conn: TcpStream) {
        let _ = conn.write_all(b"HTTP/1.0 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=--BoundaryString\r\n\r\n");
        loop {
            let Some((w, h)) = self.device.lock().unwrap().picture else { return };
            let jpeg = jpeg_of(w, h);
            let head = format!("--BoundaryString\r\nContent-type: image/jpeg\r\nContent-Length: {}\r\n\r\n", jpeg.len());
            if conn.write_all(head.as_bytes()).and_then(|()| conn.write_all(&jpeg)).and_then(|()| conn.write_all(b"\r\n\r\n")).is_err() {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

/// A JPEG of one colour, `w`×`h`.
pub fn jpeg_of(w: usize, h: usize) -> Vec<u8> {
    crate::video::jpeg(&crate::video::Still { rgb: [200u8, 40, 10].repeat(w * h), w, h }, 90).unwrap()
}
