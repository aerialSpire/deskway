import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crumbs, decodeName, displayName, entryActions, permissions, typedLocation } from '../../web/static/js/models/file-listing.js';

const key = (name) => Buffer.from(name).toString('base64url');

globalThis.document = {
  getElementById: () => null, addEventListener() {},
  createElement: () => ({ append() {}, addEventListener() {}, setAttribute() {} }),
};
globalThis.matchMedia = () => ({ matches: false });
const { FilesView } = await import('../../web/static/js/tools/files/files-view.js');
const { FileEditor } = await import('../../web/static/js/tools/files/file-editor.js');

function filesView() {
  const entries = [];
  const view = Object.assign(Object.create(FilesView.prototype), {
    selected: new Map(),
    device: { id: 'computer' },
    selection: {},
    generation: 0,
    editor: { close() {} },
    onContent() {}, onControls() {}, connected: () => true,
    el: { hidden: false },
    list: {},
    upload: {}, searchBar: {}, preview: { reset() {}, resetThumbnails() {} },
    footer: { replaceChildren() {} },
    observer: { disconnect() {} },
    rows: {
      append: (...rows) => entries.push(...rows),
      replaceChildren: () => { entries.length = 0; },
      get childElementCount() { return entries.length; },
    },
    drawPath() {},
    showNotice() {},
    loading: { start() {}, end() {} },
    update() {},
    row: ({ name }) => displayName(name),
  });
  return { view, entries };
}

// A file manager whose replies the test gives, in order.
function manager(view) {
  const requests = [];
  view.manager = {
    ready: true,
    request: (t, fields) => new Promise((resolve) => requests.push({ message: { t, ...fields }, resolve })),
  };
  const listing = (path, rows, cursor) => requests.shift().resolve({ dir: { path, stamp: 's' }, rows: rows.map((name) => ({ entry: { name: key(name) } })), count: rows.length, cursor });
  return { requests, listing };
}

const sort = { by: 'name', direction: 'asc' };
const list = (path, cursor) => ({ t: 'list', path, cursor, sort, hidden: false, folders_only: false });

test('a listing keeps the returned path and appends the next page using its cursor', async () => {
  const path = [key('home')];
  const { view, entries } = filesView();
  Object.assign(view, { sort, hidden: false });
  const { requests, listing } = manager(view);
  let firstContent = false;
  view.onContent = () => { firstContent = true; };
  const flush = () => new Promise(setImmediate);

  const first = view.load();
  await flush();
  assert.deepEqual(requests[0].message, list(undefined, undefined));
  listing(path, ['a'], 'next');
  await first;
  assert.equal(firstContent, true);
  assert.deepEqual(view.path, path);
  const second = view.load(view.cursor);
  await flush();
  assert.deepEqual(requests[0].message, list(path, 'next'));
  listing(path, ['b']);
  await second;
  assert.deepEqual(entries, ['a', 'b']);
  assert.equal(view.cursor, undefined);
});

test('a refresh asked during an automatic page waits for it and runs before navigation', async () => {
  const { view } = filesView();
  const path = [key('home')];
  Object.assign(view, { sort, hidden: false, path, cursor: 'next', listed: true });
  const { requests, listing } = manager(view);
  const flush = () => new Promise(setImmediate);

  const page = view.next();
  await flush();
  const refresh = view.uploaded(path);
  const navigation = view.open([]);
  assert.deepEqual(requests.map(({ message }) => message), [list(path, 'next')]);
  listing(path, [], 'another-page');
  await page;
  await flush();
  assert.deepEqual(requests.map(({ message }) => message), [list(path, undefined)]);
  listing(path, []);
  await refresh;
  await flush();
  assert.deepEqual(requests.map(({ message }) => message), [list([], undefined)]);
  listing([], []);
  await navigation;
  assert.equal(requests.length, 0);
});

test('navigation drops an automatic page that has yet to start', async () => {
  const { view } = filesView();
  Object.assign(view, { sort, hidden: false, cursor: 'next' });
  const { requests, listing } = manager(view);
  view.next();
  const navigation = view.open([]);
  await new Promise(setImmediate);
  assert.deepEqual(requests.map(({ message }) => message), [list([], undefined)]);
  listing([], []);
  await navigation;
});

test('an upload refreshes the listing without closing the unsaved editor', async () => {
  const { view, entries } = filesView();
  const path = [key('home')];
  Object.assign(view, { sort, hidden: false, path, listed: true });
  const { listing } = manager(view);
  view.editor = new FileEditor(view);
  const draft = { input: { value: 'unsaved draft' }, value: 'original' };
  view.editor.editor = draft;
  view.uploaded(path);
  await new Promise(setImmediate);
  listing(path, ['new.txt']);
  await view.queue;
  assert.deepEqual(entries, ['new.txt']);
  assert.equal(view.editor.editor, draft);
  assert.equal(draft.input.value, 'unsaved draft');
});

