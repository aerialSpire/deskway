import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, keyboardOf, touch, touchDrag } from '../browser-input.mjs';
import { lit, WEB_TEXTS } from '../e2e/harness.mjs';
import { capture, settle, launch } from './harness.mjs';

test('the component gallery fits both layouts, windows and themes', { timeout: 90000 }, async t => {
  const { page, loadComponents } = await launch(t);
  for (const touch of [false, true]) for (const gallery of ['page', 'caption']) for (const theme of ['light', 'dark']) {
    const width = touch ? 390 : 1280;
    await loadComponents({ lang: 'en', theme, width, height: 844, touch, gallery });
    await page.metrics(width, 844, touch, 1);
    await settle(page);
    assert.deepEqual(await page.eval(`[document.documentElement.scrollWidth <= innerWidth, document.querySelectorAll('.gallery .lat').length,
      !!document.querySelector('.toast'), !!document.querySelector('.gallery .empty-actions')]`), [true, 3, true, true]);
    const name = ['gallery', width, gallery, theme].join('-');
    const check = async (suffix, ...selectors) => {
      await settle(page);
      const { result } = await page.send('Page.captureScreenshot', { format: 'png' });
      const contrast = await page.eval(`(async () => {
        const image = new Image();
        image.src = 'data:image/png;base64,${result.data}';
        await image.decode();
        const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
        ctx.drawImage(image, 0, 0);
        return ${lit(selectors)}.map(selector => {
          const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
          if (x < 0 || y < 0 || x + width > image.width || y + height > image.height) return -1;
          // Compare the painted text and its background inside the component, excluding borders.
          const pad = selector.endsWith('.signal') ? 0 : 4;
          const pixels = ctx.getImageData(x + pad, y + pad, width - 2 * pad, height - 2 * pad).data;
          let low = 255, high = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            const value = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
            low = Math.min(low, value);
            high = Math.max(high, value);
          }
          return high - low;
        });
      })()`);
      await capture(page, name + suffix);
      selectors.forEach((selector, i) => assert.ok(contrast[i] > (selector.endsWith('.signal') ? 12 : 45), name + ' ' + selector + ' contrast ' + contrast[i]));
    };
    await check('', '#save', '.gallery .list', '.toast',
      ...[3, 4, 5].map(row => '.gallery .list > :nth-child(' + row + ') .lat .signal'));
    const { activate, key } = input(page, touch);
    await activate('#keyboard-menu');
    await page.until("!!document.querySelector('.menu:popover-open')", 'gallery menu');
    await check('-menu', '.menu:popover-open');
    await key('Escape', 27);
    await page.eval("document.querySelector('.gallery .empty-actions').scrollIntoView({ block: 'center' })");
    await check('-lower', '.gallery [data-state=loading]', '.gallery .empty-actions button');
    await page.eval("document.querySelector('#split').scrollIntoView({ block: 'center' })");
    await check('-controls', '#split');
    await activate('#question');
    await page.until("!!document.querySelector('.overlay .dialog')", 'gallery dialog');
    await check('-dialog', '.overlay .dialog h2', '.overlay .dialog-actions .primary');
  }
});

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

test('a long native choice scrolls to the initially focused row and keeps Cancel in view', { timeout: 30000 }, async (t) => {
  const { page, loadComponents } = await launch(t);
  await loadComponents({ lang: 'en', theme: 'light', width: 360, height: 450, touch: true });
  await page.eval(`(async () => {
    const { choiceDialog } = await import('/js/ui/choice-dialog.js');
    const dialog = choiceDialog(document.body, { id: 'choice', cancelLabel: 'Cancel', signal: new AbortController().signal });
    window.choiceAnswer = dialog.choose({ heading: 'New terminal', initialFocus: 24,
      rows: () => Array.from({ length: 25 }, (_, id) => ({ id, name: 'Computer ' + id, sub: 'Ready' })) });
  })()`);
  assert.deepEqual(await page.eval(`(() => {
    const list = document.querySelector('#choice .list');
    const cancel = document.querySelector('#choice .dialog-actions button');
    return [list.scrollTop > 0, list.scrollHeight > list.clientHeight,
      document.activeElement.textContent, cancel.getBoundingClientRect().bottom <= innerHeight];
  })()`), [true, true, 'Computer 24Ready', true]);
  await input(page, true).activate('#choice .dialog-actions button');
  assert.equal(await page.eval('choiceAnswer'), undefined);
  assert.equal(await page.eval('document.querySelector("#choice").open'), false);
});

