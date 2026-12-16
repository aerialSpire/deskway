// What a notification about a terminal says, the same from the page and from the service worker (sw.js). The page
// keeps the computers' and terminals' names and the state words in this browser (IndexedDB), so a web push read while
// Deskway is closed says them too: the server sends only which terminal on which computer (notify), never names.
//
// Public surface: saveNotifyTexts(texts), readNotifyTexts(), notificationOf(message, texts).
// texts: { computers: { [device]: { name, terminals: { [id]: label } } }, states: { waiting, done, failed } }.

const DB = 'deskway-notify', STORE = 'texts', KEY = 'current';

function database() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function run(mode, use) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const request = use(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export const saveNotifyTexts = (texts) => run('readwrite', (store) => store.put(texts, KEY));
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
