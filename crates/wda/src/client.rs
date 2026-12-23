//! A WebDriverAgent client: W3C WebDriver plus WDA's own `/wda/...` routes, over loopback HTTP.
//! WDA listens on the device; the host reaches it through a USB forward or, for a simulator,
//! directly on 127.0.0.1.

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{json, Value};

use crate::actions::{self, Finger, Point};
use crate::error::{Error, Result, WdaCode};
use crate::mjpeg::MjpegSettings;
use crate::source::UiTree;

/// WDA's own default port.
pub const DEFAULT_PORT: u16 = 8100;

/// The longest a single WDA command may take. Building the UI tree of a busy app and long
/// gestures are the slow ones.
const COMMAND_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone)]
pub struct Wda {
    base: String,
    agent: ureq::Agent,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Status {
    pub ready: bool,
    /// iOS, iPadOS
    pub os_name: String,
    pub os_version: String,
    /// The test runner's bundle id WDA reports.
    pub bundle_id: Option<String>,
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Button {
    Home,
    VolumeUp,
    VolumeDown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Orientation {
    Portrait,
    PortraitUpsideDown,
    LandscapeLeft,
    LandscapeRight,
}

/// WDA's orientation names.
const ORIENTATIONS: [(Orientation, &str); 4] = [
    (Orientation::Portrait, "PORTRAIT"),
    (Orientation::LandscapeLeft, "LANDSCAPE"),
    (Orientation::LandscapeRight, "UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT"),
    (Orientation::PortraitUpsideDown, "UIA_DEVICE_ORIENTATION_PORTRAIT_UPSIDEDOWN"),
];

/// XCUIApplicationState.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppState {
    Unknown,
    NotRunning,
    Suspended,
    Background,
    Foreground,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunningApp {
    pub bundle_id: String,
    pub pid: i64,
}

/// The app in front, as WDA reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActiveApp {
    pub bundle_id: String,
    pub name: String,
    pub pid: i64,
}

/// How WDA finds elements (`POST /element`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Locator {
    AccessibilityId(String),
    ClassName(String),
    Predicate(String),
    ClassChain(String),
    XPath(String),
}

impl Locator {
    fn body(&self) -> Value {
        let (using, value) = match self {
            Self::AccessibilityId(v) => ("accessibility id", v),
            Self::ClassName(v) => ("class name", v),
            Self::Predicate(v) => ("predicate string", v),
            Self::ClassChain(v) => ("class chain", v),
            Self::XPath(v) => ("xpath", v),
        };
        json!({"using": using, "value": value})
    }
}

/// An element WDA found; valid while the element stays on screen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WdaElement(String);

impl Wda {
    /// A client for the WDA at `base_url`, e.g. `http://127.0.0.1:8100`.
    pub fn new(base_url: &str) -> Self {
        let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(5)).timeout(COMMAND_TIMEOUT).build();
        Self { base: base_url.trim_end_matches('/').to_string(), agent }
    }

    pub fn status(&self) -> Result<Status> {
        let v = self.call("GET", "/status", None)?;
        let s = |p: &str| v.pointer(p).and_then(Value::as_str).map(str::to_string);
        Ok(Status {
            ready: v.get("ready").and_then(Value::as_bool).unwrap_or(false),
            os_name: s("/os/name").unwrap_or_default(),
            os_version: s("/os/version").unwrap_or_default(),
            bundle_id: s("/build/productBundleIdentifier"),
        })
    }

