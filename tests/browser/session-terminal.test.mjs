import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click } from '../browser-input.mjs';
import { lit, q, t as tText, WEB_TEXTS } from '../e2e/harness.mjs';
import { launch, assertTypingFocus, stageTyping, homeGroup, sessionTerminal } from './harness.mjs';

const terminalList = (rev, terminals) => ({ t: 'terminal-list', rev, more: false, groups: [homeGroup],
  terminals: terminals.map((row) => ({ group: homeGroup.id, ...row })) });

const group = { id: 'ws:fixture', kind: 'workspace', name: 'Workbench' };

const terminals = [
  { id: 1, name: 'Local workstation', custom_name: 'Build console', title: 'Building Deskway',
    since: 1, attached: true, here: true, closable: true, shell: 'zsh', group: group.id,
    status: { plugin: 'Builder', state: 'working' } },
  { id: 2, name: 'Alex’s laptop', custom_name: 'Review console', title: 'Review queued changes',
    since: 2, attached: true, here: false, closable: false, shell: 'bash', group: group.id },
];

test('a refused passive return explains the terminal holder', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const notice = "document.querySelector('.terminal-status')";
  const error = { t: 'error', why: 'open' };
  const id = 7;
  const host = (terminal) => page.eval(`fixture.hostMessage(${lit(terminalList(1, terminal ? [terminal] : []))})`);
  for (const [holder, text, takeover] of [
    [{ attached: true, here: true, name: 'This computer' }, '#7 is back in the terminal window on the computer.', true],
    [{ attached: true, name: 'Tablet' }, 'Tablet is using it', true],
    [{ attached: true, name: 'Tablet' }, 'Tablet is using it', false],
    [null, 'Could not return to the terminal.', true],
  ]) {
    await load({ attach: true, os: takeover ? 'windows' : 'linux' });
    await page.eval(`fixture.takeover(${lit(takeover)})`);
    await page.eval(`fixture.returnTo(${lit(id)})`);
    await page.until(`fixture.frames.some(({ t, id }) => t === 'open' && id === ${lit(id)})`, 'return request');
    // The control list can arrive before or after the error on the terminal channel.
    if (holder?.here) await host({ id, since: 1, ...holder });
    await page.eval(`fixture.receive(${lit(error)})`);
    if (!holder?.here) await host(holder && { id, since: 1, ...holder });
    assert.equal(await page.eval(`${notice}.hidden`), false);
    assert.equal(await page.eval(`${notice}.querySelector('.text').textContent`), text);
    assert.equal(await page.eval(`${notice}.querySelectorAll('button').length`), 0);
  }
});

test('the computer Terminal action waits for a choice only when terminals exist', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`fixture.launchFromDetail(${lit([{ id: 7, attached: false }])})`);
  await page.until("!!document.querySelector('.view-panel .view-row button')", 'chooser is open');
  assert.deepEqual(await page.eval("fixture.launchFrames.filter(({ channel }) => channel === 'terminal')"), []);
  await page.eval("document.querySelector('.view-panel .view-row button').click()");
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === 7)", 'chosen terminal opened');

  await load();
  await page.eval(`fixture.launchFromDetail(${lit([])})`);
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open' && message.new === true)", 'terminal opened directly');
  assert.equal(await page.eval("!!document.querySelector('.view-panel')"), false);
});

test('desktop handoff leaves the terminal and files on the original peer', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval('fixture.launchFromDetail([])');
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open' && message.new)", 'terminal opening');
  await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'opened', id: 1, number: 1 })});
    window.workspacePeer = fixture.launchSession.connection.pc;
    window.workspaceTerminal = fixture.launchChannels.get('terminal');
    window.workspaceFiles = fixture.launchChannels.get('file-manager');
    fixture.launchSession.showView('desktop');`);
  await page.until("fixture.launchSession.link.deskState === 'open'", 'desktop open on the peer');
  await page.eval(`fixture.launchMessage(${lit({ t: 'desk-closed', reason: 'taken', by: 'Phone' })})`);
  await page.until("fixture.launchSession.link.deskState === 'closed'", 'desk released');
  assert.equal(await page.eval(`fixture.launchSession.connection.pc === workspacePeer &&
    fixture.launchChannels.get('terminal') === workspaceTerminal &&
    fixture.launchChannels.get('file-manager') === workspaceFiles && workspaceTerminal.readyState === 'open'`), true);
});

test('the desktop session chooses a held terminal and confirms only a typing reply', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`fixture.launchFromDetail(${lit([{ id: 7, attached: true, here: true, name: 'Workstation' }])})`);
  const button = '.view-panel .view-row > button';
  await page.until(`!!document.querySelector(${lit(button)})`, 'held terminal in chooser');
  await page.eval(`document.querySelector(${lit(button)}).click()`);
  const opens = 'fixture.launchFrames.filter(({ message }) => message.t === "open")';
  await page.until(`${opens}.some(({ message }) => message.id === 7 && message.take)`, 'choice requests the terminal');
  assert.equal(await page.eval('!!document.querySelector(".dialog")'), false);
  await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'error', why: 'typing', holder: 'Workstation' })})`);
  await page.until('!!document.querySelector(".dialog")', 'typing opens the confirmation');
  assert.match(await page.eval('document.querySelector(".dialog").textContent'), /In use on Workstation/);
  assert.equal(await page.clickText('.dialog button', 'Use it here', { exact: true }), true);
  await page.until(`${opens}.some(({ message }) => message.id === 7 && message.take && message.force)`, 'confirmation sends a forced open');
});

