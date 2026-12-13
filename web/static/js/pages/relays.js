import { $app } from '../core/page-roots.js';
import { h, copyText } from '../core/dom.js';
import { iconButton, ICONS, copyableCode, emptyState, listRow } from '../ui/controls.js';
import { t } from '../core/i18n.js';
import { api, signedOut } from '../core/net.js';
import { probeRelay } from '../core/relay-check.js';
import { state, setView } from '../frames/app/state.js';
import { dialog, gotIt, nameDialog } from '../ui/page-dialogs.js';
import { pageHead } from './common.js';
import { dropdown, menuSeparator } from '../ui/menu.js';
import { busy, failedCard, showWhenSettled, waitingCard } from '../ui/waiting.js';
import { toast } from '../ui/toast.js';

let seq = 0;
const CHECK_BATCH = 3;

export async function renderRelays() {
  if (!state.me?.admin || state.me.local_mode) { setView('list'); return; }
  const mine = ++seq;
  const current = () => mine === seq && state.view === 'relays';
  const results = h('div', { 'aria-live': 'polite' });
  const section = h('section', { hidden: true }, h('h2', { class: 'section-title' }, t('relays.checkTitle')), results);
  const check = h('button', { class: 'btn', onclick: () => busy(check, () => checkRelays(section, results, current)) }, t('relays.check'));
  const page = (...body) => $app.replaceChildren(h('div', { class: 'page', 'data-page': 'relays' },
    pageHead(t('relays.title'), { back: true }),
    h('p', { class: 'lead' }, t('relays.lead')),
    h('div', { class: 'actions-row' },
      h('button', { class: 'btn primary', onclick: addRelay }, t('relays.add')),
      h('button', { class: 'btn', onclick: renderRelays }, t('relays.refresh')),
      check),
    ...body, section));
  page(waitingCard());
  try {
    const res = await api('GET', '/api/relays');
    if (!res.ok) throw new Error(String(res.status));
    const list = await res.json();
    if (!current()) return;
    showWhenSettled($app, () => page(list.length ? h('div', { class: 'list' }, list.map(row)) : emptyState(t('relays.empty'))));
  } catch (e) {
    if (current() && !signedOut(e)) showWhenSettled($app, () => page(failedCard(t('relays.loadFailed'), renderRelays)));
  }
}

async function checkRelays(section, results, current) {
  section.hidden = false;
  results.replaceChildren(waitingCard(t('relays.checking')));
  try {
    const res = await api('GET', '/api/relays/check');
    if (!res.ok) throw new Error(String(res.status));
    const relays = await res.json();
    if (!current()) return;
    const checks = [];
    const renderRows = relays.map(({ name, ice: { urls, username, credential } }) => {
      const stun = urls.find((url) => url.startsWith('stun:'));
      const address = new URL(stun.replace(':', '://'));
      const outcomes = [];
      const lines = urls.filter((url) => url !== stun).map((url) => {
        const endpoint = new URL(url.replace(':', '://'));
        const protocol = endpoint.searchParams.get('transport').toUpperCase();
        const transport = endpoint.protocol === 'turns:' ? 'TLS' : protocol;
        const line = h('span', { class: 'line' });
        checks.push(async () => {
          const result = await probeRelay({ urls: url, username, credential }, stun, globalThis.RTCPeerConnection);
          outcomes.push(result);
          line.textContent = result === 'unreachable'
            ? t('relays.listener.unreachable', { transport, protocol, port: endpoint.port })
            : t('relays.listener.reachable', { transport });
        });
        return line;
      });
      return () => {
        const passed = outcomes.includes('connected');
        const traffic = passed || outcomes.includes('allocated')
          ? h('span', { class: 'line' }, passed
            ? t('relays.traffic.passed')
            : t('relays.traffic.didNotPass', { port: address.port }))
          : null;
        return listRow({ name: `${name ?? t('relays.main')} · ${address.host}`, sub: [lines, traffic] });
      };
    });
    for (let i = 0; i < checks.length && current(); i += CHECK_BATCH) {
      await Promise.all(checks.slice(i, i + CHECK_BATCH).map((run) => run()));
    }
    if (current()) results.replaceChildren(renderRows.length
      ? h('div', { class: 'list' }, renderRows.map((render) => render()))
      : emptyState(t('relays.checkEmpty')));
  } catch (e) {
    if (current() && !signedOut(e)) results.replaceChildren(h('p', { class: 'hint' }, t('relays.checkFailed')));
  }
}

function row(relay) {
  const button = iconButton(ICONS.more, { 'aria-label': t('relays.manage', { name: relay.name }) });
  const menu = dropdown(`relay:${relay.id}`, button, (item) => [
    item(t('common.rename'), () => rename(relay)),
    menuSeparator(),
    item(t('common.remove'), () => remove(relay), { danger: true }),
  ]);
  return listRow({ icon: ICONS.globe, name: relay.name, sub: `${relay.public_ip}:${relay.port} · ${t(relay.online ? 'status.online' : 'status.offline')}`, end: menu.el });
}

async function addRelay(e) {
  if (location.protocol !== 'https:') {
    gotIt(t('relays.add'), t('relays.https'));
    return;
  }
  await busy(e.currentTarget, async () => {
    try {
      const res = await api('POST', '/api/relays/token');
      if (!res.ok) throw new Error(String(res.status));
      const { token } = await res.json();
      if (state.view === 'relays') showCommand(`deskway-server relay -join ${location.origin} -token ${token}`);
    } catch (e) {
      if (state.view === 'relays' && !signedOut(e)) toast(`${t('relays.tokenFailed')} ${t('err.checkNetwork')}`);
    }
  });
}

function showCommand(command, copyFailed = false) {
  dialog(t('relays.add'), h('div', {},
    h('p', {}, t('relays.joinNote')),
    copyableCode(command),
    copyFailed ? h('div', { class: 'error', role: 'alert' }, t('relays.copyFailed')) : null), [
    { label: t('common.close') },
    { label: t('relays.copy'), primary: true, run: async () => {
      if (!await copyText(command) && state.view === 'relays') showCommand(command, true);
    } },
  ]);
}

function rename(relay) {
  nameDialog(t('common.rename'), t('common.name'), relay.name, async (name) => {
    const res = await api('PATCH', `/api/relays/${encodeURIComponent(relay.id)}`, { name });
    if (res.ok && state.view === 'relays') renderRelays();
    return res.ok;
  });
}

function remove(relay) {
  dialog(t('relays.removeTitle', { name: relay.name }), t('relays.removeText'), [
    { label: t('common.cancel') },
    { label: t('common.remove'), primary: true, run: async () => {
      try {
        const res = await api('DELETE', `/api/relays/${encodeURIComponent(relay.id)}`);
        if (!res.ok) throw new Error(String(res.status));
        if (state.view === 'relays') renderRelays();
      } catch (e) {
        if (state.view === 'relays' && !signedOut(e)) gotIt(t('relays.notRemoved'), t('err.checkNetwork'));
      }
    } },
  ]);
}
