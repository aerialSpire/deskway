// My devices: every device on the account, in two groups: the ones used to control (this phone,
// a laptop) and the computers being controlled, each group one card. A device's actions are
// under its ⋯. Each computer row opens its page. The account's security follows both groups.
import { $app, h, svg, ICONS, loading, emptyState } from '../dom.js';
import { t, agoText, currentLang } from '../i18n.js';
import { api, signedOut } from '../net.js';
import { signWith, setPolicy, storedPasskey, keyPersisted, renameDevice } from '../auth.js';
import { removeChallenge } from '../auth-messages.js';
import { state, navigate } from '../state.js';
import { dialog, gotIt, nameDialog } from '../dialogs.js';
import { statusOf, pageHead, updateNote, settingRow, deviceLink } from './common.js';
import { addAiClientRow } from './ai-client.js';
import { dropdown, moreButton } from './menu.js';
import { accountMenu } from './account.js';
import { aiDeviceTag } from '../mcp-approval.js';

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
    const y = scrollY;
    $app.replaceChildren(h('div', { class: 'page', 'data-page': 'devices' }, pageHead(accountMenu(), t('devices.title'), { back: true }), updateNote(), ...body));
    if (showing) scrollTo(0, y);
  };
  if (!showing) { shown = ''; page(loading(t('common.loading'))); }
  let rows;
  let policy = { keys: true };
  let kept = null;
  try {
    const [res, pol, persisted] = await Promise.all([api('GET', '/api/devices'), api('GET', '/api/policy'), keyPersisted()]);
    kept = persisted;
    if (!res.ok) throw new Error(String(res.status));
    rows = await res.json();
    if (pol.ok) policy = await pol.json();
  } catch (e) {
    if (mine !== seq || state.view !== 'devices' || signedOut(e)) return;
    shown = '';
    page(h('p', { class: 'hint' }, t('devices.loadFailed')));
    return;
  }
  // A newer call is under way, or the person has left the page.
  if (mine !== seq || state.view !== 'devices') return;
  const now = JSON.stringify([rows, policy, state.devices.map((d) => [d.id, d.name, statusOf(d), d.ai?.state]), currentLang(), kept, state.me.display, state.updateReady]);
  if (now === shown && $app.querySelector('.page[data-page="devices"]')) return;
  shown = now;
  // A device: its name alone on the first line (… when long), then its tags and its state, which
  // may take a second line; its ⋯ at the end.
  const row = (icon, name, tags, sub, menu) => h('div', { class: 'device-row' },
    h('div', { class: 'device-icon' }, icon),
    h('div', { class: 'device-text' },
      h('div', { class: 'device-name' }, h('span', { class: 'name', title: name }, name)),
      h('div', { class: 'device-sub' }, ...tags.map(([text, cls]) => h('span', { class: `tag ${cls || ''}` }, text)), sub)),
    h('div', { class: 'device-actions' }, menu));

  const controllers = rows.map((r) => {
    const name = (r.device && r.device.name) || r.label;
    const ai = aiDeviceTag(r);
    const label = r.current ? t('devices.signOut') : t('common.remove');
    const menu = dropdown(`browser:${r.id}`, moreButton(t('computer.menu', { name })),
      (item) => [
        item(t('common.rename'), () => nameDialog(t('devices.renameTitle'), t('devices.nameLabel'), name, async (n) => {
          const ok = await renameDevice(r.id, r.device, n);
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
    const s = statusOf(d);
    const tag = d.ai?.state === 'on' ? h('span', { class: 'tag accent' }, t('devices.aiTag')) : null;
    const status = h('span', { class: 'device-state' }, h('span', { class: `dot ${s.dot}`, 'aria-hidden': 'true' }), s.text);
    return deviceLink(ICONS.screen, d.name, [tag, status], () => navigate('detail', d.id));
  });

  const toggle = h('button', { class: 'switch', role: 'switch', 'aria-checked': String(policy.keys), 'aria-label': t('devices.checks') }, h('span'));
  toggle.addEventListener('click', () => {
    const turnOff = policy.keys;
    const go = async () => {
      try {
        await setPolicy(!turnOff);
        renderDevices();
      } catch (e) {
        if (!signedOut(e)) gotIt(t('devices.notChanged'), t('devices.onlyAdded'));
      }
    };
    if (turnOff) {
      dialog(t('devices.offTitle'), t('devices.offText'), [
        { label: t('common.cancel') },
        { label: t('devices.turnOff'), primary: true, run: go },
      ]);
    } else {
      go();
    }
  });

  page(
    h('h2', { class: 'section-title' }, t('devices.controllers'), h('span', {}, t('devices.controllersSub'))),
    h('div', { class: 'device-list grouped' }, controllers, addAiClientRow('devices.addAISub')),
    h('p', { class: 'hint add-hint' }, t('devices.addController', { host: location.host })),
    h('section', {},
      h('h2', { class: 'section-title' }, t('devices.computers'), h('span', {}, t('devices.computersSub'))),
      computers.length ? h('div', { class: 'device-list grouped' }, computers) : emptyState(t('devices.noComputers')),
      h('p', { class: 'hint add-hint' }, t('devices.addComputer'))),
    h('h2', { class: 'section-title' }, t('devices.security')),
    settingRow(t('devices.checks'), policy.keys ? t('devices.checksOn') : t('devices.checksOff'), toggle),
    // The browser refused to keep this site's storage: its device key may be deleted.
    kept === false && storedPasskey() ? h('p', { class: 'hint key-hint' }, t('devices.keyNotKept')) : null);
}

function confirmRemove(r, name) {
  const removeIt = async () => {
    let proof;
    try {
      // Signed, so the computers stop trusting it too, not only this website.
      if (r.device) proof = await signWith((ts) => removeChallenge(r.device.cred, ts));
    } catch { /* this browser has no key: the website still signs it out */ }
    let ok = false;
    try {
      ok = (await api('DELETE', `/api/browsers/${r.id}`, { proof })).ok;
    } catch (e) {
      if (signedOut(e)) return;
    }
    if (r.current) { location.reload(); return; }
    if (ok) renderDevices();
    else gotIt(t('devices.notRemoved'), t('err.checkNetwork'));
  };
  dialog(r.current ? t('devices.signOutTitle') : t('devices.removeTitle', { name }),
    r.current ? t('devices.signOutText') : t('devices.removeText'), [
      { label: t('common.cancel') },
      { label: r.current ? t('devices.signOut') : t('common.remove'), primary: true, run: removeIt },
    ]);
}
