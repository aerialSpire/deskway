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
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const keyCodeMessage = (key) => `deskway-code-v3
ai
${key}`;
export async function keyCode(key) {
  const digest = await sha256(keyCodeMessage(key));
  let code = '';
  let bits = 0;
  let available = 0;
  for (const byte of digest.subarray(0, 10)) {
    bits = (bits << 8) | byte;
    available += 8;
    while (available >= 5) {
      available -= 5;
      code += CROCKFORD[(bits >>> available) & 31];
    }
  }
  return code.match(/.{4}/g).join('-');
}
