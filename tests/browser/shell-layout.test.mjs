import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click, keyboardOf, swipe } from '../browser-input.mjs';
import { centre, HOST_TEXTS, hover, lit } from '../e2e/harness.mjs';
import { launch, homeGroup, COMPACT_RAIL, screenshotPixel, dropShots, saveDropShot, hostWindow } from './harness.mjs';

const group = { id: 'ws:fixture', kind: 'workspace', name: 'Workbench' };

test('Shell tabs follow the pointer, slide aside and save their order after release', { timeout: 30000 }, async (t) => {
  const { page, loadShell } = await launch(t);
  const rows = Array.from({ length: 14 }, (_, i) => ({ id: i + 1, attached: true, here: false, group: homeGroup.id }));
  const layout = { selected: '3', waiting: [], tabs: [
    { id: '1', focus: '1', tree: { direction: 'right', ratio: .5, first: '1', second: '2' } },
    ...['3', '4', '5'].map((id) => ({ id, focus: id, tree: id })),
  ] };
  const prefs = { confirmTerminalClose: false, groupsExpanded: false };
  await loadShell({ width: 1050, height: 560, rows: rows.slice(0, 5), groups: [homeGroup],
    shell: { saved: { version: 1, epoch: 'epoch', layout, prefs } } });
  const tab = (id) => `#tabs > [data-tab-id="${id}"]`;
  const bounds = (id) => page.eval(`document.querySelector(${lit(tab(id))}).getBoundingClientRect().toJSON()`);
  const ids = "[...$('tabs').children].map(el => el.dataset.tabId).join(',')";
  const saved = "bridge.findLast(m => m.cmd === 'save').state.layout.tabs.map(tab => tab.id).join(',')";
  const selected = "$('tabs').querySelector('[aria-selected=true]').dataset.tabId";
  const moving = "document.body.classList.contains('tab-dragging')";
  const saveCount = () => page.eval("bridge.filter(m => m.cmd === 'save').length");
  const mouse = (type, x, y, pointerType = 'mouse') => page.send('Input.dispatchMouseEvent', {
    type, x, y, pointerType, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  const keys = keyboardOf(page);
  const escape = async () => {
    await keys.press('Escape', true);
    await keys.press('Escape', false);
  };

  const first = await bounds(1);
  const neighbour = await bounds(3);
  const [x, y] = [first.left + 36, first.top + first.height / 2];
  await mouse('mousePressed', x, y);
  assert.equal(await page.eval(selected), '1');
  await mouse('mouseMoved', x + 4, y + 32);
  assert.equal(await page.eval(moving), false, 'only horizontal movement beyond four pixels starts the drag');
  const beforeDrop = await saveCount();
  const targetX = neighbour.left + neighbour.width / 2 - first.width / 2 + 36 + 16;
  await mouse('mouseMoved', targetX, y + 32);
  const dragged = await bounds(1);
  assert.ok(Math.abs(dragged.left - targetX + 36) < 1 && Math.abs(dragged.top - first.top) <= 1);
  await page.until(`document.querySelector(${lit(tab(3))}).getBoundingClientRect().left < ${neighbour.left - 5}`,
    'the neighbour makes room before release');
  assert.equal(await page.eval(ids), '1,3,4,5');
  assert.equal(await saveCount(), beforeDrop);
  await mouse('mouseReleased', targetX, y + 32);
  await page.until(`${ids} === '3,1,4,5'`, 'the drag settles in the new order');
  assert.equal(await page.eval(saved), '3,1,4,5');
  assert.ok(Math.abs((await bounds(3)).left - first.left) < 1, 'the split tab leaves exactly its space');

  const [startX, startY] = await centre(page, tab(1));
  const [endX] = await centre(page, tab(5));
  const beforeEscape = await saveCount();
  await mouse('mousePressed', startX, startY, 'pen');
  await mouse('mouseMoved', endX, startY, 'pen');
  await page.until(moving, 'the pen drag starts');
  await escape();
  await page.until(`!${moving}`, 'Escape lets the tab settle back');
  await mouse('mouseReleased', endX, startY, 'pen');
  assert.equal(await page.eval(ids), '3,1,4,5');
  assert.equal(await saveCount(), beforeEscape);

  await click(page, await centre(page, tab(4)));
  assert.equal(await page.eval(selected), '4');
  await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', ${lit({
    code: 'PageUp', key: 'PageUp', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
  })}));`);
  assert.equal(await page.eval(saved), '3,4,1,5');
  await click(page, await centre(page, tab(5) + ' .tab-close'));
  assert.equal(await page.eval(ids), '3,4,1');
  assert.equal(await page.eval(moving), false);

  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch', ${lit([homeGroup])});
    $('tabs').scrollLeft = 0;`);
  const [leftX, stripY] = await centre(page, tab(3));
  const edgeX = await page.eval("$('tabs').getBoundingClientRect().right - 4");
  await mouse('mousePressed', leftX, stripY);
  await mouse('mouseMoved', edgeX, stripY);
  await page.until("$('tabs').scrollLeft > 180", 'holding the tab at the edge scrolls the strip');
  const overscrolledOrder = await page.eval(ids);
  assert.ok(overscrolledOrder.startsWith('3,4,1,'));
  await mouse('mouseReleased', edgeX, stripY);
  assert.equal(await page.eval(moving), false, 'reduced motion settles the drop immediately');
  assert.notEqual(await page.eval(ids), overscrolledOrder);
  assert.equal(await page.eval(ids), await page.eval(saved));

  const beforeSwipe = await page.eval(ids);
  await page.eval("$('tabs').scrollLeft = 0");
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await swipe(page, [edgeX - 65, stripY], [-25, 0], 6);
  await page.until("$('tabs').scrollLeft > 30", 'a finger scrolls the tab strip');
  assert.equal(await page.eval(ids), beforeSwipe);
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });

  await page.eval("$('tabs').scrollLeft = 0");
  const [listX, listY] = await centre(page, tab(4));
  await mouse('mousePressed', listX, listY);
  await mouse('mouseMoved', listX + 30, listY);
  await page.until(moving, 'the drag starts before a list update');
  await page.eval(`setTerminalStatus(${lit(rows.filter(({ id }) => id !== 4))}, false, 'epoch', ${lit([homeGroup])});`);
  assert.equal(await page.eval(moving), false);
  assert.equal(await page.eval(`document.querySelector(${lit(tab(4))}) === null`), true);
  await mouse('mouseReleased', listX + 30, listY);
  assert.deepEqual(page.errors, []);
});

