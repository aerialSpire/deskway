import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crumbs, decodeName, displayName, entryActions, permissions, typedLocation } from '../../web/static/js/models/file-listing.js';

const key = (name) => Buffer.from(name).toString('base64url');

globalThis.document = {
  getElementById: () => null, addEventListener() {},
  createElement: () => ({ append() {}, addEventListener() {}, setAttribute() {} }),
};
globalThis.matchMedia = () => ({ matches: false });
const { entryReference, FileSelection } = await import('../../web/static/js/tools/files/selection.js');
const { FilesView } = await import('../../web/static/js/tools/files/files-view.js');
const { FileCommands } = await import('../../web/static/js/tools/files/file-commands.js');
const { FileEditor } = await import('../../web/static/js/tools/files/file-editor.js');

function filesView() {
  const entries = [];
  const view = Object.assign(Object.create(FilesView.prototype), {
    entries: new FileSelection(), history: [], columns: { head: {}, draw() {} }, count: 0,
    device: { id: 'computer' },
    selection: {}, folderMenu: { close() {} }, details: { render() {} },
    generation: 0,
    editor: { close() {} },
    onControls() {}, connected: () => true,
    el: { hidden: false },
    list: { scrollTop: 0, contains: () => false },
    upload: {}, searchBar: {}, searchInput: {}, preview: { reset() {}, resetThumbnails() {} },
    footer: { replaceChildren() {} },
    observer: { disconnect() {} },
    rows: {
      append: (...rows) => entries.push(...rows),
      replaceChildren: () => { entries.length = 0; },
    },
    drawPath() {},
    showNotice() {},
    loading: { start() {}, end(done) { done?.(); } },
    update() {},
    row: ({ name }) => displayName(name),
  });
  view.commands = new FileCommands(view);
  return { view, entries };
}

// A file manager whose replies the test gives, in order.
function manager(view) {
  const requests = [];
  view.manager = {
    ready: true,
    request: (t, fields) => new Promise((resolve, reject) => requests.push({ message: { t, ...fields }, resolve, reject })),
  };
  const listing = (path, rows, cursor) => requests.shift().resolve({ dir: { path, stamp: 's' }, rows: rows.map((name) => ({ entry: { name: key(name) } })), count: rows.length, cursor });
  return { requests, listing };
}

const sort = { by: 'name', direction: 'asc' };
const list = (path, cursor) => ({ t: 'list', path, ...(cursor && { cursor }), sort, hidden: false, folders_only: false });

test('only folder listings show the column header when navigating to and from drives', () => {
  const { view } = filesView();
  const drive = { path: [key('C:')] };
  view.commit(drive);
  assert.equal(view.columns.head.hidden, false);
  view.commit(undefined, { roots: true });
  assert.equal(view.columns.head.hidden, true);
  view.commit(drive);
  assert.equal(view.columns.head.hidden, false);
});

