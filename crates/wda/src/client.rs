//! A WebDriverAgent client: W3C WebDriver plus WDA's own `/wda/...` routes, over loopback HTTP.
//! WDA listens on the device; the host reaches it through a USB forward or, for a simulator,
//! directly on 127.0.0.1. WDA carries out one command at a time, in the order they arrive.

use std::io::Read;
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{json, Value};

use crate::actions::{self, Finger, Point};
use crate::error::{Error, Result, WdaCode};
use crate::mjpeg::MjpegSettings;
use crate::source::{self, Rect, UiTree};

/// WDA's own default port.
pub const DEFAULT_PORT: u16 = 8100;

/// The longest a command may take besides the time a gesture or typing takes by itself. Building
/// the UI tree of a busy app is the slowest one.
const COMMAND_TIMEOUT: Duration = Duration::from_secs(60);
/// The largest reply taken: a full screenshot of a large iPad is well below it.
const MAX_REPLY: u64 = 64 << 20;
/// The characters a second WDA types (its `maxTypingFrequency`).
pub const TYPING_RATE: u32 = 60;

#[derive(Clone)]
pub struct Wda {
    base: String,
    agent: ureq::Agent,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Size {
    pub width: f64,
    pub height: f64,
}

/// The screen in points and the pixels per point: a screenshot is `size * scale` pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    pub size: Size,
    pub scale: f64,
}

/// The screen as it is turned now, in points, and where on it the app in front begins: at the top
/// left corner, except beside another app on an iPad.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Surface {
    pub size: Size,
    pub app: Point,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Button {
    Home,
    VolumeUp,
    VolumeDown,
}

/// A key as a hardware keyboard has it: a character, or one of XCTest's names
/// (`XCUIKeyboardKeyLeftArrow`), pressed with the modifiers in `held`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyPress {
    pub key: String,
    pub held: Held,
}

/// The modifiers of a key press.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Held {
    pub shift: bool,
    pub control: bool,
    pub option: bool,
    pub command: bool,
}

impl Held {
    /// `XCUIKeyModifierFlags`.
    fn flags(self) -> u32 {
        u32::from(self.shift) << 1 | u32::from(self.control) << 2 | u32::from(self.option) << 3 | u32::from(self.command) << 4
    }
}

/// The app in front, as WDA reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActiveApp {
    pub bundle_id: String,
    pub name: String,
    pub pid: i64,
}

/// An element WDA holds on to; valid while the element stays on screen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WdaElement(String);

impl Wda {
    /// A client for the WDA at `base_url`, e.g. `http://127.0.0.1:8100`.
    pub fn new(base_url: &str) -> Self {
        let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(5)).build();
        Self { base: base_url.trim_end_matches('/').to_string(), agent }
    }

    /// Polls `/status` until WDA answers ready.
    pub fn wait_ready(&self, timeout: Duration) -> Result<()> {
        let deadline = Instant::now() + timeout;
        loop {
            match self.call("GET", "/status", None, Duration::from_secs(5)) {
                Ok(v) if v.get("ready").and_then(Value::as_bool) == Some(true) => return Ok(()),
                Ok(_) | Err(Error::Transport(_)) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(500)),
                Ok(_) | Err(Error::Transport(_)) => return Err(Error::Timeout("WebDriverAgent to become ready")),
                Err(e) => return Err(e),
            }
        }
    }

    /// Starts a session, which acts on whatever app is in front.
    pub fn create_session(&self) -> Result<Session> {
        let v = self.call("POST", "/session", Some(json!({"capabilities": {"alwaysMatch": {}}})), COMMAND_TIMEOUT)?;
        let id = v.get("sessionId").and_then(Value::as_str).ok_or_else(|| Error::Protocol("no sessionId".into()))?;
        let session = Session { wda: self.clone(), id: id.to_string() };
        // WDA would wait for the app to stand still before and after each touch, seconds long in
        // one that never does (a video, a spinner). Who touches it sees the screen.
        session.post("/appium/settings", json!({ "settings": { "waitForIdleTimeout": 0, "animationCoolOffTimeout": 0 } }))?;
        Ok(session)
    }

    /// One command; returns the reply's `value`, or the WebDriver error it carries.
    fn call(&self, method: &str, path: &str, body: Option<Value>, timeout: Duration) -> Result<Value> {
        let request = self.agent.request(method, &format!("{}{path}", self.base)).timeout(timeout);
        let reply = match body {
            Some(b) => request.send_json(b),
            None => request.call(),
        };
        let text = match reply {
            Ok(r) => text(r)?,
            // WDA sends WebDriver errors with 4xx and 5xx statuses and a JSON body.
            Err(ureq::Error::Status(code, r)) => {
                let text = text(r).unwrap_or_default();
                if serde_json::from_str::<Value>(&text).ok().and_then(|v| wda_error(&v)).is_none() {
                    return Err(Error::Protocol(format!("HTTP {code} for {method} {path}")));
                }
                text
            }
            Err(e) => return Err(Error::Transport(e.to_string())),
        };
        let v: Value = serde_json::from_str(&text).map_err(|e| Error::Protocol(format!("{method} {path}: {e}")))?;
        if let Some(e) = wda_error(&v) {
            return Err(e);
        }
        Ok(v.get("value").cloned().unwrap_or(Value::Null))
    }
}

