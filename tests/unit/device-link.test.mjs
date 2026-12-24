// Two entries of one physical device (web/static/js/models/device-link.js): which one is the other, and what can be
// used in place of one that is offline.
//
//   node --test tests/unit/device-link.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkedTo, standIn } from '../../web/static/js/models/device-link.js';

const link = (device, auto = false) => ({ device, preferred: true, auto });
const own = { id: 'own', form: 'phone', access: 'native', online: true };
const usb = { id: 'usb', form: 'phone', access: 'adb', enabled: true, online: false };

test('the other entry stands in only while this one is offline and it can be used', () => {
  const cases = [
    ['by itself', { ...usb, link: link('own', true) }, [own], { device: own, auto: true }],
    ['offered', { ...usb, link: link('own') }, [own], { device: own, auto: false }],
    ['this one is there', { ...usb, online: true, link: link('own', true) }, [own], null],
    ['both are offline', { ...usb, link: link('own', true) }, [{ ...own, online: false }], null],
    ['the other is turned off', { ...own, online: false, link: link('usb', true) }, [{ ...usb, online: true, enabled: false }], null],
    ['the other is not listed', { ...usb, link: link('own', true) }, [], null],
    ['not linked', usb, [own], null],
    ['no device', undefined, [own], null],
  ];
  for (const [name, device, devices, want] of cases) assert.deepEqual(standIn(device, devices), want, name);
  assert.equal(linkedTo({ ...usb, link: link('own') }, [usb, own]), own);
});