test('the session panel browses sections and opens the selected item', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const picker = '.view-panel';
  const tab = (view) => '[data-session-target=' + view + ']';
  const row = (item) => '[data-session-item=' + item + ']';
  const click = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const attr = (selector, name) => page.eval(`document.querySelector(${lit(selector)})?.getAttribute(${lit(name)})`);
  const texts = (selector) => page.eval(`[...document.querySelectorAll(${lit(selector)})].map(el => el.textContent.trim())`);
  const count = (selector) => page.eval(`document.querySelectorAll(${lit(selector)}).length`);
  const wait = (selector) => page.until(`!!document.querySelector(${lit(selector)})`, selector);
  const current = 'fixture.launchSession.currentView';
  const ready = async (view, options) => {
    await load();
    await page.eval(`fixture.preparePanel(${lit({ view, ...options })})`);
    await page.until(`fixture.launchChannels.has('file-manager')`, 'workspace available');
    if (view === 'terminal') {
      await wait(picker + ' .list .view-row button');
      await click(picker + ' .list .view-row button');
      await page.until(`fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === 1)`, 'terminal opening');
      await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'opened', id: 1, number: 1, replay: 0 })})`);
      await page.until('fixture.launchSession.workspace.terminal.controlsReady', 'terminal attached');
    }
  };
  const browse = async (from, view) => {
    await click('[data-session-view]');
    assert.equal(await attr(tab(from), 'aria-selected'), 'true');
    await click(tab(view));
    assert.equal(await attr(tab(view), 'aria-selected'), 'true');
    assert.equal(await page.eval(current), from);
    assert.equal(await count(picker), 1);
  };
  const opened = async (view) => {
    await page.until(current + ' === ' + lit(view), view);
    assert.equal(await count(picker), 0);
    await click('[data-session-view]');
    assert.equal(await attr(tab(view), 'aria-selected'), 'true');
    await click('[data-session-view]');
  };
  const requests = (type) => page.eval(`fixture.launchFrames.filter(({ channel, message }) =>
    channel === 'file-manager' && message.t === ${lit(type)}).map(({ message }) => message)`);

  await t.test('Desktop shares display ordering, labels and current state with the screen picker', async () => {
      await ready('terminal');
      await browse('terminal', 'desktop');
      assert.deepEqual(await texts(row('display') + ' small'), ['1920×1080', '2560×1440']);
      assert.deepEqual(await texts(row('display') + ' .tag'), [tText('display.primary'), tText('display.current')]);
      assert.equal(await count(row('display') + '[aria-current=true]'), 1);
      await click(row('display') + ':last-child');
      await opened('desktop');
      await page.until("fixture.launchFrames.some(({ message }) => message.t === 'desk-open' && message.display === 'secondary')", 'desk opens on the selected display');
      await page.eval(`fixture.launchMessage({ t: 'displays', list: fixture.panelDisplays, cur: 'secondary' })`);
      await click('.toolbar button[aria-label^="Switch display"]');
      assert.deepEqual(await texts('.display-btn .display-size'), ['1920×1080', '2560×1440']);
      assert.deepEqual(await texts('.display-btn .display-name'), [tText('display.nameMain', { i: 1 }), tText('display.name', { i: 2 })]);
      assert.deepEqual(await texts('.display-btn[aria-pressed=true] .display-size'), ['2560×1440']);
      await click('.toolbar button[aria-label^="Switch display"]');
      await click('[data-session-view]');
      assert.deepEqual(await texts(row('display') + '[aria-current=true] small'), ['2560×1440']);
      await click(row('display') + ':first-child');
      await opened('desktop');
      assert.deepEqual(await page.eval(`fixture.launchFrames.filter(({ message }) => message.t === 'display')
        .map(({ message }) => message.v)`), ['primary']);
      await click('[data-session-view]');
      await page.eval("fixture.launchSession.caps.delete('workspace'); fixture.launchSession.workspace.updateControls()");
      assert.equal(await count(tab('files')), 0);
    });

    await t.test('Terminal keeps its tools and list, and a single display still gets a row', async () => {
      await ready('desktop', { twoDisplays: false });
      await browse('desktop', 'terminal');
      assert.equal(await count('.terminal-tools .stepper'), 1);
      assert.deepEqual(await texts('.terminal-tools > button'), []);
      assert.equal((await texts('.terminal-tools button')).includes(tText('terminal.compose')), false);
      assert.deepEqual(await texts('.terminal-create > button'), [tText('terminal.new'), tText('terminal.groupCreateMenu')]);
      assert.equal(await count('.session-section .view-row'), 2);
      assert.equal(await page.eval("fixture.launchChannels.has('terminal')"), false);
      await click(tab('desktop'));
      assert.equal(await attr(tab('desktop'), 'aria-selected'), 'true');
      assert.equal(await count(row('display')), 1);
      await click(tab('terminal'));
      await click('.session-section .view-row button');
      await opened('terminal');
      await page.until(`fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === 1)`, 'chosen terminal');
      await page.eval("fixture.launchTerminalMessage({ t: 'opened', id: 1, number: 1 }); fixture.launchTerminalOutput('ready')");
      await page.until('fixture.launchSession.workspace.terminal.controlsReady', 'selected terminal attached');
      await click('[data-session-view]');
      assert.equal(await count(`.session-section button[aria-label^="${tText('terminal.current')} · "]:disabled`), 1);
      assert.equal((await texts('.terminal-create > button')).at(0), tText('terminal.new'));
    });

    await t.test('takeover selects Terminal from Desktop and Files', async () => {
      for (const view of ['desktop', 'files']) {
      await ready('terminal');
      await browse('terminal', view);
      await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'detached', reason: 'taken' })})`);
      assert.equal(await attr(tab('terminal'), 'aria-selected'), 'true');
      assert.deepEqual(await texts(picker + ' .notice[role=status]'), [tText('terminal.takenHere', { id: 1 })]);
      assert.equal(await count(picker), 1);
    }
  });

  await t.test('Files opens saved folders, terminal directories, places and entered paths', async () => {
    for (const item of ['saved-folder', 'terminal-directory', 'place', 'path-dialog']) {
      const attached = item === 'terminal-directory';
      const saved = item !== 'path-dialog';
      const from = attached ? 'terminal' : 'desktop';
      await ready(from, { saved });
      await browse(from, 'files');
      assert.deepEqual(await texts('.session-section [role=status]'), [tText('common.loading')]);
      assert.equal(await count('.session-section button'), 0);
      assert.deepEqual(await requests('places'), []);
      await page.eval('fixture.openPanelFileManager()');
      await wait(row('place'));
      assert.equal(await page.eval(current), from);
      assert.deepEqual(await requests('list'), []);
      assert.equal((await requests('places')).length, 1);
      assert.equal(await count(row('saved-folder')), Number(saved));
      assert.equal(await count(row('terminal-directory')), Number(attached));
      if (saved) {
        assert.deepEqual(await texts(row('saved-folder') + ' .tag'), [tText('files.lastUsedFolder')]);
        assert.match(await attr(row('saved-folder') + ' small', 'title'), /^C:\\Users\\Fixture\\.*\\Reports 2026$/);
      }
      const places = await texts(row('place'));
      assert.deepEqual(places.slice(0, 4), ['files.home', 'files.place.desktop', 'files.place.downloads', 'files.place.documents'].map((key) => tText(key)));
      assert.match(places[4], /C:.*250\.0 GB.*500\.0 GB/);
      assert.deepEqual(await texts('.session-section > button'), [tText('files.enterPath')]);
      let displayedPath;
      if (attached) {
        await wait(row(item) + ' small[title]');
        assert.match((await texts(row(item)))[0], /#1’s current directory/);
        assert.equal(await attr(row(item) + ' small', 'title'), 'C:\\Users\\Fixture\\Projects\\deskway');
        await page.eval("fixture.panelPaths.cwd = [...fixture.panelPaths.home, btoa('After reselection')]");
        await click(tab('desktop'));
        await click(tab('files'));
        await wait(row(item) + ' small[title]');
        assert.equal(await attr(row(item) + ' small', 'title'), 'C:\\Users\\Fixture\\After reselection');
        displayedPath = await page.eval('fixture.panelPaths.cwd');
        await page.eval("fixture.panelPaths.cwd = [...fixture.panelPaths.home, btoa('After resolution')]");
      }
      const pathKey = { 'saved-folder': 'saved', 'terminal-directory': 'cwd', place: 'download', 'path-dialog': 'typed' }[item];
      if (item === 'path-dialog') {
        await click('.session-section > button');
        assert.equal(await page.eval(current), from);
        assert.equal(await count(picker), 0);
        await page.eval(`document.querySelector('.dialog input').value = ${lit('C:\\Typed')}`);
        await click('.dialog button[type=submit]');
      } else await click(row(item) + (item === 'place' ? ':nth-last-child(3)' : ''));
      await opened('files');
      await page.until('fixture.launchSession.workspace.files.listed', 'selected directory listed');
      assert.deepEqual((await requests('list')).map(({ path }) => path), [displayedPath ?? await page.eval(`fixture.panelPaths[${lit(pathKey)}]`)]);
      if (attached) assert.deepEqual((await requests('resolve-terminal-path')).map(({ id, text }) => [id, text]), [[1, '.'], [1, '.']]);
      await click('.files-path .dropdown button');
      assert.deepEqual(await texts('.files-path .menu-item'), [...places, tText('files.enterPath')]);
      if (item === 'place') {
        await click('.files-path .dropdown button');
        await browse('files', 'desktop');
        await click(row('display'));
        await opened('desktop');
        await browse('desktop', 'files');
        assert.equal(await attr(row('saved-folder') + ' small', 'title'), 'C:\\Users\\Fixture\\Downloads');
        await click(row('place'));
        await opened('files');
        const files = 'fixture.launchSession.workspace.files';
        await page.until(files + '.listed && !' + files + '.queue', 'folder requested on reentry');
        const { download, home } = await page.eval('fixture.panelPaths');
        assert.deepEqual((await requests('list')).map(({ path }) => path), [download, home]);
        assert.deepEqual(await page.eval(files + '.path'), home);
      }
    }
  });
  assert.deepEqual(page.errors, []);
});

