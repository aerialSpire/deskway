// An AI client on the test computer, as a person and their AI client meet it
// (docs/architecture.md, "AI control"): `deskway login`, without the password, is refused until "Add an AI
// client" has copied its prompt (the program to download, with its SHA-256, as the server has it);
// then it waits, and the page asks for the code shown by the named client. Signed out,
// it signs in again with its key alone; "My devices" tags it AI, and the computer's page
// has an "Allow AI control" choice, off until the person allows more. A call
// before that is refused (ai_off) and after it is answered, as far as the level goes, which the
// person raises to Full; the page says the AI client is working, and pauses it; turning the switch
// off ends it again. What each side decides is tested where it
// is decided (auth, signal, the server's tests); this area checks only what a person sees and
// that the pieces meet.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { sleep, clipboardStub, t, q, lit, fixed, waitFor, aiChoice, aiPicker, aiSays } from './harness.mjs';
import { keyCode } from '../../web/static/js/core/auth-messages.js';
import { listen } from '../ports.mjs';

const exeOf = (h) => join(dirname(h.opts.hostExe), process.platform === 'win32' ? 'deskway.exe' : 'deskway');

// Runs deskway with its own folder; resolves with its exit code and what it printed. One that
// takes longer than `ms` is ended, and says so.
function deskway(h, home, args, input = '', ms = 120000) {
  const p = spawn(exeOf(h), args, { env: { ...process.env, DESKWAY_CLI_HOME: home }, windowsHide: true });
  const out = { stdout: '', text: '', code: null };
  p.stdout.setEncoding('utf8').on('data', (d) => { out.stdout += d; out.text += d; });
  p.stderr.setEncoding('utf8').on('data', (d) => { out.text += d; });
  const timer = setTimeout(() => { out.text += `
(ended after ${ms} ms)`; p.kill(); }, ms);
  out.done = new Promise((res) => p.on('close', (code) => { clearTimeout(timer); out.code = code; res(out); }));
  p.stdin.end(input);
  return out;
}

