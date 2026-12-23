//! deskway: lets AI clients that speak MCP use the account's Deskway
//! devices (docs/architecture.md, "AI control"; docs/devices.md).
//!
//!   deskway login URL --user NAME [--name NAME]   signs in, or prints the code to approve
//!   deskway login --wait              ends once a browser approved that code
//!   deskway logout [--forget]
//!   deskway mcp                       the MCP server an AI client starts (stdio)
//!   deskway devices                   the account's devices, and where AI is allowed (JSON)
//!   deskway call DEVICE TOOL [JSON]   one tool call, as an AI client would make it (JSON;
//!                                     exit status 1 when the call fails)
//!   deskway proxy                     the shared local proxy (started by `mcp` itself)
//!   deskway licenses                  third-party notices and corresponding source

mod account;
mod copy;
mod gateway;
mod keys;
mod link;
mod mcp;
mod os;
mod proxy;
mod proxy_client;
mod stdio;
mod store;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

fn has(args: &[String], name: &str) -> bool {
    args.iter().any(|a| a == name)
}

fn this_machine() -> String {
    let host = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_default();
    if host.is_empty() { "AI client".into() } else { format!("AI client · {host}") }
}

fn login(args: &[String]) -> Result<()> {
    if args.len() == 2 && args[1] == "--finish" {
        return account::finish_prepared();
    }
    if args.len() == 2 && args[1] == "--wait" {
        account::wait()?;
        eprintln!("Signed in. Allow AI control for each device it may use, in My devices.");
        return Ok(());
    }
    let server = flag(args, "--server")
        .or_else(|| args.get(1).filter(|arg| !arg.starts_with('-')).cloned())
        .context("a server address is needed")?;
    let user = flag(args, "--user").context("--user NAME is needed")?;
    let name = flag(args, "--name").unwrap_or_else(this_machine);
    if args.get(1).is_some_and(|arg| arg == "--prepare") {
        println!("{}", account::prepare(&server, &user, &name)?);
        return Ok(());
    }
    match account::login(&server, &user, &name)? {
        account::Login::Done => {
            eprintln!("Signed in to {server} as {user}. Allow AI control for each device it may use, in My devices.");
        }
        // Printed and ended at once: whoever ran this (often an AI) can pass the code on now.
        account::Login::Pending { code } => {
            let me = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_else(|_| "deskway".into());
            println!("Approval code: {code}");
            println!("Enter it in the approval for \"{name}\" in a browser signed in to this account, within 10 minutes.");
            println!("Then run: \"{me}\" login --wait");
        }
    }
    Ok(())
}

/// Asks as an MCP client would, without one: one request, its answer printed.
fn through_mcp(request: Value) -> Result<()> {
    let answer = stdio::answer(&request)?;
    println!("{}", serde_json::to_string_pretty(&answer["result"])?);
    if answer["result"]["isError"] == true {
        bail!("the call failed");
    }
    Ok(())
}

fn call(args: &[String]) -> Result<()> {
    let mut arguments: Value = match args.get(3) {
        Some(a) => serde_json::from_str(a).context("the arguments are not JSON")?,
        None => json!({}),
    };
    arguments["device"] = json!(args[1]);
    through_mcp(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": args[2], "arguments": arguments } }))
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let r = match args.first().map(String::as_str) {
        Some("login") => login(&args),
        Some("supports-remote-mcp") => Ok(()),
        Some("logout") => account::logout(has(&args, "--forget")),
        Some("mcp") => stdio::run(),
        Some("gateway") => gateway::run(&args[1..]),
        Some("proxy") => proxy::run(),
        Some("licenses") => {
            use std::io::{self, Write};
            let notices = include_bytes!("../../web/static/legal/THIRD-PARTY-NOTICES.txt");
            match io::stdout().lock().write_all(notices) {
                Err(err) if err.kind() == io::ErrorKind::BrokenPipe => Ok(()),
                result => result.map_err(Into::into),
            }
        }
        Some("devices") => through_mcp(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "devices", "arguments": {} } })),
        Some("call") if args.len() >= 3 => call(&args),
        _ => {
            eprintln!("{}", include_str!("main.rs").lines().skip(3).take_while(|l| l.starts_with("//!")).map(|l| l.trim_start_matches("//!")).collect::<Vec<_>>().join("\n"));
            eprintln!("{}", gateway::USAGE);
            std::process::exit(2);
        }
    };
    if let Err(e) = r {
        eprintln!("deskway: {e:#}");
        if args.first().is_some_and(|a| a == "gateway") && e.is::<store::SignInLost>() {
            std::process::exit(3);
        }
        std::process::exit(1);
    }
}
