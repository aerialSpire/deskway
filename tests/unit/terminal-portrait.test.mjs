import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backStep, portraitSections } from '../../web/static/js/terminals/portrait/model.js';

test('portrait filters and activity keep computer and group order', () => {
  const data = {
    computers: [{ id: 'a', name: 'Workstation' }, { id: 'b', name: 'Build box' }, { id: 'c', name: 'Backup' }],
    groups: [{ computer: 'a', id: 'app' }, { computer: 'a', id: 'inactive' }],
    rows: [
      { computer: 'a', group: 'app', id: 1, cwd: '/projects/backend', title: 'Run tests', status: { state: 'working' } },
      { computer: 'a', group: 'app', id: 2, title: 'Review', bell: true },
      { computer: 'a', group: 'inactive', id: 3, title: 'History' },
      { computer: 'b', id: 4, custom_name: 'Publish', status: { state: 'done' } },
    ],
  };
  const find = (options) => portraitSections({ ...data, query: '', ...options })
    .map(({ host, sections, ungrouped }) => [host.id, sections.map(({ rows }) => rows.map(({ id }) => id)), ungrouped.map(({ id }) => id)]);
  assert.deepEqual(find({}), [['a', [[1, 2], [3]], []], ['b', [], [4]], ['c', [], []]]);
  assert.deepEqual(find({ activity: true }), [['a', [[1, 2]], []], ['b', [], [4]]]);
  assert.deepEqual(find({ status: 'waiting', computer: 'a' }), [['a', [[2]], []]]);
  assert.deepEqual(find({ status: 'done', computer: 'a' }), []);
  assert.deepEqual(find({ query: 'BACKEND' }), [['a', [[1]], []]]);
  assert.deepEqual(find({ query: 'build box' }), [['b', [], [4]]]);
  assert.deepEqual(find({ query: 'publish' }), [['b', [], [4]]]);
  assert.deepEqual(find({ query: 'run tests' }), [['a', [[1]], []]]);
});

test('portrait Back dismisses one layer before leaving the current page', () => {
  const open = { menu: true, keyboard: true, files: true, page: 'terminal' };
  assert.equal(backStep(open), 'menu');
  assert.equal(backStep({ ...open, menu: false }), 'keyboard');
  assert.equal(backStep({ ...open, menu: false, keyboard: false }), 'files');
  for (const page of ['overview', 'terminal', 'activity']) assert.equal(backStep({ page }), page);
  assert.equal(backStep({ page: 'home', searching: true }), 'search');
  assert.equal(backStep({ page: 'home' }), 'computers');
});
