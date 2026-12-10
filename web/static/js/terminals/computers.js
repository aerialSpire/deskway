import { Control, PROTOCOL_VERSION } from '../proto.js';
import { supportsWorkspace, WorkspaceLink } from '../session/workspace-link.js';
import { computerList, terminalId, terminalIdentity } from './terminal-ids.js';
import { TerminalStream } from '../session/terminal-stream.js';

export class Computers {
  constructor({ deps, observeDevices, onOffer }) {
    Object.assign(this, { deps, observeDevices, onOffer });
    this.entries = new Map();
    this.devices = [];
    this.retained = new Map();
  }

  onChange(notify) { this.notify = notify; }

  start() {
    if (!this.unobserve) this.unobserve = this.observeDevices((devices) => this.update(devices));
  }

  stop() {
    this.unobserve?.();
    this.unobserve = undefined;
    for (const entry of this.entries.values()) this.remove(entry);
    this.entries.clear();
    this.devices = [];
    this.loaded = false;
    this.retained.clear();
    this.notify?.();
  }

  get rows() {
    return [...[...this.retained.values()].flatMap((rows) => [...rows.values()]),
      ...[...this.entries.values()].flatMap(({ link, terminals }) => link.state.state === 'ready' && link.channel.snapshot
        ? terminals : terminals.map((row) => ({ ...row, away: true })))];
  }

  get groups() { return [...this.entries.values()].flatMap(({ groups }) => groups); }

  // Each row carries its computer's epoch in its id.
  get epoch() { return null; }

  get computers() {
    return this.devices.map(({ id, name, os, online, last_seen, version }) => {
      const entry = this.entries.get(id);
      const link = entry?.link;
      const state = !online ? { state: 'offline' } : version && version < PROTOCOL_VERSION ? { state: 'update' }
        : link?.state.state === 'ready' && !link.channel.snapshot
          ? { state: entry.terminals.length ? 'reconnecting' : 'connecting' }
          : link?.state ?? { state: 'unavailable' };
      return { id, name, os, state, ...(last_seen && { last_seen }),
        terminals: entry?.terminals.length ?? 0 };
    });
  }

  retain(ids) {
    for (const id of ids) {
      const identity = terminalIdentity(id);
      if (!identity || typeof identity.id !== 'number') continue;
      const { computer, id: number } = identity;
      if (!this.retained.has(computer)) this.retained.set(computer, new Map());
      this.retained.get(computer).set(id, { id, computer, number, attached: false, away: true });
    }
  }

  get listed() {
    return this.loaded && [...this.entries.values()].every(({ link }) =>
      link.state.state === 'ready' ? link.channel.snapshot : link.state.state !== 'connecting');
  }

  link(id) { return this.entries.get(id)?.link; }

  update(devices) {
    this.loaded = true;
    this.devices = devices;
    this.updating = true;
    const previous = this.entries;
    const entries = this.entries = new Map();
    for (const device of devices) {
      let entry = previous.get(device.id);
      const retained = this.retained.get(device.id);
      this.retained.delete(device.id);
      // Signaling announces the socket before the host's hello supplies its capabilities.
      const advertised = device.online && (device.version || device.caps);
      if (!supportsWorkspace(device) && (advertised || (!entry && !retained))) continue;
      if (!entry) {
        const link = new WorkspaceLink({ device, deps: this.deps, onChange: (link, list) => this.changed(link, list),
          onOffer: (message) => this.onOffer?.(link, message) });
        entry = { link, terminals: [...(retained?.values() ?? [])], groups: [], streams: new Set() };
      }
      entries.set(device.id, entry);
      entry.link.updateDevice(device);
      entry.link.start();
    }
    for (const [id, entry] of previous) if (!entries.has(id)) this.remove(entry);
    this.retained.clear();
    this.updating = false;
    this.notify?.();
  }

  changed(link, list) {
    const entry = this.entries.get(link.device.id);
    if (entry?.link !== link) return;
    if (list) Object.assign(entry, computerList(link.device.id, list), { epoch: list.epoch });
    for (const stream of entry.streams) stream.update();
    if (!this.updating) this.notify?.();
  }

  remove(entry) {
    for (const stream of entry.streams) stream.close();
    entry.link.stop();
  }

  open({ id, group, computer, size, shown }) {
    const identity = terminalIdentity(id ?? group);
    const entry = this.entries.get(identity?.computer ?? computer);
    if (!entry || (id != null && typeof identity?.id !== 'number') || (group != null && typeof identity?.id !== 'string')) return;
    const stream = new TerminalStream({ workspace: () => entry.link.channel,
      connected: () => entry.link.state.state === 'ready', wanted: () => true, watching: shown,
      target: id == null ? null : identity.id, group: group == null ? undefined : identity.id,
      listed: true, epoch: identity?.epoch, timers: this.deps.timers,
      identify: ({ id, shell }) => ({ id: terminalId(entry.link.device.id, stream.epoch, id), number: id, shell }),
      events: { prepare: size, close: () => entry.streams.delete(stream) } });
    stream.link = entry.link;
    entry.streams.add(stream);
    return stream;
  }

  async control({ kind, operation, computer, shell }) {
    const op = { ...operation };
    for (const key of ['id', 'workspace', 'terminal', 'before']) {
      if (op[key] === undefined) continue;
      const identity = terminalIdentity(op[key]);
      if (!identity || (computer && identity.computer !== computer)) return false;
      computer = identity.computer;
      const entry = this.entries.get(computer);
      if (!entry || (identity.epoch !== undefined && identity.epoch !== entry.epoch)) return false;
      op[key] = identity.id;
    }
    const link = this.entries.get(computer)?.link;
    const channel = link?.state.state === 'ready' ? link.channel : undefined;
    if (kind === 'shells') return await channel?.request(Control.SHELLS) ?? null;
    if (kind !== 'group' && kind !== 'set-shell') return false;
    const reply = kind === 'group' ? await channel?.request(Control.TERMINAL_GROUP, { op })
      : await channel?.request(Control.SET_SHELL, { id: shell });
    return reply?.ok === true;
  }

  channelFor(identity) {
    if (!identity || typeof identity.id !== 'number') return;
    const entry = this.entries.get(identity.computer);
    if (entry?.link.state.state === 'ready' && identity.epoch === entry.epoch) return entry.link.channel;
  }

  async end(id) {
    const identity = terminalIdentity(id);
    const reply = await this.channelFor(identity)?.request(Control.END_TERMINAL, { id: identity.id });
    return reply?.ok === true;
  }

  rename(id, name) {
    const identity = terminalIdentity(id);
    return this.channelFor(identity)?.send({ t: Control.TERMINAL_RENAME, id: identity.id, name }) ?? false;
  }
}
