import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

globalThis.document = {
  documentElement: {},
  getElementById: () => null,
  addEventListener() {},
  createElement: (tag) => ({
    tag, children: [], attrs: {},
    setAttribute(key, value) { this.attrs[key] = value; },
    append(child) { this.children.push(child); },
    get textContent() { return this.children.map((child) => child.textContent ?? child).join(''); },
  }),
};
globalThis.matchMedia = () => ({ matches: false });
globalThis.fetch = async (path) => ({
  ok: true, json: () => JSON.parse(readFileSync(new URL(`../../web/static/${path}`, import.meta.url), 'utf8')),
});
const { setLanguage } = await import('../../web/static/js/i18n.js');
const { statusLine, thumbFor } = await import('../../web/static/js/views/common.js');
const { vitalsBars } = await import('../../web/static/js/views/vitals.js');
await setLanguage('en');

const GiB = 1024 ** 3;
const TiB = 1024 ** 4;
const disk = (name, used, total, system) => ({ name, used, total, system });
const device = {
  online: true, version: 5, app: '0.1.3', os: 'windows',
  machine: { cpu: 'Intel Core i7', cores: 12, threads: 20, memory: 32 * GiB },
  vitals: {
    cpu: 79,
    memory: { used: 16 * GiB, total: 32 * GiB },
    disks: [disk('C:', 0.625 * TiB, 2 * TiB), disk('D:', Math.ceil(0.95 * 512 * GiB), 512 * GiB, true)],
  },
};

test('status shows app version and measured latency, with four signal levels', () => {
  for (const [rtt, bars] of [[0, 4], [29, 4], [30, 3], [79, 3], [80, 2], [149, 2], [150, 1]]) {
    const { children: [, presence, latency, version] } = statusLine({ ...device, vitals: { rtt } }).children[0];
    assert.equal(presence.textContent, 'Online ·');
    assert.equal(latency.textContent, rtt ? `${rtt} ms` : '<1 ms');
    assert.equal(latency.children[0].children.length, 4);
    assert.equal(latency.children[0].children.filter((bar) => bar.className === 'on').length, bars);
    assert.equal(version.textContent, 'v0.1.3');
  }
  const offline = { ...device, online: false, vitals: { ...device.vitals, rtt: 12 } };
  const legacy = { online: true, version: 5 };
  for (const [computer, expected] of [
    [offline, ['', 'Offline', 'v0.1.3']],
    [legacy, ['', 'Online']],
    [device, ['', 'Online', 'v0.1.3']],
  ]) assert.deepEqual(statusLine(computer).children[0].children.map((node) => node.textContent), expected);
  assert.equal(thumbFor(legacy).textContent, 'This computer needs an update');
});

test('gauges stay hidden without vitals support or while waiting for an online sample', () => {
  for (const input of [
    { online: false },
    { online: true, version: 7, caps: ['input'] },
    { online: false, version: 7, caps: ['input'] },
    { online: true, version: 7, caps: ['vitals'] },
  ]) {
    assert.equal(vitalsBars(input), null);
    assert.equal(vitalsBars(input, { detail: true }), null);
  }
});

test('offline gauges show unavailable usage and preserve known capacities', () => {
  const offline = { ...device, online: false, version: undefined, caps: ['vitals'] };
  const defaultLabels = ['CPU', 'Memory', 'Disk'];
  const hardwareTips = ['Intel Core i7 · 12 cores 20 threads', '32 GB'];
  for (const [computer, detailLabels, tips] of [
    [{ id: 'pc', online: false, version: 5, app: '0.1.3' }, defaultLabels, [undefined, undefined, undefined]],
    [{ ...offline, vitals: undefined }, defaultLabels, [...hardwareTips, undefined]],
    [offline, ['CPU', 'Memory', 'Disk C:', 'Disk D:'], [...hardwareTips, '2.0 TB', '512 GB']],
  ]) {
    const compact = vitalsBars(computer);
    const detail = vitalsBars(computer, { detail: true }).children[0];
    assert.deepEqual(detail.children.map((gauge) => gauge.children[3]?.textContent), tips);
    for (const [bars, labels] of [[compact, defaultLabels], [detail, detailLabels]]) {
      assert.deepEqual(bars.children.map((gauge) => gauge.children[0].textContent), labels);
      for (const { children: [, value, track] } of bars.children) {
        const [dash, status] = value.children;
        assert.equal(dash.textContent, '—');
        assert.equal(dash.attrs['aria-hidden'], 'true');
        assert.equal(status.textContent, 'Not available');
        assert.equal(status.attrs['aria-hidden'], undefined);
        assert.equal(track.children.length, 0);
      }
    }
  }
});

