import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click, keyboardOf } from '../browser-input.mjs';
import { centre, HOST_TEXTS, LANGS, lit, q, tap, words } from '../e2e/harness.mjs';
import { launch, assertTypingFocus } from './harness.mjs';
import { CAPS, PROTOCOL_VERSION } from '../../web/static/js/proto.js';

const devices = [
  { id: 'online', name: 'Online workstation', online: true, version: PROTOCOL_VERSION, app: '0.2.1' },
  { id: 'offline', name: 'Offline workstation', online: false, version: PROTOCOL_VERSION, app: '0.2.1', last_seen: Math.floor(Date.now() / 1000) - 185 },
  { id: 'update', name: 'Update available', online: true, version: PROTOCOL_VERSION - 1, app: '0.1.3' },
  { id: 'held', name: 'Shared workstation', online: true, version: PROTOCOL_VERSION, app: '0.2.1',
    controller: { name: '跨地區協作工作站 '.repeat(16), connecting: false } },
];

test('browser sign-in and main pages keep focus in typing places', async (t) => {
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
  const typeOf = (selector) => page.eval(`document.querySelector(${lit(selector + ' input')}).type`);
  const toggle = async (selector, pointer = click) => pointer(page, await centre(page, selector + ' button'));
  await t.test('web sign-in masks its password before submission', async () => {
    await load();
    await page.eval(`import('/js/views/login.js').then(({ showLogin }) => { showLogin(); })`);
    const field = '.login .password-field';
    await page.eval('document.querySelector(' + lit(field + ' input') + ').value = ' + lit(value));
    await toggle(field, tap);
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
    await toggle(field(2));
    await page.eval(`window.revealedPassword = document.querySelector(${lit(field(2) + ' input')});`);
    await click(page, await centre(page, '#dialog-root .dialog-actions button[type="button"]'));
    assert.equal(await page.eval('revealedPassword.type === "password"'), true);
    await page.until('!revealedPassword.isConnected', 'password form finishes its exit and is removed');
    await change('account.name');
    assert.equal(await page.eval('document.querySelector("#dialog-root .password-field input").autocomplete'), 'current-password');
  });

  await t.test('host panel sign-in masks when the persistent form is hidden', async () => {
    await loadHost('panel', 'zh-Hant', 380, 700);
    await page.eval(`render(${lit({ name: 'Office PC', enrolled: false, online: false, workspaces: [] })})`);
    const field = '#login .password-field';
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

test('the controller appearance follows the system and stays in sync across windows', async (t) => {
  const { page, load, openPreferences } = await launch(t);
  const scheme = (value) => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
  const check = (tab, theme) => tab.until(`(() => {
    const root = document.documentElement;
    const ground = getComputedStyle(root).getPropertyValue('--ground').trim();
    return root.dataset.theme === ${lit(theme)} && document.querySelector('meta[name="theme-color"]').content === ground;
  })()`, theme + ' appearance and theme color');
  const showList = () => page.eval(`fixture.showDevices(${lit(devices)})`);
  const choose = async (mode) => {
    await page.eval("document.querySelector('.theme-btn').click()");
    assert.ok(await page.clickText('.theme-btn + [role="menu"] [role="menuitemradio"]', words('appearance.' + mode), { exact: true }));
  };

  // Wide enough that the bar has room for the appearance menu: narrower, it goes into the account's menu.
  await page.metrics(1280, 800);
  await scheme('light');
  await load();
  await check(page, 'light');
  await showList();
  await page.eval("document.querySelector('.theme-btn').click()");
  assert.equal(await page.eval("document.querySelector('.theme-btn + .menu [aria-checked=\"true\"]').textContent"), words('appearance.system'));
  await page.eval("document.querySelector('.theme-btn').click()");
  await scheme('dark');
  await check(page, 'dark');
  const other = await openPreferences();
  await choose('light');
  await check(page, 'light');
  await check(other, 'light');
  await load();
  await check(page, 'light');
  await showList();
  await choose('dark');
  await check(page, 'dark');
  await check(other, 'dark');
  await scheme('light');
  await check(page, 'dark');
  await choose('system');
  await check(page, 'light');
  await scheme('dark');
  await check(page, 'dark');
});

test('a needed update replaces card thumbnails and detail display tiles', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const [online, offline, update] = devices;
  const headless = { ...online, id: 'headless', caps: [] };
  const loading = { ...online, id: 'loading' };
  const screens = [
    { id: 'left', x: 0, y: 0, w: 1280, h: 800, primary: true },
    { id: 'right', x: 1280, y: 0, w: 1280, h: 800 },
  ];
  await page.eval(`(async () => {
    const { state } = await import('/js/state.js');
    const { renderList } = await import('/js/views/list.js');
    const { renderDetail } = await import('/js/views/detail.js');
    fixture.showDevices(${lit([online, offline, headless, loading, update,
      { ...update, id: 'update-offline', online: false }, { ...update, id: 'update-headless', caps: [] }])});
    delete state.thumbs.loading;
    renderList();
    window.showDetail = (id, fields) => {
      state.deviceId = id;
      const device = state.devices.find(d => d.id === id);
      Object.assign(device, fields);
      state.screenThumbs[id + '|left'] = state.thumbs[id];
      renderDetail();
    };
  })()`);
  const updateText = words('update.computer', { name: update.name });
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('.card .thumb-inner'), thumb =>
    [thumb.textContent, thumb.querySelector('img')?.hidden ?? null])`), [
    ['', false], [words('thumb.none'), null], [words('thumb.noDesktop'), null], [words('thumb.loading'), true],
    ...Array(3).fill([words('update.required'), null]),
  ]);
  const noTakeover = "!document.querySelector('.preview-hint, .preview.clickable, button.preview, .preview button')";

  await page.eval(`showDetail('update', ${lit({ displays: screens, version: PROTOCOL_VERSION })})`);
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('.preview .display-tile img'), img => img.hidden)`), [false, true]);
  assert.equal(await page.eval("document.querySelector('.display-wait').textContent"), words('thumb.loading'));
  for (const fields of [{ version: update.version }, { online: false }, { online: true, caps: [] }]) {
    await page.eval(`showDetail('update', ${lit(fields)})`);
    assert.equal(await page.eval("document.querySelector('.page > .version-note .text').textContent"), updateText);
    assert.equal(await page.eval("!document.querySelector('.preview img')"), true);
    assert.equal(await page.eval(noTakeover), true);
  }
  await page.eval(`showDetail('update', ${lit({ version: PROTOCOL_VERSION })})`);
  assert.equal(await page.eval("document.querySelector('.page > .notice').textContent"), words('session.noDesktop'));
  assert.equal(await page.eval(noTakeover), true);
  await page.eval(`showDetail('update', ${lit({ caps: [CAPS.DESK] })})`);
  assert.equal(await page.eval("document.querySelectorAll('.preview .display-tile').length"), 2);
  assert.equal(await page.eval("document.querySelector('.preview-hint').textContent"), words('detail.hint'));
  await page.eval("showDetail('offline', {})");
  assert.equal(await page.eval("document.querySelector('.preview.offline .thumb-inner').textContent"), words('detail.offline'));
  assert.equal(await page.eval(noTakeover), true);
  await page.eval("showDetail('loading', {})");
  assert.equal(await page.eval("document.querySelector('.preview [data-placeholder]').textContent"), words('thumb.loading'));
});