fn text(reply: ureq::Response) -> Result<String> {
    let mut body = Vec::new();
    reply.into_reader().take(MAX_REPLY + 1).read_to_end(&mut body).map_err(|e| Error::Transport(e.to_string()))?;
    if body.len() as u64 > MAX_REPLY {
        return Err(Error::Protocol("the reply is too large".into()));
    }
    String::from_utf8(body).map_err(|_| Error::Protocol("the reply is not UTF-8".into()))
}

fn wda_error(reply: &Value) -> Option<Error> {
    let v = reply.get("value")?;
    let code = v.get("error")?.as_str()?;
    Some(Error::Wda { code: WdaCode::parse(code), message: v.get("message").and_then(Value::as_str).unwrap_or_default().to_string() })
}

/// A WebDriver session. Commands act on the app in front or, for system-wide ones (buttons, the
/// pasteboard), on the device.
pub struct Session {
    wda: Wda,
    id: String,
}

impl Session {
    fn post_within(&self, path: &str, body: Value, own_time: Duration) -> Result<Value> {
        self.wda.call("POST", &format!("/session/{}{path}", self.id), Some(body), COMMAND_TIMEOUT + own_time)
    }

    fn post(&self, path: &str, body: Value) -> Result<Value> {
        self.post_within(path, body, Duration::ZERO)
    }

    fn get(&self, path: &str) -> Result<Value> {
        self.wda.call("GET", &format!("/session/{}{path}", self.id), None, COMMAND_TIMEOUT)
    }

    pub fn screen(&self) -> Result<Screen> {
        let v = self.get("/wda/screen")?;
        let n = |p: &str| v.pointer(p).and_then(Value::as_f64).ok_or_else(|| Error::Protocol(format!("screen without {p}")));
        Ok(Screen { size: Size { width: n("/screenSize/width")?, height: n("/screenSize/height")? }, scale: n("/scale")? })
    }

    /// The screen of size `screen` (either way round) as it is turned now. WDA tells the size of
    /// the app in front: when that is not the whole screen, it is asked which way the app is
    /// turned.
    pub fn surface(&self, screen: Size) -> Result<Surface> {
        let app = source::rect(Some(&self.get("/window/rect")?));
        let (short, long) = (screen.width.min(screen.height), screen.width.max(screen.height));
        let is = |w: f64, h: f64| (app.width - w).abs() <= 1.0 && (app.height - h).abs() <= 1.0;
        let landscape = is(long, short) || (!is(short, long) && self.get("/orientation")?.as_str() == Some("LANDSCAPE"));
        let size = if landscape { Size { width: long, height: short } } else { Size { width: short, height: long } };
        Ok(Surface { size, app: Point { x: app.x, y: app.y } })
    }

    /// A PNG of the screen in pixels, the right way up.
    pub fn screenshot(&self) -> Result<Vec<u8>> {
        let v = self.get("/screenshot")?;
        let b64 = v.as_str().ok_or_else(|| Error::Protocol("screenshot is not a string".into()))?;
        // WDA wraps long base64 lines on some versions.
        let clean: String = b64.chars().filter(|c| !c.is_ascii_whitespace()).collect();
        base64::engine::general_purpose::STANDARD.decode(clean).map_err(|e| Error::Protocol(format!("screenshot: {e}")))
    }

    /// The UI tree of the app in front as a new snapshot.
    pub fn source(&self) -> Result<UiTree> {
        UiTree::from_json(&self.get("/source?format=json")?)
    }