test('the host group sidebar resizes with aligned tabs and remembers its width', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const sidebar = '#group-sidebar';
  const divider = '#group-sidebar-divider';
  const release = { id: 'custom:release', name: 'Release verification checklist', kind: 'custom', color: 'teal' };
  const jobs = { id: 'custom:jobs', name: 'Scheduled automation jobs', kind: 'custom', color: 'violet' };
  const rows = [release, jobs].map((group, index) => ({
    id: index + 1, attached: true, here: true, group: group.id, title: `Shell ${index + 1}`, bell: index === 0,
  }));
  rows.push(...Array.from({ length: 10 }, (_, index) => ({
    id: index + 3, attached: false, group: jobs.id, title: `Job ${index + 1}`,
  })));
  const minPaneWidth = 640;
  const mount = (width, saved = null) => loadShell({ width, height: 800, shell: { saved, minWidth: minPaneWidth },
    rows, groups: [release, jobs] });
  const geometry = `(() => {
    const bar = document.querySelector('${sidebar}').getBoundingClientRect();
    const tab = document.querySelector('#tabs .tab').getBoundingClientRect();
    return { width: bar.width, edge: bar.right, tab: tab.left, pane: $('pane-area').getBoundingClientRect().width };
  })()`;
  const aligned = async (width) => {
    await page.until(`(({ width, edge, tab }) => width === ${width} && edge === tab)(${geometry})`, `sidebar and tab aligned at ${width}px`);
    const bounds = await page.eval(geometry);
    assert.equal(bounds.width, width);
    assert.equal(bounds.tab, bounds.edge);
    assert.ok(bounds.pane >= minPaneWidth, JSON.stringify(bounds));
  };
  const pointer = (type, [x, y], clickCount = 1) => page.send('Input.dispatchMouseEvent', { type, x, y,
    button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount });
  const savedState = () => page.eval("bridge.findLast(({ cmd }) => cmd === 'save').state");
  const saves = () => page.eval("bridge.filter(({ cmd }) => cmd === 'save').length");

  await mount(1280);
  await aligned(240);
  await page.eval(`window.sidebarFrames = [];
    const divider = document.querySelector('${divider}');
    divider.addEventListener('pointerdown', ({ pointerId }) => { window.sidebarPointer = pointerId; });
    new ResizeObserver(() => {
      if (divider.hasPointerCapture(window.sidebarPointer)) sidebarFrames.push(${geometry});
    }).observe(document.querySelector('${sidebar}'));`);
  assert.deepEqual(await page.eval(`(() => {
    const handle = document.querySelector('${divider}');
    return [handle.getBoundingClientRect().width, getComputedStyle(handle).cursor];
  })()`), [5, 'ew-resize']);
  const [x, y] = await centre(page, divider);
  const handleStyle = `(() => {
    const handle = document.querySelector('${divider}');
    return [getComputedStyle(handle).cursor, getComputedStyle(handle).backgroundColor, getComputedStyle(handle).boxShadow];
  })()`;
  await hover(page, [x, y]);
  await page.until(`document.querySelector('${divider}').matches(':hover')`, 'resize pointer is over the divider');
  assert.deepEqual(await page.eval(handleStyle), ['ew-resize', 'rgba(0, 0, 0, 0)', 'none']);
  await pointer('mousePressed', [x, y]);
  assert.deepEqual(await page.eval(handleStyle), ['ew-resize', 'rgba(0, 0, 0, 0)', 'none']);
  const beforeDrag = await saves();
  for (const [delta, width] of [[160, 400], [-150, 180], [400, 480]]) {
    await pointer('mouseMoved', [x + delta, y]);
    await page.until(`sidebarFrames.some((frame) => frame.width === ${width})`, `captured drag frame at ${width}px`);
    const frame = await page.eval('sidebarFrames.at(-1)');
    assert.equal(frame.width, width);
    assert.equal(frame.tab, frame.edge);
    const groups = await page.eval(`Array.from(document.querySelectorAll('.group-sidebar-header'), (header) => {
      const name = header.querySelector('.list-name > .name');
      const count = header.querySelector('.terminal-group-count');
      const alert = header.querySelector('.terminal-group-alerts');
      const style = getComputedStyle(name);
      return { nameWidth: name.getBoundingClientRect().width, fontSize: parseFloat(style.fontSize),
        ellipsizes: name.scrollWidth > name.clientWidth && style.textOverflow === 'ellipsis',
        count: count.textContent, countEnd: count.getBoundingClientRect().right,
        tooltip: count.title, description: count.getAttribute('aria-description'),
        alertVisible: alert.getClientRects().length > 0,
        countColor: getComputedStyle(count).color, normalColor: getComputedStyle(alert).color };
    })`);
    assert.ok(groups.every((group) => group.nameWidth >= group.fontSize * 3));
    assert.deepEqual(groups.map(({ count }) => count), ['0/1', '0/11']);
    assert.equal(groups[0].countEnd, groups[1].countEnd);
    assert.equal(groups[0].alertVisible, false);
    if (width === 480) assert.ok(groups.every(({ ellipsizes }) => !ellipsizes));
    if (width === 180) {
      assert.ok(groups.every(({ ellipsizes }) => ellipsizes));
      assert.equal(groups[0].tooltip, '1 alert');
      assert.equal(groups[0].description, groups[0].tooltip);
      assert.notEqual(groups[0].countColor, groups[0].normalColor);
    }
  }
  assert.equal(await saves(), beforeDrag);
  await pointer('mouseReleased', [x + 400, y]);
  await aligned(480);
  await page.until("bridge.findLast(({ cmd }) => cmd === 'save').state.prefs.groupSidebarWidth === 480", 'sidebar width saved on release');
  const saved = await savedState();

  await mount(900, { ...saved, prefs: { ...saved.prefs, groupsExpanded: true } });
  await aligned(899 - minPaneWidth);
  const beforeResize = await saves();
  await page.metrics(800, 800);
  await page.until(`getComputedStyle(document.querySelector('${divider}')).display === 'none'`, 'the divider is hidden when the pane needs the space');
  await page.metrics(1280, 800);
  await aligned(480);
  assert.equal(await saves(), beforeResize);
  await page.eval("$('group-toggle').click()");
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('${divider}')).display`), 'none');
  await page.eval("$('group-toggle').click()");
  await aligned(480);

  const seam = await centre(page, divider);
  for (const clickCount of [1, 2]) {
    await pointer('mousePressed', seam, clickCount);
    await pointer('mouseReleased', seam, clickCount);
  }
  await aligned(240);
  assert.equal((await savedState()).prefs.groupSidebarWidth, null);

  const tree = { direction: 'right', ratio: .5, first: '1', second: '2' };
  const layout = { tabs: [{ id: '1', focus: '1', tree }], selected: '1', waiting: [] };
  await mount(1280, { ...saved, layout });
  await aligned(480);
  const split = '#panes > .split';
  const [paneX, paneY] = await centre(page, split + ' > .gap');
  const targetX = await page.eval(`(() => {
    const { left, width } = document.querySelector('${split}').getBoundingClientRect();
    return left + width * .65;
  })()`);
  await pointer('mousePressed', [paneX, paneY]);
  await pointer('mouseMoved', [targetX, paneY]);
  await page.until(`document.querySelector('${split} > .gap').getBoundingClientRect().left > ${paneX + 50}`, 'the pane divider moves during capture');
  await pointer('mouseReleased', [targetX, paneY]);
  await page.until("bridge.findLast(({ cmd }) => cmd === 'save')?.state.layout.tabs[0]?.tree.ratio > .64", 'the pane ratio is saved');
  assert.ok((await savedState()).layout.tabs[0].tree.ratio < .66);
  await page.eval("setTerminalStatus(null, false, 'epoch', null)");
  assert.equal(await page.eval(`document.querySelector('${divider}').getBoundingClientRect().width`), 0);
  assert.deepEqual(page.errors, []);
});

test('host pane drop zones use thirds, label the outcome and explain refused drops', { timeout: 120000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const width = 1180, height = 760;
  const rows = [1, 2, 3].map((id) => ({ id, here: true, attached: true, group: homeGroup.id, title: `Terminal ${id}` }));
  const layout = { selected: '1', waiting: [], tabs: [
    { id: '1', focus: '1', tree: { direction: 'right', ratio: .58, first: '1', second: '2' } },
    { id: '3', focus: '3', tree: '3' },
  ] };
  const zones = [
    { zone: 'left', key: 'Left', points: [[.08, .04], [.32, .96], [.17, .50]], direction: 'right', ids: [1, 2] },
    { zone: 'right', key: 'Right', points: [[.92, .04], [.68, .96], [.83, .50]], direction: 'right', ids: [2, 1] },
    { zone: 'up', key: 'Above', points: [[.35, .31], [.65, .05], [.50, .17]], direction: 'down', ids: [1, 2] },
    { zone: 'down', key: 'Below', points: [[.35, .69], [.65, .95], [.50, .83]], direction: 'down', ids: [2, 1] },
    { zone: 'center', key: 'Swap', points: [[.35, .35], [.65, .65], [.50, .50]], direction: 'right', ids: [2, 1] },
  ];
  const pane = (id) => `#panes [data-pane-id="${id}"]`;
  const heading = pane(1) + ' .pane-label .pane-number';
  const sidebar = '[data-group-terminal="1"]';
  const pointer = (type, [x, y]) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left',
    buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const begin = async (selector = heading) => pointer('mousePressed', await centre(page, selector));
  const currentSplit = () => page.eval(`(() => {
    const split = document.querySelector('#panes > .split');
    return { direction: split.classList.contains('down') ? 'down' : 'right', ratio: Number(split.firstElementChild.style.flexGrow),
      ids: [...split.querySelectorAll('[data-pane-id]')].map(el => Number(el.dataset.paneId)) };
  })()`);
  const clear = () => page.eval(`$('pane-drop-preview').hidden && !$('pane-drop-preview').matches('[data-pane-zone], [data-pane-return]') &&
    $('group-drop-note').hidden && !document.body.classList.contains('pane-drop-forbidden')`);
  const hoverPane = async (id, [fx, fy]) => {
    const at = await page.eval(`(() => {
      const box = document.querySelector(${lit(pane(id))}).getBoundingClientRect();
      return [box.left + box.width * ${fx}, box.top + box.height * ${fy}];
    })()`);
    await pointer('mouseMoved', at);
    const info = await page.eval(`(() => {
      const preview = $('pane-drop-preview');
      const original = document.querySelector(${lit(pane(id))});
      const note = $('group-drop-note');
      const box = (element) => element.getBoundingClientRect().toJSON();
      return { zone: preview.dataset.paneZone, label: preview.dataset.dropLabel ?? null,
        guides: getComputedStyle(preview, '::before').maskImage.split('linear-gradient(').length - 1,
        fade: getComputedStyle(preview).animationName, flow: getComputedStyle(preview, '::before').animationName,
        texture: getComputedStyle(preview, '::after').backgroundImage.includes('repeating-linear-gradient'),
        returnTexture: preview.hasAttribute('data-pane-return') && getComputedStyle(preview).backgroundImage.includes('repeating-linear-gradient'),
        drawnLabel: getComputedStyle(preview, '::after').content, paneGuide: getComputedStyle(original, '::before').content,
        overlay: box(preview), pane: box(original), hidden: preview.hidden, reused: window.dropOverlay === preview,
        note: note.hidden ? null : { text: note.textContent, box: box(note) },
        cursor: getComputedStyle(document.elementFromPoint(...${lit(at)})).cursor };
    })()`);
    return { at, info };
  };

  for (const mac of [false]) await t.test(mac ? 'macOS chrome' : 'Windows chrome', async () => {
    const chrome = mac ? 'macos' : 'windows';
    const lang = mac ? 'zh-Hant' : 'en';
    const dict = HOST_TEXTS[lang];
    const shot = (name, info) => saveDropShot(page, `d6-${chrome}-${name}`, width, height, info);
    const mount = async () => {
      await loadShell({ lang, width, height, scale: dropShots ? 2 : 1,
        shell: { mac, saved: { version: 1, epoch: 'epoch', layout }, inset: mac ? 72 : 0 }, rows, groups: [homeGroup] });
      await page.eval("window.dropOverlay = $('pane-drop-preview')");
    };
    const check = ({ info }, zone, key, reason) => {
      const context = `${chrome} ${zone} ${key ?? reason}`;
      const label = key ? dict['terminal.paneDrop' + key] : null;
      assert.equal(info.zone, zone, context);
      assert.equal(info.label, label, context);
      assert.equal(info.drawnLabel, label ? JSON.stringify(label) : 'none', context);
      assert.equal(info.hidden, false, context);
      assert.equal(info.reused, true, context);
      assert.equal(info.guides, 4, context);
      assert.deepEqual([info.fade, info.flow, info.texture], ['pane-drop-in', 'pane-prism-drift', !!label], context);
      assert.equal(info.paneGuide, 'none', context);
      assert.deepEqual(info.overlay, info.pane, context);
      assert.equal(info.cursor, reason ? 'not-allowed' : 'pointer', context);
      assert.equal(info.note?.text ?? null, reason ? dict['terminal.paneDrop' + reason] : null, context);
      if (info.note) {
        const { left, top, right, bottom } = info.note.box;
        assert.ok(left >= 0 && top >= 0 && right <= width && bottom <= height, context);
      }
    };

    for (const { zone, key, points, direction, ids } of zones) {
      await mount();
      await begin();
      let drop;
      for (const point of points) {
        drop = await hoverPane(2, point);
        check(drop, zone, key);
      }
      await shot(zone === 'center' ? 'swap' : key.toLowerCase(), drop.info);
      await pointer('mouseReleased', drop.at);
      assert.equal(await clear(), true);
      assert.deepEqual(await currentSplit(), { direction, ids, ratio: zone === 'center' ? .58 : .5 });
    }

    await mount();
    const original = await currentSplit();
    await begin();
    check(await hoverPane(2, [.16, .50]), 'left', 'Left');
    const self = await hoverPane(1, [.50, .50]);
    assert.deepEqual([self.info.guides, self.info.note, self.info.label, self.info.hidden, self.info.cursor, self.info.returnTexture],
      [0, null, null, false, 'pointer', true]);
    assert.deepEqual(self.info.overlay, self.info.pane);
    await shot('self', self.info);
    await pointer('mouseReleased', self.at);
    assert.equal(await clear(), true);
    assert.deepEqual(await currentSplit(), original);

    await begin();
    await pointer('mouseMoved', await centre(page, '[data-tab-id="3"]'));
    await page.until(`!!document.querySelector(${lit(pane(3))})`, 'other tab preview');
    const across = await hoverPane(3, [.50, .50]);
    check(across, 'center', null, 'AcrossTabs');
    await shot('across-tabs-refused', across.info);
    await pointer('mouseReleased', across.at);
    assert.equal(await clear(), true);
    assert.deepEqual(await currentSplit(), original);

    await begin(sidebar);
    for (const { zone, key, points } of zones.slice(0, -1)) check(await hoverPane(2, points.at(-1)), zone, key);
    const rowCenter = await hoverPane(2, [.50, .50]);
    check(rowCenter, 'center', null, 'Sidebar');
    await shot('sidebar-refused', rowCenter.info);
    await pointer('mouseReleased', rowCenter.at);
    assert.equal(await clear(), true);
    assert.deepEqual(await currentSplit(), original);
    assert.deepEqual(page.errors, []);
  });
});

