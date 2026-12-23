//! `tunnel`: lets this AI session's client reach one port of this computer's loopback, on data
//! channels named for it (`peer::pipe`, carried by `session::ai`). Only loopback, and only a
//! port something listens on now: the call is how the gate and the audit log see a tunnel.

use std::collections::BTreeSet;
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};

use crate::mcp::gate::{self, Granted, SharedAccess, ToolError};
use super::{Ctx, Output};

/// The ports one AI session's client may reach: its `tunnel` calls add to them, and its session
/// asks when a channel opens and whenever what AI may do here changes.
#[derive(Default)]
pub struct Tunnels {
    session: String,
    access: SharedAccess,
    ports: Mutex<BTreeSet<u16>>,
}

impl Tunnels {
    pub fn new(session: String, access: SharedAccess) -> Tunnels {
        Tunnels { session, access, ports: Mutex::default() }
    }

    /// Whether any connection may exist now: only while the session has this computer's full level.
    pub fn open(&self) -> bool {
        gate::read(&self.access).full(&self.session)
    }

    pub fn allows(&self, port: u16) -> bool {
        self.open() && self.ports.lock().unwrap().contains(&port)
    }

    pub fn allow(&self, port: u16) {
        self.ports.lock().unwrap().insert(port);
    }

    /// Forgets every port: each needs a new call.
    pub fn close(&self) {
        self.ports.lock().unwrap().clear();
    }
}

/// Where on this computer a tunnel's connections go.
pub fn place(port: u16) -> SocketAddr {
    (Ipv4Addr::LOCALHOST, port).into()
}

pub fn tunnel(_: &Granted, args: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let port = args["port"].as_u64().filter(|p| (1..=65535).contains(p)).ok_or_else(|| ToolError::new("invalid_args", "port is 1 to 65535", "Pass the port a program listens on at the computer."))? as u16;
    if TcpStream::connect_timeout(&place(port), Duration::from_secs(2)).is_err() {
        return Err(ToolError::new("not_found", format!("nothing listens on port {port} of the computer's loopback"), "Start the program first (run), then try again."));
    }
    ctx.tunnels.allow(port);
    Ok(Output::Data(json!({ "port": port })))
}