test('the close button of every kind of dialog does what Cancel does', { timeout: 30000 }, async (t) => {
  const { page, loadComponents } = await launch(t);
  await loadComponents({ lang: 'en', theme: 'light', width: 390, height: 844, touch: true });
  const { activate } = input(page, true);
  await page.eval(`(async () => {
    const { choiceDialog } = await import('/js/ui/choice-dialog.js');
    const choice = choiceDialog(document.body, { id: 'choice', cancelLabel: 'Cancel', signal: new AbortController().signal });
    const { events, dialogs } = components;
    window.openers = {
      question: () => dialogs.dialog('Question', null, [{ label: 'Cancel', run: () => events.push('cancelled') }, { label: 'Go', run: () => events.push('go') }]),
      form: () => document.querySelector('#form').click(),
      native: () => document.querySelector('#native').click(),
      choice: () => { choice.choose({ heading: 'Computer', rows: () => [{ id: 1, name: 'One' }] }).then((answer) => events.push('answer ' + answer)); },
      mandatory: () => dialogs.dialog('Allow?', null, [{ label: 'Deny' }, { label: 'Allow' }], { mustAnswer: true }),
    };
  })()`);
  const open = ':is(.overlay:not(.dialog-leaving) .dialog, dialog.dialog[open])';
  for (const [name, events] of [['question', ['cancelled']], ['form', []], ['native', []], ['choice', ['answer undefined']]]) {
    await page.eval(`components.events.length = 0; openers.${name}(); true`);
    await page.until(`document.querySelector(${lit(open + ' .dialog-close')})`, name + ' opens');
    await activate(open + ' .dialog-close');
    await page.until(`!document.querySelector(${lit(open)})`, name + ' closes');
    await page.until(`JSON.stringify(components.events) === ${lit(JSON.stringify(events))}`, name + ' answers as Cancel');
  }
  await page.eval('openers.mandatory(); true');
  assert.deepEqual(await page.eval(`[!!document.querySelector(${lit(open)}), !!document.querySelector(${lit(open + ' .dialog-close')})]`), [true, false]);
});

test('library controls fit on a narrow touch screen and keep typing focus', { timeout: 120000 }, async (t) => {
  const { page, loadComponents } = await launch(t);
  for (const [width, height, finger, theme] of [[360, 800, true, 'dark'], [1024, 650, false, 'light']]) {
    const lang = 'en';
    const label = `${theme} ${width} ${finger ? 'touch' : 'mouse'}`;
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
  const menu = '#keyboard-menu + .menu:popover-open';
  assert.deepEqual(await page.eval(`(() => {
    const group = document.querySelector(${lit(menu + ' .menu-label')});
    const choice = group.nextElementSibling;
    return [group.textContent, choice.role, choice.ariaChecked, choice.querySelector('.menu-item-label').textContent];
  })()`), ['New terminal', 'menuitemradio', 'false', 'Terminal']);
  const choice = menu + ' .menu-label + .menu-item';
  await page.eval(`document.querySelector(${lit(choice)}).focus()`);
  await key('Enter', 13);
  assert.equal(await page.eval('components.events.at(-1)'), 'group-choice');
  assert.equal(await page.eval('document.querySelector("#keyboard-menu").ariaExpanded'), 'false');
  await activate('#keyboard-menu');
  await page.eval(`document.querySelector(${lit(choice)}).focus()`);
  await key('Escape', 27);
  assert.equal(await page.eval('document.querySelector("#keyboard-menu").ariaExpanded'), 'false');

  const [x, y] = await point('#divider');
  await touchDrag(page, [x, y], [x + 36, y]);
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
