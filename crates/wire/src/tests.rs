//! Contract tests: the Rust wire types against `proto/messages.json`, and `challenge` against
//! the golden strings in `proto/vectors.json`.
//!
//! Samples are built from the definition itself (every field, and required fields only), so a
//! message added to the definition is tested without writing a sample by hand.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Debug;

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Map, Value};

use super::challenge;
use super::contract::{input as s, messages as def, vector, vectors};
use super::control::{CaptureState, Control, Owner};
use super::file::File;
use super::moves::Move;
use super::signal::Signal;
use super::terminal::Terminal;
use super::types::*;

#[test]
fn attention_counts_waits_and_unseen_results() {
    use crate::types::{Attention, ProgressReason as R, ProgressState as S, TerminalProgress};
    let progress = |state, reason, unread| TerminalProgress { state, plugin: "Codex".into(), reason, unread };
    for (p, want) in [
        (progress(S::Waiting, Some(R::Permission), false), Some(Attention::Waiting)),
        (progress(S::Working, Some(R::Question), false), Some(Attention::Waiting)),
        (progress(S::Working, None, true), None),
        (progress(S::Done, None, true), Some(Attention::Done)),
        (progress(S::Done, Some(R::Error), true), Some(Attention::Failed)),
        (progress(S::Done, None, false), None),
    ] {
        assert_eq!(p.attention(), want, "{p:?}");
    }
}

#[test]
fn terminal_send_vectors_round_trip() {
    let vectors = crate::contract::vectors();
    let fixtures = &vectors["terminal_send"];
    let request = serde_json::from_value::<crate::file_manager::Request>(fixtures["resolve"].clone()).unwrap();
    let offer = serde_json::from_value::<crate::control::Control>(fixtures["offer"].clone()).unwrap();
    let error = serde_json::from_value::<crate::file_manager::Reply>(fixtures["no_directory"].clone()).unwrap();
    assert_eq!(serde_json::to_value(request).unwrap(), fixtures["resolve"]);
    assert_eq!(serde_json::to_value(offer).unwrap(), fixtures["offer"]);
    assert_eq!(serde_json::to_value(error).unwrap(), fixtures["no_directory"]);
}

#[test]
fn audio_control_vectors_round_trip() {
    let all = vectors();
    let cases = all["control"].as_array().unwrap();
    assert_eq!(cases.len(), 2);
    for (on, vector) in [true, false].into_iter().zip(cases) {
        let m = Control::Audio { on };
        assert_eq!(serde_json::from_value::<Control>(vector.clone()).unwrap(), m);
        assert_eq!(serde_json::to_value(m).unwrap(), *vector);
    }
}

#[test]
fn terminal_group_vectors_round_trip() {
    let all = vectors();
    let groups = &all["terminal_groups"];
    for value in groups["control"].as_array().unwrap() {
        let message: Control = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(serde_json::to_value(message).unwrap(), *value);
    }
    let assign = &groups["control"][1];
    let mut invalid = assign.clone();
    invalid["op"]["terminal"] = json!(2);
    assert!(serde_json::from_value::<Control>(invalid).is_err());
    let mut invalid = assign.clone();
    invalid["op"]["before"] = json!(2);
    assert!(serde_json::from_value::<Control>(invalid).is_err());
    for value in groups["terminal"].as_array().unwrap() {
        let message: Terminal = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(serde_json::to_value(message).unwrap(), *value);
    }
}

// ---- samples from the definition ----

fn sample(def: &Value, field: &Value, full: bool) -> Value {
    if let Some(values) = field["enum"].as_array() {
        return values[0].clone();
    }
    let of = |name: &Value| sample(def, &json!({ "type": name }), full);
    match field["type"].as_str().expect("field type") {
        "string" => json!("x"),
        "integer" => json!(1),
        "number" => json!(1.5),
        "boolean" => json!(true),
        "any" | "object" => json!({}),
        "array" => json!([of(&field["items"])]),
        "map" => json!({ "KeyA": sample(def, &json!({ "type": field["values"], "enum": field["value_enum"] }), full) }),
        name => {
            let t = &def["types"][name];
            assert!(t.is_object(), "unknown type {name}");
            if let Some(variants) = t["variants"].as_object() {
                let (kind, shapes) = variants.iter().next().unwrap();
                let mut value = object(def, &shapes[0], full);
                value[t["discriminator"].as_str().unwrap()] = json!(kind);
                return value;
            }
            object(def, &t["fields"], full)
        }
    }
}

