//! The local proxy (docs/architecture.md, "The local proxy"): one per profile, started by the
//! first `deskway mcp` or `deskway gateway`, so clients using it are the same AI
//! device on the same AI session. It holds the signaling socket, knows the account's devices, and
//! keeps one link per host in use (`link`), made on the first call to one of its devices and given
//! up when the host ends it (idle, stopped) or on `release`. A call for a device a host proxies
//! goes on that host's link and names the device (docs/devices.md).
//!
//! Its clients reach it on 127.0.0.1 at the port in `proxy.json`, and prove themselves with the
//! token there (a file only this user reads). One JSON line per request:
//! `{"id", "op": "devices"}`, `{"id", "op": "call", "device", "request"}` (an MCP
//! `tools/call`), `{"id", "op": "find", "device"}` (the id a name stands for now),
//! `{"id", "op": "release", "device"}`, `{"id", "op": "tunnel", "device", "port", "local_port"}`,
//! `{"id", "op": "tunnel_list", "device"}`, `{"id", "op": "tunnel_close", "device", "local_port"}`,
//! `{"id", "op": "quit"}` (signing out).
//! A gateway request can include an absolute `deadline`. Requests are answered
//! `{"id", "result"}` or `{"id", "error"}` before expiry. With no client and no call for 10
//! minutes the shared proxy leaves. A gateway that owns its proxy uses the same request queue
//! directly, in its own process.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, ErrorKind, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant, SystemTime};

use anyhow::{bail, Context, Result};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde_json::{json, Value};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message, WebSocket};
use wire::client::Client;
use wire::types::Reason;

use crate::keys::DeviceKey;
use crate::link::{self, LinkEvent, McpRequest, TunnelOp};
use crate::store::{Account, ProxyPlace};

const IDLE: Duration = Duration::from_secs(10 * 60);
const GOODBYE_WAIT: Duration = Duration::from_millis(300);
const REINSTALL: &str = "The server was upgraded and this deskway is too old, so in a browser signed in to your account, open My devices → Add an AI client and give the prompt to your AI again to reinstall deskway (your sign-in is kept and no new approval is needed).";

/// What a client asks of the proxy.
enum Request {
    Devices(Sender<Value>),
    /// The device a name stands for, for a tool that makes several calls to it.
    Find { device: String, reply: Sender<Value> },
    Call { device: String, request: Value, reply: Sender<Value> },
    CallerLeft(String),
    Release { device: String, reply: Sender<Value> },
    /// The device's tunnels, which its link keeps.
    Tunnel { device: String, op: TunnelOp, reply: Sender<Value> },
    /// Leave now, giving every host up.
    Quit(Sender<Value>),
}

impl Request {
    fn from_message(m: &Value, caller: &str, reply: Sender<Value>) -> Option<Self> {
        let device = || m["device"].as_str().unwrap_or_default().to_string();
        let port = |name: &str| m[name].as_u64().and_then(|n| u16::try_from(n).ok()).unwrap_or_default();
        let tunnel = |op| Self::Tunnel { device: device(), op, reply: reply.clone() };
        Some(match m["op"].as_str()? {
            "devices" => Self::Devices(reply),
            "find" => Self::Find { device: device(), reply },
            "release" => Self::Release { device: device(), reply },
            "call" => {
                let mut request = m["request"].clone();
                request.as_object_mut()?.insert("caller".into(), json!(caller));
                Self::Call { device: device(), request, reply }
            }
            "tunnel" => tunnel(TunnelOp::Open { port: port("port"), local: port("local_port") }),
            "tunnel_list" => tunnel(TunnelOp::List),
            "tunnel_close" => tunnel(TunnelOp::Close { local: port("local_port") }),
            "quit" => Self::Quit(reply),
            _ => return None,
        })
    }
}

type PendingRequest = (Request, Option<Instant>);

fn next_request(requests: &Receiver<PendingRequest>) -> Option<PendingRequest> {
    std::iter::from_fn(|| requests.try_recv().ok())
        .find(|(_, deadline)| deadline.is_none_or(|until| Instant::now() < until))
}

/// The account's devices as this AI client sees them (the server lists only those it could use);
/// `this_device`: the one it runs on (its screen shows this AI client's own windows);
/// `missing_tools`: what this AI client offers and the device does not carry out, based on the
/// tools its host reported.
fn devices(list: &Value) -> Value {
    Value::Array(
        list.as_array()
            .into_iter()
            .flatten()
            .map(|d| {
                let mut c = json!({ "id": d["id"], "name": d["name"], "host": d["host"], "os": d["os"], "form": d["form"], "access": d["access"],
                    "online": d["online"], "ai": d["ai"]["state"].as_str().unwrap_or("off"),
                    "in_use_by": d["ai"]["sessions"].as_array().map(Vec::as_slice).unwrap_or_default(), "this_device": d["here"].as_bool().unwrap_or(false) });
                if let Some(level) = d["ai"]["level"].as_str() {
                    c["level"] = json!(level);
                }
                for optional in ["problem", "link"] {
                    if !d[optional].is_null() {
                        c[optional] = d[optional].clone();
                    }
                }
                let (form, access) = (d["form"].as_str().unwrap_or("computer"), d["access"].as_str().unwrap_or("native"));
                let missing: Vec<&str> = wire::tools::all().iter().filter(|t| t.is_for(form, access))
                    .map(|t| t.spec.name.as_str()).filter(|t| !carries(d, t)).collect();
                if !missing.is_empty() {
                    c["missing_tools"] = json!(missing);
                }
                c
            })
            .collect(),
    )
}

