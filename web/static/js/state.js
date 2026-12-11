// What the page knows (the account, its computers) and which view is showing. The pages that
// follow the server (list, detail, devices) and the account's own (account, members) register here
// and are redrawn by `render`; the other views ('login', 'waiting', 'setup', 'session') draw themselves.
import { socket } from './net.js';
import { closeDialogs, dialogOpen } from './views/page-dialogs.js';
import { Signal } from './proto.js';

export const state = {
  me: null,
  devices: [],
  approvals: [],
  thumbs: {},
  // Thumbnails per display, keyed "<computer>|<display>".
  screenThumbs: {},
  view: 'login',
  deviceId: null,
  // False until the server sends the first list: before that, "no computers" would be a lie.
  devicesLoaded: false,
  // The signaling socket dropped and has not come back for a moment: what is shown may be stale.
  socketDown: false,
  // A computer's AI activity is open: closed again on every change of view, so entering a
  // computer's page asks it for nothing until the person opens the record (views/audit.js).
  auditOpen: false,
};

const pages = {};
const deviceObservers = new Set();

export function setDevices(devices) {
  state.devices = devices;
  state.devicesLoaded = true;
  for (const notify of deviceObservers) notify(devices);
}

export function observeDevices(notify) {
  deviceObservers.add(notify);
  if (state.devicesLoaded) notify(state.devices);
  return () => deviceObservers.delete(notify);
}

// `draw()` draws the page into the app root; `leave()` releases resources owned by it.
export function registerPage(name, draw, leave) { pages[name] = { draw, leave }; }

const pageEntry = (view, id) => ({ deskway: 'page', view, id, user: state.me?.user,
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
const scrollPageToTop = () => (document.querySelector('#app > .page:has(.topbar.window-caption)') ?? window).scrollTo(0, 0);

function replacePage(view, id, back) {
  const entry = pageEntry(view, id);
  // The History API exposes only the current entry. Remember whether we pushed it from a page.
  if (back) entry.back = true;
  history.replaceState(entry, '');
}

export function navigate(view, id = null) {
  if (view === state.view && id === state.deviceId) return;
  if (pages[state.view] && isPageEntry(history.state)) {
    history.pushState({ ...pageEntry(view, id), back: true }, '');
  }
  setView(view, id);
  scrollPageToTop();
}

export function backTo(view, id = null) {
  if (isPageEntry(history.state) && history.state.back) history.back();
  else {
    setView(view, id);
    scrollPageToTop();
  }
}

export function restorePage({ state: entry }) {
  // takeover.js ends the live session and returns to its computer.
  if (!entry?.user || entry.user !== state.me?.user || currentSession() || !pages[state.view]) return;
  const ended = entry.deskway === 'session';
  if (!ended && !isPageEntry(entry)) return;
  const view = ended ? 'detail' : entry.view;
  const id = ended ? entry.deviceId : entry.id;
  if (!pages[view]) return;
  if (ended) replacePage(view, id, entry.back);
  if (state.view !== view || state.deviceId !== id) {
    closeDialogs();
    setView(view, id);
  }
}

// An own window advances through its overlays before leaving the page. One history entry
// catches the browser's Back gesture, including when a transient overlay has already closed.
export function ownWindowHistory(name, back, signal) {
  const guard = { ...history.state, deskway: name, user: state.me?.user };
  const push = () => history.pushState(guard, '');
  if (history.state?.deskway !== name) push();
  window.addEventListener('popstate', ({ state: entry }) => {
    if (entry?.deskway !== name && back()) push();
  }, { signal });
}

export const device = () => state.devices.find((d) => d.id === state.deviceId);

// The list and a computer's page show computers and thumbnails as the server sends them.
export const followsServer = () => state.view === 'list' || state.view === 'detail';

// Ask for previews and vitals when a page that shows computers opens.
export function updateWatch() {
  socket.sendNow({ type: Signal.WATCH, on: followsServer() });
}

function prepareHistory(view, deviceId) {
  const entry = history.state;
  if ((view === 'session' && state.view === 'terminals') || (view === 'terminals' && state.view === 'session')) return;
  // The terminal tool uses its guard to restore the layout when the document reloads.
  if (view === 'terminals' && entry?.deskway === terminalToolGuard && entry.user === state.me?.user) return;
  if (entry?.deskway === 'session' && entry.back && state.view === 'session') return;
  // takeover.js pushes the session entry above its computer, including in an own window.
  const page = view === 'session' ? 'detail' : view;
  const onPage = !!pages[state.view];
  const ours = isPageEntry(entry) && entry.user === state.me?.user;
  if (ours && entry.view === page && entry.id === deviceId && (onPage || state.view === 'session')) return;
  replacePage(page, deviceId, ours && onPage && entry.back);
}

// Every change of view goes through here; `deviceId` is the computer it is about, if any.
export function setView(view, deviceId = null) {
  if (pages[view] || view === 'session') prepareHistory(view, deviceId);
  if (state.view !== view) pages[state.view]?.leave?.();
  // Presses on the page being left are not this page's.
  down.clear();
  state.view = view;
  state.deviceId = deviceId;
  state.auditOpen = false;
  updateWatch();
  render();
}

export function render() {
  pages[state.view]?.draw();
}

// The remote session open on this page, if any. A closed one is gone.
let current = null;
export const currentSession = () => (current && !current.closed ? current : null);
export function setCurrentSession(s) { current = s; }

export function endCurrentSession(s) {
  if (current !== s) return false;
  current = null;
  return true;
}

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
  else if (state.view === 'session') currentSession()?.content.refreshTerminalList?.();
}
