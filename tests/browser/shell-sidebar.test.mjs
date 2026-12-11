import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click, touch } from '../browser-input.mjs';
import { centre, HOST_TEXTS, hover, lit, settled } from '../e2e/harness.mjs';
import { launch, homeGroup, COMPACT_RAIL, screenshotPixel, dropShots, saveDropShot, visible, hostWindow } from './harness.mjs';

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
  await page.until("!!document.querySelector('.terminal-group-body .view-row')", 'terminal group rows and actions');
}

const actionColumns = `(() => {
  const header = document.querySelector('.terminal-group-header');
  const rows = document.querySelectorAll('.terminal-group-body .view-row');
  return [header, ...rows].map((row) => [...row.querySelectorAll('.terminal-actions button.icon-button-compact')].at(-1).getBoundingClientRect().x);
})()`;

async function showHostGroup(page, loadShell) {
  await loadShell({ width: 1180, height: 670, shell: { minWidth: 640 },
    rows: terminals, groups: [group], epoch: 'fixture' });
  await page.until("document.querySelector('.group-sidebar-row')?.getBoundingClientRect().height > 0", 'expanded host sidebar');
}

test('terminal status ticks keep keyed rows, group headers, and animations', { timeout: 30000 }, async (t) => {
  const { page, load, loadHost } = await launch(t);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const group = { id: 'custom:keyed', name: 'Build', kind: 'custom', color: 'teal' };
  const groups = [group, homeGroup];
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
    const sendRows = (terminals, definitions = groups) => host
      ? page.eval(`setTerminalStatus(${lit(terminals)}, false, 'epoch', ${lit(definitions)})`)
      : page.eval(`fixture.hostMessage(${lit({ t: 'terminal-list', rev: ++rev, more: false, groups: definitions, terminals })})`);
    if (host) {
      await loadHost('terminal', 'en', 1180, 720);
      await page.eval('initShell({ minWidth: 640 })');
    } else {
      await load({ attach: true });
      await page.eval('fixture.openPanel()');
    }
    await sendRows(rows);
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
    const detail = () => page.eval(`document.querySelector(${lit(row)}).textContent`);
    const longTitle = 'A longer compiler title with a folder name and arguments';
    await sendRows([{ ...rows[0], title: longTitle }, rows[1]]);
    assert.ok((await detail()).includes(longTitle));
    assert.equal(await page.eval(`document.querySelector(${lit(row)}) === keyed.members[0]`), true);
    await sendRows([{ ...rows[0], title: undefined }, rows[1]]);
    assert.ok(!(await detail()).includes(longTitle));
    assert.equal(await page.eval(`document.querySelector(${lit(header)}) === keyed.header`), true);
    await sendRows([...rows].reverse());
    assert.equal(await page.eval(`[...document.querySelectorAll('${row}')].every((node, i) => node === keyed.members[1 - i])`), true);
    await sendRows([rows[0], { ...rows[1], id: 3, status: { state: 'working', plugin: 'Build' } }]);
    assert.deepEqual(await page.eval(`(() => {
      const [first, second] = document.querySelectorAll('${row}');
      return [first === keyed.members[0], second !== keyed.members[1], keyed.members[1].isConnected];
    })()`), [true, true, false]);
    const folder = { id: 'ws:project', name: 'Project', kind: 'workspace' };
    const from = `[data-group="${homeGroup.id}"]`;
    const item = host ? '.group-sidebar-row' : '.view-row';
    await sendRows([rows[1], { ...rows[0], group: homeGroup.id }]);
    await page.eval(`(() => {
      const row = document.querySelector(${lit(from + ' ' + item)});
      row.querySelector('.dropdown > button').click();
      const menu = row.querySelector('.menu:popover-open');
      menu.firstElementChild.focus();
      window.moving = { row, menu, focus: document.activeElement };
    })()`);
    await sendRows([rows[1], { ...rows[0], group: folder.id }], [group, folder]);
    assert.deepEqual(await page.eval(`[
      !document.querySelector(${lit(from)}),
      document.querySelector(${lit(`[data-group="${folder.id}"] ${item}`)}) === moving.row,
      moving.menu.matches(':popover-open'), document.activeElement === moving.focus,
    ]`), [true, true, true, true]);
    await sendRows([rows[1], { ...rows[0], group: folder.id }], [group, folder, homeGroup]);
    const fold = `${from} .terminal-group-toggle`;
    await page.eval(`document.querySelector(${lit(fold)}).click()`);
    await sendRows([rows[1], { ...rows[0], group: homeGroup.id }], groups);
    assert.deepEqual(await page.eval(`[
      document.querySelector(${lit(fold)}).ariaExpanded,
      moving.menu.matches(':popover-open'), document.activeElement === moving.focus,
    ]`), ['false', true, true]);
    assert.deepEqual(page.errors, []);
  });
});

