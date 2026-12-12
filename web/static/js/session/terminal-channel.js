// Terminal framing and credit for the browser and host window. The transport supplies an
// ordered channel with string and ArrayBuffer messages. The renderer acknowledges each write.
import { TerminalMsg as Msg, TERMINAL_FRAME, TERMINAL_INPUT_WINDOW, TERMINAL_OUTPUT_WINDOW, TERMINAL_REPLAY_MAX, validate } from '../core/proto.js';
import { Credit } from './credit.js';

const SLOW_INPUT_AFTER = 500;
const SHOW_SLOW_INPUT_FOR = 300;

// Escape sequences represent keys and terminal replies. A draft holds the visible input.
const INPUT_ESCAPE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|[PX\]^_].*?(?:\x07|\x1b\\)|O.|[()][0-~]|[^\r\n])?|[\p{Cc}\ufffd]/gsu;

export function printableInput(bytes, acknowledged = 0) {
  const decoder = new TextDecoder();
  const start = decoder.decode(bytes.subarray(0, acknowledged), { stream: true }).length;
  const text = new TextDecoder().decode(bytes);
  let end = start;
  let printable = '';
  for (const control of text.matchAll(INPUT_ESCAPE)) {
    printable += text.slice(end, Math.max(end, control.index));
    end = Math.max(end, control.index + control[0].length);
  }
  return printable + text.slice(end);
}

export function supportsReplayGzip() {
  try { new DecompressionStream('gzip'); return true; }
  catch { return false; }
}

const terminalEvents = {
  [Msg.OPENED]: 'attached', [Msg.DETACHED]: 'taken', [Msg.CLOSED]: 'ended',
  [Msg.EXIT]: 'ended', [Msg.ERROR]: 'failed',
};
export const terminalEvent = (message) => terminalEvents[message.t];

export class TerminalChannel {
  constructor(channel, write, status, releaseReceipt = () => false, replayGzip = () => false,
    { openingProgress, onInputPending, onInputLost, canSendInput = () => true, now = () => performance.now(), onDispose } = {}) {
    this.channel = channel;
    this.write = write;
    this.status = status;
    this.releaseReceipt = releaseReceipt;
    this.replayGzip = replayGzip;
    this.openingProgress = openingProgress;
    this.onInputPending = onInputPending;
    this.onInputLost = onInputLost;
    this.canSendInput = canSendInput;
    this.now = now;
    this.onDispose = onDispose;
    this.phase = 'ready';
    this.outputCredit = new Credit(TERMINAL_OUTPUT_WINDOW);
    this.replayLeft = 0;
    this.queuedInput = [];
    this.inputRecords = [];
    this.inputCredit = new Credit(TERMINAL_INPUT_WINDOW);
    this.inputQueued = 0;
    this.inputAcknowledged = 0;
    this.inputMarks = [];
    channel.onmessage = ({ data }) => this.receive(data);
    channel.onclose = () => this.channelClosed();
  }

  get inputPendingSince() { return this.inputMarks[0]?.at; }
  get slowInput() { return this.inputShownAt !== undefined; }
  get attached() { return !this.disposed && this.phase === 'running'; }
  get running() { return this.attached && !this.replayPending && !this.closing && !this.releasing; }
  get openingPhase() {
    if (this.disposed || this.closing || this.releasing || this.drawn) return;
    if (this.phase === 'ready') return this.channel.readyState === 'open' ? 'preparing' : 'connecting';
    if (this.phase === 'opening') return 'opening';
    if (this.phase === 'running') return this.replayLeft ? 'receiving' : 'drawing';
    if (this.result) return 'drawing';
  }

  send(m) {
    if (this.channel.readyState !== 'open') return false;
    this.channel.send(JSON.stringify(m));
    return true;
  }

  size(rows, cols, target) {
    if (this.phase !== 'ready' && !this.attached) return false;
    const size = `${rows}:${cols}`;
    if (this.lastSize === size) return false;
    if (this.phase === 'ready' && target === undefined) return false;
    if (this.phase === 'ready') return this.start({ t: Msg.OPEN, rows, cols,
      ...(target === null ? { new: true } : { id: target }),
    });
    return this.resize(rows, cols);
  }

