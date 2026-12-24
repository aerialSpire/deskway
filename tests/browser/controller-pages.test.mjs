import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click, hover, keyboardOf } from '../browser-input.mjs';
import { centre, HOST_TEXTS, LANGS, lit, q, tap, words } from '../e2e/harness.mjs';
import { capture, settle, launch, activate, assertTypingFocus, present } from './harness.mjs';
import { CAPS, PROTOCOL_VERSION } from '../../web/static/js/core/proto.js';

const computer = (id, fields) => ({ id, host: id, form: 'computer', access: 'native', ...fields });
const devices = [
  computer('online', { name: 'Online workstation', online: true, version: PROTOCOL_VERSION, app: '0.2.1' }),
  computer('offline', { name: 'Offline workstation', online: false, version: PROTOCOL_VERSION, app: '0.2.1', last_seen: Math.floor(Date.now() / 1000) - 185 }),
  computer('update', { name: 'Update available', online: true, version: PROTOCOL_VERSION - 1, app: '0.1.3' }),
  computer('held', { name: 'Shared workstation', online: true, version: PROTOCOL_VERSION, app: '0.2.1',
    controller: { name: '跨地區協作工作站 '.repeat(16), connecting: false } }),
];

test('browser sign-in and main pages keep focus in typing places', async (t) => {
  const { page, load } = await launch(t);
  await load();
  const { press, key } = keyboardOf(page);
  await page.eval(`import('/js/pages/login.js').then(({ showLogin }) => { showLogin(); return true; })`);
  const active = () => page.eval('document.activeElement.autocomplete');
  await page.until(`document.activeElement.autocomplete === 'username'`, 'sign-in account field');
  await key('Tab');
  assert.equal(await active(), 'current-password');
  // A field shows where typing goes with its accent border and soft ring (styles/components/input.css).
  assert.ok(await page.eval('(() => { const s = getComputedStyle(document.activeElement.closest(".password-field")); return s.boxShadow !== "none" && s.borderTopColor === getComputedStyle(document.documentElement).getPropertyValue("--accent").trim().replace(/^#(..)(..)(..)$/, (m, r, g, b) => `rgb(${parseInt(r, 16)}, ${parseInt(g, 16)}, ${parseInt(b, 16)})`); })()'));
  await press('ShiftLeft', true);
  await key('Tab');
  await press('ShiftLeft', false);
  assert.equal(await active(), 'username');
  for (const pointer of [click, tap]) {
    await pointer(page, await centre(page, '.app-bar .app-bar-account'));
    assert.equal(await active(), 'username');
    await assertTypingFocus(page, '[autocomplete="username"]');
    await key('Escape');
    assert.equal(await active(), 'username');
  }

  await page.eval(`(async () => {
    const { state } = await import('/js/frames/app/state.js');
    state.me = { display: 'Lin', user: 'lin' };
    return true;
  })()`);
  for (const [view, render] of [['list', 'renderList'], ['account', 'renderAccount']]) {
    await page.eval(`import('/js/pages/${view}.js').then((view) => { view[${lit(render)}](); return true; })`);
    await key('Tab');
    await assertTypingFocus(page, 'body');
  }
});