test('computer cards keep status on one line and replace stale latency when offline', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const showDevices = (rows) => page.eval(`fixture.showDevices(${lit(rows)})`);
  await load();
  for (const width of [1280, 320]) {
    await page.metrics(width, 844);
    await showDevices(devices);
    const rows = await page.eval(`Array.from(document.querySelectorAll('.card'), (card) => {
      const row = card.querySelector('.status');
      const frame = card.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(row).lineHeight);
      const parts = [...row.querySelectorAll('.presence, .ver')], holder = card.querySelector('.thumb-line > span');
      return {
        fits: rect.left >= frame.left && rect.right <= frame.right && rect.height <= line + 1 &&
          row.scrollWidth === row.clientWidth && parts.every((el) => el.getBoundingClientRect().height <= line + 1),
        clips: !!holder && holder.scrollWidth > holder.clientWidth && getComputedStyle(holder).textOverflow === 'ellipsis',
      };
    })`);
    assert.ok(rows.every(({ fits }) => fits), `${width}px: status fits on one line`);
    assert.equal(rows.at(3).clips, true, 'a long holder ends in an ellipsis on the picture');
  }

  const status = () => page.eval(`(() => {
    const row = document.querySelector('.card .status');
    const presence = row.querySelector('.presence');
    const version = row.querySelector('.ver');
    return { presence: presence.textContent, version: version.textContent, latency: row.querySelector('.lat')?.textContent ?? null,
      sameLine: presence.getBoundingClientRect().top === version.getBoundingClientRect().top };
  })()`);
  assert.deepEqual(await status(), { presence: words('status.online'), version: 'v0.2.1',
    latency: null, sameLine: true });
  await showDevices([{ ...devices[0], online: false, last_seen: Math.floor(Date.now() / 1000) - 185 }, ...devices.slice(1)]);
  assert.deepEqual(await status(), { presence: words('status.offlineSince', { ago: words('time.minutes.other', { n: 3 }) }),
    version: 'v0.2.1', latency: null, sameLine: true });
});

