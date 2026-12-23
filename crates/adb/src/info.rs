//! What a device is: system properties, display size and density, battery.

use std::collections::BTreeMap;

use anyhow::{Context, Result};

use crate::server::Device;

/// The device's system properties (`getprop`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Properties(BTreeMap<String, String>);

impl Properties {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.0.get(key).map(String::as_str).filter(|v| !v.is_empty())
    }

    pub fn model(&self) -> Option<&str> {
        self.get("ro.product.model")
    }

    pub fn brand(&self) -> Option<&str> {
        self.get("ro.product.brand")
    }

    pub fn manufacturer(&self) -> Option<&str> {
        self.get("ro.product.manufacturer")
    }

    /// The Android version as people know it ("15").
    pub fn android_version(&self) -> Option<&str> {
        self.get("ro.build.version.release")
    }

    /// The API level (35).
    pub fn sdk(&self) -> Option<u32> {
        self.get("ro.build.version.sdk")?.parse().ok()
    }
}

/// Parses `[key]: [value]` lines.
fn parse_properties(text: &str) -> Properties {
    let pairs = text.lines().filter_map(|line| {
        let (key, value) = line.trim().strip_prefix('[')?.split_once("]: [")?;
        Some((key.to_string(), value.strip_suffix(']')?.to_string()))
    });
    Properties(pairs.collect())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Size {
    pub width: u32,
    pub height: u32,
}

/// The display as `wm` reports it: the panel's own size and density, and what an override
/// (`wm size 720x1600`) set instead.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Display {
    pub physical: Size,
    pub override_size: Option<Size>,
    pub density: u32,
    pub override_density: Option<u32>,
}

fn parse_display(text: &str) -> Result<Display> {
    let field = |name: &str| text.lines().find_map(|l| l.trim().strip_prefix(name).map(str::trim));
    let size = |name: &str| {
        let (w, h) = field(name)?.split_once('x')?;
        Some(Size { width: w.parse().ok()?, height: h.parse().ok()? })
    };
    let density = |name: &str| field(name)?.parse().ok();
    Ok(Display {
        physical: size("Physical size:").context("wm size gave no physical size")?,
        override_size: size("Override size:"),
        density: density("Physical density:").context("wm density gave no physical density")?,
        override_density: density("Override density:"),
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BatteryStatus {
    Unknown,
    Charging,
    Discharging,
    NotCharging,
    Full,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Battery {
    pub percent: u8,
    pub status: BatteryStatus,
    /// Powered by a charger: AC, USB or wireless.
    pub plugged: bool,
    pub temperature_celsius: Option<f32>,
}

/// Parses `dumpsys battery` (`  level: 87` lines).
fn parse_battery(text: &str) -> Result<Battery> {
    let field = |name: &str| {
        text.lines().find_map(|l| l.trim().strip_prefix(name)?.strip_prefix(':').map(str::trim))
    };
    let number = |name: &str| field(name)?.parse::<i64>().ok();
    let level = number("level").context("dumpsys battery gave no level")?;
    let scale = number("scale").filter(|&s| s > 0).unwrap_or(100);
    Ok(Battery {
        percent: (level * 100 / scale).clamp(0, 100) as u8,
        status: match number("status") {
            Some(2) => BatteryStatus::Charging,
            Some(3) => BatteryStatus::Discharging,
            Some(4) => BatteryStatus::NotCharging,
            Some(5) => BatteryStatus::Full,
            _ => BatteryStatus::Unknown,
        },
        plugged: ["AC powered", "USB powered", "Wireless powered", "Dock powered"].iter().any(|p| field(p) == Some("true")),
        temperature_celsius: number("temperature").map(|t| t as f32 / 10.0),
    })
}

impl Device {
    pub fn properties(&self) -> Result<Properties> {
        Ok(parse_properties(&self.shell("getprop")?.checked("getprop")?.stdout_text()))
    }

    pub fn display(&self) -> Result<Display> {
        parse_display(&self.shell("wm size && wm density")?.checked("wm")?.stdout_text())
    }

    pub fn battery(&self) -> Result<Battery> {
        parse_battery(&self.shell("dumpsys battery")?.checked("dumpsys battery")?.stdout_text())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn properties_are_parsed() {
        let text = "[ro.build.version.release]: [15]\n[ro.build.version.sdk]: [35]\n\
                    [ro.product.brand]: [google]\n[ro.product.manufacturer]: [Google]\n\
                    [ro.product.model]: [sdk_gphone64_x86_64]\n[empty]: []\n[odd]: [a]: [b]\nnoise\n";
        let props = parse_properties(text);
        assert_eq!(props.model(), Some("sdk_gphone64_x86_64"));
        assert_eq!((props.brand(), props.manufacturer()), (Some("google"), Some("Google")));
        assert_eq!((props.android_version(), props.sdk()), (Some("15"), Some(35)));
        assert_eq!(props.get("empty"), None);
        assert_eq!(props.get("odd"), Some("a]: [b"));
    }

    #[test]
    fn display_with_and_without_overrides() {
        let plain = parse_display("Physical size: 1080x2400\nPhysical density: 420\n").unwrap();
        assert_eq!(
            plain,
            Display { physical: Size { width: 1080, height: 2400 }, override_size: None, density: 420, override_density: None }
        );
        let overridden =
            parse_display("Physical size: 1080x2400\nOverride size: 720x1600\nPhysical density: 420\nOverride density: 320\n").unwrap();
        assert_eq!(overridden.override_size, Some(Size { width: 720, height: 1600 }));
        assert_eq!(overridden.override_density, Some(320));
        assert!(parse_display("Physical density: 420").is_err());
    }

    #[test]
    fn battery_is_parsed() {
        let text = "Current Battery Service state:\n  AC powered: false\n  USB powered: true\n  Wireless powered: false\n\
                    Max charging current: 0\n  status: 2\n  health: 2\n  present: true\n  level: 43\n  scale: 50\n\
                    voltage: 5000\n  temperature: 251\n  technology: Li-ion\n";
        assert_eq!(
            parse_battery(text).unwrap(),
            Battery { percent: 86, status: BatteryStatus::Charging, plugged: true, temperature_celsius: Some(25.1) }
        );
        let unplugged = parse_battery("  AC powered: false\n  status: 3\n  level: 100\n").unwrap();
        assert_eq!((unplugged.percent, unplugged.status, unplugged.plugged), (100, BatteryStatus::Discharging, false));
        assert!(parse_battery("  status: 2\n").is_err());
    }
}
