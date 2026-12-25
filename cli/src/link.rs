//! One connection from this AI client to one computer (docs/session-lifecycle.md, the end that
//! starts a session; docs/architecture.md, "The channel"). It asks for a nonce, offers data
//! channels only ("control" and "ai"), signs the offer with the device key, checks the
//! computer's signed answer against the host key pinned for it, and then carries MCP requests
//! in frames until the session ends. The network paths and the state machine are the ones the
//! computer uses (`peer`); restarting ICE is this end's, as it is the page's. A tunnel listens
//! on this machine's loopback and carries each connection on a channel of its own
//! (`peer::pipe`) to the port the computer allowed; it lasts until it is closed, or as long as
//! the link.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use p256::ecdsa::signature::Verifier;
use p256::pkcs8::DecodePublicKey;
use peer::net::Net;
use peer::outbox::Outbox;
use peer::pipe::{PipeEvent, Pipes};
use peer::state::{ice_signal, Action, End, Machine, Signal};
use peer::NetEvent;
use serde_json::{json, Value};
use str0m::change::{SdpAnswer, SdpPendingOffer};
use str0m::channel::{ChannelConfig, ChannelId};
use str0m::{Candidate, Event, Input, Output, Rtc};
use wire::control::Control;
use wire::mcp::{frames, Joiner};
use wire::client::Client;
use wire::types::{AuthKind, IceCandidate, IceServer, OfferAuth, Reason};

use crate::keys::DeviceKey;

/// What a link hears.
pub enum LinkEvent {
    Net(NetEvent),
    /// A signaling message for this session, from the server.
    Signal(Client),
    Mcp(McpRequest),
    /// Give the computer up (release, or the proxy quitting).
    Leave,
    /// What a client asks of this link's tunnels.
    Tunnel { op: TunnelOp, reply: Sender<Value> },
    /// A connection to the tunnel at this machine's port `local`.
    Accepted { local: u16, socket: TcpStream },
    /// A tunnel's connection gave bytes, or closed.
    Pipe(PipeEvent),
}

pub enum TunnelOp {
    /// Listen on this machine's port `local` (any, when 0) for the computer's port `port`,
    /// which it allowed; the answer says where.
    Open { port: u16, local: u16 },
    List,
    /// Close the one at this machine's port `local`, and its connections.
    Close { local: u16 },
}

impl TunnelOp {
    /// The answer when no link to the computer is up: it has no tunnels.
    pub fn without_link(&self, device: &str) -> Value {
        match self {
            TunnelOp::Open { .. } => error_result("ended", &format!("no connection to {device} now"), "Call tunnel again."),
            TunnelOp::List => json!([]),
            TunnelOp::Close { local } => no_tunnel(*local),
        }
    }
}

fn no_tunnel(local: u16) -> Value {
    error_result("not_found", &format!("no tunnel listens on port {local} here"), "Call tunnel_list for the ones open.")
}

/// A tunnel this end listens for.
struct Tunnel {
    /// The computer's port.
    port: u16,
    stop: Arc<AtomicBool>,
    listener: std::thread::JoinHandle<()>,
    /// The channels of its connections, opening or joined; ended ones go when the next comes.
    connections: Vec<ChannelId>,
}

impl From<NetEvent> for LinkEvent {
    fn from(e: NetEvent) -> LinkEvent {
        LinkEvent::Net(e)
    }
}

impl From<PipeEvent> for LinkEvent {
    fn from(e: PipeEvent) -> LinkEvent {
        LinkEvent::Pipe(e)
    }
}

/// What starts a link.
pub struct Params {
    /// The computer's id, which signaling and the pinned key go by.
    pub computer: String,
    /// Its name, which messages say.
    pub name: String,
    pub session: String,
    /// Signaling messages to send.
    pub out: Sender<String>,
    pub key: Arc<DeviceKey>,
    /// Told when the link is over, with why (`None`: this end left).
    pub ended: Sender<(String, Option<Reason>)>,
}

fn send(out: &Sender<String>, m: Client) {
    let _ = out.send(crate::proxy::text(&m));
}