/// Whether device `d` carries out tool `name`: as its host said; a computer that never
/// connected has said nothing and is left to answer for itself.
fn carries(d: &Value, name: &str) -> bool {
    d["tools"].as_array().is_none_or(|t| t.iter().any(|x| x == name))
}

/// The device `want` names, by its id, or by its name (any case) when no other device has it. A
/// name stands for the physical device: of two entries the account linked to stand in for each
/// other, it means the preferred one while that is online. An id always means that entry. Decided
/// once for each call: a call sent to one entry is never sent again to the other.
fn resolve<'a>(list: &'a Value, want: &str) -> Result<&'a Value, String> {
    let all = list.as_array().map(Vec::as_slice).unwrap_or_default();
    if let Some(d) = all.iter().find(|d| d["id"] == want) {
        return Ok(d);
    }
    let named: Vec<&Value> = all.iter().filter(|d| d["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(want))).collect();
    let one = match named.as_slice() {
        [one] => Some(*one),
        [a, b] if a["link"]["device"] == b["id"] => Some(*a),
        _ => None,
    };
    if let Some(one) = one.filter(|d| d["link"]["auto"] == true) {
        if let Some(other) = all.iter().find(|d| d["id"] == one["link"]["device"]) {
            let (preferred, spare) = if one["link"]["preferred"] == true { (one, other) } else { (other, one) };
            return Ok(if preferred["online"] == true || spare["online"] != true { preferred } else { spare });
        }
    }
    match named.as_slice() {
        [one] => Ok(one),
        [] => Err(format!("no device {want}: the account has {}", all.iter().filter_map(|d| d["name"].as_str()).collect::<Vec<_>>().join(", "))),
        _ => Err(format!("several devices are called {want}: use its id")),
    }
}

/// The refusal of a call whose device `resolve` did not find.
fn not_found(why: &str) -> Value {
    link::error_result("not_found", why, "Call devices for their ids.")
}

fn refused(e: &anyhow::Error, status: u16) -> bool {
    matches!(e.downcast_ref::<tungstenite::Error>(), Some(tungstenite::Error::Http(r)) if r.status() == status)
}

fn connect(a: &Account) -> Result<WebSocket<MaybeTlsStream<TcpStream>>> {
    let server = a.connection()?;
    let mut ws = server.websocket(&format!("/ws/client?v={}", wire::PROTOCOL_VERSION), |req| {
        req.headers_mut().insert("Cookie", a.cookies().parse().context("cookie header")?);
        // The server takes the socket only from its own origin.
        req.headers_mut().insert("Origin", server.url("").parse().context("origin header")?);
        Ok(())
    }).context("the signaling socket")?;
    let timeout = Some(Duration::from_millis(20));
    match ws.get_ref() {
        MaybeTlsStream::Plain(s) => s.set_read_timeout(timeout)?,
        MaybeTlsStream::NativeTls(s) => s.get_ref().set_read_timeout(timeout)?,
        _ => {}
    }
    ws.send(Message::text(text(&Client::Hello { version: wire::PROTOCOL_VERSION, caps: Vec::new(), build: None })))?;
    // Where this AI client runs, so the computer that is this machine says so (peer::here).
    if let Some(me) = peer::here::machine() {
        ws.send(Message::text(text(&Client::Locate { place: vec![me] })))?;
    }
    Ok(ws)
}

/// A signaling message as the socket carries it.
pub(crate) fn text(m: &Client) -> String {
    serde_json::to_string(m).expect("signaling messages serialize")
}

struct Hub {
    account: Account,
    key: Arc<DeviceKey>,
    list: Value,
    /// Host id -> its link's session and handle.
    links: HashMap<String, (String, Sender<LinkEvent>)>,
    out_tx: Sender<String>,
    ended_tx: Sender<(String, Option<Reason>)>,
    last_call: Instant,
}

impl Hub {
    fn on_server(&mut self, text: &str) {
        // A message this client does not know (a newer server's) is not for it.
        let Ok(m) = serde_json::from_str::<Client>(text) else { return };
        match m {
            Client::Devices { devices } => self.list = Value::Array(devices),
            m => {
                let Some(session) = m.session() else { return };
                if let Some((_, tx)) = self.links.values().find(|(s, _)| s == session) {
                    let _ = tx.send(LinkEvent::Signal(m));
                }
            }
        }
    }

    fn on_request(&mut self, r: Request, deadline: Option<Instant>) {
        self.last_call = Instant::now();
        match r {
            Request::Devices(reply) => {
                let _ = reply.send(devices(&self.list));
            }
            Request::Find { device, reply } => {
                let _ = reply.send(resolve(&self.list, &device).map_or_else(|e| not_found(&e), |d| json!({ "id": d["id"] })));
            }
            Request::CallerLeft(caller) => {
                for (_, tx) in self.links.values() {
                    let _ = tx.send(LinkEvent::Mcp(McpRequest::CallerLeft(caller.clone())));
                }
            }
            Request::Quit(_) => unreachable!("quitting is the connection's to do"),
            Request::Release { device, reply } => {
                let answer = match resolve(&self.list, &device) {
                    Ok(d) => {
                        if let Some((_, tx)) = d["host"].as_str().and_then(|host| self.links.remove(host)) {
                            let _ = tx.send(LinkEvent::Leave);
                        }
                        json!({ "released": d["name"] })
                    }
                    Err(e) => not_found(&e),
                };
                let _ = reply.send(answer);
            }
            Request::Tunnel { device, op, reply } => {
                // A tunnel is a computer's own, not that of a device it reaches.
                let link = match resolve(&self.list, &device) {
                    Ok(d) => d["host"].as_str().filter(|host| d["id"] == *host).and_then(|host| self.links.get(host)),
                    Err(e) => {
                        let _ = reply.send(not_found(&e));
                        return;
                    }
                };
                match link {
                    Some((_, tx)) => {
                        let _ = tx.send(LinkEvent::Tunnel { op, reply });
                    }
                    None => {
                        let _ = reply.send(op.without_link(&device));
                    }
                }
            }
            Request::Call { device, mut request, reply } => {
                let d = match resolve(&self.list, &device) {
                    Ok(d) => d.clone(),
                    Err(e) => {
                        let _ = reply.send(json!({ "jsonrpc": "2.0", "id": request["id"], "result": not_found(&e) }));
                        return;
                    }
                };
                let id = d["id"].as_str().unwrap_or_default().to_string();
                let name = d["name"].as_str().unwrap_or(&id).to_string();
                let tool = request["params"]["name"].as_str().unwrap_or_default();
                if !carries(&d, tool) {
                    let _ = reply.send(json!({ "jsonrpc": "2.0", "id": request["id"], "result": link::error_result("unsupported", &format!("{name} does not offer {tool}"), "Call devices to see which tools are missing.") }));
                    return;
                }
                let host = d["host"].as_str().unwrap_or(&id).to_string();
                if host != id {
                    request["device"] = json!(id);
                }
                if d["online"] != true {
                    let (code, message, next) = link::refusal(Some(Reason::Offline), &name);
                    let other = self.list.as_array().into_iter().flatten().find(|o| o["id"] == d["link"]["device"] && o["online"] == true);
                    let next = other.map_or(next.to_string(), |o| format!("{next} The same device is online as {}: look at its screen again before acting there.", o["id"].as_str().unwrap_or_default()));
                    let _ = reply.send(json!({ "jsonrpc": "2.0", "id": request["id"], "result": link::error_result(code, &message, &next) }));
                    return;
                }
                if !self.links.contains_key(&host) {
                    let host_name = self.list.as_array().into_iter().flatten().find(|h| h["id"] == host.as_str())
                        .and_then(|h| h["name"].as_str()).unwrap_or(&host).to_string();
                    self.open(&host, &host_name);
                }
                if let Some((_, tx)) = self.links.get(&host) {
                    let _ = tx.send(LinkEvent::Mcp(McpRequest::Call { request, reply, deadline }));
                }
            }
        }
    }

    /// A new link to host `id`, on its own thread.
    fn open(&mut self, id: &str, name: &str) {
        let session = URL_SAFE_NO_PAD.encode(wire::crypto::random::<16>());
        let (tx, rx) = channel();
        let p = link::Params { computer: id.to_string(), name: name.to_string(), session: session.clone(), out: self.out_tx.clone(), key: self.key.clone(), ended: self.ended_tx.clone() };
        let own = tx.clone();
        let started = std::thread::Builder::new().name(format!("link-{id}")).spawn(move || link::run(p, rx, own));
        if started.is_ok() {
            self.links.insert(id.to_string(), (session, tx));
        }
    }

    fn attach_all(&self) {
        for (id, (session, _)) in &self.links {
            let _ = self.out_tx.send(text(&Client::Attach { session: session.clone(), device: id.clone() }));
        }
    }

    fn release_all(&mut self) {
        for (_, (_, tx)) in self.links.drain() {
            let _ = tx.send(LinkEvent::Leave);
        }
    }
}

struct Caller {
    id: String,
    requests: Sender<PendingRequest>,
}

impl Caller {
    fn new(requests: Sender<PendingRequest>) -> Arc<Self> {
        Arc::new(Self { id: wire::crypto::hex(&wire::crypto::random::<16>()), requests })
    }
}

impl Drop for Caller {
    fn drop(&mut self) {
        let _ = self.requests.send((Request::CallerLeft(self.id.clone()), None));
    }
}

#[derive(Default)]
struct HttpCaller(Mutex<Weak<Caller>>);

impl HttpCaller {
    fn connect(&self, requests: &Sender<PendingRequest>) -> Arc<Caller> {
        let mut shared = self.0.lock().unwrap();
        if let Some(caller) = shared.upgrade() {
            return caller;
        }
        let caller = Caller::new(requests.clone());
        *shared = Arc::downgrade(&caller);
        caller
    }
}

/// Serves one client: its token first, then its requests, each answered before its deadline.
fn client(stream: TcpStream, token: String, requests: Sender<PendingRequest>, clients: Arc<AtomicUsize>, http: Arc<HttpCaller>) {
    clients.fetch_add(1, Ordering::SeqCst);
    let writer = Arc::new(Mutex::new(stream.try_clone().expect("clone a socket")));
    let mut lines = BufReader::new(stream).lines();
    let hello = lines.next().and_then(Result::ok).and_then(|l| serde_json::from_str::<Value>(&l).ok());
    if let Some(hello) = hello.filter(|v| v["token"] == token.as_str()) {
        let caller = if hello["http"] == true { http.connect(&requests) } else { Caller::new(requests.clone()) };
        for line in lines.map_while(Result::ok) {
            let Ok(m) = serde_json::from_str::<Value>(&line) else { continue };
            let deadline = match m.get("deadline") {
                Some(value) => {
                    let Ok(until) = serde_json::from_value::<SystemTime>(value.clone()) else { continue };
                    let now = Instant::now();
                    let Ok(remaining) = until.duration_since(SystemTime::now()) else { continue };
                    let Some(until) = now.checked_add(remaining) else { continue };
                    Some(until)
                }
                None => None,
            };
            let (reply, answer) = channel();
            let Some(r) = Request::from_message(&m, &caller.id, reply) else { continue };
            if requests.send((r, deadline)).is_err() {
                break;
            }
            let (writer, id) = (writer.clone(), m["id"].clone());
            std::thread::spawn(move || {
                let result = match deadline {
                    Some(until) => answer.recv_timeout(until.saturating_duration_since(Instant::now())),
                    None => answer.recv().map_err(|_| RecvTimeoutError::Disconnected),
                };
                if deadline.is_some_and(|until| Instant::now() >= until) {
                    return;
                }
                let line = match result {
                    Ok(result) => json!({ "id": id, "result": result }),
                    Err(RecvTimeoutError::Disconnected) => json!({ "id": id, "error": "the proxy is leaving" }),
                    Err(RecvTimeoutError::Timeout) => return,
                };
                let _ = writeln!(writer.lock().unwrap(), "{line}");
            });
        }
    }
    clients.fetch_sub(1, Ordering::SeqCst);
}

fn profile(dir: &Path) -> Result<(Account, Arc<DeviceKey>)> {
    let account = Account::load_from(dir)?;
    if !account.signed_in() {
        return Err(crate::store::SignInLost("not signed in: run `deskway login` first").into());
    }
    Ok((account, Arc::new(DeviceKey::load_or_create()?)))
}

/// Runs the shared proxy until it has had no client and no call for 10 minutes.
pub fn run() -> Result<()> {
    let (account, key) = profile(&crate::store::dir()?)?;
    let listener = TcpListener::bind("127.0.0.1:0").context("listen on this machine")?;
    let token = URL_SAFE_NO_PAD.encode(wire::crypto::random::<24>());
    ProxyPlace { port: listener.local_addr()?.port(), token: token.clone(), protocol: wire::PROTOCOL_VERSION }.save()?;
    let (req_tx, req_rx) = channel::<PendingRequest>();
    let clients = Arc::new(AtomicUsize::new(0));
    let c = clients.clone();
    let http = Arc::new(HttpCaller::default());
    std::thread::spawn(move || {
        for s in listener.incoming().flatten() {
            let (token, tx, c, http) = (token.clone(), req_tx.clone(), c.clone(), http.clone());
            std::thread::spawn(move || client(s, token, tx, c, http));
        }
    });
    run_profile(account, key, req_rx, &clients)
}

pub struct Owned {
    caller: Arc<Caller>,
    done: Receiver<Result<()>>,
    profile: PathBuf,
    account: Account,
    next_check: Instant,
}

impl Owned {
    pub fn start() -> Result<Self> {
        let profile_dir = crate::store::dir()?;
        let (account, key) = profile(&profile_dir)?;
        let (requests, receive) = channel();
        let (finished, done) = channel();
        let sign_in = account.clone();
        std::thread::Builder::new().spawn(move || {
            let _ = finished.send(run_profile(account, key, receive, &AtomicUsize::new(1)));
        })?;
        Ok(Self { caller: Caller::new(requests), done, profile: profile_dir, account: sign_in, next_check: Instant::now() })
    }

    pub fn check(&mut self) -> Result<()> {
        match self.done.try_recv() {
            Ok(result) => {
                result?;
                bail!("the owned proxy stopped");
            }
            Err(TryRecvError::Disconnected) => bail!("the owned proxy stopped unexpectedly"),
            Err(TryRecvError::Empty) => {}
        }
        // Keep checking even if the proxy worker is blocked in a signaling handshake.
        if Instant::now() >= self.next_check {
            self.account.check_sign_in(&Account::load_from(&self.profile)?)?;
            self.next_check = Instant::now() + Duration::from_millis(100);
        }
        Ok(())
    }

    pub fn requests(&self) -> impl Fn(Value, Instant) -> Result<Value> + Clone + Send + 'static {
        let caller = self.caller.clone();
        move |m, until| {
            let (reply, answer) = channel();
            let request = Request::from_message(&m, &caller.id, reply).context("unknown proxy operation")?;
            caller.requests.send((request, Some(until))).ok().context("the proxy stopped")?;
            answer.recv_timeout(until.saturating_duration_since(Instant::now())).context("waiting for the proxy")
        }
    }

    pub fn stop(self) -> Result<()> {
        // Let active links send their goodbyes. A blocked signaling connection cannot delay exit.
        let _ = self.caller.requests.send((Request::Quit(channel().0), None));
        self.done.recv_timeout(Duration::from_secs(2)).unwrap_or(Ok(()))
    }
}

