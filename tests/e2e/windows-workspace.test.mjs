
// The foreground Windows workspace, with an isolated server, controller and host profile.
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { keyboardOf, lit, q, issueAdminLink, redeemSetup, sleep, t, waitFor, clickLabel, startProgram, freshServer } from './harness.mjs';
import { TerminalChannel } from '../../web/static/js/session/terminal-channel.js';
import { Control, PaneMsg, TerminalMsg } from '../../web/static/js/proto.js';

const command = promisify(execFile);
const user = 'workspace-trial';
const password = 'workspace trial password 42';
const buttons = '.computer-actions button';
const viewButton = '[data-session-view]';
const newTerminalButton = '.view-panel .terminal-create > button';
const title = 'document.querySelector(".dialog h2")?.textContent';
const terminal = '[...document.querySelectorAll(".xterm-rows > div")].map(row => row.textContent).join("\\n")';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function press(page, code, key, keyCode) {
  const input = keyboardOf(page);
  await input.press(code, true, { key, windowsVirtualKeyCode: keyCode });
  await input.press(code, false, { key, windowsVirtualKeyCode: keyCode });
}

async function shell(page, line) {
  await page.eval(`(() => {
    const stage = document.querySelector('.terminal-stage');
    stage.focus();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', ${lit(line)});
    stage.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
  })()`);
  await press(page, 'Enter', 'Enter', 13);
}

async function openViewPicker(page) {
  await page.eval('document.querySelector(' + lit(viewButton) + ').click()');
}

function terminalAction(id, label) {
  const name = t(label) + ' · ' + t('terminal.numbered', { id });
  return '.view-panel .view-row button[aria-label=' + lit(name) + ']';
}

async function pickTerminal(page, id) {
  await openViewPicker(page);
  const button = terminalAction(id, 'terminal.return') + ':enabled';
  await page.until('!!document.querySelector(' + lit(button) + ')', 'return to terminal ' + id);
  await clickLabel(page, button, t('terminal.return'));
}

async function takeFromPicker(page, id) {
  const action = terminalAction(id, 'terminal.takeOver') + ':enabled';
  await openViewPicker(page);
  await page.until('!!document.querySelector(' + lit(action) + ')', 'takeover available');
  await clickLabel(page, action, t('terminal.takeOver'));
  await page.until(title + ' === ' + q('terminal.takeOverTitle', { id }), 'browser takeover confirmation');
  await clickLabel(page, '.dialog button', t('terminal.takeOver'));
}

async function browseView(page, view) {
  await openViewPicker(page);
  const label = { desktop: 'terminal.desktop', terminal: 'terminal.label', files: 'files.label' }[view];
  await clickLabel(page, '.view-segments [data-session-target=' + lit(view) + ']', t(label));
}

async function switchView(page, view) {
  await browseView(page, view);
  const row = view === 'desktop' ? '[data-session-item=display]' : '[data-session-item=place]';
  await page.until('!!document.querySelector(' + lit(row) + ')', view + ' choices');
  await page.eval('document.querySelector(' + lit(row) + ').click()');
  await page.until('document.querySelector(".session")?.dataset.view === ' + lit(view)
    + ' && !document.querySelector(".view-panel")', view);
}

async function enterWorkspace(page, label) {
  await page.until(`[...document.querySelectorAll(${lit(buttons)})].some(e => e.textContent === ${q(label)})`,
    t(label));
  await clickLabel(page, buttons, t(label));
  if (await page.eval(`${title} === ${q('here.confirmTitle')}`)) {
    await clickLabel(page, '.dialog button', t('here.confirmGo'));
  }
}

async function leave(page, close = false) {
  await clickLabel(page, '.toolbar button', t('tb.disconnect'));
  await clickLabel(page, '.dialog button', t(close ? 'terminal.closeAndDisconnect' : 'tb.disconnect'));
  await page.until('!document.querySelector(".session")', 'the session closes');
}

