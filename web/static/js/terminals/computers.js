import { Control, PROTOCOL_VERSION } from '../proto.js';
import { supportsLink, supportsWorkspace, WorkspaceLink } from '../session/workspace-link.js';
import { connectionDeps } from '../session/connection-deps.js';
import { store } from '../env.js';
import { computerList, terminalId, terminalIdentity } from './terminal-ids.js';
import { TerminalStream } from '../session/terminal-stream.js';

export function keptComputers(ids, preferences) {
  const recent = [...ids].sort((a, b) => (preferences[b]?.used ?? 0) - (preferences[a]?.used ?? 0)).slice(0, 5);
  return new Set(ids.filter((id) => preferences[id]?.keep ?? recent.includes(id)));
}

export let pageComputers;

export function startComputers({ account, observeDevices, deps = connectionDeps() }) {
  stopComputers();
  pageComputers = new Computers({ account, observeDevices, deps });
  pageComputers.start();
}

export function stopComputers() {
  pageComputers?.stop();
  pageComputers = undefined;
}

export class Computers {
  constructor({ account, deps, observeDevices }) {
    Object.assign(this, { deps, observeDevices });
    this.preferenceKey = `deskway.connected.${account}`;
    this.preferences = Object.create(null);
    if (account) {
      try { Object.assign(this.preferences, JSON.parse(store.get(this.preferenceKey))); } catch { /* Use defaults. */ }
    }
    this.listeners = new Set();
    this.offers = new Set();
    this.entries = new Map();
    this.devices = [];
    this.retained = new Map();
  }

  onChange(notify) { this.listeners.add(notify); return () => this.listeners.delete(notify); }
  onOffer(notify) { this.offers.add(notify); return () => this.offers.delete(notify); }
  notify() { for (const listener of this.listeners) listener(); }

  start() {
    if (this.unobserve) return;
    this.unobserve = this.observeDevices((devices) => this.update(devices));
    this.front = () => {
      for (const { link } of this.entries.values()) {
        if (document.hidden) link.stall?.clear();
        else link.retry();
      }
    };
    globalThis.document?.addEventListener('visibilitychange', this.front);
  }

  stop() {
    this.unobserve?.();
    this.unobserve = undefined;
    globalThis.document?.removeEventListener?.('visibilitychange', this.front);
    for (const entry of this.entries.values()) this.remove(entry);
    this.entries.clear();
    this.devices = [];
    this.loaded = false;
    this.retained.clear();
    this.notify();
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
      if (identity?.wire === undefined) continue;
      const { computer, wire } = identity;
      const entry = this.entries.get(computer);
      const row = { id, computer, wire, attached: false, away: true };
      if (entry) {
        if (!entry.link.channel?.snapshot && !entry.terminals.some((row) => row.id === id)) entry.terminals.push(row);
        continue;
      }
      if (!this.retained.has(computer)) this.retained.set(computer, new Map());
      this.retained.get(computer).set(id, row);
    }
  }

  get listed() {
    return this.loaded && [...this.entries.values()].every(({ link }) =>
      !supportsWorkspace(link.device) || (link.state.state === 'ready' ? !!link.channel.snapshot : link.state.state !== 'connecting'));
  }

  link(id) { return this.entries.get(id)?.link; }

  setKept(id, keep) {
    this.savePreference(id, { keep });
  }

  savePreference(id, change) {
    this.preferences[id] = { ...this.preferences[id], ...change };
    store.set(this.preferenceKey, JSON.stringify(this.preferences));
    this.applyPreferences();
  }

  applyPreferences() {
    const kept = keptComputers([...this.entries.keys()], this.preferences);
    for (const [id, { link }] of this.entries) link.setKept(kept.has(id));
  }

  use(id) {
    const link = this.link(id);
    if (!link) return;
    this.savePreference(id, { used: Date.now() });
    return link.use();
  }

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
      if (!supportsLink(device) && (advertised || (!entry && !retained))) continue;
      if (!entry) {
        const link = new WorkspaceLink({ device, deps: this.deps, onChange: (link, list) => this.changed(link, list),
          onOffer: (message) => { for (const offer of this.offers) offer(link, message); } });
        entry = { link, terminals: [...(retained?.values() ?? [])], groups: [], streams: new Set() };
      }
      entries.set(device.id, entry);
      entry.link.updateDevice(device);
    }
    for (const [id, entry] of previous) if (!entries.has(id)) this.remove(entry);
    this.applyPreferences();
    this.retained.clear();
    this.updating = false;
    this.notify();
  }

  changed(link, list) {
    const entry = this.entries.get(link.device.id);
    if (entry?.link !== link) return;
    if (list) Object.assign(entry, computerList(link.device.id, list));
    for (const stream of entry.streams) stream.update();
    if (!this.updating) this.notify();
  }

  remove(entry) {
    for (const stream of entry.streams) stream.close();
    entry.link.stop();
  }

  open({ id, group, computer, size, shown }) {
    const identity = terminalIdentity(id ?? group);
    const entry = this.entries.get(identity?.computer ?? computer);
    if (!entry || (id != null && identity?.wire === undefined) || (group != null && identity?.group === undefined)) return;
    const release = this.use(entry.link.device.id);
    const stream = new TerminalStream({ workspace: () => entry.link.channel,
      connected: () => entry.link.state.state === 'ready', wanted: () => true, watching: shown,
      target: id == null ? null : identity.wire, group: identity?.group,
      listed: true, epoch: identity?.epoch, timers: this.deps.timers,
      identify: ({ id: wire, number, shell }) => ({ id: terminalId(entry.link.device.id, stream.epoch, wire), number, shell }),
      events: { prepare: size, close: () => { release(); entry.streams.delete(stream); } } });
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
      if (identity.epoch !== undefined && !this.channelFor(identity)) return false;
      op[key] = identity.wire ?? identity.group;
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
    if (identity?.wire === undefined) return;
    const entry = this.entries.get(identity.computer);
    if (entry?.link.state.state === 'ready' && identity.epoch === entry.link.channel.snapshot?.epoch) return entry.link.channel;
  }

  async end(id) {
    const identity = terminalIdentity(id);
    const reply = await this.channelFor(identity)?.request(Control.END_TERMINAL, { id: identity.wire });
    return reply?.ok === true;
  }

  rename(id, name) {
    const identity = terminalIdentity(id);
    return this.channelFor(identity)?.send({ t: Control.TERMINAL_RENAME, id: identity.wire, name }) ?? false;
  }
}