/// Why calls on a link that ended get no answer, in words for the AI client.
pub fn refusal(reason: Option<Reason>, computer: &str) -> (&'static str, String, &'static str) {
    match reason {
        Some(Reason::AiOff) => ("ai_off", format!("AI control is not allowed now on {computer} or any device it provides: never turned on, turned off, or stopped there"), "A person turns on Allow AI control for the device in My devices."),
        Some(Reason::RemoteOff) => ("remote_off", format!("remote access is off on {computer}"), "A person at the computer turns on Allow remote connections in Deskway Host."),
        Some(Reason::Full) => ("full", format!("{computer} already has {} AI sessions", wire::MAX_AI_SESSIONS), "Wait for an AI session to end or ask the person to disconnect one, then try again."),
        Some(Reason::SyncPending) => ("sync_pending", format!("{computer} is syncing its access settings"), "Try connecting again in a moment."),
        Some(Reason::Auth) => ("auth", format!("{computer} did not accept this AI client's signature"), "Sign in again: deskway login."),
        Some(Reason::Offline) | Some(Reason::Gone) => ("offline", format!("{computer} is offline"), "Try again once it is online."),
        Some(Reason::Idle) => ("idle", format!("the AI session on {computer} ended after 10 minutes without a tool call. Programs started there keep running"), "Call any tool to connect again. Use proc_list to find programs and proc_read for their output and exit code."),
        Some(Reason::Forbidden) => ("forbidden", format!("{computer} refused this AI client"), "Check that the account owns it and AI is allowed on it."),
        Some(Reason::Permissions) => ("permissions", format!("{computer} cannot take a session now (its permissions)"), "A person at the computer grants Deskway what it asks for."),
        Some(Reason::NoUserSession) => ("no_user_session", format!("nobody is signed in to Windows on {computer}"), "Sign in to Windows at the computer first."),
        Some(Reason::PanelUnavailable) => ("panel_unavailable", format!("Deskway Host cannot show that {computer} is being controlled"), "Try connecting again in a moment."),
        Some(Reason::Ended) | Some(Reason::Taken) => ("ended", format!("the session on {computer} was ended there"), "Call the tool again to connect again."),
        Some(r) => ("failed", format!("the connection to {computer} ended ({})", r.as_str()), "Try again; check this machine's network."),
        None => ("left", "the connection was given up here".into(), "Call the tool again."),
    }
}

/// An MCP error result, as a tool's would be.
pub fn error_result(code: &str, message: &str, next: &str) -> Value {
    let text = if next.is_empty() { message.to_string() } else { format!("{code}: {message} Next: {next}") };
    json!({ "content": [{ "type": "text", "text": text }], "structuredContent": { "error": code, "message": message, "next": next }, "isError": true })
}

fn call_refusal(code: &str, message: &str, next: &str, sent: bool) -> Value {
    if sent {
        error_result(
            code,
            &format!("{message}. The call may have been carried out on the computer."),
            &format!("Programs it started keep running. Check proc_list (mine) before repeating the call. {next}"),
        )
    } else {
        error_result(code, message, next)
    }
}

/// The computer's signature over both descriptions holds, with its key `hk`.
fn answer_signed(host: &str, session: &str, offer: &str, answer: &str, hk: &str, sig: &str) -> bool {
    let (Ok(der), Ok(sig)) = (STANDARD.decode(hk), STANDARD.decode(sig)) else { return false };
    let (Ok(key), Ok(sig)) = (p256::ecdsa::VerifyingKey::from_public_key_der(&der), p256::ecdsa::Signature::from_slice(&sig)) else { return false };
    key.verify(wire::challenge::answer_v1(host, session, offer, answer).as_bytes(), &sig).is_ok()
}

const ICE_REFRESH: Duration = Duration::from_secs(1);
const RESTART_INTERVAL: Duration = Duration::from_secs(10);

enum Refresh {
    Idle,
    Waiting { epoch: u32, until: Instant },
}

pub enum McpRequest {
    Call { request: Value, reply: Sender<Value>, deadline: Option<Instant> },
    CallerLeft(String),
}

/// A tunnel as a client is told of it.
fn tunnel_row(local: u16, port: u16) -> Value {
    json!({ "port": port, "local_port": local, "connect_to": format!("127.0.0.1:{local}") })
}

struct Link {
    p: Params,
    machine: Machine,
    epoch: u32,
    /// The offer of the negotiation under way, and its description (to check the answer's
    /// signature).
    pending: Option<(SdpPendingOffer, String)>,
    control: ChannelId,
    ai: ChannelId,
    joiner: Joiner,
    /// Requests waiting for the session to be Active, and those sent, by the id given here.
    queued: VecDeque<McpRequest>,
    /// The "ai" channel is open: requests can go (it opens after, or before, "control").
    ai_open: bool,
    waiting: HashMap<u64, (Value, Sender<Value>)>,
    /// Requests' frames the "ai" channel has not taken yet.
    outbox: Outbox,
    /// This link's own queue, where tunnels' connections arrive.
    own: Sender<LinkEvent>,
    /// Tunnels by this machine's port, their connections whose channel is opening, and those joined.
    tunnels: BTreeMap<u16, Tunnel>,
    opening: HashMap<ChannelId, TcpStream>,
    pipes: Pipes,
    next_id: u64,
    restarted: Option<Instant>,
    refresh: Refresh,
    started: Instant,
}

