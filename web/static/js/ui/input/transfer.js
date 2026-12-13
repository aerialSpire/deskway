// Files and pictures to the computer on the "file" channel (host: transfer/), one at a time:
// a single picture picked with “Send files or images” goes to its clipboard as PNG; files go to Downloads. Files
// dropped on the screen take the Files upload instead (`dropFiles`). The shared clipboard's large data rides the
// same transfers (`sendClip`); what
// comes back down (`meta`, bytes, `fin`) is the clipboard's (clipboard.js). One small card at
// the top right (progress.js) says how a file transfer goes.
//
// Public surface: stall (ms without progress that ends a transfer), current, queue, progress
// (the card), attach(channel), open(), sendMessage(m), send(files), sendClip(job),
// placeImage(blob, signal), cancelJob(id), onMessage(data), pump(), cancel(), dismiss(), busy(), bindDrop(), destroy().
import { randomId } from '../../core/env.js';
import { t, filesText } from '../../core/i18n.js';
import { CAPS, DATA_CHUNK, FileMsg } from '../../core/proto.js';
import { readFileChunk } from '../../session/file-chunks.js';
import { Progress, SHOW_AFTER, percent } from '../progress.js';
import { whyText } from '../../models/transfer-text.js';
import { pasteKey } from './text-box.js';
import { asPng } from '../../session/image-preparation.js';
import { carriesFiles, dropped } from '../../session/folder-upload.js';

const XFER = { IMAGE_MAX: 20 << 20, FILE_MAX: 25 << 20, TOTAL_MAX: 50 << 20, FILES_MAX: 10, AHEAD: 1 << 20 };

export class Transfers {
  constructor(s) {
    this.s = s;
    // No progress for this long ends a transfer, so one stuck transfer never blocks the next.
    this.stall = 20000;
    this.channel = null;
    this.queue = [];
    this.current = null;
    this.progress = new Progress(s.stack);
    // The job the card shows.
    this.shown = null;
  }

