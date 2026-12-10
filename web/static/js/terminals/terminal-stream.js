import { Control, TerminalMsg as Msg } from '../proto.js';
import { TerminalChannel, terminalEvent } from '../session/terminal-channel.js';
import { terminalId } from './terminal-ids.js';

export class TerminalStream {
  constructor({ link, number, epoch, group, size, remove }) {
    Object.assign(this, { link, number, epoch, group, size, remove });
  }

  on(events) { this.events = events; queueMicrotask(() => this.update()); }

  get row() { return this.link.channel?.rows?.find(({ id }) => id === this.number); }
  get ready() { return this.link.state.state === 'ready'; }
  get attached() { return this.stream?.attached ?? false; }
  get running() { return this.ready && !!this.stream?.running; }

  send(bytes) { if (this.running) this.stream.input(bytes); }
  inputReceipt(send) { if (this.running) return this.stream.inputReceipt(send); }
  resize({ rows, cols }) { if (this.attached) this.stream.size(rows, cols); }
  terminate() { if (this.running) return this.stream.terminate(); }
  rename(name) { if (this.number != null && this.ready) return this.link.channel.send({ t: Control.TERMINAL_RENAME, id: this.number, name }); }
  seen() { if (this.running) this.link.channel.send({ t: Control.TERMINAL_SEEN, id: this.number }); }

  update() {
    if (this.closed || this.ended || !this.events) return;
    const channel = this.link.channel;
    if (this.workspace !== channel || !channel?.allowed) {
      this.release();
      this.workspace = channel;
      this.waitingFor = this.taken = false;
      if (this.number != null) this.failed = false;
      else if (this.startSent && !this.failed) this.fail('io');
    }
    if (!this.ready || !channel.snapshot || this.stream || this.failed || this.waitingFor === channel.snapshot) return;
    this.epoch ??= channel.snapshot.epoch;
    if (this.epoch !== channel.snapshot.epoch) { this.finish(); return; }
    if (this.number == null) { this.attach(); return; }
    const row = this.row;
    if (!row) { this.finish(); return; }
    this.bind(row);
    if (this.stream || this.closed) return;
    if (row.attached && !row.closable) this.reportTaken();
    else this.attach();
  }

  bind({ id, shell }) {
    if (this.bound) return;
    this.bound = true;
    this.events.bound({ id: terminalId(this.link.device.id, this.epoch, id), number: id, shell });
  }

  take(holderRev) {
    const row = this.row;
    if (!this.ready || !this.bound || !row?.attached || holderRev === undefined || row.holder_rev !== holderRev) return;
    this.release();
    this.attach(holderRev);
  }

  retry() {
    if (this.attached) return;
    this.failed = this.waitingFor = this.startSent = false;
    this.update();
  }

  attach(holderRev) {
    const workspace = this.workspace;
    const channel = workspace.openTerminal();
    channel.binaryType = 'arraybuffer';
    const current = () => !this.closed && this.stream === stream && this.workspace === workspace;
    const stream = this.stream = new TerminalChannel(channel, this.events.output, (message) => {
      if (current()) this.status(message);
    }, () => true, () => workspace.replayGzip, { onOpenTimeout: () => {
      if (current()) this.fail('timeout');
    } });
    const open = async () => {
      const dimensions = await this.size({ current });
      if (!current()) return;
      this.attemptedWith = workspace.snapshot;
      this.startSent = stream.start({ t: Msg.OPEN, ...dimensions,
        ...(this.number == null ? { new: true, group: this.group } : { id: this.number }),
        ...(holderRev !== undefined && { take: true, holder_rev: holderRev }),
      });
    };
    const prepare = () => { void open().catch(() => { if (current()) this.fail('io'); }); };
    stream.watchOpen(true);
    if (channel.readyState === 'open') prepare();
    else channel.onopen = prepare;
  }

  status(message) {
    const event = terminalEvent(message);
    if (event === 'attached') {
      this.number = message.id;
      this.attachment = Symbol();
      this.taken = this.failed = false;
      this.bind(this.row ?? { id: this.number });
      if (!this.closed) this.events.attached();
    } else if (event === 'ended') {
      this.finish();
    } else if (event === 'taken' || (message.why === 'open' && this.number != null)) {
      // An open can race a holder change. Wait for the list that describes its outcome.
      this.waitingFor = this.attemptedWith;
      this.release();
      if (event === 'taken' || this.row?.attached) this.reportTaken();
      this.update();
    } else this.fail(message.why);
  }

  reportTaken() {
    if (this.taken) return;
    this.taken = true;
    this.events.taken();
  }

  finish() {
    this.ended = true;
    this.release();
    this.events.ended();
  }

  fail(why) {
    if (why !== 'close') this.release();
    this.failed = true;
    this.events.failed(why);
  }

  release() {
    const stream = this.stream;
    this.stream = undefined;
    stream?.abandon(() => {});
  }

  close() {
    this.closed = true;
    this.release();
    this.remove(this);
  }
}
