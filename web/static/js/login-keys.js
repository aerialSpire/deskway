// A page uses the roots stored for its own login and epoch. Local storage signals changes
// across tabs. The IndexedDB transaction is authoritative for the presence of both keys.
const marker = 'deskway.login';
const slot = 'current';
const usableLogout = (token) => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);

export function sameLogin(first, second) {
  return !!first?.account && !!first.login_id && Number.isSafeInteger(first.epoch) && first.epoch > 0 &&
    first.account === second?.account && first.login_id === second?.login_id && first.epoch === second?.epoch;
}

function usableRoot(key) {
  return key?.type === 'secret' && key.extractable === false &&
    key.algorithm.name === 'HMAC' && key.algorithm.hash.name === 'SHA-256' &&
    key.usages.includes('sign') && key.usages.includes('verify');
}

function idbTransaction(mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('deskway-login', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const transaction = db.transaction('keys', mode);
        const request = action(transaction.objectStore('keys'));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export function loginKeys({
  storage = localStorage,
  transaction = idbTransaction,
} = {}) {
  async function read(expected) {
    try {
      if (!expected?.login_id || storage.getItem(marker) !== expected.login_id) return null;
      const record = await transaction('readonly', (keys) => keys.get(slot));
      if (!sameLogin(record, expected) || !usableLogout(record.logout_token) ||
          !usableRoot(record.hostRoot) || !usableRoot(record.aiRoot) ||
          storage.getItem(marker) !== expected.login_id) return null;
      return record;
    } catch {
      return null;
    }
  }

  async function save(binding, { hostRoot, aiRoot }) {
    if (!sameLogin(binding, binding) || !usableLogout(binding.logout_token) || !usableRoot(hostRoot) || !usableRoot(aiRoot)) {
      throw new Error('invalid login keys');
    }
    const { account, login_id, epoch, logout_token } = binding;
    await transaction('readwrite', (keys) => keys.put({ account, login_id, epoch, logout_token, hostRoot, aiRoot }, slot));
    storage.setItem(marker, login_id);
  }

  async function forget(expected) {
    const id = expected?.login_id;
    if (!id) return;
    // Recheck inside the transaction so another tab can finish replacing the record.
    await transaction('readwrite', (keys) => {
      const request = keys.get(slot);
      request.onsuccess = () => {
        if (request.result?.login_id === id) keys.delete(slot);
      };
      return request;
    }).catch(() => {});
    if (storage.getItem(marker) === id) storage.removeItem(marker);
  }

  return { read, save, forget };
}

export async function scopedLogout(binding, request = fetch) {
  if (!binding?.login_id) return;
  const { login_id, logout_token } = binding;
  const token = usableLogout(logout_token) ? logout_token : undefined;
  const response = await request('/api/logout', {
    method: 'POST',
    credentials: token ? 'omit' : 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login_id, logout_token: token }),
  });
  if (!response.ok) throw new Error(`Logout failed (${response.status})`);
}
