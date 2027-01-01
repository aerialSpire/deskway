import { CAPS, Control } from '../core/proto.js';
import { Connection } from './connection.js';
import { standardMethod } from './connection-methods.js';
import { ConnectionStats } from './connection-stats.js';
import { WorkspaceChannel } from './workspace-channel.js';
import { Inspector } from './inspect.js';
import { StallWatch } from './stall-watch.js';
import { accessOff } from '../models/device-access.js';
import { busy, pathHealth, pathProgress, retryable, retryDelay, sameStatus, TIMING, workspaceStatus } from './workspace-state.js';

export const supportsWorkspace = (device) => !!device.caps?.includes(CAPS.WORKSPACE);
export const supportsLink = (device) => supportsWorkspace(device) || !!device.caps?.includes(CAPS.DESK);

export class WorkspaceLink {
  constructor({ device, deps, reconnect = true, onOffer }) {
    Object.assign(this, { device, deps, reconnect, onOffer });
    this.page = `+${deps.pageHandle()}`;
    this.attempt = 0;
    this.status = this.readStatus();
    this.deskState = 'closed';
    this.listeners = new Map();
    this.tracks = new Map();
    this.uses = 0;
    this.terminalInputs = new Set();
    this.inspector = new Inspector({ open: () => this.inspectable ? this.channel.openInspect() : undefined, timers: deps.timers });
    this.stats = new ConnectionStats(() => this.deskState === 'open' ? this.statsMode?.() : null,
      (sample, reading) => this.sample(sample, reading), deps.timers);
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
    this.publish();
  }

  use() {
    this.uses++;
    if (this.status.state === 'failed') this.retry();
    else this.start();
    this.armIdle();
    return () => { this.uses--; this.armIdle(); };
  }

  // Waits for the connection of a computer in use: the state it ends in, or undefined when the wait was given up.
  settled(signal) {
    const reached = () => ['ready', 'locked', 'blocked', 'failed', 'offline'].includes(this.status.state) && this.status.state;
    return new Promise((resolve) => {
      if (reached()) { resolve(reached()); return; }
      const done = (state) => { off(); signal?.removeEventListener('abort', stop); resolve(state); };
      const stop = () => done();
      const off = this.on('status', () => { if (reached()) done(reached()); });
      signal?.addEventListener('abort', stop, { once: true });
    });
  }

