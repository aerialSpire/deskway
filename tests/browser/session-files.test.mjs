import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lit, q, words } from '../e2e/harness.mjs';
import { launch, assertTypingFocus, clickSteady, pickTab } from './harness.mjs';

async function openViewPanel(page, extra = 0) {
  await page.eval(`fixture.preparePanel(${lit({ extra })})`);
  await page.until("fixture.launchChannels.has('file-manager')", 'fixture file channel');
  await page.eval('fixture.openPanelFileManager()');
  await page.until("!!document.querySelector('.view-panel .view-segments')", 'view panel');
}

test('terminal file path actions and file offer cards use the Files view', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const path = './sample.png';
  const text = 'plain words';
  await load();
  await page.eval('fixture.terminalFiles(); window.pathCopies = []; Object.defineProperty(navigator, "clipboard", ' +
    '{ configurable: true, value: { writeText: async (text) => pathCopies.push(text) } })');
  await page.eval('fixture.write(' + lit(path + ' ' + text) + ')');
  await page.eval('fixture.selectOutput(' + lit(path) + ')');
  const items = "Array.from(document.querySelectorAll('.terminal-url-menu button'), (button) => button.textContent)";
  assert.deepEqual(await page.eval(items), ['Preview', 'Download', 'Show in Files', 'Copy']);
  await page.eval("document.querySelector('.terminal-url-menu button:last-child').click()");
  assert.deepEqual(await page.eval('pathCopies'), [path]);
  await page.eval('fixture.selectOutput(' + lit(path) + ')');
  await page.eval("document.querySelector('.terminal-url-menu button:nth-of-type(2)').click()");
  await page.until("fixture.fileEvents.some(([type]) => type === 'download')", 'selection download');
  assert.deepEqual(await page.eval('fixture.fileEvents[0]'), ['resolve', 'resolve-terminal-path', 1, path]);
  await page.eval('fixture.term.select(' + lit(path.length + 1) + ', 0, ' + lit(text.length) + ')');
  await page.eval("document.querySelector('.terminal-emulator').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))");
  assert.deepEqual(await page.eval(items), []);

  const hold = () => page.eval('fixture.term.clearSelection(); (() => {' +
    'const [clientX, clientY] = fixture.cell(2, 0);' +
    'document.querySelector(".xterm-screen").dispatchEvent(new PointerEvent("pointerdown", ' +
    '{ pointerId: 10, pointerType: "touch", clientX, clientY, bubbles: true })); })()');
  await hold();
  await page.until('(' + items + ').length === 4', 'touch path menu');
  await page.eval("document.querySelector('.terminal-url-menu button:last-child').click(); " +
    'document.querySelector(".xterm-screen").dispatchEvent(new PointerEvent("pointerup", ' +
    '{ pointerId: 10, pointerType: "touch", bubbles: true }));');
  assert.deepEqual(await page.eval('pathCopies'), [path, path]);
  await hold();
  await page.until('(' + items + ').length === 4', 'touch file actions');
  await page.eval("document.querySelector('.terminal-url-menu button:nth-of-type(3)').click()");
  await page.until("fixture.fileEvents.some(([type, , name]) => type === 'open' && name === 'sample.png')", 'reveal file');

  const windowsPath = 'C:\\fixture\\sample.png';
  const offer = { t: 'terminal-send-offer', id: 1, paths: [windowsPath] };
  const offeredName = await page.eval('fixture.fileEvents.length = 0; fixture.hostMessage(' + lit(offer) + '); ' +
    "document.querySelector('.terminal-send-note bdi').textContent");
  assert.equal(offeredName, 'sample.png');
  await page.until("document.querySelector('.terminal-send-note')?.textContent.includes('Preview')", 'previewable offer');
  assert.equal(await page.eval("fixture.fileEvents.some(([type]) => type === 'download' || type === 'preview')"), false);
  assert.equal(await page.eval("document.querySelector('.terminal-send-note bdi').title"), windowsPath);
  await page.eval("document.querySelector('.terminal-send-note button').click()");
  await page.until("fixture.fileEvents.some(([type]) => type === 'download')", 'offer save');
  assert.deepEqual(await page.eval("fixture.fileEvents.find(([type]) => type === 'download')"),
    ['download', 'sample.png', ['C:', 'fixture'], 'file', true]);
  assert.deepEqual(await page.eval("fixture.fileEvents.filter(([type]) => type === 'resolve').at(-1)"),
    ['resolve', 'resolve-terminal-path', 1, windowsPath]);

  await page.eval('fixture.hostMessage(' + lit(offer) + ')');
  await page.until("document.querySelector('.terminal-send-note')?.textContent.includes('Preview')", 'second offer');
  await page.eval("document.querySelector('.terminal-send-note button:nth-of-type(2)').click()");
  await page.until("fixture.fileEvents.some(([type]) => type === 'preview')", 'offer preview');
});

