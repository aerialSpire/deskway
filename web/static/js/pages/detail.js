// A device's page: its name with the way back and its ⋯, its status, and its picture (or its displays, where they
// sit), followed by its actions, vitals, AI (the access settings and the record), and what it is linked to or turns on.
// A state changes what stands in a place, never the place: the page keeps its layout when the device goes offline.
import { $app } from '../core/page-roots.js';
import { h, svg } from '../core/dom.js';
import { syncChildren } from '../ui/dom-update.js';
import { ICONS, choiceLabel, notice as statusNotice, settingRow } from '../ui/controls.js';
import { currentLang, t } from '../core/i18n.js';
import { api, signedOut } from '../core/net.js';
import { state, device, navigate, setView } from '../frames/app/state.js';
import { statusLine, thumbFor, thumbPlaceholder, noScreen, pageHead, hereTag, linkTag, needsComputerUpdate } from './common.js';
import { dropdown, menuSeparator } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { computerMenu } from './computer.js';
import { openWorkspace } from '../frames/workspace/open.js';
import { workspaceActions } from '../models/offer-message.js';
import { chosenDisplay, rememberDisplay, orderedDisplays } from '../tools/desktop/displays.js';
import { CAPS } from '../core/proto.js';
import { vitalsBars } from '../ui/vitals.js';
import { aiCard, browserAccess } from './ai-control.js';
import { ACCESS_OFF } from '../models/device-access.js';
import { aiRecord } from '../tools/ai/record.js';
import { pendingPicture, relabelPending, waitingCard } from '../ui/waiting.js';
import { isHandheld, isProxied } from '../models/device-kind.js';
import { linkedTo } from '../models/device-link.js';

const previews = new WeakMap();
// The page's AI record, kept across its redraws: what is open and loaded stays.
const records = new WeakMap();
const openDesktop = ({ id }) => openWorkspace({ type: 'open', tool: 'desktop', computer: id });

export function renderDetail() {
  const d = device();
  if (!d && !state.devicesLoaded) {
    $app.replaceChildren(h('div', { class: 'page', 'data-page': 'detail' }, pageHead('', { back: true }), waitingCard()));
    return;
  }
  if (!d) { setView('list'); return; }
  const cached = previewFor(d, previews.get($app.firstElementChild));
  const preview = cached.node;
  const { notice, available } = workspaceActions(d, t);
  // What a device running Deskway can do is known while it is online; one seen before keeps its actions, to press once it is back.
  const showActions = !isProxied(d) && (d.caps?.includes(CAPS.WORKSPACE) ?? !!d.version);
  const disabled = !available || !!needsComputerUpdate(d);
  const open = (tool) => () => openWorkspace({ type: 'open', tool, computer: d.id });
  const above = [
    ...pageHead(d.name, { back: true, beside: [hereTag(d), linkTag(d, { open: (other) => navigate('detail', other.id) })],
      end: computerMenu(d, { removable: true }).el, sub: statusLine(d) }),
  ].filter(Boolean);
  const below = [
    notice ? h('div', { class: 'terminal-kept' }, statusNotice(notice, { tag: 'p' })) : null,
    showActions
      ? h('div', { class: 'computer-actions' },
        h('button', { class: 'btn', type: 'button', disabled, onclick: open('terminal') }, t('terminal.label')),
        h('button', { class: 'btn', type: 'button', disabled, onclick: open('files') }, t('files.label')))
      : null,
    vitalsBars(d, { detail: true }),
    h('div', { class: 'list device-access' }, browserAccess(d)),
  ];
  // The record belongs to this computer, even when a placeholder replaces its preview.
  const previous = $app.firstElementChild;
  const record = recordFor(previous, d);
  // Last, as the first phone found adds it.
  below.push(aiCard(d, record.el), LINKABLE.has(d.form) ? h('div', { class: 'list device-link' }, linkSetting(d))
    : findsDevices(d) ? h('div', { class: 'list device-link' }, turnOnSetting(d)) : null);
  const page = records.get(previous) === record ? previous : h('div', { class: 'page', 'data-page': 'detail' });
  syncChildren(page, [...above, preview, ...below].filter(Boolean));
  if (page !== previous) $app.replaceChildren(page);
  previews.set(page, cached);
  records.set(page, record);
  record.refresh();
}

