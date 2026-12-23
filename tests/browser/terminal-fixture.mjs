import { installAppFeel } from '/js/ui/app-feel.js';
import { setLanguage } from '/js/core/i18n.js';
import { CAPS, Control, PROTOCOL_VERSION } from '/js/core/proto.js';
import { Connection } from '/js/session/connection.js';
import { pageComputers, startComputers } from '/js/session/computers.js';
import { observeDevices } from '/js/frames/app/state.js';
import { Clipboard } from '/js/tools/desktop/clipboard.js';
import { Desktop } from '/js/tools/desktop/desktop.js';
import { FileManager } from '/js/session/file-manager.js';
import { FileTransfers } from '/js/session/file-transfers.js';
import { fileTransferView } from '/js/ui/transfer-list.js';
import { transferCenter } from '/js/ui/transfer-center.js';
import { FilesView } from '/js/tools/files/files-view.js';
import { Pointer } from '/js/tools/desktop/pointer.js';
import { MousePad } from '/js/tools/desktop/mouse-pad.js';
import { Transfers } from '/js/ui/input/transfer.js';
import { Video } from '/js/tools/desktop/video.js';
import { ScreenMarks } from '/js/tools/desktop/marks.js';
import { WorkspaceChannel } from '/js/session/workspace-channel.js';
import { liveDesktop, registerPage, state } from '/js/frames/app/state.js';
import { Keyboard } from '/js/ui/input/keyboard.js';
import { OnscreenKeyboard } from '/js/ui/input/onscreen-keyboard.js';
import { TerminalOffers } from '/js/tools/files/terminal-offers.js';
import { noteCard } from '/js/ui/progress.js';
import { FixtureTerminal } from './touch-terminal-double.mjs';
import { socket } from '/js/core/net.js';
import { renderList } from '/js/pages/list.js';
import { renderDetail } from '/js/pages/detail.js';
import { deskReply, terminalListChange } from './connection-fakes.mjs';

const params = new URLSearchParams(location.search);
await setLanguage(params.get('lang') ?? 'en');
installAppFeel();
const root = document.querySelector('.session');
const stage = root.querySelector('.stage');
const stack = root.querySelector('.stack');
const panels = root.querySelector('.panels');
const caps = new Set([CAPS.WORKSPACE]);
const device = { id: 'fixture', os: params.get('os') ?? 'windows', caps: [...caps], terminals: [{ id: 1, number: 1, attached: true, name: 'Fixture' }] };
const homeGroup = { id: 'ws:home', name: 'Home', kind: 'workspace' };
const homeRows = (terminals) => terminals.map((row) => ({
  since: 1, attached: false, name: '', number: row.id, ...row, group: homeGroup.id, workspace_group: homeGroup.id,
}));
const sent = [];
const sizes = [];
const control = [];
const frames = [];
const decoder = new TextDecoder();
const encoder = new TextEncoder();
const attach = params.has('attach');
// The page around the parts and the transport are test doubles. Terminal output and input run through the product's
// emulator and keyboard, with the same elements and styles as the workspace.
const s = {
  root, stage, stack, device, connected: true, currentView: 'terminal',
  link: { deskState: 'closed', get ready() { return s.connected && s.control?.allowed; } },
  get caps() { return this.control.caps; },
  get blocked() { return this.currentView === 'terminal' ? !terminal.canType : this.content.blocked; },
  get ready() { return this.connected && !this.blocked; },
  hasCap(cap) { return !!this.caps?.has(cap); },
  send: (message) => { control.push(message); return true; },
  toolbar: {
    addPanel() {}, refreshPanel() {}, setRemoteAvailable() {}, closePanel() {}, togglePanel() {}, drawDisplays() {},
  },
  updateRemoteControls() {
    const available = this.currentView === 'files' ? false : this.currentView === 'terminal' ? !s.ended
      : this.content.controlsReady && this.hasCap(CAPS.INPUT);
    this.osk.setAvailable(available);
    this.mousePad?.setAvailable(this.currentView === 'desktop' && available);
    this.osk.keypad?.toggleAttribute('inert', this.blocked);
    this.osk.refreshActions();
    this.osk.compose.setSending(this.currentView === 'terminal' && !!terminal.stream?.slowInput);
    this.content.updateControls?.(available);
    this.layout();
  },
  note(text, ms = 3000, { passive = false } = {}) {
    const el = noteCard(passive ? 'passive' : '', text);
    stack.append(el);
    setTimeout(() => el.remove(), ms);
    return el;
  },
  layout() { this.osk.layout(); this.content.layout?.(); },
  onWorkspace(event, value) {
    if (event === 'list') terminal.attachment.update();
    if (event === Control.TERMINAL_SEND_OFFER) data.offers.terminalSendOffer(value);
  },
  connection: { pc: {}, state: 'active', on() {}, end() {},
    channels: { input: { readyState: 'open', send: (text) => control.push(JSON.parse(text)) } } },
  releaseAll() { this.osk.release(); this.keyboard.release(); },
};
const connectWorkspace = () => new WorkspaceChannel(s.connection, { notify: (event, value) => s.onWorkspace(event, value) });
s.control = Object.assign(connectWorkspace(), { caps, access: {} });
s.osk = new OnscreenKeyboard({ stage, stack, root: () => root, deviceId: device.id, mac: () => device.os === 'macos',
  keyboard: () => s.keyboard, content: () => s.content, blocked: () => s.blocked, ready: () => !s.blocked,
  layout: () => s.layout(), note: (text) => s.note(text), transfers: () => data.transfers });
