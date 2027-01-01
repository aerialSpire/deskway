// A state changes what stands in a place, never the place (docs/design.md, Fixed size): every part of a page keeps its
// size and position whatever a device's state, AI choice, AI clients and links are, in every language.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROTOCOL_VERSION } from '../../web/static/js/core/proto.js';
import { LANGS, lit } from '../e2e/harness.mjs';
import { launch, settle, visible } from './harness.mjs';

const SIZES = [[390, 844, true], [320, 640, true], [1280, 900, false]];
const LONG = 'Upstairs study room computer with a very long name', now = Math.floor(Date.now() / 1000);
const screen = (w, h, more) => ({ id: '0', x: 0, y: 0, w, h, primary: true, ...more });
const computer = (more) => ({ id: 'a', host: 'a', name: LONG, os: 'macos', form: 'computer', access: 'native', enabled: true, online: true, last_seen: now, version: PROTOCOL_VERSION,
  app: '0.4.0', caps: ['desk', 'workspace', 'vitals'], tools: ['audit_read'], displays: [screen(2560, 1440)], machine: { cpu: 'Processor', cores: 8, threads: 16, memory: 2 ** 34 },
  vitals: { cpu: 20, memory: { used: 2 ** 33, total: 2 ** 34 }, disks: [{ name: '/', system: true, used: 2 ** 37, total: 2 ** 38 }] }, ...more });
const phone = (more) => ({ id: 'p', host: 'a', name: 'Pixel 8', os: 'android', form: 'phone', access: 'adb', enabled: true, online: true, last_seen: now, caps: ['desk'],
  tools: ['screenshot'], displays: [screen(1080, 2400)], ...more });
const other = computer({ id: 'b', host: 'b', name: 'Studio Mac' }), tablet = phone({ id: 'q', name: `${LONG}, tablet`, form: 'tablet' });
// Offline, what the live connection adds is gone. The server keeps a computer's tools and displays, not a proxied device's.
const offline = { online: false, last_seen: now - 9000, caps: undefined, vitals: undefined };
const unreached = { online: false, caps: undefined, tools: undefined, displays: undefined };
const on = (level, ...names) => ({ state: 'on', level, browser: true, admin: level === 'full', sessions: names.map((name, i) => ({ id: `s${i}`, name, since: now })) });
const AI = [{ state: 'off', browser: true }, on('view'), on('basic'), on('full'), { state: 'stopped', browser: true }];
const PROBLEMS = ['unauthorized', 'needs_setup', 'failed', 'indistinct'].map((problem) => ({ ...unreached, problem }));
const WORKING = [on('full'), on('full', 'Claude'), on('full', 'Claude Code on the workstation upstairs'), on('full', 'Claude', 'Codex', 'Gemini')];
const CLOSED = [{ remote_off: true, vitals: undefined }, { ai: { state: 'off', browser: false }, vitals: undefined }];
const several = [screen(2560, 1440), screen(1080, 1920, { id: '1', x: 2560, primary: false })];

// The page, the device it is of, and the devices in each state; the first is what the others are compared with.
const SCENES = [
  ['devices', null, 'the AI choice', AI.map((ai) => [computer({ ai }), other, phone({ ai })])],
  ['devices', null, 'a device\'s state', [[{}, {}], [offline, unreached]].map(([state, reached]) => [computer(state), other, phone(reached)])],
  ['devices', null, 'a phone\'s problem', [{}, ...PROBLEMS].map((state) => [computer(), other, phone(state)])],
  ['devices', null, 'a phone turned on', [{}, { enabled: false }, { enabled: false, ...PROBLEMS[3] }].map((state) => [computer(), other, phone(state)])],
  ['detail', 'a', 'the AI choice', AI.map((ai) => [computer({ ai }), other])],
  ['devices', null, 'closed to browsers', [{}, ...CLOSED].map((state) => [computer(state), other, phone(state)])],
  ['detail', 'a', 'closed to browsers', [{}, ...CLOSED].map((state) => [computer(state), other])],
  ['detail', 'p', 'closed to browsers', [{}, ...CLOSED].map((state) => [computer(), phone(state)])],
  ['list', null, 'closed to browsers', [{}, ...CLOSED].map((state) => [computer(state), other, phone(state)])],
  ['detail', 'a', 'AI clients at work', WORKING.map((ai) => [computer({ ai }), other])],
  ['detail', 'a', 'the computer\'s state', [{}, offline, { ...offline, version: PROTOCOL_VERSION - 1 }, { displays: [] }, { caps: ['workspace', 'vitals'] }].map((state) => [computer(state), other])],
  ['detail', 'a', 'the state of one with several displays', [{}, offline].map((state) => [computer({ displays: several, ...state }), other])],
  ['detail', 'a', 'the kinds turned on by themselves', [[], ['phone'], ['phone', 'tablet', 'emulator', 'simulator']].map((forms) => [computer({ auto_enable: forms }), phone()])],
  ['detail', 'a', 'the first phone found', [[computer(), other], [computer(), phone()]]],
  ['detail', 'p', 'the phone\'s state', [{}, unreached, ...PROBLEMS].map((state) => [computer(), phone(state)])],
  ['detail', 'p', 'the linked entry', [[computer(), phone(), tablet], [computer(), phone({ link: { other: 'q', preferred: true, auto: true } }), { ...tablet, link: { other: 'p', preferred: false, auto: true } }]]],
  ['list', null, 'the devices\' states', [{}, { ai: WORKING[2] }, { ai: WORKING[3] }].map((state) => [computer(state), other, phone(state)])],
  ['list', null, 'a phone\'s problem', PROBLEMS.map((state) => [computer(), other, phone(state)])],
  ['aiclient', null, 'the AI choice', AI.map((ai) => [computer({ ai }), other])],
];

