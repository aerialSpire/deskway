// Contract test: web/static/js/core/proto.js against the shared message and version definitions.
// Run: node --test tests/contract/proto.test.mjs (no dependencies).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as proto from '../../web/static/js/core/proto.js';
import { LANGS } from '../../web/static/js/core/language.js';

const json = (path) => JSON.parse(fs.readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8'));
const def = json('proto/messages.json');
// The channels the browser speaks; signaling.host and ipc are the host's and the server's.
const BROWSER_CHANNELS = ['signaling.browser', 'control', 'move', 'file', 'terminal', 'file-transfer', 'file-manager', 'file-content', 'inspect'];
const SHORT = { string: 's', integer: 'i', number: 'n', boolean: 'b', object: 'o', any: 'a' };

// The definition's field, written as a proto.js spec.
function specOf(f) {
  let s;
  if (f.enum) s = `s:${f.enum.join('|')}`;
  else if (f.type === 'array') s = `[${SHORT[f.items] || f.items}]`;
  else if (f.type === 'map') s = `{${SHORT[f.values] || f.values}}`;
  else s = SHORT[f.type] || f.type;
  return f.optional ? `${s}?` : s;
}

const specsOf = (fields) => Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, specOf(f)]));


// A value for a field from the definition: every field (full) or required ones only.
function sample(f, full) {
  if (f.enum) return f.enum[0];
  switch (f.type) {
    case 'string': return 'x';
    case 'integer': return 1;
    case 'number': return 1.5;
    case 'boolean': return true;
    case 'object': case 'any': return {};
    case 'array': return [sample({ type: f.items }, full)];
    case 'map': return { KeyA: sample({ type: f.values }, full) };
    default: {
      const type = def.types[f.type];
      if (!type.variants) return object(type.fields, full);
      const [kind, [fields]] = Object.entries(type.variants)[0];
      return { [type.discriminator]: kind, ...object(fields, full) };
    }
  }
}

function object(fields, full) {
  return Object.fromEntries(Object.entries(fields).filter(([, f]) => full || !f.optional).map(([k, f]) => [k, sample(f, full)]));
}

test('version and capabilities', () => {
  const version = JSON.parse(fs.readFileSync(new URL('../../proto/version.json', import.meta.url), 'utf8'));
  assert.equal(proto.PROTOCOL_VERSION, version.protocol_version);
  assert.equal(proto.MIN_VERSION, version.protocol_version);
  assert.equal(proto.CLIPBOARD_INLINE, def.constants.clipboard_inline_bytes.value);
  assert.deepEqual(proto.LATENCY_BARS_MS, def.constants.latency_bars_ms.value);
  assert.deepEqual(Object.values(proto.CAPS), def.capabilities.map((c) => c.name));
  assert.deepEqual(Object.values(proto.CHANNEL).sort(), ['file-content', 'file-manager', 'file-transfer', 'inspect', 'terminal']);
  for (const name of Object.values(proto.CHANNEL)) assert.ok(def.channels[name], name);
});

test('terminal replay vectors carry the requested limit and the truncation flag', () => {
  const { terminal: [full, limited, opened] } = JSON.parse(fs.readFileSync(new URL('../../proto/vectors.json', import.meta.url), 'utf8'));
  for (const m of [full, limited]) assert.equal(proto.validate('terminal', m, { strict: true, direction: 'browser->host' }), null);
  assert.deepEqual(limited, { ...full, replay_limit: 80 * 1024 });
  assert.equal(proto.validate('terminal', opened, { strict: true, direction: 'host->browser' }), null);
  assert.equal(opened.truncated, true);
});

test('audio control vectors carry the browser setting', () => {
  const vectors = JSON.parse(fs.readFileSync(new URL('../../proto/vectors.json', import.meta.url), 'utf8'));
  assert.deepEqual(vectors.control, [true, false].map((on) => ({ t: proto.Control.AUDIO, on })));
  for (const m of vectors.control) assert.equal(proto.validate('control', m, { strict: true }), null);
});

test('workspace terminal controls match the protocol vectors', () => {
  const { workspace_sessions: vectors } = JSON.parse(fs.readFileSync(new URL('../../proto/vectors.json', import.meta.url), 'utf8'));
  assert.deepEqual(vectors.control.map((m) => m.t), [proto.Control.TERMINAL_RENAME, proto.Control.TERMINAL_SEEN]);
  for (const m of vectors.control) {
    assert.equal(proto.validate('control', m, { strict: true, direction: 'browser->host' }), null);
    assert.notEqual(proto.validate('control', m, { strict: true, direction: 'host->browser' }), null);
  }
});