const terminal = new FixtureTerminal(s, null);
const createTerminalChannel = (readyState = attach ? 'connecting' : 'open') => ({
  readyState,
  send(data) {
    if (typeof data !== 'string') {
      sent.push(decoder.decode(data));
      if (!window.fixture.holdAcks) queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ t: 'ack', bytes: data.byteLength }) }));
      return;
    }
    const frame = JSON.parse(data);
    frames.push(frame);
    if (frame.t === 'open' || frame.t === 'resize') sizes.push([frame.rows, frame.cols]);
  },
  close() { this.readyState = 'closed'; this.onclose?.(); },
});
const receive = (data) => terminal.stream.channel.onmessage({ data: data instanceof ArrayBuffer ? data
  : typeof data === 'string' ? encoder.encode(data).buffer : JSON.stringify(data) });
// What the terminal's keyboard, images and paths reach beside the stream.
const data = {
  files: { show() {} },
  keyboardInput: terminal, get keyboardSurface() { return terminal.el; }, get searchFocused() { return terminal.searchFocused; },
  layout() { terminal.fit(); },
  get offers() {
    return this.terminalOffers ??= new TerminalOffers({ blocked: () => false, files: () => this.files, visible: () => s.currentView === 'files',
      openFiles: (path, options) => { show('files'); return this.files.open(path, options); }, device, stack, note: (message) => s.note(message),
      numberFor: () => terminal.attachment.number });
  },
};
if (!attach) s.control.snapshot = { rev: 0, groups: [homeGroup], terminals: homeRows(device.terminals) };
s.content = data;
s.workspace = data;
if (!attach) s.osk.showManually(false);
s.keyboard = new Keyboard({ stage, stack, sink: terminal.keyboardSink(), textInput: s.osk.textInput, hardware: () => s.osk.noteHardwareKeyboard(),
  blocked: () => s.blocked, releaseAll: () => s.releaseAll(), full: () => false });
s.keyboard.bind();
terminal.bind();
for (const [target, type] of [[window, 'resize'], [visualViewport, 'resize'], [visualViewport, 'scroll']]) target.addEventListener(type, () => s.layout());
window.addEventListener('blur', () => s.releaseAll());
document.addEventListener('visibilitychange', () => { s.releaseAll(); s.keyboard.needSync(); });
s.connection.pc.createDataChannel = () => createTerminalChannel();
terminal.resume();
if (attach) root.dataset.laidOut = '';
terminal.loading ??= terminal.load();
await terminal.loading;
await document.fonts.ready;
terminal.fit();
stage.focus();
if (!attach) receive({ t: 'opened', id: 1, number: 1 });

