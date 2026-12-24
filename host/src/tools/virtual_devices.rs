//! `virtual_devices`: the host's own simulators (a Mac with Xcode), carried out by
//! `crate::devices`.

use serde_json::Value;

use super::{Ctx, Output};
use crate::mcp::gate::{Granted, ToolError};

pub fn virtual_devices(_: &Granted, args: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let devices = ctx.devices.as_ref().ok_or_else(|| ToolError::new("unsupported", "this computer keeps no simulators", "Use a Mac with Xcode."))?;
    devices.virtual_devices(args).map(Output::Data)
}
