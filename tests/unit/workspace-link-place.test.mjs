import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkPlace } from '../../web/static/js/workspace/link-place.js';

test('a terminal link opens on the computer when only it reaches the address, else on this device', () => {
  for (const [url, place] of [
    ['http://localhost:3000/', 'computer'], ['http://app.localhost/', 'computer'], ['http://printer.local/', 'computer'],
    ['http://127.0.0.1:8080/', 'computer'], ['http://0.0.0.0:5173/', 'computer'], ['http://[::1]:8000/', 'computer'],
    ['http://10.1.2.3/', 'computer'], ['http://172.16.0.9/', 'computer'], ['http://172.31.255.1/', 'computer'], ['http://192.168.1.20/', 'computer'],
    ['http://169.254.10.1/', 'computer'], ['http://100.101.102.103/', 'computer'], ['http://[fd12:3456::1]/', 'computer'], ['http://[fe80::1]/', 'computer'],
    ['http://intranet/', 'computer'],
    ['https://example.com/', 'device'], ['http://172.32.0.1/', 'device'], ['http://8.8.8.8/', 'device'], ['https://[2001:db8::1]/', 'device'],
    ['http://100.128.0.1/', 'device'],
  ]) assert.equal(linkPlace(new URL(url)), place, url);
});
