import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, locating } from '../../web/static/js/core/here.js';
import { pathTokens, resolvePathLink } from '../../web/static/js/ui/terminal/terminal-path.js';
import { socket } from '../../web/static/js/core/net.js';
import { CAPS, Control, Signal } from '../../web/static/js/core/proto.js';

test('terminal paths keep their exact clickable span, separate neighbours and strip source coordinates', () => {
  const line = 'see ./foo ./bar.html:20:4 [notes.md](notes.md) "测试 1.txt" C:\\My Docs\\one.htm /tmp/a.pdf C:\\Temp\\shots\\ /tmp/out/';
  assert.deepEqual([...pathTokens(line)].map(({ path, index, length }) => [path, line.slice(index, index + length)]), [
    ['./foo', './foo'], ['./bar.html', './bar.html:20:4'], ['notes.md', 'notes.md'], ['测试 1.txt', '测试 1.txt'],
    ['C:\\My Docs\\one.htm', 'C:\\My Docs\\one.htm'], ['/tmp/a.pdf', '/tmp/a.pdf'],
    ['C:\\Temp\\shots\\', 'C:\\Temp\\shots\\'], ['/tmp/out/', '/tmp/out/'],
  ]);
  for (const text of ['[Docs](C:/work/Docs (old))', '(C:/work/Docs (old))', 'file:///C:/work/Docs%20(old)']) {
    assert.deepEqual([...pathTokens(text)].map(item => item.path), ['C:/work/Docs (old)']);
  }
  assert.deepEqual([...pathTokens('https://example.org/a.md app://foo/a.txt file://server/tmp/a.pdf')], []);
});

test('a wrapped path preserves real spaces and only retries a missing file', async () => {
  const text = '(C:/My Documents/build-  3.zip)';
  const positions = Array.from(text, (_, i) => ({ y: i < text.indexOf('  ') ? 1 : 2 }));
  const [word] = pathTokens(text, positions);
  assert.equal(word.joined, 'C:/My Documents/build-3.zip');
  const asked = [];
  const found = await resolvePathLink(word, async path => { asked.push(path); return {}; });
  assert.equal(found.path, 'C:/My Documents/build-  3.zip');
  await assert.rejects(resolvePathLink(word, async path => { asked.push(path); throw { why: 'denied' }; }), { why: 'denied' });
  assert.deepEqual(asked, [word.path, word.path]);
});

test('a socket can use the direct path before ICE, with or without names', async () => {
  const sent = [];
  socket.sendNow = message => sent.push(message);
  let candidates;
  globalThis.RTCPeerConnection = class {
    createDataChannel() {}
    createOffer() {}
    close() {}
    setLocalDescription() {
      for (const candidate of candidates) this.onicecandidate({ candidate });
      this.onicecandidate({ candidate: null });
    }
  };
  for (const [input, names] of [
    [[], []],
    [[{ address: '192.0.2.7' }, { address: '2001:db8::2' }], []],
    [[{ type: 'relay', address: 'x.local' }, { address: 'bad.example.local' }], []],
    [[{ address: 'ABC.LOCAL.' }, { address: 'abc.local' }, { candidate: 'candidate:a 1 udp 1 b.local 123 typ host' }], ['abc.local', 'b.local']],
  ]) {
    candidates = input;
    const pending = locate();
    assert.deepEqual(sent.shift(), { type: Signal.LOCATE, where: ['direct'] });
    await pending;
    assert.deepEqual(sent.splice(0), names.length ? [{ type: Signal.LOCATE, where: ['direct', ...names] }] : []);
  }
  const pending = locate();
  locating(false);
  await pending;
  await locate();
  assert.deepEqual(sent.map(m => m.where), [['direct'], []]);
});

test('a here terminal offers only local actions and never requests a desktop', async () => {
  const opened = [], requests = [], desktops = [];
  globalThis.window = { open: url => opened.push(url) };
  globalThis.document = {
    getElementById: () => null, addEventListener() {},
    createElement: () => ({ append() {}, addEventListener() {}, setAttribute() {} }),
  };
  globalThis.matchMedia = () => ({ matches: false });
  const { terminalLinks } = await import('../../web/static/js/tools/terminal/links.js');
  const channel = { caps: new Set([CAPS.DESK, CAPS.INPUT]), send: m => requests.push(m.t) };
  let reply;
  const device = { here: true };
  const source = { link: () => ({ device, channel, on: (_, fn) => { reply = fn; return () => {}; } }) };
  const links = terminalLinks({ root: document.createElement(), source, openedOn: device => desktops.push(device.id) });
  const row = { computer: 'first', wire: 1 };
  for (const text of ['http://localhost:3000', 'http://[::1]', 'http://printer.local', 'https://example.com']) {
    const link = { url: new URL(text), text };
    assert.deepEqual(links.choices(link, row).map(c => c.label), ['terminal.openHere', 'terminal.copyLink']);
    links.open(link, { row });
    assert.deepEqual(opened.splice(0), [link.url.href]);
    assert.equal(requests.includes(Control.OPEN_TERMINAL_URL), false);
    assert.deepEqual(desktops, []);
  }

  const link = { url: new URL('http://localhost'), text: 'http://localhost' };
  device.here = false;
  channel.caps.delete(CAPS.INPUT);
  const limited = links.choices(link, row);
  assert.equal(limited[0].ask, true);
  assert.deepEqual(limited.map(c => c.label), ['terminal.openHere', 'terminal.copyLink']);
  channel.caps.add(CAPS.INPUT);
  const [remote] = links.choices(link, row);
  assert.equal(remote.ask, true);
  assert.equal(links.choices({ url: new URL('https://example.com') }, row)[0].ask, true);
  assert.equal(links.choices(link, undefined)[0].ask, true);
  device.here = true;
  remote.run();
  assert.deepEqual(opened, [link.url.href]);
  assert.deepEqual(requests, []);
  device.here = false;
  channel.send = message => { requests.push(message); return true; };
  remote.run();
  device.here = true;
  reply({ event: Control.OPEN_TERMINAL_URL_RESULT, value: { seq: requests[0].seq, ok: true } });
  assert.deepEqual(desktops, []);
});