test('terminal group vectors validate on their channels', () => {
  const vectors = JSON.parse(fs.readFileSync(new URL('../../proto/vectors.json', import.meta.url), 'utf8')).terminal_groups;
  for (const [channel, frames] of Object.entries(vectors)) {
    for (const frame of frames) assert.equal(proto.validate(channel, frame, { strict: true }), null);
  }
  const [create, assign] = vectors.control;
  assert.notEqual(proto.validate('control', { ...create, op: { ...create.op, color: '#abcdef' } }), null);
  assert.notEqual(proto.validate('control', { ...assign, op: { ...assign.op, terminal: 2 } }), null);
});

test('terminal file messages match the protocol vectors', () => {
  const { terminal_send: terminal } = JSON.parse(fs.readFileSync(new URL('../../proto/vectors.json', import.meta.url), 'utf8'));
  for (const [channel, message, direction] of [
    ['file-manager', terminal.resolve, 'browser->host'],
    ['file-manager', terminal.no_directory, 'host->browser'],
    ['control', terminal.offer, 'host->browser'],
  ]) {
    assert.equal(proto.validate(channel, message, { strict: true, direction }), null);
    const reverse = direction === 'browser->host' ? 'host->browser' : 'browser->host';
    assert.notEqual(proto.validate(channel, message, { strict: true, direction: reverse }), null);
  }
});

test('shared types', () => {
  for (const name of Object.keys(proto.TYPES)) assert.ok(def.types[name], `${name} is not in messages.json`);
  for (const [name, t] of Object.entries(def.types)) {
    const specs = t.variants
      ? { discriminator: t.discriminator, variants: Object.fromEntries(Object.entries(t.variants).map(([kind, shapes]) => [kind, shapes.map(specsOf)])) }
      : specsOf(t.fields);
    assert.deepEqual(proto.TYPES[name], specs, `type ${name}`);
  }
});

test('channels, messages, directions and fields', () => {
  assert.deepEqual(Object.keys(proto.CHANNELS).sort(), [...BROWSER_CHANNELS].sort());
  for (const name of BROWSER_CHANNELS) {
    const ch = def.channels[name];
    const mine = proto.CHANNELS[name];
    assert.equal(mine.discriminator, ch.discriminator, `${name} discriminator`);
    assert.deepEqual(Object.keys(mine.messages).sort(), ch.messages.map((m) => m.type).sort(), `${name} message types`);
    for (const m of ch.messages) {
      assert.deepEqual([...mine.messages[m.type].dir].sort(), [...m.directions].sort(), `${name} ${m.type} directions`);
      assert.deepEqual({ ...mine.messages[m.type].fields }, specsOf(m.fields), `${name} ${m.type} fields`);
    }
  }
});

test('device lists accept vitals and AI sessions', () => {
  const check = (device) => proto.validate('signaling.browser', { type: 'devices', devices: [device] }, { strict: true });
  const device = { ...object(def.types.Device.fields, false), version: proto.MIN_VERSION };
  assert.equal(check(device), null);
  const stats = object(def.types.Vitals.fields, false);
  const current = { ...device, version: proto.PROTOCOL_VERSION, app: '0.1.3', machine: object(def.types.Machine.fields, true) };
  assert.equal(check({ ...current, vitals: stats }), null);
  const ai = { state: 'on', level: 'full', browser: true, admin: false, ts: 1 };
  const sessions = ['Claude', 'Cursor', 'Codex', 'Assistant'].map((name, i) => ({ name, since: i + 1 }));
  for (const count of [0, 1, 2, 4]) {
    assert.equal(check({ ...current, ai: { ...ai, sessions: sessions.slice(0, count) } }), null);
  }
  assert.notEqual(check({ ...current, ai: { ...ai, name: 'Claude' } }), null);
});

test('the file manager accepts neighbor results without the request fields', () => {
  const check = (m, direction) => proto.validate('file-manager', m, { strict: true, direction });
  const request = { t: 'neighbor', r: 2, entry: object(def.types.FileRef.fields, false),
    sort: { by: 'name', direction: 'asc' }, hidden: false, direction: 'next' };
  const end = { t: 'neighbor_result', r: 2, total: 2 };
  const found = { ...end, row: object(def.types.FileRow.fields, true), index: 2 };
  assert.equal(check(request, 'browser->host'), null);
  assert.notEqual(check(request, 'host->browser'), null);
  assert.equal(check(end, 'host->browser'), null);
  assert.equal(check(found, 'host->browser'), null);
  assert.notEqual(check(found, 'browser->host'), null);
});

test('device lists accept a detached terminal with and without a last holder at the computer', () => {
  const device = object(def.types.Device.fields, false);
  const terminal = { id: 2, number: 1, since: 123, attached: false, name: 'This computer', left: 456 };
  for (const status of [terminal, { ...terminal, here: true }]) {
    assert.equal(proto.validate('signaling.browser', { type: 'devices', devices: [{ ...device, terminals: [status] }] }, { strict: true }), null);
  }
});