test('the working icon badge keeps its centered ring and respects reduced motion', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const rows = [
    { id: 1, attached: true, here: true, group: homeGroup.id, status: { plugin: 'Build', state: 'done' } },
    { id: 2, attached: true, here: true, group: homeGroup.id, status: { plugin: 'Build', state: 'working' } },
  ];
  await loadShell({ width: 1180, height: 720, shell: { minWidth: 640 }, rows, groups: [homeGroup] });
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

test('host icon chips show terminal details on hover and keyboard focus without rendering IDs', { timeout: 30000 }, async (t) => {
  const { page, loadHost } = await launch(t);
  const group = { id: 'custom:build', name: 'Build group', kind: 'custom', color: 'teal' };
  const row = { id: 8, attached: true, here: false, name: 'Alex', custom_name: 'Build console',
    group: group.id, title: 'Compiler', status: { plugin: 'Build', state: 'working' } };
  const chip = '[data-group-terminal="8"]';
  const setStatus = (row) => page.eval(`setTerminalStatus(${lit([row])}, false, 'epoch', ${lit([homeGroup, group])})`);
  await loadHost('terminal', 'en', 1180, 720);
  await page.eval('initShell({ minWidth: 640 })');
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
  const showIds = (rows) => page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit([homeGroup, group])})`);
  await showIds(mixedIds);
  assert.equal(singleDigitWidth, COMPACT_RAIL);
  assert.equal(await compactWidth(), COMPACT_RAIL);
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('.group-sidebar-chip'), (chip) => {
    const bounds = chip.getBoundingClientRect(), rail = $('group-sidebar').getBoundingClientRect();
    return [Number(chip.dataset.groupTerminal), chip.textContent.trim(), chip.querySelector('.sidebar-app-icon > img').getBoundingClientRect().width,
      [bounds.width, bounds.height], bounds.left - rail.left, rail.right - bounds.right];
  })`), [7, 42, 128].map((id) => [id, '', 18, [24, 24], 6.5, 6.5]));
  assert.deepEqual(page.errors, []);
});

