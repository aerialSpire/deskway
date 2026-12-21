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

test('a path inside Chinese prose is read without the sentence around it', () => {
  const readings = (line) => [...pathTokens(line)].map(({ paths }) => paths.map(({ path }) => path));
  for (const [line, expected] of [
    ['收到，正面就用这一版定稿：C:\\Temp\\拼图v4\\正面定稿.png', [['C:\\Temp\\拼图v4\\正面定稿.png']]],
    ['已保存，路径：/tmp/out/a.png。', [['/tmp/out/a.png']]],
    ['见（C:\\资料（旧）\\a.txt）。', [['C:\\资料（旧）\\a.txt']]],
    ['文件在：C:\\a.png，请查看「~/notes.md」', [['C:\\a.png，请查看', 'C:\\a.png'], ['~/notes.md']]],
    ['C:/资料（旧）/a.png', [['C:/资料（旧）/a.png']]],
  ]) assert.deepEqual(readings(line), expected, line);
});

test('a path is read whole across a row break, as written, then with padding or spaces removed', () => {
  const read = (text, breaks) => [...pathTokens(text, undefined, breaks)].map(({ path, paths }) => [path, paths.map(p => p.path)]);
  const broken = 'see C:\\Temp\\shots\\2.png then';
  const at = broken.indexOf('2.png');
  for (const [text, breaks, readings] of [
    [broken, [at], [['C:\\Temp\\shots\\', ['C:\\Temp\\shots\\2.png', 'C:\\Temp\\shots\\']], ['2.png', ['C:\\Temp\\shots\\2.png', '2.png']]]],
    ['C:\\T\\report.zipnext', [7, 15], [['C:\\T\\re', ['C:\\T\\report.zipnext', 'C:\\T\\report.zip', 'C:\\T\\re']],
      ['port.zip', ['C:\\T\\report.zipnext', 'C:\\T\\report.zip', 'port.zipnext', 'port.zip']], ['port.zipnext', ['C:\\T\\report.zipnext', 'port.zipnext']]]],
    ['ready.C:\\Temp\\a.txt', ['ready.'.length], [['C:\\Temp\\a.txt', ['C:\\Temp\\a.txt']]]],
    ['C:\\Program Files', [], [['C:\\Program', ['C:\\Program', 'C:\\Program Files']]]],
    ['C:\\Program Files next', ['C:\\Program Files '.length - 1], [['C:\\Program', ['C:\\Program', 'C:\\Program Files']]]],
    ['C:\\Users\\me\\docs now', [], [['C:\\Users\\me\\docs', ['C:\\Users\\me\\docs', 'C:\\Users\\me\\docs now']]]],
    ['C:\\a b C:\\c', [], [['C:\\a', ['C:\\a']], ['C:\\c', ['C:\\c']]]],
  ]) assert.deepEqual(read(text, breaks), readings, text);

  const padded = '(C:/My Documents/build-  3.zip)';
  const positions = Array.from(padded, (_, i) => ({ y: i < padded.indexOf('  ') ? 1 : 2 }));
  assert.deepEqual([...pathTokens(padded, positions)][0].paths.map(p => p.path),
    ['C:/My Documents/build-  3.zip', 'C:/My Documents/build-3.zip']);
});

test('table path links cover only aligned fragments of a parenthesized file', () => {
  const first = 'abc  PNG (C:/work/report-';
  const read = second => {
    const positions = [first, second].flatMap((row, y) => Array.from(row, (_, x) => ({ x, y })));
    const text = first + second;
    return [...pathTokens(text, positions, [first.length])]
      .filter(item => item.path === 'C:/work/report-final.png')
      .map(item => text.slice(item.index, item.index + item.length));
  };
  assert.deepEqual(read('d    final.png)'), ['C:/work/report-', 'final.png']);
  assert.deepEqual(read('d     final.png)'), []);
  assert.deepEqual(read('d    final.png'), []);
});

test('a path resolves to its first reading the computer has, and only a missing one moves on', async () => {
  const word = { paths: [{ path: 'whole' }, { path: 'part' }] };
  const asked = [];
  const answer = found => async path => { asked.push(path); if (path !== found) throw { why: 'not_found' }; return { path }; };
  assert.equal((await resolvePathLink(word, answer('whole'))).path, 'whole');
  assert.equal((await resolvePathLink(word, answer('part'))).path, 'part');
  await assert.rejects(resolvePathLink(word, answer('none')), { why: 'not_found' });
  await assert.rejects(resolvePathLink(word, async path => { asked.push(path); throw { why: 'denied' }; }), { why: 'denied' });
  assert.deepEqual(asked, ['whole', 'whole', 'part', 'whole', 'part', 'whole']);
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
