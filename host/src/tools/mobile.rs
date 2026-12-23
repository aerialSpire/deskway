//! Tools only phones, tablets, emulators and simulators have, carried out by their workspace.

use serde_json::Value;

use super::{Ctx, Output};
use crate::mcp::gate::{Granted, ToolError};
use crate::workspace::MobileOp;

pub fn work(g: &Granted, args: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let user = ctx.user_workspace()?;
    let op: MobileOp = super::work::request(&g.tool().name, args.clone())?;
    if let MobileOp::AppInstall { path } = &op {
        host_file(path)?;
    }
    user.mobile(op).map(Output::Data).map_err(super::work::failed)
}

/// Whether `path` names a file of this host itself. A network path would make the host sign in to
/// whatever machine it names.
fn host_file(path: &str) -> Result<(), ToolError> {
    let network = path.starts_with(r"\\") || path.starts_with("//");
    if network || !std::path::Path::new(path).is_absolute() {
        return Err(ToolError::new("invalid_args", "path is not a full path on this computer's own disks", "Copy the file to the computer with copy_to first, then pass its full path there."));
    }
    Ok(())
}
