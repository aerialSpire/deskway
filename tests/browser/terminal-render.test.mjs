import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { swipe, touch } from '../browser-input.mjs';
import { centre, clipboardStub, HOST_TEXTS, hover, lit, q, t as tText, tap, WEB_TEXTS, words } from '../e2e/harness.mjs';
import { launch, assertTypingFocus, stageTyping, enterAlt, mouseReporting, overlay, search, searchRow, searchButton, chineseGlyph, chineseOutput, systemMono, chineseGlyphFont, screenshotPixel, pickTab, visible, hostWindow, sessionTerminal } from './harness.mjs';

const leaveAlt = '\x1b[?1049l';

const copy = `${overlay} button:first-of-type`;

const done = `${overlay} button:last-of-type`;

const webglCanvas = "document.querySelector('.terminal-emulator .xterm-screen > canvas:last-of-type')";

const domRows = "document.querySelector('.terminal-emulator .xterm-rows')";

const cjkLocals = {
  browser: ['PingFang SC Regular', 'PingFangSC-Regular', 'Microsoft YaHei', 'MicrosoftYaHei',
    'Noto Sans CJK SC Regular', 'NotoSansCJKsc-Regular', 'Noto Sans SC Regular', 'NotoSansSC-Regular', 'Noto Sans SC'],
  host: ['PingFang TC Regular', 'PingFangTC-Regular', 'Microsoft JhengHei', 'MicrosoftJhengHeiRegular',
    'Noto Sans CJK TC Regular', 'NotoSansCJKtc-Regular', 'Noto Sans TC Regular', 'NotoSansTC-Regular', 'Noto Sans TC'],
};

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
    probe.style.backgroundColor = 'var(--terminal-screen)';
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
  assert.equal(token, 'rgb(14, 17, 22)', '--terminal-screen resolves to the terminal background');
  assert.equal(pane, token, 'pane background equals --terminal-screen');
  assert.equal(await screenshotPixel(page, clip), token, 'emulator background equals pane background and --terminal-screen');
}

test('terminal backgrounds match the screen token even when mounted off-document', { timeout: 30000 }, async (t) => {
  const { page, load, loadSettings, loadTerminalTool } = await launch(t);

  await t.test('remote session terminal remounted before its surface is attached', async () => {
    await load();
    await assertScreenBackground(page, '.stage');
    await page.eval('fixture.remountDetached()');
    await page.until('fixture.revealed', 'detached emulator has painted');
    await assertScreenBackground(page, '.stage');
  });

  await t.test('terminal tool uses the same background', async () => {
    await page.metrics(800, 500, false);
    await loadTerminalTool();
    await page.until("!!document.querySelector('.pane .xterm')", 'tool emulator mounted');
    await assertScreenBackground(page, '.pane');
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
    const reply = (link, message) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(lit(message))})`);
    for (const [index, link] of links.entries()) {
      await page.eval(`terminalConnected(${lit(link)})`);
      for (const type of ['bound', 'attach-ready']) {
        await reply(link, { t: type, id: rows[index].id, ...(type === 'bound' && { number: rows[index].id }) });
      }
    }
    for (const [index, link] of links.entries()) {
      await page.until(`bridge.some(({ cmd, id, binary, data }) => cmd === 'send' && id === ${lit(link)}
        && !binary && JSON.parse(data).t === 'open')`, 'terminal replay requested');
      await reply(link, { t: 'opened', id: rows[index].id, number: rows[index].id, replay: 0 });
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
    const [gray, screen] = await page.eval(`(() => {
      const row = [...document.querySelector('.pane .xterm-rows').children].find(el => el.textContent.includes('Full-width'));
      return [getComputedStyle(row.firstElementChild).backgroundColor, getComputedStyle(document.querySelector('.pane')).backgroundColor];
    })()`);
    assert.notEqual(gray, screen);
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
  for (const [surface, outcome] of [
    ['browser', 'with both faces loaded'], ['browser', 'after a face fails'],
    ['browser', 'after the wait expires'], ['host', 'with both faces loaded'],
  ]) {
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
        await message(link, { t: 'bound', id: 1, number: 1, shell: 'PowerShell' });
        const frames = () => page.eval("bridge.filter(({ cmd }) => cmd === 'send').map(({ data }) => JSON.parse(data))");
        const [bind] = await frames();
        assert.equal(bind.t, 'bind');
        assert.deepEqual((await frames()).filter(({ t }) => t === 'resize'), []);
        await message(link, { t: 'opened', id: 1, number: 1 });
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
      const next = await page.eval(`fixture.switchTerminal(2); fixture.write('中').then(() => fixture.frames.findLast(({ t }) => t === 'open').id)`);
      assert.equal(next, 2);
      await chineseGlyphFont(page, [family, ...systemMono, cjk]);
    });
  }
});

test('WebGL load failure and context loss fall back to DOM rendering', { timeout: 30000 }, async (t) => {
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
  await page.send('Network.enable');
  await page.send('Network.setBlockedURLs', { urls: ['*/vendor/addon-webgl.mjs'] });
  await load();
  assert.equal(await page.eval(`!!${webglCanvas}`), false);
  await page.eval("fixture.receive('DOM renderer output')");
  await page.until(`${domRows}?.textContent.includes('DOM renderer output')`, 'output rendered by the DOM fallback');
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
    await t.test(`${renderer} follows the terminal grid in both orientations`, async () => {
      for (const [width, height, portrait] of [[390, 844, true], [1280, 800, false]]) {
        await page.metrics(width, height, portrait, portrait ? 3 : 1.25);
        if (portrait) await load();
        else await page.eval('fixture.term.reset()');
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
        if (!portrait) continue;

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
        await tap(page, await centre(page, done));
        await page.until(`!document.querySelector(${lit(overlay)})`, 'copy mode closed before changing orientation');
      }
    });
  }
});

test('the controller history slider hides in alternate-screen TUIs', async (t) => {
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
    return [document.querySelectorAll(${lit(thumb)}).length, style.backgroundColor, getComputedStyle(${bar}).pointerEvents];
  })()`).then(([count, color, pointer]) => [count, color !== 'rgba(0, 0, 0, 0)', pointer]), [1, true, 'auto']);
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

