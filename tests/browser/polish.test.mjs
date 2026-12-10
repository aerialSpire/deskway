import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, touch } from '../browser-input.mjs';
import { hover, lit, settled, words } from '../e2e/harness.mjs';
import { launch } from './harness.mjs';
import { CAPS, PROTOCOL_VERSION } from '../../web/static/js/proto.js';

const devices = [
  { id: 'online', name: 'Online workstation', online: true, version: PROTOCOL_VERSION, app: '0.2.1', vitals: { rtt: 24 } },
  { id: 'offline', name: 'Offline workstation', online: false, version: PROTOCOL_VERSION, app: '0.2.1', last_seen: Math.floor(Date.now() / 1000) - 185, vitals: { rtt: 24 } },
  { id: 'update', name: 'Update available', online: true, version: PROTOCOL_VERSION - 1, app: '0.1.3', vitals: { rtt: 96 } },
  { id: 'held', name: 'Shared workstation', online: true, version: PROTOCOL_VERSION, app: '0.2.1',
    vitals: { rtt: 180 }, controller: { name: '跨地區協作工作站 '.repeat(16), connecting: false } },
];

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

test('P1 a needed update replaces card thumbnails and detail display tiles', { timeout: 30000 }, async (t) => {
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
  const updateText = words('update.computerTitle');
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('.card .thumb-inner'), thumb =>
    [thumb.textContent, thumb.querySelector('img')?.hidden ?? null])`), [
    ['', false], [words('thumb.none'), null], [words('thumb.noDesktop'), null], [words('thumb.loading'), true],
    [updateText, null], [updateText, null], [updateText, null],
  ]);
  const noOverlay = "!document.querySelector('.computer-update')";
  const noTakeover = "!document.querySelector('.preview-hint, .preview.clickable, button.preview, .preview button')";
  assert.equal(await page.eval(noOverlay), true);

  await page.eval(`showDetail('update', ${lit({ displays: screens, version: PROTOCOL_VERSION })})`);
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('.preview .display-tile img'), img => img.hidden)`), [false, true]);
  assert.equal(await page.eval("document.querySelector('.display-wait').textContent"), words('thumb.loading'));
  for (const fields of [{ version: update.version }, { online: false }, { online: true, caps: [] }]) {
    await page.eval(`showDetail('update', ${lit(fields)})`);
    assert.equal(await page.eval("document.querySelector('.preview .thumb-inner').textContent"), updateText);
    assert.equal(await page.eval("!document.querySelector('.preview img')"), true);
    assert.equal(await page.eval(noTakeover), true);
    assert.equal(await page.eval(noOverlay), true);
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

test('P2 last-seen words occupy the online latency slot on an offline card', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 720);
  await load();
  await page.eval(`fixture.showDevices(${lit(devices)})`);
  const cards = await page.eval(`Array.from(document.querySelectorAll('.card'), (card) => {
    const presence = card.querySelector('.presence');
    const lat = card.querySelector('.lat');
    const version = card.querySelector('.ver');
    const menu = card.querySelector('.card-head .dropdown > button');
    const { width, height } = menu.getBoundingClientRect();
    const icon = menu.querySelector('svg').getBoundingClientRect();
    const top = (el) => el.getBoundingClientRect().top;
    const range = document.createRange();
    const separator = presence.textContent.indexOf(' ·');
    range.setStart(presence.firstChild, separator + 2);
    range.setEnd(presence.firstChild, presence.textContent.length);
    return {
      presence: presence.textContent, version: version.textContent, signal: lat?.textContent ?? null,
      signalWidth: lat?.querySelector('.signal').getBoundingClientRect().width ?? 0,
      sameLine: top(presence) === top(version),
      afterSeparator: range.getBoundingClientRect().width,
      menuSize: [width, height, icon.width, icon.height],
    };
  })`);
  assert.equal(cards[0].presence, words('status.online') + ' ·');
  assert.equal(cards[0].signal, words('vitals.ms', { rtt: 24 }));
  assert.equal(cards[0].signalWidth, 11);
  assert.equal(cards[1].presence, words('status.offlineSince', { ago: words('time.minutes.other', { n: 3 }) }));
  assert.ok(cards[1].afterSeparator > 35);
  assert.equal(cards[1].signalWidth, 0);
  assert.equal(cards[1].signal, null);
  for (const card of cards) assert.deepEqual(card.menuSize, [24, 20, 18, 18]);
  for (const card of cards.slice(0, 2)) {
    assert.equal(card.version, 'v0.2.1');
    assert.equal(card.sameLine, true);
  }
});

test('P3 card status is one clipped line across widths and languages', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  for (const lang of ['en', 'zh-Hans', 'zh-Hant']) {
    await load({ lang });
    await page.eval(`fixture.showDevices(${lit(devices)})`);
    for (const width of [320, 390, 480, 600, 768, 900, 1024, 1280]) {
      await page.metrics(width, 844);
      const rows = await page.eval(`Array.from(document.querySelectorAll('.card'), (card) => {
        const row = card.querySelector('.status');
        const frame = card.getBoundingClientRect();
        const rect = row.getBoundingClientRect();
        const measured = Array.from(row.querySelectorAll('.presence, .ver'), (el) => ({
          height: el.getBoundingClientRect().height, clipped: el.scrollWidth > el.clientWidth,
          ellipsis: getComputedStyle(el).textOverflow === 'ellipsis',
        }));
        return { measured, height: rect.height, line: parseFloat(getComputedStyle(row).lineHeight),
          fits: rect.left >= frame.left && rect.right <= frame.right && row.scrollWidth === row.clientWidth };
      })`);
      for (const { measured, height, line, fits } of rows) {
        assert.ok(fits && height <= line + 1, `${lang} ${width}: ${JSON.stringify(rows)}`);
        assert.ok(measured.every((part) => part.ellipsis && part.height <= line + 1));
      }
      assert.ok(rows.at(-1).measured.every((part) => part.clipped), `long holder at ${lang} ${width}`);
    }
  }
});

