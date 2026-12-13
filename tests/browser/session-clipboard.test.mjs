import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click, keyboardOf } from '../browser-input.mjs';
import { LANGS, WEB_TEXTS, centre, lit, q, t as tText } from '../e2e/harness.mjs';
import { workspaceModes, markHere, enterDetailTool, launch, pressSelector, capture } from './harness.mjs';

const pickKeyboardImage = (page) => page.eval(`(async () => {
  const picker = document.querySelector('.stage input[type=file][accept^=".png"]');
  picker.click = () => {};
  document.querySelector('.kb-action:nth-last-child(2)').click();
  const canvas = document.createElement('canvas');
  canvas.width = 2200;
  canvas.height = 100;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve));
  const files = new DataTransfer();
  files.items.add(new File([blob], 'screen.png', { type: 'image/png' }));
  picker.files = files.files;
  picker.dispatchEvent(new Event('change'));
})()`);

test('the device mark follows the card into detail and asks before takeover', { timeout: 150000 }, t =>
  workspaceModes(t, async ({ page, press, lang, mode }) => {
    await markHere(page, 'first');
    for (const [selector, key, next] of [
      ['.card-name .tag', 'here.tag', '.card-open'],
      ['.heading .tag', 'here.tag', '.preview.clickable'],
      ['.terminal-tool .empty h2', 'here.confirmTitle'],
    ]) {
      await page.until(`document.querySelector('${selector}')?.textContent === ${lit(WEB_TEXTS[lang][key])}`, mode + ' ' + key);
      assert.equal(await page.eval(`document.querySelectorAll('${selector}').length`), 1);
      if (next) await press(next);
    }
    await capture(page, 'takeover-' + mode);
    // A reload on a workspace history entry would restore it in the next case.
    await page.eval('history.back()');
    await page.until("!!document.querySelector('[data-page=detail] .heading .tag')", 'back to detail');
  }, { home: true, languages: LANGS }));

