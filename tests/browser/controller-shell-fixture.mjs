import { Terminal } from '/vendor/xterm.mjs';
import { installAppFeel } from '/js/ui/app-feel.js';
import { deskReply, FakePeer, reportHealth, terminalListChange } from './connection-fakes.mjs';
import { InspectedDevice, inspectedDevices } from './inspected-devices.mjs';
import { CAPS, CHANNEL, Control, PROTOCOL_VERSION, Signal, TERMINAL_FRAME } from '/js/core/proto.js';
import { emptyLayout, reduceLayout } from '/js/ui/terminal/shell/layout.js';
import { terminalId } from '/js/models/terminal-ids.js';
import { encodeName } from '/js/models/file-listing.js';
import { connections } from '/js/session/connections.js';
import { browserAppearance } from '/js/core/appearance.js';
import { setLanguage } from '/js/core/i18n.js';
import { observeDevices, registerPage, restorePage, setDevices, state } from '/js/frames/app/state.js';
import { endControllerSession } from '/js/pages/login.js';
import { startComputers } from '/js/session/computers.js';
import { openWorkspace, ownPlace, openStartView } from '/js/frames/workspace/open.js';

const wire = ({ id, name, os = 'windows', online = true }) =>
  ({ id, host: id, name, os, form: 'computer', access: 'native', online, version: PROTOCOL_VERSION, caps: [CAPS.WORKSPACE, CAPS.DESK] });
// A phone the first computer reaches by USB and the account turned on: its desktop only, upright.
const phone = { id: 'pixel', host: 'first', name: 'Pixel 8', os: 'android', form: 'phone', access: 'adb', enabled: true, online: true,
  version: PROTOCOL_VERSION, caps: [CAPS.DESK, CAPS.CLIPBOARD], displays: [{ id: '0', x: 0, y: 0, w: 1080, h: 2400, primary: true }] };
const folder = { id: 'ws:home', name: 'Home', kind: 'workspace' };
const row = (id, title, shell, since, group = folder.id) => ({
  id, number: id, title, shell, since, group, workspace_group: folder.id, cwd: '/projects/deskway', name: '', attached: false, closable: true,
});
const parity = window.shellParity;
const hosts = parity ? [{ device: wire({ id: 'first', name: 'Workstation' }), rows: parity.rows.map((row) => ({ number: row.id, ...row })), groups: parity.groups }] : [
  { device: wire({ id: 'first', name: 'Workstation' }), rows: [row(1, 'Build', 'PowerShell', 40, 'deskway'), row(2, 'Run tests', 'PowerShell', 20, 'deskway')],
    groups: [{ id: 'deskway', name: 'Deskway', kind: 'custom', color: 'blue' }, folder] },
  { device: wire({ id: 'second', name: 'build-box', os: 'linux' }), rows: [row(1, 'Check logs', 'bash', 30)], groups: [folder] },
  { device: wire({ id: 'offline', name: 'Backup computer', online: false }), rows: [], groups: [] },
];
if (!parity) {
  hosts[0].rows[0].program = 'claude-code';
  hosts[0].rows[1].program = 'codex';
}
const events = [];
const terminalChannels = [];
const openingTimers = new Map();
let timerId = 0;
const keys = [];
let nextSession = 0;
const peers = [];
const encoder = new TextEncoder();
const directory = { path: [btoa('projects'), btoa('deskway')], stamp: 'directory' };
// The drives each computer reports, as the host names them: one nearly full, one without a label of its own.
const GB = 2 ** 30;
const drives = {
  windows: [{ kind: 'drive', path: [btoa('C:')], volume: { label: 'C:', name: 'System', system: 'NTFS', kind: 'local', free: 20 * GB, total: 476 * GB } },
    { kind: 'drive', path: [btoa('D:')], volume: { label: 'D:', system: 'exFAT', kind: 'removable', free: 30 * GB, total: 32 * GB } }],
  // Unix sends the root as zero path components (host/src/workspace/files/manager.rs).
  linux: [{ kind: 'drive', path: [], volume: { label: '/', system: 'ext4', kind: 'local', free: 182 * GB, total: 476 * GB } }],
};
const entry = (name, kind, size) => ({ entry: { name: btoa(name), kind, size, modified: 1796870000, mode: 0o644, owner: 'deploy' }, stamp: name,
  ...(kind === 'file' && { open_default: true }) });
