//! deskway: lets AI clients that speak MCP use the account's Deskway
//! devices (docs/architecture.md, "AI control"; docs/devices.md).
//!
//!   deskway login URL --user NAME [--name NAME]   signs in, or prints the code to approve
//!   deskway login --wait              ends once a browser approved that code
//!   deskway logout [--forget]
//!   deskway mcp                       the MCP server an AI client starts (stdio)
//!   deskway devices                   the account's devices, and where AI is allowed (JSON)
//!   deskway call DEVICE TOOL [JSON] [--save FILE]
//!                                     one tool call, as an AI client would make it (JSON;
//!                                     exit status 1 when the call fails); --save writes an
//!                                     image result (screenshot) to FILE as JPEG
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

/// Asks as an MCP client would, without one: one request, its answer printed; an image in it
/// written to `save` instead of printed when given.
fn through_mcp(request: Value, save: Option<&str>) -> Result<()> {
    let mut answer = stdio::answer(&request)?;
    if let Some(path) = save {
        save_image(&mut answer["result"], path)?;
    }
    println!("{}", serde_json::to_string_pretty(&answer["result"])?);
    if answer["result"]["isError"] == true {
        bail!("the call failed");
    }
    Ok(())
}

/// Moves the first image of a tool result to `path`: the result then says where it went.
fn save_image(result: &mut Value, path: &str) -> Result<()> {
    use base64::Engine;
    let Some(content) = result["content"].as_array_mut() else { return Ok(()) };
    let Some(image) = content.iter_mut().find(|c| c["type"] == "image") else {
        if result["isError"] == true {
            return Ok(());
        }
        bail!("the result has no image to save");
    };
    let data = base64::engine::general_purpose::STANDARD.decode(image["data"].as_str().unwrap_or_default()).context("the image is not base64")?;
    std::fs::write(path, data).with_context(|| format!("write {path}"))?;
    *image = json!({ "type": "text", "text": format!("saved to {path}") });
    Ok(())
}

fn call(args: &[String]) -> Result<()> {
    let (args, save) = match args.iter().position(|a| a == "--save") {
        Some(i) if i + 1 < args.len() => ([&args[..i], &args[i + 2..]].concat(), Some(args[i + 1].as_str())),
        Some(_) => bail!("--save needs a file"),
        None => (args.to_vec(), None),
    };
    let mut arguments: Value = match args.get(3) {
        Some(a) => serde_json::from_str(a).context("the arguments are not JSON")?,
        None => json!({}),
    };
    arguments["device"] = json!(args[1]);
    through_mcp(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": args[2], "arguments": arguments } }), save)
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
        Some("devices") => through_mcp(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "devices", "arguments": {} } }), None),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_image_result_is_saved_and_replaced_by_where_it_went() {
        use base64::Engine;
        let path = std::env::temp_dir().join(format!("deskway-save-{}.jpg", std::process::id()));
        let data = base64::engine::general_purpose::STANDARD.encode([0xff, 0xd8, 0xff]);
        let mut result = json!({ "content": [{ "type": "image", "data": data, "mimeType": "image/jpeg" }, { "type": "text", "text": "{}" }], "isError": false });
        save_image(&mut result, path.to_str().unwrap()).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), [0xff, 0xd8, 0xff]);
        assert!(result["content"][0]["text"].as_str().unwrap().starts_with("saved to "));
        let _ = std::fs::remove_file(&path);
        let mut failed = json!({ "content": [{ "type": "text", "text": "offline" }], "isError": true });
        assert!(save_image(&mut failed, "x.jpg").is_ok(), "a failed call keeps its error");
        assert!(save_image(&mut json!({ "content": [] , "isError": false }), "x.jpg").is_err());
    }
}
