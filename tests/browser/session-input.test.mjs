import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click, keyboardOf, swipe, touch } from '../browser-input.mjs';
import { centre, lit, q, t as tText, tap } from '../e2e/harness.mjs';
import { launch, assertTypingFocus, capture, stageTyping, enterAlt, mouseReporting, overlay, search, visible, sessionTerminal } from './harness.mjs';

const leaveAlt = '\x1b[?1049l';
const onscreenKey = (code) => `.keypad .kb-row [data-code="${code}"]`;

test('Remote terminal keyboard and gestures', { timeout: 90000 }, async (t) => {
  const { page, load, write, cell, exists, output, buffer, scrollRows, press, key, searchKey, mouseClick, tapElement, tapSearch, hold, run } = await sessionTerminal(t);
  const portrait = { width: 390, height: 844, type: 'portraitPrimary', angle: 0 };
  const landscape = { width: 844, height: 390, type: 'landscapePrimary', angle: 90 };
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
    const clock = [performance.now, window.requestAnimationFrame, window.cancelAnimationFrame];
    window.restoreScrollClock = () => {
      [performance.now, window.requestAnimationFrame, window.cancelAnimationFrame] = clock;
    };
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

  await t.test('a physical key is remembered during attach and replay', async () => {
    for (const replay of [false, true]) {
    await load({ attach: true });
    assert.ok(await page.eval(exists('.keypad:not(.collapsed)')));
    if (replay) await page.eval(`fixture.openChannel(); fixture.receive(${lit({ t: 'opened', number: 1, replay: 4 })})`);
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
    }
  });

  await t.test('input panels keep their choices across views and terminal exit', async () => {
    await load({ attach: true });
    await page.eval(`fixture.openChannel(); fixture.receive({ t: 'opened', id: 1, number: 1 }); fixture.showDesktop()`);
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

  for (const [name, windowSize, dragged, short] of [
    ['portrait', portrait, true], ['short landscape', landscape, false, true],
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

      if (auto) {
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
      fixture.openChannel(); fixture.receive({ t: 'opened', id: 1, number: 1 });`);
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

  await run('a 300px drag follows the finger at small, large and default text sizes', async () => {
    await write(scrollRows(300));
    for (const font of [22, 10, defaultFont]) {
      const current = await page.eval('fixture.term.options.fontSize');
      if (font !== current) {
        await touch(page, 'touchStart', [[188 - 5 * current, 200], [188 + 5 * current, 200]]);
        await touch(page, 'touchMove', [[188 - 5 * font, 200], [188 + 5 * font, 200]]);
        try { await page.until(`fixture.term.options.fontSize === ${lit(font)}`, 'target font size'); }
        finally { await touch(page, 'touchEnd', []); }
      }
      await page.eval('fixture.term.scrollToBottom()');
      const height = await rowHeight();
      const before = await viewportY();
      const drag = timedTouch();
      await drag('touchStart', [{ x: 160, y: 400 }], 0);
      for (let i = 1; i <= 30; i++) await drag('touchMove', [{ x: 160, y: 400 + 10 * i }], 16 * i);
      const draggedTo = await viewportY();
      if (font === defaultFont) await stepAnimation();
      await drag('touchEnd', [], 580);
      assert.equal(before - draggedTo, Math.floor(300 / height));
      if (font === defaultFont) assert.deepEqual(await page.eval('[stepScroll(), stepScroll()]'), [draggedTo, draggedTo]);
      assert.equal(await output(), '');
    }
    await page.eval(`localStorage.removeItem(${lit('deskway.terminalTextSize')})`);
  });

  await run('touch and latest output both stop a flick that keeps scrolling after lift', async () => {
    await write(scrollRows(300));
    for (const stop of ['new touch', 'latest output']) {
      await page.eval('fixture.term.scrollToBottom()');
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
      await page.eval('restoreScrollClock()');
    }
  });

  await run('a terminal gesture sends one report per row in each cursor and mouse mode', async () => {
    for (const screen of ['', enterAlt]) {
      await write(screen + mouseReporting + 'mouse reporting');
      await page.eval('fixture.sent.length = 0');
      await tap(page, await cell(20, 10));
      await page.until(`fixture.sent.join('') === ${lit('\x1b[<0;21;11M\x1b[<0;21;11m')}`, 'tap reports mouse press and release');
    }
    for (const [screen, mode, up, down] of [
      [enterAlt, '', /\x1b\[A/g, /\x1b\[B/g],
      [enterAlt + '\x1b[?1h', '', /\x1bOA/g, /\x1bOB/g],
      ['', mouseReporting, /\x1b\[<64;\d+;\d+M/g, /\x1b\[<65;\d+;\d+M/g],
      [enterAlt, mouseReporting, /\x1b\[<64;\d+;\d+M/g, /\x1b\[<65;\d+;\d+M/g],
    ]) {
      await write(leaveAlt + '\x1b[?1l\x1b[?1002l\x1b[?1006l\x1b[H\x1b[2J' + screen + mode + 'full screen app');
      await page.eval('fixture.sent.length = 0');
      const rows = Math.floor(300 / await rowHeight());
      for (const [start, dy, expected] of [[400, 30, up], [700, -30, down]]) {
        await page.eval('fixture.sent.length = 0');
        await swipe(page, [160, start], [0, dy], 10);
        const input = await output();
        assert.equal((input.match(expected) ?? []).length, rows);
        assert.equal(input.replace(expected, ''), '');
      }
    }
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

  await run('physical Escape repeats stay local after closing selection and search', async () => {
    await write('select this text');
    for (const tool of [overlay, search]) {
      await page.eval('fixture.sent.length = 0');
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
    }
  });

  assert.deepEqual(page.errors, []);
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

test('the text being composed keeps its room on both sides however long it gets', { timeout: 30000 }, async (t) => {
  const { page, load } = await sessionTerminal(t);
  await load({ attach: true });
  await page.eval(`document.querySelector('.text-box').focus()`);
  const text = '我们把今天下午的会议改到明天上午十点，请大家提前准备好材料';
  await page.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  assert.deepEqual(await page.eval(`(() => {
    const box = document.activeElement;
    const { paddingLeft, paddingRight, borderRadius } = getComputedStyle(box);
    return [box.classList.contains('composing'), box.scrollWidth > box.clientWidth, box.scrollLeft > 0,
      paddingLeft, paddingRight, box.clientLeft, box.offsetWidth - box.clientWidth, parseFloat(borderRadius) >= box.offsetHeight / 2];
  })()`), [true, true, true, '0px', '0px', 16, 32, true]);
  await capture(page, 'composing-strip');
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
  await page.eval(`fixture.openChannel(); fixture.receive(${lit({ t: 'opened', id: 1, number: 1 })})`);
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
    await message({ t: 'opened', id: 7, number: 7 });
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
    // Cross the acknowledgement warning delay while the fast request should stay silent.
    await new Promise((resolve) => setTimeout(resolve, 550));
    assert.deepEqual(await page.eval('sendingChanges'), []);

    await page.eval(`window.slowInputAt = Date.now(); ${terminal}.emulator.input(${lit('slow')})`);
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
    assert.ok(await page.eval('Date.now()') - appeared >= 300);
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
    // The two bytes the computer confirmed are not typed again.
    assert.equal(await page.eval(draft + '.value'), 'ho draft');
    await click(send);
    await ack(8);
    assert.equal(await page.eval(draft + '.value'), 'ho draft');
    await ack(1);
    await page.until(draft + ".value === ''", 'Compose cleared after the full paste and Enter');
  });
  assert.deepEqual(page.errors, []);
});