test('a bounded replay loads earlier output and restores the top line', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const output = (start, count) => Array.from({ length: count }, (_, i) => 'History line ' + (start + i)).join('\r\n');
  const tail = output(151, 100) + '\r\nlog'.repeat(900);
  const full = output(1, 150) + '\r\n' + tail;
  const receive = (frame) => page.eval(`fixture.launchTerminalMessage(${lit(frame)})`);
  const replay = (text, truncated) => receive({ t: 'opened', id: 7, number: 7, replay: Buffer.byteLength(text),
    ...(truncated ? { truncated: true, holder_rev: 3 } : {}) });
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
  assert.equal(await page.eval(`${lastOpen}.take`), true);
  assert.equal(await page.eval(`${lastOpen}.holder_rev`), 4);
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

test('Remote terminal replay, selection and search', { timeout: 90000 }, async (t) => {
  const { page, load, openPreferences, write, cell, exists, output, buffer, scrollRows, press, key, searchKey, mouseClick, tapElement, tapSearch, hold, run } = await sessionTerminal(t);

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
    assert.ok(await page.eval(`${notice}.isConnected && ${keyboard}.inert && ${screen}.clientHeight > 0
      && ${surface}.getBoundingClientRect().bottom <= ${keyboard}.getBoundingClientRect().top`));
    assert.equal(await page.eval(`${notice}.querySelector('.terminal-opening-body > span').textContent`), tText('terminal.openConnect'));
    await page.eval('fixture.openChannel()');
    assert.equal(await page.eval(`${notice}.querySelector('.terminal-opening-body > span').textContent`), tText('terminal.openRequest'));
    await page.eval(`fixture.receive(${lit({ t: 'opened', id: 1, number: 1, replay: first.length + last.length })})`);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('.terminal-opening progress')].map(bar => [bar.value, bar.max])`),
      [[0, first.length + last.length]]);
    const watchLastWrite = `fixture.afterWrite(() => {
      window.replayWaiting = !(${visible}) && ${notice}.isConnected && ${keyboard}?.inert;
      const render = fixture.term.onRender(() => {
        window.firstRender = (${visible}) && [0, 1]
          .map((row) => ${buffer}.getLine(row).translateToString(true)).join(' ');
        render.dispose();
      });
    });`;
    if (result === 'error') {
      const status = `document.querySelector(${lit('.terminal-status')})`;
      assert.ok(await page.eval(`${watchLastWrite} fixture.receive(${lit(first)}); fixture.receive(${lit({ t: 'error', why: 'io' })});
        !(${visible}) && ${notice}.isConnected && ${status}.hidden`));
      await page.until(`(${visible}) && !${notice}.isConnected && !${status}.hidden`, 'partial replay and error revealed');
      assert.match(await page.eval('firstRender'), /earlier replay line/);
      assert.ok(await page.eval(`${status}.textContent === ${q('terminal.error.io')}`));
      return;
    }
    await page.eval(`fixture.receive(${lit(first)}); fixture.openPanel()`);
    await page.until(`fixture.frames.some((frame) => frame.t === ${lit('ack')} && frame.bytes === ${lit(first.length)})`, 'first replay frame written');
    assert.ok(await page.eval(`!(${visible}) && ${notice}.isConnected && ${keyboard}.inert`));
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
    await page.until(`(${visible}) && !${notice}.isConnected && !${keyboard}.inert && window.firstRender`, 'completed replay revealed');
    assert.equal(await page.eval('replayWaiting'), true);
    assert.match(await page.eval('firstRender'), /last replay line/);
    assert.equal(await page.eval(`${searchButton}.disabled`), false);
  });

  await t.test('reveal preserves a closing notice set after the final replay write', async () => {
    await load({ attach: true });
    await page.eval(`fixture.openChannel(); fixture.receive(${lit({ t: 'opened', number: 1, replay: 4 })});
      fixture.afterWrite(fixture.terminate);
      fixture.receive(${lit('last')})`);
    await page.until('fixture.revealed', 'replay revealed');
    assert.ok(await page.eval(`!document.querySelector(${lit('.stack > .terminal-status')}).hidden &&
      document.querySelector(${lit('.stack > .terminal-status')}).textContent === ${q('terminal.closing')}`));
  });

  await t.test('a replayed colour question sends no input', async () => {
    await load({ attach: true });
    const replay = '\x1b]11;#203040\x07\x1bc\x1b[38;2;24;48;72m\x1b]11;?\x1b\\paint';
    await page.eval(`fixture.openChannel(); fixture.receive(${lit({ t: 'opened', number: 1, replay: replay.length })});
      fixture.receive(${lit(replay)})`);
    await page.until('fixture.revealed', 'colour replay revealed');
    assert.equal(await page.eval(`${buffer}.getLine(0).getCell(0).getFgColor()`), 0x183048);
    assert.equal(await output(), '');
    await page.eval(`fixture.receive(${lit('\x1b]11;?\x07')})`);
    await page.until('fixture.sent.length > 0', 'emulator reports the reset background in live output');
    assert.equal(await output(), '\x1b]11;rgb:0e0e/1111/1616\x1b\\');
  });

  await t.test('gzip replay renders before reveal and acknowledges compressed chunks', async () => {
    await load({ attach: true });
    const line = 'compressed replay';
    const compressed = gzipSync(line);
    const opened = { t: 'opened', number: 1, replay: compressed.length, encoding: 'gzip' };
    await page.eval(`fixture.hello(true, true); fixture.openChannel(); fixture.receive(${lit(opened)})`);
    assert.deepEqual(await page.eval('fixture.control[0].caps'), ['shells', 'replay-gzip']);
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
    await page.eval(`document.querySelector('${search} input').focus()`);
    await press('ShiftLeft', true);
    await key('Enter', { key: 'Enter', windowsVirtualKeyCode: 13 });
    await press('ShiftLeft', false);
    assert.ok(await page.eval(match) < newer);
    await write(enterAlt);
    await page.until(`!${exists(search)}`, 'entering alternate screen closes search');

    await page.eval('fixture.openPanel()');
    await page.until(`(${searchRow})?.getBoundingClientRect().height > 0 && !(${searchButton})`, 'alternate screen hides search and keeps terminal tools');
    assert.equal(await page.eval(`${searchRow}.querySelector('.stepper').getBoundingClientRect().height > 0`), true);
    await write(leaveAlt);
    await page.until(`(${searchButton})?.getBoundingClientRect().height > 0 && !${searchButton}.disabled`, 'normal screen shows search');


    {
      await page.eval('fixture.preparePanel({ unified: false })');
      await page.until("fixture.launchChannels.has('file-manager')", 'fixture file channel');
      await page.eval('fixture.openPanelFileManager()');
      await page.until("!!document.querySelector('.view-panel .list .view-row button')", 'terminal picker');
      const session = 'fixture.launchSession';
      const terminal = session + '.workspace.terminal';
      const search = `[...document.querySelectorAll('.terminal-tools button')].some(el => el.textContent === ${lit(words('terminal.search'))})`;
      const open = `if (${session}.toolbar.panelKind === 'views') ${session}.toolbar.refreshPanel('views');
        else ${session}.toolbar.togglePanel('views');`;
      await page.eval("document.querySelector('.view-panel .list .view-row button').click()");
      await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === 1)", 'terminal opening');
      await page.eval("fixture.launchTerminalMessage({ t: 'opened', id: 1, number: 1, replay: 0 }); fixture.launchTerminalOutput('Searchable output')");
      await page.until(terminal + '.revealed', 'terminal output revealed');
      await page.eval(open);
      await page.until(search, 'visible terminal has Search');

      await page.eval(`${session}.showView('files'); ${open}`);
      await pickTab(page, 'terminal');
      assert.equal(await page.eval(`${terminal}.revealed && !${terminal}.terminalVisible`), true);
      assert.equal(await page.eval(search), false);

      await page.eval(`${session}.showView('terminal'); ${open}`);
      await pickTab(page, 'terminal');
      await page.until(search, 'Search returns with the visible terminal');
      await page.eval(`${session}.onEnded({ reason: 'left' })`);
    }
  });

  await t.test('find shortcuts open and navigate search while terminal input passes through otherwise', async () => {
    for (const [shortcut, modifiers, mac] of [
      ['Ctrl+Shift+F', ['ControlLeft', 'ShiftLeft'], false],
      ['Cmd+F', ['MetaLeft'], true],
    ]) {
      const { result: { identifier } } = await page.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `Object.defineProperties(navigator, {
          userAgentData: { value: undefined },
          platform: { value: ${lit(mac ? 'MacIntel' : 'Win32')} },
          maxTouchPoints: { value: 0 },
        });`,
      });
      await load();
      await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
      await write('needle old\r\nneedle new');
      await press('ControlLeft', true);
      await key('KeyF');
      await press('ControlLeft', false);
      assert.equal(await output(), '\x06');
      for (const modifier of modifiers) await press(modifier, true);
      await key('KeyF', { key: mac ? 'f' : 'F' });
      for (const modifier of [...modifiers].reverse()) await press(modifier, false);
      await page.until(exists(search), `${shortcut} opens search`);
      await page.send('Input.insertText', { text: 'needle' });
      const match = 'fixture.term.getSelectionPosition()?.start.y';
      await page.until(`${match} !== undefined`, 'search match selected');
      const newer = await page.eval(match);
      await page.eval("document.querySelector('.stage').focus()");
      const find = async (previous) => {
        if (mac) await press('MetaLeft', true);
        if (previous) await press('ShiftLeft', true);
        if (mac) await key('KeyG', { key: previous ? 'G' : 'g', windowsVirtualKeyCode: 71 });
        else await key('F3', { key: 'F3', windowsVirtualKeyCode: 114 });
        if (previous) await press('ShiftLeft', false);
        if (mac) await press('MetaLeft', false);
      };
      await find(true);
      assert.ok(await page.eval(match) < newer);
      await find(false);
      assert.equal(await page.eval(match), newer);
      await key('Escape');
      await page.until(`!${exists(search)} && document.activeElement.matches('.stage, .text-box')`, 'Esc restores terminal focus');
      assert.equal(await output(), '\x06');
      await find(false);
      assert.equal(await output(), mac ? '\x06' : '\x06\x1bOR');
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

  assert.deepEqual(page.errors, []);
});

test('the host terminal thumb appears only with scrollback and keeps xterm scrolling', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const rows = [{ id: 1, here: true, attached: true }];
  const layout = { selected: '1', waiting: [], tabs: [{ id: '1', focus: '1', tree: '1' }] };
  await loadShell({ width: 800, height: 600, shell: { saved: { version: 1, epoch: 'epoch', layout } }, rows });
  const link = await page.eval("bridge.find((message) => message.cmd === 'connect').id");
  await page.eval(`terminalConnected(${lit(link)})`);
  for (const frame of [{ t: 'bound', id: 1, number: 1 }, { t: 'attach-ready', id: 1 }, { t: 'opened', id: 1, number: 1, replay: 0 }]) {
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
  assert.ok(await page.eval(`document.querySelector(${lit(thumb)}).getBoundingClientRect().width > 0`));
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

test('Native Shell replay', { timeout: 90000 }, async (t) => {
  const { page, loadSettings, openLink, connected } = await hostWindow(t);

  await t.test('the local terminal pane rejects a gzip replay by default', async () => {
    await loadSettings('en', 640, 480);
    await page.eval(`setTerminalStatus([], false, 1)`);
    const link = await openLink();
    await connected(link);
    await page.eval(`terminalMessage(${lit(link)}, false, ${lit(lit({ t: 'opened', id: 1, number: 1, replay: 32, encoding: 'gzip' }))})`);
    assert.equal(await page.eval("document.querySelector('.terminal-pane-notice')?.firstChild.textContent"), 'Could not open the terminal');
    assert.deepEqual(await page.eval("[$('status').hidden, $('status').textContent]"), [true, '']);
    assert.ok(await page.eval(`bridge.some((m) => m.cmd === ${lit('disconnect')} && m.id === ${lit(link)})`));
  });

  assert.deepEqual(page.errors, []);
});
