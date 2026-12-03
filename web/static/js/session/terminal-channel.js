// Terminal framing and credit for the browser and host window. The transport supplies an
// ordered channel with string and ArrayBuffer messages. The renderer acknowledges each write.
import { TerminalMsg as Msg, TERMINAL_FRAME, TERMINAL_INPUT_WINDOW, TERMINAL_OUTPUT_WINDOW, TERMINAL_REPLAY_MAX, validate } from '../proto.js';
import { Credit } from './credit.js';

export function supportsReplayGzip() {
  try { new DecompressionStream('gzip'); return true; }
  catch { return false; }
}

export class TerminalChannel {
  constructor(channel, write, status, releaseReceipt = () => false, replayGzip = () => false) {
    this.channel = channel;
    this.write = write;
    this.status = status;
    this.releaseReceipt = releaseReceipt;
    this.replayGzip = replayGzip;
    this.phase = 'ready';
    this.outputCredit = new Credit(TERMINAL_OUTPUT_WINDOW);
    this.replayLeft = 0;
    this.queuedInput = [];
    this.inputCredit = new Credit(TERMINAL_INPUT_WINDOW);
    channel.onmessage = ({ data }) => this.receive(data);
    channel.onclose = () => this.finish({ t: Msg.ERROR, why: 'io' });
  }

  get attached() { return this.phase === 'running'; }
  get running() { return this.attached && !this.replayPending && !this.closing && !this.releasing; }

  send(m) {
    if (this.channel.readyState !== 'open') return false;
    this.channel.send(JSON.stringify(m));
    return true;
  }

  size(rows, cols, target, take) {
    if (this.phase !== 'ready' && !this.attached) return false;
    const size = `${rows}:${cols}`;
    if (this.lastSize === size) return false;
    const message = this.attached ? { t: Msg.RESIZE, rows, cols }
      : { t: Msg.OPEN, rows, cols, ...(target === null ? { new: true } : { id: target, ...(take && target !== undefined ? { take: true } : {}) }) };
    if (this.phase === 'ready') return this.start(message);
    if (!this.send(message)) return false;
    this.lastSize = size;
    return true;
  }

  start(message) {
    if (this.phase !== 'ready' || !this.send(message)) return false;
    this.lastSize = message.rows + ':' + message.cols;
    this.phase = 'opening';
    return true;
  }

  input(bytes) {
    if (!this.running || !bytes.length || this.channel.readyState !== 'open') return;
    this.queuedInput.push(bytes);
    this.flushInput();
  }

  flushInput() {
    while (this.running && this.queuedInput.length && this.inputCredit.available && this.channel.readyState === 'open') {
      const bytes = this.queuedInput[0];
      const n = Math.min(bytes.length, TERMINAL_FRAME, this.inputCredit.available);
      this.channel.send(bytes.subarray(0, n));
      this.inputCredit.take(n);
      if (n === bytes.length) this.queuedInput.shift();
      else this.queuedInput[0] = bytes.subarray(n);
    }
  }

  receive(data) {
    if (this.phase === 'done') return;
    if (data instanceof ArrayBuffer) {
      const n = data.byteLength;
      if (!this.attached || n > TERMINAL_FRAME
          || (this.replayPending && n > this.replayLeft) || !this.outputCredit.take(n)) {
        this.protocolError();
        return;
      }
      if (this.replayPending) this.replayLeft -= n;
      const last = this.replayPending && !this.replayLeft;
      const bytes = new Uint8Array(data);
      if (this.gzip) {
        const { writer } = this.gzip;
        const consumed = writer.write(bytes);
        // The host starts live I/O only after the last wire acknowledgement.
        if (last) {
          consumed.catch(() => {});
          this.closeGzip();
        }
        (last ? writer.closed : consumed).then(() => this.written(n), () => this.written(n, false));
      } else this.write(bytes, () => {
        if (last) this.replayPending = false;
        this.written(n);
      });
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
      this.replayLeft = replay;
      this.replayPending = replay > 0;
      this.opened = m;
      this.reportOpened();
    } else if (m.t === Msg.ACK && this.attached && this.inputCredit.acknowledge(m.bytes)) {
      this.flushInput();
    } else if (m.t === Msg.ERROR && m.why === 'close') {
      if (!this.closing) { this.protocolError(); return; }
      this.closing = false;
      this.reportOpened();
      this.status(m);
    } else if (m.t === Msg.ERROR || ([Msg.EXIT, Msg.DETACHED].includes(m.t) && this.attached) || (m.t === Msg.CLOSED && this.closing)) {
      this.finish(m.t === Msg.EXIT && this.closing ? { t: Msg.CLOSED } : m);
    } else {
      this.protocolError();
    }
  }

