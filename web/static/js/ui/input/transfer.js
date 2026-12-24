// Files and pictures to the computer on the "file" channel (host: transfer/), one at a time:
// a single picture picked with “Send files or images” goes to its clipboard as PNG; files go to Downloads. Files
// dropped on the screen take the Files upload instead (`dropFiles`). The shared clipboard's large data rides the
// same transfers (`sendClip`); what
// comes back down (`meta`, bytes, `fin`) is the clipboard's (clipboard.js). Only explicit sends appear in the transfer center.
import { randomId } from '../../core/env.js';
import { t, filesText, fmtSize } from '../../core/i18n.js';
import { CAPS, DATA_CHUNK, FileMsg } from '../../core/proto.js';
import { readFileChunk } from '../../session/file-chunks.js';
import { percent } from '../progress.js';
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
    this.center = s.transferCenter;
  }

  // Files dragged onto the screen go to the remote computer's Downloads through the Files upload, of any size.
  bindDrop() {
    const stage = (this.s.desktopStage ?? this.s.stage);
    stage.addEventListener('dragover', (e) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      const ready = this.s.connected && this.s.hasCap(CAPS.FILES);
      e.dataTransfer.dropEffect = ready ? 'copy' : 'none';
      stage.classList.toggle('dropping', ready);
    });
    stage.addEventListener('dragleave', (e) => { if (e.target === stage || !stage.contains(e.relatedTarget)) stage.classList.remove('dropping'); });
    stage.addEventListener('drop', (e) => {
      stage.classList.remove('dropping');
      if (!carriesFiles(e)) return;
      // A drop the computer cannot accept should still never navigate the controller away.
      e.preventDefault();
      if (this.s.hasCap(CAPS.FILES)) this.s.dropFiles(dropped(e.dataTransfer));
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

  // The keyboard requests Paste up front. The panel leaves it to the finished card.
  // A single picture is clipboard-only. Keep sends in order while decoding it.
  async send(list, { images = true, autoPaste = false } = {}) {
    const files = [...(list || [])];
    if (!files.length || !this.s.connected || !this.s.hasCap(CAPS.FILES)) return;
    const size = files.reduce((n, f) => n + f.size, 0);
    const job = { id: randomId(), kind: 'files', autoPaste, files, done: 0, size, phase: 'waiting',
      request: { name: filesText(files.map(f => f.name)), direction: 'upload', clipboard: true } };
    this.queue.push(job);
    this.publish();
    const file = files[0];
    if (images && files.length === 1 && (!file.type || file.type.startsWith('image/') || file.type === 'application/octet-stream')) {
      job.preparing = true;
      const png = await asPng(file);
      if (!this.queue.includes(job)) return;
      job.preparing = false;
      if (png) Object.assign(job, { kind: 'image', files: [png], size: png.size });
    }
    if (job.kind === 'image' && job.size > XFER.IMAGE_MAX) job.error = whyText('big');
    else if (files.length > XFER.FILES_MAX || job.size > XFER.TOTAL_MAX || job.files.some((f) => f.size > XFER.FILE_MAX)) job.error = t('xfer.tooBig');
    if (job.error) {
      this.queue = this.queue.filter((j) => j !== job);
      this.complete(job);
      this.pump();
      return;
    }
    this.pump();
  }

  // Clipboard data answering a paste on the computer: a transfer under the request's id and
  // generation, ahead of waiting files (someone is waiting for it). It shows no card: the
  // clipboard shows its own note, through `onProgress(done)` and `onEnd(ok)`.
  sendClip({ id, gen, kind, blob, onProgress, onEnd }) {
    const name = kind === 'image' ? 'image.png' : `clipboard.${kind === 'html' ? 'html' : 'txt'}`;
    const file = new File([blob], name, { type: blob.type });
    this.queue.unshift({ id, files: [file], done: 0, clip: { gen, kind }, onProgress, onEnd });
    this.pump();
  }

  cancelJob(id) {
    if (this.current && this.current.id === id) this.cancel();
    else {
      this.queue = this.queue.filter(j => j.id !== id);
      this.publish();
      this.pump();
    }
  }

  pump() {
    if (this.current || !this.queue.length || this.queue[0].preparing || !this.open()) return;
    const job = this.queue.shift();
    this.current = job;
    if (!job.onEnd) {
      this.last = null;
      job.phase = 'sending';
      this.publish();
    }
    job.moved = performance.now();
    this.watch(job);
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
        else if (!job.onEnd) this.center.moved();
      }
    }
  }

  finishUp(job) {
    job.result = job.kind === 'image' ? t('xfer.imagePlaced') : t('xfer.filesSent', { n: job.files.length });
    this.end(job);
  }

  // Background clipboard sync is private. Only explicit sends have a request.
  publish() {
    const jobs = [this.last, this.current, ...this.queue].filter(job => job?.request);
    this.center.update(this, jobs, this.s.device);
  }

  complete(job) {
    job.phase = 'ended';
    job.problem = job.error;
    if (!job.retry) job.files = [];
    this.last = job;
    this.publish();
  }

  dismiss(...jobs) {
    if (jobs.includes(this.last)) {
      this.last = null;
      this.publish();
    }
  }

  card(job) {
    if (job.error) {
      const retry = { text: t('common.retry'), retry: true, run: () => this.send(job.files, { autoPaste: job.autoPaste, images: job.kind === 'image' }) };
      return { detail: job.error, tone: 'bad', actions: job.retry ? [retry] : [] };
    }
    if (job.result) {
      const paste = { text: t('clip.paste'), run: () => this.paste() };
      return { detail: job.result, actions: !job.autoPaste && this.s.hasCap(CAPS.INPUT) ? [paste] : [] };
    }
    const detail = job.phase === 'waiting' ? t('files.transfer.waiting') : fmtSize(job.done) + ' / ' + fmtSize(job.size);
    return { detail, pct: percent(job.done, job.size),
      close: { label: t('xfer.cancel'), run: () => this.cancelJob(job.id) } };
  }

  syncInput() {
    if (this.last?.result && !this.s.hasCap(CAPS.INPUT)) this.dismiss(this.last);
  }

  end(job) {
    this.current = null;
    if (job.onEnd) job.onEnd(true);
    else {
      this.complete(job);
      if (job.autoPaste && !this.s.blocked) this.paste();
    }
    this.pump();
  }

  fail(job, why) {
    if (job.onEnd) {
      if (this.current === job) this.current = null;
      job.onEnd(false);
      this.pump();
      return;
    }
    job.error = whyText(why);
    job.retry = ['net', 'io', 'size'].includes(why);
    if (this.current === job) this.current = null;
    this.complete(job);
    this.pump();
  }

  cancel() {
    const job = this.current;
    if (!job) return;
    this.sendMessage({ t: FileMsg.CANCEL, id: job.id });
    this.current = null;
    if (!job.onEnd) this.publish();
    this.pump();
  }

  paste() {
    if (this.s.blocked || !this.s.connected || !this.s.hasCap(CAPS.INPUT)) return;
    pasteKey({ sink: this.s.keyboard.sink, mac: this.s.device.os === 'macos' });
  }

  destroy() {
    this.queue = [];
    this.current = this.last = null;
    this.publish();
    clearInterval(this.watchTimer);
  }
}