async function openViewPanel(page, extra = 0) {
  await page.eval(`fixture.preparePanel(${lit({ extra })})`);
  await page.until("fixture.launchChannels.has('file-manager')", 'fixture file channel');
  await page.eval('fixture.openPanelFileManager()');
  await page.until("!!document.querySelector('.view-panel .view-segments')", 'view panel');
}

const pickTab = (page, tab) => page.eval(`Array.from(document.querySelectorAll('[data-session-target]'))
  .find((button) => button.dataset.sessionTarget === ${lit(tab)}).click()`);

test('P4 only the selected view section scrolls', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await openViewPanel(page, 18);
  for (const [width, height] of [[390, 844], [844, 390]]) {
    await page.metrics(width, height);
    for (const tab of ['desktop', 'terminal', 'files']) {
      await pickTab(page, tab);
      await page.until("document.querySelector('.session-section').scrollHeight > document.querySelector('.session-section').clientHeight", `long ${tab} section`);
      const result = await page.eval(`(() => {
        const tabs = document.querySelector('.view-segments');
        const section = document.querySelector('.session-section');
        const panel = document.querySelector('.panels');
        section.scrollTop = 0;
        const start = tabs.getBoundingClientRect().top;
        section.scrollTop = 90;
        return { delta: tabs.getBoundingClientRect().top - start, section: section.scrollTop,
          outer: panel.scrollTop, maxHeight: parseFloat(getComputedStyle(panel).maxHeight),
          height: panel.getBoundingClientRect().height };
      })()`);
      assert.equal(result.delta, 0);
      assert.equal(result.outer, 0);
      assert.ok(result.section >= 80);
      assert.ok(result.height <= result.maxHeight + 1);
    }
  }
});

test('P5 Enter path fills the available width with the New terminal button styling', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await openViewPanel(page);
  const measure = (label) => page.eval(`(() => {
    const section = document.querySelector('.session-section');
    const button = [...section.querySelectorAll('button')].find((el) => el.textContent === ${lit(label)});
    const style = getComputedStyle(button);
    const rect = button.getBoundingClientRect();
    return { width: rect.width, height: rect.height, available: section.clientWidth,
      background: style.backgroundColor, border: style.borderColor, size: style.fontSize };
  })()`);
  const terminal = await measure(words('terminal.new'));
  await pickTab(page, 'files');
  await page.until(`Array.from(document.querySelectorAll('.session-section button')).some((el) => el.textContent === ${lit(words('files.enterPath'))})`, 'Enter path action');
  const path = await measure(words('files.enterPath'));
  assert.equal(path.width, path.available);
  for (const key of ['height', 'background', 'border', 'size']) assert.equal(path[key], terminal[key]);
});

