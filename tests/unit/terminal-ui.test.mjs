import assert from 'node:assert/strict';
import test from 'node:test';
import { terminalActions, terminalDisconnectActions, terminalTakenNotice } from '../../web/static/js/terminal-ui.js';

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
    assert.deepEqual(detached.text, ['terminal.detached', { id: 2, name: 'Phone', ago: 'since 123' }]);
    assert.deepEqual(attached.text, ['terminal.attached', { id: 4, name: 'Browser' }]);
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
  const cancel = () => {};
  const close = () => {};
  const leave = () => {};
  for (const canClose of [true, false]) {
    assert.deepEqual(terminalDisconnectActions((key) => key, cancel, close, leave, canClose), [
      { label: 'common.cancel', run: cancel },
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
    assert.deepEqual(row.text, takeover ? ['terminal.here', { id: 7 }] : ['terminal.attached', { id: 7, name: 'This computer' }]);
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
    [terminal, ['terminal.detached', { id: 7, name: 'This computer', ago: 'since 123' }]],
    [{ ...terminal, here: true }, ['terminal.detachedHere', { id: 7, ago: 'since 123' }]],
  ]) {
    const calls = [];
    const { rows: [row] } = terminalActions({ terminals: [status] }, t, ago, (...args) => calls.push(args), undefined, true);
    assert.deepEqual(row.text, text);
    assert.equal(row.label, 'terminal.return');
    row.run();
    assert.deepEqual(calls, [[7]]);
  }
});

test('a shell tag splits the existing localized row directly after the terminal number', () => {
  const device = { terminals: [{ id: 7, attached: true, name: 'Phone', shell: 'Git Bash' }] };
  const variants = [
    ['Terminal {id} · {name} is using it.', ['Terminal 7', ' · Phone is using it.']],
    ['终端 {id} · {name} 正在使用。', ['终端 7', ' · Phone 正在使用。']],
    ['終端機 {id} · {name} 正在使用。', ['終端機 7', ' · Phone 正在使用。']],
  ];
  for (const [copy, split] of variants) {
    const t = (_, args) => args ? copy.replace('{id}', args.id).replace('{name}', args.name) : '';
    const { rows: [row] } = terminalActions(device, t, null, () => {});
    assert.equal(row.shell, 'Git Bash');
    assert.deepEqual(row.split, split);
    assert.equal(row.text, split.join(''));
  }
});