test('the host uses grouped shortcuts and keeps the split layout when zooming a pane', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const groups = [{ id: 'custom:work', name: 'Work', kind: 'custom', color: 'teal' },
    { id: 'custom:empty', name: 'Empty', kind: 'custom' }];
  const rows = Array.from({ length: 18 }, (_, i) => ({ id: i + 1, here: true, group: groups[0].id,
    ...(i === 0 ? { program: 'codex', custom_name: 'Build' } : {}),
    ...(i === 1 ? { program: 'claude-code' } : {}) }));
  const tree = { direction: 'right', ratio: .5, first: '1', second: '2' };
  const layout = { tabs: [{ id: '1', focus: '1', tree }, { id: '3', focus: '3', tree: '3' }], selected: '1', waiting: [] };
  const saved = { version: 1, epoch: 'epoch', prefs: { groupsExpanded: true }, layout };
  const keys = (code, modifiers) => page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', ${lit({
    code, ...modifiers, bubbles: true, cancelable: true,
  })}));`);
  const rendered = () => page.eval("[...document.querySelectorAll('#panes [data-pane-id]')].map(el => Number(el.dataset.paneId))");
  const focusedId = () => page.eval("Number(document.querySelector('#panes .pane.focused')?.dataset.paneId)");
  const visibleIconAtBottomEdge = async () => {
    const clip = await page.eval(`(() => {
      const list = $('group-sidebar-scroll');
      const bottom = list.getBoundingClientRect().bottom;
      for (const icon of list.querySelectorAll('.sidebar-app-icon > svg')) {
        const { left, top, width, height } = icon.getBoundingClientRect();
        const y = Math.floor(top + height / 2);
        if (y > bottom - 75 && y < bottom - 3) return { x: Math.floor(left + width * .15), y, width: 1, height: 1, scale: 1 };
      }
    })()`);
    assert.ok(clip, 'a visible terminal icon intersects the bottom scroll hint');
    assert.equal(await screenshotPixel(page, clip), 'rgb(33, 39, 46)', 'the scroll hint leaves the terminal icon visible');
  };

  for (const isMac of [false, true]) {
    await loadShell({ width: 1060, height: 480, shell: { mac: isMac, saved, minWidth: 640 }, rows, groups });
    const scrollEdge = "$('group-sidebar-scroll').parentElement";
    const depth = () => page.eval(`(() => {
      const edge = getComputedStyle(${scrollEdge}, '::after');
      return [edge.height, edge.pointerEvents, edge.opacity];
    })()`);
    await page.until(`${scrollEdge}.hasAttribute('data-below')`, 'bottom edge of the expanded list');
    assert.deepEqual(await depth(), ['80px', 'none', '1']);
    await visibleIconAtBottomEdge();
    assert.equal(await page.eval("$('group-sidebar-list').querySelectorAll('section').length"), 2);
    const zoom = isMac ? { metaKey: true, shiftKey: true } : { altKey: true, shiftKey: true };
    const direct = isMac ? { altKey: true, metaKey: true } : { altKey: true };
    await keys('ArrowRight', direct);
    assert.equal(await focusedId(), 2);
    await keys('ArrowRight', isMac ? { ctrlKey: true, metaKey: true } : { altKey: true, shiftKey: true });
    assert.equal(await page.eval("bridge.findLast(m => m.cmd === 'save').state.layout.tabs[0].tree.ratio"), .55);
    await keys(isMac ? 'Enter' : 'KeyZ', zoom);
    assert.deepEqual(await rendered(), [2]);
    assert.deepEqual(await page.eval(`(() => {
      document.querySelector('.pane.focused [data-pane-action=zoom_pane]').click();
      const view = $('panes').firstElementChild;
      return [view.getAnimations().length, ...Array.from(view.children, (child) =>
        child.getAnimations().map((animation) => animation.effect.getKeyframes()[0].opacity))];
    })()`), [0, ['0'], ['0'], []], 'restore fades the returning pane and divider without clipping the pane being read');
    assert.deepEqual(await rendered(), [1, 2]);
    const zoomButton = '.pane.focused [data-pane-action=zoom_pane]';
    assert.equal(await page.eval(`(() => {
      document.querySelector(${lit(zoomButton)}).click();
      return $('panes').firstElementChild.getAnimations().some(animation =>
        animation.effect.getKeyframes().some(frame => frame.clipPath));
    })()`), true);
    assert.deepEqual(await rendered(), [2]);
    assert.equal(await page.eval(`document.querySelector(${lit(zoomButton)}).ariaLabel`), 'Restore split layout');
    const dock = '#terminal-zoom-dock';
    const [gripX, gripY] = await centre(page, dock + ' .terminal-zoom-grip');
    const dockOffset = () => page.eval(`document.querySelector(${lit(dock)}).offsetLeft`);
    const beforeDrag = await dockOffset();
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', x: gripX, y: gripY, clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: gripX - 50, y: gripY - 30 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', x: gripX - 50, y: gripY - 30, clickCount: 1 });
    assert.equal(await dockOffset(), beforeDrag - 50);
    await click(page, await centre(page, dock + ' .terminal-zoom-peek'));
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#tab-preview:popover-open [data-group-terminal]')]
      .map((button) => Number(button.dataset.groupTerminal))`), [1]);
    await click(page, await centre(page, '#tab-preview [data-group-terminal="1"]'));
    assert.deepEqual(await rendered(), [1, 2]);
    assert.equal(await focusedId(), 1);
    assert.equal(await page.eval(`document.querySelector(${lit(dock)}).hidden`), true);
    const shown = () => page.until(`!$('panes').firstElementChild.getAnimations({ subtree: true }).some(animation =>
      animation.effect.target.matches('.pane, .gap') && animation.effect.getKeyframes().some(frame => 'opacity' in frame))`,
    'restored panes are in view');
    await shown();
    await click(page, await centre(page, zoomButton));
    await click(page, await centre(page, dock + ' [aria-label="Restore split layout"]'));
    assert.deepEqual(await rendered(), [1, 2]);
    await shown();
    await click(page, await centre(page, zoomButton));
    await click(page, await centre(page, '#group-sidebar [data-group-terminal="2"]'));
    assert.deepEqual(await rendered(), [1, 2]);
    assert.equal(await focusedId(), 2);
    await shown();
    await click(page, await centre(page, zoomButton));
    await keys('Digit2', isMac ? { metaKey: true } : { ctrlKey: true, shiftKey: true });
    assert.deepEqual(await rendered(), [3]);
    assert.deepEqual(await page.eval(`(() => {
      document.querySelector('#tabs [data-tab-id="1"]').click();
      const surface = getComputedStyle($('pane-area'), '::before');
      const guide = getComputedStyle(document.querySelector('#panes .gap'), '::after');
      return [surface.animationName, surface.backgroundImage === guide.backgroundImage, surface.pointerEvents];
    })()`), ['pane-switch-light', true, 'none']);
    assert.deepEqual(await rendered(), [1, 2]);
    await keys('Digit2', isMac ? { metaKey: true } : { ctrlKey: true, shiftKey: true });
    await keys('KeyB', isMac ? { metaKey: true } : { ctrlKey: true, shiftKey: true });
    await page.until(`$('group-sidebar').offsetWidth === ${COMPACT_RAIL}`, 'collapsed sidebar at rest');
    assert.equal(await page.eval("$('group-sidebar-list').querySelectorAll('section').length"), 1);
    assert.equal(await page.eval("document.querySelectorAll('#group-sidebar .sidebar-app-icon > :is(img, .sidebar-app-mark)').length"), 2);
    assert.equal(await page.eval(`(() => {
      const chip = document.querySelector('#group-sidebar .group-sidebar-chip');
      const tab = document.querySelector('#tabs .tab-icons');
      const width = (parent, selector) => parent.querySelector(selector).getBoundingClientRect().width;
      const art = ':is(img, .sidebar-app-mark)';
      return width(chip, '.sidebar-app-icon > ' + art) === width(tab, '.tab-icon-tile > ' + art) &&
        width(chip, '.sidebar-badge') === width(tab, '.sidebar-badge') &&
        chip.getBoundingClientRect().width > width(chip, '.sidebar-app-icon > ' + art);
    })()`), true, 'the compact rail matches the tab artwork and badge with a larger hit target');
    await page.until(`${scrollEdge}.hasAttribute('data-below')`, 'bottom edge of the compact list');
    assert.deepEqual(await depth(), ['80px', 'none', '1']);
    const footer = await page.eval("document.querySelector('.group-sidebar-footer').getBoundingClientRect().top");
    await page.eval("$('group-sidebar-scroll').scrollTop = $('group-sidebar-scroll').scrollHeight");
    await page.until(`!${scrollEdge}.hasAttribute('data-below') && ${scrollEdge}.hasAttribute('data-above')`, 'end of the compact list');
    assert.equal(await page.eval("document.querySelector('.group-sidebar-footer').getBoundingClientRect().top"), footer);
    assert.equal(await page.eval("getComputedStyle($('group-sidebar-scroll')).scrollbarWidth"), 'none');
    await page.eval("$('group-sidebar-scroll').scrollTop = 0");
    await page.until(`${scrollEdge}.hasAttribute('data-below') && !${scrollEdge}.hasAttribute('data-above')`, 'return to the top of the compact list');
    await visibleIconAtBottomEdge();
    await keys('Equal', isMac ? { metaKey: true } : { ctrlKey: true });
    assert.equal(await page.eval("bridge.findLast(m => m.cmd === 'save').state.prefs.size"), 13);
    assert.deepEqual(page.errors, []);
  }
});