const files = [entry('components', 'folder', 0), entry('hooks', 'folder', 0), entry('README.md', 'file', 13), entry('checkout-sheet.tsx', 'file', 8602), entry('payment-intent.ts', 'file', 1740)];

function publish(host, { epoch = 'fixture-host-run', omit, groups = host.groups, rows = host.rows } = {}) {
  const terminals = rows.filter(({ id }) => id !== omit).map((row) => ({ workspace_group: folder.id, ...row }));
  const holders = new Map(terminals.filter(({ attached }) => attached).map(({ id, name, closable }) => [id, name + ':' + closable]));
  const changed = host.published?.epoch !== epoch || host.holders?.size !== holders.size
    || [...holders].some(([id, holder]) => host.holders.get(id) !== holder);
  const next = host.nextList ?? 0;
  clearTimeout(host.listTimer);
  host.publishList = () => {
    if (host.delayLists) return;
    host.publishList = undefined;
    const snapshot = { epoch, groups, terminals };
    if (JSON.stringify(snapshot) !== JSON.stringify(host.published)) {
      const changes = terminalListChange(host.published, snapshot);
      host.control.message({ t: Control.TERMINAL_LIST, epoch, rev: ++host.rev, more: false, ...changes });
      host.published = structuredClone(snapshot);
      host.holders = holders;
    }
    host.nextList = performance.now() + 1000;
  };
  if (changed || performance.now() >= next) host.publishList();
  else host.listTimer = setTimeout(host.publishList, next - performance.now());
}

function release(host, channel) {
  const id = channel.terminalId;
  if (host.attachments.get(id) !== channel) return;
  host.attachments.delete(id);
  Object.assign(host.rows.find((row) => row.id === id) ?? {}, { attached: false, closable: true });
  publish(host);
}

function dropAttachments(host) {
  for (const row of host.rows) {
    if (host.attachments.has(row.id)) Object.assign(row, { attached: false, closable: true });
  }
  host.attachments.clear();
}