test('terminal opening deadlines recover an existing terminal and leave timed-out new terminals in the chooser', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const terminal = 'fixture.launchSession.workspace.terminal';
  const chooser = '.view-panel';
  const notice = '.terminal-opening';
  const click = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const openings = () => page.eval("fixture.launchFrames.filter(({ message }) => message.t === 'open').map(({ message }) => message)");
  const expiry = () => page.eval('fixture.expireOpenDeadline()');
  const waitFor = (condition, description) => page.until(condition, description);
  const title = () => page.eval(`document.querySelector(${lit(notice + ' .terminal-opening-body > span')})?.textContent`);
  const message = (frame) => page.eval(`fixture.launchTerminalMessage(${lit(frame)})`);
  const attach = async (id) => {
    await message({ t: 'opened', id, number: id });
    await waitFor(terminal + '.controlsReady', 'terminal rendered');
  };
  const start = async ({ connecting = false, rows = [{ id: 7 }] } = {}) => {
    await load();
    await page.eval(`fixture.controlOpenDeadlines(); fixture.launchFromDetail(${lit(rows)}, undefined, 'terminal',
      ${lit({ terminalConnecting: connecting })})`);
    if (rows.length) {
      const item = chooser + ' .view-row button';
      await waitFor(`!!document.querySelector(${lit(item)})`, 'terminal chooser');
      await click(item);
    }
    await waitFor("fixture.launchChannels.has('terminal')", 'terminal channel');
    if (!connecting) await waitFor("fixture.launchFrames.some(({ message }) => message.t === 'open')", 'open sent');
  };

  await t.test('unanswered open retries once and ignores a late frame from the closed channel', async () => {
    await start();
    await page.eval(`window.abandonedChannel = fixture.launchChannels.get('terminal'); window.lateOpen = abandonedChannel.onmessage;`);
    assert.equal(await expiry(), true);
    assert.equal(await title(), tText('terminal.openRetrying'));
    assert.equal(await page.eval('abandonedChannel.readyState'), 'closed');
    assert.deepEqual((await openings()).map(({ id, take }) => [id, take]), [[7, true], [7, true]]);
    await page.eval(`lateOpen({ data: ${lit(lit({ t: 'opened', id: 99, number: 99 }))} })`);
    assert.equal(await page.eval(terminal + '.stream.phase'), 'opening');
    await attach(7);
    assert.equal(await expiry(), false);
  });

  await t.test('a connecting channel is replaced and two timeouts offer Retry and the chooser', async () => {
    await start({ connecting: true });
    assert.deepEqual(await openings(), []);
    await page.eval("window.abandonedChannel = fixture.launchChannels.get('terminal')");
    assert.equal(await expiry(), true);
    assert.equal(await page.eval('abandonedChannel.readyState'), 'closed');
    assert.equal(await title(), tText('terminal.openRetrying'));
    assert.equal(await expiry(), true);
    assert.equal(await title(), tText('terminal.openFailed', { id: 7 }));
    assert.equal(await page.eval(`!!document.querySelector(${lit(notice + ' .spinner')})`), false);
    const actions = notice + ' button';
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(actions)})].map(button => button.textContent)`),
      [tText('common.retry'), tText('terminal.chooseAnother')]);
    await click(actions + ':first-child');
    assert.equal(await expiry(), true);
    assert.equal(await expiry(), true);
    await click(actions + ':last-child');
    assert.equal(await expiry(), false);
    assert.deepEqual(await openings(), []);
    assert.equal(await page.eval(`!!document.querySelector(${lit(chooser + ' .view-row')})`), true);
  });

  await t.test('a chosen terminal is requested after release and on its opening retry', async () => {
    for (const releaseTimedOut of [true, false]) {
      await start();
      await attach(7);
      await page.eval(terminal + '.select(8, { chosen: true })');
      if (!releaseTimedOut) await message({ t: 'released' });
      assert.equal(await expiry(), true);
      const expected = [[7, true], [8, true]];
      if (!releaseTimedOut) expected.push([8, true]);
      assert.deepEqual((await openings()).map(({ id, take }) => [id, take]), expected);
      await attach(8);
      assert.equal(await expiry(), false);
    }
  });

  await t.test('new and group-new requests time out into the existing chooser', async () => {
    for (const group of [undefined, 'ws:build']) {
      await start({ rows: group ? [{ id: 7 }] : [] });
      if (group) {
        await attach(7);
        await page.eval(`fixture.launchSession.showView('terminal', null, false, ${lit(group)})`);
        await message({ t: 'released' });
      }
      await waitFor("fixture.launchFrames.some(({ message }) => message.new === true)", 'new open sent');
      assert.equal(await expiry(), true);
      assert.equal(await expiry(), false);
      assert.deepEqual((await openings()).filter(({ new: fresh }) => fresh).map(({ group }) => group), [group]);
      assert.equal(await page.eval('fixture.launchSession.workspace.choosingTerminal'), true);
      assert.equal(await page.eval(`!!document.querySelector(${lit(chooser)})`), true);
    }
  });

  await t.test('session recovery and leaving the view cancel an open deadline', async () => {
    await start();
    await page.eval(`fixture.launchSession.connection.state = 'recovering';
      fixture.launchSession.onState(${lit({ state: 'recovering', cause: 'network' })});`);
    assert.equal(await expiry(), false);
    assert.equal((await openings()).length, 1);
    await start();
    await page.eval(terminal + '.transportLost()');
    assert.equal(await expiry(), false);
    assert.equal((await openings()).length, 1);
    await start();
    await page.eval("fixture.launchSession.showView('desktop')");
    assert.equal(await expiry(), false);
    assert.equal((await openings()).length, 1);
  });
  assert.deepEqual(page.errors, []);
});

test('list switching shows progress immediately and rows stay in their folder sections', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const row = '.view-panel .view-row';
  const button = '[data-session-view]';
  const open = (id) => `fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === ${lit(id)})`;
  const receive = (message) => page.eval(`fixture.launchTerminalMessage(${lit(message)})`);
  const received = (id, number) => receive({ t: 'opened', id, number, replay: 0 });
  await page.eval(`fixture.launchFromDetail(${lit([{ id: 2, number: 2 }, { id: 7, number: 3 }])})`);
  await page.until(`document.querySelectorAll(${lit(row)}).length === 2`, 'initial terminal chooser');
  await page.eval(`document.querySelector(${lit(row + ' > button')}).click()`);
  await page.until(open(2), 'terminal 2 opening');
  await received(2, 2);
  await page.until('fixture.launchSession.workspace.terminal.controlsReady', 'terminal 2 rendered');

  await page.eval(`document.querySelector(${lit(button)}).click();
    document.querySelectorAll(${lit(row + ' > button')})[1].click()`);
  assert.equal(await page.eval("document.querySelector('.terminal-opening-body > span')?.textContent"), tText('terminal.openPrepare'));
  assert.equal(await page.eval(open(7)), false);
  await receive({ t: 'released' });
  await page.until(open(7), 'terminal 7 opening');
  assert.equal(await page.eval("document.querySelector('.terminal-opening-body > span')?.textContent"), tText('terminal.openNumbered', { id: 3 }));
  await received(7, 3);
  await page.until('fixture.launchSession.workspace.terminal.controlsReady', 'terminal 7 rendered');

  await page.eval("fixture.launchSession.showView('desktop')");
  await receive({ t: 'released' });
  await page.eval(`document.querySelector(${lit(button)}).click();
    document.querySelector('[data-session-target="terminal"]').click()`);
  assert.equal(await page.eval(`document.querySelector(${lit(row + ' > button')})?.getAttribute('aria-label')`),
    tText('terminal.return') + ' · ' + tText('terminal.numbered', { id: 2 }));

  const workspace = { id: 'ws:app', name: 'app', kind: 'workspace' };
  const grouped = { t: 'terminal-list', rev: 1, more: false, groups: [workspace, homeGroup],
    terminals: [
      { id: 2, since: 1, attached: false, left: 2, name: 'Phone', group: workspace.id },
      { id: 7, since: 1, attached: false, left: 2, name: 'Phone', group: homeGroup.id },
      { id: 8, since: 1, attached: false, left: 2, name: 'Phone', group: homeGroup.id },
    ] };
  await page.eval(`fixture.launchMessage(${lit(grouped)})`);
  const groupedRows = '.terminal-group-list';
  const toggle = groupedRows + ' .terminal-group-toggle';
  const labels = () => page.eval(`[...document.querySelectorAll(${lit(groupedRows + ' .view-row > button:first-of-type')})]
    .map((button) => button.getAttribute('aria-label'))`);
  const returnLabel = (id) => tText('terminal.return') + ' · ' + tText('terminal.numbered', { id });
  assert.equal(await page.eval(`document.querySelector(${lit(toggle)}).getAttribute('aria-expanded')`), 'true');
  assert.deepEqual(await labels(), [2, 7, 8].map(returnLabel));
  assert.equal(await page.eval(`document.querySelectorAll(${lit(groupedRows + ' > .list:not(section)')}).length`), 0);
  await page.eval(`fixture.launchMessage(${lit({ ...grouped, rev: 2,
    terminals: grouped.terminals.map((terminal) => terminal.id === 7 ? { ...terminal, group: workspace.id } : terminal),
  })})`);
  assert.deepEqual(await labels(), [2, 7, 8].map(returnLabel));
});

test('desktop-first workspace access changes on the same connection', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const status = (reason, account) => page.eval(`fixture.launchMessage(${lit({ t: 'workspace-access', reason, account })})`);
  const result = (value, fields = {}) => page.eval(`fixture.launchMessage(${lit({ t: 'workspace-unlock-result', result: value, ...fields })})`);
  const selectTerminal = (item) => page.eval(`(() => {
    document.querySelector('[data-session-view]').click();
    document.querySelector('[data-session-target=terminal]').click();
    document.querySelector(${lit(item)}).click();
  })()`);
  const card = '.workspace-access:not([hidden])';
  const read = (selector = card) => page.eval(`document.querySelector(${lit(selector)})?.textContent`);
  const password = `document.querySelector(${lit(card + ' input')})`;
  const submit = async () => {
    await page.eval(`${password}.focus(); ${password}.select()`);
    for (const key of 'fixture\r') {
      const code = key === '\r' ? 'Enter' : `Key${key.toUpperCase()}`;
      const event = { code, key: key === '\r' ? 'Enter' : key,
        windowsVirtualKeyCode: key === '\r' ? 13 : key.toUpperCase().charCodeAt(0) };
      await page.send('Input.dispatchKeyEvent', { ...event, type: 'keyDown', text: key });
      await page.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
    }
    return page.eval(`[${password}.value, ${password}.type]`);
  };

  await page.eval(`fixture.launchFromDetail(${lit([])}, 'locked', 'desktop')`);
  await page.until("fixture.launchSession.caps?.has('workspace')", 'unified desktop hello');
  await selectTerminal('[data-session-item=workspace-access]');
  assert.match(await read(), /Computer locked.*Local User/);
  assert.match(await read(), /valid on this device until the computer is unlocked\. The screen stays locked\./);
  assert.equal(await page.eval("fixture.launchChannels.has('terminal')"), false);
   await page.eval(`document.querySelector(${lit(card + ' .workspace-access-body > button')}).click()`);
  assert.equal(await page.eval("fixture.launchSession.currentView"), 'desktop');
  await selectTerminal('[data-session-item=workspace-access]');
  assert.match(await read(), /Computer locked/);
  await status('no_user_session');
  assert.match(await read(), /Nobody is signed in/);
  assert.equal(await page.eval(`!!document.querySelector(${lit(card + ' input')})`), false);
  await status('view_only');
  assert.match(await read(), /only allows desktop viewing/);
  await status('locked', 'Local User');
  const visibility = await page.eval(`(() => {
    const form = document.querySelector(${lit(card + ' form')});
    const input = form.querySelector('input');
    const toggle = form.querySelector('.password-toggle');
    input.value = 'fixture';
    input.focus();
    input.setSelectionRange(2, 4);
    const hidden = [input.type, toggle.getAttribute('aria-label')];
    toggle.click();
    const shown = [input.type, toggle.getAttribute('aria-label'), document.activeElement === input,
      input.value, input.selectionStart, input.selectionEnd];
    return { hidden, shown };
  })()`);
  assert.deepEqual(visibility, {
    hidden: ['password', 'Show password'], shown: ['text', 'Hide password', true, 'fixture', 2, 4],
  });
  assert.deepEqual(await submit(), ['', 'password']);
  assert.deepEqual(await page.eval("fixture.launchFrames.at(-1)"), {
    channel: 'control', message: { t: 'workspace-unlock', password: 'fixture' },
  });
  await result('wrong', { tries: 3 });
  assert.match(await read(), /Attempts left: 3/);
  await submit();
  await result('wait', { seconds: 1 });
  assert.match(await read(), /Try again in 1 sec/);
  await page.until(`!document.querySelector(${lit(card + ' button[type=submit]')}).disabled`, 'wait expires');
  await submit();
  await result('ok');
  await status(undefined);
  assert.equal(await read(), undefined);
  assert.equal(await page.eval("fixture.launchChannels.has('file-manager')"), true);
  await selectTerminal('.terminal-create > button');
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open')", 'terminal opens after password');
  assert.deepEqual(page.errors, []);
});

test('Remote terminal text size and shell settings', { timeout: 90000 }, async (t) => {
  const { page, load, exists, mouseClick, tapElement, run } = await sessionTerminal(t);
  const defaultFont = 12;

  await run('the terminal picker stepper applies and stores text size at either limit', async () => {
    const stepper = '.view-panel .stepper';
    assert.equal(await page.eval('fixture.term.options.fontSize'), defaultFont);
    await page.eval('fixture.openPanel()');
    const increase = `${stepper} button:last-of-type`;
    await page.eval('window.beforeStepper = document.activeElement');
    for (const increment of [1, 2]) {
      await tapElement(increase);
      assert.equal(await page.eval('fixture.term.options.fontSize'), defaultFont + increment);
      assert.equal(await page.eval('document.activeElement === beforeStepper'), true);
      await assertTypingFocus(page, stageTyping);
    }
    for (const [button, limit] of [['first', 8], ['last', 32]]) {
      const selector = lit(`${stepper} button:${button}-of-type`);
      await page.eval(`for (let n = 0; n < 32; n++) document.querySelector(${selector}).click(); true`);
      assert.deepEqual(await page.eval(`[
        fixture.term.options.fontSize, localStorage.getItem('deskway.terminalTextSize'),
        document.querySelector(${lit(stepper + ' output')}).value, document.querySelector(${selector}).disabled
      ]`), [limit, String(limit), String(limit), true]);
    }
    await load();
    assert.equal(await page.eval('fixture.term.options.fontSize'), 32);
  });

  await run('the shell picker reads on open and reads again only after a successful change', async () => {
    const shells = [{ id: 'cmd', name: 'Command Prompt' }, { id: 'git-bash', name: 'Git Bash' }];
    const message = (frame) => page.eval(`fixture.hostMessage(${lit(frame)})`);
    const read = { t: 'shells' };
    const snapshot = (choices, current = choices[0]) => ({ t: 'shell-settings', shells: choices, current, directory: 'C:\\Work' });
    const toggle = () => page.eval('fixture.toggleShellPanel()');
    const control = () => page.eval('fixture.control');
    const openMenu = async () => {
      const scrolled = await page.eval(`(() => {
        const panels = document.querySelector(${lit('.panels')});
        panels.style.setProperty(${lit('--toolbar-h')}, ${lit('40px')});
        const section = panels.querySelector('.session-section');
        section.scrollTop = section.scrollHeight;
        return section.scrollTop;
      })()`);
      assert.ok(scrolled > 0, 'terminal rows scroll the picker');
      await mouseClick('.terminal-create [aria-haspopup=menu]');
    };
    const chooseGitBash = () => mouseClick('.view-panel [role=menuitemradio]:nth-child(2)');

    await toggle();
    assert.deepEqual(await control(), []);
    await toggle();
    await page.eval(`fixture.shellsCap(${lit(true)})`);
    await toggle();
    await message(snapshot(shells.slice(0, 1)));
    assert.equal(await page.eval(exists('.terminal-create [aria-haspopup=menu]')), false);
    await toggle();
    await toggle();
    assert.deepEqual(await control(), [read, read]);
    await message(terminalList(1, Array.from({ length: 40 }, (_, i) => ({
      id: i + 1, since: 1, name: 'Phone', attached: true, shell: 'Command Prompt',
    }))));
    await message(snapshot(shells));
    assert.deepEqual(await page.eval(`[...document.querySelector(${lit('.terminal-create')}).children]
      .map((item) => item.textContent)`), ['New terminal', 'New group…', 'Command Prompt']);
    await openMenu();
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('.view-panel [role=menuitemradio]')})]
      .map((item) => [item.textContent, item.getAttribute('aria-checked')])`), [['Command Prompt', 'true'], ['Git Bash', 'false']]);
    await chooseGitBash();
    assert.equal(await page.eval(`document.querySelector(${lit('.terminal-create [aria-haspopup=menu]')}).disabled`), true);
    await message({ t: 'set-shell-result', seq: 1, ok: false });
    assert.equal(await page.eval(`document.querySelector(${lit('.view-panel [role=status]')}).textContent`),
      'Could not change the shell for new terminals.');
    await openMenu();
    await chooseGitBash();
    await message({ t: 'set-shell-result', seq: 2, ok: true });
    assert.deepEqual(await control(), [read, read, { t: 'set-shell', seq: 1, id: 'git-bash' },
      { t: 'set-shell', seq: 2, id: 'git-bash' }, read]);
    await message(snapshot(shells, shells[1]));
    await message(terminalList(2, [
      { id: 1, since: 1, name: 'Phone', attached: true, shell: 'Git Bash', title: 'Program title', custom_name: 'Build' },
      { id: 2, since: 2, name: 'Tablet', attached: true, title: 'Program title' },
    ]));
    assert.deepEqual(await page.eval(`(() => {
      const row = document.querySelector(${lit('.view-panel .list-text')});
      return {
        heading: [...row.querySelectorAll('.terminal-row-heading > :not([aria-hidden])')].map((node) => node.textContent),
        status: row.querySelector('.terminal-row-status-text').textContent,
      };
    })()`), { heading: ['#1', 'Build', 'Git Bash'], status: 'Idle · Phone is using it' });
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('.view-panel .terminal-row-title')})]
      .map((node) => node.textContent)`), ['Program title', 'Program title']);
    await toggle();
    await toggle();
    await message({ t: 'shell-settings', shells: [] });
    assert.equal(await page.eval(exists('.terminal-create [aria-haspopup=menu]')), false);
  });

  assert.deepEqual(page.errors, []);
});

test('the terminal picker confirms and closes only terminals offered by the host', async (t) => {
  const { page, load } = await launch(t);
  await load();
  const message = (frame) => page.eval(`fixture.hostMessage(${lit(frame)})`);
  const close = (id) => `.view-row button[aria-label="${tText('terminal.closeLabel', { id })}"]`;
  const press = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const dialog = '#dialog-root [role="dialog"]';
  const rows = [
    { id: 1, attached: true, closable: true },
    { id: 9, number: 2, attached: false, left: 2, closable: true },
    { id: 3, attached: true, closable: false },
    { id: 4, attached: true, here: true, closable: false },
    { id: 5, attached: true, closable: false },
    { id: 6, attached: true, closable: true },
  ].map((row) => ({ since: 1, name: 'Browser', ...row }));
  const list = (rev, terminals) => message(terminalList(rev, terminals));

  await page.eval('fixture.openPanel()');
  assert.equal(await page.eval(`document.querySelectorAll(${lit('.view-row button[aria-label^="Close #"]')}).length`), 0);
  await list(1, rows);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('.view-row button[aria-label^="Close #"]')})]
    .map((button) => [button.getAttribute('aria-label'), button === button.parentElement.lastElementChild])`),
  [['Close #1', true], ['Close #2', true], ['Close #6', true]]);

  await press(close(2));
  assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(`${dialog} h2, ${dialog} p, ${dialog} .dialog-actions button`)})]
    .map((el) => el.textContent)`), ['Close #2?', 'The programs running in it will end.', 'Cancel', 'Close']);
  await page.until("getComputedStyle(document.querySelector('#dialog-root .overlay')).opacity === '1'", 'dialog ordered in');
  assert.deepEqual(await page.eval(`(() => {
    document.querySelector(${lit(dialog + ' button:first-of-type')}).click();
    const leaving = document.querySelector('.overlay.dialog-leaving');
    return [leaving.inert, leaving.getAnimations().map((animation) => animation.animationName),
      document.getElementById('dialog-root').childElementCount];
  })()`), [true, ['dialog-fade-out'], 0]);
  await page.until("!document.querySelector('.overlay.dialog-leaving')", 'finished dialog exit removed');
  assert.deepEqual(await page.eval('fixture.control'), []);

  const confirm = async (id) => {
    await press(close(id));
    await press(`${dialog} button.danger`);
  };
  await confirm(2);
  assert.deepEqual(await page.eval('fixture.control'), [{ t: 'end-terminal', id: 9 }]);
  await message({ t: 'end-terminal-result', id: 9, ok: false });
  assert.equal(await page.eval(`document.querySelector(${lit(close(2))}).disabled`), false);
  assert.equal(await page.eval("document.querySelector('.stack').textContent.includes('Could not close #2.')"), true);

  await confirm(2);
  await message({ t: 'end-terminal-result', id: 9, ok: true });
  assert.equal(await page.eval(`!!document.querySelector(${lit(close(2))})`), true);
  await list(2, rows.filter(({ id }) => id !== 9));
  assert.equal(await page.eval("[...document.querySelectorAll('.view-row .text')].some((row) => row.textContent.startsWith('#2'))"), false);
  assert.equal(await page.eval('fixture.endReason'), null);

  await confirm(1);
  await message({ t: 'end-terminal-result', id: 1, ok: true });
  await page.eval(`fixture.receive(${lit({ t: 'closed' })})`);
  await list(3, rows.filter(({ id }) => id !== 1 && id !== 9));
  assert.equal(await page.eval("document.querySelector('[data-session-target=terminal]').getAttribute('aria-selected')"), 'true');
  assert.equal(await page.eval("document.querySelectorAll('.view-panel .view-row').length"), 4);
  assert.equal(await page.eval("!!document.querySelector('.view-panel button[aria-label=\"Close #1\"]')"), false);
  assert.equal(await page.eval(`[...document.querySelectorAll('.view-panel button')].some((el) => el.textContent === ${q('tb.disconnect')})`), false);
  assert.equal(await page.eval('fixture.endReason'), null);
  assert.deepEqual(page.errors, []);
});

test('closing the last terminal keeps the workspace in the empty chooser', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const rows = [{ id: 1, since: 1, name: 'Browser', attached: true, closable: true }];
  const press = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const host = (frame) => page.eval(`fixture.launchMessage(${lit(frame)})`);
  const terminal = (frame) => page.eval(`fixture.launchTerminalMessage(${lit(frame)})`);
  const sentOpen = (condition) => `fixture.launchFrames.some(({ message }) => message.t === 'open' && ${condition})`;
  const actions = '.view-panel .terminal-create > button';
  const empty = async () => {
    assert.equal(await page.eval("fixture.launchSession.currentView"), 'terminal');
    assert.equal(await page.eval("fixture.launchSession.connection.ended"), false);
    assert.equal(await page.eval("document.querySelector('.session-section > .list-sub')?.textContent"), tText('terminal.empty'));
    assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll(${lit(actions)}), (button) => button.textContent)`),
      [tText('terminal.new'), tText('tb.disconnect')]);
  };

  await load();
  await page.eval(`fixture.launchFromDetail(${lit(rows)})`);
  await page.until("!!document.querySelector('.view-panel .view-row button')", 'initial chooser');
  await press('.view-panel .view-row button');
  await page.until(sentOpen('message.id === 1'), 'terminal 1 opening');
  await terminal({ t: 'opened', id: 1, number: 1 });
  await host(terminalList(1, rows));
  await press('[data-session-view]');
  await press('.view-panel .view-row button[aria-label="Close #1"]');
  await press('[role=dialog] button.danger');
  assert.equal(await page.eval("fixture.launchFrames.some(({ message }) => message.t === 'end-terminal' && message.id === 1)"), true);
  await host({ t: 'end-terminal-result', id: 1, ok: true });
  await terminal({ t: 'closed' });
  await empty();
  await host(terminalList(2, []));

  await press(actions + ':first-child');
  await page.until(sentOpen('message.new'), 'new terminal opened from the chooser');
  await terminal({ t: 'opened', id: 2, number: 2 });
  await host(terminalList(3, [{ ...rows[0], id: 2 }]));
  await terminal({ t: 'closed' }); // The controller did not request this close.
  await empty();
  await press(actions + ':last-child');
  assert.equal(await page.eval('fixture.launchSession.closed && !fixture.launchSession.connection.ended'), true);
  assert.deepEqual(page.errors, []);
  for (const reply of [{ t: 'closed' }, { t: 'exit', code: 0 }]) {
    await load();
    await page.eval('fixture.showDisconnect(); document.querySelector(".toolbar .tool.end").click()');
    assert.equal(await page.eval("document.querySelector('[role=dialog] button.danger')?.textContent"),
      tText('terminal.closeAndDisconnect'));
    await page.eval("document.querySelector('[role=dialog] button.danger').click()");
    assert.deepEqual(await page.eval('fixture.frames.at(-1)'), { t: 'terminate' });
    assert.equal(await page.eval('fixture.endReason'), null);
    await page.eval(`fixture.receive(${lit(reply)})`);
    assert.equal(await page.eval('fixture.endReason'), 'left');
    assert.equal(await page.eval("!!document.querySelector('.view-panel')"), false);
  }
  assert.deepEqual(page.errors, []);
});

