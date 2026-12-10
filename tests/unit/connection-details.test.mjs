import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.matchMedia = () => ({ matches: false });
globalThis.document = { getElementById: () => null };

const { panelActions } = await import('../../web/static/js/views/session/connection-details.js');

test('connection details show actions for the path and video readings', () => {
  const direct = { route: 'direct', relayOnly: false, canRelay: true, reprobe: true, hasVideo: true };
  for (const [name, sample, relay, reprobe] of [
    ['direct with TURN and video', {}, 'use', true],
    ['direct without TURN', { canRelay: false }, null, true],
    ['automatic relay path', { route: 'relay' }, null, true],
    ['forced relay path', { route: 'relay', relayOnly: true, canRelay: false }, 'auto', true],
    ['path not known yet', { route: 'connected', hasVideo: false }, null, false],
    ['host without the capability', { reprobe: false }, 'use', false],
    ['no video readings', { hasVideo: false }, 'use', false],
  ]) {
    assert.deepEqual(panelActions({ ...direct, ...sample }), { relay, reprobe }, name);
  }
});
