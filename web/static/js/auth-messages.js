// The exact strings Deskway signs, MACs or hashes, and the encodings around them. Pure: no
// storage, network or page, so the contract test (tests/contract/vectors.test.mjs) checks it
// against proto/vectors.json under Node, and the computers build the same strings.
const enc = new TextEncoder();
const u8 = (b) => (b instanceof Uint8Array ? b : new Uint8Array(b));

export function b64(bytes) {
  let s = '';
  for (const x of u8(bytes)) s += String.fromCharCode(x);
  return btoa(s);
}
export const b64url = (bytes) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const hexOf = (b) => Array.from(u8(b), (x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (data) => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
// Six digits from a device's key, shown on both devices to compare. An AI client's role is part
// of them (code-v2): a server that called it a browser would show other digits on the two sides.
export const keyCodeMessage = (key, role) => (role === 'ai' ? `deskway-code-v2\nai\n${key}` : `deskway-code-v1\n${key}`);
export async function keyCode(key, role) {
  const d = await sha256(keyCodeMessage(key, role));
  return String(new DataView(d.buffer).getUint32(0) % 1000000).padStart(6, '0');
}
