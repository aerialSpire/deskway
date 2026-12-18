import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, keyboardOf } from '../browser-input.mjs';
import { hover, lit, WEB_TEXTS, tap } from '../e2e/harness.mjs';
import { fileModes, openAllComputers, openFolder, workspaceModes, visible, capture, settle, clickSteady, launch } from './harness.mjs';

test('pane controls align with the label and the corner', { timeout: 180000 }, t => workspaceModes(t, async ({ page, phone, mode }) => {
  if (phone) return;
  await page.until(visible('.pane.focused .pane-title'), 'pane title');
  const offsets = await page.eval(`(() => {
    const label = document.querySelector('.pane.focused .pane-label');
    const middle = el => { const box = el.getBoundingClientRect(); return box.top + box.height / 2; };
    const close = label.querySelector('[data-pane-action=close_pane]').getBoundingClientRect();
    const box = label.getBoundingClientRect();
    const inset = parseFloat(getComputedStyle(label).paddingLeft);
    return [close.top - box.top - inset, box.right - close.right - inset, box.bottom - close.bottom - inset,
      ...[...label.querySelectorAll('[data-pane-action]')].filter(b => b.offsetWidth)
        .map(b => middle(b) - middle(label.querySelector('.pane-title')))];
  })()`);
  assert.ok(offsets.every(n => Math.abs(n) < .5), mode + ' pane offsets ' + offsets);
  await capture(page, 'pane-' + mode);
}));

test('End terminal opens a confirmation that can be cancelled', { timeout: 180000 }, t => workspaceModes(t, async ({ page, phone, mode, press, lang }) => {
  if (!phone) await hover(page, '#group-sidebar .group-sidebar-row');
  await press(phone ? '.terminal-portrait-row .dropdown > button' : '#group-sidebar .group-sidebar-row .terminal-actions button');
  const end = `[...document.querySelectorAll('.menu:not([hidden]) .menu-item')].find(el => el.textContent.includes(${lit(WEB_TEXTS[lang]['terminal.end_terminal'])}))`;
  await page.eval(end + ".scrollIntoView({ block: 'nearest' })");
  await clickSteady(page, end, phone ? tap : click);
  await page.until(visible('#confirm[open]'), 'confirmation');
  await settle(page);
  await capture(page, 'end-' + mode);
  await keyboardOf(page).key('Enter');
  assert.ok(await page.eval("document.querySelector('#confirm').open"), 'Enter on the background leaves the question open');
  await press('#confirm-cancel');
  await page.until("!document.querySelector('#confirm[open]')", 'cancelled');
}));

