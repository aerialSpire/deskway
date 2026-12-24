import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click } from '../browser-input.mjs';
import { HOST_TEXTS, hover, LANGS, lit } from '../e2e/harness.mjs';
import { textSelection, launch, assertTypingFocus, hostWindow } from './harness.mjs';

test('the host groups live tools by session and hides idle connections', async t => {
  const { page, loadHost } = await launch(t);
  await loadHost('overlay', 'en', 560, 180);
  const alex = { name: 'Alex', id: 'one', desktop: true, terminal: true, files: true };
  const other = { name: 'Alex', id: 'two', files: true };
  const draw = (person, tools, ai = []) => page.eval(`setState(${lit({ person, tools, ai })})`);
  const rows = () => page.eval(`[...document.querySelectorAll('.who:not([hidden])')].map(row =>
    [...row.querySelectorAll('.tag')].map(tag => tag.textContent))`);
  await draw('Alex', [alex, other], [{ name: 'Deskway' }]);
  assert.deepEqual(await rows(), [['Desktop', 'Terminal', 'Files'], ['Files'], ['AI']]);
  await draw(null, [{ ...alex, desktop: false }]);
  assert.deepEqual(await rows(), [['Terminal', 'Files']]);
  await page.eval("document.querySelector('.workspace .primary').click()");
  assert.deepEqual(await page.eval("bridge.filter(m => m.cmd === 'disconnect-workspace').at(-1)"), { cmd: 'disconnect-workspace', id: 'one' });
  await draw(null, []);
  assert.deepEqual(await rows(), []);
  assert.deepEqual(page.errors, []);
});