// Boxes by the element's kind and the row or card it is in. A picture's own frame may differ; what holds it may not.
const watch = () => {
  window.fetch = async () => Response.json([]);
  window.boxes = () => {
    const found = {}, count = {};
    for (const el of document.querySelectorAll('#app :is(button, h1, h2, h3, section, .list, .list-row, .setting-row, .switch, .card, .preview, .vitals-card, .detail-ai-head, .computer-status)')) {
      const { x, y, width, height } = el.getBoundingClientRect();
      // How long the words of a name's own button are is not the layout's.
      if (!width || el.matches('.entry-open, .card-open, .detail-ai-now')) continue;
      const row = el.closest('[data-page-focus], .card'), kind = [el.localName, ...[...el.classList].filter((name) => !['clickable', 'offline'].includes(name)), row?.dataset.pageFocus?.split('-').at(-1) ?? row?.querySelector('.card-open')?.textContent].filter(Boolean).join('.')
        .replace('button.preview', 'preview').replace('div.preview', 'preview').replace('section.preview', 'preview');
      const at = count[kind] = (count[kind] ?? 0) + 1;
      found[`${kind}#${at}`] = [x, y + scrollY, width, height];
    }
    return found;
  };
  window.moved = (was, is) => Object.keys(was).filter((key) => is[key]?.some((value, i) => Math.abs(value - was[key][i]) > 1)).map((key) => `${key} ${was[key].map(Math.round)} → ${is[key].map(Math.round)}`);
  window.measure = async (view, id, states) => {
    const app = await import('/js/frames/app/state.js');
    const render = { devices: () => import('/js/pages/devices.js').then((m) => m.renderDevices()), detail: () => import('/js/pages/detail.js').then((m) => m.renderDetail()),
      list: () => import('/js/pages/list.js').then((m) => m.renderList()), aiclient: () => import('/js/pages/ai-client.js').then((m) => Object.entries(m).find(([name]) => name.startsWith('render'))[1]()) }[view];
    app.state.me = { display: 'Sam', user: 'sam' };
    app.state.devicesLoaded = true;
    Object.assign(app.state, { view, deviceId: id });
    const seen = [];
    for (const devices of states) {
      app.setDevices(devices);
      await render();
      await new Promise(requestAnimationFrame);
      seen.push(boxes());
    }
    return { parts: Object.keys(seen[0]).length, moved: seen.slice(1).flatMap((is, i) => moved(seen[0], is).map((text) => `state ${i + 1}: ${text}`)) };
  };
};

for (const lang of LANGS) {
  test(`no state moves or resizes a part of a page in ${lang}`, { timeout: 90000 }, async (t) => {
    const { page, load } = await launch(t), faults = [];
    for (const [width, height, portrait] of SIZES) {
      await page.metrics(width, height, portrait, 1);
      await load({ lang, touch: portrait, portrait });
      await page.eval(`(${watch})()`);
      for (const [view, id, what, states] of SCENES) {
        const { parts, moved } = await page.eval(`measure(${lit(view)}, ${lit(id)}, ${lit(states)})`);
        assert.ok(parts > 3, `${view}: ${what}`);
        faults.push(...moved.map((text) => `${width} ${view}, ${what}, ${text}`));
      }
    }
    assert.deepEqual(faults, []);
    assert.deepEqual(page.errors, []);
  });

  test(`AI clients at work move no control of the desktop's bar in ${lang}`, { timeout: 60000 }, async (t) => {
    const { page, loadTerminalTool } = await launch(t);
    for (const [width, height, portrait] of [SIZES[0], SIZES[2]]) {
      await page.metrics(width, height, portrait, 1);
      await loadTerminalTool(lang, { portrait, example: 'devices' });
      await page.until("!!document.querySelector('.terminal-tool')", 'the workspace');
      for (const id of ['pixel', 'mac']) {
        await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'desktop', computer: ${lit(id)} }))`);
        await page.until(visible('.session .toolbar'), 'the bar');
        await settle(page);
        const seen = await page.eval(`(async () => {
          const { liveDesktop } = await import('/js/frames/app/state.js');
          return ${lit([[], ...WORKING.slice(1).map(({ sessions }) => sessions)])}.map((sessions) => {
            liveDesktop().toolbar.showAi(sessions, () => {});
            return [...document.querySelectorAll('.session .stage, .session .toolbar, .session .toolbar button')].map((el) => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height]; });
          });
        })()`);
        assert.ok(seen[0].length > 6);
        for (const boxes of seen.slice(1)) assert.deepEqual(boxes, seen[0], `${width} ${id}`);
      }
    }
  });
}
