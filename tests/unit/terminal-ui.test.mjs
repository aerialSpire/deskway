import assert from 'node:assert/strict';
import test from 'node:test';
import { terminalActions, terminalDisconnectActions, terminalTakenNotice } from '../../web/static/js/terminal-ui.js';
import { fitDirectory, paneTitle, terminalName } from '../../host/src/ui/terminal-title.js';

test('pane titles shorten only the home path and keep native separators', () => {
  const cwd = (path, home, windows = false) => paneTitle({ cwd: path }, 'cwd', home, windows);
  assert.deepEqual(cwd('/home/me', '/home/me/'), { text: '~', path: '/home/me' });
  assert.deepEqual(cwd('/home/me/repo', '/home/me'), { text: '~/repo', path: '/home/me/repo' });
  assert.equal(cwd('/home/meet/repo', '/home/me').text, '/home/meet/repo');
  assert.equal(cwd('/repo', '/').text, '~/repo');
  assert.deepEqual(cwd('c:/Users/Me/Repo', 'C:\\users\\me', true), { text: '~\\Repo', path: 'c:\\Users\\Me\\Repo' });
  assert.deepEqual(paneTitle({ title: 'Program' }, 'cwd', '/home/me', false), { text: '' });
});

test('directory truncation fits the measured width and keeps the end of the path', () => {
  const measure = (text) => Array.from(text).reduce((width, char) => width + (char === '🚀' ? 2 : 1), 0);
  assert.equal(fitDirectory('~/x', 3, measure), '~/x');
  assert.equal(fitDirectory('~/repo/🚀/bin', 7, measure), '…🚀/bin');
  assert.equal(fitDirectory('~/repo/🚀/bin', 6, measure), '…/bin');
  assert.equal(fitDirectory('~/repo/🚀', 1, measure), '…');
});

test('the edit removes control characters and counts Unicode characters', () => {
  assert.equal(terminalName('\x1b \u3000Build\x00🚀 \x85'), 'Build🚀');
  assert.equal(terminalName('🚀'.repeat(63) + ' a'), '🚀'.repeat(63));
  assert.equal(terminalName(' \t\x7f'), '');
});

test('the panel describes the running terminals and disables Return for the current one', () => {
  const d = { terminals: [
    { id: 2, since: 12, attached: false, left: 123, name: 'Phone' },
    { id: 4, since: 34, attached: true, name: 'Browser' },
  ] };
  const t = (key, args) => args ? [key, args] : key;
  const ago = (since) => `since ${since}`;
  const calls = [];
  const open = (target) => calls.push(target);
  for (const current of [undefined, 4]) {
    const { rows: [detached, attached], newTerminal } = terminalActions(d, t, ago, open, current);
    assert.deepEqual(detached.heading, ['terminal.numbered', { id: 2 }]);
    assert.deepEqual(detached.status, ['terminal.detached', { name: 'Phone', ago: 'since 123' }]);
    assert.deepEqual(attached.status, ['terminal.attached', { name: 'Browser' }]);
    assert.equal(detached.label, 'terminal.return');
    assert.equal(detached.disabled, false);
    assert.equal(attached.label, current ? 'terminal.current' : 'terminal.return');
    assert.equal(attached.disabled, !!current);
    assert.equal(newTerminal.label, 'terminal.new');
    detached.run();
    if (!attached.disabled) attached.run();
    newTerminal.run();
  }
  const { rows, newTerminal } = terminalActions({}, t, ago, open);
  assert.deepEqual(rows, []);
  newTerminal.run();
  assert.deepEqual(calls, [2, 4, null, 2, null, null]);
});

test('disconnect offers cancel, destructive close, and primary leave in that order', () => {
  const close = () => {};
  const leave = () => {};
  for (const canClose of [true, false]) {
    assert.deepEqual(terminalDisconnectActions((key) => key, close, leave, canClose), [
      { label: 'common.cancel' },
      { label: 'terminal.closeAndDisconnect', danger: true, disabled: !canClose, run: close },
      { label: 'tb.disconnect', primary: true, run: leave },
    ]);
  }
});

test('a terminal here offers takeover only with the live capability', () => {
  const t = (key, args) => args ? [key, args] : key;
  const device = { terminals: [{ id: 7, name: 'This computer', attached: true, here: true }] };
  for (const takeover of [false, true]) {
    const calls = [];
    const { rows: [row] } = terminalActions(device, t, null, (...args) => calls.push(args), undefined, takeover);
    assert.deepEqual(row.status, takeover ? 'terminal.here' : ['terminal.attached', { name: 'This computer' }]);
    assert.equal(row.label, takeover ? 'terminal.takeOver' : 'terminal.return');
    row.run();
    assert.deepEqual(calls, [takeover ? [7, true] : [7]]);
  }
  assert.deepEqual(terminalTakenNotice(t, 7), ['terminal.takenHere', { id: 7 }]);
});

test('a terminal left at this computer uses the browser wording when marked here', () => {
  const t = (key, args) => args ? [key, args] : key;
  const ago = (since) => `since ${since}`;
  const terminal = { id: 7, name: 'This computer', attached: false, left: 123 };
  for (const [status, text] of [
    [terminal, ['terminal.detached', { name: 'This computer', ago: 'since 123' }]],
    [{ ...terminal, here: true }, ['terminal.detachedHere', { name: 'This computer', ago: 'since 123' }]],
  ]) {
    const calls = [];
    const { rows: [row] } = terminalActions({ terminals: [status] }, t, ago, (...args) => calls.push(args), undefined, true);
    assert.deepEqual(row.status, text);
    assert.equal(row.label, 'terminal.return');
    row.run();
    assert.deepEqual(calls, [[7]]);
  }
});

test('the terminal status ages after a minute and a bell takes precedence', () => {
  const now = 100;
  const device = { terminals: [
    { id: 1, attached: true, last_output: 41, shell: 'Git Bash', title: '/repo' },
    { id: 2, attached: true, last_output: 40 },
    { id: 3, attached: true, last_output: 99, bell: true },
    { id: 4, attached: true },
  ] };
  const { rows } = terminalActions(device, (key) => key, String, () => {}, undefined, false, now);
  assert.deepEqual(rows.map(({ tone, recentUntil }) => [tone, recentUntil]),
    [['ok', 101], ['', undefined], ['warn', undefined], ['', undefined]]);
  assert.equal(rows[0].title, '/repo');
  assert.equal(rows[0].shell, 'Git Bash');
});
