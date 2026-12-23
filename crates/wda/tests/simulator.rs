//! WebDriverAgent on iOS simulators, end to end. Needs a Mac with Xcode; run by
//! `crates/wda/verify/mac-verify.sh`, which creates the simulators and removes them after.

mod common;

use std::path::PathBuf;
use std::time::Duration;

use wda::simctl::{self, Confirm, SimState};
use wda::xcodebuild::{self, Ports, Target};

/// The pinned WebDriverAgent built for the simulator `udid`, unsigned: its source folder and
/// where the build is.
fn build_for(udid: &str) -> (PathBuf, PathBuf) {
    let work = common::work_dir();
    let project = xcodebuild::source(&work).expect("WDA source");
    let derived = work.join("derived-simulator");
    eprintln!("building WebDriverAgent (the first build takes minutes)");
    xcodebuild::build(&project, &Target::Simulator { udid: udid.into() }, &derived).expect("build-for-testing");
    (project, derived)
}

/// For CI: the pinned source still builds with this Xcode. The simulator is only named, not
/// booted.
#[test]
#[ignore = "needs macOS with Xcode; run crates/wda/verify/build-wda.sh"]
fn the_pinned_wda_builds_for_a_simulator() {
    if common::mac_env(&[]).is_none() {
        return;
    }
    let devices = simctl::devices().expect("simctl list");
    let phone = devices.iter().find(|d| d.available && d.name.starts_with("iPhone")).expect("an iPhone simulator: add one in Xcode > Window > Devices and Simulators");
    let (_, derived) = build_for(&phone.udid);
    let products = std::fs::read_dir(derived.join("Build/Products")).expect("build products");
    assert!(products.flatten().any(|d| d.path().join("WebDriverAgentRunner-Runner.app").is_dir()), "the runner app is built");
}

#[test]
#[ignore = "needs macOS with Xcode; run crates/wda/verify/mac-verify.sh"]
fn wda_runs_on_two_simulators_at_once() {
    let Some(env) = common::mac_env(&["DESKWAY_WDA_SIMULATORS"]) else { return };
    let udids: Vec<String> = env[0].split(',').map(str::to_string).collect();
    assert_eq!(udids.len(), 2, "DESKWAY_WDA_SIMULATORS holds two UDIDs");

    // First: a simulator just made is busy with itself for minutes, and slow to answer.
    let (project, derived) = build_for(&udids[0]);
    let devices = simctl::devices().expect("simctl list");
    for udid in &udids {
        let sim = devices.iter().find(|d| &d.udid == udid).expect("simulator listed");
        assert_eq!(sim.state, SimState::Booted, "{udid} is booted");
        assert!(simctl::screenshot(udid).expect("simctl screenshot").starts_with(&[0x89, b'P', b'N', b'G']));
        assert!(simctl::data_container(udid, "com.apple.mobileslideshow").expect("data container").is_dir());
    }

    let runs: Vec<_> = udids
        .iter()
        .enumerate()
        .map(|(i, udid)| {
            let ports = Ports { wda: 8100 + i as u16, mjpeg: 9100 + i as u16 };
            let run = xcodebuild::run(&project, &Target::Simulator { udid: udid.clone() }, &derived, ports).expect("WDA starts");
            eprintln!("WDA on simulator {i}: {}", run.server_url);
            assert!(run.server_url.contains("127.0.0.1"), "WDA listens on loopback only");
            (ports, run)
        })
        .collect();
    std::thread::scope(|scope| {
        for (i, (ports, _)) in runs.iter().enumerate() {
            scope.spawn(move || {
                let base = |port: u16| format!("http://127.0.0.1:{port}");
                common::exercise(&format!("simulator {i}"), &base(ports.wda), &base(ports.mjpeg), None);
            });
        }
    });
    drop(runs);
}

#[test]
#[ignore = "needs macOS with Xcode; run crates/wda/verify/mac-verify.sh"]
fn a_simulator_is_created_booted_erased_and_deleted() {
    if common::mac_env(&[]).is_none() {
        return;
    }
    let runtime = simctl::runtimes().expect("runtimes").into_iter().rfind(|r| r.available && r.platform.as_deref() == Some("iOS")).expect("an iOS runtime");
    let device_type = simctl::device_types().expect("device types").into_iter().rfind(|t| t.product_family.as_deref() == Some("iPhone")).expect("an iPhone type");
    let udid = simctl::create("deskway-wda-lifecycle", &device_type.identifier, &runtime.identifier).expect("create");
    // Deletes the simulator this test made, whatever happens below.
    struct Created(String);
    impl Drop for Created {
        fn drop(&mut self) {
            let _ = simctl::shutdown(&self.0);
            let _ = simctl::delete(Confirm::destroying(&self.0));
        }
    }
    let created = Created(udid.clone());

    simctl::boot(&udid, Duration::from_secs(600)).expect("boot");
    assert_eq!(simctl::devices().unwrap().iter().find(|d| d.udid == udid).unwrap().state, SimState::Booted);
    simctl::shutdown(&udid).expect("shutdown");
    simctl::shutdown(&udid).expect("a second shutdown is fine");
    simctl::erase(Confirm::destroying(&udid)).expect("erase");
    drop(created);
    assert!(!simctl::devices().unwrap().iter().any(|d| d.udid == udid), "deleted");
}