test('host panel privacy mode follows the local setting during a session', { timeout: 30000 }, async (t) => {
  const { page, loadHost } = await launch(t);
  await loadHost('panel', 'en', 380, 700);
  const dict = HOST_TEXTS.en;
  const render = (extra = {}) => page.eval(`(() => {
    window.render(${lit({ enrolled: true, service: true, service_running: true, service_checked: true,
      online: true, remote_access: true, privacy_supported: true, controller: 'Phone', workspaces: [], ...extra })});
    return true;
  })()`);
  await render();
  assert.equal(await page.eval(`$('locked-access').getAttribute('aria-checked')`), 'false');
  for (const on of [true, false]) {
    await page.eval(`$('locked-access').click()`);
    assert.deepEqual(await page.eval('bridge.at(-1)'), { cmd: 'locked-access', on });
    await render({ locked_access: on });
    assert.equal(await page.eval(`$('locked-access').getAttribute('aria-checked')`), String(on));
  }
  assert.equal(await page.eval(`$('privacy-row').previousElementSibling === $('lock-row') && !$('privacy-row').hidden`), true);
  assert.equal(await page.eval(`$('privacy').getAttribute('aria-checked')`), 'false');
  assert.equal(await page.eval(`$('privacy').getAttribute('aria-label')`), dict['panel.privacy']);
  assert.equal(await page.eval(`$('privacy-note').textContent`), dict['panel.privacy_note']);
  assert.equal(await page.eval("($('privacy-note').scrollWidth <= $('privacy-note').clientWidth)"), true);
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

test('wrapped host status messages align their second line with the first-line dot', async t => {
  const { page, loadHost, mountPanel } = await hostWindow(t);
  await loadHost('panel', 'zh-Hans', 380, 700);
  const name = 'Edge · Windows Remote Browser on the Development Workstation';
  await mountPanel({ controller: name, version: '0.3.0-trial.651e86ad', latency: { bars: 4, text: '83 ms' },
    workspaces: [{ id: 'w', name }], ai_state: 'on',
    ai_sessions: [{ id: 'ai', name, since: 1 }] });
  await page.eval('document.fonts.ready.then(() => true)');
  for (const selector of ['#status-line', '#workspace-sessions', '#ai-row', '#ai-sessions']) {
    const geometry = await page.eval(`(() => {
      const dot = document.querySelector('${selector} .dot');
      const mark = dot.getBoundingClientRect();
      const lines = dot.nextElementSibling.getClientRects();
      return { count: lines.length, first: lines[0].left - mark.right, next: lines[1]?.left - mark.left,
        center: mark.top + mark.height / 2 - (lines[0].top + lines[0].height / 2) };
    })()`);
    assert.ok(geometry.count >= 2 && geometry.first > 0 && Math.abs(geometry.next) < 1 &&
      Math.abs(geometry.center) < 3, selector + JSON.stringify(geometry));
  }
});

test('Native panel, setup and overlay', { timeout: 90000 }, async (t) => {
  const { page, loadHost, loadSettings, controls, mouseClick, press, paneMenuButton, key, button, frames, openLink, connected, macPanel, mountPanel, setup, status, bindTerminal } = await hostWindow(t);
  const surfaces = [
    { name: 'panel', load: async () => { await loadHost('panel', 'en', 380, 700); await mountPanel(); }, controls: ['close'] },
    { name: 'setup', load: async () => { await loadHost('setup', 'en', 500, 520); await page.eval(`render(${lit(setup)})`); }, controls: ['close'] },
    { name: 'terminal', load: () => loadSettings('en', 800, 500), controls: ['minimize', 'maximize', 'window-close'] },
    { name: 'terminal on macOS', load: async () => { await loadSettings('en', 800, 500); await page.eval('initShell({ mac: true, inset: 72 })'); }, controls: [] },
  ];
  const terminalConfirmation = async (height = 500) => {
    await loadSettings('en', 800, height);
    await status();
    return bindTerminal(await openLink(), 1);
  };
  const { selectAll, selection, selectionEvents, dragText } = textSelection(page);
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
  const assertFixtureInput = async () => {
    await page.eval("document.body.append(Object.assign(document.createElement('input'), { id: 'fixture-input' }))");
    await assertInputSelection('#fixture-input');
  };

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

  await t.test('setup uninstall names the open terminals it will close and still fits the window', async () => {
    for (const lang of ['en', 'zh-Hans', 'zh-Hant']) {
      await loadHost('setup', lang, 460, 470);
      const warning = () => page.eval("document.querySelector('#main p.warn')?.textContent ?? null");
      await page.eval("render({ page: 'uninstall', mode: 'uninstall', steps: [], terminals: 0 })");
      assert.equal(await warning(), null, lang);
      await page.eval("render({ page: 'uninstall', mode: 'uninstall', steps: [], terminals: 3 })");
      assert.match(await warning(), /3/, lang);
      assert.ok(await page.eval("(() => { const main = document.getElementById('main'); return main.scrollHeight <= main.clientHeight; })()"), lang);
    }
  });

  await t.test('control and transfer strips use equal visible insets', async () => {
    const inset = async (first, last) => {
      const [left, right] = await page.eval(`(() => {
        const bar = document.getElementById('bar');
        const box = bar.getBoundingClientRect();
        const bounds = (selector) => document.querySelector(selector).getBoundingClientRect();
        return [bounds(${lit(first)}).left - box.left, box.right - bounds(${lit(last)}).right];
      })()`);
      assert.ok(left > 0 && Math.abs(left - right) < 1, first);
      return left;
    };
    await loadHost('overlay', 'en', 560, 160);
    await page.eval("setState({ person: 'Alex', ai: [] })");
    const left = await inset('#person .warning svg', '#end');
    await page.eval("document.querySelector('#person .warning').click()");
    assert.equal(await page.eval("document.querySelector('#tip span').getBoundingClientRect().left"), left);
    await page.eval("hideTip(); setState({ ai: [{ name: 'Deskway' }] })");
    await inset('#ai-row .warning svg', '#stop-ai');
    await page.eval("setState({ person: 'Alex', ai: [{ name: 'Deskway' }] })");
    await inset('#person .warning svg', '#end');
    await inset('#ai-row .warning svg', '#stop-ai');
    await loadHost('transfer', 'en', 560, 160);
    await page.eval("setNote({ text: 'Receiving 2 files' })");
    await inset('#note', '#note');
    await page.eval("setNote({ text: 'Received 2 files', folder: true })");
    await inset('#note', '#folder');
  });

  await t.test('control strip labels fit at the narrow width', async () => {
    await loadHost('overlay', 'en', 560, 160);
    await page.eval(`setState({ person: 'Alex'.repeat(80), ai: [{ name: 'Deskway'.repeat(80) }] });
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

  await t.test('panel, setup and Shell keep window buttons inset', async () => {
    for (const { name, load, controls } of surfaces) {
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
      assert.equal(button.radius, '6px');
      assert.equal(button.label, true);
      const selector = '#' + button.id;
      const [x, y] = await hover(page, selector);
      await page.until(`document.querySelector(${lit(selector)}).matches(':hover') &&
        getComputedStyle(document.querySelector(${lit(selector)})).backgroundColor !== 'rgba(0, 0, 0, 0)'`, 'shared window-button hover');
    }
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
    assert.ok(Math.abs(layout.titleCenter - 26) <= 0.5, 'the title line sits 8 below the top, on every system');
    assert.equal(layout.drag.title_center, layout.titleCenter);
    assert.deepEqual(layout.drag.rect, layout.area);
    assert.equal(layout.drag.rect[0], inset + 4);
    assert.ok(layout.drag.rect[2] <= layout.languageLeft);
    assert.equal(layout.languageRightGap, 8);
    assert.ok(Math.abs(layout.languageCenter - layout.titleCenter) <= 0.5);
  });

  await t.test('the panel and strip name 0, 1, 2 and 4 AI sessions in each language', async () => {
    const ais = ['Claude', 'Codex', 'Cursor', 'Assistant'].map((name, i) => ({ id: 'ai' + i, name, since: i + 1 }));
    for (const lang of LANGS) {
      const dict = HOST_TEXTS[lang];
      const words = (key, values) => dict[key].replace(/\{(\w+)\}/g, (_, k) => values[k]);
      const names = ['', 'Claude', words('ai.names.two', { name: 'Claude', other: 'Codex' }),
        words('ai.names.more', { name: 'Claude', n: 3 })];
      await loadHost('panel', lang, 340, 700);
      for (const [i, count] of [0, 1, 2, 4].entries()) {
        const sessions = ais.slice(0, count);
        await mountPanel({ ai_state: 'on', ai_sessions: sessions });
        const expected = count ? words(count === 1 ? 'panel.ai_using' : 'panel.ai_using_many', { name: names[i] }) : dict['panel.ai_on'];
        assert.deepEqual(await page.eval(`[ $('ai-line').textContent, $('ai-line').title,
          $('stop-ai').textContent, ...[...$('ai-sessions').querySelectorAll('.text')].map(el => el.textContent) ]`),
          [expected, sessions.map(({ name }) => name).join('\n'), dict['panel.stop_ai'], ...sessions.map(({ name }) => name)]);
        if (count) {
          await page.eval(`[...$('ai-sessions').querySelectorAll('button')].at(-1).click()`);
          assert.deepEqual(await page.eval('bridge.at(-1)'), { cmd: 'disconnect-ai', id: sessions.at(-1).id });
        }
      }
      await page.eval("$('stop-ai').click()");
      assert.deepEqual(await page.eval('bridge.at(-1)'), { cmd: 'stop-ai' });
      await loadHost('overlay', lang, 560, 180);
      for (const [i, count] of [0, 1, 2, 4].entries()) {
        const sessions = ais.slice(0, count);
        await page.eval(`setState(${lit({ ai: sessions })})`);
        assert.deepEqual(await page.eval("[$('ai-row').hidden, $('ai').textContent, $('ai').title]"),
          [count === 0, count ? words(count === 1 ? 'overlay.ai' : 'overlay.ai_many', { name: names[i] }) : '',
            sessions.map(({ name }) => name).join('\n')]);
      }
    }
  });

  await t.test('the panel header alone sets the distance to whatever shows first under it', async () => {
    await loadHost('panel', 'en', 380, 700);
    const running = { service: true, service_running: true, service_checked: true };
    const states = {
      'signed out': { enrolled: false, online: false },
      'AI client': { ...running, ai_sessions: [{ id: 'ai1', name: 'Claude Code', since: 1 }], ai_state: 'on' },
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

  await t.test('the running local service shows its whole line and keeps its buttons inside, in each language', async () => {
    const state = { phase: 'running', enabled: true, available: true, own: true, has_data: true, address: 'https://deskway.local:8443' };
    for (const lang of LANGS) {
      await loadHost('panel', lang, 340, 700);
      await mountPanel({ local: { state } });
      assert.deepEqual(await page.eval(`(() => {
        const line = $('local-line'), row = $('local-status').getBoundingClientRect();
        const outside = ['local-open', 'hub-sign-in', 'local-stop'].filter((id) => {
          const button = $(id).getBoundingClientRect();
          return !button.width || button.left < row.left || button.right > row.right;
        });
        return { text: line.textContent, cut: line.scrollWidth > line.clientWidth, outside };
      })()`), { text: HOST_TEXTS[lang]['local.running'], cut: false, outside: [] }, lang);
    }
  });

  await t.test('panel and setup menus dismiss without moving focus', async () => {
    for (const { load } of surfaces.filter(({ name }) => ['panel', 'setup'].includes(name))) {
      await load();
      const trigger = '#lang .lang-btn';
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
    }
  });

  await t.test('panel local-service dialog cancels with Enter and Escape', async () => {
    await loadHost('panel', 'en', 380, 700);
    await mountPanel({ local: { state: { phase: 'off', available: true } } });
    const overlayVisible = () => page.eval("!document.getElementById('local-overlay').hidden");
    for (const dismiss of ['Enter', 'Escape']) {
      await mouseClick('#local-start');
      assert.equal(await overlayVisible(), true);
      await assertTypingFocus(page, 'body');
      await key(dismiss);
      assert.equal(await overlayVisible(), false);
      await assertTypingFocus(page, 'body');
    }
  });

  await t.test('remote, quit and terminal confirmations route their answers', async () => {
    await loadHost('panel', 'en', 380, 700);
    for (const [name, trigger, dismiss, show, answer] of [
    ['remote', '#remote-yes', '#remote-no',
      () => mountPanel({ remote_confirmation: { account: 'Test account', server: 'https://deskway.example' } }), 'remote-answer'],
    ['quit', '#quit-yes', '#quit-no', () => mountPanel({ quit_confirmation: true }), 'quit-answer'],
    ['terminal', '#confirm-action', '#confirm-cancel',
      () => page.eval(`document.querySelector('#panes .pane-label [data-pane-action=close_pane]').click()`), null],
    ]) {
    const terminal = name === 'terminal';
    const dialog = terminal ? '#confirm' : `#${name}-dialog`;
    const open = () => page.eval(`document.querySelector(${lit(dialog)}).open`);
    for (const [selector, allow] of [[dismiss, false], ['Escape', false], ['Enter', false], [trigger, true]]) {
      if (terminal) await terminalConfirmation();
      else await page.eval('bridge.length = 0');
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
    }
  });

  await t.test('native windows keep UI text unselected and allow fields and problem notes to be selected', async () => {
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

    await loadHost('setup', 'en', 500, 550);
    for (const step of ['welcome', 'installed', 'uninstall', 'working', 'done', 'failed']) {
      await page.eval(`render(${lit({ ...setup, page: step, steps: [] })})`);
      await assertUiText('#main h1');
    }
    await assertFixtureInput();

    await loadHost('overlay', 'en', 560, 180);
    await page.eval(`setState(${lit({ person: 'Alex', ai: [{ name: 'Deskway' }] })})`);
    await assertUiText('#text');
    await assertUiText('#ai');
    await loadHost('transfer', 'en', 560, 180);
    await page.eval(`setNote(${lit({ text: 'Receiving 2 files' })})`);
    await assertUiText('#note');
    await assertFixtureInput();
  });

  assert.deepEqual(page.errors, []);
});
