import { answerTranscript, checkMAC, computerKey, importMAC, keyMAC, offerTranscript, passwordKeys } from './host-key.js';
import { loginKeys, scopedLogout } from './login-keys.js';
import { api, setClientLogin } from './net.js';

let current;

export function withLoginLock(action) {
  return navigator.locks.request('deskway-controller-login', action);
}

// The caller holds the sign-in lock when revoking a cookie login after storage loss.
// Keep the exact handle across transient failures, including while the sign-in page is shown.
export async function revokeLogin(binding) {
  try {
    await scopedLogout(binding);
  } catch {
    setTimeout(() => withLoginLock(() => revokeLogin(binding)), 2000);
  }
}

export class LoginKeySaveError extends Error {}

export function bindLogin(binding, onLost) {
  current = binding ? { binding, onLost } : null;
  setClientLogin(binding?.login_id);
}

export async function currentRoots() {
  const expected = current;
  if (!expected) return null;
  const keys = await loginKeys().read(expected.binding);
  if (current !== expected) return null;
  if (!keys) await expected.onLost();
  return keys;
}

export function serverIdentity({ local_origin }, address = location) {
  // The hub serves the same canonical origin over its authenticated HTTPS aliases.
  const localAlias = address.hostname === 'localhost' || /^(?:\d+\.){3}\d+$|^\[/.test(address.hostname);
  if (localAlias && address.protocol === 'https:' && typeof local_origin === 'string') {
    const alias = URL.parse(local_origin);
    if (alias?.origin === local_origin && alias.protocol === 'https:' && alias.port === address.port &&
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local$/.test(alias.hostname)) return alias.origin;
  }
  return address.origin;
}

export async function signInWithPassword(user, password) {
  const result = await api('GET', `/api/login/salt?${new URLSearchParams({ user })}`);
  if (!result.ok) return result;
  const details = await result.json();
  const keys = await passwordKeys(password, details.salt, serverIdentity(details));
  return withLoginLock(async () => saveLogin(await api('POST', '/api/login', { user, login: keys.login }), keys));
}

export async function saveLogin(response, keys) {
  if (!response.ok) return response;
  let binding;
  try {
    binding = await response.json();
    await loginKeys().save(binding, keys);
  } catch (cause) {
    if (binding) await revokeLogin(binding);
    throw new LoginKeySaveError('Could not save the login keys', { cause });
  }
  return { ok: true, status: response.status, binding };
}

export async function proveOffer(roots, { hostId, session, nonce, force, mode, page, sdp }) {
  const context = { account: roots.account, host: hostId, session, nonce, takeover: force,
    mode, page, epoch: roots.epoch, login: roots.login_id };
  const key = await importMAC(await computerKey(roots.hostRoot, roots.account, hostId));
  const mac = await keyMAC(key, await offerTranscript(context, sdp));
  return { k: 'host-mac', key_epoch: roots.epoch, nonce, page, mac };
}

export async function checkAnswer(roots, details) {
  const { hostId, session, force, mode, proof, offerSdp, answerSdp, auth } = details;
  if (proof?.key_epoch !== roots.epoch || !auth.sig || auth.hk) return 'bad';
  const context = { account: roots.account, host: hostId, session, nonce: proof.nonce,
    takeover: force, mode, page: proof.page, epoch: roots.epoch, login: roots.login_id };
  const key = await importMAC(await computerKey(roots.hostRoot, roots.account, hostId));
  return await checkMAC(key, await answerTranscript(context, offerSdp, answerSdp), auth.sig) ? 'ok' : 'bad';
}