test('list shows CPU, memory and the system disk with usage thresholds', () => {
  for (const [cpu, level] of [[79.9, 'gauge'], [80, 'gauge warn'], [94.9, 'gauge warn'], [95, 'gauge high']]) {
    const { children } = vitalsBars({ ...device, vitals: { ...device.vitals, cpu } });
    assert.deepEqual(children.map((gauge) => gauge.textContent), [`CPU${Math.round(cpu)}%`, 'Memory50%', 'Disk95%']);
    assert.equal(children[0].className, level);
    assert.equal(children[0].children[2].children[0].attrs.style, `width: ${Math.round(cpu)}%`);
  }
  const linux = { ...device, os: 'linux', vitals: { ...device.vitals, disks: [disk('/home', 5, 10), disk('/', 2, 10, true)] } };
  assert.equal(vitalsBars(linux).children[2].textContent, 'Disk20%');
  const unmarked = { ...linux, vitals: { ...linux.vitals, disks: [disk('/', 2, 10)] } };
  assert.equal(vitalsBars(unmarked).children.length, 2);
});

test('detail includes the CPU model, topology and capacities for every disk', () => {
  const card = vitalsBars(device, { detail: true });
  assert.equal(card.tag, 'section');
  assert.equal(card.attrs['aria-label'], 'Vitals');
  assert.deepEqual(card.children[0].children.map((gauge) => gauge.children[3]?.textContent), [
    'Intel Core i7 · 12 cores 20 threads', '16 GB used of 32 GB',
    '0.6 TB used of 2.0 TB', '486 GB used of 512 GB',
  ]);
  assert.deepEqual(card.children[0].children.map((gauge) => gauge.children[0].textContent), ['CPU', 'Memory', 'Disk C:', 'Disk D:']);
  const noMachine = vitalsBars({ ...device, machine: undefined }, { detail: true });
  assert.equal(noMachine.children[0].children[0].children.length, 3);
});

test('binary capacities keep used and total distinguishable at small differences', () => {
  for (const [used, total, expected] of [
    [930_000_000_000, 1_000_000_000_000, '866 GB used of 931 GB'],
    [Math.round(0.93 * TiB), TiB, '0.9 TB used of 1.0 TB'],
    [0.125 * GiB, 0.5 * GiB, '0.1 GB used of 0.5 GB'],
    [3.0625 * GiB, 3.09375 * GiB, '3.06 GB used of 3.09 GB'],
    [1.0009765625 * GiB, 1.001953125 * GiB, '1.001 GB used of 1.002 GB'],
    [3 * GiB, 3 * GiB, '3.0 GB used of 3.0 GB'],
  ]) {
    const input = { ...device, vitals: { ...device.vitals, disks: [disk('D:', used, total, true)] } };
    const { children: [bars] } = vitalsBars(input, { detail: true });
    assert.equal(bars.children[2].children[3].textContent, expected);
  }
});

test('the memory label and unavailable text are localized on both views', async () => {
  for (const [lang, label, unavailable] of [
    ['en', 'Memory', 'Not available'], ['zh-Hans', '内存', '暂无数据'], ['zh-Hant', '記憶體', '暫無資料'],
  ]) {
    await setLanguage(lang);
    const offline = { online: false, version: 5 };
    for (const detail of [false, true]) {
      const bars = vitalsBars(device, { detail });
      const offlineBars = vitalsBars(offline, { detail });
      const getMemory = (node) => (detail ? node.children[0] : node).children[1].children;
      assert.equal(getMemory(bars)[0].textContent, label);
      const [name, value] = getMemory(offlineBars);
      assert.equal(name.textContent, label);
      assert.equal(value.children[1].textContent, unavailable);
    }
  }
});
