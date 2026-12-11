import { terminalProgress } from '../../web/static/js/ui/terminal/terminal-groups.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { terminalActions, terminalDisconnectActions, terminalTakenNotice } from '../../web/static/js/ui/terminal/terminal-ui.js';
import { fitDirectory, paneTitle } from '../../web/static/js/ui/terminal/shell/title.js';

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

test('the panel describes the running terminals and disables Return for the current one', () => {
  const d = { terminals: [
    { id: 8, number: 2, since: 12, attached: false, left: 123, name: 'Phone' },
    { id: 4, number: 4, since: 34, attached: true, name: 'Browser' },
  ] };
  const t = (key, args) => args ? [key, args] : key;
  const ago = (since) => `since ${since}`;
  const calls = [];
  const open = (target) => calls.push(target);
  for (const current of [undefined, 4]) {
    const { rows: [detached, attached], newTerminal } = terminalActions(d.terminals, { t, ago, open, current });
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
  const { rows, newTerminal } = terminalActions([], { t, ago, open });
  assert.deepEqual(rows, []);
  newTerminal.run();
  assert.deepEqual(calls, [8, 4, null, 8, null, null]);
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
  const device = { terminals: [{ id: 7, number: 2, name: 'This computer', attached: true, here: true }] };
  for (const takeover of [false, true]) {
    const calls = [];
    const { rows: [row] } = terminalActions(device.terminals, { t, open: (...args) => calls.push(args), takeover });
    assert.deepEqual(row.status, takeover ? 'terminal.here' : ['terminal.attached', { name: 'This computer' }]);
    assert.equal(row.label, takeover ? 'terminal.takeOver' : 'terminal.return');
    row.run();
    assert.deepEqual(calls, [takeover ? [7, { take: true, number: 2 }] : [7]]);
  }
  assert.deepEqual(terminalTakenNotice(t, 7), ['terminal.takenHere', { id: 7 }]);
});

test('a terminal left at this computer uses the browser wording when marked here', () => {
  const t = (key, args) => args ? [key, args] : key;
  const ago = (since) => `since ${since}`;
  const terminal = { id: 7, number: 2, name: 'This computer', attached: false, left: 123 };
  for (const [status, text] of [
    [terminal, ['terminal.detached', { name: 'This computer', ago: 'since 123' }]],
    [{ ...terminal, here: true }, ['terminal.detachedHere', { name: 'This computer', ago: 'since 123' }]],
  ]) {
    const calls = [];
    const { rows: [row] } = terminalActions([status], { t, ago, open: (...args) => calls.push(args), takeover: true });
    assert.deepEqual(row.status, text);
    assert.equal(row.label, 'terminal.return');
    row.run();
    assert.deepEqual(calls, [[7]]);
  }
});

test('terminal status gives attention, working and done priority over unseen output', () => {
  const t = (key) => key;
  const status = (state) => ({ status: { state, plugin: 'Builder' }, last_output: 100 });
  const cases = [
    [{}, 0, '', false],
    [{ last_output: 100 }, 100, '', false],
    [{ last_output: 100 }, 99, 'accent', false],
    [status('done'), 99, 'ok', false],
    [status('working'), 99, 'working', false],
    [status('waiting'), 99, 'warn', true],
    [{ ...status('working'), bell: true }, 99, 'warn', true],
    [{ ...status('done'), notice: { text: 'Approval needed' } }, 99, 'warn', true],
    [{ bell: true }, 0, 'warn', true],
    [{ notice: { text: 'Approval needed' } }, 0, 'warn', true],
  ];
  for (const [row, lastShown, tone, alert] of cases) {
    const actual = terminalProgress(row, t, lastShown);
    assert.deepEqual({ tone: actual.tone, alert: actual.alert }, { tone, alert }, JSON.stringify(row));
  }
  const device = { terminals: [{ id: 1, number: 1, attached: true, last_output: 100, shell: 'Git Bash', title: '/repo' }] };
  const { rows: [shown] } = terminalActions(device.terminals, { t: (key, params) => params ? [key, params] : key,
    ago: String, open: () => {}, lastShown: { 1: 100 } });
  assert.equal(shown.tone, '');
  assert.deepEqual(shown.lastOutput, ['terminal.outputAgo', { ago: '100' }]);
  assert.equal(shown.title, '/repo');
  assert.equal(shown.shell, 'Git Bash');
});