impl Link {
    fn log(&self, what: std::fmt::Arguments) {
        eprintln!("[{} {:>5} ms] {what}", self.p.computer, self.started.elapsed().as_millis());
    }

    /// Feeds the state machine and carries out what it decides. True once over.
    fn signal(&mut self, rtc: &mut Rtc, s: Signal) -> bool {
        for a in self.machine.handle(s, Instant::now()) {
            match a {
                Action::SendEnd(End { reason, .. }) => {
                    let text = serde_json::to_vec(&Control::End { reason, by: None, same: None }).expect("end serializes");
                    if let Some(mut ch) = rtc.channel(self.control) {
                        let _ = ch.write(false, &text);
                    }
                }
                Action::SendBye(End { reason, .. }) => send(&self.p.out, Client::bye(self.p.session.clone(), reason)),
                Action::ReleaseInput | Action::Close => {}
            }
        }
        self.flush(rtc);
        self.machine.ended()
    }

    fn ready(&self) -> bool {
        self.ai_open && self.machine.active()
    }

    /// Requests held until the link was ready go now.
    fn flush(&mut self, rtc: &mut Rtc) {
        while self.ready() {
            match self.queued.pop_front() {
                Some(McpRequest::Call { request, reply, deadline }) => self.call(rtc, request, reply, deadline),
                Some(McpRequest::CallerLeft(caller)) => {
                    let text = json!({ "jsonrpc": "2.0", "method": wire::mcp::CALLER_LEFT, "caller": caller });
                    for frame in frames(&text.to_string()) {
                        self.outbox.send(rtc, self.ai, frame);
                    }
                }
                None => break,
            }
        }
    }

    fn call(&mut self, rtc: &mut Rtc, mut req: Value, reply: Sender<Value>, deadline: Option<Instant>) {
        self.next_id += 1;
        let id = self.next_id;
        let theirs = req.get("id").cloned().unwrap_or(Value::Null);
        req["id"] = json!(id);
        req["jsonrpc"] = json!("2.0");
        let text = req.to_string();
        if text.len() > wire::mcp::MAX_MESSAGE {
            let _ = reply.send(json!({ "jsonrpc": "2.0", "id": theirs, "result": error_result("too_large", &format!("the request is {} bytes; a message is at most {}", text.len(), wire::mcp::MAX_MESSAGE), "Send less at once (fs_write a file in parts, with append).") }));
            return;
        }
        let frames = frames(&text);
        if deadline.is_some_and(|until| Instant::now() >= until) {
            return;
        }
        for f in frames {
            self.outbox.send(rtc, self.ai, f);
        }
        self.waiting.insert(id, (theirs, reply));
    }

    /// An answer from the computer: back to whoever asked, with their id.
    fn answered(&mut self, text: &str) {
        let Ok(mut v) = serde_json::from_str::<Value>(text) else { return };
        let Some(id) = v["id"].as_u64() else { return };
        if let Some((theirs, reply)) = self.waiting.remove(&id) {
            v["id"] = theirs;
            let _ = reply.send(v);
        }
    }

    fn tunnel(&mut self, rtc: &mut Rtc, op: TunnelOp) -> Value {
        match op {
            TunnelOp::Open { port, local } => match self.listen(port, local) {
                Ok(at) => tunnel_row(at, port),
                Err(e) => error_result("local", &format!("cannot listen on port {local} here: {e}"), "Pick another local_port, or leave it out."),
            },
            TunnelOp::List => self.tunnels.iter().map(|(&local, t)| tunnel_row(local, t.port)).collect(),
            TunnelOp::Close { local } => {
                let Some(tunnel) = self.tunnels.remove(&local) else { return no_tunnel(local) };
                tunnel.stop.store(true, Ordering::Relaxed);
                for id in tunnel.connections {
                    // One still opening has no stream to close yet: it closes as it opens.
                    self.opening.remove(&id);
                    self.pipes.close(rtc, id);
                }
                // The port is free again once the listener is gone, at its next look at `stop`.
                let _ = tunnel.listener.join();
                self.log(format_args!("tunnel: 127.0.0.1:{local} closed"));
                json!({ "closed": local })
            }
        }
    }