// An AI client's MCP server kept open, as an AI client runs it while it works: what holds a
// computer. `call` sends one tool call and waits for its answer; `close` ends it as a client
// closing would.
function mcpOpen(h, home) {
  const p = spawn(exeOf(h), ['mcp'], { env: { ...process.env, DESKWAY_CLI_HOME: home }, windowsHide: true });
  let out = '';
  let id = 0;
  p.stdout.on('data', (d) => { out += d; });
  const call = async (name, args) => {
    id += 1;
    p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })}\n`);
    return waitFor(() => out.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((m) => m && m.id === id), `the answer to ${name}`, 60000);
  };
  const close = () => new Promise((res) => { p.on('close', res); p.stdin.end(); });
  return { call, close };
}

export const area = {
  name: 'ai',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    const home = mkdtempSync(join(tmpdir(), 'deskway-ai-'));
    const host = await h.computer(a);
    const computer = host.name;
    const win = host.os === 'windows';

    const signIn = () => deskway(h, home, ['login', '--server', h.opts.url, '--user', h.opts.user, '--name', 'Claude E2E']);

    // Before anyone opened the account to AI sign-ins, one is refused, and says where to go.
    const early = await signIn().done;
    h.check('an AI sign-in before the prompt was copied is refused, saying where to go', early.code !== 0 && early.text.includes('Add an AI client'), early.text.trim());

    // The server hands out the program it has, here the one this test built, as Windows x64.
    const exe = join(dirname(h.opts.hostExe), process.platform === 'win32' ? 'deskway.exe' : 'deskway');
    const clients = join(dirname(h.opts.serverState), 'clients');
    mkdirSync(clients, { recursive: true });
    copyFileSync(exe, join(clients, 'deskway-windows-x64.exe'));
    const sha = createHash('sha256').update(readFileSync(exe)).digest('hex');

    // "Add an AI client", from "My devices": the prompt names this server, the account and the program
    // with its hash; copying it starts the 10 minutes. This computer's clipboard is stubbed.
    await a.v(`d.show('devices')`);
    const pending = {
      id: 'dialog-approval', label: 'AI test', ip: '127.0.0.1',
      created: Math.floor(Date.now() / 1000),
      device: { role: 'ai', name: 'AI test', cred: 'test-credential', alg: -7, key: 'first key' },
    };
    const saying = (approvals) => `d.serverSays(${lit({ type: 'approvals', approvals })})`;
    const sendApprovals = (approvals) => a.v(saying(approvals));
    await sendApprovals([pending]);
    await a.until(`!!document.querySelector('.dialog input')`, 'the AI approval dialog');
    const dialogCode = await keyCode(pending.device.key);
    await a.eval(`(() => {
      const input = document.querySelector('.dialog input');
      input.value = ${lit(dialogCode)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await a.until(`document.querySelector('.dialog button.primary')?.disabled === false`, 'the original key enables approval');
    // In one step: the server's own list, without this request, may arrive at any other moment.
    // And in the open layer: a dialog that closed fades out beside it.
    const left = await a.v(`(() => {
      ${saying([{ ...pending, device: { ...pending.device, key: 'different key' } }])};
      ${saying([pending])};
      return [...document.querySelectorAll('#dialog-root :is([role="status"]:not([hidden]), button)')].map((e) => e.textContent);
    })()`);
    h.check('a changed approval key leaves Deny even if the original key comes back', left.join() === [t('approve.aiChanged'), t('common.deny')].join(), left.join());
    await sendApprovals([]);

    await a.until(`!!document.querySelector('button.list-row')`, 'Add an AI client in My devices');
    await a.eval(`document.querySelector('button.list-row').click()`);
    await a.until(`!!document.querySelector('[data-ai-mode="remote"]')`, 'the two connection choices');
    const me = await a.eval(`fetch('/api/me').then((r) => r.json())`);
    const windowUntil = () => a.eval(`fetch('/api/ai/window').then((r) => r.json()).then((w) => w.until)`);
    const before = await windowUntil();
    await clipboardStub(a);
    const remote = '[data-ai-mode="remote"]';
    if (me.remote_mcp) {
      await a.clickText(`${remote} button`, t('remote.copyAddress'), { exact: true });
      await a.until(`document.querySelector('${remote} .btn.primary').textContent === ${q('aiclient.copied')}`, 'the remote address copied');
      h.check('the copied remote address is the one in My devices', await a.eval(`window.__clip.writes.at(-1)?.[1] === ${lit(me.remote_mcp)}`));
    } else {
      const reason = me.local_mode ? 'remote.disabledLan' : me.admin ? 'remote.disabledAdmin' : 'remote.disabledMember';
      h.check('the unavailable remote option explains why and has no copy button',
        await a.eval(`document.querySelector('${remote}').textContent.includes(${q(reason)}) && !document.querySelector('${remote} .btn.primary')`));
    }
    h.check('the remote option leaves the local sign-in window unchanged', await windowUntil() === before);
    await a.shot('web-ai-client', 1440, 900);
    await a.shot('web-ai-client-phone', 390, 844);
    await a.metrics(1440, 900);
    await a.clickText('[data-ai-mode="local"] .card-open', t('aiclient.local'), { exact: true });
    await a.until(`!!document.querySelector('.ai-prompt-text')`, 'the prompt');
    const promptText = await a.eval(`document.querySelector('.ai-prompt-text').textContent`);
    h.check('the prompt names the server, the account, the program and its SHA-256, and no password',
      promptText.includes(`--server ${h.opts.url}`) && promptText.includes(`--user ${h.opts.user}`) && promptText.includes(`${h.opts.url}/download/deskway-windows-x64.exe`) && promptText.includes(sha) && !promptText.includes(h.opts.password), promptText.slice(0, 200));
    h.check('before copying, the page says the 10 minutes start with it', await a.eval(`!document.querySelector('.ai-wait')`));
    const served = await (await fetch(`${h.opts.url}/download/deskway-windows-x64.exe`)).arrayBuffer();
    h.check('the program downloads as it is listed', createHash('sha256').update(Buffer.from(served)).digest('hex') === sha);
    await a.clickText('[data-ai-mode="local"] .btn.primary', t('aiclient.copy'), { exact: true });
    await a.until(`!!document.querySelector('.ai-wait')`, 'waiting for the AI to sign in');
    h.check('copying the install prompt opens the local sign-in window', await windowUntil() > before);
    h.check('copying puts the prompt on the clipboard and starts the 10 minutes', await a.eval(`window.__clip.writes.some(([k, t]) => k === 'text' && t === document.querySelector('.ai-prompt-text').textContent) && /9:5\\d|10:00/.test(document.querySelector('.ai-wait').textContent)`));

    const login = signIn();
    const code = await waitFor(() => login.text.match(/Approval code: ([A-Z0-9-]{19})/)?.[1], "the client's code");
    const input = "document.querySelector('.ai-request input')";
    const approve = "document.querySelector('.ai-request button.primary')";
    await a.until('!!' + input, 'the AI client asking on the page');
    h.check('the page asks for the AI client by name and requires the code', await a.eval(
      "document.querySelector('.ai-request').textContent.includes('Claude E2E') && !document.querySelector('.overlay:not(.dialog-leaving)') && " + approve + '.disabled'));
    const enter = (value) => a.eval(`(() => { const input = ${input}; input.value = ${lit(value)};
      input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await enter('wrong');
    h.check('an incorrect code keeps Approve disabled', await a.eval(approve + '.disabled'));
    await enter(code.toLowerCase().replace(/-/g, ' ').replace(/1/g, 'l').replace(/0/g, 'o'));
    await a.until('!' + approve + '.disabled', 'the client code enables Approve');
    await a.shot('web-ai-approve', 1440, 900);
    await a.shot('web-ai-approve-phone', 390, 844);
    await a.metrics(1440, 900);
    await a.clickText('.ai-request button', t('common.approve'), { exact: true });
    await login.done;
    h.check('the client is signed in once approved', login.code === 0, login.text.trim().split('\n').pop());
    await a.until(`document.querySelector('.dialog h2')?.textContent.includes(${q('approve.addedTitle')})`, 'added');
    await a.clickText('.dialog button', t('common.gotIt'));

    // Signed out, it signs in again with its key alone: nobody approves, no window needed.
    await deskway(h, home, ['logout']).done;
    const again = await signIn().done;
    h.check('an approved AI client signs in again with its key alone', again.code === 0 && !again.text.includes('Approval code:'), again.text.trim());

    // "My devices" tags the AI client. The AI tool holds the computer's permissions.
    await a.v(`d.show('devices')`);
    await a.until(`[...document.querySelectorAll('.list-row')].some((r) => r.textContent.includes('Claude E2E') && r.textContent.includes(${q('devices.tagAI')}))`, 'the AI client in Controllers');
    h.check('My devices lists the client with the local AI client tag', true);
    await a.v(`d.show('detail', ${lit(h.hostId)})`);
    await a.until(`!!document.querySelector('[data-access-browser=${lit(h.hostId)}]')`, "the computer's page");
    // A choice that lets AI do more is asked about first.
    const allowAI = async (level, picture) => {
      await a.eval(`${aiPicker(h.hostId)}.click()`);
      await a.eval(`${aiChoice(level)}.click()`);
      await a.until(`document.querySelector('.dialog h2')?.textContent.includes(${lit(fixed('devices.aiOnTitle'))})`, 'the confirmation');
      await a.shot(picture, 1440, 900);
      await a.clickText('.dialog button', t('devices.allow'));
      await a.until(aiSays(h.hostId, level), `AI control at ${level}`);
    };
    await a.until(`!!${aiPicker(h.hostId)}`, 'AI control in the computer detail page');
    h.check('the computer has an Allow AI control choice, off', await a.eval(aiSays(h.hostId, 'off')));
    await a.shot('web-detail-ai-off', 1440, 900);

    // This AI client runs on the test computer, and its list of computers says which one that is.
    const mine = await waitFor(async () => {
      const o = await deskway(h, home, ['devices']).done;
      try { return JSON.parse(JSON.parse(o.text).content[0].text).find((c) => c.this_device); } catch { return null; }
    }, 'the computer this AI client runs on', 30000);
    h.check("the AI client's computers list marks the one it runs on", mine.name === computer, JSON.stringify(mine));
    h.check('a computer as new as the AI client lacks none of its tools, but simulators, which only a Mac runs',
      (mine.missing_tools ?? []).every((name) => name === 'virtual_devices'), JSON.stringify(mine));

    const call = () => deskway(h, home, ['call', computer, 'device_info']).done;
    let r = await call();
    h.check('before it is turned on, a call is refused as ai_off', r.code !== 0 && r.text.includes('ai_off'), r.text.slice(0, 120));

    // Turned on (asked first), the same call is answered by the computer.
    await allowAI('basic', 'web-ai-on-confirm');
    h.check('AI control is on once confirmed, and browsers may still open the computer',
      await a.eval(`document.querySelector('[data-access-browser=${lit(h.hostId)}]')?.getAttribute('aria-checked') === 'true'`));
    await a.shot('web-detail-ai-on', 1440, 900);
    await a.shot('web-detail-ai-on-phone', 390, 844);
    await a.metrics(1440, 900);
    await sleep(500);
    r = await call();
    h.check('once on, the computer answers the AI client', r.code === 0 && r.text.includes(`"name": ${JSON.stringify(computer)}`), r.text.slice(0, 160));
    const display = host.displays?.find((d) => d.primary) ?? host.displays?.[0];
    r = await deskway(h, home, ['call', computer, 'screenshot', JSON.stringify({ max_width: 640, display: display?.id })]).done;
    const shot = r.code === 0 ? JSON.parse(r.stdout) : null;
    const picture = shot?.structuredContent;
    h.check('a screenshot comes back as a JPEG of the reported display, up to 640 pixels wide',
      !!display && shot?.content?.[0]?.mimeType === 'image/jpeg' && picture?.display === display.id &&
      picture.width > 0 && picture.width === Math.min(640, display.w) && picture.height > 0, r.text.slice(0, 120));
    // The workspace: a command and its output, a program that runs on past its call, and a file
    // written, read back and deleted in this test's own folder.
    const tool = async (name, args) => {
      const o = await deskway(h, home, ['call', computer, name, JSON.stringify(args)]).done;
      try {
        const answer = JSON.parse(o.stdout);
        if (answer.isError === true) return { ok: false, v: {}, error: answer.structuredContent?.error, text: o.text };
        return { ok: o.code === 0, v: JSON.parse(answer.content[0].text), text: o.text };
      } catch { return { ok: false, v: {}, text: o.text }; }
    };
    // Basic takes the screen, not commands. Full does, with administrator rights: then a run as an administrator runs
    // with them, or says there are none to use here (a host not elevated).
    r = await deskway(h, home, ['run', computer, 'echo x']).done;
    h.check('at Basic a command is refused as not_allowed', r.code !== 0 && r.text.includes('not_allowed'), r.text.slice(0, 160));
    await allowAI('full', 'web-ai-full-confirm');
    await a.until(`d.devices().find((c) => c.id === ${lit(h.hostId)}).ai.level === 'full'`, 'the computer at level Full');
    await a.shot('web-detail-ai-full', 1440, 900);
    const elevatedRun = { command: win ? 'Write-Output x' : 'echo x', elevated: true };
    let res;
    const allowedRun = 'allowed, a run as an administrator runs, or says there are no administrator rights here';
    if (host.os === 'macos') {
      h.skip(allowedRun, 'macOS waits for a password in a system prompt');
    } else {
      await sleep(500);
      res = await tool('run', elevatedRun);
      h.check(allowedRun, (res.ok && res.v.exit_code === 0) || res.error === 'elevation_unavailable', res.text.slice(0, 160));
    }
    res = await tool('run', { command: win ? 'Write-Output deskway-e2e' : 'echo deskway-e2e' });
    h.check('run answers with what the command printed', res.ok && res.v.exit_code === 0 && res.v.output.includes('deskway-e2e'), res.text.slice(0, 160));
    res = await tool('run', { command: win ? 'Start-Sleep 600' : 'sleep 600', wait_ms: 200 });
    const slow = res.v.id;
    h.check('a program that takes longer runs on, with an id', res.ok && res.v.running === true && Number.isInteger(slow), res.text.slice(0, 160));
    res = await tool('proc_list', {});
    h.check('proc_list shows it running', res.ok && res.v.some((p) => p.id === slow && p.running), res.text.slice(0, 160));
    res = await tool('proc_kill', { id: slow });
    h.check('proc_kill ends it', res.ok && res.v.running === false, res.text.slice(0, 160));
    // A shell in a terminal: typed into, read back without its control sequences, and left.
    res = await tool('proc_start', {});
    const shell = res.v.id;
    h.check('proc_start starts a shell in a terminal', res.ok && res.v.running === true && Number.isInteger(shell), res.text.slice(0, 160));
    res = await tool('proc_write', { id: shell, text: win ? "Write-Output ('deskway' + '-pty')" : "echo deskway-pty", keys: ['enter'] });
    let seen = '';
    for (let at = res.v.next, i = 0; res.ok && !seen.includes('deskway-pty') && i < 10; i++) {
      const r2 = await tool('proc_read', { id: shell, from: at, wait_ms: 2000 });
      seen += r2.v.output || '';
      at = r2.v.next;
    }
    h.check('proc_write types into it and proc_read reads its answer, plain', seen.includes('deskway-pty') && !seen.includes(''), JSON.stringify(seen.slice(-160)));
    res = await tool('proc_kill', { id: shell });
    h.check('a terminal program ends like any other', res.ok && res.v.running === false, res.text.slice(0, 160));
    // A Deskway terminal from opening to closing: people see it, and it outlives the AI client that opened it.
    const opener = mcpOpen(h, home);
    const work = async (name, args) => {
      const { result } = await opener.call(name, { device: computer, ...args });
      const text = result?.content?.[0]?.text ?? '';
      try { return { ok: !result.isError, v: JSON.parse(text), text }; } catch { return { ok: false, v: {}, text }; }
    };
    res = await work('terminal_open', { cwd: home });
    const { terminal } = res.v;
    h.check('terminal_open opens a terminal and holds it', res.ok && !!terminal && res.v.yours === true, res.text.slice(0, 200));
    res = await work('terminal_rename', { terminal, name: 'e2e work' });
    h.check('terminal_rename names it', res.ok && res.v.name === 'e2e work', res.text.slice(0, 200));
    res = await work('terminal_write', { terminal, text: win ? "Write-Output ('deskway' + '-term')" : "echo deskway'-term'", keys: ['enter'] });
    seen = '';
    for (let at = res.v.next, i = 0; res.ok && !seen.includes('deskway-term') && i < 10; i++) {
      const read = await work('terminal_read', { terminal, mode: 'output', from: at, wait_ms: 2000 });
      seen += read.v.output || '';
      at = read.v.next;
    }
    h.check('terminal_write types into it and terminal_read reads its answer', seen.includes('deskway-term'), JSON.stringify(seen.slice(-160)));
    await opener.close();
    res = await tool('terminal_list', {});
    h.check('terminal_list lists it by its name after that client left',
      res.ok && res.v.some((row) => row.terminal === terminal && row.name === 'e2e work'), res.text.slice(0, 200));
    res = await tool('terminal_close', { terminal, take: true, force: true });
    h.check('terminal_close closes it', res.ok, res.text.slice(0, 200));
    res = await tool('terminal_list', {});
    h.check('a closed terminal is gone from the list', res.ok && !res.v.some((row) => row.terminal === terminal), res.text.slice(0, 200));
    const file = join(home, 'e2e.txt');
    res = await tool('fs_write', { path: file, text: '你好, deskway' });
    res = res.ok && await tool('fs_read', { path: file });
    h.check('a file written is read back', res.ok && res.v.text === '你好, deskway', res.text?.slice(0, 160));
    // A file of 1.5 MB, not text, there and back: in pieces, the same bytes at both ends.
    const bytes = Buffer.from(Array.from({ length: 1572864 + 7 }, (_, i) => (i * 31) % 251));
    const [src, there, back] = ['copy-src.bin', 'copy-there.bin', 'copy-back.bin'].map((n) => join(home, n));
    writeFileSync(src, bytes);
    res = await tool('copy_to', { from: src, to: there });
    h.check('copy_to copies a file there, checked by SHA-256', res.ok && res.v.bytes === bytes.length && /^[0-9a-f]{64}$/.test(res.v.sha256), res.text.slice(0, 200));
    res = await tool('copy_from', { from: there, to: back });
    h.check('copy_from copies it back, the same bytes', res.ok && readFileSync(back).equals(bytes), res.text.slice(0, 200));
    res = await tool('fs_delete', { path: file });
    res = await tool('fs_stat', { path: file });
    h.check('a file deleted is gone', !res.ok && res.text.includes('not_found'), res.text.slice(0, 160));
    // A tunnel to a web server on the computer's loopback, for as long as the AI client that
    // asked stays open: 3 MB through it, the same bytes; a port nothing listens on is refused.
    const body = Buffer.from(Array.from({ length: 3 << 20 }, (_, i) => (i * 7) % 256));
    const web = createServer((_, res) => res.end(body));
    const webPort = await listen(web);
    const tunneller = mcpOpen(h, home);
    const tunnels = async () => (await tunneller.call('tunnel_list', { device: computer })).result?.structuredContent?.result;
    const tr = await tunneller.call('tunnel', { device: computer, port: webPort });
    const tv = (() => { try { return JSON.parse(tr.result.content[0].text); } catch { return {}; } })();
    h.check("tunnel answers with a local port for the computer's", !tr.result?.isError && Number.isInteger(tv.local_port), JSON.stringify(tr).slice(0, 160));
    const got = Number.isInteger(tv.local_port) ? Buffer.from(await (await fetch(`http://127.0.0.1:${tv.local_port}/`)).arrayBuffer()) : Buffer.alloc(0);
    h.check('a connection through it reaches the program there, all its bytes', got.equals(body), `${got.length} of ${body.length} bytes`);
    const listed = await tunnels();
    h.check('tunnel_list shows it', listed?.some((row) => row.local_port === tv.local_port && row.port === webPort), JSON.stringify(listed));
    await tunneller.call('tunnel_close', { device: computer, local_port: tv.local_port });
    const refused = await fetch(`http://127.0.0.1:${tv.local_port}/`).then(() => false, () => true);
    const remaining = await tunnels();
    h.check('tunnel_close closes it: nothing answers there and it is off the list', refused && remaining?.length === 0, JSON.stringify(remaining));
    await tunneller.close();
    web.close();
    res = await tool('tunnel', { port: 1 });
    h.check('a port nothing listens on is refused', !res.ok && res.text.includes('not_found'), res.text.slice(0, 160));
    // Waiting on the screen, and what is open and installed (read only: nothing is touched).
    res = await tool('wait_for', { until: 'change', timeout_ms: 500 });
    h.check('wait_for says whether the display changed in time', res.ok && typeof res.v.met === 'boolean' && res.v.until === 'change' && res.v.waited_ms >= 0, res.text.slice(0, 160));
    res = await tool('windows', {});
    h.check('windows lists the windows open, in screen coordinates', res.ok && Array.isArray(res.v) && res.v.every((w) => Number.isInteger(w.id) && typeof w.title === 'string' && Number.isInteger(w.x) && w.pid > 0), res.text.slice(0, 160));
    const open = res.ok && res.v[0];
    if (open) {
      res = await tool('ui_tree', { window: open.id, depth: 3, max_nodes: 50 });
      h.check("ui_tree reads a window's controls", res.ok && typeof res.v.root.role === 'string' && typeof res.v.root.id === 'string' && typeof res.v.truncated === 'boolean', res.text.slice(0, 160));
    }
    res = await tool('app_list', {});
    h.check('app_list names the apps the person can open', res.ok && res.v.length > 0 && res.v.every((a) => a.name && a.path), res.text.slice(0, 160));
    // Use out-of-bounds coordinates and absent targets so a controllable desktop stays undisturbed.
    const viewOnly = host.workspace_access === 'view_only' || !host.caps?.includes('input');
    for (const [name, args] of [
      ['click', { x: -1, y: -1 }],
      ['app_open', { name: join(home, 'missing-app') }],
      ['window_act', { id: 0, action: 'minimize' }],
      ['app_quit', { name: basename(home) }],
      ['ui_act', { window: 0, element: '1', action: 'invoke' }],
    ]) {
      res = await tool(name, args);
      const answered = res.ok || typeof res.error === 'string';
      const refused = !res.ok && res.error === 'view_only';
      h.check(`AI ${name} ${viewOnly ? 'is refused as view_only' : 'gets an answer other than view_only'}`, answered && refused === viewOnly, res.text.slice(0, 120));
    }

    // The computer's record of what AI clients did, read back: this client's runs, newest first,
    // a page at a time.
    res = await tool('audit_read', { tool: 'run', limit: 2 });
    const recs = res.ok ? res.v.calls : [];
    h.check('audit_read reads back the calls made here, newest first, a page at a time', recs.length === 2 && res.v.total > 2 && recs.every((x) => x.tool === 'run' && x.client === 'Claude E2E' && x.result) && recs[0].at >= recs[1].at && res.v.tools.includes('screenshot'), res.text.slice(0, 200));
    // ...and in the computer detail page, narrowed by tool.
    await a.v(`d.show('detail', ${lit(h.hostId)})`);
    await a.until(`!!document.querySelector('.audit .heading-toggle')`, 'the AI activity heading');
    await a.eval(`document.querySelector('.audit .heading-toggle').click()`);
    const rows = `[...document.querySelectorAll('.audit .audit-call')]`;
    await a.until(`${rows}.length > 3`, 'the AI record in the computer detail page', 20000);
    h.check('the computer detail page lists the AI calls made on the computer', true, await a.eval(`${rows}.length`));
    h.check('the permissions show the level chosen and the way to add an AI client', await a.eval(`${aiSays(h.hostId, 'full')} && [...document.querySelectorAll('.detail-ai button.list-row')].some((b) => b.textContent.includes(${q('devices.addAI')}))`));
    await a.shot('ai-activity-wide', 1440, 900);
    await a.eval(`document.querySelector('.audit').scrollIntoView()`);
    await a.shot('ai-activity-records', 1440, 900);
    await a.eval(`document.querySelector('.audit').scrollIntoView()`);
    await a.shot('ai-activity-phone', 390, 844);
    await a.metrics(1440, 900);
    await a.eval(`window.scrollTo(0, 0)`);
    const tools = `button[aria-label="${t('audit.tool')}"]`;
    await a.eval(`document.querySelector(${lit(tools)}).click()`);
    await a.clickText('.audit [role=menuitemradio]', 'run', { exact: true });
    await a.until(`${rows}.length > 0 && ${rows}.every((r) => r.querySelector('.col-tool').textContent === 'run')`, 'only run calls', 20000);
    h.check('choosing a tool shows only its calls', true);
    // A call opens in place to what was recorded of it: its whole arguments, never content.
    await a.eval(`document.querySelector('.audit .audit-call .audit-line').click()`);
    await a.until(`!!document.querySelector('.audit .audit-call.open .audit-detail')`, 'a call opened');
    h.check('a call opens in place to its details', await a.eval(`document.querySelector('.audit-call.open .audit-line').getAttribute('aria-expanded') === 'true' && document.querySelector('.audit-detail').textContent.includes('run')`));
    await a.eval(`document.querySelector('.audit').scrollIntoView()`);
    await a.shot('ai-activity-open', 1440, 900);
    await a.eval(`document.querySelector('.audit').scrollIntoView()`);
    await a.shot('ai-activity-open-phone', 390, 844);
    await a.metrics(1440, 900);
    // An AI client at work holds the computer: its MCP server stays open.
    const held = mcpOpen(h, home);
    const info = await held.call('device_info', { device: computer });
    h.check('an AI client kept open holds the computer it called', !info.result?.isError, JSON.stringify(info).slice(0, 160));
    // The page says the AI client is controlling it, beside nobody.
    await a.v(`d.show('list')`);
    await a.until(`document.body.textContent.includes(${q('status.aiUsing', { name: 'Claude E2E' })})`, 'the AI client in the list');
    h.check('the computers list says the AI client is controlling it', true);
    await a.shot('web-list-ai', 1440, 900);
    await a.shot('web-list-ai-phone', 390, 844);
    await a.metrics(1440, 900);
    // A person's desktop beside the AI client: the bar says the AI client controls it too.
    await a.v(`d.open(${lit(h.hostId)})`);
    await a.until(`!!s && s.info().state === 'active'`, 'a session beside the AI client', 30000);
    await a.until(`!document.querySelector('.desktop-ai').disabled && document.querySelector('.desktop-ai').ariaLabel.includes(${q('tb.aiName', { name: 'Claude E2E' })})`, 'the AI client in the bar');
    h.check("a person's session beside the AI client says it controls the computer too", true);
    await a.shot('web-session-ai', 1440, 900);
    await a.v(`s.leave()`);
    await a.until(`!s`, 'the session left');
    // Paused from the device's page, it stays signed in and its calls wait for the person's word.
    await a.v(`d.show('detail', ${lit(h.hostId)})`);
    const nowUsing = `document.querySelector('.detail-ai-now')`;
    for (const [action, want] of [['pause', 'paused'], ['resume', undefined]]) {
      await a.until(`!!${nowUsing}`, 'the AI client on the page');
      await a.eval(`${nowUsing}.click()`);
      await a.clickText('.menu:popover-open .menu-item', t(`ai.session.${action}`), { exact: true });
      const answer = await waitFor(async () => {
        const { result } = await held.call('device_info', { device: computer });
        return result.structuredContent?.error === want && { result };
      }, `calls after ${action}`, 10000);
      h.check(`after ${action}, a call is ${want ?? 'answered'}`, !!answer);
    }
    // The AI client closes (it quit, was closed or crashed): the computer is given up at once,
    // not after 10 idle minutes.
    await held.close();
    await a.v(`d.show('list')`);
    await a.until(`!document.body.textContent.includes(${q('status.aiUsing', { name: 'Claude E2E' })})`, 'the AI client no longer named once it closed', 15000);
    h.check('an AI client that closes gives the computer up at once', true);

    // Off again: the AI client's session ends and the next call is refused.
    await a.v(`d.show('detail', ${lit(h.hostId)})`);
    await a.until(aiSays(h.hostId, 'full'), 'AI control shown on');
    // The list may be drawn again under the press (the computer was just given up), which then
    // reaches a switch no longer shown: pressed once more if nothing came of it.
    for (let tries = 1; ; tries++) {
      await a.eval(`${aiPicker(h.hostId)}.click()`);
      await a.eval(`${aiChoice('off')}?.click()`);
      const off = await a.until(aiSays(h.hostId, 'off'), 'AI control off', 3000).then(() => true, () => false);
      if (off) break;
      if (tries === 3) throw new Error(`the switch did not turn off: ${await a.eval(`document.querySelector('.dialog')?.textContent || 'no dialog'`)}`);
    }
    await sleep(500);
    r = await call();
    h.check('turned off, the next call is refused as ai_off', r.code !== 0 && r.text.includes('ai_off'), r.text.slice(0, 120));
    // Signing out stops the proxy this test started.
    await deskway(h, home, ['logout', '--forget']).done;
  },
};