test('a Files draft saves after the manager is replaced and asks before overwriting a changed file', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  for (const changed of [false, true]) {
    const result = await page.eval(`(async () => {
      const { FileEditor } = await import('/js/views/session/file-editor.js');
      const changed = ${lit(changed)};
      const requests = [];
      let text = 'loaded', revision = 'old-revision';
      const ref = { dir: { path: [], stamp: 'old-folder' }, entry: 'dGV4dA', stamp: 'old-entry' };
      const manager = (handle) => ({ async request(type, fields) {
        requests.push([handle, type, fields.entry?.stamp]);
        if (type === 'list') return { dir: { path: [], stamp: 'new-folder' }, rows: [{ entry: { name: ref.entry }, stamp: 'new-entry' }] };
        if (type !== 'content_open') return;
        if (handle === 'second' && fields.entry.stamp !== 'new-entry') throw { why: 'stale' };
        return { handle, size: text.length, revision };
      } });
      const content = {
        bytes: async () => new TextEncoder().encode(text),
        async save(handle, data, base, overwrite) {
          requests.push([handle, 'save', base, overwrite, new TextDecoder().decode(data)]);
          return (overwrite ?? base) === revision ? { t: 'text_saved', revision } : { t: 'text_changed', revision };
        },
      };
      const view = { el: document.createElement('div'), manager: manager('first'), openContent: async () => content };
      const editor = new FileEditor(view);
      const draft = editor.editor = { row: { ref }, notify() {}, update() {} };
      await editor.load(draft);
      draft.input = { value: 'draft' };
      view.manager = manager('second');
      revision = 'new-revision';
      if (changed) text = 'edited';
      await editor.save(draft);
      const question = document.querySelector('.dialog h2')?.textContent;
      if (question) document.querySelector('.dialog-actions .danger').click();
      await Promise.resolve();
      return { requests, question: question ?? null, value: draft.input.value };
    })()`);
    assert.deepEqual(result.requests.filter(([, type]) => type !== 'content_close'), [
      ['first', 'content_open', 'old-entry'], ['second', 'content_open', 'old-entry'], ['second', 'list', null],
      ['second', 'content_open', 'new-entry'], ['second', 'save', changed ? 'old-revision' : 'new-revision', null, 'draft'],
      ...(changed ? [['second', 'save', 'old-revision', 'new-revision', 'draft']] : []),
    ]);
    assert.equal(result.question, changed ? words('files.editorChanged') : null);
    assert.equal(result.value, 'draft');
  }
});