  // Files dragged onto the screen go to the remote computer's Downloads through the Files upload, of any size.
  bindDrop() {
    const stage = (this.s.desktopStage ?? this.s.stage);
    stage.addEventListener('dragover', (e) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      const ready = this.s.connected && this.s.hasCap(CAPS.INPUT);
      e.dataTransfer.dropEffect = ready ? 'copy' : 'none';
      stage.classList.toggle('dropping', ready);
    });
    stage.addEventListener('dragleave', (e) => { if (e.target === stage || !stage.contains(e.relatedTarget)) stage.classList.remove('dropping'); });
    stage.addEventListener('drop', (e) => {
      stage.classList.remove('dropping');
      if (!carriesFiles(e)) return;
      // A drop the computer cannot accept should still never navigate the controller away.
      e.preventDefault();
      this.s.dropFiles(dropped(e.dataTransfer));
    });
  }

  attach(channel) { this.channel = channel; }

  open() {
    return !!this.channel && this.channel.readyState === 'open';
  }

  sendMessage(m) {
    if (this.open()) this.channel.send(JSON.stringify(m));
  }

  // Transfers waiting or under way, for the question before disconnecting.
  busy() {
    return (this.current && !this.current.error && !this.current.onEnd ? 1 : 0) + this.queue.filter((j) => !j.onEnd).length;
  }

  // A single picture from the picker is clipboard-only. Keep sends in order while decoding it.
  async send(list, { images = true } = {}) {
    const files = [...(list || [])];
    if (!files.length || !this.s.connected || !this.s.hasCap(CAPS.INPUT)) return;
    const total = files.reduce((n, f) => n + f.size, 0);
    const job = { id: randomId(), kind: 'files', files, total, done: 0, label: filesText(files.map((f) => f.name)) };
    const file = files[0];
    if (images && files.length === 1 && (!file.type || file.type.startsWith('image/') || file.type === 'application/octet-stream')) {
      job.preparing = true;
      this.queue.push(job);
      const png = await asPng(file);
      if (!this.queue.includes(job)) return;
      job.preparing = false;
      if (png) Object.assign(job, { kind: 'image', files: [png], total: png.size });
    }
    if (job.kind === 'image' && job.total > XFER.IMAGE_MAX) job.error = whyText('big');
    else if (files.length > XFER.FILES_MAX || job.total > XFER.TOTAL_MAX || job.files.some((f) => f.size > XFER.FILE_MAX)) job.error = t('xfer.tooBig');
    if (job.error) {
      this.queue = this.queue.filter((j) => j !== job);
      this.showError(job);
      this.pump();
      return;
    }
    if (!this.queue.includes(job)) this.queue.push(job);
    this.pump();
  }

  // Clipboard data answering a paste on the computer: a transfer under the request's id and
  // generation, ahead of waiting files (someone is waiting for it). It shows no card: the
  // clipboard shows its own note, through `onProgress(done)` and `onEnd(ok)`.
  sendClip({ id, gen, kind, blob, onProgress, onEnd }) {
    const name = kind === 'image' ? 'image.png' : `clipboard.${kind === 'html' ? 'html' : 'txt'}`;
    const file = new File([blob], name, { type: blob.type });
    this.queue.unshift({ id, files: [file], total: file.size, done: 0, label: name, clip: { gen, kind }, onProgress, onEnd });
    this.pump();
  }

  // An Images action already owns the progress card. Put the PNG on the computer's clipboard.
  placeImage(blob, signal) {
    if (blob.size > XFER.IMAGE_MAX) return false;
    const id = randomId();
    const file = new File([blob], 'image.png', { type: blob.type });
    return new Promise((resolve) => {
      const onEnd = (ok, why) => {
        signal.removeEventListener('abort', abort);
        resolve(why === 'timeout' ? why : ok);
      };
      const abort = () => { this.cancelJob(id); onEnd(false); };
      signal.addEventListener('abort', abort, { once: true });
      this.queue.unshift({ id, kind: 'image', files: [file], total: file.size, done: 0, onEnd });
      this.pump();
    });
  }

  cancelJob(id) {
    if (this.current && this.current.id === id) this.cancel();
    else this.queue = this.queue.filter((j) => j.id !== id);
  }

  pump() {
    if (this.current || !this.queue.length || this.queue[0].preparing || !this.open()) return;
    const job = this.queue.shift();
    this.current = job;
    job.started = performance.now();
    job.moved = job.started;
    this.watch(job);
    clearTimeout(this.cardTimer);
    if (!job.onEnd) this.cardTimer = setTimeout(() => this.render(), SHOW_AFTER);
    const items = job.files.map((f) => ({ n: f.name, s: f.size }));
    this.sendMessage(job.clip ? { t: FileMsg.PUT, id: job.id, kind: job.clip.kind, items, gen: job.clip.gen } : { t: FileMsg.PUT, id: job.id, kind: job.kind, items });
  }

  // Checks every few seconds that the transfer is still moving; a stalled one is cancelled at
  // the computer and ends here with a message, and the next one goes.
  watch(job) {
    clearInterval(this.watchTimer);
    this.watchTimer = setInterval(() => {
      if (this.current !== job) { clearInterval(this.watchTimer); return; }
      if (performance.now() - job.moved < this.stall) return;
      clearInterval(this.watchTimer);
      this.sendMessage({ t: FileMsg.CANCEL, id: job.id });
      this.fail(job, 'timeout');
    }, 2000);
  }

  onMessage(data) {
    const job = this.current;
    if (job) job.moved = performance.now();
    // Everything coming down is clipboard data.
    if (typeof data !== 'string') { this.s.clip.onFileBytes(data); return; }
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.t === FileMsg.META || m.t === FileMsg.FIN) { this.s.clip.onFileText(m); return; }
    if (!job || m.id !== job.id) return;
    if (m.t === FileMsg.READY) this.upload(job);
    else if (m.t === FileMsg.DONE) this.finishUp(job);
    else if (m.t === FileMsg.ERR) this.fail(job, m.why);
  }

  async upload(job) {
    const ch = this.channel;
    const live = () => this.current === job && ch === this.channel && ch.readyState === 'open';
    for (const f of job.files) {
      for (let off = 0; off < f.size; off += DATA_CHUNK) {
        while (live() && ch.bufferedAmount > XFER.AHEAD) {
          await new Promise((r) => { ch.addEventListener('bufferedamountlow', r, { once: true }); setTimeout(r, 300); });
        }
        if (!live()) return;
        const buf = await readFileChunk(f, off);
        if (!live()) return;
        ch.send(buf);
        job.done += buf.byteLength;
        job.moved = performance.now();
        if (job.onProgress) job.onProgress(job.done);
        else if (!job.onEnd) this.render();
      }
    }
  }

  finishUp(job) {
    job.result = job.kind === 'image' ? t('xfer.imagePlaced') : t('xfer.filesSent', { n: job.files.length });
    this.end(job);
  }

  syncInput() {
    if (!this.shown?.result || !this.progress.el?.classList.contains('ok')) return;
    if (this.s.hasCap(CAPS.INPUT) !== !!this.progress.el.querySelector('.accent')) this.render(this.shown);
  }

  end(job) {
    this.current = null;
    clearTimeout(this.cardTimer);
    if (job.onEnd) {
      job.onEnd(true);
    } else {
      this.render(job);
    }
    this.pump();
  }

  fail(job, why) {
    if (job.onEnd) {
      if (this.current === job) this.current = null;
      job.onEnd(false, why);
      this.pump();
      return;
    }
    job.error = whyText(why);
    job.retry = ['net', 'io', 'size'].includes(why);
    if (this.current === job) this.current = null;
    this.showError(job);
    this.pump();
  }

  showError(job) {
    clearTimeout(this.cardTimer);
    this.render(job);
  }

  cancel() {
    const job = this.current;
    if (job) {
      this.sendMessage({ t: FileMsg.CANCEL, id: job.id });
      this.current = null;
    }
    if (!job?.onEnd) this.render();
    this.pump();
  }

  // The card: what moves, how far; or how it ended.
  render(ended) {
    const job = ended || this.current;
    const show = job && !job.onEnd && (ended || performance.now() - job.started >= SHOW_AFTER);
    if (!show) {
      this.dismissCard();
      return;
    }
    const pct = () => percent(job.done, job.total);
    if (this.shown === job && this.progress.el && !ended && !job.error) {
      // Only the numbers change while it runs; rebuilt at most a few times a second.
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        this.progress.setPercent(pct());
      });
      return;
    }
    clearTimeout(this.resultTimer);
    this.shown = job;
    const over = ended || job.error;
    const close = { label: over ? t('common.close') : t('xfer.cancel'), run: () => (over ? this.dismiss() : this.cancel()) };
    if (job.error) {
      const retry = { text: t('common.retry'), run: () => { this.dismiss(); this.queue.unshift({ ...job, id: randomId(), done: 0, error: null }); this.pump(); } };
      this.progress.draw({ tone: 'bad', label: job.error, actions: job.retry ? [retry] : [], close });
    } else if (ended) {
      const paste = { text: t('clip.paste'), accent: true, run: () => {
        if (this.s.connected && this.s.hasCap(CAPS.INPUT)) pasteKey({ sink: this.s.keyboard.sink, mac: this.s.device.os === 'macos' });
        this.dismiss();
      } };
      const input = this.s.hasCap(CAPS.INPUT);
      this.progress.draw({ tone: 'ok', label: job.result, actions: input ? [paste] : [], close });
      if (!input) this.resultTimer = setTimeout(() => this.dismissCard(), 2500);
    } else {
      this.progress.draw({ icon: '↑', label: job.label, pct: pct(), more: this.queue.length, close });
    }
  }

  dismissCard() {
    clearTimeout(this.resultTimer);
    this.progress.remove();
    this.shown = null;
  }

  dismiss() {
    clearTimeout(this.cardTimer);
    this.dismissCard();
    if (this.current) this.cardTimer = setTimeout(() => this.render(), 0);
  }

  destroy() {
    this.queue = [];
    clearTimeout(this.cardTimer);
    clearTimeout(this.resultTimer);
    clearInterval(this.watchTimer);
  }
}
