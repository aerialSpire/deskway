import { Control, TerminalMsg as Msg } from '../proto.js';
import { TerminalChannel, terminalEvent } from './terminal-channel.js';

const REPLAY_LIMIT = 80 * 1024;
const OPEN_TIMEOUT = 15_000;

// One requested terminal, independent of the peer connection carrying it.
export class TerminalStream {
  constructor({ workspace, connected, wanted, watching = wanted, target, group, epoch, listed = false, identify = (row) => row, events, timers }) {
    Object.assign(this, { workspace, connected, wanted, watching, target, group, epoch, listed, identify, events });
    this.timers = timers ?? { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer) };
  }

  on(events) { Object.assign(this.events, events); queueMicrotask(() => this.update()); }

  get row() { return this.workspace()?.rows?.find(({ id }) => id === this.selection); }
  get selection() { return this.switching ? this.target : this.channel?.id ?? this.target; }
  get number() { return this.selection; }
  get attached() { return !this.switching && !!this.channel?.attached; }
  get running() { return this.connected() && !this.switching && !!this.channel?.running; }
  get openingPhase() {
    const channel = this.channel;
    if (channel?.closing || this.taken || (this.refused !== undefined && !this.listed)) return;
    if (this.failure === 'timeout' || (this.failure === 'io' && !this.startSent) ||
        (this.listed && (this.failure || this.refused !== undefined))) return 'failed';
    if (this.ended || this.failure || this.drawn) return;
    if (this.retried && (this.switching || !channel || ['ready', 'opening'].includes(channel.phase))) return 'retrying';
    if (this.switching || !channel || channel.phase === 'ready') {
      return channel?.channel.readyState === 'open' ? 'preparing' : 'connecting';
    }
    if (channel.phase === 'opening') return 'opening';
    return channel.replayLeft ? 'receiving' : 'drawing';
  }

  get deadlinePhase() {
    if (!this.connected() || !this.watching() || !this.channel) return;
    if (this.switching) return 'releasing';
    const { phase, channel, replayPending } = this.channel;
    if (phase === 'ready') return channel.readyState === 'open' ? 'preparing' : 'connecting';
    if (phase === 'opening') return 'opening';
    if (phase === 'running' && !this.drawn) return replayPending ? 'receiving' : 'drawing';
  }

  changed() {
    const phase = this.deadlinePhase;
    if (phase !== this.deadline) {
      this.timers.clear(this.timer);
      this.deadline = phase;
      if (phase) this.timer = this.timers.set(() => this.timedOut(phase), OPEN_TIMEOUT);
    }
    this.events.changed?.();
  }

  send(bytes) { if (this.running) this.channel.input(bytes); }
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
    if (this.selection != null && this.connected()) return this.workspace()?.send({ t: Control.TERMINAL_RENAME, id: this.selection, name });
  }
  seen() {
    if (this.running) this.workspace()?.send({ t: Control.TERMINAL_SEEN, id: this.selection });
  }

  update() {
    if (this.closed || this.ended || !this.events.output) return;
    const workspace = this.workspace();
    if (this.owner && (this.owner !== workspace || !workspace.allowed)) this.transportLost();
    this.changed();
    if (!this.connected() || !workspace?.allowed || !this.wanted() || this.failure || (!this.listed && this.taken)) return;
    if (this.channel) {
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
      if (!workspace.snapshot || this.waitingFor === workspace.snapshot) return;
      this.epoch ??= workspace.snapshot.epoch;
      if (this.epoch !== workspace.snapshot.epoch) { this.finish(); return; }
      if (this.target != null) {
        const row = this.row;
        if (!row) { this.finish(); return; }
        this.bind(row);
        if (this.channel || this.closed) return;
        // A reservation still looks occupied to the returning session.
        if (row.attached && !row.closable && !this.takeover && this.returning !== 'pending') {
          if (!this.taken) {
            this.taken = true;
            this.events.taken?.(row.id);
            this.changed();
          }
          return;
        }
        if (this.returning === 'refused') return;
      }
    }
    this.attach(workspace);
  }

  bind(row) {
    if (this.bound) return;
    this.bound = true;
    this.events.bound?.(this.identify(row));
  }

  select(target, { take, holderRev, group, historyAnchor } = {}) {
    if (this.attached && target === this.selection && !take && historyAnchor === undefined) return;
    Object.assign(this, { target, takeover: take, holderRev, group, historyAnchor,
      failure: undefined, retried: false, refused: undefined, taken: false, ended: false, returning: undefined, waitingFor: undefined });
    if (this.channel) this.release();
  }

  take(holderRev) {
    const row = this.row;
    if (!row?.attached || holderRev === undefined || row.holder_rev !== holderRev) return;
    const number = this.selection;
    this.select(number, { take: true, holderRev });
    this.update();
  }

  loadEarlier({ length, viewportY }) {
    if (!this.running || !this.channel.truncated || !Number.isSafeInteger(this.channel.holderRev)) return;
    // The explicit release advances this attachment's revision once.
    this.select(this.selection, { take: true, holderRev: this.channel.holderRev + 1, historyAnchor: length - viewportY });
    this.update();
  }

  retry() {
    if (this.attached) return;
    this.failure = this.retried = this.refused = this.returning = this.waitingFor = undefined;
    if (this.channel) this.release({ abandon: true });
    else this.update();
  }

  attach(workspace) {
    this.owner = workspace;
    this.attachment = Symbol();
    this.drawn = false;
    this.startSent = false;
    this.refused = undefined;
    this.taken = false;
    const data = workspace.openTerminal();
    data.binaryType = 'arraybuffer';
    const current = () => this.channel === channel && !this.switching && !this.closed;
    const channel = this.channel = new TerminalChannel(data, this.events.output, (message) => {
      if (current()) this.status(message);
    }, () => true, () => workspace.replayGzip, {
      openingProgress: () => this.changed(),
      onInputPending: () => this.events.changed?.(),
    });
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
    const { target, takeover, holderRev, group, historyAnchor } = this;
    this.startSent = this.channel.start({ t: Msg.OPEN, ...size,
      ...(target === null ? { new: true, group } : { id: target }),
      ...(takeover && target != null ? { take: true, holder_rev: holderRev } : {}),
      ...(historyAnchor === undefined ? { replay_limit: REPLAY_LIMIT } : {}),
    });
  }

  drawnFrame(attachment) {
    if (this.attachment !== attachment || !this.channel || this.switching || this.closed) return false;
    this.drawn = true;
    this.retried = false;
    this.historyAnchor = undefined;
    this.changed();
    return true;
  }

  timedOut(phase) {
    if (phase !== this.deadlinePhase) return;
    const id = this.target;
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
    this.holderRev = this.takeover = this.group = undefined;
    this.returning = this.returning === 'pending' && message.why === 'open' ? 'refused' : undefined;
    if (event === 'attached') {
      this.opened = true;
      this.target = message.id;
      this.bind(this.row ?? { id: message.id });
      this.events.attached?.(this.historyAnchor);
    } else if (event === 'ended' || event === 'taken') {
      const id = this.selection;
      const then = this.afterTerminate;
      const channel = this.channel;
      const drained = () => {
        if (this.closed || this.channel !== channel) return;
        if (then && event === 'ended') then();
        else if (event === 'ended') this.finish(id);
        else {
          this.opened = false;
          this.taken = true;
          this.waitingFor = this.owner.snapshot;
          this.events.taken?.(id);
          this.release({ abandon: true });
        }
      };
      if (!this.events.drain?.(drained)) drained();
    } else if (message.why === 'open' && this.target != null) {
      this.refused = this.target;
      if (this.listed) {
        this.waitingFor = this.attemptedWith;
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
    this.opened = false;
    this.ended = true;
    if (!this.listed) this.target = undefined;
    this.release({ abandon: true });
    this.events.ended?.(id);
  }

  suspend() {
    if (!this.switching) this.target = this.selection;
    this.takeover = this.holderRev = undefined;
    this.release();
  }

  release({ abandon = false } = {}) {
    const channel = this.channel;
    if (!channel || (this.switching && !abandon)) return;
    this.switching = true;
    this.drawn = false;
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
    this.target = this.selection;
    if (this.holderRev !== undefined || channel?.phase === 'opening') this.takeover = false;
    if (channel?.phase === 'opening') this.group = undefined;
    if (this.listed && this.target == null && this.startSent) {
      this.failure = 'io';
      this.events.failed?.('io');
    } else this.failure = undefined;
    this.channel = this.owner = this.preparing = this.prepared = this.holderRev = this.waitingFor = this.afterTerminate = undefined;
    this.switching = this.retried = this.taken = false;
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
