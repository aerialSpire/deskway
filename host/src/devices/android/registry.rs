//! Which Android devices there are, from the connections the ADB server lists. A connection is not
//! a device: one phone may be on USB and wireless debugging at once, comes back as a new
//! connection each time, and an address says nothing about which phone answers there. So each
//! connection is asked who it is (a probe), and connections that give the same identity are one
//! device, as long as they lead to the same running system.
//!
//! A pure state machine: `super` runs the probes it asks for and tells it the time.

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use adb::{DeviceInfo, DeviceState, Link};
use wire::types::{Form, Problem};

/// The pauses, in seconds, between probes of a device that does not answer; the last one repeats.
const BACKOFF: [u64; 6] = [1, 2, 4, 10, 30, 60];

/// The identity of every device that gives none of its own.
const NAMELESS: &str = "no identity";

/// What a probe of an online connection learned.
#[derive(Clone, Debug, PartialEq)]
pub struct Probe {
    /// `adb::Properties::identity`.
    pub identity: Option<String>,
    /// `adb::Device::boot_id`.
    pub boot: Option<String>,
    pub name: String,
    pub form: Form,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug)]
enum Probing {
    Due { at: Instant, failures: usize },
    Running { failures: usize },
    Done(Probe),
}

struct Connection {
    info: DeviceInfo,
    probing: Probing,
}

impl Connection {
    /// What it said it is, while it can be used.
    fn usable(&self) -> Option<&Probe> {
        match &self.probing {
            Probing::Done(probe) if self.info.state == DeviceState::Online => Some(probe),
            _ => None,
        }
    }

    /// The device it leads to. Before a probe only a USB connection says, by the serial number
    /// its cable gives; an address or an emulator's port never does.
    fn identity(&self) -> Option<&str> {
        match &self.probing {
            Probing::Done(probe) => Some(probe.identity.as_deref().unwrap_or(NAMELESS)),
            _ if self.info.link == Link::Usb && adb::names_one(&self.info.key) => Some(&self.info.key),
            _ => None,
        }
    }

    /// Why it cannot be used; None while that is still being found out.
    fn problem(&self) -> Option<Problem> {
        match (&self.info.state, &self.probing) {
            (DeviceState::Online, Probing::Due { failures: 0, .. } | Probing::Running { failures: 0 }) => None,
            (DeviceState::Unauthorized, _) => Some(Problem::Unauthorized),
            (DeviceState::Offline, _) => Some(Problem::Offline),
            _ => Some(Problem::Failed),
        }
    }
}

/// What is kept of a device once it was seen, also while it is away: its record on the server
/// keeps its name and switch, and it may come back on another cable.
struct Known<L> {
    name: String,
    form: Form,
    /// What it is used through, and the connection that leads there.
    live: Option<(u64, L)>,
}

/// A device as the account sees it.
#[derive(Clone, Debug, PartialEq)]
pub struct Seen {
    pub identity: String,
    pub name: String,
    pub form: Form,
    pub state: Result<(u32, u32), Problem>,
    /// What to tell the person at this computer beyond the problem.
    pub why: Option<&'static str>,
}

const SAME_SERIAL: &str = "several connected devices give the same serial number, so they cannot be told apart; connect one at a time";
const NO_SERIAL: &str = "the device gives no serial number of its own, so it cannot be told from others";
const SILENT: &str = "the device does not answer; unlock it, or unplug it and plug it in again";

/// `L`: what a device is used through (`Proxied`).
pub struct Registry<L> {
    /// By transport id, which the server gives to each connection once.
    connections: BTreeMap<u64, Connection>,
    known: BTreeMap<String, Known<L>>,
}

impl<L> Default for Registry<L> {
    fn default() -> Self {
        Registry { connections: BTreeMap::new(), known: BTreeMap::new() }
    }
}

impl<L> Registry<L> {
    /// Takes the server's list. A connection that is new, or online again, is to be probed.
    pub fn list(&mut self, list: Vec<DeviceInfo>, now: Instant) {
        let mut before = std::mem::take(&mut self.connections);
        for info in list {
            let Some(id) = info.transport_id else { continue };
            let probing = match before.remove(&id) {
                Some(known) if known.info.state == info.state => known.probing,
                Some(Connection { probing: probing @ Probing::Done(_), .. }) if info.state != DeviceState::Online => probing,
                _ => Probing::Due { at: now, failures: 0 },
            };
            self.connections.insert(id, Connection { info, probing });
        }
        self.settle();
    }

    /// The connections to probe now; each is to be answered with `probed`.
    pub fn due(&mut self, now: Instant) -> Vec<DeviceInfo> {
        let mut due = Vec::new();
        for connection in self.connections.values_mut().filter(|c| c.info.state == DeviceState::Online) {
            if let Probing::Due { at, failures } = connection.probing {
                if at <= now {
                    connection.probing = Probing::Running { failures };
                    due.push(connection.info.clone());
                }
            }
        }
        due
    }

