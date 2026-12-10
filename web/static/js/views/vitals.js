// Components shared by the computer list and detail page.
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { CAPS, LATENCY_BARS_MS } from '../proto.js';
import { tipText } from '../ui/tip.js';

export function latency(d) {
  const rtt = d.online ? d.vitals?.rtt : undefined;
  if (!Number.isFinite(rtt)) return null;
  const bars = 4 - LATENCY_BARS_MS.filter((bound) => rtt >= bound).length;
  return h('span', { class: bars === 1 ? 'lat warn' : 'lat', title: t('vitals.latency') },
    h('span', { class: 'signal', 'aria-hidden': 'true' },
      Array.from({ length: 4 }, (_, i) => h('i', { class: i < bars ? 'on' : '' }))),
    t(rtt ? 'vitals.ms' : 'vitals.subMs', { rtt }));
}

function gauge(label, usage, sub, key, unavailable) {
  if (!unavailable && !Number.isFinite(usage)) return null;
  const percent = unavailable ? null : Math.round(usage);
  const level = unavailable ? ' unavailable' : usage >= 95 ? ' high' : usage >= 80 ? ' warn' : '';
  return h('div', { class: `gauge${level}` },
    h('span', { class: 'g-label' }, label),
    h('span', { class: 'g-value' }, unavailable ? [
      h('span', { 'aria-hidden': 'true' }, '—'),
      h('span', { class: 'g-status' }, t('vitals.unavailable')),
    ] : `${percent}%`),
    h('span', { class: 'g-track', 'aria-hidden': 'true' },
      unavailable ? null : h('span', { class: 'g-fill', style: `width: ${percent}%` })),
    sub ? tipText(key, sub, 'g-sub') : null);
}

const usedPercent = (usage) => usage?.total > 0 ? 100 * usage.used / usage.total : undefined;

function capacity({ used, total } = {}, unavailable) {
  if (!(total > 0)) return '';
  const terabyte = 1024 ** 4;
  const unit = total >= terabyte ? 'TB' : 'GB';
  const divisor = unit === 'TB' ? terabyte : 1024 ** 3;
  const format = (value) => value.toFixed(value < 10 ? 1 : 0);
  if (unavailable) return `${format(total / divisor)} ${unit}`;
  const values = [used / divisor, total / divisor];
  let sizes = values.map(format);
  for (let decimals = 2; used !== total && Number(sizes[0]) === Number(sizes[1]); decimals++) {
    sizes = values.map((value) => value.toFixed(decimals));
  }
  return t('vitals.capacity', { used: `${sizes[0]} ${unit}`, total: `${sizes[1]} ${unit}` });
}

function cpuModel(machine) {
  if (!machine) return '';
  const { cpu, cores, threads } = machine;
  const topology = [
    cores > 0 && t('vitals.cores', { n: cores }),
    threads > 0 && t('vitals.threads', { n: threads }),
  ].filter(Boolean).join(' ');
  return [cpu, topology].filter(Boolean).join(' · ');
}

export function vitalsBars(d, { detail = false } = {}) {
  const unavailable = !d.online;
  // Capabilities are only sent for the live connection; a computer that never connected has none.
  const supportsVitals = d.caps?.includes(CAPS.VITALS) ?? !!d.version;
  if (unavailable ? !supportsVitals : !d.vitals) return null;
  const { cpu, memory = { total: d.machine?.memory }, disks = [] } = d.vitals ?? {};
  const shownDisks = detail && disks.length ? disks : [disks.find((disk) => disk.system === true)];
  const key = `vitals:${d.id}`;
  const gauges = [
    gauge(t('vitals.cpu'), cpu, detail ? cpuModel(d.machine) : '', `${key}:cpu`, unavailable),
    gauge(t('vitals.memory'), usedPercent(memory), detail ? capacity(memory, unavailable) : '', `${key}:memory`, unavailable),
    ...shownDisks.map((disk) => gauge(
      detail && disk ? t('vitals.diskName', { name: disk.name }) : t('vitals.disk'),
      usedPercent(disk), detail ? capacity(disk, unavailable) : '', `${key}:disk:${disk?.name ?? ''}`, unavailable)),
  ].filter(Boolean);
  if (!gauges.length) return null;
  const bars = h('div', { class: detail ? 'vitals large' : 'vitals', style: detail ? `--gauge-count: ${gauges.length}` : null }, gauges);
  return detail ? h('section', { class: 'vitals-card', 'aria-label': t('vitals.title') }, bars) : bars;
}
