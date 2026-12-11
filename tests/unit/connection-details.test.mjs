import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectionMethod } from '../../web/static/js/session/connection-methods.js';

test('each relay path filters URLs without changing the offered credentials', () => {
  const urls = ['stun:example.test', 'turn:example.test?transport=udp',
    'turn:example.test?transport=tcp', 'turns:example.test?transport=tcp'];
  const ice = [{ urls, username: 'relay', credential: 'credential' }, { urls: 'turn:other.test' }];
  for (const [id, index, unavailable] of [['relay-udp', 1, 'noUdp'], ['relay-tls', 3, 'noTls']]) {
    const { path } = connectionMethod(id);
    assert.deepEqual(path(ice).configuration, { iceTransportPolicy: 'relay', iceServers: [{ ...ice[0], urls: [urls[index]] }] });
    assert.deepEqual(path([ice[1]]), { unavailable });
  }
  assert.equal(connectionMethod('standard').path(ice).configuration.iceServers, ice);
  assert.equal(ice[0].urls.length, 4);
});
