import { CAPS, CHANNEL, Control, MIN_VERSION, PROTOCOL_VERSION, validate } from '../core/proto.js';
import { supportsReplayGzip } from './terminal-channel.js';
import { applyTerminalList } from './terminal-list.js';

const REQUEST_TIMEOUT = 30_000;

const replies = {
  [Control.TERMINAL_GROUP]: [Control.TERMINAL_GROUP_RESULT, 'seq'],
  [Control.SET_SHELL]: [Control.SET_SHELL_RESULT, 'seq'],
  [Control.END_TERMINAL]: [Control.END_TERMINAL_RESULT, 'id'],
  [Control.SHELLS]: [Control.SHELL_SETTINGS],
  [Control.WORKSPACE_UNLOCK]: [Control.WORKSPACE_UNLOCK_RESULT],
};
const replyTypes = new Map(Object.values(replies));
const key = (type, id) => `${type}:${id ?? ''}`;

export class WorkspaceChannel {
  constructor(connection, { workspace = true, notify = () => {} } = {}) {
    Object.assign(this, { connection, workspace, notify });
    this.access = null;
    this.pending = new Map();
    this.sequence = 0;
    connection.on('ended', () => this.cancelRequests());
  }

  get rows() { return this.allowed ? this.snapshot?.terminals : undefined; }
  get groups() { return this.allowed ? this.snapshot?.groups : undefined; }
  get allowed() { return this.caps?.has(CAPS.WORKSPACE) && this.access && !this.access.reason; }

  send(message) {
    const channel = this.connection.channels?.input;
    if (this.connection.ended || channel?.readyState !== 'open') return false;
    try { channel.send(JSON.stringify(message)); return true; }
    catch { return false; }
  }

  hello() {
    if (this.helloSent) return;
    const caps = this.workspace ? [CAPS.SHELLS] : [];
    if (this.workspace && supportsReplayGzip()) caps.push(CAPS.REPLAY_GZIP);
    this.helloSent = this.send({ t: Control.HELLO, version: PROTOCOL_VERSION, caps });
    if (this.helloSent) this.offeredGzip = caps.includes(CAPS.REPLAY_GZIP);
  }

  receive(data) {
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (message && !this.dispatch(message)) return message;
  }

  dispatch(message) {
    const { t } = message;
    if (t === Control.HELLO) {
      if (!(message.version >= MIN_VERSION)) { this.connection.end('old'); return true; }
      const first = !this.caps;
      this.caps = new Set(Array.isArray(message.caps) ? message.caps : []);
      if (first) this.replayGzip = !!this.offeredGzip && this.caps.has(CAPS.REPLAY_GZIP);
      if (this.workspace && !this.caps.has(CAPS.WORKSPACE)) this.connection.end('no_terminal');
      else this.notify('hello', first);
      return true;
    }
    if (!this.caps) return true;
    if (replyTypes.has(t)) {
      if (validate('control', message)) return true;
      this.settleRequest(key(t, message[replyTypes.get(t)]), message);
      return true;
    }
    if (t === Control.WORKSPACE_ACCESS) {
      if (!this.caps.has(CAPS.WORKSPACE) || validate('control', message)) return true;
      const { reason, account } = message;
      if (this.access && this.access.reason === reason && this.access.account === account) return true;
      const wasReady = this.allowed;
      this.access = { reason, account };
      if (wasReady && reason) {
        this.cancelRequests();
      }
      this.notify('access', !!wasReady);
      if (!wasReady && this.allowed && this.snapshot) this.notify('list', this.snapshot);
      return true;
    }
    if (t === Control.TERMINAL_LIST) {
      if (this.allowed && !validate('control', message)) this.receiveList(message);
      return true;
    }
    if (t === Control.TERMINAL_SEND_OFFER || t === Control.OPEN_TERMINAL_URL_RESULT) {
      this.notify(t, message);
      return true;
    }
    return false;
  }

  receiveList(frame) {
    const { rev, more } = frame;
    if (rev <= (this.snapshot?.rev ?? 0) || rev < (this.batch?.[0].rev ?? 0)) return;
    if (rev !== this.batch?.[0].rev) this.batch = [];
    this.batch.push(frame);
    if (more) return;
    const snapshot = applyTerminalList(this.snapshot, this.batch);
    this.batch = undefined;
    if (!snapshot) return;
    this.snapshot = snapshot;
    this.notify('list', snapshot);
  }

  request(t, fields) {
    const [reply, field] = replies[t];
    const message = { t, ...fields };
    if (field === 'seq') message.seq = this.sequence = (this.sequence + 1) >>> 0;
    const replyKey = key(reply, message[field]);
    const pending = this.pending.get(replyKey);
    if (pending) return pending.promise;
    if (this.connection.state !== 'active' || (t === Control.WORKSPACE_UNLOCK ? this.access?.reason !== 'locked' : !this.allowed)
        || !this.send(message)) return Promise.resolve(null);
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    const timer = setTimeout(() => this.settleRequest(replyKey, null), REQUEST_TIMEOUT);
    this.pending.set(replyKey, { promise, resolve, timer });
    return promise;
  }

  settleRequest(replyKey, message) {
    const pending = this.pending.get(replyKey);
    if (!pending) return;
    this.pending.delete(replyKey);
    clearTimeout(pending.timer);
    pending.resolve(message);
  }

  cancelRequests() {
    for (const replyKey of this.pending.keys()) this.settleRequest(replyKey, null);
  }

  openTerminal() { return this.connection.pc.createDataChannel(CHANNEL.TERMINAL); }

  // The wire describes the computer, not a particular pane. Coalesce a tab switch
  // so moving between two visible views never sends a spurious hidden event.
  fileViews = new Set();
  fileVisibility(owner, visible) {
    if (visible === this.fileViews.has(owner)) return;
    if (visible) this.fileViews.add(owner);
    else this.fileViews.delete(owner);
    queueMicrotask(() => {
      const shown = this.fileViews.size > 0;
      if (shown === !!this.filesShown) return;
      if (this.send({ t: Control.FILES_VIEW, visible: shown }) || !shown) this.filesShown = shown;
    });
  }

  openFileManager() { return this.connection.pc.createDataChannel(CHANNEL.FILE_MANAGER); }
  openFileContent() { return this.connection.pc.createDataChannel(CHANNEL.FILE_CONTENT); }
  openInspect() { return this.connection.pc.createDataChannel(CHANNEL.INSPECT); }
  openTransfers() { return this.connection.pc.createDataChannel(CHANNEL.FILE_TRANSFER); }
}
