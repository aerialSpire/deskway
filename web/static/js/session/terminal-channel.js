// Terminal framing and credit for the browser and host window. The transport supplies an
// ordered channel with string and ArrayBuffer messages. The renderer acknowledges each write.
import { TerminalMsg as Msg, TERMINAL_FRAME, TERMINAL_INPUT_WINDOW, TERMINAL_OUTPUT_WINDOW, validate } from '../proto.js';
import { Credit } from './credit.js';

export class TerminalChannel {
  constructor(channel, write, status, releaseReceipt = () => false) {
    this.channel = channel;
    this.write = write;
    this.status = status;
    this.releaseReceipt = releaseReceipt;
    this.phase = 'ready';
    this.outputCredit = new Credit(TERMINAL_OUTPUT_WINDOW);
    this.replayLeft = 0;
    this.queuedInput = [];
    this.inputCredit = new Credit(TERMINAL_INPUT_WINDOW);
    channel.onmessage = ({ data }) => this.receive(data);
    channel.onclose = () => this.finish({ t: Msg.ERROR, why: 'io' });
  }

  get attached() { return this.phase === 'running'; }
  get running() { return this.attached && !this.replayLeft && !this.closing && !this.releasing; }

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
          || (this.replayLeft && this.outputCredit.outstanding + n > this.replayLeft) || !this.outputCredit.take(n)) {
        this.protocolError();
        return;
      }
      this.write(new Uint8Array(data), () => {
        this.outputCredit.acknowledge(n);
        if (!this.disposed) this.send({ t: Msg.ACK, bytes: n });
        if (this.replayLeft) {
          this.replayLeft -= n;
          this.reportOpened();
        }
        this.reportResult();
        this.reportLeft();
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
    if (m.t === Msg.OPENED && this.phase === 'opening' && (m.replay ?? 0) >= 0) {
      this.phase = 'running';
      this.id = m.id;
      this.replayLeft = m.replay ?? 0;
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

  reportOpened() {
    if (!this.running || !this.opened || this.disposed) return;
    const opened = this.opened;
    this.opened = null;
    this.status(opened);
  }

  protocolError() {
    this.finish({ t: Msg.ERROR, why: 'protocol' });
    this.channel.close();
  }

  finish(result) {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this.closing = false;
    this.queuedInput.length = 0;
    this.result = result;
    this.reportResult();
  }

  reportResult() {
    if (this.outputCredit.outstanding || !this.result || this.disposed) return;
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
    if (!this.onLeft || this.channel.readyState !== 'closed' || this.outputCredit.outstanding) return;
    const onLeft = this.onLeft;
    this.onLeft = null;
    onLeft();
  }

  dispose() {
    this.disposed = true;
    this.onLeft = null;
    this.queuedInput.length = 0;
    this.channel.onmessage = null;
    this.channel.onopen = null;
    this.channel.onclose = null;
  }
}