    /// The app in front.
    pub fn active_app(&self) -> Result<ActiveApp> {
        let v = self.get("/wda/activeAppInfo")?;
        let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        Ok(ActiveApp { bundle_id: s("bundleId"), name: s("name"), pid: v.get("pid").and_then(Value::as_i64).unwrap_or(0) })
    }

    /// The pasteboard's text. On a real device iOS may ask the person to allow the paste.
    pub fn pasteboard(&self) -> Result<String> {
        let v = self.post("/wda/getPasteboard", json!({"contentType": "plaintext"}))?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(v.as_str().unwrap_or_default()).map_err(|e| Error::Protocol(format!("pasteboard: {e}")))?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    pub fn set_pasteboard(&self, text: &str) -> Result<()> {
        let content = base64::engine::general_purpose::STANDARD.encode(text);
        self.post("/wda/setPasteboard", json!({"content": content, "contentType": "plaintext"})).map(drop)
    }

    /// Opens a URL with the app that handles it.
    pub fn open_url(&self, url: &str) -> Result<()> {
        self.post("/url", json!({"url": url})).map(drop)
    }

    /// Plays fingers together (see `actions`), at points of the screen as `surface` has it.
    pub fn touch(&self, fingers: &[Finger], surface: &Surface) -> Result<()> {
        self.post_within("/actions", actions::body(fingers, surface.app), actions::duration(fingers)).map(drop)
    }

    /// Types into the focused field.
    pub fn type_text(&self, text: &str) -> Result<()> {
        let (keys, own_time) = typing(text);
        self.post_within("/wda/keys", json!({ "value": keys }), own_time).map(drop)
    }

    /// Presses a key as a hardware keyboard would (iOS 15 and later; WDA says
    /// `UnsupportedOperation` where XCTest cannot).
    pub fn press_key(&self, press: &KeyPress) -> Result<()> {
        // Element 0 is the app in front.
        self.post("/wda/element/0/keyboardInput", json!({"keys": [{"key": press.key, "modifierFlags": press.held.flags()}]})).map(drop)
    }

    pub fn press(&self, button: Button) -> Result<()> {
        let name = match button {
            Button::Home => "home",
            Button::VolumeUp => "volumeUp",
            Button::VolumeDown => "volumeDown",
        };
        self.post("/wda/pressButton", json!({"name": name})).map(drop)
    }

    /// The element that has the keyboard's focus; None while none has.
    pub fn focused(&self) -> Result<Option<WdaElement>> {
        let v = match self.get("/element/active") {
            Err(Error::Wda { code: WdaCode::NoSuchElement, .. }) => return Ok(None),
            other => other?,
        };
        let id = ["element-6066-11e4-a52e-4f735466cecf", "ELEMENT"].iter().find_map(|k| v.get(*k).and_then(Value::as_str));
        id.map(|id| Some(WdaElement(id.to_string()))).ok_or_else(|| Error::Protocol("element reply without an id".into()))
    }

    pub fn rect(&self, element: &WdaElement) -> Result<Rect> {
        Ok(source::rect(Some(&self.get(&format!("/element/{}/rect", element.0))?)))
    }

    /// Makes `text` the whole content of a text field.
    pub fn replace_text(&self, field: &WdaElement, text: &str) -> Result<()> {
        self.post(&format!("/element/{}/clear", field.0), json!({}))?;
        if text.is_empty() {
            return Ok(());
        }
        let (keys, own_time) = typing(text);
        self.post_within(&format!("/element/{}/value", field.0), json!({ "value": keys }), own_time).map(drop)
    }

    pub fn launch_app(&self, bundle_id: &str) -> Result<()> {
        self.post("/wda/apps/launch", json!({"bundleId": bundle_id, "arguments": [], "environment": {}})).map(drop)
    }

    /// Whether the app was running and is now terminated.
    pub fn terminate_app(&self, bundle_id: &str) -> Result<bool> {
        Ok(self.post("/wda/apps/terminate", json!({"bundleId": bundle_id}))?.as_bool().unwrap_or(false))
    }

    /// Frame rate, quality and size of the MJPEG stream.
    pub fn configure_mjpeg(&self, settings: &MjpegSettings) -> Result<()> {
        self.post("/appium/settings", settings.body()).map(drop)
    }
}

/// `text` as WDA takes it, a key each, and how long typing it takes.
fn typing(text: &str) -> (Vec<String>, Duration) {
    let keys: Vec<String> = text.chars().map(String::from).collect();
    let own_time = Duration::from_secs(keys.len() as u64 / u64::from(TYPING_RATE));
    (keys, own_time)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{FakeServer, Reply, Request};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};

