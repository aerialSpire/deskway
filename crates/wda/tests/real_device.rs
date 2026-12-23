//! WebDriverAgent on a real iPhone or iPad over USB. Needs a Mac with Xcode, the device
//! connected, unlocked and trusted, Developer Mode on, and the user's own signing; see
//! "Real device" in crates/wda/verify/README.md.

mod common;

use wda::devicectl;
use wda::usbmux::{Forward, Usbmux};
use wda::xcodebuild::{self, Ports, Signing, Target};

#[test]
#[ignore = "needs macOS, Xcode, a USB device and signing; see crates/wda/verify/README.md"]
fn wda_runs_on_a_usb_device() {
    let Some(env) = common::mac_env(&["DESKWAY_WDA_DEVICE", "DESKWAY_WDA_TEAM", "DESKWAY_WDA_BUNDLE_PREFIX"]) else { return };
    let (udid, team_id, bundle_prefix) = (env[0].clone(), env[1].clone(), env[2].clone());
    // WDA bound to the device's loopback can only be reached over USB. Set 0 to compare.
    let loopback_only = std::env::var("DESKWAY_WDA_LOOPBACK").map_or(true, |v| v != "0");

    let devices = devicectl::devices().expect("devicectl list");
    let device = devices.iter().find(|d| d.udid == udid).expect("the device is known to this Mac");
    eprintln!("device: {} {:?} iOS {:?}, {:?}, developer mode {:?}", device.kind, device.model, device.os_version, device.connection, device.developer_mode);
    if let Some(problem) = device.problem() {
        panic!("{problem:?}: {}", problem.recovery());
    }

    let work = common::work_dir();
    let project = wda::artifact::wda_source(&work).expect("WDA source");
    let derived = work.join("derived-device");
    let target = Target::Device { udid: udid.clone(), signing: Signing { team_id, bundle_prefix }, loopback_only };
    eprintln!("building and signing WebDriverAgent");
    if let Err(e) = xcodebuild::build(&project, &target, &derived) {
        panic!("build failed: {:?}\n{e}", e.problem().map(|p| p.recovery()));
    }
    let ports = Ports::default();
    let run = match xcodebuild::run(&project, &target, &derived, ports) {
        Ok(run) => run,
        Err(e) => panic!("WDA did not start: {:?}\n{e}", e.problem().map(|p| p.recovery())),
    };
    eprintln!("WDA reports {}", run.server_url);

    let wda_port = Forward::start(Usbmux::system(), &udid, ports.wda, 0).expect("forward WDA over USB");
    let mjpeg_port = Forward::start(Usbmux::system(), &udid, ports.mjpeg, 0).expect("forward MJPEG over USB");
    common::exercise("device", &wda_port.url(), &mjpeg_port.url(), Some(&udid));
    if let Some(url) = device.tunnel_url(ports.wda) {
        eprintln!("CoreDevice tunnel URL (reachable only with DESKWAY_WDA_LOOPBACK=0): {url}");
    }
    drop(run);
}
