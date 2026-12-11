import { Control, PaneMsg, TerminalMsg, validate } from './js/proto.js';
import { TerminalChannel, terminalEvent } from './js/session/terminal-channel.js';
import { busy } from './js/ui/terminal/shell/card.js';

const rowFromHost = (row) => ({ ...row, id: String(row.id), wire: row.id });
const wireId = (id) => id == null ? id : Number(id);

export function shellBridge({ send, onStatus }) {
  let serial = 0, rows, groups, epoch, locked, changed;
  const links = new Map();
  const controls = new Map();
  let replayScheduled = false;

  function scheduleReplay() {
    if (replayScheduled) return;
    replayScheduled = true;
    // A layout change can close several panes before the next one is eligible to replay.
    queueMicrotask(() => {
      replayScheduled = false;
      const loading = [...links.values()].filter((terminal) => terminal.openingPhase);
      if (loading.some((terminal) => terminal.shown() || terminal.replaying)) return;
      loading.find((terminal) => terminal.attachReady)?.attach();
    });
  }
  const rowOf = (wire) => rows?.find((row) => row.wire === wire);

  function connect(terminal) {
    const id = ++serial;
    links.set(id, terminal);
    send({ cmd: 'connect', id });
    return {
      readyState: 'connecting',
      send(data) {
        const binary = typeof data !== 'string';
        send({ cmd: 'send', id, binary, data: binary ? btoa(String.fromCharCode(...data)) : data });
      },
      close() {
        links.delete(id);
        if (this.readyState === 'closed') return;
        this.readyState = 'closed';
        send({ cmd: 'disconnect', id });
      },
      paste() { send({ cmd: 'paste', id }); },
    };
  }

  window.setTerminalStatus = (list, isLocked, incarnation, definitions) => {
    rows = list?.map(rowFromHost);
    groups = definitions;
    epoch = incarnation;
    locked = isLocked;
    onStatus?.();
    changed();
    if (!rows) {
      for (const resolve of controls.values()) resolve(null);
      controls.clear();
    }
  };
  window.terminalConnected = (id) => links.get(id)?.connected();
  window.terminalMessage = (id, binary, data) => links.get(id)?.receive(binary, data);
  window.terminalEnded = (id, why) => {
    const terminal = links.get(id);
    links.delete(id);
    terminal?.disconnected(why);
  };
  window.terminalPaste = (id, text) => links.get(id)?.pasteText(text);
  window.terminalControlReply = (id, data) => {
    const resolve = controls.get(id);
    controls.delete(id);
    resolve?.(data === null ? null : JSON.parse(data));
  };

  function control({ kind, operation, shell }) {
    const id = ++serial;
    const seq = id >>> 0;
    let request;
    if (kind === 'group') {
      const op = { ...operation };
      for (const key of ['terminal', 'before']) if (key in op) op[key] = wireId(op[key]);
      request = { t: Control.TERMINAL_GROUP, seq: id, op };
    } else if (kind === 'shells') request = { t: Control.SHELLS };
    else request = { t: Control.SET_SHELL, seq, id: shell };
    return new Promise((resolve) => {
      controls.set(id, (reply) => resolve(kind === 'shells'
        ? (reply?.t === Control.SHELL_SETTINGS && !validate('control', reply) ? reply : null)
        : reply?.t === (kind === 'group' ? Control.TERMINAL_GROUP_RESULT : Control.SET_SHELL_RESULT)
          && reply.seq === request.seq && reply.ok === true));
      send({ cmd: 'control', id, request });
    });
  }

  return {
    get rows() { return rows; },
    get groups() { return groups; },
    get epoch() { return epoch; },
    get locked() { return locked; },
    onChange(notify) { changed = notify; },
    open(options) { return new BridgeTerminal({ connect, scheduleReplay, rowOf }, options); },
    control,
  };
}

class BridgeTerminal {
  constructor(bridge, { id, group, size, shown }) {
    Object.assign(this, bridge, { wire: wireId(id), group, size, shown });
    this.reconnect();
  }

  on(events) { this.events = events; }
  get number() { return this.channel?.number ?? this.rowOf(this.wire)?.number; }
  get attached() { return this.channel?.attached; }
  get running() { return this.channel?.running; }
  get replaying() { return this.channel?.phase === 'opening' || (this.attached && !this.running); }
  get held() { return !this.attached && !this.choice && !this.replaying && !!(this.taken || busy(this.rowOf(this.wire))); }
  get holder() {
    const row = this.rowOf(this.wire);
    if (this.held) return busy(row) ? row.name : this.typingHolder;
  }
  get openingPhase() {
    if (this.running || this.link.readyState === 'closed' || (this.failed && !this.retrying)) return;
    if (this.attachReady) return 'preparing';
    if (this.channel?.phase === 'done') return;
    if (!this.channel || this.channel.phase === 'ready') {
      if (busy(this.rowOf(this.wire))) return;
      return this.channel?.openingPhase ?? 'preparing';
    }
    return this.channel.openingPhase;
  }

