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

test('portrait Back dismisses one layer before leaving the current page', () => {
  const open = { menu: true, keyboard: true, files: true, page: 'terminal' };
  assert.equal(backStep(open), 'menu');
  assert.equal(backStep({ ...open, menu: false }), 'keyboard');
  assert.equal(backStep({ ...open, menu: false, keyboard: false }), 'files');
  for (const page of ['overview', 'terminal']) assert.equal(backStep({ page }), page);
  assert.equal(backStep({ page: 'home', searching: true }), 'search');
  assert.equal(backStep({ page: 'home' }), 'computers');
});
