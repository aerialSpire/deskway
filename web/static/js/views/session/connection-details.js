// The toolbar's connection details show the path, how the computer is sending, and readings,
// with the previous window when available. The same panel stays mounted while values change,
// so focus is preserved.
import { h } from '../../dom.js';
import { currentLang, t } from '../../i18n.js';
import { SHARP_FPS } from '../../session/constraints.js';

const ms = (n, f) => `${f(n, 0)} ms`;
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

export function panelActions({ route, relayOnly, canRelay, reprobe, hasVideo }) {
  return {
    relay: relayOnly ? 'auto' : canRelay && route === 'direct' ? 'use' : null,
    reprobe: reprobe && hasVideo,
  };
}

export class ConnectionDetails {
  constructor(close, { relay, reprobe }) {
    const id = 'connection-details';
    const heading = h('h2', { id: `${id}-title` }, t('connectionDetails.title'));
    const dismiss = h('button', { type: 'button', class: 'btn compact icon', 'aria-label': t('common.close'), onclick: close }, '×');
    this.pathRows = ['path', 'computerRelay', 'browserRelay', 'sending'].map((key) => {
      const value = h('td');
      const label = h('th', { scope: 'row' }, t(`connectionDetails.${key}`));
      return { key, value, el: h('tr', { hidden: true }, label, value) };
    });
    this.pathTable = h('table', { class: 'connection-readings connection-path', hidden: true },
      h('tbody', {}, this.pathRows.map((r) => r.el)));
    // What the relay button does now: 'use' the relay, or go back to 'auto'.
    this.relayAction = null;
    this.relayButton = h('button', { type: 'button', class: 'btn compact', onclick: () => relay(this.relayAction === 'use') });
    this.reprobeButton = h('button', { type: 'button', class: 'btn compact', onclick: reprobe }, t('connectionDetails.reprobe'));
    this.actions = h('div', { class: 'connection-actions', hidden: true }, this.relayButton, this.reprobeButton);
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
      h('div', { class: 'connection-details-head' }, heading, dismiss), this.pathTable, this.actions, readings);
  }

  update({ path, current, previous, mode, sending, relayOnly, canRelay, reprobe }) {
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
    const actions = panelActions({ route, relayOnly, canRelay, reprobe, hasVideo });
    this.actions.hidden = !actions.relay && !actions.reprobe;
    this.relayAction = actions.relay;
    this.relayButton.hidden = !actions.relay;
    if (actions.relay) this.relayButton.textContent = t(actions.relay === 'use' ? 'connectionDetails.useRelay' : 'connectionDetails.autoPath');
    this.reprobeButton.hidden = !actions.reprobe;
    const hasPrevious = this.rows.some(({ key }) => current[key] != null && previous[key] != null);
    this.header.hidden = !hasPrevious;
    this.previous.hidden = !hasPrevious;
    this.sharp.hidden = mode !== 'sharp';
    const number = (value, maximumFractionDigits, minimumFractionDigits = 0) =>
      value.toLocaleString(currentLang(), { maximumFractionDigits, minimumFractionDigits });
    for (const row of this.rows) {
      const { key, format, optional } = row;
      row.el.hidden = key !== 'rtt' && (!hasVideo || (optional && current[key] == null));
      row.previous.hidden = !hasPrevious;
      row.current.textContent = current[key] == null ? '—' : format(current[key], number);
      row.previous.textContent = current[key] == null || previous[key] == null ? '—' : format(previous[key], number);
    }
    return hasPath || hasVideo || current.rtt != null;
  }
}
