//! The Deskway terminals, for AI clients: open, list, read, type into, name and close them. An
//! AI session holds a terminal as a person's device does (`registry::AiTerminals`); this is only
//! translation between the tools' arguments and the registry.

use std::path::PathBuf;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};

use crate::mcp::gate::{Granted, ToolError};
use crate::session::terminal::registry::{AiError, AiTerminal, Lease, Take};
use crate::tools::{Ctx, Output};
use crate::workspace::procs;

/// The epoch's characters a terminal's id carries: enough to tell the registry's runs apart.
const EPOCH_PREFIX: usize = 8;

pub fn list(_: &Granted, _: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let (epoch, terminals) = lease(ctx)?.ai_list().map_err(failed)?;
    let rows: Vec<_> = terminals.into_iter().map(|t| row(&epoch, t)).collect();
    Ok(Output::Data(json!(rows)))
}

fn row(epoch: &str, t: AiTerminal) -> Value {
    let row = t.row;
    json!({
        "terminal": format!("{}-{}", t.id, &epoch[..EPOCH_PREFIX.min(epoch.len())]),
        "number": row.status.number,
        "name": row.custom_name,
        "title": row.title,
        "program": row.program,
        "cwd": row.cwd,
        "status": row.progress.map(|p| p.state),
        "held_by": (row.status.attached && !t.yours).then_some(row.status.name),
        "yours": t.yours,
        "last_output": row.last_output,
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OpenArgs {
    cwd: Option<PathBuf>,
}

pub fn open(_: &Granted, args: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let args: OpenArgs = parse(args)?;
    if args.cwd.as_ref().is_some_and(|dir| !dir.is_absolute()) {
        return Err(ToolError::new("invalid_args", "cwd is not a full path", "Pass the folder's full path, or leave cwd out."));
    }
    let (epoch, opened) = lease(ctx)?.ai_open(args.cwd).map_err(failed)?;
    Ok(Output::Data(row(&epoch, opened)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RenameArgs {
    terminal: String,
    name: String,
}

pub fn rename(_: &Granted, args: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let args: RenameArgs = parse(args)?;
    let (epoch, id) = terminal(&args.terminal)?;
    let (epoch, renamed) = lease(ctx)?.ai_rename(epoch, id, &args.name).map_err(failed)?;
    Ok(Output::Data(row(&epoch, renamed)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CloseArgs {
    terminal: String,
    #[serde(default)]
    take: bool,
    #[serde(default)]
    force: bool,
}

pub fn close(_: &Granted, args: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let args: CloseArgs = parse(args)?;
    let (epoch, id) = terminal(&args.terminal)?;
    lease(ctx)?.ai_close(epoch, id, taking(args.take, args.force)?).map_err(failed)?;
    Ok(Output::Data(json!({ "closed": args.terminal })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadArgs {
    terminal: String,
    #[serde(default)]
    mode: Mode,
    #[serde(default)]
    from: u64,
    #[serde(default)]
    wait_ms: u64,
}

#[derive(Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Mode {
    #[default]
    Screen,
    Output,
}

pub fn read(_: &Granted, args: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let args: ReadArgs = parse(args)?;
    let (epoch, id) = terminal(&args.terminal)?;
    let lease = lease(ctx)?;
    let until = Instant::now() + Duration::from_millis(args.wait_ms.min(procs::READ_WAIT_MOST));
    let (mut output, mut next, mut lost) = lease.ai_output(epoch, id, args.from, procs::ANSWER).map_err(failed)?;
    while output.is_empty() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(30));
        (output, next, lost) = lease.ai_output(epoch, id, args.from, procs::ANSWER).map_err(failed)?;
    }
    if args.mode == Mode::Output {
        return Ok(Output::Data(json!({ "output": procs::plain(&output), "next": next, "earlier_output_lost": lost })));
    }
    let (replay, (rows, cols)) = lease.ai_replay(epoch, id).map_err(failed)?;
    Ok(Output::Data(json!({ "screen": screen(&replay, rows, cols), "rows": rows, "cols": cols, "next": next })))
}

/// The text a terminal of this size shows after `replay`.
fn screen(replay: &[u8], rows: u16, cols: u16) -> String {
    let size = |n: u16| std::num::NonZeroU16::new(n).unwrap_or(std::num::NonZeroU16::MIN);
    let mut parser = vt100::Parser::new(size(rows), size(cols), 0);
    parser.process(replay);
    parser.screen().contents()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WriteArgs {
    terminal: String,
    text: Option<String>,
    #[serde(default)]
    keys: Vec<String>,
    #[serde(default)]
    take: bool,
    #[serde(default)]
    force: bool,
}

pub fn write(_: &Granted, args: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let args: WriteArgs = parse(args)?;
    let (epoch, id) = terminal(&args.terminal)?;
    let bytes = procs::typed(args.text.as_deref(), &args.keys).map_err(crate::tools::work::failed)?;
    let take = taking(args.take, args.force)?;
    let next = lease(ctx)?.ai_write(epoch, id, bytes.as_bytes(), take, Instant::now() + procs::WRITE_TIMEOUT).map_err(failed)?;
    Ok(Output::Data(json!({ "written": bytes.len(), "next": next })))
}

fn taking(take: bool, force: bool) -> Result<Take, ToolError> {
    match (take, force) {
        (false, false) => Ok(Take::No),
        (true, false) => Ok(Take::Yes),
        (true, true) => Ok(Take::Force),
        (false, true) => Err(ToolError::new("invalid_args", "force goes with take", "Pass take as well, or neither.")),
    }
}

fn lease(ctx: &Ctx) -> Result<Lease, ToolError> {
    let terminals = ctx.terminals.as_ref()
        .ok_or_else(|| ToolError::new("unsupported", "this computer has no Deskway terminals", "Use run or proc_start."))?;
    terminals.lease(&ctx.session, &ctx.client.name).map_err(|reason| failed(AiError::Refused(reason)))
}

fn parse<T: serde::de::DeserializeOwned>(args: &Value) -> Result<T, ToolError> {
    serde_json::from_value(args.clone()).map_err(|e| ToolError::new("invalid_args", e.to_string(), "Check the tool's arguments."))
}

/// A terminal's id as terminal_list gives it: its number in the registry's run, and the run.
fn terminal(value: &str) -> Result<(&str, u64), ToolError> {
    value.split_once('-').and_then(|(id, epoch)| Some((epoch, id.parse().ok()?)))
        .filter(|(epoch, _)| epoch.len() == EPOCH_PREFIX)
        .ok_or_else(|| ToolError::new("invalid_args", format!("{value:?} is not a terminal from terminal_list"), "Call terminal_list."))
}

fn failed(error: AiError) -> ToolError {
    match error {
        AiError::Refused(reason) => ToolError::new(reason.as_str(), format!("the terminals are unavailable: {}", reason.as_str()), match reason {
            wire::types::Reason::Locked => "The computer is locked; AI clients cannot use its terminals until a person unlocks it.",
            wire::types::Reason::ViewOnly => "This computer is view only.",
            _ => "Call device_info to see what the computer allows now.",
        }),
        AiError::Gone => ToolError::new("not_found", "no such terminal now", "Call terminal_list: it ended, or Deskway restarted and numbered its terminals again."),
        AiError::Held(name) => ToolError::new("held", format!("{name} has this terminal open"), "Pass take to take it over. If they took it from you, leave it to them for at least 20 seconds."),
        AiError::Typing(name) => ToolError::new("typing", format!("{name} typed in this terminal in the last seconds"), "Wait, or pass take and force to take it anyway."),
        AiError::Io(e) => ToolError::new("io", e.to_string(), "Call terminal_read before retrying."),
        AiError::Start(e) => ToolError::new("failed", format!("cannot start it: {e}"), "Check that the folder exists and the workspace user may open it."),
        AiError::Timeout(written) => ToolError::new("io", format!("the terminal took only {written} bytes"), "Call terminal_read before retrying. The terminal may have received some input."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_screen_is_the_text_a_terminal_of_its_size_shows() {
        // Colours, cursor moves and a cleared screen leave only what is shown; a wrapped line stays one.
        let replay = b"old\x1b[2J\x1b[H\x1b[31mred\x1b[0m\x1b[3;2Hthird\r\nabcdefgh";
        assert_eq!(screen(replay, 5, 6), "red\n\n third\nabcdefgh");
        assert_eq!(screen(b"", 0, 0), "");
    }

    #[test]
    fn a_terminal_id_carries_its_run() {
        assert_eq!(terminal("12-0123abcd").unwrap(), ("0123abcd", 12));
        for bad in ["12", "x-0123abcd", "12-0123", "-0123abcd"] {
            assert!(terminal(bad).is_err(), "{bad}");
        }
    }
}