    fn ok(value: Value) -> Reply {
        Reply::Json(200, json!({"value": value, "sessionId": "S1"}))
    }

    fn failure(status: u16, error: &str) -> Reply {
        Reply::Json(status, json!({"value": {"error": error, "message": "", "traceback": ""}}))
    }

    /// The commands a session was sent: method and path, and the body.
    type Sent = Arc<Mutex<Vec<(String, Value)>>>;

    /// WebDriverAgent with one session, S1, answering `answer` for the paths inside it, and what
    /// it was sent there.
    fn session(answer: impl Fn(&Request, &str) -> Option<Reply> + Send + Sync + 'static) -> (FakeServer, Session, Sent) {
        let sent = Arc::new(Mutex::new(Vec::new()));
        let created = Arc::new(AtomicBool::new(false));
        let (log, ready) = (sent.clone(), created.clone());
        let server = FakeServer::start(move |req| match req.path.strip_prefix("/session/S1") {
            Some(path) => {
                log.lock().unwrap().push((format!("{} {path}", req.method), req.json()));
                // The settings a session starts with.
                if ready.load(Ordering::SeqCst) { answer(req, path).unwrap_or_else(|| failure(404, "unknown command")) } else { ok(Value::Null) }
            }
            None if req.path == "/status" => ok(json!({"ready": true, "state": "success"})),
            None if req.path == "/session" => ok(json!({"sessionId": "S1", "capabilities": {"device": "iphone"}})),
            None => failure(404, "invalid session id"),
        });
        let wda = Wda::new(&server.url());
        wda.wait_ready(Duration::from_secs(5)).unwrap();
        let session = wda.create_session().unwrap();
        created.store(true, Ordering::SeqCst);
        let first = std::mem::take(&mut *sent.lock().unwrap());
        assert_eq!(first, [("POST /appium/settings".to_string(), json!({"settings": {"waitForIdleTimeout": 0, "animationCoolOffTimeout": 0}}))], "no touch waits for the app");
        (server, session, sent)
    }

    #[test]
    fn a_session_reads_the_screen_the_app_and_the_pasteboard() {
        let (_server, s, _) = session(|_, path| {
            Some(ok(match path {
                "/wda/screen" => json!({"screenSize": {"width": 390, "height": 844}, "statusBarSize": {"width": 390, "height": 47}, "displayId": 1, "scale": 3}),
                "/screenshot" => json!("iVBO\nRw0K"),
                "/source?format=json" => serde_json::from_str(include_str!("../tests/fixtures/source.json")).unwrap(),
                "/wda/activeAppInfo" => json!({"pid": 412, "bundleId": "com.apple.Preferences", "name": "Settings", "processArguments": {}}),
                "/wda/getPasteboard" => json!("aMOp"),
                "/wda/apps/terminate" => json!(true),
                _ => return None,
            }))
        });
        assert_eq!(s.screen().unwrap(), Screen { size: Size { width: 390.0, height: 844.0 }, scale: 3.0 });
        assert_eq!(s.screenshot().unwrap(), [0x89, b'P', b'N', b'G', 0x0D, 0x0A]);
        assert_eq!(s.source().unwrap().elements.len(), 7);
        assert_eq!(s.active_app().unwrap(), ActiveApp { bundle_id: "com.apple.Preferences".into(), name: "Settings".into(), pid: 412 });
        assert_eq!(s.pasteboard().unwrap(), "hé");
        assert!(s.terminate_app("com.apple.Preferences").unwrap());
    }