test('the controller applies grouped revisions and offers group actions', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const custom = { id: 'custom:work', name: 'Release', kind: 'custom', color: 'teal' };
  const workspace = { id: 'ws:app', name: 'app', kind: 'workspace' };
  const groups = [custom, workspace];
  const rows = [
    { id: 1, since: 1, attached: false, left: 2, name: 'Release workstation for nightly verification in the workspace', group: custom.id, custom_name: 'Build',
      status: { state: 'waiting', plugin: 'Builder' }, notice: { text: 'Approval required', at: 2 } },
    { id: 2, since: 1, attached: true, name: 'Laptop', here: true, group: workspace.id,
      status: { state: 'working', plugin: 'Builder' } },
  ];
  const message = (frame) => page.eval(`fixture.hostMessage(${lit(frame)})`);
  const container = '.terminal-group-list';
  const group = `${container} [data-group="${custom.id}"]`;
  const toggle = group + ' .terminal-group-toggle';
  const expanded = () => page.eval(`document.querySelector(${lit(toggle)}).getAttribute('aria-expanded')`);
  const stored = () => page.eval("JSON.parse(localStorage.getItem('deskway.terminalGroupsFolded.fixture'))");
  const press = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  for (const [lang, width, height] of [['en', 390, 844], ['zh-Hans', 844, 390], ['zh-Hant', 390, 844]]) {
    await page.metrics(width, height, true);
    await load({ attach: true, lang });
    if (lang === 'en') await page.eval(`localStorage.setItem('deskway.terminalGroupsExpanded.fixture', ${lit(lit([workspace.id]))})`);
    await page.eval('fixture.openPanel()');
    await message({ t: 'terminal-list', rev: 1, more: true, groups, terminals: [] });
    assert.equal(await page.eval(`!!document.querySelector(${lit(container)})`), false);
    await message({ t: 'terminal-list', rev: 1, more: false, groups: [], terminals: rows });
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(container + ' .terminal-group-header bdi')})]
      .map((label) => label.textContent)`), ['Release', 'app']);
    const headers = await page.eval(`Array.from(document.querySelectorAll('${container} .terminal-group-header'), (header) => {
      const name = header.querySelector('bdi');
      const mark = header.querySelector('.terminal-group-mark');
      return { left: name.getBoundingClientRect().left, markAfterName: name.nextElementSibling === mark,
        markBoxes: mark.getClientRects().length,
        markDisplay: getComputedStyle(mark).display };
    })`);
    assert.equal(headers[0].left, headers[1].left, lang);
    assert.ok(headers.every(({ markAfterName }) => markAfterName), lang);
    assert.equal(headers[0].markBoxes, 1, lang);
    assert.equal(headers[1].markBoxes, 0, lang);
    assert.equal(headers[1].markDisplay, 'none', lang);
    const summary = await page.eval(`[...document.querySelectorAll('${container} .terminal-group-count')]
      .map((count) => [count.textContent, count.getAttribute('aria-label'), count.getBoundingClientRect().right])`);
    const label = (working) => WEB_TEXTS[lang]['terminal.groupCountLabel.one'].replace('{count}', '1').replace('{working}', working);
    assert.deepEqual(summary.map(([count, accessibleLabel]) => [count, accessibleLabel]), [['0/1', label(0)], ['1/1', label(1)]]);
    assert.equal(summary[0][2], summary[1][2], lang);
    assert.equal(await page.eval(`document.querySelector(${lit(group + ' .terminal-group-alerts')}).textContent`),
      '· ' + WEB_TEXTS[lang]['terminal.groupAlerts.one'].replace('{count}', '1'));
    assert.equal(await expanded(), 'true');
    const disclosure = await page.eval(`Array.from(document.querySelectorAll(${lit(container + ' .terminal-group-header')}), (header) => {
      const button = header.querySelector('.terminal-group-toggle');
      const rect = button.getBoundingClientRect();
      const svg = button.querySelector('svg').getBoundingClientRect();
      const glyph = button.querySelector('path').getBoundingClientRect();
      const name = header.querySelector('bdi').getBoundingClientRect();
      const member = header.parentElement.querySelector('.view-row .sidebar-app-icon')?.getBoundingClientRect();
      const actions = Array.from(header.querySelectorAll('.terminal-actions .icon-button-compact'), (action) => {
        const box = action.getBoundingClientRect();
        const icon = action.querySelector('svg').getBoundingClientRect();
        return [box.width, box.height, icon.width, icon.height];
      });
      return { size: [rect.width, rect.height], nameLeft: name.left, gap: name.left - rect.right,
        glyphLeft: glyph.left, rowLeft: member?.left,
        standardGap: parseFloat(getComputedStyle(header).columnGap),
        centred: svg.top + svg.bottom === rect.top + rect.bottom, actions };
    })`);
    for (const header of disclosure) {
      assert.deepEqual(header.size, [18, 18], lang);
      assert.deepEqual(header.actions, [[18, 18, 12, 12], [18, 18, 14, 14]], lang);
      assert.equal(header.gap, header.standardGap, lang);
      assert.equal(header.centred, true, lang);
    }
    assert.equal(disclosure[0].nameLeft, disclosure[1].nameLeft, lang);
    assert.ok(Math.abs(disclosure[0].glyphLeft - disclosure[0].rowLeft) <= 0.5, lang);
    assert.ok(Math.abs(disclosure[0].glyphLeft - disclosure[1].glyphLeft) <= 0.5, lang);
    const typography = await page.eval(`(() => {
      const section = document.querySelector(${lit(group)});
      const style = (selector, fields) => {
        const css = getComputedStyle(section.querySelector(selector));
        return fields.map((field) => css[field]);
      };
      const titleFields = ['fontSize', 'fontWeight', 'lineHeight', 'color'];
      const subFields = ['fontSize', 'lineHeight', 'color'];
      return {
        header: style('.terminal-group-header bdi', titleFields),
        row: style('.view-row .list-name .name', titleFields),
        counts: style('.terminal-group-count', subFields),
        status: style('.terminal-row-status', subFields),
        digits: style('.terminal-group-count', ['fontVariantNumeric']),
      };
    })()`);
    assert.deepEqual(typography.header, typography.row, lang);
    assert.deepEqual(typography.counts, typography.status, lang);
    assert.deepEqual(typography.digits, ['tabular-nums'], lang);
    if (lang === 'en') {
      const alert = `document.querySelector(${lit(group + ' .terminal-group-alerts')})`;
      assert.equal(await page.eval(`${alert}.getClientRects().length`), 1);
      await page.metrics(270, height, true);
      await page.until(`${alert}.getClientRects().length === 0`, 'narrow controller panel hides alerts');
      const narrow = await page.eval(`Array.from(document.querySelectorAll('${container} .terminal-group-header'), (header) => {
        const name = header.querySelector('bdi');
        const count = header.querySelector('.terminal-group-count');
        return { nameWidth: name.getBoundingClientRect().width, countEnd: count.getBoundingClientRect().right,
          title: count.title, description: count.getAttribute('aria-description') };
      })`);
      assert.ok(narrow.every(({ nameWidth }) => nameWidth > 0));
      assert.equal(narrow[0].countEnd, narrow[1].countEnd);
      assert.equal(narrow[0].title, '1 alert');
      assert.equal(narrow[0].description, narrow[0].title);
      await page.metrics(width, height, true);
      await page.until(`${alert}.getClientRects().length === 1`, 'wider controller panel shows alerts');
    }
    assert.equal(await page.eval(`document.querySelector(${lit(group + ' .terminal-row-status')}).textContent.includes(${lit(WEB_TEXTS[lang]['terminal.groupStatus.waiting'])})`), true);
    const status = await page.eval(`(() => {
      const row = document.querySelector(${lit(group + ' .view-row')});
      const line = row.querySelector('.terminal-row-status');
      const state = line.querySelector('.terminal-row-status-text');
      const style = getComputedStyle(state);
      const text = document.createRange();
      text.selectNodeContents(state);
      return { layout: [style.whiteSpace, style.overflowX, style.textOverflow,
        new Set(Array.from(text.getClientRects(), (rect) => rect.top)).size, state.scrollWidth > state.clientWidth],
        title: row.title, state: state.textContent };
    })()`);
    assert.deepEqual(status.layout, ['nowrap', 'hidden', 'ellipsis', 1, true], lang);
    assert.ok(status.state.includes(rows[0].notice.text));
    assert.equal(status.title, status.state);
    await press(group + ' .terminal-group-header .dropdown > button');
    assert.equal(await page.eval(`document.querySelector(${lit(group + ' [role=menuitem]')}).textContent`), WEB_TEXTS[lang]['terminal.groupNewTerminal']);
    assert.ok(await page.eval("!!document.querySelector('.terminal-create > button')"));
  }

  const localization = WEB_TEXTS['zh-Hant'];
  const tick = async (selector, rev, title) => {
    const menu = `${selector} [role=menu]:popover-open`;
    await page.eval(`window.menuBeforeTick = document.querySelector(${lit(menu)});
      menuBeforeTick.querySelector('[role=menuitem]').focus();
      window.focusBeforeTick = document.activeElement;`);
    await message({ t: 'terminal-list', rev, more: false, groups, terminals: [{ ...rows[0], custom_name: title }, rows[1]] });
    assert.equal(await page.eval(`document.querySelector(${lit(menu)}) === menuBeforeTick`), true, 'menu stays open');
    assert.equal(await page.eval('document.activeElement === focusBeforeTick'), true, 'focus stays put');
    assert.equal(await page.eval(`document.querySelector(${lit(group + ' .view-row')}).textContent.includes(${lit(title)})`), true);
  };
  const updatedTitle = (title) => `document.querySelector(${lit(group + ' .view-row')})?.textContent.includes(${lit(title)})`;
  await tick(group + ' .terminal-group-header', 2, 'Build started');
  await page.clickText(group + ' [role=menuitem]', localization['terminal.groupRenameMenu'], { exact: true });
  assert.equal(await page.eval(updatedTitle('Build started')), true);
  const input = '[role=dialog] input';
  await page.eval(`document.querySelector(${lit(input)}).value = ${lit(' Nightly ')};`);
  await press('[role=dialog] button[type=submit]');
  assert.deepEqual(await page.eval('fixture.control.at(-1)'), { t: 'terminal-group', seq: 1, op: { kind: 'update', id: custom.id, name: 'Nightly' } });
  await message({ t: 'terminal-group-result', seq: 1, ok: true });
  const row = group + ' .view-row';
  const rowMenu = row + ' .menu:popover-open';
  const pressed = row + ' .list-text';
  const liveTick = { t: 'terminal-list', rev: 3, more: false, groups, terminals: [{ ...rows[0], custom_name: 'Build running' }, rows[1]] };
  await page.eval(`window.pressedTerminal = document.querySelector(${lit(pressed)});
    pressedTerminal.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
    fixture.hostMessage(${lit(liveTick)});`);
  assert.equal(await page.eval(`document.querySelector(${lit(pressed)}) === pressedTerminal`), true);
  await page.until(`!!document.querySelector(${lit(rowMenu)})`, 'the held row opens its menu after the status tick');
  await page.eval("pressedTerminal.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', bubbles: true }))");
  await press(rowMenu + ' .submenu-trigger');
  const back = rowMenu + ' .submenu-back';
  assert.deepEqual(await page.eval(`(() => {
    const item = document.querySelector(${lit(back)});
    const style = getComputedStyle(item);
    return [item.textContent, !!item.querySelector('svg[aria-hidden=true]'), style.columnGap, style.getPropertyValue('--s2').trim()];
  })()`), [localization['common.back'], true, '8px', '8px']);
  assert.equal(await page.eval("!!document.querySelector('.submenu:popover-open')"), false);
  await press(rowMenu + ' button');
  await tick(row, 4, 'Build finished');
  await page.clickText(group + ' .view-row [role=menuitem]', localization['terminal.groupUnassign'], { exact: true });
  assert.deepEqual(await page.eval('fixture.control.at(-1)'), { t: 'terminal-group', seq: 2, op: { kind: 'unassign', terminal: 1 } });
  assert.equal(await page.eval(updatedTitle('Build finished')), true);
  await press(toggle);
  assert.equal(await page.eval(`!!document.querySelector(${lit(group + ' .view-row')})`), false);
  assert.deepEqual(await stored(), [custom.id]);
  await load({ attach: true });
  await page.eval('fixture.openPanel()');
  await message({ t: 'terminal-list', rev: 1, more: false, groups, terminals: rows });
  assert.equal(await expanded(), 'false');
  await message({ t: 'terminal-list', rev: 2, more: false, groups: [workspace], terminals: [], removed: [rows[0].id], order: [rows[1].id] });
  assert.equal(await page.eval(`!!document.querySelector(${lit(group)})`), false);
  await message({ t: 'terminal-list', rev: 3, more: false, groups, terminals: [rows[0]], order: rows.map(({ id }) => id) });
  assert.equal(await expanded(), 'false');
  await press(group + ' .terminal-group-header .btn[title]');
  await page.eval('fixture.openChannel()');
  await page.until(`fixture.frames.some((frame) => frame.t === 'open' && frame.new && frame.group === ${lit(custom.id)})`, 'new terminal in group');
  assert.deepEqual(page.errors, []);
});

test('the controller clears unseen output after the terminal is shown', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  const output = Math.floor(Date.now() / 1000) - 300;
  const rows = [{ id: 7, group: homeGroup.id, attached: false, since: 1, left: 2, name: 'Phone',
    last_output: output, program: 'claude-code' }];
  const listing = { t: 'terminal-list', rev: 1, more: false, groups: [homeGroup], terminals: rows };
  const picker = '.view-panel';
  const progress = picker + ' .sidebar-badge';
  const button = picker + ' .view-row > button';
  await page.eval(`fixture.launchFromDetail(${lit(rows)})`);
  await page.until("fixture.launchSession.caps?.has('workspace')", 'workspace hello');
  await page.eval(`fixture.launchMessage(${lit(listing)})`);
  await page.until(`document.querySelector(${lit(progress)})?.dataset.tone === 'accent'`, 'unseen output indicator');
  await page.until(`!!document.querySelector(${lit(picker + ' .view-row img[src$="/claude-code.svg"]')})`, 'idle program icon');
  await page.eval(`document.querySelector(${lit(button)}).click()`);
  await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open' && message.id === 7)", 'terminal 7 opening');
  await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'opened', id: 7, number: 7, replay: 0 })})`);
  await page.until('fixture.launchSession.workspace.terminal.controlsReady', 'terminal 7 visible');
  const lastShown = () => page.eval("JSON.parse(localStorage.getItem('deskway.terminalLastShown.fixture'))[7]");
  assert.equal(await lastShown(), output);
  await page.eval(`Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    fixture.launchMessage(${lit({ ...listing, rev: 2, terminals: [{ ...rows[0], last_output: output + 1 }] })});`);
  assert.equal(await lastShown(), output);
  await page.eval("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))");
  assert.equal(await lastShown(), output + 1);
  await page.eval("document.querySelector('[data-session-view]').click()");
  assert.equal(await page.eval(`document.querySelector(${lit(progress)})?.dataset.tone`), '');
  assert.match(await page.eval(`document.querySelector(${lit(picker + ' .view-row')})?.textContent`), /output/i);
  assert.deepEqual(page.errors, []);
});

