import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wheel, keyboardOf, pickLang, touchDrag } from '../browser-input.mjs';
import { WEB_TEXTS } from '../e2e/harness.mjs';
import { capture, controlsOf, emulateTitleBar, insets, launch, settle, present } from './harness.mjs';

for (const phone of [false, true]) {
  const mode = phone ? 'phone' : 'wide';

  async function activity(t) {
    const { page, loadControllerWindows } = await launch(t);
    const press = controlsOf(page, phone);
    await page.metrics(phone ? 390 : 1280, 844, phone, 1);
    await loadControllerWindows({ portrait: phone });
    await page.eval(`(async () => {
      const { socket } = await import('/js/core/net.js');
      window.requests = [];
      socket.isOpen = () => true;
      socket.sendNow = m => { if (m.query) requests.push(m); };
      const { state, setView } = await import('/js/frames/app/state.js');
      const { onAudit } = await import('/js/tools/ai/record.js');
      window.answer = (result, index = requests.length - 1) => onAudit({ device: 'first', probe: requests[index].probe, page: { total: 2, clients: ['Editor'], tools: ['read'], calls: [
        { at: 1000, session: 'one', client: 'Editor', tool: 'read', args: result, result }
      ] } });
      const interval = window.setInterval;
      window.setInterval = (fn, ms, ...args) => {
        if (ms === 15000) { window.refreshRecord = fn; return; }
        return interval(fn, ms, ...args);
      };
      state.devices[0].tools = ['audit_read'];
      setView('detail', 'first');
      document.querySelector('.audit .heading-toggle').scrollIntoView({ block: 'center' });
    })()`);
    await press('.audit .heading-toggle');
    const filter = async () => {
      await page.eval("document.querySelector('.audit').scrollIntoView({ block: 'end' })");
      await press('.audit-filter input');
    };
    return { page, filter, press };
  }

  test('a missing activity reply can be retried across a fold and reconnect on ' + mode, async t => {
    const { page, filter, press } = await activity(t);
    await filter();
    await page.eval('for (let i = 0; i < 4; i++) refreshRecord()');
    const fold = '.audit .heading-toggle';
    await press(fold);
    await page.eval(`import('/js/frames/app/state.js').then(({ state, render }) => {
      for (const online of [false, true]) {
        state.devices[0].online = online;
        render();
      }
      document.querySelector('.audit').scrollIntoView({ block: 'center' });
    })`);
    await press(fold);
    await page.eval('for (let i = 0; i < 4; i++) refreshRecord()');
    assert.ok(await page.eval('requests.length > 1 && requests.at(-1).query.failed'), 'poll retries current filter');
    const retry = '.audit .audit-retry button';
    await page.eval("document.querySelector('.audit').scrollIntoView({ block: 'end' })");
    await capture(page, 'audit-retry-' + mode);
    const count = await page.eval('requests.length');
    await press(retry);
    assert.equal(await page.eval('requests.length'), count + 1);
    await page.eval("answer('ok', 0); answer('late', requests.length - 2)");
    assert.ok(!await page.eval(present('.audit-line')));
    await page.eval("answer('failed')");
    assert.equal(await page.eval("document.querySelector('.audit-line .col-args')?.innerText"), 'failed');
    await capture(page, 'audit-recovered-' + mode);
  });

  test('outstanding activity pages respect Failures only on ' + mode, async t => {
    const { page, filter, press } = await activity(t);
    await filter();
    await page.eval("window.checkedFilter = document.querySelector('.audit-filter input'); answer('ok'); answer('failed')");
    const result = () => page.eval("document.querySelector('.audit-line .col-args')?.textContent");
    assert.equal(await result(), 'failed');
    assert.ok(await page.eval('checkedFilter.checked && checkedFilter.isConnected'));
    await capture(page, 'filtered-' + mode);
    await page.eval('refreshRecord()');
    await filter();
    await page.eval("answer('failed')");
    assert.equal(await result(), undefined);
    await page.eval("answer('ok')");
    assert.equal(await result(), 'ok');
    await page.eval("document.querySelector('.audit').scrollIntoView({ block: 'end' })");
    await press('.audit-body > button');
    await page.eval('refreshRecord()');
    assert.deepEqual(await page.eval('requests.map(({ query: q }) => [!!q.failed, q.offset])'),
      [[false, 0], [true, 0], [true, 0], [false, 0], [false, 1]]);
  });

  test('filter keyboard stays in Connection details on ' + mode, async t => {
    const { page, loadTerminalTool } = await launch(t);
    const press = controlsOf(page, phone);
    await page.metrics(phone ? 390 : 1280, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    const trigger = phone ? '.workspace-heading .computer-filter' : '#group-sidebar .computer-filter';
    await page.eval(`(async () => {
      (await import('/js/ui/focus.js')).installFocusRule();
      const { pageComputers } = await import('/js/session/computers.js');
      const { state, setDevices } = await import('/js/frames/app/state.js');
      setDevices(state.devices.map(d => ['first', 'second'].includes(d.id) ? { ...d, name: 'Studio' } : d));
      window.link = pageComputers.link('second');
      link.readStatus = () => link.status;
      link.setStatus({ state: 'ready', rtt: 12, bars: 4 });
      window.trigger = document.querySelector('${trigger}');
    })()`);
    const { key } = keyboardOf(page);
    await press(trigger);
    const names = await page.eval(`(() => {
      const studios = [...document.querySelectorAll('.menu:popover-open .menu-choice')]
        .filter(row => row.querySelector('.menu-item-label').textContent === 'Studio');
      window.choice = studios[1].querySelector('.menu-item');
      window.signal = studios[1].querySelector('.lat');
      trigger.focus();
      return studios.length;
    })()`);
    assert.equal(names, 2);
    const stops = await page.eval("document.querySelectorAll('.menu:popover-open :is(button, [tabindex])').length");
    for (let i = 0; i < stops && !await page.eval('signal === document.activeElement'); i++) await key('Tab');
    assert.ok(await page.eval('signal === document.activeElement'));
    const bounds = async () => {
      await settle(page);
      return page.eval(`[...document.querySelectorAll('.menu:popover-open .menu-choice .menu-item')]
        .filter(el => el !== choice).map(el => el.getBoundingClientRect().toJSON())`);
    };
    const siblings = await bounds();
    assert.ok(siblings.length);
    await page.eval("link.setStatus({ state: 'blocked', reason: 'permissions' })");
    assert.deepEqual(await bounds(), siblings);
    assert.ok(await page.eval('choice === document.activeElement'), 'a removed signal returns focus to its choice');
    await capture(page, 'refusal-bounds-' + mode);
    await page.eval("link.setStatus({ state: 'ready', rtt: 12, bars: 4 }); signal = choice.parentElement.querySelector('.lat')");
    await key('Tab');
    assert.ok(await page.eval('signal === document.activeElement'));
    await key('Enter');
    await page.until(present('.connection-panel'), 'connection panel');
    await key('Tab');
    assert.ok(await page.eval("document.activeElement.matches('.connection-details-head button')"));
    await key('Tab');
    assert.ok(await page.eval("document.activeElement.matches('.connection-methods input:enabled')"));
    await capture(page, 'tabbed-' + mode);
    await key('Escape');
    assert.ok(await page.eval("signal === document.activeElement && !!signal.closest('.menu:popover-open')"));
    await key('Enter');
    await page.until(present('.connection-panel'), 'reopened panel');
    await key('Tab');
    await page.eval("link.setStatus({ state: 'ready', stale: true, rtt: 12 })");
    await settle(page);
    assert.ok(await page.eval("choice === document.activeElement && !document.querySelector('.connection-panel')"));
    await page.eval("link.setStatus({ state: 'ready', rtt: 12, bars: 4 })");
    await key('Tab');
    await key('Enter');
    await page.until(present('.connection-panel'), 'panel before disconnect');
    await page.eval("link.setStatus({ state: 'idle' })");
    await settle(page);
    assert.ok(await page.eval("choice === document.activeElement && !document.querySelector('.connection-panel')"));
    await capture(page, 'ended-' + mode);
    await key('Enter');
    await page.until("document.activeElement.matches('.menu:popover-open .menu-choice [aria-checked=true]')", 'second computer selected');
    await page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices }) =>
      setDevices(state.devices.map(d => d.id === 'second' ? { ...d, name: 'Renamed' } : d)))`);
    assert.equal(await page.eval("document.querySelector('.menu:popover-open .menu-choice [aria-checked=true] .menu-item-label').textContent"), 'Renamed');
    await key('Escape');
    assert.ok(await page.eval('trigger === document.activeElement'));
  });

  test('scrolled Settings keeps Restore defaults in place on ' + mode, async t => {
    const { page, loadTerminalTool } = await launch(t);
    const press = controlsOf(page, phone);
    for (const overlay of [true, false]) {
      const clear = await emulateTitleBar(page, { overlay });
      await page.metrics(phone ? (overlay ? 560 : 390) : 1280, 844, phone, 1);
      await loadTerminalTool('en', { portrait: phone });
      if (overlay) await insets(page, { right: 138, height: 40 });
      await press('.app-bar-settings');
      await page.until(present('.page #restore'), 'settings');
      const bounds = () => page.eval(`(() => {
        const b = document.querySelector('#restore'), r = b.getBoundingClientRect();
        return [document.scrollingElement.scrollTop, b.closest('.page').scrollTop, r.top, r.bottom, r.right];
      })()`);
      await settle(page);
      for (let i = 0; i < 6 && (await bounds())[3] > 820; i++) {
        if (phone) await touchDrag(page, [190, 735], [190, 132]);
        else await wheel(page, [640, 655], 455);
        await settle(page);
      }
      const before = await bounds();
      assert.ok(before[0] + before[1] > 0 && before[2] > 0 && before[3] <= 844, JSON.stringify(before));
      await pickLang(page, 'zh-Hans', press);
      await page.until(`document.querySelector('#restore').innerText === '${WEB_TEXTS['zh-Hans']['terminal.restore']}'`, 'relabeled');
      await settle(page);
      assert.deepEqual(await bounds(), before);
      await capture(page, 'settings-scroll-' + mode + '-' + overlay);
      await clear();
    }
  });
}