test('OSC 52 writes directly on this computer and offers Copy when needed', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const text = 'Clipboard sample 文';
  const payload = Buffer.from(text).toString('base64');
  await load();
  await page.eval(`window.terminalCopied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => {
      if (window.refuseWrite) throw new DOMException('Clipboard write refused', 'NotAllowedError');
      terminalCopied.push(text);
    } } });
    fixture.launchFromDetail([]);`);
  await enterDetailTool(page);
  // A computer without terminals offers a new one.
  await page.until("[...document.querySelectorAll('#pane-area button')].some((button) => button.textContent.includes('New terminal'))", 'empty terminal tool');
  await page.eval("[...document.querySelectorAll('#pane-area button')].find((button) => button.textContent.includes('New terminal')).click()");
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open')", 'terminal opening');
  await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'opened', id: 1, number: 1 })})`);
  await page.until("!!document.querySelector('.pane .xterm') && !document.querySelector('.terminal-opening')", 'terminal attached');
  const card = "document.querySelector('.clip-note')";
  const offer = () => page.until(`(${card})?.querySelector('.x-detail').textContent === ${lit(text)}`, 'clipboard offer');
  const output = (data) => page.eval(`fixture.launchTerminalOutput(${lit(data)})`);
  await output('\x1b]52;c;?\x07');
  assert.equal(await page.eval(`!!${card}`), false);
  for (const end of ['\x07', '\x1b\\']) {
    const before = await page.eval('terminalCopied.length');
    await output('\x1b]52;c;' + payload + end);
    await offer();
    assert.equal(await page.eval('terminalCopied.length'), before);
    await page.eval('(' + card + ').querySelector("button").click()');
    await page.until('terminalCopied.length === ' + lit(before + 1), 'clipboard gesture');
    assert.equal(await page.eval('terminalCopied.at(-1)'), text);
  }
  await markHere(page, 'fixture');
  await output('\x1b]52;c;' + payload + '\x07');
  await page.until('terminalCopied.length === 3', 'direct clipboard write');
  assert.equal(await page.eval('terminalCopied.at(-1)'), text);
  assert.equal(await page.eval(`!!${card}`), false);
  await page.eval('window.refuseWrite = true');
  await output('\x1b]52;c;' + payload + '\x07');
  await offer();
  assert.equal(await page.eval('terminalCopied.length'), 3);
  await pressSelector(page, '.clip-note button');
  await page.until(`document.querySelector('.toast')?.innerText === ${q('clip.writeDenied')}`, 'manual Copy refused', 3000);
  await capture(page, 'denied-offer');
  await page.eval('window.refuseWrite = false');
  await pressSelector(page, '.clip-note button');
  await page.until(`terminalCopied.length === 4 && !${card}`, 'fallback Copy succeeds');
});

test('a desktop session stops clipboard syncing when the device becomes this computer', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const session = 'fixture.launchSession';
  const host = (message) => page.eval(`fixture.launchMessage(${lit(message)})`);
  const here = id => markHere(page, id);
  const messages = (type) => page.eval(`fixture.launchFrames.map(({ message }) => message).filter(({ t }) => t === ${lit(type)})`);
  const image = { kind: 'image', size: 4 };
  await page.eval(`window.clipReads = 0; window.clipWrites = [];
    document.hasFocus = () => true;
    navigator.permissions.query = async () => ({ state: 'denied' });
    Object.defineProperty(navigator, 'clipboard', { value: Object.assign(new EventTarget(), {
      onclipboardchange: null,
      read: async () => {
        clipReads++;
        if (window.denyRead) throw new DOMException('Clipboard read refused', 'NotAllowedError');
        return [new ClipboardItem({ 'text/plain': new Blob(['local copy'], { type: 'text/plain' }) })];
      },
      writeText: async (text) => clipWrites.push(text),
    }) });
    fixture.launchFromDetail([], undefined, 'desktop');`);
  await enterDetailTool(page);
  await page.until(`${session}?.caps?.has('desk') && ${session}.live`, 'desktop ready');
  await page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices }) => setDevices([...state.devices, { id: 'other' }]))`);
  await here('other');
  await host({ t: 'clipshare', on: true });
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'cb')", 'another computer still syncs');
  const [first] = await messages('cb');
  await host({ ...first, gen: 1, owner: 'browser' });
  await page.until("document.querySelector('.clip-note .primary')?.textContent === 'Paste'", 'Paste card');
  await page.eval(`${session}.clip.ui.button.click(); window.oldSwitch = document.querySelector('.clip [role=switch]')`);
  await here('fixture');
  assert.equal(await page.eval("document.querySelector('.clip-note') === null"), true);
  assert.equal(await page.eval("document.querySelector('.panel.clip').textContent.includes(" + q('clip.here') + ')'), true);
  assert.equal(await page.eval("document.querySelector('.clip [role=switch]') === null && !document.querySelector('.panel.clip').textContent.includes(" + q('clip.fromRemote') + ')'), true);
  assert.equal(await page.eval("document.querySelector('.clip-actions button').textContent"), tText('clip.sendFiles'));
  await page.eval('oldSwitch.click()');
  await here('other');
  await page.until("fixture.launchFrames.filter(({ message }) => message.t === 'cb').length === 2", 'sharing resumes');
  await host({ t: 'cb', gen: 2, owner: 'host', formats: [image] });
  await page.until("document.querySelector('.tool .tool-badge')?.textContent === '1'", 'incoming offer');
  await page.eval(`window.denyRead = true; ${session}.clip.check()`);
  assert.equal(await page.eval(`document.querySelector('.stack').textContent.includes(${q('clip.readDenied')})`), true);
  await here('fixture');
  const reads = await page.eval('clipReads');
  await host({ t: 'cb', gen: 3, owner: 'host', formats: [{ kind: 'text', size: 4 }], text: 'host' });
  await host({ t: 'cb', gen: 4, owner: 'host', formats: [image] });
  await host({ t: 'cbreq', gen: 4, id: 'ignore', format: 'image' });
  await page.eval(`window.dispatchEvent(new Event('focus')); navigator.clipboard.dispatchEvent(new Event('clipboardchange')); ${session}.clip.check()`);
  assert.equal(await page.eval('clipReads'), reads);
  assert.deepEqual(await page.eval('clipWrites'), []);
  assert.equal(await page.eval(`!document.querySelector('.clip-note, .tool .tool-badge') &&
    !document.querySelector('.stack').textContent.includes(${q('clip.readDenied')}) && ${session}.clip.remote === null`), true);
  for (const type of ['clipshare', 'cbreq', 'cberr']) assert.deepEqual(await messages(type), []);
  assert.equal((await messages('cb')).length, 2);
  assert.equal(await page.eval(`${session}.clip.share`), true);
  await page.eval(`${session}.toolbar.closePanel(${session}.stage); ${session}.stage.focus()`);
  const { press } = keyboardOf(page);
  for (const [key, down] of [['ControlLeft', true], ['KeyV', true], ['KeyV', false], ['ControlLeft', false]]) await press(key, down);
  assert.deepEqual((await messages('k')).map(({ c, d }) => [c, d]),
    [['ControlLeft', true], ['KeyV', true], ['KeyV', false], ['ControlLeft', false]]);

  await host({ t: 'clipshare', on: false });
  assert.equal(await page.eval(`${session}.desktop.imagesReady`), true);
  await page.eval(`window.imagePlaced = ${session}.clip.pasteImage(new Blob(['image'], { type: 'image/png' }), new AbortController().signal); null`);
  const [put] = await messages('put');
  assert.deepEqual(put, { t: 'put', kind: 'image', id: put.id, items: [{ n: 'image.png', s: 5 }] });
  assert.equal((await messages('k')).length, 4);
  await page.eval(`fixture.launchChannels.get('file').onmessage({ data: ${lit(JSON.stringify({ t: 'done', id: put.id }))} })`);
  assert.equal(await page.eval('imagePlaced'), true);
  assert.equal((await messages('k')).length, 8);
  assert.equal((await messages('cb')).length, 2);
});