test('terminal image saving uses the share sheet only for files the device can share', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  for (const canShare of [true, false]) {
    await page.eval(`(async () => {
      const { chooseDownload } = await import('/js/views/session/download-file.js');
      const { TransferList } = await import('/js/views/session/transfer-list.js');
      window.shareEvents = [];
      const stack = document.createElement('div');
      stack.id = 'share-test';
      document.getElementById(stack.id)?.remove();
      document.body.append(stack);
      let tapping = false;
      stack.addEventListener('click', () => { tapping = true; }, true);
      stack.addEventListener('click', () => { tapping = false; });
      const api = { File, navigator: { canShare: ({ files }) => ${lit(canShare)} && files[0].type === 'image/png',
        share: async ({ files: [file] }) => shareEvents.push(['share', file.name, file.size, tapping]) } };
      const target = await chooseDownload('sample.png', api, { shareSize: 2 });
      const writer = target.open(2, (blob, name) => shareEvents.push(['download', name, blob.size]));
      const list = new TransferList(stack, {});
      const job = { request: { name: 'sample.png', direction: 'download' }, phase: 'receiving', size: 2, done: 0 };
      list.render([job], job);
      window.finishImage = () => {
        writer.write(Uint8Array.of(1, 2));
        Object.assign(job, writer.close(), { phase: 'ended' });
        list.render([job]);
      };
    })()`);
    const actions = "#share-test .note-card button";
    const labels = `[...document.querySelectorAll(${lit(actions)})].map((button) => button.textContent).filter(Boolean)`;
    assert.deepEqual(await page.eval(labels), []);
    await page.eval('finishImage()');
    assert.deepEqual(await page.eval('shareEvents'), []);
    assert.deepEqual(await page.eval(labels), canShare ? ['Save', 'Save to Photos'] : ['Save']);
    await page.eval(`document.querySelector(${lit(actions)}).click()`);
    assert.deepEqual(await page.eval('shareEvents'), [['download', 'sample.png', 2]]);
    if (canShare) {
      await page.eval(`document.querySelectorAll(${lit(actions)})[1].click()`);
      assert.deepEqual(await page.eval('shareEvents'), [['download', 'sample.png', 2], ['share', 'sample.png', 2, true]]);
    }
  }
});

test('Files restores global settings and falls back when a computer’s saved folder is gone', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const first = ['deskway.files.dir.fixture', JSON.stringify([Buffer.from('Keep').toString('base64')])];
  const second = ['deskway.files.dir.other', JSON.stringify([Buffer.from('Gone').toString('base64')])];
  await load();
  await page.eval(`for (const [key, value] of ${lit([first, second, ['deskway.files.sort', 'size:desc'], ['deskway.files.hidden', '1']])})
    localStorage.setItem(key, value);
    fixture.showFiles()`);
  const requests = () => page.eval(`fixture.fileRequests.filter(({ type }) => type === 'list').map(({ args }) => args)`);
  await page.until(`document.querySelector('.files-row')`, 'remembered listing');
  assert.deepEqual(await requests(), [{ path: JSON.parse(first[1]), sort: { by: 'size', direction: 'desc' }, hidden: true, folders_only: false }]);
  await page.eval('fixture.showFiles("other")');
  await page.until(`document.querySelectorAll('.files-surface').length === 2
    && fixture.fileRequests.filter(({ type }) => type === 'list').length === 2`, 'top-level listing');
  assert.deepEqual((await requests()).map(({ path }) => path), [JSON.parse(second[1]), []]);
  assert.equal(await page.eval(`localStorage.getItem(${lit(second[0])})`), '[]');
  assert.equal(await page.eval(`localStorage.getItem(${lit(first[0])})`), first[1]);
});