  resize(rows, cols) {
    const size = `${rows}:${cols}`;
    if (size === this.lastSize || !this.send({ t: Msg.RESIZE, rows, cols })) return false;
    this.lastSize = size;
    return true;
  }

  start(message) {
    if (this.phase !== 'ready' || !this.send(message)) return false;
    this.lastSize = message.rows + ':' + message.cols;
    this.phase = 'opening';
    this.openingProgress?.();
    return true;
  }

  input(bytes, { printable = true } = {}) {
    if (!this.running || !bytes.length || this.channel.readyState !== 'open') return;
    if (this.onInputLost && printable) this.inputRecords.push({ bytes, start: this.inputQueued, receipt: this.receipt });
    this.inputQueued += bytes.length;
    this.queuedInput.push(bytes);
    this.flushInput();
  }

  inputReceipt(send) {
    if (!this.running) return false;
    const start = this.inputQueued;
    const receipt = this.receipt = {};
    try { send(); }
    finally { this.receipt = undefined; }
    const end = this.inputQueued;
    if (!this.running || end === start) return false;
    // Input credit is returned in byte order, including any input queued before this action.
    if (end <= this.inputAcknowledged) return Promise.resolve(true);
    return new Promise((resolve) => {
      receipt.resolve = resolve;
      const last = this.inputMarks.at(-1);
      if (last?.end !== end) {
        // Credit may still be holding these bytes. Their mark gets a timestamp when sent.
        this.inputMarks.push({ end, at: undefined, resolve });
        return;
      }
      const previous = last.resolve;
      last.resolve = previous ? (ok) => { previous(ok); resolve(ok); } : resolve;
    });
  }

  flushInput() {
    if (!this.canSendInput()) return;
    while (this.running && this.queuedInput.length && this.inputCredit.available && this.channel.readyState === 'open') {
      const bytes = this.queuedInput[0];
      const n = Math.min(bytes.length, TERMINAL_FRAME, this.inputCredit.available);
      try { this.channel.send(bytes.subarray(0, n)); }
      catch { this.recoverInput(); this.finish({ t: Msg.ERROR, why: 'io' }); return; }
      this.inputCredit.take(n);
      this.markInputSent(this.inputAcknowledged + this.inputCredit.outstanding);
      if (n === bytes.length) this.queuedInput.shift();
      else this.queuedInput[0] = bytes.subarray(n);
    }
    this.updateInputStatus();
  }

  markInputSent(end) {
    const at = this.now();
    const index = this.inputMarks.findLastIndex((mark) => mark.end < end) + 1;
    const mark = this.inputMarks[index];
    if (mark?.end === end) mark.at = at;
    else this.inputMarks.splice(index, 0, { end, at });
  }

  acknowledgeInput(bytes) {
    this.inputAcknowledged += bytes;
    while (this.inputRecords.length && this.inputRecords[0].start + this.inputRecords[0].bytes.length <= this.inputAcknowledged) {
      this.inputRecords.shift();
    }
    while (this.inputMarks[0]?.end <= this.inputAcknowledged) this.inputMarks.shift().resolve?.(true);
    this.flushInput();
  }

  updateInputStatus() {
    if (!this.onInputPending) return;
    clearTimeout(this.inputStatusTimer);
    const oldest = this.inputMarks[0]?.at;
    const pending = oldest !== undefined;
    if (pending === this.slowInput) return;
    const now = this.now();
    const until = pending ? oldest + SLOW_INPUT_AFTER : this.inputShownAt + SHOW_SLOW_INPUT_FOR;
    if (until > now) {
      this.inputStatusTimer = setTimeout(() => this.updateInputStatus(), Math.ceil(until - now));
      return;
    }
    this.inputShownAt = pending ? now : undefined;
    this.onInputPending();
  }