test('a computer card keeps its size and every line its place whatever the computer is doing', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  const usage = { used: 3, total: 10 };
  const base = { ...devices[0], caps: [CAPS.DESK, CAPS.VITALS], vitals: { cpu: 99, memory: usage, disks: [{ name: 'C:', system: true, ...usage }] } };
  const long = 'An extraordinarily long name '.repeat(8);
  const states = [{}, { name: long }, { vitals: undefined }, { vitals: { ...base.vitals, disks: [] } }, { app: undefined }, { caps: [] },
    { online: false, last_seen: 1 }, { online: false, version: undefined, app: undefined, caps: undefined, vitals: undefined },
    { controller: { name: long, connecting: false } }, { version: PROTOCOL_VERSION - 1 }, { key_status: 'sign_in_again' },
    { ai: { sessions: [{ name: long, since: 1 }] } }].map((state, i) => ({ ...base, id: 'card-' + i, ...state }));
  for (const lang of LANGS) for (const [width, height, touch] of [[1280, 900, false], [900, 700, false], [390, 844, true]]) {
    if (width === 1280) await load({ lang });
    await page.metrics(width, height, touch);
    await page.eval(`fixture.showDevices(${lit(states)})`);
    const shapes = await page.eval(`[...document.querySelectorAll('.card')].map((card) => {
      const top = card.getBoundingClientRect().top;
      return JSON.stringify([card, ...card.querySelectorAll('.card-name, .status, .ver, .vitals')].map((el) => {
        const box = el.getBoundingClientRect();
        return [el.className, Math.round(box.top - top), Math.round(box.height)];
      }).filter(([name]) => name !== 'ver'));
    })`);
    assert.equal(new Set(shapes).size, 1, `${lang} at ${width}: ${[...new Set(shapes)].join(' | ')}`);
    assert.equal(await page.eval(`[...document.querySelectorAll('.card .ver')].every((el) => Math.abs(
      el.closest('.status').getBoundingClientRect().right - el.getBoundingClientRect().right) < 1)`), true, 'the version stands at the right edge');
    assert.equal(await page.eval('document.documentElement.scrollWidth <= innerWidth'), true);
  }
  assert.deepEqual(page.errors, []);
});
