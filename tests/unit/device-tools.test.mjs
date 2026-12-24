// What a device's own tools show, from what it answers: which it offers, its apps as rows, and the elements of a window
// (web/static/js/models/device-tools.js, device-apps.js, ui-elements.js).
//
//   node --test tests/unit/device-tools.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceTools, isDeviceTool } from '../../web/static/js/models/device-tools.js';
import { appSections, matchesApp } from '../../web/static/js/models/device-apps.js';
import { elementActions, elementPlace, findElement, treeRows } from '../../web/static/js/models/ui-elements.js';

test('a device offers the tools it answers for, once its host can be asked', () => {
  for (const [d, want] of [
    [undefined, []],
    [{ caps: ['desk'], tools: ['app_list', 'logs'] }, []],
    [{ caps: ['inspect'] }, []],
    [{ caps: ['inspect'], tools: ['screenshot', 'app_list', 'ui_tree'] }, ['apps', 'elements']],
    [{ caps: ['inspect'], tools: ['notifications', 'logs', 'ui_tree', 'app_list'] }, ['apps', 'elements', 'log', 'notifications']],
  ]) assert.deepEqual(deviceTools(d), want, JSON.stringify(d));
  assert.deepEqual(['apps', 'terminal', 'toString', undefined].map(isDeviceTool), [true, false, false, false]);
});

test('a phone acts on apps by package, a computer on its running programs by process', () => {
  const apps = [{ name: 'Maps', path: 'org.maps' }, { name: 'Camera', path: 'org.camera' }];
  const phone = { form: 'phone', tools: ['app_list', 'app_open', 'app_quit', 'app_uninstall'] };
  assert.deepEqual(appSections(phone, { apps, windows: [{ app: 'Maps', pid: 4 }] }), { running: [], installed: [
    { key: 'org.camera', name: 'Camera', detail: 'org.camera', open: { op: 'app_open', name: 'org.camera' }, quit: { op: 'app_quit', name: 'org.camera' }, uninstall: { op: 'app_uninstall', app: 'org.camera' } },
    { key: 'org.maps', name: 'Maps', detail: 'org.maps', open: { op: 'app_open', name: 'org.maps' }, quit: { op: 'app_quit', name: 'org.maps' }, uninstall: { op: 'app_uninstall', app: 'org.maps' } },
  ] });
  const bare = appSections({ form: 'phone', tools: ['app_list'] }, { apps, windows: [] }).installed[0];
  assert.deepEqual([bare.open, bare.quit, bare.uninstall], [undefined, undefined, undefined], 'only what the device takes is offered');
  const windows = [{ app: 'Safari', pid: 7, title: 'News' }, { app: 'Safari', pid: 7, title: 'Mail' }, { app: 'Finder', pid: 3, title: '' }];
  const mac = appSections({ form: 'computer', tools: ['app_open', 'app_quit'] }, { apps, windows });
  assert.deepEqual(mac.running, [
    { key: 'pid:3', name: 'Finder', quit: { op: 'app_quit', pid: 3 }, detail: '' },
    { key: 'pid:7', name: 'Safari', quit: { op: 'app_quit', pid: 7 }, detail: 'News · Mail' },
  ]);
  assert.deepEqual(mac.installed[0], { key: 'org.camera', name: 'Camera', open: { op: 'app_open', name: 'Camera' } });
});

test('apps are found by what their rows say', () => {
  for (const [words, want] of [['', true], [' cam ', true], ['ORG.', true], ['maps', false]]) {
    assert.equal(matchesApp({ name: 'Camera', detail: 'org.camera' }, words), want, words);
  }
  assert.equal(matchesApp({ name: 'Camera' }, 'undefined'), false);
});

const tree = { id: 'root', role: 'screen', children: [
  { id: 'a', role: 'list', children: [{ id: 'a1', role: 'list_item' }, { id: 'a2', role: 'list_item' }] },
  { id: 'b', role: 'button', children: [] },
] };

test('the tree is a list in order, without what is folded', () => {
  const shown = (folded) => treeRows(tree, folded).map(({ node, depth, branch, folded: closed }) => [node.id, depth, branch, closed]);
  assert.deepEqual(shown(), [['root', 0, true, false], ['a', 1, true, false], ['a1', 2, false, false], ['a2', 2, false, false], ['b', 1, false, false]]);
  assert.deepEqual(shown(new Set(['a', 'b'])), [['root', 0, true, false], ['a', 1, true, true], ['b', 1, false, false]]);
  assert.equal(findElement(tree, 'a2').role, 'list_item');
  assert.equal(findElement(tree, 'gone'), null);
});

test('an element is placed on the display that shows most of it, cut at the edges', () => {
  const displays = [{ id: '1', x: 0, y: 0, w: 1000, h: 500 }, { id: '2', x: 1000, y: 0, w: 2000, h: 1000 }];
  for (const [node, want] of [
    [{ x: 100, y: 50, w: 200, h: 100 }, { display: '1', area: { x: .1, y: .1, w: .2, h: .2 } }],
    [{ x: 900, y: 0, w: 600, h: 500 }, { display: '2', area: { x: 0, y: 0, w: .25, h: .5 } }],
    [{ x: -100, y: 400, w: 200, h: 200 }, { display: '1', area: { x: 0, y: .8, w: .1, h: .2 } }],
    [{ x: 0, y: 0, w: 0, h: 0 }, null],
    [{ x: 5000, y: 0, w: 10, h: 10 }, null],
  ]) assert.deepEqual(elementPlace(node, displays), want);
  assert.equal(elementPlace({ x: 0, y: 0, w: 1, h: 1 }), null, 'a device that has not said its displays');
});

test('an element offers what its role takes, and phones never fold one', () => {
  for (const [node, handheld, want] of [
    [{ role: 'button' }, false, ['invoke', 'focus']],
    [{ role: 'edit' }, true, ['invoke', 'focus', 'set_value']],
    [{ role: 'check_box' }, false, ['invoke', 'focus', 'toggle']],
    [{ role: 'tree_item' }, false, ['invoke', 'focus', 'expand', 'collapse']],
    [{ role: 'combo_box' }, false, ['invoke', 'focus', 'set_value', 'expand', 'collapse']],
    [{ role: 'combo_box' }, true, ['invoke', 'focus', 'set_value']],
    [{ role: 'button', disabled: true }, false, []],
  ]) assert.deepEqual(elementActions(node, handheld), want, JSON.stringify(node));
});
