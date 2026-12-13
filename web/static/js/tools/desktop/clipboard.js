// The shared clipboard, this browser's side (RDP CLIPRDR model; host: host/src/clipboard).
// Copying announces formats only; data moves when something pastes:
// - Copied here: the format list goes to the computer (`cb`), found by `clipboardchange`
//   where the browser has it, else when the page comes to the front and once a second while
//   it is there. The page keeps that copy in memory to answer a paste (`cbreq`) later
//   (`cbdata`, large data as a transfer on the file channel, or `cberr`). Once the computer
//   acknowledges the copy, the page offers Paste. Browsers that require a tap offer it at
//   session start, when sharing turns on, and on a return from a hidden page, then read and
//   announce on that tap.
// - Copied on the computer (`cb` from the host): text goes onto this device's clipboard at
//   once (when the page is in front, else when it is again, if still the latest). Text that
//   needs a tap or a fetch waits for “Get it here”, like pictures and files.
// Sharing is the computer's setting. Sync runs only between different devices.
// Clipboard-ui.js draws the offer and the progress of a paste.
//
// Public surface: share, gen, owner, remote, news, serving, fetching, pendingText, ui,
// setShare(on), toggleShare(), onHostMessage(m), onFileText(m), onFileBytes(data), check(),
// take(), cancelServing(), cancelFetch(r), forget(), destroy().
import { isFilePickerReturn } from '../../core/dom.js';
import { randomId } from '../../core/env.js';
import { t } from '../../core/i18n.js';
import { CAPS, CLIPBOARD_INLINE, Control, FileMsg } from '../../core/proto.js';
import { maskPreview } from '../../session/clipboard-preview.js';
import { ClipboardUi } from './clipboard-ui.js';
import { saveBlob } from '../../session/download-file.js';
import { whyText } from '../../models/transfer-text.js';
import { pasteKey } from '../../ui/input/text-box.js';

// Without `clipboardchange`, how often the clipboard is checked while the page is in front:
// a copy is announced before anyone can switch to the remote screen and paste.
const CHECK_EVERY = 1000;
// The computer's refusals of a request that have words of their own; its others (unsupported,
// io) say only that it failed.
const FETCH_WHY = new Set(['gone', 'big', 'denied']);
const MIME = { text: 'text/plain', html: 'text/html', image: 'image/png' };

// Whether this browser refuses this site its clipboard (the person, or a policy, said no).
async function readDenied() {
  try { return (await navigator.permissions.query({ name: 'clipboard-read' })).state === 'denied'; } catch { return false; }
}

// Text and HTML are compared by content, images by size.
async function readLocal() {
  const formats = [];
  const parts = [];
  const blobs = Object.create(null);
  try {
    const items = await navigator.clipboard.read();
    for (const [kind, mime] of Object.entries(MIME)) {
      const item = items.find((i) => i.types.includes(mime));
      if (!item) continue;
      const blob = await item.getType(mime);
      blobs[kind] = blob;
      formats.push({ kind, size: blob.size });
      parts.push(`${kind}:${kind === 'image' ? blob.size : await blob.text()}`);
    }
  } catch {
    return null;
  }
  return { formats, sig: parts.join('\n'), blobs };
}

const inFront = () => !document.hidden && document.hasFocus();

async function previewText(blobs) {
  if (blobs.text) return blobs.text.text();
  const template = document.createElement('template');
  template.innerHTML = await blobs.html.text();
  return template.content.textContent;
}

