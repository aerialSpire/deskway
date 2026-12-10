import { Control, PaneMsg, TerminalMsg, validate } from './js/proto.js';
import { TerminalChannel } from './js/session/terminal-channel.js';

const rowFromHost = (row) => ({ ...row, id: String(row.id), number: row.id });
const wireId = (id) => id == null ? id : Number(id);

export function shellBridge(send) {
  let serial = 0, rows, groups, epoch, locked, changed;
  const links = new Map();
  const controls = new Map();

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
    open(options) { return new BridgeTerminal(connect, options); },
    control,
  };
}

class BridgeTerminal {
  constructor(connect, { id, group, size }) {
    Object.assign(this, { connect, id: wireId(id), group, size });
    this.reconnect();
  }

  on(events) { this.events = events; }
  get attached() { return this.stream?.attached; }
  get running() { return this.stream?.running; }
  send(bytes) { this.stream?.input(bytes); }
  resize({ rows, cols }) { if (this.attached) this.stream.size(rows, cols); }
  terminate() { return this.stream?.terminate(); }
  rename(name) { this.stream?.send({ t: PaneMsg.RENAME, name }); }
  seen() { if (this.attached) this.stream.send({ t: PaneMsg.FOCUS }); }
  paste(insert) {
    if (!this.running) return;
    this.insert = insert;
    this.channel.paste();
  }
  pasteText(text) { if (this.running) this.insert?.(text); }

  reconnect() {
    this.stream?.dispose();
    this.stream = undefined;
    this.bound = this.attachReady = this.retryAfterEnd = false;
    this.channel = this.connect(this);
  }

  resetStream() {
    this.attachment = Symbol();
    this.stream = new TerminalChannel(this.channel, this.events.output, (event) => {
      switch (event.t) {
        case TerminalMsg.OPENED:
          this.failed = this.retrying = false;
          this.events.attached();
          break;
        case TerminalMsg.DETACHED:
          this.failed = false;
          this.events.taken();
          break;
        case TerminalMsg.CLOSED:
        case TerminalMsg.EXIT:
          this.failed = false;
          this.events.ended();
          break;
        case TerminalMsg.ERROR:
          this.fail(event.why);
          break;
      }
    });
  }

  async connected() {
    const channel = this.channel;
    const current = () => this.channel === channel && channel.readyState !== 'closed';
    const dimensions = await this.size({ current });
    if (!current()) return;
    channel.readyState = 'open';
    this.resetStream();
    const bind = { t: PaneMsg.BIND, id: this.id, ...dimensions, ...(this.id === null && { group: this.group }) };
    if (this.id === null) this.stream.start(bind);
    else this.stream.send(bind);
  }

  attach() {
    this.attachReady = this.retryAfterEnd = false;
    this.stream?.dispose();
    const { rows, cols } = this.size();
    this.resetStream();
    this.stream.size(rows, cols, this.id);
  }

  take(holderRev) {
    if (!this.bound || this.channel.readyState !== 'open') return;
    this.stream?.dispose();
    const size = this.size();
    this.resetStream();
    this.stream.start({ t: PaneMsg.TAKE, id: this.id, holder_rev: holderRev, ...size });
  }

  retry() {
    this.retrying = true;
    if (this.attachReady) this.attach();
    else if (this.channel.readyState !== 'closed') {
      this.retryAfterEnd = true;
      if (this.attached) this.stream.send({ t: TerminalMsg.CLOSE });
    } else this.reconnect();
  }

  receive(binary, data) {
    if (!binary) {
      const event = JSON.parse(data);
      if (event.t === PaneMsg.BOUND) {
        this.bound = true;
        this.id = event.id;
        this.events.bound({ id: String(event.id), number: event.id, shell: event.shell });
        return;
      }
      if (event.t === PaneMsg.ATTACH_READY) {
        this.attachReady = true;
        if (!this.failed || this.retrying) this.attach();
        return;
      }
      if (event.t === PaneMsg.SEND_UNAVAILABLE) { this.events.sendUnavailable(); return; }
    }
    this.channel.onmessage?.({ data: binary ? Uint8Array.from(atob(data), (char) => char.charCodeAt(0)).buffer : data });
  }

  fail(why) {
    this.failed = true;
    this.retrying = this.retryAfterEnd = false;
    this.events.failed(why);
  }

  disconnected(why) {
    this.channel.readyState = 'closed';
    if (this.retryAfterEnd) { this.reconnect(); return; }
    if (this.stream) this.stream.channelClosed(() => this.events.disconnected());
    else this.fail(why);
  }

  close() {
    this.stream?.dispose();
    this.channel.close();
  }
}