test('type constants', () => {
  const pane = def.channels['terminal-pane'].messages;
  const shared = [proto.Control.SHELLS, proto.Control.SHELL_SETTINGS, proto.Control.SET_SHELL, proto.Control.SET_SHELL_RESULT,
    proto.Control.TERMINAL_GROUP, proto.Control.TERMINAL_GROUP_RESULT];
  assert.deepEqual([...Object.values(proto.PaneMsg), ...shared].sort(), pane.map((m) => m.type).sort());
  for (const type of shared) {
    const message = pane.find((m) => m.type === type);
    assert.deepEqual(specsOf(message.fields), proto.CHANNELS.control.messages[type].fields);
  }
  const constants = { 'signaling.browser': proto.Signal, control: proto.Control, move: proto.Move, file: proto.FileMsg, terminal: proto.TerminalMsg, 'file-transfer': proto.FileTransferMsg };
  for (const [name, c] of Object.entries(constants)) {
    assert.deepEqual(Object.values(c).sort(), def.channels[name].messages.map((m) => m.type).sort(), `${name} constants`);
  }
  const transfer = def.channels['file-transfer'];
  assert.equal(proto.FILE_TRANSFER_FRAME, transfer.max_bytes);
  assert.equal(proto.FILE_TRANSFER_HEADER, transfer.header_bytes);
  assert.equal(proto.FILE_TRANSFER_WINDOW, transfer.window_bytes);
  assert.equal(proto.FILE_MANAGER_MAX_BYTES, def.channels['file-manager'].max_bytes);
  assert.equal(proto.TERMINAL_FRAME, def.channels.terminal.max_bytes);
  assert.equal(proto.TERMINAL_OUTPUT_WINDOW, def.channels.terminal.output_window_bytes);
  assert.equal(proto.TERMINAL_INPUT_WINDOW, def.channels.terminal.input_window_bytes);
  assert.equal(proto.TERMINAL_REPLAY_HISTORY, def.channels.terminal.replay_history_bytes);
  assert.equal(proto.TERMINAL_REPLAY_MAX, def.channels.terminal.replay_max_bytes);
});

test('the host can send panel_unavailable and workspace status excludes it', () => {
  const reason = 'panel_unavailable';
  const bye = def.channels['signaling.host'].messages.find((m) => m.type === 'bye');
  assert.ok(bye.fields.reason.enum.includes(reason));
  assert.ok(!def.types.Device.fields.workspace_access.enum.includes(reason));
});

test('the validator accepts what the definition allows and refuses the rest', () => {
  for (const name of BROWSER_CHANNELS) {
    const ch = def.channels[name];
    const tag = ch.discriminator;
    for (const m of ch.messages) {
      const full = { [tag]: m.type, ...object(m.fields, true) };
      const min = { [tag]: m.type, ...object(m.fields, false) };
      assert.equal(proto.validate(name, full, { strict: true }), null, `${name} ${m.type} full`);
      assert.equal(proto.validate(name, min, { strict: true }), null, `${name} ${m.type} minimal`);
      assert.notEqual(proto.validate(name, { ...full, zz: 1 }, { strict: true }), null, `${name} ${m.type} unknown field, strict`);
      assert.equal(proto.validate(name, { ...full, zz: 1 }), null, `${name} ${m.type} unknown field, lenient`);
      for (const [k, f] of Object.entries(m.fields)) {
        if (!f.optional) {
          const less = { ...full };
          delete less[k];
          assert.notEqual(proto.validate(name, less), null, `${name} ${m.type} without ${k}`);
        }
        if (f.enum) {
          for (const v of f.enum) assert.equal(proto.validate(name, { ...full, [k]: v }), null, `${name} ${m.type} ${k}=${v}`);
          assert.notEqual(proto.validate(name, { ...full, [k]: 'no-such-value' }), null, `${name} ${m.type} ${k} outside its values`);
        }
      }
    }
    assert.notEqual(proto.validate(name, { [tag]: 'no-such-message' }), null, `${name} unknown type`);
  }
  assert.notEqual(proto.validate('control', { t: 'b', b: 1.5, d: true, x: 0, y: 0 }), null, 'integer field');
  assert.notEqual(proto.validate('control', { t: 'k', c: 'KeyA', d: 'yes' }), null, 'boolean field');
});

test('the prompt that adds an AI client names a tool there is, in every language', () => {
  const first = json('proto/tools.json').client_tools[0].name;
  for (const lang of LANGS) {
    const step = json(`web/static/i18n/${lang}.json`)['aiclient.prompt'].split('\n').find((line) => line.startsWith('4. '));
    assert.match(step, new RegExp(`\\b${first}\\b`), lang);
  }
});
