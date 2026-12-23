// What kind each entry of the device list is (web/static/js/models/device-kind.js): the one decision every page and the
// workspace use for a device's glyph, its place in the workspace, its touch keys and the shape of its screen.
//
//   node --test tests/unit/device-kind.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controllerGlyph, deviceGlyph, inWorkspace, isHandheld, isProxied, screenRatio, systemKeys } from '../../web/static/js/models/device-kind.js';

const portrait = { id: '0', w: 1080, h: 2400, primary: true };
const devices = {
  // An older list without form is a computer.
  'computer without form': { os: 'linux' },
  computer: { os: 'macos', form: 'computer', displays: [{ id: '1', w: 2560, h: 1600, primary: true }] },
  'phone turned on': { os: 'android', form: 'phone', access: 'adb', enabled: true, displays: [portrait] },
  'phone found': { os: 'android', form: 'phone', access: 'adb' },
  'tablet turned off': { os: 'ipados', form: 'tablet', access: 'wda', enabled: false, displays: [{ id: '0', w: 0, h: 0 }] },
  emulator: { os: 'android', form: 'emulator', access: 'adb', enabled: true, displays: [{ id: '1', w: 720, h: 1280 }, { ...portrait, id: '2' }] },
  simulator: { os: 'ios', form: 'simulator', access: 'wda', enabled: true },
  // A phone running the Deskway app is a device of the account itself.
  'phone with Deskway': { os: 'android', form: 'phone', access: 'native', displays: [portrait] },
};

test('each kind has its glyph, its way in, its place and its screen shape', () => {
  const want = {
    'computer without form': ['linux', false, true, false, null],
    computer: ['macos', false, true, false, null],
    'phone turned on': ['phone', true, true, true, '1080 / 2400'],
    'phone found': ['phone', true, false, true, null],
    'tablet turned off': ['tablet', true, false, true, null],
    emulator: ['virtualDevice', true, true, true, '1080 / 2400'],
    simulator: ['virtualDevice', true, true, true, null],
    'phone with Deskway': ['phone', false, true, true, '1080 / 2400'],
  };
  for (const [name, d] of Object.entries(devices)) {
    assert.deepEqual([deviceGlyph(d), isProxied(d), inWorkspace(d), isHandheld(d), screenRatio(d)], want[name], name);
  }
  assert.equal(screenRatio(devices.emulator, devices.emulator.displays[0]), '720 / 1280', 'a chosen display');
  assert.equal(isHandheld(undefined), false);
  for (const [os, form, keys] of [['android', 'phone', 3], ['ios', 'phone', 1], ['ipados', 'tablet', 1], ['macos', 'computer', 0]]) assert.equal(systemKeys({ os, form }).length, keys, os);
});

test('a login without a form is named by its default name', () => {
  for (const [name, glyph] of [['iPhone', 'phone'], ['Chrome on Android', 'phone'], ['iPad Safari', 'phone'], ['Edge on Windows', 'laptop'], ['', 'laptop']]) {
    assert.equal(controllerGlyph(name), glyph, name);
  }
});