test('the account menu shows languages only on its second level', async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(960, 720, false, 1);
  await load({ lang: 'en', touch: false });
  await page.eval("import('/js/pages/login.js').then(({ showLogin }) => { showLogin(); })");
  const trigger = '.app-bar-account';
  const languages = '.menu:popover-open .menu-item[aria-haspopup=menu]';
  await activate(page, trigger);
  assert.equal(await page.eval("document.querySelectorAll('.menu:popover-open [lang]').length"), 0);
  await hover(page, languages);
  await page.until("document.querySelectorAll('.menu:popover-open').length === 2", 'language submenu on hover');
  assert.ok(await page.eval(`(() => {
    const item = document.querySelector(${lit(languages)});
    const main = item.parentElement.getBoundingClientRect();
    const sub = document.querySelector('.menu:popover-open [lang]').parentElement.getBoundingClientRect();
    const middle = selector => {
      const rect = item.querySelector(selector).getBoundingClientRect();
      return rect.top + rect.height / 2;
    };
    return Math.abs(middle('.menu-item-label') - middle('.menu-item-hint svg')) < 1
      && sub.right <= main.left && sub.left >= 0 && sub.top >= 0 && sub.bottom <= innerHeight;
  })()`));
  assert.deepEqual(await page.eval("[...document.querySelectorAll('.menu:popover-open [lang]')].map(el => el.lang)"), LANGS);
  assert.equal(await page.eval("document.querySelector('.menu:popover-open [lang][aria-checked=true]').lang"), 'en');
  await hover(page, '.menu:popover-open [lang=ja]');
  await capture(page, 'language-submenu');
  await keyboardOf(page).key('Escape');
  await page.until(`document.querySelector(${lit(languages)}) && document.querySelectorAll('.menu:popover-open').length === 1`, 'back to the main menu');
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await page.metrics(360, 720, true, 1);
  await settle(page);
  await activate(page, languages);
  await page.until("document.querySelector('.menu:popover-open [lang=zh-Hans]')", 'touch submenu');
  await tap(page, await centre(page, '.menu:popover-open [lang=zh-Hans]'));
  await page.until("document.documentElement.lang === 'zh-Hans' && !document.querySelector('.menu:popover-open')", 'language selected');
});

