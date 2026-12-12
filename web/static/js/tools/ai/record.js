// What AI clients did on the computers, by time (docs/security.md, "AI clients at the computer"): narrowed by time, client,
// tool and failures; a call is one line and opens in place. The record is folded each time the tool is shown, opened and
// folded again by its heading. Computers are asked only while it is open.
import { h, svg } from '../../core/dom.js';
import { emptyState, ICONS } from '../../ui/controls.js';
import { applyTexts, currentLang, t } from '../../core/i18n.js';
import { socket } from '../../core/net.js';
import { Signal } from '../../core/proto.js';
import { dropdown } from '../../ui/menu.js';
import { RANGES, auditQuery } from './record-query.js';
import { addPage, callKey, mergeCalls } from './record-pages.js';
import { waitingCard } from '../../ui/waiting.js';

// New calls appear: the first page is asked for again this often.
const EVERY = 15000;
const keeps = (d) => Array.isArray(d.tools) && d.tools.includes('audit_read');

let listener;
export const onAudit = (message) => listener?.(message);

const pad = (n) => String(n).padStart(2, '0');
// The time a call started, to the second; the date too when it was not today.
function when(at) {
  const date = new Date(at * 1000);
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return new Date().toDateString() === date.toDateString() ? time : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
}
const ok = (r) => r === 'ok' || r === 'running';
// The outcome in words: done, running, or why not (the error's code is in the details).
function outcome(r) {
  if (r === 'ok') return t('audit.ok');
  if (r === 'running') return t('audit.running');
  const words = t(`audit.code.${r}`);
  return words === `audit.code.${r}` ? t('audit.code.failed') : words;
}
const took = (ms) => (ms == null ? '' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export function aiRecord({ devices }) {
  const choice = { range: 'all', from: '', to: '', client: '', tool: '', failed: false };
  let pages = new Map(), open = new Set(), asked = new Map(), timer, shown = [];
  const filters = h('div', { class: 'audit-filters' }), list = h('div', { class: 'list audit-list' }), none = emptyState(''), loading = waitingCard(t('audit.loading'));
  loading.querySelector('p').dataset.i18n = 'audit.loading';
  const earlier = h('button', { class: 'btn compact', type: 'button', 'data-i18n': 'audit.earlier', onclick: () => { for (const id of merged().older) ask(id, pages.get(id).next); } }, t('audit.earlier'));
  const fold = h('button', { class: 'heading-toggle', type: 'button', 'aria-expanded': 'false', onclick: () => setOpen(!opened) },
    h('span', { 'data-i18n': 'audit.title' }, t('audit.title')), svg(ICONS.chevron));
  const body = h('div', { class: 'audit-body', hidden: true }, filters, list, none, loading, earlier);
  const el = h('section', { class: 'audit', 'data-section': 'record' }, h('h3', { class: 'form-heading' }, fold), body);
  let active = false, opened = false;
  const merged = () => mergeCalls(shown.map(({ id }) => ({ computer: id, loaded: pages.get(id) })));

  function ask(device, offset = 0) {
    if (!socket.isOpen()) return;
    asked.set(device, offset);
    socket.sendNow({ type: Signal.AUDIT_REQ, device, query: { ...auditQuery(choice), offset } });
  }

  function receive({ device, page }) {
    if (!asked.has(device)) return;
    pages.set(device, addPage(pages.get(device), page, asked.get(device)));
    asked.delete(device);
    draw();
  }

  function choose(change) {
    Object.assign(choice, change);
    pages = new Map();
    asked = new Map();
    open = new Set();
    for (const { id } of shown) ask(id);
    draw();
  }

  function filterMenu(label, key, options) {
    const button = h('button', { class: 'btn compact picker', type: 'button', 'aria-label': label },
      (options.find(([id]) => id === choice[key]) ?? options[0])[1], svg(ICONS.chevron));
    return dropdown(`audit-${key}`, button, (item) => options.map(([id, text]) => item(text, () => choose({ [key]: id }), { checked: id === choice[key] })),
      { floating: true, align: 'start' }).el;
  }

  function date(label, key) {
    return h('input', { class: 'input', type: 'date', value: choice[key], 'aria-label': label, onchange: (event) => choose({ [key]: event.target.value }) });
  }

  let drawnFilters;
  function drawFilters({ clients, tools }) {
    const key = JSON.stringify([choice, clients, tools, t('audit.range')]);
    if (key === drawnFilters) return;
    drawnFilters = key;
    const named = (values) => values.map((value) => [value, value]);
    filters.replaceChildren(...[
      filterMenu(t('audit.range'), 'range', RANGES.map((range) => [range, t(`audit.range.${range}`)])),
      choice.range === 'custom' && date(t('audit.from'), 'from'), choice.range === 'custom' && date(t('audit.to'), 'to'),
      filterMenu(t('audit.client'), 'client', [['', t('audit.allClients')], ...named(clients)]),
      filterMenu(t('audit.tool'), 'tool', [['', t('audit.allTools')], ...named(tools)]),
      h('label', { class: 'audit-filter' }, h('input', { type: 'checkbox', checked: choice.failed, onchange: (event) => choose({ failed: event.target.checked }) }), t('audit.failedOnly')),
    ].filter(Boolean));
  }

  // One call: its line (a card on a narrow page), opening in place to all that was recorded.
  function row(call) {
    const key = `${call.computer}|${callKey(call)}`, expanded = open.has(key);
    const computer = shown.find(({ id }) => id === call.computer)?.name ?? '';
    const toggle = () => { if (expanded) open.delete(key); else open.add(key); draw(); list.querySelector(`[data-call="${CSS.escape(key)}"] > button`)?.focus({ preventScroll: true }); };
    const line = h('button', { class: 'audit-line', type: 'button', 'aria-expanded': String(expanded), onclick: toggle },
      h('span', { class: 'col-when' }, when(call.at)), h('span', { class: 'col-client' }, call.client), h('span', { class: 'col-computer' }, computer),
      h('span', { class: 'col-tool mono' }, call.tool), h('span', { class: 'col-args' }, call.args),
      h('span', { class: `col-result ${ok(call.result) ? '' : 'failed'}` }, outcome(call.result)), h('span', { class: 'col-took' }, took(call.ms)));
    const item = (label, value, cls = '') => (value === '' || value == null ? null : [h('dt', {}, label), h('dd', { class: cls }, value)]);
    return h('div', { class: expanded ? 'audit-call open' : 'audit-call', 'data-call': key }, line, expanded ? h('dl', { class: 'audit-detail' },
      item(t('audit.when'), when(call.at)), item(t('audit.client'), call.client), item(t('audit.computer'), computer), item(t('audit.tool'), call.tool, 'mono'),
      item(t('audit.args'), call.args, 'mono wrap'),
      item(t('audit.result'), ok(call.result) ? outcome(call.result) : `${outcome(call.result)} (${call.result})`, ok(call.result) ? '' : 'failed'),
      item(t('audit.detail'), call.detail, 'wrap'), item(t('audit.took'), took(call.ms)), item(t('audit.session'), call.session, 'mono')) : null);
  }

  function draw() {
    const all = merged(), waiting = shown.length && !shown.some(({ id }) => pages.has(id));
    drawFilters(all);
    el.toggleAttribute('data-one', shown.length < 2);
    earlier.hidden = !all.older.length;
    list.hidden = !all.calls.length;
    none.hidden = !list.hidden || waiting;
    loading.hidden = !list.hidden || !waiting;
    // Computers that are online but keep no record have nothing to show; only all of them offline is said so.
    none.lastElementChild.textContent = t(devices().some(({ online }) => online) ? 'audit.none' : 'audit.offline');
    filters.hidden = !shown.length;
    list.replaceChildren(...all.calls.map(row));
  }

  function setOpen(next) {
    opened = next;
    fold.setAttribute('aria-expanded', String(opened));
    body.hidden = !opened;
    stopAsking();
    if (!opened || !active) return;
    listener = receive;
    refresh();
    // A page gone (a computer's page left) stops asking with it.
    timer = setInterval(() => { if (el.isConnected) for (const { id } of shown) ask(id); else stopAsking(); }, EVERY);
  }

  function stopAsking() {
    clearInterval(timer);
    if (listener === receive) listener = undefined;
    asked.clear();
    shown = [];
  }

  let language = currentLang();
  function refresh() {
    if (language !== currentLang()) {
      language = currentLang();
      applyTexts(el);
    }
    if (!opened || !active) return;
    const next = devices().filter((d) => d.online && keeps(d));
    const before = new Set(shown.map(({ id }) => id));
    shown = next;
    for (const { id } of next) if (!before.has(id) || (!pages.has(id) && !asked.has(id))) ask(id);
    draw();
  }

  return { el, refresh, show() {
    active = true;
    setOpen(false);
  }, hide() {
    active = false;
    stopAsking();
  } };
}