const rowMenu = async (page, name, action) => {
  const label = t('files.entryActions', { name });
  await page.until(`!!document.querySelector('.files-row button[aria-label=' + CSS.escape(${lit(label)}) + ']')`, name);
  await page.eval(`[...document.querySelectorAll('.files-row button')].find(e => e.getAttribute('aria-label') === ${lit(label)}).click()`);
  const point = await page.eval(`(() => {
    const button = [...document.querySelectorAll('.menu:not([hidden]) .menu-item')].find(e => e.textContent === ${q(action)});
    if (!button) return null;
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  if (!point) throw new Error('Missing button ' + t(action));
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
};

async function nameField(page, text) {
  await page.eval(`document.querySelector('.dialog input').value = ${lit(text)}`);
  await clickLabel(page, '.dialog button', t('common.save'));
}

async function upload(page, path) {
  await page.until(`[...document.querySelectorAll('.files-bar button')].filter(button =>
    button.textContent === ${q('files.upload')}).every(button => !button.disabled) &&
    [...document.querySelectorAll('.files-bar button')].some(button =>
      button.offsetWidth && button.textContent === ${q('files.upload')})`, 'upload picker ready');
  await clickLabel(page, '.files-bar button:not([hidden])', t('files.upload'));
  if (await page.eval('!!document.querySelector(".files-bar-managed")')) {
    await clickLabel(page, '.files-bar .menu:not([hidden]) .menu-item', t('files.uploadFiles'));
  }
  const { result: { root } } = await page.send('DOM.getDocument');
  const { result: { nodeId } } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.files-bar input[type=file]:not([webkitdirectory])' });
  await page.eval(`(() => {
    window.pickedForUpload = false;
    document.querySelector('.files-bar input[type=file]:not([webkitdirectory])').addEventListener('change',
      () => { window.pickedForUpload = true; }, { once: true });
  })()`);
  await page.send('DOM.setFileInputFiles', { nodeId, files: [path] });
  await page.until('window.pickedForUpload === true', 'the file picker supplied a file');
}

async function pauseUpload(page, name) {
  await page.eval(`(() => {
    const slice = File.prototype.slice;
    const gate = new Promise(resolve => {
      window.releaseWorkspaceUpload = () => { File.prototype.slice = slice; resolve(); };
    });
    File.prototype.slice = function(start, ...args) {
      const part = slice.call(this, start, ...args);
      if (this.name === ${lit(name)} && start > 0) {
        const read = part.arrayBuffer.bind(part);
        part.arrayBuffer = async () => { await gate; return read(); };
      }
      return part;
    };
  })()`);
}

async function checkTerminalCapacity(h, panel, home) {
  const getShells = () => panel.terminalControl({ t: Control.SHELLS });
  const setShell = (id, seq) => panel.terminalControl({ t: Control.SET_SHELL, id, seq });
  const initial = await getShells();
  if (!initial.current || !(await setShell('cmd', 1)).ok) throw new Error('Command Prompt must be available for the capacity check');
  const streams = [];
  let output = '';
  const decoder = new TextDecoder();
  try {
    for (let i = 0; i < 65; i++) {
      const channel = h.terminalPipe(home);
      let outcome;
      const stream = new TerminalChannel(channel, (bytes, consumed) => {
        if (i === 64) output += decoder.decode(bytes, { stream: true });
        consumed();
      }, (message) => { outcome = message; });
      streams.push(stream);
      const receive = channel.onmessage;
      channel.onmessage = (event) => {
        if (typeof event.data === 'string' && JSON.parse(event.data).t === PaneMsg.BOUND) return;
        receive(event);
      };
      channel.onopen = () => stream.start({ t: PaneMsg.BIND, id: null, rows: 24, cols: 80 });
      const result = await waitFor(() => outcome, `terminal ${i + 1} to start`);
      if (result.t !== TerminalMsg.OPENED) throw new Error(`terminal ${i + 1} failed to start: ${JSON.stringify(result)}`);
    }
    streams.at(-1).input(new TextEncoder().encode('for /L %i in (1,1,4096) do @echo deskway-%OS%\r'));
    const active = await getShells();
    const restored = await setShell(initial.current.id, 2);
    const updated = await getShells();
    await waitFor(() => output.includes('deskway-Windows_NT'), 'output from terminal 65');
    const verified = streams.every(({ running }) => running) && active.current?.id === 'cmd'
      && restored.ok && updated.current?.id === initial.current.id;
    streams.forEach((stream) => stream.terminate());
    await waitFor(() => streams.every(({ channel }) => channel.readyState === 'closed')
      && panel.statuses.at(-1)?.terminals?.length === 0, 'the capacity test terminals and pipes to close');
    h.check('65 open terminals can coexist with changing the default shell and release their pipes when closed', verified);
  } finally {
    streams.forEach(({ channel }) => channel.close());
  }
}

export const area = {
  name: 'windows-workspace',
  needs: [],
  async run(h) {
    const address = new URL(h.opts.url);
    if (process.platform !== 'win32' || address.hostname !== 'localhost' || address.protocol !== 'http:' || !address.port
        || !h.opts.serverExe || !h.opts.hostExe) {
      throw new Error('windows-workspace needs Windows, --url http://localhost:PORT, --server-exe and --host-exe');
    }
    const hostExe = resolve(h.opts.hostExe), serverExe = resolve(h.opts.serverExe);
    const dir = join(h.profile, 'workspace');
    const home = join(dir, 'host'), remote = join(dir, 'remote'), local = join(dir, 'local'), downloads = join(dir, 'downloads');
    for (const folder of [home, remote, local, downloads]) mkdirSync(folder, { recursive: true });
    const state = join(dir, 'state.json'), lock = join(dir, 'lock');
    writeFileSync(lock, 'ready');
    const appData = join(home, 'AppData'), roaming = join(appData, 'Roaming'), localData = join(appData, 'Local');
    for (const folder of [roaming, localData]) mkdirSync(folder, { recursive: true });
    const env = {
      ...process.env, APPDATA: roaming, LOCALAPPDATA: localData, USERPROFILE: home, HOME: home,
      DESKWAY_HOME: home, DESKWAY_TEST_WORKSPACE_LOCK: lock,
      // PSReadLine finds the Windows roaming folder even with APPDATA set.
      DESKWAY_TEST_WORKSPACE_POWERSHELL_INIT: "Set-PSReadLineOption -HistorySavePath (Join-Path $env:APPDATA 'workspace-history.txt')",
    };
    const exec = (exe, args, env) => command(exe, args, { env, windowsHide: true, timeout: 30000, encoding: 'utf8' });
    let server;
    let host, agent, localChannel, relayHost, panel;
    try {
      server = await freshServer(serverExe, h.opts.url, state);
      const page = await h.newPage();
      await page.eval('navigator.serviceWorker.register("/sw.js").then(() => true)');
      await page.until('!!navigator.serviceWorker.controller', 'an initial controlled page');
      await page.eval('localStorage.setItem("deskway.autofull", "0")');
      await redeemSetup(page, await issueAdminLink(serverExe, state, h.opts.url), { user, password });

      const computer = 'Windows workspace';
      await exec(hostExe, ['enroll', '--server', h.opts.url, '--user', user, '--name', computer],
        { ...env, DESKWAY_PASSWORD: password });
      await exec(hostExe, ['remote-access', 'on'], env);
      const configPath = join(home, 'host.json');
      const config = JSON.parse(readFileSync(configPath, 'utf8'));
      writeFileSync(configPath, JSON.stringify({ ...config, clip_share: true, interactive_shell: 'powershell' }));
      const { id } = config;
      const device = `d.devices().find(x => x.id === ${lit(id)})`;
      host = startProgram(hostExe, ['net', '--dev'], env);
      agent = startProgram(hostExe, ['agent', '--dev'], env);
      await page.until(`(${device})?.online`, 'the host online');
      panel = h.panelPipe(home);
      await checkTerminalCapacity(h, panel, home);

      const relayComputer = 'Windows relay destination';
      const relayHome = join(dir, 'relay-host');
      const relayDirectory = join(relayHome, 'Relay target');
      const relayAppData = join(relayHome, 'AppData');
      const relayRoaming = join(relayAppData, 'Roaming'), relayLocal = join(relayAppData, 'Local');
      for (const folder of [relayDirectory, relayRoaming, relayLocal]) mkdirSync(folder, { recursive: true });
      const relayEnv = { ...env, USERPROFILE: relayHome, HOME: relayHome, DESKWAY_HOME: relayHome,
        APPDATA: relayRoaming, LOCALAPPDATA: relayLocal };
      await exec(hostExe, ['enroll', '--server', h.opts.url, '--user', user, '--name', relayComputer],
        { ...relayEnv, DESKWAY_PASSWORD: password });
      await exec(hostExe, ['remote-access', 'on'], relayEnv);
      relayHost = startProgram(hostExe, ['net', '--dev'], relayEnv);
      await page.until(`d.devices().some(device => device.online && device.name === ${lit(relayComputer)})`, 'relay host online');

      await clickLabel(page, '.card-open', computer);

      await page.eval('(() => { const Peer = window.RTCPeerConnection; window.deskwayTestPeers = []; window.RTCPeerConnection = class extends Peer { constructor(...args) { super(...args); window.deskwayTestPeers.push(this); } }; })()');
      await enterWorkspace(page, 'terminal.label');
      await page.until(`(${terminal}).includes('PS ')`, 'PowerShell prompt', 15000);
      await page.until('s?.info().share === true', 'initial clipboard setting in the unified session');
      h.check('the unified session receives the initial clipboard setting', true);
      await shell(page, "if ((Get-PSReadLineOption).HistorySavePath.StartsWith($env:APPDATA + '\\', [StringComparison]::OrdinalIgnoreCase)) { Write-Output ('history-' + 'isolated') }");
      await page.until(`(${terminal}).includes('history-isolated')`, 'isolated PowerShell history');
      await shell(page, "Write-Output ('deskway-' + 'ready')");
      await page.until(`(${terminal}).includes('deskway-ready')`, 'command output');
      h.check('PowerShell opens and returns output', true);

      const peers = await page.v('window.deskwayTestPeers.length');
      const frameCount = '(async () => { const stats = await window.deskwayTestPeers.at(-1).getStats(); return [...stats.values()].find(row => row.type === "inbound-rtp" && row.kind === "video")?.framesReceived ?? 0; })()';
      await switchView(page, 'desktop');
      await waitFor(() => page.v(frameCount), 'the desktop picture on the existing peer');
      await switchView(page, 'files');
      await sleep(1200);
      const pausedFrames = await page.v(frameCount);
      await sleep(1200);
      h.check('Files pauses capture', await page.v(frameCount) === pausedFrames);
      await switchView(page, 'desktop');
      await waitFor(async () => await page.v(frameCount) > pausedFrames, 'resumed desktop frames');
      h.check('Desktop, Terminal, and Files keep one peer', await page.v('window.deskwayTestPeers.length') === peers);
      await browseView(page, 'terminal');
      await page.until('!!document.querySelector(".view-panel .terminal-group-toggle")', 'the terminal’s folder group');
      await page.eval('document.querySelector(\'.view-panel .terminal-group-toggle[aria-expanded="false"]\')?.click()');
      await clickLabel(page, '.view-panel .view-row button', t('terminal.return'));
      await page.until('(' + terminal + ').includes("deskway-ready")', 'terminal replay after changing views');
      h.check('the selected shell output survives switching views', true);


      await shell(page, "'size=' + $Host.UI.RawUI.WindowSize.Width");
      const width = await waitFor(() => page.eval(`(${terminal}).match(/size=(\\d+)/)?.[1]`), 'initial shell width').catch(async (error) => {
        throw new Error(error.message + '\n' + (await page.eval(terminal)).slice(-1600));
      });
      await page.metrics(860, 720);
      await shell(page, "'changed-size=' + $Host.UI.RawUI.WindowSize.Width");
      await page.until(`/changed-size=(\\d+)/.test(${terminal}) && (${terminal}).match(/changed-size=(\\d+)/)[1] !== ${lit(width)}`, 'resized shell');
      h.check('resizing changes the ConPTY width', true);

      await shell(page, "Write-Output ('sleep-' + 'started'); Start-Sleep -Seconds 60");
      await page.until(`(${terminal}).includes('sleep-started')`, 'running command');
      const keyboard = keyboardOf(page);
      await keyboard.press('ControlLeft', true);
      await keyboard.press('KeyC', true);
      await keyboard.press('KeyC', false);
      await keyboard.press('ControlLeft', false);
      await page.until(`(${terminal}).split('sleep-started').slice(1).join('').includes('PS ')`, 'PowerShell returns to the prompt after Ctrl-C', 8000);
      await shell(page, "Write-Output ('interrupt-' + 'returned')");
      await page.until(`(${terminal}).includes('interrupt-returned')`, 'new command after interrupt', 8000);
      h.check('Ctrl-C interrupts the running command', true);

      const originalId = await waitFor(() => page.v(`(${device})?.terminals?.find(x => x.attached)?.id`), 'original terminal ID');
      await leave(page);
      await page.until(`(${device})?.terminals?.some(x => x.id === ${lit(originalId)} && !x.attached)`, 'the detached terminal');
      h.check('the computer page offers Terminal and Files', await page.eval(
        `!document.querySelector('.terminal-kept button') &&
        [...document.querySelectorAll(${lit(buttons)})].map(e => e.textContent).join('|') === ${lit([t('terminal.label'), t('files.label')].join('|'))}`));
      await enterWorkspace(page, 'terminal.label');
      await page.until(`(${terminal}).includes('interrupt-returned')`, 'replayed terminal output');
      h.check('leave keeps the terminal and Terminal replays it', true);

      await openViewPicker(page);
      h.check('the terminal panel marks the current terminal and ends with New terminal', await page.eval(
        `document.querySelector(${lit(terminalAction(originalId, 'terminal.current') + ':disabled')}) !== null &&
        document.querySelector(${lit(newTerminalButton)})?.textContent === ${q('terminal.new')}`));
      await clickLabel(page, newTerminalButton, t('terminal.new'));
      const secondId = await waitFor(() => page.v(
        `(${device})?.terminals?.find(x => x.attached && x.id !== ${lit(originalId)})?.id`), 'new terminal ID');
      await page.until(`document.querySelector(${lit(viewButton)}).textContent === ${q('terminal.numbered', { id: secondId })} &&
        (${terminal}).includes('PS ')`, 'new terminal prompt');
      await shell(page, "Write-Output ('second-' + 'terminal')");
      await page.until(`(${terminal}).includes('second-terminal')`, 'second terminal output');
      await openViewPicker(page);
      h.check('the numbered Terminal button expands the panel', await page.eval(
        `document.querySelector(${lit(viewButton)}).getAttribute('aria-expanded') === 'true' &&
        document.querySelector(${lit(viewButton + ' svg')}).getClientRects().length > 0`));
      await clickLabel(page, terminalAction(originalId, 'terminal.return'), t('terminal.return'));
      await page.until(`document.querySelector(${lit(viewButton)}).textContent === ${q('terminal.numbered', { id: originalId })} &&
        (${terminal}).includes('interrupt-returned')`, 'return to the original terminal');

      await switchView(page, 'files');
      await page.until('!!document.querySelector(".files-path [aria-current]")', 'Files opens');
      await pickTerminal(page, originalId);
      await page.until('(' + terminal + ').includes("interrupt-returned")', 'terminal restored from Files');
      h.check('the picker returns from Files to the same terminal', true);
      await switchView(page, 'files');
      await page.until('!!document.querySelector(".files-bar-managed") && !document.querySelector(".files-foot").hidden',
        'the indexed Files listing');
      h.check('Files opens in the user profile', await page.eval(
        `[...document.querySelectorAll('.files-path > button')].slice(1).map(e => e.textContent).join('\\\\').toLowerCase() === ${lit(realpathSync(home).toLowerCase())}`));
      await clickLabel(page, '.files-path button', '/');
      await page.until(`[...document.querySelectorAll('.files-name')].some(e => /^[A-Z]:$/.test(e.textContent))`, 'drive roots');
      h.check('the root lists drives and has no upload or drive mutation', await page.eval(
        `[...document.querySelectorAll('.files-bar button')].find(e => e.textContent === ${q('files.upload')}).disabled && !document.querySelector('.files-row .more')`));
      await clickLabel(page, '.files-path button', t('files.places'));
      await clickLabel(page, '.files-path .menu-item', t('files.enterPath'));
      await page.eval(`document.querySelector('.dialog input').value = ${lit(remote)}`);
      await clickLabel(page, '.dialog button', t('files.open'));
      await page.until(`document.querySelector('.files-path [aria-current]')?.textContent === ${lit('remote')}`, 'entered path');
      await page.until('!document.querySelector(".dialog") && !!document.querySelector(".files-foot:not([hidden])")', 'loaded typed folder');

      await page.eval('document.querySelector(".files-bar .more").click()');
      await clickLabel(page, '.menu:not([hidden]) .menu-item', t('files.mkdir'));
      await nameField(page, 'NUL.txt');
      await page.until(`document.querySelector('.dialog').textContent.includes(${q('files.error.invalid_name')})`, 'reserved name refusal');
      await nameField(page, 'folder');
      await page.until('!document.querySelector(".dialog")', 'new folder');
      await rowMenu(page, 'folder', 'common.rename');
      await nameField(page, 'renamed');
      await page.until('!document.querySelector(".dialog")', 'rename');
      h.check('new folder, reserved name refusal and rename', readdirSync(remote).includes('renamed'));
      writeFileSync(join(remote, 'renamed', 'child.txt'), 'nested test file');
      await rowMenu(page, 'renamed', 'files.delete');
      await page.until(`[...document.querySelectorAll('.dialog button')].some(e => e.textContent === ${q('files.deletePermanent')})`, 'delete options');
      const recycle = await page.eval(`[...document.querySelectorAll('.dialog button')].some(e => e.textContent === ${q('files.moveToRecycle')})`);
      if (recycle) {
        await clickLabel(page, '.dialog button', t('files.moveToRecycle'));
        await waitFor(() => !readdirSync(remote).includes('renamed'), 'Recycle Bin');
        h.check('the Recycle Bin accepts a non-empty folder', true);
        await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
          $bin = (New-Object -ComObject Shell.Application).NameSpace(10)
          $entry = $bin.Items() | Where-Object {
            $_.Name -eq 'renamed' -and $_.ExtendedProperty('System.Recycle.DeletedFrom') -eq $env:DESKWAY_TEST_RECYCLE_FROM
          } | Select-Object -First 1
          if ($null -eq $entry) { throw 'Recycled fixture was not found' }
          $entry.InvokeVerb('undelete')
        `], { ...env, DESKWAY_TEST_RECYCLE_FROM: remote });
        await waitFor(() => {
          try { return readFileSync(join(remote, 'renamed', 'child.txt'), 'utf8') === 'nested test file'; }
          catch { return false; }
        }, 'Recycle Bin restore');
        h.check('restoring from the Recycle Bin returns the nested file', true);
      } else {
        h.skip('the Recycle Bin accepts a non-empty folder', 'the isolated host did not report recycling for this volume');
      }
      const permanent = 'remove permanently';
      mkdirSync(join(remote, permanent));
      writeFileSync(join(remote, permanent, 'child.txt'), 'nested test file');
      await clickLabel(page, '.files-bar button', t('files.refresh'));
      await rowMenu(page, permanent, 'files.delete');
      await page.until(`[...document.querySelectorAll('.dialog button')].some(e => e.textContent === ${q('files.deletePermanent')})`, 'permanent delete option');
      await clickLabel(page, '.dialog button', t('files.deletePermanent'));
      if (recycle) await clickLabel(page, '.dialog button', t('files.deletePermanent'));
      await waitFor(() => !readdirSync(remote).includes(permanent), 'permanent delete');
      h.check('the separate confirmation permanently deletes a non-empty folder', true);

      const source = join(local, 'data.bin');
      const data = randomBytes(4 * 1024 * 1024);
      writeFileSync(source, data);
      const target = join(remote, 'data.bin');
      const verified = async (path, expected) => waitFor(() => {
        try { return sha256(readFileSync(path)) === sha256(expected); } catch { return false; }
      }, 'verified ' + path);
      const previewText = 'Preview on the unified session';
      writeFileSync(join(remote, 'switch.txt'), previewText);
      await clickLabel(page, '.files-bar button', t('files.refresh'));
      await rowMenu(page, 'switch.txt', 'files.preview');
      await page.until('document.querySelector(".preview-body pre")?.textContent === ' + lit(previewText), 'preview over file-content');
      await clickLabel(page, '.preview-top button', t('common.close'));

      // Pause the first pull after the host creates the job, and the upload after its first chunk.
      // Release both gates on Desktop so completion depends on the shared workspace staying active.
      await page.eval(`(() => {
        const send = RTCDataChannel.prototype.send;
        RTCDataChannel.prototype.send = function(data) {
          if (this.label === 'file-manager' && typeof data === 'string' && JSON.parse(data).t === 'job_next') {
            RTCDataChannel.prototype.send = send;
            window.releaseWorkspaceJob = () => send.call(this, data);
            return;
          }
          return send.call(this, data);
        };
      })()`);
      await rowMenu(page, 'switch.txt', 'files.compress');
      await page.until(`${title} === ${q('files.compress')}`, 'compress dialog');
      await clickLabel(page, '.dialog button', t('files.compress'));
      await page.until('typeof window.releaseWorkspaceJob === "function"', 'the host starts the zip job');
      await rowMenu(page, 'switch.txt', 'files.preview');
      await page.until('document.querySelector(".preview-body pre")?.textContent === ' + lit(previewText), 'preview before switching');
      await pauseUpload(page, 'data.bin');
      await upload(page, source);
      await waitFor(() => readdirSync(remote).some((name) => name.endsWith('.partial')
        && statSync(join(remote, name)).size > 0), 'upload active before switching');
      await page.eval(`window.workspaceBeforeSwitch = {
        peer: window.deskwayTestPeers.at(-1), transfers: document.querySelector('.stack > .transfer-list'),
        preview: document.querySelector('.preview-body pre'),
      }; true`);
      const peersBeforeSwitch = await page.v('window.deskwayTestPeers.length');
      await switchView(page, 'desktop');
      h.check('Desktop shows the same transfer cards while the upload and zip job are pending', await page.eval(`
        window.workspaceBeforeSwitch.transfers === document.querySelector('.stack > .transfer-list') &&
        window.workspaceBeforeSwitch.transfers.getBoundingClientRect().height > 0 &&
        window.workspaceBeforeSwitch.transfers.textContent.includes('data.bin')`));
      await page.eval('window.releaseWorkspaceUpload(); window.releaseWorkspaceJob(); true');
      await verified(target, data);
      await waitFor(() => {
        try { return readFileSync(join(remote, 'switch.txt.zip')).subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4])); }
        catch { return false; }
      }, 'zip job completes with Desktop visible');
      h.check('the upload and file-manager job complete while Desktop is visible', true);
      await switchView(page, 'files');
      h.check('Files returns on the same peer with one view button, the same preview and the same transfer cards', await page.eval(`
        window.deskwayTestPeers.length === ${lit(peersBeforeSwitch)} &&
        window.deskwayTestPeers.at(-1) === window.workspaceBeforeSwitch.peer &&
        document.querySelectorAll(${lit(viewButton)}).length === 1 &&
        document.querySelector(${lit(viewButton)}).textContent === ${q('files.label')} &&
        document.querySelector('.stack > .transfer-list') === window.workspaceBeforeSwitch.transfers &&
        document.querySelector('.preview-body pre') === window.workspaceBeforeSwitch.preview &&
        !document.querySelector('.preview-pane').hidden`));
      await clickLabel(page, '.preview-top button', t('common.close'));
      await page.eval('Object.defineProperty(window,"showSaveFilePicker",{value:undefined,configurable:true})');
      await page.until('!!navigator.serviceWorker.controller', 'the file stream service worker');
      await (await h.browserPage()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
      await rowMenu(page, 'data.bin', 'files.download');
      await verified(join(downloads, 'data.bin'), data);
      h.check('upload and download match SHA-256', true);

      const copies = join(remote, 'Copies');
      mkdirSync(copies);
      const copyNames = ['copy-one.txt', 'copy-two.txt'];
      for (const name of copyNames) {
        writeFileSync(join(remote, name), 'new ' + name);
        writeFileSync(join(copies, name), 'old ' + name);
      }
      await clickLabel(page, '.files-bar button', t('files.refresh'));
      await page.until(`document.querySelectorAll('.files-check').length >= ${lit(copyNames.length + 1)}`, 'copy selection rows');
      for (const name of copyNames) {
        await page.eval(`[...document.querySelectorAll('.files-check')].find(e => e.getAttribute('aria-label') === ${q('files.selectEntry', { name })}).click()`);
      }
      await clickLabel(page, '.files-selbar button', t('files.copyTo'));
      await page.until(`[...document.querySelectorAll('.folder-choice button')].some(e => e.textContent === ${lit('Copies')})`, 'folder-only picker');
      await clickLabel(page, '.folder-choice button', 'Copies');
      await page.until(`[...document.querySelectorAll('.files-picker-actions button')].some(e => e.textContent === ${q('files.copyHere')} && !e.disabled)`, 'target folder loaded');
      await clickLabel(page, '.files-picker-actions button', t('files.copyHere'));
      await page.until(`${title} === ${q('files.transfer.conflictTitle', { name: copyNames[0] })}`, 'copy conflict');
      await page.eval('document.querySelector(".dialog input[type=checkbox]").checked = true');
      await clickLabel(page, '.dialog button', t('files.transfer.replace'));
      for (const name of copyNames) await verified(join(copies, name), 'new ' + name);
      h.check('the folder picker copies the selection and reuses a confirmed conflict choice', true);

      const note = 'edit.txt';
      const notePath = join(remote, note);
      writeFileSync(notePath, '\ufeffbefore\r\n');
      await clickLabel(page, '.files-bar button', t('files.refresh'));
      await rowMenu(page, note, 'files.edit');
      await page.until('!!document.querySelector(".editor-text")', 'text editor');
      await page.eval(`(() => {
        const editor = document.querySelector('.editor-text');
        editor.value = ${lit('saved text\n')};
        editor.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      writeFileSync(notePath, 'changed on disk\r\n');
      await clickLabel(page, '.editor-bar button', t('common.save'));
      await page.until(`${title} === ${q('files.editorChanged')}`, 'text revision conflict');
      await clickLabel(page, '.dialog button', t('files.saveAnyway'));
      await verified(notePath, '\ufeffsaved text\r\n');
      h.check('text save confirms an external edit and keeps UTF-8 BOM and CRLF', true);
      await clickLabel(page, '.editor-bar button', t('common.close'));
      await page.until('!document.querySelector(".editor") && !!document.querySelector(".files-foot:not([hidden])")', 'editor closed');

      await rowMenu(page, 'Copies', 'files.download');
      const zipped = await waitFor(() => {
        try {
          const bytes = readFileSync(join(downloads, 'Copies.zip'));
          return bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4])) &&
            bytes.subarray(-22, -18).equals(Buffer.from([0x50, 0x4b, 5, 6]));
        } catch { return false; }
      }, 'streamed folder ZIP');
      h.check('a folder streams as a complete ZIP through Chromium\u2019s download manager', zipped);

      const tree = join(remote, 'Relay sample');
      mkdirSync(join(tree, 'empty'), { recursive: true });
      const relayData = randomBytes(512 * 1024 + 19);
      writeFileSync(join(tree, 'sample.bin'), relayData);
      await clickLabel(page, '.files-bar button', t('files.refresh'));
      await rowMenu(page, 'Relay sample', 'files.send');
      await clickLabel(page, '.folder-choice button', relayComputer);
      await page.until(`[...document.querySelectorAll('.folder-choice button')].some(e => e.textContent === ${lit('Relay target')})`, 'relay folder picker');
      await clickLabel(page, '.folder-choice button', 'Relay target');
      await page.until(`[...document.querySelectorAll('.files-picker-actions button')].some(e => e.textContent === ${q('files.sendHere')} && !e.disabled)`, 'relay destination selected');
      await clickLabel(page, '.files-picker-actions button', t('files.sendHere'));
      await verified(join(relayDirectory, 'Relay sample', 'sample.bin'), relayData);
      h.check('the browser relays verified bytes and an empty folder to a second admitted host',
        statSync(join(relayDirectory, 'Relay sample', 'empty')).isDirectory());

      writeFileSync(source, 'replaced');
      await upload(page, source);
      await page.until(`${title} === ${q('files.transfer.conflictTitle', { name: 'data.bin' })}`, 'upload collision');
      await clickLabel(page, '.dialog button', t('files.transfer.replace'));
      await verified(target, 'replaced');
      const skipFolder = join(local, 'skip');
      mkdirSync(skipFolder);
      const skippedSource = join(skipFolder, 'data.bin');
      writeFileSync(skippedSource, 'skipped');
      await upload(page, skippedSource);
      await page.until(`${title} === ${q('files.transfer.conflictTitle', { name: 'data.bin' })}`, 'second collision');
      await clickLabel(page, '.dialog button', t('files.transfer.skip'));
      await page.until(`!document.querySelector('.dialog')`, 'Skip closes the dialog');
      h.check('Replace publishes the new bytes and Skip preserves them', readFileSync(target, 'utf8') === 'replaced');

      const large = randomBytes(65 * 1024 * 1024 + 137);
      const largeName = 'stream.bin';
      writeFileSync(join(remote, largeName), large);
      await clickLabel(page, '.files-bar button', t('files.refresh'));
      await rowMenu(page, largeName, 'files.download');
      // A debug host can stream steadily below 500 KiB/s. Reject a stall without
      // making the byte-for-byte check depend on a particular transfer rate.
      let lastSize = 0;
      let movingSince = Date.now();
      const identical = await waitFor(() => {
        try {
          const completed = readFileSync(join(downloads, largeName));
          if (completed.length === large.length) return completed.equals(large);
          throw new Error('The completed download has an unexpected length');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        let size = 0;
        try { size = statSync(join(downloads, largeName + '.crdownload')).size; }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (size > lastSize) {
          lastSize = size;
          movingSince = Date.now();
        }
        if (Date.now() - movingSince > 60000) throw new Error('The streamed host download stopped advancing');
        return false;
      }, 'the streamed host download', 360000).catch(async (error) => {
        const jobs = await page.eval('document.querySelector(".stack > .transfer-list")?.textContent || ""');
        const pending = readdirSync(downloads).map((name) => [name, statSync(join(downloads, name)).size]);
        throw new Error([error.message, jobs, ...pending.map(([name, size]) => name + ': ' + size)].join('\n'));
      });
      h.check('the host streams a download above 64 MiB byte for byte', identical, String(large.length));

      const resume = join(local, 'resume.bin');
      writeFileSync(resume, data);
      await pauseUpload(page, 'resume.bin');
      await page.eval(`(() => {
        const create = RTCPeerConnection.prototype.createDataChannel;
        RTCPeerConnection.prototype.createDataChannel = function(label, ...args) {
          const channel = create.call(this, label, ...args);
          if (label === 'file-transfer') channel.addEventListener('message', ({data}) => {
            if (typeof data === 'string') {
              const m = JSON.parse(data);
              if (m.t === 'ready') window.resumeOffset = m.offset;
            }
          });
          return channel;
        };
      })()`);
      await upload(page, resume);
      const staged = await waitFor(() => {
        const partial = readdirSync(remote).find((name) => name.endsWith('.partial'));
        return partial && statSync(join(remote, partial)).size;
      }, 'partially staged upload');
      await page.eval('window.workspacePeer = window.deskwayTestPeers.at(-1); window.workspaceSession = document.querySelector(".session")');
      const sameSession = `document.querySelector('.session') === window.workspaceSession &&
        window.deskwayTestPeers.at(-1) === window.workspacePeer`;
      const accessCard = "document.querySelector('.workspace-access:not([hidden])')";
      writeFileSync(lock, 'locked');
      await page.until(`(${device})?.workspace_access === 'locked' &&
        ${accessCard}?.textContent.includes(${q('workspace.locked')})`, 'lock shows the workspace access card');
      h.check('the locked workspace keeps its Files view and peer', await page.eval(
        `${sameSession} && document.querySelector('.session').dataset.view === 'files'`));
      writeFileSync(lock, 'ready');
      await page.until(`!(${device})?.workspace_access && !${accessCard}`, 'workspace access restored in Files');
      await page.eval('window.releaseWorkspaceUpload(); true');
      await verified(join(remote, 'resume.bin'), data);
      h.check('unlock resumes the upload on the same peer at its recorded offset', await page.eval(
        `${sameSession} && document.querySelector('.session').dataset.view === 'files' && window.resumeOffset === ${lit(staged)}`));
      await pickTerminal(page, originalId);
      await page.until(`(${terminal}).includes('interrupt-returned')`, 'kept terminal survived lock');
      await page.until(`document.querySelector(${lit(viewButton)}).textContent === ${q('terminal.numbered', { id: originalId })}`, 'original terminal selected');
      await pickTerminal(page, secondId);
      await page.until(`(${terminal}).includes('second-terminal')`, 'second terminal survived lock');
      h.check('both terminals survive the lock', true);

      const pane = localChannel = h.terminalPipe(home);
      const outcomes = [];
      const link = { get readyState() { return pane.readyState; }, send: pane.send, close: pane.close };
      let output = '';
      const attach = (start) => {
        const decoder = new TextDecoder();
        output = '';
        const stream = new TerminalChannel(link, (bytes, consumed) => {
          output += decoder.decode(bytes, { stream: true });
          consumed();
        }, (message) => outcomes.push(message));
        startProgram(stream);
      };
      pane.onopen = () => pane.send(JSON.stringify({ t: PaneMsg.BIND, id: originalId, rows: 24, cols: 80 }));
      pane.onmessage = (event) => {
        const message = typeof event.data === 'string' ? JSON.parse(event.data) : null;
        if (message?.t === PaneMsg.ATTACH_READY) attach((stream) => stream.size(24, 80, message.id));
        else if (message?.t !== PaneMsg.BOUND) link.onmessage?.(event);
      };
      await waitFor(() => outcomes.some(m => m.t === 'opened' && m.id === originalId), 'local pane opens the free shell');
      await page.until(`(${device})?.terminals?.some(x => x.id === ${lit(originalId)} && x.attached && x.here)`, 'terminal attached at the computer');
      await takeFromPicker(page, originalId);
      await waitFor(() => outcomes.some(m => m.t === 'detached' && m.reason === 'taken'), 'local stream loses the attachment');
      await page.until(`(${terminal}).includes('interrupt-returned')`, 'browser takes the terminal and gets its replay');
      await switchView(page, 'files');
      await waitFor(() => outcomes.filter(m => m.t === 'opened' && m.id === originalId).length === 2
        && output.includes('interrupt-returned'), 'the same pane reattaches and replays on release');
      h.check('leaving the browser terminal returns the bound pane', true);

      await takeFromPicker(page, originalId);
      await waitFor(() => outcomes.filter(m => m.t === 'detached').length === 2, 'browser attaches again');
      const holderRev = await waitFor(() => panel.statuses.at(-1)?.terminals?.find(row =>
        row.id === originalId && row.attached && !row.here)?.holder_rev, 'current holder revision');
      attach((stream) => stream.start({ t: PaneMsg.TAKE, id: originalId, holder_rev: holderRev, rows: 24, cols: 80 }));
      await waitFor(() => outcomes.filter(m => m.t === 'opened' && m.id === originalId).length === 3, 'local pane takes its shell back');
      await page.until(`document.querySelector('.view-panel')?.textContent.includes(${q('terminal.takenHere', { id: originalId })}) && !!s && s.info().connection === 'connected'`, 'browser sees terminal takeover without losing its session');
      h.check('the local terminal and browser can take the same shell in both directions', true);
      await clickLabel(page, terminalAction(secondId, 'terminal.return'), t('terminal.return'));
      await page.until(`(${terminal}).includes('second-terminal')`, 'browser returns to the second terminal');
      localChannel.close();
      await leave(page, true);

      await host.stop();
      await page.until(`!(${device})?.online`, 'host stopped');
      host = startProgram(hostExe, ['net', '--dev', '--view-only'], env);
      await page.until(`(${device})?.workspace_access === 'view_only'`, 'view-only status');
      h.check('view-only host offers neither action', await page.eval(`!document.querySelector('.computer-actions') &&
        [...document.querySelectorAll('.notice')].some(e => e.textContent === ${q('audit.code.view_only')})`));
    } catch (error) {
      throw new Error([error.message, error.cause?.message, host?.log, agent?.log, relayHost?.log, server.log].filter(Boolean).join('\n'));
    } finally {
      panel?.close();
      localChannel?.close();
      await agent?.stop();
      await host?.stop();
      await relayHost?.stop();
      await server?.stop();
    }
  },
};
