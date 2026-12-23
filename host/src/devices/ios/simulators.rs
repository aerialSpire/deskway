//! `virtual_devices` on a Mac with Xcode: the host's simulators, named by the same opaque ids
//! the device list gives them (a UDID never leaves the host). Erasing and deleting need
//! `confirm: true`; a booted simulator appears in the device list by itself.

use std::time::Duration;

use serde_json::{json, Value};
use wda::simctl::{self, Confirm, SimState};

use crate::devices::ids::Ids;
use crate::mcp::gate::ToolError;

/// How long `boot` waits for a simulator to finish booting.
const BOOT_WAIT: Duration = Duration::from_secs(300);

fn failed(e: wda::Error) -> ToolError {
    let next = e.problem().map_or("Check that Xcode and its simulator runtimes are installed (xcrun simctl list).", |p| p.recovery());
    ToolError::new("failed", e.to_string(), next)
}

fn state(s: &SimState) -> String {
    match s {
        SimState::Shutdown => "shutdown".into(),
        SimState::Booting => "booting".into(),
        SimState::Booted => "booted".into(),
        SimState::ShuttingDown => "shutting_down".into(),
        SimState::Creating => "creating".into(),
        SimState::Other(o) => o.to_lowercase(),
    }
}

/// The UDID of the simulator `id` names.
fn udid_of(ids: &Ids, id: &str) -> Result<String, ToolError> {
    simctl::devices()
        .map_err(failed)?
        .into_iter()
        .find(|s| ids.of("wda", &s.udid) == id)
        .map(|s| s.udid)
        .ok_or_else(|| ToolError::new("not_found", format!("no simulator {id}"), "Call virtual_devices with action list for the simulators."))
}

fn text<'a>(args: &'a Value, key: &str) -> Result<&'a str, ToolError> {
    args[key].as_str().filter(|s| !s.is_empty()).ok_or_else(|| ToolError::new("invalid_args", format!("{key} is required"), "Call virtual_devices with action list for the values to use."))
}

/// What erasing and deleting need before they run.
fn confirmed(args: &Value, action: &str) -> Result<(), ToolError> {
    if args["confirm"].as_bool() == Some(true) {
        return Ok(());
    }
    Err(ToolError::new("invalid_args", format!("{action} removes the simulator's apps and data for good"), "Pass confirm: true if that is what you want."))
}

pub fn run(ids: &Ids, args: &Value) -> Result<Value, ToolError> {
    match text(args, "action")? {
        "list" => {
            let runtimes = simctl::runtimes().map_err(failed)?;
            let types = simctl::device_types().map_err(failed)?;
            let sims = simctl::devices().map_err(failed)?;
            Ok(json!({
                "runtimes": runtimes.iter().map(|r| json!({ "runtime": r.identifier, "name": r.name, "version": r.version, "available": r.available })).collect::<Vec<_>>(),
                "device_types": types.iter().map(|t| json!({ "device_type": t.identifier, "name": t.name, "family": t.product_family })).collect::<Vec<_>>(),
                "simulators": sims.iter().map(|s| json!({ "id": ids.of("wda", &s.udid), "name": s.name, "state": state(&s.state), "runtime": s.runtime, "device_type": s.device_type, "available": s.available })).collect::<Vec<_>>(),
            }))
        }
        "create" => {
            let udid = simctl::create(text(args, "name")?, text(args, "device_type")?, text(args, "runtime")?).map_err(failed)?;
            Ok(json!({ "created": ids.of("wda", &udid), "next": "Boot it with action boot." }))
        }
        "boot" => {
            let id = text(args, "id")?;
            simctl::boot(&udid_of(ids, id)?, BOOT_WAIT).map_err(failed)?;
            Ok(json!({ "booted": id, "next": "It appears in devices within seconds." }))
        }
        "shutdown" => {
            let id = text(args, "id")?;
            simctl::shutdown(&udid_of(ids, id)?).map_err(failed)?;
            Ok(json!({ "shut_down": id }))
        }
        "erase" => {
            confirmed(args, "erase")?;
            let id = text(args, "id")?;
            let udid = udid_of(ids, id)?;
            // simctl erases only a simulator that is shut down.
            simctl::shutdown(&udid).map_err(failed)?;
            simctl::erase(Confirm::destroying(&udid)).map_err(failed)?;
            Ok(json!({ "erased": id }))
        }
        "delete" => {
            confirmed(args, "delete")?;
            let id = text(args, "id")?;
            let udid = udid_of(ids, id)?;
            simctl::shutdown(&udid).map_err(failed)?;
            simctl::delete(Confirm::destroying(&udid)).map_err(failed)?;
            Ok(json!({ "deleted": id }))
        }
        other => Err(ToolError::new("invalid_args", format!("no action {other}"), "Use list, create, boot, shutdown, erase or delete.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Refusals come before any simulator is looked up, so they hold without Xcode.
    #[test]
    fn erasing_and_deleting_need_confirmation_and_actions_are_checked() {
        let ids = Ids::for_test();
        for action in ["erase", "delete"] {
            let e = run(&ids, &json!({ "action": action, "id": "x" })).unwrap_err();
            assert_eq!(e.code, "invalid_args", "{action}");
            assert!(e.next.contains("confirm"));
            assert_eq!(run(&ids, &json!({ "action": action, "id": "x", "confirm": false })).unwrap_err().code, "invalid_args");
        }
        assert_eq!(run(&ids, &json!({ "action": "explode" })).unwrap_err().code, "invalid_args");
        assert_eq!(run(&ids, &json!({})).unwrap_err().code, "invalid_args");
        assert_eq!(run(&ids, &json!({ "action": "create", "name": "x" })).unwrap_err().code, "invalid_args");
    }
}
