// What AI clients did on the devices, by time (docs/security.md, "AI clients at the computer"): narrowed by time, client,
// tool, device and failures; a call is one line, naming the device it was for and how that device was reached, and opens
// in place. The record is folded each time the tool is shown, opened and folded again by its heading. A computer keeps
// the record of the phones and tablets it reaches too: a proxied device's is asked with its own id, and the computer
// answers with that device's calls only. Devices are asked only while it is open.
import { h, svg } from '../../core/dom.js';
import { emptyState, ICONS, choiceLabel } from '../../ui/controls.js';
import { applyTexts, currentLang, t } from '../../core/i18n.js';
import { socket } from '../../core/net.js';
import { Signal } from '../../core/proto.js';
import { dropdown } from '../../ui/menu.js';
import { keyedViews, setAttr, setText, syncChildren } from '../../ui/dom-update.js';
import { RANGES, auditQuery } from './record-query.js';
import { addPage, callKey, mergeCalls } from './record-pages.js';
import { waitingCard } from '../../ui/waiting.js';
import { state } from '../../frames/app/state.js';

// New calls appear: the first page is asked for again this often.
const EVERY = 15000;
// The computer that keeps a device's record and answers for it: the device itself, or a proxied device's host.
const keeper = (d) => state.devices.find(({ id }) => id === d.host) ?? d;
const keeps = (d) => { const k = keeper(d); return k.online && Array.isArray(k.tools) && k.tools.includes('audit_read'); };
const deviceName = (id) => state.devices.find((d) => d.id === id)?.name ?? '';
// How the device was reached, beside its name: a computer's own Deskway goes unsaid.
const ACCESS = { adb: 'ADB', wda: 'WDA' };
const target = (call) => [deviceName(call.target || call.computer), ACCESS[call.access]].filter(Boolean).join(' · ');

