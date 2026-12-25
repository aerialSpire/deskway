// What kind each entry of the device list is (web/static/js/models/device-kind.js): the one decision every page and the
// workspace use for a device's glyph, its place in the workspace and its touch keys.
//
//   node --test tests/unit/device-kind.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controllerGlyph, deviceGlyph, inWorkspace, isHandheld, isProxied, systemKeys } from '../../web/static/js/models/device-kind.js';

const devices = {
  // An older list without form is a computer.
  'computer without form': { os: 'linux' },
  computer: { os: 'macos', form: 'computer' },
  'phone turned on': { os: 'android', form: 'phone', access: 'adb', enabled: true },
  'phone found': { os: 'android', form: 'phone', access: 'adb' },
  'tablet turned off': { os: 'ipados', form: 'tablet', access: 'wda', enabled: false },
  emulator: { os: 'android', form: 'emulator', access: 'adb', enabled: true },
  simulator: { os: 'ios', form: 'simulator', access: 'wda', enabled: true },
  // A phone running the Deskway app is a device of the account itself.
  'phone with Deskway': { os: 'android', form: 'phone', access: 'native' },
};

test('each kind has its glyph, its way in, and its place', () => {
  const want = {
    'computer without form': ['linux', false, true, false],
    computer: ['macos', false, true, false],
    'phone turned on': ['phone', true, true, true],
    'phone found': ['phone', true, false, true],
    'tablet turned off': ['tablet', true, false, true],
    emulator: ['virtualDevice', true, true, true],
    simulator: ['virtualDevice', true, true, true],
    'phone with Deskway': ['phone', false, true, true],
  };
  for (const [name, d] of Object.entries(devices)) {
    assert.deepEqual([deviceGlyph(d), isProxied(d), inWorkspace(d), isHandheld(d)], want[name], name);
  }
  assert.equal(isHandheld(undefined), false);
  for (const [os, form, keys] of [['android', 'phone', 3], ['ios', 'phone', 1], ['ipados', 'tablet', 1], ['macos', 'computer', 0]]) assert.equal(systemKeys({ os, form }).length, keys, os);
});

test('a login without a form is named by its default name', () => {
  for (const [name, glyph] of [['iPhone', 'phone'], ['Chrome on Android', 'phone'], ['iPad Safari', 'phone'], ['Edge on Windows', 'laptop'], ['', 'laptop']]) {
    assert.equal(controllerGlyph(name), glyph, name);
  }
});
