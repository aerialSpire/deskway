import { CAPS, Control } from '../proto.js';
import { Connection } from './connection.js';
import { standardMethod } from './connection-methods.js';
import { ConnectionStats } from './connection-stats.js';
import { WorkspaceChannel } from './workspace-channel.js';
import { endStates, retryDelay, workspaceState } from './workspace-state.js';
import { StallWatch } from './stall-watch.js';

export const supportsWorkspace = (device) => !!device.caps?.includes(CAPS.WORKSPACE);
export const supportsLink = (device) => supportsWorkspace(device) || !!device.caps?.includes(CAPS.DESK);
const UNUSED_MS = 120_000;

export class WorkspaceLink {
  constructor({ device, deps, reconnect = true, onChange = () => {}, onEnd = () => {}, onOffer }) {
    Object.assign(this, { device, deps, reconnect, onChange, onEnd, onOffer });
    this.page = `+${deps.pageHandle()}`;
    this.attempt = 0;
    this.state = this.readState();
    this.deskState = 'closed';
    this.listeners = new Map();
    this.tracks = new Map();
    this.uses = 0;
    this.terminalInputs = new Set();
    this.stats = new ConnectionStats(() => this.deskState === 'open' ? this.statsMode?.() : null,
      (sample, health) => {
        this.watchStall(health);
        this.emit('stats', { sample, health });
      }, deps.timers);
  }

  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
    return () => this.listeners.get(event).delete(handler);
  }

  emit(event, value) {
    for (const handler of this.listeners.get(event) ?? []) handler(value);
  }

  setKept(kept) {
    if (this.kept === kept) return;
    this.kept = kept;
    if (kept) this.start();
    this.armIdle();
  }

  use() {
    this.uses++;
    this.start();
    this.armIdle();
    return () => { this.uses--; this.armIdle(); };
  }

  armIdle() {
    this.deps.timers.clear(this.idleTimer);
    this.idleTimer = undefined;
    if (!this.kept && !this.uses && this.running) {
      this.idleTimer = this.deps.timers.set(() => this.stop(), UNUSED_MS);
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.retry();
  }

  stop(reason = 'left') {
    this.running = false;
    this.clearRetry();
    this.armIdle();
    this.connection?.end(reason);
  }

  updateDevice(device) {
    const online = this.device.online;
    this.device = device;
    if (!device.online) this.clearRetry();
    else if (!online && this.running && !this.connection && this.canRetry) this.connect();
    this.publish();
  }

  retry() {
    if (!this.running) return;
    if (this.connection) {
      if (this.connection.state === 'recovering') void this.connection.restart();
      return;
    }
    this.clearRetry();
    this.endReason = undefined;
    this.attempt = 0;
    if (this.device.online) this.connect();
    else this.publish();
  }

  readState() {
    if (!this.running && this.device.online) return { state: 'unavailable' };
    return workspaceState({ online: this.device.online, connection: this.connection?.state,
      end: this.endReason, access: this.channel?.access, retrying: this.attempt > 0 });
  }

  publish(list) {
    const state = this.readState();
    const previous = this.state;
    if (previous?.state === state.state && previous.reason === state.reason && previous.account === state.account && !list) return;
    this.state = state;
    this.onChange(this, list);
  }

  connect() {
    this.endReason = undefined;
    const connection = this.connection = new Connection({ id: this.deps.randomId(), device: this.device,
      page: this.page, deps: this.deps });
    this.stall = new StallWatch();
    this.desktopInputBuffered = this.desktopProgress = 0;
    this.sentStrategy = standardMethod.rate;
    const channel = this.channel = new WorkspaceChannel(connection, { workspace: supportsWorkspace(this.device), notify: (event, value) => {
      if (event === 'hello') {
        this.attempt = 0;
        this.page = `=${this.page.slice(1)}`;
        this.sendRateStrategy();
        this.syncDesk();
      }
      if (event === Control.TERMINAL_SEND_OFFER) this.onOffer?.(value);
      if (event === 'access' || event === 'list') this.publish(event === 'list' ? value : undefined);
      this.emit('workspace', { event, value });
    } });
    channel.watchTerminalInput = (terminal) => {
      this.terminalInputs.add(terminal);
      return () => this.terminalInputs.delete(terminal);
    };
    this.emit('connection', connection);
    connection.on('channels', (channels) => {
      channels.input.addEventListener('message', ({ data }) => {
        if (!connection.ended) this.receive(data);
      });
      this.emit('channels', channels);
    }).on('track', (event) => {
      this.tracks.set(event.track.kind, event);
      this.emit('track', event);
    }).on('method', () => {
      this.sendRateStrategy();
      if (connection.state === 'active') {
        this.stats.stop();
        this.stats.start(connection.pc);
      }
      this.emit('method');
    }).on('state', ({ state, cause }) => {
      if (state === 'active') {
        channel.hello();
        this.stats.start(connection.pc);
        this.syncDesk();
      } else {
        this.stats.stop();
        this.stall.clear();
      }
      this.publish();
      this.emit('state', { state, cause });
    }).on('ended', (result) => {
      this.stats.stop();
      this.tracks.clear();
      this.connection = this.channel = undefined;
      this.deskRequest = undefined;
      this.deskState = 'closed';
      this.endReason = result.reason;
      if (result.reason === 'ended' && !result.established && this.page.startsWith('=')) {
        this.page = `+${this.deps.pageHandle()}`;
        this.endReason = 'gone';
      }
      this.scheduleRetry();
      this.publish();
      this.onEnd(result);
      this.emit('ended', result);
    });
    void connection.start().catch(() => connection.end('failed'));
  }

  get canRetry() { return !this.endReason || (this.reconnect && ['reconnecting', 'offline'].includes(endStates[this.endReason])); }

  scheduleRetry() {
    if (!this.running || !this.canRetry || !this.device.online) return;
    this.timer = this.deps.timers.set(() => {
      this.timer = undefined;
      this.connect();
    }, retryDelay(this.attempt++));
  }

  clearRetry() {
    this.deps.timers.clear(this.timer);
    this.timer = undefined;
  }

  receive(data) {
    const message = this.channel?.receive(data);
    if (!message) return;
    if (message.t === Control.SEND_RATE) this.stats.report(message);
    if (message.t === Control.DESK_OPENED || message.t === Control.DESK_CLOSED || message.t === Control.DESK_REFUSED) {
      this.deskRequest = undefined;
      this.deskState = message.t === Control.DESK_OPENED ? 'open' : message.reason === 'held' ? 'held' : 'closed';
      if (message.t === Control.DESK_REFUSED || ['taken', 'ended'].includes(message.reason)) this.deskWanted = undefined;
      this.emit('desk', message);
      this.syncDesk();
    } else this.emit('message', message);
  }

  openDesk(options) {
    this.deskWanted = options;
    this.start();
    this.syncDesk();
  }

  closeDesk() {
    this.deskWanted = undefined;
    this.syncDesk();
  }

  syncDesk() {
    if (this.connection?.state !== 'active' || !this.channel?.caps || this.deskRequest) return;
    if (this.deskWanted && this.deskState !== 'open') {
      if (!this.channel.send({ t: Control.DESK_OPEN, ...this.deskWanted })) return;
      this.deskRequest = 'open';
      this.deskState = 'opening';
    } else if (!this.deskWanted && this.deskState === 'open') {
      if (this.channel.send({ t: Control.DESK_CLOSE })) this.deskRequest = 'close';
    }
  }

  async useMethod(id) {
    if (await this.connection?.useMethod(id)) this.deps.rememberMethod?.(this.device.id, id);
  }

  sendRateStrategy() {
    const strategy = this.connection?.method.rate;
    if (this.channel?.caps?.has(CAPS.REPROBE) && this.sentStrategy !== strategy
        && this.channel.send({ t: Control.RATE_STRATEGY, strategy })) this.sentStrategy = strategy;
  }

  noteDesktopInput(before) {
    this.desktopInputProgress(before);
    this.desktopInputBuffered = this.connection.channels.input.bufferedAmount;
  }

  desktopInputProgress(buffered) {
    if (this.desktopInputBuffered > buffered) this.desktopProgress += this.desktopInputBuffered - buffered;
    this.desktopInputBuffered = Math.min(this.desktopInputBuffered, buffered || 0);
  }

  watchStall({ now, received, estimate, unmet }) {
    const connection = this.connection;
    if (!connection) return;
    const desktop = this.deskState === 'open' && !!this.deskWanted;
    const input = connection.channels?.input;
    const inputs = [];
    this.desktopInputProgress(input?.bufferedAmount);
    if (desktop && this.desktopInputBuffered > 0) inputs.push({ id: input, progress: this.desktopProgress });
    for (const terminal of this.terminalInputs) {
      if (terminal.running && terminal.inputQueued > terminal.inputAcknowledged) inputs.push({ id: terminal, progress: terminal.inputAcknowledged });
    }
    const action = this.stall.update({ now, active: connection.state === 'active', hidden: globalThis.document?.hidden,
      desktop, inputs, received, estimate, unmet });
    if (action === 'reprobe') this.channel.send({ t: Control.REPROBE });
    if (action === 'restart') void connection.restart().catch(() => connection.end('failed'));
  }

  unlock(password) { return this.channel?.request(Control.WORKSPACE_UNLOCK, { password }) ?? Promise.resolve(null); }
}
