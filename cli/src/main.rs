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
//!
//! Short forms of common calls, with the same answers and exit status:
//!   deskway screenshot DEVICE FILE    deskway run DEVICE COMMAND
//!   deskway open DEVICE APP           deskway install DEVICE PATH
//!   deskway type DEVICE TEXT          deskway key DEVICE KEYS
//!   deskway copy-to DEVICE FROM TO    deskway copy-from DEVICE FROM TO
//!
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

/// What one call from the command line asks for, and where its image goes.
#[derive(Debug, PartialEq)]
struct Call {
    device: String,
    tool: String,
    arguments: Value,
    save: Option<String>,
}

/// The common calls' short forms: the command, its tool and the arguments it takes in order.
const SHORT: &[(&str, &str, &[&str])] = &[
    ("run", "run", &["command"]),
    ("open", "app_open", &["name"]),
    ("install", "app_install", &["path"]),
    ("type", "type", &["text"]),
    ("key", "key", &["keys"]),
    ("copy-to", "copy_to", &["from", "to"]),
    ("copy-from", "copy_from", &["from", "to"]),
];

impl Call {
    /// The call `args` make, the command first; None when they make none.
    fn parse(args: &[String]) -> Result<Option<Call>> {
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        let (args, save) = match args.iter().position(|a| *a == "--save") {
            Some(i) if args[0] == "call" => {
                let file = args.get(i + 1).context("--save needs a file")?;
                ([&args[..i], &args[i + 2..]].concat(), Some(file.to_string()))
            }
            _ => (args, None),
        };
        let call = |device: &str, tool: &str, arguments, save| Some(Call { device: device.into(), tool: tool.into(), arguments, save });
        Ok(match args.as_slice() {
            ["call", device, tool] => call(device, tool, json!({}), save),
            ["call", device, tool, arguments] => {
                let arguments: Value = serde_json::from_str(arguments).context("the arguments are not JSON")?;
                call(device, tool, arguments, save).filter(|c| c.arguments.is_object())
            }
            ["screenshot", device, file] => call(device, "screenshot", json!({}), Some(file.to_string())),
            [command, device, values @ ..] => SHORT.iter().find(|(name, _, takes)| name == command && takes.len() == values.len())
                .and_then(|(_, tool, takes)| call(device, tool, takes.iter().map(|k| k.to_string()).zip(values.iter().map(|v| json!(v))).collect::<serde_json::Map<_, _>>().into(), None)),
            _ => None,
        })
    }

    fn make(mut self) -> Result<()> {
        self.arguments["device"] = json!(self.device);
        through_mcp(tool_call(&self.tool, self.arguments), self.save.as_deref())
    }
}

fn tool_call(tool: &str, arguments: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": tool, "arguments": arguments } })
}

fn usage() -> ! {
    eprintln!("{}", include_str!("main.rs").lines().skip(3).take_while(|l| l.starts_with("//!")).map(|l| l.trim_start_matches("//!")).collect::<Vec<_>>().join("\n"));
    eprintln!("{}", gateway::USAGE);
    std::process::exit(2);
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
        Some("devices") => through_mcp(tool_call("devices", json!({})), None),
        Some(_) => match Call::parse(&args) {
            Ok(Some(call)) => call.make(),
            Ok(None) => usage(),
            Err(e) => Err(e),
        },
        None => usage(),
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
    fn a_command_line_becomes_one_call_or_none() {
        let call = |tool: &str, arguments: Value, save: Option<&str>| Some(Call { device: "Pixel".into(), tool: tool.into(), arguments, save: save.map(String::from) });
        for (line, want) in [
            ("call Pixel screenshot", call("screenshot", json!({}), None)),
            ("call Pixel screenshot --save a.jpg", call("screenshot", json!({}), Some("a.jpg"))),
            ("call Pixel --save a.jpg screenshot {\"max_width\":9}", call("screenshot", json!({ "max_width": 9 }), Some("a.jpg"))),
            ("screenshot Pixel a.jpg", call("screenshot", json!({}), Some("a.jpg"))),
            ("run Pixel --save", call("run", json!({ "command": "--save" }), None)),
            ("copy-to Pixel a b", call("copy_to", json!({ "from": "a", "to": "b" }), None)),
            ("call Pixel --save a.jpg", None),
            ("call Pixel key []", None),
            ("copy-to Pixel a", None),
            ("screenshot Pixel", None),
            ("nothing", None),
        ] {
            let args: Vec<String> = line.split(' ').map(String::from).collect();
            assert_eq!(Call::parse(&args).unwrap(), want, "{line}");
        }
        for bad in ["call Pixel screenshot --save", "call Pixel key {"] {
            assert!(Call::parse(&bad.split(' ').map(String::from).collect::<Vec<_>>()).is_err(), "{bad}");
        }
        for (_, tool, takes) in SHORT {
            let spec = wire::tools::catalog().find(|t| t.name == *tool).expect("a tool");
            assert_eq!(serde_json::from_value::<Vec<String>>(spec.input["required"].clone()).unwrap(), *takes, "{tool}");
        }
    }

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
