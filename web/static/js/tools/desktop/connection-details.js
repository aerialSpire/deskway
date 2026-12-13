// The toolbar's connection details show the path, how the computer is sending, and readings,
// with the previous window when available. The same panel stays mounted while values change,
// so focus is preserved.
import { h } from '../../core/dom.js';
import { currentLang, t } from '../../core/i18n.js';
import { listRow } from '../../ui/controls.js';
import { connectionMethods, standardMethod } from '../../session/connection-methods.js';
import { SHARP_FPS } from '../../session/constraints.js';
import { PENDING } from '../../ui/waiting.js';

const ms = (n, f) => `${f(n, 0)} ms`;
const number = (value, maximumFractionDigits, minimumFractionDigits = 0) =>
  value.toLocaleString(currentLang(), { maximumFractionDigits, minimumFractionDigits });
const bps = (n, f) => n < 1_000_000 ? `${f(n / 1_000, 0)} kbps` : `${f(n / 1_000_000, 1)} Mbps`;
// `optional`: shown only with a value (not every browser reports jitter; the computer's
// estimate comes from its first report on).
const METRICS = [
  { key: 'rtt', format: ms },
  { key: 'jitter', format: ms, optional: true },
  { key: 'loss', format: (n, f) => `${f(n * 100, 1, 1)}%` },
  { key: 'fps', format: (n, f) => `${f(n, 1)} fps` },
  { key: 'bitrate', format: bps },
  { key: 'estimate', format: bps, optional: true },
];

export class ConnectionDetails {
  constructor(close, { useMethod, reprobe }) {
    const id = 'connection-details';
    const heading = h('h2', { id: `${id}-title` }, t('connectionDetails.title'));
    const dismiss = h('button', { type: 'button', 'data-keyboard-focus': true, class: 'btn compact icon', 'aria-label': t('common.close'), onclick: close }, '×');
    this.pathRows = ['path', 'computerRelay', 'browserRelay', 'sending'].map((key) => {
      const value = h('td');
      const label = h('th', { scope: 'row' }, t(`connectionDetails.${key}`));
      return { key, value, el: h('tr', { hidden: true }, label, value) };
    });
    this.pathTable = h('table', { class: 'connection-readings connection-path', hidden: true },
      h('tbody', {}, this.pathRows.map((r) => r.el)));
    this.method = standardMethod.id;
    this.methods = connectionMethods.map(({ id }) => {
      const prefix = `connectionDetails.method.${id}`;
      const name = h('span', { id: `method-${id}-name` }, t(`${prefix}.name`));
      const info = h('span', { id: `method-${id}-info` }, t(`${prefix}.info`));
      const reason = h('span', { id: `method-${id}-reason`, class: 'method-reason', hidden: true });
      const best = h('span');
      const input = h('input', { type: 'radio', 'data-keyboard-focus': true, name: 'connection-method', value: id,
        'aria-labelledby': name.id, 'aria-describedby': `${info.id} ${reason.id}`,
        onchange: async () => {
          try { await useMethod(id); }
          finally { for (const item of this.methods) item.input.checked = item.id === this.method; }
        } });
      const row = listRow({ tag: 'label', dense: true, name, sub: [info, reason], choice: input, end: best });
      return { id, row, input, reason, best };
    });
    const methods = h('fieldset', { class: 'connection-methods' },
      h('legend', {}, t('connectionDetails.method')), h('div', { class: 'list' }, this.methods.map(({ row }) => row)));
    this.reprobeButton = h('button', { type: 'button', 'data-keyboard-focus': true, class: 'btn compact', onclick: reprobe }, t('connectionDetails.reprobe'));
    const actions = h('div', { class: 'connection-actions', hidden: true }, this.reprobeButton);
    this.previous = h('th', { scope: 'col' }, t('connectionDetails.previous'));
    this.header = h('thead', {}, h('tr', {}, h('th', { scope: 'col', 'aria-label': t('connectionDetails.metric') }),
      h('th', { scope: 'col' }, t('connectionDetails.recent')), this.previous));
    this.sharp = h('span', { class: 'reading-note', hidden: true }, t('connectionDetails.sharp', { fps: SHARP_FPS }));
    const notes = {
      fps: this.sharp,
      estimate: h('span', { class: 'reading-note' }, t('connectionDetails.estimateNote')),
    };
    this.rows = METRICS.map(({ key, format, optional }) => {
      const current = h('td');
      const previous = h('td');
      const label = h('th', { scope: 'row' }, t(`connectionDetails.${key}`), notes[key] ?? null);
      return { key, format, optional, current, previous, el: h('tr', {}, label, current, previous) };
    });
    const readings = h('table', { class: 'connection-readings' }, this.header, h('tbody', {}, this.rows.map((r) => r.el)));
    this.el = h('section', { id, class: 'panel connection-details', 'aria-labelledby': heading.id },
      h('div', { class: 'connection-details-head' }, heading, dismiss), this.pathTable, methods, actions, readings);
  }

  updateMethods(status, selected, received) {
    this.method = selected;
    for (const item of this.methods) {
      const unavailable = status.find(({ id }) => id === item.id)?.unavailable;
      item.input.checked = item.id === selected;
      item.input.disabled = !!unavailable;
      item.reason.hidden = !unavailable;
      item.reason.textContent = unavailable ? t(`connectionDetails.method.${unavailable}`) : '';
      if (item.id === selected && received != null && received > (item.rate ?? -1)) {
        item.rate = received;
        item.best.textContent = t('connectionDetails.method.best', { rate: bps(received, number) });
      }
    }
  }

  update({ path, current, previous, mode, sending, reprobe }) {
    const { route, sameNetwork, computerRelay, browserRelay, relayProtocol } = path;
    const kind = route === 'direct' ? (sameNetwork ? 'sameNetwork' : 'internet') : route;
    const hasPath = route !== 'connected';
    const protocol = relayProtocol?.toUpperCase();
    const pathValues = {
      path: hasPath ? t(`connectionDetails.path.${kind}`) : '',
      computerRelay,
      browserRelay: browserRelay && protocol ? `${browserRelay} (${protocol})` : browserRelay || protocol,
      sending: sending && t(`connectionDetails.sending.${sending}`),
    };
    this.pathTable.hidden = !hasPath;
    for (const { key, value, el } of this.pathRows) {
      const text = pathValues[key] || '';
      el.hidden = !text;
      value.textContent = text;
    }

    const hasVideo = this.rows.some(({ key }) => key !== 'rtt' && current[key] != null);
    this.reprobeButton.parentElement.hidden = !(reprobe && hasVideo);
    const hasPrevious = this.rows.some(({ key }) => current[key] != null && previous[key] != null);
    this.header.hidden = !hasPrevious;
    this.previous.hidden = !hasPrevious;
    this.sharp.hidden = mode !== 'sharp';
    for (const row of this.rows) {
      const { key, format, optional } = row;
      row.el.hidden = key !== 'rtt' && (!hasVideo || (optional && current[key] == null));
      row.previous.hidden = !hasPrevious;
      row.current.textContent = current[key] == null ? PENDING : format(current[key], number);
      row.previous.textContent = current[key] == null || previous[key] == null ? PENDING : format(previous[key], number);
    }
  }
}