    /// (the app in front, what WDA says it is turned) -> (the screen as turned, where the app is)
    #[test]
    fn the_surface_is_the_whole_screen_as_it_is_turned() {
        let screen = Size { width: 1024.0, height: 1366.0 };
        for (label, app, orientation, size, at) in [
            ("portrait", [0, 0, 1024, 1366], None, (1024.0, 1366.0), (0.0, 0.0)),
            ("landscape", [0, 0, 1366, 1024], None, (1366.0, 1024.0), (0.0, 0.0)),
            ("the right half in landscape", [688, 0, 678, 1024], Some("LANDSCAPE"), (1366.0, 1024.0), (688.0, 0.0)),
            ("the left half in portrait", [0, 0, 507, 1366], Some("PORTRAIT"), (1024.0, 1366.0), (0.0, 0.0)),
        ] {
            let (_server, s, _) = session(move |_, path| match path {
                "/window/rect" => Some(ok(json!({"x": app[0], "y": app[1], "width": app[2], "height": app[3]}))),
                "/orientation" => orientation.map(|o| ok(json!(o))),
                _ => None,
            });
            assert_eq!(s.surface(screen).unwrap(), Surface { size: Size { width: size.0, height: size.1 }, app: Point { x: at.0, y: at.1 } }, "{label}");
        }
    }

    #[test]
    fn what_is_done_on_the_device_is_sent_as_wda_takes_it() {
        let (_server, s, sent) = session(|_, _| Some(ok(Value::Null)));
        let field = WdaElement("E-9".into());
        s.type_text("hé!").unwrap();
        s.press_key(&KeyPress { key: "XCUIKeyboardKeyLeftArrow".into(), held: Held::default() }).unwrap();
        s.press_key(&KeyPress { key: "a".into(), held: Held { shift: true, control: true, option: true, command: true } }).unwrap();
        s.press(Button::VolumeUp).unwrap();
        s.replace_text(&field, "ab").unwrap();
        s.replace_text(&field, "").unwrap();
        s.launch_app("com.apple.Preferences").unwrap();
        s.set_pasteboard("hé").unwrap();
        s.open_url("https://localhost/").unwrap();
        s.configure_mjpeg(&MjpegSettings { framerate: 30, quality: 60, scaling_percent: 50 }).unwrap();
        let want = [
            ("POST /wda/keys", json!({"value": ["h", "é", "!"]})),
            ("POST /wda/element/0/keyboardInput", json!({"keys": [{"key": "XCUIKeyboardKeyLeftArrow", "modifierFlags": 0}]})),
            ("POST /wda/element/0/keyboardInput", json!({"keys": [{"key": "a", "modifierFlags": 0b11110}]})),
            ("POST /wda/pressButton", json!({"name": "volumeUp"})),
            ("POST /element/E-9/clear", json!({})),
            ("POST /element/E-9/value", json!({"value": ["a", "b"]})),
            ("POST /element/E-9/clear", json!({})),
            ("POST /wda/apps/launch", json!({"bundleId": "com.apple.Preferences", "arguments": [], "environment": {}})),
            ("POST /wda/setPasteboard", json!({"content": "aMOp", "contentType": "plaintext"})),
            ("POST /url", json!({"url": "https://localhost/"})),
            ("POST /appium/settings", json!({"settings": {"mjpegServerFramerate": 30, "mjpegServerScreenshotQuality": 60, "mjpegScalingFactor": 50, "mjpegFixOrientation": true}})),
        ];
        assert_eq!(*sent.lock().unwrap(), want.map(|(path, body)| (path.to_string(), body)));
    }

    #[test]
    fn the_focused_element_is_found_by_wda_or_there_is_none() {
        let (_server, s, _) = session(|_, path| match path {
            "/element/active" => Some(ok(json!({"ELEMENT": "E-9", "element-6066-11e4-a52e-4f735466cecf": "E-9"}))),
            "/element/E-9/rect" => Some(ok(json!({"x": 16, "y": 100, "width": 358, "height": 36}))),
            _ => None,
        });
        let field = s.focused().unwrap().unwrap();
        assert_eq!(s.rect(&field).unwrap(), Rect { x: 16.0, y: 100.0, width: 358.0, height: 36.0 });
        drop(_server);
        let (_server, s, _) = session(|_, _| Some(failure(404, "no such element")));
        assert_eq!(s.focused().unwrap(), None);
    }

    #[test]
    fn webdriver_errors_and_transport_failures_are_typed() {
        let (server, s, _) = session(|_, _| Some(failure(400, "invalid element state")));
        assert!(matches!(s.type_text("x"), Err(Error::Wda { code: WdaCode::InvalidElementState, .. })));
        let gone = Session { wda: s.wda.clone(), id: "GONE".into() };
        assert!(matches!(gone.active_app(), Err(Error::Wda { code: WdaCode::InvalidSession, .. })));
        drop(server);
        assert!(matches!(s.active_app(), Err(Error::Transport(_))));
    }
}
