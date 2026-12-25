//! Requests only phones, tablets, emulators and simulators carry out (`crate::devices`), named
//! like their tools in proto/tools.json.

use serde::{Deserialize, Serialize};

fn lines_default() -> u32 {
    200
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum MobileOp {
    /// Installs or updates the app in a file on the host.
    AppInstall { path: String },
    AppUninstall { app: String },
    /// The newest lines of the system log, those containing `filter` (any case) if given.
    Logs {
        #[serde(default = "lines_default")]
        lines: u32,
        #[serde(default)]
        filter: Option<String>,
    },
    /// The notifications shown now, or a reply to or the dismissal of one (`key` from the list).
    Notifications {
        action: NotificationAction,
        #[serde(default)]
        key: Option<String>,
        #[serde(default)]
        text: Option<String>,
    },
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum NotificationAction {
    List,
    Reply,
    Dismiss,
}