fn object(def: &Value, fields: &Value, full: bool) -> Value {
    let mut out = Map::new();
    for (name, f) in fields.as_object().expect("fields") {
        if full || !f["optional"].as_bool().expect("optional is set") {
            out.insert(name.clone(), sample(def, f, full));
        }
    }
    Value::Object(out)
}

fn required(fields: &Value) -> Vec<String> {
    fields.as_object().unwrap().iter().filter(|(_, f)| f["optional"] == false).map(|(k, _)| k.clone()).collect()
}

/// Deserializes `v` as `T`, serializes it again and expects the same JSON: names, presence of
/// optional fields and value types all agree.
fn round_trip<T: Serialize + DeserializeOwned + Debug>(what: &str, v: &Value) -> T {
    let t: T = serde_json::from_value(v.clone()).unwrap_or_else(|e| panic!("{what}: {v} does not deserialize: {e}"));
    assert_eq!(&serde_json::to_value(&t).unwrap(), v, "{what}: round trip changes the message");
    t
}

fn must_fail<T: DeserializeOwned + Debug>(what: &str, v: &Value) {
    assert!(serde_json::from_value::<T>(v.clone()).is_err(), "{what}: {v} deserializes, but a required field is missing");
}

// ---- channels ----

fn check_channel<T: Serialize + DeserializeOwned + Debug>(channel: &str, table: &[(&str, &[&str])], kind: fn(&T) -> &'static str) {
    check_channel_except::<T>(channel, table, kind, &[]);
}

/// As `check_channel`, for the messages of `channel` other than those of `other`, another
/// channel's type that the receiver reads first.
fn check_channel_except<T: Serialize + DeserializeOwned + Debug>(channel: &str, table: &[(&str, &[&str])], kind: fn(&T) -> &'static str, other: &[(&str, &[&str])]) {
    let def = def();
    let ch = &def["channels"][channel];
    let tag = ch["discriminator"].as_str().expect("discriminator");
    let (theirs, messages): (Vec<&Value>, Vec<&Value>) = ch["messages"].as_array().unwrap().iter()
        .partition(|m| other.iter().any(|(t, _)| m["type"] == *t));
    for m in theirs {
        let fields: BTreeSet<&str> = m["fields"].as_object().unwrap().keys().map(String::as_str).collect();
        let (_, expected) = other.iter().find(|(t, _)| m["type"] == *t).unwrap();
        assert_eq!(fields, expected.iter().copied().collect(), "{channel} {}: fields differ from the other channel's", m["type"]);
    }

    let wanted: BTreeMap<String, BTreeSet<String>> = messages.iter().map(|m| (m["type"].as_str().unwrap().to_string(), m["fields"].as_object().unwrap().keys().cloned().collect())).collect();
    let have: BTreeMap<String, BTreeSet<String>> = table.iter().map(|(t, f)| (t.to_string(), f.iter().map(|s| s.to_string()).collect())).collect();
    assert_eq!(have, wanted, "{channel}: Rust messages and fields differ from messages.json");

    for m in messages {
        let ty = m["type"].as_str().unwrap();
        let what = format!("{channel} {ty}");
        for full in [true, false] {
            let mut v = object(&def, &m["fields"], full);
            v.as_object_mut().unwrap().insert(tag.into(), json!(ty));
            let t: T = round_trip(&what, &v);
            assert_eq!(kind(&t), ty, "{what}: wrong variant");
            if full {
                for r in required(&m["fields"]) {
                    let mut less = v.clone();
                    less.as_object_mut().unwrap().remove(&r);
                    must_fail::<T>(&format!("{what} without {r}"), &less);
                }
                for (name, f) in m["fields"].as_object().unwrap() {
                    for value in f["enum"].as_array().into_iter().flatten() {
                        let mut other = v.clone();
                        other[name] = value.clone();
                        round_trip::<T>(&format!("{what} {name}={value}"), &other);
                    }
                }
            }
        }
    }
}

#[test]
fn signaling_browser_matches_the_definition() {
    check_channel::<crate::client::Client>("signaling.browser", crate::client::Client::TYPES, crate::client::Client::kind);
}

#[test]
fn signaling_host_matches_the_definition() {
    check_channel::<Signal>("signaling.host", Signal::TYPES, Signal::kind);
    round_trip::<Signal>("workspace and AI sessions", &crate::contract::vectors()["workspace_sessions"]["status"]);
    round_trip::<Signal>("terminal left at the computer", &json!({
        "type": "status",
        "displays": [],
        "ai_sessions": [], "ai_levels": {},
        "terminals": [{ "id": 2, "number": 1, "since": 123, "attached": false, "name": "This computer", "left": 456, "here": true }],
    }));
}

