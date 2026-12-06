use super::*;
use std::sync::mpsc::Receiver;
use std::sync::Mutex;

use crate::clipboard::{Format, PendingRender, Read};
use wire::types::ClipboardError;

struct Fake {
    dir: PathBuf,
    locked: bool,
}

impl Host for Fake {
    fn locked(&mut self) -> bool {
        self.locked
    }
    fn downloads(&mut self) -> Option<PathBuf> {
        Some(self.dir.clone())
    }
    fn make_folder(&mut self, dir: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(dir)
    }
    fn as_user<T>(&mut self, f: impl FnOnce() -> std::io::Result<T>) -> std::io::Result<T> {
        f()
    }
}

/// What reached the clipboard.
#[derive(Default)]
struct Clip {
    image: Mutex<Option<Vec<u8>>>,
    files: Mutex<Vec<PathBuf>>,
    pending: Mutex<Option<PendingRender>>,
}

impl Native for Clip {
    fn share(&self, _: bool) {}
    fn announce(&self, _: u64, _: Vec<Format>) {}
    fn provide(&self, id: &str, gen: u64, format: FormatKind, data: Option<Data>) -> bool {
        self.pending.lock().unwrap().as_mut().is_some_and(|p| p.provide(id, gen, format, data))
    }
    fn read(&self, _: FormatKind, _: Option<u32>) -> Result<Read, ClipboardError> {
        Err(ClipboardError::Unsupported)
    }
    fn put_image(&self, png: &[u8]) -> bool {
        *self.image.lock().unwrap() = Some(png.to_vec());
        true
    }
    fn put_files(&self, paths: &[PathBuf]) -> bool {
        *self.files.lock().unwrap() = paths.to_vec();
        true
    }
}

struct Test {
    t: Transfers<Fake>,
    clip: Arc<Clip>,
    events: Receiver<PlatformEvent>,
    sent: Vec<String>,
    notes: Vec<Option<Note>>,
    bytes: Vec<usize>,
}