    /// Listens here for a tunnel to the computer's `port`, on a thread that hands each
    /// connection to the link until the tunnel closes or the link ends. Answers with the port here.
    fn listen(&mut self, port: u16, local: u16) -> std::io::Result<u16> {
        let listener = TcpListener::bind(("127.0.0.1", local))?;
        listener.set_nonblocking(true)?;
        let at = listener.local_addr()?.port();
        let stop = Arc::new(AtomicBool::new(false));
        let (tx, stopped) = (self.own.clone(), stop.clone());
        let listener = std::thread::spawn(move || {
            while !stopped.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((socket, _)) => {
                        let _ = socket.set_nonblocking(false);
                        if tx.send(LinkEvent::Accepted { local: at, socket }).is_err() {
                            break;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(50)),
                    Err(_) => break,
                }
            }
        });
        self.tunnels.insert(at, Tunnel { port, stop, listener, connections: Vec::new() });
        self.log(format_args!("tunnel: 127.0.0.1:{at} here to port {port} there"));
        Ok(at)
    }

    /// A connection to a tunnel: a channel of its own, joined once it opens. One that came as
    /// its tunnel closed is dropped.
    fn accepted(&mut self, rtc: &mut Rtc, local: u16, socket: TcpStream) {
        if !self.machine.active() {
            return;
        }
        let Some(tunnel) = self.tunnels.get_mut(&local) else { return };
        let id = rtc.direct_api().create_data_channel(ChannelConfig { label: peer::pipe::label(tunnel.port), ..Default::default() });
        tunnel.connections.retain(|id| self.opening.contains_key(id) || self.pipes.has(*id));
        tunnel.connections.push(id);
        self.opening.insert(id, socket);
    }

    /// The link is over: every request it still holds gets why as its answer.
    fn refuse_all(&mut self, reason: Option<Reason>) {
        let (code, message, next) = refusal(reason, &self.p.name);
        let queued = call_refusal(code, &message, next, false);
        for request in self.queued.drain(..) {
            if let McpRequest::Call { request, reply, .. } = request {
                let _ = reply.send(json!({ "jsonrpc": "2.0", "id": request["id"], "result": queued }));
            }
        }
        let waiting = call_refusal(code, &message, next, true);
        for (_, (id, reply)) in self.waiting.drain() {
            let _ = reply.send(json!({ "jsonrpc": "2.0", "id": id, "result": waiting }));
        }
    }

    fn offer_candidate(&self, rtc: &mut Rtc, c: Candidate) -> bool {
        let Some(c) = rtc.add_local_candidate(c) else {
            return false;
        };
        let sdp = c.to_sdp_string();
        let candidate = IceCandidate { candidate: sdp, sdp_mid: None, sdp_m_line_index: Some(0), username_fragment: None };
        send(&self.p.out, Client::Candidate { session: self.p.session.clone(), candidate });
        true
    }

    /// The path is lost: a new negotiation on the same connection, after finding this machine's
    /// addresses again.
    fn restart(&mut self, rtc: &mut Rtc, net: &mut Net<LinkEvent>, ice: Option<&[IceServer]>) -> Result<()> {
        self.refresh = Refresh::Idle;
        self.restarted = Some(Instant::now());
        let fresh = net.rebind(rtc, Instant::now(), ice)?;
        for candidate in fresh {
            self.offer_candidate(rtc, candidate);
        }
        let mut api = rtc.sdp_api();
        api.ice_restart(true);
        let Some((offer, pending)) = api.apply() else { return Ok(()) };
        self.epoch += 1;
        let sdp = offer.to_sdp_string();
        self.pending = Some((pending, sdp.clone()));
        self.restarted = Some(Instant::now());
        self.log(format_args!("ICE restart {}", self.epoch));
        send(&self.p.out, Client::Restart { session: self.p.session.clone(), epoch: self.epoch, sdp });
        Ok(())
    }

    /// Restarts while recovering, or returns when a pending ICE refresh expires.
    fn recover(&mut self, rtc: &mut Rtc, net: &mut Net<LinkEvent>, now: Instant) -> Result<Option<Instant>> {
        if !matches!(self.machine.state(), peer::state::State::Recovering) {
            self.refresh = Refresh::Idle;
            return Ok(None);
        }
        match self.refresh {
            Refresh::Waiting { until, .. } if now < until => return Ok(Some(until)),
            Refresh::Waiting { .. } => self.restart(rtc, net, None)?,
            _ if self.restarted.is_some_and(|at| now.duration_since(at) <= RESTART_INTERVAL) => {}
            Refresh::Idle => {
                let epoch = self.epoch + 1;
                let until = now + ICE_REFRESH;
                self.refresh = Refresh::Waiting { epoch, until };
                send(&self.p.out, Client::Ice { ice: None, session: self.p.session.clone(), epoch });
                return Ok(Some(until));
            }
        }
        Ok(None)
    }

    /// A signaling message for this session. True once over.
    fn on_signal(&mut self, rtc: &mut Rtc, net: &mut Net<LinkEvent>, m: Client) -> Result<bool> {
        match m {
            Client::Ice { ice: Some(ice), epoch: got, .. } => {
                let matching = matches!(self.refresh, Refresh::Waiting { epoch, until } if Instant::now() < until && got == epoch);
                if matching {
                    self.restart(rtc, net, Some(&ice))?;
                }
            }
            Client::Answer { epoch, sdp, auth, .. } if epoch == self.epoch => {
                let Some((pending, offer)) = self.pending.take() else { return Ok(false) };
                let (sdp, hk, sig) = (sdp.as_str(), auth.hk.as_str(), auth.sig.as_str());
                let pinned = crate::store::host_key(&self.p.computer)?;
                if pinned.as_deref().is_some_and(|k| k != hk) || !answer_signed(&self.p.computer, &self.p.session, &offer, sdp, hk, sig) {
                    // The computer's identity is not confirmed: someone may be posing as it.
                    self.log(format_args!("the answer is not the computer's: stopped"));
                    self.signal(rtc, Signal::LocalEnd(End::plain(Reason::Auth)));
                    return Ok(true);
                }
                if pinned.is_none() {
                    crate::store::pin_host_key(&self.p.computer, hk)?;
                }
                rtc.sdp_api().accept_answer(pending, SdpAnswer::from_sdp_string(sdp)?).context("accept the answer")?;
            }
            Client::Candidate { candidate, .. } => {
                if let Ok(c) = Candidate::from_sdp_string(&candidate.candidate) {
                    rtc.add_remote_candidate(c);
                }
            }
            Client::Bye { reason, .. } => {
                self.log(format_args!("the computer ended it: {}", reason.as_str()));
                return Ok(self.signal(rtc, Signal::PeerBye(reason)));
            }
            _ => {}
        }
        Ok(false)
    }
}