function imageThumbnail(bitmap) {
  // The page's image policy allows data URLs. Encode only the small, square crop.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 56;
  const { width, height } = bitmap;
  const size = Math.min(width, height);
  canvas.getContext('2d').drawImage(bitmap, (width - size) / 2, (height - size) / 2, size, size, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

export class Clipboard {
  constructor(s) {
    this.s = s;
    // As the computer has it: it says so when the session opens.
    this.share = false;
    this.lastMode = this.mode;
    this.revision = 0;
    this.offerOnCheck = false;
    // The host's latest generation, whose it is, and its formats.
    this.gen = 0;
    this.owner = null;
    this.formats = [];
    // What waits for “Get it here”: { gen, image } | { gen, files } | { gen, text, inlineText? }.
    this.remote = null;
    this.news = 0;
    // The last local clipboard announced (or written here), so it is not announced again.
    this.lastSig = null;
    // The pending announcement and the acknowledged copy used to serve paste requests.
    this.announcing = null;
    this.local = null;
    this.offer = null;
    this.tapOnly = false;
    // Text from the computer waiting for the page to come to the front: { gen, text }.
    this.pendingText = null;
    // A paste on the computer being answered: { id, gen, format, started, done, total }.
    this.serving = null;
    // This page's own requests (“Get it here”, large text): id -> request.
    this.fetching = new Map();
    // The incoming bytes on the file channel belong to this request id.
    this.incoming = null;
    this.ui = new ClipboardUi(this, s);
    this.watch();
  }

  // ---- the computer's setting ----

  get mode() { return this.s.here ? 'here' : this.share ? 'shared' : 'off'; }

  setShare(on) {
    this.share = !!on;
    this.updateSharing(true);
  }

  updateSharing(refresh = false) {
    const mode = this.mode;
    const changed = mode !== this.lastMode;
    if (!changed && (!refresh || mode !== 'shared')) return;
    this.lastMode = mode;
    if (mode !== 'shared') {
      this.forget();
    } else {
      // This page's clipboard is announced as it is now, as RDP does when a session starts.
      this.lastSig = null;
      if (changed) this.offerOnCheck = true;
      this.check();
    }
    this.ui.update();
    this.s.updateRemoteControls();
  }

  toggleShare() {
    if (this.mode !== 'here' && this.s.hasCap(CAPS.DESK)) this.s.send({ t: Control.CLIP_SHARE, on: !this.share });
  }

  // Drop both sides' offers and invalidate reads still in flight.
  forget() {
    this.revision++;
    this.offerOnCheck = false;
    this.readDeniedNote?.remove();
    this.readDeniedNote = null;
    this.endPickedImage(this.pickedImage, false, false);
    this.announcing = null;
    this.lastSig = null;
    this.local = null;
    this.offer = null;
    this.remote = null;
    this.news = 0;
    this.pendingText = null;
    this.gen = 0;
    this.owner = null;
    this.formats = [];
    if (this.serving) {
      const { id } = this.serving;
      this.endServing();
      this.s.transfer.cancelJob(id);
    }
    for (const r of [...this.fetching.values()]) this.endFetch(r);
    this.ui.drawNote();
  }

  // ---- this device's clipboard changes ----

  watch() {
    const c = navigator.clipboard;
    this.onFront = () => {
      if (document.hidden) return;
      this.check();
      this.writePending();
    };
    let wasHidden = document.visibilityState === 'hidden';
    this.onVisibility = (event) => {
      const state = document.visibilityState;
      const returned = wasHidden && state === 'visible';
      wasHidden = state === 'hidden';
      if (returned && !isFilePickerReturn(event)) {
        this.check(true);
        this.writePending();
      }
    };
    window.addEventListener('focus', this.onFront);
    document.addEventListener('visibilitychange', this.onVisibility);
    if (c && 'onclipboardchange' in c) {
      this.onChange = () => this.check();
      c.addEventListener('clipboardchange', this.onChange);
    } else {
      this.timer = setInterval(() => { if (!document.hidden && document.hasFocus()) this.check(); }, CHECK_EVERY);
    }
  }

  // Announces this device's clipboard if it changed. Formats only, never the content.
  async check(returned = false) {
    if (!this.canShare() || this.pickedImage) return;
    // A visibility return can arrive while the focus check is already reading.
    if (returned) this.offerOnCheck = true;
    if (this.checking) {
      this.checkAgain = true;
      return;
    }
    if (this.tapOnly) {
      if (this.offerOnCheck) this.offerOnFront();
      this.offerOnCheck = false;
      return;
    }
    this.checking = true;
    const revision = this.revision;
    const current = () => this.revision === revision && this.canShare();
    try {
      const local = await readLocal();
      if (!current()) return;
      if (!local) {
        const denied = await readDenied();
        if (!current()) return;
        if (denied) this.noteReadDenied();
        else if (inFront()) {
          this.tapOnly = true;
          if (this.offerOnCheck) this.offerOnFront();
        }
        return;
      }
      this.readDeniedNote?.remove();
      this.readDeniedNote = null;
      if (local.sig !== this.lastSig) await this.announce(local);
    } finally {
      if (revision === this.revision) this.offerOnCheck = false;
      this.endCheck();
    }
  }

  endCheck() {
    this.checking = false;
    if (this.checkAgain) {
      this.checkAgain = false;
      this.check();
    }
  }

  canShare() {
    return this.mode === 'shared' && this.s.connected && this.s.hasCap(CAPS.DESK);
  }

  canPasteImage() {
    return this.mode !== 'off' && this.s.connected && this.s.hasCap(CAPS.DESK) && this.s.hasCap(CAPS.INPUT)
      && !this.s.blocked && this.s.transfer?.open();
  }

  // Publish the PNG and wait for the host app to read it.
  pasteImage(blob, signal) {
    if (signal.aborted || !this.canPasteImage() || this.announcing || this.serving || this.pickedImage) return false;
    if (this.mode === 'here') return this.pasteHereImage(blob, signal);
    return new Promise((resolve) => {
      const abort = () => this.endPickedImage(picked, false);
      const picked = this.pickedImage = { resolve };
      picked.armTimeout = () => {
        clearTimeout(picked.timer);
        picked.timer = setTimeout(() => this.endPickedImage(picked, 'timeout'), 20000);
      };
      picked.armTimeout();
      picked.cleanup = () => {
        clearTimeout(picked.timer);
        signal.removeEventListener('abort', abort);
      };
      signal.addEventListener('abort', abort, { once: true });
      const local = { formats: [{ kind: 'image', size: blob.size }], blobs: { image: blob }, picked };
      this.announce(local).then((sent) => { if (!sent) abort(); }, abort);
    });
  }

  async pasteHereImage(blob, signal) {
    const result = await this.s.transfer.placeImage(blob, signal);
    if (result !== true) return result;
    if (signal.aborted || !this.canPasteImage()) return false;
    this.sendPasteKey();
    return true;
  }

  sendPasteKey() {
    pasteKey({ sink: this.s.keyboard.sink, mac: this.s.device.os === 'macos' });
  }

  endPickedImage(picked, result, resume = true) {
    if (!picked || this.pickedImage !== picked) return;
    this.pickedImage = null;
    picked.cleanup();
    if (this.announcing?.local.picked === picked) this.announcing = null;
    if (this.serving?.picked === picked) this.cancelServing();
    if (result !== true) {
      if (this.local?.picked === picked) this.local = null;
      if (picked.displacedSig !== undefined && this.lastSig === picked.displacedSig) this.lastSig = null;
    }
    picked.resolve(result);
    if (resume) this.check();
  }

  async announce(local, paste = null) {
    if (this.announcing) return;
    const revision = this.revision;
    const { picked } = local;
    const image = local.formats.find((f) => f.kind === 'image');
    const preview = !paste && !picked && this.s.hasCap(CAPS.INPUT) && local.formats.length;
    if (image && (picked || local.sig !== this.lastSig)) {
      try {
        const bmp = await createImageBitmap(local.blobs.image);
        try {
          Object.assign(image, { w: bmp.width, h: bmp.height });
          if (preview) local.thumbnail = imageThumbnail(bmp);
        } finally { bmp.close(); }
      } catch { /* size only */ }
    } else if (image && this.local?.sig === local.sig) {
      Object.assign(image, this.local.formats.find((f) => f.kind === 'image'));
    }
    if (preview) local.offer = { image, text: image ? undefined : maskPreview(await previewText(local.blobs)), thumbnail: local.thumbnail };
    if (this.revision !== revision || !this.canShare() || this.announcing) return;
    if (picked ? this.pickedImage !== picked || !this.canPasteImage() : this.pickedImage) return;
    if (paste ? this.offer !== paste || !this.s.hasCap(CAPS.INPUT) : !picked && local.sig === this.lastSig) return;
    const id = randomId();
    if (!this.s.send({ t: Control.CLIPBOARD, formats: local.formats, id })) return;
    if (!paste) this.dismissOffer();
    if (picked) picked.displacedSig = this.local?.sig;
    else this.lastSig = local.sig;
    this.announcing = { id, paste, local };
    return true;
  }

  offerOnFront() {
    if (document.visibilityState !== 'visible' || !this.s.hasCap(CAPS.INPUT)) return;
    this.offer = {};
    this.ui.drawNote();
  }

  dismissOffer() {
    this.offer = null;
    this.ui.drawNote();
  }

  async paste(offer) {
    if (this.offer !== offer || !this.canShare() || !this.s.hasCap(CAPS.INPUT) || this.serving) return;
    if (!this.tapOnly) { this.sendPasteKey(); return; }
    if (this.checking || this.announcing) return;
    this.checking = true;
    try {
      const local = await readLocal();
      if (this.offer !== offer || !this.canShare()) return;
      if (local?.formats.length) {
        offer.failed = false;
        this.ui.drawNote();
        await this.announce(local, offer);
      } else {
        this.offer = { failed: true };
        this.ui.drawNote();
      }
    } finally {
      this.endCheck();
    }
  }

  noteReadDenied() {
    this.readDeniedNote ??= this.s.note(t('clip.readDenied'), 8000);
  }

  // ---- messages from the computer ----

  onHostMessage(m) {
    if (m.t === Control.CLIP_SHARE) { this.setShare(m.on); return; }
    if (this.mode === 'here') return;
    if (m.t === Control.CLIPBOARD) this.onAnnounce(m);
    else if (m.t === Control.CLIPBOARD_REQUEST) this.serve(m);
    else if (m.t === Control.CLIPBOARD_DATA) this.onData(m);
    else if (m.t === Control.CLIPBOARD_ERROR) this.onError(m);
  }

  // The computer's clipboard state: the latest generation wins.
  onAnnounce(m) {
    if (!this.share || !Number.isInteger(m.gen) || m.gen < this.gen) return;
    if (m.owner === 'browser' && !(this.announcing && m.id === this.announcing.id)) return;
    this.gen = m.gen;
    this.owner = m.owner;
    this.formats = m.formats || [];
    this.remote = null;
    this.pendingText = null;
    // A newer announcement makes earlier requests of this page pointless.
    for (const r of [...this.fetching.values()]) if (r.gen < m.gen) this.cancelFetch(r);
    if (m.owner === 'host') {
      const picked = this.pickedImage;
      // Until the matching acknowledgement, a host copy may precede the picked image.
      const superseded = picked && this.local?.picked === picked && this.local.gen < m.gen;
      if (superseded) this.endPickedImage(picked, false, false);
      this.local = null;
      if (!this.announcing?.paste || this.announcing.paste !== this.offer) this.dismissOffer();
      const has = (k) => this.formats.find((f) => f.kind === k);
      const image = has('image');
      const files = has('files');
      const text = has('text');
      if (image) this.remote = { gen: m.gen, image };
      else if (files) this.remote = { gen: m.gen, files: (files.items || []).slice(0, 100) };
      // Text too long to travel with the announcement waits like a picture: nothing moves
      // until “Get it here”.
      else if (text && typeof m.text !== 'string') this.remote = { gen: m.gen, text };
      this.news = this.remote ? 1 : 0;
      if (typeof m.text === 'string') {
        this.pendingText = { gen: m.gen, text: m.text };
        this.writePending();
      }
      if (superseded) this.check();
    } else if (m.owner === 'browser') {
      this.news = 0;
      const { paste, local } = this.announcing;
      this.announcing = null;
      this.refusedSaid = false;
      local.gen = m.gen;
      this.local = local;
      if (local.picked) {
        const { picked } = local;
        if (this.pickedImage === picked && this.canPasteImage()) {
          picked.armTimeout();
          this.sendPasteKey();
        } else this.endPickedImage(picked, false);
      } else if (paste && this.offer === paste && this.canShare() && this.s.hasCap(CAPS.INPUT)) this.sendPasteKey();
      else if (local.offer && this.s.hasCap(CAPS.INPUT)) {
        this.offer = local.offer;
        this.ui.drawNote();
      }
      if (!local.picked) this.check();
    }
    this.ui.update();
  }

  // Text from the computer onto this device's clipboard: now if the page is in front, else
  // when it is again (if nothing newer came meanwhile).
  async writePending() {
    const p = this.pendingText;
    if (!p || !inFront() || p.gen !== this.gen) return;
    try {
      await navigator.clipboard.writeText(p.text);
      if (this.pendingText !== p) return;
      // Written here, so not announced back as a copy of this device.
      this.lastSig = `text:${p.text}`;
      this.pendingText = null;
    } catch {
      if (!inFront() || this.pendingText !== p) return;
      this.pendingText = null;
      // A picture or files may also carry text, such as file paths. Keep their offer.
      if (this.remote) return;
      const text = this.formats.find((f) => f.kind === 'text') || { kind: 'text', size: new Blob([p.text]).size };
      this.remote = { gen: p.gen, text, inlineText: p.text };
      this.news = 1;
      this.ui.update();
    }
  }

  // ---- a paste on the computer: this page provides the data ----

  async serve(m) {
    const fail = (why) => this.s.send({ t: Control.CLIPBOARD_ERROR, gen: m.gen, id: m.id, why });
    const local = this.local;
    if (!this.share || this.owner !== 'browser' || local?.gen == null || m.gen !== local.gen) { fail('gone'); return; }
    const blob = local.blobs[m.format];
    if (!blob) { fail('unsupported'); return; }
    // A newer paste replaces one still being answered (the computer gave that one up).
    if (this.serving) {
      const { id } = this.serving;
      this.endServing();
      this.s.transfer.cancelJob(id);
    }
    const job = { id: m.id, gen: m.gen, format: m.format, offer: this.offer, picked: local.picked, started: performance.now(), done: 0, total: 0 };
    this.serving = job;
    this.ui.noteSoon();
    if (m.format !== 'image' && blob.size <= CLIPBOARD_INLINE) {
      const text = await blob.text();
      if (this.serving !== job) return;
      this.s.send({ t: Control.CLIPBOARD_DATA, gen: m.gen, format: m.format, id: m.id, [m.format]: text });
      this.endServing();
      return;
    }
    // Large: the bytes follow on the file channel as a transfer under this request.
    job.total = blob.size;
    this.s.send({ t: Control.CLIPBOARD_DATA, gen: m.gen, format: m.format, id: m.id, size: blob.size });
    this.s.transfer.sendClip({
      id: m.id, gen: m.gen, kind: m.format, blob,
      onProgress: (done) => {
        if (this.serving !== job) return;
        job.picked?.armTimeout();
        job.done = done;
        this.ui.drawNote();
      },
      onEnd: (ok) => {
        if (this.serving !== job) return;
        if (!ok) fail('io');
        this.endServing();
        this.endPickedImage(job.picked, ok);
      },
    });
  }

  // ✕ on “Pasting on the remote computer…”: the paste on the computer gets nothing.
  cancelServing() {
    const job = this.serving;
    if (!job) return;
    this.s.send({ t: Control.CLIPBOARD_ERROR, gen: job.gen, id: job.id, why: 'cancelled' });
    this.endServing();
    this.s.transfer.cancelJob(job.id);
    this.endPickedImage(job.picked, false);
  }

  endServing() {
    if (this.offer === this.serving?.offer) this.offer = null;
    this.serving = null;
    this.ui.drawNote();
  }

  // ---- this page asks the computer for its data ----

  fetch(gen, format, { i, name, size, onBlob } = {}) {
    const r = { id: randomId(), gen, format, i, name: name || '', total: size || 0, done: 0, parts: null, mime: MIME[format] || '', started: performance.now(), onBlob };
    this.fetching.set(r.id, r);
    this.s.send({ t: Control.CLIPBOARD_REQUEST, gen, format, id: r.id, ...(Number.isInteger(i) ? { i } : {}) });
    this.ui.noteSoon();
    return r;
  }

  onData(m) {
    const r = this.fetching.get(m.id);
    if (!r) return;
    if (typeof m.text === 'string') this.finish(r, new Blob([m.text], { type: 'text/plain' }));
    else if (typeof m.html === 'string') this.finish(r, new Blob([m.html], { type: 'text/html' }));
    else if (Number.isInteger(m.size)) { r.total = m.size; this.ui.drawNote(); }
  }

  onError(m) {
    if (this.announcing && m.id === this.announcing.id) {
      // Say why once until a copy is accepted, and look for a newer copy.
      const { picked } = this.announcing.local;
      this.announcing = null;
      this.endPickedImage(picked, false, false);
      if (!this.refusedSaid) {
        this.refusedSaid = true;
        this.s.note(t(m.why === 'denied' ? 'clip.notTaken' : 'clip.notPlaced'), 8000);
      }
      this.check();
      return;
    }
    const r = this.fetching.get(m.id);
    if (!r) return;
    this.endFetch(r);
    this.s.note(whyText(FETCH_WHY.has(m.why) ? m.why : null), 3000);
  }

  // `meta` and `fin` on the file channel: the bytes in between are the request's data.
  onFileText(m) {
    const r = this.fetching.get(m.id);
    if (m.t === FileMsg.META && r) {
      this.incoming = r;
      Object.assign(r, { parts: [], total: m.size, name: r.name || m.name, mime: m.mime || r.mime });
    } else if (m.t === FileMsg.FIN && r && this.incoming === r) {
      this.incoming = null;
      this.finish(r, new Blob(r.parts, { type: r.mime }));
    }
  }

  onFileBytes(data) {
    const r = this.incoming;
    // Leftovers of a cancelled request are dropped.
    if (!r || !this.fetching.has(r.id)) return;
    r.parts.push(data);
    r.done += data.byteLength;
    this.ui.drawNote();
  }

  finish(r, blob) {
    this.fetching.delete(r.id);
    this.ui.drawNote();
    if (r.onBlob) r.onBlob(blob);
    else saveBlob(blob, r.name);
  }

  cancelFetch(r) {
    this.s.send({ t: Control.CLIPBOARD_ERROR, gen: r.gen, id: r.id, why: 'cancelled' });
    this.s.transfer.sendMessage({ t: FileMsg.CANCEL, id: r.id });
    this.endFetch(r);
  }

  endFetch(r) {
    this.fetching.delete(r.id);
    if (this.incoming === r) this.incoming = null;
    if (r.onFail) r.onFail();
    this.ui.drawNote();
  }

  // Start the write in the tap, with the data supplied by its promise when ready.
  async writeInTap(format, blob) {
    const remote = this.remote;
    let sig;
    if (format === 'text') {
      blob = blob.then(async (data) => {
        sig = `text:${await data.text()}`;
        if (this.remote !== remote) throw new Error('cancelled');
        return data;
      });
    }
    // A cancelled fetch can reject even if the browser refused before reading the promise.
    const received = blob.catch(() => null);
    try {
      await navigator.clipboard.write([new ClipboardItem({ [MIME[format]]: blob })]);
    } catch {
      const data = await received;
      if (!data || this.remote !== remote) return;
      if (format === 'image') saveBlob(data, 'image.png');
      else if (this.canShare()) this.s.note(whyText(), 3000);
      return;
    }
    if (this.remote !== remote) return;
    if (format === 'text') this.lastSig = sig;
    this.s.note(t('clip.taken'), 2500);
  }

  // “Get it here”: text and pictures onto this device's clipboard, files into downloads.
  take() {
    const rc = this.remote;
    if (!rc) return;
    this.news = 0;
    this.ui.syncButton();
    if (rc.image || rc.text) {
      const format = rc.image ? 'image' : 'text';
      let resolve;
      let reject;
      const blob = new Promise((res, rej) => { resolve = res; reject = rej; });
      this.writeInTap(format, blob);
      if (rc.inlineText !== undefined) {
        resolve(new Blob([rc.inlineText], { type: MIME.text }));
      } else {
        const r = this.fetch(rc.gen, format, { size: rc[format].size, onBlob: resolve });
        r.onFail = () => reject(new Error('cancelled'));
      }
    } else {
      rc.files.forEach((f, i) => this.fetch(rc.gen, 'files', { i, name: f.n, size: f.s }));
    }
  }

  // ---- lifetime ----

  destroy() {
    this.share = false;
    this.forget();
    clearInterval(this.timer);
    this.ui.destroy();
    window.removeEventListener('focus', this.onFront);
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.onChange) navigator.clipboard.removeEventListener('clipboardchange', this.onChange);
  }
}
