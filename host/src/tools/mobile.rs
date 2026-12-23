//! Tools only phones, tablets, emulators and simulators have, carried out by their workspace.

use serde_json::Value;

use super::{Ctx, Output};
use crate::mcp::gate::{Granted, ToolError};
use crate::workspace::MobileOp;

pub fn work(g: &Granted, args: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let user = ctx.user_workspace()?;
    let op: MobileOp = super::work::request(&g.tool().name, args.clone())?;
    user.mobile(op).map(Output::Data).map_err(super::work::failed)
}