test('the same terminal summaries appear in the tab strip and overflow hover cards', async (t) => {
  const { page, loadHost } = await launch(t);
  const rows = Array.from({ length: 9 }, (_, index) => ({
    id: index + 1, here: true, attached: true, group: homeGroup.id, shell: 'Git Bash',
    custom_name: `Task ${index + 1}`, title: `Output ${index + 1}`,
  }));
  const layout = { selected: '1', waiting: [], tabs: [
    { id: '1', focus: '1', tree: { direction: 'right', ratio: .5, first: '1', second: '2' } },
    ...rows.slice(2).map(({ id }) => String(id)).map((id) => ({ id, focus: id, tree: id })),
  ] };
  await loadHost('terminal', 'en', 820, 590);
  await page.eval(`initShell({ saved: ${lit({ version: 1, epoch: 'epoch', layout })}, minWidth: 640 })`);
  const status = () => page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit([homeGroup])})`);
  await status();
  const tab = '#tabs [data-tab-id="1"]';
  const picker = '#tab-picker > button';
  const entry = '#tab-picker [data-preview-tab="1"]';
  const visible = "$('tab-preview').matches(':popover-open')";
  const summaries = () => page.eval(`Array.from($('tab-preview').querySelectorAll('[role=listitem]'), item =>
    ['.terminal-row-label', '.terminal-row-status-text', '.terminal-row-title', '.tag']
      .map(selector => item.querySelector(selector).textContent))`);
  // The page times the wait itself: a busy machine cannot make it look shorter or longer.
  await page.eval(`window.previewWait = new Promise((done) => {
    let from;
    document.querySelector(${lit(tab)}).addEventListener('pointerover', () => { from = performance.now(); }, { once: true });
    $('tab-preview').addEventListener('beforetoggle', () => done(performance.now() - from), { once: true });
  }); true`);
  await hover(page, tab + ' .tab-title');
  assert.ok(await page.eval('previewWait') >= 1150, 'passing over a tab shows nothing');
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

test('host terminal row actions share their box, spacing and alignment', { timeout: 30000 }, async (t) => {
  const { page, load, loadShell } = await launch(t);
  const group = { id: 'ws:app', name: 'App', kind: 'workspace' };
  const custom = { id: 'custom:build', name: 'Build', kind: 'custom', color: 'teal' };
  const rows = [
    { id: 1, attached: true, here: true, group: homeGroup.id, title: 'Shell' },
    { id: 2, attached: true, here: true, group: group.id, title: 'Build', status: { state: 'working', plugin: 'Builder' } },
  ];
  const header = '[data-group="ws:app"] .group-sidebar-header';
  const row = '[data-group="ws:app"] .group-sidebar-row';
  const actionSelectors = [
    '.pane-label > .terminal-actions > button, .pane-label > .terminal-actions > .dropdown > button',
    '.group-sidebar-row > .terminal-actions .dropdown > button',
    '.group-sidebar-heading-actions > button',
    '.group-sidebar-heading-actions > .dropdown > button',
    '.group-sidebar-footer > button',
  ];
  const bounds = `(() => {
    const boxes = ${lit(actionSelectors)}.map((selector) => {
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
  await showTerminalGroup(page, load);
  const columns = await page.eval(actionColumns);
  assert.equal(new Set(columns).size, 1, 'the group and rows align their menu buttons');
  assert.equal(await page.eval("document.querySelector('.terminal-group-body button[aria-label^=Close]').parentElement.lastElementChild.matches('button')"), true);

  await loadShell({ width: 1180, height: 720, shell: { minWidth: 640 }, rows, groups: [custom, group, homeGroup] });
  await hover(page, '#panes');
  await page.until("document.querySelector('#tabs .tab').getBoundingClientRect().left === $('group-sidebar').getBoundingClientRect().right", 'first tab aligned with the sidebar');
  const before = await page.eval(bounds);
  const names = await page.eval(`Array.from(document.querySelectorAll('.group-sidebar-header .group-sidebar-name'), (label) => {
    const name = label.querySelector('bdi');
    return [name.getBoundingClientRect().left, label.querySelectorAll('svg').length];
  })`);
  assert.equal(names.length, 3);
  assert.deepEqual(names.map(([, boxes]) => boxes), [0, 0, 0]);
  assert.equal(new Set(names.map(([left]) => left)).size, 1);
  assert.deepEqual(await page.eval(`(() => {
    const count = document.querySelector('${header} .terminal-group-count');
    return [count.textContent, count.getAttribute('aria-label')];
  })()`), ['1/1', '1 terminal, 1 working']);
  for (const [index, selector] of actionSelectors.entries()) {
    assert.ok(before.boxes[index].length > 0, selector);
    for (const [w, h, sw, sh, dx, dy] of before.boxes[index]) {
      assert.ok(w === h && sw > 0 && sh > 0 && sw < w && sh < h, selector);
      assert.ok(Math.abs(dx) <= 1 && Math.abs(dy) <= 1, selector);
    }
  }
  assert.ok(before.countGap > 0);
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
  assert.deepEqual(await page.eval(`(() => {
    const add = $('group-create'), mode = $('group-view-mode'), toggle = $('group-toggle');
    const box = (el) => el.getBoundingClientRect();
    const buttons = [...document.querySelectorAll('#group-sidebar button:not(:disabled)')].filter((el) => el.getClientRects().length);
    return [add.ariaLabel, box(add).top === box(toggle).top && box(add).top === box(mode).top,
      buttons.every((el) => getComputedStyle(el).cursor === 'pointer'), getComputedStyle($('group-sidebar-divider')).cursor];
  })()`), ['New group', true, true, 'ew-resize']);
  const menu = row + ' .terminal-actions .dropdown > button';
  await click(page, await centre(page, menu));
  assert.equal(await page.eval(`document.querySelector(${lit(menu)}).getAttribute('aria-expanded')`), 'true');
  await click(page, await centre(page, menu));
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
    await hover(page, '#panes');
    const idle = await sample();
    await hover(page, [x, y]);
    const hovered = await sample();
    assert.ok(hovered.every((color, index) => color !== idle[index]));
    await page.send('Input.dispatchMouseEvent', { ...pointer, type: 'mousePressed' });
    assert.equal(await page.eval(`document.querySelector(${lit(selector)}).matches(':active')`), true);
    assert.deepEqual(await sample(), hovered);
    await page.send('Input.dispatchMouseEvent', { ...pointer, type: 'mouseReleased' });
  }
  assert.equal(await page.eval("document.querySelector('[data-group-terminal=\"2\"]').getAttribute('aria-current')"), 'true');

  const footer = () => page.eval("$('group-create').getBoundingClientRect().top");
  const beforeScroll = await footer();
  const moreRows = Array.from({ length: 30 }, (_, i) => ({ ...rows[1], id: i + 2 }));
  await page.eval(`setTerminalStatus(${lit(moreRows)}, false, 'epoch', ${lit([custom, group, homeGroup])})`);
  await page.until("$('group-sidebar-scroll').scrollHeight > $('group-sidebar-scroll').clientHeight", 'overflowing sidebar');
  await page.eval("$('group-sidebar-scroll').scrollTop = 54");
  const scrolled = await page.eval(bounds);
  assert.equal(scrolled.headerMore, scrolled.rowMore);
  assert.equal(await footer(), beforeScroll);
  assert.deepEqual(page.errors, []);
});

test('host terminal drags show and send positional group drops from both sources', { timeout: 120000 }, async (t) => {
  const { page, loadHost } = await launch(t);
  const width = 1200, height = 960;
  const current = { id: 'custom:current', name: 'Build', kind: 'custom', color: 'blue' };
  const destination = { id: 'custom:destination', name: 'Review', kind: 'custom', color: 'teal' };
  const own = { id: 'ws:own', name: 'App', kind: 'workspace' };
  const foreign = { id: 'ws:other', name: 'Tools', kind: 'workspace' };
  const groups = [current, destination, own, foreign];
  const rows = [
    { id: 1, attached: true, here: true, group: current.id, custom_name: 'Compile', title: 'Compile the app' },
    { id: 3, group: current.id, custom_name: 'Logs', title: 'Build logs' },
    { id: 4, group: current.id, custom_name: 'Verify', title: 'Verify artifacts' },
    { id: 9, group: destination.id, custom_name: 'Changes', title: 'Inspect changes' },
    { id: 7, group: destination.id, custom_name: 'Tests', title: 'Check test results' },
    { id: 5, group: destination.id, custom_name: 'Notes', title: 'Review notes' },
    { id: 21, group: own.id, workspace_group: own.id, custom_name: 'Dev', title: 'App workspace' },
    { id: 22, group: foreign.id, workspace_group: foreign.id, custom_name: 'Tools', title: 'Tools workspace' },
  ].map((row) => ({ name: 'Local', since: 1, attached: false, ...row }));
  const button = (id) => `[data-group-terminal="${id}"]`;
  const row = (id) => `.group-sidebar-row:has(${button(id)})`;
  const group = (id) => `section[data-group="${id}"]`;
  const header = (id) => group(id) + ' .group-sidebar-header';
  const atRow = (id, fraction = 0.2) => ({ selector: row(id), fraction });
  const targets = [
    { name: 'header', selector: header(destination.id), id: destination.id },
    { name: 'row', ...atRow(7), id: destination.id, before: 7 },
    { name: 'between', ...atRow(5, 0), id: destination.id, before: 5 },
    { name: 'first', ...atRow(9, 0.12), id: destination.id, before: 9 },
    { name: 'last', ...atRow(5, 0.9), id: destination.id, tail: 5 },
    { name: 'same-group', ...atRow(4), id: current.id, before: 4 },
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

  const chrome = 'windows';
  const lang = 'en';
  await loadHost('terminal', lang, width, height, dropShots ? 2 : 1);
  await page.eval('initShell({ minWidth: 640 })');
  for (const surface of ['sidebar', 'pane']) {
    const source = surface === 'sidebar' ? button(1) : '#panes .pane-label .pane-number';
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
        let at = [bounds.left + bounds.width / 2, Math.ceil(bounds.top + bounds.height * fraction)];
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
          const tick = rows.map((item) => item.id === 1 ? { ...item, title: 'Updated', group: own.id, workspace_group: own.id } : item);
          assert.equal(await page.eval(`(() => {
            const source = document.querySelector(${lit(button(1))});
            setTerminalStatus(${lit(tick)}, false, 'epoch', ${lit(groups)});
            return document.querySelector(${lit(button(1))}) === source &&
              document.body.classList.contains('pane-dragging') &&
              source.textContent.includes('Updated');
          })()`), true);
          at = await centre(page, selector);
          await events('mouseMoved', at);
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
  }
});

test('controller terminal lists preserve host member order through revisions', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const width = 520, height = 844;
  await page.metrics(width, height, false, dropShots ? 2 : 1);
  await load();
  const group = { id: 'custom:ordered', name: 'Review', kind: 'custom', color: 'teal' };
  const groups = [group, homeGroup];
  const entries = (ids, id) => ids.map((terminal) => ({ id: terminal, group: id, title: 'Shell ' + terminal,
    since: 1, name: 'Controller', attached: true }));
  const publish = (rev, terminals) => page.eval(`fixture.hostMessage(${lit({ t: 'terminal-list', rev, more: false, groups, terminals })})`);
  const numbersIn = (group) => '[data-group=' + lit(group.id) + '] .terminal-row-number';
  const named = numbersIn(group);
  const folder = numbersIn(homeGroup);
  const numbers = (selector) => page.eval(`Array.from(document.querySelectorAll(${lit(selector)}), (el) => Number(el.textContent.slice(1)))`);
  await page.eval('fixture.openPanel()');
  await publish(1, [...entries([3, 1, 2], group.id), ...entries([8, 5], homeGroup.id)]);
  await page.until("!!document.querySelector('.terminal-group-body .view-row')", 'group rows');
  assert.deepEqual(await numbers(named), [3, 1, 2]);
  await page.eval("window.orderedRow = document.querySelector('.terminal-group-body .view-row')");
  await publish(2, [...entries([2, 3], group.id), ...entries([8, 1, 5], homeGroup.id)]);
  assert.deepEqual(await numbers(named), [2, 3]);
  assert.deepEqual(await numbers(folder), [8, 1, 5]);
  assert.equal(await page.eval("orderedRow === document.querySelector('.terminal-group-body .view-row:last-child')"), true);
  const position = (selector) => page.eval(`Array.from(document.querySelectorAll(${lit(selector)}), (el) => el.getBoundingClientRect().top)`);
  const measure = { named: await numbers(named), folder: await numbers(folder),
    namedY: await position(named), folderY: await position(folder) };
  assert.ok(measure.namedY[0] < measure.namedY[1]);
  assert.ok(measure.folderY[0] < measure.folderY[1] && measure.folderY[1] < measure.folderY[2]);
  await saveDropShot(page, 'p16-controller-order', width, height, measure);
});

test('the host sidebar folds groups in place and respects reduced motion', { timeout: 30000 }, async (t) => {
  const { page, loadShell, bindTerminal } = await hostWindow(t);
  const group = { id: 'custom:build', name: 'Build', kind: 'custom', color: 'teal' };
  const rows = [1, 2].map(id => ({ id, attached: true, here: true, group: group.id, title: 'Build ' + id }));
  await loadShell({ width: 1200, height: 760, shell: { minWidth: 640 }, rows, groups: [group] });
  const link = await page.eval("bridge.findLast(({ cmd }) => cmd === 'connect').id");
  await bindTerminal(link, 1);
  const resizes = () => page.eval("bridge.filter(({ cmd, binary, data }) => cmd === 'send' && !binary && JSON.parse(data).t === 'resize').length");
  const paint = () => page.eval('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  for (const reduced of [false, true]) {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
    if (reduced) {
      await page.eval('fold.button.click()');
      await page.until("fold.button.getAttribute('aria-expanded') === 'true' && !fold.body.getAnimations().length", 'group opened without motion');
    }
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
    const openNamePosition = await namePosition();
    const initial = await page.eval(state);
    assert.deepEqual(initial.slice(0, 4), [true, true, 'true', false]);
    assert.ok(initial[4] > 0);
    assert.equal(await page.eval("fold.button.querySelectorAll('svg').length"), 0, 'the group name is the disclosure button');
    assert.equal(await page.eval(`fold.button.closest('.group-sidebar-header').getBoundingClientRect().top -
      $('group-sidebar-scroll').getBoundingClientRect().top`), 4, 'the first header has room to paint its top edge');
    for (const opening of [false, true, false]) {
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
      assert.deepEqual(await namePosition(), openNamePosition, 'group text stays in place as the card opens or closes');
      if (opening) assert.deepEqual(await page.eval(`(() => {
        const section = fold.section.getBoundingClientRect();
        const card = fold.row.closest('.group-sidebar-row').getBoundingClientRect();
        const items = fold.body.firstElementChild;
        const clip = items.getBoundingClientRect();
        const last = items.lastElementChild.getBoundingClientRect();
        return [card.left - section.left, section.right - card.right,
          getComputedStyle(items).borderInlineStartWidth, card.top - clip.top, clip.bottom - last.bottom];
      })()`), [0, 0, '0px', 4, 4]);
      else {
        const colors = await page.eval(`(() => {
          const style = (el) => { const css = getComputedStyle(el); return [css.backgroundColor, css.borderTopColor]; };
          return [style(fold.button.closest('.group-sidebar-header')), style(fold.row.parentElement)];
        })()`);
        assert.deepEqual(colors[0], colors[1], 'the folded group uses the selected terminal surface');
      }
      assert.deepEqual(await page.eval("bridge.findLast(({ cmd }) => cmd === 'save').state.prefs.foldedGroups"), opening ? [] : [group.id]);
    }
    const border = "getComputedStyle($('group-toggle')).borderTopColor";
    for (const width of [COMPACT_RAIL, 240]) {
      await paint();
      const beforeResize = await resizes();
      await hover(page, [4, 4]);
      await page.until(`${border} === 'rgba(0, 0, 0, 0)'`, 'unframed sidebar toggle');
      await hover(page, '#group-toggle');
      await page.until(`${border} !== 'rgba(0, 0, 0, 0)'`, 'sidebar toggle border on hover');
      const frame = await page.eval(`(() => {
        const sidebar = $('group-sidebar');
        const before = sidebar.offsetWidth;
        const oldPane = $('panes').offsetWidth;
        $('group-toggle').click();
        const motion = sidebar.getAnimations()[0];
        if (motion) {
          motion.pause();
          motion.currentTime = motion.effect.getTiming().duration / 2;
        }
        const middle = sidebar.offsetWidth;
        const paneWidth = $('panes').offsetWidth;
        window.sidebarMotion = motion;
        return { before, middle, oldPane, paneWidth };
      })()`);
      if (reduced) assert.equal(frame.middle, width);
      else {
        assert.ok(frame.middle > Math.min(frame.before, width) && frame.middle < Math.max(frame.before, width));
        assert.equal(frame.paneWidth, frame.oldPane);
        await paint();
        assert.equal(await resizes(), beforeResize, 'the PTY keeps its width while the sidebar moves');
        await page.eval('sidebarMotion.play()');
      }
      await page.until(`$('group-sidebar').offsetWidth === ${width} && !$('pane-area').hasAttribute('data-sidebar-motion')`, 'sidebar width at rest');
      await paint();
      assert.equal(await resizes(), beforeResize + 1);
    }
    assert.deepEqual(page.errors, []);
  }
});

test('the host group sidebar opens tabs, drops rows onto panes and saves visibility', { timeout: 30000 }, async (t) => {
  const { page, loadHost } = await launch(t);
  const rows = [
    { id: 1, attached: true, here: true, group: homeGroup.id, title: 'Shell' },
    { id: 2, attached: true, here: true, group: 'ws:app', title: 'Build', last_output: 5, program: 'codex' },
  ];
  const groups = [{ id: 'ws:app', name: 'app', kind: 'workspace', directory: 'C:\\Work\\app' }, homeGroup];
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
  const folderSections = '#group-sidebar-list > section[data-group]';
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll(${lit(folderSections)}), (section) => section.dataset.group)`),
    groups.map(({ id }) => id));
  assert.equal(await page.eval(`document.querySelector(${lit(sidebarRow(1))}).closest('section').dataset.group`), homeGroup.id);
  assert.equal(await expanded(), 'true');
  assert.equal(await groupRowAvailable(), true);
  assert.equal(await page.eval(`document.querySelector(${lit(header + ' .terminal-group-count')}).textContent`), '0/1');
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
  await hover(page, customHeader);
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
  for (const frame of [{ t: 'bound', id: 2, number: 2 }, { t: 'attach-ready', id: 2 }, { t: 'opened', id: 2, number: 2, replay: 5 }]) {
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
  assert.deepEqual(await page.eval("bridge.findLast((message) => message.cmd === 'save').state.prefs.foldedGroups"), ['ws:app']);
  await toggleGroup();
  const target = await page.eval(`(() => {
    const rect = document.querySelector('#panes [data-pane-id="2"]').getBoundingClientRect();
    return [rect.left + 15, rect.top + rect.height / 2];
  })()`);
  const homeToggle = '[data-group="ws:home"] .terminal-group-toggle';
  assert.equal(await page.eval(`document.querySelector(${lit(homeToggle)}).getAttribute('aria-expanded')`), 'true');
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
  await toggleGroup();
  await click(page, await centre(page, '#group-toggle'));
  const saved = await page.eval("bridge.findLast((message) => message.cmd === 'save').state");
  assert.equal(saved.prefs.groupsExpanded, false);
  assert.deepEqual(saved.prefs.foldedGroups, ['ws:app']);
  assert.equal(saved.lastShown[2], 6);
  await loadHost('terminal', 'zh-Hant', 1024, 600);
  await mount(saved);
  assert.equal(await page.eval("$('group-toggle').getAttribute('aria-expanded')"), 'false');
  await page.eval("$('group-toggle').click()");
  assert.equal(await expanded(), 'false');
  assert.equal(await groupRowAvailable(), false);
  await page.eval(`setTerminalStatus(${lit([rows[0]])}, false, 'epoch', ${lit([homeGroup])})`);
  assert.deepEqual(await page.eval("bridge.findLast((message) => message.cmd === 'save').state.lastShown"), {});
  await page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit(groups)})`);
  assert.equal(await expanded(), 'false');
  await loadHost('terminal', 'zh-Hans', 800, 600);
  await mount();
  assert.equal(await page.eval("$('group-toggle').getAttribute('aria-expanded')"), 'false');
  assert.equal(await page.eval("$('group-toggle').getAttribute('aria-label')"), HOST_TEXTS['zh-Hans']['terminal.expand_groups']);
  assert.equal(await page.eval("document.querySelectorAll('.group-sidebar-chip .sidebar-app-icon').length"), 2);
  assert.deepEqual(page.errors, []);
});