test('a listing keeps the returned path and appends the next page using its cursor', async () => {
  const path = [key('home')];
  const { view, entries } = filesView();
  Object.assign(view, { sort, hidden: false });
  const { requests, listing } = manager(view);
  const flush = () => new Promise(setImmediate);

  const first = view.open();
  await flush();
  assert.deepEqual(requests[0].message, list(undefined, undefined));
  listing(path, ['a'], 'next');
  await first;
  assert.deepEqual(entries, ['a']);
  assert.equal(view.cursor, 'next');
  assert.deepEqual(view.path, path);
  const second = view.next();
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
  view.commands.pending = { kind: 'move', entries: [] };
  channels[0].readyState = 'closed';
  channels[0].dispatchEvent(new Event('close'));
  assert.equal(view.commands.pending, null);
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

test('history and actions use the same fresh directory and entry reference', () => {
  const entries = (path, directory, stamp) => {
    const model = new FileSelection();
    const box = { closest: () => ({ classList: { toggle() {} } }) };
    const row = { entry: { name: key('README.md') }, stamp };
    row.ref = entryReference({ path, stamp: directory }, row);
    model.add(row, box);
    return { model, row, box };
  };
  const path = [key('projects'), key('deskway')];
  const before = entries(path, 'dir', 'file');
  before.model.toggle(before.box.entryId);
  const { selected, anchor } = before.model.snapshot();
  for (const [where, directory, stamp, matches] of [
    [path, 'dir', 'file', true], [path.slice(0, 1), 'dir', 'file', false],
    [path, 'changed', 'file', false], [path, 'dir', 'changed', false], [path, 'dir', '', false], [path, '', 'file', false],
  ]) {
    const { model, row, box } = entries(where, directory, stamp);
    model.replace(selected, anchor);
    assert.equal(box.checked, matches);
    assert.equal(model.anchor, matches ? box.entryId : undefined);
    assert.equal(model.rows[0], matches ? row : undefined);
  }
});

test('Back stages every saved page and retains the current folder on failure', async () => {
  const { view, entries } = filesView();
  const { requests, listing } = manager(view);
  const path = [key('one')], other = [key('two')];
  const flush = () => new Promise(setImmediate);
  Object.assign(view, { sort, hidden: true });
  const first = view.open(path);
  await flush();
  listing(path, ['a', 'b', 'c']);
  await first;
  view.list.scrollTop = 57;
  const second = view.open(other, { sort: { ...sort, direction: 'desc' }, hidden: false });
  await flush();
  listing(other, ['d']);
  await second;
  const previous = view.history.at(-1);
  for (const fail of [true, false]) {
    const back = view.open(previous.path, { previous });
    await flush();
    assert.equal(requests[0].message.hidden, true);
    assert.deepEqual(requests[0].message.sort, sort);
    listing(path, ['a'], 'more');
    await flush();
    assert.deepEqual(entries, ['d']);
    assert.equal(view.history.at(-1), previous);
    if (fail) requests.shift().reject({ why: 'denied' });
    else listing(path, ['b', 'c']);
    await back;
    assert.deepEqual(view.path, fail ? other : path);
    assert.equal(view.history.length, fail ? 1 : 0);
    assert.deepEqual(entries, fail ? ['d'] : ['a', 'b', 'c']);
  }
  assert.equal(view.list.scrollTop, 57);
});

test('reveal finds a later page and selects only the offered entry', async () => {
  const path = [key('home')], name = key('item');
  for (const [dirStamp, stamp, expected] of [['s', 'old', true], ['s', 'new', false], ['changed', 'old', false], ['', '', false]]) {
    const { view } = filesView();
    const { requests, listing } = manager(view);
    const dir = { path, stamp: 's' };
    const fresh = { entry: { name }, stamp: 'old' };
    let scrolled;
    view.row = (entry, row, parent) => {
      row.ref = entryReference(parent, row);
      view.entries.add(row, { closest: () => ({ classList: { toggle() {} } }) });
      return { scrollIntoView() { scrolled = row; } };
    };
    view.renderSelection = () => {};
    const open = view.open(path, { reveal: { dir: { path, stamp: dirStamp }, entry: name, stamp } });
    await new Promise(setImmediate);
    listing(path, ['other'], 'more');
    await new Promise(setImmediate);
    requests.shift().resolve({ dir, rows: [fresh], count: 2 });
    await open;
    assert.equal(scrolled, fresh);
    assert.deepEqual(view.selectedRows(), expected ? [fresh] : []);
  }
});

test('paste is scoped to a directory and consumes only the cut that actually completed', async () => {
  let finish;
  const dir = { path: ['destination'], stamp: 'there' };
  const commands = new FileCommands({ ready: true, dir, actions: {
    mutate: (_, op) => {
      assert.deepEqual(op.target, dir);
      return new Promise(resolve => { finish = state => resolve({ state }); });
    },
  } });
  const cut = { kind: 'move', entries: [{ dir: { path: [], stamp: 'here' }, entry: 'file', stamp: 'stamp' }] };
  commands.pending = cut;
  for (const field of ['roots', 'query', 'queue']) {
    commands.view[field] = true;
    assert.equal(commands.canPaste, false);
    commands.view[field] = false;
  }
  for (const state of ['failed', 'cancelled', 'partial']) {
    const request = commands.paste();
    assert.equal(commands.canPaste, false);
    finish(state);
    await request;
    assert.equal(commands.pending, cut);
  }
  const request = commands.paste();
  const copy = commands.pending = { ...cut, kind: 'copy' };
  finish('done');
  await request;
  assert.equal(commands.pending, copy);
  commands.pending = cut;
  const retry = commands.paste();
  finish('done');
  await retry;
  assert.equal(commands.canPaste, false);
});

test('only approved local files auto-launch, previews and explicit remote launches stay distinct', async () => {
  const { view } = filesView();
  const events = [];
  const row = { entry: { name: key('photo.jpg') }, ref: { stamp: 'version' }, open_default: true, preview: 'image' };
  view.hasCap = cap => cap === 'desk';
  view.manager = { request: async (message, { entry }) => { assert.equal(entry, row.ref); events.push(message); } };
  view.showDesktop = () => events.push('desktop');
  view.preview.show = () => events.push('preview');
  const present = () => { events.push('surface'); return true; };
  view.device.here = true;
  await view.openFile(row, { present });
  assert.deepEqual(events.splice(0), ['open_default']);
  await view.openFile(row, { action: 'preview' });
  await view.openFile({ ...row, open_default: false });
  assert.deepEqual(events.splice(0), ['preview', 'preview']);
  view.hasCap = cap => cap === 'desk' || cap === 'file-browser';
  await view.openFile({ ...row, open_default: false });
  await view.openFile(row, { action: 'reveal' });
  await view.openFile(row, { action: 'preview' });
  assert.deepEqual(events.splice(0), ['reveal_entry', 'reveal_entry', 'preview']);
  view.device.here = false;
  view.terminals = { openedOn: device => { assert.equal(device, view.device); events.push('confirmed'); } };
  await view.openFile(row, { action: 'preview', present });
  await view.openFile(row, { action: 'native', present });
  await view.openFile(row, { action: 'native' });
  assert.deepEqual(events.splice(0), ['surface', 'preview', 'open_default', 'confirmed', 'open_default', 'desktop']);
  view.device.here = true;
  view.manager.request = async () => { throw Error('no viewer'); };
  await view.openFile(row, { present });
  assert.deepEqual(events, ['surface', 'preview']);
});

test('a preview reports the bytes read and aborts the pending range on close', async () => {
  const { FileContent } = await import('../../web/static/js/session/file-content.js');
  const abort = new AbortController(), events = [];
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(3)); },
    cancel() { events.push('cancel'); },
  });
  const source = { range: () => stream.getReader() };
  await assert.rejects(FileContent.prototype.bytes.call(source, 'file', 6, {
    signal: abort.signal, progress(done, total) { events.push([done, total]); abort.abort(); },
  }), { name: 'AbortError' });
  assert.deepEqual(events, [[3, 6], 'cancel']);
  assert.equal(stream.locked, false);
});
