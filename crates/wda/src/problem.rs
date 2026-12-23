//! Known reasons why an Apple device cannot be driven yet, each with the steps that fix it.
//! They are found in tool output (`xcodebuild`, `xcrun`, go-ios) or in the device list.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Problem {
    /// Xcode or its command line tools are missing or not selected.
    NoXcode,
    /// The device has not trusted this computer.
    NotPaired,
    /// Developer Mode is off on the device (iOS 16 and later).
    DeveloperModeOff,
    /// No development team was given, so WebDriverAgent cannot be signed.
    NoTeam,
    /// Code signing or provisioning failed for another reason.
    SigningFailed,
    /// The provisioning profile expired. Profiles of free accounts last 7 days.
    ProfileExpired,
    /// The device does not trust the developer certificate WebDriverAgent was signed with.
    WdaNotTrusted,
    /// The device is locked.
    DeviceLocked,
    /// Apple's device service (usbmuxd) is not running or not installed.
    NoUsbmuxd,
}

/// Lower-case fragments of tool output and the problem each one means, the more specific first:
/// several messages about pairing also ask to unlock the device, and an expired profile is
/// also a signing failure.
const SIGNS: &[(&str, Problem)] = &[
    ("requires xcode", Problem::NoXcode),
    ("unable to find utility", Problem::NoXcode),
    ("invalid active developer path", Problem::NoXcode),
    ("no developer tools were found", Problem::NoXcode),
    ("is not paired", Problem::NotPaired),
    ("trust this computer", Problem::NotPaired),
    ("pairing failed", Problem::NotPaired),
    ("enable developer mode", Problem::DeveloperModeOff),
    ("developer mode disabled", Problem::DeveloperModeOff),
    ("developer mode is disabled", Problem::DeveloperModeOff),
    ("requires a development team", Problem::NoTeam),
    ("has expired", Problem::ProfileExpired),
    ("profile expired", Problem::ProfileExpired),
    ("has not been explicitly trusted by the user", Problem::WdaNotTrusted),
    ("developer app certificate is not trusted", Problem::WdaNotTrusted),
    ("could not be, unlocked", Problem::DeviceLocked),
    ("device is locked", Problem::DeviceLocked),
    ("passcode protected", Problem::DeviceLocked),
    ("no profiles for", Problem::SigningFailed),
    ("no signing certificate", Problem::SigningFailed),
    ("no account for team", Problem::SigningFailed),
    ("code signing is required", Problem::SigningFailed),
    ("requires a provisioning profile", Problem::SigningFailed),
    ("usbmuxd", Problem::NoUsbmuxd),
];

impl Problem {
    /// The first known problem named in `output`.
    pub fn find(output: &str) -> Option<Problem> {
        let output = output.to_lowercase();
        SIGNS.iter().find(|(sign, _)| output.contains(sign)).map(|&(_, p)| p)
    }

    /// What the person at the Mac or the device does to fix it.
    pub fn recovery(self) -> &'static str {
        match self {
            Self::NoXcode => "Install Xcode from the App Store, open it once to finish setup, then run `sudo xcode-select -s /Applications/Xcode.app`.",
            Self::NotPaired => "Unlock the device, connect it by USB, and tap Trust on the \"Trust This Computer?\" prompt.",
            Self::DeveloperModeOff => "On the device, turn on Settings > Privacy & Security > Developer Mode, restart it, and confirm after the restart.",
            Self::NoTeam => "Give your Apple development team ID (Xcode > Settings > Accounts) so WebDriverAgent can be signed.",
            Self::SigningFailed => "Sign in to your Apple account in Xcode > Settings > Accounts, check the team ID, and use a bundle ID prefix of your own.",
            Self::ProfileExpired => "Build WebDriverAgent again to renew its provisioning profile. Profiles of free Apple accounts expire after 7 days.",
            Self::WdaNotTrusted => "On the device, open Settings > General > VPN & Device Management, choose your developer certificate and tap Trust.",
            Self::DeviceLocked => "Unlock the device and keep it unlocked while WebDriverAgent starts.",
            Self::NoUsbmuxd => "Install Apple's device support (Apple Devices or iTunes on Windows, usbmuxd on Linux) and reconnect the device.",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_output_names_its_problem() {
        for (output, want) in [
            ("xcrun: error: unable to find utility \"devicectl\", not a developer tool or in PATH", Some(Problem::NoXcode)),
            ("xcode-select: error: tool 'xcodebuild' requires Xcode, but active developer directory '/Library/Developer/CommandLineTools' is a command line tools instance", Some(Problem::NoXcode)),
            ("iPhone is not paired with your computer. To use iPhone with Xcode, unlock it and choose to trust this computer when prompted.", Some(Problem::NotPaired)),
            ("To use iPhone for development, enable Developer Mode in Settings → Privacy & Security.", Some(Problem::DeveloperModeOff)),
            ("error: Signing for \"WebDriverAgentRunner\" requires a development team. Select a development team in the Signing & Capabilities editor.", Some(Problem::NoTeam)),
            ("error: Provisioning profile \"iOS Team Provisioning Profile: *\" has expired.", Some(Problem::ProfileExpired)),
            ("Unable to launch com.example.WebDriverAgentRunner.xctrunner because it has an invalid code signature, inadequate entitlements or its profile has not been explicitly trusted by the user.", Some(Problem::WdaNotTrusted)),
            ("Unable to launch com.example.WebDriverAgentRunner.xctrunner because the device was not, or could not be, unlocked.", Some(Problem::DeviceLocked)),
            ("error: No profiles for 'com.example.WebDriverAgentRunner' were found", Some(Problem::SigningFailed)),
            ("** TEST BUILD SUCCEEDED **", None),
        ] {
            assert_eq!(Problem::find(output), want, "{output}");
        }
    }
}