let failListing, failSearch, replacement, pageSize, holdManager = false, managerChannel, pendingOpen;
class Peer extends FakePeer {
  constructor(config) { super(config); peers.push(this); }
  createDataChannel(label) {
    const channel = super.createDataChannel(label);
    if (label === CHANNEL.TERMINAL) terminalChannels.push(channel);
    const original = channel.send.bind(channel);
    channel.send = (data) => {
      original(data);
      if (typeof data !== 'string') { if (label === CHANNEL.TERMINAL) keys.push(new TextDecoder().decode(data)); return; }
      const message = JSON.parse(data);
      const host = this.host;
      events.push([host.device.id, message]);
      queueMicrotask(() => {
        if (label === CHANNEL.TERMINAL && message.t === 'close') {
          release(host, channel);
          if (channel.readyState !== 'closed') channel.message({ t: 'released' });
          return;
        }
        if (channel.readyState === 'closed') return;
        const desk = label === 'control' && deskReply(message);
        if (desk) channel.message(desk);
        if (label === CHANNEL.TERMINAL && message.t === 'open') {
          if (query.get('example') === 'timeout') return;
          const id = message.id ?? Math.max(...host.rows.map((row) => row.id), 0) + 1;
          if (message.new) {
            const used = new Set(host.rows.map(({ number }) => number));
            let number = 1;
            while (used.has(number)) number++;
            host.rows.push({ ...row(id, 'New shell', host.device.os === 'linux' ? 'bash' : 'PowerShell', 100, message.group), number });
          }
          const opened = host.rows.find((row) => row.id === id);
          if (!opened || (opened.attached && (!message.take || host.attachments.has(id)))) {
            channel.message({ t: 'error', why: 'open' });
            return;
          }
          if (opened.attached && !message.force && performance.now() - host.typed.get(id) < 10_000) {
            channel.message({ t: 'error', why: 'typing', holder: opened.name });
            return;
          }
          host.typed.delete(id);
          host.attachments.set(id, channel);
          channel.terminalId = id;
          Object.assign(opened, { attached: true, name: 'This browser', closable: true });
          publish(host);
          const { number } = opened;
          if (query.get('example') === 'history') {
            const history = Array.from({ length: 1250 }, (_, line) =>
              String(line).padStart(4, '0') + ' ' + 'x'.repeat(73) + '\r\n').join('');
            const full = encoder.encode(history);
            const replay = message.replay_limit ? full.slice(-message.replay_limit) : full;
            channel.message({ t: 'opened', id, number, replay: replay.length,
              ...(replay.length < full.length ? { truncated: true, holder_rev: 3 } : {}) });
            for (let at = 0; at < replay.length; at += TERMINAL_FRAME) {
              channel.message(replay.slice(at, at + TERMINAL_FRAME).buffer);
            }
            return;
          }
          if (query.get('example') === 'deferred') {
            pendingOpen = () => channel.message({ t: 'opened', id, number });
            return;
          }
          channel.message({ t: 'opened', id, number });
          const title = opened?.title;
          const output = query.has('portrait') ? '  deskway workspace\r\n  /projects/deskway\r\n\r\n$ ' + title
            + '\r\nStarting workspace…\r\nReady.\r\n\r\n$ ' : '$ ' + title;
          const write = () => channel.message(encoder.encode(output + '\r\n').buffer);
          if (host.delayOutput) host.write = write;
          else write();
        }
        if (label === 'control' && message.t === Control.END_TERMINAL) {
          host.attachments.delete(message.id);
          host.rows = host.rows.filter(({ id }) => id !== message.id);
          const reply = () => channel.message({ t: Control.END_TERMINAL_RESULT, id: message.id, ok: true });
          if (window.controllerShell.listBeforeEndReply) {
            publish(host);
            setTimeout(reply, 0);
          } else {
            reply();
            publish(host);
          }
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
        if (label === 'control' && message.t === Control.TERMINAL_GROUP && message.op.kind === 'create') {
          const { name, color } = message.op;
          host.groups = [{ id: 'custom:' + message.seq, name, color, kind: 'custom' }, ...host.groups];
          channel.message({ t: Control.TERMINAL_GROUP_RESULT, seq: message.seq, ok: true });
          publish(host);
        }
        if (label === CHANNEL.INSPECT) {
          const text = JSON.stringify((host.inspected ??= new InspectedDevice(host.device)).answer(message.op)), half = text.length >> 1;
          channel.message({ t: 'answer', r: message.r, part: text.slice(0, half), more: true });
          channel.message({ t: 'answer', r: message.r, part: text.slice(half), more: false });
        }
        if (label === CHANNEL.FILE_MANAGER) {
          const { r, t } = message;
          if (t === 'image_cache') channel.message({ t: 'image_cache_dir', r, dir: directory, absolute: '/tmp/images' });
          if (t === 'job_start' && message.op.query === 'README') channel.message({ t: 'job_started', r, job: 10 });
          if (t === 'job_start' && ['copy', 'move'].includes(message.op.kind)) channel.message({ t: 'job_started', r, job: 11 });
          if (t === 'job_next' && message.job === 11) channel.message({ t: 'job_update', r, job: 11, state: 'done',
            counts: { items: 1, bytes: 13, checked: 1, failed: 0, skipped: 0 } });
          if (t === 'job_next' && failSearch) {
            failSearch = false;
            channel.message({ t: 'error', r, why: 'denied' });
            return;
          }
          if (t === 'job_next' && message.job === 10) channel.message({ t: 'job_update', r, job: message.job, state: 'done',
            counts: { items: 1, bytes: files[2].entry.size, checked: files.length, failed: 0, skipped: 0 }, hits: [{ dir: directory, row: replacement ? { ...files[2], stamp: 'replacement' } : files[2] }] });
          if (['open_default', 'open_folder', 'reveal_entry'].includes(t)) channel.message({ t: 'ok', r });
          if (t === 'resolve_dir') channel.message({ t: 'directory', r, dir: message.dir ?? directory,
            absolute: host.device.os === 'windows' ? 'C:\\projects\\deskway' : '/projects/deskway' });
          if (t === 'places') channel.message({ t: 'places', r, items: [{ kind: 'home', path: [btoa('projects')] },
            { kind: 'downloads', path: [btoa('projects'), btoa('Downloads')] }, ...drives[host.device.os] ?? []] });
          if (t === 'resolve-terminal-path') {
            if (window.controllerShell.pathFiles) {
              if (!controllerShell.pathFiles.includes(message.text)) return channel.message({ t: 'error', r, why: 'not_found' });
              const name = encodeName(message.text.split('/').at(-1));
              const row = { entry: { name, kind: 'file', size: 13 }, stamp: message.text, open_default: true };
              return channel.message({ t: 'resolved-terminal-path', r, path: message.text, kind: 'file', size: 13, dir: directory, row });
            }
            const installer = message.text.startsWith('C:/') && message.text.endsWith('.exe');
            const file = installer || message.text.endsWith('/sample image.png');
            channel.message({ t: 'resolved-terminal-path', r, path: message.text, kind: file ? 'file' : 'folder',
              size: file ? 13 : 0, dir: directory, row: installer ? { entry: entry(message.text.split('/').at(-1), 'file', 13).entry, stamp: 'installer' }
                : file ? { ...entry('sample image.png', 'file', 13), preview: 'image' } : undefined });
          }
          // The folder asked for is the one listed (with the same entries); none asked for is the start folder.
          if (t === 'list') {
            if (failListing) {
              failListing = false;
              channel.message({ t: 'error', r, why: 'denied' });
              return;
            }
            const split = pageSize;
            const rows = split ? message.cursor ? files.slice(split) : files.slice(0, split) : files;
            channel.message({ t: 'listing', r, cursor: split && !message.cursor ? 'next' : undefined, dir: message.path?.length ? { path: message.path, stamp: message.folders_only ? 'place' : 'directory' } : directory, rows, count: files.length, roots: false });
          }
        }
      });
    };
    if (label === CHANNEL.FILE_MANAGER && this.host?.device.id === 'first') {
      managerChannel = channel;
      if (holdManager) return channel;
    }
    if (label !== 'control') queueMicrotask(() => channel.open());
    return channel;
  }
}

const deps = {
  Peer, timers: {
    now: Date.now,
    set(fn, delay) {
      if (delay !== 15_000 || query.get('example') !== 'timeout') return setTimeout(fn, delay);
      const id = --timerId;
      openingTimers.set(id, fn);
      return id;
    },
    clear: (id) => id < 0 ? openingTimers.delete(id) : clearTimeout(id),
  },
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
      const full = query.get('example') === 'full' && device === 'first' && !host.session;
      dropAttachments(host);
      Object.assign(host, { peer, control, rev: 0, session, published: undefined });
      queueMicrotask(() => {
        if (full) {
          connections.onSignal({ session, type: Signal.BYE, reason: 'full' });
          return;
        }
        control.open();
        // A proxied device's host answers for its desk alone.
        const caps = host.device.form === 'computer' ? [...host.device.caps, CAPS.SHELLS, CAPS.INPUT, CAPS.CLIPBOARD, CAPS.FILES, CAPS.FILE_BROWSER] : [...host.device.caps, CAPS.INPUT];
        control.message({ t: Control.HELLO, version: PROTOCOL_VERSION, caps });
        control.message({ t: Control.WORKSPACE_ACCESS });
        publish(host);
      });
    }
  } },
};