test('the bell opens notification settings without a channel and shares the account switch', async (t) => {
  const { page, load } = await launch(t);
  await load({ lang: 'zh-Hans' });
  await page.eval(`(async () => {
    const { state, registerPage } = await import('/js/frames/app/state.js');
    const { renderNotifications } = await import('/js/pages/notifications.js');
    const { renderAccount } = await import('/js/pages/account.js');
    registerPage('notifications', renderNotifications);
    state.me = { user: 'lin', display: 'Lin', notifications: false };
    window.channel = false;
    window.fetch = async (path, options) => {
      if (path === '/api/push') return Response.json({});
      if (!options.body) return Response.json({});
      const { action, event } = JSON.parse(options.body);
      if (action === 'mute' || action === 'unmute') return Response.json({ muted: { [event]: action === 'mute' } });
      return Response.json(channel ? { enabled: action === 'enable' } : { needsChannel: true });
    };
    renderAccount();
    window.bell = document.querySelector('.app-bar-notifications');
    window.message = () => document.querySelector('.toast')?.textContent;
    bell.click();
  })()`);
  await page.until("document.querySelector('[data-page=notifications]') && message()?.includes('请先开启')", 'choose a channel');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-page=notifications] .section-title')]
    .map(title => [title.textContent.split(' · ')[0], title.nextElementSibling.className])`), [['通知类型', 'list'], ['Web Push', 'list'], ['Webhook', 'list']]);
  assert.equal(await page.eval("bell.getAttribute('aria-pressed')"), 'false');
  await page.until("document.querySelector('#setting-notify-done-label')", 'notification types');
  await page.eval(`window.types = [...document.querySelectorAll('[aria-labelledby^="setting-notify-"][role=switch]')]
    .filter(button => button.getAttribute('aria-labelledby') !== 'setting-notify-label');
    window.selected = () => types.map(button => button.getAttribute('aria-checked'))`);
  assert.deepEqual(await page.eval('selected()'), ['true', 'true', 'true']);
  await page.eval('types[1].click()');
  await page.until("selected()[1] === 'false'", 'mute completed tasks');
  await page.eval(`window.toggle = document.querySelector('[aria-labelledby="setting-notifications-label"]');
    channel = true; bell.click()`);
  await page.until("toggle.getAttribute('aria-checked') === 'true' && message()?.includes('已开启')", 'notifications on');
  assert.equal(await page.eval("bell.getAttribute('aria-pressed')"), 'true');
  await page.eval('toggle.click()');
  await page.until("bell.getAttribute('aria-pressed') === 'false' && message()?.includes('已关闭')", 'notifications off');
  assert.equal(await page.eval("toggle.getAttribute('aria-checked')"), 'false');
  assert.deepEqual(await page.eval('selected()'), ['true', 'false', 'true']);
  await page.eval('types[1].click()');
  await page.until("selected()[1] === 'true'", 'restore completed tasks');
});

test('a stalled push subscription leaves local notifications and webhook settings usable', async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`(async () => {
    const { renderNotifications } = await import('/js/pages/notifications.js');
    localStorage.setItem('deskway.notify', '1');
    Object.defineProperty(Notification, 'permission', { value: 'granted' });
    const registration = { pushManager: {
      getSubscription: async () => null,
      subscribe: () => new Promise(resolve => { window.finish = resolve; }),
    }};
    Object.defineProperty(navigator.serviceWorker, 'ready', { value: Promise.resolve(registration) });
    navigator.serviceWorker.getRegistration = async () => registration;
    const schedule = window.setTimeout;
    window.setTimeout = (callback, delay, ...args) => {
      if (delay === 15000) window.expirePush = callback;
      return schedule(callback, delay, ...args);
    };
    window.methods = [];
    window.fetch = async (url, options) => {
      methods.push(options.method);
      return Response.json(url === '/api/push' ? { key: 'key' } : { format: 'text' });
    };
    renderNotifications();
    window.master = document.querySelector('[aria-labelledby="setting-notify-label"]');
    window.background = document.querySelector('[aria-labelledby="setting-push-label"]');
    window.configure = document.querySelector('[data-page="notifications"] .list:last-child .btn');
  })()`);
  await page.until('!background.disabled', 'push available');
  await page.eval('background.click()');
  await page.until('!!window.finish', 'subscription pending');
  assert.deepEqual(await page.eval('[master.disabled, background.disabled, configure.disabled]'), [false, true, false]);
  await page.eval('expirePush()');
  await page.until("!background.disabled && document.querySelector('#setting-push-label-hint.warn') !== null", 'push timed out');
  assert.equal(await page.eval("master.getAttribute('aria-checked')"), 'true');
  await page.eval('window.finish = null; background.click()');
  await page.until('!!window.finish', 'subscription retried');
  await page.eval('master.click()');
  await page.until("master.getAttribute('aria-checked') === 'false' && !master.disabled", 'local notifications off');
  await page.eval("finish({ toJSON: () => ({ endpoint: 'late', keys: {} }) }); configure.click()");
  await page.until("document.querySelector('.webhook-summary')?.textContent.includes('content.text')", 'webhook configuration');
  assert.equal(await page.eval("document.querySelector('.dialog').textContent.includes('false')"), false);
  assert.equal(await page.eval("document.querySelectorAll('.dialog .dialog-actions').length"), 1);
  assert.equal(await page.eval("methods.includes('PUT')"), false);
  await page.eval(`(async () => {
    (await import('/js/ui/page-dialogs.js')).closeDialogs();
    Notification.requestPermission = async () => 'granted';
    window.finish = null;
    master.click();
  })()`);
  await page.until('!background.disabled', 'local notifications restored');
  await page.eval('background.click()');
  await page.until('!!window.finish', 'new subscription');
  await page.eval("finish({ toJSON: () => ({ endpoint: 'current', keys: {} }) })");
  await page.until("background.getAttribute('aria-checked') === 'true'", 'push on');
  assert.equal(await page.eval("methods.filter(method => method === 'PUT').length"), 1);
});

test('account notifications save a masked webhook and test the stored destination', async (t) => {
  const { page, load } = await launch(t);
  await load({ lang: 'zh-Hans' });
  await page.eval(`(async () => {
    const { showWebhook } = await import('/js/pages/notifications.js');
    window.requests = [];
    window.fetch = async (path, options) => {
      if (path !== '/api/notifications') throw new Error(path);
      const body = options.body && JSON.parse(options.body);
      if (body) requests.push(body);
      return Response.json(!body ? {} : body.format ? { format: body.format } : true);
    };
    showWebhook();
  })()`);
  await page.until("document.querySelector('.webhook-format .picker')", 'notification settings');
  await page.metrics(360, 720, true, 1);
  await page.eval("document.querySelector('.webhook-format .picker').click()");
  await page.until("document.querySelector('.webhook-format .menu:popover-open')", 'message formats');
  await page.eval("document.querySelectorAll('.webhook-format .menu-item')[1].click()");
  await settle(page);
  const input = '.webhook-fields input';
  await tap(page, await centre(page, input));
  await page.send('Input.insertText', { text: 'https://example.com/hook' });
  assert.equal(await page.eval("document.querySelector('.webhook-fields input').value"), 'https://example.com/hook');
  const layout = await page.eval(`(() => {
    const panel = document.querySelector('.webhook-fields');
    const picker = panel.querySelector('.picker');
    const rect = picker.getBoundingClientRect();
    const left = picker.firstElementChild.getBoundingClientRect().left - rect.left;
    const right = rect.right - picker.lastElementChild.getBoundingClientRect().right;
    return [panel.scrollWidth <= panel.clientWidth, left >= 10, Math.abs(left - right) < 1, !panel.textContent.includes('false')];
  })()`);
  assert.deepEqual(layout, [true, true, true, true]);
  await capture(page, 'webhook-edit');
  await page.eval("document.querySelector('.webhook-fields .btn.primary').click()");
  await page.until("document.querySelector('.webhook-summary')?.textContent.includes('content.text')", 'configured webhook');
  assert.ok(await page.eval("!document.querySelector('.webhook-fields input') && !document.querySelector('.dialog').textContent.includes('example.com')"));
  await settle(page);
  await capture(page, 'webhook-saved');
  await page.eval("document.querySelector('.webhook-fields .btn.primary').click()");
  const edit = '.webhook-fields .dialog-actions .btn:not(.primary):not(.danger)';
  const sizes = () => page.eval(`(() => {
    const row = document.querySelector('.webhook-fields .dialog-actions');
    const buttons = [...row.children].map(button => button.getBoundingClientRect());
    return [new Set(buttons.map(b => b.height)).size, new Set(buttons.map(b => b.width)).size,
      new Set(buttons.map(b => b.y)).size, buttons.at(-1).right === row.getBoundingClientRect().right];
  })()`);
  await page.until("document.querySelector('.webhook-fields').inert === false", 'test sent');
  assert.deepEqual(await sizes(), [1, 1, 1, true]);
  await tap(page, await centre(page, edit));
  await page.until("document.activeElement === document.querySelector('.webhook-fields input')", 'focus new URL');
  assert.deepEqual(await sizes(), [1, 1, 1, true]);
  await capture(page, 'webhook-replace');
  await page.eval("document.querySelector('.webhook-format .picker').click()");
  await page.until("document.querySelector('.webhook-format .menu:popover-open')", 'change format');
  await page.eval("document.querySelector('.webhook-format .menu-item').click()");
  await page.eval("document.querySelector('.webhook-fields .btn.primary').click()");
  await page.until("document.querySelector('.webhook-summary')", 'format saved without URL');
  await tap(page, await centre(page, edit));
  await page.send('Input.insertText', { text: 'https://example.com/replace' });
  await keyboardOf(page).key('KeyD', { text: 'd' });
  await page.eval("document.querySelector('.webhook-fields .btn.primary').click()");
  assert.deepEqual(await page.eval('requests'), [
    { action: 'webhook', url: 'https://example.com/hook', format: 'text' }, { action: 'test-webhook' },
    { action: 'format', format: 'json' }, { action: 'webhook', url: 'https://example.com/replaced', format: 'json' },
  ]);
});

test('password visibility in web and host forms', async (t) => {
  const { page, load, loadHost } = await launch(t);
  const value = 'An example password';
  const typeOf = (selector) => page.eval(`document.querySelector(${lit(selector + ' input')}).type`);
  const toggle = async (selector, pointer = click) => pointer(page, await centre(page, selector + ' button'));
  const checkEyePosition = async (selector) => {
    assert.ok(await page.eval(`(() => {
      const field = document.querySelector(${lit(selector)});
      const button = field.querySelector('button');
      // A password manager may insert a helper beside the input.
      button.before(document.createElement('span'));
      const box = field.getBoundingClientRect();
      const eye = button.getBoundingClientRect();
      return eye.left >= field.querySelector('input').getBoundingClientRect().right &&
        eye.right <= box.right && Math.abs(eye.top + eye.bottom - box.top - box.bottom) < 2;
    })()`), 'the eye stays centered beside the password inside the field');
  };
  await t.test('web sign-in masks its password before submission', async () => {
    await load();
    await page.eval(`import('/js/pages/login.js').then(({ showLogin }) => { showLogin(); })`);
    const field = '.login .password-field';
    await checkEyePosition(field);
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
    await page.eval(`import('/js/pages/setup.js').then(({ showSetup }) => showSetup({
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
      const { state } = await import('/js/frames/app/state.js');
      const { renderAccount } = await import('/js/pages/account.js');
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
    await checkEyePosition(field);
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
  const { page, load, openOtherTab } = await launch(t);
  const scheme = (value) => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
  const check = (tab, theme) => tab.until(`(() => {
    const root = document.documentElement;
    const ground = getComputedStyle(root).getPropertyValue('--ground').trim();
    return root.dataset.theme === ${lit(theme)} && document.querySelector('meta[name="theme-color"]').content === ground;
  })()`, theme + ' appearance and theme color');
  const showList = () => page.eval(`fixture.showDevices(${lit(devices)})`);
  // Appearance is a group of the account menu in the app bar.
  const account = "document.querySelector('.app-bar-account').click()";
  const choose = async (mode) => {
    await page.eval(account);
    assert.ok(await page.clickText('.app-bar-end .menu [role="menuitemradio"]', words('appearance.' + mode), { exact: true }));
  };
  const checked = (mode) => page.eval(`[...document.querySelectorAll('.app-bar-end .menu [role="menuitemradio"]')]
    .find((item) => item.textContent === ${lit(words('appearance.' + mode))})?.getAttribute('aria-checked')`);

  // Wide enough that the bar has room for the appearance menu: narrower, it goes into the account's menu.
  await page.metrics(1280, 800);
  await scheme('light');
  await load();
  await check(page, 'light');
  await showList();
  await page.eval(account);
  assert.equal(await checked('system'), 'true');
  await page.eval(account);
  await scheme('dark');
  await check(page, 'dark');
  const other = await openOtherTab();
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
    const { state } = await import('/js/frames/app/state.js');
    const { renderList } = await import('/js/pages/list.js');
    const { renderDetail } = await import('/js/pages/detail.js');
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
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('.card .thumb-inner'), thumb =>
    [thumb.textContent, thumb.querySelector('img')?.hidden ?? null])`), [
    ['', false], [words('thumb.none'), null], [words('thumb.noDesktop'), null], [words('thumb.loading'), true],
    ...Array(3).fill([words('thumb.none'), null]),
  ]);
  const noTakeover = "!document.querySelector('.preview-hint, .preview.clickable, button.preview, .preview button')";

  await page.eval(`showDetail('update', ${lit({ displays: screens, version: PROTOCOL_VERSION })})`);
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('.preview .display-tile img'), img => img.hidden)`), [false, true]);
  assert.equal(await page.eval("document.querySelector('.display-tile > .pending-picture').textContent"), words('thumb.loading'));
  for (const fields of [{ version: update.version }, { online: false }, { online: true, caps: [] }]) {
    await page.eval(`showDetail('update', ${lit(fields)})`);
    // The presenter owns the state. An unavailable preview only describes the picture.
    assert.equal(await page.eval("!document.querySelector('.page .version-note') && document.querySelector('.preview .thumb-inner').textContent"), words('thumb.none'));
    assert.equal(await page.eval("document.querySelector('.computer-status .presence').textContent"),
      words(fields.online === false ? 'status.offline' : 'update.required'));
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
  assert.deepEqual(await status(), { presence: words('status.idle'), version: 'v0.2.1',
    latency: null, sameLine: true });
  await showDevices([{ ...devices[0], online: false, last_seen: Math.floor(Date.now() / 1000) - 185 }, ...devices.slice(1)]);
  assert.deepEqual(await status(), { presence: words('status.offlineSince', { ago: words('time.minutes.other', { n: 3 }) }),
    version: 'v0.2.1', latency: null, sameLine: true });
});

