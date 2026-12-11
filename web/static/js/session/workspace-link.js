import { CAPS, Control } from '../proto.js';
import { Connection } from './connection.js';
import { ConnectionStats } from './connection-stats.js';
import { WorkspaceChannel } from './workspace-channel.js';
import { endStates, retryDelay, workspaceState } from './workspace-state.js';

export const supportsWorkspace = (device) => !!device.caps?.includes(CAPS.WORKSPACE);

export class WorkspaceLink {
  constructor({ device, deps, reconnect = true, onChange = () => {}, onEnd = () => {}, onOffer }) {
    Object.assign(this, { device, deps, reconnect, onChange, onEnd, onOffer });
    this.page = `+${deps.pageHandle()}`;
    this.attempt = 0;
    this.state = this.readState();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.retry();
  }

  stop(reason = 'left') {
    this.running = false;
    this.clearRetry();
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
      mode: 'data', page: this.page, deps: this.deps });
    const stats = new ConnectionStats(() => null, (_, sample) => connection.watchStall(sample), this.deps.timers);
    const channel = this.channel = new WorkspaceChannel(connection, { notify: (event, value) => {
      if (event === 'access') this.attempt = 0;
      if (event === Control.TERMINAL_SEND_OFFER) this.onOffer?.(value);
      if (event === 'access' || event === 'list') this.publish(event === 'list' ? value : undefined);
    } });
    connection.on('channels', ({ input }) => input.addEventListener('message', ({ data }) => {
      if (!connection.ended) channel.receive(data);
    })).on('state', ({ state }) => {
      if (state === 'active') {
        channel.hello();
        stats.start(connection.pc);
      } else stats.stop();
      this.publish();
    }).on('ended', (result) => {
      stats.stop();
      this.connection = this.channel = undefined;
      this.endReason = result.reason;
      this.scheduleRetry();
      this.publish();
      this.onEnd(result);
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

  unlock(password) { return this.channel?.request(Control.WORKSPACE_UNLOCK, { password }) ?? Promise.resolve(null); }
}