fn run_profile(account: Account, key: Arc<DeviceKey>, req_rx: Receiver<PendingRequest>, clients: &AtomicUsize) -> Result<()> {
    let (out_tx, out_rx) = channel::<String>();
    let (ended_tx, ended_rx) = channel();
    let mut hub = Hub { account, key, list: Value::Null, links: HashMap::new(), out_tx, ended_tx, last_call: Instant::now() };
    let mut delay = Duration::from_secs(1);
    let mut incompatible = false;
    loop {
        match connect(&hub.account) {
            Ok(mut ws) => {
                delay = Duration::from_secs(1);
                incompatible = false;
                hub.attach_all();
                if let Err(e) = serve(&mut ws, &mut hub, &req_rx, &out_rx, &ended_rx, clients) {
                    eprintln!("signaling lost: {e:#}");
                } else {
                    return Ok(());
                }
            }
            // The session has ended (it lasts 30 days): this device signs in again with its key.
            // Refused (removed in My devices, or another server's account), the proxy leaves:
            // only `deskway login` can sign it in again.
            Err(e) if refused(&e, 401) => match crate::account::renew(&mut hub.account) {
                Ok(()) => continue,
                Err(r) => {
                    if !hub.links.is_empty() {
                        hub.release_all();
                        std::thread::sleep(GOODBYE_WAIT);
                    }
                    return Err(r).context("cannot renew the profile sign-in");
                }
            },
            Err(e) if refused(&e, 426) => {
                eprintln!("{REINSTALL}");
                hub.release_all();
                incompatible = true;
            }
            Err(e) => eprintln!("cannot reach the server: {e:#}"),
        }
        if clients.load(Ordering::SeqCst) == 0 && hub.links.is_empty() && hub.last_call.elapsed() > IDLE {
            return Ok(());
        }
        if incompatible {
            if answer_incompatible_requests(&req_rx, &mut hub.last_call, delay) {
                return Ok(());
            }
        } else {
            std::thread::sleep(delay);
        }
        delay = (delay * 2).min(Duration::from_secs(30));
    }
}