  armIdle() {
    this.deps.timers.clear(this.idleTimer);
    this.idleTimer = undefined;
    if (!this.kept && !this.uses && this.running) {
      this.idleTimer = this.deps.timers.set(() => this.stop(), TIMING.unused);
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
    this.publish();
  }

  updateDevice(device) {
    const wasOnline = this.device.online, wasOff = accessOff(this.device);
    this.device = device;
    if (!device.online) this.clearRetry();
    // Browsers let in again: what it was refused for before is over.
    else if (wasOff && !accessOff(device) || !wasOnline && (this.endReason === 'offline' || this.canRetry)) {
      this.attempt = 0;
      this.endReason = undefined;
    }
    if (this.running && !this.connection && !this.timer && !this.endReason) this.connect();
    this.syncTransport();
  }

  retry() {
    if (!this.running) return;
    if (this.connection) {
      if (this.connection.state === 'recovering') this.connection.recover();
      return;
    }
    this.clearRetry();
    this.attempt = 0;
    if (this.endReason !== 'offline') this.endReason = undefined;
    this.connect();
    this.publish();
  }

  readStatus() {
    return workspaceStatus({ device: this.device, running: this.running, connection: this.connection?.state,
      end: this.endReason, ended: this.ended, access: this.channel?.access ?? (!supportsWorkspace(this.device) && this.channel?.caps ? {} : null),
      retrying: this.timer != null || (!this.endReason && this.attempt > 0 && !this.connection?.established), health: this.health, kept: !!this.kept });
  }

  publish() {
    const status = this.readStatus();
    if (busy(status) && status.state !== this.status.state) {
      if (this.pendingStatus === status.state) return;
      this.clearPublish();
      this.pendingStatus = status.state;
      this.statusTimer = this.deps.timers.set(() => {
        this.pendingStatus = undefined;
        this.setStatus(this.readStatus());
      }, TIMING.showBusy);
      return;
    }
    this.clearPublish();
    this.setStatus(status);
  }

  clearPublish() {
    this.deps.timers.clear(this.statusTimer);
    this.pendingStatus = undefined;
  }

  setStatus(status) {
    if (sameStatus(status, this.status)) return;
    this.status = status;
    this.emit('status', status);
  }

  get active() { return this.device.online && this.connection?.state === 'active'; }
  get ready() { return this.active && this.channel?.allowed; }
  // Whether the device answers what is asked beside its screen now: a computer only while its workspace is open.
  get inspectable() {
    return !!this.active && !!this.channel?.caps?.has(CAPS.INSPECT) && (!supportsWorkspace(this.device) || !!this.channel.allowed);
  }

  // The element chosen in the device's Elements view ({ display, area }), outlined on its picture, or null.
  pointOut(place) {
    this.pointed = place;
    this.emit('pointed', place);
  }

  syncTransport() {
    const active = this.active;
    if (active && !this.hidden) this.stats.start(this.connection.pc);
    else {
      this.stats.stop();
      this.stall?.clear();
    }
    if (active !== this.transportActive) {
      this.transportActive = active;
      if (!active) this.probe = undefined;
      this.emit('transport', active);
    }
    this.publish();
  }

  setHidden(hidden) {
    this.hidden = hidden;
    if (hidden) this.probe = undefined;
    this.syncTransport();
  }

  networkChanged() {
    if (!this.running || !this.device.online || this.hidden) return;
    if (this.timer != null) {
      this.retry();
    } else if (this.active) {
      if (this.probe !== undefined) return;
      this.probe = this.deps.timers.now() + TIMING.wakeProbe;
      this.stats.checkAfter(TIMING.wakeProbe);
    } else if (this.connection?.state === 'recovering') {
      this.connection.recover();
    }
  }

  connect() {
    if (this.endReason || !this.device.online || !supportsLink(this.device) || this.readStatus().state === 'blocked') return;
    this.progress = this.health = undefined;
    this.stall = new StallWatch();
    this.desktopInputBuffered = this.desktopProgress = 0;
    const connection = this.connection = new Connection({ id: this.deps.randomId(), device: this.device,
      page: this.page, deps: this.deps });
    this.sentStrategy = standardMethod.rate;
    const channel = this.channel = new WorkspaceChannel(connection, { workspace: supportsWorkspace(this.device), notify: (event, value) => {
      if (event === 'hello') {
        this.page = `=${this.page.slice(1)}`;
        this.sendRateStrategy();
        this.syncDesk();
      }
      if (event === Control.TERMINAL_SEND_OFFER) this.onOffer?.(value);
      if (event === 'access' && !channel.allowed) this.inspector.reset();
      if (event === 'access' || event === 'hello') {
        if (channel.access || !supportsWorkspace(this.device)) this.attempt = 0;
        this.publish();
      }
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
      this.emit('method');
    }).on('state', ({ state }) => {
      if (state === 'active') {
        channel.hello();
        this.syncDesk();
      }
      this.syncTransport();
    }).on('ended', (result) => {
      this.tracks.clear();
      this.connection = this.channel = undefined;
      this.inspector.reset();
      this.clearDeskRequest();
      this.deskState = 'closed';
      this.endReason = result.reason;
      this.ended = result;
      if (result.reason === 'ended' && !result.established && this.page.startsWith('=')) {
        this.page = `+${this.deps.pageHandle()}`;
        this.endReason = 'gone';
      }
      this.scheduleRetry();
      this.emit('ended', result);
      this.syncTransport();
    });
    void connection.start().catch(() => connection.end('failed'));
  }

  get canRetry() { return this.reconnect && retryable(this.endReason); }

  scheduleRetry() {
    if (!this.running || !this.canRetry || !this.device.online) return;
    this.timer = this.deps.timers.set(() => {
      this.timer = undefined;
      this.endReason = undefined;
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
      this.clearDeskRequest();
      this.deskState = message.t === Control.DESK_OPENED ? 'open' : message.reason === 'held' ? 'held' : 'closed';
      if (message.t === Control.DESK_REFUSED || ['taken', 'ended'].includes(message.reason)) this.deskWanted = undefined;
      if (message.t !== Control.DESK_OPENED || this.deskWanted) this.emit('desk', message);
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

  clearDeskRequest() {
    this.deps.timers.clear(this.deskTimer);
    this.deskTimer = undefined;
  }

  syncDesk(retry = false) {
    if (this.connection?.state !== 'active' || !this.channel?.caps || this.deskTimer !== undefined) return;
    const opening = !!this.deskWanted;
    if (opening && this.deskState === 'open') return;
    if (!opening && ['closed', 'held'].includes(this.deskState)) return;
    this.deskState = opening ? 'opening' : 'closing';
    this.channel.send(opening ? { t: Control.DESK_OPEN, ...this.deskWanted } : { t: Control.DESK_CLOSE });
    // A takeover is a single user action, never a standing instruction across retries or reconnects.
    if (this.deskWanted?.force) {
      const { force, ...options } = this.deskWanted;
      this.deskWanted = options;
    }
    // Media can keep arriving without a seat reply. Reconcile the latest intent on this same peer.
    this.deskTimer = this.deps.timers.set(() => {
      this.deskTimer = undefined;
      if (this.connection?.state !== 'active') return;
      if (opening !== !!this.deskWanted) return this.syncDesk();
      if (!retry) return this.syncDesk(true);
      this.deskState = 'closed';
      if (opening) {
        this.deskWanted = undefined;
        this.channel.send({ t: Control.DESK_CLOSE });
        this.emit('desk', { t: Control.DESK_REFUSED, why: 'failed' });
      }
    }, TIMING.deskReply);
  }

  subscribeDetails({ methods, readings }) {
    const update = received => {
      if (this.connection) methods(this.connection.methodStatus(), this.connection.method.id, received);
    };
    const offMethod = this.on('method', () => update());
    const offStats = this.on('stats', ({ sample, received }) => {
      update(received);
      readings({ ...sample, current: { ...sample.current, rtt: this.status.rtt },
        reprobe: this.channel?.caps?.has(CAPS.REPROBE) && this.deskState === 'open' });
    });
    update();
    return () => { offMethod(); offStats(); };
  }

  reprobe() { this.channel?.send({ t: Control.REPROBE }); }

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
    const desktop = this.deskState === 'open' && !!this.deskWanted;
    const { connection } = this;
    const input = connection.channels?.input;
    const inputs = [];
    this.desktopInputProgress(input?.bufferedAmount);
    if (desktop && this.desktopInputBuffered > 0) inputs.push({ id: input, progress: this.desktopProgress });
    for (const terminal of this.terminalInputs) {
      if (terminal.running && terminal.inputQueued > terminal.inputAcknowledged) inputs.push({ id: terminal, progress: terminal.inputAcknowledged });
    }
    const action = this.stall.update({ now, desktop, inputs, received, estimate, unmet });
    if (action === 'reprobe') this.reprobe();
    // The working path carries on while another is looked for.
    if (action === 'restart') void connection.restart().catch(() => connection.end('failed'));
  }

  sample(sample, { now, started, transport, received, estimate, unmet }) {
    const progress = this.progress = pathProgress(this.progress, transport, now);
    const pendingSince = Math.min(...[...this.terminalInputs].map((terminal) => terminal.inputPendingSince ?? Infinity));
    this.health = pathHealth(this.health, { route: transport.pair ? sample.path.route : undefined, rtt: sample.current.rtt,
      progress, pendingSince }, now);
    if (this.probe !== undefined && started >= this.probe - TIMING.wakeProbe && (progress.advanced || started >= this.probe)) {
      this.probe = undefined;
      if (!progress.advanced) {
        this.connection.recover();
        return;
      }
    }
    this.watchStall({ now, received, estimate, unmet });
    this.publish();
    this.emit('stats', { sample, received });
  }

  unlock(password) { return this.channel?.request(Control.WORKSPACE_UNLOCK, { password }) ?? Promise.resolve(null); }
}