test('the terminal view has a gray frame and only joins the left corner to the first tab', async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const rows = [1, 2, 3, 4].map((id) => ({ id, here: true, attached: true }));
  for (const mac of [false, true]) {
    await loadShell({ width: 1120, height: 620, scale: mac ? 1 : 1.5, shell: { mac, inset: mac ? 76 : 0, minWidth: 640 },
      rows, groups: [homeGroup], epoch: 'frame' });
    await page.until("$('tab-rail').matches('.sidebar-aligned:not([data-before])')", 'first tab aligns to the view edge');
    for (const id of [1, 2]) {
      const frame = await page.eval(`(() => {
        const tab = $('tabs').querySelector('[data-tab-id="${id}"]');
        tab.click();
        const area = $('pane-area');
        const bounds = area.getBoundingClientRect(), style = getComputedStyle(area);
        const title = document.querySelector('.hbar');
        const pane = document.querySelector('#panes .pane').getBoundingClientRect();
        const gray = getComputedStyle(title).backgroundColor;
        const sample = (x, y) => ({ x: Math.floor(x), y: Math.floor(y), width: 1, height: 1, scale: 1 });
        const tabBounds = tab.getBoundingClientRect();
        const x = (tabBounds.left + tabBounds.right) / 2;
        return { gray, dark: style.backgroundColor, clip: sample(bounds.left + 1, bounds.top + 1),
          seam: [-1, 0, 1].map(offset => sample(x, tabBounds.bottom + offset)),
          right: sample(bounds.right, bounds.top + bounds.height / 2),
          bottom: sample(bounds.left + bounds.width / 2, bounds.bottom),
          radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius],
          overlap: tabBounds.bottom - bounds.top,
          sidebarGray: getComputedStyle($('group-sidebar')).backgroundColor === gray,
          headerLine: getComputedStyle(title, '::after').borderBottomWidth,
          footerLine: getComputedStyle(document.querySelector('.group-sidebar-footer')).borderTopWidth,
          frameWidth: [innerWidth - bounds.right, innerHeight - bounds.bottom],
          cardInsets: [pane.left - bounds.left, bounds.right - pane.right,
            pane.top - title.getBoundingClientRect().bottom, bounds.bottom - pane.bottom],
          tabFill: getComputedStyle(tab).backgroundColor, viewShadow: getComputedStyle(area, '::after').boxShadow };
      })()`);
      assert.deepEqual(frame.frameWidth, [1, 1]);
      const [left, right, top, bottom] = frame.cardInsets;
      // The view keeps the same visible inset around its cards on every side.
      assert.ok([right, top, bottom].every((inset) => Math.abs(inset - left) < .03), frame.cardInsets.join(', '));
      assert.ok(frame.sidebarGray);
      assert.equal(frame.overlap, 1);
      assert.equal(frame.tabFill, frame.dark);
      assert.notEqual(frame.viewShadow, 'none');
      assert.deepEqual([frame.headerLine, frame.footerLine], ['0px', '0px']);
      assert.equal(parseFloat(frame.radii[0]) === 0, id === 1);
      assert.ok(frame.radii.slice(1).every((radius) => parseFloat(radius) > 0));
      assert.equal(await screenshotPixel(page, frame.clip), id === 1 ? frame.dark : frame.gray);
      assert.equal(await screenshotPixel(page, frame.right), frame.gray);
      assert.equal(await screenshotPixel(page, frame.bottom), frame.gray);
      const fill = frame.dark.match(/\d+/g).map(Number);
      for (const clip of frame.seam) {
        const pixel = (await screenshotPixel(page, clip)).match(/\d+/g).map(Number);
        assert.ok(pixel.every((channel, index) => Math.abs(channel - fill[index]) <= 2),
          `tab ${id} joins the view at ${JSON.stringify(clip)} (${pixel})`);
      }
    }
    const appearance = () => page.eval(`(() => {
      const tabs = [...$('tabs').children];
      return tabs.map(tab => {
        const style = getComputedStyle(tab);
        const divider = getComputedStyle(tab, '::before');
        return [style.backgroundColor, style.borderTopColor, divider.content, divider.width, divider.opacity,
          getComputedStyle(tab, '::after').content, tab.getBoundingClientRect().width];
      });
    })()`);
    const rest = await appearance();
    const transparent = 'rgba(0, 0, 0, 0)';
    assert.deepEqual(rest[0].slice(0, 3), [transparent, transparent, 'none']);
    assert.deepEqual(rest[2].slice(0, 3), [transparent, transparent, 'none']);
    assert.deepEqual(rest[3].slice(0, 5), [transparent, transparent, '""', '1px', '1']);
    const [x, y] = await hover(page, '#tabs [data-tab-id="3"]');
    const hovered = await appearance();
    assert.notEqual(hovered[2][0], transparent);
    assert.notEqual(hovered[2][0], rest[1][0]);
    assert.equal(hovered[2][1], transparent);
    assert.equal(hovered[2][5], '""');
    assert.equal(hovered[2][6], rest[2][6]);
    assert.equal(hovered[3][4], '0');
    const [firstX, firstY] = await hover(page, '#tabs [data-tab-id="1"]');
    const seam = await page.eval(`(() => {
      const tab = $('tabs').firstElementChild;
      const area = $('pane-area');
      const bounds = area.getBoundingClientRect();
      const clip = { x: Math.floor(bounds.left + 1), y: Math.floor(bounds.top + 1), width: 1, height: 1, scale: 1 };
      return { radius: getComputedStyle(area).borderTopLeftRadius, overlap: tab.getBoundingClientRect().bottom - bounds.top,
        active: tab.getAttribute('aria-selected'), color: getComputedStyle(area).backgroundColor, clip };
    })()`);
    assert.deepEqual([seam.radius, seam.overlap, seam.active], ['0px', 1, 'false']);
    const corner = (await screenshotPixel(page, seam.clip)).match(/\d+/g).map(Number);
    const viewColor = seam.color.match(/\d+/g).map(Number);
    assert.ok(corner.every((channel, index) => Math.abs(channel - viewColor[index]) <= 2),
      'the first hovered tab joins the view without a notch');
    await hover(page, [4, 4]);
    assert.equal(await page.eval("getComputedStyle($('pane-area')).borderTopLeftRadius"), '10px');
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    assert.deepEqual(await page.eval(`(() => {
      const fill = getComputedStyle($('pane-area')).backgroundColor;
      return [1, 3, 2, 1].map(id => {
        const tab = $('tabs').querySelector('[data-tab-id="' + id + '"]');
        tab.click();
        const corner = getComputedStyle(tab, '::after');
        return [getComputedStyle(tab).backgroundColor === fill, corner.content, corner.opacity, corner.animationName];
      });
    })()`), Array.from({ length: 4 }, () => [true, '""', '1', 'none']));
    await page.eval("$('group-toggle').click(); $('tabs').querySelector('[data-tab-id=\"1\"]').click()");
    await page.until("$('group-sidebar').classList.contains('sidebar-compact') && " +
      "getComputedStyle($('pane-area')).borderTopLeftRadius === '10px'", 'compact sidebar keeps a rounded view beside the first tab');
  }
});

