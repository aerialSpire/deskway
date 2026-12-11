// Each computer in a window of its own, when this device chose so (My devices: Each computer in its
// own window; off unless turned on). A computer's window is this page opened with ?computer=<id>: it
// shows that computer and takes it over as it opens (takeover.js). Pressing a computer
// elsewhere brings its window to the front when it is open, else opens it. The windows of this
// browser find each other over a BroadcastChannel: each computer's window says it is there, and
// answers when asked to come to the front.
//
// Public surface: ownComputer (the computer this window is for, or null), openWindow(d) (true:
// handled here).
import { singleWindowApp, store, tabStore } from './env.js';
import { gotIt } from './views/page-dialogs.js';
import { t } from './i18n.js';

const query = new URLSearchParams(location.search);
export const ownComputer = query.get('computer');
export const ownTerminals = query.has('terminals');
const ownWindow = ownComputer ? 'computer:' + ownComputer : ownTerminals ? 'terminals' : null;

// Only a launch from this tab has a Deskway page to return to. Keep the mark across reloads.
const launchKey = 'deskway.window-launch';
const destination = tabStore.get(launchKey);
if (destination !== null) {
  tabStore.remove(launchKey);
  if (destination === location.href) history.replaceState({ ...history.state, sameWindow: true }, '');
}
export const sameWindowEntry = () => history.state?.sameWindow === true;

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('deskway.windows') : null;
// Windows this page opened, by computer: brought to the front directly.
const opened = new Map();
// Computers whose window has said it is open.
const open = new Set();
// Answers to a request to come to the front, by computer.
const waiting = new Map();
// How long a window has to answer before it is taken to be gone (it closed without saying).
const ANSWER_MS = 300;
let selectView = () => {};

export function onWindowView(fn) { selectView = fn; }

if (channel) {
  channel.onmessage = ({ data: m }) => {
    if (m.t === 'who' && ownWindow) channel.postMessage({ t: 'open', id: ownWindow });
    else if (m.t === 'open') open.add(m.id);
    else if (m.t === 'closed') open.delete(m.id);
    else if (m.t === 'front' && m.id === ownWindow) {
      channel.postMessage({ t: 'here', id: ownWindow });
      window.focus();
      selectView(m.view, m.target);
    } else if (m.t === 'here') waiting.get(m.id)?.();
  };
  if (ownWindow) {
    channel.postMessage({ t: 'open', id: ownWindow });
    addEventListener('pagehide', () => channel.postMessage({ t: 'closed', id: ownWindow }));
  } else {
    channel.postMessage({ t: 'who' });
  }
}

const separate = () => store.get('deskway.windows') === '1';

// Pressing a computer uses its own window when the device chose that preference.
export function openWindow(d, view, target) {
  return !singleWindowApp() && separate() && openComputerWindow(d, { view, target });
}

export function openComputerWindow(d, { view = 'desktop', target, refused } = {}) {
  if (d.id === ownComputer) return false;
  const url = pageUrl();
  url.searchParams.set('computer', d.id);
  if (view !== 'desktop') url.searchParams.set('view', view);
  if (target !== undefined) url.searchParams.set('terminal', target === null ? 'new' : target);
  return present({ id: 'computer:' + d.id, name: d.name, url, view, target, refused });
}

export function openTerminalWindow() {
  const url = pageUrl();
  url.search = '?terminals';
  present({ id: 'terminals', name: t('terminal.label'), url, refused: () => openHere(url) });
}

export const pageUrl = () => new URL(location.pathname, location.origin);

function openHere(url) {
  tabStore.set(launchKey, url.href);
  location.assign(url);
}

function present({ id, name, url, view, target, refused }) {
  if (singleWindowApp()) { openHere(url); return true; }
  const front = () => channel?.postMessage({ t: 'front', id, view, target });
  const launch = () => {
    const openedWindow = window.open(url.href, 'deskway-' + id);
    if (!openedWindow) { refused?.(); return false; }
    opened.set(id, openedWindow);
    return true;
  };
  const mine = opened.get(id);
  if (mine && !mine.closed) {
    mine.focus();
    front();
    return true;
  }
  if (!channel || !open.has(id)) return launch();
  // A window from another tab can answer without opening a duplicate.
  if (waiting.has(id)) return true;
  const timer = setTimeout(() => { waiting.delete(id); open.delete(id); launch(); }, ANSWER_MS);
  waiting.set(id, () => {
    clearTimeout(timer);
    waiting.delete(id);
    setTimeout(() => { if (document.hasFocus()) gotIt(t('windows.openTitle', { name }), t('windows.openText')); }, ANSWER_MS);
  });
  front();
  return true;
}
