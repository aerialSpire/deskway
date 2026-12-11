import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click } from '../browser-input.mjs';
import { centre, HOST_TEXTS, hover, lit, tap } from '../e2e/harness.mjs';
import { launch, assertTypingFocus, chineseOutput, homeGroup, systemMono, chineseGlyphFont, hostWindow } from './harness.mjs';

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

test('Native Shell settings', { timeout: 90000 }, async (t) => {
  const { page, loadSettings, evalClick, controls, mouseClick, press, key, button, menu, shown, watchSettingsClose, shownValue, saved, openLink, controlRequests, controlId, shells, snapshot, reply, connected, choose, rows, status } = await hostWindow(t);
  const bindTerminal = async (link, id) => {
    await connected(link);
    for (const message of [{ t: 'bound', id, number: id, shell: 'Git Bash' }, { t: 'attach-ready', id }, { t: 'opened', id, number: id, replay: 0 }]) {
      await page.eval(`terminalMessage(${lit(link)}, false, ${lit(lit(message))})`);
    }
    return link;
  };
  const terminalConfirmation = async (height = 500) => {
    await loadSettings('en', 800, height);
    await status();
    return bindTerminal(await openLink(), 1);
  };
  const fonts = ['Consolas', 'Cascadia Mono', ...Array.from({ length: 24 }, (_, i) => `Monospace ${i + 1}`)];

  await t.test('Settings keeps shortcut recording at the window and answers Enter and Escape', async () => {
    await loadSettings('en', 800, 500);
    for (const dismiss of ['Enter', 'Escape']) {
      await mouseClick('#gear');
      await assertTypingFocus(page, '#settings');
      assert.equal(await page.eval("!!document.querySelector('[data-shortcut-action=find_terminal]')"), false);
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
      assert.deepEqual((await saved()).shortcuts, { right: 'Shift+Tab' });
      await watchSettingsClose();
      await key(dismiss);
      assert.equal(await page.eval("document.getElementById('settings').open"), false);
      // Let the close event finish dismissing the window's modal surface before checking focus.
      await page.eval('settingsClosed');
      await assertTypingFocus(page, 'body');
    }
  });

  await t.test('a clipped setting label shows its full text on hover, focus and tap', async () => {
    await loadSettings('en', 640, 480);
    await evalClick('gear');
    const label = '#shell-label';
    const full = HOST_TEXTS.en['terminal.new_shell'];
    const tip = "(() => { const tip = $('clip-tip'); return tip.hidden ? null : tip.textContent; })()";
    assert.deepEqual(await page.eval(`(() => {
      const text = document.querySelector(${lit(label)}), style = getComputedStyle(text);
      text.style.maxWidth = '40px';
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

  await t.test('shell, history and font pickers dismiss and apply the checked choice', async () => {
    await loadSettings('en', 800, 500);
    await page.eval(`initShell({ fonts: ${lit(fonts)} })`);
    await evalClick('gear');
    for (const [name, choices, current, next, field, stored] of [
    ['shell', shells.map(({ name }) => name), 'Command Prompt', 'PowerShell 7'],
    ['history', ['1,000', '5,000', '10,000', '20,000', '50,000'], '20,000', '5,000', 'scrollback', 5000],
    ['font', ['Maple Mono', ...fonts], 'Maple Mono', 'Cascadia Mono', 'family', 'Cascadia Mono'],
  ]) {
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
      await key('Escape');
    }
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
      document.querySelector(${lit('#settings .dialog-close')}).click();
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
    const workspace = `setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit([homeGroup])})`;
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
        'theme-label', 'shell-label', 'confirm-close-label', 'history-label', 'font-label', 'title-mode-label', 'text-size-label', 'sample',
        'sidebar-mode-label', 'sidebar-single-line-label', 'sidebar-collapse-label', 'shortcuts',
      ]);
      assert.equal(await page.eval(`getComputedStyle(document.getElementById(${lit('resize-strips')})).display`), 'none');
      await page.eval('document.fonts.ready.then(() => true)');
      const geometry = await page.eval(`(() => {
        const dialog = document.querySelector('#settings');
        const rect = dialog.getBoundingClientRect();
        const list = document.querySelector('#shortcuts');
        const close = document.querySelector('#settings .dialog-close').getBoundingClientRect();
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
      const numbered = await page.eval(`[...document.querySelectorAll('#shortcuts [data-shortcut-action^="terminal_"]')]
        .map((button) => [button.dataset.shortcutAction, button.ariaLabel, button.textContent])`);
      const texts = HOST_TEXTS[lang];
      assert.deepEqual(numbered.map(([action]) => action), [...Array.from({ length: 8 }, (_, i) => 'terminal_' + (i + 1)), 'terminal_last']);
      assert.deepEqual(numbered.map(([, label], i) => label),
        [...Array.from({ length: 8 }, (_, i) => texts['terminal.terminal_number'].replace('{number}', String(i + 1))),
          texts['terminal.terminal_last']]);
      assert.deepEqual(numbered.map(([, , chord], i) => chord),
        Array.from({ length: 9 }, (_, i) => 'Ctrl+Shift+' + (i + 1)));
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