test('desktop keyboard actions follow clipboard, file channel, and capture readiness without resizing', async (t) => {
  const { page, load } = await launch(t);
  await load();
  const state = () => page.eval(`[...document.querySelectorAll('.kb-action')].map((button) => !button.disabled)
    .concat(!document.querySelector('.compose-box').hidden)`);
  const host = (m) => page.eval(`fixture.desktopMessage(${lit(m)})`);
  await page.eval("fixture.showDesktop(); fixture.prepareDesktopImages(); document.querySelector('.kb-action').click()");
  assert.deepEqual(await state(), [true, true, true]);
  await host({ t: 'clipshare', on: false });
  assert.deepEqual(await state(), [true, false, true]);
  await host({ t: 'clipshare', on: true });
  assert.deepEqual(await state(), [true, true, true]);
  await page.eval('fixture.desktopFileOpen(false)');
  assert.deepEqual(await state(), [true, false, true]);
  await page.eval('fixture.desktopFileOpen(true)');
  assert.deepEqual(await state(), [true, true, true]);
  await host({ t: 'capture', v: 'no-display' });
  assert.deepEqual(await state(), [false, false, false]);
  await host({ t: 'capture', v: 'ready' });
  assert.deepEqual(await state(), [false, false, false]);
  await page.eval('fixture.presentDesktopFrame()');
  assert.deepEqual(await state(), [true, true, true]);
});

test('a picked image survives an in-flight host copy until its own generation is acknowledged', async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`fixture.showDesktop(); fixture.prepareDesktopImages();
    window.clipChecks = 0;
    fixture.clipboard.check = () => { clipChecks++; };
    window.picked = [];
    window.pickImage = () => {
      const controller = new AbortController();
      picked.push({ controller, sent: fixture.clipboard.pasteImage(new Blob(['image']), controller.signal) });
    };
    pickImage();`);
  const announcements = () => page.eval("fixture.control.filter(({ t }) => t === 'cb')");
  await page.until("fixture.control.some(({ t }) => t === 'cb')", 'first clipboard announcement');
  const [first] = await announcements();
  const host = (m) => page.eval(`fixture.clipboard.onHostMessage(${lit(m)})`);
  await host({ t: 'cb', gen: 1, owner: 'browser', formats: first.formats });
  assert.equal(await page.eval('fixture.clipboard.gen'), 0);
  assert.equal(await page.eval("fixture.control.some(({ t }) => t === 'k')"), false);
  await host({ t: 'cb', gen: 1, owner: 'host', formats: [] });
  assert.equal(await page.eval('fixture.clipboard.announcing?.id'), first.id);
  assert.equal(await page.eval("fixture.control.some(({ t }) => t === 'k')"), false);
  await host({ ...first, gen: 2, owner: 'browser' });
  assert.equal(await page.eval('fixture.clipboard.local?.gen'), 2);
  assert.equal(await page.eval("fixture.control.some(({ t }) => t === 'k')"), true);
  await host({ t: 'cb', gen: 3, owner: 'host', formats: [] });
  assert.equal(await page.eval('picked[0].sent'), false);
  assert.ok(await page.eval('clipChecks > 0'));
  await page.eval('pickImage()');
  await page.until("fixture.control.filter(({ t }) => t === 'cb').length === 2", 'replacement clipboard announcement');
  const [, second] = await announcements();
  await host({ ...first, gen: 4, owner: 'browser' });
  assert.equal(await page.eval('fixture.clipboard.gen'), 3);
  assert.equal(await page.eval('fixture.clipboard.announcing?.id'), second.id);
  await host({ ...second, gen: 4, owner: 'browser' });
  await host({ t: 'cbreq', id: 'render', format: 'image', gen: 4 });
  assert.equal(await page.eval('fixture.clipboardFiles[0]?.id'), 'render');
  await page.eval('picked[1].controller.abort()');
  assert.equal(await page.eval('picked[1].sent'), false);
  assert.equal(await page.eval('fixture.clipboard.serving'), null);
  assert.ok(await page.eval("fixture.control.some(({ t, id, why }) => t === 'cberr' && id === 'render' && why === 'cancelled')"));
  assert.ok(await page.eval("fixture.clipboardFiles.some(({ t, id }) => t === 'cancel' && id === 'render')"));
});