test('the host sidebar cycles group and status views and keeps the compact controls usable', async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const groups = [homeGroup, { id: 'ws:site', name: 'site', kind: 'workspace', directory: 'C:/Work/site' }];
  const last = Math.floor(Date.now() / 1000) - (2 * 60 + 15) * 60;
  const rows = ['working', 'idle', 'done', 'waiting', 'working'].map((state, i) => ({
    id: i + 1, here: true, attached: true, group: i === 4 ? homeGroup.id : groups[1].id, program: 'codex',
    title: 'Review ' + (i + 1), last_output: last,
    ...(i === 4 ? {} : { cwd: 'C:/Work/site', shell: 'Git Bash' }),
    status: { plugin: 'Codex', state },
    ...(i === 3 ? { notice: { text: 'Approve build' } } : {}),
  }));
  const mount = (width, prefs = {}, appearance = 'system') => loadShell({ width, height: 530,
    shell: { saved: { version: 1, prefs }, minWidth: 640, appearance }, rows, groups });
  await mount(1200, { foldedGroups: [groups[0].id] }, 'dark');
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
  assert.deepEqual(foldedPrefs.foldedGroups, [groups[0].id]);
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
    shell: { saved: { version: 1, prefs }, home: 'C:/Work', minWidth: 640 }, rows: [row], groups: [homeGroup, group] });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await mount({ groupsExpanded: true });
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
  const mount = (saved = null, appearance = 'system') => loadShell({
    width: 1140, height: 610, shell: { saved, minWidth: 640, appearance }, rows, groups: [group] });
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
      mark: [...document.querySelectorAll('#brand svg [fill]')].map((part) => part.getAttribute('fill')),
    };
    preview.hidePopover();
    return result;
  })()`);
  await media('light');
  await mount();
  assert.equal(await page.eval(theme), 'light');
  const light = await colors();
  assert.equal(light.frame, light.sidebar);
  assert.equal(light.tab, light.work);
  assert.equal(light.group, light.add);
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
  assert.notEqual(dark.frame, light.frame);
  assert.notEqual(dark.work, dark.frame);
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
  assert.deepEqual(light.mark, ['#3F7FFA', '#93BCFF', '#1C48C8']);
  assert.deepEqual(dark.mark, light.mark);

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

test('the group heading folds in both surfaces and action clicks stay separate', { timeout: 30000 }, async (t) => {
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

test('terminal status truncates a single text run from the end', { timeout: 30000 }, async (t) => {
  const { page, load, loadShell } = await launch(t);
  const sample = { ...terminals[1], status: { plugin: 'Build', state: 'working' } };
  for (const host of [false, true]) {
    const selector = host ? '[data-group-terminal="2"]' : '.terminal-group-body .view-row:last-child';
    if (host) {
      await showHostGroup(page, loadShell);
      await page.eval(`setTerminalStatus(${lit([terminals[0], sample])}, false, 'fixture', ${lit([group])})`);
    } else {
      await showTerminalGroup(page, load);
      await page.eval('fixture.enableShellTags(); fixture.openPanel()');
      await page.eval(`fixture.hostMessage(${lit({ t: 'terminal-list', rev: 2, more: false, groups: [group], terminals: [terminals[0], sample] })})`);
    }
    const actual = await page.eval(`(() => {
      const row = document.querySelector(${lit(selector)});
      const status = row.querySelector('.terminal-row-status');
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
      const cuts = (${lit(host ? ['W', 'Wor'] : ['Build · Working', 'Buil'])}).map((prefix) => {
        const fit = width(0, prefix.length) + ellipsis;
        const next = width(0, prefix.length + 1) + ellipsis;
        status.style.inlineSize = ((fit + next) / 2) + 'px';
        const box = run.getBoundingClientRect();
        return { fits: box.width >= fit && box.width < next, overflows: run.scrollWidth > run.clientWidth };
      });
      const lines = [...row.querySelector('.terminal-row-content').children];
      const bounds = lines.map((el) => el.getBoundingClientRect());
      const lineEnds = bounds.every((box, i) => !i || bounds[i - 1].bottom <= box.top + .5);
      const align = ${lit(host)} ? '.group-sidebar-terminal .sidebar-app-icon' : '.terminal-group-body .terminal-row-status-text';
      const columns = [...document.querySelectorAll(align)].map((el) => el.getBoundingClientRect().left);
      return { aligned: columns.length > 1 && new Set(columns).size === 1, titles: lines.map((el) => el.textContent), lineEnds, children: status.children.length, nodes: run.childNodes.length, text: node.data,
        title: row.title, ellipsis: style.textOverflow, wrap: style.whiteSpace,
        space: ctx.measureText(' ').width, spaces, cuts };
    })()`);
    assert.equal(actual.aligned, true);
    assert.equal(actual.titles.length, 3);
    assert.match(actual.titles[0], /Review console/);
    assert.match(actual.titles[2], /Review queued changes/);
    assert.equal(actual.lineEnds, true);
    assert.equal(actual.children, 1);
    assert.equal(actual.nodes, 1);
    assert.equal(actual.text, host ? 'Working' : 'Build · Working · Alex’s laptop is using it');
    assert.equal(actual.title, 'Build · Working · Alex’s laptop is using it');
    assert.deepEqual([actual.ellipsis, actual.wrap], ['ellipsis', 'nowrap']);
    assert.ok(actual.spaces.every((space) => space <= actual.space + .05), JSON.stringify(actual));
    assert.deepEqual(actual.cuts, [{ fits: true, overflows: true }, { fits: true, overflows: true }]);
  }
});