test('file controls keep focus through the folder picker, uploads, and Extract', async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval('fixture.showFiles()');
  await page.until("!!document.querySelector('.files-row .more')", 'file listing');
  const pressAt = (selector) => clickSteady(page, `document.querySelector(${lit(selector)})`);
  const pressText = (selector, label) => clickSteady(page,
    `[...document.querySelectorAll(${lit(selector)})].find((el) => el.textContent === ${q(label)})`);
  const pressEnter = async () => {
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 });
    await page.send('Input.dispatchKeyEvent', { type: 'char', code: 'Enter', key: 'Enter', text: '\r' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 });
  };
  const activeSearch = '.files-search input';
  const dialog = '#dialog-root .dialog';
  const cancel = dialog + ' .dialog-actions button:first-child';
  const rowMenu = (label) => pressText('.files-row .menu:not([hidden]) button', label);
  await pressText('.files-bar > button', 'files.search');
  await assertTypingFocus(page, activeSearch);

  await pressAt('.files-row .more');
  await rowMenu('files.copyTo');
  await assertTypingFocus(page, dialog);
  await page.until("!document.querySelector('.files-picker-actions button').disabled", 'folder picker is ready');
  await pressAt('.files-picker-actions button:first-child');
  await assertTypingFocus(page, '.files-picker-new input');
  await page.send('Input.insertText', { text: 'New folder' });
  await pressEnter();
  await page.until("document.querySelector('.files-picker-new').hidden", 'folder creation completed');
  await assertTypingFocus(page, dialog);
  assert.equal(await page.eval("fixture.fileRequests.find(({ type }) => type === 'mkdir')?.args.name"), 'New folder');
  await pressAt(cancel);
  await assertTypingFocus(page, activeSearch);

  await page.eval(`window.uploads = [];
    for (const input of document.querySelectorAll('.files-bar input[type=file]')) {
      input.addEventListener('click', (event) => {
        event.preventDefault();
        uploads.push(input.webkitdirectory);
      });
    }`);
  for (const label of ['files.uploadFiles', 'files.uploadFolder']) {
    await pressText('.files-bar .dropdown > button', 'files.upload');
    await pressText('.files-bar .menu:not([hidden]) button', label);
    await assertTypingFocus(page, activeSearch);
  }
  assert.deepEqual(await page.eval('uploads'), [false, true]);

  await pressAt('.files-row .more');
  await rowMenu('files.extract');
  await page.until(`!!document.querySelector(${lit(dialog + ' input:not([type])')})`, 'Extract dialog');
  await assertTypingFocus(page, dialog + ' input:not([type])');
  await pressAt(dialog + ' input[type=checkbox]');
  assert.equal(await page.eval("document.querySelector('#dialog-root input[type=checkbox]').checked"), true);
  await pressEnter();
  await assertTypingFocus(page, dialog);
  assert.equal(await page.eval("fixture.fileRequests.some(({ type }) => type === 'job_start')"), false);
  await pressAt(cancel);
  await assertTypingFocus(page, activeSearch);
});

test('only the selected view section scrolls', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await openViewPanel(page, 18);
  for (const [width, height] of [[390, 844], [844, 390]]) {
    await page.metrics(width, height);
    for (const tab of ['desktop', 'terminal', 'files']) {
      await pickTab(page, tab);
      await page.until("document.querySelector('.session-section').scrollHeight > document.querySelector('.session-section').clientHeight", `long ${tab} section`);
      const result = await page.eval(`(() => {
        const tabs = document.querySelector('.view-segments');
        const section = document.querySelector('.session-section');
        const panel = document.querySelector('.panels');
        section.scrollTop = 0;
        const start = tabs.getBoundingClientRect().top;
        section.scrollTop = 90;
        return { delta: tabs.getBoundingClientRect().top - start, section: section.scrollTop,
          outer: panel.scrollTop, maxHeight: parseFloat(getComputedStyle(panel).maxHeight),
          height: panel.getBoundingClientRect().height };
      })()`);
      assert.equal(result.delta, 0);
      assert.equal(result.outer, 0);
      assert.ok(result.section >= 80);
      assert.ok(result.height <= result.maxHeight + 1);
      if (tab === 'files' && width === 390) {
        const path = await page.eval(`(() => {
          const section = document.querySelector('.session-section');
          const button = [...section.querySelectorAll('button')].find((el) => el.textContent === ${lit(words('files.enterPath'))});
          button.scrollIntoView({ block: 'nearest', behavior: 'instant' });
          const { width, height, left, top } = button.getBoundingClientRect();
          const scroller = section.getBoundingClientRect();
          return { fills: Math.abs(width - section.clientWidth) < 1,
            reachable: top + height / 2 >= scroller.top && top + height / 2 <= scroller.bottom };
        })()`);
        assert.deepEqual(path, { fills: true, reachable: true });
      }
    }
  }
});

