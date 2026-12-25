import { Control, TerminalMsg as Msg } from '../core/proto.js';
import { printableInput, TerminalChannel, terminalEvent } from './terminal-channel.js';

const REPLAY_LIMIT = 80 * 1024;
// How long opening may stand still: a slow link still brings the history piece by piece.
const OPEN_TIMEOUT = 15_000;

// One requested terminal, independent of the peer connection carrying it.
export class TerminalStream {
  // A new terminal (`target` null) goes into `group`, or starts in the folder `dir`.
  constructor({ workspace, connected, wanted, watching = wanted, target, group, dir, epoch, listed = false, identify = (row) => row, events, timers }) {
    Object.assign(this, { workspace, connected, wanted, watching, target, group, dir, epoch, listed, identify, events });
    this.timers = timers ?? { now: Date.now, set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer) };
  }

  on(events) { Object.assign(this.events, events); queueMicrotask(() => this.update()); }

  get row() { return this.workspace()?.rows?.find(({ id }) => id === this.wire); }
  get wire() { return this.switching ? this.target : this.channel?.id ?? this.target; }
  get number() { return (this.switching ? undefined : this.channel?.number) ?? this.row?.number; }
  get opened() { return this.openedId !== undefined; }
  get attached() { return !this.switching && !!this.channel?.attached; }
  get running() { return this.connected() && !this.switching && !!this.channel?.running; }
  get otherHolder() {
    const row = this.row;
    if (row?.attached && !row.closable) return row;
  }
  get held() { return !this.attached && !this.intent && !!(this.taken || this.otherHolder); }
  get holder() { return this.held ? this.otherHolder?.name ?? this.typingHolder : undefined; }
  get openingPhase() {
    if (!this.connected()) return;
    const channel = this.channel;
    if (channel?.closing || (this.listed ? this.held : this.taken || this.refused !== undefined)) return;
    if (this.failure === 'timeout' || (this.failure === 'io' && !this.startSent) ||
        (this.listed && (this.failure || this.refused !== undefined))) return 'failed';
    if (this.ended || this.failure) return;
    if (this.retried && (this.switching || !channel || ['ready', 'opening'].includes(channel.phase))) return 'retrying';
    if (this.switching || !channel) {
      return channel?.channel.readyState === 'open' ? 'preparing' : 'connecting';
    }
    return channel.openingPhase;
  }

  get deadlinePhase() {
    if (!this.connected() || !this.watching() || !this.channel) return;
    if (this.switching) return 'releasing';
    return this.channel.openingPhase;
  }

  changed() {
    const phase = this.deadlinePhase;
    const left = this.channel?.replayLeft;
    if (phase !== this.deadline || left !== this.deadlineLeft) {
      this.timers.clear(this.timer);
      this.deadline = phase;
      this.deadlineLeft = left;
      if (phase) this.timer = this.timers.set(() => this.timedOut(phase), OPEN_TIMEOUT);
    }
    this.events.changed?.();
  }

  get canType() {
    return !this.closed && !this.ended && !this.switching &&
      (this.running || (this.opened && this.target === this.openedId && !this.workspace()?.access?.reason));
  }

  send(bytes, options) {
    if (!this.canType) return;
    if (this.channel?.running) this.channel.input(bytes, options);
    else if (options?.printable !== false && (!this.connected() || !this.channel)) this.saveInput(printableInput(bytes));
  }

  saveInput(text, id = this.wire) { if (text) this.events.inputLost?.(text, id); }
  inputReceipt(send) { if (this.running) return this.channel.inputReceipt(send); }
  resize({ rows, cols }) {
    if (this.attached && this.connected()) this.channel.resize(rows, cols);
  }
  terminate(then) {
    if (!this.attached || !this.channel.terminate()) return false;
    this.afterTerminate = then;
    return true;
  }
  rename(name) {
    if (this.wire != null && this.connected()) return this.workspace()?.send({ t: Control.TERMINAL_RENAME, id: this.wire, name });
  }
  seen() {
    return this.running && this.workspace()?.send({ t: Control.TERMINAL_SEEN, id: this.wire });
  }

  update() {
    if (this.closed || this.ended || !this.events.output) return;
    const workspace = this.workspace();
    if (this.owner && (this.owner !== workspace || !workspace.allowed)) this.transportLost();
    this.changed();
    if (!this.connected() || !workspace?.allowed || !this.wanted() || this.failure || (!this.listed && this.taken)) return;
    if (this.channel) {
      this.channel.flushInput();
      if (this.channel.phase === 'ready' && this.channel.channel.readyState === 'open') {
        if (this.prepared) this.start(this.prepared);
        else this.prepare(this.channel);
      }
      return;
    }
    if (this.target === undefined) {
      if (!workspace.snapshot) return;
      if (workspace.rows.length) { this.events.choose?.(); return; }
      this.target = null;
    }
    if (this.listed) {
      if (!workspace.snapshot || (!this.intent && this.waitingFor === workspace.snapshot)) return;
      this.epoch ??= workspace.snapshot.epoch;
      if (this.epoch !== workspace.snapshot.epoch) { this.finish(); return; }
      if (this.target != null) {
        const row = this.row;
        if (!row) { this.finish(); return; }
        this.bind(row);
        if (this.channel || this.closed) return;
        // A reservation still looks occupied to the returning session.
        if (!this.intent && this.otherHolder && this.returning !== 'pending') return;
      }
    }
    this.attach(workspace);
  }

  bind(row) {
    if (this.bound) return;
    this.bound = true;
    this.events.bound?.(this.identify(row));
  }

  select(target, { chosen, force, holderRev, group, historyAnchor } = {}) {
    if (this.attached && target === this.wire && holderRev === undefined) return;
    Object.assign(this, { target, intent: holderRev !== undefined ? { holder_rev: holderRev }
      : chosen ? { force: force || undefined } : undefined, group, historyAnchor,
      failure: undefined, retried: false, refused: undefined, taken: false, typingHolder: undefined,
      ended: false, returning: undefined, waitingFor: undefined });
    if (this.channel) this.release();
  }

  choose({ force } = {}) {
    if (this.closed || this.attached || this.intent || this.wire == null || !this.connected()) return;
    if (!this.switching && this.channel && this.channel.phase !== 'done') {
      // A passive open already sent can succeed. Use this choice if it was refused.
      this.intent = { force: force || undefined };
      this.changed();
      return;
    }
    this.select(this.wire, { chosen: true, force });
    this.update();
  }

  loadEarlier({ length, viewportY }) {
    if (!this.running || !this.channel.truncated || !Number.isSafeInteger(this.channel.holderRev)) return;
    // The explicit release advances this attachment's revision once.
    this.select(this.wire, { holderRev: this.channel.holderRev + 1, historyAnchor: length - viewportY });
    this.update();
  }

  retry() {
    if (this.attached) return;
    // OPENED identifies the shell before its replay finishes. With no reply,
    // offer the list instead of sending a second create for a possibly live shell.
    this.target = this.wire;
    if (this.listed && this.startSent && this.target === null && ['io', 'timeout'].includes(this.failure)) {
      this.events.choose?.();
      return;
    }
    this.failure = this.retried = this.refused = this.returning = this.waitingFor = undefined;
    if (this.channel) this.release({ abandon: true });
    else this.update();
  }

  attach(workspace) {
    this.owner = workspace;
    this.attachment = Symbol();
    this.startSent = false;
    this.refused = undefined;
    this.taken = false;
    this.typingHolder = undefined;
    const data = workspace.openTerminal();
    data.binaryType = 'arraybuffer';
    const current = () => this.channel === channel && !this.switching && !this.closed;
    const channel = this.channel = new TerminalChannel(data, this.events.output, (message) => {
      if (current()) this.status(message);
    }, () => true, () => workspace.replayGzip, {
      openingProgress: () => this.changed(),
      onInputPending: () => this.events.changed?.(),
      canSendInput: this.connected,
      now: this.timers.now,
      onInputLost: (text) => this.saveInput(text, channel.id),
      onDispose: () => unwatch?.(),
    });
    const unwatch = workspace.watchTerminalInput?.(channel);
    this.events.reset?.();
    data.onopen = () => { if (current()) this.update(); };
    this.changed();
    if (data.readyState === 'open') this.prepare(channel);
    else if (data.readyState === 'closed' || data.readyState === 'closing') channel.channelClosed();
  }

  prepare(channel) {
    if (this.preparing === channel) return;
    this.preparing = channel;
    const current = () => this.channel === channel && !this.switching && !this.closed;
    const start = (size) => {
      if (!size || !current()) return;
      this.prepared = size;
      if (this.connected() && this.owner.allowed) this.start(size);
    };
    const fail = () => { if (current()) channel.finish({ t: Msg.ERROR, why: 'load' }); };
    try {
      const size = this.events.prepare({ current });
      if (size?.then) void size.then(start, fail);
      else start(size);
    } catch { fail(); }
  }

  start(size) {
    this.waitingFor = undefined;
    this.attemptedWith = this.owner.snapshot;
    const { target, intent, group, dir, historyAnchor } = this;
    this.sentIntent = intent;
    this.startSent = this.channel.start({ t: Msg.OPEN, ...size,
      ...(target === null ? { new: true, group, dir } : { id: target }),
      ...(intent && target != null ? { take: true, ...intent } : {}),
      ...(historyAnchor === undefined ? { replay_limit: REPLAY_LIMIT } : {}),
    });
  }

  drawnFrame(attachment) {
    if (this.attachment !== attachment || !this.channel || this.switching || this.closed) return false;
    this.channel.drawn = true;
    this.retried = false;
    this.historyAnchor = undefined;
    this.changed();
    return true;
  }

  timedOut(phase) {
    if (phase !== this.deadlinePhase) return;
    const id = this.wire;
    this.target = id;
    const retry = Number.isSafeInteger(id) && !this.retried && !this.returning;
    console.warn(`Terminal open timed out during ${phase} (target ${id === null ? 'new' : id ?? 'default'})${retry ? ', retrying' : ''}`);
    this.returning = undefined;
    this.retried = true;
    if (!retry) this.failure = 'timeout';
    this.release({ abandon: true });
    if (id == null) this.events.choose?.();
  }

  status(message) {
    const event = terminalEvent(message);
    const deferred = message.why === 'open' && !this.sentIntent && this.intent;
    this.intent = this.sentIntent = this.group = this.dir = undefined;
    this.returning = this.returning === 'pending' && message.why === 'open' ? 'refused' : undefined;
    if (event === 'attached') {
      this.openedId = message.id;
      this.target = message.id;
      this.bind(this.row ?? { id: message.id, number: message.number });
      this.events.attached?.(this.historyAnchor);
    } else if (event === 'ended' || event === 'taken') {
      const id = this.wire;
      const number = this.number;
      const then = this.afterTerminate;
      const channel = this.channel;
      const drained = () => {
        if (this.closed || this.channel !== channel) return;
        if (then && event === 'ended') then();
        else if (event === 'ended') this.finish(id);
        else {
          this.openedId = undefined;
          this.taken = true;
          this.waitingFor = this.otherHolder ? undefined : this.owner.snapshot;
          this.events.taken?.(number);
          this.release({ abandon: true });
        }
      };
      if (!this.events.drain?.(drained)) drained();
    } else if (deferred) {
      this.intent = deferred;
      this.release({ abandon: true });
    } else if (message.why === 'typing') {
      this.taken = true;
      this.typingHolder = message.holder;
      this.waitingFor = this.owner.snapshot;
      const target = this.target;
      this.release({ abandon: true });
      this.events.typing?.(message.holder, () => {
        if (this.target === target && this.taken) this.choose({ force: true });
      });
    } else if (message.why === 'open' && this.target != null) {
      this.refused = this.target;
      if (this.listed) {
        this.waitingFor = this.otherHolder ? undefined : this.attemptedWith;
        this.release({ abandon: true });
      }
      this.events.refused?.();
    } else if (message.why === 'close') {
      this.afterTerminate = undefined;
      this.events.failed?.(message.why);
    } else {
      this.historyAnchor = undefined;
      this.failure = message.why;
      this.events.failed?.(message.why);
    }
    this.changed();
  }

  finish(id) {
    this.openedId = undefined;
    this.ended = true;
    if (!this.listed) this.target = undefined;
    this.release({ abandon: true });
    this.events.ended?.(id);
  }

  suspend() {
    if (!this.switching) this.target = this.wire;
    this.intent = undefined;
    this.release();
  }

  release({ abandon = false } = {}) {
    const channel = this.channel;
    if (!channel || (this.switching && !abandon)) return;
    this.switching = true;
    this.events.leaving?.();
    this.changed();
    const released = () => {
      if (this.channel !== channel || this.closed) return;
      this.channel = this.preparing = this.prepared = this.afterTerminate = undefined;
      this.switching = false;
      this.update();
    };
    if (abandon) channel.abandon(released);
    else channel.leave(released);
  }

  transportLost() {
    const channel = this.channel;
    // The data channel can close before its workspace reports the loss.
    const wasAttached = !this.switching && channel?.id != null;
    this.returning = wasAttached || this.returning === 'pending' ? 'pending' : undefined;
    this.target = this.wire;
    this.intent = this.sentIntent = undefined;
    if (channel?.phase === 'opening') this.group = this.dir = undefined;
    if (this.listed && this.target == null && this.startSent) {
      this.failure = 'io';
      this.events.failed?.('io');
    } else this.failure = undefined;
    this.channel = this.owner = this.preparing = this.prepared = this.waitingFor = this.afterTerminate = this.typingHolder = undefined;
    this.switching = this.retried = this.taken = false;
    channel?.recoverInput();
    channel?.dispose();
    this.changed();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.channel?.abandon(() => {});
    this.channel = undefined;
    this.timers.clear(this.timer);
    this.events.close?.();
  }
}
