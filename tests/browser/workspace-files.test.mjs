import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, drag, wheel, keyboardOf, touchDrag } from '../browser-input.mjs';
import { centre, LANGS, lit, tap, WEB_TEXTS } from '../e2e/harness.mjs';
import { openFolder, workspaceModes, controlsOf, visible, capture, settle, clickSteady, paintedContrast, launch } from './harness.mjs';

async function chooseZoom(page, size, phone = false) {
  await clickSteady(page, `[...document.querySelectorAll('.menu:popover-open .menu-item')].find(b => b.textContent === '${size}%')`, phone ? tap : click);
  await settle(page);
}

test('file and folder marks fill their boxes', { timeout: 180000 }, t => workspaceModes(t, async ({ page, mode }) => {
  await openFolder(page);
  assert.ok(!await page.eval(visible('.app-bar .files-path, .app-bar .files-menu')));
  await page.eval('new Promise(requestAnimationFrame)');
  const marks = await page.eval(`['folder', 'file'].map(kind => {
    const icon = document.querySelector('.view-card .files-icon.' + kind);
    const svg = icon.querySelector('svg'), box = svg.getBBox(), unit = svg.getScreenCTM().a;
    return (Math.max(box.width, box.height) + parseFloat(getComputedStyle(svg).strokeWidth)) * unit / icon.offsetWidth;
  })`);
  assert.ok(marks.every(size => size >= .95 && size <= 1.01), mode + ' marks ' + marks);
  await capture(page, 'folder-' + mode);
}));

