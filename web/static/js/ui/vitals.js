// Components shared by the computer list and detail page.
import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { CAPS } from '../core/proto.js';
import { accessOff } from '../models/device-access.js';
import { tipText } from './tip.js';
import { PENDING } from './waiting.js';

// How full something is: the bar, and the class its surroundings take for a high value.
export const usageLevel = (usage) => usage >= 95 ? ' high' : usage >= 80 ? ' warn' : '';
export const usageBar = (percent) => h('span', { class: 'g-track', 'aria-hidden': 'true' },
  percent === null ? null : h('span', { class: 'g-fill', style: `width: ${percent}%` }));

// A card keeps its three gauges and shows a dash for what is not known; the details leave it out.
function gauge(label, usage, sub, key, unavailable, { detail }) {
  const unknown = !Number.isFinite(usage);
  if (detail && !unavailable && unknown) return null;
  unavailable ||= unknown;
  const percent = unavailable ? null : Math.round(usage);
  const level = unavailable ? ' unavailable' : usageLevel(usage);
  return h('div', { class: `gauge${level}` },
    h('span', { class: 'g-label' }, label),
    h('span', { class: 'g-value' }, unavailable ? [
      h('span', { 'aria-hidden': 'true' }, PENDING),
      h('span', { class: 'g-status' }, t('vitals.unavailable')),
    ] : `${percent}%`),
    usageBar(percent),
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
  const unavailable = !d.online || !!accessOff(d);
  // Capabilities are only sent for the live connection; a computer that never connected has none.
  const supportsVitals = d.caps?.includes(CAPS.VITALS) ?? !!d.version;
  if (detail && (unavailable ? !supportsVitals : !d.vitals)) return null;
  const { cpu, memory = { total: d.machine?.memory }, disks = [] } = d.vitals ?? {};
  const shownDisks = detail && disks.length ? disks : [disks.find((disk) => disk.system === true)];
  const key = `vitals:${d.id}`;
  const gauges = [
    gauge(t('vitals.cpu'), cpu, detail ? cpuModel(d.machine) : '', `${key}:cpu`, unavailable, { detail }),
    gauge(t('vitals.memory'), usedPercent(memory), detail ? capacity(memory, unavailable) : '', `${key}:memory`, unavailable, { detail }),
    ...shownDisks.map((disk) => gauge(
      detail && disk ? t('vitals.diskName', { name: disk.name }) : t('vitals.disk'),
      usedPercent(disk), detail ? capacity(disk, unavailable) : '', `${key}:disk:${disk?.name ?? ''}`, unavailable, { detail })),
  ].filter(Boolean);
  if (!gauges.length) return null;
  const bars = h('div', { class: detail ? 'vitals large' : 'vitals', style: detail ? `--gauge-count: ${gauges.length}` : null }, gauges);
  return detail ? h('section', { class: 'vitals-card', 'aria-label': t('vitals.title') }, bars) : bars;
}