test('device vitals fit compact rows without losing capacities or the percentage', async t => {
  const { page, load } = await launch(t);
  const usage = { used: 9 * 2 ** 30, total: 16 * 2 ** 30 };
  const device = { ...devices[0], caps: [CAPS.VITALS], machine: { cpu: 'Processor '.repeat(12) },
    vitals: { cpu: 100, memory: usage, disks: ['C:', 'D:', 'Backup'].map(name => ({ name, ...usage })) } };
  await load();
  await page.eval(`(async () => {
    fixture.showDevices([${lit(device)}]);
    const { state } = await import('/js/frames/app/state.js');
    state.deviceId = state.devices[0].id;
    (await import('/js/pages/detail.js')).renderDetail();
  })()`);
  await page.until(present('.vitals-card'), 'vitals');
  for (const [width, rows] of [[1280, 1], [750, 5], [390, 5], [320, 5]]) {
    await page.metrics(width, 844, width < 500, 1);
    const result = await page.eval(`(() => {
      const card = document.querySelector('.vitals-card');
      const gauges = [...card.querySelectorAll('.gauge')];
      return [gauges.length, new Set(gauges.map(el => el.offsetTop)).size, card.offsetHeight,
        [...card.querySelectorAll('.g-value')].every(el => el.scrollWidth <= el.clientWidth + 1),
        gauges.slice(1).every(g => g.querySelector('.g-sub').textContent.includes('16 GB'))];
    })()`);
    assert.deepEqual(result.slice(0, 2), [5, rows]);
    assert.ok(result[2] <= (width < 500 ? 215 : 320) && result[3] && result[4], JSON.stringify(result));
  }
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
    assert.ok(await page.eval(`[...document.querySelectorAll('.card-head')].every(head => {
      const actions = head.querySelectorAll('button:not(.card-open, .menu-item)');
      const more = head.querySelector('.dropdown > button');
      return actions.length === 1 && actions[0] === more &&
        Math.abs(more.getBoundingClientRect().right - head.getBoundingClientRect().right) < .5;
    })`), 'only the menu follows the name');
    const shapes = await page.eval(`[...document.querySelectorAll('.card')].map((card) => {
      const top = card.getBoundingClientRect().top;
      return JSON.stringify([card, ...card.querySelectorAll('.card-name, .card-head .dropdown, .status, .ver, .vitals')].map((el) => {
        const box = el.getBoundingClientRect();
        return [el.className, Math.round(box.top - top), Math.round(box.height)];
      }).filter(([name]) => !name.split(' ').includes('ver')));
    })`);
    await capture(page, 'home-lines-' + lang + '-' + width);
    assert.equal(new Set(shapes).size, 1, `${lang} at ${width}: ${[...new Set(shapes)].join(' | ')}`);
    assert.equal(await page.eval(`[...document.querySelectorAll('.card .ver')].every((el) => Math.abs(
      el.closest('.status').getBoundingClientRect().right - el.getBoundingClientRect().right) < 1)`), true, 'the version stands at the right edge');
    assert.equal(await page.eval('document.documentElement.scrollWidth <= innerWidth'), true);
  }
  assert.deepEqual(page.errors, []);
});