test('P6 path suggestions debounce, ignore stale results, and complete folders on Windows and POSIX', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const type = (value) => page.eval(`(() => {
    const input = document.querySelector('[role=combobox]');
    input.value = ${lit(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const key = (value) => page.eval(`document.querySelector('[role=combobox]').dispatchEvent(
    new KeyboardEvent('keydown', { key: ${lit(value)}, bubbles: true, cancelable: true }))`);
  const input = () => page.eval("document.querySelector('[role=combobox]').value");
  const expanded = "document.querySelector('[role=combobox]').getAttribute('aria-expanded')";
  for (const [os, path] of [['windows', 'C:\\'], ['linux', '/projects/']]) {
    await load();
    await page.eval(`fixture.openPathSuggestions(${lit(os)})`);
    await type(path + 'old/');
    assert.equal(await page.eval('fixture.pathRequests.length'), 0);
    await page.until('!!fixture.stalePath', 'debounced resolve request');
    await type(path + (os === 'windows' ? 'bu' : 'Bu'));
    assert.equal(await page.eval('fixture.pathManager.pending.size'), 1);
    await page.eval('fixture.stalePath()');
    await page.until(`${expanded} === 'true'`, 'matching folders');
    const measured = await page.eval(`(() => {
      const list = document.querySelector('[role=listbox]');
      const input = document.querySelector('[role=combobox]').getBoundingClientRect();
      const menu = list.getBoundingClientRect();
      return { names: [...list.children].map((el) => el.textContent),
        heights: [...list.children].map((el) => el.getBoundingClientRect().height),
        delta: menu.top - input.bottom, fits: menu.left === input.left && menu.right === input.right,
        foldersOnly: fixture.pathRequests.filter(({t}) => t === 'list').map((m) => m.folders_only) };
    })()`);
    assert.deepEqual(measured.names, ['Build', 'Bundles']);
    assert.deepEqual(measured.foldersOnly, [true]);
    assert.ok(measured.fits && measured.delta >= 0 && measured.delta <= 8);
    assert.ok(measured.heights.every((height) => height >= 28));
    assert.equal(await key('ArrowDown'), false);
    assert.equal(await key('ArrowDown'), false);
    assert.equal(await page.eval("document.querySelector('[aria-selected=true]').textContent"), 'Bundles');
    assert.equal(await key('Enter'), false);
    assert.equal(await input(), path + 'Bundles');
    await type(os === 'windows' ? 'C:' : path);
    await page.until(`${expanded} === 'true'`, 'root or parent suggestions');
    assert.equal(await key('ArrowUp'), false);
    assert.equal(await key('Tab'), false);
    assert.equal(await input(), path + 'Draft archive');
    await type(path);
    await page.until(`${expanded} === 'true'`, 'suggestions reopen');
    assert.equal(await key('Escape'), false);
    assert.equal(await page.eval(expanded), 'false');
    assert.equal(await input(), path);
  }
});

const group = { id: 'ws:fixture', kind: 'workspace', name: 'Workbench' };
const terminals = [
  { id: 1, name: 'Local workstation', custom_name: 'Build console', title: 'Building Deskway',
    since: 1, attached: true, here: true, closable: true, shell: 'zsh', group: group.id,
    status: { plugin: 'Builder', state: 'working' } },
  { id: 2, name: 'Alex’s laptop', custom_name: 'Review console', title: 'Review queued changes',
    since: 2, attached: true, here: false, closable: false, shell: 'bash', group: group.id },
];

async function showTerminalGroup(page, load) {
  await load();
  await page.eval(`fixture.openPanel(); fixture.hostMessage(${lit({ t: 'terminal-list', rev: 1, more: false, groups: [group], terminals })})`);
  await page.until("!!document.querySelector('.terminal-group-header .terminal-group-toggle')", 'terminal group actions');
  await page.eval("document.querySelector('.terminal-group-toggle[aria-expanded=false]')?.click()");
}

const actionGeometry = `(() => {
  const header = document.querySelector('.terminal-group-header');
  const rows = [...document.querySelectorAll('.terminal-group-body .view-row')];
  return [header, ...rows].map((row) => {
    const box = row.getBoundingClientRect();
    const actions = row.querySelector('.terminal-actions');
    return [...actions.querySelectorAll('button.icon-button-compact')].map((button) => {
      const rect = button.getBoundingClientRect();
      const svg = button.querySelector('svg').getBoundingClientRect();
      return { x: rect.x, right: box.right - rect.right, w: rect.width, h: rect.height,
        y: (rect.top + rect.bottom - box.top - box.bottom) / 2,
        dots: !!button.querySelector('.more-dots'), glyph: [svg.width, svg.height], color: getComputedStyle(button).color };
    });
  });
})()`;

test('P7 and P8 terminal actions share geometry and color', { timeout: 30000 }, async (t) => {
  const { page, load, loadShell } = await launch(t);
  await showTerminalGroup(page, load);
  const [header, current, other] = await page.eval(actionGeometry);
  assert.equal(header.length, 2);
  assert.equal(current.length, 2);
  assert.equal(other.length, 1);
  assert.equal(header[0].x, current[0].x);
  assert.equal(header[1].x, current[1].x);
  assert.equal(header[1].x, other[0].x);
  assert.equal(header[1].x - header[0].x - header[0].w, 4);
  for (const button of [...header, ...current, ...other]) {
    // The dots are sized by the 13 px text of the rows, the line icons by the buttons.
    const glyph = button.dots ? 14 : 12;
    assert.deepEqual([button.w, button.h, ...button.glyph], [18, 18, glyph, glyph]);
    assert.equal(button.color, header[0].color);
  }
  assert.equal(await page.eval("document.querySelector('.terminal-group-body button[aria-label^=Close]').parentElement.lastElementChild.matches('button')"), true);
  for (const button of [header.at(-1), current.at(-1), other.at(-1)]) {
    assert.deepEqual([button.w, button.h, button.right], [18, 18, 12]);
    assert.ok(Math.abs(button.y) <= 0.5);
  }
});

async function showHostGroup(page, loadShell, { mac = false, width = 1180, sidebarWidth } = {}) {
  const saved = { version: 1, prefs: { expandedGroups: [group.id], groupsExpanded: true, groupSidebarWidth: sidebarWidth } };
  await loadShell({ width, height: 670, shell: { mac, saved, inset: mac ? 72 : 0, minWidth: 640 },
    rows: terminals, groups: [group], epoch: 'fixture' });
  await page.until("document.querySelector('.group-sidebar-row')?.getBoundingClientRect().height > 0", 'expanded host sidebar');
}

test('P11 and P17 group labels and footer actions align in both host chrome variants', { timeout: 30000 }, async (t) => {
  const { page, loadShell } = await launch(t);
  for (const mac of [false, true]) {
    for (const [width, sidebarWidth] of [[1180, 240], [850, 180]]) {
      await showHostGroup(page, loadShell, { mac, width, sidebarWidth });
      const geometry = await page.eval(`(() => {
        const bounds = (el) => el.getBoundingClientRect();
        const button = $('group-create');
        const footer = button.parentElement;
        const first = bounds(button);
        const toggle = bounds($('group-toggle'));
        const heading = document.querySelector('.group-sidebar-header');
        const rowMenu = document.querySelector('.group-sidebar-row .terminal-actions button');
        const add = heading.querySelector('.group-sidebar-heading-actions button');
        const groupMenu = heading.querySelector('.group-sidebar-heading-actions .dropdown > button');
        const count = heading.querySelector('.terminal-group-count');
        const plus = bounds(add.querySelector('path'));
        const dots = bounds(rowMenu.querySelector('svg'));
        const center = ({ top, height }) => top + height / 2;
        const centerX = ({ left, width }) => left + width / 2;
        const insets = (el) => {
          const style = getComputedStyle(el);
          return [style.paddingInlineStart, style.paddingInlineEnd];
        };
        const terminal = document.querySelector('.group-sidebar-terminal');
        return {
          create: [button.ariaLabel, first.left === bounds(footer).left + parseFloat(getComputedStyle(footer).paddingInlineStart),
            first.top === toggle.top && first.width === toggle.width && first.height === toggle.height,
            bounds(button.querySelector('svg')).width === bounds($('group-toggle').querySelector('svg')).width],
          group: heading.querySelector('.group-sidebar-toggle').textContent,
          actions: [...heading.querySelectorAll('.group-sidebar-heading-actions button')].map((action) => action === groupMenu),
          // The group's ⋯ sits over its terminals' ⋯, draws the same dots, and takes the New terminal button's box.
          actionAligned: Math.abs(centerX(bounds(groupMenu)) - centerX(bounds(rowMenu))) <= .25 && Math.abs(center(plus) - center(bounds(count))) <= 1,
          sameAsAdd: ['width', 'height'].every((side) => bounds(groupMenu)[side] === bounds(add)[side])
            && bounds(groupMenu.querySelector('svg')).width === bounds(rowMenu.querySelector('svg')).width,
          insets: [insets($('group-sidebar-list')), insets(heading), insets(terminal), insets(document.querySelector('.pane-label'))],
        };
      })()`);
      assert.deepEqual(geometry, { create: ['New group', true, true, true], group: 'Workbench', actions: [false, true], actionAligned: true, sameAsAdd: true,
        insets: [['7px', '7px'], ['3px', '8px'], ['5px', '5px'], ['8px', '8px']] });
    }
  }
});

test('P12 host sidebar icons have one color and actions use the pointer', { timeout: 30000 }, async (t) => {
  const { page, loadShell } = await launch(t);
  await showHostGroup(page, loadShell);
  const icons = '#group-sidebar :is(.terminal-actions, .group-sidebar-heading-actions) .icon-button-compact';
  const colors = () => page.eval(`Array.from(document.querySelectorAll(${lit(icons)}), (button) =>
    getComputedStyle(button).color)`);
  const before = await colors();
  assert.ok(before.length >= 3);
  assert.equal(new Set(before).size, 1);
  const mouseButton = (type, [x, y]) => page.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x, y });
  const footerStyle = (selector) => page.eval(`(() => {
    const css = getComputedStyle(document.querySelector(${lit(selector)}));
    return { fill: css.backgroundColor, border: css.borderColor, color: css.color };
  })()`);
  const footerStates = async (selector) => {
    await hover(page, '#pane-area');
    const rest = await footerStyle(selector);
    const point = await hover(page, selector);
    await settled(page, selector);
    const hovered = await footerStyle(selector);
    await mouseButton('mousePressed', point);
    await settled(page, selector);
    const press = await footerStyle(selector);
    const away = await hover(page, '#pane-area');
    await mouseButton('mouseReleased', away);
    return [rest, hovered, press];
  };
  const create = await footerStates('#group-create');
  assert.notEqual(create[0].fill, create[1].fill);
  assert.deepEqual(create, await footerStates('#group-view-mode'));
  const checkHeading = async (heading) => {
    const style = () => page.eval(`(() => {
      const title = document.querySelector(${lit(heading + ' .group-sidebar-toggle')});
      return [getComputedStyle(title).color, getComputedStyle(title).backgroundColor, getComputedStyle(title).borderTopWidth];
    })()`);
    const [restColor, fill, border] = await style();
    assert.deepEqual([fill, border], ['rgba(0, 0, 0, 0)', '0px']);
    await hover(page, heading);
    await settled(page, heading + ' .group-sidebar-toggle');
    const [hoverColor, hoverFill, hoverBorder] = await style();
    assert.notEqual(hoverColor, restColor);
    assert.deepEqual([hoverFill, hoverBorder], [fill, border]);
    await hover(page, '#pane-area');
  };
  await checkHeading('[data-group] .group-sidebar-heading');
  assert.deepEqual(await colors(), before);
  const cursors = await page.eval(`(() => {
    const cursor = (el) => getComputedStyle(el).cursor;
    return { sidebar: [...document.querySelectorAll('#group-sidebar button:not(:disabled)')]
        .filter((el) => el.getClientRects().length).map(cursor),
      panes: [...document.querySelectorAll('.pane-label button:not(:disabled)')]
        .filter((el) => el.getClientRects().length).map(cursor),
      seam: cursor(document.querySelector('#group-sidebar-divider')) };
  })()`);
  assert.ok(cursors.sidebar.length >= 7);
  assert.ok([...cursors.sidebar, ...cursors.panes].every((cursor) => cursor === 'pointer'));
  assert.equal(cursors.seam, 'ew-resize');
  const menu = '.group-sidebar-row .terminal-actions button';
  const menuLook = () => page.eval(`(() => {
    const style = getComputedStyle(document.querySelector(${lit(menu)}));
    return [style.backgroundColor, style.borderColor, style.color];
  })()`);
  const menuRest = await menuLook();
  const menuPoint = await hover(page, menu);
  await settled(page, menu);
  const menuHover = await menuLook();
  assert.deepEqual(menuHover.slice(0, 2), menuRest.slice(0, 2));
  assert.notEqual(menuHover[2], menuRest[2]);
  await click(page, menuPoint);
  await settled(page, menu);
  const menuOpen = await menuLook();
  assert.deepEqual(menuOpen.slice(0, 2), menuRest.slice(0, 2));
  assert.notEqual(menuOpen[2], menuHover[2]);
  await page.eval("$('group-view-mode').click()");
  await checkHeading('[data-status] .group-sidebar-heading');
});

test('P13 the group heading folds in both surfaces and action clicks stay separate', { timeout: 30000 }, async (t) => {
  const { page, load, loadShell } = await launch(t);
  for (const host of [false, true]) {
    if (host) {
      await showHostGroup(page, loadShell);
      const custom = { id: 'custom:team', kind: 'custom', name: 'Review team' };
      await page.eval(`setTerminalStatus(${lit(terminals)}, false, 'fixture', ${lit([group, custom])});`);
    } else await showTerminalGroup(page, load);
    const header = host ? '.group-sidebar-header' : '.terminal-group-header';
    const press = (selector) => page.eval(`document.querySelector(${lit(header + ' ' + selector)}).click()`);
    const toggle = `document.querySelector(${lit(header + ' .terminal-group-toggle')})`;
    const body = `document.getElementById(${toggle}.getAttribute('aria-controls'))`;
    await page.until(`${body}.getBoundingClientRect().height > 0`, 'group open');
    const count = await page.eval(`${toggle}.closest(${lit(header)}).querySelector('.terminal-group-count').getBoundingClientRect().width`);
    assert.ok(count > 0);
    await press('.terminal-group-count');
    await page.until(`${body}.getBoundingClientRect().height === 0`, 'group folds from count click');
    await page.eval(`${toggle}.focus()`);
    assert.equal(await page.eval(`document.activeElement === ${toggle}`), true);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.until(`${body}.getBoundingClientRect().height > 0`, 'group unfolds from Enter');
    if (host) {
      const menu = `document.querySelector(${lit(header + ' [role=menu]:popover-open')})`;
      const f10 = { key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 };
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', ...f10 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...f10 });
      await page.until(`!!${menu} && ${menu}.contains(document.activeElement)`, 'Shift+F10 opens and focuses the group menu');
      const key = async (name, code, text) => {
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code, text });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
      };
      await key('Tab', 9);
      await page.until("document.activeElement.matches('.submenu-trigger')", 'keyboard reaches the workspace submenu');
      await key('ArrowRight', 39);
      await page.until("document.activeElement.matches('.submenu:popover-open .menu-item')", 'keyboard enters the submenu');
      await key('Enter', 13, '\r');
      await page.until("bridge.some(m => m.cmd === 'control' && m.request.t === 'terminal-group')", 'Enter applies the submenu choice');
      assert.deepEqual(await page.eval("bridge.findLast(m => m.cmd === 'control' && m.request.t === 'terminal-group').request.op"),
        { kind: 'assign', id: 'custom:team', workspace: group.id });
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      const at = await page.eval(`(() => { const r = ${toggle}.getBoundingClientRect(); return [r.left + 8, (r.top + r.bottom) / 2]; })()`);
      await touch(page, 'touchStart', [at]);
      await page.until(`!!${menu}`, 'touch hold opens the group menu');
      await touch(page, 'touchEnd', []);
    } else await press('.terminal-actions .dropdown > button');
    assert.equal(await page.eval(`${toggle}.getAttribute('aria-expanded')`), 'true');
    assert.ok(await page.eval("document.querySelector('[role=menu]:popover-open').getBoundingClientRect().height > 0"));
  }
});

test('P14 terminal details fit all three lines on both surfaces', { timeout: 30000 }, async (t) => {
  const { page, load, loadShell } = await launch(t);
  await showTerminalGroup(page, load);
  await page.eval('fixture.enableShellTags(); fixture.openPanel()');
  const measure = (selector) => page.eval(`(() => {
    const row = document.querySelector(${lit(selector)});
    const lines = [...row.querySelector('.terminal-row-content').children];
    const box = row.getBoundingClientRect();
    const rects = lines.map((el) => el.getBoundingClientRect());
    const actions = [...row.querySelectorAll('.terminal-actions .icon-button-compact')].map((el) => el.getBoundingClientRect());
    return {
      text: lines.map((el) => el.textContent),
      heights: rects.map((rect) => rect.height),
      separate: rects[0].bottom <= rects[1].top && rects[1].bottom <= rects[2].top,
      inBounds: rects.every((rect) => rect.left >= box.left && rect.right <= box.right),
      centers: actions.map((rect) => (rect.top + rect.bottom - rects[0].top - rects[0].bottom) / 2),
    };
  })()`);
  const controller = await measure('.terminal-group-body .view-row:last-child');
  await showHostGroup(page, loadShell);
  const host = await measure('.group-sidebar-body .group-sidebar-row:last-child');
  assert.match(controller.text[0], /#2.*Review console.*bash/);
  assert.match(controller.text[1], /Alex’s laptop is using it/);
  assert.equal(controller.text[2], 'Review queued changes');
  assert.deepEqual(host.text, ['Review console#2', 'Idle', 'Review queued changesbash']);
  assert.equal(host.centers.length, 1);
  assert.ok(Math.abs(host.centers[0]) <= 0.5);
  for (const result of [controller, host]) {
    assert.ok(result.separate && result.inBounds && result.heights.every((height) => height >= 14));
  }
});

test('P21 terminal status truncates a single text run from the end', { timeout: 30000 }, async (t) => {
  const { page, load, loadShell } = await launch(t);
  const sample = { ...terminals[1], status: { plugin: 'Build', state: 'working' } };
  for (const host of [false, true]) {
    const selector = host ? '[data-group-terminal="2"]' : '.terminal-group-body .view-row:last-child';
    if (host) {
      await showHostGroup(page, loadShell);
      await page.eval(`setTerminalStatus(${lit([terminals[0], sample])}, false, 'fixture', ${lit([group])})`);
    } else {
      await showTerminalGroup(page, load);
      await page.eval(`fixture.hostMessage(${lit({ t: 'terminal-list', rev: 2, more: false, groups: [group], terminals: [terminals[0], sample] })})`);
    }
    const actual = await page.eval(`(() => {
      const row = document.querySelector(${lit(selector)});
      const status = row.querySelector('.terminal-row-status');
      const mark = status.querySelector('.terminal-progress');
      const run = status.querySelector('.terminal-row-status-text');
      const style = getComputedStyle(run);
      const node = run.firstChild;
      const range = document.createRange();
      const width = (start, end) => {
        range.setStart(node, start);
        range.setEnd(node, end);
        return range.getBoundingClientRect().width;
      };
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = style.fontSize + ' ' + style.fontFamily;
      const ellipsis = ctx.measureText('…').width;
      const spaces = Array.from(node.data.matchAll(/ /g), ({ index }) => width(index, index + 1));
      const gap = mark ? mark.getBoundingClientRect().width + parseFloat(getComputedStyle(status).columnGap) : 0;
      const cuts = (${lit(host ? ['W', 'Wor'] : ['Build · Working', 'Buil'])}).map((prefix) => {
        const fit = width(0, prefix.length) + ellipsis;
        const next = width(0, prefix.length + 1) + ellipsis;
        status.style.inlineSize = (gap + (fit + next) / 2) + 'px';
        const box = run.getBoundingClientRect();
        return { fits: box.width >= fit && box.width < next, overflows: run.scrollWidth > run.clientWidth };
      });
      return { children: status.children.length, nodes: run.childNodes.length, text: node.data,
        title: row.title, ellipsis: style.textOverflow, wrap: style.whiteSpace,
        space: ctx.measureText(' ').width, spaces, cuts };
    })()`);
    assert.equal(actual.children, host ? 1 : 2);
    assert.equal(actual.nodes, 1);
    assert.equal(actual.text, host ? 'Working' : 'Build · Working · Alex’s laptop is using it');
    assert.equal(actual.title, 'Build · Working · Alex’s laptop is using it');
    assert.deepEqual([actual.ellipsis, actual.wrap], ['ellipsis', 'nowrap']);
    assert.ok(actual.spaces.every((space) => space <= actual.space + .05), JSON.stringify(actual));
    assert.deepEqual(actual.cuts, [{ fits: true, overflows: true }, { fits: true, overflows: true }]);
  }
});

test('P19 terminal title updates keep the row and host layout stable', { timeout: 30000 }, async (t) => {
  const { page, load, loadShell } = await launch(t);
  for (const host of [false, true]) {
    if (host) await showHostGroup(page, loadShell);
    else await showTerminalGroup(page, load);
    const selector = host ? '[data-group-terminal="2"]' : '.terminal-group-body .view-row:last-child';
    const element = `document.querySelector(${lit(selector)})`;
    const measure = () => page.eval(`(() => {
      const row = ${element};
      const content = row.querySelector('.terminal-row-content');
      const lines = [...content.children].map(el => el.getBoundingClientRect().height);
      return { height: content.getBoundingClientRect().height, lines,
        detail: content.querySelector('.terminal-row-title')?.textContent ?? '',
        rowHeight: row.getBoundingClientRect().height, same: row === window.measuredRow };
    })()`);
    await page.eval(`window.measuredRow = ${element}`);
    let revision = 1;
    const publish = (title) => {
      const list = [terminals[0], { ...terminals[1], title, shell: host ? undefined : terminals[1].shell }];
      return host
        ? page.eval(`setTerminalStatus(${lit(list)}, false, 'fixture', ${lit([group])})`)
        : page.eval(`fixture.hostMessage(${lit({ t: 'terminal-list', rev: ++revision, more: false, groups: [group], terminals: list })})`);
    };
    if (host) await publish(terminals[1].title);
    const full = await measure();
    assert.equal(full.lines.length, 3);
    assert.equal(full.detail, terminals[1].title);
    await publish(undefined);
    const short = await measure();
    assert.equal(short.same, true);
    assert.equal(short.detail, '');
    if (host) {
      assert.deepEqual(short, { ...full, detail: '' });
    } else {
      assert.deepEqual(short.lines, full.lines.slice(0, 2));
      assert.ok(Math.abs(full.height - short.height - full.lines[2]) <= 0.5);
      assert.ok(Math.abs(full.rowHeight - short.rowHeight - full.lines[2]) <= 1);
    }
    await publish(terminals[1].title);
    assert.deepEqual(await measure(), full);
  }
});

test('P20 path suggestions use the form close lifecycle and stop after five pages', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const pages = [['Drafts'], ['Logs'], ['Packages'], ['Review'], ['Build'], ['Bundles']];
  const open = () => page.eval(`fixture.openPathSuggestions('windows', ${lit({ pages })})`);
  const type = (value, after = '') => page.eval(`(() => {
    const input = document.querySelector('[role=combobox]');
    input.value = ${lit(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    ${after}
  })()`);
  const cancel = "document.querySelector('.dialog-actions button[type=button]').click()";
  await load();
  await open();
  await type('C:\\B');
  await page.until("document.querySelector('[role=combobox]').getAttribute('aria-expanded') === 'true'", 'suggestions after paging');
  const result = await page.eval(`(() => {
    const menu = document.querySelector('.path-suggestions');
    return { options: [...menu.children].map(el => [el.textContent, el.getBoundingClientRect().height]),
      cursors: fixture.pathRequests.filter(request => request.t === 'list').map(request => request.cursor ?? null) };
  })()`);
  assert.deepEqual(result.options, [['Build', 40]]);
  assert.deepEqual(result.cursors, [null, '1', '2', '3', '4']);

  await page.eval(cancel);
  await open();
  await type('C:\\B', cancel);
  await page.eval('new Promise(resolve => setTimeout(resolve, 260))');
  assert.deepEqual(await page.eval('fixture.pathRequests'), []);

  await open();
  await type('C:\\old/');
  await page.until('!!fixture.stalePath', 'parent lookup pending');
  assert.equal(await page.eval(`(() => { ${cancel}; return fixture.pathManager.pending.size; })()`), 1);
  await page.eval('fixture.stalePath()');
  assert.equal(await page.eval('fixture.pathManager.pending.size'), 0);
  assert.equal(await page.eval('fixture.pathRequests.length'), 1);

  await open();
  await type('C:\\old/');
  await page.until('!!fixture.stalePath', 'parent lookup pending before replacement');
  assert.equal(await page.eval(`(() => {
    const previous = fixture.pathManager;
    const requests = fixture.pathRequests;
    const reply = fixture.stalePath;
    fixture.openPathSuggestions('windows');
    reply();
    window.previousPathRequests = requests;
    return previous.pending.size;
  })()`), 0);
  assert.equal(await page.eval('previousPathRequests.length'), 1);
  assert.equal(await page.eval("document.querySelector('[role=combobox]').getAttribute('aria-expanded')"), 'false');
});

test('P25 an open path dialog uses the replacement file manager', async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval("fixture.openPathSuggestions('posix')");
  const type = (value) => page.eval(`(() => {
    const input = document.querySelector('[role=combobox]');
    input.value = ${lit(value)};
    input.dispatchEvent(new Event('input'));
  })()`);
  await type('/projects/old/B');
  await page.until('!!fixture.stalePath', 'old manager has a lookup in flight');
  await page.eval("window.oldPathReply = fixture.stalePath; fixture.reconnectPathSuggestions({ names: ['Branch'] }); oldPathReply();");
  await type('/projects/B');
  await page.until("document.querySelector('#file-path-suggestions [role=option]')?.textContent === 'Branch'",
    'suggestions on the new file manager');
  await page.eval("document.querySelector('#file-path-suggestions [role=option]').click()");
  await page.eval("document.querySelector('[role=combobox]').form.requestSubmit()");
  await page.until('!!fixture.openedPath', 'path submitted on the new file manager');
  assert.deepEqual(await page.eval('fixture.pathRequests.map(({ t, text }) => [t, text ?? null])'), [
    ['resolve_dir', '/projects/'], ['list', null], ['resolve_dir', '/projects/Branch'],
  ]);
});

test('P26 path autocomplete waits for IME composition and leaves confirmation keys alone', async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`fixture.openPathSuggestions('linux', { names: ['工程', '工件'] });
    window.pathInput = document.querySelector('[role=combobox]');
    pathInput.value = '/projects/';
    pathInput.dispatchEvent(new InputEvent('input'));`);
  const open = "pathInput.getAttribute('aria-expanded') === 'true'";
  await page.until(open, 'initial suggestions');
  const enter = (fields) => page.eval(`pathInput.dispatchEvent(new KeyboardEvent('keydown',
    { key: 'Enter', cancelable: true, bubbles: true, ...${lit(fields)} }))`);
  assert.equal(await enter({ keyCode: 229, isComposing: false }), true);
  assert.equal(await page.eval('pathInput.value'), '/projects/');
  assert.equal(await page.eval(open), true);

  await page.eval(`pathInput.dispatchEvent(new CompositionEvent('compositionstart'));
    pathInput.value = '/projects/工';
    pathInput.dispatchEvent(new InputEvent('input', { isComposing: true }));`);
  assert.equal(await page.eval(open), false);
  assert.equal(await enter({ isComposing: true }), true);
  await page.eval('new Promise(resolve => setTimeout(resolve, 260))');
  assert.equal(await page.eval('fixture.pathRequests.length'), 2);

  await page.eval(`pathInput.value = '/projects/工程';
    pathInput.dispatchEvent(new CompositionEvent('compositionend'));
    pathInput.dispatchEvent(new InputEvent('input'));`);
  await page.until(open, 'committed text suggests a matching folder');
  assert.deepEqual(await page.eval("[...document.querySelectorAll('#file-path-suggestions [role=option]')].map(el => el.textContent)"), ['工程']);
  assert.equal(await page.eval('fixture.pathRequests.length'), 4);
  assert.equal(await enter({}), false);
  assert.equal(await page.eval(open), false);
});

test('P27 a slow file manager receives one autocomplete request and only the latest query waits', async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval("fixture.openPathSuggestions('linux', { hold: true, pages: [['Build'], ['Branch']] })");
  const type = (value) => page.eval(`(() => {
    const input = document.querySelector('[role=combobox]');
    input.value = ${lit(value)};
    input.dispatchEvent(new Event('input'));
  })()`);
  const reply = () => page.eval('fixture.pathReplies.shift()()');
  const wait = () => page.eval('new Promise(resolve => setTimeout(resolve, 260))');
  const counts = () => page.eval('[fixture.pathRequests.length, fixture.pathReplies.length, fixture.pathManager.pending.size]');
  const open = "document.querySelector('[role=combobox]').getAttribute('aria-expanded') === 'true'";

  await type('/projects/B');
  await page.until('fixture.pathReplies.length === 1', 'first resolve request held');
  await reply();
  await page.until("fixture.pathRequests.at(-1)?.t === 'list'", 'first list request held');
  for (const query of ['/projects/skipped-one/B', '/projects/skipped-two/B', '/projects/latest/Br']) {
    await type(query);
    await wait();
    assert.deepEqual(await counts(), [2, 1, 1]);
  }
  await reply();
  await page.until('fixture.pathRequests.length === 3', 'latest query starts after stale reply');
  assert.equal(await page.eval('fixture.pathRequests[2].text'), '/projects/latest/');
  assert.equal(await page.eval(open), false);
  assert.deepEqual(await counts(), [3, 1, 1]);

  await reply();
  assert.deepEqual(await counts(), [4, 1, 1]);
  await reply();
  assert.deepEqual(await counts(), [5, 1, 1]);
  await reply();
  await page.until(open, 'only current query renders after its final page');
  assert.deepEqual(await counts(), [5, 0, 0]);
  assert.equal(await page.eval("document.querySelector('#file-path-suggestions [role=option]').textContent"), 'Branch');
  assert.deepEqual(await page.eval('fixture.pathRequests.map(({ t, cursor }) => [t, cursor ?? null])'),
    [['resolve_dir', null], ['list', null], ['resolve_dir', null], ['list', null], ['list', '1']]);
});

test('P28 a dot prefix requests hidden folders and preserves folder and prefix filtering', async (t) => {
  const { page, load } = await launch(t);
  const names = ['Build', '.Build', '.Bundles', '.Archive'];
  for (const [os, root, dotPrefix] of [['windows', 'C:\\', '.bu'], ['linux', '/projects/', '.Bu']]) {
    await load();
    await page.eval(`fixture.openPathSuggestions(${lit(os)}, { names: ${lit(names)} })`);
    const type = (value) => page.eval(`(() => {
      const input = document.querySelector('[role=combobox]');
      input.value = ${lit(root + value)};
      input.dispatchEvent(new Event('input'));
    })()`);
    const matches = "[...document.querySelectorAll('#file-path-suggestions [role=option]')].map(el => el.textContent)";
    await type('Bu');
    await page.until(`(${matches}).length === 1`, 'regular prefix finds only Build');
    assert.deepEqual(await page.eval(matches), ['Build']);
    await type(dotPrefix);
    await page.until(`(${matches}).length === 2`, 'dot prefix finds matching hidden folders');
    assert.deepEqual(await page.eval(matches), ['.Build', '.Bundles']);
    assert.deepEqual(await page.eval("fixture.pathRequests.filter(m => m.t === 'list').map(m => [m.hidden, m.folders_only])"),
      [[false, true], [true, true]]);
  }
});

test('P29 terminal panel search is available only while the terminal is visible', async (t) => {
  const { page, load } = await launch(t);
  await load();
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
  await page.eval("fixture.launchTerminalMessage({ t: 'opened', id: 1, replay: 0 }); fixture.launchTerminalOutput('Searchable output')");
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
});

test('P30 host sidebar aligns actions through scrolling', async (t) => {
  const { page, loadShell } = await launch(t);
  const rows = Array.from({ length: 24 }, (_, i) => ({ ...terminals[i % 2], id: i + 1 }));
  for (const mac of [false, true]) {
    await showHostGroup(page, loadShell, { mac });
    await page.eval(`setTerminalStatus(${lit(rows)}, false, 'fixture', ${lit([group])});`);
    const measure = () => page.eval(`(() => {
      const scroll = $('group-sidebar-scroll');
      const header = scroll.querySelector('.group-sidebar-header');
      const row = scroll.querySelector('.group-sidebar-row');
      const x = (el) => el.getBoundingClientRect().left;
      return { header: x(header.querySelector('.group-sidebar-heading-actions .dropdown > button')), row: x(row.querySelector('.terminal-actions button')),
        top: $('group-create').getBoundingClientRect().top,
        headerTop: header.getBoundingClientRect().top, scroll: scroll.scrollTop, gutter: scroll.offsetWidth - scroll.clientWidth,
        excess: scroll.scrollHeight - scroll.clientHeight };
    })()`);
    await page.until("$('group-sidebar-scroll').scrollHeight > $('group-sidebar-scroll').clientHeight", 'sidebar overflows');
    const initial = await measure();
    assert.ok(initial.gutter === 0 && initial.excess > 54, JSON.stringify(initial));
    await page.eval("$('group-sidebar-scroll').scrollTop = 54");
    const scrolled = await measure();
    assert.equal(scrolled.scroll, 54);
    assert.equal(initial.top, scrolled.top);
    assert.equal(initial.headerTop - scrolled.headerTop, 54);
    assert.deepEqual(initial.header, scrolled.header);
    for (const sample of [initial, scrolled]) assert.equal(sample.row, sample.header);
  }
});