const query = new URLSearchParams(location.search);
const allHeld = query.has('held');
let historyTerminal;
if (query.get('example') === 'history') {
  const open = Terminal.prototype.open;
  Terminal.prototype.open = function (parent) {
    open.call(this, parent);
    historyTerminal = this;
  };
}
if (query.has('portrait')) {
  Object.assign(hosts[0].rows[0], { status: { plugin: 'Claude Code', state: 'working' }, notice: { text: 'Running the build', at: Math.floor(Date.now() / 1000) - 30 } });
  Object.assign(hosts[0].rows[1], { status: { plugin: 'Codex', state: 'waiting' }, notice: { text: 'Confirm the test database', at: Math.floor(Date.now() / 1000) - 180 } });
  hosts.push({ device: wire({ id: 'empty', name: 'Empty computer', os: 'macos' }), rows: [], groups: [] });
  const old = wire({ id: 'old', name: 'Old computer', os: 'linux' });
  hosts.push({ device: { ...old, version: PROTOCOL_VERSION - 1, caps: [] }, rows: [], groups: [] });
  hosts[2].device.last_seen = Math.floor(Date.now() / 1000) - 3600;
}
// Beside it, one its computer found and nobody turned on.
if (query.get('example') === 'phone') hosts.push({ device: phone, rows: [], groups: [] }, { device: { ...phone, id: 'found', enabled: false, caps: [], displays: undefined }, rows: [], groups: [] });
if (query.get('example') === 'devices') hosts.splice(0, hosts.length, ...inspectedDevices.map((device) =>
  ({ device, rows: device.id === 'mac' ? [row(1, 'Build', 'zsh', 40)] : [], groups: device.form === 'computer' ? [folder] : [] })));