test('path suggestions debounce, ignore stale results, and complete folders on Windows and POSIX', { timeout: 90000 }, async (t) => {
  const { page, load } = await launch(t);
  const type = (value, after = '') => page.eval(`(() => {
    const input = document.querySelector('[role=combobox]');
    input.value = ${lit(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    ${after}
  })()`);
  const key = (value) => page.eval(`document.querySelector('[role=combobox]').dispatchEvent(
    new KeyboardEvent('keydown', { key: ${lit(value)}, bubbles: true, cancelable: true }))`);
  const input = () => page.eval("document.querySelector('[role=combobox]').value");
  const expanded = "document.querySelector('[role=combobox]').getAttribute('aria-expanded')";
  await load();
  for (const [os, path] of [['windows', 'C:\\'], ['linux', '/projects/']]) {
    await page.eval(`fixture.openPathSuggestions(${lit(os)})`);
    await type(path + 'old/');
    assert.equal(await page.eval('fixture.pathRequests.length'), 0);
    await page.until('!!fixture.stalePath', 'debounced resolve request');
    await type(path + (os === 'windows' ? 'bu' : 'Bu'));
    assert.equal(await page.eval('fixture.pathManager.pending.size'), 1);
    await page.eval('fixture.stalePath()');
    await page.until(`${expanded} === 'true'`, 'matching folders');
    const measured = await page.eval(`(() => {
      const list = document.querySelector('[role=listbox]');
      const input = document.querySelector('[role=combobox]').getBoundingClientRect();
      const menu = list.getBoundingClientRect();
      return { names: [...list.children].map((el) => el.textContent),
        heights: [...list.children].map((el) => el.getBoundingClientRect().height),
        delta: menu.top - input.bottom, fits: menu.left === input.left && menu.right === input.right,
        foldersOnly: fixture.pathRequests.filter(({t}) => t === 'list').map((m) => m.folders_only) };
    })()`);
    assert.deepEqual(measured.names, ['Build', 'Bundles']);
    assert.deepEqual(measured.foldersOnly, [true]);
    assert.ok(measured.fits && measured.delta >= 0 && measured.delta <= 8);
    assert.ok(measured.heights.every((height) => height >= 28));
    assert.equal(await key('ArrowDown'), false);
    assert.equal(await key('ArrowDown'), false);
    assert.equal(await page.eval("document.querySelector('[aria-selected=true]').textContent"), 'Bundles');
    assert.equal(await key('Enter'), false);
    assert.equal(await input(), path + 'Bundles');
    await type(os === 'windows' ? 'C:' : path);
    await page.until(`${expanded} === 'true'`, 'root or parent suggestions');
    assert.equal(await key('ArrowUp'), false);
    assert.equal(await key('Tab'), false);
    assert.equal(await input(), path + 'Draft archive');
    await type(path);
    await page.until(`${expanded} === 'true'`, 'suggestions reopen');
    assert.equal(await key('Escape'), false);
    assert.equal(await page.eval(expanded), 'false');
    assert.equal(await input(), path);
  }
  {
    const pages = [['Drafts'], ['Logs'], ['Packages'], ['Review'], ['Build'], ['Bundles']];
    const open = () => page.eval(`fixture.openPathSuggestions('windows', ${lit({ pages })})`);
    const cancel = "document.querySelector('.dialog-actions button[type=button]').click()";
    await open();
    await type('C:\\B');
    await page.until("document.querySelector('[role=combobox]').getAttribute('aria-expanded') === 'true'", 'suggestions after paging');
    const result = await page.eval(`(() => {
      const menu = document.querySelector('.path-suggestions');
      return { options: [...menu.children].map(el => el.textContent),
        cursors: fixture.pathRequests.filter(request => request.t === 'list').map(request => request.cursor ?? null) };
    })()`);
    assert.deepEqual(result.options, ['Build']);
    assert.deepEqual(result.cursors, [null, '1', '2', '3', '4']);

    await page.eval(cancel);
    await open();
    await type('C:\\B', cancel);
    // Cross the debounce window to prove that closing the form cancels pending work.
    await page.eval('new Promise(resolve => setTimeout(resolve, 260))');
    assert.deepEqual(await page.eval('fixture.pathRequests'), []);

    await open();
    await type('C:\\old/');
    await page.until('!!fixture.stalePath', 'parent lookup pending');
    assert.equal(await page.eval(`(() => { ${cancel}; return fixture.pathManager.pending.size; })()`), 1);
    await page.eval('fixture.stalePath()');
    assert.equal(await page.eval('fixture.pathManager.pending.size'), 0);
    assert.equal(await page.eval('fixture.pathRequests.length'), 1);

    await open();
    await type('C:\\old/');
    await page.until('!!fixture.stalePath', 'parent lookup pending before replacement');
    assert.equal(await page.eval(`(() => {
      const previous = fixture.pathManager;
      const requests = fixture.pathRequests;
      const reply = fixture.stalePath;
      fixture.openPathSuggestions('windows');
      reply();
      window.previousPathRequests = requests;
      return previous.pending.size;
    })()`), 0);
    assert.equal(await page.eval('previousPathRequests.length'), 1);
    assert.equal(await page.eval("document.querySelector('[role=combobox]').getAttribute('aria-expanded')"), 'false');
  }
  {
    await page.eval("fixture.openPathSuggestions('posix')");
    await type('/projects/old/B');
    await page.until('!!fixture.stalePath', 'old manager has a lookup in flight');
    await page.eval("window.oldPathReply = fixture.stalePath; fixture.reconnectPathSuggestions({ names: ['Branch'] }); oldPathReply();");
    await type('/projects/B');
    await page.until("document.querySelector('#file-path-suggestions [role=option]')?.textContent === 'Branch'",
      'suggestions on the new file manager');
    await page.eval("document.querySelector('#file-path-suggestions [role=option]').click()");
    await page.eval("document.querySelector('[role=combobox]').form.requestSubmit()");
    await page.until('!!fixture.openedPath', 'path submitted on the new file manager');
    assert.deepEqual(await page.eval('fixture.pathRequests.map(({ t, text }) => [t, text ?? null])'), [
      ['resolve_dir', '/projects/'], ['list', null], ['resolve_dir', '/projects/Branch'],
    ]);
  }
  {
    await page.eval("fixture.openPathSuggestions('linux', { hold: true, pages: [['Build'], ['Branch']] })");
    const reply = () => page.eval('fixture.pathReplies.shift()()');
    // Each superseded prefix must stay queued after its own debounce window.
    const wait = () => page.eval('new Promise(resolve => setTimeout(resolve, 260))');
    const counts = () => page.eval('[fixture.pathRequests.length, fixture.pathReplies.length, fixture.pathManager.pending.size]');
    const open = "document.querySelector('[role=combobox]').getAttribute('aria-expanded') === 'true'";

    await type('/projects/B');
    await page.until('fixture.pathReplies.length === 1', 'first resolve request held');
    await reply();
    await page.until("fixture.pathRequests.at(-1)?.t === 'list'", 'first list request held');
    for (const query of ['/projects/skipped-one/B', '/projects/skipped-two/B', '/projects/latest/Br']) {
      await type(query);
      await wait();
      assert.deepEqual(await counts(), [2, 1, 1]);
    }
    await reply();
    await page.until('fixture.pathRequests.length === 3', 'latest query starts after stale reply');
    assert.equal(await page.eval('fixture.pathRequests[2].text'), '/projects/latest/');
    assert.equal(await page.eval(open), false);
    assert.deepEqual(await counts(), [3, 1, 1]);

    await reply();
    assert.deepEqual(await counts(), [4, 1, 1]);
    await reply();
    assert.deepEqual(await counts(), [5, 1, 1]);
    await reply();
    await page.until(open, 'only current query renders after its final page');
    assert.deepEqual(await counts(), [5, 0, 0]);
    assert.equal(await page.eval("document.querySelector('#file-path-suggestions [role=option]').textContent"), 'Branch');
    assert.deepEqual(await page.eval('fixture.pathRequests.map(({ t, cursor }) => [t, cursor ?? null])'),
      [['resolve_dir', null], ['list', null], ['resolve_dir', null], ['list', null], ['list', '1']]);
  }
  {
    const names = ['Build', '.Build', '.Bundles', '.Archive'];
    for (const [os, root, dotPrefix] of [['windows', 'C:\\', '.bu'], ['linux', '/projects/', '.Bu']]) {
        await page.eval(`fixture.openPathSuggestions(${lit(os)}, { names: ${lit(names)} })`);
      const matches = "[...document.querySelectorAll('#file-path-suggestions [role=option]')].map(el => el.textContent)";
      await type(root + 'Bu');
      await page.until(`(${matches}).length === 1`, 'regular prefix finds only Build');
      assert.deepEqual(await page.eval(matches), ['Build']);
      await type(root + dotPrefix);
      await page.until(`(${matches}).length === 2`, 'dot prefix finds matching hidden folders');
      assert.deepEqual(await page.eval(matches), ['.Build', '.Bundles']);
      assert.deepEqual(await page.eval("fixture.pathRequests.filter(m => m.t === 'list').map(m => [m.hidden, m.folders_only])"),
        [[false, true], [true, true]]);
    }
  }
});

