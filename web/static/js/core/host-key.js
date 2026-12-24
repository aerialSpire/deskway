import { b64url, unb64, sha256 } from './auth-messages.js';
import assigned from '../../../../proto/password-unicode.js';

const encoder = new TextEncoder();
const empty = new Uint8Array();
const macAlgorithm = { name: 'HMAC', hash: 'SHA-256' };

export function fields(...values) {
  const items = values.map((value) => typeof value === 'string' ? encoder.encode(value) : value);
  const bytes = new Uint8Array(items.reduce((length, item) => length + 4 + item.length, 0));
  const lengths = new DataView(bytes.buffer);
  let offset = 0;
  for (const item of items) {
    lengths.setUint32(offset, item.length);
    bytes.set(item, offset + 4);
    offset += 4 + item.length;
  }
  return bytes;
}

export function decodeKey(value, size) {
  const bytes = unb64(value);
  if (bytes.length !== size || b64url(bytes) !== value) throw new Error('invalid key encoding');
  return bytes;
}

export function validPassword(password) {
  if (!passwordCharacters(password)) return false;
  const normalized = password.normalize('NFC');
  return [...normalized].length >= 8 && /\p{L}/u.test(normalized) && /[0-9]/.test(normalized);
}

// Check the original input so a newer normalizer cannot compose unassigned characters away.
export function passwordCharacters(password) {
  for (const character of password) {
    const cp = character.codePointAt(0);
    let low = 0;
    let high = assigned.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (assigned[mid][1] < cp) low = mid + 1;
      else high = mid;
    }
    if (low === assigned.length || cp < assigned[low][0]) return false;
  }
  return true;
}

const derive = (key, info) => crypto.subtle.deriveBits({
  name: 'HKDF', hash: 'SHA-256', salt: empty, info,
}, key, 256);

export async function passwordKeys(password, salt, serverID) {
  if (!passwordCharacters(password)) throw new Error('password contains a character outside Unicode 15.0');
  const input = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const master = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: decodeKey(salt, 16), iterations: 600000,
  }, input, 256);
  const key = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits']);
  const [login, hostRoot, aiRoot] = await Promise.all([
    derive(key, encoder.encode('deskway-login-v1' + serverID)),
    derive(key, encoder.encode('deskway-host-v1')).then(importMAC),
    derive(key, encoder.encode('deskway-ai-v1')).then(importMAC),
  ]);
  return { login: b64url(login), hostRoot, aiRoot };
}

export const importMAC = (key) => crypto.subtle.importKey('raw', key, macAlgorithm, false, ['sign', 'verify']);
export const keyMAC = async (key, message) => b64url(await crypto.subtle.sign('HMAC', key, message));
export async function checkMAC(key, message, tag) {
  try {
    return await crypto.subtle.verify('HMAC', key, decodeKey(tag, 32), message);
  } catch {
    return false;
  }
}

export const computerKey = (root, account, host) => crypto.subtle.sign('HMAC', root, fields(account, host));

const bit = (value) => value ? '1' : '0';
async function admissionFields(context, offer) {
  return [
    context.account, context.host, String(context.epoch), context.login, context.session,
    context.nonce, context.page, context.device, await sha256(offer),
  ];
}

// The device is the one the session is for: the host's own id or one of its proxied devices.
export const offerTranscript = async (context, offer) => fields('offer-v5', ...await admissionFields(context, offer));
export const answerTranscript = async (context, offer, answer) => fields('answer-v5', ...await admissionFields(context, offer), await sha256(answer));

function updateTranscript(account, host, update) {
  const prefix = [update.kind, account, host, String(update.epoch), update.id];
  switch (update.kind) {
    case 'rekey':
      return fields(...prefix, String(update.next));
    case 'ai-grant':
      return fields(...prefix, update.ai_id, update.grant, update.key);
    case 'ai-removal':
      return fields(...prefix, update.ai_id, update.grant);
    case 'device-switch':
      return fields(...prefix, String(update.counter), update.device, bit(update.allow), update.level ?? '',
        bit(update.browser), bit(update.admin), update.resume ?? '');
    default:
      throw new Error('invalid key update');
  }
}

export const updateID = () => b64url(crypto.getRandomValues(new Uint8Array(16)));

export async function rekeyUpdate(account, host, epoch, previous, nextKey) {
  const update = { kind: 'rekey', epoch, next: epoch + 1, id: updateID() };
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', previous, 'HKDF', false, ['deriveBits']);
  const info = fields('rekey', account, host, String(epoch));
  const encryption = await crypto.subtle.importKey('raw', await derive(key, info), 'AES-GCM', false, ['encrypt']);
  const wrapped = await crypto.subtle.encrypt({
    name: 'AES-GCM', iv: nonce, additionalData: updateTranscript(account, host, update),
  }, encryption, nextKey);
  return { ...update, nonce: b64url(nonce), wrapped: b64url(wrapped) };
}

export async function macUpdate(key, account, host, update) {
  return { ...update, mac: await keyMAC(await importMAC(key), updateTranscript(account, host, update)) };
}

export const approvalTranscript = (account, approval) => fields(
  'ai-approval', account, approval.id, approval.ai_id, approval.key, String(approval.epoch),
);