test('a cancelled or failed picked image restores the displaced clipboard announcement', async (t) => {
  const { page, load } = await launch(t);
  const host = (message) => page.eval(`fixture.desktopMessage(${lit(message)})`);
  const announcement = () => page.eval("fixture.control.findLast(({ t }) => t === 'cb')");
  for (const reason of ['cancelled', 'gone']) {
    await load();
    await page.eval(`fixture.showDesktop(); fixture.prepareDesktopImages();
      fixture.clipboard.tapOnly = false;
      navigator.clipboard.read = async () => [new ClipboardItem({ 'text/plain': new Blob(['original text'], { type: 'text/plain' }) })];
      fixture.clipboard.check();`);
    await page.until("fixture.control.some(({ t }) => t === 'cb')", 'original clipboard announcement');
    const original = await announcement();
    assert.equal(original.formats[0].kind, 'text');
    await host({ ...original, gen: 1, owner: 'browser' });
    await page.eval(`window.abortPick = new AbortController();
      window.pickResult = fixture.clipboard.pasteImage(new Blob(['image']), abortPick.signal);
      null;`);
    await page.until("fixture.control.filter(({ t }) => t === 'cb').length === 2", 'picked image announcement');
    await host({ ...await announcement(), gen: 2, owner: 'browser' });
    await host({ t: 'cbreq', gen: 2, id: 'image-render', format: 'image' });
    if (reason === 'cancelled') await page.eval('abortPick.abort()');
    else await page.eval(`fixture.desktopFileMessage(${lit({ t: 'err', id: 'image-render', why: reason })})`);
    assert.equal(await page.eval('pickResult'), false);
    await page.until("fixture.control.filter(({ t }) => t === 'cb').length === 3", 'original clipboard announced again');
    const restored = await announcement();
    assert.notEqual(restored.id, original.id);
    assert.deepEqual(restored.formats, original.formats);
    await host({ ...restored, gen: 3, owner: 'browser' });
    await host({ t: 'cbreq', gen: 3, id: 'text-render', format: 'text' });
    await page.until("fixture.control.some(({ t, id, text }) => t === 'cbdata' && id === 'text-render' && text === 'original text')",
      'restored clipboard answers a paste');
  }
});

