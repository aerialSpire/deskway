import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { b64url } from '../../web/static/js/core/auth-messages.js';
import {
  answerTranscript, checkMAC, computerKey, decodeKey, fields, importMAC, keyMAC,
  macUpdate, offerTranscript, passwordKeys, rekeyUpdate, validPassword,
} from '../../web/static/js/core/host-key.js';

const v = JSON.parse(readFileSync(new URL('../../proto/host-key-vectors.json', import.meta.url)));

test('long combining runs preserve plain NFC in the shared vectors', async () => {
  for (const p of v.long_passwords) {
    assert.equal(validPassword(p.password), true);
    const keys = await passwordKeys(p.password, v.salt, v.server_id);
    assert.equal(keys.login, p.login);
    const message = fields('vector');
    assert.equal(await keyMAC(keys.hostRoot, message), await keyMAC(await importMAC(decodeKey(p.host_root, 32)), message));
    assert.equal(await keyMAC(keys.aiRoot, message), await keyMAC(await importMAC(decodeKey(p.ai_root, 32)), message));
  }
});

test('password derivation, offer and answer match the shared vectors', async () => {
  const keys = await passwordKeys(v.password, v.salt, v.server_id);
  assert.equal(keys.login, v.login);
  assert.equal(keys.hostRoot.extractable, false);
  assert.equal(keys.aiRoot.extractable, false);
  const message = fields('vector');
  assert.equal(await keyMAC(keys.hostRoot, message), await keyMAC(await importMAC(decodeKey(v.host_root, 32)), message));
  assert.equal(await keyMAC(keys.aiRoot, message), await keyMAC(await importMAC(decodeKey(v.ai_root, 32)), message));
  const key = await computerKey(keys.hostRoot, v.context.account, v.context.host);
  assert.equal(b64url(key), v.key);
  const mac = await importMAC(key);
  assert.equal(await keyMAC(mac, await offerTranscript(v.context, v.offer)), v.offer_tag);
  assert.equal(await keyMAC(mac, await answerTranscript(v.context, v.offer, v.answer)), v.answer_tag);
  for (const [name, value] of Object.entries(v.context)) {
    const changed = typeof value === 'boolean' ? !value : typeof value === 'number' ? value + 1 : value + '.';
    assert.equal(await checkMAC(mac, await offerTranscript({ ...v.context, [name]: changed }, v.offer), v.offer_tag), false, name);
  }
  assert.equal(await checkMAC(mac, await offerTranscript(v.context, v.offer + ' '), v.offer_tag), false);
  assert.equal(await checkMAC(mac, await answerTranscript(v.context, v.offer, v.answer + ' '), v.answer_tag), false);
  assert.equal(await checkMAC(mac, await offerTranscript(v.context, v.offer), v.answer_tag), false);
});

test('device switch MACs match the shared vectors with and without the resume nonce', async () => {
  const { account, host } = v.context;
  const key = decodeKey(v.key, 32);
  for (const { mac, ...update } of v.device_switches) {
    assert.equal((await macUpdate(key, account, host, update)).mac, mac);
  }
});

test('rekey encrypts with a fresh nonce and authenticates the enrollment and epochs', async () => {
  const { account, host, epoch } = v.context;
  const previous = decodeKey(v.key, 32);
  const next = decodeKey(v.next_key, 32);
  const update = await rekeyUpdate(account, host, epoch, previous, next);
  const other = await rekeyUpdate(account, host, epoch, previous, next);
  assert.notEqual(update.nonce, other.nonce);
  const base = await crypto.subtle.importKey('raw', previous, 'HKDF', false, ['deriveKey']);
  const wrapKey = (sourceEpoch) => crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: fields('rekey', account, host, String(sourceEpoch)),
  }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const key = await wrapKey(epoch);
  const reusedPasswordKey = await wrapKey(epoch + 2);
  for (const entry of [v.rekey, update, other]) {
    const iv = decodeKey(entry.nonce, 12);
    const aad = (target) => fields('rekey', account, target, String(epoch), entry.id, String(epoch + 1));
    const ciphertext = decodeKey(entry.wrapped, 48);
    assert.equal(b64url(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad(host) }, key, ciphertext)), v.next_key);
    await assert.rejects(crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad(host) }, reusedPasswordKey, ciphertext));
    await assert.rejects(crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad('other') }, key, ciphertext));
  }
});

test('password policy counts normalized Unicode characters and requires a letter and digit', () => {
  assert.equal(validPassword('Cafe\u0301427'), false);
  assert.equal(validPassword(v.password), true);
  assert.equal(validPassword('123456789'), false);
  assert.equal(validPassword('abcdefghi'), false);
});

test('passwords with characters outside the shared Unicode version are rejected before NFC', async () => {
  for (const password of [...v.rejected_passwords, 'Password1\ud800']) {
    assert.equal(validPassword(password), false);
    await assert.rejects(passwordKeys(password, v.salt, v.server_id), /outside Unicode/);
  }
});
