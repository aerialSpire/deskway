// Each computer in a window of its own, when this device chose so (My devices: Each computer in its
// own window; off unless turned on). A computer's window is this page opened with ?computer=<id>: it
// opens the workspace on that computer alone (frames/workspace/open.js). Opening a computer's desktop
// elsewhere brings its window to the front when it is open, else opens it. The windows of this
// browser find each other over a BroadcastChannel: each computer's window says it is there, and
// answers when asked to come to the front.
//
// Public surface: ownComputer (the computer this window is for, or null), openWindow(d) (true:
// handled here), openComputerWindow, and for the workspace's placeholder: canOpenWindows, windowOpen,
// onWindows (told when a window opens or closes) and closeComputerWindow (the owner reports closure).
import { appLayout } from './layout.js';
import { singleWindowApp, store } from '../../core/env.js';
import { toast } from '../../ui/toast.js';
import { gotIt } from '../../ui/page-dialogs.js';
import { t } from '../../core/i18n.js';

const query = new URLSearchParams(globalThis.location?.search);
export const ownComputer = query.get('computer');
export const ownTerminals = query.has('terminals');
export const ownDesktop = ownComputer && !['terminal', 'files'].includes(query.get('view'));
const ownWindow = ownComputer ? 'computer:' + ownComputer : ownTerminals ? 'terminals' : null;

const channel = globalThis.window?.BroadcastChannel ? new BroadcastChannel('deskway.windows') : null;
// Windows this page opened, by computer: brought to the front directly.
const opened = new Map();
// Computers whose window has said it is open.
const open = new Set();
// Answers to a request to come to the front, by computer.
const waiting = new Map();
// How long a window has to answer before it is taken to be gone (it closed without saying).
const ANSWER_MS = 300;
let selectView = () => {};
const watchers = new Set();
const said = () => { for (const watcher of watchers) watcher(); };

export function onWindowView(fn) { selectView = fn; }
export function onWindows(fn) { watchers.add(fn); return () => watchers.delete(fn); }
// A page that is not itself a computer's window, in a browser that can open windows and hear them.
export const canOpenWindows = () => !!channel && !ownWindow && !singleWindowApp();

export function canFocusWindow(computer) {
  const mine = opened.get('computer:' + computer);
  return !!mine && !mine.closed && typeof mine.focus === 'function';
}

export function windowOpen(computer) {
  const id = 'computer:' + computer, mine = opened.get(id);
  return open.has(id) || (!!mine && !mine.closed);
}

// Closes a computer's window, the one this page opened directly, any other by asking it.
export function closeComputerWindow(computer) {
  const id = 'computer:' + computer;
  opened.get(id)?.close();
  channel?.postMessage({ t: 'close', id });
}

if (channel) {
  channel.onmessage = ({ data: m }) => {
    if (m.t === 'who' && ownWindow) channel.postMessage({ t: 'open', id: ownWindow });
    else if (m.t === 'open') { open.add(m.id); said(); }
    else if (m.t === 'closed') { open.delete(m.id); opened.delete(m.id); said(); }
    else if (m.t === 'close' && m.id === ownWindow) {
      // A window the person opened themselves cannot close itself: it becomes the app's page instead.
      window.close();
      setTimeout(() => location.replace(pageUrl().href), ANSWER_MS);
    } else if (m.t === 'front' && m.id === ownWindow) {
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
export function openWindow(d, view, target, refused) {
  return appLayout.get() === 'landscape' && canOpenWindows() && separate() && openComputerWindow(d, { view, target, refused });
}

export function openComputerWindow(d, { view = 'desktop', target, refused } = {}) {
  if (d.id === ownComputer) return false;
  const url = pageUrl();
  url.searchParams.set('computer', d.id);
  if (view !== 'desktop') url.searchParams.set('view', view);
  if (target !== undefined) url.searchParams.set('terminal', target === null ? 'new' : target);
  return present({ id: 'computer:' + d.id, name: d.name, url, view, target, refused });
}

const pageUrl = () => new URL(location.pathname, location.origin);

function present({ id, name, url, view, target, refused = () => toast(t('windows.blocked'), 5000) }) {
  const front = () => channel?.postMessage({ t: 'front', id, view, target });
  const launch = () => {
    const openedWindow = window.open(url.href, 'deskway-' + id);
    if (!openedWindow) { refused(); return false; }
    opened.set(id, openedWindow);
    said();
    return true;
  };
  const mine = opened.get(id);
  if (mine && !mine.closed) {
    mine.focus?.();
    front();
    return true;
  }
  // Immediate refusal returns control to the caller, which can open locally.
  if (!channel || !open.has(id)) return launch();
  // A window from another tab can answer without opening a duplicate.
  if (waiting.has(id)) return true;
  const timer = setTimeout(() => {
    waiting.delete(id);
    open.delete(id);
    // A successful launch announces the new window. On refusal announce the loss instead.
    if (!launch()) said();
  }, ANSWER_MS);
  waiting.set(id, () => {
    clearTimeout(timer);
    waiting.delete(id);
    setTimeout(() => { if (document.hasFocus()) gotIt(t('windows.openTitle', { name }), t('windows.openText')); }, ANSWER_MS);
  });
  front();
  return true;
}