/// Runs a link until it ends; every request still waiting gets the reason as its answer.
pub fn run(p: Params, rx: Receiver<LinkEvent>, tx: Sender<LinkEvent>) {
    let (computer, name, session, ended) = (p.computer.clone(), p.name.clone(), p.session.clone(), p.ended.clone());
    let mut early = Vec::new();
    let reason = match serve(p, &rx, tx, &mut early) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("[{computer}] link failed: {e:#}");
            Some(Reason::Failed)
        }
    };
    let (code, message, next) = refusal(reason, &name);
    // Requests that came meanwhile, or never reached the computer, get the same answer.
    for e in early.into_iter().chain(rx.try_iter()) {
        match e {
            LinkEvent::Mcp(McpRequest::Call { request, reply, .. }) => {
                let _ = reply.send(json!({ "jsonrpc": "2.0", "id": request["id"], "result": error_result(code, &message, next) }));
            }
            LinkEvent::Tunnel { reply, .. } => {
                let _ = reply.send(error_result(code, &message, next));
            }
            _ => {}
        }
    }
    let _ = ended.send((session, reason));
}

struct Challenge {
    nonce: String,
    account: String,
    login: String,
    grant: String,
    epoch: u64,
}

/// Waits for the host's nonce and the session's ICE (the server sends it first), within the
/// connect deadline. What else comes meanwhile goes to `early`.
fn nonce(p: &Params, rx: &Receiver<LinkEvent>, early: &mut Vec<LinkEvent>) -> Result<std::result::Result<(Challenge, Vec<IceServer>), Reason>> {
    send(&p.out, Client::Challenge { session: p.session.clone(), device: p.computer.clone() });
    let until = Instant::now() + peer::state::DEADLINE;
    let (mut ice, mut granted) = (None, None);
    loop {
        match rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
            Ok(LinkEvent::Signal(Client::Ice { ice: Some(servers), epoch: 0, .. })) if ice.is_none() => {
                if let Some(challenge) = granted.take() {
                    return Ok(Ok((challenge, servers)));
                }
                ice = Some(servers);
            }
            Ok(LinkEvent::Signal(Client::Nonce { nonce, user, login, auth, .. })) => {
                // The server's grant for this AI client: its id and key epoch.
                let auth = auth.unwrap_or_default();
                let challenge = Challenge {
                    nonce, account: user.unwrap_or_default(), login: login.unwrap_or_default(),
                    grant: auth["id"].as_str().unwrap_or_default().to_string(),
                    epoch: auth["epoch"].as_u64().unwrap_or_default(),
                };
                if challenge.account.is_empty() || challenge.login.is_empty() || challenge.epoch == 0 ||
                    wire::host_key::decode::<16>(&challenge.grant).is_none() || auth["ai_id"] != p.key.cred {
                    return Ok(Err(Reason::Auth));
                }
                if let Some(servers) = ice.take() {
                    return Ok(Ok((challenge, servers)));
                }
                granted = Some(challenge);
            }
            Ok(LinkEvent::Signal(Client::Bye { reason, .. })) => return Ok(Err(reason)),
            Ok(LinkEvent::Leave) => return Ok(Err(Reason::Left)),
            Ok(e) => early.push(e),
            Err(RecvTimeoutError::Timeout) => return Ok(Err(Reason::Failed)),
            Err(RecvTimeoutError::Disconnected) => bail!("the proxy is gone"),
        }
    }
}