    /// When the next probe is due.
    pub fn next_due(&self) -> Option<Instant> {
        let online = self.connections.values().filter(|c| c.info.state == DeviceState::Online);
        online.filter_map(|c| if let Probing::Due { at, .. } = c.probing { Some(at) } else { None }).min()
    }

    /// The answer of a probe; None when the device gave none, which is asked again later.
    pub fn probed(&mut self, transport: u64, probe: Option<Probe>, now: Instant) {
        // One that went away meanwhile, or is to be probed anew, is not told by an old answer.
        let Some(connection) = self.connections.get_mut(&transport) else { return };
        let Probing::Running { failures } = connection.probing else { return };
        connection.probing = match probe {
            Some(probe) => Probing::Done(probe),
            None => Probing::Due { at: now + Duration::from_secs(BACKOFF[failures.min(BACKOFF.len() - 1)]), failures: failures + 1 },
        };
        self.settle();
    }

    fn of<'a>(&'a self, identity: &'a str) -> impl Iterator<Item = (u64, &'a Connection)> {
        self.connections.iter().filter(move |(_, c)| c.identity() == Some(identity)).map(|(id, c)| (*id, c))
    }

    /// The connection to use the device through; or why there is none.
    fn way<'a>(&'a self, identity: &'a str) -> Result<(u64, &'a Probe), (Problem, Option<&'static str>)> {
        let usable: Vec<_> = self.of(identity).filter_map(|(id, c)| Some((id, c.info.link, c.usable()?))).collect();
        let boot = usable.first().and_then(|(_, _, probe)| probe.boot.as_deref());
        if identity == NAMELESS && !usable.is_empty() {
            return Err((Problem::Indistinct, Some(NO_SERIAL)));
        }
        if usable.len() > 1 && usable.iter().any(|(_, _, p)| boot.is_none() || p.boot.as_deref() != boot) {
            return Err((Problem::Indistinct, Some(SAME_SERIAL)));
        }
        // USB is faster and does not end with the wireless network.
        if let Some((id, _, probe)) = usable.into_iter().min_by_key(|(_, link, _)| *link == Link::Wireless) {
            return Ok((id, probe));
        }
        let problems: Vec<Problem> = self.of(identity).filter_map(|(_, c)| c.problem()).collect();
        // What the person can do something about comes first.
        for (problem, why) in [(Problem::Unauthorized, None), (Problem::Failed, Some(SILENT))] {
            if problems.contains(&problem) {
                return Err((problem, why));
            }
        }
        Err((Problem::Offline, None))
    }

    /// Learns the devices behind the connections, and lets go of what no longer leads to one.
    fn settle(&mut self) {
        let mut seen: Vec<(String, String, Form)> = Vec::new();
        for connection in self.connections.values() {
            let Some(identity) = connection.identity() else { continue };
            match &connection.probing {
                Probing::Done(probe) => seen.push((identity.into(), probe.name.clone(), probe.form)),
                // Named by the ADB server until it answers for itself.
                _ if self.known.contains_key(identity) || connection.problem().is_none() => {}
                _ => seen.push((identity.into(), super::device_name(None, connection.info.model.as_deref()), Form::Phone)),
            }
        }
        for (identity, name, form) in seen {
            let live = self.known.remove(&identity).and_then(|known| known.live);
            self.known.insert(identity, Known { name, form, live });
        }
        let ended: Vec<String> = self.known.iter()
            .filter(|(identity, known)| known.live.as_ref().is_some_and(|(id, _)| self.way(identity).is_err() || self.of(identity).all(|(c, connection)| c != *id || connection.usable().is_none())))
            .map(|(identity, _)| identity.clone()).collect();
        for identity in ended {
            self.known.get_mut(&identity).expect("just listed").live = None;
        }
    }

    pub fn seen(&self) -> Vec<Seen> {
        self.known.iter().map(|(identity, known)| {
            let (state, why) = match self.way(identity) {
                Ok((_, probe)) => (Ok((probe.width, probe.height)), None),
                Err((problem, why)) => (Err(problem), why),
            };
            Seen { identity: identity.clone(), name: known.name.clone(), form: known.form, state, why }
        }).collect()
    }

    /// The server's connection to a usable device.
    pub fn connection(&self, identity: &str) -> Option<&DeviceInfo> {
        let (id, _) = self.way(identity).ok()?;
        Some(&self.connections[&id].info)
    }

    /// What a usable device is used through, made with `make` on first use; whether it was made
    /// now. A device in use (`busy`) stays on its connection when a better one appears.
    pub fn open(&mut self, identity: &str, busy: impl Fn(&L) -> bool, make: impl FnOnce(&DeviceInfo, &Probe) -> L) -> Option<(&L, bool)> {
        let (id, probe) = self.way(identity).ok()?;
        let current = self.known.get(identity)?.live.as_ref().is_some_and(|(now, live)| *now == id || busy(live));
        let made = (!current).then(|| make(&self.connections[&id].info, probe));
        let known = self.known.get_mut(identity)?;
        let new = made.is_some();
        if let Some(made) = made {
            known.live = Some((id, made));
        }
        known.live.as_ref().map(|(_, live)| (live, new))
    }

    /// What the devices in use are used through.
    pub fn live(&self) -> impl Iterator<Item = &L> {
        self.known.values().filter_map(|known| known.live.as_ref().map(|(_, live)| live))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: Duration = Duration::from_secs(1);

    fn at(id: u64, key: &str, state: DeviceState) -> DeviceInfo {
        DeviceInfo { key: key.into(), link: Link::of(key), state, transport_id: Some(id), model: Some("Pixel_8".into()), product: None, device: None }
    }

    fn online(id: u64, key: &str) -> DeviceInfo {
        at(id, key, DeviceState::Online)
    }

    fn probe(identity: Option<&str>, boot: &str) -> Option<Probe> {
        let boot = Some(boot.to_string()).filter(|b| !b.is_empty());
        Some(Probe { identity: identity.map(Into::into), boot, name: "Google Pixel 8".into(), form: Form::Phone, width: 1, height: 2 })
    }

    /// A registry in which these connections (id, key, what it says it is, boot) answered.
    fn answered(connections: &[(u64, &str, Option<&str>, &str)], now: Instant) -> Registry<u64> {
        let mut r = Registry::default();
        relist(&mut r, connections, now);
        r
    }

    fn relist(r: &mut Registry<u64>, connections: &[(u64, &str, Option<&str>, &str)], now: Instant) {
        r.list(connections.iter().map(|c| online(c.0, c.1)).collect(), now);
        for info in r.due(now) {
            let c = connections.iter().find(|c| Some(c.0) == info.transport_id).unwrap();
            r.probed(c.0, probe(c.2, c.3), now);
        }
    }

    fn open(r: &mut Registry<u64>, identity: &str, busy: bool) -> Option<(u64, bool)> {
        r.open(identity, |_| busy, |info, _| info.transport_id.unwrap()).map(|(live, new)| (*live, new))
    }

    fn states(r: &Registry<u64>) -> Vec<(String, Option<Problem>)> {
        r.seen().into_iter().map(|s| (s.identity, s.state.err())).collect()
    }

    /// (connections that answered) -> (devices, the connection used)
    #[test]
    fn connections_become_devices_by_what_each_says_it_is() {
        let now = Instant::now();
        let (usb, wifi, tls) = ("R58M1", "10.0.0.2:5555", "adb-R58M1-x._adb-tls-connect._tcp");
        for (what, connections, devices, used) in [
            ("one phone, over the network first", &[(1, wifi, Some("R58M1"), "b"), (2, usb, Some("R58M1"), "b")][..], vec![("R58M1", None)], Some(2)),
            ("one phone, both ways wireless", &[(1, wifi, Some("R58M1"), "b"), (2, tls, Some("R58M1"), "b")], vec![("R58M1", None)], Some(1)),
            ("two phones with one serial", &[(1, usb, Some("R58M1"), "b"), (2, usb, Some("R58M1"), "c")], vec![("R58M1", Some(Problem::Indistinct))], None),
            ("two with one serial that say no more", &[(1, usb, Some("R58M1"), ""), (2, wifi, Some("R58M1"), "")], vec![("R58M1", Some(Problem::Indistinct))], None),
            ("one whose cable says another serial", &[(1, "CABLE", Some("R58M1"), "b")], vec![("R58M1", None)], Some(1)),
            ("no serial of its own", &[(1, "0123456789ABCDEF", None, "b")], vec![(NAMELESS, Some(Problem::Indistinct))], None),
            ("two emulators", &[(1, "emulator-5554", Some("avd:a"), "b"), (2, "emulator-5556", Some("avd:b"), "c")], vec![("avd:a", None), ("avd:b", None)], Some(1)),
        ] {
            let mut r = answered(connections, now);
            let expected: Vec<_> = devices.iter().map(|(id, p)| (id.to_string(), *p)).collect();
            assert_eq!(states(&r), expected, "{what}");
            assert_eq!(open(&mut r, devices[0].0, false), used.map(|id| (id, true)), "{what}");
            assert!(r.seen().iter().all(|s| s.why.is_some() == s.state.is_err()), "{what}: said why");
        }
    }

    #[test]
    fn a_connection_that_cannot_be_used_is_named_only_by_its_cable() {
        let now = Instant::now();
        for (key, state, want) in [
            ("R58M1", DeviceState::Unauthorized, Some(Problem::Unauthorized)),
            ("R58M1", DeviceState::Offline, Some(Problem::Offline)),
            ("R58M1", DeviceState::Other("sideload".into()), Some(Problem::Failed)),
            ("10.0.0.2:5555", DeviceState::Unauthorized, None),
            ("emulator-5554", DeviceState::Offline, None),
            ("R58M1", DeviceState::Online, None),
        ] {
            let mut r = Registry::<u64>::default();
            r.list(vec![at(1, key, state.clone())], now);
            assert_eq!(states(&r), want.map(|p| (key.to_string(), Some(p))).into_iter().collect::<Vec<_>>(), "{key} {state:?}");
        }
    }

    #[test]
    fn a_silent_device_is_asked_again_with_growing_pauses() {
        let mut now = Instant::now();
        let mut r = Registry::<u64>::default();
        r.list(vec![online(1, "R58M1")], now);
        for pause in [1, 2, 4, 10, 30, 60, 60] {
            assert_eq!(r.due(now).len(), 1);
            assert!(r.due(now).is_empty(), "one probe at a time");
            r.probed(1, None, now);
            assert_eq!(r.next_due(), Some(now + S * pause));
            assert_eq!(states(&r), [("R58M1".to_string(), Some(Problem::Failed))]);
            assert!(r.due(now + S * pause - Duration::from_millis(1)).is_empty());
            now += S * pause;
        }
        assert_eq!(r.due(now).len(), 1);
        r.probed(1, probe(Some("R58M1"), "b"), now);
        assert_eq!((states(&r), r.next_due()), (vec![("R58M1".to_string(), None)], None));
    }

    #[test]
    fn a_device_that_goes_away_leaves_and_comes_back_as_a_new_one() {
        let now = Instant::now();
        let usb = (1, "R58M1", Some("R58M1"), "b");
        let mut r = answered(&[usb], now);
        assert_eq!(open(&mut r, "R58M1", true), Some((1, true)));
        assert_eq!(open(&mut r, "R58M1", true), Some((1, false)), "the same while connected");

        r.list(Vec::new(), now);
        assert_eq!((states(&r), r.live().count()), (vec![("R58M1".to_string(), Some(Problem::Offline))], 0), "kept, away");
        assert_eq!(open(&mut r, "R58M1", true), None);
        relist(&mut r, &[(2, "10.0.0.9:41234", Some("R58M1"), "b2")], now);
        assert_eq!(open(&mut r, "R58M1", true), Some((2, true)), "at another address");

        // Offline and online again under one number is no unbroken connection either.
        r.list(vec![at(2, "10.0.0.9:41234", DeviceState::Offline)], now);
        assert_eq!((states(&r), r.live().count()), (vec![("R58M1".to_string(), Some(Problem::Offline))], 0));
        r.list(vec![online(2, "10.0.0.9:41234")], now);
        assert_eq!(r.due(now).len(), 1, "asked again who it is");
    }

    #[test]
    fn a_cable_plugged_in_beside_the_network_waits_until_nobody_uses_the_phone() {
        let now = Instant::now();
        let wifi = (1, "10.0.0.2:5555", Some("R58M1"), "b");
        let mut r = answered(&[wifi], now);
        open(&mut r, "R58M1", true);
        relist(&mut r, &[wifi, (2, "R58M1", Some("R58M1"), "b")], now);
        assert_eq!(open(&mut r, "R58M1", true), Some((1, false)));
        assert_eq!(open(&mut r, "R58M1", false), Some((2, true)));
        // Another phone with its serial number: neither can be trusted.
        relist(&mut r, &[wifi, (2, "R58M1", Some("R58M1"), "b"), (3, "R58M1", Some("R58M1"), "other")], now);
        assert_eq!((states(&r), r.live().count()), (vec![("R58M1".to_string(), Some(Problem::Indistinct))], 0));
    }

    #[test]
    fn an_answer_that_comes_too_late_tells_nothing() {
        let now = Instant::now();
        let mut r = Registry::<u64>::default();
        r.list(vec![online(1, "R58M1")], now);
        r.due(now);
        r.list(vec![at(1, "R58M1", DeviceState::Offline)], now);
        r.probed(1, probe(Some("R58M1"), "b"), now);
        r.list(Vec::new(), now);
        r.probed(1, probe(Some("R58M1"), "b"), now);
        assert_eq!(states(&r), [("R58M1".to_string(), Some(Problem::Offline))]);
    }
}