#[test]
fn control_matches_the_definition() {
    // The reliable channel repeats the last move of a motion: the host reads it as a `Move`.
    check_channel_except::<Control>("control", Control::TYPES, Control::kind, Move::TYPES);
    for message in crate::contract::vectors()["workspace_sessions"]["control"].as_array().unwrap() {
        round_trip::<Control>("workspace control", message);
    }
}

#[test]
fn move_matches_the_definition() {
    check_channel::<Move>("move", Move::TYPES, Move::kind);
}

#[test]
fn file_matches_the_definition() {
    check_channel::<File>("file", File::TYPES, File::kind);
}

#[test]
fn terminal_matches_the_definition() {
    use super::terminal::{ReplayEncoding, TerminalError, FRAME, INPUT_WINDOW, OUTPUT_WINDOW, REPLAY_HISTORY, REPLAY_MAX};
    check_channel::<Terminal>("terminal", Terminal::TYPES, Terminal::kind);
    let def = def();
    assert_eq!(def["channels"]["terminal"]["max_bytes"], FRAME);
    assert_eq!(def["channels"]["terminal"]["output_window_bytes"], OUTPUT_WINDOW);
    assert_eq!(def["channels"]["terminal"]["input_window_bytes"], INPUT_WINDOW);
    assert_eq!(def["channels"]["terminal"]["replay_history_bytes"], REPLAY_HISTORY);
    assert_eq!(def["channels"]["terminal"]["replay_max_bytes"], REPLAY_MAX);
    assert_eq!(TerminalError::VALUES, values(field(&def, "terminal", "error", "why")));
    assert_eq!(ReplayEncoding::VALUES, values(field(&def, "terminal", "opened", "encoding")));
}

#[test]
fn file_transfer_matches_the_definition() {
    use super::file_transfer::{CHANNEL, Error, FRAME, HEADER, Message, WINDOW};
    check_channel::<Message>(CHANNEL, Message::TYPES, Message::kind);
    let def = def();
    assert_eq!(def["channels"][CHANNEL]["max_bytes"], FRAME);
    assert_eq!(def["channels"][CHANNEL]["header_bytes"], HEADER);
    assert_eq!(def["channels"][CHANNEL]["window_bytes"], WINDOW);
    assert_eq!(Error::VALUES, values(field(&def, CHANNEL, "error", "why")));
}

#[test]
fn file_content_matches_the_definition() {
    use super::file_content::{CHANNEL, Message};
    check_channel::<Message>(CHANNEL, Message::TYPES, Message::kind);
    let def = def();
    let channel = &def["channels"][CHANNEL];
    assert_eq!(channel["max_bytes"], super::file_transfer::FRAME);
    assert_eq!(channel["header_bytes"], super::file_transfer::HEADER);
    assert_eq!(channel["window_bytes"], super::file_transfer::WINDOW);
}

#[test]
fn inspect_matches_the_definition() {
    use super::inspect::*;
    let def = def();
    let channel = &def["channels"][CHANNEL];
    assert_eq!(channel["max_bytes"], MAX_BYTES);
    for (types, message) in [(Request::TYPES, &channel["messages"][0]), (Reply::TYPES, &channel["messages"][1])] {
        assert_eq!(types.iter().map(|(name, _)| json!(name)).collect::<Vec<_>>(), [message["type"].clone()]);
        let mut value = object(&def, &message["fields"], true);
        value["t"] = message["type"].clone();
        if types == Request::TYPES { round_trip::<Request>("ask", &value); } else { round_trip::<Reply>("answer", &value); }
    }
}