// A setting of the device whose choices are in a menu: its button says what is chosen.
function choiceRow(d, name, label, sub, chosen, choices, items) {
  const button = h('button', { class: 'btn compact picker', type: 'button', [`data-${name}`]: d.id, 'aria-label': `${label}: ${d.name}` },
    choiceLabel(chosen, choices), svg(ICONS.chevron));
  return settingRow(label, sub, dropdown(`${name}:${d.id}`, button, items, { keyboard: true, className: 'menu-scroll' }).el);
}

async function change(d, method, path, body) {
  try {
    const res = await api(method, `/api/devices/${encodeURIComponent(d.id)}/${path}`, body);
    if (!res.ok) throw new Error(String(res.status));
  } catch (e) {
    if (!signedOut(e)) toast(t('devices.notChanged'));
  }
}

// A phone or tablet can be listed twice (reached by USB from a computer, and running Deskway itself): the person says
// which entries are the same device, which of them comes first, and whether the other stands in while that one is
// offline. Each keeps its own switch and record.
const LINKABLE = new Set(['phone', 'tablet']);
function linkSetting(d) {
  const others = state.devices.filter(({ id, form }) => id !== d.id && LINKABLE.has(form));
  const { link } = d, current = linkedTo(d, others);
  // The entry in the path is the preferred one.
  const set = (first, other, auto) => change(first, 'PUT', 'link', { other: other.id, auto });
  return choiceRow(d, 'device-link', t('device.link'), t('device.linkSub'), current?.name ?? t('device.notLinked'), [t('device.notLinked'), ...others.map(({ name }) => name)], (item) => [
    item(t('device.notLinked'), () => { if (current) change(d, 'DELETE', 'link'); }, { checked: !current }),
    ...others.map((other) => item(other.name, () => { if (other !== current) set(d, other, !!link?.auto); }, { checked: other === current, key: other.id })),
    current && menuSeparator(),
    current && item(t('device.preferred'), () => link.preferred ? set(current, d, link.auto) : set(d, current, link.auto), { pressed: link.preferred }),
    current && item(t('device.standsIn'), () => link.preferred ? set(d, current, !link.auto) : set(current, d, !link.auto), { pressed: !!link.auto }),
  ]);
}

// What a computer finds is turned on by the person, or by itself for the kinds chosen here. Offered where it found some.
const FORMS = ['phone', 'tablet', 'emulator', 'simulator'];
const findsDevices = (d) => d.auto_enable?.length > 0 || [...state.devices, ...state.discovered].some((x) => isProxied(x) && x.host === d.id);
function turnOnSetting(d) {
  const chosen = d.auto_enable ?? [], named = (forms) => forms.map((form) => t(`device.form.${form}`)).join(' · ');
  const toggled = (form) => chosen.includes(form) ? chosen.filter((x) => x !== form) : [...chosen, form];
  return choiceRow(d, 'auto-enable', t('device.autoEnable'), t('device.autoEnableSub'),
    named(FORMS.filter((form) => chosen.includes(form))) || t('device.autoEnableNone'), [t('device.autoEnableNone'), named(FORMS)],
    (item) => FORMS.map((form) => item(t(`device.form.${form}`), () => change(d, 'PUT', 'auto-enable', { forms: toggled(form) }), { pressed: chosen.includes(form) })));
}

function recordFor(page, d) {
  const kept = page && records.get(page);
  if (kept?.computer === d.id) return kept;
  const record = aiRecord({ devices: () => [device()].filter(Boolean) });
  record.computer = d.id;
  record.show();
  return record;
}

function previewFor(d, previous) {
  const placeholder = thumbPlaceholder(d);
  const clickable = placeholder === null;
  const lang = currentLang();
  const displays = orderedDisplays(d.displays);
  const chosen = clickable ? chosenDisplay(d.id) : null;
  const key = JSON.stringify([d.id, clickable ? [chosen, noScreen(d) && lang] : [placeholder, lang],
    displays.map(({ id, x, y, w, h, primary }) => [id, x, y, w, h, !!primary])]);
  const reuse = previous?.key === key;
  const node = reuse ? previous.node : drawPreview(d, placeholder, clickable, displays, chosen);
  if (clickable && (!reuse || previous.lang !== lang || previous.name !== d.name)) labelPreview(node, d, displays);
  return { key, node, lang, name: d.name };
}

