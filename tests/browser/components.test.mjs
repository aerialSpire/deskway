import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, keyboardOf, touch } from '../browser-input.mjs';
import { lit, LANGS, WEB_TEXTS } from '../e2e/harness.mjs';
import { launch } from './harness.mjs';

function input(page, finger) {
  const point = (selector) => page.eval(`(() => {
    const el = document.querySelector(${lit(selector)});
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const { x, y, width, height } = el.getBoundingClientRect();
    return [x + width / 2, y + height / 2];
  })()`);
  const activate = async (selector) => {
    const at = await point(selector);
    if (!finger) return click(page, at);
    // The browser sends the click after the touch command has returned.
    await page.eval(`tapped = false; document.addEventListener('click', () => { tapped = true; }, { capture: true, once: true })`);
    await touch(page, 'touchStart', [at]);
    await touch(page, 'touchEnd', []);
    await page.until('tapped', 'tap clicks ' + selector);
  };
  const { press } = keyboardOf(page);
  const key = async (code, windowsVirtualKeyCode) => {
    const options = { key: code === 'Space' ? ' ' : code, windowsVirtualKeyCode };
    await press(code, true, options);
    if (code === 'Enter') await page.send('Input.dispatchKeyEvent', { type: 'char', key: code, text: '\r' });
    await press(code, false, options);
  };
  return { point, activate, key };
}

test('library controls fit both orientations and themes in every language', { timeout: 120000 }, async (t) => {
  const { page, loadComponents } = await launch(t);
  for (const lang of LANGS) for (const theme of ['light', 'dark']) {
    for (const [width, height] of [[360, 800], [1024, 650]]) for (const finger of [false, true]) {
      const label = `${lang} ${theme} ${width} ${finger ? 'touch' : 'mouse'}`;
      await loadComponents({ lang, theme, width, height, touch: finger });
      const { activate, key } = input(page, finger);
      assert.deepEqual(await page.eval(`[
        document.documentElement.dataset.theme,
        document.documentElement.lang,
        document.documentElement.scrollWidth === document.documentElement.clientWidth,
        document.querySelector('#question').getBoundingClientRect().height,
      ]`), [theme, lang, true, 44], label);
      await page.eval('document.querySelector("#typing").focus()');
      await activate('#menu');
      await page.until('document.querySelector("#menu").ariaExpanded === "true"', 'menu opens');
      assert.deepEqual(await page.eval(`(() => {
        const menu = document.querySelector('#menu + .menu');
        const { left, right, width } = menu.getBoundingClientRect();
        return [left >= -.5, right <= innerWidth, width > 0, document.activeElement.id];
      })()`), [true, true, true, 'typing'], label);
      for (const [code, vk] of [['Tab', 9], ['ArrowDown', 40], ['Home', 36], ['End', 35], ['Enter', 13], ['Space', 32]]) {
        await key(code, vk);
        assert.equal(await page.eval('document.querySelector("#menu").ariaExpanded'), 'true', label);
      }
      await key('Escape', 27);
      assert.deepEqual(await page.eval('[document.querySelector("#menu").ariaExpanded, document.activeElement.id]'), ['false', 'password'], label);
      await activate('.stepper button:last-child');
      await activate('.stepper button:last-child');
      assert.deepEqual(await page.eval(`[
        document.querySelector('.stepper output').value, document.querySelector('.stepper button:last-child').disabled,
      ]`), ['10', true], label);

      await page.eval(`(() => {
        const pass = document.querySelector('#password');
        pass.value = 'An example password';
        pass.focus();
        pass.setSelectionRange(3, 8, 'backward');
        // Chrome can reset the selection after changing the input type. Observe the restored range during the toggle.
        pass.setSelectionRange = (...range) => {
          HTMLInputElement.prototype.setSelectionRange.call(pass, ...range);
          components.passwordSelection = [pass.selectionStart, pass.selectionEnd, pass.selectionDirection];
        };
      })()`);
      await activate('.password-toggle');
      assert.deepEqual(await page.eval(`(() => {
        const field = document.querySelector('.password-field');
        const pass = field.querySelector('input');
        const toggle = field.querySelector('button');
        const { x, y, width, height } = toggle.getBoundingClientRect();
        const cx = x + width / 2, cy = y + height / 2;
        const r = parseFloat(getComputedStyle(toggle).getPropertyValue('--h-compact')) / 2 - 1;
        const hit = [[cx - r, cy], [cx + r, cy], [cx, cy - r], [cx, cy + r]]
          .every(([px, py]) => document.elementFromPoint(px, py)?.closest('button') === toggle);
        return [pass.type, pass.value, document.activeElement === pass, ...components.passwordSelection,
          toggle.getAttribute('aria-label'), toggle.ariaPressed, hit];
      })()`), ['text', 'An example password', true, 3, 8, 'backward', WEB_TEXTS[lang]['password.hide'], 'true', true], label);
      await activate('.password-toggle');
      assert.equal(await page.eval('document.querySelector("#password").type'), 'password', label);
    }
  }
});