  startGzip() {
    const { readable, writable } = new DecompressionStream('gzip');
    const reader = readable.getReader(), decoder = writable.getWriter();
    const read = () => {
      const waiting = reader.read();
      waiting.catch(() => {});
      return waiting;
    };
    let next = read(), decoded = 0;
    const drain = async (closing) => {
      // A pending read lets the decoder take the next frame. After a write resolves, drain
      // every read it made ready, leaving the first unfulfilled read for the next frame.
      let chunk;
      while ((chunk = closing ? await next : await Promise.race([next, undefined])) && !chunk.done) {
        decoded += chunk.value.byteLength;
        if (decoded > TERMINAL_REPLAY_MAX) {
          if (!this.disposed) this.protocolError();
          throw new RangeError('terminal replay');
        }
        if (!this.disposed) await new Promise((done) => this.write(chunk.value, done));
        next = read();
      }
    };
    const writer = new WritableStream({
      write: async (bytes) => { await decoder.write(bytes); await drain(false); },
      close: () => Promise.all([decoder.close(), drain(true)]),
    }).getWriter();
    this.gzip = { writer };
    writer.closed.then(() => this.finishGzip(true), () => {
      reader.cancel().catch(() => {});
      this.finishGzip(false);
    });
  }

  closeGzip() {
    if (!this.gzip || this.gzip.closing) return;
    this.gzip.closing = true;
    this.gzip.writer.close().catch(() => {});
  }

  finishGzip(ok) {
    this.gzip = null;
    this.replayPending = false;
    if (!ok && this.attached && !this.disposed) this.protocolError();
    this.reportResult();
    this.reportLeft();
  }

  written(n, ack = true) {
    this.outputCredit.acknowledge(n);
    if (ack && !this.disposed) this.send({ t: Msg.ACK, bytes: n });
    this.reportOpened();
    this.reportResult();
    this.reportLeft();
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

  finish(result) {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this.closing = false;
    this.queuedInput.length = 0;
    this.result = result;
    this.closeGzip();
    this.reportResult();
  }

  reportResult() {
    if (this.gzip || this.outputCredit.outstanding || !this.result || this.disposed) return;
    const result = this.result;
    this.result = null;
    this.status(result);
  }

  terminate() {
    if (!this.attached || this.closing || !this.send({ t: Msg.TERMINATE })) return false;
    this.closing = true;
    this.queuedInput.length = 0;
    return true;
  }

  leave(onClose) {
    const expectReceipt = this.phase === 'opening' || this.attached;
    const sent = this.send({ t: Msg.CLOSE });
    this.onLeft = onClose;
    this.channel.onclose = () => this.finishLeaving();
    if (sent && expectReceipt && this.releaseReceipt()) {
      this.releasing = true;
      this.queuedInput.length = 0;
      return;
    }
    this.finishLeaving();
  }

  finishLeaving() {
    const callback = this.onLeft;
    this.dispose();
    this.onLeft = callback;
    this.channel.onclose = () => this.reportLeft();
    if (this.channel.readyState !== 'closed') this.channel.close();
    this.reportLeft();
  }

  reportLeft() {
    if (!this.onLeft || this.channel.readyState !== 'closed' || this.gzip || this.outputCredit.outstanding) return;
    const onLeft = this.onLeft;
    this.onLeft = null;
    onLeft();
  }

  dispose() {
    this.disposed = true;
    this.closeGzip();
    this.onLeft = null;
    this.queuedInput.length = 0;
    this.channel.onmessage = null;
    this.channel.onopen = null;
    this.channel.onclose = null;
  }
}