if (query.get('example') === 'switcher') {
  const { rows } = hosts[0];
  Object.assign(rows[0], { id: 21, number: 2 });
  Object.assign(rows[1], { id: 22, number: 1 });
  rows.push(
    { ...row(23, 'Deploy', 'PowerShell', 9), number: 12 },
    { ...row(24, 'Review', 'PowerShell', 8, 'deskway'), number: 4, program: 'codex' },
    { ...row(25, 'Monitor', 'PowerShell', 7), number: 6, program: 'claude-code' },
  );
  hosts[1].rows[0].id = 31;
}
if (allHeld) for (const { rows } of hosts) for (const row of rows) Object.assign(row, { attached: true, closable: false, name: 'Other window' });
for (const host of hosts) {
  host.attachments = new Map();
  host.typed = new Map();
}
await setLanguage(query.get('lang'));
browserAppearance();
installAppFeel();
const update = () => setDevices(hosts.filter(({ absent }) => !absent).map(({ device }) => device));
const example = query.get('example');
if (example === 'mac-images') hosts[0].device.os = 'macos';
if (!query.has('lateDevices')) update();
const account = parity ? 'shell-parity' : example ? `${example}-fixture` : query.has('portrait') ? 'portrait-fixture' : allHeld ? 'held-fixture' : 'fixture';
if (example === 'switcher' && !query.has('portrait') && !localStorage.getItem('deskway.terminals.' + account)) {
  localStorage.setItem('deskway.terminals.' + account, JSON.stringify({ workspace: { version: 1, epoch: null, layout: emptyLayout() } }));
}
if (example === 'restored') {
  const host = hosts[0];
  for (let id = 3; id <= 10; id++) host.rows.push(row(id, `Shell ${id}`, 'PowerShell', id, 'deskway'));
  const layout = host.rows.reduce((layout, { id }) => reduceLayout(layout, { type: 'open',
    id: terminalId(host.device.id, 'fixture-host-run', id) }), emptyLayout());
  layout.selected = layout.tabs[0].id;
  localStorage.setItem('deskway.terminals.' + account, JSON.stringify({ workspace: { version: 1, epoch: null, layout } }));
}
if (parity) {
  const id = (value) => terminalId('first', 'fixture-host-run', value);
  localStorage.setItem('deskway.terminals.' + account, JSON.stringify({ place: { tool: 'terminal', computer: 'first', all: { terminal: false }, at: {} }, workspace: {
    version: 1, epoch: null, prefs: { groupsExpanded: true },
    layout: { tabs: parity.rows.map((row) => ({ id: id(row.id), focus: id(row.id), tree: id(row.id) })),
      selected: id(parity.rows[0].id), waiting: [] },
  } }));
}
const navigating = location.pathname === '/controller-windows.html';
const { ownComputer } = await import('/js/frames/app/windows.js');
state.me = { user: account };
startComputers({ account, observeDevices, deps });
if (navigating) {
  const { refreshComputerStatuses } = await import('/js/pages/common.js');
  const { pageComputers } = await import('/js/session/computers.js');
  pageComputers.onChange(refreshComputerStatuses);
  const { renderDetail } = await import('/js/pages/detail.js');
  const { renderList } = await import('/js/pages/list.js');
  registerPage('list', renderList);
  registerPage('detail', renderDetail);
}
// As main.js does: Back and Forward restore the page, the workspace included.
addEventListener('popstate', restorePage);
addEventListener('pagehide', endControllerSession);
const { startOwnLaunch, finishOwnLaunch } = await import('/js/core/own-launch.js');
if (ownComputer) startOwnLaunch(Promise.resolve());
if (navigating) await openStartView();
else await openWorkspace(ownPlace());
if (query.has('lateDevices')) update();
if (ownComputer) finishOwnLaunch();
if (navigating) addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
window.controllerShell = {
  failSearch() { failSearch = true; },
  failListing() { failListing = true; },
  replaceHit() { replacement = true; },
  set pageSize(size) { pageSize = size; },
  events, keys,
  holdManager() { holdManager = true; managerChannel?.close(); },
  resumeManager() { holdManager = false; managerChannel.open(); },
  scrollToTop() { historyTerminal.scrollToTop(); },
  get historySelected() { return historyTerminal.hasSelection(); },
  get topLine() {
    const buffer = historyTerminal.buffer.active;
    return buffer.getLine(buffer.viewportY).translateToString(true);
  },
  get terminalChannels() { return terminalChannels.length; },
  get pendingOpen() { return pendingOpen; },
  expireOpening() {
    const next = openingTimers.entries().next().value;
    if (!next) return false;
    const [id, expire] = next;
    openingTimers.delete(id);
    expire();
    return true;
  },
  theme: (theme) => browserAppearance().set(theme), get admissions() { return nextSession; },
  list(id, { rows, ...options } = {}) {
    const host = hosts.find(({ device }) => device.id === id);
    if (options.groups) host.groups = options.groups;
    if (rows) host.rows = rows.map((row) => {
      const previous = host.rows.find(({ id }) => id === row.id);
      const holder = host.attachments.has(row.id) ? { attached: true, name: previous.name, closable: true } : {};
      return { ...previous, ...row, ...holder };
    });
    publish(host, options);
  },
  delayLists(id, delay) {
    const host = hosts.find(({ device }) => device.id === id);
    host.delayLists = delay;
    if (!delay) { clearTimeout(host.listTimer); host.publishList?.(); }
  },
  delayOutput(id, delay) {
    const host = hosts.find(({ device }) => device.id === id);
    host.delayOutput = delay;
    if (!delay) { host.write?.(); host.write = undefined; }
  },
  get attached() { return [...hosts[0].attachments.keys()]; },
  say(id, message) { hosts.find(({ device }) => device.id === id).control.message(message); },
  closeChannel(id, label) { hosts.find(({ device }) => device.id === id).peer.channels[label].close(); },
  sendOffer(id, paths) {
    hosts.find(({ device }) => device.id === id).control.message({ t: Control.TERMINAL_SEND_OFFER, id: 1, paths });
  },
  output(id, text) {
    hosts.find(({ device }) => device.id === id).peer.channels.terminal.message(encoder.encode(text).buffer);
  },
  present(id, present) {
    hosts.find(({ device }) => device.id === id).absent = !present;
    update();
  },
  online(id, online) {
    const host = hosts.find(({ device }) => device.id === id);
    host.device = { ...host.device, online };
    update();
    if (!online) connections.onSignal({ type: Signal.BYE, session: host.session, reason: 'offline' });
  },
  take(id, number, typing = false) {
    const host = hosts.find(({ device }) => device.id === id);
    const old = host.attachments.get(number);
    host.attachments.delete(number);
    if (typing) host.typed.set(number, performance.now());
    else host.typed.delete(number);
    Object.assign(host.rows.find((row) => row.id === number), { name: 'Other window', attached: true, closable: false });
    publish(host);
    old?.message({ t: 'detached', reason: 'taken' });
  },
  lock(id, account = 'Builder') {
    this.workspaceAccess(id, 'locked', account ?? undefined);
  },
  workspaceAccess(id, reason, account) {
    const host = hosts.find(({ device }) => device.id === id);
    dropAttachments(host);
    host.published = undefined;
    host.control.message({ t: Control.WORKSPACE_ACCESS, reason, account });
    if (!reason) publish(host);
  },
  // The link reports a chosen path and its round trip, as a browser's statistics do: `route` is direct or relay.
  health(id, options) {
    const { peer } = hosts.find(({ device }) => device.id === id);
    reportHealth(peer, options);
  },
};