let listener;
let sequence = 0;
export function onAudit(message) {
  listener?.(message);
}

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
  const asked = new Map(), expired = new Set();
  const choice = { range: 'all', from: '', to: '', client: '', tool: '', target: '', failed: false };
  let pages = new Map(), open = new Set(), timer, shown = [];
  const filters = h('div', { class: 'audit-filters' }), list = h('div', { class: 'list audit-list' }), none = emptyState(''), loading = waitingCard(t('audit.loading'));
  loading.querySelector('p').dataset.i18n = 'audit.loading';
  const earlier = h('button', { class: 'btn compact', type: 'button', 'data-i18n': 'audit.earlier', onclick: () => { for (const id of merged().older) ask(id, pages.get(id).next); } }, t('audit.earlier'));
  const fold = h('button', { class: 'heading-toggle', type: 'button', 'aria-expanded': 'false', onclick: () => setOpen(!opened) },
    h('span', { 'data-i18n': 'audit.title' }, t('audit.title')), svg(ICONS.chevron));
  const retry = h('div', { class: 'audit-retry', role: 'status', hidden: true },
    h('span', { 'data-i18n': 'audit.timeout' }, t('audit.timeout')),
    h('button', { class: 'btn compact', type: 'button', 'data-keyboard-focus': true, 'data-i18n': 'common.retry',
      onclick: () => { for (const id of expired) resend(id); } }, t('common.retry')));
  const body = h('div', { class: 'audit-body', hidden: true }, filters, list, none, loading, retry, earlier);
  const el = h('section', { class: 'audit', 'data-section': 'record' }, h('h3', { class: 'form-heading' }, fold), body);
  let active = false, opened = false;
  const merged = () => mergeCalls(shown.map(({ id }) => ({ computer: id, loaded: pages.get(id) })));

  function ask(device, offset = 0) {
    if (!socket.isOpen()) return;
    const pending = asked.get(device);
    if (pending && pending.socket === socket.ws) {
      if (offset && pending.pages === pages && !pending.offset) pending.earlier = offset;
      return;
    }
    const probe = String(++sequence);
    asked.set(device, { pages, offset, socket: socket.ws, probe });
    socket.sendNow({ type: Signal.AUDIT_REQ, device, probe, query: { ...auditQuery(choice), offset } });
  }

  function resend(device) {
    const pending = asked.get(device);
    asked.delete(device);
    ask(device, pending?.pages === pages ? pending.earlier ?? pending.offset : 0);
  }

  // A request made just before a poll gets at least one full polling interval.
  function poll() {
    if (!el.isConnected) return stopAsking();
    for (const { id } of shown) {
      const pending = asked.get(id);
      if (!pending) ask(id);
      else if (!pending.polled) pending.polled = true;
      else {
        expired.add(id);
        resend(id);
      }
    }
    draw();
  }

  function receive({ device, page, probe }) {
    const request = asked.get(device);
    if (!request || request.probe !== probe) return;
    asked.delete(device);
    expired.delete(device);
    if (request.pages !== pages) return ask(device);
    pages.set(device, addPage(pages.get(device), page, request.offset));
    if (request.earlier) ask(device, request.earlier);
    draw();
  }

  function choose(change) {
    Object.assign(choice, change);
    expired.clear();
    pages = new Map();
    open = new Set();
    for (const { id } of shown) ask(id);
    draw();
  }

  function filterMenu(label, key, options) {
    const button = h('button', { class: 'btn compact picker', type: 'button', 'aria-label': label },
      choiceLabel(options().find(([id]) => id === choice[key])?.[1] ?? choice[key], options().map(([, text]) => text)), svg(ICONS.chevron));
    return dropdown(`audit-${key}`, button, (item) => options().map(([id, text]) => item(text, () => choose({ [key]: id }), { checked: id === choice[key] })),
      { align: 'start' }).el;
  }

  function date(label, key) {
    return h('input', { class: 'input', type: 'date', value: choice[key], 'aria-label': label, onchange: (event) => choose({ [key]: event.target.value }) });
  }

  let drawnFilters, names;
  // Read new client and tool names when opening the menu. A reply must
  // never replace a filter under the pointer.
  // The devices whose calls the shown computers keep: themselves and the phones and tablets they reach.
  const targets = () => state.devices.filter((d) => shown.some(({ id }) => id === d.id || id === d.host));
  function drawFilters({ clients, tools }) {
    names = { clients, tools };
    const several = targets().length > 1;
    const key = JSON.stringify([choice.range, choice.client, choice.tool, choice.target, several, currentLang()]);
    if (key === drawnFilters) return;
    drawnFilters = key;
    const named = (values) => values.map((value) => [value, value]);
    filters.replaceChildren(...[
      filterMenu(t('audit.range'), 'range', () => RANGES.map((range) => [range, t(`audit.range.${range}`)])),
      choice.range === 'custom' && date(t('audit.from'), 'from'), choice.range === 'custom' && date(t('audit.to'), 'to'),
      filterMenu(t('audit.client'), 'client', () => [['', t('audit.allClients')], ...named(names.clients)]),
      filterMenu(t('audit.tool'), 'tool', () => [['', t('audit.allTools')], ...named(names.tools)]),
      several && filterMenu(t('audit.device'), 'target', () => [['', t('audit.allDevices')], ...targets().map((d) => [d.id, d.name])]),
      h('label', { class: 'audit-filter' }, h('input', { type: 'checkbox', checked: choice.failed, onchange: (event) => choose({ failed: event.target.checked }) }), t('audit.failedOnly')),
    ].filter(Boolean));
  }

  // One call: its line (a card on a narrow page), opening in place to all that was recorded.
  const idOf = call => `${call.computer}|${callKey(call)}`;
  const rows = keyedViews(key => {
    const toggle = () => {
      if (open.has(key)) open.delete(key);
      else open.add(key);
      draw();
    };
    const line = h('button', { class: 'audit-line', type: 'button', onclick: toggle },
      ['when', 'client', 'device', 'tool mono', 'args', 'result', 'took'].map(name => h('span', { class: 'col-' + name })));
    return { line, el: h('div', { class: 'audit-call', 'data-call': key }, line) };
  });
  function row(call, { el, line }) {
    const expanded = open.has(idOf(call));
    const device = target(call);
    el.classList.toggle('open', expanded);
    setAttr(line, 'aria-expanded', expanded);
    const values = [when(call.at), call.client, device, call.tool, call.args, outcome(call.result), took(call.ms)];
    values.forEach((value, i) => setText(line.children[i], value));
    line.querySelector('.col-result').classList.toggle('failed', !ok(call.result));
    const item = (label, value, cls = '') => (value === '' || value == null ? null : [h('dt', {}, label), h('dd', { class: cls }, value)]);
    syncChildren(el, [line, expanded ? h('dl', { class: 'audit-detail' },
      item(t('audit.when'), when(call.at)), item(t('audit.client'), call.client), item(t('audit.device'), device), item(t('audit.tool'), call.tool, 'mono'),
      item(t('audit.args'), call.args, 'mono wrap'),
      item(t('audit.result'), ok(call.result) ? outcome(call.result) : `${outcome(call.result)} (${call.result})`, ok(call.result) ? '' : 'failed'),
      item(t('audit.detail'), call.detail, 'wrap'), item(t('audit.took'), took(call.ms)), item(t('audit.session'), call.session, 'mono')) : null]);
    return el;
  }

  function draw() {
    // The one device chosen is no longer here: all of them again.
    if (choice.target && !targets().some(({ id }) => id === choice.target)) return choose({ target: '' });
    const all = merged(), waiting = shown.length && !shown.some(({ id }) => pages.has(id));
    drawFilters(all);
    el.toggleAttribute('data-one', targets().length < 2);
    earlier.hidden = !all.older.length;
    list.hidden = !all.calls.length;
    retry.hidden = !expired.size;
    none.hidden = !list.hidden || waiting || !retry.hidden;
    loading.hidden = !list.hidden || !waiting || !retry.hidden;
    // Computers that are online but keep no record have nothing to show; only all of them offline is said so.
    none.lastElementChild.textContent = t(devices().some((d) => keeper(d).online) ? 'audit.none' : 'audit.offline');
    filters.hidden = !shown.length;
    const views = rows(all.calls.map(idOf));
    syncChildren(list, all.calls.map(call => row(call, views.get(idOf(call)))));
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
    timer = setInterval(poll, EVERY);
  }

  function stopAsking() {
    clearInterval(timer);
    if (listener === receive) listener = undefined;
    asked.clear();
    expired.clear();
    shown = [];
  }

  let language = currentLang();
  function refresh() {
    if (language !== currentLang()) {
      language = currentLang();
      applyTexts(el);
    }
    if (!opened || !active) return;
    const next = devices().filter(keeps);
    const before = new Set(shown.map(({ id }) => id));
    // A disconnected computer can no longer answer its outstanding request.
    for (const id of before) if (!next.some(d => d.id === id)) {
      asked.delete(id);
      expired.delete(id);
    }
    shown = next;
    for (const { id } of next) if (!before.has(id) || !pages.has(id)) ask(id);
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