// docs/design.md, Pointers: the hand on what a press acts on, the arrow on what is disabled, the text cursor in fields.
const pointerFaults = `(() => {
  const faults = [];
  const shown = (el) => el.getClientRects().length && el.getBoundingClientRect().width > 0;
  const name = (el) => el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + [...el.classList].slice(0, 2).join('.');
  const press = 'button, a[href], summary, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=switch], input[type=checkbox], input[type=radio], label:has(input[type=checkbox], input[type=radio], .switch)';
  for (const el of document.querySelectorAll(press)) {
    if (!shown(el) || el.closest('.xterm, .terminal-emulator')) continue;
    // A label is disabled with what it holds: an input or a switch (styles/base.css).
    const disabled = el.disabled || !!el.querySelector?.(':scope input:disabled, :scope [role=switch]:disabled');
    const want = disabled ? 'default' : 'pointer';
    const got = getComputedStyle(el).cursor;
    if (got !== want) faults.push(name(el) + ' ' + got);
  }
  for (const el of document.querySelectorAll('input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=hidden]), textarea')) {
    if (shown(el) && !el.closest('.xterm') && getComputedStyle(el).cursor !== 'text') faults.push(name(el) + ' ' + getComputedStyle(el).cursor);
  }
  return faults;
})()`;