#[test]
fn file_manager_matches_the_definition() {
    use super::file_manager::*;
    let def = def();
    let channel = &def["channels"][CHANNEL];
    assert_eq!(channel["max_bytes"], MAX_BYTES);
    for (direction, types) in [("browser->host", Request::TYPES), ("host->browser", Reply::TYPES)] {
        let from_definition: BTreeSet<_> = channel["messages"].as_array().unwrap().iter()
            .filter(|m| m["directions"].as_array().unwrap().iter().any(|d| d == direction))
            .map(|m| m["type"].as_str().unwrap()).collect();
        assert_eq!(types.iter().map(|(name, _)| *name).collect::<BTreeSet<_>>(), from_definition);
        for (name, fields) in types {
            let message = channel["messages"].as_array().unwrap().iter()
                .find(|message| message["type"] == *name).unwrap();
            let described = message["fields"].as_object().unwrap();
            assert!(fields.iter().all(|field| described.contains_key(*field)), "{name}");
            if matches!(*name, "neighbor" | "neighbor_result") {
                assert_eq!(fields.len(), described.len(), "{name}");
            }
            let mut value = object(&def, &message["fields"], true);
            value.as_object_mut().unwrap().retain(|key, _| fields.contains(&key.as_str()));
            value["t"] = (*name).into();
            if *name == "job_start" {
                value["op"] = serde_json::json!({"kind":"search","query":"x","hidden":false,"dir":{"path":["x"],"stamp":"y"}});
            }
            if *name == "job_update" {
                value["conflict"]["choices"] = serde_json::json!(["replace", "merge", "keep_both", "skip"]);
            }
            if direction == "browser->host" {
                round_trip::<Request>(name, &value);
            } else {
                round_trip::<Reply>(name, &value);
            }
        }
    }
    check_struct::<FileDir>("FileDir", FileDir::FIELDS);
    check_struct::<FileRef>("FileRef", FileRef::FIELDS);
    check_struct::<FileRow>("FileRow", FileRow::FIELDS);
    check_struct::<FileSort>("FileSort", FileSort::FIELDS);
    check_struct::<FileVolume>("FileVolume", FileVolume::FIELDS);
    check_struct::<FilePlace>("FilePlace", FilePlace::FIELDS);
    check_struct::<SearchHit>("SearchHit", SearchHit::FIELDS);
    check_struct::<FileCounts>("FileCounts", FileCounts::FIELDS);
    check_struct::<FileEntry>("FileEntry", FileEntry::FIELDS);
    assert_eq!(FileKind::VALUES, values(&def["types"]["FileEntry"]["fields"]["kind"]));
}

// ---- shared types and value sets ----

fn check_struct<T: Serialize + DeserializeOwned + Debug>(name: &str, fields: &[&str]) {
    let def = def();
    let t = &def["types"][name];
    let wanted: BTreeSet<&str> = t["fields"].as_object().unwrap_or_else(|| panic!("no type {name}")).keys().map(String::as_str).collect();
    assert_eq!(fields.iter().copied().collect::<BTreeSet<_>>(), wanted, "{name}: fields differ");
    let full = object(&def, &t["fields"], true);
    round_trip::<T>(name, &full);
    round_trip::<T>(name, &object(&def, &t["fields"], false));
    for r in required(&t["fields"]) {
        let mut less = full.clone();
        less.as_object_mut().unwrap().remove(&r);
        must_fail::<T>(&format!("{name} without {r}"), &less);
    }
}

#[test]
fn shared_types_match_the_definition() {
    check_struct::<Display>("Display", Display::FIELDS);
    check_struct::<Machine>("Machine", Machine::FIELDS);
    check_struct::<Usage>("Usage", Usage::FIELDS);
    check_struct::<DiskUsage>("DiskUsage", DiskUsage::FIELDS);
    check_struct::<IceServer>("ICEServer", IceServer::FIELDS);
    check_struct::<View>("View", View::FIELDS);
    check_struct::<IceCandidate>("IceCandidate", IceCandidate::FIELDS);
    check_struct::<OfferAuth>("OfferAuth", OfferAuth::FIELDS);
    check_struct::<AnswerAuth>("AnswerAuth", AnswerAuth::FIELDS);
    check_struct::<Holder>("Holder", Holder::FIELDS);
    check_struct::<ProxiedDevice>("ProxiedDevice", ProxiedDevice::FIELDS);
    check_struct::<TerminalStatus>("TerminalStatus", TerminalStatus::FIELDS);
    check_struct::<Mods>("Mods", Mods::FIELDS);
    check_struct::<Locks>("Locks", Locks::FIELDS);
    check_struct::<Item>("Item", Item::FIELDS);
    check_struct::<Format>("Format", Format::FIELDS);
}

fn values(v: &Value) -> Vec<&str> {
    v["enum"].as_array().unwrap_or_else(|| panic!("no enum in {v}")).iter().map(|x| x.as_str().unwrap()).collect()
}

fn field<'a>(def: &'a Value, channel: &str, ty: &str, name: &str) -> &'a Value {
    let m = def["channels"][channel]["messages"].as_array().unwrap().iter().find(|m| m["type"] == ty).unwrap_or_else(|| panic!("no {channel} {ty}"));
    &m["fields"][name]
}