test('Files keeps toolbar positions and a working signal through manager changes and zoom in the card and layer', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) for (const layer of [false, true]) {
    await page.metrics(phone ? 360 : 980, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: 'terminal' }))");
    const press = controlsOf(page, phone);
    await page.until(visible(phone ? '.terminal-portrait-row' : '.pane.focused'), 'terminal');
    await page.eval('controllerShell.holdManager()');
    const bar = await openFolder(page, layer, phone, true) + ' .files-bar';
    const positions = async disabled => {
      await settle(page);
      const controls = await page.eval(`['Search','Upload','Refresh','File list zoom'].map(label => {
        const button = document.querySelector('${bar} [aria-label="' + label + '"]');
        const { x, y, width, height } = button.getBoundingClientRect();
        return [button.disabled, x, y, width, height];
      })`);
      assert.deepEqual(controls.map(c => c[0]), [disabled, disabled, disabled, false]);
      assert.ok(controls.every(c => c[3] > 0));
      return controls.map(c => c.slice(1));
    };
    const initial = await positions(true);
    await page.eval('controllerShell.resumeManager()');
    await page.until(visible(bar + ' [aria-label=Search]:enabled'), 'folder ready');
    const list = bar.replace('.files-bar', '.files-list');
    const mark = () => page.eval(`document.querySelector('${list} .files-icon.folder').getBoundingClientRect().height`);
    const original = await mark();
    assert.ok(original > 0);
    for (const size of [100, 75, 150]) {
      if (size !== 100) {
        await press(bar + ' .files-zoom');
        await chooseZoom(page, size, phone);
      }
      assert.deepEqual(await positions(false), initial);
      assert.equal(await page.eval(`document.querySelector('${bar} .files-zoom').textContent`), size + '%');
      assert.ok(Math.abs(await mark() - original * size / 100) < .5, list + ' folder at ' + size + '%');
      await capture(page, 'zoom-' + size + '-' + (layer ? 'layer' : 'card') + '-' + (phone ? 'phone' : 'wide'));
    }
    assert.ok(await page.eval(`(() => {
      const list = document.querySelector('${list}');
      return list.scrollWidth <= list.clientWidth && [...list.querySelectorAll('.files-meta')].every(meta =>
        meta.scrollWidth <= meta.clientWidth + 1 && meta.getBoundingClientRect().right <= list.getBoundingClientRect().right);
    })()`), list + ' fits at 150%');
    await press(`${list} .files-row .dropdown button`);
    await page.until(`!!document.querySelector('${list} .menu:not([hidden]) .menu-item')?.offsetWidth`, 'row menu');
    await settle(page);
    assert.ok(await page.eval(`(() => {
      const menu = document.querySelector('${list} .menu:not([hidden])');
      const { left, top, right, bottom } = menu.getBoundingClientRect();
      return left >= 0 && top >= 0 && right <= innerWidth + 1 && bottom <= innerHeight + 1;
    })()`), 'row actions within viewport');
    await capture(page, 'actions-' + (layer ? 'layer' : 'card') + '-' + (phone ? 'phone' : 'wide'));
    await press(`${list} .files-row .dropdown button`);
    if (phone) {
      const signal = (layer ? '.layer-bar' : '.workspace-heading') + ' .connection-status';
      await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
        window.link = pageComputers.link('first');
        link.readStatus = () => link.status;
        link.setStatus({ state: 'ready', stale: true });
      })`);
      const control = `document.querySelector('${signal}')`;
      assert.deepEqual(await page.eval(`[${control}.ariaLabel, ${control}.disabled]`), ['Latency is out of date', false]);
      await press(signal);
      await page.until("document.querySelector('.text-tip:not([hidden])')?.textContent === 'Latency is out of date'", 'last reading', 3000);
      await capture(page, layer ? 'stale-layer' : 'stale-folder');
      await page.eval("link.setStatus({ state: 'ready', rtt: 20 })");
      await press(signal);
      await page.until(visible('.connection-panel'), 'live compact signal', 3000);
    }
    await page.eval('controllerShell.holdManager()');
    assert.deepEqual(await positions(true), initial);
  }
});

for (const layer of [false, true]) test('search and Transfers in the Files ' + (layer ? 'layer' : 'card'), async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [true, false]) for (const theme of ['light', 'dark']) {
    await page.metrics(phone ? 390 : 1280, 844, phone, 1);
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await loadTerminalTool('en', { portrait: phone });
    const root = await openFolder(page, layer, phone) + ' ';
    const press = controlsOf(page, phone);
    const search = root + '.files-bar [aria-label=Search]';
    await press(search);
    await page.send('Input.insertText', { text: 'draft' });
    await page.until(visible('.transfer-list .x-name'), 'running search');
    await settle(page);
    assert.ok(!await page.eval(visible(root + '.files-foot')), 'no folder count during search');
    const toggle = '.transfer-list > button';
    const [x, y] = await centre(page, toggle);
    assert.ok(await page.eval(`document.querySelector('${toggle}').contains(document.elementFromPoint(${x}, ${y}))`), 'Transfers reachable');
    assert.ok((await paintedContrast(page, [toggle]))[0] > 80, 'Transfers legible');
    await press(toggle);
    await page.until(visible('.transfer-list.expanded'), 'Transfers expanded', 3000);
    assert.ok(await page.eval(visible(root + '.files-search')));
    await capture(page, ['transfers', layer, phone, theme].join('-'));
    await press(toggle);
    await press(root + '.files-search button');
    await page.until(visible(root + '.files-row'), 'folder after cancellation');
    await press(search);
    assert.equal(await page.eval(`document.querySelector('${root}.files-search input').value`), '');
  }
});

for (const layer of [false, true]) test('scroll to Restore default columns in the Files ' + (layer ? 'layer' : 'card'), async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    // The layer starts higher than the card. Use a shorter phone so both need to scroll.
    await page.metrics(phone ? 390 : 980, phone ? (layer ? 740 : 844) : 620, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    await page.eval("localStorage.setItem('deskway.files.columns', JSON.stringify({ shown: ['name', 'created'] }))");
    const root = await openFolder(page, layer, phone);
    const press = controlsOf(page, phone, root + ' .files-menu ');
    await press('button');
    await settle(page);
    const menu = `document.querySelector('${root} .files-menu .menu')`;
    const [x, top, bottom] = await page.eval(`(() => {
      const r = ${menu}.getBoundingClientRect();
      return [r.left + r.width / 2, r.top, Math.min(r.bottom, innerHeight)];
    })()`);
    if (phone) await touchDrag(page, [x, bottom - 40], [x, top + 40]);
    else await wheel(page, [x, (top + bottom) / 2], 1000);
    await page.until(`${menu}.scrollTop > 0 && ${menu}.scrollTop + ${menu}.clientHeight >= ${menu}.scrollHeight - 1`, 'scrolled to last action', 3000);
    assert.equal(await page.eval(`${menu}.lastElementChild.innerText`), 'Restore default columns');
    await capture(page, 'restore-' + layer + '-' + phone);
    await press('.menu-item:last-child');
    await page.until(`${menu}.hidden`, 'menu closed');
    assert.deepEqual(await page.eval("JSON.parse(localStorage.getItem('deskway.files.columns')).shown"), ['name', 'modified', 'type', 'size']);
  }
});

test('adding a column stacks the rows when the grid no longer fits', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(980, 844);
  await loadTerminalTool();
  await openFolder(page);
  const header = '.view-card .files-list .table-head';
  await page.until(visible(header), 'default columns fit');
  const created = "[...document.querySelectorAll('.view-card .files-menu .menu-item')].find(b => b.textContent === 'Created')";
  for (const stacked of [true, false]) {
    await clickSteady(page, "document.querySelector('.view-card .files-menu > button')");
    await clickSteady(page, created);
    await page.until((stacked ? '!' : '') + visible(header), stacked ? 'metadata below names' : 'table restored', 3000);
    await settle(page);
    await capture(page, 'columns-' + (stacked ? 'stacked' : 'table'));
    await clickSteady(page, "document.querySelector('.view-card .files-row .dropdown button')");
    await page.until(visible('.view-card .files-row .menu:not([hidden]) .menu-item'), 'entry actions');
    await clickSteady(page, "document.querySelector('.view-card .files-row .dropdown button')");
  }
});

test('column edges follow a viewport drag at each file zoom', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1680, 780, false, 1);
  await loadTerminalTool();
  await openFolder(page);
  for (const size of [100, 75, 150]) {
    await clickSteady(page, "document.querySelector('.view-card .files-zoom')");
    await chooseZoom(page, size);
    const edge = '.view-card .files-list .column-edge';
    const [x, y] = await centre(page, edge);
    await drag(page, [x, y], [x - 40, y]);
    await settle(page);
    const moved = x - (await centre(page, edge))[0];
    assert.ok(Math.abs(moved - 40) <= 1, size + '% moved ' + moved);
    await capture(page, 'divider-' + size);
  }
});

test('upload reports a disconnect while choosing files and allows another attempt', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    await page.metrics(phone ? 360 : 1280, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    await openFolder(page);
    await page.send('Page.setInterceptFileChooserDialog', { enabled: true });
    await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
      window.transfers = pageComputers.link('first').channel.filesClient.uploads;
      window.pick = document.querySelector('.view-card input[type=file]:not([webkitdirectory])');
      window.opened = 0;
      pick.addEventListener('click', () => opened++);
      window.choose = selected => {
        const list = new DataTransfer();
        if (selected) list.items.add(new File(['test'], 'example.txt'));
        pick.files = list.files;
        pick.dispatchEvent(new Event('change', { bubbles: true }));
      };
    })`);
    const upload = async count => {
      for (const suffix of ['', ' + .menu .menu-item']) {
        await clickSteady(page, `document.querySelector('.view-card [aria-label=Upload]${suffix}')`, phone ? tap : click);
      }
      await page.until('opened === ' + count, 'picker opens');
    };
    await upload(1);
    await page.eval('choose(false)');
    assert.ok(await page.eval("!document.querySelector('.toast')"));
    await upload(2);
    await page.eval("Object.defineProperty(transfers, 'ready', { value: false, writable: true }); transfers.update(); choose(true)");
    assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) => !transfers.jobs.length &&
      document.querySelector('.toast')?.textContent === t('files.uploadInterrupted'))`));
    await capture(page, 'upload-' + (phone ? 'phone' : 'wide'));
    await page.eval('transfers.ready = true; transfers.update()');
    await upload(3);
    await page.eval('choose(true)');
    await page.until('transfers.jobs.length === 1', 'retry queues the file');
  }
});

test('the last column opens a usable point menu at every file zoom', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1480, 780, false, 1);
  await loadTerminalTool();
  await openFolder(page);
  for (const size of [100, 75, 150]) {
    await clickSteady(page, "document.querySelector('.view-card .files-zoom')");
    await chooseZoom(page, size);
    const point = await centre(page, '.view-card .files-list .column[data-column=size]');
    await click(page, point, 'right');
    await page.until(visible('.point-menu:popover-open'), 'column choices');
    const bounds = await page.eval(`(() => {
      const { left, top, right, bottom } = document.querySelector('.point-menu:popover-open').getBoundingClientRect();
      return [left, top, right, bottom];
    })()`);
    const [left, top, right, bottom] = bounds;
    assert.ok(left >= 0 && right <= 1481 && bottom <= 781 && left <= point[0] + 1 && right >= point[0] - 1
      && Math.abs(top - point[1]) <= 1, size + '% ' + bounds);
    await capture(page, 'column-' + size);
    await clickSteady(page, "[...document.querySelectorAll('.point-menu:popover-open .menu-item')].find(b => b.textContent === 'Created')");
    assert.equal(await page.eval("!!document.querySelector('.view-card .column[data-column=created]')"), size !== 75);
  }
});

async function filesOwners(t, layer, check, languages = ['en']) {
  const { page, loadTerminalTool } = await launch(t);
  for (const lang of languages) for (const phone of [false, true]) {
    await page.metrics(phone ? 390 : 1280, 844, phone, 1);
    await loadTerminalTool(lang, { portrait: phone });
    const root = await openFolder(page, layer, phone);
    await page.eval("import('/js/ui/focus.js').then(m => m.installFocusRule())");
    await check({ page, root, phone, lang, press: controlsOf(page, phone), keyboard: keyboardOf(page) });
  }
}

for (const layer of [false, true]) {
  const owner = layer ? 'layer' : 'card';
  test('keyboard reaches all Files toolbar menus in the ' + owner, t =>
    filesOwners(t, layer, async ({ page, root, lang, phone, press, keyboard }) => {
      const { key } = keyboard;
      const upload = `[aria-label="${WEB_TEXTS[lang]['files.upload']}"]`;
      for (const selector of [upload, '.files-path .dropdown > button', '.files-zoom', '.files-menu > button']) {
        const trigger = root + ' .files-bar ' + selector;
        await press(trigger);
        await page.eval(`window.openerButton = document.querySelector(${lit(trigger)}); openerButton.focus()`);
        await page.until("openerButton.ariaExpanded === 'true'", trigger);
        await key('Tab');
        assert.ok(await page.eval("document.activeElement === openerButton.nextElementSibling.querySelector('.menu-item:enabled')"), trigger);
        await capture(page, 'files-tab-' + owner + '-' + lang + '-' + phone + '-' + selector.replace(/\W/g, ''));
        await key('Escape');
        assert.ok(await page.eval("document.activeElement === openerButton && openerButton.ariaExpanded === 'false'"), trigger);
        await key('Enter');
        assert.ok(await page.eval("openerButton.ariaExpanded === 'true'"), trigger);
        await key('Tab');
        if (selector === upload) {
          await page.eval(`window.picked = false;
            document.querySelector('${root} input[type=file]:not([webkitdirectory])').addEventListener('click', event => {
              event.preventDefault();
              window.picked = true;
            }, { once: true })`);
          await key('Enter');
          assert.ok(await page.eval('picked && openerButton.ariaExpanded === "false"'));
        } else if (selector === '.files-zoom') {
          await key('Enter');
          assert.equal(await page.eval('openerButton.textContent'), '75%');
        } else await key('Escape');
      }
    }, LANGS));

  test('replacing a running search keeps the input in the Files ' + owner, t =>
    filesOwners(t, layer, async ({ page, root, phone, press, keyboard }) => {
      const search = root + ' .files-bar [aria-label=Search]';
      await press(search);
      const { key } = keyboard;
      const jobs = "controllerShell.events.filter(([, m]) => m.t === 'job_start').map(([, m]) => m.op.query)";
      await page.send('Input.insertText', { text: 'draft' });
      await page.until(jobs + ".includes('draft')", 'first job', 3000);
      await keyboard.press('ControlLeft', true);
      await key('KeyA');
      await keyboard.press('ControlLeft', false);
      await key('Backspace');
      assert.ok(await page.eval(`document.activeElement.matches('${root} .files-search input') && !document.activeElement.value`));
      await page.until(visible(root + ' .files-row'), 'listing restored');
      await page.send('Input.insertText', { text: 'final' });
      await page.until(jobs + '.length === 2', 'replacement job', 3000);
      assert.deepEqual(await page.eval(jobs), ['draft', 'final']);
      await key('Tab');
      assert.ok(await page.eval(`document.activeElement.matches('${root} .files-search button')`));
      await capture(page, 'replacement-' + owner + '-' + phone);
      await key('Enter');
      await page.until(`document.activeElement.matches('${search}')`, 'focus returned to Search', 3000);
      assert.ok(!await page.eval(visible(root + ' .files-search')));
    }));
}