/// Requests that came before the link could take them are left in `early` when it never does.
fn serve(p: Params, rx: &Receiver<LinkEvent>, tx: Sender<LinkEvent>, early: &mut Vec<LinkEvent>) -> Result<Option<Reason>> {
    let (Challenge { nonce, account, login, grant, epoch }, ice) = match nonce(&p, rx, early)? {
        Ok(n) => n,
        Err(Reason::Left) => return Ok(None),
        Err(r) => return Ok(Some(r)),
    };
    let own = tx.clone();
    let mut rtc = Rtc::builder().build(Instant::now());
    let mut net = Net::start(&mut rtc, peer::stun::urls(&ice), peer::turn::servers(&ice), tx)?;
    let mut api = rtc.sdp_api();
    let control = api.add_channel("control".into());
    let ai = api.add_channel("ai".into());
    let (offer, pending) = api.apply().context("an offer")?;
    let sdp = offer.to_sdp_string();
    let context = wire::host_key::OfferContext {
        account: &account, host: &p.computer, epoch, login: &login, session: &p.session,
        nonce: &nonce, page: "", ai: &p.key.cred, grant: &grant, device: "",
    };
    let auth = OfferAuth {
        k: AuthKind::AiV3, nonce: nonce.clone(), key_epoch: epoch, page: None, mac: None,
        ai_id: Some(p.key.cred.clone()), grant: Some(grant.clone()), sig: Some(p.key.sign(&context.offer(&sdp))),
    };
    send(&p.out, Client::Offer {
        session: p.session.clone(), device: p.computer.clone(), epoch: 0, sdp: sdp.clone(), auth: Some(auth),
    });
    let mut l = Link { p, machine: Machine::new(Instant::now()), epoch: 0, pending: Some((pending, sdp)), control, ai, joiner: Joiner::default(), queued: VecDeque::new(), ai_open: false, waiting: HashMap::new(), outbox: Outbox::default(), own, tunnels: BTreeMap::new(), opening: HashMap::new(), pipes: Pipes::default(), next_id: 0, restarted: None, refresh: Refresh::Idle, started: Instant::now() };
    for e in early.drain(..) {
        match e {
            LinkEvent::Mcp(request) => l.queued.push_back(request),
            LinkEvent::Tunnel { op, reply } => {
                let _ = reply.send(op.without_link(&l.p.name));
            }
            _ => {}
        }
    }
    let over = drive(&mut l, &mut rtc, &mut net, rx);
    // Tunnels end with the link.
    for tunnel in l.tunnels.values() {
        tunnel.stop.store(true, Ordering::Relaxed);
    }
    l.pipes.close_all();
    net.close(&mut rtc);
    l.refuse_all(over.as_ref().map_or(Some(Reason::Failed), |r| *r));
    over
}

/// What draining str0m's output came to.
enum Drained {
    /// It has nothing more until this time; `heard`: it reported events on the way.
    Until { deadline: Instant, heard: bool },
    /// The link is over.
    Over,
}

