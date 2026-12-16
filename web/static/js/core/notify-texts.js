// What a notification about a terminal says, the same from the page and from the service worker (sw.js). The page
// keeps the computers' and terminals' names and the state words in this browser (IndexedDB), so a web push read while
// Deskway is closed says them too: the server sends only which terminal on which computer (notify), never names.
//
// Public surface: saveNotifyTexts(texts), clearNotifyTexts(), readNotifyTexts(), notificationOf(message, texts).
// texts: { computers: { [device]: { name, terminals: { [id]: label } } }, states: { waiting, done, failed } }.

import { idbTransaction } from './idb.js';

const KEY = 'current';
const run = (mode, action) => idbTransaction('deskway-notify', 'texts', mode, action);

export const saveNotifyTexts = (texts) => run('readwrite', (store) => store.put(texts, KEY));
export const clearNotifyTexts = () => run('readwrite', (store) => store.delete(KEY));
export const readNotifyTexts = async () => (await run('readonly', (store) => store.get(KEY)).catch(() => null)) ?? {};

// The system notification for a notify message: the computer as title, the terminal and its state as the line.
// One per terminal (tag): a newer one replaces it.
export function notificationOf({ device, terminal, number, state }, { computers = {}, states = {} } = {}) {
  const computer = computers[device];
  const label = computer?.terminals?.[terminal];
  return {
    title: computer?.name || 'Deskway',
    options: {
      body: `${label ? `${label} ` : ''}#${number} · ${states[state] ?? state}`,
      tag: `${device}:${terminal}`, renotify: true, icon: '/icons/icon-192.png', data: { device, terminal },
    },
  };
}
