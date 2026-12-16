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

async function subscription() {
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

// The server's key, read with the state: subscribing must follow the press without a request in between (Safari).
let serverKey;

// Whether this browser receives web pushes now: subscribed, and the server has that subscription.
export async function readPush() {
  if (!notifyState().pushable) return false;
  const [{ key, endpoint }, sub] = await Promise.all([api('GET', '/api/push').then((res) => res.json()), subscription()]);
  serverKey = key;
  return !!sub && sub.endpoint === endpoint;
}

export async function turnPush(on) {
  if (!on) {
    await (await subscription())?.unsubscribe();
    await api('DELETE', '/api/push');
    return;
  }
  const registration = await navigator.serviceWorker.ready;
  const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
  const { endpoint, keys } = sub.toJSON();
  const res = await api('PUT', '/api/push', { endpoint, p256dh: keys.p256dh, auth: keys.auth });
  if (!res.ok) { await sub.unsubscribe(); throw new Error('subscribe'); }
}

// Turning notifications on asks the browser's permission (this must follow a press); off also ends web pushes.
export async function turnNotifications(on) {
  if (!on) {
    store.set(KEY, '0');
    forgetNotifyTexts();
    if (await readPush().catch(() => false)) await turnPush(false);
  } else if (await Notification.requestPermission() === 'granted') {
    store.set(KEY, '1');
    keepTexts();
  }
}
