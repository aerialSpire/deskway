// Notifications: a system notification when a terminal begins to need attention (docs/overview.md, Notifications).
// The server decides who hears it (internal/server/notify.go): nobody while one of this browser's pages is in front;
// with Also when Deskway is closed on, a web push the service worker shows (sw.js); otherwise a notify message this
// page shows while it is hidden. The app badge counts the terminals that need attention.
//
// Public surface: reportVisible(socket), onNotify(message), onDevices(devices), rememberTerminals(rows),
// onNotificationClick(open), notifyState(), readPush(), turnPush(on), turnNotifications(on), forgetNotifyTexts().
import { api } from './net.js';
import { appleTouch, store } from './env.js';
import { t } from './i18n.js';
import { Signal } from './proto.js';
import { clearNotifyTexts, notificationOf, saveNotifyTexts } from './notify-texts.js';

const KEY = 'deskway.notify';
const supported = () => 'Notification' in globalThis && 'serviceWorker' in navigator;
const enabled = () => supported() && store.get(KEY) === '1' && Notification.permission === 'granted';

let lastSocket;
// Whether the page is in front, on every new socket and on each change.
export function reportVisible(socket = lastSocket) {
  lastSocket = socket;
  socket?.sendNow({ type: Signal.VISIBLE, on: document.visibilityState === 'visible' });
}
document.addEventListener('visibilitychange', () => reportVisible());

// The names and state words for the texts, kept in this browser for the service worker only while notifications are on,
// and forgotten when they are turned off or the person signs out.
const texts = { computers: {}, states: {} };
let saving;
function keepTexts() {
  texts.states = { waiting: t('terminal.groupStatus.waiting'), done: t('terminal.groupStatus.done'), failed: t('terminal.groupStatus.error') };
  clearTimeout(saving);
  saving = setTimeout(() => { if (enabled()) saveNotifyTexts(texts).catch(() => {}); }, 500);
}

export function forgetNotifyTexts() {
  clearTimeout(saving);
  texts.computers = {};
  if (supported()) clearNotifyTexts().catch(() => {});
}

export function onDevices(devices) {
  let count = 0;
  for (const { id, name, terminals = [] } of devices) {
    texts.computers[id] = { ...texts.computers[id], name };
    count += terminals.filter(({ attention }) => attention).length;
  }
  keepTexts();
  if (count) navigator.setAppBadge?.(count).catch(() => {});
  else navigator.clearAppBadge?.().catch(() => {});
}

// A terminal's label in a notification: the name the person gave it (a program's title can name files and hosts, and
// is not kept). `rows`: the page's terminal rows (session/computers.js), by computer and wire ID.
export function rememberTerminals(rows) {
  const labels = {};
  for (const { computer, wire, custom_name, away } of rows) {
    if (!away && custom_name) (labels[computer] ??= {})[wire] = custom_name;
  }
  let changed = false;
  for (const [computer, terminals] of Object.entries(labels)) {
    const entry = texts.computers[computer] ??= {};
    if (JSON.stringify(terminals) === JSON.stringify(entry.terminals)) continue;
    entry.terminals = terminals;
    changed = true;
  }
  if (changed) keepTexts();
}

export async function onNotify(message) {
  navigator.setAppBadge?.(message.count).catch(() => {});
  if (!enabled() || document.visibilityState === 'visible') return;
  const { title, options } = notificationOf(message, texts);
  await (await navigator.serviceWorker.ready).showNotification(title, options);
}

// A click on a notification, from this page or from the service worker, opens the terminal here.
export function onNotificationClick(open) {
  navigator.serviceWorker?.addEventListener('message', ({ data }) => {
    if (data?.type === 'open-terminal') open(data);
  });
}

// Settings: Terminal notifications, and Also when Deskway is closed (web push, through the browser's push service).
// The rows are drawn by frames/workspace/settings-rows.js.

// What this browser can do and has allowed.
export const notifyState = () => {
  const usable = supported();
  return { usable, blocked: usable && Notification.permission === 'denied', on: enabled(), pushable: usable && 'PushManager' in globalThis,
    homeScreen: !usable && appleTouch() };
};

// A browser can leave ready or subscribe pending when its push service is unavailable.
// Limit each wait before continuing, so a late subscription cannot register on the server.
async function bounded(promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new DOMException('Web Push', 'TimeoutError')), 15000);
  });
  try { return await Promise.race([promise, timeout]); }
  finally { clearTimeout(timer); }
}

let serverKey, revision = 0;

// Read the key in advance so subscribe follows the press directly on Safari.
export async function readPush() {
  if (!notifyState().pushable) return false;
  const [{ key, endpoint }, sub] = await bounded(Promise.all([
    api('GET', '/api/push').then((res) => {
      if (!res.ok) throw new Error('push settings');
      return res.json();
    }),
    navigator.serviceWorker.ready.then((reg) => reg.pushManager.getSubscription()),
  ]));
  serverKey = key;
  return !!sub && sub.endpoint === endpoint;
}

export async function turnPush(on) {
  const current = ++revision;
  if (!on) {
    const res = await bounded(api('DELETE', '/api/push'));
    if (!res.ok) throw new Error('unsubscribe');
    const registration = await bounded(navigator.serviceWorker.getRegistration());
    const sub = await bounded(registration?.pushManager.getSubscription());
    if (sub && current === revision) await bounded(sub.unsubscribe());
    return;
  }
  if (!serverKey) await readPush();
  const registration = await bounded(navigator.serviceWorker.ready);
  if (current !== revision || !enabled()) return;
  const sub = await bounded(registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey }));
  if (current !== revision || !enabled()) return;
  const { endpoint, keys } = sub.toJSON();
  const res = await bounded(api('PUT', '/api/push', { endpoint, p256dh: keys.p256dh, auth: keys.auth }));
  if (!res.ok) {
    if (current === revision) await bounded(sub.unsubscribe());
    throw new Error(res.status === 400 ? 'unsupported endpoint' : 'subscribe');
  }
}

export async function turnNotifications(on) {
  if (!on) {
    store.set(KEY, '0');
    forgetNotifyTexts();
    if (notifyState().pushable) await turnPush(false);
  } else if (await Notification.requestPermission() === 'granted') {
    store.set(KEY, '1');
    keepTexts();
  }
}