  recoverInput() {
    if (!this.onInputLost) return;
    const drafts = new Map();
    for (const { bytes, start, receipt } of this.inputRecords.splice(0)) {
      const text = printableInput(bytes, Math.max(0, this.inputAcknowledged - start));
      drafts.set(receipt, (drafts.get(receipt) ?? '') + text);
    }
    for (const [receipt, text] of drafts) {
      if (receipt) receipt.resolve?.({ recovered: text });
      else if (text) this.onInputLost(text);
    }
  }

  stopInput() {
    clearTimeout(this.inputStatusTimer);
    this.queuedInput.length = this.inputRecords.length = 0;
    this.inputQueued = this.inputAcknowledged + this.inputCredit.outstanding;
    for (const { resolve } of this.inputMarks.splice(0)) resolve?.(false);
    if (this.slowInput) {
      this.inputShownAt = undefined;
      this.onInputPending();
    }
  }

  receive(data) {
    if (this.disposed || this.phase === 'done') return;
    if (data instanceof ArrayBuffer) {
      const n = data.byteLength;
      if (!this.attached || n > TERMINAL_FRAME
          || (this.replayPending && n > this.replayLeft) || !this.outputCredit.take(n)) {
        this.protocolError();
        return;
      }
      if (this.replayLeft) {
        this.replayLeft -= n;
        this.openingProgress?.();
      }
      const last = this.replayPending && !this.replayLeft;
      const bytes = new Uint8Array(data);
      if (this.gzip) {
        this.gzip.write(bytes, last ? null : (ok) => this.written(n, false, ok));
        if (last) this.closeGzip(n);
      } else this.write(bytes, () => this.written(n, last));
      return;
    }
    let m;
    if (typeof data === 'string' && data.length <= TERMINAL_FRAME) {
      try { m = JSON.parse(data); } catch { /* invalid message */ }
    }
    if (validate('terminal', m)) { this.protocolError(); return; }
    if (this.releasing && [Msg.RELEASED, Msg.EXIT, Msg.DETACHED, Msg.ERROR, Msg.CLOSED].includes(m.t)) {
      this.finishLeaving();
      return;
    }
    const replay = m.replay ?? 0;
    if (m.t === Msg.OPENED && this.phase === 'opening' && replay >= 0 && replay <= TERMINAL_REPLAY_MAX) {
      if (m.encoding) {
        if (!replay || !this.replayGzip()) { this.protocolError(); return; }
        try { this.startGzip(); }
        catch { this.protocolError(); return; }
      }
      this.phase = 'running';
      this.id = m.id;
      this.number = m.number;
      this.replayTotal = replay;
      this.replayLeft = replay;
      this.replayPending = replay > 0;
      this.truncated = m.truncated === true;
      this.holderRev = m.holder_rev;
      this.opened = m;
      this.openingProgress?.();
      this.reportOpened();
    } else if (m.t === Msg.ACK && this.attached && this.inputCredit.acknowledge(m.bytes)) {
      this.acknowledgeInput(m.bytes);
    } else if (m.t === Msg.ERROR && m.why === 'close') {
      if (!this.closing) { this.protocolError(); return; }
      this.closing = false;
      this.reportOpened();
      this.status(m);
    } else if (m.t === Msg.ERROR || ([Msg.EXIT, Msg.DETACHED].includes(m.t) && this.attached)
        || (m.t === Msg.CLOSED && (this.attached || this.phase === 'opening'))) {
      this.finish(m.t === Msg.EXIT && this.closing ? { t: Msg.CLOSED } : m);
    } else {
      this.protocolError();
    }
  }