/// Answers requests until the next connection attempt. Returns true when the proxy should exit.
fn answer_incompatible_requests(requests: &Receiver<PendingRequest>, last_call: &mut Instant, delay: Duration) -> bool {
    let retry = Instant::now() + delay;
    let result = link::error_result("upgrade_required", REINSTALL, "");
    while let Some(time) = retry.checked_duration_since(Instant::now()) {
        let (request, deadline) = match requests.recv_timeout(time) {
            Ok(pending) => pending,
            Err(RecvTimeoutError::Timeout) => break,
            Err(RecvTimeoutError::Disconnected) => return true,
        };
        if deadline.is_some_and(|until| Instant::now() >= until) {
            continue;
        }
        *last_call = Instant::now();
        match request {
            Request::Quit(reply) => {
                let _ = reply.send(json!({ "quit": true }));
                return true;
            }
            Request::Call { request, reply, .. } => {
                let _ = reply.send(crate::mcp::reply(&request["id"], result.clone()));
            }
            Request::CallerLeft(_) => {}
            Request::Devices(reply) | Request::Find { reply, .. } | Request::Release { reply, .. } | Request::Tunnel { reply, .. } => {
                let _ = reply.send(result.clone());
            }
        }
    }
    false
}

/// One signaling connection's life. Ok when the proxy should leave.
fn serve(ws: &mut WebSocket<MaybeTlsStream<TcpStream>>, hub: &mut Hub, requests: &Receiver<PendingRequest>, out: &Receiver<String>, ended: &Receiver<(String, Option<Reason>)>, clients: &AtomicUsize) -> Result<()> {
    loop {
        match ws.read() {
            Ok(Message::Text(t)) => hub.on_server(t.as_str()),
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(e) => return Err(e.into()),
        }
        // A call waits for the device list, which comes right after connecting.
        if !hub.list.is_null() {
            while let Some((r, deadline)) = next_request(requests) {
                if let Request::Quit(reply) = r {
                    hub.release_all();
                    let _ = reply.send(json!({ "quit": true }));
                    // The links' goodbyes go out before the socket closes.
                    std::thread::sleep(GOODBYE_WAIT);
                    while let Ok(m) = out.try_recv() {
                        ws.send(Message::text(m))?;
                    }
                    let _ = ws.close(None);
                    return Ok(());
                }
                hub.on_request(r, deadline);
            }
        }
        // No AI client is connected any more (it quit, was closed or crashed): the computers it
        // held are given up now, not after 10 idle minutes, so nobody sees an AI there that is gone.
        if clients.load(Ordering::SeqCst) == 0 && !hub.links.is_empty() {
            hub.release_all();
        }
        while let Ok((session, why)) = ended.try_recv() {
            hub.links.retain(|_, (s, _)| *s != session);
            eprintln!("a link ended: {}", why.map_or("left", |r| r.as_str()));
        }
        while let Ok(m) = out.try_recv() {
            ws.send(Message::text(m))?;
        }
        if clients.load(Ordering::SeqCst) == 0 && hub.links.is_empty() && hub.last_call.elapsed() > IDLE {
            let _ = ws.close(None);
            return Ok(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_protocol_refusal_tells_the_ai_client_how_to_reinstall() {
        let upstream = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let account = Account { server: format!("http://{}", upstream.server_addr()), ..Account::default() };
        let (requests, recv) = channel();
        let proxy = std::thread::spawn(move || {
            run_profile(account, Arc::new(DeviceKey::generate().unwrap()), recv, &AtomicUsize::new(1))
        });
        let request = upstream.recv_timeout(Duration::from_secs(5)).unwrap().unwrap();
        assert_eq!(request.url(), format!("/ws/client?v={}", wire::PROTOCOL_VERSION));
        request.respond(tiny_http::Response::empty(426)).unwrap();

        let call = json!({"id": 1, "method": "tools/call", "params": {"name": "devices"}});
        let response = crate::stdio::handle(&call, |m| {
            let (reply, answer) = channel();
            requests.send((Request::from_message(&m, "test", reply).unwrap(), None)).unwrap();
            Ok(answer.recv_timeout(Duration::from_secs(5))?)
        }).unwrap();
        assert_eq!(response["result"]["isError"], true);
        assert_eq!(response["result"]["structuredContent"]["error"], "upgrade_required");
        assert_eq!(response["result"]["content"][0]["text"], REINSTALL);

        let (reply, answer) = channel();
        requests.send((Request::Quit(reply), None)).unwrap();
        assert_eq!(answer.recv_timeout(Duration::from_secs(5)).unwrap(), json!({ "quit": true }));
        proxy.join().unwrap().unwrap();
    }

    #[test]
    fn expired_calls_are_not_dispatched_when_signaling_returns() {
        let (tx, rx) = channel();
        let deadline = Instant::now() + Duration::from_millis(10);
        let (reply, expired) = channel();
        tx.send((Request::Call { device: "Desk".into(), request: json!({"id": 1}), reply }, Some(deadline))).unwrap();
        for (id, deadline) in [(2, Some(deadline + Duration::from_secs(60))), (3, None)] {
            let (reply, _) = channel();
            tx.send((Request::Call { device: "Desk".into(), request: json!({"id": id}), reply }, deadline)).unwrap();
        }
        std::thread::sleep(deadline.saturating_duration_since(Instant::now()));
        for id in [2, 3] {
            let Some((Request::Call { request, .. }, _)) = next_request(&rx) else { panic!("expected a call") };
            assert_eq!(request["id"], id);
        }
        assert!(next_request(&rx).is_none());
        assert_eq!(expired.try_recv(), Err(std::sync::mpsc::TryRecvError::Disconnected));
    }

    #[test]
    fn server_messages_fill_the_hub_or_reach_their_session_s_link() {
        let (out_tx, _) = channel();
        let (ended_tx, _) = channel();
        let (link, heard) = channel();
        let mut hub = Hub {
            account: Account::default(), key: Arc::new(DeviceKey::generate().unwrap()), list: Value::Null,
            links: HashMap::from([("H1".to_string(), ("s1".to_string(), link))]), out_tx, ended_tx, last_call: Instant::now(),
        };
        hub.on_server(r#"{"type":"devices","devices":[{"id":"H1"}]}"#);
        assert_eq!(hub.list, json!([{ "id": "H1" }]));
        for (text, delivered) in [
            (r#"{"type":"bye","session":"s1","reason":"ai_off"}"#, true),
            (r#"{"type":"ice","session":"s1","epoch":2,"ice":[{"urls":["stun:192.0.2.1"]}]}"#, true),
            (r#"{"type":"bye","session":"s2","reason":"ai_off"}"#, false),
            (r#"{"type":"something-newer","session":"s1"}"#, false),
            ("not json", false),
        ] {
            hub.on_server(text);
            assert_eq!(heard.try_recv().is_ok(), delivered, "{text}");
        }
    }

    #[test]
    fn a_device_is_named_by_its_id_or_its_one_name() {
        let list = json!([{ "id": "H1", "name": "Desk" }, { "id": "H2", "name": "Mac" }, { "id": "H3", "name": "mac" }]);
        assert_eq!(resolve(&list, "H2").unwrap()["id"], "H2");
        assert_eq!(resolve(&list, "desk").unwrap()["id"], "H1", "any case");
        assert!(resolve(&list, "MAC").unwrap_err().contains("several"));
        assert!(resolve(&list, "Laptop").unwrap_err().contains("Desk, Mac, mac"));
    }

    /// The app's entry A is preferred to the ADB entry B of the same phone.
    #[test]
    fn a_name_means_the_linked_entry_that_can_be_used() {
        for (names, auto, online, want, got) in [
            (["Pixel", "Pixel"], true, [true, true], "Pixel", Some("A")),
            (["Pixel", "Pixel"], true, [false, true], "Pixel", Some("B")),
            (["Pixel", "Pixel"], true, [false, false], "Pixel", Some("A")),
            (["Pixel", "Pixel 8"], true, [true, true], "pixel 8", Some("A")),
            (["Pixel", "Pixel 8"], true, [false, true], "pixel", Some("B")),
            (["Pixel", "Pixel 8"], false, [false, true], "pixel", Some("A")),
            (["Pixel", "Pixel"], false, [false, true], "Pixel", None),
            (["Pixel", "Pixel"], true, [false, true], "A", Some("A")),
        ] {
            let entry = |i: usize| {
                let (id, other) = [("A", "B"), ("B", "A")][i];
                json!({ "id": id, "name": (names[i]), "online": (online[i]), "link": { "device": other, "preferred": (i == 0), "auto": auto } })
            };
            // In either order in the list.
            for list in [json!([entry(0), entry(1)]), json!([entry(1), entry(0)])] {
                assert_eq!(resolve(&list, want).ok().and_then(|d| d["id"].as_str()), got, "{want} of {list}");
            }
        }
        // The other entry is not one this client may use: only its own is known.
        let alone = json!([{ "id": "B", "name": "Pixel", "online": true, "link": { "device": "A", "preferred": false, "auto": true } }]);
        assert_eq!(resolve(&alone, "Pixel").unwrap()["id"], "B");
    }

    #[test]
    fn the_proxy_stamps_calls_and_releases_each_caller() {
        let (tx, rx) = channel();
        let http = HttpCaller::default();
        let local = Caller::new(tx.clone());
        let gateway = http.connect(&tx);
        let second_gateway = http.connect(&tx);
        assert_eq!(gateway.id, second_gateway.id);
        assert_ne!(gateway.id, local.id);
        for caller in [&local, &gateway] {
            let m = json!({"op":"call", "device":"desk", "request":{"id":1,"caller":"from_mcp"}});
            let Some(Request::Call { request, .. }) = Request::from_message(&m, &caller.id, channel().0) else { panic!("expected a call") };
            assert_eq!(request["caller"], caller.id);
            assert!(wire::mcp::valid_caller(&caller.id));
        }
        drop(second_gateway);
        assert!(rx.try_recv().is_err());
        for caller in [local, gateway] {
            let id = caller.id.clone();
            drop(caller);
            assert!(matches!(rx.try_recv(), Ok((Request::CallerLeft(left), None)) if left == id));
        }
    }

    #[test]
    fn a_proxied_devices_calls_go_on_its_hosts_link_and_tunnels_are_the_hosts() {
        let (out_tx, _) = channel();
        let (ended_tx, _) = channel();
        let (link, heard) = channel();
        let mut hub = Hub {
            account: Account::default(), key: Arc::new(DeviceKey::generate().unwrap()), list: json!([
                { "id": "H1", "host": "H1", "name": "Desk", "online": true },
                { "id": "P1", "host": "H1", "name": "Pixel", "online": true },
                { "id": "P2", "host": "H1", "name": "Tablet", "online": false, "problem": "unauthorized" },
            ]),
            links: HashMap::from([("H1".to_string(), ("s1".to_string(), link))]), out_tx, ended_tx, last_call: Instant::now(),
        };
        let call = |hub: &mut Hub, device: &str| {
            let (reply, answer) = channel();
            hub.on_request(Request::Call { device: device.into(), request: json!({"id": 1, "params": {"name": "screenshot"}}), reply }, None);
            answer
        };
        for (device, named) in [("Pixel", Some("P1")), ("Desk", None)] {
            let _answer = call(&mut hub, device);
            let Ok(LinkEvent::Mcp(McpRequest::Call { request, .. })) = heard.try_recv() else { panic!("{device}: not sent on the host's link") };
            assert_eq!(request.get("device").and_then(Value::as_str), named, "{device}");
        }
        let answer = call(&mut hub, "Tablet").try_recv().unwrap();
        assert_eq!(answer["result"]["structuredContent"]["error"], "offline");
        assert!(heard.try_recv().is_err(), "an offline device is not asked");
        assert_eq!(hub.links.len(), 1, "no link of its own for a proxied device");

        let mut tunnels = |device: &str, op: TunnelOp| {
            let (reply, answer) = channel();
            hub.on_request(Request::Tunnel { device: device.into(), op, reply }, None);
            answer.try_recv()
        };
        assert_eq!(tunnels("Pixel", TunnelOp::List).unwrap(), json!([]), "the computer's tunnels are not its phone's");
        assert_eq!(tunnels("Pixel", TunnelOp::Close { local: 80 }).unwrap()["structuredContent"]["error"], "not_found");
        assert!(tunnels("Desk", TunnelOp::List).is_err(), "the computer's link answers");
        assert!(matches!(heard.try_recv(), Ok(LinkEvent::Tunnel { op: TunnelOp::List, .. })));
    }

    #[test]
    fn the_devices_list_says_what_ai_may_do_on_each() {
        let all: Vec<&str> = wire::tools::all().iter().map(|t| t.spec.name.as_str()).collect();
        let older: Vec<&str> = all.iter().copied().filter(|t| *t != "ui_tree").collect();
        let list = json!([
            { "id": "H1", "name": "Desk", "os": "windows", "online": true, "here": true, "tools": all, "ai": { "state": "on", "level": "basic", "sessions": [{"name":"Claude","since":1},{"name":"Cursor","since":2}], "admin": false, "ts": 1 } },
            { "id": "H2", "name": "Mac", "os": "macos", "online": false },
            { "id": "H3", "name": "Old", "os": "windows", "online": true, "tools": older },
        ]);
        let c = devices(&list);
        assert_eq!((c[0]["ai"].as_str(), c[0]["this_device"].as_bool(), c[0]["level"].as_str()), (Some("on"), Some(true), Some("basic")));
        assert_eq!(c[0]["in_use_by"], list[0]["ai"]["sessions"]);
        assert_eq!(c[1]["in_use_by"], json!([]));
        assert_eq!((c[1]["ai"].as_str(), c[1]["this_device"].as_bool(), c[1].get("level")), (Some("off"), Some(false), None));
        assert!(c[0].get("missing_tools").is_none() && c[1].get("missing_tools").is_none(), "all there, or not said");
        assert_eq!(c[2]["missing_tools"], json!(["ui_tree"]));
        // A phone is not missing a computer's tools, nor a computer a phone's; only a phone that
        // runs a host itself could keep an audit record.
        for (access, missing) in [("adb", json!(["logs"])), ("native", json!(["audit_read", "logs"]))] {
            let tools: Vec<&str> = wire::tools::all().iter().filter(|t| t.is_for("phone", access) && !["audit_read", "logs"].contains(&t.spec.name.as_str())).map(|t| t.spec.name.as_str()).collect();
            let phones = devices(&json!([{ "id": "P1", "name": "Pixel", "form": "phone", "access": access, "online": true, "tools": tools }]));
            assert_eq!(phones[0]["missing_tools"], missing, "{access}");
        }
        // (computer, tool) -> carried out, as far as this end knows
        for (d, tool, want) in [(0, "ui_tree", true), (2, "ui_tree", false), (2, "run", true), (1, "ui_tree", true)] {
            assert_eq!(carries(&list[d], tool), want, "{} {tool}", list[d]["name"]);
        }
    }
}