#[test]
fn value_sets_match_the_definition() {
    let def = def();
    let t = |ty: &str, f: &str| def["types"][ty]["fields"][f].clone();
    assert_eq!(Reason::VALUES, values(field(&def, "control", "end", "reason")));
    assert_eq!(CaptureState::VALUES, values(field(&def, "control", "capture", "v")));
    assert_eq!(Owner::VALUES, values(field(&def, "control", "cb", "owner")));
    assert_eq!(ClipboardError::VALUES, values(field(&def, "control", "cberr", "why")));
    assert_eq!(ClipboardError::VALUES, values(field(&def, "ipc", "ClipboardFailed", "why")));
    assert_eq!(FormatKind::VALUES, values(field(&def, "control", "cbreq", "format")));
    assert_eq!(FormatKind::VALUES, values(&t("Format", "kind")));
    assert_eq!(TransferKind::VALUES, values(field(&def, "file", "put", "kind")));
    assert_eq!(TransferError::VALUES, values(field(&def, "file", "err", "why")));
    assert_eq!(Reason::VALUES, values(field(&def, "signaling.host", "bye", "reason")));
    assert_eq!(Reason::VALUES, values(field(&def, "signaling.browser", "bye", "reason")));
    assert_eq!(AuthKind::VALUES, values(&t("OfferAuth", "k")));
    assert_eq!(AiState::VALUES, values(field(&def, "signaling.host", "status", "ai_state")));
    assert_eq!(AiState::VALUES, values(&t("AiView", "state")));
    assert_eq!(Level::VALUES, values(&t("AiView", "level")));
    assert_eq!(Form::VALUES, values(&t("ProxiedDevice", "form")));
    assert_eq!(Access::VALUES, values(&t("ProxiedDevice", "access")));
    assert_eq!(Problem::VALUES, values(&t("ProxiedDevice", "problem")));
    assert_eq!(Problem::VALUES, values(&t("Device", "problem")));
    assert_eq!(ProxiedOs::VALUES, values(&t("ProxiedDevice", "os")));
}

#[test]
fn version_and_capabilities_match_the_definition() {
    let def = def();
    assert_eq!(def["constants"]["clipboard_inline_bytes"]["value"], super::CLIPBOARD_INLINE);
    assert_eq!(def["constants"]["latency_bars_ms"]["value"], serde_json::json!(super::LATENCY_BARS_MS));
    assert_eq!(def["constants"]["max_workspaces"]["value"], super::MAX_WORKSPACES);
    assert_eq!(def["constants"]["max_ai_sessions"]["value"], super::MAX_AI_SESSIONS);
    let version: Value = serde_json::from_str(include_str!("../../../proto/version.json")).unwrap();
    assert_eq!(version["protocol_version"], super::PROTOCOL_VERSION);
    let names: Vec<&str> = def["capabilities"].as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap()).collect();
    assert_eq!(super::caps::ALL, names);
}

// ---- golden vectors ----

fn sha_hex(s: &str) -> String {
    crate::crypto::hex(&crate::crypto::sha256(s.as_bytes()))
}

#[test]
fn vectors_are_self_consistent() {
    let all = vectors();
    for v in all["vectors"].as_array().unwrap() {
        let string = v["string"].as_str().unwrap();
        assert_eq!(v["sha256"], sha_hex(string), "{}", v["format"]);
        assert!(string.starts_with(&format!("{}\n", v["format"].as_str().unwrap())), "{}", v["format"]);
    }
}

#[test]
fn challenge_produces_the_signed_formats() {
    let all = vectors();
    let v = vector(&all, "deskway-answer-v1");
    assert_eq!(challenge::answer_v1(s(v, "host"), s(v, "session"), s(v, "offer"), s(v, "answer")), v["string"].as_str().unwrap());

    let v = vector(&all, "deskway-code-v3");
    assert_eq!(challenge::code_v3(s(v, "key")), v["string"].as_str().unwrap());
    assert_eq!(challenge::key_code(s(v, "key")), v["code"].as_str().unwrap());
    let v = vector(&all, "deskway-ai-login-v1");
    assert_eq!(challenge::ai_login_v1(s(v, "name"), v["inputs"]["ts"].as_i64().unwrap()), v["string"].as_str().unwrap(), "ai-login-v1");
}

#[test]
fn new_nonces_are_random_and_canonical() {
    let (a, b) = (challenge::new_nonce(), challenge::new_nonce());
    assert_eq!(a.len(), 22);
    assert_ne!(a, b);
}

#[test]
fn the_tools_are_defined_once_each_with_an_object_schema() {
    let mut names = BTreeSet::new();
    for t in crate::tools::catalog() {
        assert!(names.insert(t.name.as_str()), "{} is defined twice", t.name);
        assert_eq!(t.input["type"], "object", "{}", t.name);
        assert!(!t.description.is_empty(), "{}", t.name);
        assert!(t.input["properties"].get("computer").is_none(), "{}: computer is the deskway command's, not a tool's", t.name);
    }
}