function show(view) {
  if (view !== s.currentView) {
    if (s.currentView === 'terminal') terminal.closeTerminalTools();
    s.osk.setAvailable(false);
    s.osk.resetActions();
  }
  s.currentView = root.dataset.view = view;
  s.link.deskState = view === 'desktop' ? 'open' : 'closed';
  s.content = view === 'desktop' ? s.desktop : data;
  s.keyboard.sink = view === 'desktop' ? s.desktop.keyboardSink() : terminal.keyboardSink();
  if (s.desktopStage) s.desktopStage.hidden = view !== 'desktop';
  terminal.el.hidden = view !== 'terminal';
  stage.hidden = view === 'files';
  data.files.show(view === 'files');
  s.updateRemoteControls();
}

// Tests publish lists as snapshots unless they supply the wire fields for a revision.
const hostText = (message, { snapshot, offset = 0 }) => {
  if (message.t !== Control.TERMINAL_LIST) return JSON.stringify(message);
  const { t, epoch = 'fixture', rev, more, groups, removed, order } = message;
  const workspace = groups?.find(({ kind }) => kind === 'workspace')?.id ?? homeGroup.id;
  const terminals = message.terminals.map((row) => ({ workspace_group: workspace, number: row.id, ...row }));
  const changes = more || removed || order ? { terminals, groups, removed, order }
    : terminalListChange(snapshot, { epoch, terminals, groups });
  return JSON.stringify({ t, epoch, rev: rev + offset, more, ...changes });
};