test('library menus, dialogs and terminal controls own focus, dismissal and input', { timeout: 60000 }, async (t) => {
  const { page, loadComponents } = await launch(t);
  await loadComponents({ lang: 'en', theme: 'light', width: 390, height: 844, touch: true });
  const { activate, key, point } = input(page, true);
  await page.eval('document.querySelector("#typing").focus()');
  await activate('#question');
  for (const [code, vk] of [['Enter', 13], ['Escape', 27]]) await key(code, vk);
  assert.equal(await page.eval('document.activeElement.matches("#overlays .dialog")'), true);
  assert.deepEqual(await page.eval('components.events'), []);
  await activate('#overlays .primary');
  assert.deepEqual(await page.eval('[components.events[0], document.activeElement.id]'), ['overlay', 'typing']);

  await activate('#form');
  await key('Escape', 27);
  assert.equal(await page.eval('document.activeElement.id'), 'edit');
  await key('Enter', 13);
  await page.until('components.events.includes("form") && document.activeElement.id === "typing"', 'form submitted and typing focus returned');

  await activate('#native');
  assert.equal(await page.eval('!!document.querySelector("dialog:modal")'), true);
  await key('Escape', 27);
  assert.equal(await page.eval('!!document.querySelector("dialog:modal")'), false);
  assert.equal(await page.eval('components.events.includes("native")'), false);
  await activate('#native');
  await activate('#confirm');
  assert.equal(await page.eval('components.events.includes("native")'), true);

  const held = await point('#row');
  await touch(page, 'touchStart', [held]);
  await page.until('!!document.querySelector(".point-menu:popover-open")', 'hold opens point menu');
  await touch(page, 'touchEnd', []);
  assert.equal(await page.eval('components.events.includes("row")'), false);
  await key('Escape', 27);
  await activate('#clipped');
  assert.ok(await page.eval('document.querySelector("#clipped").getAttribute("aria-describedby") === "clip-tip"'));
  await activate('#keyboard-menu');
  await page.eval('document.querySelector(".submenu-trigger").focus()');
  await key('ArrowRight', 39);
  assert.ok(await page.eval('document.activeElement.matches(".menu-item:not(.submenu-trigger)")'));
  await key('Escape', 27);
  assert.ok(await page.eval('document.activeElement.matches(".submenu-trigger")'));
  await key('Escape', 27);
  assert.equal(await page.eval('document.querySelector("#keyboard-menu").ariaExpanded'), 'false');

  await activate('.toolbar-tab');
  assert.equal(await page.eval('components.floating.visible'), true);
  await page.eval('components.floating.hide({ force: true })');
  assert.equal(await page.eval('components.floating.visible'), false);

  const [x, y] = await point('#divider');
  await touch(page, 'touchStart', [[x, y]]);
  await touch(page, 'touchMove', [[x + 36, y]]);
  // Lifting a moving finger starts a fling, and Chrome gives the next tap to ending it.
  await new Promise((resolve) => setTimeout(resolve, 250));
  await touch(page, 'touchEnd', []);
  assert.deepEqual(await page.eval('components.events.at(-1)'), ['split', x + 36]);

  await activate('#compose');
  await page.eval('components.compose.insert("draft")');
  await key('Escape', 27);
  await activate('#compose');
  assert.equal(await page.eval('components.compose.input.value'), 'draft');
  await key('Enter', 13);
  assert.equal(await page.eval('components.events.at(-1)'), 'draft');
  await key('Escape', 27);

  await activate('#search');
  assert.ok(await page.eval('document.activeElement.matches(".terminal-search input")'));
  await page.eval(`components.search.input.value = 'Build'; components.search.input.dispatchEvent(new Event('input'))`);
  assert.equal(await page.eval('components.term.getSelection()'), 'Build');
  await activate('.terminal-search button:last-child');
  assert.equal(await page.eval('document.activeElement.id'), 'typing');

  await page.eval('components.notices.showWaiting()');
  assert.deepEqual(await page.eval(`(() => {
    const bar = document.querySelector('.terminal-opening progress');
    return [bar.value, bar.max];
  })()`), [2048, 4096]);
  await page.eval(`components.stream.openingPhase = 'failed'; components.notices.showWaiting()`);
  await activate('.terminal-opening button.primary');
  assert.equal(await page.eval('components.events.at(-1)'), 'retry-terminal');
  await page.eval('components.notices.stopWaiting()');

  await page.eval(`components.access.show({ reason: 'locked', account: 'Lin' }, true);`);
  assert.ok(await page.eval('document.querySelector(".workspace-access form").getClientRects().length > 0'));
  await page.eval(`components.overview.show({ id: 'term', computer: 'host' }); components.overview.el.hidden = false;`);
  assert.equal(await page.eval('document.querySelector(".terminal-portrait-picture pre").textContent'), 'Build ready');
  await activate('.terminal-portrait-tile');
  assert.equal(await page.eval('components.events.at(-1)'), 'tile');
});