// Words with room for more than on a card.
const PLACEHOLDERS = { 'thumb.none': 'detail.offline', 'thumb.noDesktop': 'session.noDesktop',
  [ACCESS_OFF.remote_off]: 'session.remoteOff', [ACCESS_OFF.browser_off]: 'session.browserOff' };

function drawPreview(d, placeholder, clickable, displays, chosen) {
  // Without a picture the hint is not seen but keeps its room, one line or two, and the words take the picture's place.
  const hint = h('div', { class: 'preview-hint', 'data-unseen': clickable ? null : '' }, t('detail.hint'));
  const upright = isHandheld(d) ? '' : null;
  if (!clickable) {
    const thumb = thumbFor(d, PLACEHOLDERS[placeholder] ?? placeholder);
    if (displays.length > 1) Object.assign(thumb.style, mapSize(displays));
    return h('div', { class: `preview${PLACEHOLDERS[placeholder] ? ' offline' : ''}`, 'data-upright': upright }, hint, thumb);
  }
  if (displays.length < 2) {
    return h('button', { class: 'preview clickable', 'data-upright': upright, onclick: () => openDesktop(d) }, hint, thumbFor(d, placeholder));
  }
  return h('section', { class: 'preview' }, hint, displayLayout(d, displays, chosen));
}

function labelPreview(preview, d, displays) {
  preview.firstElementChild.textContent = t('detail.hint');
  relabelPending(preview);
  if (displays.length < 2) {
    preview.setAttribute('aria-label', t('detail.takeOverLabel', { name: d.name }));
    return;
  }
  preview.querySelectorAll('.display-tile').forEach((tile, index) => {
    const { primary, w, h } = displays[index];
    const i = index + 1;
    tile.setAttribute('aria-label', t(primary ? 'display.tileLabelMain' : 'display.tileLabel', { i, size: `${w}×${h}` }));
    tile.querySelector('.display-label').textContent = primary ? t('display.tileMain', { i }) : String(i);
  });
}

// The rectangle around the displays, and the size it is drawn at.
function mapBounds(list) {
  const minX = Math.min(...list.map((x) => x.x)), minY = Math.min(...list.map((x) => x.y));
  return { minX, minY, W: Math.max(...list.map((x) => x.x + x.w)) - minX, H: Math.max(...list.map((x) => x.y + x.h)) - minY };
}
function mapSize(list) {
  const { W, H } = mapBounds(list);
  return { aspectRatio: `${W} / ${H}`, width: `min(100%, calc(var(--preview-h) * ${(W / H).toFixed(4)}))` };
}

// The computer's displays, drawn where they sit relative to each other. Clicking one takes
// over on that display. Shown only when there is more than one.
function displayLayout(d, list, chosen) {
  const { minX, minY, W, H } = mapBounds(list);
  const tiles = list.map((x) => {
    const thumb = state.screenThumbs[`${d.id}|${x.id}`];
    const tile = h('button', {
      class: `display-tile ${x.id === chosen ? 'chosen' : ''}`,
      onclick: () => {
        rememberDisplay(d.id, x.id);
        openDesktop(d);
      },
    },
    h('img', { alt: '', hidden: !thumb, src: thumb || undefined, 'data-screen-thumb': `${d.id}|${x.id}` }),
    thumb ? null : pendingPicture(),
    h('span', { class: 'display-label' }));
    Object.assign(tile.style, { left: `${((x.x - minX) / W) * 100}%`, top: `${((x.y - minY) / H) * 100}%`, width: `${(x.w / W) * 100}%`, height: `${(x.h / H) * 100}%` });
    return tile;
  });
  const map = h('div', { class: 'display-map' }, tiles);
  Object.assign(map.style, mapSize(list));
  return map;
}
