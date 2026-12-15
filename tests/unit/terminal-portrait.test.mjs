import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backStep, portraitSections } from '../../web/static/js/tools/terminal/portrait/model.js';

test('portrait filters keep computer and group order', () => {
  const data = {
    computers: [{ id: 'a', name: 'Workstation' }, { id: 'b', name: 'Build box' }, { id: 'c', name: 'Backup' }],
    groups: [{ computer: 'a', id: 'app' }, { computer: 'a', id: 'inactive' }, { computer: 'b', id: 'home' }],
    rows: [
      { computer: 'a', group: 'app', id: 1, cwd: '/projects/backend', title: 'Run tests', status: { state: 'working' } },
      { computer: 'a', group: 'app', id: 2, title: 'Review', bell: true },
      { computer: 'a', group: 'inactive', id: 3, title: 'History' },
      { computer: 'b', group: 'home', id: 4, custom_name: 'Publish', status: { state: 'done' } },
    ],
  };
  const find = (options) => portraitSections({ ...data, query: '', ...options })
    .map(({ host, sections }) => [host.id, sections.map(({ rows }) => rows.map(({ id }) => id))]);
  assert.deepEqual(find({}), [['a', [[1, 2], [3]]], ['b', [[4]]], ['c', []]]);
  assert.deepEqual(find({ status: 'waiting', computers: data.computers.slice(0, 2) }), []);
  assert.deepEqual(find({ status: 'notice', computers: data.computers.slice(0, 2) }), [['a', [[2]]]]);
  assert.deepEqual(find({ status: 'done', computers: data.computers.slice(0, 1) }), []);
  assert.deepEqual(find({ query: 'BACKEND' }), [['a', [[1]]]]);
  assert.deepEqual(find({ query: 'build box' }), [['b', [[4]]]]);
  assert.deepEqual(find({ query: 'publish' }), [['b', [[4]]]]);
  assert.deepEqual(find({ query: 'run tests' }), [['a', [[1]]]]);
});

test('status view merges live terminals by priority and keeps computer order for ties', () => {
  const row = (computer, id, state, extra) => ({ computer, id, status: { state, ...extra } });
  const sections = portraitSections({
    computers: [{ id: 'a' }, { id: 'b' }], groups: [], query: '', byStatus: true,
    rows: [
      row('b', 1, 'waiting'), row('a', 2, 'working'), row('a', 3, 'waiting'),
      row('a', 4, 'done'), row('b', 5, 'done', { unread: true }), row('b', 6, 'done', { reason: 'error' }),
      { ...row('b', 7, 'waiting'), away: true },
    ],
  });
  assert.deepEqual(sections.map(({ state, rows }) => [state, rows.map(({ id }) => id)]),
    [['waiting', [3, 1]], ['error', [6]], ['working', [2]], ['done', [5, 4]]]);
});

test('portrait Back dismisses one layer before leaving the current page', () => {
  const open = { menu: true, keyboard: true, files: true, page: 'terminal' };
  assert.equal(backStep(open), 'menu');
  assert.equal(backStep({ ...open, menu: false }), 'keyboard');
  assert.equal(backStep({ ...open, menu: false, keyboard: false }), 'files');
  for (const page of ['overview', 'terminal']) assert.equal(backStep({ page }), page);
  assert.equal(backStep({ page: 'home', searching: true }), 'search');
  assert.equal(backStep({ page: 'home' }), 'computers');
});
