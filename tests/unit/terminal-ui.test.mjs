import * as controller from '../../web/static/js/ui/terminal/terminal-groups.js';
import { toHandle } from '../../web/static/js/tools/ai/attention.js';
import * as host from '../../host/src/ui/web/js/ui/terminal/terminal-groups.js';
import { terminalProgress, terminalRowDetails, terminalStatus, terminalStatusLabel } from '../../web/static/js/ui/terminal/terminal-groups.js';
import assert from 'node:assert/strict';
import test from 'node:test';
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

// The words of a terminal's state: who holds it, here or elsewhere, and since when it was left.
test('a terminal says who holds it, and since when it was left, in this browser\'s words when here', () => {
  const t = (key, args) => args ? [key, args] : key;
  const ago = (since) => `since ${since}`;
  for (const [row, options, status] of [
    [{ id: 8, number: 2, attached: false, left: 123, name: 'Phone' }, {}, ['terminal.detached', { name: 'Phone', ago: 'since 123' }]],
    [{ id: 4, number: 4, attached: true, name: 'Browser' }, {}, ['terminal.attached', { name: 'Browser' }]],
    [{ id: 7, number: 2, attached: true, here: true, name: 'This computer' }, { useHere: true }, 'terminal.here'],
    [{ id: 7, number: 2, attached: false, left: 123, here: true, name: 'This computer' }, {},
      ['terminal.detachedHere', { name: 'This computer', ago: 'since 123' }]],
  ]) {
    const details = terminalRowDetails(row, t, ago, options);
    assert.deepEqual(details.heading, ['terminal.numbered', { id: row.number }]);
    assert.deepEqual(details.status, status);
  }
});

test('actionable work and unseen results count once across menus and groups', () => {
  const t = key => key.split('.').at(-1);
  const rows = [
    { status: { state: 'working', reason: 'question' }, bell: true },
    { status: { state: 'done', unread: true } },
    { status: { state: 'done', reason: 'error', unread: true } },
    { status: { state: 'done' }, notice: { text: 'Complete' } },
    { status: { state: 'waiting' }, away: true },
    { bell: true },
  ];
  assert.deepEqual(toHandle(rows), [rows[0], rows[2], rows[1]]);
  for (const ui of [host, controller]) {
    assert.equal(ui.terminalStatusLabel(rows[0], t), 'working · question');
    assert.equal(ui.terminalProgress(rows[0], t).tone, 'warn');
    assert.equal(ui.groupSections([{ id: 'g' }], rows.map(sourceRow => ({ group: 'g', sourceRow })))[0].alerts, 3);
  }
  rows[0].status = { state: 'working' };
  rows[1].status.unread = rows[2].status.unread = false;
  assert.deepEqual(toHandle(rows), []);
});

test('notifications are independent of waiting, results and their read state', () => {
  const t = (key) => key.replace('terminal.groupStatus.', '');
  for (const [status, state, label] of [
    [undefined, 'notice', 'notice'],
    [{ state: 'working' }, 'working', 'working'],
    [{ state: 'waiting', reason: 'permission' }, 'waiting', 'permission'],
    [{ state: 'waiting', reason: 'question' }, 'waiting', 'question'],
    [{ state: 'waiting', reason: 'auth' }, 'waiting', 'auth'],
    [{ state: 'done', unread: true }, 'done', 'done \u00b7 unread'],
    [{ state: 'done', reason: 'error', unread: true }, 'error', 'error \u00b7 unread'],
    [{ state: 'done' }, 'done', 'done'],
  ]) {
    const row = { status, notice: { text: 'Build complete' } };
    assert.equal(host.terminalStatus(row), state);
    assert.equal(host.terminalStatusLabel(row, t), label);
    assert.equal(terminalStatus(row), state);
    assert.equal(terminalStatusLabel(row, t), label);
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
    [{ ...status('working'), bell: true }, 99, 'working', true],
    [{ ...status('done'), notice: { text: 'Approval needed' } }, 99, 'ok', true],
    [{ bell: true }, 0, 'accent', true],
    [{ notice: { text: 'Approval needed' } }, 0, 'accent', true],
  ];
  for (const [row, lastShown, tone, alert] of cases) {
    const actual = terminalProgress(row, t, lastShown);
    assert.deepEqual(host.terminalProgress(row, t, lastShown), actual);
    assert.deepEqual({ tone: actual.tone, alert: actual.alert }, { tone, alert }, JSON.stringify(row));
  }
  const device = { terminals: [{ id: 1, number: 1, attached: true, last_output: 100, shell: 'Git Bash', title: '/repo' }] };
  const shown = terminalRowDetails(device.terminals[0], (key, params) => params ? [key, params] : key, String, { lastShown: 100 });
  assert.equal(shown.tone, '');
  assert.deepEqual(shown.lastOutput, ['terminal.outputAgo', { ago: '100' }]);
  assert.equal(shown.title, '/repo');
  assert.equal(shown.shell, 'Git Bash');
});