// A computer's page gathers what there is of it, AI included: the permissions, the way to connect a client and the
// record, folded until its heading opens it.
test("a computer's page has its AI: permissions, a client to connect and the record", { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 800);
  await load({ touch: false });
  await page.eval(`fixture.showDevices(${lit(devices)})`);
  const show = () => page.eval(`(async () => { const { state } = await import('/js/frames/app/state.js'); state.deviceId = ${lit(devices[0].id)}; (await import('/js/pages/detail.js')).renderDetail(); })()`);
  await show();
  const card = '[data-page=detail] .detail-ai';
  await page.until(present(card), 'the AI card');
  assert.equal(await page.eval(`!!document.querySelector('${card} .list .list-row')`), true, 'the way to connect a client');
  assert.equal(await page.eval(`document.querySelector('${card} [data-section=record] .heading-toggle').getAttribute('aria-expanded')`), 'false');
  await activate(page, card + ' .heading-toggle');
  await show();
  assert.equal(await page.eval(`document.querySelector('${card} .heading-toggle').getAttribute('aria-expanded')`), 'true', 'open across redraws');
  assert.deepEqual(page.errors, []);
});

test('every control shows the pointer of what it does', { timeout: 60000 }, async (t) => {
  const { page, load, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await load({ touch: false });
  const scan = async (where) => assert.deepEqual(await page.eval(pointerFaults), [], where);
  await page.eval(`fixture.showDevices(${lit(devices)})`);
  await scan('home');
  await page.eval(`(async () => { const { state } = await import('/js/frames/app/state.js'); state.deviceId = ${lit(devices[0].id)}; (await import('/js/pages/detail.js')).renderDetail(); })()`);
  await scan('a computer');
  await loadTerminalTool('en');
  await page.until(present('.pane .xterm'), 'terminals');
  await scan('terminals');
  await page.eval("document.querySelector('.app-bar-settings').click()");
  await page.until(`!!document.querySelector('[data-page=settings] #settings:not([hidden])')`, 'the settings page');
  await scan('settings');
  await page.eval("document.querySelector('[data-page=settings] .title-back').click()");
  await page.until(present('.pane .xterm'), 'the terminals again');
  for (const tool of ['files', 'desktop']) {
    await page.eval(`document.querySelector('.tool-switch [data-tool=${tool}]').click()`);
    if (tool === 'files') {
      await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'files', computer: 'first', at: [btoa('projects')] }))`);
      await page.until(present('.files-row .files-check'), 'a folder with its boxes');
    }
    await scan(tool);
  }
});

// docs/design.md, Fixed size: a list's rows keep one height whatever their names, states and missing data.
test('device, member and relay rows keep one height', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  const long = 'A very long name that nobody would ever want to read to its end in a list of things ';
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await page.metrics(width, height, width < 500, 1);
    await load();
    const now = Math.floor(Date.now() / 1000);
    await page.eval(`(async () => {
      const { state, setDevices } = await import('/js/frames/app/state.js');
      state.me = { display: 'Lin', user: 'lin', admin: true };
      const base = { id: 'a', name: 'Workstation', online: true, os: 'windows', caps: ['desk', 'workspace'], version: ${lit(PROTOCOL_VERSION)} };
      setDevices([base, { ...base, id: 'b', name: ${lit(long)}, ai: { state: 'on', sessions: [] } },
        { ...base, id: 'c', online: false, last_seen: ${lit(now)} - 9000 }, { ...base, id: 'd', controller: { name: ${lit(long)} } }]);
      const replies = {
        '/api/devices': [{ id: 1, label: 'Phone', current: true, last_seen: ${lit(now)} }, { id: 2, label: ${lit(long)}, last_seen: 1 }, { id: 3, label: 'Old', last_seen: 0 }],
        '/api/members': [{ id: 1, name: 'lin', display: 'Lin', created: ${lit(now)}, computers: 2 },
          { id: 2, name: ${lit('x'.repeat(40))}, display: ${lit(long)}, created: ${lit(now)}, last_active: ${lit(now)}, computers: 12, link_expiry: ${lit(now)} + 86400, link_kind: 'invite' },
          { id: 3, name: 'n', display: 'N', created: ${lit(now)}, needs_setup: true, computers: 0 }],
        '/api/relays': [{ id: 1, name: 'Tokyo', public_ip: '203.0.113.5', port: 443, online: true }, { id: 2, name: ${lit(long)}, public_ip: '2001:db8::1', port: 3478, online: false }],
      };
      const real = window.fetch;
      window.fetch = (url, options) => replies[new URL(url, location.href).pathname]
        ? Promise.resolve(Response.json(replies[new URL(url, location.href).pathname])) : real(url, options);
    })()`);
    for (const [view, render] of [['devices', 'renderDevices'], ['members', 'renderMembers'], ['relays', 'renderRelays']]) {
      await page.eval(`(async () => { const { state } = await import('/js/frames/app/state.js'); state.view = ${lit(view)};
        await (await import('/js/pages/${view}.js'))[${lit(render)}](); })()`);
      await page.until(`document.querySelectorAll('[data-page=${view}] .list > .list-row').length > 1`, view);
      // The first row of a list has no line above it.
      const heights = await page.eval(`[...document.querySelectorAll('[data-page=${view}] .list')].flatMap((list) =>
        [...list.children].filter((row) => row.matches('.list-row')).map((row, i) => Math.round(row.getBoundingClientRect().height) + (i ? 0 : 1)))`);
      assert.equal(new Set(heights).size, 1, `${view} at ${width}: ${heights}`);
    }
    // A computer's AI permissions: off, on with administrator rights, or stopped at the computer.
    const cards = await page.eval(`(async () => {
      const { aiControls } = await import('/js/pages/ai-control.js');
      const { workspaceStatus } = await import('/js/session/workspace-state.js');
      const base = { name: 'Workstation', online: true, os: 'windows', caps: ['desk', 'workspace'], tools: ['run'], version: ${lit(PROTOCOL_VERSION)} };
      const box = document.createElement('div');
      box.style.width = 'min(560px, 100%)';
      const render = aiControls(box);
      render([{ id: 'p' }, { id: 'q', name: ${lit(long)}, ai: { state: 'on', admin: true } }, { id: 'r', ai: { state: 'stopped' } }]
        .map(d => ({ ...base, ...d, status: workspaceStatus({ device: base }) })));
      document.body.append(box);
      if (box.querySelectorAll('[data-ai-admin]').length !== 3) return 'no permissions drawn';
      const heights = [...box.children].map((card) => Math.round(card.getBoundingClientRect().height));
      box.remove();
      return heights;
    })()`);
    assert.equal(new Set(cards).size, 1, `AI permissions at ${width}: ${cards}`);
  }
});

// A signal on a computer's card stands above the card's own press (the card opens on a press anywhere else).
test('a signal on a card takes its own press', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 900);
  await load({ lang: 'en' });
  await page.eval(`fixture.showDevices(${lit([{ ...devices[0], id: 'signal-card' }])})`);
  await page.until(`!!document.querySelector('.card .computer-status .status')`, 'a card');
  const hit = await page.eval(`import('/js/ui/computer-status.js').then(({ latency }) => {
    const signal = latency({ state: 'ready', rtt: 20, bars: 4 }, 'signal-card');
    document.querySelector('.card .computer-status .status').append(signal);
    const r = signal.getBoundingClientRect();
    return signal.contains(document.elementFromPoint(r.left + 4, r.top + r.height / 2));
  })`);
  assert.equal(hit, true);
});
