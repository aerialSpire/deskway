import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { click, keyboardOf, swipe, touch } from '../browser-input.mjs';
import { centre, clipboardStub, HOST_TEXTS, hover, LANGS, lit, q, settled, t as tText, tap, WEB_TEXTS } from '../e2e/harness.mjs';
import { launch } from './harness.mjs';

test('host panel privacy mode follows the local setting during a session', { timeout: 30000 }, async (t) => {
  const { page, loadHost } = await launch(t);
  for (const lang of LANGS) await t.test(lang, async () => {
    await loadHost('panel', lang, 380, 700);
    const dict = HOST_TEXTS[lang];
    const render = (extra = {}) => page.eval(`(() => {
      window.render(${lit({ enrolled: true, service: true, service_running: true, service_checked: true,
        online: true, remote_access: true, privacy_supported: true, controller: 'Phone', workspaces: [], ...extra })});
      return true;
    })()`);
    await render();
    assert.equal(await page.eval(`$('privacy-row').previousElementSibling === $('lock-row') && !$('privacy-row').hidden`), true);
    assert.equal(await page.eval(`$('privacy').getAttribute('aria-checked')`), 'false');
    assert.equal(await page.eval(`$('privacy').getAttribute('aria-label')`), dict['panel.privacy']);
    assert.equal(await page.eval(`$('privacy-note').textContent`), dict['panel.privacy_note']);
    for (const on of [true, false]) {
      await page.eval(`$('privacy').click()`);
      assert.deepEqual(await page.eval(`bridge.filter(m => m.cmd === 'privacy-mode').at(-1)`), { cmd: 'privacy-mode', on });
      await render({ privacy_mode: on });
      assert.equal(await page.eval(`$('privacy').getAttribute('aria-checked')`), String(on));
    }
    await render({ service: false, mac: { screen: true, accessibility: true } });
    assert.equal(await page.eval(`$('lock-row').hidden && !$('privacy-row').hidden`), true);
    await render({ privacy_supported: false });
    assert.equal(await page.eval(`$('privacy-row').hidden`), true);

    const workspaces = [{ id: 'w1', name: 'Laptop' }, { id: 'w2', name: 'Tablet' }];
    await render({ workspaces });
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#workspace-sessions .text')].map(row => row.textContent)`),
      workspaces.map(({ name }) => dict['panel.workspace_using'].replace('{name}', name)));
    await page.eval(`document.querySelectorAll('#workspace-sessions button')[1].click()`);
    assert.deepEqual(await page.eval(`bridge.at(-1)`), { cmd: 'disconnect-workspace', id: 'w2' });
  });
});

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

test('terminal image saving uses the share sheet only for files the device can share', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  for (const canShare of [true, false]) {
    await page.eval(`(async () => {
      const { chooseDownload } = await import('/js/session/download-file.js');
      const { TransferList } = await import('/js/session/transfer-list.js');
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

test('OSC 52 writes request a clipboard tap and reads produce no card', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const text = 'Clipboard sample 文';
  const payload = Buffer.from(text).toString('base64');
  await load();
  await page.eval('window.terminalCopied = []; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => terminalCopied.push(text) } })');
  const card = "[...document.querySelectorAll('.note-card')].find((e) => e.textContent.includes('requests to write'))";
  await page.eval('fixture.write(' + lit('\x1b]52;c;?\x07') + ')');
  assert.equal(await page.eval('!!(' + card + ')'), false);
  for (const end of ['\x07', '\x1b\\']) {
    await page.eval('fixture.write(' + lit('\x1b]52;c;' + payload + end) + ')');
    assert.equal(await page.eval('(' + card + ').querySelector(".x-detail").textContent'), text);
    const before = await page.eval('terminalCopied.length');
    await page.eval('(' + card + ').querySelector("button").click()');
    await page.until('terminalCopied.length === ' + lit(before + 1), 'clipboard gesture');
    assert.equal(await page.eval('terminalCopied.at(-1)'), text);
  }
});

async function assertTypingFocus(page, expected) {
  const state = await page.eval(`(() => {
    const active = document.activeElement;
    const matches = active.matches(${lit(expected)});
    return {
      active: matches ? null : [active.localName, active.id, active.className],
      controls: [...document.querySelectorAll(':focus, :focus-visible')]
        .filter((el) => !matches || el !== active).map((el) => el.outerHTML),
      outlined: active.matches('body, dialog, [role="dialog"], [role="alertdialog"]') && getComputedStyle(active).outlineStyle !== 'none',
    };
  })()`);
  assert.deepEqual(state, { active: null, controls: [], outlined: false }, `expected focus on ${expected}`);
}

const stageTyping = '.stage, .stage > .text-box';
const hostTerminalTyping = '.pane.focused .xterm-helper-textarea';
const enterAlt = '\x1b[?1049h';
const leaveAlt = '\x1b[?1049l';
const mouseReporting = '\x1b[?1002h\x1b[?1006h';
const overlay = '.terminal-selection';
const copy = `${overlay} button:first-of-type`;
const done = `${overlay} button:last-of-type`;
const search = '.terminal-search';
const searchRow = `document.querySelector('.terminal-tools')`;
const searchButton = `${searchRow}.querySelector(':scope > button')`;
const onscreenKey = (code) => `.keypad .kb-row [data-code="${code}"]`;
const webglCanvas = "document.querySelector('.terminal-emulator .xterm-screen > canvas:last-of-type')";
const domRows = "document.querySelector('.terminal-emulator .xterm-rows')";
const chineseGlyph = "[...document.querySelectorAll('.xterm-rows span')].find((span) => span.textContent === '中')";
const chineseOutput = Buffer.from('中').toString('base64');
const otherGroup = { id: 'other', name: 'Other', kind: 'other' };
// The collapsed sidebar: a 24 px terminal tile with 6.5 px on each side.
const COMPACT_RAIL = 37;
const terminalList = (rev, terminals) => ({ t: 'terminal-list', rev, more: false, groups: [otherGroup],
  terminals: terminals.map((row) => ({ group: 'other', ...row })) });

test('a refused return explains the terminal holder and offers a direct takeover', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const notice = "document.querySelector('.terminal-status')";
  const error = { t: 'error', why: 'open' };
  const id = 7;
  const host = (terminal) => page.eval(`fixture.hostMessage(${lit(terminalList(1, terminal ? [terminal] : []))})`);
  for (const [holder, text, takeover] of [
    [{ attached: true, here: true, name: 'This computer' }, '#7 is back in the terminal window on the computer.', true],
    [{ attached: true, name: 'Tablet' }, 'Tablet is using it', true],
    [{ attached: true, name: 'Tablet' }, 'Tablet is using it', false],
    [null, 'Could not return to the terminal.', true],
  ]) {
    await load({ attach: true, os: takeover ? 'windows' : 'linux' });
    await page.eval(`fixture.takeover(${lit(takeover)})`);
    await page.eval(`fixture.returnTo(${lit(id)})`);
    await page.until(`fixture.frames.some(({ t, id }) => t === 'open' && id === ${lit(id)})`, 'return request');
    // The control list can arrive before or after the error on the terminal channel.
    if (holder?.here) await host({ id, since: 1, holder_rev: 3, ...holder });
    await page.eval(`fixture.receive(${lit(error)})`);
    if (!holder?.here) await host(holder && { id, since: 1, holder_rev: 3, ...holder });
    assert.equal(await page.eval(`${notice}.hidden`), false);
    assert.equal(await page.eval(`${notice}.querySelector('.text').textContent`), text);
    assert.deepEqual(await page.eval(`Array.from(${notice}.querySelectorAll('button'), (button) => button.textContent)`),
      holder && takeover ? ['Take over'] : []);
    if (!holder || !takeover) continue;
    await page.eval(`${notice}.querySelector('button').click()`);
    await page.until("fixture.frames.some(({ t, take }) => t === 'open' && take)", 'direct takeover request');
    const request = await page.eval("fixture.frames.find(({ t, take }) => t === 'open' && take)");
    assert.deepEqual([request.id, request.holder_rev], [id, 3]);
    assert.equal(await page.eval("!!document.querySelector('dialog[open]')"), false);
    await page.eval(`fixture.receive(${lit({ t: 'opened', id })})`);
    assert.equal(await page.eval(`${notice}.hidden`), true);
  }
});

const systemMono = [
  'ui-monospace', 'SFMono-Regular', 'SF Mono', 'Menlo', 'Monaco', 'Cascadia Mono', 'Consolas', 'Courier New',
  'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono', 'Roboto Mono', 'Droid Sans Mono',
];
const cjkLocals = {
  browser: ['PingFang SC Regular', 'PingFangSC-Regular', 'Microsoft YaHei', 'MicrosoftYaHei',
    'Noto Sans CJK SC Regular', 'NotoSansCJKsc-Regular', 'Noto Sans SC Regular', 'NotoSansSC-Regular', 'Noto Sans SC'],
  host: ['PingFang TC Regular', 'PingFangTC-Regular', 'Microsoft JhengHei', 'MicrosoftJhengHeiRegular',
    'Noto Sans CJK TC Regular', 'NotoSansCJKtc-Regular', 'Noto Sans TC Regular', 'NotoSansTC-Regular', 'Noto Sans TC'],
};

async function chineseGlyphFont(page, expectedFamilies) {
  await page.until(`!!(${chineseGlyph})`, 'rendered Chinese character');
  const stack = await page.eval(`getComputedStyle(${chineseGlyph}).fontFamily`);
  const families = stack.split(',').map((family) => family.trim().replaceAll('"', ''));
  assert.deepEqual(families, [...expectedFamilies, 'monospace']);
  return stack;
}

async function assertPlatformCjkFont(page, surface) {
  const sources = cjkLocals[surface].map((name) => `local("${name}")`).join(', ');
  const { result: { result: probe } } = await page.send('Runtime.evaluate', {
    awaitPromise: true,
    expression: `(async () => {
      const face = new FontFace('CJK test reference', ${lit(sources)});
      try { await face.load(); } catch { return null; }
      document.fonts.add(face);
      const span = document.createElement('span');
      span.style.fontFamily = '"CJK test reference"';
      span.style.position = 'absolute';
      span.textContent = '中';
      document.body.append(span);
      await document.fonts.ready;
      return span;
    })()`,
  });
  if (probe.subtype === 'null') return;

  await page.send('DOM.getDocument');
  const { result: { result: glyph } } = await page.send('Runtime.evaluate', { expression: chineseGlyph });
  const renderedFont = async ({ objectId }) => {
    const { result: { nodeId } } = await page.send('DOM.requestNode', { objectId });
    const { result: { fonts } } = await page.send('CSS.getPlatformFontsForNode', { nodeId });
    assert.equal(fonts.length, 1);
    assert.equal(fonts[0].glyphCount, 1);
    assert.ok(fonts[0].postScriptName);
    return fonts[0].postScriptName;
  };
  assert.equal(await renderedFont(glyph), await renderedFont(probe), 'xterm renders 中 with the expected local font');
  await page.send('Runtime.callFunctionOn', { objectId: probe.objectId, functionDeclaration: 'function () { this.remove(); }' });
}

async function assertFallbackCellWidths(page, cols) {
  const { wide, narrow, cjk, row } = await page.eval(`(() => {
    const glyph = ${chineseGlyph};
    const { fontSize, fontFamily } = getComputedStyle(glyph);
    const context = new OffscreenCanvas(1, 1).getContext('2d');
    context.font = fontSize + ' ' + fontFamily;
    return {
      wide: context.measureText('W').width,
      narrow: context.measureText('i').width,
      cjk: glyph.getBoundingClientRect().width,
      row: glyph.parentElement.getBoundingClientRect().width,
    };
  })()`);
  assert.equal(wide, narrow, 'Latin glyphs have the same advance');
  const cell = row / cols;
  assert.ok(Math.abs(cjk - 2 * cell) < 0.1, `CJK glyph spans two cells (${cjk}px, cells ${cell}px)`);
}

async function assertScreenBackground(page, paneSelector) {
  // The current tab's feet and a pane that has just become current fade in: sample the page at rest
  // (the cursor blink never ends).
  await page.until("document.getAnimations().every((a) => a.effect.getComputedTiming().endTime === Infinity)", "panes at rest");
  const { pane, clip, token } = await page.eval(`(() => {
    const pane = document.querySelector(${lit(paneSelector)});
    const probe = document.createElement('span');
    probe.style.backgroundColor = 'var(--screen)';
    pane.append(probe);
    const token = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const { left, top, width, height } = pane.querySelector('.xterm').getBoundingClientRect();
    return {
      pane: getComputedStyle(pane).backgroundColor,
      clip: { x: Math.floor(left + width / 2), y: Math.floor(top + height / 2), width: 1, height: 1, scale: 1 },
      token,
    };
  })()`);
  assert.notEqual(token, 'rgba(0, 0, 0, 0)', '--screen resolves to a colour');
  assert.equal(pane, token, 'pane background equals --screen');
  assert.equal(await screenshotPixel(page, clip), token, 'emulator background equals pane background and --screen');
}

async function screenshotPixel(page, clip) {
  const { result: { data } } = await page.send('Page.captureScreenshot', { format: 'png', clip });
  return page.eval(`(async () => {
    const sample = new Image();
    sample.src = ${lit('data:image/png;base64,' + data)};
    await sample.decode();
    const canvas = new OffscreenCanvas(1, 1).getContext('2d');
    canvas.drawImage(sample, 0, 0, 1, 1);
    const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
    return 'rgb(' + [r, g, b].join(', ') + ')';
  })()`);
}

test('terminal backgrounds match the screen token even when mounted off-document', { timeout: 30000 }, async (t) => {
  const { page, load, loadSettings } = await launch(t);

  await t.test('browser terminal remounted before its surface is attached', async () => {
    await load();
    await assertScreenBackground(page, '.stage');
    await page.eval('fixture.remountDetached()');
    await page.until('fixture.revealed', 'detached emulator has painted');
    await assertScreenBackground(page, '.stage');
  });

  await t.test('host terminal mounted in a background tab', async () => {
    await loadSettings('en', 800, 500);
    await page.eval(`(async () => {
      const { Terminal } = await import('/host/src/ui/vendor/xterm.mjs');
      const open = Terminal.prototype.open;
      window.hostTerminals = [];
      Terminal.prototype.open = function (parent) {
        hostTerminals.push(this);
        return open.call(this, parent);
      };
    })()`);
    const rows = [1, 2].map((id) => ({ id, here: true, attached: true, name: 'Host' }));
    const links = await page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch');
      bridge.filter(({ cmd }) => cmd === 'connect').map(({ id }) => id)`);
    assert.equal(links.length, 2);
    for (const [index, link] of links.entries()) {
      await page.eval(`terminalConnected(${link})`);
      for (const type of ['bound', 'attach-ready']) {
        const message = { t: type, id: rows[index].id };
        await page.eval(`terminalMessage(${link}, false, ${lit(JSON.stringify(message))})`);
      }
    }
    assert.equal(await page.eval("document.querySelector('.tab[aria-selected=true] .tab-title').textContent"), '#1');
    await page.eval('window.hostTerminal = hostTerminals.find(term => term.element.isConnected)');
    assert.equal(await page.eval('hostTerminal.unicode.activeVersion'), '11');
    assert.deepEqual(await page.eval(`(() => {
      const pane = document.querySelector('.pane');
      const body = pane.querySelector('.pane-body').getBoundingClientRect();
      const grid = pane.querySelector('.xterm-screen').getBoundingClientRect();
      return [grid.left - body.left, getComputedStyle(pane.querySelector('.pane-label')).backgroundColor];
    })()`), [8, 'rgb(14, 17, 22)']);
    await assertScreenBackground(page, '.pane');
    await page.eval(`new Promise(resolve => hostTerminal.write(${lit(
      '\x1b[48;2;55;55;55mFull-width background\x1b[K\x1b[0m\r\n' +
      '\x1b[48;2;55;55;55mShort color segment\x1b[0m\r\n' +
      '\x1b[44mIndexed background\x1b[K\x1b[0m\r\n$ Plain prompt',
    )}, resolve))`);
    await page.until("document.querySelector('.pane .xterm-rows')?.textContent.includes('Plain prompt')", 'colored and plain rows rendered');
    const readGutters = async (name) => {
      const clips = await page.eval(`(() => {
        const pane = document.querySelector('.pane-body').getBoundingClientRect();
        const row = [...document.querySelector('.pane .xterm-rows').children].find(el => el.textContent.includes(${lit(name)}));
        const { top, height } = row.getBoundingClientRect();
        return [pane.left + 1, pane.right - 2].map(x => ({ x: Math.floor(x), y: Math.floor(top + height / 2), width: 1, height: 1, scale: 1 }));
      })()`);
      const colors = [];
      for (const clip of clips) colors.push(await screenshotPixel(page, clip));
      return colors;
    };
    const gray = 'rgb(55, 55, 55)', screen = 'rgb(14, 17, 22)';
    const indexed = await page.eval(`getComputedStyle(document.querySelector('.xterm-rows .xterm-bg-4')).backgroundColor`);
    assert.deepEqual(await readGutters('Full-width'), [gray, gray]);
    assert.deepEqual(await readGutters('Short color'), [gray, screen]);
    assert.deepEqual(await readGutters('Indexed background'), [indexed, indexed]);
    assert.deepEqual(await readGutters('Plain prompt'), [screen, screen]);
    await page.eval(`new Promise(resolve => hostTerminal.write(${lit('\x1b[1;1H')}, resolve))`);
    assert.deepEqual(await readGutters('Full-width'), [gray, gray], 'a cursor on the first cell does not color the margins');
    await page.eval('hostTerminal.select(0, 0, hostTerminal.cols)');
    assert.deepEqual(await readGutters('Full-width'), [gray, gray], 'selection stays inside the grid');
    await page.eval('hostTerminal.clearSelection()');
    await page.eval("document.querySelectorAll('.tab')[1].click()");
    await assertScreenBackground(page, '.pane');
  });
});

test('both terminals wait for the shipped faces and can open with system fonts', { timeout: 30000 }, async (t) => {
  const { page, load, loadSettings } = await launch(t);
  // These assertions inspect the DOM renderer's cells and their platform fonts.
  await page.send('Network.enable');
  await page.send('Network.setBlockedURLs', { urls: ['*/vendor/addon-webgl.mjs'] });
  await page.send('DOM.enable');
  await page.send('CSS.enable');
  const family = 'Deskway Maple Mono';
  const requests = [400, 700].map((weight) => `${weight} 12px "${family}"`);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const load = document.fonts.load.bind(document.fonts);
    const setTimer = window.setTimeout.bind(window);
    const clearTimer = window.clearTimeout.bind(window);
    const fontTimer = Symbol();
    window.setTimeout = (callback, delay, ...args) => {
      if (delay !== 2000) return setTimer(callback, delay, ...args);
      window.expireFontWait = () => callback(...args);
      return fontTimer;
    };
    window.clearTimeout = (id) => {
      if (id === fontTimer) window.expireFontWait = undefined;
      else clearTimer(id);
    };
    window.fontLoads = new Map();
    document.fonts.load = (font) => new Promise((resolve, reject) => {
      fontLoads.set(font, (ok) => {
        if (!ok) return reject(new Error('font unavailable'));
        const loaded = load(font);
        resolve(loaded);
        return loaded;
      });
    });
  }` });
  const gate = async (surface, outcome) => {
    await page.until('window.fontLoads?.size === 2 && !window.fixture', 'regular and bold font requests');
    assert.deepEqual(await page.eval('[...fontLoads.keys()]'), requests);
    if (surface === 'browser') {
      assert.equal(await page.eval("document.querySelector('.terminal-opening-body > span')?.textContent"),
        WEB_TEXTS['zh-Hans']['terminal.openPrepare']);
    }
    assert.equal(await page.eval("!!document.querySelector('.xterm')"), false);
    await page.eval(`fontLoads.get(${lit(requests[0])})(true)`);
    await page.until(`Array.from(document.fonts).some((face) => face.family.includes(${lit(family)})
      && face.weight === '400' && face.status === 'loaded')`, 'regular face loaded');
    assert.equal(await page.eval("!!document.querySelector('.xterm')"), false);
    if (outcome === 'after the wait expires') await page.eval('expireFontWait()');
    else await page.eval(`fontLoads.get(${lit(requests[1])})(${outcome === 'with both faces loaded'})`);
  };

  const message = (link, event) => page.eval(`terminalMessage(${link}, false, ${lit(JSON.stringify(event))})`);
  const writeHost = (link) => page.eval(`terminalMessage(${link}, true, ${lit(chineseOutput)})`);
  for (const surface of ['browser', 'host']) for (const outcome of ['with both faces loaded', 'after a face fails', 'after the wait expires']) {
    await t.test(`${surface} opens ${outcome}`, async () => {
      let cols;
      if (surface === 'browser') {
        await Promise.all([load({ lang: 'zh-Hans' }), gate(surface, outcome)]);
        await page.eval("fixture.write('中')");
        assert.equal(await page.eval('fixture.term.buffer.active.getLine(0).getCell(0).getWidth()'), 2);
        cols = await page.eval('fixture.term.cols');
      } else {
        await loadSettings('zh-Hant', 800, 500);
        assert.equal(await page.eval('fontLoads.size'), 0);
        assert.equal(await page.eval("performance.getEntriesByType('resource').some(({ name }) => name.includes('/fonts/MapleMonoNL-'))"), false);
        const link = await page.eval(`setTerminalStatus([], false, 'epoch'); bridge.findLast(({ cmd }) => cmd === 'connect').id`);
        await Promise.all([page.eval(`terminalConnected(${link})`), gate(surface, outcome)]);
        await message(link, { t: 'bound', id: 1, shell: 'PowerShell' });
        const frames = () => page.eval("bridge.filter(({ cmd }) => cmd === 'send').map(({ data }) => JSON.parse(data))");
        const [bind] = await frames();
        assert.equal(bind.t, 'bind');
        assert.deepEqual((await frames()).filter(({ t }) => t === 'resize'), []);
        await message(link, { t: 'opened', id: 1 });
        await writeHost(link);
        const sizes = (await frames()).filter(({ t }) => t === 'resize');
        assert.equal(sizes.length, 1);
        // The size sent is the one the pane measured (its rendered rows), not the detached emulator's.
        await page.until(`document.querySelectorAll(${lit('#panes .xterm-rows > div')}).length === ${sizes[0].rows}`, 'the pane renders the rows it sent');
        assert.ok(sizes[0].cols > bind.cols);
        cols = sizes[0].cols;
      }
      const cjk = surface === 'browser' ? 'Deskway Terminal CJK zh-Hans' : 'Deskway Terminal CJK zh-Hant';
      const shipped = outcome === 'with both faces loaded';
      const stack = await chineseGlyphFont(page, [...(shipped ? [family] : []), ...systemMono, cjk]);
      if (!shipped) await assertFallbackCellWidths(page, cols);
      await assertPlatformCjkFont(page, surface);
      assert.equal(await page.eval(`getComputedStyle(${chineseGlyph}).fontVariantLigatures`), 'none');
      if (surface === 'host') assert.equal(await page.eval("getComputedStyle(document.getElementById('sample')).fontFamily"), stack);

      if (outcome !== 'after the wait expires') return;
      await page.eval(`fontLoads.get(${lit(requests[1])})(true)`);
      assert.equal(await chineseGlyphFont(page, [...systemMono, cjk]), stack);
      if (surface === 'browser') {
        const next = await page.eval(`fixture.switchTerminal(2); fixture.write('中').then(() => fixture.frames.findLast(({ t }) => t === 'open').id)`);
        assert.equal(next, 2);
        await chineseGlyphFont(page, [family, ...systemMono, cjk]);
      } else {
        await page.eval(`setLang(${lit({ lang: 'zh-Hans', dict: HOST_TEXTS['zh-Hans'] })})`);
        const translatedCjk = 'Deskway Terminal CJK zh-Hans';
        await chineseGlyphFont(page, [...systemMono, translatedCjk]);
        const rows = [1, 2].map((id) => ({ id, here: true, attached: true, name: 'Host' }));
        const next = await page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch');
          bridge.findLast(({ cmd }) => cmd === 'connect').id`);
        await page.eval(`terminalConnected(${next})`);
        await message(next, { t: 'bound', id: 2 });
        await message(next, { t: 'attach-ready', id: 2 });
        await message(next, { t: 'opened', id: 2 });
        await page.eval("document.querySelectorAll('.tab')[1].click()");
        await writeHost(next);
        await chineseGlyphFont(page, [family, ...systemMono, translatedCjk]);
        await page.eval("document.querySelectorAll('.tab')[0].click()");
        await chineseGlyphFont(page, [...systemMono, translatedCjk]);
      }
    });
  }
});

test('the terminal renders output when the WebGL addon cannot load', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.send('Network.enable');
  await page.send('Network.setBlockedURLs', { urls: ['*/vendor/addon-webgl.mjs'] });
  await load();
  assert.equal(await page.eval(`!!${webglCanvas}`), false);
  await page.eval("fixture.receive('DOM renderer output')");
  await page.until(`${domRows}?.textContent.includes('DOM renderer output')`, 'output rendered by the DOM fallback');
  assert.deepEqual(page.errors, []);
});

test('WebGL context loss restores DOM rendering in the same terminal', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t, { webgl: true });
  await load();
  await page.eval(`window.originalTerm = fixture.term;
    window.originalCanvas = ${webglCanvas};
    originalCanvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();`);
  await page.until(`!originalCanvas.isConnected && !!${domRows}`, 'WebGL disposed and DOM renderer restored');
  assert.equal(await page.eval('fixture.term === originalTerm'), true);
  await page.eval("fixture.receive('output after context loss')");
  await page.until(`${domRows}?.textContent.includes('output after context loss')`, 'output rendered after context loss');
  await page.eval('fixture.switchTerminal(2)');
  await page.until(`fixture.term !== originalTerm && !!${webglCanvas}`, 'the new terminal uses WebGL');
  assert.deepEqual(page.errors, []);
});

test('terminal output uses Unicode 11 widths for emoji', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const columns = await page.eval(`(async () => {
    const buffer = fixture.term.buffer.active;
    await fixture.write(${lit('✅完成│')});
    const first = buffer.cursorX;
    await fixture.write(${lit('\r\n🚀x│')});
    return [first, buffer.cursorX];
  })()`);
  assert.deepEqual(columns, [7, 4]);
  assert.deepEqual(page.errors, []);
});

test('copy mode follows the terminal grid in both layouts and renderers', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t, { webgl: true });
  await page.send('Network.enable');
  for (const renderer of ['WebGL', 'DOM']) {
    if (renderer === 'DOM') await page.send('Network.setBlockedURLs', { urls: ['*/vendor/addon-webgl.mjs'] });
    for (const [width, height, portrait] of [[390, 844, true], [1280, 800, false]]) {
      await t.test(`${renderer} at ${width}×${height}`, async () => {
        await page.metrics(width, height, portrait, portrait ? 3 : 1.25);
        await load();
        await page.until(`!!${renderer === 'DOM' ? domRows : webglCanvas}`, renderer);
        await page.eval('fixture.writeCopySample(900)');
        await touch(page, 'touchStart', [await page.eval('fixture.cell(3, 0)')]);
        try { await page.until(`!!document.querySelector(${lit(overlay)})`, 'copy mode'); }
        finally { await touch(page, 'touchEnd', []); }

        const inspectGrid = `(() => {
          const term = fixture.term;
          const screen = term.element.querySelector('.xterm-screen').getBoundingClientRect();
          const cellWidth = screen.width / term.cols, cellHeight = screen.height / term.rows;
          const output = document.querySelector('.terminal-selection-text');
          const origin = output.getBoundingClientRect();
          const rows = [...output.querySelectorAll('[data-row]')];
          const first = Math.floor(output.scrollTop / cellHeight);
          const last = Math.ceil((output.scrollTop + output.clientHeight) / cellHeight);
          const buffer = term.buffer.active;
          const range = document.createRange();
          const failures = [];
          let checked = 0;
          const close = (actual, expected, label) => {
            if (Math.abs(actual - expected) > 1) failures.push([label, actual, expected]);
          };
          close(origin.left, screen.left, 'grid origin');
          const visible = [];
          for (const row of rows) {
            const index = Number(row.dataset.row);
            if (index < first || index >= last) continue;
            visible.push(index);
            const line = buffer.getLine(index);
            const rect = row.getBoundingClientRect();
            close(rect.top, origin.top + index * cellHeight - output.scrollTop, 'row ' + index);
            const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
            let node = walker.nextNode(), offset = 0;
            for (let col = 0; col < line.length;) {
              const cell = line.getCell(col);
              const text = cell.getChars() || ' ';
              if (offset === node?.length) { node = walker.nextNode(); offset = 0; }
              if (node?.data.slice(offset, offset + text.length) !== text) {
                failures.push(['cell text', index, col, text]);
                break;
              }
              range.setStart(node, offset);
              range.setEnd(node, offset += text.length);
              const glyph = range.getBoundingClientRect();
              close(glyph.left, origin.left + col * cellWidth, [index, col, text, 'left']);
              if (/^[ -~]$/.test(text)) close(glyph.width, cellWidth, [index, col, text, 'width']);
              else if (cell.getWidth() === 2 && text !== '😀') {
                const width = node.parentElement.classList.contains('terminal-selection-cell')
                  ? node.parentElement.getBoundingClientRect().width : glyph.width;
                close(width, 2 * cellWidth, [index, col, text, 'wide cell']);
              }
              checked++;
              col += cell.getWidth();
            }
          }
          return { failures: failures.slice(0, 12), checked, visible, first, last, rows: rows.length,
            length: buffer.length, cellHeight, scrollHeight: output.scrollHeight, scrollTop: output.scrollTop,
            initialTop: buffer.viewportY * cellHeight, overflow: output.scrollWidth - output.clientWidth };
        })()`;
        const checkGrid = async () => {
          const alignment = await page.eval(inspectGrid);
          assert.deepEqual(alignment.failures, []);
          const count = Math.min(alignment.last, alignment.length) - alignment.first;
          assert.deepEqual(alignment.visible, Array.from({ length: count }, (_, i) => alignment.first + i));
          assert.equal(alignment.overflow, 0);
          assert.ok(alignment.checked > 0);
          assert.ok(Math.abs(alignment.scrollHeight - alignment.length * alignment.cellHeight) <= 1);
          return alignment;
        };
        const initial = await checkGrid();
        assert.ok(Math.abs(initial.scrollTop - initial.initialTop) <= 1);
        assert.ok(initial.rows < initial.length);

        const [grew, retained, atTop, copied] = await page.eval(`(async () => {
          const output = document.querySelector('.terminal-selection-text');
          const first = output.querySelector('[data-row="' + (fixture.term.buffer.active.viewportY + 2) + '"]');
          const second = first.nextElementSibling;
          const anchor = second.querySelector('span').firstChild, focus = first.querySelector('span').firstChild;
          getSelection().setBaseAndExtent(anchor, 4, focus, fixture.term.cols - 3);
          const earliest = output.querySelector('[data-row]');
          const edge = Number(earliest.dataset.row);
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
          output.scrollTop = (edge + 20) * ${lit(initial.cellHeight)};
          await frame();
          const grew = Number(output.querySelector('[data-row]').dataset.row) < edge;
          output.scrollTop = 0;
          await frame();
          const atTop = output.querySelector('[data-row="0"]') !== null;
          const retained = getSelection().anchorNode === anchor && getSelection().focusNode === focus && earliest.isConnected;
          const clipboardData = new DataTransfer();
          output.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }));
          return [grew, retained, atTop, clipboardData.getData('text/plain')];
        })()`);
        assert.ok(grew);
        assert.ok(retained);
        assert.ok(atTop);
        assert.equal(copied, 'aaacont');
        assert.equal((await checkGrid()).scrollTop, 0);
        assert.deepEqual(page.errors, []);
      });
    }
  }
});

test('controller shows one blue history slider and hides it in alternate-screen TUIs', async (t) => {
  const { page, load } = await launch(t);
  await load();
  const thumb = '.terminal-emulator .xterm-scrollable-element > .scrollbar.vertical > .slider';
  const slider = `document.querySelector(${lit(thumb)})`;
  const bar = `${slider}.parentElement`;
  await page.eval(`fixture.write(${lit('History\r\n'.repeat(450))})`);
  await page.eval('fixture.term.scrollLines(-140)');
  await page.until("!document.querySelector('.terminal-bottom').hidden", 'viewing earlier terminal output');
  await page.until(`getComputedStyle(${bar}).opacity === '1'`, 'the history slider stays visible');
  assert.deepEqual(await page.eval(`(() => {
    const style = getComputedStyle(${slider});
    return [document.querySelectorAll(${lit(thumb)}).length, style.backgroundColor, style.backgroundClip,
      parseFloat(style.width) - 2 * parseFloat(style.borderLeftWidth), getComputedStyle(${bar}).pointerEvents];
  })()`), [1, 'rgb(37, 99, 235)', 'padding-box', 2, 'auto']);
  const beforeDrag = await page.eval('fixture.term.buffer.active.viewportY');
  await swipe(page, await centre(page, thumb), [0, 9], 8);
  await page.until(`fixture.term.buffer.active.viewportY > ${beforeDrag} + 20 && !${slider}.classList.contains('active')`,
    'touch drags the scrollbar toward later output and releases it');
  await page.eval(`fixture.write(${lit(enterAlt + 'TUI\r\n'.repeat(120))})`);
  await page.until(`fixture.term.buffer.active.type === 'alternate'
    && getComputedStyle(${bar}).opacity === '0' && document.querySelector('.terminal-bottom').hidden`,
  'the alternate screen has no history slider');
  await page.eval(`fixture.write(${lit(leaveAlt)})`);
  await page.until(`fixture.term.buffer.active.type === 'normal' && getComputedStyle(${bar}).opacity === '1'`, 'history returns');
  assert.deepEqual(page.errors, []);
});

test('copy mode keeps scrollback stable while returning output credit', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`(async () => {
    fixture.term.options.scrollback = 2;
    await fixture.write('first\\r\\nsecond\\r\\n' + 'history\\r\\n'.repeat(fixture.term.rows - 1));
    fixture.term.scrollToTop();
  })()`);
  await touch(page, 'touchStart', [await page.eval('fixture.cell(3, 0)')]);
  try { await page.until(`!!document.querySelector(${lit(overlay)})`, 'copy mode'); }
  finally { await touch(page, 'touchEnd', []); }

  const copiedText = `(() => {
    const output = document.querySelector('.terminal-selection-text');
    const text = output.querySelector('[data-row="0"] span').firstChild;
    getSelection().setBaseAndExtent(text, 0, text, 5);
    const clipboardData = new DataTransfer();
    output.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }));
    return clipboardData.getData('text/plain');
  })()`;
  const acks = `fixture.frames.filter(({ t }) => t === 'ack').map(({ bytes }) => bytes)`;
  const lines = `(() => {
    const buffer = fixture.term.buffer.active;
    return [0, buffer.length - 2, buffer.length - 1].map((row) => buffer.getLine(row).translateToString(true));
  })()`;
  const initial = await page.eval(lines);
  assert.equal(await page.eval(copiedText), 'first');
  const chunks = ['new one\r\n', 'new two'];
  await page.eval(`(async () => {
    for (const chunk of ${lit(chunks)}) fixture.receive(chunk);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  })()`);
  assert.deepEqual(await page.eval(lines), initial);
  const credited = chunks.map((chunk) => Buffer.byteLength(chunk));
  assert.deepEqual(await page.eval(acks), credited);
  assert.equal(await page.eval(copiedText), 'first');

  await tap(page, await centre(page, done));
  await page.until(`${lines}.at(-1) === 'new two'`, 'queued writes rendered');
  assert.deepEqual(await page.eval(lines), ['second', 'new one', 'new two']);
  assert.deepEqual(await page.eval(acks), credited);

  await touch(page, 'touchStart', [await page.eval('fixture.cell(3, 0)')]);
  try { await page.until(`!!document.querySelector(${lit(overlay)})`, 'copy mode reopened'); }
  finally { await touch(page, 'touchEnd', []); }
  await page.eval(`(() => {
    const chunk = new Uint8Array(16384);
    // NULs fill the queue without changing the display. The last chunk leaves a visible marker.
    for (let i = 0; i < 1023; i++) fixture.receive(chunk.buffer);
    chunk.set(new TextEncoder().encode('\\r\\nlimit reached'), chunk.length - 15);
    fixture.receive(chunk.buffer);
  })()`);
  assert.equal(await page.eval(`!!document.querySelector(${lit(overlay)})`), false);
  assert.equal(await page.eval("document.querySelector('.stack > .note-card.passive:last-child').textContent"),
    'Copy mode closed because there was too much output.');
  await page.until(`${lines}.at(-1) === 'limit reached'`, 'output applied after the limit');
  assert.equal(await page.eval(`${acks}.length`), credited.length + 1024);
  assert.deepEqual(page.errors, []);
});

test('terminal exit follows the final output held in copy mode', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`fixture.write('Before copy mode\\r\\n')`);
  await touch(page, 'touchStart', [await page.eval('fixture.cell(3, 0)')]);
  try { await page.until(`!!document.querySelector(${lit(overlay)})`, 'copy mode'); }
  finally { await touch(page, 'touchEnd', []); }

  assert.equal(await page.eval(`(() => {
    fixture.receive('Final line one\\r\\n');
    fixture.receive('Final line two');
    fixture.exit();
    return !document.querySelector('.view-panel');
  })()`), true, 'the chooser waits for the held writes');
  await page.until("!!document.querySelector('.view-panel')", 'chooser after shell exit');
  assert.equal(await page.eval("document.querySelector('.terminal-status').hidden"), true);
  assert.equal(await page.eval('fixture.endReason'), null);
  assert.deepEqual(await page.eval(`(() => {
    const buffer = fixture.term.buffer.active;
    const row = buffer.baseY + buffer.cursorY;
    return [row - 1, row].map((index) => buffer.getLine(index).translateToString(true));
  })()`), ['Final line one', 'Final line two']);
  assert.equal(await page.eval(`!!document.querySelector(${lit(overlay)})`), false);
  assert.deepEqual(page.errors, []);
});

test('host terminal IME stays at the settled cursor during output and follows after quiet', { timeout: 30000 }, async (t) => {
  const { page, loadSettings } = await launch(t);
  await loadSettings('en', 800, 500);
  const link = await page.eval(`(async () => {
    const { Terminal } = await import('/host/src/ui/vendor/xterm.mjs');
    const open = Terminal.prototype.open;
    Terminal.prototype.open = function (parent) {
      window.hostTerminal = this;
      return open.call(this, parent);
    };
    setTerminalStatus(${lit([{ id: 1, here: true, attached: true }])}, false, 'epoch');
    return bridge.find(({ cmd }) => cmd === 'connect').id;
  })()`);
  await page.eval(`terminalConnected(${lit(link)})`);
  for (const type of ['bound', 'attach-ready', 'opened']) {
    await page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify({ t: type, id: 1 }))})`);
  }
  await page.until(`document.activeElement.matches(${lit(hostTerminalTyping)})`, 'focused host terminal');
  const positions = await page.eval(`(async () => {
    const term = window.hostTerminal;
    if (document.activeElement !== term.textarea || term.textarea.inert) throw new Error('Host textarea is not focusable');
    const textarea = term.textarea;
    const preedit = term.element.querySelector('.composition-view');
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const position = (el) => [parseFloat(el.style.left), parseFloat(el.style.top)];
    const both = () => [position(textarea), position(preedit)];
    const expected = (col, row) => {
      const screen = term.element.querySelector('.xterm-screen').getBoundingClientRect();
      return [col * screen.width / term.cols, row * screen.height / term.rows];
    };
    const compose = (type, data) => textarea.dispatchEvent(new CompositionEvent(type, { data }));
    const move = (col, row) => new Promise((resolve) => term.write('\\x1b[' + (row + 1) + ';' + (col + 1) + 'H', resolve));
    await move(6, 2);
    await pause(190);
    const idle = position(textarea);
    await move(1, 9);
    await pause(30);
    const busy = position(textarea);
    compose('compositionstart');
    compose('compositionupdate', '中文');
    const composing = [both()];
    for (let i = 0; i < 7; i++) {
      await move(10 + i, 12);
      await pause(30);
      composing.push(both());
    }
    await pause(170);
    const followed = both();
    compose('compositionend', '中文');
    await move(4, 3);
    await pause(30);
    const endedBusy = position(textarea);
    await pause(170);
    return { idle, busy, composing, followed, endedBusy, endedQuiet: position(textarea),
      expected: [expected(6, 2), expected(16, 12), expected(4, 3)] };
  })()`);
  const [start, afterOutput, afterEnd] = positions.expected;
  const near = (actual, expected) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1,
    `${actual} must match ${expected}`));
  near(positions.idle, start);
  near(positions.busy, start);
  for (const pair of positions.composing) for (const position of pair) near(position, start);
  for (const position of positions.followed) near(position, afterOutput);
  near(positions.endedBusy, afterOutput);
  near(positions.endedQuiet, afterEnd);
  assert.deepEqual(page.errors, []);
});

test('the computer Terminal action waits for a choice only when terminals exist', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`fixture.launchFromDetail(${lit([{ id: 7, attached: false }])})`);
  await page.until("!!document.querySelector('.view-panel .view-row button')", 'chooser is open');
  assert.deepEqual(await page.eval("fixture.launchFrames.filter(({ channel }) => channel === 'terminal')"), []);
  await page.eval("document.querySelector('.view-panel .view-row button').click()");
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === 7)", 'chosen terminal opened');

  await load();
  await page.eval(`fixture.launchFromDetail(${lit([])})`);
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open')", 'terminal opened directly');
  assert.equal(await page.eval("!!document.querySelector('.view-panel')"), false);
});


test('the session panel browses sections and opens the selected item', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const picker = '.view-panel';
  const tab = (view) => '[data-session-target=' + view + ']';
  const row = (item) => '[data-session-item=' + item + ']';
  const click = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const attr = (selector, name) => page.eval(`document.querySelector(${lit(selector)})?.getAttribute(${lit(name)})`);
  const texts = (selector) => page.eval(`[...document.querySelectorAll(${lit(selector)})].map(el => el.textContent.trim())`);
  const count = (selector) => page.eval(`document.querySelectorAll(${lit(selector)}).length`);
  const wait = (selector) => page.until(`!!document.querySelector(${lit(selector)})`, selector);
  const current = 'fixture.launchSession.currentView';
  const ready = async (view, options) => {
    await load();
    await page.eval(`fixture.preparePanel(${lit({ view, ...options })})`);
    await page.until(`fixture.launchChannels.has('file-manager')`, 'workspace available');
    if (view === 'terminal') {
      await wait(picker + ' .list .view-row button');
      await click(picker + ' .list .view-row button');
      await page.until(`fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === 1)`, 'terminal opening');
      await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'opened', id: 1, replay: 0 })})`);
      await page.until('fixture.launchSession.workspace.terminal.controlsReady', 'terminal attached');
    }
  };
  const browse = async (from, view) => {
    await click('[data-session-view]');
    assert.equal(await attr(tab(from), 'aria-selected'), 'true');
    await click(tab(view));
    assert.equal(await attr(tab(view), 'aria-selected'), 'true');
    assert.equal(await page.eval(current), from);
    assert.equal(await count(picker), 1);
  };
  const opened = async (view) => {
    await page.until(current + ' === ' + lit(view), view);
    assert.equal(await count(picker), 0);
    await click('[data-session-view]');
    assert.equal(await attr(tab(view), 'aria-selected'), 'true');
    await click('[data-session-view]');
  };
  const requests = (type) => page.eval(`fixture.launchFrames.filter(({ channel, message }) =>
    channel === 'file-manager' && message.t === ${lit(type)}).map(({ message }) => message)`);

  await t.test('Desktop shares display ordering, labels and current state with the screen picker', async () => {
    await ready('terminal');
    await browse('terminal', 'desktop');
    assert.deepEqual(await texts(row('display') + ' small'), ['1920×1080', '2560×1440']);
    assert.deepEqual(await texts(row('display') + ' .tag'), [tText('display.primary'), tText('display.current')]);
    assert.equal(await count(row('display') + '[aria-current=true]'), 1);
    await click(row('display') + ':last-child');
    await opened('desktop');
    const messages = await page.eval('fixture.launchFrames.map(({ message }) => message)');
    const selected = messages.findIndex(({ t }) => t === 'display');
    const video = messages.findIndex(({ t, show }) => t === 'desktop-video' && show);
    assert.equal(messages[selected]?.v, 'secondary');
    assert.ok(video > selected);
    await page.eval(`fixture.launchMessage({ t: 'displays', list: fixture.panelDisplays, cur: 'secondary' })`);
    await click('.toolbar button[aria-label^="Switch display"]');
    assert.deepEqual(await texts('.display-btn .display-size'), ['1920×1080', '2560×1440']);
    assert.deepEqual(await texts('.display-btn .display-name'), [tText('display.nameMain', { i: 1 }), tText('display.name', { i: 2 })]);
    assert.deepEqual(await texts('.display-btn[aria-pressed=true] .display-size'), ['2560×1440']);
    await click('.toolbar button[aria-label^="Switch display"]');
    await click('[data-session-view]');
    assert.deepEqual(await texts(row('display') + '[aria-current=true] small'), ['2560×1440']);
    await click(row('display') + ':first-child');
    await opened('desktop');
    assert.deepEqual(await page.eval(`fixture.launchFrames.filter(({ message }) => message.t === 'display')
      .map(({ message }) => message.v)`), ['secondary', 'primary']);
    await click('[data-session-view]');
    await page.eval("fixture.launchSession.caps.delete('workspace'); fixture.launchSession.workspace.updateControls()");
    assert.equal(await count(tab('files')), 0);
  });

  await t.test('Terminal keeps its tools and list, and a single display still gets a row', async () => {
    await ready('desktop', { twoDisplays: false });
    await browse('desktop', 'terminal');
    assert.equal(await count('.terminal-tools .stepper'), 1);
    assert.deepEqual(await texts('.terminal-tools > button'), []);
    assert.equal((await texts('.terminal-tools button')).includes(tText('terminal.compose')), false);
    assert.deepEqual(await texts('.terminal-create > button'), [tText('terminal.new')]);
    assert.equal(await count('.session-section .view-row'), 2);
    assert.equal(await page.eval("fixture.launchChannels.has('terminal')"), false);
    await click(tab('desktop'));
    assert.equal(await attr(tab('desktop'), 'aria-selected'), 'true');
    assert.equal(await count(row('display')), 1);
    await click(tab('terminal'));
    await click('.session-section .view-row button');
    await opened('terminal');
    await page.until(`fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === 1)`, 'chosen terminal');
  });

  for (const view of ['desktop', 'files']) await t.test('takeover selects Terminal from ' + view, async () => {
    await ready('terminal');
    await browse('terminal', view);
    await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'detached', reason: 'taken' })})`);
    assert.equal(await attr(tab('terminal'), 'aria-selected'), 'true');
    assert.deepEqual(await texts(picker + ' .notice[role=status]'), [tText('terminal.takenHere', { id: 1 })]);
    assert.equal(await count(picker), 1);
  });

  for (const item of ['saved-folder', 'terminal-directory', 'place', 'path-dialog']) await t.test('Files: ' + item, async () => {
    const attached = item === 'terminal-directory';
    const saved = item !== 'path-dialog';
    const from = attached ? 'terminal' : 'desktop';
    await ready(from, { saved });
    await browse(from, 'files');
    assert.deepEqual(await texts('.session-section [role=status]'), [tText('common.loading')]);
    assert.equal(await count('.session-section button'), 0);
    assert.deepEqual(await requests('places'), []);
    await page.eval('fixture.openPanelFileManager()');
    await wait(row('place'));
    assert.equal(await page.eval(current), from);
    assert.deepEqual(await requests('list'), []);
    assert.equal((await requests('places')).length, 1);
    assert.equal(await count(row('saved-folder')), Number(saved));
    assert.equal(await count(row('terminal-directory')), Number(attached));
    if (saved) {
      assert.deepEqual(await texts(row('saved-folder') + ' .tag'), [tText('terminal.lastUsed')]);
      assert.match(await attr(row('saved-folder') + ' small', 'title'), /^C:\\Users\\Fixture\\.*\\Reports 2026$/);
    }
    const places = await texts(row('place'));
    assert.deepEqual(places.slice(0, 4), ['files.home', 'files.place.desktop', 'files.place.downloads', 'files.place.documents'].map((key) => tText(key)));
    assert.match(places[4], /C:.*250\.0 GB.*500\.0 GB/);
    assert.deepEqual(await texts('.session-section > button'), [tText('files.enterPath')]);
    let displayedPath;
    if (attached) {
      await wait(row(item) + ' small[title]');
      assert.match((await texts(row(item)))[0], /#1’s current directory/);
      assert.equal(await attr(row(item) + ' small', 'title'), 'C:\\Users\\Fixture\\Projects\\deskway');
      await page.eval("fixture.panelPaths.cwd = [...fixture.panelPaths.home, btoa('After reselection')]");
      await click(tab('desktop'));
      await click(tab('files'));
      await wait(row(item) + ' small[title]');
      assert.equal(await attr(row(item) + ' small', 'title'), 'C:\\Users\\Fixture\\After reselection');
      displayedPath = await page.eval('fixture.panelPaths.cwd');
      await page.eval("fixture.panelPaths.cwd = [...fixture.panelPaths.home, btoa('After resolution')]");
    }
    const pathKey = { 'saved-folder': 'saved', 'terminal-directory': 'cwd', place: 'download', 'path-dialog': 'typed' }[item];
    if (item === 'path-dialog') {
      await click('.session-section > button');
      assert.equal(await page.eval(current), from);
      assert.equal(await count(picker), 0);
      await page.eval(`document.querySelector('.dialog input').value = ${lit('C:\\Typed')}`);
      await click('.dialog button[type=submit]');
    } else await click(row(item) + (item === 'place' ? ':nth-last-child(3)' : ''));
    await opened('files');
    await page.until('fixture.launchSession.workspace.files.listed', 'selected directory listed');
    assert.deepEqual((await requests('list')).map(({ path }) => path), [displayedPath ?? await page.eval(`fixture.panelPaths[${lit(pathKey)}]`)]);
    if (attached) assert.deepEqual((await requests('resolve-terminal-path')).map(({ id, text }) => [id, text]), [[1, '.'], [1, '.']]);
    await click('.files-path .dropdown button');
    assert.deepEqual(await texts('.files-path .menu-item'), [...places, tText('files.enterPath')]);
    if (item === 'place') {
      await click('.files-path .dropdown button');
      await browse('files', 'desktop');
      await click(row('display'));
      await opened('desktop');
      await browse('desktop', 'files');
      assert.equal(await attr(row('saved-folder') + ' small', 'title'), 'C:\\Users\\Fixture\\Downloads');
      await click(row('place'));
      await opened('files');
      const files = 'fixture.launchSession.workspace.files';
      await page.until(files + '.listed && !' + files + '.queue', 'folder requested on reentry');
      const { download, home } = await page.eval('fixture.panelPaths');
      assert.deepEqual((await requests('list')).map(({ path }) => path), [download, home]);
      assert.deepEqual(await page.eval(files + '.path'), home);
    }
  });
  assert.deepEqual(page.errors, []);
});

test('terminal opening deadlines recover an existing terminal and leave timed-out new terminals in the chooser', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const terminal = 'fixture.launchSession.workspace.terminal';
  const chooser = '.view-panel';
  const notice = '.terminal-opening';
  const click = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const openings = () => page.eval("fixture.launchFrames.filter(({ message }) => message.t === 'open').map(({ message }) => message)");
  const expiry = () => page.eval('fixture.expireOpenDeadline()');
  const waitFor = (condition, description) => page.until(condition, description);
  const title = () => page.eval(`document.querySelector(${lit(notice + ' .terminal-opening-body > span')})?.textContent`);
  const message = (frame) => page.eval(`fixture.launchTerminalMessage(${lit(frame)})`);
  const attach = async (id) => {
    await message({ t: 'opened', id });
    await waitFor(terminal + '.controlsReady', 'terminal rendered');
  };
  const start = async ({ connecting = false, rows = [{ id: 7 }] } = {}) => {
    await load();
    await page.eval(`fixture.controlOpenDeadlines(); fixture.launchFromDetail(${lit(rows)}, undefined, 'terminal',
      ${lit({ terminalConnecting: connecting })})`);
    if (rows.length) {
      const item = chooser + ' .view-row button';
      await waitFor(`!!document.querySelector(${lit(item)})`, 'terminal chooser');
      await click(item);
    }
    await waitFor("fixture.launchChannels.has('terminal')", 'terminal channel');
    if (!connecting) await waitFor("fixture.launchFrames.some(({ message }) => message.t === 'open')", 'open sent');
  };

  await t.test('unanswered open retries once and ignores a late frame from the closed channel', async () => {
    await start();
    await page.eval(`window.abandonedChannel = fixture.launchChannels.get('terminal'); window.lateOpen = abandonedChannel.onmessage;`);
    assert.equal(await expiry(), true);
    assert.equal(await title(), tText('terminal.openRetrying'));
    assert.equal(await page.eval('abandonedChannel.readyState'), 'closed');
    assert.deepEqual((await openings()).map(({ id, take }) => [id, take]), [[7, undefined], [7, undefined]]);
    await page.eval(`lateOpen({ data: ${lit(lit({ t: 'opened', id: 99 }))} })`);
    assert.equal(await page.eval(terminal + '.stream.phase'), 'opening');
    await attach(7);
    assert.equal(await expiry(), false);
  });

  await t.test('a connecting channel is replaced and two timeouts offer Retry and the chooser', async () => {
    await start({ connecting: true });
    assert.deepEqual(await openings(), []);
    await page.eval("window.abandonedChannel = fixture.launchChannels.get('terminal')");
    assert.equal(await expiry(), true);
    assert.equal(await page.eval('abandonedChannel.readyState'), 'closed');
    assert.equal(await title(), tText('terminal.openRetrying'));
    assert.equal(await expiry(), true);
    assert.equal(await title(), tText('terminal.openFailed', { id: 7 }));
    assert.equal(await page.eval(`!!document.querySelector(${lit(notice + ' .spinner')})`), false);
    const actions = notice + ' button';
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(actions)})].map(button => button.textContent)`),
      [tText('common.retry'), tText('terminal.chooseAnother')]);
    await click(actions + ':first-child');
    assert.equal(await expiry(), true);
    assert.equal(await expiry(), true);
    await click(actions + ':last-child');
    assert.equal(await expiry(), false);
    assert.deepEqual(await openings(), []);
    assert.equal(await page.eval(`!!document.querySelector(${lit(chooser + ' .view-row')})`), true);
  });

  await t.test('release and open deadlines preserve the original takeover revision', async () => {
    for (const releaseTimedOut of [true, false]) {
      await start();
      await attach(7);
      await page.eval(terminal + '.select(8, true, 41)');
      if (!releaseTimedOut) await message({ t: 'released' });
      assert.equal(await expiry(), true);
      const expected = [[7, undefined, undefined], [8, true, 41]];
      if (!releaseTimedOut) expected.push([8, true, 41]);
      assert.deepEqual((await openings()).map(({ id, take, holder_rev }) => [id, take, holder_rev]), expected);
      await attach(8);
      assert.equal(await expiry(), false);
    }
  });

  await t.test('new and group-new requests time out into the existing chooser', async () => {
    for (const group of [undefined, 'ws:build']) {
      await start({ rows: group ? [{ id: 7 }] : [] });
      if (group) {
        await attach(7);
        await page.eval(`fixture.launchSession.showView('terminal', null, false, ${lit(group)})`);
        await message({ t: 'released' });
      } else {
        await page.eval("fixture.launchSession.showView('terminal', null)");
        await message({ t: 'released' });
      }
      await waitFor("fixture.launchFrames.some(({ message }) => message.new === true)", 'new open sent');
      assert.equal(await expiry(), true);
      assert.equal(await expiry(), false);
      assert.deepEqual((await openings()).filter(({ new: fresh }) => fresh).map(({ group }) => group), [group]);
      assert.equal(await page.eval('fixture.launchSession.workspace.choosingTerminal'), true);
      assert.equal(await page.eval(`!!document.querySelector(${lit(chooser)})`), true);
    }
  });

  await t.test('session recovery and leaving the view cancel an open deadline', async () => {
    await start();
    await page.eval(`fixture.launchSession.connection.state = 'recovering';
      fixture.launchSession.onState(${lit({ state: 'recovering', cause: 'network' })});`);
    assert.equal(await expiry(), false);
    assert.equal((await openings()).length, 1);
    await start();
    await page.eval(terminal + '.transportLost()');
    assert.equal(await expiry(), false);
    assert.equal((await openings()).length, 1);
    await start();
    await page.eval("fixture.launchSession.showView('desktop')");
    assert.equal(await expiry(), false);
    assert.equal((await openings()).length, 1);
  });
  assert.deepEqual(page.errors, []);
});

test('list switching shows progress immediately and the chooser marks the last terminal used', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const row = '.view-panel .view-row';
  const button = '[data-session-view]';
  const open = (id) => `fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === ${lit(id)})`;
  const receive = (message) => page.eval(`fixture.launchTerminalMessage(${lit(message)})`);
  const received = (id) => receive({ t: 'opened', id, replay: 0 });
  await page.eval(`fixture.launchFromDetail(${lit([{ id: 2 }, { id: 7 }])})`);
  await page.until(`document.querySelectorAll(${lit(row)}).length === 2`, 'initial terminal chooser');
  await page.eval(`document.querySelector(${lit(row + ' button')}).click()`);
  await page.until(open(2), 'terminal 2 opening');
  await received(2);
  await page.until('fixture.launchSession.workspace.terminal.controlsReady', 'terminal 2 rendered');

  await page.eval(`document.querySelector(${lit(button)}).click();
    document.querySelectorAll(${lit(row + ' button')})[1].click()`);
  assert.equal(await page.eval("document.querySelector('.terminal-opening-body > span')?.textContent"), tText('terminal.openPrepare'));
  assert.equal(await page.eval(open(7)), false);
  await receive({ t: 'released' });
  await page.until(open(7), 'terminal 7 opening');
  assert.equal(await page.eval("document.querySelector('.terminal-opening-body > span')?.textContent"), tText('terminal.openNumbered', { id: 7 }));
  await received(7);
  await page.until('fixture.launchSession.workspace.terminal.controlsReady', 'terminal 7 rendered');

  await page.eval("fixture.launchSession.showView('desktop')");
  await receive({ t: 'released' });
  await page.eval(`document.querySelector(${lit(button)}).click();
    document.querySelector('[data-session-target="terminal"]').click()`);
  assert.equal(await page.eval(`document.querySelector(${lit(row + ' .tag')})?.textContent`), tText('terminal.lastUsed'));
  assert.equal(await page.eval(`document.querySelector(${lit(row + ' button')})?.getAttribute('aria-label')`),
    tText('terminal.return') + ' · ' + tText('terminal.numbered', { id: 7 }));

  const workspace = { id: 'ws:app', name: 'app', kind: 'workspace' };
  const grouped = { t: 'terminal-list', rev: 1, more: false, groups: [workspace, otherGroup],
    terminals: [
      { id: 2, since: 1, attached: false, left: 2, name: 'Phone', group: workspace.id },
      { id: 7, since: 1, attached: false, left: 2, name: 'Phone', group: otherGroup.id },
      { id: 8, since: 1, attached: false, left: 2, name: 'Phone', group: otherGroup.id },
    ] };
  await page.eval(`fixture.launchMessage(${lit(grouped)})`);
  const groupedRows = '.terminal-group-list';
  const topLevel = groupedRows + ' > .list:not(.terminal-group-section)';
  const toggle = groupedRows + ' .terminal-group-toggle';
  const assertTopLevel = async () => {
    assert.equal(await page.eval(`document.querySelector(${lit(topLevel + ' .tag')})?.textContent`), tText('terminal.lastUsed'));
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(topLevel + ' .view-row > button:first-of-type')})]
      .map((button) => button.getAttribute('aria-label'))`), [7, 8].map((id) => tText('terminal.return') + ' · ' + tText('terminal.numbered', { id })));
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(groupedRows + ' section')})].map((el) => el.dataset.group)`),
      [workspace.id]);
  };
  await assertTopLevel();
  assert.equal(await page.eval(`document.querySelector(${lit(toggle)}).getAttribute('aria-expanded')`), 'false');
  await page.eval(`document.querySelector(${lit(toggle)}).click()`);
  await assertTopLevel();
  const labels = () => page.eval(`[...document.querySelectorAll('${groupedRows} .view-row > button:first-of-type')]
    .map((button) => button.getAttribute('aria-label'))`);
  const returnLabel = (id) => tText('terminal.return') + ' · ' + tText('terminal.numbered', { id });
  assert.deepEqual(await labels(), [7, 8, 2].map(returnLabel), 'the ungrouped pin appears once');
  await page.eval(`window.memberBeforePin = document.querySelector('${groupedRows} .terminal-group-body .view-row')`);
  await page.eval(`fixture.launchMessage(${lit({ ...grouped, rev: 2,
    terminals: grouped.terminals.map((terminal) => terminal.id === 7 ? { ...terminal, group: workspace.id } : terminal),
  })})`);
  assert.deepEqual(await labels(), [7, 8, 2, 7].map(returnLabel), 'the shortcut leaves the host member order intact');
  assert.equal(await page.eval(`document.querySelector('${groupedRows} .terminal-group-body .view-row:first-child') === memberBeforePin`), true);
  await page.eval(`document.querySelector(${lit(toggle)}).click()`);
  assert.deepEqual(await labels(), [7, 8].map(returnLabel), 'folding the group leaves the shortcut');
});

test('a bounded replay loads earlier output and restores the top line', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const output = (start, count) => Array.from({ length: count }, (_, i) => 'History line ' + (start + i)).join('\r\n');
  const tail = output(151, 100) + '\r\nlog'.repeat(900);
  const full = output(1, 150) + '\r\n' + tail;
  const receive = (frame) => page.eval(`fixture.launchTerminalMessage(${lit(frame)})`);
  const replay = (text, truncated) => receive({ t: 'opened', id: 7, replay: Buffer.byteLength(text), truncated });
  const write = (text) => page.eval(`fixture.launchTerminalOutput(${lit(text)})`);
  const openFrames = "fixture.launchFrames.filter(({ message }) => message.t === 'open')";
  const lastOpen = openFrames + '.at(-1)?.message';
  const terminal = 'fixture.launchSession.workspace.terminal';
  const scrollback = terminal + '.emulator.buffer.active';
  const topLine = () => page.eval(`${scrollback}.getLine(${scrollback}.viewportY).translateToString(true)`);
  const button = '.terminal-load-earlier:not([hidden]) button';

  await page.eval(`fixture.launchFromDetail(${lit([{ id: 7 }])})`);
  await page.until("fixture.launchSession.caps?.has('workspace')", 'the control hello');
  await page.eval("document.querySelector('.view-panel .view-row button').click()");
  await page.until(`${lastOpen}?.id === 7`, 'terminal 7 opening');
  assert.equal(await page.eval(`${lastOpen}.replay_limit`), 80 * 1024);
  await replay(tail, true);
  assert.equal(await page.eval(`!!document.querySelector(${lit(button)})`), false);
  await write(tail);
  await page.until(terminal + '.controlsReady', 'the recent output rendered');
  assert.equal(await page.eval(`!!document.querySelector(${lit(button)})`), false);
  await page.eval(terminal + '.emulator.scrollToTop()');
  await page.until(`!!document.querySelector(${lit(button)})`, 'the history action at the top');
  assert.equal(await topLine(), 'History line 151');
  assert.equal(await page.eval(`document.querySelector(${lit(button)}).textContent`), tText('terminal.loadEarlier'));

  const setScrollback = (lines) => page.eval(`localStorage.setItem('deskway.scrollback', ${lit(String(lines))});
    window.dispatchEvent(new StorageEvent('storage', { key: 'deskway.scrollback' }));`);
  await setScrollback(1000);
  assert.equal(await page.eval(`${scrollback}.length`), 1000);
  assert.equal(await page.eval(`!!document.querySelector(${lit(button)})`), false);
  await setScrollback(20000);
  await page.until(`!!document.querySelector(${lit(button)})`, 'the history action returns when the buffer has room');

  await page.eval(`document.querySelector(${lit(button)}).click()`);
  assert.equal(await page.eval("!!document.querySelector('.terminal-opening')"), true);
  await receive({ t: 'released' });
  await page.until(openFrames + '.length === 2', 'full history requested');
  assert.equal(await page.eval(`${lastOpen}.replay_limit`), undefined);
  assert.equal(await page.eval(`${lastOpen}.id`), 7);
  await replay(full);
  await write(full);
  await page.until(terminal + '.controlsReady', 'the full history rendered');
  assert.equal(await topLine(), 'History line 151');
  assert.equal(await page.eval(`${scrollback}.getLine(0).translateToString(true)`), 'History line 1');
  assert.equal(await page.eval("!!document.querySelector('.terminal-opening')"), false);
  await page.eval(terminal + '.emulator.scrollToTop()');
  assert.equal(await page.eval(`!!document.querySelector(${lit(button)})`), false);
  assert.deepEqual(page.errors, []);
});

test('desktop-first workspace access changes on the same connection', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const status = (reason, account) => page.eval(`fixture.launchMessage(${lit({ t: 'workspace-access', reason, account })})`);
  const result = (value, fields = {}) => page.eval(`fixture.launchMessage(${lit({ t: 'workspace-unlock-result', result: value, ...fields })})`);
  const selectTerminal = (item) => page.eval(`(() => {
    document.querySelector('[data-session-view]').click();
    document.querySelector('[data-session-target=terminal]').click();
    document.querySelector(${lit(item)}).click();
  })()`);
  const card = '.workspace-access:not([hidden])';
  const read = (selector = card) => page.eval(`document.querySelector(${lit(selector)})?.textContent`);
  const password = `document.querySelector(${lit(card + ' input')})`;
  const submit = async () => {
    await page.eval(`${password}.focus(); ${password}.select()`);
    for (const key of 'fixture\r') {
      const code = key === '\r' ? 'Enter' : `Key${key.toUpperCase()}`;
      const event = { code, key: key === '\r' ? 'Enter' : key,
        windowsVirtualKeyCode: key === '\r' ? 13 : key.toUpperCase().charCodeAt(0) };
      await page.send('Input.dispatchKeyEvent', { ...event, type: 'keyDown', text: key });
      await page.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
    }
    return page.eval(`[${password}.value, ${password}.type]`);
  };

  await page.eval(`fixture.launchFromDetail(${lit([])}, 'locked', 'desktop')`);
  await page.until("fixture.launchSession.caps?.has('workspace')", 'unified desktop hello');
  await selectTerminal('[data-session-item=workspace-access]');
  assert.match(await read(), /Computer locked.*Local User/);
  assert.equal(await page.eval("fixture.launchChannels.has('terminal')"), false);
   await page.eval(`document.querySelector(${lit(card + ' .workspace-access-body > button')}).click()`);
  assert.equal(await page.eval("fixture.launchSession.currentView"), 'desktop');
  await selectTerminal('[data-session-item=workspace-access]');
  assert.match(await read(), /Computer locked/);
  await status('no_user_session');
  assert.match(await read(), /Nobody is signed in/);
  assert.equal(await page.eval(`!!document.querySelector(${lit(card + ' input')})`), false);
  await status('view_only');
  assert.match(await read(), /only allows desktop viewing/);
  await status('locked', 'Local User');
  const visibility = await page.eval(`(() => {
    const form = document.querySelector(${lit(card + ' form')});
    const input = form.querySelector('input');
    const toggle = form.querySelector('.password-toggle');
    input.value = 'fixture';
    input.focus();
    input.setSelectionRange(2, 4);
    const hidden = [input.type, toggle.getAttribute('aria-label')];
    toggle.click();
    const shown = [input.type, toggle.getAttribute('aria-label'), document.activeElement === input,
      input.value, input.selectionStart, input.selectionEnd];
    return { hidden, shown };
  })()`);
  assert.deepEqual(visibility, {
    hidden: ['password', 'Show password'], shown: ['text', 'Hide password', true, 'fixture', 2, 4],
  });
  assert.deepEqual(await submit(), ['', 'password']);
  assert.deepEqual(await page.eval("fixture.launchFrames.at(-1)"), {
    channel: 'input', message: { t: 'workspace-unlock', password: 'fixture' },
  });
  await result('wrong', { tries: 3 });
  assert.match(await read(), /Attempts left: 3/);
  await submit();
  await result('wait', { seconds: 1 });
  assert.match(await read(), /Try again in 1 sec/);
  await page.until(`!document.querySelector(${lit(card + ' button[type=submit]')}).disabled`, 'wait expires');
  await submit();
  await result('ok');
  await status(undefined);
  assert.equal(await read(), undefined);
  assert.equal(await page.eval("fixture.launchChannels.has('file-manager')"), true);
  await selectTerminal('.terminal-create > button');
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open')", 'terminal opens after password');
  assert.deepEqual(page.errors, []);
});

test('terminal components in headless Chrome', { timeout: 90000 }, async (t) => {
  const { page, load, openPreferences } = await launch(t);
  const write = (text) => page.eval(`fixture.write(${lit(text)})`);
  const cell = (col, row) => page.eval(`fixture.cell(${lit(col)}, ${lit(row)})`);
  const exists = (selector) => `!!document.querySelector(${lit(selector)})`;
  const output = () => page.eval('fixture.sent.join("")');
  const buffer = 'fixture.term.buffer.active';
  const scrollRows = (n) => Array.from({ length: n }, (_, i) => `line ${i}\r\n`).join('');
  const { press } = keyboardOf(page);
  const key = async (code, options) => {
    await press(code, true, options);
    await press(code, false, options);
  };
  const searchKey = async () => {
    await press('ControlLeft', true);
    await press('ShiftLeft', true);
    await key('KeyF', { key: 'F' });
    await press('ShiftLeft', false);
    await press('ControlLeft', false);
  };
  const mouseClick = async (selector) => click(page, await centre(page, selector));
  const tapElement = async (selector) => tap(page, await centre(page, selector));
  const tapSearch = async () => tap(page, await page.eval(`(() => {
    const { x, y, width, height } = ${searchButton}.getBoundingClientRect();
    return [x + width / 2, y + height / 2];
  })()`));
  const hold = async (at, selector) => {
    await touch(page, 'touchStart', [at]);
    try { await page.until(exists(selector), selector); }
    finally { await touch(page, 'touchEnd', []); }
  };
  const run = async (name, body) => t.test(name, async () => { await load(); await body(); });

  for (const [name, result, rotate] of [
    ['layout and waiting notice stay through replay until the latest output is revealed', 'complete', false],
    ['interrupted replay reveals written output and keeps the error', 'error', false],
    ['the keyboard stays inert when collapsed and expanded during replay', 'complete', true],
  ]) await t.test(name, async () => {
    await load({ attach: true });
    const first = 'earlier replay line\r\n';
    const last = 'last replay line';
    const surface = `document.querySelector(${lit('.terminal-surface')})`;
    const screen = `document.querySelector(${lit('.terminal-emulator')})`;
    const notice = 'window.openingNotice';
    const keyboard = `document.querySelector(${lit('.keypad')})`;
    const visible = `getComputedStyle(${screen}).visibility === ${lit('visible')}
      && ${screen}.getBoundingClientRect().left < ${surface}.getBoundingClientRect().right`;
    await page.until(exists('.session[data-laid-out] .keypad'), 'session layout and on-screen keyboard');
    await page.eval("window.openingNotice = document.querySelector('.terminal-opening')");
    assert.ok(await page.eval(`!${notice}.hidden && ${keyboard}.inert && ${screen}.clientHeight > 0
      && ${surface}.getBoundingClientRect().bottom <= ${keyboard}.getBoundingClientRect().top`));
    assert.equal(await page.eval(`${notice}.querySelector('.terminal-opening-body > span').textContent`), tText('terminal.openConnect'));
    await page.eval('fixture.openChannel()');
    assert.equal(await page.eval(`${notice}.querySelector('.terminal-opening-body > span').textContent`), tText('terminal.openRequest'));
    await page.eval(`fixture.receive(${lit({ t: 'opened', id: 1, replay: first.length + last.length })})`);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('.terminal-opening progress')].map(bar => [bar.value, bar.max])`),
      [[0, first.length + last.length]]);
    const watchLastWrite = `fixture.afterWrite(() => {
      window.replayWaiting = !(${visible}) && !${notice}.hidden && ${keyboard}?.inert;
      const render = fixture.term.onRender(() => {
        window.firstRender = (${visible}) && [0, 1]
          .map((row) => ${buffer}.getLine(row).translateToString(true)).join(' ');
        render.dispose();
      });
    });`;
    if (result === 'error') {
      const status = `document.querySelector(${lit('.terminal-status')})`;
      assert.ok(await page.eval(`${watchLastWrite} fixture.receive(${lit(first)}); fixture.receive(${lit({ t: 'error', why: 'io' })});
        !(${visible}) && !${notice}.hidden && ${status}.hidden`));
      await page.until(`(${visible}) && ${notice}.hidden && !${status}.hidden`, 'partial replay and error revealed');
      assert.match(await page.eval('firstRender'), /earlier replay line/);
      assert.ok(await page.eval(`${status}.textContent === ${q('terminal.error.io')}`));
      return;
    }
    await page.eval(`fixture.receive(${lit(first)}); fixture.openPanel()`);
    await page.until(`fixture.frames.some((frame) => frame.t === ${lit('ack')} && frame.bytes === ${lit(first.length)})`, 'first replay frame written');
    assert.ok(await page.eval(`!(${visible}) && !${notice}.hidden && ${keyboard}.inert`));
    assert.equal(await page.eval(`${notice}.querySelector('progress').value`), first.length);
    if (rotate) await page.until(`!${notice}.querySelector('small').hidden`, 'history wait explanation', 7000);
    assert.equal(await page.eval(`!!(${searchButton})`), false);
    await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent(${lit('keydown')},
      { code: ${lit('KeyF')}, ctrlKey: true, shiftKey: true, bubbles: true }))`);
    assert.equal(await page.eval(exists(search)), false);
    if (rotate) {
      await page.metrics(844, 390, true);
      await page.until(`${keyboard}?.classList.contains('collapsed') && ${keyboard}.inert`, 'inert bar in landscape');
      await page.metrics(390, 844, true);
      await page.until(`${keyboard}?.inert && !${keyboard}.classList.contains('collapsed')`, 'expanded keypad is inert during replay');
    }

    assert.equal(await page.eval(`${watchLastWrite} fixture.receive(${lit(last)});
      ${notice}.querySelector('.terminal-opening-body > span').textContent`), tText('terminal.openDraw'));
    await page.until(`(${visible}) && ${notice}.hidden && !${keyboard}.inert && window.firstRender`, 'completed replay revealed');
    assert.equal(await page.eval('replayWaiting'), true);
    assert.match(await page.eval('firstRender'), /last replay line/);
    assert.equal(await page.eval(`${searchButton}.disabled`), false);
  });

  for (const replay of [false, true]) await t.test(`a physical key is remembered during ${replay ? 'replay' : 'attach'}`, async () => {
    await load({ attach: true });
    assert.ok(await page.eval(exists('.keypad:not(.collapsed)')));
    if (replay) await page.eval(`fixture.openChannel(); fixture.receive(${lit({ t: 'opened', replay: 4 })})`);
    await key('KeyA');
    assert.equal(await output(), '');
    assert.ok(await page.eval(exists('.keypad.collapsed')));
    const storageKey = lit('deskway.hwkbd');
    assert.equal(await page.eval(`localStorage.getItem(${storageKey})`), '1');
    await page.eval(`localStorage.removeItem(${storageKey})`);
    await page.metrics(844, 390, true);
    await page.metrics(390, 844, true);
    await page.eval('new Promise(requestAnimationFrame)');
    assert.ok(await page.eval(exists('.keypad.collapsed')));
  });

  await t.test('reveal preserves a closing notice set after the final replay write', async () => {
    await load({ attach: true });
    await page.eval(`fixture.openChannel(); fixture.receive(${lit({ t: 'opened', replay: 4 })});
      fixture.afterWrite(fixture.terminate);
      fixture.receive(${lit('last')})`);
    await page.until('fixture.revealed', 'replay revealed');
    assert.ok(await page.eval(`!document.querySelector(${lit('.stack > .note-card:first-child')}).hidden &&
      document.querySelector(${lit('.stack > .note-card:first-child')}).textContent === ${q('terminal.closing')}`));
  });

  for (const [browser, host] of [[true, false], [false, true], [true, true]]) {
    await t.test(`gzip replay negotiation with browser=${browser}, host=${host}`, async () => {
      await load({ attach: true });
      const line = 'compressed replay';
      const compressed = gzipSync(line);
      const opened = { t: 'opened', replay: compressed.length, encoding: 'gzip' };
      await page.eval(`fixture.hello(${lit(browser)}, ${lit(host)}); fixture.openChannel(); fixture.receive(${lit(opened)})`);
      assert.deepEqual(await page.eval('fixture.control[0].caps'), browser ? ['shells', 'replay-gzip'] : ['shells']);
      if (!browser || !host) {
        await page.until(`document.querySelector(${lit('.terminal-status')}).textContent === ${q('terminal.error.protocol')}`, 'gzip rejected');
        return;
      }
      const split = compressed.length - 8;
      const receive = (bytes) => page.eval(`fixture.receive(Uint8Array.from(${lit([...bytes])}).buffer)`);
      await receive(compressed.subarray(0, split));
      assert.deepEqual(await page.eval(`[...document.querySelectorAll('.terminal-opening progress')].map(bar => [bar.value, bar.max])`),
        [[split, compressed.length]]);
      await page.until(`fixture.frames.some(({ t }) => t === ${lit('ack')})`, 'gzip frame acknowledged before the footer');
      assert.equal(await page.eval(`${buffer}.getLine(0).translateToString(true)`), line);
      assert.equal(await page.eval('fixture.revealed'), false);
      await receive(compressed.subarray(split));
      await page.until('fixture.revealed', 'gzip replay revealed');
      assert.equal(await page.eval(`${buffer}.getLine(0).translateToString(true)`), line);
    });
  }

  await t.test('input panels keep their choices across views and terminal exit', async () => {
    await load({ attach: true });
    await page.eval(`fixture.openChannel(); fixture.receive({ t: 'opened', id: 1 }); fixture.showDesktop()`);
    const panels = () => page.eval(`[${exists('.keypad:not(.collapsed)')}, ${exists('.mousepad')}]`);
    const show = (view) => page.eval(`fixture.show(${lit(view)})`);
    assert.deepEqual(await panels(), [true, true]);
    await show('terminal');
    assert.deepEqual(await panels(), [true, false]);
    await show('files');
    assert.deepEqual(await panels(), [false, false]);
    await show('desktop');
    assert.deepEqual(await panels(), [true, true]);
    await page.eval(`fixture.toggleInputPanel('keyboard')`);
    await show('terminal');
    assert.deepEqual(await panels(), [false, false]);
    await page.eval('fixture.openKeyboard(); fixture.exit()');
    assert.deepEqual(await panels(), [false, false]);
    await show('desktop');
    assert.deepEqual(await panels(), [true, true]);
  });

  const portrait = { width: 390, height: 844, type: 'portraitPrimary', angle: 0 };
  const landscape = { width: 844, height: 390, type: 'landscapePrimary', angle: 90 };
  for (const [name, windowSize, dragged, short] of [
    ['portrait', portrait], ['landscape', landscape],
    ['short landscape', landscape, false, true],
    ['portrait with a dragged mouse panel', portrait, true],
    ['landscape with a dragged mouse panel', { ...landscape, width: 1000, height: 700 }, true],
  ]) {
    await t.test(`desktop input panels follow the ${name} window through the system keyboard`, async () => {
      const panels = `[${exists('.keypad:not(.collapsed)')}, ${exists('.mousepad')}]`;
      const mousePadChoice = lit('deskway.mousepad');
      const stored = () => page.eval(`localStorage.getItem(${mousePadChoice})`);
      const showDesktop = async () => { await load({ attach: true }); await page.eval('fixture.showDesktop()'); };
      const toggleMouse = () => page.eval(`fixture.toggleInputPanel('mouse pad')`);
      const toggleKeyboard = () => page.eval(`fixture.toggleInputPanel('keyboard')`);
      const requestIme = () => page.eval(`document.querySelector('.kb-ime').click()`);
      const keyboardInset = (top) => page.eval(`fixture.keyboardInset(${lit(top)})`);
      const resize = async ({ width, height, type, angle }) => {
        await page.send('Emulation.setDeviceMetricsOverride', {
          width, height, mobile: true, deviceScaleFactor: 3, screenOrientation: { type, angle },
        });
        await page.until(`innerWidth === ${width} && innerHeight === ${height}`, `${width}x${height} viewport`);
      };
      const turn = async (size, open) => {
        await resize(size);
        await page.until(`${panels}.every((shown) => shown === ${open})`, `both panels ${open ? 'open' : 'closed'}`);
      };
      const geometry = () => page.eval(`(() => {
        const picture = document.querySelector('.desktop-surface');
        const mouse = picture.querySelector('.mousepad');
        const keyboard = document.querySelector('.keypad');
        const p = picture.getBoundingClientRect(), m = mouse.getBoundingClientRect(), k = keyboard.getBoundingClientRect();
        const frame = picture.querySelector('video').getBoundingClientRect();
        const row = mouse.classList.contains('row');
        return { row, mouse: m.toJSON(), keyboard: k.toJSON(), picture: p.toJSON(),
          position: [m.left - frame.left, m.top - frame.top],
          inset: row ? p.bottom - m.bottom : p.right - m.right,
          center: row ? m.left + m.right - p.left - p.right : m.top + m.bottom - p.top - p.bottom,
          rows: !!keyboard.querySelector('.kb-row').offsetParent,
          hit: [...mouse.children].every((control) => {
            const { left, right, top, bottom, width, height } = control.getBoundingClientRect();
            return width > 0 && height > 0 && left >= p.left && right <= p.right && top >= p.top && bottom <= p.bottom
              && control.contains(document.elementFromPoint(left + width / 2, top + height / 2));
          }),
        };
      })()`);

      const auto = windowSize === portrait;
      await resize(windowSize);
      await showDesktop();
      assert.deepEqual(await page.eval(panels), [auto, auto]);
      if (!auto) { await toggleKeyboard(); await toggleMouse(); }
      if (dragged) {
        const { mouse, picture } = await geometry();
        const grip = await centre(page, '.pad-grip');
        await swipe(page, grip, [-16, (picture.bottom - mouse.bottom - 12) / 2], 2);
        assert.ok(Math.abs((await geometry()).mouse.left - mouse.left + 32) < 1);
      }
      const before = await geometry();
      assert.equal(before.row, auto);
      assert.equal(before.picture.bottom, before.keyboard.top);
      assert.equal(before.rows, true);

      await requestIme();
      assert.equal((await geometry()).rows, true);
      if (auto) {
        await resize({ ...portrait, height: 350 });
        await page.until(`matchMedia('(orientation: landscape)').matches && ${exists('.keypad.ime')}`,
          'the keyboard shortens the portrait layout viewport');
        assert.deepEqual(await page.eval(panels), [true, true]);
      }
      const keyboardTop = short ? 144 : dragged && !auto ? 390 : 320;
      await keyboardInset(keyboardTop);
      const during = await geometry();
      assert.equal(during.rows, false);
      assert.equal(during.row, short || before.row);
      assert.ok(during.keyboard.height < before.keyboard.height);
      assert.equal(during.picture.bottom, during.keyboard.top);
      assert.equal(during.keyboard.bottom, keyboardTop);
      if (dragged) {
        assert.ok(during.picture.height < before.picture.height);
        for (const [axis, position] of during.position.entries()) {
          assert.ok(Math.abs(position - before.position[axis]) < 1, `${before.position} became ${during.position}`);
        }
      } else if (!short) {
        assert.equal(during.inset, before.inset);
        assert.ok(Math.abs(during.center - before.center) < 1);
      }
      assert.ok(during.mouse.left >= during.picture.left && during.mouse.right <= during.picture.right);
      assert.ok(during.mouse.top >= during.picture.top && during.mouse.bottom <= during.picture.bottom);
      assert.equal(during.hit, true);
      await tapElement('.mousepad .pad-btn:last-of-type');
      assert.equal(await page.eval(`document.activeElement.matches('.typer')`), true);

      if (!auto) {
        await resize({ ...portrait, height: 350 });
        await page.until(`${exists('.keypad.ime')} && ${exists('.mousepad.row')}`,
          'rotation restores the portrait row in a viewport still wider than tall');
      }
      await resize(windowSize);
      await keyboardInset(null);
      assert.equal(await page.eval(`document.activeElement.matches('.typer')`), false);
      await requestIme();
      assert.deepEqual(await geometry(), before);

      if (auto && !dragged) {
        await requestIme();
        await keyboardInset(320);
        await turn(landscape, false);
        await keyboardInset(null);
        await turn(portrait, true);
        assert.equal(await stored(), null);

        await toggleKeyboard();
        await toggleMouse();
        await turn(landscape, false);
        await turn(portrait, false);
        assert.equal(await stored(), '0');
        await showDesktop();
        assert.deepEqual(await page.eval(panels), [true, false]);

        await page.eval('fixture.openKeyboard()');
        await toggleMouse();
        await turn(landscape, true);
        await turn(portrait, true);
        assert.equal(await stored(), '1');
        await showDesktop();
        await turn(landscape, false);
        await turn(portrait, true);
        assert.equal(await stored(), '1');
      }
      await page.eval(`localStorage.removeItem(${mousePadChoice})`);
      await page.eval(`localStorage.removeItem(${lit('deskway.input.fixture')})`);
      await resize(portrait);
    });
  }

  await t.test('a physical key dismisses the automatic keypad even when storage is blocked', async () => {
    await page.metrics(390, 844, true);
    await load({ attach: true });
    await page.eval(`Storage.prototype.setItem = () => { throw new DOMException('Storage blocked', 'SecurityError'); };
      fixture.openChannel(); fixture.receive({ t: 'opened', id: 1 });`);
    await page.until('fixture.revealed', 'terminal revealed');
    assert.ok(await page.eval(exists('.keypad:not(.collapsed)')));
    await key('KeyA');
    assert.ok(await page.eval(exists('.keypad.collapsed')));
    for (const [w, h] of [[844, 390], [390, 844]]) {
      await page.metrics(w, h, true);
      await page.eval('new Promise(requestAnimationFrame)');
    }
    assert.ok(await page.eval(exists('.keypad.collapsed')));
  });

  const rowHeight = () => page.eval("document.querySelector('.xterm-screen').getBoundingClientRect().height / fixture.term.rows");
  const viewportY = () => page.eval(`${buffer}.viewportY`);
  const timedTouch = () => {
    const start = Date.now() / 1000;
    return async (type, touchPoints, ms) => {
      await page.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp: start + ms / 1000 });
      if (type === 'touchMove') await page.eval('new Promise(requestAnimationFrame)');
    };
  };
  const stepAnimation = () => page.eval(`(() => {
    let now = performance.now(), id = 0;
    const callbacks = new Map();
    performance.now = () => now;
    window.requestAnimationFrame = (callback) => { callbacks.set(++id, callback); return id; };
    window.cancelAnimationFrame = (id) => callbacks.delete(id);
    window.stepScroll = () => {
      now += 24;
      for (const id of [...callbacks.keys()]) {
        const callback = callbacks.get(id);
        if (callbacks.delete(id)) callback(now);
      }
      return ${buffer}.viewportY;
    };
  })()`);
  const defaultFont = 12;
  for (const font of [defaultFont, 22, 10]) {
    await run(`a 300px drag follows the finger at ${font}px text size`, async () => {
      await write(scrollRows(300));
      if (font !== defaultFont) {
        await touch(page, 'touchStart', [[188 - 5 * defaultFont, 200], [188 + 5 * defaultFont, 200]]);
        await touch(page, 'touchMove', [[188 - 5 * font, 200], [188 + 5 * font, 200]]);
        try { await page.until(`fixture.term.options.fontSize === ${lit(font)}`, 'target font size'); }
        finally { await touch(page, 'touchEnd', []); }
      }
      const height = await rowHeight();
      const before = await viewportY();
      const drag = timedTouch();
      await drag('touchStart', [{ x: 160, y: 400 }], 0);
      for (let i = 1; i <= 30; i++) await drag('touchMove', [{ x: 160, y: 400 + 10 * i }], 16 * i);
      const draggedTo = await viewportY();
      if (font === defaultFont) await stepAnimation();
      await drag('touchEnd', [], 580);
      if (font !== defaultFont) await page.eval(`localStorage.removeItem(${lit('deskway.terminalTextSize')})`);
      assert.equal(before - draggedTo, Math.floor(300 / height));
      if (font === defaultFont) assert.deepEqual(await page.eval('[stepScroll(), stepScroll()]'), [draggedTo, draggedTo]);
      assert.equal(await output(), '');
    });
  }

  for (const stop of ['new touch', 'latest output']) {
    await run(`a flick keeps scrolling after lift and ${stop} stops it`, async () => {
      await write(scrollRows(300));
      const fling = timedTouch();
      await fling('touchStart', [{ x: 160, y: 400 }], 0);
      for (let i = 1; i <= 4; i++) await fling('touchMove', [{ x: 160, y: 400 + 60 * i }], 16 * i);
      const draggedTo = await viewportY();
      // Step the animation in the page, so it cannot finish between DevTools calls.
      await stepAnimation();
      await fling('touchEnd', [], 80);
      const moving = await page.eval('[stepScroll(), stepScroll()]');
      assert.ok(moving[0] < draggedTo && moving[1] < moving[0], 'the flick is still moving in the drag direction');
      if (stop === 'new touch') await touch(page, 'touchStart', [[160, 640]]);
      else await mouseClick('.terminal-bottom');
      const stoppedAt = await viewportY();
      assert.equal(stoppedAt, stop === 'new touch' ? moving[1] : await page.eval(`${buffer}.baseY`));
      assert.deepEqual(await page.eval('[stepScroll(), stepScroll()]'), [stoppedAt, stoppedAt]);
      if (stop === 'new touch') await touch(page, 'touchEnd', []);
    });
  }

  for (const [name, screen, mode, up, down] of [
    ['alternate screen', enterAlt, '', /\x1b\[A/g, /\x1b\[B/g],
    ['alternate screen with application cursor keys', enterAlt + '\x1b[?1h', '', /\x1bOA/g, /\x1bOB/g],
    ['normal screen with mouse reporting', '', mouseReporting, /\x1b\[<64;\d+;\d+M/g, /\x1b\[<65;\d+;\d+M/g],
    ['alternate screen with mouse reporting', enterAlt, mouseReporting, /\x1b\[<64;\d+;\d+M/g, /\x1b\[<65;\d+;\d+M/g],
  ]) {
    await run(`${name} sends one report per row, including moves across multiple rows`, async () => {
      await write(screen + mode + 'full screen app');
      if (mode) {
        await tap(page, await cell(20, 10));
        assert.equal(await output(), '\x1b[<0;21;11M\x1b[<0;21;11m');
      }
      const rows = Math.floor(300 / await rowHeight());
      for (const [start, dy, expected] of [[400, 30, up], [700, -30, down]]) {
        await page.eval('fixture.sent.length = 0');
        await swipe(page, [160, start], [0, dy], 10);
        const input = await output();
        assert.equal((input.match(expected) ?? []).length, rows);
        assert.equal(input.replace(expected, ''), '');
      }
    });
  }

  await run('holding a plain URL opens its menu and holding an OSC 8 label opens selection', async () => {
    const url = 'https://example.com/path';
    await write(`${url}\r\n\x1b]8;;${url}\x07linked label\x1b]8;;\x07`);
    await hold(await cell(3, 0), '.terminal-url-menu');
    assert.equal(await page.eval("document.querySelector('.terminal-url-destination').textContent"), url);
    assert.equal(await page.eval(exists(overlay)), false);
    await key('Escape');
    await hold(await cell(3, 1), overlay);
    assert.match(await page.eval(`document.querySelector('${overlay} pre').textContent`), /linked label/);
    assert.equal(await page.eval(exists('.terminal-url-menu')), false);
    await tapElement(done);
    await page.until(`!${exists(overlay)}`, 'tap on Done closes selection');
  });

  await run('selection allows native events and Copy copies exactly the selected text', async () => {
    const chosen = '  words\nnext  ';
    const text = `document.querySelector(${lit('.terminal-selection-text')})`;
    const button = `document.querySelector(${lit(copy)})`;
    await write('before  words \r\nnext  after');
    await touch(page, 'touchStart', [await cell(3, 0)]);
    try {
      await page.until(exists(overlay), 'selection overlay');
      assert.ok(await page.eval(`${button}.disabled`));
      assert.ok(await page.eval(`document.querySelector('.terminal-bottom').dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 }))`));
      const nativeEvents = await page.eval(`${lit(['mousedown', 'mouseup', 'click', 'contextmenu', 'selectstart', 'dragstart'])}.map((type) =>
        ${text}.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 })))`);
      assert.ok(nativeEvents.every(Boolean), 'events inside selection text are never canceled by the terminal');
    } finally { await touch(page, 'touchEnd', []); }

    await clipboardStub(page, { writeDeny: true });
    const select = () => page.eval(`(() => {
      const range = document.createRange();
      const rows = ${text}.querySelectorAll('[data-row]');
      range.setStart(rows[0].firstChild.firstChild, ${lit('before'.length)});
      range.setEnd(rows[1].firstChild.firstChild, ${lit('next  '.length)});
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    })()`);
    await select();
    await page.until(`!${button}.disabled`, 'Copy enabled by selectionchange');
    await page.eval('getSelection().removeAllRanges()');
    await page.until(`${button}.disabled`, 'Copy disabled when the selection clears');
    await select();
    await page.until(`!${button}.disabled`, 'Copy re-enabled by selectionchange');
    await tapElement(copy);
    await page.until('__clip.writeTextCalls === 1', 'clipboard refusal received');
    assert.ok(await page.eval(exists(overlay)));
    await page.eval('__clip.writeDeny = false');
    await tapElement(copy);
    await page.until(`!${exists(overlay)}`, 'successful copy closes selection');
    assert.deepEqual(await page.eval('__clip.writes'), [['text', chosen]]);
  });

  await run('Done, Esc, a view switch and exit close selection', async () => {
    const cols = await page.eval('fixture.term.cols');
    const path = '/a'.repeat(cols) + '/tail';
    await write(`history\r\n${path}\r\n${scrollRows(80)}`);
    await page.eval('fixture.term.scrollToLine(20)');
    await hold(await cell(3, 1), overlay);
    assert.ok(await page.eval(`document.querySelector('${overlay} pre').scrollTop > 0`));
    await assertTypingFocus(page, stageTyping);
    await tapElement(done);
    await page.until(`!${exists(overlay)}`, 'the Done control closes selection');

    await write(enterAlt + mouseReporting + 'only current screen');
    await tap(page, await cell(20, 10));
    assert.equal(await output(), '\x1b[<0;21;11M\x1b[<0;21;11m');
    await page.eval('fixture.sent.length = 0');
    for (const close of [() => key('Escape'), () => page.eval(`fixture.show('files')`), () => page.eval('fixture.exit()')]) {
      await hold(await cell(3, 0), overlay);
      assert.equal(await page.eval(`document.querySelector('${overlay} pre').textContent.trim()`), 'only current screen');
      await close();
      await page.until(`!${exists(overlay)}`, 'selection closed');
      await page.eval(`fixture.show('terminal')`);
    }
    assert.equal(await output(), '');
  });

  await run('on-screen keys stay local and on-screen Esc closes selection or search', async () => {
    await page.eval('fixture.openKeyboard()');
    await write('select this text');
    await hold(await cell(3, 0), overlay);
    for (const tool of [overlay, search]) {
      if (tool === search) {
        await page.eval('fixture.openPanel()');
        await tapSearch();
      }
      await tapElement(onscreenKey('KeyA'));
      assert.ok(await page.eval(exists(tool)));
      await tapElement(onscreenKey('Escape'));
      await page.until(`!${exists(tool)}`, 'on-screen Esc closes local tool');
      assert.equal(await output(), '');
    }
  });

  for (const tool of [overlay, search]) await run(`physical Escape repeats stay local after closing ${tool}`, async () => {
    await write('select this text');
    if (tool === overlay) await hold(await cell(3, 0), overlay);
    else await searchKey();
    assert.ok(await page.eval(exists(tool)));
    await press('Escape', true);
    await page.until(`!${exists(tool)}`, 'physical Escape closed the tool');
    for (let i = 0; i < 2; i++) await page.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, autoRepeat: true,
    });
    await press('Escape', false);
    assert.equal(await output(), '');
    await key('Escape');
    assert.equal(await output(), '\x1b');
  });

  await t.test('physical copy uses the browser selection while Escape and search stay local', async () => {
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    try { await load(); }
    finally { await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); }
    await write('select this text');
    await hold(await cell(3, 0), overlay);
    await page.eval(`window.nativeCopies = [];
      document.addEventListener('copy', (event) => {
        event.preventDefault();
        nativeCopies.push([event.isTrusted, event.clipboardData.getData('text/plain')]);
      });
      const range = document.createRange();
      const text = document.querySelector('.terminal-selection-row span').firstChild;
      range.setStart(text, 0);
      range.setEnd(text, 'select this text'.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);`);
    const modifier = process.platform === 'darwin' ? 'MetaLeft' : 'ControlLeft';
    await press(modifier, true);
    // Supply Chrome's native editing command with the physical shortcut.
    await page.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67,
      modifiers: modifier === 'MetaLeft' ? 4 : 2, commands: ['Copy'],
    });
    await press('KeyC', false);
    await press(modifier, false);
    assert.deepEqual(await page.eval('nativeCopies'), [[true, 'select this text']]);
    assert.ok(await page.eval(exists(overlay)));
    assert.equal(await output(), '');
    await key('Escape');

    for (const close of [() => key('Escape'), searchKey]) {
      await hold(await cell(3, 0), overlay);
      await assertTypingFocus(page, stageTyping);
      await close();
      await page.until(`!${exists(overlay)}`, 'selection closed from the terminal');
    }
    assert.ok(await page.eval(exists(search)));
    assert.equal(await output(), '');
  });

  await run('search overlays the emulator without resizing it and navigates history above the keyboard', async () => {
    await write('needle old\r\n' + scrollRows(90) + 'needle new');
    await page.eval('fixture.openPanel()');
    assert.equal(await page.eval(`${searchRow}.parentElement.previousElementSibling.className`), 'view-segments');
    assert.equal(await page.eval(`${searchRow}.nextElementSibling.matches('.list, .terminal-group-list')`), true);
    assert.match(await page.eval(`${searchRow}.querySelector('.stepper').textContent`), /^A−\d+A\+$/);
    const layout = () => page.eval('({ rows: fixture.term.rows, cols: fixture.term.cols, sizes: fixture.sizes.length })');
    const settleLayout = () => page.eval('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))');
    await settleLayout();
    const before = await layout();
    await tapSearch();
    await page.until(`document.activeElement.matches('${search} input') && !${exists('.view-panel')}`, 'search opened from panel');
    await settleLayout();
    assert.deepEqual(await layout(), before);
    await mouseClick(`${search} button:last-of-type`);
    await page.until(`!${exists(search)} && document.activeElement.matches('.stage, .text-box')`, 'close button restores terminal focus');
    await settleLayout();
    assert.deepEqual(await layout(), before);

    await page.eval('fixture.openPanel()');
    await tapSearch();
    await page.send('Input.insertText', { text: 'needle' });
    await page.until(`fixture.term.getSelection() === 'needle' && ${exists('.xterm-decoration')}`, 'highlighted search result');
    const match = 'fixture.term.getSelectionPosition().start.y';
    const newer = await page.eval(match);
    await page.eval('fixture.keyboardInset(360)');
    await page.until(`fixture.term.rows < ${lit(before.rows)} && ${match} >= ${buffer}.viewportY && ${match} < ${buffer}.viewportY + fixture.term.rows`, 'match visible above keyboard');
    assert.ok(await page.eval(`document.querySelector('${search}').getBoundingClientRect().bottom < 360`));
    await mouseClick(`${search} button:first-of-type`);
    assert.ok(await page.eval(match) < newer);
    await mouseClick(`${search} button[type=submit]`);
    assert.equal(await page.eval(match), newer);
    await write(enterAlt);
    await page.until(`!${exists(search)}`, 'entering alternate screen closes search');

    await page.eval('fixture.openPanel()');
    await page.until(`(${searchRow})?.getBoundingClientRect().height > 0 && !(${searchButton})`, 'alternate screen hides search and keeps terminal tools');
    assert.equal(await page.eval(`${searchRow}.querySelector('.stepper').getBoundingClientRect().height > 0`), true);
    await write(leaveAlt);
    await page.until(`(${searchButton})?.getBoundingClientRect().height > 0 && !${searchButton}.disabled`, 'normal screen shows search');

  });

  await t.test('Ctrl+Shift+F and Cmd+F open search and plain Ctrl+F goes to the computer', async () => {
    for (const [shortcut, modifiers, mac] of [
      ['Ctrl+Shift+F', ['ControlLeft', 'ShiftLeft'], false],
      ['Cmd+F', ['MetaLeft'], true],
    ]) {
      const profile = mac && (await page.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `Object.defineProperties(navigator, {
          userAgentData: { value: { platform: 'macOS' } },
          platform: { value: 'MacIntel' },
          maxTouchPoints: { value: 0 },
        });`,
      })).result.identifier;
      await load();
      if (profile) {
        await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: profile });
        assert.equal(await page.eval("import('/js/env.js').then((env) => env.CONTROLLER_MAC)"), true);
      }
      await press('ControlLeft', true);
      await key('KeyF');
      await press('ControlLeft', false);
      assert.equal(await output(), '\x06');
      for (const modifier of modifiers) await press(modifier, true);
      await key('KeyF', { key: mac ? 'f' : 'F' });
      for (const modifier of [...modifiers].reverse()) await press(modifier, false);
      await page.until(exists(search), `${shortcut} opens search`);
      await key('Escape');
      await page.until(`!${exists(search)} && document.activeElement.matches('.stage, .text-box')`, 'Esc restores terminal focus');
      assert.equal(await output(), '\x06');
    }
  });

  await run('the 20,000-line default applies and Preferences in another tab updates an open terminal', async () => {
    const expected = 20_000;
    assert.equal(await page.eval('fixture.term.options.scrollback'), expected);
    await write(scrollRows(expected + 100));
    assert.equal(await page.eval(`${buffer}.baseY`), expected);
    const prefs = await openPreferences();
    const label = q('terminal.scrollback');
    const row = `[...document.querySelectorAll('.setting-row')].find((row) => row.firstElementChild.firstElementChild.textContent === ${label})`;
    assert.equal(await prefs.eval(`(${row}).querySelector('button').textContent`), '20,000');
    await prefs.eval(`(${row}).querySelector('button').click()`);
    await prefs.eval(`Array.from((${row}).querySelectorAll('[role=menuitemradio]')).find((item) => item.textContent === '5,000').click()`);
    await page.until('fixture.term.options.scrollback === 5000', 'storage event updates scrollback');
    assert.equal(await page.eval(`${buffer}.baseY`), 5000);
    await load();
    assert.equal(await page.eval('fixture.term.options.scrollback'), 5000);
  });

  await run('the terminal picker stepper applies and stores text size at either limit', async () => {
    const stepper = '.view-panel .stepper';
    assert.equal(await page.eval('fixture.term.options.fontSize'), defaultFont);
    await page.eval('fixture.openPanel()');
    const increase = `${stepper} button:last-of-type`;
    await page.eval('window.beforeStepper = document.activeElement');
    for (const increment of [1, 2]) {
      await tapElement(increase);
      assert.equal(await page.eval('fixture.term.options.fontSize'), defaultFont + increment);
      assert.equal(await page.eval('document.activeElement === beforeStepper'), true);
      await assertTypingFocus(page, stageTyping);
    }
    for (const [button, limit] of [['first', 8], ['last', 32]]) {
      const selector = lit(`${stepper} button:${button}-of-type`);
      await page.eval(`for (let n = 0; n < 32; n++) document.querySelector(${selector}).click(); true`);
      assert.deepEqual(await page.eval(`[
        fixture.term.options.fontSize, localStorage.getItem('deskway.terminalTextSize'),
        document.querySelector(${lit(stepper + ' output')}).value, document.querySelector(${selector}).disabled
      ]`), [limit, String(limit), String(limit), true]);
    }
    await load();
    assert.equal(await page.eval('fixture.term.options.fontSize'), 32);
  });

  await run('the shell picker reads on open and reads again only after a successful change', async () => {
    const shells = [{ id: 'cmd', name: 'Command Prompt' }, { id: 'git-bash', name: 'Git Bash' }];
    const message = (frame) => page.eval(`fixture.hostMessage(${lit(frame)})`);
    const read = { t: 'shells' };
    const snapshot = (choices, current = choices[0]) => ({ t: 'shell-settings', shells: choices, current, directory: 'C:\\Work' });
    const toggle = () => page.eval('fixture.toggleShellPanel()');
    const control = () => page.eval('fixture.control');
    const openMenu = async () => {
      const scrolled = await page.eval(`(() => {
        const panels = document.querySelector(${lit('.panels')});
        panels.style.setProperty(${lit('--toolbar-h')}, ${lit('40px')});
        const section = panels.querySelector('.session-section');
        section.scrollTop = section.scrollHeight;
        return section.scrollTop;
      })()`);
      assert.ok(scrolled > 0, 'terminal rows scroll the picker');
      await mouseClick('.terminal-create [aria-haspopup=menu]');
    };
    const chooseGitBash = () => mouseClick('.view-panel [role=menuitemradio]:nth-child(2)');

    await toggle();
    assert.deepEqual(await control(), []);
    await toggle();
    await page.eval(`fixture.shellsCap(${lit(true)})`);
    await toggle();
    await message(snapshot(shells.slice(0, 1)));
    assert.equal(await page.eval(exists('.terminal-create [aria-haspopup=menu]')), false);
    await toggle();
    await toggle();
    assert.deepEqual(await control(), [read, read]);
    await message(terminalList(1, Array.from({ length: 40 }, (_, i) => ({
      id: i + 1, since: 1, name: 'Phone', attached: true, shell: 'Command Prompt',
    }))));
    await message(snapshot(shells));
    assert.deepEqual(await page.eval(`[...document.querySelector(${lit('.terminal-create')}).children]
      .map((item) => item.textContent)`), ['New terminal', 'New group…', 'Command Prompt']);
    await openMenu();
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('.view-panel [role=menuitemradio]')})]
      .map((item) => [item.textContent, item.getAttribute('aria-checked')])`), [['Command Prompt', 'true'], ['Git Bash', 'false']]);
    await chooseGitBash();
    assert.equal(await page.eval(`document.querySelector(${lit('.terminal-create [aria-haspopup=menu]')}).disabled`), true);
    await message({ t: 'set-shell-result', seq: 1, ok: false });
    assert.equal(await page.eval(`document.querySelector(${lit('.view-panel [role=status]')}).textContent`),
      'Could not change the shell for new terminals.');
    await openMenu();
    await chooseGitBash();
    await message({ t: 'set-shell-result', seq: 2, ok: true });
    assert.deepEqual(await control(), [read, read, { t: 'set-shell', seq: 1, id: 'git-bash' },
      { t: 'set-shell', seq: 2, id: 'git-bash' }, read]);
    await message(snapshot(shells, shells[1]));
    await message(terminalList(2, [
      { id: 1, since: 1, name: 'Phone', attached: true, shell: 'Git Bash', title: 'Program title', custom_name: 'Build' },
      { id: 2, since: 2, name: 'Tablet', attached: true, title: 'Program title' },
    ]));
    assert.deepEqual(await page.eval(`(() => {
      const row = document.querySelector(${lit('.view-panel .list-text')});
      return {
        heading: [...row.querySelectorAll('.terminal-row-heading > :not([aria-hidden])')].map((node) => node.textContent),
        status: row.querySelector('.terminal-row-status-text').textContent,
      };
    })()`), { heading: ['#1', 'Build', 'Git Bash', tText('terminal.lastUsed')], status: 'Idle · Phone is using it' });
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('.view-panel .terminal-row-title')})]
      .map((node) => node.textContent)`), ['Program title', 'Program title']);
    await toggle();
    await toggle();
    await message({ t: 'shell-settings', shells: [] });
    assert.equal(await page.eval(exists('.terminal-create [aria-haspopup=menu]')), false);
  });

  assert.deepEqual(page.errors, []);
});


test('the terminal picker confirms and closes only terminals offered by the host', async (t) => {
  const { page, load } = await launch(t);
  await load();
  const message = (frame) => page.eval(`fixture.hostMessage(${lit(frame)})`);
  const close = (id) => `.view-row button[aria-label="${tText('terminal.closeLabel', { id })}"]`;
  const press = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const dialog = '#dialog-root [role="dialog"]';
  const rows = [
    { id: 1, attached: true, closable: true },
    { id: 2, attached: false, left: 2, closable: true },
    { id: 3, attached: true, closable: false },
    { id: 4, attached: true, here: true, closable: false },
    { id: 5, attached: true, closable: false },
    { id: 6, attached: true, closable: true },
  ].map((row) => ({ since: 1, name: 'Browser', ...row }));
  const list = (rev, terminals) => message(terminalList(rev, terminals));

  await page.eval('fixture.openPanel()');
  assert.equal(await page.eval(`document.querySelectorAll(${lit('.view-row button[aria-label^="Close #"]')}).length`), 0);
  await list(1, rows);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('.view-row button[aria-label^="Close #"]')})]
    .map((button) => [button.getAttribute('aria-label'), button === button.parentElement.lastElementChild])`),
  [['Close #1', true], ['Close #2', true], ['Close #6', true]]);

  await press(close(2));
  assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(`${dialog} h2, ${dialog} p, ${dialog} button`)})]
    .map((el) => el.textContent)`), ['Close #2?', 'The programs running in it will end.', 'Cancel', 'Close']);
  await page.until("getComputedStyle(document.querySelector('#dialog-root .overlay')).opacity === '1'", 'dialog ordered in');
  assert.deepEqual(await page.eval(`(() => {
    document.querySelector(${lit(dialog + ' button:first-of-type')}).click();
    const leaving = document.querySelector('.overlay.dialog-leaving');
    return [leaving.inert, leaving.getAnimations().map((animation) => animation.animationName),
      document.getElementById('dialog-root').childElementCount];
  })()`), [true, ['dialog-fade-out'], 0]);
  await page.until("!document.querySelector('.overlay.dialog-leaving')", 'finished dialog exit removed');
  assert.deepEqual(await page.eval('fixture.control'), []);

  const confirm = async (id) => {
    await press(close(id));
    await press(`${dialog} button.danger`);
  };
  await confirm(2);
  assert.deepEqual(await page.eval('fixture.control'), [{ t: 'end-terminal', id: 2 }]);
  await message({ t: 'end-terminal-result', id: 2, ok: false });
  assert.equal(await page.eval(`document.querySelector(${lit(close(2))}).disabled`), false);
  assert.equal(await page.eval("document.querySelector('.stack').textContent.includes('Could not close #2.')"), true);

  await confirm(2);
  await message({ t: 'end-terminal-result', id: 2, ok: true });
  assert.equal(await page.eval(`!!document.querySelector(${lit(close(2))})`), true);
  await list(2, rows.filter(({ id }) => id !== 2));
  assert.equal(await page.eval("[...document.querySelectorAll('.view-row .text')].some((row) => row.textContent.startsWith('#2'))"), false);
  assert.equal(await page.eval('fixture.endReason'), null);

  await confirm(1);
  await message({ t: 'end-terminal-result', id: 1, ok: true });
  await page.eval(`fixture.receive(${lit({ t: 'closed' })})`);
  await list(3, rows.filter(({ id }) => id > 2));
  assert.equal(await page.eval("document.querySelector('[data-session-target=terminal]').getAttribute('aria-selected')"), 'true');
  assert.equal(await page.eval("document.querySelectorAll('.view-panel .view-row').length"), 4);
  assert.equal(await page.eval("!!document.querySelector('.view-panel button[aria-label=\"Close #1\"]')"), false);
  assert.equal(await page.eval(`[...document.querySelectorAll('.view-panel button')].some((el) => el.textContent === ${q('tb.disconnect')})`), false);
  assert.equal(await page.eval('fixture.endReason'), null);
  assert.deepEqual(page.errors, []);
});

test('closing the last terminal keeps the unified session in the empty chooser', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const rows = [{ id: 1, since: 1, name: 'Browser', attached: true, closable: true }];
  const press = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const host = (frame) => page.eval(`fixture.launchMessage(${lit(frame)})`);
  const terminal = (frame) => page.eval(`fixture.launchTerminalMessage(${lit(frame)})`);
  const sentOpen = (condition) => `fixture.launchFrames.some(({ message }) => message.t === 'open' && ${condition})`;
  const actions = '.view-panel .terminal-create > button';
  const empty = async () => {
    assert.equal(await page.eval("fixture.launchSession.currentView"), 'terminal');
    assert.equal(await page.eval("fixture.launchSession.connection.ended"), false);
    assert.equal(await page.eval("document.querySelector('.session-section > .list-sub')?.textContent"), tText('terminal.empty'));
    assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll(${lit(actions)}), (button) => button.textContent)`),
      [tText('terminal.new'), tText('tb.disconnect')]);
  };

  await load();
  await page.eval(`fixture.launchFromDetail(${lit(rows)})`);
  await page.until("!!document.querySelector('.view-panel .view-row button')", 'initial chooser');
  await press('.view-panel .view-row button');
  await page.until(sentOpen('message.id === 1'), 'terminal 1 opening');
  await terminal({ t: 'opened', id: 1 });
  await host(terminalList(1, rows));
  await press('[data-session-view]');
  await press('.view-panel .view-row button[aria-label="Close #1"]');
  await press('[role=dialog] button.danger');
  assert.equal(await page.eval("fixture.launchFrames.some(({ message }) => message.t === 'end-terminal' && message.id === 1)"), true);
  await host({ t: 'end-terminal-result', id: 1, ok: true });
  await terminal({ t: 'closed' });
  await empty();
  await host(terminalList(2, []));

  await press(actions + ':first-child');
  await page.until(sentOpen('message.new'), 'new terminal opened from the chooser');
  await terminal({ t: 'opened', id: 2 });
  await host(terminalList(3, [{ ...rows[0], id: 2 }]));
  await terminal({ t: 'closed' }); // The controller did not request this close.
  await empty();
  await press(actions + ':last-child');
  assert.equal(await page.eval('fixture.launchSession.connection.endReason'), 'left');
  assert.deepEqual(page.errors, []);
});

test('closing the terminal through the disconnect dialog still leaves the session', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  for (const reply of [{ t: 'closed' }, { t: 'exit', code: 0 }]) {
    await load();
    await page.eval('fixture.showDisconnect(); document.querySelector(".toolbar .tool.end").click()');
    assert.equal(await page.eval("document.querySelector('[role=dialog] button.danger')?.textContent"),
      tText('terminal.closeAndDisconnect'));
    await page.eval("document.querySelector('[role=dialog] button.danger').click()");
    assert.deepEqual(await page.eval('fixture.frames.at(-1)'), { t: 'terminate' });
    assert.equal(await page.eval('fixture.endReason'), null);
    await page.eval(`fixture.receive(${lit(reply)})`);
    assert.equal(await page.eval('fixture.endReason'), 'left');
    assert.equal(await page.eval("!!document.querySelector('.view-panel')"), false);
  }
  assert.deepEqual(page.errors, []);
});

test('the controller applies grouped revisions and offers group actions', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const custom = { id: 'custom:work', name: 'Release', kind: 'custom', color: 'teal' };
  const workspace = { id: 'ws:app', name: 'app', kind: 'workspace' };
  const groups = [custom, workspace, otherGroup];
  const rows = [
    { id: 1, since: 1, attached: false, left: 2, name: 'Release workstation for nightly verification in the workspace', group: custom.id, custom_name: 'Build',
      status: { state: 'waiting', plugin: 'Builder' }, notice: { text: 'Approval required', at: 2 } },
    { id: 2, since: 1, attached: true, name: 'Laptop', here: true, group: workspace.id,
      status: { state: 'working', plugin: 'Builder' } },
    { id: 3, since: 1, attached: false, left: 2, name: 'Phone', group: 'other' },
  ];
  const message = (frame) => page.eval(`fixture.hostMessage(${lit(frame)})`);
  const container = '.terminal-group-list';
  const group = `${container} [data-group="${custom.id}"]`;
  const toggle = group + ' .terminal-group-toggle';
  const expanded = () => page.eval(`document.querySelector(${lit(toggle)}).getAttribute('aria-expanded')`);
  const stored = () => page.eval("JSON.parse(localStorage.getItem('deskway.terminalGroupsExpanded.fixture'))");
  const press = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  for (const [lang, width, height] of [['en', 390, 844], ['zh-Hans', 844, 390], ['zh-Hant', 390, 844]]) {
    await page.metrics(width, height, true);
    await load({ attach: true, lang });
    await page.eval('fixture.openPanel()');
    await message({ t: 'terminal-list', rev: 1, more: true, groups, terminals: [] });
    assert.equal(await page.eval(`!!document.querySelector(${lit(container)})`), false);
    await message({ t: 'terminal-list', rev: 1, more: false, groups: [], terminals: rows });
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(container + ' .terminal-group-header bdi')})]
      .map((label) => label.textContent)`), ['Release', 'app']);
    const headers = await page.eval(`Array.from(document.querySelectorAll('${container} .terminal-group-header'), (header) => {
      const name = header.querySelector('bdi');
      const mark = header.querySelector('.terminal-group-mark');
      return { left: name.getBoundingClientRect().left, markAfterName: name.nextElementSibling === mark,
        markBoxes: mark.getClientRects().length,
        markDisplay: getComputedStyle(mark).display };
    })`);
    assert.equal(headers[0].left, headers[1].left, lang);
    assert.ok(headers.every(({ markAfterName }) => markAfterName), lang);
    assert.equal(headers[0].markBoxes, 1, lang);
    assert.equal(headers[1].markBoxes, 0, lang);
    assert.equal(headers[1].markDisplay, 'none', lang);
    const summary = await page.eval(`[...document.querySelectorAll('${container} .terminal-group-count')]
      .map((count) => [count.textContent, count.getAttribute('aria-label'), count.getBoundingClientRect().right])`);
    const label = (working) => WEB_TEXTS[lang]['terminal.groupCountLabel.one'].replace('{count}', '1').replace('{working}', working);
    assert.deepEqual(summary.map(([count, accessibleLabel]) => [count, accessibleLabel]), [['0/1', label(0)], ['1/1', label(1)]]);
    assert.equal(summary[0][2], summary[1][2], lang);
    assert.equal(await page.eval(`document.querySelector(${lit(group + ' .terminal-group-alerts')}).textContent`),
      '· ' + WEB_TEXTS[lang]['terminal.groupAlerts.one'].replace('{count}', '1'));
    assert.equal(await expanded(), lang === 'en' ? 'false' : 'true');
    if (lang === 'en') {
      assert.equal(await page.eval(`!!document.querySelector(${lit(group + ' .view-row')})`), false);
      await press(toggle);
      assert.deepEqual(await stored(), [custom.id]);
    }
    const disclosure = await page.eval(`Array.from(document.querySelectorAll(${lit(container + ' .terminal-group-header')}), (header) => {
      const button = header.querySelector('.terminal-group-toggle');
      const rect = button.getBoundingClientRect();
      const svg = button.querySelector('svg').getBoundingClientRect();
      const glyph = button.querySelector('path').getBoundingClientRect();
      const name = header.querySelector('bdi').getBoundingClientRect();
      const member = header.parentElement.querySelector('.terminal-row-number')?.getBoundingClientRect();
      const actions = Array.from(header.querySelectorAll('.terminal-actions .icon-button-compact'), (action) => {
        const box = action.getBoundingClientRect();
        const icon = action.querySelector('svg').getBoundingClientRect();
        return [box.width, box.height, icon.width, icon.height];
      });
      return { size: [rect.width, rect.height], nameLeft: name.left, gap: name.left - rect.right,
        glyphLeft: glyph.left, rowLeft: member?.left,
        standardGap: parseFloat(getComputedStyle(header).columnGap),
        centred: svg.top + svg.bottom === rect.top + rect.bottom, actions };
    })`);
    for (const header of disclosure) {
      assert.deepEqual(header.size, [18, 18], lang);
      assert.deepEqual(header.actions, [[18, 18, 12, 12], [18, 18, 14, 14]], lang);
      assert.equal(header.gap, header.standardGap, lang);
      assert.equal(header.centred, true, lang);
    }
    assert.equal(disclosure[0].nameLeft, disclosure[1].nameLeft, lang);
    assert.ok(Math.abs(disclosure[0].glyphLeft - disclosure[0].rowLeft) <= 0.5, lang);
    assert.ok(Math.abs(disclosure[0].glyphLeft - disclosure[1].glyphLeft) <= 0.5, lang);
    const typography = await page.eval(`(() => {
      const section = document.querySelector(${lit(group)});
      const style = (selector, fields) => {
        const css = getComputedStyle(section.querySelector(selector));
        return fields.map((field) => css[field]);
      };
      const titleFields = ['fontSize', 'fontWeight', 'lineHeight', 'color'];
      const subFields = ['fontSize', 'lineHeight', 'color'];
      return {
        header: style('.terminal-group-header bdi', titleFields),
        row: style('.view-row .list-name .name', titleFields),
        counts: style('.terminal-group-count', subFields),
        status: style('.terminal-row-status', subFields),
        digits: style('.terminal-group-count', ['fontVariantNumeric']),
      };
    })()`);
    assert.deepEqual(typography.header, typography.row, lang);
    assert.deepEqual(typography.counts, typography.status, lang);
    assert.deepEqual(typography.digits, ['tabular-nums'], lang);
    if (lang === 'en') {
      const alert = `document.querySelector(${lit(group + ' .terminal-group-alerts')})`;
      assert.equal(await page.eval(`${alert}.getClientRects().length`), 1);
      await page.metrics(270, height, true);
      await page.until(`${alert}.getClientRects().length === 0`, 'narrow controller panel hides alerts');
      const narrow = await page.eval(`Array.from(document.querySelectorAll('${container} .terminal-group-header'), (header) => {
        const name = header.querySelector('bdi');
        const count = header.querySelector('.terminal-group-count');
        return { nameWidth: name.getBoundingClientRect().width, countEnd: count.getBoundingClientRect().right,
          title: count.title, description: count.getAttribute('aria-description') };
      })`);
      assert.ok(narrow.every(({ nameWidth }) => nameWidth > 0));
      assert.equal(narrow[0].countEnd, narrow[1].countEnd);
      assert.equal(narrow[0].title, '1 alert');
      assert.equal(narrow[0].description, narrow[0].title);
      await page.metrics(width, height, true);
      await page.until(`${alert}.getClientRects().length === 1`, 'wider controller panel shows alerts');
    }
    assert.equal(await page.eval(`document.querySelector(${lit(group + ' .terminal-row-status')}).textContent.includes(${lit(WEB_TEXTS[lang]['terminal.groupStatus.waiting'])})`), true);
    const status = await page.eval(`(() => {
      const row = document.querySelector(${lit(group + ' .view-row')});
      const line = row.querySelector('.terminal-row-status');
      const state = line.querySelector('.terminal-row-status-text');
      const style = getComputedStyle(state);
      const text = document.createRange();
      text.selectNodeContents(state);
      return { layout: [style.whiteSpace, style.overflowX, style.textOverflow,
        new Set(Array.from(text.getClientRects(), (rect) => rect.top)).size, state.scrollWidth > state.clientWidth],
        title: row.title, state: state.textContent };
    })()`);
    assert.deepEqual(status.layout, ['nowrap', 'hidden', 'ellipsis', 1, true], lang);
    assert.ok(status.state.includes(rows[0].notice.text));
    assert.equal(status.title, status.state);
    await press(group + ' .terminal-group-header .dropdown > button');
    assert.equal(await page.eval(`document.querySelector(${lit(group + ' [role=menuitem]')}).textContent`), WEB_TEXTS[lang]['terminal.groupNewTerminal']);
    assert.equal(await page.eval(`document.querySelector(${lit(container)})?.firstElementChild
      .querySelector('.list-text')?.textContent.startsWith(${lit(WEB_TEXTS[lang]['terminal.numbered'].replace('{id}', '3'))})`), true);
    assert.equal(await page.eval(`!!document.querySelector(${lit(container + ' [data-group=other]')})`), false);
    assert.ok(await page.eval("!!document.querySelector('.terminal-create > button')"));
  }

  const localization = WEB_TEXTS['zh-Hant'];
  const tick = async (selector, rev, title) => {
    const menu = `${selector} [role=menu]:popover-open`;
    await page.eval(`window.menuBeforeTick = document.querySelector(${lit(menu)});
      menuBeforeTick.querySelector('[role=menuitem]').focus();
      window.focusBeforeTick = document.activeElement;`);
    await message({ t: 'terminal-list', rev, more: false, groups, terminals: [{ ...rows[0], custom_name: title }, rows[1]] });
    assert.equal(await page.eval(`document.querySelector(${lit(menu)}) === menuBeforeTick`), true, 'menu stays open');
    assert.equal(await page.eval('document.activeElement === focusBeforeTick'), true, 'focus stays put');
    assert.equal(await page.eval(`document.querySelector(${lit(group + ' .view-row')}).textContent.includes(${lit(title)})`), true);
  };
  const updatedTitle = (title) => `document.querySelector(${lit(group + ' .view-row')})?.textContent.includes(${lit(title)})`;
  await tick(group + ' .terminal-group-header', 2, 'Build started');
  await page.clickText(group + ' [role=menuitem]', localization['terminal.groupRenameMenu'], { exact: true });
  assert.equal(await page.eval(updatedTitle('Build started')), true);
  const input = '[role=dialog] input';
  await page.eval(`document.querySelector(${lit(input)}).value = ${lit(' Nightly ')};`);
  await press('[role=dialog] button[type=submit]');
  assert.deepEqual(await page.eval('fixture.control.at(-1)'), { t: 'terminal-group', seq: 1, op: { kind: 'update', id: custom.id, name: 'Nightly' } });
  await message({ t: 'terminal-group-result', seq: 1, ok: true });
  const row = group + ' .view-row';
  const rowMenu = row + ' .menu:popover-open';
  const pressed = row + ' .list-text';
  const liveTick = { t: 'terminal-list', rev: 3, more: false, groups, terminals: [{ ...rows[0], custom_name: 'Build running' }, rows[1]] };
  await page.eval(`window.pressedTerminal = document.querySelector(${lit(pressed)});
    pressedTerminal.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
    fixture.hostMessage(${lit(liveTick)});`);
  assert.equal(await page.eval(`document.querySelector(${lit(pressed)}) === pressedTerminal`), true);
  await page.until(`!!document.querySelector(${lit(rowMenu)})`, 'the held row opens its menu after the status tick');
  await page.eval("pressedTerminal.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', bubbles: true }))");
  await press(rowMenu + ' .submenu-trigger');
  const back = rowMenu + ' .submenu-back';
  assert.deepEqual(await page.eval(`(() => {
    const item = document.querySelector(${lit(back)});
    const style = getComputedStyle(item);
    return [item.textContent, !!item.querySelector('svg[aria-hidden=true]'), style.columnGap, style.getPropertyValue('--s2').trim()];
  })()`), [localization['common.back'], true, '8px', '8px']);
  assert.equal(await page.eval("!!document.querySelector('.submenu:popover-open')"), false);
  await press(rowMenu + ' button');
  await tick(row, 4, 'Build finished');
  await page.clickText(group + ' .view-row [role=menuitem]', localization['terminal.groupUnassign'], { exact: true });
  assert.deepEqual(await page.eval('fixture.control.at(-1)'), { t: 'terminal-group', seq: 2, op: { kind: 'unassign', terminal: 1 } });
  assert.equal(await page.eval(updatedTitle('Build finished')), true);
  await press(toggle);
  assert.equal(await page.eval(`!!document.querySelector(${lit(group + ' .view-row')})`), false);
  assert.deepEqual(await stored(), []);
  await load({ attach: true });
  await page.eval('fixture.openPanel()');
  await message({ t: 'terminal-list', rev: 1, more: false, groups, terminals: rows });
  assert.equal(await expanded(), 'false');
  await press(toggle);
  await press(group + ' .terminal-group-header .btn[title]');
  await page.eval('fixture.openChannel()');
  await page.until(`fixture.frames.some((frame) => frame.t === 'open' && frame.new && frame.group === ${lit(custom.id)})`, 'new terminal in group');
  assert.deepEqual(page.errors, []);
});

test('the controller clears unseen output after the terminal is shown', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const output = Math.floor(Date.now() / 1000) - 300;
  const rows = [{ id: 7, group: 'other', attached: false, since: 1, left: 2, name: 'Phone', last_output: output }];
  const listing = { t: 'terminal-list', rev: 1, more: false, groups: [otherGroup], terminals: rows };
  const picker = '.view-panel';
  const progress = picker + ' .terminal-progress';
  const button = picker + ' .view-row > button';
  await page.eval(`fixture.launchFromDetail(${lit(rows)})`);
  await page.until("fixture.launchSession.caps?.has('workspace')", 'workspace hello');
  await page.eval(`fixture.launchMessage(${lit(listing)})`);
  await page.until(`document.querySelector(${lit(progress)})?.dataset.tone === 'accent'`, 'unseen output indicator');
  await page.eval(`document.querySelector(${lit(button)}).click()`);
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === 7)", 'terminal 7 opening');
  await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'opened', id: 7, replay: 0 })})`);
  await page.until('fixture.launchSession.workspace.terminal.controlsReady', 'terminal 7 visible');
  const lastShown = () => page.eval("JSON.parse(localStorage.getItem('deskway.terminalLastShown.fixture'))[7]");
  assert.equal(await lastShown(), output);
  await page.eval(`Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    fixture.launchMessage(${lit({ ...listing, rev: 2, terminals: [{ ...rows[0], last_output: output + 1 }] })});`);
  assert.equal(await lastShown(), output);
  await page.eval("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))");
  assert.equal(await lastShown(), output + 1);
  await page.eval("document.querySelector('[data-session-view]').click()");
  assert.equal(await page.eval(`document.querySelector(${lit(progress)})?.dataset.tone`), '');
  assert.match(await page.eval(`document.querySelector(${lit(picker + ' .view-row')})?.textContent`), /output/i);
  assert.deepEqual(page.errors, []);
});

test('host pane errors stay in the pane and support retry and close', { timeout: 30000 }, async (t) => {
  const { page, loadHost } = await launch(t);
  const rows = [{ id: 1, attached: true, here: true, group: 'other', title: 'Existing shell' }];
  const groups = [otherGroup];
  const latestLink = () => page.eval("bridge.findLast(({ cmd }) => cmd === 'connect').id");
  const connected = (id) => page.eval('terminalConnected(' + id + ')');
  const message = (id, frame) => page.eval('terminalMessage(' + id + ', false, ' + lit(lit(frame)) + ')');
  const ended = (id, why = null) => page.eval(`terminalEnded(${lit(id)}, ${lit(why)})`);
  const lastRequest = (id) => page.eval("JSON.parse(bridge.findLast(m => m.cmd === 'send' && m.id === " + id + ').data)');
  const click = (selector) => page.eval('document.querySelector(' + lit(selector) + ').click()');
  const notice = '.pane .terminal-pane-notice';
  const retry = notice + ' button:first-child';
  const close = notice + ' button:last-child';
  const activeTab = '#tabs .tab[aria-selected="true"]';
  const heading = () => page.eval("document.querySelector('#panes .pane-label .pane-number').textContent");
  const savedTrees = () => page.eval("bridge.findLast(({ cmd }) => cmd === 'save').state.layout.tabs.map(({ tree }) => tree)");
  const text = () => page.eval('document.querySelector(' + lit(notice) + ')?.firstChild.textContent');
  const strip = () => page.eval("[$('status').hidden, $('status').textContent]");
  const lang = HOST_TEXTS.en;

  await loadHost('terminal', 'en', 1180, 720);
  await page.eval("initShell({ minWidth: 640 }); setTerminalStatus(null, true, 'epoch', " + lit(groups) + ')');
  assert.deepEqual(await strip(), [false, lang['terminal.window_locked']]);
  await page.eval('setTerminalStatus(' + lit(rows) + ", false, 'epoch', " + lit(groups) + ')');
  await click('#add');
  let link = await latestLink();
  await ended(link, 'busy');
  assert.equal(await text(), lang['terminal.pipe_busy']);
  await click(retry);
  link = await latestLink();
  await connected(link);
  await message(link, { t: 'error', why: 'open' });
  await ended(link);
  assert.equal(await text(), lang['terminal.open_refused']);
  assert.deepEqual(await strip(), [true, '']);
  assert.equal(await page.eval('document.querySelector(' + lit(retry) + ').textContent'), lang['local.retry']);
  assert.equal(await page.eval('document.querySelector(' + lit(close) + ').textContent'), lang['terminal.close_error_pane']);

  await click(retry);
  const startFailed = await latestLink();
  assert.notEqual(startFailed, link);
  await connected(startFailed);
  await message(startFailed, { t: 'error', why: 'start' });
  await ended(startFailed);
  assert.equal(await text(), lang['terminal.start_failed']);
  assert.equal(await heading(), lang['terminal.window_new']);
  assert.equal(await page.eval(`document.querySelector(${lit(activeTab + ' .tab-title')}).textContent`), lang['terminal.window_new']);
  await click(activeTab);
  assert.deepEqual(await savedTrees(), ['1']);

  await click(retry);
  const retried = await latestLink();
  assert.notEqual(retried, startFailed);
  await connected(retried);
  assert.equal((await lastRequest(retried)).id, null);
  await message(retried, { t: 'bound', id: 2 });
  assert.equal(await text(), lang['terminal.start_failed']);
  assert.equal(await heading(), lang['terminal.numbered'].replace('{id}', '2'));
  assert.deepEqual(await savedTrees(), ['1', '2']);
  await message(retried, { t: 'opened', id: 2, replay: 0 });
  assert.equal(await page.eval('!!document.querySelector(' + lit(notice) + ')'), false);
  await page.eval('setTerminalStatus(' + lit([...rows, { id: 2, attached: true, here: true, group: 'other' }]) +
    ", false, 'epoch', " + lit(groups) + ')');

  const failClose = async (id) => {
    await click('[data-pane-id="2"] .pane-label [data-pane-action=close_pane]');
    await click('#confirm-action');
    assert.equal((await lastRequest(id)).t, 'terminate');
    await message(id, { t: 'error', why: 'close' });
    assert.equal(await text(), lang['terminal.close_failed']);
    assert.deepEqual(await strip(), [true, '']);
  };
  await failClose(retried);
  await click(retry);
  assert.equal((await lastRequest(retried)).t, 'close');
  link = retried;
  await message(link, { t: 'attach-ready' });
  assert.equal((await lastRequest(link)).id, 2);
  await message(link, { t: 'opened', id: 2, replay: 0 });
  assert.equal(await page.eval('!!document.querySelector(' + lit(notice) + ')'), false);
  await failClose(link);
  await click(close);
  assert.deepEqual(await page.eval("[...document.querySelectorAll('#panes .pane')].map(p => p.dataset.paneId)"), ['1']);
  assert.deepEqual(await strip(), [true, '']);
  assert.deepEqual(page.errors, []);
});

test('a host pane waits for its last write before handling a dropped link', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const group = { id: 'custom:docs', name: 'Docs', kind: 'custom', color: 'teal' };
  const groups = [group, otherGroup];
  const reply = (id, frame) => page.eval(`terminalMessage(${lit(id)}, false, ${lit(lit(frame))})`);
  const bind = (id) => page.eval(`JSON.parse(bridge.findLast(({ cmd, id }) => cmd === 'send' && id === ${lit(id)}).data)`);
  const link = () => page.eval("bridge.findLast(({ cmd }) => cmd === 'connect').id");
  const connect = (id) => page.eval(`terminalConnected(${lit(id)})`);
  const click = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const notice = '#panes .terminal-pane-notice';
  const rows = [{ id: 1, attached: true, here: true, group: 'other' }];
  await loadShell({ width: 1180, height: 720, shell: { minWidth: 640 }, rows, groups });
  const add = '[data-group="' + group.id + '"] button[aria-label="' + HOST_TEXTS.en['terminal.groupNewTerminal'] + '"]';
  await click(add);
  const id = await link();
  await connect(id);
  assert.equal((await bind(id)).id, null);
  assert.equal((await bind(id)).group, group.id);
  await reply(id, { t: 'bound', id: 7 });
  await reply(id, { t: 'opened', id: 7 });
  await page.eval(`(async () => {
    const { Terminal } = await import('./vendor/xterm.mjs');
    const write = Terminal.prototype.write;
    Terminal.prototype.write = function (bytes, done) {
      Terminal.prototype.write = write;
      window.finishPaneWrite = () => write.call(this, bytes, done);
    };
    terminalMessage(${lit(id)}, true, ${lit(Buffer.from('last output').toString('base64'))});
  })()`);
  await page.eval(`terminalEnded(${lit(id)})`);
  assert.equal(await page.eval(`!!document.querySelector(${lit(notice)})`), false);
  await page.eval('finishPaneWrite()');
  await page.until(`!!document.querySelector(${lit(notice)})`, 'pane failure after the last write');
  assert.equal(await page.eval(`document.querySelector(${lit(notice)}).firstChild.textContent`), HOST_TEXTS.en['terminal.open_failed']);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(notice + ' button')})].map(button => button.textContent)`),
    [HOST_TEXTS.en['local.retry'], HOST_TEXTS.en['terminal.close_error_pane']]);
  await click(notice + ' button:first-child');
  const retried = await link();
  assert.notEqual(retried, id);
  await connect(retried);
  const request = await bind(retried);
  assert.equal(request.id, 7);
  assert.equal(Object.hasOwn(request, 'group'), false);
  await reply(retried, { t: 'bound', id: 7 });
  await reply(retried, { t: 'attach-ready' });
  await reply(retried, { t: 'opened', id: 7 });
  assert.equal(await page.eval(`!!document.querySelector(${lit(notice)})`), false);
  assert.deepEqual(page.errors, []);
});

test('terminal status ticks keep keyed rows, group headers, and animations', { timeout: 30000 }, async (t) => {
  const { page, load, loadHost } = await launch(t);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const group = { id: 'custom:keyed', name: 'Build', kind: 'custom', color: 'teal' };
  const groups = [group, otherGroup];
  const defaults = { attached: false, since: 1, left: 2, name: 'Desktop', group: group.id };
  const rows = [
    { ...defaults, id: 1, title: 'Compiler', status: { plugin: 'Build', state: 'working' } },
    { ...defaults, id: 2, title: 'Logs', status: { plugin: 'Build', state: 'done' } },
  ];
  const update = [
    { ...rows[0], title: 'Compiling' },
    { ...rows[1], notice: { text: 'Review logs', at: 5 } },
  ];
  const section = '[data-group="custom:keyed"]';
  for (const host of [true, false]) await t.test(host ? 'host' : 'controller', async () => {
    let rev = 0;
    const sendRows = (terminals) => host
      ? page.eval(`setTerminalStatus(${lit(terminals)}, false, 'epoch', ${lit(groups)})`)
      : page.eval(`fixture.hostMessage(${lit({ t: 'terminal-list', rev: ++rev, more: false, groups, terminals })})`);
    if (host) {
      await loadHost('terminal', 'en', 1180, 720);
      await page.eval(`initShell({ saved: ${lit({ version: 1, prefs: { expandedGroups: [group.id] } })}, minWidth: 640 })`);
    } else {
      await load({ attach: true });
      await page.eval('fixture.openPanel()');
    }
    await sendRows(rows);
    if (!host) await page.eval(`document.querySelector('${section} .terminal-group-toggle').click()`);
    const row = section + ' ' + (host ? '.group-sidebar-row' : '.view-row');
    const header = section + ' ' + (host ? '.group-sidebar-header' : '.terminal-group-header');
    if (host) {
      await page.eval(`document.querySelector(${lit(header)}).dispatchEvent(new MouseEvent('contextmenu',
        { bubbles: true, cancelable: true, clientX: 40, clientY: 90 }));`);
    } else await page.eval(`document.querySelector('${header} .dropdown > button').click()`);
    await page.eval(`(() => {
      const members = [...document.querySelectorAll('${row}')];
      const ring = members[0].querySelector('.terminal-progress-ring');
      const dot = members[1].querySelector(${lit(host ? '.sidebar-badge' : '.terminal-progress .dot')});
      const menu = document.querySelector('${header} .menu:popover-open');
      menu.firstElementChild.focus();
      window.keyed = { members, ring, dot, menu, active: document.activeElement,
        header: document.querySelector('${header}'), animation: ring.getAnimations()[0],
        panel: document.querySelector(${lit('.view-panel')}), section: document.querySelector(${lit('.session-section')}) };
    })()`);
    await page.until('keyed.animation.currentTime > 0', 'the working ring is running');
    await page.eval('keyed.time = keyed.animation.currentTime');
    await sendRows(update);
    await page.until('keyed.animation.currentTime > keyed.time', 'the same animation clock advances');
    assert.deepEqual(await page.eval(`(() => {
      const [first, second] = document.querySelectorAll('${row}');
      return [first === keyed.members[0], second === keyed.members[1],
        first.querySelector('.terminal-progress-ring') === keyed.ring,
        keyed.ring.getAnimations()[0] === keyed.animation,
        second.querySelector(${lit(host ? '.sidebar-badge[data-tone=warn]' : '.terminal-progress .dot.warn')}) === keyed.dot,
        document.querySelector('${header}') === keyed.header,
        document.querySelector('${header} .menu:popover-open') === keyed.menu, document.activeElement === keyed.active];
    })()`), Array(8).fill(true));
    if (!host) assert.equal(await page.eval(`document.querySelector(${lit('.view-panel')}) === keyed.panel
      && document.querySelector(${lit('.session-section')}) === keyed.section`), true, 'panel and section stay attached');
    if (host) {
      await page.clickText(header + ' [role=menuitem]', HOST_TEXTS.en['terminal.groupRenameMenu'], { exact: true });
      await page.eval(`window.renameField = document.querySelector('${header} input');
        renameField.value = 'Draft name';`);
      await sendRows(rows);
      assert.deepEqual(await page.eval(`[document.querySelector('${header} input') === renameField,
        document.activeElement === renameField, renameField.value]`), [true, true, 'Draft name']);
      await page.eval("renameField.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    } else {
      await page.eval(`document.querySelector('${header} .dropdown > button').click()`);
    }
    await sendRows([...rows].reverse());
    assert.equal(await page.eval(`[...document.querySelectorAll('${row}')].every((node, i) => node === keyed.members[1 - i])`), true);
    await sendRows([rows[0], { ...rows[1], id: 3, status: { state: 'working', plugin: 'Build' } }]);
    assert.deepEqual(await page.eval(`(() => {
      const [first, second] = document.querySelectorAll('${row}');
      return [first === keyed.members[0], second !== keyed.members[1], keyed.members[1].isConnected];
    })()`), [true, true, false]);
    assert.deepEqual(page.errors, []);
  });
});

test('the working icon badge keeps its centered ring and respects reduced motion', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const rows = [
    { id: 1, attached: true, here: true, group: 'other', status: { plugin: 'Build', state: 'done' } },
    { id: 2, attached: true, here: true, group: 'other', status: { plugin: 'Build', state: 'working' } },
  ];
  await loadShell({ width: 1180, height: 720, shell: { minWidth: 640 }, rows, groups: [otherGroup] });
  const result = await page.eval(`(async () => {
    const slots = [...document.querySelectorAll('.group-sidebar-terminal .sidebar-badge')];
    const [check, ring] = [slots[0].querySelector('svg'), slots[1].querySelector('.terminal-progress-ring')];
    const center = (el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      return [left + width / 2, top + height / 2];
    };
    const animation = ring.getAnimations()[0];
    animation.pause();
    await animation.ready;
    const { delay, duration } = animation.effect.getTiming();
    const transforms = [];
    for (let i = 0; i <= 4; i++) {
      animation.currentTime = -delay + duration * i / 4;
      transforms.push(getComputedStyle(ring).transform);
    }
    const style = getComputedStyle(ring);
    return { sizes: [check.getBoundingClientRect().width, ring.offsetWidth, ...slots.map(slot => slot.offsetWidth)],
      offsets: [check, ring].flatMap((mark, i) => center(mark).map((value, axis) => value - center(slots[i])[axis])),
      timing: [style.animationTimingFunction, style.animationIterationCount],
      track: style.borderTopColor !== style.borderBottomColor, transforms };
  })()`);
  assert.deepEqual(result.sizes, [8, 8, 12, 12]);
  assert.ok(result.offsets.every((offset) => Math.abs(offset) < 1 / 64), JSON.stringify(result.offsets));
  assert.deepEqual(result.timing, ['linear', 'infinite']);
  assert.equal(result.track, true);
  assert.equal(new Set(result.transforms.slice(0, -1)).size, 4);
  assert.equal(result.transforms[0], result.transforms.at(-1));
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const ring = '#group-sidebar .terminal-progress-ring';
  await page.until(`!document.querySelector(${lit(ring)}).getAnimations().length`, 'reduced motion shows a static ring');
  assert.equal(await page.eval(`document.querySelector(${lit(ring)}).offsetWidth`), 8);
  assert.deepEqual(page.errors, []);
});

test('terminal status slots keep host row labels and controller status text aligned', { timeout: 30000 }, async (t) => {
  const { page, loadHost, load, loadShell } = await launch(t);
  const group = { id: 'custom:build', name: 'Build', kind: 'custom', color: 'teal' };
  const groups = [otherGroup, group];
  const rows = [
    { id: 2, status: { plugin: 'Build', state: 'working' } },
    { id: 7, status: { plugin: 'Build', state: 'done' } },
    { id: 8, notice: { text: 'Check input', at: 8 } },
    { id: 10, last_output: 10 },
    { id: 12 },
  ].map((row) => ({ ...row, attached: false, since: 1, left: 2, name: 'Desktop', group: group.id, title: 'Shell' }));
  await loadShell({ lang: 'zh-Hans', width: 1180, height: 720,
    shell: { saved: { version: 1, prefs: { expandedGroups: [group.id] } }, minWidth: 640 }, rows, groups });
  const host = await page.eval(`Array.from(document.querySelectorAll('.group-sidebar-terminal'), (row) => {
    const icon = row.querySelector('.sidebar-app-icon').getBoundingClientRect();
    const badge = row.querySelector('.sidebar-badge');
    const mark = badge.getBoundingClientRect();
    return { tone: badge.dataset.tone, x: icon.x, width: icon.width, attached: mark.right > icon.right && mark.bottom > icon.bottom };
  })`);
  assert.deepEqual(host.map(({ tone }) => tone), ['working', 'ok', 'warn', 'accent', '']);
  assert.ok(host.every(({ width, attached }) => width === 28 && attached));
  assert.equal(new Set(host.map(({ x }) => x)).size, 1);

  await load({ attach: true });
  const loose = { id: 99, attached: false, since: 1, left: 3, name: 'Desktop', group: 'other' };
  await page.eval(`fixture.openPanel(); fixture.hostMessage(${lit({ t: 'terminal-list', rev: 1, more: false, groups, terminals: [...rows, loose] })})`);
  const section = `.terminal-group-section[data-group="${group.id}"]`;
  await page.until(`!!document.querySelector('${section} .terminal-group-toggle')`, 'controller group header');
  await page.eval(`document.querySelector('${section} .terminal-group-toggle').click()`);
  const controller = await page.eval(`Array.from(document.querySelectorAll('${section} .terminal-row-status > .terminal-progress'), (slot) => {
    const label = slot.nextElementSibling;
    return { tone: slot.dataset.tone, text: label.getBoundingClientRect().left, width: slot.getBoundingClientRect().width };
  })`);
  assert.deepEqual(new Set(controller.map(({ tone }) => tone)), new Set(host.map(({ tone }) => tone)));
  assert.equal(new Set(controller.map(({ text }) => text)).size, 1);
  assert.equal(new Set(controller.map(({ width }) => width)).size, 1);
  assert.deepEqual(page.errors, []);
});

test('host icon chips show terminal details on hover and keyboard focus without rendering IDs', { timeout: 30000 }, async (t) => {
  const { page, loadHost } = await launch(t);
  const group = { id: 'custom:build', name: 'Build group', kind: 'custom', color: 'teal' };
  const row = { id: 8, attached: true, here: false, name: 'Alex', custom_name: 'Build console',
    group: group.id, title: 'Compiler', status: { plugin: 'Build', state: 'working' } };
  const chip = '[data-group-terminal="8"]';
  const prefs = { expandedGroups: [group.id] };
  const setStatus = (row) => page.eval(`setTerminalStatus(${lit([row])}, false, 'epoch', ${lit([otherGroup, group])})`);
  await loadHost('terminal', 'en', 1180, 720);
  await page.eval(`initShell({ saved: ${lit({ version: 1, prefs })}, minWidth: 640 })`);
  await setStatus(row);
  const lines = (selector) => page.eval(`Array.from(document.querySelectorAll(${lit(selector + ' .terminal-row-content > *')}),
    (line) => [line.textContent, line.getBoundingClientRect().height])`);
  await page.eval("$('group-toggle').click()");
  await page.until(`$('group-sidebar').offsetWidth === ${COMPACT_RAIL}`, 'collapsed sidebar at rest');
  const inspectTip = async () => {
    const tip = await lines('#group-chip-tip');
    assert.equal(tip.length, 3);
    assert.equal(tip[0][0], row.custom_name + '#8');
    assert.equal(tip[2][0], row.title);
    assert.equal(tip[1][0], 'Working');
    assert.ok(tip.every(([, height]) => height > 0));
    assert.deepEqual(await page.eval(`(() => {
      const chip = document.querySelector('${chip}');
      const tip = $('group-chip-tip');
      const bounds = tip.getBoundingClientRect();
      return [chip.hasAttribute('title'), chip.getAttribute('aria-describedby'), tip.hidden,
        getComputedStyle(tip).pointerEvents, bounds.left >= chip.getBoundingClientRect().right && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
        tip.matches('.terminal-summary-card:not(.terminal-preview)'), tip.querySelectorAll('.terminal-summary-card').length,
        getComputedStyle(tip).boxShadow.includes('0px 2px 10px 0px')];
    })()`), [false, 'group-chip-tip', false, 'none', true, true, 0, true]);
  };
  await hover(page, chip);
  await inspectTip();
  await setStatus({ ...row, notice: { text: 'Check input', at: 8 }, status: null });
  await page.until("!$('group-chip-tip').hidden && $('group-chip-tip').textContent.includes('Check input')", 'shown tooltip follows status');
  await hover(page, '#panes');
  assert.equal(await page.eval("$('group-chip-tip').hidden"), true);

  await setStatus(row);
  await page.eval("$('group-create').focus()");
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', modifiers: 8, windowsVirtualKeyCode: 9 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', modifiers: 8, windowsVirtualKeyCode: 9 });
  assert.equal(await page.eval(`document.activeElement.matches('${chip}:focus-visible')`), true);
  await inspectTip();
  await setStatus({ ...row, status: undefined, last_output: 100 });
  assert.equal(await page.eval(`document.activeElement.matches('${chip}') && $('group-chip-tip').textContent.includes('Unseen output')`), true);
  await page.eval('document.activeElement.blur()');
  await page.until("$('group-chip-tip').hidden", 'tooltip closes when the chip loses focus');
  const compactWidth = () => page.eval("$('group-sidebar').getBoundingClientRect().width");
  const singleDigitWidth = await compactWidth();
  const mixedIds = [7, 42, 128].map((id) => ({ ...row, id }));
  const showIds = (rows) => page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit([otherGroup, group])})`);
  await showIds(mixedIds);
  assert.equal(singleDigitWidth, COMPACT_RAIL);
  assert.equal(await compactWidth(), COMPACT_RAIL);
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('.group-sidebar-chip'), (chip) => {
    const bounds = chip.getBoundingClientRect(), rail = $('group-sidebar').getBoundingClientRect();
    return [Number(chip.dataset.groupTerminal), chip.textContent.trim(), chip.querySelector('.sidebar-app-icon > svg').getBoundingClientRect().width,
      [bounds.width, bounds.height], bounds.left - rail.left, rail.right - bounds.right];
  })`), [7, 42, 128].map((id) => [id, '', 18, [24, 24], 6.5, 6.5]));
  assert.deepEqual(page.errors, []);
});

test('the same terminal summaries appear in the tab strip and overflow hover cards', async (t) => {
  const { page, loadHost } = await launch(t);
  const rows = Array.from({ length: 9 }, (_, index) => ({
    id: index + 1, here: true, attached: true, group: 'other', shell: 'Git Bash',
    custom_name: `Task ${index + 1}`, title: `Output ${index + 1}`,
  }));
  const layout = { selected: '1', waiting: [], tabs: [
    { id: '1', focus: '1', tree: { direction: 'right', ratio: .5, first: '1', second: '2' } },
    ...rows.slice(2).map(({ id }) => String(id)).map((id) => ({ id, focus: id, tree: id })),
  ] };
  await loadHost('terminal', 'en', 820, 590);
  await page.eval(`initShell({ saved: ${lit({ version: 1, epoch: 'epoch', layout })}, minWidth: 640 })`);
  const status = () => page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit([otherGroup])})`);
  await status();
  const tab = '#tabs [data-tab-id="1"]';
  const picker = '#tab-picker > button';
  const entry = '#tab-picker [data-preview-tab="1"]';
  const visible = "$('tab-preview').matches(':popover-open')";
  const summaries = () => page.eval(`Array.from($('tab-preview').querySelectorAll('[role=listitem]'), item =>
    ['.terminal-row-label', '.terminal-row-status-text', '.terminal-row-title', '.tag']
      .map(selector => item.querySelector(selector).textContent))`);
  const pause = (ms) => page.eval(`new Promise(done => setTimeout(done, ${ms}))`);
  await hover(page, tab + ' .tab-title');
  await pause(1500);
  assert.equal(await page.eval(visible), false, 'passing over a tab shows nothing');
  await page.until(visible, 'resting on a tab opens the summary');
  await hover(page, '#tabs [data-tab-id="3"] .tab-title');
  assert.deepEqual([await page.eval(visible), (await summaries())[0][0]], [true, 'Task 3'], 'the next tab takes over at once');
  await hover(page, '#panes');
  assert.equal(await page.eval(visible), false);
  await hover(page, tab + ' .tab-title');
  assert.equal(await page.eval(visible), false, 'leaving the strip starts the wait again');
  await page.until(visible, 'the first tab summary');
  const expected = [['Task 1', 'Idle', 'Output 1', 'Git Bash'], ['Task 2', 'Idle', 'Output 2', 'Git Bash']];
  assert.deepEqual(await summaries(), expected);
  const previewStyles = () => page.eval(`(() => {
    const style = (el) => { const css = getComputedStyle(el); return [css.backgroundColor, css.borderTopColor, css.boxShadow]; };
    return { active: style(document.querySelector('#group-sidebar .group-sidebar-chip[aria-current="true"]')),
      rows: [...$('tab-preview').querySelectorAll('[role=listitem]')].map(style) };
  })()`);
  const previewRest = await previewStyles();
  assert.deepEqual(previewRest.rows, [previewRest.active, previewRest.active]);
  assert.notEqual(previewRest.active[2], 'none');
  await hover(page, '#tab-preview [data-group-terminal="2"]');
  const previewHover = await previewStyles();
  assert.deepEqual(previewHover.rows[0], previewRest.active);
  assert.notEqual(previewHover.rows[1][0], previewRest.active[0]);
  assert.deepEqual(previewHover.rows[1].slice(1), previewRest.active.slice(1));
  const pickPreview = async (id) => {
    await click(page, await hover(page, `#tab-preview [data-group-terminal="${id}"]`));
    await page.until(`!${visible} && $('panes').querySelector('.pane.focused')?.dataset.paneId === '${id}'`,
      'the preview item focuses the matching pane');
  };
  await pickPreview(2);
  await page.eval(`document.querySelector(${lit(picker)}).click()`);
  await hover(page, entry);
  await page.until(visible, 'overflow entry opens the summary above its menu');
  assert.deepEqual(await summaries(), expected);
  rows[1].notice = { text: 'Waiting for approval', at: 12 };
  await status();
  assert.deepEqual(await summaries(), [expected[0], ['Task 2', 'Waiting', 'Waiting for approval', 'Git Bash']]);
  assert.equal(await page.eval(`document.querySelector(${lit(entry)}).getAttribute('aria-details')`), 'tab-preview');
  await page.eval("$('tab-preview').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))");
  assert.equal(await page.eval(visible), true);
  assert.equal(await page.eval("$('tab-picker').querySelector('.menu').matches(':popover-open')"), true);
  await pickPreview(1);
  assert.equal(await page.eval("$('tab-picker').querySelector('.menu').matches(':popover-open')"), false);
  assert.equal(await page.eval("$('tabs').querySelector('[aria-selected=true]').dataset.tabId"), '1');
});

test('Shell tabs follow the pointer, slide aside and save their order after release', { timeout: 30000 }, async (t) => {
  const { page, loadShell } = await launch(t);
  const rows = Array.from({ length: 14 }, (_, i) => ({ id: i + 1, attached: true, here: false, group: 'other' }));
  const layout = { selected: '3', waiting: [], tabs: [
    { id: '1', focus: '1', tree: { direction: 'right', ratio: .5, first: '1', second: '2' } },
    ...['3', '4', '5'].map((id) => ({ id, focus: id, tree: id })),
  ] };
  const prefs = { confirmTerminalClose: false, groupsExpanded: false };
  await loadShell({ width: 1050, height: 560, rows: rows.slice(0, 5), groups: [otherGroup],
    shell: { saved: { version: 1, epoch: 'epoch', layout, prefs } } });
  const tab = (id) => `#tabs > [data-tab-id="${id}"]`;
  const bounds = (id) => page.eval(`document.querySelector(${lit(tab(id))}).getBoundingClientRect().toJSON()`);
  const ids = "[...$('tabs').children].map(el => el.dataset.tabId).join(',')";
  const saved = "bridge.findLast(m => m.cmd === 'save').state.layout.tabs.map(tab => tab.id).join(',')";
  const selected = "$('tabs').querySelector('[aria-selected=true]').dataset.tabId";
  const moving = "document.body.classList.contains('tab-dragging')";
  const saveCount = () => page.eval("bridge.filter(m => m.cmd === 'save').length");
  const mouse = (type, x, y, pointerType = 'mouse') => page.send('Input.dispatchMouseEvent', {
    type, x, y, pointerType, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  const keys = keyboardOf(page);
  const escape = async () => {
    await keys.press('Escape', true);
    await keys.press('Escape', false);
  };

  const first = await bounds(1);
  const neighbour = await bounds(3);
  const [x, y] = [first.left + 36, first.top + first.height / 2];
  await mouse('mousePressed', x, y);
  assert.equal(await page.eval(selected), '1');
  await mouse('mouseMoved', x + 4, y + 32);
  assert.equal(await page.eval(moving), false, 'only horizontal movement beyond four pixels starts the drag');
  const beforeDrop = await saveCount();
  const targetX = neighbour.left + neighbour.width / 2 - first.width / 2 + 36 + 16;
  await mouse('mouseMoved', targetX, y + 32);
  const dragged = await bounds(1);
  assert.ok(Math.abs(dragged.left - targetX + 36) < 1 && Math.abs(dragged.top - first.top) <= 1);
  await page.until(`document.querySelector(${lit(tab(3))}).getBoundingClientRect().left < ${neighbour.left - 5}`,
    'the neighbour makes room before release');
  assert.equal(await page.eval(ids), '1,3,4,5');
  assert.equal(await saveCount(), beforeDrop);
  await mouse('mouseReleased', targetX, y + 32);
  await page.until(`${ids} === '3,1,4,5'`, 'the drag settles in the new order');
  assert.equal(await page.eval(saved), '3,1,4,5');
  assert.ok(Math.abs((await bounds(3)).left - first.left) < 1, 'the split tab leaves exactly its space');

  const [startX, startY] = await centre(page, tab(1));
  const [endX] = await centre(page, tab(5));
  const beforeEscape = await saveCount();
  await mouse('mousePressed', startX, startY, 'pen');
  await mouse('mouseMoved', endX, startY, 'pen');
  await page.until(moving, 'the pen drag starts');
  await escape();
  await page.until(`!${moving}`, 'Escape lets the tab settle back');
  await mouse('mouseReleased', endX, startY, 'pen');
  assert.equal(await page.eval(ids), '3,1,4,5');
  assert.equal(await saveCount(), beforeEscape);

  await click(page, await centre(page, tab(4)));
  assert.equal(await page.eval(selected), '4');
  await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', ${lit({
    code: 'PageUp', key: 'PageUp', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
  })}));`);
  assert.equal(await page.eval(saved), '3,4,1,5');
  await click(page, await centre(page, tab(5) + ' .tab-close'));
  assert.equal(await page.eval(ids), '3,4,1');
  assert.equal(await page.eval(moving), false);

  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit([otherGroup])});
    $('tabs').scrollLeft = 0;`);
  const [leftX, stripY] = await centre(page, tab(3));
  const edgeX = await page.eval("$('tabs').getBoundingClientRect().right - 4");
  await mouse('mousePressed', leftX, stripY);
  await mouse('mouseMoved', edgeX, stripY);
  await page.until("$('tabs').scrollLeft > 180", 'holding the tab at the edge scrolls the strip');
  const overscrolledOrder = await page.eval(ids);
  assert.ok(overscrolledOrder.startsWith('3,4,1,'));
  await mouse('mouseReleased', edgeX, stripY);
  assert.equal(await page.eval(moving), false, 'reduced motion settles the drop immediately');
  assert.notEqual(await page.eval(ids), overscrolledOrder);
  assert.equal(await page.eval(ids), await page.eval(saved));

  const beforeSwipe = await page.eval(ids);
  await page.eval("$('tabs').scrollLeft = 0");
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await swipe(page, [edgeX - 65, stripY], [-25, 0], 6);
  await page.until("$('tabs').scrollLeft > 30", 'a finger scrolls the tab strip');
  assert.equal(await page.eval(ids), beforeSwipe);
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });

  await page.eval("$('tabs').scrollLeft = 0");
  const [listX, listY] = await centre(page, tab(4));
  await mouse('mousePressed', listX, listY);
  await mouse('mouseMoved', listX + 30, listY);
  await page.until(moving, 'the drag starts before a list update');
  await page.eval(`setTerminalStatus(${lit(rows.filter(({ id }) => id !== 4))}, false, 'epoch', ${lit([otherGroup])});`);
  assert.equal(await page.eval(moving), false);
  assert.equal(await page.eval(`document.querySelector(${lit(tab(4))}) === null`), true);
  await mouse('mouseReleased', listX + 30, listY);
  assert.deepEqual(page.errors, []);
});

test('the host group sidebar resizes with aligned tabs and remembers its width', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const sidebar = '#group-sidebar';
  const divider = '#group-sidebar-divider';
  const release = { id: 'custom:release', name: 'Release verification checklist', kind: 'custom', color: 'teal' };
  const jobs = { id: 'custom:jobs', name: 'Scheduled automation jobs', kind: 'custom', color: 'violet' };
  const rows = [release, jobs].map((group, index) => ({
    id: index + 1, attached: true, here: true, group: group.id, title: `Shell ${index + 1}`, bell: index === 0,
  }));
  rows.push(...Array.from({ length: 10 }, (_, index) => ({
    id: index + 3, attached: false, group: jobs.id, title: `Job ${index + 1}`,
  })));
  const minPaneWidth = 640;
  const mount = (width, saved = null) => loadShell({ width, height: 800, shell: { saved, minWidth: minPaneWidth },
    rows, groups: [release, jobs, otherGroup] });
  const geometry = `(() => {
    const bar = document.querySelector('${sidebar}').getBoundingClientRect();
    const tab = document.querySelector('#tabs .tab').getBoundingClientRect();
    return { width: bar.width, edge: bar.right, tab: tab.left, pane: $('pane-area').getBoundingClientRect().width };
  })()`;
  const aligned = async (width) => {
    await page.until(`(({ width, edge, tab }) => width === ${width} && edge === tab)(${geometry})`, `sidebar and tab aligned at ${width}px`);
    const bounds = await page.eval(geometry);
    assert.equal(bounds.width, width);
    assert.equal(bounds.tab, bounds.edge);
    assert.ok(bounds.pane >= minPaneWidth, JSON.stringify(bounds));
  };
  const pointer = (type, [x, y], clickCount = 1) => page.send('Input.dispatchMouseEvent', { type, x, y,
    button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount });
  const savedState = () => page.eval("bridge.findLast(({ cmd }) => cmd === 'save').state");
  const saves = () => page.eval("bridge.filter(({ cmd }) => cmd === 'save').length");

  await mount(1280);
  await aligned(240);
  await page.eval(`window.sidebarFrames = [];
    const divider = document.querySelector('${divider}');
    divider.addEventListener('pointerdown', ({ pointerId }) => { window.sidebarPointer = pointerId; });
    new ResizeObserver(() => {
      if (divider.hasPointerCapture(window.sidebarPointer)) sidebarFrames.push(${geometry});
    }).observe(document.querySelector('${sidebar}'));`);
  assert.deepEqual(await page.eval(`(() => {
    const handle = document.querySelector('${divider}');
    return [handle.getBoundingClientRect().width, getComputedStyle(handle).cursor];
  })()`), [5, 'ew-resize']);
  const [x, y] = await centre(page, divider);
  const handleStyle = `(() => {
    const handle = document.querySelector('${divider}');
    return [getComputedStyle(handle).cursor, getComputedStyle(handle).backgroundColor, getComputedStyle(handle).boxShadow];
  })()`;
  await hover(page, [x, y]);
  await page.until(`document.querySelector('${divider}').matches(':hover')`, 'resize pointer is over the divider');
  assert.deepEqual(await page.eval(handleStyle), ['ew-resize', 'rgba(0, 0, 0, 0)', 'none']);
  await pointer('mousePressed', [x, y]);
  assert.deepEqual(await page.eval(handleStyle), ['ew-resize', 'rgba(0, 0, 0, 0)', 'none']);
  const beforeDrag = await saves();
  for (const [delta, width] of [[160, 400], [-150, 180], [400, 480]]) {
    await pointer('mouseMoved', [x + delta, y]);
    await page.until(`sidebarFrames.some((frame) => frame.width === ${width})`, `captured drag frame at ${width}px`);
    const frame = await page.eval('sidebarFrames.at(-1)');
    assert.equal(frame.width, width);
    assert.equal(frame.tab, frame.edge);
    const groups = await page.eval(`Array.from(document.querySelectorAll('.group-sidebar-header'), (header) => {
      const name = header.querySelector('.list-name > .name');
      const count = header.querySelector('.terminal-group-count');
      const alert = header.querySelector('.terminal-group-alerts');
      const style = getComputedStyle(name);
      return { nameWidth: name.getBoundingClientRect().width, fontSize: parseFloat(style.fontSize),
        ellipsizes: name.scrollWidth > name.clientWidth && style.textOverflow === 'ellipsis',
        count: count.textContent, countEnd: count.getBoundingClientRect().right,
        tooltip: count.title, description: count.getAttribute('aria-description'),
        alertVisible: alert.getClientRects().length > 0,
        countColor: getComputedStyle(count).color, normalColor: getComputedStyle(alert).color };
    })`);
    assert.ok(groups.every((group) => group.nameWidth >= group.fontSize * 3));
    assert.deepEqual(groups.map(({ count }) => count), ['0/1', '0/11']);
    assert.equal(groups[0].countEnd, groups[1].countEnd);
    assert.equal(groups[0].alertVisible, false);
    if (width === 480) assert.ok(groups.every(({ ellipsizes }) => !ellipsizes));
    if (width === 180) {
      assert.ok(groups.every(({ ellipsizes }) => ellipsizes));
      assert.equal(groups[0].tooltip, '1 alert');
      assert.equal(groups[0].description, groups[0].tooltip);
      assert.notEqual(groups[0].countColor, groups[0].normalColor);
    }
  }
  assert.equal(await saves(), beforeDrag);
  await pointer('mouseReleased', [x + 400, y]);
  await aligned(480);
  await page.until("bridge.findLast(({ cmd }) => cmd === 'save').state.prefs.groupSidebarWidth === 480", 'sidebar width saved on release');
  const saved = await savedState();

  await mount(900, { ...saved, prefs: { ...saved.prefs, groupsExpanded: true } });
  await aligned(899 - minPaneWidth);
  const beforeResize = await saves();
  await page.metrics(800, 800);
  await page.until(`getComputedStyle(document.querySelector('${divider}')).display === 'none'`, 'the divider is hidden when the pane needs the space');
  await page.metrics(1280, 800);
  await aligned(480);
  assert.equal(await saves(), beforeResize);
  await page.eval("$('group-toggle').click()");
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('${divider}')).display`), 'none');
  await page.eval("$('group-toggle').click()");
  await aligned(480);

  const seam = await centre(page, divider);
  for (const clickCount of [1, 2]) {
    await pointer('mousePressed', seam, clickCount);
    await pointer('mouseReleased', seam, clickCount);
  }
  await aligned(240);
  assert.equal((await savedState()).prefs.groupSidebarWidth, null);

  const tree = { direction: 'right', ratio: .5, first: '1', second: '2' };
  const layout = { tabs: [{ id: '1', focus: '1', tree }], selected: '1', waiting: [] };
  await mount(1280, { ...saved, layout });
  await aligned(480);
  const split = '#panes > .split';
  const [paneX, paneY] = await centre(page, split + ' > .gap');
  const targetX = await page.eval(`(() => {
    const { left, width } = document.querySelector('${split}').getBoundingClientRect();
    return left + width * .65;
  })()`);
  await pointer('mousePressed', [paneX, paneY]);
  await pointer('mouseMoved', [targetX, paneY]);
  await page.until(`document.querySelector('${split} > .gap').getBoundingClientRect().left > ${paneX + 50}`, 'the pane divider moves during capture');
  await pointer('mouseReleased', [targetX, paneY]);
  await page.until("bridge.findLast(({ cmd }) => cmd === 'save')?.state.layout.tabs[0]?.tree.ratio > .64", 'the pane ratio is saved');
  assert.ok((await savedState()).layout.tabs[0].tree.ratio < .66);
  await page.eval("setTerminalStatus(null, false, 'epoch', null)");
  assert.equal(await page.eval(`document.querySelector('${divider}').getBoundingClientRect().width`), 0);
  assert.deepEqual(page.errors, []);
});

test('host terminal row actions share their box, spacing and alignment', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const group = { id: 'ws:app', name: 'App', kind: 'workspace' };
  const custom = { id: 'custom:build', name: 'Build', kind: 'custom', color: 'teal' };
  const rows = [
    { id: 1, attached: true, here: true, group: 'other', title: 'Shell' },
    { id: 2, attached: true, here: true, group: group.id, title: 'Build', status: { state: 'working', plugin: 'Builder' } },
  ];
  const header = '.group-sidebar-header';
  const row = '[data-group="ws:app"] .group-sidebar-row';
  // Each set of buttons, its button size and its glyph size. Every ⋯ in the sidebar draws 14 px dots.
  const actionSizes = [
    ['.pane-label > .terminal-actions > button, .pane-label > .terminal-actions > .dropdown > button', 18, 12],
    ['.group-sidebar-row > .terminal-actions .dropdown > button', 22, 14],
    ['.group-sidebar-heading-actions > button', 22, 16],
    ['.group-sidebar-heading-actions > .dropdown > button', 22, 14],
    ['.group-sidebar-footer > button', 28, 18],
  ];
  const bounds = `(() => {
    const boxes = ${lit(actionSizes.map(([selector]) => selector))}.map((selector) => {
      const buttons = document.querySelectorAll(selector);
      return Array.from(buttons).filter((button) => button.getClientRects().length).map((button) => {
        const rect = button.getBoundingClientRect();
        const svg = button.querySelector('svg:not([hidden])').getBoundingClientRect();
        return [rect.width, rect.height, svg.width, svg.height,
          2 * (svg.x - rect.x) + svg.width - rect.width, 2 * (svg.y - rect.y) + svg.height - rect.height];
      });
    });
    const head = document.querySelector('${header}');
    const member = document.querySelector('${row}');
    const actions = '.terminal-actions';
    const more = actions + ' .dropdown > button';
    const count = head.querySelector('.terminal-group-count').getBoundingClientRect();
    const newTerminal = head.querySelector('.group-sidebar-heading-actions > button').getBoundingClientRect();
    return { boxes, count: count.x,
      countGap: newTerminal.left - count.right,
      headerMore: head.querySelector('.group-sidebar-heading-actions .dropdown > button').getBoundingClientRect().x,
      rowMore: member.querySelector(more).getBoundingClientRect().x,
      opacity: ['.group-sidebar-heading-actions', actions].map((selector, i) => getComputedStyle([head, member][i].querySelector(selector)).opacity),
      headerButtons: head.querySelectorAll('button').length };
  })()`;
  for (const mac of [false, true]) await t.test(mac ? 'macOS chrome' : 'Windows chrome', async () => {
    await loadShell({ width: 1180, height: 720, shell: { mac, saved: { version: 1, prefs: { expandedGroups: [group.id] } },
      inset: mac ? 72 : 0, minWidth: 640 }, rows, groups: [otherGroup, group, custom] });
    await hover(page, '#panes');
    await page.until("document.querySelector('#tabs .tab').getBoundingClientRect().left === $('group-sidebar').getBoundingClientRect().right", 'first tab aligned with the sidebar');
    const before = await page.eval(bounds);
    const names = await page.eval(`Array.from(document.querySelectorAll('${header} .group-sidebar-name'), (label) => {
      const name = label.querySelector('bdi');
      return [name.getBoundingClientRect().left, label.querySelectorAll('svg').length];
    })`);
    assert.equal(names.length, 2);
    assert.deepEqual(names.map(([, boxes]) => boxes), [0, 0]);
    assert.equal(names[0][0], names[1][0]);
    assert.deepEqual(await page.eval(`(() => {
      const count = document.querySelector('${header} .terminal-group-count');
      return [count.textContent, count.getAttribute('aria-label')];
    })()`), ['1/1', '1 terminal, 1 working']);
    for (const [index, [selector, buttonSize, iconSize]] of actionSizes.entries()) {
      assert.ok(before.boxes[index].length > 0, selector);
      for (const [w, h, sw, sh, dx, dy] of before.boxes[index]) {
        assert.deepEqual([w, h, sw, sh], [buttonSize, buttonSize, iconSize, iconSize], selector);
        assert.ok(Math.abs(dx) <= 1 && Math.abs(dy) <= 1, selector);
      }
    }
    assert.equal(before.countGap, 4);
    assert.equal(before.headerMore, before.rowMore, "the group's ⋯ sits over its terminals' ⋯");
    assert.equal(before.headerButtons, 3);
    assert.deepEqual(before.opacity, ['0', '1']);
    for (const [target, opacity] of [[header, '1'], [row, '0']]) {
      await hover(page, target);
      const hovered = await page.eval(bounds);
      assert.equal(hovered.count, before.count);
      assert.equal(hovered.headerMore, hovered.rowMore);
      assert.deepEqual(hovered.opacity, [opacity, '1']);
    }
    assert.deepEqual(page.errors, []);
  });
});

const dropShots = process.env.DESKWAY_POLISH_DROP_SHOTS;

async function saveDropShot(page, name, width, height, measurements) {
  if (!dropShots) return;
  await page.eval('document.fonts.ready.then(() => new Promise(requestAnimationFrame))');
  const { result } = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const image = Buffer.from(result.data, 'base64');
  assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [width * 2, height * 2]);
  await writeFile(join(dropShots, name + '.png'), image);
  console.log('Drop shot', JSON.stringify({ name, width, height, measurements }));
}

test('host terminal drags show and send positional group drops from both sources', { timeout: 120000 }, async (t) => {
  const { page, loadHost } = await launch(t);
  const width = 1200, height = 960;
  const current = { id: 'custom:current', name: 'Build', kind: 'custom', color: 'blue' };
  const destination = { id: 'custom:destination', name: 'Review', kind: 'custom', color: 'teal' };
  const own = { id: 'ws:own', name: 'App', kind: 'workspace' };
  const foreign = { id: 'ws:other', name: 'Tools', kind: 'workspace' };
  const groups = [current, destination, own, foreign, otherGroup];
  const rows = [
    { id: 1, attached: true, here: true, group: current.id, workspace_group: own.id, custom_name: 'Compile', title: 'Compile the app' },
    { id: 3, group: current.id, custom_name: 'Logs', title: 'Build logs' },
    { id: 4, group: current.id, custom_name: 'Verify', title: 'Verify artifacts' },
    { id: 9, group: destination.id, custom_name: 'Changes', title: 'Inspect changes' },
    { id: 7, group: destination.id, custom_name: 'Tests', title: 'Check test results' },
    { id: 5, group: destination.id, custom_name: 'Notes', title: 'Review notes' },
    { id: 8, group: 'other', custom_name: 'Scratch', title: 'Open a scratch shell' },
    { id: 21, group: own.id, workspace_group: own.id, custom_name: 'Dev', title: 'App workspace' },
    { id: 22, group: foreign.id, workspace_group: foreign.id, custom_name: 'Tools', title: 'Tools workspace' },
  ].map((row) => ({ name: 'Local', since: 1, attached: false, ...row }));
  const button = (id) => `[data-group-terminal="${id}"]`;
  const row = (id) => `.group-sidebar-row:has(${button(id)})`;
  const group = (id) => id === 'other' ? '.group-sidebar-ungrouped' : `section[data-group="${id}"]`;
  const header = (id) => group(id) + ' .group-sidebar-header';
  const atRow = (id, fraction = 0.2) => ({ selector: row(id), fraction });
  const targets = [
    { name: 'header', selector: header(destination.id), id: destination.id },
    { name: 'row', ...atRow(7), id: destination.id, before: 7 },
    { name: 'between', ...atRow(5, 0), id: destination.id, before: 5 },
    { name: 'first', ...atRow(9, 0.12), id: destination.id, before: 9 },
    { name: 'last', ...atRow(5, 0.9), id: destination.id, tail: 5 },
    { name: 'same-group', ...atRow(4), id: current.id, before: 4 },
    { name: 'ungrouped-first', ...atRow(8), id: 'other', before: 8 },
    { name: 'ungrouped-last', ...atRow(8, 0.9), id: 'other', tail: 8 },
    { name: 'own-workspace-header', selector: header(own.id), id: own.id },
    { name: 'own-workspace-reorder', ...atRow(21), id: own.id, before: 21, fromOwn: true },
    { name: 'workspace-forbidden', selector: header(foreign.id), id: foreign.id, forbidden: true },
    { name: 'workspace-row-forbidden', ...atRow(22), id: foreign.id, forbidden: true },
  ];
  const events = (type, [x, y]) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left',
    buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const controlRequests = () => page.eval("bridge.filter(({ cmd }) => cmd === 'control')");
  const rect = (selector) => page.eval(`document.querySelector(${lit(selector)}).getBoundingClientRect().toJSON()`);
  const status = (list) => page.eval(`setTerminalStatus(${lit(list)}, false, 'epoch', ${lit(groups)})`);

  for (const mac of [false, true]) for (const surface of ['sidebar', 'pane']) {
    const chrome = mac ? 'macos' : 'windows';
    const lang = mac ? 'zh-Hant' : surface === 'pane' ? 'zh-Hans' : 'en';
    const source = surface === 'sidebar' ? button(1) : '#panes .pane-label .pane-number';
    await t.test(`${chrome} ${surface}`, async () => {
      await loadHost('terminal', lang, width, height, dropShots ? 2 : 1);
      const prefs = { expandedGroups: [current.id, destination.id, own.id, foreign.id] };
      await page.eval(`initShell({ mac: ${lit(mac)}, saved: ${lit({ version: 1, prefs })}, inset: ${lit(mac ? 72 : 0)}, minWidth: 640 })`);
      await status(rows);
      const cursors = () => page.eval(`[${lit(button(1))}, ${lit('#panes .pane-label')}, ${lit('#tabs [role=tab]')},
        ${lit('#gear')}, ${lit('.group-sidebar-row')}, ${lit('#group-sidebar-divider')}]
        .map(selector => getComputedStyle(document.querySelector(selector)).cursor)`);
      assert.deepEqual(await cursors(), ['pointer', 'pointer', 'pointer', 'pointer', 'pointer', 'ew-resize']);

      for (const target of targets) {
        const { name, selector, fraction = 0.5, id, before, tail, forbidden = false, fromOwn } = target;
        const list = fromOwn ? rows.map((item) => item.id === 1 ? { ...item, group: own.id } : item) : rows;
        await status(list);
        const beforeDrop = await controlRequests();
        const groupBounds = await rect(group(id));
        const beforeBorders = await page.eval(`(() => {
          const style = getComputedStyle(document.querySelector(${lit(group(id))}));
          return [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth];
        })()`);
        const bounds = await rect(selector);
        const at = [bounds.left + bounds.width / 2, Math.ceil(bounds.top + bounds.height * fraction)];
        await events('mousePressed', await centre(page, source));
        await events('mouseMoved', at);
        const geometry = await page.eval(`(() => {
          const target = document.querySelector('[data-group-drop]');
          const line = $('pane-drop-preview');
          const note = $('group-drop-note');
          const box = (el) => el.getBoundingClientRect().toJSON();
          const style = getComputedStyle(target);
          const cap = getComputedStyle(line, '::before');
          const color = document.createElement('span');
          target.append(color);
          const token = (name) => {
            color.style.color = style.getPropertyValue(name);
            return getComputedStyle(color).color;
          };
          const tint = token('--group-drop-fill');
          const accent = token('--accent');
          color.remove();
          return { kind: target.dataset.groupDrop, matches: target.matches(${lit(group(id))}), group: box(target),
            background: style.backgroundColor, tint,
            outline: style.outlineStyle, shadow: style.boxShadow,
            borders: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
            borderColor: style.borderTopColor,
            cursor: getComputedStyle(document.querySelector(${lit(source)})).cursor,
            line: line.hidden ? null : box(line), insertion: line.matches('.group-insertion'),
            lineColor: getComputedStyle(line).backgroundColor, lineBorder: getComputedStyle(line).borderTopWidth,
            accent,
            cap: { content: cap.content, width: cap.width, height: cap.height, radius: cap.borderRadius,
              left: cap.insetInlineStart, top: cap.insetBlockStart, translate: cap.translate, color: cap.backgroundColor },
            targets: document.querySelectorAll('[data-group-drop]').length,
            nestedHighlights: [...target.querySelectorAll('.group-sidebar-header, .group-sidebar-row, .group-sidebar-terminal')]
              .some((el) => {
                const css = getComputedStyle(el);
                return css.backgroundColor !== 'rgba(0, 0, 0, 0)' || css.outlineStyle !== 'none';
              }),
            note: note.hidden ? null : { text: note.textContent, box: box(note) }, item: box($('pane-drag-item')) };
        })()`);
        assert.equal(geometry.kind, forbidden ? 'forbidden' : 'allowed', name);
        assert.equal(geometry.matches, true, name);
        assert.equal(geometry.cursor, forbidden ? 'not-allowed' : 'pointer', name);
        assert.equal(geometry.targets, 1, name);
        assert.deepEqual(geometry.group, groupBounds, name);
        assert.deepEqual(geometry.borders, beforeBorders, name);
        assert.equal(geometry.borderColor, 'rgba(0, 0, 0, 0)', name);
        assert.equal(geometry.outline, 'none', name);
        assert.equal(geometry.shadow, 'none', name);
        assert.equal(geometry.background, geometry.tint, name);
        assert.notEqual(geometry.background, 'rgba(0, 0, 0, 0)', name);
        assert.equal(geometry.nestedHighlights, false, name);
        if (forbidden) {
          assert.equal(geometry.note.text, HOST_TEXTS[lang]['terminal.groupWorkspaceDrop'], name);
          assert.ok(geometry.note.box.width > 120 && geometry.note.box.height > 14, name);
          const { box } = geometry.note, item = geometry.item;
          assert.ok(box.left >= item.right || box.right <= item.left || box.top >= item.bottom || box.bottom <= item.top, name);
        } else {
          assert.equal(geometry.note, null, name);
        }
        if (before !== undefined || tail !== undefined) {
          const anchor = await rect(row(before ?? tail));
          const text = await rect(button(before ?? tail) + ' .terminal-row-content');
          const edge = before !== undefined ? anchor.top : anchor.bottom;
          assert.equal(geometry.insertion, true, name);
          assert.ok(Math.abs(geometry.line.top + geometry.line.height / 2 - edge) <= 1, name);
          assert.equal(geometry.line.height, 2, name);
          assert.equal(geometry.lineBorder, '0px', name);
          assert.equal(geometry.lineColor, geometry.accent, name);
          assert.equal(geometry.line.left, text.left, name);
          assert.equal(geometry.line.right, text.right, name);
          assert.ok(geometry.line.left > anchor.left && geometry.line.right < anchor.right, name);
          assert.deepEqual(geometry.cap, { content: '""', width: '6px', height: '6px', radius: '50%',
            left: '-3px', top: '1px', translate: '0px -50%', color: geometry.accent }, name);
        } else {
          assert.equal(geometry.line, null, name);
          if (id === destination.id) assert.ok(geometry.group.height > bounds.height + 100, name);
        }
        if (surface === 'sidebar' && name === 'header') {
          const tick = rows.map((item) => ({ ...item, title: item.id === 1 ? 'Updated' : item.title }));
          assert.equal(await page.eval(`(() => {
            const source = document.querySelector(${lit(button(1))});
            setTerminalStatus(${lit(tick)}, false, 'epoch', ${lit(groups)});
            return document.querySelector(${lit(button(1))}) === source &&
              document.querySelector(${lit(group(id))}).dataset.groupDrop === 'allowed' &&
              source.textContent.includes('Updated');
          })()`), true);
        }
        await saveDropShot(page, `p16-${chrome}-${surface}-${name}`, width, height, geometry);
        await events('mouseReleased', at);
        assert.equal(await page.eval("!document.querySelector('[data-group-drop]') && $('pane-drop-preview').hidden && $('group-drop-note').hidden"), true);
        assert.equal(await page.eval(`getComputedStyle(document.querySelector(${lit(source)})).cursor`), 'pointer');
        const after = await controlRequests();
        if (forbidden) {
          assert.deepEqual(after, beforeDrop, name);
          continue;
        }
        assert.equal(after.length, beforeDrop.length + 1, name);
        const { id: requestId, request } = after.at(-1);
        const op = { kind: 'assign', terminal: 1, id, ...(before === undefined ? {} : { before }) };
        assert.deepEqual(request, { t: 'terminal-group', seq: requestId, op }, name);
        await page.eval(`terminalControlReply(${lit(requestId)}, ${lit(lit({ t: 'terminal-group-result', seq: requestId, ok: true }))})`);
      }
      assert.deepEqual(page.errors, []);
    });
  }
});

test('host pane drop zones use thirds, label the outcome and explain refused drops', { timeout: 120000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const width = 1180, height = 760;
  const rows = [1, 2, 3].map((id) => ({ id, here: true, attached: true, group: 'other', title: `Terminal ${id}` }));
  const layout = { selected: '1', waiting: [], tabs: [
    { id: '1', focus: '1', tree: { direction: 'right', ratio: .58, first: '1', second: '2' } },
    { id: '3', focus: '3', tree: '3' },
  ] };
  const zones = [
    { zone: 'left', key: 'Left', points: [[.08, .04], [.32, .96], [.17, .50]], direction: 'right', ids: [1, 2] },
    { zone: 'right', key: 'Right', points: [[.92, .04], [.68, .96], [.83, .50]], direction: 'right', ids: [2, 1] },
    { zone: 'up', key: 'Above', points: [[.35, .31], [.65, .05], [.50, .17]], direction: 'down', ids: [1, 2] },
    { zone: 'down', key: 'Below', points: [[.35, .69], [.65, .95], [.50, .83]], direction: 'down', ids: [2, 1] },
    { zone: 'center', key: 'Swap', points: [[.35, .35], [.65, .65], [.50, .50]], direction: 'right', ids: [2, 1] },
  ];
  const pane = (id) => `#panes [data-pane-id="${id}"]`;
  const heading = pane(1) + ' .pane-label .pane-number';
  const sidebar = '[data-group-terminal="1"]';
  const pointer = (type, [x, y]) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left',
    buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const begin = async (selector = heading) => pointer('mousePressed', await centre(page, selector));
  const currentSplit = () => page.eval(`(() => {
    const split = document.querySelector('#panes > .split');
    return { direction: split.classList.contains('down') ? 'down' : 'right', ratio: Number(split.firstElementChild.style.flexGrow),
      ids: [...split.querySelectorAll('[data-pane-id]')].map(el => Number(el.dataset.paneId)) };
  })()`);
  const clear = () => page.eval(`$('pane-drop-preview').hidden && !$('pane-drop-preview').matches('[data-pane-zone], [data-pane-return]') &&
    $('group-drop-note').hidden && !document.body.classList.contains('pane-drop-forbidden')`);
  const hoverPane = async (id, [fx, fy]) => {
    const at = await page.eval(`(() => {
      const box = document.querySelector(${lit(pane(id))}).getBoundingClientRect();
      return [box.left + box.width * ${fx}, box.top + box.height * ${fy}];
    })()`);
    await pointer('mouseMoved', at);
    const info = await page.eval(`(() => {
      const preview = $('pane-drop-preview');
      const original = document.querySelector(${lit(pane(id))});
      const note = $('group-drop-note');
      const box = (element) => element.getBoundingClientRect().toJSON();
      return { zone: preview.dataset.paneZone, label: preview.dataset.dropLabel ?? null,
        guides: getComputedStyle(preview, '::before').maskImage.split('linear-gradient(').length - 1,
        fade: getComputedStyle(preview).animationName, flow: getComputedStyle(preview, '::before').animationName,
        texture: getComputedStyle(preview, '::after').backgroundImage.includes('repeating-linear-gradient'),
        returnTexture: preview.hasAttribute('data-pane-return') && getComputedStyle(preview).backgroundImage.includes('repeating-linear-gradient'),
        drawnLabel: getComputedStyle(preview, '::after').content, paneGuide: getComputedStyle(original, '::before').content,
        overlay: box(preview), pane: box(original), hidden: preview.hidden, reused: window.dropOverlay === preview,
        note: note.hidden ? null : { text: note.textContent, box: box(note) },
        cursor: getComputedStyle(document.elementFromPoint(...${lit(at)})).cursor };
    })()`);
    return { at, info };
  };

  for (const mac of [false, true]) await t.test(mac ? 'macOS chrome' : 'Windows chrome', async () => {
    const chrome = mac ? 'macos' : 'windows';
    const lang = mac ? 'zh-Hant' : 'en';
    const dict = HOST_TEXTS[lang];
    const shot = (name, info) => saveDropShot(page, `d6-${chrome}-${name}`, width, height, info);
    const mount = async () => {
      await loadShell({ lang, width, height, scale: dropShots ? 2 : 1,
        shell: { mac, saved: { version: 1, epoch: 'epoch', layout }, inset: mac ? 72 : 0 }, rows, groups: [otherGroup] });
      await page.eval("window.dropOverlay = $('pane-drop-preview')");
    };
    const check = ({ info }, zone, key, reason) => {
      const context = `${chrome} ${zone} ${key ?? reason}`;
      const label = key ? dict['terminal.paneDrop' + key] : null;
      assert.equal(info.zone, zone, context);
      assert.equal(info.label, label, context);
      assert.equal(info.drawnLabel, label ? JSON.stringify(label) : 'none', context);
      assert.equal(info.hidden, false, context);
      assert.equal(info.reused, true, context);
      assert.equal(info.guides, 4, context);
      assert.deepEqual([info.fade, info.flow, info.texture], ['pane-drop-in', 'pane-prism-drift', !!label], context);
      assert.equal(info.paneGuide, 'none', context);
      assert.deepEqual(info.overlay, info.pane, context);
      assert.equal(info.cursor, reason ? 'not-allowed' : 'pointer', context);
      assert.equal(info.note?.text ?? null, reason ? dict['terminal.paneDrop' + reason] : null, context);
      if (info.note) {
        const { left, top, right, bottom } = info.note.box;
        assert.ok(left >= 0 && top >= 0 && right <= width && bottom <= height, context);
      }
    };

    for (const { zone, key, points, direction, ids } of zones) {
      await mount();
      await begin();
      let drop;
      for (const point of points) {
        drop = await hoverPane(2, point);
        check(drop, zone, key);
      }
      await shot(zone === 'center' ? 'swap' : key.toLowerCase(), drop.info);
      await pointer('mouseReleased', drop.at);
      assert.equal(await clear(), true);
      assert.deepEqual(await currentSplit(), { direction, ids, ratio: zone === 'center' ? .58 : .5 });
    }

    await mount();
    const original = await currentSplit();
    await begin();
    check(await hoverPane(2, [.16, .50]), 'left', 'Left');
    const self = await hoverPane(1, [.50, .50]);
    assert.deepEqual([self.info.guides, self.info.note, self.info.label, self.info.hidden, self.info.cursor, self.info.returnTexture],
      [0, null, null, false, 'pointer', true]);
    assert.deepEqual(self.info.overlay, self.info.pane);
    await shot('self', self.info);
    await pointer('mouseReleased', self.at);
    assert.equal(await clear(), true);
    assert.deepEqual(await currentSplit(), original);

    await begin();
    await pointer('mouseMoved', await centre(page, '[data-tab-id="3"]'));
    await page.until(`!!document.querySelector(${lit(pane(3))})`, 'other tab preview');
    const across = await hoverPane(3, [.50, .50]);
    check(across, 'center', null, 'AcrossTabs');
    await shot('across-tabs-refused', across.info);
    await pointer('mouseReleased', across.at);
    assert.equal(await clear(), true);
    assert.deepEqual(await currentSplit(), original);

    await begin(sidebar);
    for (const { zone, key, points } of zones.slice(0, -1)) check(await hoverPane(2, points.at(-1)), zone, key);
    const rowCenter = await hoverPane(2, [.50, .50]);
    check(rowCenter, 'center', null, 'Sidebar');
    await shot('sidebar-refused', rowCenter.info);
    await pointer('mouseReleased', rowCenter.at);
    assert.equal(await clear(), true);
    assert.deepEqual(await currentSplit(), original);
    assert.deepEqual(page.errors, []);
  });
});

test('controller terminal lists preserve host member order through revisions', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const width = 520, height = 844;
  await page.metrics(width, height, false, dropShots ? 2 : 1);
  await load();
  const group = { id: 'custom:ordered', name: 'Review', kind: 'custom', color: 'teal' };
  const groups = [group, otherGroup];
  const entries = (ids, id) => ids.map((terminal) => ({ id: terminal, group: id, title: 'Shell ' + terminal,
    since: 1, name: 'Controller', attached: true }));
  const publish = (rev, terminals) => page.eval(`fixture.hostMessage(${lit({ t: 'terminal-list', rev, more: false, groups, terminals })})`);
  const named = '.terminal-group-body .terminal-row-number';
  const ungrouped = '.terminal-group-list > .list:not(.terminal-group-section) .terminal-row-number';
  const numbers = (selector) => page.eval(`Array.from(document.querySelectorAll(${lit(selector)}), (el) => Number(el.textContent.slice(1)))`);
  await page.eval('fixture.openPanel()');
  await publish(1, [...entries([3, 1, 2], group.id), ...entries([8, 5], 'other')]);
  await page.until("!!document.querySelector('.terminal-group-toggle')", 'group header');
  await page.eval("document.querySelector('.terminal-group-toggle[aria-expanded=false]')?.click()");
  assert.deepEqual(await numbers(named), [3, 1, 2]);
  await page.eval("window.orderedRow = document.querySelector('.terminal-group-body .view-row')");
  await publish(2, [...entries([2, 3], group.id), ...entries([8, 1, 5], 'other')]);
  assert.deepEqual(await numbers(named), [2, 3]);
  assert.deepEqual(await numbers(ungrouped), [8, 1, 5]);
  assert.equal(await page.eval("orderedRow === document.querySelector('.terminal-group-body .view-row:last-child')"), true);
  const position = (selector) => page.eval(`Array.from(document.querySelectorAll(${lit(selector)}), (el) => el.getBoundingClientRect().top)`);
  const measure = { named: await numbers(named), ungrouped: await numbers(ungrouped),
    namedY: await position(named), ungroupedY: await position(ungrouped) };
  assert.ok(measure.namedY[0] < measure.namedY[1]);
  assert.ok(measure.ungroupedY[0] < measure.ungroupedY[1] && measure.ungroupedY[1] < measure.ungroupedY[2]);
  await saveDropShot(page, 'p16-controller-order', width, height, measure);
});

test('sidebar card fill appears on hover or selection and fills the whole row on press', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  await loadShell({ width: 1060, height: 540, shell: { minWidth: 640 }, rows: [{ id: 1, here: true }, { id: 2, here: true }], groups: [] });
  for (const id of [1, 2]) {
    const selector = `[data-group-terminal="${id}"]`;
    const [x, y] = await centre(page, selector);
    const pointer = { button: 'left', x, y, clickCount: 1 };
    const edges = await page.eval(`(() => {
      const row = document.querySelector(${lit(selector)}).parentElement.getBoundingClientRect();
      return [Math.floor(row.left + 4), Math.floor(row.right - 3)];
    })()`);
    const sample = async () => {
      await settled(page, `.group-sidebar-row:has(> ${selector})`);
      const colors = [];
      for (const x of edges) colors.push(await screenshotPixel(page, { x, y: Math.floor(y), width: 1, height: 1, scale: 1 }));
      return colors;
    };
    const [outsideX, outsideY] = await hover(page, '#panes');
    const idle = await sample();
    const fill = await page.eval(`(() => {
      const style = getComputedStyle(document.querySelector(${lit(selector)}).parentElement);
      return [style.backgroundColor, style.borderTopColor];
    })()`);
    assert.equal(fill.every((color) => color === 'rgba(0, 0, 0, 0)'), id === 2);
    await hover(page, [x, y]);
    const hovered = await sample();
    assert.ok(hovered.every((color, index) => color !== idle[index]));
    await page.send('Input.dispatchMouseEvent', { ...pointer, type: 'mousePressed' });
    assert.equal(await page.eval(`document.querySelector(${lit(selector)}).matches(':active')`), true);
    assert.deepEqual(await sample(), hovered);
    await page.send('Input.dispatchMouseEvent', { ...pointer, type: 'mouseReleased' });
  }
  assert.equal(await page.eval("document.querySelector('[data-group-terminal=\"2\"]').getAttribute('aria-current')"), 'true');
  assert.deepEqual(page.errors, []);
});

test('the host sidebar folds groups in place and respects reduced motion', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const group = { id: 'custom:build', name: 'Build', kind: 'custom', color: 'teal' };
  const rows = [1, 2].map(id => ({ id, attached: true, here: true, group: group.id, title: 'Build ' + id }));
  for (const [mac, reduced] of [[false, false], [true, true]]) {
    await t.test(reduced ? 'reduced motion' : 'animated', async () => {
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      await loadShell({ width: 1200, height: 760, shell: { mac, inset: mac ? 72 : 0, minWidth: 640 }, rows, groups: [otherGroup, group] });
      await page.eval(`(() => {
          const selector = '[data-group="${group.id}"]';
          const section = document.querySelector(selector);
          const button = section.querySelector('.terminal-group-toggle');
          const body = document.getElementById(button.getAttribute('aria-controls'));
          window.fold = { selector, section, button, body, row: body.querySelector('[data-group-terminal]') };
        })();`);
      const state = `(() => {
        const { selector, section, button, body, row } = fold;
        return [section === document.querySelector(selector), row === body.querySelector('[data-group-terminal]'),
          button.getAttribute('aria-expanded'), body.inert, body.clientHeight];
      })()`;
      const namePosition = () => page.eval(`(() => {
        const { x, y } = fold.button.querySelector('bdi').getBoundingClientRect();
        return [x, y];
      })()`);
      const foldedNamePosition = await namePosition();
      assert.deepEqual(await page.eval(state), [true, true, 'false', true, 0]);
      assert.equal(await page.eval("fold.button.querySelectorAll('svg').length"), 0, 'the group name is the disclosure button');
      assert.equal(await page.eval(`fold.button.closest('.group-sidebar-header').getBoundingClientRect().top -
        $('group-sidebar-scroll').getBoundingClientRect().top`), 4, 'the first folded header has room to paint its top edge');
      const colors = await page.eval(`(() => {
        const style = (el) => { const css = getComputedStyle(el); return [css.backgroundColor, css.borderTopColor]; };
        return [style(fold.button.closest('.group-sidebar-header')), style(fold.row.parentElement)];
      })()`);
      assert.deepEqual(colors[0], colors[1], 'the folded group uses the selected terminal surface');
      for (const opening of [true, false]) {
        const motion = await page.eval(`(() => {
          fold.button.click();
          fold.body.getBoundingClientRect();
          return fold.body.getAnimations().map(animation => animation.transitionProperty);
        })()`);
        assert.deepEqual(motion, reduced ? [] : ['grid-template-rows', 'opacity']);
        const height = opening
          ? `Math.round(fold.body.firstElementChild.lastElementChild.getBoundingClientRect().bottom - fold.body.getBoundingClientRect().top)`
          : '0';
        await page.until(`fold.body.clientHeight === ${height} && !fold.body.getAnimations().length`,
          opening ? 'unfolded body' : 'folded body');
        const settled = await page.eval(state);
        assert.deepEqual(settled.slice(0, 4), [true, true, String(opening), !opening]);
        assert.equal(settled[4] > 0, opening);
        assert.deepEqual(await namePosition(), foldedNamePosition, 'group text stays in place as the card opens or closes');
        if (opening) assert.deepEqual(await page.eval(`(() => {
          const section = fold.section.getBoundingClientRect();
          const card = fold.row.closest('.group-sidebar-row').getBoundingClientRect();
          const items = fold.body.firstElementChild;
          const clip = items.getBoundingClientRect();
          const last = items.lastElementChild.getBoundingClientRect();
          return [card.left - section.left, section.right - card.right,
            getComputedStyle(items).borderInlineStartWidth, card.top - clip.top, clip.bottom - last.bottom];
        })()`), [0, 0, '0px', 4, 4]);
        assert.deepEqual(await page.eval("bridge.findLast(({ cmd }) => cmd === 'save').state.prefs.expandedGroups"), opening ? [group.id] : []);
      }
      const border = "getComputedStyle($('group-toggle')).borderTopColor";
      for (const width of [COMPACT_RAIL, 240]) {
        await hover(page, [4, 4]);
        await page.until(`${border} === 'rgba(0, 0, 0, 0)'`, 'unframed sidebar toggle');
        await hover(page, '#group-toggle');
        await page.until(`${border} !== 'rgba(0, 0, 0, 0)'`, 'sidebar toggle border on hover');
        const frame = await page.eval(`(() => {
          const sidebar = $('group-sidebar');
          const before = sidebar.offsetWidth;
          $('group-toggle').click();
          const motion = sidebar.getAnimations()[0];
          if (motion) {
            motion.pause();
            motion.currentTime = motion.effect.getTiming().duration / 2;
          }
          const middle = sidebar.offsetWidth;
          motion?.play();
          return { before, middle };
        })()`);
        if (reduced) assert.equal(frame.middle, width);
        else assert.ok(frame.middle > Math.min(frame.before, width) && frame.middle < Math.max(frame.before, width));
        await page.until(`$('group-sidebar').offsetWidth === ${width} && !$('group-sidebar').getAnimations().length`, 'sidebar width at rest');
      }
      assert.deepEqual(page.errors, []);
    });
  }
});

test('the host group sidebar opens tabs, drops rows onto panes and saves visibility', { timeout: 30000 }, async (t) => {
  const { page, loadHost } = await launch(t);
  const rows = [
    { id: 1, attached: true, here: true, group: 'other', title: 'Shell' },
    { id: 2, attached: true, here: true, group: 'ws:app', title: 'Build', last_output: 5, program: 'codex' },
  ];
  const groups = [{ id: 'ws:app', name: 'app', kind: 'workspace', directory: 'C:\\Work\\app' }, otherGroup];
  const mount = (saved = null) => page.eval(`initShell({ saved: ${lit(saved)} });
    setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit(groups)});`);
  const sidebarRow = (id) => `[data-group-terminal="${id}"]`;
  const header = '[data-group="ws:app"] .group-sidebar-header';
  const groupToggle = header + ' .terminal-group-toggle';
  const expanded = () => page.eval(`document.querySelector(${lit(groupToggle)}).getAttribute('aria-expanded')`);
  const toggleGroup = () => page.eval(`document.querySelector(${lit(groupToggle)}).click()`);
  const groupRowAvailable = () => page.eval(`document.querySelector(${lit(sidebarRow(2))})?.closest('.group-sidebar-body')?.inert === false`);
  const compactMenu = (selector) => page.eval(`(() => {
    const item = document.querySelector(${lit(selector)}).querySelector('button');
    const style = getComputedStyle(item);
    return style.minHeight === style.getPropertyValue('--h-compact').trim() && style.fontSize === style.getPropertyValue('--fs-small').trim();
  })()`);
  const visible = () => page.eval("[...document.querySelectorAll('#panes [data-pane-id]')].map(el => Number(el.dataset.paneId))");
  const pointer = (type, [x, y]) => page.send('Input.dispatchMouseEvent', { type, x, y,
    button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  await loadHost('terminal', 'en', 1024, 600);
  await mount();
  const [, secondLink] = await page.eval("bridge.filter(({ cmd }) => cmd === 'connect').map(({ id }) => id)");
  assert.equal(await page.eval("$('group-toggle').getAttribute('aria-expanded')"), 'true');
  assert.equal(await page.eval("$('group-sidebar-list').firstElementChild.querySelector('[data-group-terminal=\"1\"]')?.dataset.groupTerminal"), '1');
  assert.equal(await page.eval("!!document.querySelector('#group-sidebar-list [data-group=other]')"), false);
  assert.equal(await expanded(), 'false');
  assert.equal(await groupRowAvailable(), false);
  assert.equal(await page.eval(`document.querySelector(${lit(header + ' .terminal-group-count')}).textContent`), '0/1');
  await toggleGroup();
  assert.equal(await expanded(), 'true');
  const progress = sidebarRow(2) + ' .sidebar-badge';
  assert.equal(await page.eval(`document.querySelector(${lit(progress)}).dataset.tone`), 'accent');
  const menu = '#group-sidebar-list .group-sidebar-row [role=menu]:popover-open';
  const tick = (title) => page.eval(`setTerminalStatus(${lit([rows[0], { ...rows[1], title }])}, false, 'epoch', ${lit(groups)})`);
  await page.eval(`window.sidebarButton = document.querySelector(${lit(sidebarRow(2))});
    sidebarButton.closest('.group-sidebar-row').querySelector('.terminal-actions .dropdown > button').click();
    window.sidebarMenu = document.querySelector(${lit(menu)});`);
  await tick('Build updated');
  assert.equal(await page.eval(`!!sidebarMenu && sidebarMenu === document.querySelector(${lit(menu)})`), true);
  assert.equal(await compactMenu(menu), true);
  await page.eval("sidebarButton.closest('.group-sidebar-row').querySelector('.terminal-actions .dropdown > button').click()");
  await page.until(`document.querySelector(${lit(sidebarRow(2) + ' .terminal-row-label')})?.textContent === 'Build updated'`, 'sidebar redraw after menu closes');
  // Let this fixture keep focus on the button under the host's text-field focus policy.
  await page.eval(`window.sidebarButton = document.querySelector(${lit(sidebarRow(2))});
    sidebarButton.setAttribute('data-typing-target', ''); sidebarButton.focus()`);
  await tick('Build again');
  assert.equal(await page.eval('sidebarButton === document.activeElement && sidebarButton.isConnected'), true);
  await page.eval('sidebarButton.blur()');
  await page.until(`document.querySelector(${lit(sidebarRow(2) + ' .terminal-row-label')})?.textContent === 'Build again'`, 'sidebar redraw after focus leaves');
  const pointMenu = '#group-sidebar-list .point-menu:popover-open';
  await page.eval(`document.querySelector(${lit(sidebarRow(2))}).dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 90 }));`);
  await page.eval(`document.querySelector(${lit(pointMenu + ' .submenu-trigger')}).click()`);
  assert.equal(await compactMenu('.menu-scroll.submenu:popover-open'), true);
  assert.ok(await page.eval(`(() => {
    const trigger = document.querySelector(${lit(pointMenu + ' .submenu-trigger')});
    const first = document.querySelector('.menu-scroll.submenu:popover-open .menu-item');
    const middle = (el) => { const { top, height } = el.getBoundingClientRect(); return top + height / 2; };
    return [trigger.querySelector('span'), trigger.querySelector('svg'), first].every(el => Math.abs(middle(el) - middle(trigger)) <= 1);
  })()`), 'the submenu label, chevron and first item align with the trigger');
  await page.clickText('.menu-scroll.submenu:popover-open button', HOST_TEXTS.en['terminal.groupCreateMenu'], { exact: true });
  const draft = '.group-sidebar-name input';
  assert.equal(await page.eval("$('group-name-dialog').matches(':modal') && document.activeElement === $('group-name-field')"), true);
  await page.eval(`(() => {
    const field = $('group-name-field');
    field.value = ' Nightly ';
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await click(page, await centre(page, '#group-name-confirm'));
  const { id: groupRequestId, request } = await page.eval("bridge.findLast((message) => message.cmd === 'control')");
  assert.deepEqual(request, { t: 'terminal-group', seq: groupRequestId, op: { kind: 'create', name: 'Nightly', color: 'blue', terminal: 2 } });
  await page.eval(`terminalControlReply(${lit(groupRequestId)}, ${lit(lit({ t: 'terminal-group-result', seq: groupRequestId, ok: true }))})`);
  const custom = { id: 'custom:nightly', name: 'Nightly', kind: 'custom', color: 'blue' };
  const customHeader = '[data-group="custom:nightly"] .group-sidebar-header';
  const customStatus = (name) => page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit([{ ...custom, name }, ...groups])})`);
  await customStatus(custom.name);
  await page.eval(`document.querySelector(${lit(sidebarRow(2))}).dispatchEvent(new MouseEvent('contextmenu',
    { bubbles: true, cancelable: true, clientX: 50, clientY: 90 }));
    document.querySelector(${lit(pointMenu + ' .submenu-trigger')}).click();`);
  assert.equal(await page.eval(`(() => {
    const item = [...document.querySelectorAll('.menu-scroll.submenu:popover-open .menu-item')]
      .find(el => el.textContent.trim() === 'Nightly');
    return !!item && !item.querySelector('.terminal-group-mark');
  })()`), true);
  await page.eval(`document.querySelector(${lit(customHeader)}).dispatchEvent(new MouseEvent('contextmenu',
    { bubbles: true, cancelable: true, clientX: 45, clientY: 95 }));`);
  assert.equal(await compactMenu(customHeader + ' .menu:popover-open'), true);
  // The group's ⋯ opens the same menu as a right-click on the group.
  const groupMenuItems = () => page.eval(`[...document.querySelectorAll(${lit(customHeader + ' .menu:popover-open > .menu-item, ' + customHeader + ' .menu:popover-open > div > .menu-item')})]
    .map((item) => item.textContent.trim())`);
  const fromRightClick = await groupMenuItems();
  await page.eval('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await click(page, await centre(page, customHeader + ' .group-sidebar-heading-actions .dropdown > button'));
  assert.equal(await page.eval(`document.querySelector(${lit(customHeader + ' .group-sidebar-heading-actions .dropdown > button')}).getAttribute('aria-expanded')`), 'true');
  assert.deepEqual(await groupMenuItems(), fromRightClick);
  assert.ok(fromRightClick.includes(HOST_TEXTS.en['terminal.groupRenameMenu']));
  await page.clickText(customHeader + ' [role=menuitem]', HOST_TEXTS.en['terminal.groupRenameMenu'], { exact: true });
  const heading = await centre(page, '#panes .pane-label .pane-number');
  const dragPoint = [heading[0] + 20, heading[1] + 20];
  await pointer('mousePressed', heading);
  await pointer('mouseMoved', dragPoint);
  assert.equal(await page.eval("$('pane-drag-item').hidden"), false);
  const escapeEdit = `document.querySelector(${lit(draft)}).dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`;
  await page.eval(escapeEdit);
  assert.equal(await page.eval(`$('pane-drag-item').hidden && !!document.querySelector(${lit(draft)})`), true,
    'Escape cancels the drag first when group renaming is active');
  await pointer('mouseReleased', dragPoint);
  await page.eval(`(() => {
    const field = document.querySelector(${lit(draft)});
    field.value = 'Discarded draft';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  })()`);
  await toggleGroup();
  assert.equal(await page.eval(`!!document.querySelector(${lit(draft)})`), false);
  await customStatus('Updated Nightly');
  await page.until(`document.querySelector(${lit(customHeader + ' bdi')})?.textContent === 'Updated Nightly'`, 'sidebar redraw after cancelling rename');
  assert.equal(await page.eval("bridge.findLast((message) => message.cmd === 'control').id"), groupRequestId);
  await toggleGroup();
  await page.until(`!document.querySelector(${lit(sidebarRow(2))}).closest('.group-sidebar-body').getAnimations().length`, 'group unfolded before row click');
  await click(page, await centre(page, sidebarRow(2)));
  assert.deepEqual(await visible(), [2]);
  assert.equal(await page.eval("document.querySelector('.pane.focused .pane-group').textContent"), 'app');
  const seen = () => page.eval(`document.querySelector(${lit(progress)}).dataset.tone`);
  assert.equal(await seen(), 'accent');
  await page.eval(`terminalConnected(${lit(secondLink)})`);
  for (const frame of [{ t: 'bound', id: 2 }, { t: 'attach-ready', id: 2 }, { t: 'opened', id: 2, replay: 5 }]) {
    await page.eval(`terminalMessage(${lit(secondLink)}, false, ${lit(lit(frame))})`);
  }
  assert.equal(await seen(), 'accent');
  const saves = () => page.eval("bridge.filter(({ cmd }) => cmd === 'save').length");
  const beforeReplay = await saves();
  await page.eval(`terminalMessage(${lit(secondLink)}, true, btoa('Build'))`);
  await page.until(`document.querySelector(${lit(progress)})?.dataset.tone === ''`, 'unseen output clears after replay');
  assert.deepEqual(await page.eval(`(() => {
    const header = document.querySelector('.pane.focused .pane-label');
    // Codex's one-colour mark takes the pane's light ink on its dark screen.
    const mark = getComputedStyle(header.querySelector('.sidebar-app-icon > .sidebar-app-mark'));
    const sample = document.createElement('i');
    sample.style.color = 'var(--dark-ink)';
    header.append(sample);
    const ink = getComputedStyle(sample).color;
    sample.remove();
    return [mark.maskImage.includes('/terminal-icons/codex.svg'), mark.backgroundColor === ink,
      header.querySelector('.sidebar-app-icon .sidebar-badge').dataset.tone];
  })()`), [true, true, '']);
  await page.eval(`setTerminalStatus(${lit([rows[0], { ...rows[1], last_output: 6 }])}, false, 'epoch', ${lit(groups)})`);
  assert.equal(await seen(), '');
  assert.equal(await saves(), beforeReplay);
  await toggleGroup();
  assert.equal(await expanded(), 'false');
  assert.equal(await page.eval(`document.querySelector(${lit(header)}).getAttribute('aria-current')`), 'true');
  assert.equal(await groupRowAvailable(), false);
  assert.deepEqual(await visible(), [2]);
  assert.deepEqual(await page.eval("bridge.findLast((message) => message.cmd === 'save').state.prefs.expandedGroups"), []);
  await toggleGroup();
  const target = await page.eval(`(() => {
    const rect = document.querySelector('#panes [data-pane-id="2"]').getBoundingClientRect();
    return [rect.left + 15, rect.top + rect.height / 2];
  })()`);
  await pointer('mousePressed', await centre(page, sidebarRow(1)));
  assert.equal(await page.eval("$('pane-drag-item').hidden"), true);
  await pointer('mouseMoved', target);
  assert.equal(await page.eval("$('pane-drop-preview').hidden"), false);
  const dragItem = () => page.eval(`(() => {
    const item = $('pane-drag-item');
    const { left, top, width, height } = item.getBoundingClientRect();
    return { left, top, width, height, name: item.querySelector('.terminal-row-label')?.textContent,
      pointer: getComputedStyle(item).pointerEvents, hidden: item.hidden,
      floatingShadow: getComputedStyle(item).boxShadow.includes('0px 2px 10px 0px') };
  })()`);
  const firstItem = await dragItem();
  assert.deepEqual([firstItem.name, firstItem.pointer, firstItem.hidden, firstItem.floatingShadow], ['Shell', 'none', false, true]);
  assert.equal(firstItem.top, target[1] + 20);
  await pointer('mouseMoved', [target[0] + 10, target[1] + 12]);
  const followingItem = await dragItem();
  assert.deepEqual([followingItem.left - firstItem.left, followingItem.top - firstItem.top], [10, 12]);
  const viewport = await page.eval('[innerWidth, innerHeight]');
  await pointer('mouseMoved', viewport.map(edge => edge - 2));
  const edgeItem = await dragItem();
  assert.ok(edgeItem.left + edgeItem.width <= viewport[0] && edgeItem.top + edgeItem.height < viewport[1]);
  await pointer('mouseReleased', target);
  assert.equal(await page.eval("$('pane-drag-item').hidden"), true);
  assert.deepEqual(await visible(), [1, 2]);
  await click(page, await centre(page, '#group-toggle'));
  const saved = await page.eval("bridge.findLast((message) => message.cmd === 'save').state");
  assert.equal(saved.prefs.groupsExpanded, false);
  assert.deepEqual(saved.prefs.expandedGroups, ['ws:app']);
  assert.equal(saved.lastShown[2], 6);
  await loadHost('terminal', 'zh-Hant', 1024, 600);
  await mount(saved);
  assert.equal(await page.eval("$('group-toggle').getAttribute('aria-expanded')"), 'false');
  await page.eval("$('group-toggle').click()");
  assert.equal(await expanded(), 'true');
  assert.equal(await page.eval(`!!document.querySelector(${lit(sidebarRow(2))})`), true);
  await page.eval(`setTerminalStatus(${lit([rows[0]])}, false, 'epoch', ${lit(groups)})`);
  assert.deepEqual(await page.eval("bridge.findLast((message) => message.cmd === 'save').state.lastShown"), {});
  await loadHost('terminal', 'zh-Hans', 800, 600);
  await mount();
  assert.equal(await page.eval("$('group-toggle').getAttribute('aria-expanded')"), 'false');
  assert.equal(await page.eval("$('group-toggle').getAttribute('aria-label')"), HOST_TEXTS['zh-Hans']['terminal.expand_groups']);
  assert.equal(await page.eval("document.querySelectorAll('.group-sidebar-chip .sidebar-app-icon').length"), 2);
  assert.deepEqual(page.errors, []);
});

test('the host terminal thumb appears only with scrollback and keeps xterm scrolling', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const rows = [{ id: 1, here: true, attached: true }];
  const layout = { selected: '1', waiting: [], tabs: [{ id: '1', focus: '1', tree: '1' }] };
  await loadShell({ width: 800, height: 600, shell: { saved: { version: 1, epoch: 'epoch', layout } }, rows });
  const link = await page.eval("bridge.find((message) => message.cmd === 'connect').id");
  await page.eval(`terminalConnected(${lit(link)})`);
  for (const frame of [{ t: 'bound', id: 1 }, { t: 'attach-ready', id: 1 }, { t: 'opened', id: 1, replay: 0 }]) {
    await page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify(frame))})`);
  }
  const write = (data) => page.eval(`terminalMessage(${lit(link)}, true, btoa(${lit(data)}))`);
  const bar = '.pane .xterm-scrollable-element > .scrollbar.vertical';
  const thumb = bar + ' > .slider';
  const visible = `document.querySelector(${lit(bar)}).classList.contains('visible')`;
  const [x, y] = await hover(page, '.pane .xterm-screen');
  assert.equal(await page.eval(visible), false);
  await write(Array.from({ length: 100 }, (_, i) => `History ${i + 1}\r\n`).join(''));
  await page.until(visible, 'scrollback reveals the xterm thumb');
  const style = await page.eval(`(() => {
    const css = getComputedStyle(document.querySelector(${lit(thumb)}));
    return [parseFloat(css.width) - parseFloat(css.borderLeftWidth) - parseFloat(css.borderRightWidth),
      css.borderTopLeftRadius, css.backgroundClip];
  })()`);
  assert.deepEqual(style, [6, '6px', 'padding-box']);
  const offset = await page.eval(`document.querySelector(${lit(thumb)}).offsetTop`);
  const [thumbX, thumbY] = await hover(page, thumb);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector(${lit(thumb)})).backgroundClip`), 'padding-box');
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: thumbX, y: thumbY });
  assert.equal(await page.eval(`getComputedStyle(document.querySelector(${lit(thumb)})).backgroundClip`), 'padding-box');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 1, x: thumbX, y: thumbY - 70 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: thumbX, y: thumbY - 70 });
  await page.until(`document.querySelector(${lit(thumb)}).offsetTop < ${offset}`, 'the thumb remains draggable');
  await write(enterAlt + 'TUI\r\n'.repeat(100));
  await page.until(`!(${visible})`, 'the alternate screen has no emulator scrollback');
  await write(leaveAlt);
  await page.until(visible, 'leaving the alternate screen restores normal history');
  assert.deepEqual(page.errors, []);
});

test('the host uses grouped shortcuts and keeps the split layout when zooming a pane', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const groups = [{ id: 'custom:work', name: 'Work', kind: 'custom', color: 'teal' },
    { id: 'custom:empty', name: 'Empty', kind: 'custom' }, otherGroup];
  const rows = Array.from({ length: 18 }, (_, i) => ({ id: i + 1, here: true, group: groups[0].id,
    ...(i === 0 ? { program: 'codex', custom_name: 'Build' } : {}),
    ...(i === 1 ? { program: 'claude-code' } : {}) }));
  const tree = { direction: 'right', ratio: .5, first: '1', second: '2' };
  const layout = { tabs: [{ id: '1', focus: '1', tree }, { id: '3', focus: '3', tree: '3' }], selected: '1', waiting: [] };
  const saved = { version: 1, epoch: 'epoch', prefs: { groupsExpanded: true, expandedGroups: [groups[0].id] }, layout };
  const keys = (code, modifiers) => page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', ${lit({
    code, ...modifiers, bubbles: true, cancelable: true,
  })}));`);
  const rendered = () => page.eval("[...document.querySelectorAll('#panes [data-pane-id]')].map(el => Number(el.dataset.paneId))");
  const focusedId = () => page.eval("Number(document.querySelector('#panes .pane.focused')?.dataset.paneId)");
  const visibleIconAtBottomEdge = async () => {
    const clip = await page.eval(`(() => {
      const list = $('group-sidebar-scroll');
      const bottom = list.getBoundingClientRect().bottom;
      for (const icon of list.querySelectorAll('.sidebar-app-icon > svg')) {
        const { left, top, width, height } = icon.getBoundingClientRect();
        const y = Math.floor(top + height / 2);
        if (y > bottom - 75 && y < bottom - 3) return { x: Math.floor(left + width * .15), y, width: 1, height: 1, scale: 1 };
      }
    })()`);
    assert.ok(clip, 'a visible terminal icon intersects the bottom scroll hint');
    assert.equal(await screenshotPixel(page, clip), 'rgb(33, 39, 46)', 'the scroll hint leaves the terminal icon visible');
  };

  for (const isMac of [false, true]) {
    await loadShell({ width: 1060, height: 480, shell: { mac: isMac, saved, minWidth: 640 }, rows, groups });
    const scrollEdge = "$('group-sidebar-scroll').parentElement";
    const depth = () => page.eval(`(() => {
      const edge = getComputedStyle(${scrollEdge}, '::after');
      return [edge.height, edge.pointerEvents, edge.opacity];
    })()`);
    await page.until(`${scrollEdge}.hasAttribute('data-below')`, 'bottom edge of the expanded list');
    assert.deepEqual(await depth(), ['80px', 'none', '1']);
    await visibleIconAtBottomEdge();
    assert.equal(await page.eval("$('group-sidebar-list').querySelectorAll('section').length"), 2);
    const zoom = isMac ? { metaKey: true, shiftKey: true } : { altKey: true, shiftKey: true };
    const direct = isMac ? { altKey: true, metaKey: true } : { altKey: true };
    await keys('ArrowRight', direct);
    assert.equal(await focusedId(), 2);
    await keys('ArrowRight', isMac ? { ctrlKey: true, metaKey: true } : { altKey: true, shiftKey: true });
    assert.equal(await page.eval("bridge.findLast(m => m.cmd === 'save').state.layout.tabs[0].tree.ratio"), .55);
    await keys(isMac ? 'Enter' : 'KeyZ', zoom);
    assert.deepEqual(await rendered(), [2]);
    assert.deepEqual(await page.eval(`(() => {
      document.querySelector('.pane.focused [data-pane-action=zoom_pane]').click();
      const view = $('panes').firstElementChild;
      return [view.getAnimations().length, ...Array.from(view.children, (child) =>
        child.getAnimations().map((animation) => animation.effect.getKeyframes()[0].opacity))];
    })()`), [0, ['0'], ['0'], []], 'restore fades the returning pane and divider without clipping the pane being read');
    assert.deepEqual(await rendered(), [1, 2]);
    const zoomButton = '.pane.focused [data-pane-action=zoom_pane]';
    assert.equal(await page.eval(`(() => {
      document.querySelector(${lit(zoomButton)}).click();
      return $('panes').firstElementChild.getAnimations().some(animation =>
        animation.effect.getKeyframes().some(frame => frame.clipPath));
    })()`), true);
    assert.deepEqual(await rendered(), [2]);
    assert.equal(await page.eval(`document.querySelector(${lit(zoomButton)}).ariaLabel`), 'Restore split layout');
    const dock = '#terminal-zoom-dock';
    const [gripX, gripY] = await centre(page, dock + ' .terminal-zoom-grip');
    const dockOffset = () => page.eval(`document.querySelector(${lit(dock)}).offsetLeft`);
    const beforeDrag = await dockOffset();
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', x: gripX, y: gripY, clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: gripX - 50, y: gripY - 30 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', x: gripX - 50, y: gripY - 30, clickCount: 1 });
    assert.equal(await dockOffset(), beforeDrag - 50);
    await click(page, await centre(page, dock + ' .terminal-zoom-peek'));
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#tab-preview:popover-open [data-group-terminal]')]
      .map((button) => Number(button.dataset.groupTerminal))`), [1]);
    await click(page, await centre(page, '#tab-preview [data-group-terminal="1"]'));
    assert.deepEqual(await rendered(), [1, 2]);
    assert.equal(await focusedId(), 1);
    assert.equal(await page.eval(`document.querySelector(${lit(dock)}).hidden`), true);
    const shown = () => page.until(`!$('panes').firstElementChild.getAnimations({ subtree: true }).some(animation =>
      animation.effect.target.matches('.pane, .gap') && animation.effect.getKeyframes().some(frame => 'opacity' in frame))`,
    'restored panes are in view');
    await shown();
    await click(page, await centre(page, zoomButton));
    await click(page, await centre(page, dock + ' [aria-label="Restore split layout"]'));
    assert.deepEqual(await rendered(), [1, 2]);
    await shown();
    await click(page, await centre(page, zoomButton));
    await click(page, await centre(page, '#group-sidebar [data-group-terminal="2"]'));
    assert.deepEqual(await rendered(), [1, 2]);
    assert.equal(await focusedId(), 2);
    await shown();
    await click(page, await centre(page, zoomButton));
    await keys('Digit2', isMac ? { metaKey: true } : { ctrlKey: true, shiftKey: true });
    assert.deepEqual(await rendered(), [3]);
    assert.deepEqual(await page.eval(`(() => {
      document.querySelector('#tabs [data-tab-id="1"]').click();
      const surface = getComputedStyle($('pane-area'), '::before');
      const guide = getComputedStyle(document.querySelector('#panes .gap'), '::after');
      return [surface.animationName, surface.backgroundImage === guide.backgroundImage, surface.pointerEvents];
    })()`), ['pane-switch-light', true, 'none']);
    assert.deepEqual(await rendered(), [1, 2]);
    await keys('Digit2', isMac ? { metaKey: true } : { ctrlKey: true, shiftKey: true });
    await keys('KeyB', isMac ? { metaKey: true } : { ctrlKey: true, shiftKey: true });
    await page.until(`$('group-sidebar').offsetWidth === ${COMPACT_RAIL}`, 'collapsed sidebar at rest');
    assert.equal(await page.eval("$('group-sidebar-list').querySelectorAll('section').length"), 1);
    assert.equal(await page.eval("document.querySelectorAll('#group-sidebar .sidebar-app-icon > :is(img, .sidebar-app-mark)').length"), 2);
    assert.equal(await page.eval(`(() => {
      const chip = document.querySelector('#group-sidebar .group-sidebar-chip');
      const tab = document.querySelector('#tabs .tab-icons');
      const width = (parent, selector) => parent.querySelector(selector).getBoundingClientRect().width;
      const art = ':is(img, .sidebar-app-mark)';
      return width(chip, '.sidebar-app-icon > ' + art) === width(tab, '.tab-icon-tile > ' + art) &&
        width(chip, '.sidebar-badge') === width(tab, '.sidebar-badge') &&
        chip.getBoundingClientRect().width > width(chip, '.sidebar-app-icon > ' + art);
    })()`), true, 'the compact rail matches the tab artwork and badge with a larger hit target');
    await page.until(`${scrollEdge}.hasAttribute('data-below')`, 'bottom edge of the compact list');
    assert.deepEqual(await depth(), ['80px', 'none', '1']);
    const footer = await page.eval("document.querySelector('.group-sidebar-footer').getBoundingClientRect().top");
    await page.eval("$('group-sidebar-scroll').scrollTop = $('group-sidebar-scroll').scrollHeight");
    await page.until(`!${scrollEdge}.hasAttribute('data-below') && ${scrollEdge}.hasAttribute('data-above')`, 'end of the compact list');
    assert.equal(await page.eval("document.querySelector('.group-sidebar-footer').getBoundingClientRect().top"), footer);
    assert.equal(await page.eval("getComputedStyle($('group-sidebar-scroll')).scrollbarWidth"), 'none');
    await page.eval("$('group-sidebar-scroll').scrollTop = 0");
    await page.until(`${scrollEdge}.hasAttribute('data-below') && !${scrollEdge}.hasAttribute('data-above')`, 'return to the top of the compact list');
    await visibleIconAtBottomEdge();
    await keys('Equal', isMac ? { metaKey: true } : { ctrlKey: true });
    assert.equal(await page.eval("bridge.findLast(m => m.cmd === 'save').state.prefs.size"), 13);
    assert.deepEqual(page.errors, []);
  }
});

test('the host sidebar cycles group and status views and keeps the compact controls usable', async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const groups = [otherGroup, { id: 'ws:site', name: 'site', kind: 'workspace', directory: 'C:/Work/site' }];
  const last = Math.floor(Date.now() / 1000) - (2 * 60 + 15) * 60;
  const rows = ['working', 'idle', 'done', 'waiting', 'working'].map((state, i) => ({
    id: i + 1, here: true, attached: true, group: i === 4 ? 'other' : groups[1].id, program: 'codex',
    title: 'Review ' + (i + 1), last_output: last,
    ...(i === 4 ? {} : { cwd: 'C:/Work/site', shell: 'Git Bash' }),
    status: { plugin: 'Codex', state },
    ...(i === 3 ? { notice: { text: 'Approve build' } } : {}),
  }));
  const mount = (width, prefs = {}, appearance = 'system') => loadShell({ width, height: 530,
    shell: { saved: { version: 1, prefs }, minWidth: 640, appearance }, rows, groups });
  await mount(1200, { expandedGroups: [groups[1].id] }, 'dark');
  // P11 checks where New group sits in the footer.
  assert.deepEqual(await page.eval(`(() => {
    const a = $('group-view-mode').getBoundingClientRect(), b = $('group-toggle').getBoundingClientRect();
    const bar = $('group-sidebar').getBoundingClientRect();
    const firstSection = $('group-sidebar-list').firstElementChild.getBoundingClientRect();
    const brand = $('brand'), brandIcon = brand.querySelector('svg').getBoundingClientRect();
    return [a.right <= b.left && a.top === b.top, $('group-create').childElementCount,
      firstSection.top - bar.top, Math.round(bar.bottom - b.bottom), getComputedStyle(brand).fontSize, brandIcon.width];
  })()`), [true, 1, 4, 5, '18px', 22], 'the buttons end where the terminal cards do');
  assert.deepEqual(await page.eval(`(() => {
    const button = $('group-create');
    const before = button.getBoundingClientRect().top;
    button.click();
    const input = $('group-name-field');
    const paste = new KeyboardEvent('keydown', { code: 'KeyV', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
    input.dispatchEvent(paste);
    input.value = '   ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return [button === $('group-toggle').parentElement.firstElementChild, button.getBoundingClientRect().top === before,
      $('group-name-dialog').matches(':modal'), document.activeElement === input, !paste.defaultPrevented,
      $('group-name-cancel').textContent, $('group-name-confirm').textContent, $('group-name-confirm').disabled];
  })()`), [true, true, true, true, true, 'Cancel', 'Confirm', true]);
  await click(page, await centre(page, '#group-name-cancel'));
  assert.equal(await page.eval("$('group-name-dialog').open"), false);
  assert.equal(await page.eval("bridge.some(m => m.cmd === 'control' && m.request.t === 'terminal-group')"), false);
  const paletteAndLayout = await page.eval(`(() => {
    const tab = getComputedStyle(document.querySelector('#tabs [aria-selected="true"]'));
    const pane = getComputedStyle(document.querySelector('.pane'));
    const paneHeading = getComputedStyle(document.querySelector('.pane-label'));
    const paneTitle = getComputedStyle(document.querySelector('.pane-label .pane-title'));
    const area = getComputedStyle($('pane-area'));
    const group = document.querySelector('[data-group="ws:site"]');
    const row = group.querySelector('.group-sidebar-row');
    const rowStyle = getComputedStyle(row);
    const groupHeading = getComputedStyle(group.querySelector('.group-sidebar-heading'));
    const bounds = (selector) => row.querySelector(selector).getBoundingClientRect();
    const title = bounds('.terminal-row-heading'), menu = bounds('.terminal-actions');
    const menuGlyph = bounds('.terminal-actions svg');
    const glyphs = (node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect();
    };
    const [, second, third] = group.querySelectorAll('.group-sidebar-row');
    return {
      headingType: [groupHeading.fontSize, groupHeading.fontWeight, groupHeading.color],
      itemShadow: rowStyle.boxShadow, paneShadow: pane.boxShadow,
      paneFill: pane.backgroundColor, paneHeadingFill: paneHeading.backgroundColor, paneHeadingLine: paneHeading.borderBottomWidth,
      paneTypography: [paneHeading.fontSize, paneTitle.fontWeight, getComputedStyle(document.querySelector('.pane-identity')).translate],
      paneIcon: document.querySelector('.pane-label .sidebar-app-icon').getBoundingClientRect().width,
      radii: [tab.borderTopLeftRadius, area.borderBottomLeftRadius, groupHeading.borderTopLeftRadius,
        pane.borderTopLeftRadius, rowStyle.borderTopLeftRadius],
      menuInFirstLine: Math.abs((title.top + title.bottom) / 2 - (menu.top + menu.bottom) / 2) <= 1,
      menuGlyphSize: menuGlyph.width,
      detailInset: bounds('.terminal-row-title').left - bounds('.terminal-row-detail').left,
      rightInsets: [title.right, menu.right, bounds('.terminal-row-time').right]
        .map(right => bounds('.terminal-row-detail > .tag').right - right),
      selectionMarker: getComputedStyle(row, '::before').content,
      textSpacing: [
        glyphs(row.querySelector('.terminal-row-label')).top - glyphs(group.querySelector('.group-sidebar-name bdi')).bottom,
        glyphs(third.querySelector('.terminal-row-label')).top - glyphs(second.querySelector('.terminal-row-title')).bottom,
      ],
      status: row.querySelector('.terminal-row-status-text').textContent,
      title: row.querySelector('.terminal-row-label').textContent,
      detail: row.querySelector('.terminal-row-title').textContent,
      statusInset: getComputedStyle(row.querySelector('.terminal-row-status')).insetBlockStart,
      sizes: ['.terminal-row-label', '.terminal-row-number', '.terminal-row-status-text', '.terminal-row-time',
        '.terminal-row-title', '.terminal-row-detail > .tag'].map(selector => getComputedStyle(row.querySelector(selector)).fontSize),
    };
  })()`);
  // The appearance test checks the shared fills and borders in both themes.
  const transparent = 'rgba(0, 0, 0, 0)';
  assert.notEqual(paletteAndLayout.itemShadow, 'none');
  assert.ok(paletteAndLayout.paneShadow.startsWith(paletteAndLayout.itemShadow));
  assert.equal(paletteAndLayout.paneHeadingFill, paletteAndLayout.paneFill);
  assert.equal(paletteAndLayout.paneHeadingLine, '0px');
  assert.deepEqual(paletteAndLayout.paneTypography, ['12px', '500', '0px 1px']);
  assert.equal(paletteAndLayout.paneIcon, parseFloat(paletteAndLayout.paneTypography[0]) + 2);
  assert.equal(paletteAndLayout.radii[0], '10px');
  assert.equal(new Set(paletteAndLayout.radii).size, 1);
  assert.equal(paletteAndLayout.menuInFirstLine, true);
  assert.equal(paletteAndLayout.menuGlyphSize, 14);
  assert.equal(paletteAndLayout.detailInset, -2);
  assert.deepEqual(paletteAndLayout.rightInsets, [2, 2, 2]);
  assert.equal(paletteAndLayout.selectionMarker, 'none');
  // Cards in a group sit 6 px apart, which puts their text 9 px further apart than the group name and its first card.
  assert.ok(Math.abs(paletteAndLayout.textSpacing[1] - paletteAndLayout.textSpacing[0] - 9) <= 1, JSON.stringify(paletteAndLayout.textSpacing));
  assert.equal(paletteAndLayout.status, 'Working');
  assert.equal(paletteAndLayout.title, 'Review 1');
  assert.equal(paletteAndLayout.detail, 'C:/Work/site');
  assert.equal(paletteAndLayout.statusInset, '-1px');
  assert.deepEqual(paletteAndLayout.sizes, ['12px', '10px', '11px', '11px', '11px', '10px']);
  await page.eval("$('group-view-mode').click()");
  const persisted = await page.eval("bridge.findLast(m => m.cmd === 'save').state.prefs.groupSidebarMode");
  assert.equal(persisted, 'status');
  assert.deepEqual(await page.eval("[$('sidebar-mode-label-value').textContent, $('group-create').hidden]"), ['By status', true]);
  assert.deepEqual(await page.eval(`[...$('group-sidebar-list').querySelectorAll('[data-status]')].map(section =>
    [section.querySelector('h3').textContent, [...section.querySelectorAll('[data-group-terminal]')].map(row => Number(row.dataset.groupTerminal))])`),
  [['Working', [1, 5]], ['Waiting', [4]], ['Done', [3]], ['Idle', [2]]]);
  assert.deepEqual(await page.eval(`(() => {
    const style = getComputedStyle($('group-sidebar-list').querySelector('.group-sidebar-heading'));
    return [style.fontSize, style.fontWeight, style.color];
  })()`), paletteAndLayout.headingType);
  assert.deepEqual(await page.eval(`(() => {
    const working = $('group-sidebar-list').querySelector('[data-status="working"] [data-group-terminal]');
    const waiting = $('group-sidebar-list').querySelector('[data-status="waiting"] [data-group-terminal]');
    const noDetail = $('group-sidebar-list').querySelector('[data-group-terminal="5"]');
    return [working.querySelector('.terminal-row-label').textContent, working.querySelector('.terminal-row-status-text').textContent,
      working.querySelector('.terminal-row-time').textContent, working.querySelector('.terminal-row-title').textContent,
      waiting.querySelector('.terminal-row-title').textContent,
      waiting.querySelector('.terminal-row-detail > .tag').textContent,
      getComputedStyle(waiting.closest('.group-sidebar-row')).backgroundColor,
      waiting.closest('[data-group]') === null,
      ['.terminal-row-label', '.terminal-row-number', '.terminal-row-status-text', '.terminal-row-time',
        '.terminal-row-title', '.terminal-row-detail > .tag'].map(selector => getComputedStyle(working.querySelector(selector)).fontSize),
      noDetail.querySelector('.terminal-row-detail').textContent,
      [...$('group-sidebar-list').querySelectorAll('.group-sidebar-row')].every(row => row.offsetHeight === working.closest('.group-sidebar-row').offsetHeight)];
  })()`), [paletteAndLayout.title, 'site', '2h 15m', paletteAndLayout.detail, 'Approve build', 'Git Bash', transparent, true,
    paletteAndLayout.sizes, '', true]);
  const workingHeading = "document.querySelector('[data-status=\"working\"] .group-sidebar-heading')";
  const waitingHeading = "document.querySelector('[data-status=\"waiting\"] .group-sidebar-heading')";
  assert.equal(await page.eval(`${waitingHeading}.getBoundingClientRect().top - ${workingHeading}.parentElement.getBoundingClientRect().bottom`), 4);
  const headingGeometry = (expression) => page.eval(`(() => {
    const heading = ${expression};
    const name = heading.querySelector('.group-sidebar-name').getBoundingClientRect();
    const { left, right, height } = heading.getBoundingClientRect();
    return [left, right, name.left, name.top, height];
  })()`);
  const workingOpen = await headingGeometry(workingHeading);
  await page.eval(`${workingHeading}.querySelector('button').click()`);
  assert.equal(await page.eval(`${workingHeading}.nextElementSibling.inert`), true);
  const foldedPrefs = await page.eval("bridge.findLast(m => m.cmd === 'save').state.prefs");
  assert.deepEqual(foldedPrefs.collapsedStatuses, ['working']);
  assert.deepEqual(foldedPrefs.expandedGroups, [groups[1].id]);
  assert.deepEqual(await headingGeometry(workingHeading), workingOpen);
  assert.equal(await page.eval(`${workingHeading}.querySelector('.group-sidebar-heading-actions')`), null);
  await mount(1200, foldedPrefs, 'dark');
  assert.equal(await page.eval(`${workingHeading}.nextElementSibling.inert`), true);
  await page.until(`${workingHeading}.nextElementSibling.getBoundingClientRect().height === 0`, 'folded status headers settle');
  const waitingOpen = await headingGeometry(waitingHeading);
  await page.eval(`${waitingHeading}.querySelector('button').click()`);
  assert.equal(await page.eval(`${waitingHeading}.getBoundingClientRect().top - ${workingHeading}.getBoundingClientRect().bottom`), 4);
  assert.deepEqual(await headingGeometry(waitingHeading), waitingOpen, 'the previous folded card does not displace the next heading');
  await page.eval(`${waitingHeading}.querySelector('button').click()`);
  await page.eval(`${workingHeading}.querySelector('button').click()`);
  assert.equal(await page.eval(`(() => {
    const row = $('group-sidebar-list').querySelector('[data-status="working"] .group-sidebar-row');
    row.querySelector('.dropdown > button').click();
    row.querySelector('.submenu-trigger').click();
    row.querySelector('.submenu:popover-open button').click();
    return $('group-name-dialog').matches(':modal') && document.activeElement === $('group-name-field');
  })()`), true, 'moving a terminal to a new group opens a visible editor in status mode');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.until("!$('group-name-dialog').open", 'escape closes the dialog');
  const fades = await page.eval(`(() => {
    $('group-toggle').click();
    return ['group-view-mode', 'group-toggle'].map(id =>
      $(id).getAnimations().some(motion => motion.effect.getKeyframes().some(frame => Number(frame.opacity) < 1)));
  })()`);
  assert.deepEqual(fades, [true, true]);
  await page.until(`$('group-sidebar').offsetWidth === ${COMPACT_RAIL} && !$('group-sidebar').getAnimations().length`, 'compact status sidebar');
  assert.deepEqual(await page.eval(`(() => {
    const working = document.querySelector('[data-status="working"]');
    const a = $('group-view-mode').getBoundingClientRect(), b = $('group-toggle').getBoundingClientRect();
    const bar = $('group-sidebar').getBoundingClientRect(), chip = working.querySelector('.group-sidebar-chip').getBoundingClientRect();
    return [working.querySelector('h3').getClientRects().length,
      $('group-create').hidden, a.bottom <= b.top, chip.top - bar.top, Math.round(bar.bottom - b.bottom)];
  })()`), [0, true, true, 4, 5]);
  const dividers = () => page.eval(`(() => {
    const sections = [...$('group-sidebar-list').children].filter(section => section.querySelector('.group-sidebar-chip'));
    return [getComputedStyle(sections[0], '::before').content, ...sections.slice(1).map((section, index) => {
      const line = getComputedStyle(section, '::before');
      const start = section.getBoundingClientRect().top + parseFloat(line.top);
      const end = start + parseFloat(line.height);
      const prev = [...sections[index].querySelectorAll('.group-sidebar-chip')].at(-1).getBoundingClientRect();
      const next = section.querySelector('.group-sidebar-chip').getBoundingClientRect();
      return [line.width, line.height, start - prev.bottom, next.top - end];
    })];
  })()`);
  const divider = ['24px', '1px', 8, 8];
  assert.deepEqual(await dividers(), ['none', divider, divider, divider]);
  await page.eval("$('group-view-mode').click()");
  assert.equal(await page.eval("$('group-sidebar').dataset.view"), 'groups');
  assert.deepEqual(await dividers(), ['none', divider]);
  assert.deepEqual(await page.eval(`(() => {
    const first = document.querySelector('.group-sidebar-chip').getBoundingClientRect();
    const add = $('group-create').getBoundingClientRect();
    const mode = $('group-view-mode').getBoundingClientRect();
    return [!$('group-create').hidden, add.bottom <= mode.top, add.left === mode.left,
      first.top - $('group-sidebar').getBoundingClientRect().top];
  })()`), [true, true, true, 4]);
  await click(page, await centre(page, '#group-create'));
  assert.equal(await page.eval("$('group-name-dialog').matches(':modal')"), true);
  await click(page, await centre(page, '#group-name-cancel'));
  await mount(1200, { groupSidebarMode: persisted });
  assert.equal(await page.eval("$('group-sidebar').dataset.view"), 'status');
  await page.eval(`$('gear').click(); $('sidebar-mode-label-value').closest('button').click();
    [...$('sidebar-mode-label').parentElement.querySelectorAll('.menu-item')].find(item => item.textContent === 'By group').click();`);
  assert.deepEqual(await page.eval(`[$('group-sidebar').dataset.view, $('sidebar-mode-label-value').textContent,
    $('group-create').ariaLabel, bridge.findLast(m => m.cmd === 'save').state.prefs.groupSidebarMode]`), ['groups', 'By group', 'New group', 'groups']);
  assert.deepEqual(page.errors, []);
});

test('single-line sidebar rows use the pane title and share their controls with Settings', async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const group = { id: 'custom:build', name: 'Build', kind: 'custom', color: 'teal' };
  const row = { id: 1, here: true, group: group.id, shell: 'Git Bash', title: 'A long program title '.repeat(5).trim(), cwd: 'C:/Work/repo',
    notice: { text: 'Processing the project '.repeat(9).trim() } };
  const mount = (prefs) => loadShell({ width: 1150, height: 620,
    shell: { saved: { version: 1, prefs }, home: 'C:/Work', minWidth: 640 }, rows: [row], groups: [otherGroup, group] });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await mount({ groupsExpanded: true, expandedGroups: [group.id] });
  assert.deepEqual(await page.eval(`[...document.querySelector('.group-sidebar-footer').children].map(el => el.id)`),
    ['group-create', 'group-view-mode', 'group-single-line', 'group-toggle']);
  await page.eval(`window.rowMenu = document.querySelector('.group-sidebar-row .terminal-actions button');
    window.recapHeight = rowMenu.closest('.group-sidebar-row').offsetHeight;
    window.firstRowHeading = document.querySelector('.group-sidebar-row .terminal-row-heading');`);
  assert.deepEqual(await page.eval(`(() => {
    const row = firstRowHeading.closest('.group-sidebar-row');
    const detail = row.querySelector('.terminal-row-title');
    const tag = row.querySelector('.terminal-shell-tag');
    return [detail.scrollWidth > detail.clientWidth, getComputedStyle(detail).textOverflow,
      tag.textContent, tag.scrollWidth <= tag.clientWidth, getComputedStyle(row.querySelector('.sidebar-app-icon')).translate];
  })()`), [true, 'ellipsis', 'Git Bash', true, '0px -10%']);
  await page.eval("$('group-single-line').click()");
  const matchesHeading = () => page.eval(`(() => {
    const row = document.querySelector('.group-sidebar-row[data-single-line]');
    const line = row.querySelector('.terminal-row-heading');
    const pane = document.querySelector('.pane-label');
    return [line === firstRowHeading, line.querySelector('.terminal-row-label').textContent === pane.querySelector('.pane-title').textContent,
      line.querySelector('.terminal-row-number').textContent === pane.querySelector('.pane-number').textContent,
      row.offsetHeight < recapHeight, !row.querySelector('.terminal-row-status, .terminal-row-detail, .terminal-shell-tag')];
  })()`);
  assert.deepEqual(await matchesHeading(), [true, true, true, true, true]);
  await hover(page, '#group-sidebar [data-single-line] .group-sidebar-terminal');
  await page.until("!$('group-chip-tip').hidden && !!$('group-chip-tip').querySelector('.terminal-row-detail')", 'three-line tip over compact terminal row');
  assert.deepEqual(await page.eval(`(() => {
    const line = document.querySelector('.group-sidebar-row[data-single-line] .terminal-row-label');
    const menu = document.querySelector('.group-sidebar-row .terminal-actions button');
    return [line.scrollWidth > line.clientWidth, line.getBoundingClientRect().right < menu.getBoundingClientRect().left,
      menu === rowMenu, getComputedStyle(line).whiteSpace, getComputedStyle(line).textOverflow,
      !!line.closest('.group-sidebar-terminal').getAttribute('aria-description')];
  })()`), [true, true, true, 'nowrap', 'ellipsis', true]);
  await click(page, await centre(page, '.group-sidebar-row .terminal-actions button'));
  assert.equal(await page.eval(`document.querySelector('.group-sidebar-row [role=menu]:popover-open .submenu-trigger').textContent`),
    HOST_TEXTS.en['terminal.groupMove']);
  await page.eval("rowMenu.click(); $('gear').click()");
  assert.deepEqual(await page.eval(`[$('sidebar-single-line').ariaChecked, $('sidebar-collapse').ariaChecked]`), ['true', 'false']);
  await page.eval("$('sidebar-collapse-label').click()");
  assert.deepEqual(await page.eval(`[$('sidebar-collapse').ariaChecked, $('group-toggle').ariaExpanded,
    $('group-single-line').hidden, !!document.querySelector('.group-sidebar-chip')]`), ['true', 'false', true, true]);
  await page.eval("$('sidebar-collapse-label').click(); $('sidebar-single-line-label').click()");
  assert.deepEqual(await page.eval(`[$('group-toggle').ariaExpanded, $('group-single-line').ariaPressed,
    !!document.querySelector('.group-sidebar-terminal .terminal-row-status')]`), ['true', 'false', true]);
  await page.eval("$('sidebar-single-line-label').click(); $('settings').close(); $('group-view-mode').click()");
  assert.deepEqual(await matchesHeading(), [true, true, true, true, true]);
  const heading = await centre(page, '.pane-label .pane-number');
  await click(page, heading);
  assert.equal(await page.eval("$('title-mode-label-value').textContent"), 'Program title');
  await click(page, heading, 'left', 2);
  assert.deepEqual(await page.eval(`[
    document.querySelector('.group-sidebar-row[data-single-line] .terminal-row-label').textContent, document.querySelector('.pane-title').textContent,
    $('title-mode-label-value').textContent
  ]`), ['~\\repo', '~\\repo', 'Current folder']);
  const prefs = await page.eval("bridge.findLast(({ cmd }) => cmd === 'save').state.prefs");
  assert.deepEqual([prefs.groupsExpanded, prefs.groupSidebarMode, prefs.groupSidebarSingleLine, prefs.titleMode], [true, 'status', true, 'cwd']);
  await mount(prefs);
  assert.deepEqual(await page.eval(`[$('group-toggle').ariaExpanded, $('group-single-line').ariaPressed,
    !!document.querySelector('[data-status] [data-single-line] .terminal-row-heading'), document.querySelector('.terminal-row-label').textContent]`),
  ['true', 'true', true, '~\\repo']);
  await page.eval("$('gear').click()");
  await page.metrics(780, 620, false);
  await page.until("$('sidebar-collapse').disabled && $('group-toggle').ariaExpanded === 'false'", 'the window now requires a collapsed sidebar');
  assert.equal(await page.eval("$('sidebar-collapse').ariaChecked"), 'true');
  await page.metrics(1150, 620, false);
  await page.until("!$('sidebar-collapse').disabled && $('group-toggle').ariaExpanded === 'true'", 'the saved expanded layout returns');
  assert.equal(await page.eval("$('sidebar-collapse').ariaChecked"), 'false');
  assert.deepEqual(page.errors, []);
});

test('the Shell follows system appearance and keeps the add-group action outside the scrolling list', async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const group = { id: 'custom:review', name: 'Review', kind: 'custom' };
  const rows = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, here: true, attached: true, group: group.id }));
  const media = (value) => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
  const mount = (saved = { version: 1, prefs: { expandedGroups: [group.id] } }, appearance = 'system') => loadShell({
    width: 1140, height: 610, shell: { saved, minWidth: 640, appearance }, rows, groups: [otherGroup, group] });
  const theme = 'document.documentElement.dataset.theme';
  const colors = () => page.eval(`(() => {
    const bg = (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor;
    const ink = (selector) => getComputedStyle(document.querySelector(selector)).color;
    const preview = $('tab-preview');
    preview.showPopover();
    const result = {
      frame: bg('.hbar'), sidebar: bg('#group-sidebar'), work: bg('#pane-area'), pane: bg('.pane-label'),
      tab: bg('#tabs .tab[aria-selected="true"]'),
      paneBorder: getComputedStyle(document.querySelector('.pane')).borderTopColor,
      paneShadow: getComputedStyle(document.querySelector('.pane')).boxShadow,
      group: bg('section[data-group] .group-sidebar-heading'), item: bg('.group-sidebar-row'), add: bg('#group-create'),
      itemBorder: getComputedStyle(document.querySelector('.group-sidebar-row')).borderTopColor,
      preview: bg('#tab-preview'), footer: ink('#group-toggle'), title: ink('#brand'),
      badgeOutline: document.querySelector('#brand svg rect').getAttribute('stroke'),
    };
    preview.hidePopover();
    return result;
  })()`);
  await media('light');
  await mount();
  assert.equal(await page.eval(theme), 'light');
  const light = await colors();
  assert.equal(light.preview, 'rgb(255, 255, 255)');
  assert.equal(light.frame, light.sidebar);
  assert.equal(light.tab, light.work);
  assert.equal(light.add, 'rgba(0, 0, 0, 0)');
  assert.equal(light.group, light.add);
  assert.equal(light.badgeOutline, '#fff');
  assert.deepEqual(await page.eval(`(() => {
    const scroll = $('group-sidebar-scroll');
    const button = $('group-create');
    const before = button.getBoundingClientRect().bottom;
    scroll.scrollTop = scroll.scrollHeight;
    const after = button.getBoundingClientRect().bottom;
    return [scroll.scrollTop > 0, before === after, button.getBoundingClientRect().top >= scroll.getBoundingClientRect().bottom];
  })()`), [true, true, true]);

  await media('dark');
  await page.until(`${theme} === 'dark'`, 'system appearance updates the open window');
  await page.until(`getComputedStyle(document.querySelector('#tabs [aria-selected="true"]')).backgroundColor ===
    getComputedStyle($('pane-area')).backgroundColor`, 'the selected tab settles into the dark view color');
  await page.until("!document.body.getAnimations({ subtree: true }).some((animation) => animation instanceof CSSTransition)", 'theme colors settle');
  const dark = await colors();
  assert.equal(dark.frame, dark.sidebar);
  assert.equal(dark.frame, 'rgb(19, 22, 25)');
  assert.equal(dark.work, 'rgb(54, 56, 58)');
  assert.equal(dark.tab, dark.work);
  assert.equal(dark.group, light.group);
  assert.equal(dark.preview, dark.work);
  assert.equal(dark.add, light.add);
  assert.notEqual(dark.item, light.item);
  assert.notEqual(dark.itemBorder, light.itemBorder);
  assert.equal(dark.itemBorder, dark.paneBorder);
  assert.equal(dark.pane, light.pane);
  assert.equal(dark.paneShadow, light.paneShadow);
  assert.notEqual(dark.footer, light.footer);
  assert.notEqual(dark.title, light.title);
  assert.equal(dark.badgeOutline, light.badgeOutline);

  await page.eval("$('gear').click()");
  assert.deepEqual(await page.eval(`(() => {
    const themeRow = $('theme-label').parentElement;
    const form = $('settings-fields');
    const closeRow = $('confirm-close-row');
    const size = $('sample').parentElement;
    const separator = document.querySelector('.settings-column-divider');
    const picker = $('sidebar-mode-label').parentElement;
    const density = $('sidebar-single-line').parentElement;
    const collapse = $('sidebar-collapse').parentElement;
    return [themeRow === form.firstElementChild, themeRow.nextElementSibling.contains($('shell-label')),
      $('theme-label-value').textContent, size.contains($('text-size-label')), size.nextElementSibling === closeRow,
      getComputedStyle($('text-size-label').parentElement).borderBottomWidth, getComputedStyle(size).borderBottomWidth,
      getComputedStyle(closeRow).borderBottomWidth, picker.nextElementSibling === density && density.nextElementSibling === collapse
        && collapse === form.lastElementChild, getComputedStyle(form).overflowY,
      getComputedStyle(form).overflowX, form.scrollWidth <= form.clientWidth,
      separator.getBoundingClientRect().left - form.getBoundingClientRect().right,
      getComputedStyle(separator).borderInlineStartWidth,
      $('confirm-terminal-close').matches('.switch[role="switch"][aria-checked="true"]')];
  })()`), [true, true, 'Follow system', true, true, '0px', '1px', '1px', true, 'auto', 'hidden', true, 4, '1px', true]);
  await page.eval(`$('theme-label-value').closest('button').click();
    [...$('theme-label').parentElement.querySelectorAll('.menu-item')].find(button => button.textContent === 'Light').click();`);
  assert.deepEqual(await page.eval("bridge.findLast(({ cmd }) => cmd === 'appearance')"), { cmd: 'appearance', mode: 'light' });
  await page.eval("setHostAppearance('light')");
  const saved = await page.eval("bridge.findLast(({ cmd }) => cmd === 'save').state");
  assert.equal(Object.hasOwn(saved.prefs, 'theme'), false);
  assert.equal(await page.eval(theme), 'light');
  await mount(saved, 'light');
  assert.equal(await page.eval(theme), 'light');
  await page.eval("$('gear').click(); $('restore').click()");
  assert.deepEqual(await page.eval("bridge.findLast(({ cmd }) => cmd === 'appearance')"), { cmd: 'appearance', mode: 'system' });
  await page.eval("setHostAppearance('system')");
  assert.equal(await page.eval(theme), 'dark');
  assert.equal(await page.eval("$('theme-label-value').textContent"), 'Follow system');
});

test('host appearance feedback and an open terminal settings dialog use the same mode', async (t) => {
  const { page, loadHost } = await launch(t);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await loadHost('panel', 'en', 380, 700);
  await page.eval(`render(${lit({ name: 'Office PC', enrolled: true, online: true, remote_access: true, workspaces: [] })});
    window.shellFrame = document.createElement('iframe');
    shellFrame.src = new URL('terminal.html', location);
    document.body.append(shellFrame);`);
  await page.until("typeof shellFrame.contentWindow.initShell === 'function'", 'the other host window is ready');
  await page.eval("shellFrame.contentWindow.initShell({ mac: true, inset: 72, minWidth: 640 });" +
    "shellFrame.contentDocument.getElementById('gear').click()");
  assert.deepEqual(await page.eval("shellFrame.contentWindow.bridge.find(({ cmd }) => cmd === 'frame-theme')"),
    { cmd: 'frame-theme', dark: true });
  assert.deepEqual(await page.eval(`(() => {
    const button = $('appearance');
    const glyph = button.firstElementChild.getBoundingClientRect();
    const globe = $('lang').querySelector('svg').getBoundingClientRect();
    return [button.parentElement.nextElementSibling === $('lang'), glyph.width === globe.width && glyph.height === globe.height,
      button.hasAttribute('aria-haspopup'), button.getAttribute('aria-label')];
  })()`), [true, true, false, 'Appearance: Follow system']);

  for (const [step, [mode, resolved, label]] of [['light', 'light', 'Light'], ['dark', 'dark', 'Dark'],
    ['system', 'dark', 'Follow system']].entries()) {
    await page.eval("$('appearance').click()");
    assert.equal(await page.eval("bridge.filter(({ cmd }) => cmd === 'cycle-appearance').length"), step + 1);
    await page.eval(`setHostAppearance(${lit(mode)}, true, true); shellFrame.contentWindow.setHostAppearance(${lit(mode)});`);
    assert.deepEqual(await page.eval(`(() => {
      const doc = shellFrame.contentDocument;
      return [document.documentElement.dataset.theme, doc.documentElement.dataset.theme,
        $('appearance-tip').hidden, $('appearance-tip').textContent, doc.getElementById('settings').open,
        doc.getElementById('theme-label-value').textContent];
    })()`), [resolved, resolved, false, 'Appearance set to ' + label, true, label]);
  }
  await page.eval("setHostAppearance('light')");
  assert.equal(await page.eval("$('appearance-tip').hidden"), true);
});

test('the terminal view has a gray frame and only joins the left corner to the first tab', async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const rows = [1, 2, 3, 4].map((id) => ({ id, here: true, attached: true }));
  for (const mac of [false, true]) {
    await loadShell({ width: 1120, height: 620, scale: mac ? 1 : 1.5, shell: { mac, inset: mac ? 76 : 0, minWidth: 640 },
      rows, groups: [otherGroup], epoch: 'frame' });
    await page.until("$('tab-rail').matches('.sidebar-aligned:not([data-before])')", 'first tab aligns to the view edge');
    for (const id of [1, 2]) {
      const frame = await page.eval(`(() => {
        const tab = $('tabs').querySelector('[data-tab-id="${id}"]');
        tab.click();
        const area = $('pane-area');
        const bounds = area.getBoundingClientRect(), style = getComputedStyle(area);
        const title = document.querySelector('.hbar');
        const pane = document.querySelector('#panes .pane').getBoundingClientRect();
        const gray = getComputedStyle(title).backgroundColor;
        const sample = (x, y) => ({ x: Math.floor(x), y: Math.floor(y), width: 1, height: 1, scale: 1 });
        const tabBounds = tab.getBoundingClientRect();
        const x = (tabBounds.left + tabBounds.right) / 2;
        return { gray, dark: style.backgroundColor, clip: sample(bounds.left + 1, bounds.top + 1),
          seam: [-1, 0, 1].map(offset => sample(x, tabBounds.bottom + offset)),
          right: sample(bounds.right, bounds.top + bounds.height / 2),
          bottom: sample(bounds.left + bounds.width / 2, bounds.bottom),
          radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius],
          overlap: tabBounds.bottom - bounds.top,
          sidebarGray: getComputedStyle($('group-sidebar')).backgroundColor === gray,
          headerLine: getComputedStyle(title, '::after').borderBottomWidth,
          footerLine: getComputedStyle(document.querySelector('.group-sidebar-footer')).borderTopWidth,
          frameWidth: [innerWidth - bounds.right, innerHeight - bounds.bottom],
          cardInsets: [pane.left - bounds.left, bounds.right - pane.right,
            pane.top - title.getBoundingClientRect().bottom, bounds.bottom - pane.bottom],
          tabFill: getComputedStyle(tab).backgroundColor, viewShadow: getComputedStyle(area, '::after').boxShadow };
      })()`);
      assert.deepEqual(frame.frameWidth, [1, 1]);
      const [left, right, top, bottom] = frame.cardInsets;
      // The view keeps the same visible inset around its cards on every side.
      assert.ok([right, top, bottom].every((inset) => Math.abs(inset - left) < .03), frame.cardInsets.join(', '));
      assert.ok(frame.sidebarGray);
      assert.equal(frame.overlap, 1);
      assert.equal(frame.tabFill, frame.dark);
      assert.notEqual(frame.viewShadow, 'none');
      assert.deepEqual([frame.headerLine, frame.footerLine], ['0px', '0px']);
      assert.equal(parseFloat(frame.radii[0]) === 0, id === 1);
      assert.ok(frame.radii.slice(1).every((radius) => parseFloat(radius) > 0));
      assert.equal(await screenshotPixel(page, frame.clip), id === 1 ? frame.dark : frame.gray);
      assert.equal(await screenshotPixel(page, frame.right), frame.gray);
      assert.equal(await screenshotPixel(page, frame.bottom), frame.gray);
      const fill = frame.dark.match(/\d+/g).map(Number);
      for (const clip of frame.seam) {
        const pixel = (await screenshotPixel(page, clip)).match(/\d+/g).map(Number);
        assert.ok(pixel.every((channel, index) => Math.abs(channel - fill[index]) <= 2),
          `tab ${id} joins the view at ${JSON.stringify(clip)} (${pixel})`);
      }
    }
    const appearance = () => page.eval(`(() => {
      const tabs = [...$('tabs').children];
      return tabs.map(tab => {
        const style = getComputedStyle(tab);
        const divider = getComputedStyle(tab, '::before');
        return [style.backgroundColor, style.borderTopColor, divider.content, divider.width, divider.opacity,
          getComputedStyle(tab, '::after').content, tab.getBoundingClientRect().width];
      });
    })()`);
    const rest = await appearance();
    const transparent = 'rgba(0, 0, 0, 0)';
    assert.deepEqual(rest[0].slice(0, 3), [transparent, transparent, 'none']);
    assert.deepEqual(rest[2].slice(0, 3), [transparent, transparent, 'none']);
    assert.deepEqual(rest[3].slice(0, 5), [transparent, transparent, '""', '1px', '1']);
    const [x, y] = await hover(page, '#tabs [data-tab-id="3"]');
    const hovered = await appearance();
    assert.notEqual(hovered[2][0], transparent);
    assert.notEqual(hovered[2][0], rest[1][0]);
    assert.equal(hovered[2][1], transparent);
    assert.equal(hovered[2][5], '""');
    assert.equal(hovered[2][6], rest[2][6]);
    assert.equal(hovered[3][4], '0');
    const [firstX, firstY] = await hover(page, '#tabs [data-tab-id="1"]');
    const seam = await page.eval(`(() => {
      const tab = $('tabs').firstElementChild;
      const area = $('pane-area');
      const bounds = area.getBoundingClientRect();
      const clip = { x: Math.floor(bounds.left + 1), y: Math.floor(bounds.top + 1), width: 1, height: 1, scale: 1 };
      return { radius: getComputedStyle(area).borderTopLeftRadius, overlap: tab.getBoundingClientRect().bottom - bounds.top,
        active: tab.getAttribute('aria-selected'), color: getComputedStyle(area).backgroundColor, clip };
    })()`);
    assert.deepEqual([seam.radius, seam.overlap, seam.active], ['0px', 1, 'false']);
    const corner = (await screenshotPixel(page, seam.clip)).match(/\d+/g).map(Number);
    const viewColor = seam.color.match(/\d+/g).map(Number);
    assert.ok(corner.every((channel, index) => Math.abs(channel - viewColor[index]) <= 2),
      'the first hovered tab joins the view without a notch');
    await hover(page, [4, 4]);
    assert.equal(await page.eval("getComputedStyle($('pane-area')).borderTopLeftRadius"), '10px');
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    assert.deepEqual(await page.eval(`(() => {
      const fill = getComputedStyle($('pane-area')).backgroundColor;
      return [1, 3, 2, 1].map(id => {
        const tab = $('tabs').querySelector('[data-tab-id="' + id + '"]');
        tab.click();
        const corner = getComputedStyle(tab, '::after');
        return [getComputedStyle(tab).backgroundColor === fill, corner.content, corner.opacity, corner.animationName];
      });
    })()`), Array.from({ length: 4 }, () => [true, '""', '1', 'none']));
    await page.eval("$('group-toggle').click(); $('tabs').querySelector('[data-tab-id=\"1\"]').click()");
    await page.until("$('group-sidebar').classList.contains('sidebar-compact') && " +
      "getComputedStyle($('pane-area')).borderTopLeftRadius === '10px'", 'compact sidebar keeps a rounded view beside the first tab');
  }
});

test('the browser computer menu fits a narrow viewport and leaves focus alone', async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`
    (async () => {
      const { state } = await import('/js/state.js');
      const { renderList } = await import('/js/views/list.js');
      state.me = { display: 'Lin', user: 'lin' };
      state.devices = [{ id: 1, name: 'Workstation', online: false }];
      state.devicesLoaded = true;
      renderList();
    })()`);
  const trigger = '.card-body .more';
  const { press } = keyboardOf(page);
  const key = async (code, windowsVirtualKeyCode) => {
    const options = { key: code === 'Space' ? ' ' : code, windowsVirtualKeyCode };
    await press(code, true, options);
    if (code === 'Enter') await page.send('Input.dispatchKeyEvent', { type: 'char', key: code, text: '\r' });
    await press(code, false, options);
  };
  const expanded = () => page.eval(`document.querySelector(${lit(trigger)}).ariaExpanded === 'true'`);
  await page.eval('window.beforeMenu = document.activeElement');
  await key('ArrowDown', 40);
  await key('ArrowUp', 38);
  assert.equal(await expanded(), false);
  await click(page, await centre(page, trigger));
  assert.equal(await expanded(), true);
  await assertTypingFocus(page, 'body');
  const bounds = await page.eval(`(() => {
    const anchor = document.querySelector(${lit(trigger)});
    const menu = anchor.nextElementSibling;
    const { left, right, width } = menu.getBoundingClientRect();
    return { left, right, width, scrollbar: getComputedStyle(menu).scrollbarWidth,
      anchorRight: anchor.getBoundingClientRect().right, viewport: document.documentElement.clientWidth };
  })()`);
  assert.ok(bounds.width > bounds.anchorRight, JSON.stringify(bounds));
  assert.ok(bounds.left >= -0.5 && bounds.right <= bounds.viewport, JSON.stringify(bounds));
  assert.equal(bounds.scrollbar, 'auto');
  for (const [code, vk] of [['Tab', 9], ['ArrowDown', 40], ['ArrowUp', 38], ['Home', 36], ['End', 35], ['Enter', 13], ['Space', 32]]) {
    await key(code, vk);
    assert.equal(await expanded(), true);
    assert.equal(await page.eval('document.activeElement === beforeMenu'), true);
  }
  await key('Escape', 27);
  assert.equal(await expanded(), false);
  assert.equal(await page.eval('document.activeElement === beforeMenu'), true);
  await assertTypingFocus(page, 'body');
});

test('browser sign-in, dialogs, and main pages keep focus in typing places', async (t) => {
  const { page, load } = await launch(t);
  await load();
  const { press } = keyboardOf(page);
  const key = async (code, vk) => {
    await press(code, true, { key: code, windowsVirtualKeyCode: vk });
    await press(code, false, { key: code, windowsVirtualKeyCode: vk });
  };
  await page.eval(`import('/js/views/login.js').then(({ showLogin }) => { showLogin(); return true; })`);
  const active = () => page.eval('document.activeElement.autocomplete');
  await page.until(`document.activeElement.autocomplete === 'username'`, 'sign-in account field');
  await key('Tab', 9);
  assert.equal(await active(), 'current-password');
  // A field shows where typing goes with its accent border and soft ring (design.css).
  assert.ok(await page.eval('(() => { const s = getComputedStyle(document.activeElement.closest(".password-field")); return s.boxShadow !== "none" && s.borderTopColor === getComputedStyle(document.documentElement).getPropertyValue("--accent").trim().replace(/^#(..)(..)(..)$/, (m, r, g, b) => `rgb(${parseInt(r, 16)}, ${parseInt(g, 16)}, ${parseInt(b, 16)})`); })()'));
  await press('ShiftLeft', true);
  await key('Tab', 9);
  await press('ShiftLeft', false);
  assert.equal(await active(), 'username');
  for (const pointer of [click, tap]) {
    await pointer(page, await centre(page, '.topbar .lang-btn'));
    assert.equal(await active(), 'username');
    await assertTypingFocus(page, '[autocomplete="username"]');
    await key('Escape', 27);
    assert.equal(await active(), 'username');
  }

  await page.eval(`import('/js/dialogs.js').then(({ dialog }) => {
    window.answers = [];
    dialog('Question', 'Choose an action', [{ label: 'Accept', primary: true, run: () => answers.push('accept') }]);
    return true;
  })`);
  for (const [code, vk] of [['Enter', 13], ['Escape', 27]]) {
    await key(code, vk);
    assert.equal(await page.eval('!!document.querySelector("#dialog-root .dialog")'), true);
    assert.deepEqual(await page.eval('answers'), []);
    await assertTypingFocus(page, '#dialog-root .dialog');
  }
  await click(page, await centre(page, '#dialog-root .dialog-actions button'));
  assert.deepEqual(await page.eval('answers'), ['accept']);
  await assertTypingFocus(page, '[autocomplete="username"]');

  await page.eval(`(async () => {
    const { h } = await import('/js/dom.js');
    const { formDialog } = await import('/js/dialogs.js');
    const input = h('input', { value: 'typed text' });
    formDialog('Edit', null, [input], 'Save', () => { answers.push(input.value); });
    return true;
  })()`);
  await key('Escape', 27);
  assert.equal(await page.eval('document.activeElement.value'), 'typed text');
  await assertTypingFocus(page, '#dialog-root input');
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await page.send('Input.dispatchKeyEvent', { type: 'char', key: 'Enter', text: '\r' });
  await press('Enter', false, { key: 'Enter', windowsVirtualKeyCode: 13 });
  await page.until('answers.length === 2', 'the dialog field submitted');
  assert.deepEqual(await page.eval('answers'), ['accept', 'typed text']);
  await assertTypingFocus(page, '[autocomplete="username"]');

  await page.eval(`(async () => {
    const { state } = await import('/js/state.js');
    state.me = { display: 'Lin', user: 'lin' };
    return true;
  })()`);
  for (const [view, render] of [['list', 'renderList'], ['account', 'renderAccount'], ['preferences', 'renderPreferences']]) {
    await page.eval(`import('/js/views/${view}.js').then((view) => { view[${lit(render)}](); return true; })`);
    await key('Tab', 9);
    await assertTypingFocus(page, 'body');
  }
});

test('password visibility in web and host forms', async (t) => {
  const { page, load, loadHost } = await launch(t);
  const value = 'An example password';
  const read = (selector) => page.eval(`(() => {
    const field = document.querySelector(${lit(selector)});
    const input = field.querySelector('input');
    const button = field.querySelector('button');
    return [input.type, input.value, document.activeElement === input,
      input.selectionStart, input.selectionEnd, input.selectionDirection, input.autocomplete,
      button.getAttribute('aria-label'), button.getAttribute('aria-pressed'), button.type];
  })()`);
  const typeOf = (selector) => page.eval(`document.querySelector(${lit(selector + ' input')}).type`);
  const toggle = async (selector, pointer = click) => pointer(page, await centre(page, selector + ' button'));
  const checkToggle = async (selector, autocomplete, { pointer = click, texts = WEB_TEXTS.en } = {}) => {
    await page.eval(`(() => {
      const input = document.querySelector(${lit(selector + ' input')});
      input.value = ${lit(value)};
      input.focus();
      input.setSelectionRange(3, 8, 'backward');
    })()`);
    const state = (visible) => [
      visible ? 'text' : 'password', value, true, 3, 8, 'backward', autocomplete,
      texts[visible ? 'password.hide' : 'password.show'], String(visible), 'button',
    ];
    assert.deepEqual(await read(selector), state(false));
    await toggle(selector, pointer);
    assert.deepEqual(await read(selector), state(true));
    await toggle(selector, pointer);
    assert.deepEqual(await read(selector), state(false));
    const bounds = await page.eval(`(() => {
      const field = document.querySelector(${lit(selector)});
      const input = field.querySelector('input');
      const button = field.querySelector('button');
      const outer = field.getBoundingClientRect();
      const area = button.getBoundingClientRect();
      const compact = parseFloat(getComputedStyle(button).getPropertyValue('--h-compact'));
      // A finger finds it a compact square across, however small it looks (its sides' middles: the
      // rounded corners are not pressed).
      const x = area.left + area.width / 2, y = area.top + area.height / 2, r = compact / 2 - 1;
      const square = [[x - r, y], [x + r, y], [x, y - r], [x, y + r]]
        .every(([px, py]) => document.elementFromPoint(px, py)?.closest('button') === button);
      return { square, compact, gap: area.left - input.getBoundingClientRect().right, inset: outer.right - area.right };
    })()`);
    assert.ok(bounds.square, JSON.stringify(bounds));
    assert.ok(bounds.gap >= -0.5 && bounds.inset > 0, JSON.stringify(bounds));
  };

  await t.test('web sign-in keeps the selection on touch and masks before submission', async () => {
    await load();
    await page.eval(`import('/js/views/login.js').then(({ showLogin }) => { showLogin(); })`);
    const field = '.login .password-field';
    await checkToggle(field, 'current-password', { pointer: tap });
    const { press } = keyboardOf(page);
    await press('Tab', true);
    await press('Tab', false);
    assert.equal(await page.eval('document.activeElement.matches(".login .password-toggle:focus-visible")'), true);
    await press('Space', true);
    await press('Space', false);
    assert.equal(await typeOf(field), 'text');
    await assertTypingFocus(page, '#login-password');
    assert.equal(await page.eval(`(() => {
      const form = document.querySelector('.login');
      const input = document.getElementById('login-password');
      form.querySelector('[autocomplete="username"]').value = 'lin';
      let submitted;
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        submitted = [input.type, input.value];
      }, { capture: true });
      form.requestSubmit();
      return submitted?.[0] === 'password' && submitted?.[1] === ${lit(value)};
    })()`), true);
  });

  await t.test('web setup reveals the new and repeated passwords independently', async () => {
    await page.metrics(1280, 800);
    await load();
    await page.eval(`import('/js/views/setup.js').then(({ showSetup }) => showSetup({
      details: async () => Response.json({ kind: 'reset', name: 'lin' }),
    }))`);
    const pass = '.setup .password-field:has(#setup-password)';
    const again = '.setup .password-field:has(#setup-password-again)';
    await checkToggle(pass, 'new-password');
    await checkToggle(again, 'new-password');
    await toggle(pass);
    assert.equal(await typeOf(again), 'password');
    await toggle(again);
    assert.equal(await typeOf(pass), 'text');
  });

  await t.test('web account changes mask passwords when the dialog closes', async () => {
    await load();
    await page.eval(`(async () => {
      const { state } = await import('/js/state.js');
      const { renderAccount } = await import('/js/views/account.js');
      state.me = { display: 'Lin', user: 'lin' };
      renderAccount();
    })()`);
    const change = (key) => page.eval(`[...document.querySelectorAll('.setting-row')]
      .find((row) => row.textContent.includes(${q(key)})).querySelector('button').click()`);
    const field = (index) => `#dialog-root .password-field:nth-child(${index})`;
    await change('account.password');
    for (const [index, autocomplete] of [[1, 'current-password'], [2, 'new-password'], [3, 'new-password']]) {
      await checkToggle(field(index), autocomplete);
    }
    await toggle(field(2));
    await page.eval(`window.revealedPassword = document.querySelector(${lit(field(2) + ' input')});`);
    await click(page, await centre(page, '#dialog-root .dialog-actions button[type="button"]'));
    assert.equal(await page.eval('revealedPassword.type === "password"'), true);
    await page.until('!revealedPassword.isConnected', 'password form finishes its exit and is removed');
    await change('account.name');
    await checkToggle('#dialog-root .password-field', 'current-password');
  });

  await t.test('host panel sign-in masks when the persistent form is hidden', async () => {
    await loadHost('panel', 'zh-Hant', 380, 700);
    await page.eval(`render(${lit({ name: 'Office PC', enrolled: false, online: false, workspaces: [] })})`);
    const field = '#login .password-field';
    await checkToggle(field, 'current-password', { texts: HOST_TEXTS['zh-Hant'] });
    await toggle(field);
    await page.eval(`setLang(${lit({ lang: 'en', dict: HOST_TEXTS.en })})`);
    assert.equal(await page.eval('document.querySelector("#login .password-toggle").getAttribute("aria-label")'), HOST_TEXTS.en['password.hide']);
    await page.eval('hideLoginPassword()');
    assert.equal(await typeOf(field), 'password');
    await toggle(field);
    await page.eval(`render(${lit({ name: 'Office PC', enrolled: true, online: true, workspaces: [] })})`);
    assert.equal(await typeOf(field), 'password');
    assert.equal(await page.eval('bridge.some(({ cmd }) => cmd === "login")'), false);
  });
});

test('Disconnect takes the session keyboard and returns it to the terminal', async (t) => {
  const { page, load } = await launch(t);
  await load();
  await assertTypingFocus(page, '.stage');
  assert.equal(await page.eval('getComputedStyle(document.activeElement).outlineStyle'), 'none');
  await page.eval('fixture.showDisconnect(); window.beforeDialog = document.activeElement; true;');
  await click(page, await centre(page, '.toolbar .tool.end'));
  await assertTypingFocus(page, '#dialog-root .dialog');
  const { press } = keyboardOf(page);
  await press('KeyA', true);
  await press('KeyA', false);
  assert.deepEqual(await page.eval('[fixture.sent, fixture.control]'), [[], []]);
  await click(page, await centre(page, '#dialog-root .dialog-actions button:first-child'));
  await assertTypingFocus(page, '.stage');
  assert.equal(await page.eval('document.activeElement === beforeDialog'), true);
  await press('KeyA', true);
  await press('KeyA', false);
  assert.equal(await page.eval('fixture.sent.join("")'), 'a');
});

test('the terminal and desktop share the keyboard bar, shortcuts, and placement', async (t) => {
  const { page, load } = await launch(t);
  for (const [w, h] of [[390, 844], [1280, 800]]) {
    await page.metrics(w, h, true);
    const states = [];
    for (const view of ['terminal', 'desktop']) {
      await load();
      await page.eval(view === 'desktop' ? 'fixture.showDesktop(); fixture.prepareDesktopImages()' : 'fixture.prepareImages()');
      const surface = view === 'terminal' ? '.terminal-surface' : '.desktop-surface';
      const bar = await page.eval(`(() => {
        const pad = document.querySelector('.keypad');
        const rect = pad.getBoundingClientRect();
        const surface = document.querySelector(${lit(surface)}).getBoundingClientRect();
        return {
          width: rect.width, bottom: rect.bottom, top: rect.top, surfaceBottom: surface.bottom,
          switchVisible: !!pad.querySelector('.kb-ime').offsetParent,
          actions: [...pad.querySelectorAll('.kb-action')].filter((action) => action.offsetParent)
            .map((action) => action.getAttribute('aria-label')),
        };
      })()`);
      assert.equal(bar.width, w);
      assert.equal(bar.bottom, h);
      assert.ok(bar.surfaceBottom <= bar.top, view);
      assert.equal(bar.switchVisible, false);
      assert.deepEqual(bar.actions, ['Compose', 'Images']);

      await page.eval("fixture.toggleInputPanel('keyboard')");
      assert.ok(await page.eval("!!document.querySelector('.keypad:not(.collapsed) .kb-row')"));
      states.push(await page.eval(`[...document.querySelectorAll('.kb-bar button, .kb-quick button, .kb-row button')].map(
        (button) => [button.textContent, button.ariaLabel, button.hidden, button.disabled])`));
      await page.eval("fixture.toggleInputPanel('keyboard')");
      assert.ok(await page.eval("!!document.querySelector('.keypad.collapsed')"));
      await page.eval("fixture.show('files')");
      assert.ok(await page.eval("!document.querySelector('.kb-bar')"));
    }
    assert.deepEqual(states[0], states[1]);
  }
});

test('terminal mode switches wait for the visual viewport and place the terminal once each', async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(390, 844, true);
  await load();
  const { held, modes, insets, keypad, ime } = await page.eval(`(async () => {
    fixture.openKeyboard();
    const terminal = document.querySelector('.terminal-surface');
    const switchMode = document.querySelector('.kb-ime');
    const rowsVisible = () => !!document.querySelector('.kb-row').offsetParent;
    const records = [];
    const observer = new MutationObserver((batch) => records.push(...batch));
    observer.observe(terminal, { attributeFilter: ['style'], attributeOldValue: true });
    const keypad = terminal.style.inset;
    const height = visualViewport.height;
    const frame = () => new Promise(requestAnimationFrame);

    switchMode.click();
    await frame();
    const held = [[rowsVisible(), terminal.style.inset]];
    fixture.visualViewportHeight(height - 300);
    const ime = terminal.style.inset;
    const modes = [rowsVisible()];

    switchMode.click();
    await frame();
    held.push([rowsVisible(), terminal.style.inset]);
    fixture.visualViewportHeight(null);
    modes.push(rowsVisible());

    records.push(...observer.takeRecords());
    observer.disconnect();
    const probe = document.createElement('div');
    const insets = [keypad, ...records.map(({ oldValue }) => {
      probe.style.cssText = oldValue ?? '';
      return probe.style.inset;
    }), terminal.style.inset].filter((inset, index, values) => index === 0 || inset !== values[index - 1]);
    return { held, modes, insets, keypad, ime };
  })()`);
  assert.notEqual(ime, keypad);
  assert.deepEqual(held, [[true, keypad], [false, ime]]);
  assert.deepEqual(modes, [false, true]);
  assert.deepEqual(insets, [keypad, ime, keypad]);
});

test('desktop restores the picture on one visual viewport event even if Compose keeps focus', async (t) => {
  const { page, load } = await launch(t);
  const picture = ".desktop-surface";
  const bounds = () => page.eval(`(() => {
    const surface = document.querySelector(${lit(picture)});
    const rect = surface.getBoundingClientRect();
    return { clipped: surface.classList.contains('ime-stage'), height: rect.height, bottom: rect.bottom,
      videoHeight: surface.querySelector('video').getBoundingClientRect().height };
  })()`);
  for (const [button, input] of [['.kb-ime', '.typer'], ['.kb-action', '.compose-box textarea']]) {
    await load();
    await page.eval(`fixture.showDesktop(); fixture.openKeyboard(); document.querySelector(${lit(button)}).click()`);
    await assertTypingFocus(page, input);
    const before = await bounds();
    assert.equal(before.clipped, false);
    await page.eval('fixture.visualViewportHeight(350)');
    const during = await bounds();
    assert.equal(during.clipped, true);
    assert.ok(during.height < before.height);
    assert.equal(during.videoHeight, before.height);
    await page.eval('fixture.visualViewportHeight(null)');
    const after = await bounds();
    assert.equal(after.clipped, false);
    assert.equal(after.videoHeight, after.height);
    assert.ok(after.height > during.height);
    if (input.startsWith('.compose-box')) await assertTypingFocus(page, input);
  }
});

test('the shell picker opens upward in portrait and keeps automatic placement in landscape', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const button = '.terminal-create > .dropdown > button';
  const menu = '.terminal-create .floating-menu';
  const shells = [{ id: 'bash', name: 'Bash' }, { id: 'pwsh', name: 'PowerShell' }];
  const bounds = () => page.eval(`(() => {
    const picker = document.querySelector(${lit(menu)});
    return {
      anchor: document.querySelector(${lit(button)}).getBoundingClientRect().toJSON(),
      menu: picker.getBoundingClientRect().toJSON(), scrollHeight: picker.scrollHeight, clientHeight: picker.clientHeight,
      viewportTop: visualViewport.offsetTop, viewportBottom: visualViewport.offsetTop + visualViewport.height,
      viewportLeft: visualViewport.offsetLeft, viewportRight: visualViewport.offsetLeft + visualViewport.width,
      keyboardTop: document.querySelector('.keypad:not(.collapsed)')?.getBoundingClientRect().top ?? null,
    };
  })()`);
  const open = async (width, height, choices, keyboard = false) => {
    await page.metrics(width, height, true);
    await load();
    const snapshot = { t: 'shell-settings', shells: choices, current: choices[0], directory: 'C:\\Work' };
    await page.eval(`fixture.shellsCap(true); ${keyboard ? 'fixture.openKeyboard();' : ''}
      fixture.toggleShellPanel(); fixture.hostMessage(${lit(snapshot)});`);
    await page.until(`!!document.querySelector(${lit(button)})`, 'shell picker');
    await page.eval(`document.querySelector(${lit(button)}).click()`);
    return bounds();
  };

  const portrait = await open(390, 844, shells, true);
  assert.ok(portrait.keyboardTop > portrait.anchor.bottom);
  assert.ok(portrait.viewportBottom - portrait.anchor.bottom > portrait.anchor.top - portrait.viewportTop);
  assert.ok(portrait.menu.height > 0 && portrait.menu.bottom < portrait.anchor.top);

  const landscape = await open(844, 390, shells);
  assert.ok(landscape.viewportBottom - landscape.anchor.bottom > landscape.menu.height);
  assert.ok(landscape.menu.top > landscape.anchor.bottom);

  const manyShells = [...shells, ...Array.from({ length: 14 }, (_, i) => ({ id: `shell-${i}`, name: `Shell ${i + 1}` }))];
  await open(390, 844, manyShells, true);
  await page.eval(`Object.defineProperties(visualViewport, {
      offsetTop: { value: 32, configurable: true }, offsetLeft: { value: 80, configurable: true },
      width: { value: 168, configurable: true },
    });
    fixture.visualViewportHeight(540);`);
  const clipped = await bounds();
  assert.ok(clipped.menu.top >= clipped.viewportTop);
  assert.ok(clipped.menu.left >= clipped.viewportLeft && clipped.menu.right <= clipped.viewportRight);
  assert.ok(clipped.menu.bottom < Math.min(clipped.anchor.top, clipped.keyboardTop));
  assert.ok(clipped.scrollHeight > clipped.clientHeight);
  assert.equal(await page.eval(`(() => {
    const picker = document.querySelector(${lit(menu)});
    picker.scrollTop = picker.scrollHeight;
    return picker.lastElementChild.getBoundingClientRect().bottom <= picker.getBoundingClientRect().bottom;
  })()`), true);
});

test('a long toolbar panel scrolls to its last item above the portrait keypad', async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(390, 844, true);
  await load();
  const layout = await page.eval(`(() => {
    fixture.openKeyboard();
    fixture.openPanel();
    const panels = document.querySelector('.panels');
    panels.style.setProperty('--toolbar-h', '48px');
    const section = panels.querySelector('.session-section');
    const filler = document.createElement('div');
    filler.style.height = '1000px';
    const last = document.createElement('button');
    last.textContent = 'Last item';
    section.append(filler, last);
    section.scrollTop = section.scrollHeight;
    const pad = document.querySelector('.keypad');
    return {
      keyboardTop: pad.getBoundingClientRect().top,
      publishedTop: parseFloat(document.querySelector('.session').style.getPropertyValue('--keyboard-top')),
      panelBottom: panels.getBoundingClientRect().bottom,
      lastBottom: last.getBoundingClientRect().bottom,
      maxHeight: parseFloat(getComputedStyle(panels).maxHeight),
      height: panels.clientHeight,
      scroll: section.scrollTop,
    };
  })()`);
  assert.equal(layout.publishedTop, layout.keyboardTop);
  assert.ok(layout.panelBottom < layout.keyboardTop);
  assert.equal(layout.height, layout.maxHeight);
  assert.ok(layout.scroll > 0);
  assert.ok(layout.lastBottom <= layout.panelBottom);
});

test('the system input keyboard remembers its mode and sends the quick keys', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const tapAt = async (selector) => tap(page, await centre(page, selector));
  const output = () => page.eval('fixture.sent.join("")');
  await load({ os: 'macos' });
  await tapAt('.kb-expand');
  for (const [code, label] of [['ControlLeft', '⌃'], ['AltLeft', '⌥'], ['MetaLeft', '⌘']]) {
    assert.equal(await page.eval(`document.querySelector(${lit(onscreenKey(code))}).textContent`), label);
  }
  await tapAt('.kb-ime');
  await page.until("!!document.querySelector('.keypad.ime')", 'IME mode after the viewport timeout');
  assert.equal(await page.eval(`document.querySelector('.kb-ime').textContent`), 'Keyboard');
  assert.equal(await page.eval(`document.querySelector('#kb-ime-tip').textContent`), 'Switch back to the on-screen keyboard');
  const buttons = (row) => page.eval(`[...document.querySelectorAll(${lit(row)})].map((button) => button.textContent)`);
  assert.deepEqual(await buttons('.kb-quick > button'), ['⌘', '⌥', '⌃', '⇧', 'Esc', 'Tab', 'Shift+Tab', 'Ctrl+C', '✥', 'Enter']);
  await tapAt('.kb-quick [data-code="ShiftLeft"]');
  await tapAt('.kb-quick [aria-label="Tab"]');
  await tapAt('.kb-quick [aria-label="Shift+Tab"]');
  await tapAt('.kb-quick [aria-label="Ctrl+C"]');
  await tapAt('.kb-quick [data-joystick]');
  assert.equal(await output(), '\x1b[Z\x1b[Z\x03');
  const stick = await centre(page, '.kb-quick [data-joystick]');
  await touch(page, 'touchStart', [stick]);
  await touch(page, 'touchMove', [[stick[0] - 14, stick[1]]]);
  try {
    await page.until(`fixture.sent.filter((text) => text === ${lit('\x1b[D')}).length >= 2`, 'held arrow repeats');
  } finally {
    await touch(page, 'touchEnd', []);
  }
  await tapAt('.kb-hide');
  assert.equal(await page.eval(`document.querySelector('.kb-expand').ariaLabel`), 'Expand keyboard');
  await tapAt('.kb-expand');
  assert.ok(await page.eval(`document.querySelector('.keypad.ime') && document.activeElement.matches('.typer')`));

  await load({ attach: true, os: 'macos' });
  await page.eval(`fixture.openChannel(); fixture.receive(${lit({ t: 'opened', id: 1 })})`);
  await page.until('fixture.revealed', 'terminal revealed');
  assert.equal(await page.eval(`document.querySelector('.keypad').classList.contains('ime')`), true);
  await assertTypingFocus(page, stageTyping);
  await tap(page, await page.eval('fixture.cell(3, 0)'));
  await assertTypingFocus(page, '.typer');
  await page.eval('fixture.showDesktop()');
  assert.deepEqual(await buttons('.kb-quick .mod'), ['⌘', '⌥', '⌃', '⇧']);
  await tapAt('.kb-quick [data-code="MetaLeft"]');
  assert.equal(await page.eval(`document.querySelector('.kb-quick [data-code="MetaLeft"]').getAttribute('aria-pressed')`), 'true');
  await tapAt('.kb-quick [data-code="Enter"]');
  assert.deepEqual(await page.eval(`fixture.control.filter((m) => m.t === 'k').map(({ c, d }) => [c, d])`),
    [['MetaLeft', true], ['Enter', true], ['Enter', false], ['MetaLeft', false]]);
  await tapAt('.kb-ime');
  assert.equal(await page.eval('document.querySelector(".kb-ime").textContent'), 'Input method');
});

test('compose keeps its draft and uses terminal paste in both orientations', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const { press } = keyboardOf(page);
  const key = async (code, options) => {
    await press(code, true, options);
    await press(code, false, options);
  };
  const enter = async (shift = false) => {
    const event = { code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13, modifiers: shift ? 8 : 0 };
    await page.send('Input.dispatchKeyEvent', { ...event, type: 'keyDown', text: '\r' });
    await page.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  };
  const clickAt = async (selector) => click(page, await centre(page, selector));
  const compose = '.compose-box';
  const textarea = `document.querySelector(${lit(compose + ' textarea')})`;
  const output = () => page.eval('fixture.sent.join("")');
  await load();
  await page.eval(`fixture.openKeyboard(); fixture.write(${lit('\x1b[?2004h')})`);
  await clickAt('.kb-bar .kb-action');
  await page.send('Input.insertText', { text: 'first' });
  await enter();
  await page.send('Input.insertText', { text: 'second' });
  assert.equal(await page.eval(`${textarea}.value`), 'first\nsecond');
  assert.equal(await output(), '');
  assert.equal(await page.eval(`document.querySelector('.compose-box').getBoundingClientRect().bottom
    <= document.querySelector('.keypad').getBoundingClientRect().top`), true);
  assert.deepEqual(await page.eval(`(() => {
    const compose = document.querySelector('.compose-box');
    const input = compose.querySelector('textarea');
    const close = compose.querySelector('.compose-close');
    const paste = compose.querySelector('.compose-actions > button:not(.compose-close, .primary)');
    const edges = (element) => element.getBoundingClientRect();
    const root = document.documentElement;
    return [edges(close).left === edges(input).left,
      edges(compose.querySelector('.primary')).right === edges(input).right,
      edges(close).width === edges(close).height && getComputedStyle(close).backgroundColor === getComputedStyle(paste).backgroundColor,
      parseFloat(getComputedStyle(input, '::placeholder').fontSize) < parseFloat(getComputedStyle(input).fontSize),
      getComputedStyle(root).scrollbarGutter, document.querySelector('.session').clientWidth === innerWidth];
  })()`), [true, true, true, true, 'auto', true], 'the compose controls align with the field in a full-width session');
  await clickAt(compose + ' .compose-close');
  await clickAt('.kb-bar .kb-action');
  assert.equal(await page.eval(`${textarea}.value`), 'first\nsecond');
  assert.equal(await page.eval(`(() => {
    const button = [...document.querySelectorAll(${lit(compose + ' button')})]
      .find((button) => button.textContent === ${q('terminal.pasteOnly')});
    let clicked = false;
    button.addEventListener('click', () => { clicked = true; }, { once: true });
    button.click();
    return clicked;
  })()`), true, 'Paste only received the click');
  await page.until('fixture.sent.length > 0', 'pasted draft');
  assert.equal(await output(), '\x1b[200~first\rsecond\x1b[201~');
  assert.equal(await page.eval(`${textarea}.value`), '');
  await page.send('Input.insertText', { text: 'submit' });
  await clickAt(compose + ' .primary');
  await page.until(`fixture.sent.join('') === ${lit('\x1b[200~first\rsecond\x1b[201~\x1b[200~submit\x1b[201~\r')}`,
    'portrait Send pastes and presses Enter');
  assert.equal(await page.eval(`${textarea}.value`), '');

  await page.metrics(844, 390, true);
  await load();
  assert.equal(await page.eval(`document.querySelector(${lit(compose)}).hidden`), false);
  await clickAt(compose + ' textarea');
  await page.send('Input.insertText', { text: 'line' });
  await enter(true);
  await page.send('Input.insertText', { text: 'another' });
  assert.equal(await output(), '');
  await enter();
  await page.until(`fixture.sent.join('').endsWith(${lit('\r')})`, 'sent draft');
  assert.equal(await output(), 'line\ranother\r');
  assert.equal(await page.eval(`${textarea}.value`), '');
  await key('Escape');
  await assertTypingFocus(page, stageTyping);
});

test('terminal input reports slow acknowledgements and Compose keeps an unconfirmed draft', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const terminal = 'fixture.launchSession.workspace.terminal';
  const status = '[data-terminal-sending]';
  const compose = '.compose-box';
  const draft = `document.querySelector(${lit(compose + ' textarea')})`;
  const send = compose + ' .primary';
  const click = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const message = (frame) => page.eval(`fixture.launchTerminalMessage(${lit(frame)})`);
  const ack = (bytes) => message({ t: 'ack', bytes });
  const visible = `!!document.querySelector(${lit(status + ':not([hidden])')})`;
  const input = (text) => page.eval(`${terminal}.emulator.input(${lit(text)})`);
  const opened = async () => {
    await message({ t: 'opened', id: 7 });
    await page.until(terminal + '.controlsReady', 'terminal attached');
  };
  const start = async () => {
    await load();
    await page.eval(`fixture.launchFromDetail(${lit([{ id: 7 }])})`);
    const choose = '.view-panel .view-row button';
    await page.until(`!!document.querySelector(${lit(choose)})`, 'chooser');
    await click(choose);
    await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === 7)", 'opening terminal');
    await opened();
  };

  await t.test('fast ACKs stay quiet and slow ACKs show until the final byte and minimum display', async () => {
    await start();
    await page.eval(`const badge = document.querySelector(${lit(status)}); window.sendingChanges = [];
      new MutationObserver(() => sendingChanges.push(!badge.hidden)).observe(badge, { attributes: true, attributeFilter: ['hidden'] });
      ${terminal}.emulator.input(${lit('fast')}); fixture.launchTerminalMessage(${lit({ t: 'ack', bytes: 4 })})`);
    await new Promise((resolve) => setTimeout(resolve, 550));
    assert.deepEqual(await page.eval('sendingChanges'), []);

    await page.eval(`window.slowInputAt = performance.now(); ${terminal}.emulator.input(${lit('slow')})`);
    assert.equal(await page.eval(visible), false);
    await page.until(visible, 'slow input status');
    assert.equal(await page.eval(`document.querySelector(${lit(status)}).textContent`), tText('terminal.sending'));
    const appeared = await page.eval(terminal + '.stream.inputShownAt');
    assert.ok(appeared - await page.eval('slowInputAt') >= 500);
    await ack(2);
    assert.equal(await page.eval(visible), true);
    await ack(2);
    assert.equal(await page.eval(visible), true);
    await page.until(`!(${visible})`, 'acknowledgements caught up');
    assert.ok(await page.eval('performance.now()') - appeared >= 300);
    assert.deepEqual(await page.eval('sendingChanges'), [true, false]);

    await input('view change');
    await page.until(visible, 'terminal status before switching views');
    await page.eval("fixture.launchSession.showView('desktop')");
    assert.equal(await page.eval(visible), false);
  });

  await t.test('Compose waits for its own paste ACK and preserves the draft across a channel failure', async () => {
    await start();
    await page.eval('fixture.launchSession.osk.toggle(true)');
    await click('.kb-bar .kb-action');
    await page.send('Input.insertText', { text: 'echo draft' });
    await input('prior');
    await click(send);
    assert.deepEqual(await page.eval('fixture.launchInput.flat()'), [...Buffer.from('priorecho draft\r')]);
    await ack(5);
    assert.equal(await page.eval(draft + '.value'), 'echo draft');
    assert.equal(await page.eval(`document.querySelector(${lit(send)}).disabled`), true);
    await page.until(`document.querySelector(${lit(send)}).textContent === ${q('terminal.sending')}`, 'Compose sending label');
    await ack(2);
    assert.equal(await page.eval(draft + '.value'), 'echo draft');
    await page.eval("fixture.launchChannels.get('terminal').close()");
    assert.equal(await page.eval(visible), false);
    await page.eval("fixture.launchSession.showView('terminal', 7)");
    await page.until("fixture.launchFrames.filter(({ message }) => message.t === 'open' && message.id === 7).length === 2", 'reopened terminal');
    await opened();
    assert.equal(await page.eval(draft + '.value'), 'echo draft');
    await click(send);
    await ack(10);
    assert.equal(await page.eval(draft + '.value'), 'echo draft');
    await ack(1);
    await page.until(draft + ".value === ''", 'Compose cleared after the full paste and Enter');
  });
  assert.deepEqual(page.errors, []);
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
      const bar = document.querySelector('.files-bar');
      const picker = bar.querySelector(${lit(label === 'files.uploadFiles' ? 'input[type=file]:not([webkitdirectory])' : 'input[webkitdirectory]')});
      let opened = false;
      picker.click = () => { opened = true; };
      [...bar.querySelectorAll('button')].find((button) => button.getClientRects().length && button.textContent === ${q('files.upload')}).click();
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

  await page.metrics(390, 844, true);
  await load();
  await page.eval(`fixture.launchFromDetail([], undefined, 'desktop')`);
  await page.until("fixture.launchSession.caps?.has('workspace')", 'unified workspace');
  await page.eval(`fixture.launchSession.showView('files'); fixture.launchSession.note('Transfer', 8000)`);
  const belowToolbar = `(() => {
    const toolbar = document.querySelector('.files-session > .toolbar').getBoundingClientRect();
    const stack = document.querySelector('.files-session > .stack').getBoundingClientRect();
    return toolbar.height > 0 && stack.height > 0 && stack.top > toolbar.bottom;
  })()`;
  assert.equal(await page.eval(belowToolbar), true, 'the portrait Files stack starts below the toolbar');
  await page.eval(`(() => {
    const { toolbar, device } = fixture.launchSession;
    toolbar.isFull = true;
    toolbar.applyFull();
    toolbar.showAi({ ...device, ai: { name: 'Fixture AI' } });
  })()`);
  assert.equal(await page.eval("fixture.launchSession.toolbar.el.classList.contains('shown')"), false);
  assert.equal(await page.eval(belowToolbar), true, 'the Files stack stays below the added AI row');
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
  const pressAt = async (selector) => click(page, await centre(page, selector));
  const pressText = async (selector, label) => click(page, await page.eval(`(() => {
    const button = [...document.querySelectorAll(${lit(selector)})].find((el) => el.textContent === ${q(label)});
    const { x, y, width, height } = button.getBoundingClientRect();
    return [x + width / 2, y + height / 2];
  })()`));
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

test('host window components', { timeout: 90000 }, async (t) => {
  const { page, loadHost, loadSettings } = await launch(t);
  const evalClick = (id) => page.eval(`document.getElementById(${lit(id)}).click()`);
  // A tab that has just arrived or become current is still moving: measure once it rests.
  const tabsSettled = () => page.until(`!document.querySelector('.hbar').getAnimations({ subtree: true })
    .some((animation) => animation instanceof CSSTransition || animation.animationName === 'tab-in')`, 'tabs and title buttons at rest');
  const controls = () => page.eval(`[...document.querySelectorAll(${lit('#settings-fields .setting-row > .tip-text:first-child, #sample, #shortcuts')})]
    .map((control) => control.id)`);
  const mouseClick = async (selector) => click(page, await centre(page, selector));
  const { press } = keyboardOf(page);
  const paneMenuButton = '.pane.focused .pane-label [data-pane-action=pane_more]';
  const paneMenuPanel = '.pane.focused .pane-label [data-pane-action=pane_more] + .menu';
  const key = async (code) => {
    const options = { key: code === 'Space' ? ' ' : code, windowsVirtualKeyCode: { Tab: 9, Enter: 13, Space: 32, Escape: 27, ArrowDown: 40, ArrowUp: 38, Home: 36, End: 35 }[code] };
    await press(code, true, options);
    await press(code, false, options);
  };
  const picker = (name) => `#${name}-label + .dropdown`;
  const button = (name) => `${picker(name)} > button`;
  const menu = (name) => `${picker(name)} .menu`;
  const shown = (name) => page.eval(`[!document.querySelector(${lit(menu(name))}).hidden, document.getElementById('settings').open]`);
  const watchSettingsClose = () => page.eval(`window.settingsClosed = new Promise((resolve) =>
    document.getElementById('settings').addEventListener('close', () => resolve(true), { once: true }));
    true;`);
  const shownValue = (name) => page.eval(`document.querySelector(${lit(button(name) + ' span')}).textContent`);
  const frames = () => page.eval(`bridge.filter((m) => m.cmd === ${lit('send')}).map((m) => JSON.parse(m.data))`);
  const saved = () => page.eval(`bridge.findLast((m) => m.cmd === 'save')?.state.prefs`);
  const openLink = () => page.eval(`bridge.findLast((m) => m.cmd === ${lit('connect')}).id`);
  const controlRequests = () => page.eval("bridge.filter(({ cmd }) => cmd === 'control')");
  const controlId = async () => (await controlRequests()).at(-1).id;
  const shells = [{ id: 'cmd', name: 'Command Prompt' }, { id: 'pwsh', name: 'PowerShell 7' }];
  const snapshot = (current) => ({ t: 'shell-settings', shells, current });
  const reply = (id, message) => page.eval(`terminalControlReply(${lit(id)}, ${lit(JSON.stringify(message))})`);
  const connected = (link) => page.eval(`terminalConnected(${lit(link)})`);
  const choose = (name, value) => page.clickText(menu(name) + ' [role=menuitemradio]', value, { exact: true });

  const panel = { name: 'Office PC', enrolled: true, online: true, remote_access: true, workspaces: [] };
  const macPanel = { screen: true, accessibility: true, full_disk_access: true };
  const mountPanel = (state = {}) => page.eval(`render(${lit({ ...panel, ...state })})`);
  const setup = { page: 'welcome', mode: 'install' };
  const rows = [{ id: 1, name: 'Office PC', here: true, attached: true }];
  const status = () => page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch')`);

  await t.test('panel sign-in moves between text fields and controls keep the field focused', async () => {
    await loadHost('panel', 'en', 380, 700);
    await mountPanel({ enrolled: false, online: false });
    await mouseClick('#user');
    const active = () => page.eval('document.activeElement.id');
    assert.equal(await active(), 'user');
    await key('Tab');
    assert.equal(await active(), 'password');
    await press('ShiftLeft', true);
    await key('Tab');
    await press('ShiftLeft', false);
    assert.equal(await active(), 'user');
    for (const target of ['#lang .lang-btn', '#close']) {
      await mouseClick(target);
      assert.equal(await active(), 'user');
      await assertTypingFocus(page, '#user');
    }
  });

  await t.test('setup Enter invokes each available main action and Tab stays put', async () => {
    await loadHost('setup', 'en', 500, 520);
    for (const [step, cmd] of [['welcome', 'install'], ['installed', 'install'], ['uninstall', 'uninstall'], ['working', null], ['done', 'finish'], ['failed', 'retry']]) {
      await page.eval(`render({ page: ${lit(step)}, mode: 'install', steps: [] }); bridge.length = 0;`);
      await key('Tab');
      await key('Space');
      await assertTypingFocus(page, 'body');
      assert.equal(await page.eval('bridge.length'), 0, step);
      await key('Enter');
      assert.deepEqual(await page.eval('bridge.map(({ cmd }) => cmd)'), cmd ? [cmd] : [], step);
    }
  });

  await t.test('Settings keeps shortcut recording at the window and answers Enter and Escape', async () => {
    await loadSettings('en', 800, 500);
    for (const dismiss of ['Enter', 'Escape']) {
      await mouseClick('#gear');
      await assertTypingFocus(page, '#settings');
      await page.eval("document.querySelector('#shortcuts [data-shortcut-action=right]').scrollIntoView({ block: 'nearest' })");
      await mouseClick('#shortcuts [data-shortcut-action=right]');
      await assertTypingFocus(page, '#settings');
      const recording = await page.eval("document.querySelector('#shortcuts [data-shortcut-action=right]').textContent");
      await mouseClick(button('font'));
      assert.deepEqual(await shown('font'), [true, true]);
      await key('Escape');
      assert.deepEqual(await shown('font'), [false, true]);
      assert.equal(await page.eval("document.querySelector('#shortcuts [data-shortcut-action=right]').textContent"), recording);
      await press('ShiftLeft', true);
      await key('Tab');
      await press('ShiftLeft', false);
      assert.equal((await saved()).bindings.right, 'Shift+Tab');
      await watchSettingsClose();
      await key(dismiss);
      assert.equal(await page.eval("document.getElementById('settings').open"), false);
      await assertTypingFocus(page, 'body');
      // The close event dismisses menus asynchronously, so let it finish before reopening Settings.
      await page.eval('settingsClosed');
    }
  });

  await t.test('control and transfer strips use equal visible insets', async () => {
    const inset = async (first, last) => {
      const [left, right, spacing] = await page.eval(`(() => {
        const bar = document.getElementById('bar');
        const box = bar.getBoundingClientRect();
        const bounds = (selector) => document.querySelector(selector).getBoundingClientRect();
        return [bounds(${lit(first)}).left - box.left, box.right - bounds(${lit(last)}).right,
          parseFloat(getComputedStyle(bar).getPropertyValue('--s2'))];
      })()`);
      assert.deepEqual([left, right], [spacing, spacing], first);
      return left;
    };
    await loadHost('overlay', 'en', 560, 160);
    await page.eval("setState({ person: 'Alex' })");
    const left = await inset('#person .warning svg', '#end');
    await page.eval("document.querySelector('#person .warning').click()");
    assert.equal(await page.eval("document.querySelector('#tip span').getBoundingClientRect().left"), left);
    await page.eval("hideTip(); setState({ ai: 'Deskway' })");
    await inset('#ai-row .warning svg', '#stop-ai');
    await page.eval("setState({ person: 'Alex', ai: 'Deskway' })");
    await inset('#person .warning svg', '#end');
    await inset('#ai-row .warning svg', '#stop-ai');
    await loadHost('transfer', 'en', 560, 160);
    await page.eval("setNote({ text: 'Receiving 2 files' })");
    await inset('#note', '#note');
    await page.eval("setNote({ text: 'Received 2 files', folder: true })");
    await inset('#note', '#folder');
  });

  for (const lang of ['en', 'zh-Hans', 'zh-Hant']) await t.test(`control strip text fits in ${lang}`, async () => {
    await loadHost('overlay', lang, 560, 160);
    await page.eval(`setState({ person: 'Alex'.repeat(80), ai: 'Deskway'.repeat(80) });
      setNote({ text: t('note.receiving.one', { n: 1, p: 40 }) });
      document.querySelector('#person .warning').click();
      document.fonts.ready.then(() => true)`);
    const sizes = await page.eval(`['text', 'ai', 'note', 'tip'].map((id) => {
      const el = document.getElementById(id);
      return { id, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight };
    })`);
    for (const { id, clientHeight, scrollHeight } of sizes) {
      assert.ok(clientHeight > 0 && scrollHeight <= clientHeight, `${id}: scroll height ${scrollHeight}, client height ${clientHeight}`);
    }
    assert.deepEqual(await page.eval("[...document.querySelectorAll('.who')].map((row) => row.offsetHeight)"), [32, 32]);
    assert.deepEqual(await page.eval(`['text', 'ai'].map((id) => {
      const el = document.getElementById(id);
      return [el.scrollWidth > el.clientWidth, getComputedStyle(el).textOverflow];
    })`), [[true, 'ellipsis'], [true, 'ellipsis']]);
  });

  const surfaces = [
    { name: 'panel', load: async () => { await loadHost('panel', 'en', 380, 700); await mountPanel(); }, controls: ['close'] },
    { name: 'setup', load: async () => { await loadHost('setup', 'en', 500, 520); await page.eval(`render(${lit(setup)})`); }, controls: ['close'] },
    { name: 'terminal', load: () => loadSettings('en', 800, 500), controls: ['minimize', 'maximize', 'window-close'] },
    { name: 'terminal on macOS', load: async () => { await loadSettings('en', 800, 500); await page.eval('initShell({ mac: true, inset: 72 })'); }, controls: [] },
  ];
  for (const { name, load, controls } of surfaces) await t.test(`${name} uses inset window buttons`, async () => {
    await load();
    const actual = await page.eval(`[...document.querySelectorAll('.window-buttons > button')].flatMap((button) => {
      const rect = button.getBoundingClientRect();
      if (!rect.width) return [];
      const icon = [...button.querySelectorAll('svg')].find((e) => e.getBoundingClientRect().width);
      return [{ id: button.id, margin: innerWidth - rect.right, size: [rect.width, rect.height],
        icon: [icon.getBoundingClientRect().width, icon.getAttribute('stroke-width')],
        radius: getComputedStyle(button).borderRadius, label: !!button.getAttribute('aria-label') }];
    })`);
    await key('Tab');
    await assertTypingFocus(page, 'body');
    assert.deepEqual(actual.map(({ id }) => id), controls);
    for (const button of actual) {
      assert.ok(button.margin >= 8);
      assert.deepEqual(button.size, [32, 32]);
      assert.deepEqual(button.icon, [12, '1']);
      assert.equal(button.radius, '4px');
      assert.equal(button.label, true);
      const selector = '#' + button.id;
      const [x, y] = await hover(page, selector);
      await page.until(`document.querySelector(${lit(selector)}).matches(':hover') &&
        getComputedStyle(document.querySelector(${lit(selector)})).backgroundColor !== 'rgba(0, 0, 0, 0)'`, 'shared window-button hover');
    }
  });

  await t.test('the macOS panel aligns its title and drag region with the native controls', async () => {
    await loadHost('panel', 'en', 380, 700);
    const inset = 76;
    await page.eval(`setPanelTrafficInset(${lit(inset)})`);
    await mountPanel({ mac: macPanel });
    await page.until("bridge.some((m) => m.cmd === 'drag-region' && m.rect)", 'macOS panel drag region');
    const layout = await page.eval(`(() => {
      const bounds = (selector) => document.querySelector(selector).getBoundingClientRect();
      const title = bounds('#title');
      const area = bounds('.head-text');
      const language = bounds('#lang .lang-btn');
      const drag = bridge.findLast((m) => m.cmd === 'drag-region');
      return { titleLeft: title.left, titleCenter: (title.top + title.bottom) / 2,
        drag, area: [area.left, area.top, area.right, area.bottom],
        languageLeft: language.left, languageCenter: (language.top + language.bottom) / 2,
        languageRightGap: innerWidth - language.right,
        customButtons: [...document.querySelectorAll('.window-buttons > button')].filter((el) => el.offsetWidth).length };
    })()`);
    assert.equal(layout.customButtons, 0);
    assert.equal(layout.titleLeft, inset + 4, 'the title keeps a little more room after the lights');
    assert.equal(layout.titleCenter, 26, 'the title line sits 8 below the top, on every system');
    assert.equal(layout.drag.title_center, layout.titleCenter);
    assert.deepEqual(layout.drag.rect, layout.area);
    assert.equal(layout.drag.rect[0], inset + 4);
    assert.ok(layout.drag.rect[2] <= layout.languageLeft);
    assert.equal(layout.languageRightGap, 8);
    assert.ok(Math.abs(layout.languageCenter - layout.titleCenter) <= 0.5);
  });

  await t.test('the panel header alone sets the distance to whatever shows first under it', async () => {
    await loadHost('panel', 'en', 380, 700);
    const running = { service: true, service_running: true, service_checked: true };
    const states = {
      'signed out': { enrolled: false, online: false },
      'AI client': { ...running, ai_client: 'Claude Code', ai_allowed: true },
      'workspace session': { ...running, workspaces: [{ id: 'w1', name: 'Laptop' }] },
      'remote off': { ...running, remote_access: false },
      'service stopped': { ...running, service_running: false },
      'settings heading': { ...running, mac: macPanel },
      'problem': { ...running, online: false, problem: 'Cannot reach the server.' },
      'macOS permissions': { ...running, mac: { screen: false, accessibility: false, full_disk_access: false } },
    };
    for (const [name, state] of Object.entries(states)) {
      await mountPanel(state);
      // From the header's last line to the first thing drawn under it, through the groups that hold it.
      const gap = await page.eval(`(() => {
        const shown = (el) => [...el.children].find((e) => e.getClientRects().length && e.getBoundingClientRect().height);
        const head = document.querySelector('#home > .head');
        const last = [...head.children].filter((e) => e.getClientRects().length).at(-1).getBoundingClientRect().bottom;
        let el = shown(document.querySelector('#home .main'));
        while (['login', 'running', 'mac-permissions', 'workspace-sessions'].includes(el.id)) el = shown(el);
        return el.getBoundingClientRect().top - last;
      })()`);
      assert.equal(gap, 16, name);
    }
  });

  for (const { name, load } of surfaces.filter(({ name }) => ['panel', 'setup', 'terminal'].includes(name))) {
    await t.test(`${name} menus dismiss without moving focus`, async () => {
      await load();
      if (name === 'terminal') await status();
      const trigger = name === 'terminal' ? paneMenuButton : '#lang .lang-btn';
      const open = () => page.eval(`document.querySelector(${lit(trigger)}).getAttribute('aria-expanded') === 'true'`);
      await page.eval('window.beforeMenu = document.activeElement');
      await mouseClick(trigger);
      assert.equal(await open(), true);
      await assertTypingFocus(page, 'body');
      for (const close of [() => key('Escape'), () => click(page, [20, 180])]) {
        await close();
        assert.equal(await open(), false);
        assert.equal(await page.eval('document.activeElement === beforeMenu'), true);
        await mouseClick(trigger);
      }
    });
  }

  const bindTerminal = async (link, id) => {
    await connected(link);
    for (const message of [{ t: 'bound', id, shell: 'Git Bash' }, { t: 'attach-ready', id }, { t: 'opened', id, replay: 0 }]) {
      await page.eval(`terminalMessage(${lit(link)}, false, ${lit(lit(message))})`);
    }
    return link;
  };

  const terminalConfirmation = async (height = 500) => {
    await loadSettings('en', 800, height);
    await status();
    return bindTerminal(await openLink(), 1);
  };

  await t.test('host terminal controls leave focus in the current typing place', async () => {
    await terminalConfirmation();
    const tab = '#tabs [aria-selected="true"]';
    const tabClose = tab + ' .tab-close';
    const emulator = '.pane.focused .xterm-helper-textarea';
    const active = (selector) => page.eval(`document.activeElement.matches(${lit(selector)})`);
    const ring = (selector) => page.eval(`document.querySelector(${lit(selector)}).matches(':focus-visible')`);
    const dialogOpen = (id) => page.eval(`document.getElementById(${lit(id)}).open`);
    const expanded = (selector) => page.eval(`document.querySelector(${lit(selector)}).getAttribute('aria-expanded') === 'true'`);
    await page.until(`document.activeElement.matches(${lit(emulator)})`, 'focused emulator');

    await mouseClick(tabClose);
    assert.equal(await dialogOpen('confirm'), true);
    await key('Escape');
    assert.equal(await dialogOpen('confirm'), false);
    assert.equal(await active(emulator), true);
    assert.equal(await ring(tabClose), false);

    await mouseClick(paneMenuButton);
    assert.equal(await expanded(paneMenuButton), true);
    await key('Escape');
    assert.equal(await expanded(paneMenuButton), false);
    assert.equal(await active(emulator), true);
    assert.equal(await ring(paneMenuButton), false);

    await mouseClick('#gear');
    assert.equal(await dialogOpen('settings'), true);
    const font = button('font');
    await page.eval('window.focusBeforePicker = document.activeElement');
    await mouseClick(font);
    assert.equal(await expanded(font), true);
    await key('Escape');
    assert.deepEqual(await shown('font'), [false, true]);
    assert.equal(await page.eval('document.activeElement === focusBeforePicker'), true);
    assert.equal(await ring(font), false);
    await mouseClick(font);
    await mouseClick(menu('font') + ' [role=menuitemradio]:nth-child(2)');
    assert.deepEqual(await shown('font'), [false, true]);
    assert.equal(await page.eval('document.activeElement === focusBeforePicker'), true);
    assert.equal(await ring(font), false);
    await key('Escape');
    await page.until("!document.getElementById('settings').open", 'settings dismissed');
    assert.equal(await active(emulator), true);
    assert.equal(await ring('#gear'), false);

    await mouseClick('#gear');
    await click(page, [8, 240]);
    assert.equal(await dialogOpen('settings'), false);
    assert.equal(await active(emulator), true);
    assert.equal(await ring('#gear'), false);

    await key('Tab');
    assert.equal(await active(emulator), true);
    assert.equal(await dialogOpen('confirm'), false);
    await assertTypingFocus(page, hostTerminalTyping);
  });

  await t.test('closing the window leaves its split terminals running and closing the tab ends both', async () => {
    const first = await terminalConfirmation();
    await mouseClick('.pane.focused [data-pane-action=right]');
    const second = await openLink();
    await page.eval(`setTerminalStatus(${lit([...rows, { id: 2, here: true, attached: true }])}, false, 'epoch')`);
    await bindTerminal(second, 2);
    const terminations = () => page.eval(`bridge.filter((m) => m.cmd === 'send' && !m.binary &&
      JSON.parse(m.data).t === 'terminate').map(({ id }) => id)`);

    await evalClick('window-close');
    assert.equal(await page.eval("bridge.at(-1).cmd"), 'close');
    assert.deepEqual(await terminations(), []);
    assert.equal(await page.eval("bridge.findLast((m) => m.cmd === 'save').state.layout.tabs[0].tree.second"), '2');

    // The fixture records window-close IPC without tearing down the webview.
    await mouseClick('#tabs [aria-selected=true] .tab-close');
    assert.match(await page.eval("$('detail').textContent"), /end 2 terminals/);
    await evalClick('confirm-action');
    assert.deepEqual(await terminations(), [first, second]);
  });

  await t.test('terminal close confirmation can be disabled for pane and tab buttons and shortcuts', async () => {
    for (const [target, shortcut] of [
      ['.pane-label [data-pane-action=close_pane]'],
      ['.tab-close'],
      [null, 'altKey'],
      [null, 'ctrlKey'],
    ]) {
      await terminalConfirmation();
      await evalClick('gear');
      assert.equal(await page.eval("$('confirm-terminal-close').getAttribute('aria-checked')"), 'true');
      await evalClick('confirm-terminal-close');
      assert.equal(await page.eval("$('confirm-terminal-close').getAttribute('aria-checked')"), 'false');
      assert.equal((await saved()).confirmTerminalClose, false);
      await key('Escape');
      if (target) await mouseClick(target);
      else await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true, code: 'KeyW', shiftKey: true, ${shortcut}: true,
      }))`);
      assert.equal(await page.eval("$('confirm').open"), false);
      assert.equal((await frames()).filter(({ t }) => t === 'terminate').length, 1);
    }
  });

  await t.test('a takeover that wins during tab close can be reopened from the sidebar', async () => {
    const remote = [{ ...rows[0], here: false, name: 'Remote', holder_rev: 2 }];
    const update = () => page.eval(`setTerminalStatus(${lit(remote)}, false, 'epoch', ${lit([otherGroup])})`);
    const tabCount = () => page.eval("$('tabs').children.length");
    for (const statusFirst of [true, false]) {
      const link = await terminalConfirmation();
      await mouseClick('#tabs [aria-selected=true] .tab-close');
      await evalClick('confirm-action');
      if (statusFirst) await update();
      await page.eval(`terminalMessage(${link}, false, ${lit(lit({ t: 'detached', reason: 'taken' }))})`);
      if (!statusFirst) await update();
      assert.equal(await tabCount(), 0);
      await page.eval("document.querySelector('[data-group-terminal=\"1\"]').click()");
      await update();
      assert.equal(await tabCount(), 1);
    }
  });

  await t.test('an interrupted tab close reconciles any surviving terminal after reconnecting', async () => {
    await terminalConfirmation();
    await mouseClick('#tabs [aria-selected=true] .tab-close');
    await evalClick('confirm-action');
    assert.equal(await page.eval("$('tabs').children.length"), 0);
    await page.eval("setTerminalStatus(null, false, 'epoch')");
    await status();
    assert.equal(await page.eval("$('tabs').children.length"), 1);
  });

  await t.test('panel local-service dialog cancels with Enter and Escape', async () => {
    await loadHost('panel', 'en', 380, 700);
    await mountPanel({ local: { state: { phase: 'off', available: true } } });
    const visible = () => page.eval("!document.getElementById('local-overlay').hidden");
    for (const dismiss of ['Enter', 'Escape']) {
      await mouseClick('#local-start');
      assert.equal(await visible(), true);
      await assertTypingFocus(page, 'body');
      await key(dismiss);
      assert.equal(await visible(), false);
      await assertTypingFocus(page, 'body');
    }
  });

  for (const [name, trigger, dismiss, show, answer] of [
    ['remote', '#remote-yes', '#remote-no',
      () => mountPanel({ remote_confirmation: { account: 'Test account', server: 'https://deskway.example' } }), 'remote-answer'],
    ['quit', '#quit-yes', '#quit-no', () => mountPanel({ quit_confirmation: true }), 'quit-answer'],
    ['terminal', '#confirm-action', '#confirm-cancel',
      () => page.eval(`document.querySelector('#panes .pane-label [data-pane-action=close_pane]').click()`), null],
  ]) await t.test(`${name} confirmation handles yes, no, Enter, and Escape`, async () => {
    const terminal = name === 'terminal';
    const dialog = terminal ? '#confirm' : `#${name}-dialog`;
    const open = () => page.eval(`document.querySelector(${lit(dialog)}).open`);
    for (const [selector, allow] of [[dismiss, false], ['Escape', false], ['Enter', false], [trigger, true]]) {
      if (terminal) await terminalConfirmation();
      else await loadHost('panel', 'en', 380, 700);
      if (selector === 'Escape' && name !== 'remote') {
        const opener = terminal ? paneMenuButton : '#lang .lang-btn';
        const expanded = () => page.eval(`document.querySelector(${lit(opener)}).getAttribute('aria-expanded')`);
        if (!terminal) await mountPanel();
        await mouseClick(opener);
        assert.equal(await expanded(), 'true');
        if (terminal) {
          await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {
            bubbles: true, code: 'KeyW', altKey: true, shiftKey: true,
          }))`);
        } else await show();
        assert.equal(await expanded(), 'false');
      } else await show();
      assert.equal(await open(), true);
      await assertTypingFocus(page, dialog);
      if (selector.startsWith('#')) await mouseClick(selector);
      else await key(selector);
      if (terminal) {
        assert.equal(await open(), false);
        assert.equal((await frames()).some(({ t }) => t === 'terminate'), allow);
      } else {
        assert.equal(await open(), true);
        assert.deepEqual(await page.eval(`bridge.filter((message) => message.cmd === ${lit(answer)})`), [{ cmd: answer, allow }]);
        await mountPanel();
        assert.equal(await open(), false);
      }
    }
  });

  // The page's own rule is a module script that can run after the fixture says it is ready, so
  // wait for it and read the outcome when the event bubbles to the window, after every handler.
  const observeContextMenu = async () => {
    await page.until("document.readyState !== 'loading'", 'page modules');
    return page.eval(`
      window.contextMenus = [];
      window.addEventListener('contextmenu', (event) => contextMenus.push(event.defaultPrevented));
      true;
    `);
  };
  const rightClick = async (target, allowed = false) => {
    const before = await page.eval('contextMenus.length');
    const point = typeof target === 'string' ? await centre(page, target) : target;
    await click(page, point, 'right');
    assert.deepEqual(await page.eval(`contextMenus.slice(${before})`), [!allowed], String(target));
    return point;
  };
  const terminalMenu = '#terminal-context-menu';
  const menuOpen = () => page.eval(`document.querySelector(${lit(terminalMenu)}).matches(':popover-open')`);

  const selectAll = async () => {
    // Specify Chrome's editing command so the same shortcut is exercised on every test OS.
    await page.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown', code: 'KeyA', key: 'a', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['SelectAll'],
    });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyA', key: 'a', modifiers: 2 });
  };
  const selection = () => page.eval('getSelection().toString()');
  const selectionEvents = (selector) => page.eval(`['selectstart', 'dragstart'].map((type) =>
    document.querySelector(${lit(selector)}).dispatchEvent(new Event(type, { bubbles: true, cancelable: true })))`);
  const dragText = async (selector) => {
    const [left, right, y] = await page.eval(`(() => {
      const text = document.querySelector(${lit(selector)});
      text.scrollIntoView({ block: 'nearest' });
      const range = document.createRange();
      range.selectNodeContents(text);
      const rect = range.getClientRects()[0];
      return [rect.left + 1, rect.right - 1, rect.top + rect.height / 2];
    })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: left, y });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: left, y, button: 'left', buttons: 1, clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (left + right) / 2, y, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: right, y, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: right, y, button: 'left', clickCount: 1 });
  };
  const assertUiText = async (selector) => {
    await page.until("document.readyState === 'complete'", 'host page modules');
    assert.deepEqual(await selectionEvents(selector), [false, false], selector);
    await dragText(selector);
    assert.equal(await selection(), '', `${selector} drag`);
    await selectAll();
    assert.equal(await selection(), '', `${selector} Ctrl+A`);
  };
  const assertInputSelection = async (selector) => {
    await page.eval(`document.querySelector(${lit(selector)}).focus()`);
    await page.send('Input.insertText', { text: 'editable text' });
    await selectAll();
    const selected = await page.eval(`(() => {
      const input = document.querySelector(${lit(selector)});
      return input.value.slice(input.selectionStart, input.selectionEnd);
    })()`);
    assert.equal(selected, 'editable text');
    assert.deepEqual(await selectionEvents(selector), [true, true], selector);
  };
  // Setup and the overlay have no text fields. Exercise the shared field exception in each page.
  const assertFixtureInput = async () => {
    await page.eval("document.body.append(Object.assign(document.createElement('input'), { id: 'fixture-input' }))");
    await assertInputSelection('#fixture-input');
  };

  await t.test('panel UI text stays unselected while fields and problem notes can be selected', async () => {
    await loadHost('panel', 'en', 380, 700);
    await assertUiText('#loading > span:last-child');
    await mountPanel({ problem: 'Test problem details' });
    await dragText('#problem');
    assert.equal(await selection(), 'Test problem details');
    assert.deepEqual(await selectionEvents('#problem'), [true, true]);
    await page.eval('getSelection().removeAllRanges()');
    await mountPanel({ autostart: true });
    await assertUiText('#autostart-label');
    await mouseClick('#autostart');
    await assertUiText('#autostart-confirm p');
    await mouseClick('#autostart-no');
    await mountPanel({ local: { state: { phase: 'off', available: true } } });
    await mouseClick('#local-start');
    await assertUiText('#local-title');
    await mouseClick('#local-cancel');
    await mountPanel({ remote_confirmation: { account: 'Test account', server: 'https://deskway.example' } });
    await assertUiText('#remote-body');
    await mountPanel({ quit_confirmation: true });
    await assertUiText('#quit-dialog h2');
    await mountPanel({ mac: { ...macPanel, screen: false } });
    await assertUiText('#permission-request');
    await mountPanel({ enrolled: false, online: false });
    await assertUiText('#login-help');
    await assertInputSelection('#user');
  });

  await t.test('setup UI text stays unselected and allows input selection', async () => {
    await loadHost('setup', 'en', 500, 550);
    for (const step of ['welcome', 'installed', 'uninstall', 'working', 'done', 'failed']) {
      await page.eval(`render(${lit({ ...setup, page: step, steps: [] })})`);
      await assertUiText('#main h1');
    }
    await assertFixtureInput();
  });

  await t.test('overlay UI text stays unselected and allows input selection', async () => {
    await loadHost('overlay', 'en', 560, 180);
    await page.eval(`setState(${lit({ person: 'Alex', ai: 'Deskway' })})`);
    await assertUiText('#text');
    await assertUiText('#ai');
    await loadHost('transfer', 'en', 560, 180);
    await page.eval(`setNote(${lit({ text: 'Receiving 2 files' })})`);
    await assertUiText('#note');
    await assertFixtureInput();
  });

  await t.test('terminal window UI text stays unselected and search text can be selected', async () => {
    await terminalConfirmation();
    for (const selector of ['#brand', '.tab-title', '.pane-label .pane-number']) {
      assert.deepEqual(await selectionEvents(selector), [false, false], selector);
    }
    await mouseClick(paneMenuButton);
    assert.deepEqual(await selectionEvents(paneMenuPanel + ' .menu-item'), [false, false]);
    await key('Escape');
    await evalClick('gear');
    for (const selector of ['#settings-title', '#sample', '#restore']) {
      assert.deepEqual(await selectionEvents(selector), [false, false], selector);
    }
    await assertUiText('#history-label');
    await key('Escape');
    await mouseClick('.pane-label [data-pane-action=close_pane]');
    await assertUiText('#detail');
    await key('Escape');
    await press('ControlLeft', true);
    await press('ShiftLeft', true);
    await key('KeyF');
    await press('ShiftLeft', false);
    await press('ControlLeft', false);
    const searchInput = '.terminal-search input';
    await page.until(`!!document.querySelector(${lit(searchInput)})`, 'host terminal search');
    await assertInputSelection(searchInput);
  });

  await t.test('host context menus are suppressed outside editable text and the emulator', async () => {
    for (const [name, prepare, targets] of [
      ['panel', () => mountPanel({ enrolled: false, online: false }), [['#close', false], ['#user', true], ['#password', true]]],
      ['setup', () => page.eval(`render(${lit(setup)})`), [['#go', false]]],
      ['overlay', () => page.eval("setState({ person: 'Alex' })"), [['#bar', false]]],
    ]) {
      await loadHost(name, 'en', 500, 550);
      await prepare();
      await observeContextMenu();
      for (const [selector, allowed] of targets) await rightClick(selector, allowed);
      assert.equal(await page.eval("!!document.querySelector('.menu:not([hidden])')"), false);
    }

    await terminalConfirmation();
    await observeContextMenu();
    for (const selector of ['#brand', '#tabs .tab-title', '.pane-label .pane-number']) {
      await rightClick(selector);
      assert.equal(await menuOpen(), false);
    }
    await evalClick('gear');
    await rightClick('#settings-title');
    assert.equal(await menuOpen(), false);
    await key('Escape');
    await mouseClick('.pane-label [data-pane-action=close_pane]');
    await rightClick('#question');
    assert.equal(await menuOpen(), false);
    await key('Escape');
  });

  await t.test('the terminal context menu uses the clicked pane, current hints and pointer dismissal', async () => {
    const first = await terminalConfirmation(620);
    const say = (link, message) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify(message))})`);
    const write = (link, value) => page.eval(`terminalMessage(${lit(link)}, true, ${lit(Buffer.from(value).toString('base64'))})`);
    const status = (...ids) => page.eval(`setTerminalStatus(${lit(ids.map((id) => ({ id, here: true, attached: true })))}, false, 'epoch')`);
    const bound = async (id) => {
      const link = await openLink();
      await connected(link);
      await say(link, { t: 'bound', id });
      await status(...Array.from({ length: id }, (_, i) => i + 1));
      await say(link, { t: 'attach-ready', id });
      await say(link, { t: 'opened', id, replay: 0 });
      return link;
    };
    const menuItem = (index) => terminalMenu + ' > button:nth-of-type(' + index + ')';
    const current = () => page.eval("document.querySelector('.pane.focused .pane-label .pane-number').textContent");
    const physicalFocus = () => page.eval('document.activeElement.matches(".pane.focused .xterm-helper-textarea")');
    const inputFrom = (link) => page.eval(`bridge.filter((m) => m.cmd === 'send' && m.binary && m.id === ${lit(link)}).map((m) => atob(m.data)).join('')`);

    await mouseClick('#gear');
    await page.eval("document.querySelector('#shortcuts [data-shortcut-action=copy]').scrollIntoView({ block: 'nearest' })");
    await mouseClick('#shortcuts [data-shortcut-action=copy]');
    await press('ControlLeft', true);
    await press('AltLeft', true);
    await press('KeyK', true);
    await press('KeyK', false);
    await press('AltLeft', false);
    await press('ControlLeft', false);
    // Settings' close handler dismisses menus. Wait for it before opening the context menu.
    await watchSettingsClose();
    await key('Escape');
    await page.eval('settingsClosed');

    await observeContextMenu();
    const outsideText = await page.eval(`(() => {
      const rect = document.querySelector('.pane .xterm-screen').getBoundingClientRect();
      return [rect.left + 24, rect.top + 24];
    })()`);
    const point = await rightClick(outsideText);
    assert.equal(await menuOpen(), true);
    const [left, top] = await page.eval(`[parseFloat(document.querySelector(${lit(terminalMenu)}).style.left),
      parseFloat(document.querySelector(${lit(terminalMenu)}).style.top)]`);
    assert.ok(Math.abs(left - point[0]) <= 1 && Math.abs(top - point[1]) <= 1);
    assert.deepEqual(await page.eval(`[...document.querySelector(${lit(terminalMenu)}).children].map((el) =>
      el.matches('button') ? [el.firstElementChild.textContent, el.lastElementChild.textContent, el.disabled]
        : el.matches('.menu-sep') ? 'separator' : [el.firstElementChild.textContent, el.firstElementChild.disabled])`),
      [['Copy', 'Ctrl+Alt+K', true], ['Paste', 'Ctrl+Shift+V', false], ['Search', 'Ctrl+Shift+F', false],
        'separator', ['Split right', 'Alt+Shift+D', false], ['Split down', 'Alt+Shift+E', false],
        ['Zoom pane', 'Alt+Shift+Z', true],
        'separator', ['Rename', 'Rename', false], ['Move to another tab', true], ['Move to a new tab', 'Move to a new tab', true],
        'separator', ['Close pane', 'Alt+Shift+W', false]]);
    const separators = await page.eval(`[...document.querySelectorAll(${lit(terminalMenu + ' .menu-sep')})]
      .map((el) => el.getBoundingClientRect().height)`);
    assert.equal(separators.length, 3);
    assert.ok(separators.every((height) => height > 0), 'both menu separators have height');
    await assertTypingFocus(page, hostTerminalTyping);
    assert.equal(await physicalFocus(), true, 'opening the menu keeps focus in the terminal');
    assert.ok(await page.eval(`Number(getComputedStyle(document.querySelector(${lit(menuItem(1))})).opacity) < 1`));
    const at = await centre(page, menuItem(1));
    assert.equal(await page.eval(`document.elementFromPoint(...${lit(at)})?.closest('button')
      === document.querySelector(${lit(menuItem(1))})`), true, 'the press hits disabled Copy');
    await click(page, at);
    assert.equal(await physicalFocus(), true, 'pressing disabled Copy keeps focus in the terminal');
    assert.equal(await page.eval("bridge.some((m) => m.cmd === 'copy')"), false);
    assert.equal(await menuOpen(), true);
    await key('ArrowDown');
    await key('Tab');
    assert.equal(await physicalFocus(), true, 'Tab keeps focus in the terminal');
    const keys = await inputFrom(first);
    assert.ok(keys.includes('\t'), 'Tab reaches the terminal: ' + JSON.stringify(keys));
    assert.equal(await menuOpen(), true);
    assert.equal(await physicalFocus(), true);
    await key('Escape');
    assert.equal(await menuOpen(), false);
    assert.equal(await physicalFocus(), true);
    assert.ok(!(await inputFrom(first)).endsWith('\x1b'), 'Escape stays with the menu');

    await write(first, 'Copy from this pane');
    const rendered = ".pane .xterm-rows > div:first-child";
    await page.until(`document.querySelector(${lit(rendered)})?.textContent.includes('Copy from this pane')`, 'test output is visible');
    const [x, y] = await page.eval(`(() => {
      const rect = document.querySelector(${lit(rendered)}).getBoundingClientRect();
      return [rect.left + 4, rect.top + rect.height / 2];
    })()`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 3 });
    }
    // On Linux xterm selects its helper textarea for the primary selection. Read the document range.
    assert.equal(await page.eval(`(() => {
      const selection = getSelection();
      return selection.rangeCount ? selection.getRangeAt(0).toString() : '';
    })()`), '', 'xterm leaves rendered UI text unselected');
    await press('ControlLeft', true);
    await press('AltLeft', true);
    await key('KeyK');
    await press('AltLeft', false);
    await press('ControlLeft', false);
    assert.deepEqual(await page.eval("bridge.filter(({ cmd }) => cmd === 'copy').map(({ text }) => text.trim())"),
      ['Copy from this pane']);
    await rightClick('.pane .xterm-screen');
    assert.equal(await page.eval(`document.querySelector(${lit(menuItem(1))}).disabled`), false);
    await mouseClick(menuItem(1));
    assert.equal(await page.eval("bridge.findLast((m) => m.cmd === 'copy').text.trim()"), 'Copy from this pane');
    assert.equal(await physicalFocus(), true);
    await write(first, '\x1b]52;c;' + Buffer.from('Copied by a program 你好').toString('base64') + '\x07');
    await page.until("bridge.findLast((m) => m.cmd === 'copy').text === 'Copied by a program 你好'", 'a program copies with OSC 52');

    await rightClick('.pane .xterm-screen');
    await mouseClick(menuItem(4));
    const second = await bound(2);
    assert.equal(await current(), '#2');
    const firstScreen = '.pane:not(.focused) .xterm-screen';
    await rightClick(firstScreen);
    assert.equal(await current(), '#1');
    await mouseClick(menuItem(2));
    assert.equal(await page.eval("bridge.findLast((m) => m.cmd === 'paste')?.id"), first);
    await mouseClick('.pane:not(.focused) .xterm-screen');
    assert.equal(await current(), '#2');
    await page.eval(`terminalPaste(${first}, 'Pasted into the clicked pane')`);
    assert.ok((await inputFrom(first)).endsWith('Pasted into the clicked pane'));
    assert.equal(await inputFrom(second), '');
    assert.equal(await current(), '#2');

    await mouseClick('.pane:not(.focused) .xterm-screen');
    const firstFocused = '.pane.focused .xterm-screen';
    await rightClick(firstFocused);
    await mouseClick(menuItem(3));
    assert.equal(await page.eval("document.activeElement.matches('#pane-area .terminal-search input')"), true);
    await key('Escape');
    await rightClick(firstFocused);
    await page.clickText(terminalMenu + ' > button > span', 'Close pane', { exact: true });
    const question = () => page.eval("document.getElementById('question').textContent");
    assert.equal(await page.eval("document.getElementById('confirm').open"), true);
    const contextQuestion = await question();
    await key('Enter');
    await mouseClick('.pane.focused .pane-label [data-pane-action=close_pane]');
    assert.equal(await question(), contextQuestion);
    await key('Escape');

    await rightClick(firstFocused);
    await mouseClick(menuItem(5));
    await bound(3);
    assert.equal(await page.eval("document.querySelector('.split.right > .split.down .pane-label .pane-number').textContent"), '#1');

    const tracking = '\x1b[?1000h\x1b[?1006h';
    await write(first, tracking);
    await page.until(`bridge.some((m) => m.cmd === 'send' && !m.binary && m.id === ${lit(first)} &&
      JSON.parse(m.data).t === 'ack' && JSON.parse(m.data).bytes === ${tracking.length})`, 'terminal set pointer tracking');
    await rightClick('.split.down .pane:first-child .xterm-screen');
    assert.equal(await menuOpen(), false);
    assert.match(await inputFrom(first), /\x1b\[<2;/);
    await assertTypingFocus(page, hostTerminalTyping);
  });

  await t.test('pane rename is inline and the host status controls the heading', async () => {
    await loadSettings('en', 800, 500);
    const home = 'C:\\Users\\Owner';
    let row = { id: 1, here: true, attached: true, shell: 'Git Bash', title: 'Program title', cwd: home + '\\repo' };
    const update = async (changes = {}) => {
      row = { ...row, ...changes };
      await page.eval(`setTerminalStatus(${lit([row])}, false, 'epoch')`);
    };
    await page.eval(`initShell({ home: ${lit(home)} })`);
    await update();
    const link = await openLink();
    await connected(link);
    const say = (frame) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify(frame))})`);
    await say({ t: 'bound', id: 1, shell: 'Git Bash' });
    await say({ t: 'attach-ready', id: 1 });
    await say({ t: 'opened', id: 1 });
    await observeContextMenu();

    const title = '.pane-title';
    const input = title + ' input';
    const shownTitle = () => page.eval(`document.querySelector(${lit(title)}).textContent`);
    const value = () => page.eval(`document.querySelector(${lit(input)}).value`);
    const type = (text) => page.eval(`document.querySelector(${lit(input)}).value = ${lit(text)}`);
    const renames = () => page.eval(`bridge.filter((m) => m.cmd === 'send' && m.id === ${lit(link)} && !m.binary)
      .map((m) => JSON.parse(m.data)).filter((m) => m.t === 'rename')`);
    const edit = async (context = false) => {
      if (context) await rightClick('.pane .xterm-screen');
      else await mouseClick('.pane-label [data-pane-action=pane_more]');
      const menu = context ? terminalMenu : '.pane-label [data-pane-action=pane_more] + .menu';
      await page.eval(`[...document.querySelectorAll(${lit(menu + ' > button')})]
        .find((item) => item.textContent === 'Rename').click()`);
      await assertTypingFocus(page, input);
    };

    assert.equal(await shownTitle(), 'Program title');
    await edit();
    assert.equal(await value(), 'Program title');
    await type('Discard this');
    await update({ title: 'Updated title' });
    assert.equal(await value(), 'Discard this');
    await assertTypingFocus(page, input);
    await key('Escape');
    assert.equal(await shownTitle(), 'Updated title');
    assert.deepEqual(await renames(), []);

    await edit(true);
    await type('Build 🚀');
    await key('Enter');
    const rename = (name) => ({ t: 'rename', name });
    assert.deepEqual(await renames(), [rename('Build 🚀')]);
    await update({ custom_name: 'Build 🚀' });
    assert.equal(await shownTitle(), 'Build 🚀');
    assert.equal(await page.eval("document.querySelector('.pane-label .pane-number').textContent"), '#1');

    const paneHeading = await centre(page, '.pane-label .pane-number');
    await click(page, paneHeading, 'left', 2);
    assert.equal(await shownTitle(), '~\\repo');
    assert.equal((await saved()).titleMode, 'cwd');
    await click(page, paneHeading, 'left', 2);
    assert.equal(await shownTitle(), 'Build 🚀');
    assert.equal((await saved()).titleMode, 'program');

    await evalClick('gear');
    await mouseClick(button('title-mode'));
    assert.equal(await choose('title-mode', 'Current folder'), true);
    assert.equal((await saved()).titleMode, 'cwd');
    await evalClick('settings-close');
    assert.equal(await shownTitle(), '~\\repo');

    await edit();
    assert.equal(await value(), 'Build 🚀');
    await type('  ');
    await mouseClick('.pane .xterm-screen');
    assert.deepEqual(await renames(), [rename('Build 🚀'), rename('  ')]);
    await update({ custom_name: undefined });
    assert.equal(await shownTitle(), '~\\repo');
    const long = home + '\\' + 'long-folder\\'.repeat(25) + 'final';
    await update({ cwd: long });
    const clipped = await shownTitle();
    assert.match(clipped, /^….{1,}\\final$/);
    assert.equal(await page.eval(`document.querySelector(${lit(title)}).title`), long);
    await page.metrics(640, 500, false);
    await page.until(`document.querySelector(${lit(title)}).textContent.length < ${clipped.length}`, 'directory clips on resize');
    await update({ cwd: undefined });
    assert.equal(await shownTitle(), '');
  });

  await t.test('a terminal wider than the window does not widen the page', async () => {
    await loadSettings('en', 640, 480);
    assert.deepEqual(await page.eval(`(() => {
      const pane = document.createElement(${lit('section')});
      pane.className = ${lit('pane')};
      pane.append(Object.assign(document.createElement(${lit('div')}), { style: ${lit('width: 2000px; height: 10px')} }));
      document.getElementById(${lit('panes')}).append(pane);
      const page = document.documentElement;
      const overflow = [page.scrollWidth - page.clientWidth, pane.getBoundingClientRect().right <= page.clientWidth];
      pane.remove();
      return overflow;
    })()`), [0, true]);
  });

  await t.test('pane menus and heading drags move the live pane and its taken overlay', async () => {
    await loadHost('terminal', 'en', 800, 500);
    const rows = [
      { id: 1, attached: true, name: 'Phone' },
      { id: 2, attached: true, here: true },
      { id: 3, attached: true, here: true },
    ];
    const layout = { selected: '1', waiting: [], tabs: [
      { id: '1', focus: '1', tree: { direction: 'right', ratio: .5, first: '1', second: '2' } },
      { id: '3', focus: '3', tree: '3' },
    ] };
    await page.eval(`initShell({ saved: ${lit({ version: 1, epoch: 'epoch', layout })} });
      setTerminalStatus(${lit(rows)}, false, 'epoch');
      window.originalPane = document.querySelector('[data-pane-id="1"]');`);
    const pane = (id) => `[data-pane-id="${id}"]`;
    const heading = (id) => pane(id) + ' .pane-label .pane-number';
    const preview = () => page.eval("!document.getElementById('pane-drop-preview').hidden");
    const visible = () => page.eval("[...document.querySelectorAll('[data-pane-id]')].map(el => Number(el.dataset.paneId))");
    const activeTab = () => page.eval("Number(document.querySelector('.tab[aria-selected=true]').dataset.tabId)");
    const saves = () => page.eval("bridge.filter(m => m.cmd === 'save').length");
    // Chromium can clear the held drag state on a move with button 'none', even with buttons: 1.
    const pointer = (type, [x, y]) => page.send('Input.dispatchMouseEvent', { type, x, y,
      button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    const begin = async (id) => {
      const start = await centre(page, heading(id));
      await pointer('mousePressed', start);
      return start;
    };
    const waitForTab = (id) => page.until(`document.querySelector('.tab[aria-selected=true]').dataset.tabId === ${lit(String(id))}`, 'hovered tab');
    const taken = pane(1) + ' .pane-taken';
    assert.equal(await page.eval(`document.querySelector(${lit(taken + ' p')}).textContent`), 'Phone is using #1');
    assert.equal(await page.eval(`document.querySelector(${lit(taken + ' button')}).classList.contains('compact')`), false);
    // Everything under the heading; the heading stays visible for dragging.
    assert.deepEqual(await page.eval(`(() => {
      const overlay = document.querySelector(${lit(taken)});
      const pane = overlay.closest('.pane');
      const label = pane.querySelector('.pane-label').getBoundingClientRect();
      const box = pane.getBoundingClientRect();
      const scrim = overlay.getBoundingClientRect();
      return {
        blurred: getComputedStyle(overlay).backdropFilter !== 'none',
        width: scrim.width >= box.width - 4,
        top: Math.abs(scrim.top - label.bottom) <= 1,
        bottom: Math.abs(scrim.bottom - box.bottom) <= 1,
        onTop: overlay.contains(document.elementFromPoint(scrim.left + 5, scrim.top + 5)),
        otherFree: document.querySelector('[data-pane-id="2"] .pane-taken').hidden,
      };
    })()`), { blurred: true, width: true, top: true, bottom: true, onTop: true, otherFree: true });

    assert.deepEqual(await page.eval(`(() => {
      const focus = getComputedStyle(originalPane);
      const other = getComputedStyle(document.querySelector('[data-pane-id="2"]'));
      const bottomGlow = getComputedStyle(originalPane, '::after');
      return [focus.boxShadow.includes('0px 0px 5px 0px'), focus.boxShadow.includes('0px 2px 6px -1px'),
        focus.getPropertyValue('--pane-glow').trim() === focus.getPropertyValue('--dark-accent').trim(),
        other.getPropertyValue('--pane-glow').trim(), bottomGlow.bottom, bottomGlow.height,
        bottomGlow.backgroundImage.startsWith('radial-gradient(')];
    })()`), [true, true, true, 'transparent', '0px', '24px', true]);

    const originalCenter = await centre(page, pane(1));
    const beforeOriginalDrop = await saves();
    await begin(1);
    await pointer('mouseMoved', originalCenter);
    assert.equal(await page.eval(`!$('pane-drag-item').hidden && $('group-drop-note').hidden && $('pane-drop-preview').matches('[data-pane-return]:not([hidden])')
      && !document.body.classList.contains('pane-drop-forbidden')`), true);
    await pointer('mouseReleased', originalCenter);
    assert.deepEqual(await visible(), [1, 2]);
    assert.equal(await saves(), beforeOriginalDrop);

    const [x, y] = await begin(1);
    await pointer('mouseMoved', [x + 4, y]);
    assert.equal(await page.eval("document.body.classList.contains('pane-dragging')"), false);
    const centre2 = await centre(page, pane(2));
    await pointer('mouseMoved', centre2);
    assert.equal(await preview(), true);
    assert.equal(await page.eval(`!$('pane-drag-item').hidden && $('pane-drag-item').textContent.includes('#1')`), true);
    await pointer('mouseReleased', centre2);
    assert.deepEqual(await visible(), [2, 1]);

    const tab3 = await centre(page, '[data-tab-id="3"]');
    const beforeHover = await saves();
    await begin(1);
    await pointer('mouseMoved', tab3);
    await waitForTab(3);
    const centre3 = await centre(page, pane(3));
    await pointer('mouseMoved', centre3);
    assert.equal(await page.eval("!$('pane-drop-preview').hidden && !$('group-drop-note').hidden"), true,
      'the centre shows guides and explains the unavailable swap across tabs');
    assert.equal(await page.eval(`(() => {
      const card = $('pane-drag-item').getBoundingClientRect();
      const tip = $('group-drop-note').getBoundingClientRect();
      return tip.bottom <= card.top || tip.top >= card.bottom;
    })()`), true, 'the reason stays clear of the dragged terminal card');
    await key('Escape');
    assert.equal(await page.eval("$('pane-drag-item').hidden"), true);
    await pointer('mouseReleased', centre3);
    assert.equal(await activeTab(), 1);
    assert.equal(await saves(), beforeHover);
    assert.deepEqual(await visible(), [2, 1]);

    await begin(1);
    await pointer('mouseMoved', tab3);
    await waitForTab(3);
    const bottom = await page.eval(`(() => {
      const r = document.querySelector(${lit(pane(3))}).getBoundingClientRect();
      return [r.left + r.width / 2, r.bottom - 16];
    })()`);
    await pointer('mouseMoved', bottom);
    assert.equal(await preview(), true);
    await pointer('mouseReleased', bottom);
    assert.deepEqual(await visible(), [3, 1]);
    assert.equal(await page.eval(`document.querySelector(${lit(pane(1))}) === originalPane
      && originalPane.classList.contains('focused') && !!originalPane.closest('.split.down')
      && !document.querySelector(${lit(taken)}).hidden`), true);

    await begin(1);
    const blank = await centre(page, '#drag');
    await pointer('mouseMoved', blank);
    assert.equal(await page.eval("document.querySelector('#pane-drop-preview.tab-insertion')?.hidden"), false);
    const add = await centre(page, '#add');
    await pointer('mouseMoved', add);
    assert.equal(await page.eval("document.querySelector('#pane-drop-preview.tab-insertion')?.hidden"), false);
    await pointer('mouseReleased', add);
    assert.deepEqual(await visible(), [1]);
    assert.equal(await page.eval("Math.abs($('pane-area').getBoundingClientRect().bottom - originalPane.getBoundingClientRect().bottom - parseFloat(getComputedStyle($('panes')).paddingBottom)) < .02"), true);
    assert.equal(await page.eval("originalPane.querySelector('.pane-label').getBoundingClientRect().bottom === originalPane.querySelector('.pane-taken').getBoundingClientRect().top"), true);

    await mouseClick(pane(1) + ' .pane-label [data-pane-action=pane_more]');
    const menu = pane(1) + ' .pane-label [data-pane-action=pane_more] + .menu';
    assert.equal(await page.eval(`document.querySelector(${lit(menu + ' > button:last-child')}).disabled`), true);
    await mouseClick(menu + ' button[aria-haspopup="menu"]');
    await mouseClick(menu + ' [role="menu"] > button:nth-child(2)');
    assert.equal(await activeTab(), 3);
    assert.deepEqual(await visible(), [3, 1]);
    assert.equal(await page.eval("document.querySelectorAll('#tabs .tab').length"), 2);
    // Two tabs fit: no fade over the last one, no list of all tabs.
    assert.equal(await page.eval("$('tab-rail').matches('[data-before], [data-after]') || !$('tab-picker').hidden"), false);
    assert.equal(await page.eval("originalPane.classList.contains('focused') && !!originalPane.closest('.split.right')"), true);
  });

  await t.test('pane context menu merge flyout accepts pointer and keyboard input', async () => {
    await loadHost('terminal', 'en', 800, 600);
    const layout = { selected: '1', waiting: [], tabs: ['1', '2'].map((id) => ({ id, focus: id, tree: id })) };
    const rows = [1, 2].map((id) => ({ id, here: true, attached: id === 1 }));
    await page.eval(`initShell({ saved: ${lit({ version: 1, epoch: 'epoch', layout })} });
      setTerminalStatus(${lit(rows)}, false, 'epoch');`);
    const firstLink = await page.eval("bridge.find((m) => m.cmd === 'connect').id");
    await bindTerminal(firstLink, 1);

    const menu = '#terminal-context-menu';
    const trigger = menu + ' button[aria-haspopup="menu"]';
    const flyout = menu + ' [role="menu"]';
    const choice = flyout + ' > button';
    const screen = '[data-pane-id="1"] .xterm-screen';
    const open = async () => {
      await page.until(`!!document.querySelector(${lit(screen)})`, 'pane emulator');
      await click(page, await centre(page, screen), 'right');
      await page.until(`document.querySelector(${lit(menu)}).matches(':popover-open')`, 'pane context menu');
    };
    const expanded = () => page.eval(`[document.querySelector(${lit(trigger)}).getAttribute('aria-expanded'),
      document.querySelector(${lit(flyout)}).hidden]`);
    const move = ([x, y]) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
    await open();
    assert.deepEqual(await expanded(), ['false', true]);
    await move(await centre(page, trigger));
    assert.deepEqual(await expanded(), ['true', false]);
    await move(await centre(page, choice));
    assert.deepEqual(await expanded(), ['true', false]);
    await move([0, 0]);
    assert.deepEqual(await expanded(), ['false', true]);
    await page.eval(`document.querySelector(${lit(trigger)}).click()`);
    assert.deepEqual(await expanded(), ['true', false]);
    const hasTypingFocus = () => page.eval("document.activeElement.matches('.pane.focused .xterm-helper-textarea')");
    await key('Tab');
    assert.equal(await hasTypingFocus(), true);
    assert.deepEqual(await expanded(), ['true', false]);
    await key('Escape');
    assert.equal(await page.eval(`document.querySelector(${lit(menu)}).hidden`), true);
    assert.equal(await hasTypingFocus(), true);

    await open();
    await mouseClick(trigger);
    await mouseClick(choice);
    assert.equal(await page.eval("document.querySelector('.tab[aria-selected=true]').dataset.tabId"), '2');
    assert.equal(await page.eval("document.querySelectorAll('#tabs .tab').length"), 1);
    assert.equal(await page.eval(`document.querySelector(${lit(menu)}).hidden`), true);

    await open();
    assert.equal(await page.eval(`document.querySelector(${lit(trigger)}).disabled`), true);
    await move(await centre(page, trigger));
    assert.deepEqual(await expanded(), ['false', true]);
  });

  await t.test('host links open with one click through IPC and use the shared URL rules', async () => {
    const link = await terminalConfirmation();
    await page.eval("window.confirm = () => { window.linkConfirmation = true; return false; };");
    const osc = (url, name) => '\x1b]8;;' + url + '\x07' + name + '\x1b]8;;\x07';
    const write = (text) => page.eval(`terminalMessage(${lit(link)}, true, ${lit(Buffer.from(text).toString('base64'))})`);
    const output = ['https://example.com/plain.', osc('http://example.com/osc', 'OSC-link'),
      osc('file:///private/file', 'File-link')].join('\r\n');
    await write(output);
    await page.until("document.querySelector('.xterm-rows')?.textContent.includes('File-link')", 'link output');
    const point = (row) => page.eval(`(() => {
      const r = document.querySelector('.xterm-rows > div:nth-child(${row})').getBoundingClientRect();
      return [r.left + 10, r.top + r.height / 2];
    })()`);
    const hover = ([x, y], buttons = 0) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons });
    const opened = () => page.eval("bridge.filter(m => m.cmd === 'open-url').map(m => m.url)");
    for (const row of [1, 2, 3]) {
      const at = await point(row);
      await hover(at);
      await click(page, at);
    }
    assert.deepEqual(await opened(), ['https://example.com/plain', 'http://example.com/osc']);
    assert.equal(await page.eval('!!window.linkConfirmation'), false);

    const [x, y] = await point(1);
    await hover([x, y]);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await hover([x + 18, y], 1);
    await hover([x, y], 1);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    assert.deepEqual(await opened(), ['https://example.com/plain', 'http://example.com/osc']);

    await write(mouseReporting + '\r\n' + osc('https://user@example.com/path', 'Rejected link') + '\r\nPlain text');
    await page.until("document.querySelector('.xterm-rows')?.textContent.includes('Plain text')", 'mouse reporting output');
    const reports = () => page.eval("bridge.filter(m => m.cmd === 'send' && m.binary).map(m => atob(m.data)).join('')");
    const expected = ['https://example.com/plain', 'http://example.com/osc'];
    for (const row of [1, 2, 4, 5]) {
      const at = await point(row);
      await hover(at);
      await click(page, at);
    }
    assert.deepEqual(await opened(), [...expected, ...expected]);
    const clicks = await reports();
    assert.match(clicks, /^\x1b\[<0;(\d+);4M\x1b\[<0;\1;4m\x1b\[<0;(\d+);5M\x1b\[<0;\2;5m$/);

    await hover([x, y]);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await hover([x + 18, y], 1);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 18, y, button: 'left', clickCount: 1 });
    assert.match((await reports()).slice(clicks.length), /^\x1b\[<0;\d+;1M\x1b\[<32;(\d+);1M\x1b\[<0;\1;1m$/);

    const beforeRedraw = await reports();
    await hover([x, y]);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await write('\x1b[1;1H\x1b[2KReplaced link');
    await page.until("document.querySelector('.xterm-rows > div')?.textContent.trimEnd() === 'Replaced link'", 'link replaced during the press');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    assert.match((await reports()).slice(beforeRedraw.length), /^\x1b\[<0;(\d+);1M\x1b\[<0;\1;1m$/);
    assert.deepEqual(await opened(), [...expected, ...expected]);
  });

  await t.test('rapid tab clicks and inactive tab actions survive status updates', async () => {
    await loadSettings('en', 800, 500);
    const rows = [1, 2].map((id) => ({ id, here: true, attached: true }));
    const update = () => page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch')`);
    await update();
    const links = await page.eval("bridge.filter((m) => m.cmd === 'connect').map(({ id }) => id)");
    for (const [i, link] of links.entries()) await bindTerminal(link, i + 1);
    await tabsSettled();
    const tab = (id) => '#tabs [data-tab-id="' + id + '"]';
    const selectedTab = () => page.eval("document.querySelector('#tabs .tab[aria-selected=true]').dataset.tabId");
    const measurements = () => page.eval("Array.from($('tabs').children, (tab) => [tab.offsetWidth, tab.querySelectorAll('button').length])");
    const initial = await measurements();
    assert.ok(initial.every(([width, actions]) => width >= 128 && actions === 1));
    const points = [null, await centre(page, tab(1) + ' .tab-title'), await centre(page, tab(2) + ' .tab-title')];
    for (const id of [2, 1, 2, 1, 2, 1, 2, 1]) {
      const [x, y] = points[id];
      const mouse = { x, y, button: 'left', clickCount: 1 };
      await page.send('Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed' });
      await update();
      await page.send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased' });
      assert.equal(await selectedTab(), String(id));
      assert.equal(await page.eval("document.querySelector('#panes .pane.focused').dataset.paneId"), String(id));
      assert.deepEqual(await measurements(), initial);
    }
    await mouseClick(tab(2) + ' .tab-title');
    await mouseClick(tab(1) + ' .tab-close');
    assert.equal(await selectedTab(), '1');
    assert.match(await page.eval("$('detail').textContent"), /end 1 terminal/);
    await key('Escape');
  });

  await t.test('a pane left alone after a split fills the window again', async () => {
    await loadSettings('en', 800, 500);
    const openPane = async (id, how) => {
      await page.eval(how);
      const link = await openLink();
      await connected(link);
      await page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify({ t: 'bound', id }))})`);
    };
    const status = (...ids) => page.eval(`setTerminalStatus(${lit(ids.map((id) => ({ id, here: true, attached: true, since: 1, name: 'x' })))}, false, ${lit('epoch')})`);
    const cardLayout = () => page.eval(`(() => {
      const root = $('panes');
      const style = getComputedStyle(root);
      const available = root.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const seam = root.querySelector('.split > .gap')?.getBoundingClientRect().width ?? 0;
      const cards = [...root.querySelectorAll('.pane')];
      return { widths: cards.map((pane) => pane.getBoundingClientRect().width), seam,
        available: available - seam,
        inset: parseFloat(style.paddingLeft), radius: parseFloat(getComputedStyle(cards[0]).borderRadius),
        focused: cards.filter((pane) => getComputedStyle(pane).getPropertyValue('--pane-glow').trim() !== 'transparent').length,
        borders: [...new Set(cards.map((pane) => getComputedStyle(pane).borderTopColor))].length };
    })()`);
    await status();
    await openPane(1, `document.getElementById(${lit('add')}).click()`);
    await status(1);
    await openPane(2, `document.dispatchEvent(new KeyboardEvent(${lit('keydown')}, { bubbles: true, code: ${lit('KeyD')}, altKey: true, shiftKey: true }))`);
    await status(1, 2);
    const split = await cardLayout();
    assert.ok(split.widths.every((width) => Math.abs(width - split.available / 2) < .1));
    assert.ok(Math.abs(split.seam - split.inset) < .05);
    assert.ok(Math.abs(split.inset - 8 * 2 / 3) < .05);
    assert.equal(split.focused, 1);
    assert.equal(split.borders, 1);
    assert.ok(split.inset > 0 && split.radius > 0);
    await status(1);
    const single = await cardLayout();
    assert.ok(Math.abs(single.widths[0] - single.available) < .05);
    // A pane alone has nothing to tell apart from: no focus glow.
    assert.deepEqual([single.inset, single.radius, single.focused], [split.inset, split.radius, 0]);
  });

  await t.test('folding the sidebar fits the terminal only when the animation ends', async () => {
    await loadSettings('en', 1200, 620);
    await page.eval(`initShell({ minWidth: 640 });
      setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit([otherGroup])});`);
    await bindTerminal(await openLink(), 1);
    const paint = () => page.eval('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const resizes = async () => (await frames()).filter(({ t }) => t === 'resize');
    for (const collapsing of [true, false]) {
      await paint();
      const before = (await resizes()).length;
      const geometry = await page.eval(`(() => {
        const panes = $('panes'), area = $('pane-area'), sidebar = $('group-sidebar');
        const old = panes.getBoundingClientRect();
        $('group-toggle').click();
        const motion = sidebar.getAnimations()[0];
        motion.pause();
        motion.currentTime = motion.effect.getTiming().duration / 2;
        window.sidebarMotion = motion;
        const pane = panes.getBoundingClientRect(), workspace = area.getBoundingClientRect();
        return [old.width, pane.width, pane.left - workspace.left, workspace.right - pane.right,
          pane.right - old.right, area.hasAttribute('data-sidebar-motion')];
      })()`);
      const [oldWidth, width, left, right, rightShift, held] = geometry;
      assert.equal(width, oldWidth);
      assert.equal(held, true);
      if (collapsing) assert.ok(left > 0 && Math.abs(left - right) < .1, JSON.stringify(geometry));
      else assert.ok(left < 0 && Math.abs(right) < .1 && Math.abs(rightShift) < .1, JSON.stringify(geometry));
      await paint();
      assert.equal((await resizes()).length, before);
      await page.eval('sidebarMotion.finish()');
      await page.until("!$('pane-area').hasAttribute('data-sidebar-motion')", 'frozen width released');
      await paint();
      assert.equal((await resizes()).length, before + 1);
      assert.equal(await page.eval("$('panes').offsetWidth"), 1199 - (collapsing ? COMPACT_RAIL : 240));
    }
  });

  await t.test('each terminal card splits and closes from its heading, and the tab has one close button', async () => {
    await loadSettings('en', 800, 500);
    const say = (link, message) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify(message))})`);
    const status = (...ids) => page.eval(`setTerminalStatus(${lit(ids.map((id) => ({ id, here: true, attached: true, since: 1, name: 'x' })))}, false, ${lit('epoch')})`);
    await status();
    await evalClick('add');
    const first = await openLink();
    await page.eval(`terminalConnected(${lit(first)})`);
    await say(first, { t: 'bound', id: 1, shell: 'Git Bash' });
    await status(1);
    await say(first, { t: 'attach-ready', id: 1 });
    await say(first, { t: 'opened', id: 1, replay: 0 });
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('#panes .pane-label')})].map((label) =>
      [label.hidden, label.querySelector('.pane-number').textContent, label.querySelector(${lit('.btn.inline')}).hidden])`), [[false, '#1', false]]);
    await tabsSettled();
    const { tab, pane, display, label, labelWidth } = await page.eval(`(() => {
      const tab = document.querySelector('.tab[aria-selected="true"]');
      const label = tab.querySelector('.tab-title');
      const text = document.createRange();
      text.selectNodeContents(label);
      const rect = (el) => el.getBoundingClientRect().toJSON();
      const measure = (row) => ({
        row: rect(row),
        buttons: [...row.querySelectorAll('.btn.icon.inline')].filter((button) => button.getClientRects().length).map((button) => {
          const svg = button.querySelector('svg');
          const shape = svg.firstElementChild;
          return { box: rect(button), icon: rect(svg), stroke: parseFloat(svg.getAttribute('stroke-width')),
            markup: shape.getAttribute('d'), action: button.dataset.paneAction };
        }),
      });
      return {
        tab: measure(tab), pane: measure(document.querySelector('.pane-label')),
        display: rect(label.parentElement), label: rect(label), labelWidth: text.getBoundingClientRect().width,
      };
    })()`);
    const near = (actual, expected, message) =>
      assert.ok(Math.abs(actual - expected) <= 0.5, `${message}: ${actual} vs ${expected}`);
    const centerX = ({ left, width }) => left + width / 2;
    const centerY = ({ top, height }) => top + height / 2;
    for (const [name, { row, buttons }] of Object.entries({ tab, pane })) {
      assert.equal(buttons.length, name === 'tab' ? 1 : 4, name);
      for (const { box, icon, stroke } of buttons) {
        assert.equal(box.width, 18);
        near(box.width, box.height, `${name} square button`);
        near(centerY(box), centerY(row), `${name} button centered in row`);
        near(centerX(icon), centerX(box), `${name} icon centered horizontally`);
        near(centerY(icon), centerY(box), `${name} icon centered vertically`);
        assert.deepEqual([icon.width, icon.height, stroke], [12, 12, 1]);
      }
    }
    assert.deepEqual(pane.buttons.map(({ action }) => action), ['right', 'down', 'pane_more', 'close_pane']);
    assert.equal(pane.buttons.at(-1).markup, tab.buttons[0].markup, 'pane and tab share the close glyph');
    const [{ box: close }] = tab.buttons;
    assert.deepEqual([display.left - tab.row.left, close.left - display.right, tab.row.right - close.right], [12, 4, 9]);
    near(centerY(label), centerY(tab.row) + 1, 'tab label sits one pixel below the row center');
    assert.ok(tab.row.width >= 128 && label.left > display.left);
    assert.ok(label.width >= labelWidth, 'a single terminal title fits beside the close button');

    await mouseClick('.pane.focused [data-pane-action=right]');
    const second = await openLink();
    assert.notEqual(second, first);
    await connected(second);
    await say(second, { t: 'bound', id: 2 });
    await status(1, 2);
    await say(second, { t: 'attach-ready', id: 2 });
    await say(second, { t: 'opened', id: 2 });
    const focused = () => page.eval(`document.querySelector('.pane.focused .pane-label .pane-number').textContent`);
    assert.equal(await focused(), '#2');
    await page.metrics(520, 480, false);
    const split = '.pane.focused .pane-split-picker';
    await mouseClick(split + ' > button');
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(split + ' .menu-item')})].map((item) =>
      [...item.children].map((part) => part.textContent))`), [['Split right', 'Alt+Shift+D'], ['Split down', 'Alt+Shift+E']]);
    await key('Escape');
    // Every language's labels and shortcut hints fit the split menu on one line each.
    for (const lang of ['zh-Hans', 'zh-Hant', 'en']) {
      await page.eval(`setLang(${lit({ lang, dict: HOST_TEXTS[lang] })})`);
      await mouseClick(split + ' > button');
      assert.deepEqual(await page.eval(`(() => {
        const items = [...document.querySelectorAll(${lit(split + ' .menu-item')})];
        return [items.map((item) => item.firstElementChild.textContent),
          items.every((item) => item.scrollWidth <= item.clientWidth && [...item.children].every((part) => part.getClientRects().length === 1))];
      })()`), [['terminal.right', 'terminal.down'].map((name) => HOST_TEXTS[lang][name]), true], lang);
      await key('Escape');
    }
    await mouseClick('.pane:not(.focused) .pane-label [data-pane-action=close_pane]');
    assert.equal(await page.eval(`document.getElementById('confirm').open`), true);
    await key('Escape');
    assert.equal(await focused(), '#2');
    await page.eval("document.querySelector('[data-pane-id=\"1\"]').style.flex = '0 0 180px'");
    const more = '[data-pane-id="1"] [data-pane-action="pane_more"]';
    const [moreX, moreY] = await centre(page, more);
    assert.equal(await page.eval(`document.elementFromPoint(${moreX}, ${moreY}).closest('button') === document.querySelector(${lit(more)})`), true);
    await mouseClick(more);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(more + ' + .menu > button > span:first-child')})]
      .map((item) => item.textContent)`), ['Split right', 'Split down', 'Zoom pane', 'Rename', 'Move to a new tab', 'Close pane']);
    await key('Escape');
  });

  await t.test('a clipped setting label shows its full text on hover, focus and tap', async () => {
    await loadSettings('en', 640, 480);
    await evalClick('gear');
    const label = '#shell-label';
    const full = HOST_TEXTS.en['terminal.new_shell'];
    const tip = "(() => { const tip = $('clip-tip'); return tip.hidden ? null : tip.textContent; })()";
    assert.deepEqual(await page.eval(`(() => {
      const text = document.querySelector(${lit(label)}), style = getComputedStyle(text);
      return [text.textContent, text.scrollWidth > text.clientWidth, style.whiteSpace, style.textOverflow];
    })()`), [full, true, 'nowrap', 'ellipsis']);
    await hover(page, label);
    assert.equal(await page.eval(tip), full);
    await hover(page, [4, 4]);
    assert.equal(await page.eval(tip), null);
    await tap(page, await centre(page, label));
    await page.until(`${tip} === ${lit(full)}`, 'a tap pins the full text');
    await tap(page, await centre(page, '#settings-title'));
    await page.until(`${tip} === null`, 'a tap elsewhere closes the tip');
    // Inside a row that toggles its switch, a tap keeps toggling and does not pin a tip.
    await page.eval("$('confirm-close-label').style.maxWidth = '40px'; $('confirm-close-label').scrollIntoView({ block: 'center' })");
    const before = await page.eval("$('confirm-terminal-close').ariaChecked");
    await tap(page, await centre(page, '#confirm-close-label'));
    await page.until(`$('confirm-terminal-close').ariaChecked !== ${lit(before)}`, 'a tap on the label still toggles its switch');
    assert.equal(await page.eval(tip), null);
    await hover(page, '#confirm-close-label');
    assert.equal(await page.eval(tip), HOST_TEXTS.en['terminal.confirm_close']);
  });

  await t.test('a press outside the settings closes them; one inside does not', async () => {
    await loadSettings('en', 640, 480);
    const open = () => page.eval(`document.getElementById(${lit('settings')}).open`);
    const regions = "bridge.findLast(({ cmd }) => cmd === 'regions')";
    const before = await page.eval(regions);
    assert.ok(before.drag.every(([, , width, height]) => width > 0 && height > 0));
    await page.eval('setShellMaximizeHover(true)');
    assert.equal(await page.eval("$('maximize').classList.contains('is-hovered')"), true);
    await evalClick('gear');
    const blocked = await page.eval(regions);
    assert.deepEqual(blocked, { cmd: 'regions', maximize: [0, 0, 0, 0],
      drag: [[0, 0, 0, 0], [0, 0, 0, 0]], viewport: before.viewport });
    assert.equal(await page.eval("setShellMaximizeHover(true); $('maximize').classList.contains('is-hovered')"), false);
    await click(page, [320, 40]);
    assert.equal(await open(), true);
    await click(page, [8, 240]);
    assert.equal(await open(), false);
    await page.until(`JSON.stringify(${regions}) === ${lit(JSON.stringify(before))}`, 'title-bar regions restored');
  });

  await t.test('the crowded title bar fits and centres its tabs and controls', async () => {
    await loadSettings('en', 640, 480);
    const rows = Array.from({ length: 12 }, (_, i) => ({
      id: i + 1, here: true, attached: true, since: 1, name: 'x', title: 'Program ' + (i + 1),
      program: ['codex', 'claude-code'][i],
    }));
    const layout = { selected: '1', waiting: [], tabs: [
      { id: '1', focus: '2', tree: { direction: 'right', ratio: .5, first: '1', second: '2' } },
      ...rows.slice(2).map(({ id }) => String(id)).map((id) => ({ id, focus: id, tree: id })),
    ] };
    await page.eval(`initShell({ saved: ${lit({ version: 1, epoch: 'epoch', layout })} })`);
    const status = () => page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch')`);
    const overflow = '#tab-picker > button';
    const entries = '#tab-picker [role=menuitem]';
    await status();
    await page.until(`document.querySelector(${lit(overflow)}).getBoundingClientRect().height > 0`, 'visible tab overflow');
    await tabsSettled();
    assert.equal(await page.eval("document.querySelector('.tab[aria-selected=true]').offsetHeight - document.querySelector('.tab[aria-selected=false]').offsetHeight"), 1);
    assert.deepEqual(await page.eval(`(() => {
      const bar = document.querySelector('.hbar');
      const box = bar.getBoundingClientRect();
      const tab = bar.querySelector('.tab[aria-selected="true"]').getBoundingClientRect();
      const top = tab.top - box.top, bottom = box.bottom - tab.bottom;
      const centre = (rect) => rect.top + rect.height / 2;
      // The gear stands with the window's buttons. Everything else shares the tabs' middle.
      const off = (selector, line) => [...bar.querySelectorAll(selector)].filter((item) =>
        Math.abs(centre(item.getBoundingClientRect()) - centre(line)) > .5).map((item) => item.id || item.tagName);
      const offCentre = [...off('#gear, .window-buttons button', box), ...off('#brand, #brand svg, #tab-picker > button, #add', tab)];
      const inTab = [...bar.querySelectorAll('.tab-title, .tab button')].map((item) => item.getBoundingClientRect());
      const closeInsetMatches = [...bar.querySelectorAll('.tab')].every((item) => {
        const bounds = item.getBoundingClientRect();
        const icon = item.querySelector('.tab-close svg').getBoundingClientRect();
        return Math.abs((icon.top - bounds.top) - (bounds.right - icon.right)) <= .5;
      });
      const add = $('add');
      const addIcon = add.querySelector('svg').getBoundingClientRect();
      const addBounds = add.getBoundingClientRect();
      const closePath = bar.querySelector('.tab-close path');
      const closeSmaller = closePath.getBoundingClientRect().width < bar.querySelector('#add path').getBoundingClientRect().width
        && getComputedStyle(closePath).vectorEffect === 'non-scaling-stroke';
      const controls = [...bar.querySelectorAll('#add svg, .tab-close svg, .window-buttons svg')];
      const allSymbols = controls.every(icon => {
        const css = getComputedStyle(icon);
        return css.color === getComputedStyle(controls[0]).color && css.strokeWidth === '1px' && css.width === '12px';
      });
      const newTabAligned = [...bar.querySelectorAll('.tab-close svg')].every(icon =>
        Math.abs(centre(icon.getBoundingClientRect()) - centre(addIcon)) <= .5);
      const divider = getComputedStyle(add, '::before');
      return {
        // The current tab stands on the strip's bottom line, its title and buttons centred in it.
        onBottomLine: bottom === 0 && top > 0,
        titleCentred: inTab.every((rect) => Math.abs(centre(rect) - centre(tab)) <= 1),
        closeInsetMatches,
        // The strip leaves room for the current tab's feet on both sides, so nothing clips them.
        feetInside: ['paddingLeft', 'paddingRight'].every((side) => parseFloat(getComputedStyle(bar.querySelector('#tabs'))[side]) >= parseFloat(getComputedStyle(bar).getPropertyValue('--r-box'))),
        newTabAligned, allSymbols, closeSmaller, squareAdd: addBounds.width === addBounds.height,
        titleOffset: getComputedStyle(bar.querySelector('.tab-title')).translate,
        divider: [divider.width, divider.height, add.getBoundingClientRect().left - $('tab-rail').getBoundingClientRect().right],
        offCentre,
      };
    })()`), { onBottomLine: true, titleCentred: true, closeInsetMatches: true, feetInside: true, newTabAligned: true,
      allSymbols: true, closeSmaller: true, squareAdd: true, titleOffset: '0px 1px', divider: ['1px', '16px', 0], offCentre: [] });
    await page.until("$('tab-rail').matches('[data-after]:not([data-before])')", 'a right edge hint at the start of the tabs');
    assert.equal(await page.eval("getComputedStyle($('tab-rail'), '::after').pointerEvents"), 'none');
    assert.match(await page.eval("getComputedStyle($('tab-rail'), '::after').backgroundImage"), /linear-gradient/);
    assert.equal(await page.eval(`(() => {
      const rail = $('tab-rail');
      const tab = rail.querySelector('[aria-selected=true]');
      const feet = getComputedStyle(tab, '::after');
      return feet.bottom === '-1px' && (feet.backgroundImage.match(/radial-gradient/g) ?? []).length === 2 &&
        ['::before', '::after'].every((side) => {
          const fade = getComputedStyle(rail, side);
          return parseFloat(fade.height) === tab.offsetHeight && fade.bottom === '0px';
        });
    })()`), true);
    const [x, y] = await centre(page, '#tabs');
    const scroll = (deltaY) => page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
    const checkTrailingDivider = async () => {
      const point = await page.eval(`(() => {
        const rail = $('tab-rail').getBoundingClientRect();
        const tab = $('tabs').querySelector('[data-trailing-tab]').getBoundingClientRect();
        return { x: Math.min(tab.right, rail.right) - 2, y: tab.top + tab.height / 2 };
      })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      assert.equal(await page.eval("getComputedStyle($('add'), '::before').opacity"), '0');
      const [awayX, awayY] = await hover(page, '#gear');
      const trailingSelected = await page.eval(`$('tabs').querySelector('[data-trailing-tab]').ariaSelected === 'true'`);
      assert.equal(await page.eval("getComputedStyle($('add'), '::before').opacity"), trailingSelected ? '0' : '1');
    };
    await checkTrailingDivider();
    await scroll(4000);
    await page.until("$('tab-rail').matches('[data-before]:not([data-after])')", 'a left edge hint at the end of the tabs');
    await checkTrailingDivider();
    await status();
    assert.equal(await page.eval("$('tab-rail').matches('[data-before]:not([data-after])')"), true);
    await scroll(-4000);
    await page.until("$('tab-rail').matches('[data-after]:not([data-before])')", 'the wheel returns the tabs to their start');
    await mouseClick(overflow);
    await status();
    assert.equal(await page.eval(`document.querySelectorAll(${lit(entries)}).length`), layout.tabs.length);
    assert.deepEqual(await page.eval(`(() => {
      const entry = document.querySelector(${lit(entries)});
      const tab = document.querySelector('#tabs .tab');
      const single = tab.nextElementSibling;
      return [entry.querySelector('.tab-title').textContent,
        entry.querySelectorAll('.tab-icons :is(img, .sidebar-app-mark)').length,
        !entry.querySelector('.terminal-actions, .terminal-row-content'),
        entry.querySelector('.tab-display').isEqualNode(tab.querySelector('.tab-display')),
        entry.nextElementSibling.querySelectorAll('.tab-icon-tile').length,
        tab.offsetWidth > single.offsetWidth];
    })()`), ['#1 · #2', 2, true, true, 1, true]);
    assert.equal(await page.eval(`(() => {
      const [front, back] = document.querySelector(${lit(entries)}).querySelector('.tab-icons').children;
      const a = front.getBoundingClientRect();
      const b = back.getBoundingClientRect();
      return [front, back].every((el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return Math.abs(rect.width - rect.height) < .05 && parseFloat(style.borderRadius) > 0 &&
          style.borderTopWidth === '1px' && style.borderTopStyle === 'solid' &&
          style.borderTopColor === getComputedStyle($('tabs').querySelector('.tab-icon-tile')).borderTopColor &&
          style.transform === 'none';
      }) && Math.abs(a.top - b.top) < .05 && a.left < b.left && b.left < a.right
        && getComputedStyle(front.querySelector('.sidebar-badge')).display !== 'none'
        && getComputedStyle(back.querySelector('.sidebar-badge')).display === 'none';
    })()`), true);
    await mouseClick(entries + ':nth-child(2)');
    assert.equal(await page.eval('document.querySelector(".tab[aria-selected=true] .tab-title").textContent'), '#3');
    await mouseClick(overflow);
    await mouseClick(entries + ':nth-child(7)');
    await tabsSettled();
    await page.eval(`setTerminalStatus(${lit(rows.slice(4))}, false, 'epoch')`);
    assert.equal(await page.eval(`(() => {
      const strip = $('tabs').getBoundingClientRect();
      const current = $('tabs').querySelector('[aria-selected=true]').getBoundingClientRect();
      return current.left >= strip.left - 1 && current.right <= strip.right + 1;
    })()`), true);
    await mouseClick(overflow);
    await mouseClick(entries + ':last-child');
    await page.until("$('tabs').lastElementChild.matches('[aria-selected=true][data-trailing-tab]')", 'last tab selected and visible');
    assert.equal(await page.eval("getComputedStyle($('add'), '::before').opacity"), '0');
  });

  const fonts = ['Consolas', 'Cascadia Mono', ...Array.from({ length: 24 }, (_, i) => `Monospace ${i + 1}`)];
  for (const [name, choices, current, next, field, stored] of [
    ['shell', shells.map(({ name }) => name), 'Command Prompt', 'PowerShell 7'],
    ['history', ['1,000', '5,000', '10,000', '20,000', '50,000'], '20,000', '5,000', 'scrollback', 5000],
    ['font', ['Maple Mono', ...fonts], 'Maple Mono', 'Cascadia Mono', 'family', 'Cascadia Mono'],
  ]) await t.test(`the ${name} picker opens, dismisses, and applies the checked choice`, async () => {
    await loadSettings('en', 800, 500);
    if (name === 'font') await page.eval(`initShell({ fonts: ${lit(fonts)} })`);
    await evalClick('gear');
    if (name === 'shell') {
      assert.equal(await page.eval(`document.querySelector(${lit(button(name))}).disabled`), true);
      const read = await controlId();
      await reply(read, snapshot(shells[0]));
      assert.equal(await page.eval(`document.querySelector(${lit(button(name))}).disabled`), false);
    }
    assert.equal(await shownValue(name), current);
    const items = menu(name) + ' [role=menuitemradio]';
    const checked = () => page.eval(`[...document.querySelectorAll(${lit(items)})].map((item) =>
      [item.textContent, item.getAttribute('aria-checked'), !!item.querySelector('svg')])`);
    await mouseClick(button(name));
    assert.deepEqual(await shown(name), [true, true]);
    assert.deepEqual(await checked(), choices.map((choice) => [choice, String(choice === current), choice === current]));
    assert.equal(await page.eval(`(() => {
      const menu = document.querySelector(${lit(menu(name))});
      const a = document.querySelector(${lit(button(name))}).getBoundingClientRect();
      const b = menu.getBoundingClientRect();
      return b.left === a.left && (b.top >= a.bottom || b.bottom <= a.top) && b.width >= a.width &&
        b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight &&
        (${lit(name)} !== 'font' || (menu.scrollHeight > menu.clientHeight && getComputedStyle(menu).scrollbarWidth === 'thin'));
    })()`), true);
    await assertTypingFocus(page, '#settings');
    await key('Escape');
    assert.deepEqual(await shown(name), [false, true]);
    await assertTypingFocus(page, '#settings');

    await mouseClick(button(name));
    assert.deepEqual(await shown(name), [true, true]);
    await mouseClick('#settings-title');
    assert.deepEqual(await shown(name), [false, true]);

    await mouseClick(button(name));
    await mouseClick(`${items}:nth-child(${choices.indexOf(next) + 1})`);
    assert.deepEqual(await shown(name), [false, true]);
    if (name === 'shell') {
      const set = await controlId();
      assert.deepEqual((await controlRequests()).at(-1).request, { t: 'set-shell', seq: set, id: 'pwsh' });
      assert.equal(await page.eval(`document.querySelector(${lit(button(name))}).disabled`), true);
      await reply(set, { t: 'set-shell-result', seq: set, ok: false });
      assert.equal(await page.eval("document.querySelector('#shell-warning').hidden"), false);
      assert.equal(await shownValue(name), current);
      await mouseClick(button(name));
      assert.equal(await choose(name, next), true);
      const retry = await controlId();
      await reply(retry, { t: 'set-shell-result', seq: retry, ok: true });
      const read = await controlId();
      await reply(read, snapshot(shells[1]));
      assert.equal(await page.eval("document.querySelector('#shell-warning').hidden"), true);
    } else {
      assert.equal((await saved())[field], stored);
    }
    assert.equal(await shownValue(name), next);
    await mouseClick(button(name));
    assert.deepEqual(await checked(), choices.map((choice) => [choice, String(choice === next), choice === next]));
  });

  await t.test('the shipped choice and an installed Maple Mono remain distinct', async () => {
    await loadSettings('en', 800, 500);
    const installed = ['Cascadia Code', 'Maple Mono', 'Maple Mono NF'];
    const init = (family) => page.eval(`initShell({ fonts: ${lit(installed)}, saved: ${lit({ version: 1, prefs: { family } })} })`);
    const sample = () => page.eval("getComputedStyle(document.getElementById('sample')).fontFamily");
    await init('Missing Mono');
    assert.equal(await shownValue('font'), 'Maple Mono');
    assert.match(await sample(), /^"Deskway Maple Mono"/);
    await init('Maple Mono');
    assert.equal(await shownValue('font'), 'Maple Mono (installed)');
    assert.match(await sample(), /^"Maple Mono"/);
    const link = await terminalConfirmation();
    await init(null);
    await evalClick('gear');
    await mouseClick(button('font'));
    assert.equal(await choose('font', 'Cascadia Code'), true);
    await page.eval(`terminalMessage(${lit(link)}, true, ${lit(chineseOutput)})`);
    const englishStack = await chineseGlyphFont(page, ['Cascadia Code', ...systemMono, 'Deskway Terminal CJK']);
    assert.equal(await sample(), englishStack);
    const translated = { lang: 'zh-Hans', dict: HOST_TEXTS['zh-Hans'] };
    await page.eval(`setLang(${lit(translated)})`);
    const stack = await chineseGlyphFont(page, ['Cascadia Code', ...systemMono, 'Deskway Terminal CJK zh-Hans']);
    assert.equal(await sample(), stack);
    assert.equal(await page.eval("getComputedStyle(document.querySelector('.xterm-rows')).fontVariantLigatures"), 'none');
    await evalClick('restore');
    assert.equal(await shownValue('font'), 'Maple Mono');
    assert.match(await sample(), /^"Deskway Maple Mono"/);
  });

  await t.test('the font stepper applies and stores size and disables each limit', async () => {
    await loadSettings('en', 800, 500);
    await evalClick('gear');
    const stepper = '#settings .stepper';
    const width = () => page.eval(`document.querySelector(${lit(stepper)}).getBoundingClientRect().width`);
    const originalWidth = await width();
    assert.equal(await page.eval(`document.querySelector(${lit(stepper + ' output')}).value`), '12');
    for (const [side, count, limit] of [['first', 4, 8], ['last', 24, 32]]) {
      const selector = `${stepper} button:${side}-of-type`;
      await page.eval(`for (let n = 0; n < ${count}; n++) document.querySelector(${lit(selector)}).click(); true`);
      assert.equal((await saved()).size, limit);
      assert.deepEqual(await page.eval(`[
        document.querySelector(${lit(stepper + ' output')}).value,
        document.querySelector('#sample').style.fontSize,
        document.querySelector(${lit(selector)}).disabled
      ]`), [String(limit), `${limit}px`, true]);
      assert.equal(await width(), originalWidth);
    }
  });

  await t.test('shell lookups refresh the sidebar cache and saves finish after settings closes', async () => {
    await loadSettings('en', 640, 480);
    const close = () => page.eval(`new Promise((resolve) => {
      document.getElementById(${lit('settings')}).addEventListener(${lit('close')}, () => resolve(true), { once: true });
      document.getElementById(${lit('settings-close')}).click();
    })`);
    await evalClick('gear');
    const read = await controlId();
    await close();
    await evalClick('gear');
    assert.equal(await controlId(), read);
    await reply(read, snapshot(shells[0]));
    assert.equal(await shownValue('shell'), 'Command Prompt');
    await mouseClick(button('shell'));
    assert.equal(await choose('shell', 'PowerShell 7'), true);
    const set = await controlId();
    await close();
    await reply(set, { t: 'set-shell-result', seq: set, ok: true });
    const next = await controlId();
    assert.notEqual(next, set);
    await reply(next, snapshot(shells[1]));
    await evalClick('gear');
    await reply(await controlId(), snapshot(shells[1]));
    await page.eval(`document.querySelector('#settings .stepper button:last-of-type').click()`);
    assert.equal((await saved()).size, 13);
    await evalClick('restore');
    assert.equal((await saved()).size, 12);
    assert.equal(await shownValue('shell'), 'PowerShell 7');
    assert.deepEqual((await controlRequests()).map(({ request }) => request),
      [{ t: 'shells' }, { t: 'set-shell', seq: set, id: 'pwsh' }, { t: 'shells' }, { t: 'shells' }]);
  });

  await t.test('a failed shell lookup displays a message beside the disabled picker', async () => {
    await loadSettings('en', 640, 480);
    await evalClick('gear');
    await reply(await controlId(), null);
    assert.equal(await page.eval(`document.querySelector(${lit(button('shell'))}).disabled`), true);
    assert.equal(await page.eval("document.querySelector('#shell-warning:not([hidden])')?.textContent"),
      HOST_TEXTS.en['terminal.shell_load_failed']);
  });

  await t.test('losing the terminal connection fails pending shell and group requests', async () => {
    await loadSettings('en', 1024, 600);
    const workspace = `setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit([otherGroup])})`;
    await page.eval(`${workspace}; $('group-create').click();
      const input = $('group-name-field');
      input.value = 'Nightly';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      $('group-name-confirm').click();
      $('gear').click();`);
    const requests = await controlRequests();
    assert.deepEqual(requests.map(({ request }) => request.t), ['shells', 'terminal-group']);
    const groupRequest = requests[1].id;
    await page.eval(`setTerminalStatus(null, false, 'epoch')`);
    assert.equal(await page.eval("$('shell-warning').textContent"), HOST_TEXTS.en['terminal.shell_load_failed']);
    await page.eval(workspace);
    await reply(groupRequest, { t: 'terminal-group-result', seq: groupRequest, ok: true });
    assert.deepEqual(await page.eval("[$('group-create').disabled, $('group-warning').hidden, $('group-warning').textContent]"),
      [false, false, HOST_TEXTS.en['terminal.groupFailed']]);
    assert.deepEqual((await controlRequests()).map(({ request }) => request.t), ['shells', 'terminal-group', 'shells']);
  });

  await t.test('the local terminal pane rejects a gzip replay by default', async () => {
    await loadSettings('en', 640, 480);
    await page.eval(`setTerminalStatus([], false, 1)`);
    const link = await openLink();
    await connected(link);
    await page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify({ t: 'opened', id: 1, replay: 32, encoding: 'gzip' }))})`);
    assert.equal(await page.eval("document.querySelector('.terminal-pane-notice')?.firstChild.textContent"), 'Could not open the terminal');
    assert.deepEqual(await page.eval("[$('status').hidden, $('status').textContent]"), [true, '']);
    assert.ok(await page.eval(`bridge.some((m) => m.cmd === ${lit('disconnect')} && m.id === ${lit(link)})`));
  });

  for (const [lang, label] of [
    ['en', 'New terminals use'], ['zh-Hans', '新终端使用'], ['zh-Hant', '新終端機使用'],
  ]) {
    for (const [width, height] of [[640, 480], [800, 500]]) {
      await loadSettings(lang, width, height);
      assert.equal(await page.eval(`document.getElementById(
        document.querySelector(${lit(button('shell'))}).getAttribute('aria-labelledby').split(' ')[0]).textContent`), label);
      if (lang === 'en' && width === 640) {
        const directions = ['north', 'east', 'south', 'west', 'north-east', 'north-west', 'south-east', 'south-west'];
        assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('#resize-strips > div')})].map((strip) => {
          strip.dispatchEvent(new PointerEvent(${lit('pointerdown')}, { button: 0, isPrimary: true }));
          return [strip.dataset.direction, getComputedStyle(strip).cursor];
        })`), directions.map((dir, i) => [dir, ['ns', 'ew', 'ns', 'ew', 'nesw', 'nwse', 'nwse', 'nesw'][i] + '-resize']));
        assert.deepEqual(await page.eval(`['add', 'gear'].map(id => getComputedStyle($(id)).cursor)`), ['pointer', 'pointer']);
        assert.deepEqual(await page.eval(`bridge.filter((m) => m.cmd === ${lit('resize')}).map((m) => m.direction)`), directions);
        const maximize = () => page.eval(`(() => {
          const button = document.getElementById(${lit('maximize')});
          return [...button.querySelectorAll(${lit('svg')})].map((icon) => getComputedStyle(icon).display !== ${lit('none')}).concat(button.getAttribute(${lit('aria-label')}));
        })()`);
        await page.eval('setShellMaximized(false)');
        assert.deepEqual(await maximize(), [true, false, 'Maximize']);
        assert.equal(await page.eval(`(() => {
          const bar = document.querySelector('.hbar').getBoundingClientRect();
          const strip = document.querySelector('[data-direction="north"]').getBoundingClientRect();
          const regions = bridge.findLast((m) => m.cmd === 'regions');
          const matches = (id, region) => {
            const { x, y, width, height } = document.getElementById(id).getBoundingClientRect();
            return [x, y, width, height].every((value, i) => value === region[i]);
          };
          return strip.bottom === bar.top && matches('maximize', regions.maximize) &&
            matches('drag', regions.drag[0]) && matches('brand', regions.drag[1]) &&
            regions.drag[0][1] === bar.top && regions.drag[0][3] === bar.height;
        })()`), true);
        assert.equal(await page.eval("bridge.findLast((m) => m.cmd === 'regions').viewport === innerWidth"), true);
        const hoverBackground = "getComputedStyle($('maximize')).backgroundColor";
        const before = await page.eval(hoverBackground);
        await page.eval('setShellMaximizeHover(true)');
        await page.until(`${hoverBackground} !== ${lit(before)}`, 'native caption hover paints');
        await page.eval('setShellMaximizeHover(false)');
        await page.until(`${hoverBackground} === ${lit(before)}`, 'native caption hover fades back');
        assert.equal(await page.eval(`setShellMaximized(true); getComputedStyle(document.getElementById(${lit('resize-strips')})).display`), 'none');
        assert.deepEqual(await maximize(), [false, true, 'Restore Down']);
        await page.eval('setShellMaximized(false)');
        assert.deepEqual(await page.eval(`(({ cursor, userSelect }) => [cursor, userSelect])(getComputedStyle(document.getElementById(${lit('brand')})))`), ['default', 'none']);
      }
      await evalClick('gear');
      assert.deepEqual(await controls(), [
        'theme-label', 'shell-label', 'history-label', 'font-label', 'title-mode-label', 'text-size-label', 'sample',
        'confirm-close-label', 'sidebar-mode-label', 'sidebar-single-line-label', 'sidebar-collapse-label', 'shortcuts',
      ]);
      assert.equal(await page.eval(`getComputedStyle(document.getElementById(${lit('resize-strips')})).display`), 'none');
      await page.eval('document.fonts.ready.then(() => true)');
      const geometry = await page.eval(`(() => {
        const dialog = document.querySelector('#settings');
        const rect = dialog.getBoundingClientRect();
        const list = document.querySelector('#shortcuts');
        const close = document.querySelector('#settings-close').getBoundingClientRect();
        return {
          width: rect.width, margins: [rect.left, rect.top, innerWidth - rect.right, innerHeight - rect.bottom],
          overflow: [dialog.scrollWidth - dialog.clientWidth, list.scrollWidth - list.clientWidth],
          scrollable: list.scrollHeight > list.clientHeight,
          groups: list.querySelectorAll('section').length,
          closeInside: close.left >= rect.left && close.right <= rect.right && close.top >= rect.top && close.bottom <= rect.bottom,
          display: [getComputedStyle(list).overflowY, getComputedStyle(dialog.querySelector('.settings-columns')).display],
          wrappedLabels: [...dialog.querySelectorAll('.setting-row')].flatMap((row) => {
            const text = document.createRange();
            text.selectNodeContents(row.firstElementChild);
            // A clipped line ends in an ellipsis as several boxes on the same line.
            return new Set([...text.getClientRects()].map((box) => Math.round(box.top))).size === 1 ? [] : [row.firstElementChild.textContent];
          }),
        };
      })()`);
      assert.equal(geometry.width, Math.min(810, width - 32), lang);
      assert.ok(geometry.margins.every((margin) => margin >= 7), `${lang} ${width} × ${height}: ${geometry.margins}`);
      assert.deepEqual(geometry.overflow, [0, 0], lang);
      assert.ok(geometry.scrollable && geometry.closeInside, lang);
      assert.deepEqual([geometry.groups, ...geometry.display], [4, 'auto', 'grid'], lang);
      assert.deepEqual(geometry.wrappedLabels, [], `${lang} ${width} × ${height}`);
      await page.eval(`document.querySelector('#shortcuts [data-shortcut-action=right]').click();
        document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'KeyE', altKey: true, shiftKey: true }))`);
      assert.equal(await page.eval("$('shortcut-warning').hidden"), false);
    }
  }
  assert.deepEqual(page.errors, []);
});