test('the component page renders Shell tabs, panes, sidebar and settings together', { timeout: 30000 }, async (t) => {
  const { page, loadComponents } = await launch(t);
  await loadComponents({ lang: 'zh-Hant', theme: 'dark', width: 1080, height: 780, touch: false });
  await page.eval('components.showShell()');
  const host = 'document.querySelector("#shell-components").contentWindow';
  await page.until(`${host}.bridge?.some(({ cmd }) => cmd === 'ready')`, 'Shell frame ready');
  await page.eval(`(() => {
    const frame = ${host};
    frame.initShell(${lit({ appearance: 'dark', saved: { version: 1, epoch: 'epoch', prefs: { groupsExpanded: true } } })});
    frame.setTerminalStatus(${lit([
      { id: 1, title: 'Build', shell: 'PowerShell', group: 'ws:home', attached: true, here: true },
      { id: 2, title: 'Tests', shell: 'PowerShell', group: 'ws:home', attached: false },
    ])}, false, 'epoch', ${lit([{ id: 'ws:home', name: 'Home', kind: 'workspace' }])});
    const [link] = frame.bridge.filter(({ cmd }) => cmd === 'connect');
    frame.terminalConnected(link.id);
    for (const frameText of ${lit(['bound', 'attach-ready', 'opened'].map((type) => JSON.stringify({ t: type, id: 1 })))}) {
      frame.terminalMessage(link.id, false, frameText);
    }
  })()`);
  const doc = host + '.document';
  await page.until(`!!${doc}.querySelector('.pane .xterm')`, 'Shell pane renderer');
  assert.deepEqual(await page.eval(`[
    ${doc}.querySelectorAll('.tab[aria-selected="true"]').length,
    ${doc}.querySelectorAll('#group-sidebar [data-group-terminal]').length,
    ${doc}.documentElement.scrollWidth === ${doc}.documentElement.clientWidth,
  ]`), [1, 2, true]);
  await page.eval(`${doc}.querySelector('#gear').click()`);
  assert.ok(await page.eval(`!!${doc}.querySelector('#settings:modal .stepper')`));
});
