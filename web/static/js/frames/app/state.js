import { pageScroller } from './page-scroll.js';
// What the page knows (the account, its computers) and which view is showing. The pages that
// follow the server (list, detail, devices) and the account's own (account, members) register here
// and are redrawn by `render`; the other views ('login', 'waiting', 'setup', 'session') draw themselves.
import { store } from '../../core/env.js';
import { socket } from '../../core/net.js';
import { closeDialogs, dialogOpen } from '../../ui/page-dialogs.js';
import { Signal } from '../../core/proto.js';
import { arrived } from '../transition.js';
import { inWorkspace } from '../../models/device-kind.js';
import { accessOff } from '../../models/device-access.js';

export const state = {
  me: null,
  // The devices the account uses (models/device-kind.js, inWorkspace): every page and the workspace show these.
  devices: [],
  // Proxied devices a computer found that the account has not turned on: only My devices shows them.
  discovered: [],
  approvals: [],
  thumbs: {},
  // Thumbnails per display, keyed "<computer>|<display>".
  screenThumbs: {},
  // The workspace shows the screens of all computers.
  screensShown: false,
  view: 'login',
  deviceId: null,
  // False until the server sends the first list: before that, "no computers" would be a lie.
  devicesLoaded: false,
  // The signaling socket dropped and has not come back for a moment: what is shown may be stale.
  socketDown: false,
};

const startViewKey = () => 'deskway.startView.' + state.me.user;
export const startView = () => store.get(startViewKey());
export const rememberView = view => store.set(startViewKey(), view);

const pages = {};
const deviceObservers = new Set();

export function setDevices(devices) {
  state.devices = devices.filter(inWorkspace);
  state.discovered = devices.filter((d) => !inWorkspace(d));
  state.devicesLoaded = true;
  // Closed to browsers, a device shows no picture, not the last one either.
  for (const { id } of devices.filter(accessOff)) {
    delete state.thumbs[id];
    for (const key of Object.keys(state.screenThumbs)) if (key.startsWith(`${id}|`)) delete state.screenThumbs[key];
  }
  for (const notify of deviceObservers) notify(state.devices);
}

export function observeDevices(notify) {
  deviceObservers.add(notify);
  if (state.devicesLoaded) notify(state.devices);
  return () => deviceObservers.delete(notify);
}

// `draw()` draws the page into the app root; `leave()` releases resources owned by it.
export function registerPage(name, draw, leave) { pages[name] = { draw, leave }; }

// `key` names the page's place in the history; what stands above it on the same page (ownWindowHistory) shares it.
const pageEntry = (view, id) => ({ deskway: 'page', view, id, user: state.me?.user, key: crypto.randomUUID(),
  ...(history.state?.sameWindow && { sameWindow: true }) });
const isPageEntry = (entry) => entry?.deskway === 'page';
export const terminalToolGuard = 'terminal-tool';
export function rememberUpdatePlace() {
  if (isPageEntry(history.state)) history.replaceState({ ...history.state, updated: true }, '');
}

export function restoreUpdatePlace() {
  const entry = history.state;
  if (!isPageEntry(entry) || !entry.updated || entry.user !== state.me?.user || !pages[entry.view]) return false;
  setView(entry.view, entry.id);
  replacePage(entry.view, entry.id, entry.back);
  return true;
}

function replacePage(view, id, back) {
  const entry = pageEntry(view, id);
  // The History API exposes only the current entry. Remember whether we pushed it from a page.
  if (back) entry.back = true;
  history.replaceState(entry, '');
}

// Every page opened from another one, the workspace included, is a step of its own: Back on it returns where it was
// opened (docs/design.md, Back).
const ourEntry = (entry) => isPageEntry(entry) || (entry?.deskway === terminalToolGuard && entry.user === state.me?.user);
export function navigate(view, id = null) {
  if (view === state.view && id === state.deviceId) return;
  if (pages[state.view] && ourEntry(history.state)) {
    history.pushState({ ...pageEntry(view, id), back: true }, '');
  }
  setView(view, id);
  pageScroller().scrollTop = 0;
}

export function backTo(view, id = null) {
  if (isPageEntry(history.state) && history.state.back) history.back();
  else {
    setView(view, id);
    pageScroller().scrollTop = 0;
  }
}