test('Native Shell tab layout', { timeout: 90000 }, async (t) => {
  const { page, loadSettings, tabsSettled, mouseClick, key, openLink, connected, rows, status, bindTerminal } = await hostWindow(t);
  await t.test('rapid tab clicks and inactive tab actions survive status updates', async () => {
    await loadSettings('en', 800, 500);
    const rows = [1, 2].map((id) => ({ id, here: true, attached: true }));
    const update = () => page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch')`);
    await update();
    const links = await page.eval("bridge.filter((m) => m.cmd === 'connect').map(({ id }) => id)");
    for (const [i, link] of links.entries()) await bindTerminal(link, i + 1);
    await tabsSettled();
    const tab = (id) => '#tabs [data-tab-id="' + id + '"]';
    const selectedTab = () => page.eval("document.querySelector('#tabs .tab[aria-selected=true]').dataset.tabId");
    const measurements = () => page.eval("Array.from($('tabs').children, (tab) => [tab.offsetWidth, tab.querySelectorAll('button').length])");
    const initial = await measurements();
    assert.ok(initial.every(([width, actions]) => width >= 128 && actions === 1));
    const points = [null, await centre(page, tab(1) + ' .tab-title'), await centre(page, tab(2) + ' .tab-title')];
    for (const id of [2, 1, 2, 1, 2, 1, 2, 1]) {
      const [x, y] = points[id];
      const mouse = { x, y, button: 'left', clickCount: 1 };
      await page.send('Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed' });
      await update();
      await page.send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased' });
      assert.equal(await selectedTab(), String(id));
      assert.equal(await page.eval("document.querySelector('#panes .pane.focused').dataset.paneId"), String(id));
      assert.deepEqual(await measurements(), initial);
    }
    await mouseClick(tab(2) + ' .tab-title');
    await mouseClick(tab(1) + ' .tab-close');
    assert.equal(await selectedTab(), '1');
    assert.match(await page.eval("$('detail').textContent"), /end 1 terminal/);
    await key('Escape');
  });

  await t.test('a pane left alone after a split fills the window again', async () => {
    await loadSettings('en', 800, 500);
    const openPane = async (id, how) => {
      await page.eval(how);
      const link = await openLink();
      await connected(link);
      await page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify({ t: 'bound', id }))})`);
    };
    const status = (...ids) => page.eval(`setTerminalStatus(${lit(ids.map((id) => ({ id, here: true, attached: true, since: 1, name: 'x' })))}, false, ${lit('epoch')})`);
    const cardLayout = () => page.eval(`(() => {
      const root = $('panes');
      const style = getComputedStyle(root);
      const available = root.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const seam = root.querySelector('.split > .gap')?.getBoundingClientRect().width ?? 0;
      const cards = [...root.querySelectorAll('.pane')];
      return { widths: cards.map((pane) => pane.getBoundingClientRect().width), seam,
        available: available - seam,
        inset: parseFloat(style.paddingLeft), radius: parseFloat(getComputedStyle(cards[0]).borderRadius),
        focused: cards.filter((pane) => getComputedStyle(pane).getPropertyValue('--pane-glow').trim() !== 'transparent').length,
        borders: [...new Set(cards.map((pane) => getComputedStyle(pane).borderTopColor))].length };
    })()`);
    await status();
    await openPane(1, `document.getElementById(${lit('add')}).click()`);
    await status(1);
    await openPane(2, `document.dispatchEvent(new KeyboardEvent(${lit('keydown')}, { bubbles: true, code: ${lit('KeyD')}, altKey: true, shiftKey: true }))`);
    await status(1, 2);
    const split = await cardLayout();
    assert.ok(split.widths.every((width) => Math.abs(width - split.available / 2) < .1));
    assert.ok(Math.abs(split.seam - split.inset) < .05);
    assert.ok(Math.abs(split.inset - 8 * 2 / 3) < .05);
    assert.equal(split.focused, 1);
    assert.equal(split.borders, 1);
    assert.ok(split.inset > 0 && split.radius > 0);
    await status(1);
    const single = await cardLayout();
    assert.ok(Math.abs(single.widths[0] - single.available) < .05);
    // A pane alone has nothing to tell apart from: no focus glow.
    assert.deepEqual([single.inset, single.radius, single.focused], [split.inset, split.radius, 0]);
  });

  await t.test('the crowded title bar fits and centres its tabs and controls', async () => {
    await loadSettings('en', 640, 480);
    const rows = Array.from({ length: 12 }, (_, i) => ({
      id: i + 1, here: true, attached: true, since: 1, name: 'x', title: 'Program ' + (i + 1),
      program: ['codex', 'claude-code'][i],
    }));
    const layout = { selected: '1', waiting: [], tabs: [
      { id: '1', focus: '2', tree: { direction: 'right', ratio: .5, first: '1', second: '2' } },
      ...rows.slice(2).map(({ id }) => String(id)).map((id) => ({ id, focus: id, tree: id })),
    ] };
    await page.eval(`initShell({ saved: ${lit({ version: 1, epoch: 'epoch', layout })} })`);
    const status = () => page.eval(`setTerminalStatus(${lit(rows)}, false, 'epoch')`);
    const overflow = '#tab-picker > button';
    const entries = '#tab-picker [role=menuitem]';
    await status();
    await page.until(`document.querySelector(${lit(overflow)}).getBoundingClientRect().height > 0`, 'visible tab overflow');
    await tabsSettled();
    assert.equal(await page.eval("document.querySelector('.tab[aria-selected=true]').offsetHeight - document.querySelector('.tab[aria-selected=false]').offsetHeight"), 1);
    assert.deepEqual(await page.eval(`(() => {
      const bar = document.querySelector('.hbar');
      const box = bar.getBoundingClientRect();
      const tab = bar.querySelector('.tab[aria-selected="true"]').getBoundingClientRect();
      const top = tab.top - box.top, bottom = box.bottom - tab.bottom;
      const centre = (rect) => rect.top + rect.height / 2;
      // The gear stands with the window's buttons. Everything else shares the tabs' middle.
      const off = (selector, line) => [...bar.querySelectorAll(selector)].filter((item) =>
        Math.abs(centre(item.getBoundingClientRect()) - centre(line)) > .5).map((item) => item.id || item.tagName);
      const offCentre = [...off('#gear, .window-buttons button', box), ...off('#brand, #brand svg, #tab-picker > button, #add', tab)];
      const inTab = [...bar.querySelectorAll('.tab-title, .tab button')].map((item) => item.getBoundingClientRect());
      const closeInsetMatches = [...bar.querySelectorAll('.tab')].every((item) => {
        const bounds = item.getBoundingClientRect();
        const icon = item.querySelector('.tab-close svg').getBoundingClientRect();
        return Math.abs((icon.top - bounds.top) - (bounds.right - icon.right)) <= .5;
      });
      const add = $('add');
      const addIcon = add.querySelector('svg').getBoundingClientRect();
      const addBounds = add.getBoundingClientRect();
      const closePath = bar.querySelector('.tab-close path');
      const closeSmaller = closePath.getBoundingClientRect().width < bar.querySelector('#add path').getBoundingClientRect().width
        && getComputedStyle(closePath).vectorEffect === 'non-scaling-stroke';
      const controls = [...bar.querySelectorAll('#add svg, .tab-close svg, .window-buttons svg')];
      const allSymbols = controls.every(icon => {
        const css = getComputedStyle(icon);
        return css.color === getComputedStyle(controls[0]).color && css.strokeWidth === '1px' && css.width === '12px';
      });
      const newTabAligned = [...bar.querySelectorAll('.tab-close svg')].every(icon =>
        Math.abs(centre(icon.getBoundingClientRect()) - centre(addIcon)) <= .5);
      const divider = getComputedStyle(add, '::before');
      return {
        // The current tab stands on the strip's bottom line, its title and buttons centred in it.
        onBottomLine: bottom === 0 && top > 0,
        titleCentred: inTab.every((rect) => Math.abs(centre(rect) - centre(tab)) <= 1),
        closeInsetMatches,
        // The strip leaves room for the current tab's feet on both sides, so nothing clips them.
        feetInside: ['paddingLeft', 'paddingRight'].every((side) => parseFloat(getComputedStyle(bar.querySelector('#tabs'))[side]) >= parseFloat(getComputedStyle(bar).getPropertyValue('--r-box'))),
        newTabAligned, allSymbols, closeSmaller, squareAdd: addBounds.width === addBounds.height,
        titleOffset: getComputedStyle(bar.querySelector('.tab-title')).translate,
        divider: [divider.width, divider.height, add.getBoundingClientRect().left - $('tab-rail').getBoundingClientRect().right],
        offCentre,
      };
    })()`), { onBottomLine: true, titleCentred: true, closeInsetMatches: true, feetInside: true, newTabAligned: true,
      allSymbols: true, closeSmaller: true, squareAdd: true, titleOffset: '0px 1px', divider: ['1px', '16px', 0], offCentre: [] });
    await page.until("$('tab-rail').matches('[data-after]:not([data-before])')", 'a right edge hint at the start of the tabs');
    assert.equal(await page.eval("getComputedStyle($('tab-rail'), '::after').pointerEvents"), 'none');
    assert.match(await page.eval("getComputedStyle($('tab-rail'), '::after').backgroundImage"), /linear-gradient/);
    assert.equal(await page.eval(`(() => {
      const rail = $('tab-rail');
      const tab = rail.querySelector('[aria-selected=true]');
      const feet = getComputedStyle(tab, '::after');
      return feet.bottom === '-1px' && (feet.backgroundImage.match(/radial-gradient/g) ?? []).length === 2 &&
        ['::before', '::after'].every((side) => {
          const fade = getComputedStyle(rail, side);
          return parseFloat(fade.height) === tab.offsetHeight && fade.bottom === '0px';
        });
    })()`), true);
    const [x, y] = await centre(page, '#tabs');
    const scroll = (deltaY) => page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
    const checkTrailingDivider = async () => {
      const point = await page.eval(`(() => {
        const rail = $('tab-rail').getBoundingClientRect();
        const tab = $('tabs').querySelector('[data-trailing-tab]').getBoundingClientRect();
        return { x: Math.min(tab.right, rail.right) - 2, y: tab.top + tab.height / 2 };
      })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      assert.equal(await page.eval("getComputedStyle($('add'), '::before').opacity"), '0');
      const [awayX, awayY] = await hover(page, '#gear');
      const trailingSelected = await page.eval(`$('tabs').querySelector('[data-trailing-tab]').ariaSelected === 'true'`);
      assert.equal(await page.eval("getComputedStyle($('add'), '::before').opacity"), trailingSelected ? '0' : '1');
    };
    await checkTrailingDivider();
    await scroll(4000);
    await page.until("$('tab-rail').matches('[data-before]:not([data-after])')", 'a left edge hint at the end of the tabs');
    await checkTrailingDivider();
    await status();
    assert.equal(await page.eval("$('tab-rail').matches('[data-before]:not([data-after])')"), true);
    await scroll(-4000);
    await page.until("$('tab-rail').matches('[data-after]:not([data-before])')", 'the wheel returns the tabs to their start');
    await mouseClick(overflow);
    await status();
    assert.equal(await page.eval(`document.querySelectorAll(${lit(entries)}).length`), layout.tabs.length);
    assert.deepEqual(await page.eval(`(() => {
      const entry = document.querySelector(${lit(entries)});
      const tab = document.querySelector('#tabs .tab');
      const single = tab.nextElementSibling;
      return [entry.querySelector('.tab-title').textContent,
        entry.querySelectorAll('.tab-icons :is(img, .sidebar-app-mark)').length,
        !entry.querySelector('.terminal-actions, .terminal-row-content'),
        entry.querySelector('.tab-display').isEqualNode(tab.querySelector('.tab-display')),
        entry.nextElementSibling.querySelectorAll('.tab-icon-tile').length,
        tab.offsetWidth > single.offsetWidth];
    })()`), ['#1 · #2', 2, true, true, 1, true]);
    assert.equal(await page.eval(`(() => {
      const [front, back] = document.querySelector(${lit(entries)}).querySelector('.tab-icons').children;
      const a = front.getBoundingClientRect();
      const b = back.getBoundingClientRect();
      return [front, back].every((el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return Math.abs(rect.width - rect.height) < .05 && parseFloat(style.borderRadius) > 0 &&
          style.borderTopWidth === '1px' && style.borderTopStyle === 'solid' &&
          style.borderTopColor === getComputedStyle($('tabs').querySelector('.tab-icon-tile')).borderTopColor &&
          style.transform === 'none';
      }) && Math.abs(a.top - b.top) < .05 && a.left < b.left && b.left < a.right
        && getComputedStyle(front.querySelector('.sidebar-badge')).display !== 'none'
        && getComputedStyle(back.querySelector('.sidebar-badge')).display === 'none';
    })()`), true);
    await mouseClick(entries + ':nth-child(2)');
    assert.equal(await page.eval('document.querySelector(".tab[aria-selected=true] .tab-title").textContent'), '#3');
    await mouseClick(overflow);
    await mouseClick(entries + ':nth-child(7)');
    await tabsSettled();
    await page.eval(`setTerminalStatus(${lit(rows.slice(4))}, false, 'epoch')`);
    assert.equal(await page.eval(`(() => {
      const strip = $('tabs').getBoundingClientRect();
      const current = $('tabs').querySelector('[aria-selected=true]').getBoundingClientRect();
      return current.left >= strip.left - 1 && current.right <= strip.right + 1;
    })()`), true);
    await mouseClick(overflow);
    await mouseClick(entries + ':last-child');
    await page.until("$('tabs').lastElementChild.matches('[aria-selected=true][data-trailing-tab]')", 'last tab selected and visible');
    assert.equal(await page.eval("getComputedStyle($('add'), '::before').opacity"), '0');
  });

  assert.deepEqual(page.errors, []);
});