    /// Polls `/status` until WDA answers ready.
    pub fn wait_ready(&self, timeout: Duration) -> Result<Status> {
        let deadline = Instant::now() + timeout;
        loop {
            match self.status() {
                Ok(s) if s.ready => return Ok(s),
                Ok(_) | Err(Error::Transport(_)) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(500)),
                Ok(_) | Err(Error::Transport(_)) => return Err(Error::Timeout("WebDriverAgent to become ready")),
                Err(e) => return Err(e),
            }
        }
    }

    /// Starts a session; with `bundle_id` that app is launched and becomes the session's app.
    pub fn create_session(&self, bundle_id: Option<&str>) -> Result<Session> {
        let mut caps = serde_json::Map::new();
        if let Some(b) = bundle_id {
            caps.insert("bundleId".into(), json!(b));
        }
        let v = self.call("POST", "/session", Some(json!({"capabilities": {"alwaysMatch": caps}})))?;
        let id = v.get("sessionId").and_then(Value::as_str).ok_or_else(|| Error::Protocol("no sessionId".into()))?;
        Ok(Session { wda: self.clone(), id: id.to_string() })
    }

    /// One command; returns the reply's `value`, or the WebDriver error it carries.
    fn call(&self, method: &str, path: &str, body: Option<Value>) -> Result<Value> {
        let request = self.agent.request(method, &format!("{}{path}", self.base));
        let reply = match body {
            Some(b) => request.send_json(b),
            None => request.call(),
        };
        let text = match reply {
            Ok(r) => r.into_string()?,
            // WDA sends WebDriver errors with 4xx and 5xx statuses and a JSON body.
            Err(ureq::Error::Status(code, r)) => {
                let text = r.into_string().unwrap_or_default();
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

fn wda_error(reply: &Value) -> Option<Error> {
    let v = reply.get("value")?;
    let code = v.get("error")?.as_str()?;
    Some(Error::Wda { code: WdaCode::parse(code), message: v.get("message").and_then(Value::as_str).unwrap_or_default().to_string() })
}

/// A WebDriver session. Commands act on the session's app or, for system-wide ones (buttons,
/// lock, alerts), on the device.
pub struct Session {
    wda: Wda,
    id: String,
}

impl Session {
    fn call(&self, method: &str, path: &str, body: Option<Value>) -> Result<Value> {
        self.wda.call(method, &format!("/session/{}{path}", self.id), body)
    }

    fn post(&self, path: &str, body: Value) -> Result<Value> {
        self.call("POST", path, Some(body))
    }

    fn get(&self, path: &str) -> Result<Value> {
        self.call("GET", path, None)
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    /// Ends the session. WDA keeps running for the next one.
    pub fn delete(self) -> Result<()> {
        self.call("DELETE", "", None).map(drop)
    }

    // View: screen and UI tree.

    /// The app's window in points.
    pub fn window_size(&self) -> Result<Size> {
        let v = self.get("/window/size")?;
        let n = |k: &str| v.get(k).and_then(Value::as_f64).ok_or_else(|| Error::Protocol(format!("window size without {k}")));
        Ok(Size { width: n("width")?, height: n("height")? })
    }

    pub fn screen(&self) -> Result<Screen> {
        let v = self.get("/wda/screen")?;
        let n = |p: &str| v.pointer(p).and_then(Value::as_f64).ok_or_else(|| Error::Protocol(format!("screen without {p}")));
        Ok(Screen { size: Size { width: n("/screenSize/width")?, height: n("/screenSize/height")? }, scale: n("/scale")? })
    }

    /// A PNG of the screen in pixels.
    pub fn screenshot(&self) -> Result<Vec<u8>> {
        let v = self.get("/screenshot")?;
        let b64 = v.as_str().ok_or_else(|| Error::Protocol("screenshot is not a string".into()))?;
        // WDA wraps long base64 lines on some versions.
        let clean: String = b64.chars().filter(|c| !c.is_ascii_whitespace()).collect();
        base64::engine::general_purpose::STANDARD.decode(clean).map_err(|e| Error::Protocol(format!("screenshot: {e}")))
    }

    /// The foreground app's UI tree as a new snapshot.
    pub fn source(&self) -> Result<UiTree> {
        UiTree::from_json(&self.get("/source?format=json")?)
    }

    pub fn find(&self, locator: &Locator) -> Result<WdaElement> {
        element_id(&self.post("/element", locator.body())?)
    }

    pub fn find_all(&self, locator: &Locator) -> Result<Vec<WdaElement>> {
        match self.post("/elements", locator.body())? {
            Value::Array(items) => items.iter().map(element_id).collect(),
            _ => Err(Error::Protocol("elements reply is not a list".into())),
        }
    }

    pub fn orientation(&self) -> Result<Orientation> {
        let v = self.get("/orientation")?;
        let name = v.as_str().unwrap_or_default();
        ORIENTATIONS.iter().find(|(_, n)| *n == name).map(|(o, _)| *o).ok_or_else(|| Error::Protocol(format!("orientation {name}")))
    }

    pub fn is_locked(&self) -> Result<bool> {
        self.get("/wda/locked")?.as_bool().ok_or_else(|| Error::Protocol("locked is not a boolean".into()))
    }

    /// The text of the alert on screen, `None` when there is none.
    pub fn alert_text(&self) -> Result<Option<String>> {
        match self.get("/alert/text") {
            Ok(v) => Ok(v.as_str().map(str::to_string)),
            Err(Error::Wda { code: WdaCode::NoSuchAlert, .. }) => Ok(None),
            Err(e) => Err(e),
        }
    }

    pub fn app_state(&self, bundle_id: &str) -> Result<AppState> {
        let n = self.post("/wda/apps/state", json!({"bundleId": bundle_id}))?.as_u64().unwrap_or(0);
        Ok(match n {
            1 => AppState::NotRunning,
            2 => AppState::Suspended,
            3 => AppState::Background,
            4 => AppState::Foreground,
            _ => AppState::Unknown,
        })
    }

    /// The apps running in the foreground (WDA lists what XCTest can see).
    pub fn running_apps(&self) -> Result<Vec<RunningApp>> {
        let v = self.get("/wda/apps/list")?;
        let items = v.as_array().ok_or_else(|| Error::Protocol("apps list is not a list".into()))?;
        Ok(items
            .iter()
            .filter_map(|a| Some(RunningApp { bundle_id: a.get("bundleId")?.as_str()?.to_string(), pid: a.get("pid").and_then(Value::as_i64).unwrap_or(0) }))
            .collect())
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

    // Basic: input, gestures, apps, alerts, orientation, lock.

    pub fn set_pasteboard(&self, text: &str) -> Result<()> {
        let content = base64::engine::general_purpose::STANDARD.encode(text);
        self.post("/wda/setPasteboard", json!({"content": content, "contentType": "plaintext"})).map(drop)
    }

    /// Opens a URL with the app that handles it.
    pub fn open_url(&self, url: &str) -> Result<()> {
        self.post("/url", json!({"url": url})).map(drop)
    }

    /// Plays fingers together; see `actions`.
    pub fn touch(&self, fingers: &[Finger]) -> Result<()> {
        self.post("/actions", actions::body(fingers)).map(drop)
    }

    pub fn tap(&self, at: Point) -> Result<()> {
        self.touch(&[Finger::tap(at)])
    }

    pub fn long_press(&self, at: Point, duration: Duration) -> Result<()> {
        self.touch(&[Finger::hold(at, duration)])
    }

    pub fn swipe(&self, from: Point, to: Point, duration: Duration) -> Result<()> {
        self.touch(&[Finger::drag(from, to, duration)])
    }

    pub fn pinch(&self, center: Point, from_distance: f64, to_distance: f64, duration: Duration) -> Result<()> {
        self.touch(&actions::pinch(center, from_distance, to_distance, duration))
    }

    /// Taps the centre of an element of a UI snapshot.
    pub fn tap_element(&self, tree: &UiTree, id: crate::source::ElementId) -> Result<()> {
        self.tap(tree.get(id)?.rect.center())
    }

    pub fn click(&self, element: &WdaElement) -> Result<()> {
        self.post(&format!("/element/{}/click", element.0), json!({})).map(drop)
    }

    /// Types into the focused field.
    pub fn type_text(&self, text: &str) -> Result<()> {
        let chars: Vec<String> = text.chars().map(String::from).collect();
        self.post("/wda/keys", json!({"value": chars})).map(drop)
    }

    pub fn press(&self, button: Button) -> Result<()> {
        let name = match button {
            Button::Home => "home",
            Button::VolumeUp => "volumeUp",
            Button::VolumeDown => "volumeDown",
        };
        self.post("/wda/pressButton", json!({"name": name})).map(drop)
    }

    pub fn launch_app(&self, bundle_id: &str, arguments: &[&str], environment: &BTreeMap<String, String>) -> Result<()> {
        self.post("/wda/apps/launch", json!({"bundleId": bundle_id, "arguments": arguments, "environment": environment})).map(drop)
    }

    pub fn activate_app(&self, bundle_id: &str) -> Result<()> {
        self.post("/wda/apps/activate", json!({"bundleId": bundle_id})).map(drop)
    }

    /// Whether the app was running and is now terminated.
    pub fn terminate_app(&self, bundle_id: &str) -> Result<bool> {
        Ok(self.post("/wda/apps/terminate", json!({"bundleId": bundle_id}))?.as_bool().unwrap_or(false))
    }

    /// Accepts the alert on screen, with the button labelled `button` if given.
    pub fn accept_alert(&self, button: Option<&str>) -> Result<()> {
        self.post("/alert/accept", button.map_or(json!({}), |b| json!({"name": b}))).map(drop)
    }

    pub fn dismiss_alert(&self, button: Option<&str>) -> Result<()> {
        self.post("/alert/dismiss", button.map_or(json!({}), |b| json!({"name": b}))).map(drop)
    }

    pub fn set_orientation(&self, orientation: Orientation) -> Result<()> {
        let name = ORIENTATIONS.iter().find(|(o, _)| *o == orientation).map(|(_, n)| *n).expect("every orientation has a name");
        self.post("/orientation", json!({"orientation": name})).map(drop)
    }

    pub fn lock(&self) -> Result<()> {
        self.post("/wda/lock", json!({})).map(drop)
    }

    /// Wakes the screen and swipes the lock screen away; a passcode still has to be entered.
    pub fn unlock(&self) -> Result<()> {
        self.post("/wda/unlock", json!({})).map(drop)
    }

    /// Frame rate, quality and size of the MJPEG stream.
    pub fn configure_mjpeg(&self, settings: &MjpegSettings) -> Result<()> {
        self.post("/appium/settings", settings.body()).map(drop)
    }
}

fn element_id(v: &Value) -> Result<WdaElement> {
    ["element-6066-11e4-a52e-4f735466cecf", "ELEMENT"]
        .iter()
        .find_map(|k| v.get(*k).and_then(Value::as_str))
        .map(|id| WdaElement(id.to_string()))
        .ok_or_else(|| Error::Protocol("element reply without an id".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{FakeServer, Reply};

    fn ok(value: Value) -> Reply {
        Reply::Json(200, json!({"value": value, "sessionId": "S1"}))
    }

    fn fake() -> FakeServer {
        FakeServer::start(|req| match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/status") => ok(json!({
                "ready": true, "message": "WebDriverAgent is ready to accept commands", "state": "success",
                "os": {"name": "iOS", "version": "17.4", "sdkVersion": "17.4", "testmanagerdVersion": 34},
                "ios": {"simulatorVersion": "17.4", "ip": null},
                "build": {"time": "Oct 17 2026 05:40:00", "productBundleIdentifier": "com.example.WebDriverAgentRunner"},
                "device": "iphone",
            })),
            ("POST", "/session") => {
                assert_eq!(req.json()["capabilities"]["alwaysMatch"]["bundleId"], "com.apple.Preferences");
                ok(json!({"sessionId": "S1", "capabilities": {"device": "iphone"}}))
            }
            ("GET", "/session/S1/window/size") => ok(json!({"width": 390, "height": 844})),
            ("GET", "/session/S1/wda/screen") => ok(json!({"screenSize": {"width": 390, "height": 844}, "statusBarSize": {"width": 390, "height": 47}, "displayId": 1, "scale": 3})),
            ("GET", "/session/S1/screenshot") => ok(json!("iVBO\nRw0K")),
            ("GET", "/session/S1/source?format=json") => ok(serde_json::from_str(include_str!("../tests/fixtures/source.json")).unwrap()),
            ("POST", "/session/S1/actions") => {
                assert_eq!(req.json()["actions"][0]["actions"][1]["type"], "pointerDown");
                ok(Value::Null)
            }
            ("POST", "/session/S1/element") => match req.json()["value"].as_str() {
                Some("General") => ok(json!({"ELEMENT": "E-9", "element-6066-11e4-a52e-4f735466cecf": "E-9"})),
                _ => Reply::Json(404, json!({"value": {"error": "no such element", "message": "unable to find an element", "traceback": ""}})),
            },
            ("POST", "/session/S1/element/E-9/click") => ok(Value::Null),
            ("POST", "/session/S1/wda/keys") => {
                assert_eq!(req.json()["value"], json!(["h", "é", "!"]));
                ok(Value::Null)
            }
            ("POST", "/session/S1/wda/pressButton") => {
                assert_eq!(req.json()["name"], "volumeUp");
                ok(Value::Null)
            }
            ("POST", "/session/S1/wda/apps/state") => ok(json!(4)),
            ("GET", "/session/S1/wda/apps/list") => ok(json!([{"pid": 412, "bundleId": "com.apple.Preferences"}])),
            ("POST", "/session/S1/wda/apps/terminate") => ok(json!(true)),
            ("GET", "/session/S1/alert/text") => Reply::Json(404, json!({"value": {"error": "no such alert", "message": "An attempt was made to operate on a modal dialog when one was not open", "traceback": ""}})),
            ("GET", "/session/S1/orientation") => ok(json!("UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT")),
            ("POST", "/session/S1/orientation") => {
                assert_eq!(req.json()["orientation"], "LANDSCAPE");
                ok(Value::Null)
            }
            ("GET", "/session/S1/wda/locked") => ok(json!(false)),
            ("GET", "/session/S1/wda/activeAppInfo") => ok(json!({"pid": 412, "bundleId": "com.apple.Preferences", "name": "Settings", "processArguments": {}})),
            ("POST", "/session/S1/wda/getPasteboard") => ok(json!("aMOp")),
            ("POST", "/session/S1/wda/setPasteboard") => {
                assert_eq!(req.json()["content"], "aMOp");
                ok(Value::Null)
            }
            ("POST", "/session/S1/url") => {
                assert_eq!(req.json()["url"], "https://localhost/");
                ok(Value::Null)
            }
            ("POST", "/session/S1/appium/settings") => {
                assert_eq!(req.json()["settings"]["mjpegServerFramerate"], 30);
                ok(json!({}))
            }
            ("GET", "/session/GONE/window/size") => Reply::Json(404, json!({"value": {"error": "invalid session id", "message": "Session does not exist", "traceback": ""}})),
            ("DELETE", "/session/S1") => ok(Value::Null),
            _ => Reply::Json(404, json!({"value": {"error": "unknown command", "message": format!("Unhandled endpoint: {}", req.path), "traceback": ""}})),
        })
    }

    #[test]
    fn a_session_reads_the_screen_and_the_ui() {
        let server = fake();
        let wda = Wda::new(&server.url());
        let status = wda.wait_ready(Duration::from_secs(5)).unwrap();
        assert_eq!((status.os_name.as_str(), status.os_version.as_str(), status.bundle_id.as_deref()), ("iOS", "17.4", Some("com.example.WebDriverAgentRunner")));
        let s = wda.create_session(Some("com.apple.Preferences")).unwrap();
        assert_eq!(s.window_size().unwrap(), Size { width: 390.0, height: 844.0 });
        assert_eq!(s.screen().unwrap().scale, 3.0);
        assert_eq!(s.screenshot().unwrap(), [0x89, b'P', b'N', b'G', 0x0D, 0x0A]);
        let tree = s.source().unwrap();
        assert_eq!(tree.elements.len(), 7);
        s.tap_element(&tree, tree.elements[3].id).unwrap();
        assert_eq!(s.orientation().unwrap(), Orientation::LandscapeRight);
        assert!(!s.is_locked().unwrap());
        assert_eq!(s.alert_text().unwrap(), None);
        assert_eq!(s.app_state("com.apple.Preferences").unwrap(), AppState::Foreground);
        assert_eq!(s.running_apps().unwrap(), [RunningApp { bundle_id: "com.apple.Preferences".into(), pid: 412 }]);
        assert_eq!(s.active_app().unwrap(), ActiveApp { bundle_id: "com.apple.Preferences".into(), name: "Settings".into(), pid: 412 });
        assert_eq!(s.pasteboard().unwrap(), "hé");
        s.delete().unwrap();
    }

    #[test]
    fn a_session_drives_input_and_apps() {
        let server = fake();
        let s = Wda::new(&server.url()).create_session(Some("com.apple.Preferences")).unwrap();
        s.swipe(Point { x: 10.0, y: 600.0 }, Point { x: 10.0, y: 100.0 }, Duration::from_millis(300)).unwrap();
        s.pinch(Point { x: 195.0, y: 400.0 }, 50.0, 200.0, Duration::from_millis(300)).unwrap();
        let general = s.find(&Locator::AccessibilityId("General".into())).unwrap();
        s.click(&general).unwrap();
        s.type_text("hé!").unwrap();
        s.press(Button::VolumeUp).unwrap();
        assert!(s.terminate_app("com.apple.Preferences").unwrap());
        s.set_orientation(Orientation::LandscapeLeft).unwrap();
        s.configure_mjpeg(&MjpegSettings { framerate: Some(30), ..Default::default() }).unwrap();
        s.set_pasteboard("hé").unwrap();
        s.open_url("https://localhost/").unwrap();
    }

    #[test]
    fn webdriver_errors_and_transport_failures_are_typed() {
        let server = fake();
        let wda = Wda::new(&server.url());
        let s = wda.create_session(Some("com.apple.Preferences")).unwrap();
        assert!(matches!(s.find(&Locator::AccessibilityId("Nope".into())), Err(Error::Wda { code: WdaCode::NoSuchElement, .. })));
        let gone = Session { wda: wda.clone(), id: "GONE".into() };
        assert!(matches!(gone.window_size(), Err(Error::Wda { code: WdaCode::InvalidSession, .. })));
        drop(server);
        assert!(matches!(wda.status(), Err(Error::Transport(_))));
    }
}