/// Sends what str0m has to send and acts on its events, until it has nothing more for now.
fn drain(l: &mut Link, rtc: &mut Rtc, net: &mut Net<LinkEvent>) -> Result<Drained> {
    let mut heard = false;
    loop {
        match rtc.poll_output().context("poll rtc")? {
            Output::Timeout(deadline) => {
                let sent = l.outbox.flush(rtc);
                if !l.pipes.drained(rtc) && !sent {
                    return Ok(Drained::Until { deadline, heard });
                }
            }
            Output::Transmit(t) => net.transmit(&t),
            Output::Event(e) => {
                heard = true;
                let over = match e {
                    Event::IceConnectionStateChange(st) => match ice_signal(st) {
                        Some(s) => l.signal(rtc, s),
                        None => false,
                    },
                    Event::ChannelOpen(id, _) if id == l.control => {
                        let hello = serde_json::to_vec(&Control::Hello { version: wire::PROTOCOL_VERSION, caps: Vec::new() }).expect("hello serializes");
                        if let Some(mut ch) = rtc.channel(l.control) {
                            let _ = ch.write(false, &hello);
                        }
                        l.signal(rtc, Signal::ChannelOpen)
                    }
                    Event::ChannelOpen(id, _) if id == l.ai => {
                        l.ai_open = true;
                        l.flush(rtc);
                        false
                    }
                    // A tunnel's connection, unless the tunnel has closed meanwhile.
                    Event::ChannelOpen(id, _) => {
                        let joined = l.opening.remove(&id).is_some_and(|socket| l.pipes.add(id, socket, l.own.clone()).is_ok());
                        if !joined {
                            rtc.direct_api().close_data_channel(id);
                        }
                        false
                    }
                    Event::ChannelClose(id) if id == l.control => l.signal(rtc, Signal::ChannelClosed),
                    Event::ChannelClose(id) => {
                        l.opening.remove(&id);
                        l.pipes.channel_closed(id);
                        false
                    }
                    Event::ChannelData(d) if l.pipes.has(d.id) => {
                        l.pipes.from_channel(d.id, &d.data);
                        false
                    }
                    Event::ChannelData(d) if d.id == l.control => match serde_json::from_slice::<Control>(&d.data) {
                        Ok(Control::End { reason, .. }) => l.signal(rtc, Signal::PeerEnded(reason)),
                        _ => false,
                    },
                    Event::ChannelData(d) if d.id == l.ai => {
                        if let Ok(Some(text)) = l.joiner.push(&d.data) {
                            l.answered(&text);
                        }
                        false
                    }
                    _ => false,
                };
                if over {
                    return Ok(Drained::Over);
                }
            }
        }
        if !rtc.is_alive() {
            l.signal(rtc, Signal::TransportClosed);
            return Ok(Drained::Over);
        }
    }
}