test('path autocomplete waits for IME composition and leaves confirmation keys alone', async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`fixture.openPathSuggestions('linux', { names: ['工程', '工件'] });
    window.pathInput = document.querySelector('[role=combobox]');
    pathInput.value = '/projects/';
    pathInput.dispatchEvent(new InputEvent('input'));`);
  const open = "pathInput.getAttribute('aria-expanded') === 'true'";
  await page.until(open, 'initial suggestions');
  const enter = (fields) => page.eval(`pathInput.dispatchEvent(new KeyboardEvent('keydown',
    { key: 'Enter', cancelable: true, bubbles: true, ...${lit(fields)} }))`);
  assert.equal(await enter({ keyCode: 229, isComposing: false }), true);
  assert.equal(await page.eval('pathInput.value'), '/projects/');
  assert.equal(await page.eval(open), true);

  await page.eval(`pathInput.dispatchEvent(new CompositionEvent('compositionstart'));
    pathInput.value = '/projects/工';
    pathInput.dispatchEvent(new InputEvent('input', { isComposing: true }));`);
  assert.equal(await page.eval(open), false);
  assert.equal(await enter({ isComposing: true }), true);
  // Wait past autocomplete's debounce window while composition is still active.
  await page.eval('new Promise(resolve => setTimeout(resolve, 260))');
  assert.equal(await page.eval('fixture.pathRequests.length'), 2);

  await page.eval(`pathInput.value = '/projects/工程';
    pathInput.dispatchEvent(new CompositionEvent('compositionend'));
    pathInput.dispatchEvent(new InputEvent('input'));`);
  await page.until(open, 'committed text suggests a matching folder');
  assert.deepEqual(await page.eval("[...document.querySelectorAll('#file-path-suggestions [role=option]')].map(el => el.textContent)"), ['工程']);
  assert.equal(await page.eval('fixture.pathRequests.length'), 4);
  assert.equal(await enter({}), false);
  assert.equal(await page.eval(open), false);
});
