// My devices: every device on the account, in two groups: the ones used to control (this phone,
// a laptop) and the computers being controlled, each group one card. A device's actions are
// under its ⋯. Each computer row opens its page.
import { redrawPage } from '../frames/app/page-scroll.js';
import { $app } from '../core/page-roots.js';
import { h, svg } from '../core/dom.js';
import { computerIcon, iconButton, ICONS, emptyState, listRow } from '../ui/controls.js';
import { t, agoText, currentLang } from '../core/i18n.js';
import { api, signedOut } from '../core/net.js';
import { withdrawAI } from '../core/ai-grants.js';
import { state, navigate } from '../frames/app/state.js';
import { dialog, gotIt, nameDialog } from '../ui/page-dialogs.js';
import { bindComputerStatus, statusOf, pageHead } from './common.js';
import { aiPermissions } from '../tools/ai/tool.js';
import { addAiClientRow } from './ai-client.js';
import { dropdown } from '../ui/menu.js';
import { aiDeviceTag } from '../core/mcp-approval.js';
import { failedCard, showWhenSettled, waitingCard } from '../ui/waiting.js';

const controllerIcon = (name) => svg(/iPhone|iPad|Android/.test(name || '') ? ICONS.phone : ICONS.laptop);

// Opened, the page says it is loading. Already showing, it only brings its contents up to date:
// it stays as it is while the new contents load, keeps its scroll position, and is left alone
// when nothing it shows has changed.
let seq = 0;
let shown = '';
export async function renderDevices() {
  const mine = ++seq;
  const showing = !!$app.querySelector('.page[data-page="devices"]');
  const page = (...body) => {
    const draw = () => $app.replaceChildren(h('div', { class: 'page', 'data-page': 'devices' },
      pageHead(t('devices.title'), { back: true }), ...body));
    if (showing) redrawPage(draw);
    else draw();
  };
  if (!showing) { shown = ''; page(waitingCard()); }
  let rows;
  try {
    const res = await api('GET', '/api/devices');
    if (!res.ok) throw new Error(String(res.status));
    rows = await res.json();
  } catch (e) {
    if (mine !== seq || state.view !== 'devices' || signedOut(e)) return;
    shown = '';
    showWhenSettled($app, () => page(failedCard(t('devices.loadFailed'), renderDevices)));
    return;
  }
  // A newer call is under way, or the person has left the page.
  if (mine !== seq || state.view !== 'devices') return;
  const now = JSON.stringify([rows, state.devices.map((d) => [d.id, d.name, d.os, statusOf(d), d.ai?.state, d.ai?.admin]), currentLang(), state.me.display]);
  if (now === shown && $app.querySelector('.page[data-page="devices"]')) return;
  shown = now;
  // A device: its name alone on the first line (… when long), then its tags and its state, which
  // may take a second line; its ⋯ at the end.
  const row = (icon, name, tags, sub, menu) => listRow({ icon, name, end: menu,
    sub: [...tags.map(([text, cls]) => h('span', { class: `tag ${cls || ''}` }, text)), sub] });

  const controllers = rows.map((r) => {
    const name = (r.device && r.device.name) || r.label;
    const ai = aiDeviceTag(r);
    const label = r.current ? t('devices.signOut') : t('common.remove');
    const button = iconButton(ICONS.more, { 'data-page-focus': 'controller-' + r.id, 'aria-label': t('computer.menu', { name }) });
    const menu = dropdown(`browser:${r.id}`, button,
      (item) => [
        item(t('common.rename'), () => nameDialog(t('devices.renameTitle'), t('devices.nameLabel'), name, async (n) => {
          const ok = (await api('PATCH', `/api/browsers/${encodeURIComponent(r.id)}`, { name: n })).ok;
          if (ok) renderDevices();
          return ok;
        })),
        item(label, () => confirmRemove(r, name), { danger: true }),
      ]);
    return row(controllerIcon(name), name,
      [ai ? [t(ai), 'accent'] : null, r.current ? [t('devices.tagThis'), ''] : null].filter(Boolean),
      r.current ? t('devices.inUse') : t('devices.lastUsed', { when: agoText(r.last_seen) || t('devices.longAgo') }),
      menu.el);
  });
  const computers = state.devices.map((d) => {
    const tag = d.ai?.state === 'on' ? h('span', { class: 'tag accent' }, t('devices.aiTag')) : null;
    const status = h('span');
    bindComputerStatus(status, d, (_, { text, dot }) => {
      status.replaceChildren(h('span', { class: `dot ${dot}`, 'aria-hidden': 'true' }), text);
    });
    return listRow({ attrs: { 'data-page-focus': 'computer-' + d.id }, icon: computerIcon(d), name: d.name, sub: [tag, status], onclick: () => navigate('detail', d.id) });
  });

  showWhenSettled($app, () => page(
    h('h2', { class: 'section-title' }, t('devices.controllers'), h('span', {}, t('devices.controllersSub'))),
    h('div', { class: 'list' }, controllers, addAiClientRow('devices.addAISub')),
    h('p', { class: 'hint add-hint' }, t('devices.addController', { host: location.host })),
    h('section', {},
      h('h2', { class: 'section-title' }, t('devices.computers'), h('span', {}, t('devices.computersSub'))),
      computers.length ? h('div', { class: 'list' }, computers) : emptyState(t('devices.noComputers')),
      h('p', { class: 'hint add-hint' }, t('devices.addComputer'))), computers.length ? aiPermissions(state.devices) : null));
}

function confirmRemove(r, name) {
  const removeIt = async () => {
    let ok = false;
    try {
      const updates = r.approval ? await withdrawAI(r.approval) : undefined;
      ok = (await api('DELETE', `/api/browsers/${encodeURIComponent(r.id)}`, updates)).ok;
    } catch (e) {
      if (signedOut(e)) return;
    }
    if (!ok) return gotIt(t('devices.notRemoved'), t('err.checkNetwork'));
    if (r.current) location.reload();
    else renderDevices();
  };
  dialog(r.current ? t('devices.signOutTitle') : t('devices.removeTitle', { name }),
    r.current ? t('devices.signOutText') : t('devices.removeText'), [
      { label: t('common.cancel') },
      { label: r.current ? t('devices.signOut') : t('common.remove'), primary: true, run: removeIt },
    ]);
}
