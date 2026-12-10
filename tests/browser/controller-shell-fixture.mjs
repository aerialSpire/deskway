import { FakePeer } from './connection-fakes.mjs';
import { CAPS, CHANNEL, Control, PROTOCOL_VERSION, Signal } from '/js/proto.js';
import { connections } from '/js/session/connections.js';
import { browserAppearance } from '/js/appearance.js';
import { setLanguage } from '/js/i18n.js';
import { setDevices, state } from '/js/state.js';
import { mountTerminals } from '/js/terminals/page.js';

const wire = ({ id, name, os = 'windows', online = true }) =>
  ({ id, name, os, online, version: PROTOCOL_VERSION, caps: [CAPS.WORKSPACE, CAPS.DESK] });
const row = (id, title, shell, since, group) => ({
  id, title, shell, since, group, cwd: '/projects/deskway', name: '', attached: false, closable: true, holder_rev: 1,
});
const hosts = [
  { device: wire({ id: 'first', name: 'Workstation' }), rows: [row(1, 'Build', 'PowerShell', 40, 'deskway'), row(2, 'Run tests', 'PowerShell', 20, 'deskway')],
    groups: [{ id: 'deskway', name: 'Deskway', kind: 'custom', color: 'blue' }] },
  { device: wire({ id: 'second', name: 'build-box', os: 'linux' }), rows: [row(1, 'Check logs', 'bash', 30, 'other')], groups: [] },
  { device: wire({ id: 'offline', name: 'Backup computer', online: false }), rows: [], groups: [] },
];
const events = [];
let nextSession = 0;
const peers = [];
const encoder = new TextEncoder();
const directory = { path: [btoa('projects'), btoa('deskway')], stamp: 'directory' };
const entry = (name, kind, size) => ({ entry: { name: btoa(name), kind, size, modified: 1796870000, mode: 0o644, owner: 'deploy' }, stamp: name });
const files = [entry('components', 'folder', 0), entry('hooks', 'folder', 0), entry('README.md', 'file', 13), entry('checkout-sheet.tsx', 'file', 8602), entry('payment-intent.ts', 'file', 1740)];

function publish(host) {
  host.control.message({ t: Control.TERMINAL_LIST, rev: ++host.rev, epoch: 'fixture-host-run', more: false,
    groups: [...host.groups, { id: 'other', name: 'Other', kind: 'other' }], terminals: host.rows });
}

class Peer extends FakePeer {
  constructor(config) { super(config); peers.push(this); }
  createDataChannel(label) {
    const channel = super.createDataChannel(label);
    const original = channel.send.bind(channel);
    channel.send = (data) => {
      original(data);
      if (typeof data !== 'string') return;
      const message = JSON.parse(data);
      const host = this.host;
      events.push([host.device.id, message]);
      queueMicrotask(() => {
        if (channel.readyState === 'closed') return;
        if (label === CHANNEL.TERMINAL && message.t === 'open') {
          const id = message.id ?? Math.max(...host.rows.map((row) => row.id), 0) + 1;
          if (message.new) host.rows.push(row(id, 'New shell', host.device.os === 'linux' ? 'bash' : 'PowerShell', 100, message.group ?? 'other'));
          channel.message({ t: 'opened', id });
          channel.message(encoder.encode('$ ' + host.rows.find((row) => row.id === id)?.title + '\r\n').buffer);
          publish(host);
        }
        if (label === 'control' && message.t === Control.END_TERMINAL) {
          host.rows = host.rows.filter(({ id }) => id !== message.id);
          channel.message({ t: Control.END_TERMINAL_RESULT, id: message.id, ok: true });
          publish(host);
        }
        if (label === 'control' && message.t === Control.WORKSPACE_UNLOCK) {
          channel.message({ t: Control.WORKSPACE_UNLOCK_RESULT, result: 'ok' });
          channel.message({ t: Control.WORKSPACE_ACCESS });
          publish(host);
        }
        if (label === 'control' && message.t === Control.SHELLS) {
          const shell = { id: 'default', name: host.rows[0]?.shell ?? 'bash' };
          channel.message({ t: Control.SHELL_SETTINGS, seq: message.seq, shells: [shell], current: shell });
        }
        if (label === CHANNEL.FILE_MANAGER) {
          const { r, t } = message;
          if (t === 'places') channel.message({ t: 'places', r, items: [] });
          if (t === 'resolve-terminal-path') channel.message({ t: 'resolved-terminal-path', r, path: '/projects/deskway', kind: 'folder', size: 0, dir: directory });
          if (t === 'list') channel.message({ t: 'listing', r, dir: directory, rows: files, count: files.length, roots: false });
        }
      });
    };
    if (label !== 'control') queueMicrotask(() => channel.open());
    return channel;
  }
}

const deps = {
  Peer, timers: { set: (fn, delay) => setTimeout(fn, delay), clear: (id) => clearTimeout(id) },
  pageHandle: () => 'fixture-page', randomId: () => 'fixture-session-' + ++nextSession,
  sign: async ({ page }) => ({ page }),
  socket: { isOpen: () => true, send(message) {
    const { device, session, type } = message;
    const host = hosts.find((entry) => entry.device.id === device);
    if (type === Signal.CHALLENGE) {
      queueMicrotask(() => {
        connections.onSignal({ session, type: Signal.ICE, ice: [], epoch: 0 });
        connections.onSignal({ session, type: Signal.NONCE, nonce: 'fixture' });
      });
    }
    if (type === Signal.OFFER) {
      const peer = peers.find((entry) => !entry.host);
      peer.host = host;
      const control = peer.channels.control;
      Object.assign(host, { peer, control, rev: 0, session });
      queueMicrotask(() => {
        control.open();
        control.message({ t: Control.HELLO, version: PROTOCOL_VERSION, caps: [CAPS.WORKSPACE, CAPS.SHELLS] });
        control.message({ t: Control.WORKSPACE_ACCESS });
        publish(host);
      });
    }
  } },
};

const query = new URLSearchParams(location.search);
const allHeld = query.has('held');
if (allHeld) for (const { rows } of hosts) for (const row of rows) Object.assign(row, { attached: true, closable: false });
await setLanguage(query.get('lang'));
browserAppearance();
state.me = { user: 'fixture' };
const update = () => setDevices(hosts.map(({ device }) => device));
update();
const { observeDevices } = await import('/js/state.js');
mountTerminals({ account: allHeld ? 'held-fixture' : 'fixture', observe: observeDevices, deps });
window.controllerShell = {
  events,
  online(id, online) {
    const host = hosts.find(({ device }) => device.id === id);
    host.device = { ...host.device, online };
    update();
    if (!online) connections.onSignal({ type: Signal.END, session: host.session, reason: 'offline' });
  },
  lock(id) {
    hosts.find(({ device }) => device.id === id).control.message({ t: Control.WORKSPACE_ACCESS, reason: 'locked', account: 'Builder' });
  },
};