fn drive(l: &mut Link, rtc: &mut Rtc, net: &mut Net<LinkEvent>, rx: &Receiver<LinkEvent>) -> Result<Option<Reason>> {
    let reason = |l: &Link| match l.machine.state() {
        peer::state::State::Ended(Reason::Left) => None,
        peer::state::State::Ended(r) => Some(*r),
        _ => Some(Reason::Failed),
    };
    loop {
        if let Drained::Over = drain(l, rtc, net)? {
            return Ok(reason(l));
        }
        // A restart while recovering goes out now, not at the next wake; and what str0m says in
        // return is acted on before the loop waits.
        let (deadline, refresh) = loop {
            let refresh = l.recover(rtc, net, Instant::now())?;
            match drain(l, rtc, net)? {
                Drained::Over => return Ok(reason(l)),
                Drained::Until { deadline, heard: false } => break (deadline, refresh),
                Drained::Until { heard: true, .. } => {}
            }
        };
        let next = net.poll(Instant::now()).into_iter().chain(l.machine.deadline()).chain(refresh).fold(deadline, Instant::min);
        let wait = next.saturating_duration_since(Instant::now()).min(Duration::from_millis(500));
        match rx.recv_timeout(wait) {
            Ok(LinkEvent::Net(e)) => {
                let l2: &Link = l;
                net.handle(rtc, e, |rtc, c| l2.offer_candidate(rtc, c))?;
            }
            Ok(LinkEvent::Signal(m)) => {
                if l.on_signal(rtc, net, m)? {
                    return Ok(reason(l));
                }
            }
            Ok(LinkEvent::Mcp(request)) => {
                l.queued.push_back(request);
                l.flush(rtc);
            }
            Ok(LinkEvent::Tunnel { op, reply }) => {
                let _ = reply.send(l.tunnel(rtc, op));
            }
            Ok(LinkEvent::Accepted { local, socket }) => l.accepted(rtc, local, socket),
            Ok(LinkEvent::Pipe(e)) => l.pipes.to_channel(rtc, e),
            Ok(LinkEvent::Leave) | Err(RecvTimeoutError::Disconnected) => {
                l.signal(rtc, Signal::LocalEnd(End::plain(Reason::Left)));
                return Ok(None);
            }
            Err(RecvTimeoutError::Timeout) => {}
        }
        if l.signal(rtc, Signal::Tick) {
            return Ok(reason(l));
        }
        rtc.handle_input(Input::Timeout(Instant::now())).context("rtc timeout")?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_way_a_link_ends_is_told_to_the_ai_client_with_what_to_do() {
        for (r, want) in [
            (Some(Reason::AiOff), "ai_off"),
            (Some(Reason::RemoteOff), "remote_off"),
            (Some(Reason::Full), "full"),
            (Some(Reason::SyncPending), "sync_pending"),
            (Some(Reason::Offline), "offline"),
            (Some(Reason::Idle), "idle"),
            (Some(Reason::Failed), "failed"),
            (None, "left"),
        ] {
            let (code, message, next) = refusal(r, "Desk");
            let v = error_result(code, &message, next);
            assert_eq!(code, want);
            assert_eq!(v["isError"], true);
            assert!(!next.is_empty() && v["content"][0]["text"].as_str().unwrap().starts_with(code), "{r:?}");
        }
        let (_, message, next) = refusal(Some(Reason::Idle), "Desk");
        assert_eq!(message, "the AI session on Desk ended after 10 minutes without a tool call. Programs started there keep running");
        assert_eq!(next, "Call any tool to connect again. Use proc_list to find programs and proc_read for their output and exit code.");
    }

    #[test]
    fn a_call_waiting_on_a_link_the_computer_refuses_hears_why() {
        use std::sync::mpsc::channel;
        let ((out, sent), (tx, rx), (ended, end), (reply, answer)) = (channel(), channel(), channel(), channel());
        let p = Params { computer: "H1".into(), name: "Desk".into(), session: "s1".into(), out, key: Arc::new(DeviceKey::generate().unwrap()), ended };
        tx.send(LinkEvent::Mcp(McpRequest::Call { request: json!({ "id": 7 }), reply, deadline: None })).unwrap();
        tx.send(LinkEvent::Signal(Client::bye("s1".into(), Reason::RemoteOff))).unwrap();
        run(p, rx, tx);
        assert!(sent.recv().unwrap().contains("challenge"));
        assert_eq!(end.recv().unwrap(), ("s1".to_string(), Some(Reason::RemoteOff)));
        let answer = answer.recv().unwrap();
        assert_eq!((answer["id"].as_u64(), answer["result"]["structuredContent"]["error"].as_str()), (Some(7), Some("remote_off")));
    }

    #[test]
    fn only_unanswered_calls_that_were_sent_may_have_run() {
        let (code, message, next) = refusal(Some(Reason::Ended), "Desk");
        for (sent, message_suffix, next_prefix) in [
            (false, "", ""),
            (true, ". The call may have been carried out on the computer.",
                "Programs it started keep running. Check proc_list (mine) before repeating the call. "),
        ] {
            let result = call_refusal(code, &message, next, sent);
            assert_eq!(result["structuredContent"], json!({
                "error": code, "message": format!("{message}{message_suffix}"), "next": format!("{next_prefix}{next}")
            }));
        }
    }

    #[test]
    fn only_the_computers_key_over_both_descriptions_is_its_answer() {
        use p256::ecdsa::signature::Signer;
        use p256::pkcs8::EncodePublicKey;
        let key = p256::ecdsa::SigningKey::from_slice(&[3u8; 32]).unwrap();
        let hk = STANDARD.encode(key.verifying_key().to_public_key_der().unwrap().as_bytes());
        let sig: p256::ecdsa::Signature = key.sign(wire::challenge::answer_v1("H1", "s1", "offer", "answer").as_bytes());
        let sig = STANDARD.encode(sig.to_bytes());
        assert!(answer_signed("H1", "s1", "offer", "answer", &hk, &sig));
        assert!(!answer_signed("H1", "s1", "offer", "other answer", &hk, &sig), "a changed description");
        assert!(!answer_signed("H2", "s1", "offer", "answer", &hk, &sig), "another computer");
        let other = p256::ecdsa::SigningKey::from_slice(&[4u8; 32]).unwrap();
        let other_hk = STANDARD.encode(other.verifying_key().to_public_key_der().unwrap().as_bytes());
        assert!(!answer_signed("H1", "s1", "offer", "answer", &other_hk, &sig), "another key");
    }
}