test('headings sit closer to their lists than groups and computers do', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    await page.metrics(phone ? 390 : 1280, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    const check = async (where, ...levels) => {
      await settle(page);
      const gaps = await page.eval(`(() => {
        const gap = (a, b) => {
          const first = a.getBoundingClientRect(), second = b.getBoundingClientRect();
          return first.top === second.top ? second.left - first.right : second.top - first.bottom;
        };
        return ${JSON.stringify(levels)}.map(selector => [...document.querySelectorAll(selector)]
          .filter(el => el.offsetHeight && el.previousElementSibling?.offsetHeight)
          .map(el => gap(el.previousElementSibling, el)));
      })()`);
      const diagnostic = where + ' ' + JSON.stringify(gaps);
      assert.ok(gaps.every((values, i) => values.length && Math.min(...values) >= (i ? Math.max(...gaps[i - 1]) : 0)), diagnostic);
      assert.ok(Math.min(...gaps.at(-1)) > 0, diagnostic);
    };
    const open = tool => page.eval(`import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: '${tool}' }))`);
    await open('terminal');
    const fold = phone ? '.terminal-portrait-disclosure' : '.group-sidebar-toggle';
    await page.until(visible(fold), 'populated groups');
    const terminal = () => phone
      ? check('portrait', '.terminal-portrait-group + .fold-body', '.terminal-portrait-computer .computer-members > section + section', '.terminal-portrait-computer + section')
      : check('sidebar', '.group-sidebar-header + .group-sidebar-body', '#group-sidebar-list > .computer-body + .side-row', '#group-sidebar-list .computer-members > section + section');
    if (phone) {
      const [top, heading] = await page.eval(`(() => {
        const first = document.querySelector('.terminal-portrait-computer');
        const group = first.querySelector('.computer-members > section');
        const rect = el => el.getBoundingClientRect();
        return [rect(first).top - rect(first.parentElement).top,
          rect(group.querySelector('.fold-body')).top - rect(group.querySelector('.terminal-portrait-group bdi')).bottom];
      })()`);
      assert.ok(top >= heading, "space above the first computer");
    }
    await terminal();
    await clickSteady(page, `document.querySelector('${fold}')`, phone ? tap : click);
    await page.until(`document.querySelector('${fold}').ariaExpanded === 'false'`, 'folded group');
    await terminal();
    await capture(page, phone ? 'fold-phone' : 'fold-wide');
    await open('files');
    await page.until(visible('.drive-row .entry-open'), 'drives');
    await check('drives', '.drives .drive-row + .drive-row', '.drives .computer-row + .computer-body', '.drives > section + section');
    await page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices }) => {
      const displays = Array.from({ length: 5 }, (_, x) => ({ id: String(x), w: 800, h: 600, x, y: 0 }));
      setDevices(state.devices.map(d => d.id === 'first' ? { ...d, displays } : d));
    })`);
    await open('desktop');
    await check('wall', '.screen-wall .computer-row + .computer-body', '.screens .card + .card', '.screen-wall > section + section');
    await capture(page, phone ? 'wall-phone' : 'wall-wide');
    await page.eval("import('/js/frames/workspace/open.js').then(m => m.openSettings())");
    await page.until(visible('#restore'), 'settings');
    await check('settings', '#shortcuts h3 + .list', '#shortcuts > section + section', '.settings-sections > :last-child');
  }
});

test('sidebar motion lays out the active tool once at the end', { timeout: 180000 }, t =>
  workspaceModes(t, async ({ page, mode, phone, press }) => {
    if (phone) return;
    await page.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: mode.split('-').at(-1) },
      { name: 'prefers-reduced-motion', value: 'no-preference' },
    ] });
    const open = (tool, computer) => page.eval(`import('/js/frames/workspace/page.js').then(m =>
      m.openWorkspace(${lit({ type: computer ? 'open' : 'tool', tool, computer })}))`);
    async function check(name, ...selectors) {
      for (const selector of selectors) await page.until(visible(selector), selector);
      await settle(page);
      for (const direction of ['fold', 'unfold']) {
        await page.eval(`(() => {
          const side = document.querySelector('#group-sidebar');
          const targets = ${lit(selectors)}.map(s => document.querySelector(s));
          const widths = () => [side, ...targets].map(el => el.getBoundingClientRect().width);
          // The cards stay where they are on screen until the motion ends, in both directions.
          const places = () => targets.map(el => el.getBoundingClientRect().right);
          window.framesSeen = [widths()];
          window.placesSeen = [places()];
          window.finishedFold = false;
          document.querySelector('#group-toggle').addEventListener('click', () => {
            requestAnimationFrame(function measure() {
              framesSeen.push(widths());
              if (side.getAnimations().length) placesSeen.push(places());
              if (side.getAnimations().length) requestAnimationFrame(measure);
              else finishedFold = true;
            });
          }, { once: true });
        })()`);
        await press('#group-toggle');
        await page.until('finishedFold', 'sidebar at rest');
        const frames = await page.eval('framesSeen'), last = frames.at(-1);
        const detail = [mode, name, direction, lit(frames)].join(' ');
        assert.ok(new Set(frames.map(([w]) => w)).size > 2, detail);
        for (const row of frames.slice(0, -1)) assert.deepEqual(row.slice(1), frames[0].slice(1), detail);
        const places = await page.eval('placesSeen');
        for (const row of places) assert.deepEqual(row, places[0], 'cards keep their place: ' + detail + ' ' + lit(places));
        for (let i = 1; i < last.length; i++) {
          const change = name === 'layer' && i === 2 ? 0 : frames[0][0] - last[0];
          assert.ok(Math.abs(last[i] - frames[0][i] - change) < .5, detail);
        }
        await capture(page, [name, direction, mode].join('-'));
      }
    }
    await open('terminal');
    await check('terminal', '.pane.focused', '.pane.focused .xterm');
    await openFolder(page, true);
    await check('layer', '.pane.focused', '.workspace-layer .files-list');
    await press('.workspace-layer .layer-bar button:last-child');
    await open('desktop', 'first');
    await check('desktop', '.session .stage', '.desktop-surface');
    await open('files');
    await check('drives', '.drives-table');
    await openFolder(page);
    await check('folder', '.view-card .files-list');
  }));

test('computer columns line up across tools and with row menus', { timeout: 180000 }, t =>
  workspaceModes(t, async ({ page, mode, phone, press }) => {
    const lines = new Map();
    const compare = (key, values) => {
      if (!lines.has(key)) lines.set(key, values);
      const expected = lines.get(key);
      assert.ok(values.every((n, i) => Math.abs(n - expected[i]) <= .5), mode + ' ' + key + ' ' + values + ' vs ' + expected);
    };
    const point = async selector => {
      await page.until(visible(selector), selector);
      await page.eval(`document.querySelector('${selector}').scrollIntoView({ block: 'nearest' })`);
      await hover(page, selector);
      await settle(page);
    };
    const columns = selector => page.eval(`(() => {
      const el = document.querySelector('${selector}');
      const box = s => el.querySelector(s).getBoundingClientRect();
      return [box('.side-icon').x, box('.side-name').x, box('.side-state').right];
    })()`);
    const menu = async (selector, action = '.dropdown > button') => {
      await point(selector);
      const x = await page.eval(`(() => {
        const button = document.querySelector('${selector} ${action}');
        const r = button.getBoundingClientRect(), x = r.x + r.width / 2;
        return button.contains(document.elementFromPoint(x, r.y + r.height / 2)) ? x : -1;
      })()`);
      assert.ok(x > 0, selector + ' menu');
      if (selector.startsWith('.side-row')) {
        const state = await page.eval(`document.querySelector('${selector} .side-state').getBoundingClientRect().left`);
        assert.ok(x < state, mode + ' computer menu precedes its state');
      } else compare('actions', [x]);
    };
    for (const [tool, root] of [['terminal', '.terminal-portrait-computer'], ['desktop', '.screen-wall'],
      ['files', '.drives']]) {
      await page.eval(`import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: '${tool}' }))`);
      const row = '.side-row[data-computer=first]';
      if (!phone) {
        await menu(row);
        compare('sidebar', await columns(row));
        if (tool === 'terminal') {
          await menu('#group-sidebar .group-sidebar-row');
          await menu('#group-sidebar .group-sidebar-heading:has(.dropdown:not([hidden]))');
        }
      } else if (tool === 'terminal') {
        await menu('.terminal-portrait-row');
        await menu('.terminal-portrait-group', '.terminal-portrait-disclosure');
      }
      for (const folded of phone ? [false] : [false, true]) {
        if (folded) {
          await press('#group-toggle');
          await point(row);
          compare('rail', await columns(row));
        }
        if (phone || tool !== 'terminal') {
          const title = root + ' .computer-row';
          await point(title);
          compare('headings ' + folded, await columns(title));
        }
        await capture(page, ['columns', tool, folded, mode].join('-'));
      }
      if (!phone) await press('#group-toggle');
    }
  }));

for (const [tool, list] of [['terminal', '.terminal-portrait-computer'], ['files', '.drives > section'],
  ['desktop', '.screen-wall > section']]) {
  test(tool + ' filter toggles several computers without closing', { timeout: 180000 }, t =>
    workspaceModes(t, async ({ page, mode, phone, press, lang }) => {
      // Only Terminal offers Search. Measure it in this same window before switching tools.
      const geometry = selector => page.eval(`(() => {
        const button = document.querySelector(${lit(selector)});
        const box = el => {
          const { width, height, y } = el.getBoundingClientRect();
          return [width, height, y + height / 2];
        };
        return [box(button), box(button.querySelector('svg'))];
      })()`);
      const search = '.workspace-heading .heading-end [aria-label="' + WEB_TEXTS[lang]['terminal.search'] + '"]';
      const openTool = name => page.eval(`import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: ${lit(name)} }))`);
      if (phone) {
        await openTool('terminal');
        await page.until(visible(search), 'portrait search');
        await settle(page);
      }
      const reference = phone && await geometry(search);
      if (!phone || tool !== 'terminal') await openTool(tool);
      const trigger = phone ? '.workspace-heading .computer-filter' : '#group-sidebar .computer-filter';
      const menu = '.menu:popover-open';
      const all = menu + ' > [data-filter-choice][role=menuitemcheckbox]';
      const choice = n => menu + ' > :nth-child(' + n + ' of .menu-choice) > [role=menuitemcheckbox]';
      const selectors = [...(phone ? [] : ['.side-row[data-computer]']), ...(phone || tool !== 'terminal' ? [list] : [])];
      const names = async () => page.eval(`${lit(selectors)}.map(s => [...document.querySelectorAll(s)]
        .map(row => row.querySelector('.side-name').textContent))`);
      await page.until(visible(selectors[0] + ' .side-name'), 'computers');
      const [initial] = await names();
      assert.ok(initial.length >= (phone ? 4 : 3));
      const openAll = () => openAllComputers(page, phone, WEB_TEXTS[lang]['terminal.computerFilter']);
      async function checkClosed(filtered) {
        await settle(page);
        assert.deepEqual(await geometry(trigger), reference, mode);
        assert.equal(await page.eval(`(() => {
          const button = document.querySelector('${trigger}');
          const icon = getComputedStyle(button.querySelector('svg')).color;
          const accent = getComputedStyle(button.querySelector('.tool-badge')).backgroundColor;
          return icon === accent;
        })()`), filtered, mode);
      }
      if (phone) await checkClosed(false);
      await openAll();
      async function check(expected) {
        const complete = expected.length === initial.length;
        await settle(page);
        assert.deepEqual(await names(), selectors.map(() => expected), mode);
        assert.deepEqual(await page.eval(`[...document.querySelectorAll('${menu} .menu-choice')].map(row => {
          const button = row.querySelector('[role=menuitemcheckbox]');
          return [button.ariaChecked, !!button.querySelector('.menu-item-icon svg'), !!row.querySelector('.menu-hint > *')];
        })`), initial.map(name => [String(!complete && expected.includes(name)), true, true]));
        assert.equal(await page.eval(`document.querySelector('${all}').ariaChecked`), String(complete));
        assert.equal(await page.eval(`document.querySelector('${trigger}').hasAttribute('data-filtered')`), !complete);
        if (phone) {
          assert.deepEqual(await geometry(trigger), reference, mode);
          assert.deepEqual(await page.eval(`(() => {
            const button = document.querySelector('${trigger}');
            const badge = button.querySelector('.tool-badge');
            const row = button.closest('.heading-row').getBoundingClientRect();
            const rect = button.getBoundingClientRect();
            return [Math.abs(rect.y + rect.height / 2 - row.y - row.height / 2) <= .5,
              [...button.childNodes].every(node => node === badge || node.nodeName === 'svg'),
              badge.getClientRects().length ? badge.textContent : ''];
          })()`), [true, true, complete ? '' : String(expected.length)], mode);
          return;
        }
        const [count, offset, inset] = await page.eval(`(() => {
          const button = document.querySelector('${trigger}');
          const y = el => { const r = el.getBoundingClientRect(); return r.y + r.height / 2; };
          const row = button.closest('.filter-row');
          return [row.querySelector('.filter-count').textContent, Math.abs(y(row) - y(button)),
            row.getBoundingClientRect().right - button.getBoundingClientRect().right];
        })()`);
        assert.equal(count, complete ? '' : expected.length === 1 ? expected[0] : expected.length + '/' + initial.length);
        assert.ok(offset <= .5, mode + ' centred');
        assert.ok(Math.abs(inset) <= .5, mode + ' right aligned');
      }
      await check(initial);
      await press(choice(1));
      await check([initial[0]]);
      await press(choice(3));
      await check([initial[0], initial[2]]);
      if (phone) {
        await press(choice(2));
        await check(initial.slice(0, 3));
        await press(trigger);
        await checkClosed(true);
        await press(trigger);
        await press(choice(2));
      }
      await capture(page, 'filter-' + tool + '-' + mode);
      await press(choice(1));
      await check([initial[2]]);
      await press(all);
      await check(initial);
      await press(trigger);
      if (!phone && tool === 'terminal') await page.until(visible('.pane.focused .xterm'), 'terminal restored');
      if (!phone) {
        await press('#group-toggle');
        await page.until(visible('#group-sidebar.sidebar-compact .computer-filter'), 'compact filter');
        await openAll();
        await press(trigger);
        await press('#group-toggle');
      }
    }, { languages: ['en', 'zh-Hans', 'zh-Hant'] }));
}

test('computer groups and tool action rows share their geometry', { timeout: 600000 }, t =>
  fileModes(t, async ({ page, phone, mode, layer }) => {
    await page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices }) =>
      setDevices(state.devices.map(d => d.id === 'first' ? { ...d, ai: { state: 'on', sessions: [{ name: 'Assistant', since: 1 }] } } : d)))`);
    const open = async (tool, computer) => {
      await page.eval(`import('/js/frames/workspace/page.js').then(m => m.openWorkspace(${lit({ type: computer ? 'open' : 'tool', tool, computer })}))`);
      await settle(page);
    };
    // Find actions by their surface and role, including buttons supplied by
    // other factories. Text actions share height, icons also share their box.
    const actions = async (name, selector, minimum = 1) => {
      const lines = await page.eval(`[...document.querySelectorAll('${selector}')].filter(el => el.offsetWidth).map(line => {
        const rect = el => el.getBoundingClientRect();
        const mid = el => rect(el).top + rect(el).height / 2;
        const controls = [...line.querySelectorAll('button, [role=button]')].filter(el =>
          el.offsetWidth && !el.closest('.menu, [role=tablist], .tab-rail') && !el.matches('.list-row'));
        const reference = line.querySelector('.files-menu > button') ?? line;
        return controls.map(el => {
          const box = rect(el);
          const icon = [...el.querySelectorAll('svg')].find(svg => rect(svg).width);
          const breadcrumb = el.closest('.files-path');
          const anchor = breadcrumb && line.parentElement.hasAttribute('data-narrow') ? breadcrumb : reference;
          const role = el.matches('.title-back') ? 'back' : el.closest('.connection-slot, .desktop-connection') ? 'connection'
            : breadcrumb ? 'path' : icon && !el.innerText.trim() ? 'icon' : 'text';
          return [role, mid(el) - mid(anchor), box.height, box.width, icon && rect(icon).width, icon && rect(icon).height];
        });
      })`);
      const context = mode + ' ' + name + ' ' + JSON.stringify(lines);
      assert.ok(lines.length && lines.every(line => line.length >= minimum), context);
      const samples = new Map();
      for (const [role, dy, height, width, iw, ih] of lines.flat()) {
        assert.ok(height > 0 && width > 0 && Math.abs(dy) <= .5, context);
        const sizes = role === 'icon' ? [height, width, iw, ih] : [height];
        if (!samples.has(role)) samples.set(role, sizes);
        assert.ok(sizes.every((size, i) => size > 0 && Math.abs(size - samples.get(role)[i]) <= .5), context);
      }
      await capture(page, 'tools-' + name + '-' + mode);
    };
    for (const [tool, selector] of [['terminal', '.terminal-portrait-computer'], ['desktop', '.screen-wall > section'],
      ['files', '.drives > section']]) {
      await open(tool);
      if (phone) await actions(tool + '-title', '.workspace-heading .heading-end');
      if (tool === 'terminal') await actions('terminal', phone ? '.terminal-portrait-row' : '.pane.focused .terminal-actions', phone ? 1 : 2);
      for (const group of [...(phone ? [] : ['#group-sidebar-list > .side-row[data-computer]']),
        ...(phone || tool !== 'terminal' ? [selector] : [])]) {
        await page.until(visible(group), group);
        const gaps = await page.eval(`(() => {
          const rect = el => el.getBoundingClientRect();
          return [...document.querySelectorAll('${group}')].map(el => {
            const prev = el.previousElementSibling;
            const heading = el.matches('.side-row') ? el : el.querySelector('.computer-row');
            const content = heading.nextElementSibling?.querySelector(':scope > .computer-members > :first-child');
            return [rect(el).top - (prev ? rect(prev).bottom : rect(el.parentElement).top),
              content ? rect(content).top - rect(heading).bottom : null, prev?.matches('.computer-body:not([inert])')];
          });
        })()`);
        const sidebar = group.startsWith('#group-sidebar-list');
        const headingGap = sidebar ? 2 : phone && tool === 'terminal' ? 0 : 8;
        assert.ok(gaps.length >= 2 && gaps.every(([before, inside, afterChildren], i) => {
          const treeGap = i === 0 ? 4 : afterChildren ? 6 : 2;
          return Math.abs(before - (sidebar ? treeGap : 12)) <= .5 &&
            (inside === null || Math.abs(inside - headingGap) <= .5);
        }), mode + tool + group + JSON.stringify(gaps));
      }
      if (tool === 'files') {
        await page.until(visible('.drive-row .entry-open'), 'ready drive');
        assert.ok(await page.eval(`[...document.querySelectorAll('.drive-away')].every(r =>
          r.querySelector('.drive-placeholder')?.innerText && r.querySelector('.g-track:not(:has(.g-fill))') &&
          !r.querySelector('button, .entry-open') && r.offsetHeight === document.querySelector('.drive-row:not(.drive-away)').offsetHeight)`), mode);
      }
      await capture(page, 'groups-' + tool + '-' + mode);
    }
    await open('desktop', 'first');
    await page.until(visible('.desktop-surface'), 'desktop');
    await settle(page);
    await actions('desktop', '.session .toolbar', 2);
    await open('terminal');
    await page.until(visible(phone ? '.terminal-portrait-row' : '.pane.focused'), 'terminal');
    const root = await openFolder(page, layer, phone);
    await settle(page);
    if (layer) await actions('layer', root + ' .layer-bar', 2);
    await actions('files', root + ' .files-bar', 6);
  }));