window.fixture = {
  showDevices(devices) {
    const canvas = Object.assign(document.createElement('canvas'), { width: 480, height: 300 });
    const context = canvas.getContext('2d');
    const sky = context.createLinearGradient(0, 0, 480, 300);
    sky.addColorStop(0, '#264470');
    sky.addColorStop(1, '#81a3ba');
    context.fillStyle = sky;
    context.fillRect(0, 0, 480, 300);
    context.fillStyle = '#f2f6fb';
    context.fillRect(110, 65, 260, 170);
    context.fillStyle = '#afbfd0';
    for (let y = 95; y < 210; y += 23) context.fillRect(132, y, 150 - y / 3, 5);
    const thumb = canvas.toDataURL();
    Object.assign(state, {
      me: { display: 'Fixture account', user: 'fixture-user' },
      devices, devicesLoaded: true, thumbs: Object.fromEntries(devices.map(({ id }) => [id, thumb])),
    });
    renderList();
  },
  connectPathSuggestions(os, { pages, names, hold = false } = {}) {
    const path = os === 'windows' ? 'C:\\' : '/projects/';
    const dir = { path: [btoa(path)], stamp: 'fixture' };
    const folders = names ?? ['Build', 'Bundles', 'Draft archive'];
    const channel = Object.assign(new EventTarget(), {
      readyState: 'open',
      send(text) {
        const message = JSON.parse(text);
        fixture.pathRequests.push(message);
        const directory = { t: 'directory', dir };
        if (message.t === 'resolve_dir') {
          if (message.text === path + 'old/') fixture.stalePath = () => reply(message.r, directory);
          else respond(message.r, directory);
          return;
        }
        const page = Number(message.cursor ?? 0);
        const names = (pages?.[page] ?? folders).filter((name) => message.hidden || !name.startsWith('.'));
        const rows = [...names.map((name) => ({ name: btoa(String.fromCharCode(...encoder.encode(name))), kind: 'folder', size: 0 })),
          { name: btoa('Build.txt'), kind: 'file', size: 22 }].map((entry) => ({ entry, stamp: 'file' }));
        const cursor = pages && page + 1 < pages.length ? String(page + 1) : undefined;
        respond(message.r, { t: 'listing', dir, rows, count: rows.length, roots: false, cursor });
      },
      close() { this.readyState = 'closed'; this.dispatchEvent(new Event('close')); },
    });
    const reply = (r, message) => channel.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({ r, ...message }),
    }));
    const respond = (id, message) => {
      const send = () => reply(id, message);
      if (hold) this.pathReplies.push(send);
      else queueMicrotask(send);
    };
    this.pathRequests = [];
    this.pathReplies = [];
    this.stalePath = null;
    this.pathManager = new FileManager(channel, () => {});
    return this.pathManager;
  },
  openPathSuggestions(os, options) {
    const manager = this.connectPathSuggestions(os, options);
    this.pathView = { manager, device: { os } };
    this.openedPath = null;
    FilesView.prototype.pathDialog.call(this.pathView, (keys) => { this.openedPath = keys; });
  },
  reconnectPathSuggestions(options) {
    this.pathManager.channel.close();
    this.pathView.manager = this.connectPathSuggestions(this.pathView.device.os, options);
  },
  terminalFiles() {
    const events = this.fileEvents = [];
    const dir = { path: ['fixture'], stamp: 'dir' };
    const row = { entry: { name: 'sample.png', kind: 'file', size: 12 }, stamp: 'file', preview: 'image' };
    data.files.manager = { ready: true, request: async (type, { id, text }) => {
      events.push(['resolve', type, id, text]);
      const location = text === 'C:\\fixture\\sample.png' ? { ...dir, path: ['C:', 'fixture'] } : dir;
      return { dir: location, row: text === '.' ? undefined : row };
    } };
    data.files.download = (entry, path, stamp, { shareImage } = {}) => events.push(['download', entry.name, path, stamp, shareImage]);
    data.files.openFile = row => events.push(['preview', row.entry.name]);
    data.files.browseLocal = async () => false;
    data.files.open = async (path, { reveal }) => events.push(['open', path, reveal?.entry]);
  },
  selectOutput(text) {
    terminal.emulator.select(0, 0, text.length);
    terminal.screen.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
  },
  controlOpenDeadlines() {
    const timers = new Map();
    const set = window.setTimeout.bind(window);
    const clear = window.clearTimeout.bind(window);
    let next = 0;
    window.setTimeout = (fn, delay, ...args) => {
      if (delay !== 15_000) return set(fn, delay, ...args);
      const id = --next;
      timers.set(id, () => fn(...args));
      return id;
    };
    window.clearTimeout = (id) => id < 0 ? timers.delete(id) : clear(id);
    this.expireOpenDeadline = () => {
      const [entry] = timers;
      if (!entry) return false;
      const [id, expire] = entry;
      timers.delete(id);
      expire();
      return true;
    };
  },
  launchFromDetail(terminals, workspaceAccess, view = 'terminal', { displays, fileReply, terminalConnecting = false, desktop = true, name = 'Fixture' } = {}) {
    const live = { ...device, name, online: true, terminals, workspace_access: workspaceAccess, displays,
      caps: desktop ? [CAPS.DESK, CAPS.INPUT, CAPS.CLIPBOARD, CAPS.FILES, CAPS.WORKSPACE] : [CAPS.WORKSPACE] };
    state.me = { display: "Fixture account", user: "fixture-user" };
    state.devices = [live];
    state.devicesLoaded = true;
    state.deviceId = live.id;
    socket.ws = { readyState: WebSocket.OPEN, send() {} };
    const outgoing = [];
    const terminalInput = [];
    const channels = new Map();
    const initialList = this.launchInitialList = { t: Control.TERMINAL_LIST, epoch: 'fixture', rev: 1, more: false,
      groups: terminals.length ? [homeGroup] : [], terminals: homeRows(terminals), order: terminals.map(({ id }) => id) };
    class FixtureChannel extends EventTarget {
      readyState = 'open';
      bufferedAmount = 0;
      send(data) {
        if (typeof data !== 'string') {
          terminalInput.push([...data]);
          return;
        }
        const message = JSON.parse(data);
        outgoing.push({ channel: this.label, message });
        const desk = this.label === 'control' && deskReply(message);
        if (desk) queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(desk) })));
        if (this.label !== 'file-manager' || !fileReply) return;
        const reply = fileReply(message);
        if (reply) queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify({ r: message.r, ...reply }),
        })));
      }
      close() {
        this.readyState = 'closed';
        this.onclose?.();
        this.dispatchEvent(new Event('close'));
      }
    }
    const pc = { close() {}, createDataChannel(label) {
      const ch = new FixtureChannel();
      ch.label = label;
      if (label === 'file-manager' && fileReply || label === 'terminal' && terminalConnecting) ch.readyState = 'connecting';
      channels.set(label, ch);
      return ch;
    } };
    const original = Connection.prototype.start;
    Connection.prototype.start = async function () {
      const input = pc.createDataChannel('control');
      this.pc = pc;
      this.channels = { input, move: pc.createDataChannel('move'), file: pc.createDataChannel('file') };
      this.emit('channels', this.channels);
      queueMicrotask(() => {
        this.setState('active');
        const send = (message) => input.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
        send({ t: Control.HELLO, version: PROTOCOL_VERSION, caps: live.caps });
        send({ t: Control.WORKSPACE_ACCESS, reason: workspaceAccess, account: workspaceAccess === 'locked' ? 'Local User' : undefined });
        if (!workspaceAccess) send(initialList);
      });
    };
    try {
      startComputers({ account: state.me.user, observeDevices });
      registerPage('detail', renderDetail);
      state.view = 'detail';
      renderDetail();
      this.detailTarget = view === 'desktop' ? '.preview.clickable, .display-tile' : `.computer-actions button:nth-child(${view === 'files' ? 2 : 1})`;
    } finally {
      Connection.prototype.start = original;
    }
    this.launchFrames = outgoing;
    this.launchInput = terminalInput;
    this.launchChannels = channels;
  },
  preparePanel({ view = 'terminal', saved = true, twoDisplays = true, extra = 0, desktop = true, name } = {}) {
    const drive = btoa('C:');
    const home = [drive, btoa('Users'), btoa('Fixture')];
    const paths = this.panelPaths = {
      home, cwd: [...home, btoa('Projects'), btoa('deskway')],
      saved: [...home, btoa('A long folder for saved project documents'),
        btoa('An even longer folder for annual archives'), btoa('Reports 2026')],
      download: [...home, btoa('Downloads')], typed: [...home, btoa('Typed')],
    };
    if (saved) localStorage.setItem('deskway.files.dir.' + device.id, JSON.stringify(paths.saved));
    else localStorage.removeItem('deskway.files.dir.' + device.id);
    const primary = { id: 'primary', x: 0, y: 0, w: 1920, h: 1080, primary: true };
    const secondary = { id: 'secondary', x: 1920, y: 0, w: 2560, h: 1440, primary: false };
    const displays = this.panelDisplays = twoDisplays ? [secondary, primary] : [primary];
    for (let i = 0; i < extra; i++) displays.push({ ...secondary, id: 'screen-' + i, x: 4480 + i * 2560 });
    const terminals = [{ id: 1, name: 'PowerShell', attached: false }, { id: 2, name: 'Build', attached: false }];
    for (let i = 0; i < extra; i++) terminals.push({ id: i + 3, name: 'Project shell ' + (i + 3), attached: false });
    const dir = (path) => ({ path, stamp: 'fixture' });
    const fileReply = (message) => {
      switch (message.t) {
        case 'places': return { t: 'places', items: [
          { kind: 'home', path: home },
          { kind: 'desktop', path: [...home, btoa('Desktop')] },
          { kind: 'downloads', path: paths.download },
          { kind: 'documents', path: [...home, btoa('Documents')] },
          { kind: 'drive', path: [drive], volume: { label: 'C:', free: 268435456000, total: 536870912000 } },
          ...Array.from({ length: extra }, (_, i) => ({ kind: 'drive', path: [btoa(String.fromCharCode(68 + i) + ':')],
            volume: { label: 'Workspace ' + (i + 1), free: 268435456000, total: 536870912000 } })),
        ] };
        case 'resolve-terminal-path': return { t: 'resolved-terminal-path', kind: 'folder', size: 0,
          path: 'C:\\Users\\Fixture\\Projects\\deskway', dir: dir(paths.cwd) };
        case 'resolve_dir': return { t: 'directory', dir: dir(paths.typed) };
        case 'list': return { t: 'listing', dir: dir(message.path ?? home), rows: [], count: 0, roots: false };
      }
    };
    this.launchFromDetail(terminals, undefined, view, { displays, fileReply, desktop, name });
  },
  // The remote desktop the workspace shows, once the press has opened it.
  get launchSession() { return liveDesktop(); },
  get launchLink() { return pageComputers.link(device.id); },
  openPanelFileManager() {
    const channel = this.launchChannels.get('file-manager');
    channel.readyState = 'open';
    channel.dispatchEvent(new Event('open'));
  },
  launchMessage(message) {
    const link = pageComputers.link(device.id), { channel } = link;
    link.receive(hostText(message, { snapshot: channel.snapshot, offset: 1 }));
    if (message.t === Control.WORKSPACE_ACCESS && channel.allowed && !channel.snapshot) {
      link.receive(JSON.stringify(this.launchInitialList));
    }
  },
  launchTerminalMessage(message) {
    this.launchChannels.get('terminal').onmessage({ data: JSON.stringify(message) });
  },
  launchTerminalOutput(text) {
    this.launchChannels.get('terminal').onmessage({ data: encoder.encode(text).buffer });
  },
  get term() { return terminal.emulator; },
  sent, sizes, frames, receive,
  get revealed() { return terminal.revealed; },
  openChannel() {
    const { channel } = terminal.stream;
    channel.readyState = 'open';
    channel.onopen();
  },
  returnTo(id) {
    s.connection.pc.createDataChannel = () => createTerminalChannel('open');
    terminal.select(id);
    terminal.resume();
  },
  switchTerminal(id) {
    s.connection.pc.createDataChannel = () => createTerminalChannel('open');
    terminal.select(id);
    receive({ t: 'released' });
    terminal.stream.channel.onmessage({ data: JSON.stringify({ t: 'opened', id, number: id }) });
  },
  hello(browserGzip, hostGzip) {
    const negotiated = new WorkspaceChannel(s.connection);
    const decoder = window.DecompressionStream;
    if (!browserGzip) window.DecompressionStream = undefined;
    try { negotiated.hello(); }
    finally { window.DecompressionStream = decoder; }
    negotiated.dispatch({ t: Control.HELLO, version: PROTOCOL_VERSION,
      caps: [CAPS.WORKSPACE, ...(hostGzip ? [CAPS.REPLAY_GZIP] : [])] });
    s.control.replayGzip = negotiated.replayGzip;
  },
  openKeyboard: () => s.osk.toggle(true),
  openSearch: () => terminal.openSearch(),
  get searchDecorations() { return terminal.search?.options.decorations; },
  get canSearch() { return !!terminal.canSearch; },
  loseTerminal() { terminal.stream.channel.close(); },
  prepareImages() {
    const batches = [];
    this.imageBatches = batches;
    data.files.manager = { ready: true, request: async (type) => {
      if (type !== 'image_cache') throw new Error('Unexpected image request: ' + type);
      return { dir: { path: ['fixture-cache'], stamp: 'cache' }, absolute: 'C:\\Profile Name\\Cache\\images' };
    } };
    const transfers = data.transfers = fileTransferView(stack, {
      connected: () => true, update: () => s.updateRemoteControls(), uploaded: () => {},
    });
    const channel = Object.assign(new EventTarget(), { readyState: 'connecting', send() {} });
    transfers.attach(channel);
    transfers.uploadTree = (items, batch) => {
      batches.push({ names: items.map((item) => item.file.name), items });
      FileTransfers.prototype.uploadTree.call(transfers, items, batch);
    };
    channel.readyState = 'open';
    channel.dispatchEvent(new Event('open'));
  },
  imageTransfer: () => data.transfers,
  finishImage(problem) { data.transfers.end(data.transfers.current, problem); },
  prepareClipboard(share = true) {
    for (const cap of [CAPS.DESK, CAPS.INPUT, CAPS.CLIPBOARD, CAPS.FILES]) caps.add(cap);
    const clipboard = new Clipboard(s);
    clipboard.tapOnly = true;
    clipboard.share = share;
    Object.defineProperties(document, {
      hidden: { get: () => document.visibilityState === 'hidden' },
      visibilityState: { get: () => this.visibilityState ?? 'visible' },
    });
    this.clipboard = clipboard;
    return clipboard;
  },
  visibility(state) {
    this.visibilityState = state;
    document.dispatchEvent(new Event('visibilitychange'));
  },
  imageEvent(type, names, text, selector) {
    const transfer = new DataTransfer();
    for (const [name, mime] of names) transfer.items.add(new File(['image'], name, { type: mime }));
    if (text) transfer.setData('text/plain', text);
    const event = type === 'paste'
      ? new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
      : new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true });
    const target = selector ? document.querySelector(selector) : type === 'paste' ? document.activeElement : terminal.screen;
    target.dispatchEvent(event);
  },
  showDesktop() {
    if (s.desktop) { show('desktop'); return; }
    s.desktopStage = document.createElement('div');
    s.desktopStage.className = 'desktop-surface';
    s.video = new Video(s);
    s.marks = new ScreenMarks(s);
    s.desktopStage.append(s.video.el);
    stage.prepend(s.desktopStage);
    s.desktop = Object.assign(Object.create(Desktop.prototype), { s });
    s.mousePad = new MousePad(s);
    s.pointer = new Pointer(s);
    s.pointer.syncCaps();
    s.touch = { reset() {} };
    s.video.el.requestVideoFrameCallback = (callback) => { this.presentDesktopFrame = callback; };
    for (const cap of [CAPS.DESK, CAPS.INPUT, CAPS.CLIPBOARD, CAPS.FILES]) s.caps.add(cap);
    show('desktop');
    s.layout();
  },
  limitDesktopControl(maxMessageSize) {
    s.connection.pc.sctp = { maxMessageSize };
    const send = s.send.bind(s);
    s.send = (message) => {
      if (new TextEncoder().encode(JSON.stringify(message)).length > maxMessageSize) throw new TypeError('Message exceeds channel limit');
      return send(message);
    };
  },
  prepareDesktopImages() {
    s.clip = this.prepareClipboard(false);
    s.transferCenter = transferCenter();
    s.transferCenter.relabel('fixture');
    document.body.append(s.transferCenter.trigger);
    s.transfer = new Transfers(s);
    this.clipboardFiles = [];
    this.clipboardBytes = 0;
    this.desktopChannel = { readyState: 'connecting', bufferedAmount: 0, send: (data) => {
      if (typeof data === 'string') this.clipboardFiles.push(JSON.parse(data));
      else this.clipboardBytes += data.byteLength;
    } };
    s.desktop.useChannels({ move: {}, file: this.desktopChannel });
    this.desktopMessage({ t: Control.CLIP_SHARE, on: true });
    this.desktopFileOpen(true);
  },
  desktopFileOpen(open) {
    const channel = this.desktopChannel;
    channel.readyState = open ? 'open' : 'closed';
    if (open) channel.onopen();
    else channel.onclose();
  },
  desktopMessage(message) { s.desktop.message(message); },
  desktopFileMessage(message) { this.desktopChannel.onmessage({ data: JSON.stringify(message) }); },
  sendDesktopFile(file) { return s.transfer.send([file]); },
  toggleInputPanel(name) { (name === 'keyboard' ? s.osk : s.mousePad).button.click(); },
  showFiles(id = 'fixture') {
    device.id = id;
    const files = new FilesView({ device, connected: () => s.connected, hasCap: (cap) => s.hasCap(cap), transfers: { ready: true } });
    const dir = { path: [btoa('Workspace')], stamp: 'directory' };
    const archive = { entry: { name: btoa('archive.zip'), kind: 'file', size: 1 }, stamp: 'archive' };
    this.fileRequests = [];
    files.manager = { ready: true, request: async (type, args) => {
      this.fileRequests.push({ type, args });
      switch (type) {
        case 'places': return { items: [] };
        case 'list':
          if (args.path?.[0] === btoa('Gone')) throw Object.assign(new Error('Folder is gone'), { why: 'not_found' });
          return { dir: args.path ? { ...dir, path: args.path } : dir,
          rows: args.folders_only ? [] : [archive], count: 1 };
        case 'mkdir': return { dir: { path: [...args.dir.path, btoa(args.name)], stamp: 'new' } };
        case 'archive_info': return { revision: 1, items: 1, bytes: 1 };
        default: throw new Error('Unexpected file request: ' + type);
      }
    } };
    files.loadPlaces();
    data.files = files;
    root.append(files.el);
    show('files');
  },
  control,
  hostMessage(message) { s.control.receive(hostText(message, s.control)); },
  get ended() { return !!s.ended; },
  show,
  exit: () => receive({ t: 'exit', code: 0 }),
  afterWrite(callback) {
    const emulator = terminal.emulator, write = emulator.write;
    emulator.write = (bytes, done) => {
      emulator.write = write;
      write.call(emulator, bytes, () => { done(); callback(); });
    };
  },
  write: (text) => new Promise((done) => terminal.emulator.write(text, done)),
  async writeCopySample(history = 0) {
    const { cols } = this.term;
    await this.write('History 中日かな한글ＡＢ 😀 ┌─┐\r\n'.repeat(history) + 'Earlier output\r\n'
      + 'ASCII 中日 😀 ┌─┐ e\u0301 end\r\n'
      + '\x1b[31mred \x1b[1mbright \x1b[3;4mstyled\x1b[0m '
      + '\x1b[38;5;202mindexed \x1b[48;2;20;90;110m\x1b[2mdim\x1b[7m inverse \x1b[0m\r\n'
      + 'wrap: ' + 'a'.repeat(cols - 6) + 'continuation\r\n'
      + 'padded'.padEnd(cols) + 'next row\r\n'
      + '└────────┘ done\r\n' + '\r\n'.repeat(this.term.rows));
    this.term.scrollToLine(history + 1);
  },
  async showAccount() {
    state.me = { display: 'Test account', user: 'test' };
    (await import('/js/pages/account.js')).renderAccount();
  },
  visualViewportHeight(height) {
    if (height === null) delete visualViewport.height;
    else Object.defineProperty(visualViewport, 'height', { value: height, configurable: true });
    visualViewport.dispatchEvent(new Event('resize'));
  },
  // Exercise the browser's overlay-keyboard geometry path without launching an OS keyboard.
  keyboardInset(top) {
    const keyboard = new EventTarget();
    keyboard.boundingRect = top === null ? new DOMRect() : new DOMRect(0, top, innerWidth, innerHeight - top);
    Object.defineProperty(navigator, 'virtualKeyboard', { value: keyboard, configurable: true });
    s.layout();
  },
  cell(col, row) {
    const rect = stage.querySelector('.xterm-screen').getBoundingClientRect();
    return [rect.left + rect.width * (col + .5) / this.term.cols, rect.top + rect.height * (row + .5) / this.term.rows];
  },
};