test('a closed manager channel reopens on the same workspace and keeps the current folder', () => {
  const { view } = filesView();
  const channels = [];
  const opened = [];
  const content = {};
  const path = [key('home')];
  Object.assign(view, { path, started: true, transfers: { next() {} }, loadPlaces() {},
    createContent() { this.content = content; }, open(folder) { opened.push(folder); } });
  const workspace = { openFileManager() {
    const channel = new EventTarget();
    channel.readyState = 'connecting';
    channels.push(channel);
    return channel;
  } };
  view.connect(workspace);
  channels[0].readyState = 'open';
  channels[0].dispatchEvent(new Event('open'));
  channels[0].readyState = 'closed';
  channels[0].dispatchEvent(new Event('close'));
  assert.equal(channels.length, 2);
  assert.equal(view.content, content);
  assert.equal(view.workspace, workspace);
  channels[1].readyState = 'open';
  channels[1].dispatchEvent(new Event('open'));
  assert.equal(view.ready, true);
  assert.deepEqual(opened, [path, path]);
});

test('an idle content stream releases its slot and a closed channel can reopen', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { view } = filesView();
  const channels = [];
  view.manager = { ready: true };
  view.workspace = { openFileContent() {
    const channel = new EventTarget();
    Object.assign(channel, {
      readyState: 'connecting', sent: [],
      open() { this.readyState = 'open'; this.dispatchEvent(new Event('open')); },
      close() { this.readyState = 'closed'; this.dispatchEvent(new Event('close')); },
      send(data) { this.sent.push(JSON.parse(data)); },
      receive(data) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); },
    });
    channels.push(channel);
    return channel;
  } };
  const opening = view.openContent();
  const [first] = channels;
  first.open();
  const content = await opening;
  const idle = content.range('handle', 0, 16);
  const rejected = assert.rejects(idle.read(), { why: 'timeout' });
  const next = content.range('handle', 16, 16);
  const nextResult = assert.rejects(next.read(), { why: 'disconnected' });
  await Promise.resolve();
  t.mock.timers.tick(30_000);
  await rejected;
  assert.equal(first.readyState, 'open');
  assert.deepEqual(first.sent.map(({ t, id }) => [t, id]), [['range', 1], ['cancel', 1]]);
  first.receive({ t: 'timeout', id: 1 });
  assert.deepEqual(first.sent.map(({ t, id }) => [t, id]), [['range', 1], ['cancel', 1], ['range', 2]]);
  first.close();
  await nextResult;
  const reopening = view.openContent();
  assert.equal(channels.length, 2);
  channels[1].open();
  assert.notEqual(await reopening, content);
});
test('file names escape controls and preserve the encoded name for operations', () => {
  for (const [name, visible] of [
    ['中文', '中文'],
    ['  a  b  ', '  a  b  '],
    ['log\n\u202ereport', 'log\\u{a}\\u{202e}report'],
    ['a\\xff', 'a\\\\xff'],
    ['<img src=x>', '<img src=x>'],
    [Buffer.from([97, 255]), 'a\\xff'],
  ]) {
    assert.equal(displayName(key(name)), visible);
    if (typeof name === 'string') assert.equal(decodeName(key(name)).value, name);
    else assert.equal(decodeName(key(name)).value, undefined);
  }
});

test('breadcrumbs use encoded prefixes from the root through the current folder', () => {
  const home = key('home');
  const raw = key(Buffer.from([255]));
  assert.deepEqual(crumbs([]), [{ label: '/', path: [] }]);
  assert.deepEqual(crumbs([home, raw]), [
    { label: '/', path: [] },
    { label: 'home', path: [home] },
    { label: '\\xff', path: [home, raw] },
  ]);
});

test('entry menus and permissions use the entry kind and the host’s mode', () => {
  for (const [kind, opens, mode, expected, actions] of [
    ['folder', undefined, 0o1777, 'drwxrwxrwt', ['open', 'rename', 'delete']],
    ['file', undefined, 0o4640, '-rwSr-----', ['rename', 'delete']],
    ['link', true, 0o777, 'lrwxrwxrwx', ['open', 'rename', 'delete']],
    ['link', false, 0o777, 'lrwxrwxrwx', ['rename', 'delete']],
    ['special', undefined, 0o600, '?rw-------', ['rename', 'delete']],
  ]) {
    assert.deepEqual(entryActions({ kind, opens }), actions);
    assert.equal(permissions({ kind, mode }), expected);
  }
});

test('a path is typed without Windows\' verbatim prefix unless a part needs it', () => {
  for (const [absolute, typed] of [
    ['\\\\?\\C:\\projects\\a b', 'C:\\projects\\a b'],
    ['\\\\?\\UNC\\nas\\share\\dir', '\\\\nas\\share\\dir'],
    ['\\\\?\\C:\\x\\build.', '\\\\?\\C:\\x\\build.'],
    ['\\\\?\\C:\\x\\trailing \\y', '\\\\?\\C:\\x\\trailing \\y'],
    ['/home/lin/Downloads', '/home/lin/Downloads'],
  ]) assert.equal(typedLocation(absolute), typed, absolute);
});
