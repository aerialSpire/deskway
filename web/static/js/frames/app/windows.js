import { appLayout } from './layout.js';
import { singleWindowApp, store } from '../../core/env.js';
import { toast } from '../../ui/toast.js';
import { gotIt } from '../../ui/page-dialogs.js';
import { t } from '../../core/i18n.js';

const query = new URLSearchParams(globalThis.location?.search);
export const ownCard = query.has('card');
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
export const canOpenWindows = () => !!channel && !ownCard && !ownComputer && !singleWindowApp();

export function windowOpen(computer) {
  const id = 'computer:' + computer, mine = opened.get(id);
  return open.has(id) || (!!mine && !mine.closed);
}

if (channel) {
  channel.onmessage = ({ data: m }) => {
    if (m.t === 'who' && ownWindow) channel.postMessage({ t: 'open', id: ownWindow });
    else if (m.t === 'open') { open.add(m.id); said(); }
    else if (m.t === 'closed') { open.delete(m.id); opened.delete(m.id); said(); }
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

export const separateDesktops = () => canOpenWindows() && store.get('deskway.windows') === '1';

function popup(url, name, pane) {
  let features = 'popup';
  const rect = pane?.getBoundingClientRect();
  if (rect) {
    const border = Math.max(0, (outerWidth - innerWidth) / 2);
    const left = screenX + border + rect.left;
    const top = screenY + Math.max(0, outerHeight - innerHeight - border) + rect.top;
    features += `,left=${Math.round(left)},top=${Math.round(top)},width=${Math.round(rect.width)},height=${Math.round(rect.height)}`;
  }
  const child = window.open(url, name, features);
  if (!child) toast(t('windows.blocked'), 5000);
  // Popup features size the viewport. Include the browser frame in the requested outer size.
  if (child && rect && child.outerWidth && child.outerHeight) child.resizeTo(Math.round(rect.width), Math.round(rect.height));
  return child;
}

const pageUrl = () => new URL(location.pathname, location.origin);

// The page as the window of one computer's desktop.
export function desktopUrl(computer) {
  const url = pageUrl();
  url.searchParams.set('computer', computer);
  return url.href;
}

// Seed only the new window. Folder paths and terminal identities stay out of URLs.
export function openCardWindow(pane, key, saved, historyKey) {
  const child = popup('about:blank', '_blank', pane);
  if (!child) return false;
  try {
    // A popup inherits the opener's storage but none of its live download handles.
    if (historyKey) child.sessionStorage.removeItem(historyKey);
    child.sessionStorage.setItem(key, JSON.stringify(saved));
    const url = pageUrl();
    url.search = '?card';
    child.location.replace(url.href);
    return true;
  } catch {
    child.close();
    toast(t('windows.blocked'), 5000);
    return false;
  }
}

export function openWindow(d, { pane, fallback, onOpen } = {}) {
  if (appLayout.get() !== 'landscape' || !canOpenWindows()) return false;
  if (!pane && !separateDesktops() && !windowOpen(d.id)) return false;
  const id = 'computer:' + d.id;
  const front = () => channel?.postMessage({ t: 'front', id, view: 'desktop' });
  const launch = () => {
    const openedWindow = popup(desktopUrl(d.id), 'deskway-' + id, pane);
    if (!openedWindow) return false;
    opened.set(id, openedWindow);
    said();
    onOpen?.();
    return true;
  };
  const mine = opened.get(id);
  if (mine && !mine.closed) {
    mine.focus?.();
    front();
    onOpen?.();
    return true;
  }
  // Immediate refusal returns control to the caller, which can open locally.
  if (!channel || !open.has(id)) return launch();
  // A window from another tab can answer without opening a duplicate.
  if (waiting.has(id)) return true;
  const timer = setTimeout(() => {
    waiting.delete(id);
    open.delete(id);
    if (!launch()) {
      said();
      fallback?.();
    }
  }, ANSWER_MS);
  waiting.set(id, () => {
    clearTimeout(timer);
    waiting.delete(id);
    onOpen?.();
    setTimeout(() => { if (document.hasFocus()) gotIt(t('windows.openTitle', { name: d.name }), t('windows.openText')); }, ANSWER_MS);
  });
  front();
  return true;
}