test('the shell picker opens upward in portrait and keeps automatic placement in landscape', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  const button = '.terminal-create > .dropdown > button';
  const menu = '.terminal-create .floating-menu';
  const shells = [{ id: 'bash', name: 'Bash' }, { id: 'pwsh', name: 'PowerShell' }];
  const bounds = () => page.eval(`(() => {
    const picker = document.querySelector(${lit(menu)});
    return {
      anchor: document.querySelector(${lit(button)}).getBoundingClientRect().toJSON(),
      menu: picker.getBoundingClientRect().toJSON(), scrollHeight: picker.scrollHeight, clientHeight: picker.clientHeight,
      viewportTop: visualViewport.offsetTop, viewportBottom: visualViewport.offsetTop + visualViewport.height,
      viewportLeft: visualViewport.offsetLeft, viewportRight: visualViewport.offsetLeft + visualViewport.width,
      keyboardTop: document.querySelector('.keypad:not(.collapsed)')?.getBoundingClientRect().top ?? null,
    };
  })()`);
  const open = async (width, height, choices, keyboard = false) => {
    await page.metrics(width, height, true);
    await load();
    const snapshot = { t: 'shell-settings', shells: choices, current: choices[0], directory: 'C:\\Work' };
    await page.eval(`fixture.shellsCap(true); ${keyboard ? 'fixture.openKeyboard();' : ''}
      fixture.toggleShellPanel(); fixture.hostMessage(${lit(snapshot)});`);
    await page.until(`!!document.querySelector(${lit(button)})`, 'shell picker');
    await page.eval(`document.querySelector(${lit(button)}).click()`);
    return bounds();
  };

  const portrait = await open(390, 844, shells, true);
  assert.ok(portrait.keyboardTop > portrait.anchor.bottom);
  assert.ok(portrait.viewportBottom - portrait.anchor.bottom > portrait.anchor.top - portrait.viewportTop);
  assert.ok(portrait.menu.height > 0 && portrait.menu.bottom < portrait.anchor.top);

  const landscape = await open(844, 390, shells);
  assert.ok(landscape.viewportBottom - landscape.anchor.bottom > landscape.menu.height);
  assert.ok(landscape.menu.top > landscape.anchor.bottom);

  const manyShells = [...shells, ...Array.from({ length: 14 }, (_, i) => ({ id: `shell-${i}`, name: `Shell ${i + 1}` }))];
  await open(390, 844, manyShells, true);
  await page.eval(`Object.defineProperties(visualViewport, {
      offsetTop: { value: 32, configurable: true }, offsetLeft: { value: 80, configurable: true },
      width: { value: 168, configurable: true },
    });
    fixture.visualViewportHeight(540);`);
  const clipped = await bounds();
  assert.ok(clipped.menu.top >= clipped.viewportTop);
  assert.ok(clipped.menu.left >= clipped.viewportLeft && clipped.menu.right <= clipped.viewportRight);
  assert.ok(clipped.menu.bottom < Math.min(clipped.anchor.top, clipped.keyboardTop));
  assert.ok(clipped.scrollHeight > clipped.clientHeight);
  assert.equal(await page.eval(`(() => {
    const picker = document.querySelector(${lit(menu)});
    picker.scrollTop = picker.scrollHeight;
    return picker.lastElementChild.getBoundingClientRect().bottom <= picker.getBoundingClientRect().bottom;
  })()`), true);
});