test('desktop compose and clipboard images use the host input paths', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  const draft = 'one\ntwo';
  const compose = '.compose-box';
  const { press } = keyboardOf(page);
  for (const os of ['windows', 'macos']) {
    await t.test(os, async () => {
      const fill = (text = draft) => page.eval(`{
        const input = document.querySelector(${lit(compose + ' textarea')});
        input.focus();
        input.value = ${lit(text)};
        input.dispatchEvent(new Event('input'));
      }`);
      const sentInput = () => page.eval("fixture.control.filter(({ t }) => t === 'x' || t === 'k')");
      const openView = async () => {
        await load({ os });
        await page.eval('fixture.showDesktop(); fixture.prepareDesktopImages()');
      };
      await page.metrics(390, 844, true);
      await openView();
      assert.equal(await page.eval(`document.querySelector(${lit(compose)}).hidden`), true);
      await page.eval("document.querySelector('.kb-action').click()");
      assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(compose + ' .compose-actions button:not(.compose-close)')})]
        .map((button) => [button.textContent, button.classList.contains('primary')])`), [[tText('kb.composeInsert'), true]]);
      await fill();
      await page.eval(`document.querySelector(${lit(compose + ' .primary')}).click()`);
      assert.deepEqual(await sentInput(), [{ t: 'x', v: draft }]);
      assert.equal(await page.eval(`document.querySelector(${lit(compose + ' textarea')}).value`), '');

      await page.metrics(1280, 800, true);
      await openView();
      assert.equal(await page.eval(`document.querySelector(${lit(compose)}).hidden`), false);
      await fill();
      const enter = { key: 'Enter', windowsVirtualKeyCode: 13 };
      await press('Enter', true, enter);
      await press('Enter', false, enter);
      assert.equal(await page.eval(`document.querySelector(${lit(compose + ' textarea')}).value`), '');
      assert.deepEqual(await sentInput(), [{ t: 'x', v: draft }]);
      const limit = 64 * 1024;
      const long = '文🙂"\\\n'.repeat(limit / 4);
      await page.eval(`fixture.limitDesktopControl(${lit(limit)})`);
      await fill(long);
      await page.eval(`document.querySelector(${lit(compose + ' .primary')}).click()`);
      const chunks = (await sentInput()).slice(1);
      assert.ok(chunks.length > 1);
      assert.ok(chunks.every((message) => message.t === 'x' && Buffer.byteLength(JSON.stringify(message)) <= limit));
      assert.equal(chunks.map(({ v }) => v).join(''), long);
      assert.equal(await page.eval(`document.querySelector(${lit(compose + ' textarea')}).value`), '');
      await page.eval(`document.querySelector(${lit(compose + ' .compose-close')}).click()`);
      await pickKeyboardImage(page);
      await page.until("fixture.control.some(({ t }) => t === 'cb')", 'clipboard image announced');
      const { formats, id } = await page.eval("fixture.control.find(({ t }) => t === 'cb')");
      assert.deepEqual(formats.map(({ kind, w, h }) => [kind, w, h]), [['image', 2000, 91]]);
      assert.equal(await page.eval("fixture.control.some(({ t }) => t === 'k')"), false);
      await page.eval(`fixture.clipboard.onHostMessage(${lit({ t: 'cb', gen: 1, owner: 'browser', formats, id })})`);
      const mod = os === 'macos' ? 'MetaLeft' : 'ControlLeft';
      assert.deepEqual(await page.eval("fixture.control.filter(({ t }) => t === 'k').map(({ c, d }) => [c, d])"),
        [[mod, true], ['KeyV', true], ['KeyV', false], [mod, false]]);
      await page.eval(`fixture.clipboard.onHostMessage(${lit({ t: 'cbreq', gen: 1, format: 'image', id: 'desk-image' })})`);
      assert.equal(await page.eval("fixture.control.find(({ t }) => t === 'cbdata')?.size"), formats[0].size);
      assert.equal(await page.eval("fixture.clipboardFiles[0]?.id"), 'desk-image');
      const file = (t) => page.eval(`fixture.desktopFileMessage(${lit({ t, id: 'desk-image' })})`);
      await file('ready');
      await page.until(`fixture.clipboardBytes === ${lit(formats[0].size)}`, 'all image bytes sent');
      assert.equal(await page.eval("!!document.querySelector('.transfer-list .note-card.ok')"), false);
      await file('done');
      await page.until("!!document.querySelector('.transfer-list .note-card.ok')", 'image transfer acknowledged');
    });
  }
});

test('desktop image reports an expired host render and a paste that never requests data', async (t) => {
  const { page, load } = await launch(t);
  for (const [requested, message] of [[true, 'kb.imagePasteFailed'], [false, 'xfer.why.timeout']]) {
    await load();
    await page.eval(`fixture.showDesktop(); fixture.prepareDesktopImages();
      const startTimer = window.setTimeout;
      window.setTimeout = (callback, delay, ...args) => {
        if (delay === 20000) {
          window.pickedDeadline = callback;
          return startTimer(() => {}, delay);
        }
        return startTimer(callback, delay, ...args);
      };`);
    await pickKeyboardImage(page);
    await page.until("fixture.control.some(({ t }) => t === 'cb')", 'clipboard announcement');
    const announce = await page.eval("fixture.control.find(({ t }) => t === 'cb')");
    await page.eval(`fixture.clipboard.onHostMessage(${lit({ ...announce, gen: 1, owner: 'browser' })})`);
    assert.equal(await page.eval("!!document.querySelector('.transfer-list .note-card.ok')"), false);
    if (requested) {
      await page.eval(`fixture.clipboard.onHostMessage(${lit({ t: 'cbreq', gen: 1, format: 'image', id: 'failed-image' })});
        fixture.desktopFileMessage(${lit({ t: 'err', why: 'gone', id: 'failed-image' })});`);
    } else {
      await page.eval('pickedDeadline()');
    }
    await page.until(`document.querySelector('.transfer-list .note-card.bad .x-detail')?.textContent === ${q(message)}`,
      'failed image result');
    assert.equal(await page.eval('fixture.clipboard.serving'), null);
    assert.equal(await page.eval('fixture.clipboard.announcing'), null);
  }
});

test('terminal image batches paste only after every upload, with compose taking the paths when open', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(844, 390, true);
  await load();
  await page.eval('fixture.prepareImages(); fixture.openKeyboard()');
  await page.eval(`window.imageTime = new Date(2026, 0, 2, 3, 4, 5).getTime();
    window.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [window.imageTime])); }
    };`);
  const output = () => page.eval('fixture.sent.join("")');
  const event = (type, files, text = '', selector = null) =>
    page.eval(`fixture.imageEvent(${lit(type)}, ${lit(files)}, ${lit(text)}, ${lit(selector)})`);
  const png = ['screen.PNG', 'image/png'];
  await event('paste', [png], 'clipboard text');
  assert.equal(await output(), 'clipboard text');
  assert.equal(await page.eval('fixture.imageBatches.length'), 0);
  await event('drop', [png, ['capture.jpeg', 'image/jpeg'], ['other.txt', 'text/plain']]);
  await page.until('fixture.imageBatches.length === 1', 'image transfer queued');
  assert.equal(await page.eval(`document.querySelector('.stack').textContent.includes(${q('kb.imageFormats')})`), true);
  const names = await page.eval('fixture.imageBatches[0].names');
  assert.deepEqual(names, ['20260102-030405-1.png', '20260102-030405-2.jpeg']);
  assert.deepEqual(await page.eval('fixture.imageBatches[0].items.map(({ path, stamp }) => [path, stamp])'),
    [[['fixture-cache'], 'cache'], [['fixture-cache'], 'cache']]);
  await page.eval('fixture.finishImage()');
  assert.equal(await output(), 'clipboard text');
  await page.eval('fixture.finishImage()');
  const absolute = (name) => `"C:\\Profile Name\\Cache\\images\\${name}"`;
  assert.equal(await output(), 'clipboard text' + names.map(absolute).join(' '));

  await click(page, await centre(page, '.kb-bar .kb-action'));
  await event('paste', [png]);
  await page.until('fixture.imageBatches.length === 2', 'clipboard image queued');
  assert.deepEqual(await page.eval('fixture.imageBatches[1].names'), ['20260102-030405-3.png']);
  await page.eval('fixture.finishImage()');
  assert.equal(await page.eval(`document.querySelector('.compose-box textarea').value`),
    absolute(await page.eval('fixture.imageBatches[1].names[0]')));
  assert.equal(await output(), 'clipboard text' + names.map(absolute).join(' '));

  const draft = () => page.eval("document.querySelector('.compose-box textarea').value");
  const beforeDrop = await draft();
  await event('drop', [png], '', '.compose-box textarea');
  await page.until('fixture.imageBatches.length === 3', 'compose drop queued');
  await page.eval('fixture.finishImage()');
  assert.equal(await draft(), beforeDrop + absolute('20260102-030405-4.png'));

  await page.eval('window.imageTime += 1000');
  await event('drop', [png]);
  await page.until('fixture.imageBatches.length === 4', 'another transfer queued');
  assert.deepEqual(await page.eval('fixture.imageBatches[3].names'), ['20260102-030406-1.png']);
  await page.eval(`fixture.finishImage('cancelled')`);
  assert.equal(await page.eval(`document.querySelector('.transfer-list .x-detail').textContent`), tText('files.transfer.cancelled'));
  assert.equal(await output(), 'clipboard text' + names.map(absolute).join(' '));

  await load();
  await page.eval('fixture.showDesktop(); fixture.prepareDesktopImages()');
  await click(page, await centre(page, '.kb-bar .kb-action'));
  await page.eval(`(async () => {
    const canvas = document.createElement('canvas');
    const png = await new Promise((resolve) => canvas.toBlob(resolve));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([png], 'compose.png', { type: 'image/png' }));
    document.querySelector('.compose-box textarea').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  })()`);
  await page.until("fixture.control.some(({ t }) => t === 'cb')", 'desktop Compose clipboard image announced');
  const announcement = await page.eval("fixture.control.find(({ t }) => t === 'cb')");
  assert.deepEqual(announcement.formats.map(({ kind }) => kind), ['image']);
  await page.eval(`fixture.desktopMessage(${lit({ ...announcement, gen: 1, owner: 'browser' })})`);
  await page.eval(`fixture.desktopMessage(${lit({ t: 'cbreq', gen: 1, id: 'compose-drop', format: 'image' })})`);
  assert.equal(await page.eval("fixture.clipboardFiles.find(({ t }) => t === 'put')?.id"), 'compose-drop');
  assert.equal(await draft(), '');
  assert.deepEqual(page.errors, []);
});

test('the four native pickers suppress only their own clipboard return', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const returned = `fixture.visibility('hidden'); fixture.visibility('visible');`;
  const offer = () => page.eval(`!!document.querySelector('.stack > .clip-note')`);
  const preparation = () => page.eval(`document.querySelector('.transfer-list .x-detail')?.textContent ?? null`);
  await page.eval(`fixture.prepareClipboard(); fixture.prepareImages(); fixture.openKeyboard();
    window.imagePicker = document.querySelector('.stage input[type=file][accept^=".png"]');
    window.imageButton = [...document.querySelectorAll('.kb-action')].find((button) => button.getAttribute('aria-label') === ${q('terminal.images')});
    imagePicker.click = () => {};
    imageButton.click(); ${returned}`);
  assert.equal(await offer(), false);
  assert.equal(await preparation(), tText('terminal.imagePreparing'));
  await page.eval(returned);
  assert.equal(await offer(), true);
  await page.eval(`imagePicker.dispatchEvent(new Event('cancel')); fixture.clipboard.dismissOffer()`);
  assert.equal(await preparation(), null);

  for (const type of ['change', 'cancel']) {
    await page.eval(`imageButton.click(); imagePicker.dispatchEvent(new Event(${lit(type)})); ${returned}`);
    assert.equal(await offer(), true, `${type} clears the open picker before a later return`);
    await page.eval('fixture.clipboard.dismissOffer()');
  }

  await page.eval(`const panel = fixture.clipboard.ui.buildPanel();
    document.querySelector('.panels').append(panel);
    const picker = panel.querySelector('.clip-actions input'); picker.click = () => {};
    panel.querySelector('.clip-actions button').click(); ${returned}
    picker.dispatchEvent(new Event('cancel')); panel.remove()`);
  assert.equal(await offer(), false);

  await page.eval('fixture.showFiles()');
  for (const label of ['files.uploadFiles', 'files.uploadFolder']) {
    assert.equal(await page.eval(`(() => {
      const bar = document.querySelector('.files-surface');
      const picker = bar.querySelector(${lit(label === 'files.uploadFiles' ? 'input[type=file]:not([webkitdirectory])' : 'input[webkitdirectory]')});
      let opened = false;
      picker.click = () => { opened = true; };
      [...bar.querySelectorAll('button')].find((button) => button.getClientRects().length && button.getAttribute('aria-label') === ${q('files.upload')}).click();
      [...document.querySelectorAll('.menu button')].find((button) => button.textContent === ${q(label)}).click();
      ${returned} picker.dispatchEvent(new Event('cancel'));
      return opened;
    })()`), true, label);
    assert.equal(await offer(), false, label);
  }
});

test('selected images show preparation, resize before upload, then show upload progress and completion', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const detail = '.transfer-list .x-detail';
  await page.eval(`(async () => {
    fixture.prepareImages(); fixture.prepareClipboard(); fixture.openKeyboard();
    const encode = async (width, height, type) => {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'royalblue'; ctx.fillRect(0, 0, width, height);
      return new Promise((resolve) => canvas.toBlob(resolve, type));
    };
    const jpeg = await encode(2400, 1200, 'image/jpeg');
    const exif = new Uint8Array([255, 225, 0, 34, 69, 120, 105, 102, 0, 0,
      77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
    const gif = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (ch) => ch.charCodeAt(0));
    new DataView(gif.buffer).setUint16(6, 2400, true);
    gif[23] = 10;
    const gifFrames = [gif.subarray(0, -1), gif.subarray(19, -1), gif.subarray(-1)];
    const make = (parts, name, type) => new File(parts, name, { type: 'image/' + type });
    window.imageInputs = [
      make([await encode(2400, 1200, 'image/png')], 'large.png', 'png'),
      make([jpeg.slice(0, 2), exif, jpeg.slice(2)], 'rotated.jpg', 'jpeg'),
      make([await encode(1200, 2400, 'image/webp')], 'large.webp', 'webp'),
      make([await encode(2000, 100, 'image/png')], 'small.png', 'png'),
      make(gifFrames, 'animated.gif', 'gif'),
      make(['unreadable'], 'corrupt.jpg', 'jpeg'),
    ];
    window.imagePicker = document.querySelector('.stage input[type=file][accept^=".png"]');
    imagePicker.click = () => {};
    [...document.querySelectorAll('.kb-action')].find((button) => button.getAttribute('aria-label') === ${q('terminal.images')}).click();
    fixture.visibility('hidden'); fixture.visibility('visible');
    window.preparationCard = document.querySelector('.transfer-list .note-card');
  })()`);
  assert.equal(await page.eval(`document.querySelector(${lit(detail)}).textContent`), tText('terminal.imagePreparing'));
  await page.eval(`const decode = createImageBitmap;
    window.createImageBitmap = (...args) => new Promise((resolve) => {
      window.resumeImageResize = () => { window.createImageBitmap = decode; resolve(decode(...args)); };
    });
    const files = new DataTransfer();
    for (const file of imageInputs) files.items.add(file);
    imagePicker.files = files.files;
    imagePicker.dispatchEvent(new Event('change'))`);
  assert.ok(await page.eval(`preparationCard === document.querySelector('.transfer-list .note-card') && !fixture.imageBatches.length`));
  assert.equal(await page.eval(`document.querySelector(${lit(detail)}).textContent`), tText('terminal.imagePreparing'));
  await page.eval('resumeImageResize()');
  await page.until('fixture.imageBatches.length === 1', 'resized images queued');
  await capture(page, 'terminal-images');
  assert.deepEqual(await page.eval(`Promise.all(fixture.imageBatches[0].items.map(async ({ file }, index) => {
    if (index < 3) {
      const bitmap = await createImageBitmap(file);
      const result = [file.type, bitmap.width, bitmap.height];
      bitmap.close();
      return result;
    }
    const original = new Uint8Array(await imageInputs[index].arrayBuffer());
    const uploaded = new Uint8Array(await file.arrayBuffer());
    return file.size === original.length && uploaded.every((byte, offset) => byte === original[offset]);
  }))`), [['image/png', 2000, 1000], ['image/jpeg', 1000, 2000], ['image/webp', 1000, 2000], true, true, true]);
  assert.equal(await page.eval(`document.querySelector('.transfer-list .x-pct').textContent`), '0%');
  await page.eval(`const transfers = fixture.imageTransfer(), job = transfers.current;
    job.rateStart = { offset: 0, at: performance.now() - 1000 };
    transfers.moved(job, Math.ceil(job.size / 2))`);
  assert.equal(await page.eval(`document.querySelector('.transfer-list .x-pct').textContent`), '50%');
  assert.match(await page.eval(`document.querySelector(${lit(detail)}).textContent`), /\/s$/);
  await page.eval('for (let i = 0; i < imageInputs.length; i++) fixture.finishImage()');
  assert.equal(await page.eval(`document.querySelector('.transfer-list .note-card.ok .x-detail').textContent`), tText('terminal.imageSent'));
  await page.eval(`document.querySelector('.transfer-list .note-card .btn').click()`);
  assert.equal(await page.eval(`document.querySelectorAll('.transfer-list .note-card').length`), 0);
});

test('the shared transfer and clipboard stack ends above the keyboard', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  for (const [width, height] of [[390, 844], [844, 390]]) {
    await page.metrics(width, height, true);
    await load();
    await page.eval(`fixture.prepareImages(); fixture.prepareClipboard(); fixture.openKeyboard();
      fixture.visibility('hidden'); fixture.visibility('visible');
      for (let i = 0; i < 20; i++) fixture.imageTransfer().operation('Transfer ' + i, () => {}, 'Working…');`);
    await page.until(`document.querySelector('.session').style.getPropertyValue('--keyboard-top')`, 'keyboard top');
    const fits = () => page.eval(`(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      const stack = rect('.stack');
      return stack.height > 0 && stack.bottom <= rect('.keypad').top + 0.5;
    })()`);
    assert.equal(await fits(), true, `${width}×${height} collapsed`);
    assert.equal(await page.eval(`document.querySelectorAll('.transfer-list .note-card').length`), 1);
    await page.eval(`document.querySelector('.transfer-list > button').click()`);
    assert.equal(await fits(), true, `${width}×${height} expanded`);
    assert.equal(await page.eval(`document.querySelectorAll('.transfer-list .note-card').length`), 20);
    assert.ok(await page.eval(`(() => {
      const rows = document.querySelector('.transfer-list > div');
      rows.scrollTop = rows.scrollHeight;
      return rows.scrollTop > 0;
    })()`));
    await page.eval(`document.querySelector('.transfer-list > button').click()`);
    assert.equal(await page.eval(`document.querySelectorAll('.transfer-list .note-card').length`), 1);
  }
});