  startGzip() {
    const { readable, writable } = new DecompressionStream('gzip');
    const reader = readable.getReader(), writer = writable.getWriter();
    let decoded = 0, pending = 0, rendered, allWritten;
    const drain = async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          decoded += value.byteLength;
          if (decoded > TERMINAL_REPLAY_MAX) {
            reader.cancel().catch(() => {});
            throw new RangeError('terminal replay');
          }
          if (this.disposed) continue;
          if (pending++ === 0) rendered = new Promise((resolve) => { allWritten = resolve; });
          this.write(value, () => { if (--pending === 0) allWritten(); });
        }
      } finally {
        await rendered;
      }
    };
    const drained = drain();
    const failed = () => { if (this.attached && !this.disposed) this.protocolError(); };
    drained.catch(failed);
    let credited = Promise.resolve();
    this.gzip = {
      write: (bytes, done) => {
        const accepted = writer.write(bytes).then(() => true, () => { failed(); return false; });
        // Return wire credit while the decoder is still accepting replay frames.
        if (done) credited = credited.then(async () => {
          const ok = await accepted;
          await rendered;
          done(ok);
        });
      },
      close: () => Promise.allSettled([writer.close(), drained, credited]),
    };
  }

  closeGzip(n = 0) {
    if (!this.gzip || this.gzip.closing) return;
    this.gzip.closing = true;
    this.gzip.close().then((results) => {
      const ok = results.every(({ status }) => status === 'fulfilled');
      this.gzip = null;
      if (!ok && this.attached && !this.disposed) this.protocolError();
      // The host starts live I/O only after the decoder and renderer have both drained.
      this.written(n, true, ok);
    });
  }

  written(n, last, ok = true) {
    if (last) this.replayPending = false;
    if (this.outputCredit.acknowledge(n) && ok && !this.disposed) this.send({ t: Msg.ACK, bytes: n });
    this.reportProgress();
  }

  reportOpened() {
    if (!this.running || !this.opened || this.disposed) return;
    const opened = this.opened;
    this.opened = null;
    this.status(opened);
  }

  protocolError() {
    const error = { t: Msg.ERROR, why: 'protocol' };
    if (this.result) this.result = error;
    this.finish(error);
    if (this.channel.readyState !== 'closed') this.channel.close();
  }

  channelClosed(onClose) {
    if (onClose) this.onLeft = onClose;
    if (this.phase === 'done') this.reportProgress();
    else {
      this.recoverInput();
      this.finish({ t: Msg.ERROR, why: 'io' });
    }
  }

  finish(result) {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this.closing = false;
    this.stopInput();
    this.result = result;
    this.openingProgress?.();
    this.closeGzip();
    this.reportProgress();
  }

  reportProgress() {
    this.reportOpened();
    if (this.gzip || this.outputCredit.outstanding) return;
    if (this.result && !this.disposed) {
      const result = this.result;
      this.result = null;
      this.status(result);
    }
    if (this.onLeft && this.channel.readyState === 'closed') {
      const onLeft = this.onLeft;
      this.onLeft = null;
      onLeft();
    }
  }

  terminate() {
    if (!this.attached || this.closing || !this.send({ t: Msg.TERMINATE })) return false;
    this.closing = true;
    this.stopInput();
    return true;
  }

  leave(onClose) {
    const expectReceipt = this.phase === 'opening' || this.attached;
    const sent = this.send({ t: Msg.CLOSE });
    this.onLeft = onClose;
    this.channel.onclose = () => this.finishLeaving();
    if (sent && expectReceipt && this.releaseReceipt()) {
      this.releasing = true;
      this.stopInput();
      return;
    }
    this.finishLeaving();
  }

  abandon(onClosed) {
    if (!this.releasing) this.send({ t: Msg.CLOSE });
    this.dispose();
    if (this.channel.readyState !== 'closed') this.channel.close();
    onClosed();
  }

  finishLeaving() {
    const callback = this.onLeft;
    this.dispose();
    this.onLeft = callback;
    this.channel.onclose = () => this.reportProgress();
    if (this.channel.readyState !== 'closed') this.channel.close();
    this.reportProgress();
  }

  dispose() {
    this.disposed = true;
    this.onDispose?.();
    this.closeGzip();
    this.onLeft = null;
    this.stopInput();
    this.channel.onmessage = null;
    this.channel.onopen = null;
    this.channel.onclose = null;
  }
}