  changed() {
    if (this.choice && this.bound && !this.replaying) this.attach();
    else if (this.attachReady && (this.retrying || (!this.failed && this.shown()))) this.attach();
    this.events.changed?.();
    this.scheduleReplay();
  }

  send(bytes) { this.channel?.input(bytes); }
  resize({ rows, cols }) { if (this.attached) this.channel.size(rows, cols); }
  terminate() { return this.channel?.terminate(); }
  rename(name) { this.channel?.send({ t: PaneMsg.RENAME, name }); }
  seen() { if (this.attached) this.channel.send({ t: PaneMsg.FOCUS }); }
  paste(insert) {
    if (!this.running) return;
    this.insert = insert;
    this.link.paste();
  }
  pasteText(text) { if (this.running) this.insert?.(text); }

  reconnect() {
    this.channel?.dispose();
    this.channel = undefined;
    this.bound = this.attachReady = this.retryAfterEnd = false;
    this.choice = undefined;
    this.link = this.connect(this);
    if (this.events) this.changed();
  }

  resetStream() {
    this.attachment = Symbol();
    this.channel = new TerminalChannel(this.link, this.events.output, (event) => {
      const kind = terminalEvent(event);
      const deferred = event.why === 'open' && this.choice && !this.sentChoice;
      this.sentChoice = undefined;
      if (deferred) { this.attach(); return; }
      this.choice = undefined;
      if (event.why === 'typing') {
        this.taken = true;
        this.typingHolder = event.holder;
        this.changed();
        this.events.typing?.(event.holder, () => {
          if (this.taken) this.choose({ force: true });
        });
        return;
      }
      if (event.why === 'open' && this.bound && this.held) { this.changed(); return; }
      if (kind === 'failed') { this.fail(event.why); return; }
      this.failed = false;
      this.taken = kind === 'taken';
      if (kind === 'attached') {
        this.retrying = false;
      }
      this.changed();
      this.events[kind]();
    }, undefined, undefined, { openingProgress: () => {
      this.events.changed?.();
      if (this.channel.phase === 'done') this.scheduleReplay();
    } });
  }

  async connected() {
    const link = this.link;
    const current = () => this.link === link && link.readyState !== 'closed';
    const dimensions = await this.size({ current });
    if (!current()) return;
    link.readyState = 'open';
    this.resetStream();
    const bind = { t: PaneMsg.BIND, id: this.wire, ...dimensions, ...(this.wire === null && { group: this.group }) };
    if (this.wire === null) this.channel.start(bind);
    else this.channel.send(bind);
  }

  attach() {
    this.attachReady = this.retryAfterEnd = this.taken = false;
    this.typingHolder = undefined;
    this.channel?.dispose();
    const size = this.size();
    this.resetStream();
    this.sentChoice = this.choice;
    this.channel.start({ t: TerminalMsg.OPEN, ...size, id: this.wire,
      ...(this.choice && { take: true, force: this.choice.force }),
    });
  }

  choose({ force } = {}) {
    if (this.closed || this.attached || this.choice || this.wire == null || this.link.readyState === 'closed') return;
    this.choice = { force: force || undefined };
    this.failed = false;
    this.changed();
  }

  drawnFrame(attachment) {
    if (this.attachment !== attachment || !this.channel?.attached) return false;
    this.channel.drawn = true;
    this.changed();
    return true;
  }

  retry() {
    this.retrying = true;
    if (this.attachReady) this.attach();
    else if (this.link.readyState !== 'closed') {
      this.retryAfterEnd = true;
      if (this.attached) this.channel.send({ t: TerminalMsg.CLOSE });
    } else this.reconnect();
  }

  receive(binary, data) {
    if (!binary) {
      const event = JSON.parse(data);
      if (event.t === PaneMsg.BOUND) {
        this.bound = true;
        this.wire = event.id;
        this.events.bound({ id: String(this.wire), number: event.number, shell: event.shell });
        this.changed();
        return;
      }
      if (event.t === PaneMsg.ATTACH_READY) {
        this.attachReady = this.retryAfterEnd || (!this.attached && !this.replaying);
        this.changed();
        return;
      }
      if (event.t === PaneMsg.SEND_UNAVAILABLE) { this.events.sendUnavailable(); return; }
    }
    this.link.onmessage?.({ data: binary ? Uint8Array.from(atob(data), (char) => char.charCodeAt(0)).buffer : data });
  }

  fail(why) {
    this.failed = true;
    this.retrying = this.retryAfterEnd = false;
    this.changed();
    this.events.failed(why);
  }

  disconnected(why) {
    this.link.readyState = 'closed';
    if (this.retryAfterEnd) { this.reconnect(); return; }
    if (this.channel) this.channel.channelClosed(() => this.events.disconnected());
    else this.fail(why);
    this.changed();
  }

  close() {
    this.closed = true;
    this.channel?.dispose();
    this.link.close();
    this.scheduleReplay();
  }
}