export function restorePage({ state: entry }) {
  // Back to the workspace from a page opened in it: the workspace again, where it was.
  if (entry?.deskway === terminalToolGuard && entry.user === state.me?.user && pages[state.view] && state.view !== 'terminals') {
    closeDialogs();
    setView('terminals');
    return;
  }
  if (!isPageEntry(entry) || !entry.user || entry.user !== state.me?.user || !pages[state.view]) return;
  const { view, id } = entry;
  if (!pages[view]) return;
  if (state.view !== view || state.deviceId !== id) {
    closeDialogs();
    setView(view, id);
  }
}

// An own window advances through its overlays before leaving the page. One history entry
// catches the browser's Back gesture, including when a transient overlay has already closed.
// `shown`: the guard goes in now; otherwise when the returned push is called (a page made hidden, shown later).
export function ownWindowHistory(name, back, signal, { shown = true } = {}) {
  // Only leaving the guard is a step back: coming forward to the page is not.
  let on, left;
  const push = () => {
    if (history.state?.deskway !== name) history.pushState({ ...history.state, deskway: name, user: state.me?.user }, '');
    on = true;
  };
  if (shown) push();
  window.addEventListener('popstate', ({ state: entry }) => { left = on; on = entry?.deskway === name; }, { capture: true, signal });
  window.addEventListener('popstate', ({ state: entry }) => {
    if (left && entry?.deskway !== name && back()) push();
  }, { signal });
  return push;
}

export const device = () => state.devices.find((d) => d.id === state.deviceId);

// The list and a computer's page show computers and thumbnails as the server sends them.
export const followsServer = () => state.view === 'list' || state.view === 'detail';

// Ask for previews and vitals when a page that shows computers opens.
export function updateWatch() {
  socket.sendNow({ type: Signal.WATCH, on: followsServer() || (state.view === 'terminals' && state.screensShown) });
}

function prepareHistory(view, deviceId) {
  const entry = history.state;
  // The terminal tool uses its guard to restore the layout when the document reloads.
  if (view === 'terminals' && entry?.deskway === terminalToolGuard && entry.user === state.me?.user) return;
  const onPage = !!pages[state.view];
  const ours = isPageEntry(entry) && entry.user === state.me?.user;
  if (ours && entry.view === view && entry.id === deviceId && onPage) return;
  replacePage(view, deviceId, ours && onPage && entry.back);
}

// Every change of view goes through here; `deviceId` is the computer it is about, if any.
export function setView(view, deviceId = null) {
  if (pages[view]) prepareHistory(view, deviceId);
  const switching = state.view !== view || state.deviceId !== deviceId;
  if (state.view !== view) pages[state.view]?.leave?.();
  // Presses on the page being left are not this page's.
  down.clear();
  if (switching && view === 'list' && state.me) rememberView(view);
  state.view = view;
  state.deviceId = deviceId;
  updateWatch();
  render();
  if (switching) arrived(document.getElementById('app')?.firstElementChild);
}

export function render() {
  pages[state.view]?.draw();
}

// The remote desktop shown on this page, if any: an update waits for it.
let desktop = null;
export const liveDesktop = () => desktop;
export function setLiveDesktop(shown) { desktop = shown; }

// Fingers and buttons down on the page, by pointer. A page rebuilt now would take the control
// from under them and the tap would do nothing, so updates from the server wait until they lift;
// at most HOLD_MAX, then the page is drawn anyway: a lift that never arrives (the element went
// away under the finger, as when a session ends) must not leave the page showing what was.
const down = new Set();
const HOLD_MAX = 2000;
let renderWaiting = false;
let holdTimer = null;
document.addEventListener('pointerdown', (e) => down.add(e.pointerId), true);
for (const k of ['pointerup', 'pointercancel']) {
  document.addEventListener(k, (e) => {
    down.delete(e.pointerId);
    // After the click that follows (a phone sends it a little later), so that click still lands
    // on the control it was meant for.
    if (!down.size && renderWaiting) setTimeout(renderFromServer, 300);
  }, true);
}

// Redraws the open page with what the server just sent; My devices and Add an AI client (its list of
// computers) not while a dialog is open on them.
export function renderFromServer(previousDetail) {
  // A device report can change just the other computers. Detail uses only its own report.
  if (state.view === 'detail' && previousDetail && JSON.stringify(previousDetail) === JSON.stringify(device())) return;
  if (down.size) {
    if (!renderWaiting) {
      renderWaiting = true;
      holdTimer = setTimeout(() => { down.clear(); renderFromServer(); }, HOLD_MAX);
    }
    return;
  }
  clearTimeout(holdTimer);
  renderWaiting = false;
  if (state.view === 'devices' || state.view === 'aiclient') { if (!dialogOpen()) render(); }
  else if (followsServer()) render();
}