impl Test {
    fn new(name: &str) -> Test {
        let dir = std::env::temp_dir().join(format!("deskway-transfer-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (out, events) = channel();
        let clip = Arc::new(Clip::default());
        Test { t: Transfers::new(Fake { dir, locked: false }, clip.clone(), out), clip, events, sent: vec![], notes: vec![], bytes: vec![] }
    }

    fn expect_clip(&mut self, gen: u64, kind: FormatKind, name: &str, size: u64, deadline: Instant) -> String {
        let request = PendingRender::new(gen, kind, deadline);
        let id = request.id.clone();
        *self.clip.pending.lock().unwrap() = Some(request);
        self.t.message(&serde_json::json!({
            "t": "put", "id": id, "kind": kind, "items": [{"n": name, "s": size}], "gen": gen
        }).to_string());
        id
    }

    fn take(&mut self) {
        for e in self.events.try_iter() {
            match e {
                PlatformEvent::FileMessage(m) => self.sent.push(m),
                PlatformEvent::TransferNote(n) => self.notes.push(n),
                PlatformEvent::FileData(b) => self.bytes.push(b.0.len()),
                other => panic!("unexpected {other:?}"),
            }
        }
    }

    fn last(&mut self) -> serde_json::Value {
        self.take();
        serde_json::from_str(self.sent.last().unwrap()).unwrap()
    }

    fn last_note(&mut self) -> Option<Note> {
        self.take();
        self.notes.last().unwrap().clone()
    }
}

#[test]
fn files_arrive_split_across_chunks_with_safe_unique_names() {
    let mut x = Test::new("put");
    let folder = x.t.host.dir.join("Deskway");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("a.txt"), b"old").unwrap();
    x.t.message(r#"{"t":"put","id":"p1","kind":"files","items":[{"n":"..\\..\\a.txt","s":5},{"n":"","s":0},{"n":"CON.txt","s":3}]}"#);
    assert_eq!(x.last()["t"], "ready");
    x.t.data(b"hel");
    x.t.data(b"loxyz");
    let done = x.last();
    assert_eq!(done["t"], "done");
    assert_eq!(done["names"][0], "a (2).txt");
    assert_eq!(std::fs::read(folder.join("a (2).txt")).unwrap(), b"hello");
    assert_eq!(std::fs::read(folder.join("a.txt")).unwrap(), b"old", "never replaced");
    assert_eq!(std::fs::read(folder.join("file")).unwrap(), b"");
    assert_eq!(std::fs::read(folder.join("_CON.txt")).unwrap(), b"xyz");
    assert_eq!(x.clip.files.lock().unwrap().len(), 3);
    assert!(x.last_note().unwrap().folder.is_some());
}

#[test]
fn next_deadline_is_the_earliest_pending_timeout() {
    let mut x = Test::new("deadline");
    let now = Instant::now();
    let early_note = now + NOTE_FOR;
    let stall = now + STALL;
    let late_note = stall + NOTE_FOR;

    assert_eq!(x.t.next_deadline(), None);
    x.t.note_until = Some(early_note);
    assert_eq!(x.t.next_deadline(), Some(early_note));

    x.t.message(r#"{"t":"put","id":"p1","kind":"image","items":[{"n":"image.png","s":4}]}"#);
    x.t.put.as_mut().unwrap().last_data = now;
    for (note_until, expected) in [(None, stall), (Some(early_note), early_note), (Some(late_note), stall)] {
        x.t.note_until = note_until;
        assert_eq!(x.t.next_deadline(), Some(expected));
    }
}

#[test]
fn a_stalled_transfer_ends_and_leaves_nothing() {
    let mut x = Test::new("stall");
    x.t.message(r#"{"t":"put","id":"s1","kind":"files","items":[{"n":"half.bin","s":10}]}"#);
    x.t.data(b"12345");
    let names: Vec<String> = std::fs::read_dir(x.t.host.dir.join("Deskway")).unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert!(matches!(names.as_slice(), [one] if one.starts_with(".deskway-upload-") && one.ends_with(".partial")),
        "half a file is only a hidden partial, never under its name: {names:?}");
    x.t.tick();
    assert_eq!(x.last()["t"], "ready", "still moving: nothing happens");
    x.t.put.as_mut().unwrap().last_data = Instant::now() - STALL - Duration::from_secs(1);
    x.t.tick();
    assert_eq!(x.last()["why"], "timeout");
    assert!(x.t.put.is_none());
    assert_eq!(std::fs::read_dir(x.t.host.dir.join("Deskway")).unwrap().count(), 0, "the half file is removed");
    assert!(x.last_note().is_none(), "the progress note is cleared");
    // Late bytes of the given-up transfer change nothing.
    x.t.data(b"67890");
    assert_eq!(x.last()["why"], "timeout");
    x.t.tick();
}

#[test]
fn the_received_note_goes_away_by_itself() {
    let mut x = Test::new("note");
    x.t.message(r#"{"t":"put","id":"n1","kind":"files","items":[{"n":"a.txt","s":2}]}"#);
    x.t.data(b"hi");
    assert_eq!(x.last()["t"], "done");
    assert!(x.last_note().is_some());
    x.t.tick();
    assert!(x.last_note().is_some(), "shown for a while");
    x.t.note_until = Some(Instant::now() - Duration::from_secs(1));
    x.t.tick();
    assert!(x.last_note().is_none(), "then gone");
    let n = x.notes.len();
    x.t.tick();
    x.take();
    assert_eq!(x.notes.len(), n, "cleared once, not again and again");
    assert!(x.t.host.dir.join("Deskway/a.txt").exists(), "the received file itself stays");
}

#[test]
fn zero_byte_files_finish_without_a_data_message() {
    let mut x = Test::new("empty");
    x.t.message(r#"{"t":"put","id":"empty","kind":"files","items":[{"n":"empty.bin","s":0}]}"#);
    assert_eq!(x.last()["t"], "done");
    assert_eq!(std::fs::metadata(x.t.host.dir.join("Deskway/empty.bin")).unwrap().len(), 0);
}

#[test]
fn cancelled_or_oversized_puts_leave_nothing() {
    let mut x = Test::new("cancel");
    x.t.message(r#"{"t":"put","id":"p1","kind":"files","items":[{"n":"big.bin","s":10}]}"#);
    x.t.data(b"12345");
    x.t.message(r#"{"t":"cancel","id":"p1"}"#);
    let folder = x.t.host.dir.join("Deskway");
    assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 0);
    x.t.message(r#"{"t":"put","id":"p2","kind":"files","items":[{"n":"x","s":3}]}"#);
    x.t.data(b"1234");
    assert_eq!(x.last()["why"], "size");
    assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 0);
    x.t.message(&format!(r#"{{"t":"put","id":"p3","kind":"files","items":[{{"n":"x","s":{}}}]}}"#, FILE_MAX + 1));
    assert_eq!(x.last()["why"], "big");
    let eleven: Vec<String> = (0..11).map(|i| format!(r#"{{"n":"f{i}","s":1}}"#)).collect();
    x.t.message(&format!(r#"{{"t":"put","id":"p4","kind":"files","items":[{}]}}"#, eleven.join(",")));
    assert_eq!(x.last()["why"], "big");
    x.t.message(&format!(r#"{{"t":"put","id":"p5","kind":"files","items":[{{"n":"a","s":{}}},{{"n":"b","s":1}}]}}"#, u64::MAX));
    assert_eq!(x.last()["why"], "big");
}

#[test]
fn nothing_moves_while_locked() {
    let mut x = Test::new("lock");
    x.t.host.locked = true;
    x.t.message(r#"{"t":"put","id":"p1","kind":"image","items":[{"n":"image.png","s":3}]}"#);
    assert_eq!(x.last()["why"], "locked");
    x.t.host.locked = false;
    x.t.message(r#"{"t":"put","id":"p2","kind":"image","items":[{"n":"image.png","s":3}]}"#);
    x.t.data(b"png");
    assert_eq!(x.last()["t"], "done");
    assert_eq!(x.clip.image.lock().unwrap().as_deref(), Some(&b"png"[..]));
}

#[test]
fn clipboard_answers_go_to_the_waiting_paste_not_to_downloads() {
    let mut x = Test::new("clip");
    x.expect_clip(3, FormatKind::Image, "image.png", 4, Instant::now() + Duration::from_secs(5));
    assert_eq!(x.last()["t"], "ready");
    x.t.data(b"\x89PN");
    x.t.data(b"G");
    assert_eq!(x.last()["t"], "done");
    assert_eq!(x.clip.pending.lock().unwrap().as_ref().unwrap().answer, Some(Some(Data::Image(b"\x89PNG".to_vec()))));
    assert!(x.clip.image.lock().unwrap().is_none(), "not put on the clipboard as a received picture");
    assert!(x.notes.is_empty(), "no note: the person pasted it");
    // Large text the same way; cancelled, the paste gets nothing.
    let id = x.expect_clip(4, FormatKind::Text, "t", 9, Instant::now() + Duration::from_secs(5));
    x.t.data(b"half");
    x.t.message(&serde_json::json!({ "t": "cancel", "id": id }).to_string());
    assert_eq!(x.clip.pending.lock().unwrap().as_ref().unwrap().answer, Some(None));
    // Text without a generation is no transfer.
    x.t.message(r#"{"t":"put","id":"p9","kind":"text","items":[{"n":"t","s":1}]}"#);
    assert_eq!(x.last()["why"], "unsupported");
}

#[test]
fn expired_clipboard_render_rejects_the_completed_transfer() {
    let mut x = Test::new("expired-render");
    let id = x.expect_clip(3, FormatKind::Image, "image.png", 4, Instant::now());
    assert_eq!(x.last()["t"], "ready");
    x.t.data(b"png!");
    assert_eq!(x.last(), serde_json::json!({ "t": "err", "id": id, "why": "gone" }));
    assert_eq!(x.clip.pending.lock().unwrap().as_ref().unwrap().answer, None);
}

#[test]
fn clipboard_data_goes_out_as_meta_chunks_and_fin() {
    let mut x = Test::new("out");
    x.t.send_out("g1", 5, "a.png", "image/png", &vec![1u8; CHUNK * 2 + 1]);
    x.take();
    let meta: serde_json::Value = serde_json::from_str(&x.sent[0]).unwrap();
    assert_eq!((meta["t"].as_str(), meta["gen"].as_u64(), meta["size"].as_u64(), meta["mime"].as_str()), (Some("meta"), Some(5), Some((CHUNK * 2 + 1) as u64), Some("image/png")));
    assert_eq!(x.bytes, vec![CHUNK, CHUNK, 1]);
    assert_eq!(x.last()["t"], "fin");
}

#[test]
fn requests_for_anything_else_are_answered() {
    let mut x = Test::new("other");
    x.t.message(r#"{"t":"zz","id":"g1"}"#);
    assert_eq!(x.last()["why"], "unsupported");
    x.t.message(r#"{"t":"done","id":"g2","names":[]}"#);
    assert_eq!((x.last()["id"].as_str(), x.last()["why"].as_str()), (Some("g2"), Some("unsupported")), "the host's own messages are not taken");
}

#[test]
fn names_are_made_safe() {
    assert_eq!(safe_name("C:\\Windows\\evil.exe"), "evil.exe");
    assert_eq!(safe_name("../../x"), "x");
    assert_eq!(safe_name("a<b>c?.txt. "), "abc.txt");
    assert_eq!(safe_name("nul"), "_nul");
    assert_eq!(safe_name("lpt1.log"), "_lpt1.log");
    assert_eq!(safe_name("COM¹.txt"), "_COM¹.txt");
    assert_eq!(safe_name("COM10"), "COM10");
    assert!(safe_name(&"x".repeat(400)).chars().count() <= 150);
    assert!(safe_name(&format!("{}.pdf", "y".repeat(400))).ends_with(".pdf"));
}
