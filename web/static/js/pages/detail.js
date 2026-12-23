// A device's page: its name with the way back and its ⋯, its status, and its picture (or its displays, where they
// sit), followed by the available actions, vitals, the entry of the same phone or tablet it is linked to, and AI: the
// access settings and the record.
import { $app } from '../core/page-roots.js';
import { h, svg } from '../core/dom.js';
import { syncChildren } from '../ui/dom-update.js';
import { ICONS, notice as statusNotice, settingRow } from '../ui/controls.js';
import { currentLang, t } from '../core/i18n.js';
import { api, signedOut } from '../core/net.js';
import { state, device, navigate, setView } from '../frames/app/state.js';
import { statusLine, thumbFor, thumbPlaceholder, pageHead, hereTag, linkTag, needsComputerUpdate } from './common.js';
import { dropdown } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { computerMenu } from './computer.js';
import { openWorkspace } from '../frames/workspace/open.js';
import { workspaceActions } from '../models/offer-message.js';
import { chosenDisplay, rememberDisplay, orderedDisplays } from '../tools/desktop/displays.js';
import { CAPS } from '../core/proto.js';
import { vitalsBars } from '../ui/vitals.js';
import { aiCard } from './ai-control.js';
import { aiRecord } from '../tools/ai/record.js';
import { pendingPicture, relabelPending, waitingCard } from '../ui/waiting.js';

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
  const { notice, available, disabled } = workspaceActions(d, t);
  const needsUpdate = needsComputerUpdate(d);
  const showActions = !needsUpdate && available && d.caps?.includes(CAPS.WORKSPACE);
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
    LINKABLE.has(d.form) ? h('div', { class: 'list device-link' }, linkSetting(d)) : null,
  ].filter(Boolean);
  // The record belongs to this computer, even when a placeholder replaces its preview.
  const previous = $app.firstElementChild;
  const record = recordFor(previous, d);
  below.push(aiCard(d, record.el));
  const page = records.get(previous) === record ? previous : h('div', { class: 'page', 'data-page': 'detail' });
  syncChildren(page, [...above, preview, ...below]);
  if (page !== previous) $app.replaceChildren(page);
  previews.set(page, cached);
  records.set(page, record);
  record.refresh();
}

// A phone or tablet can be listed twice (reached by USB from a computer, and running Deskway itself): the person says
// which entries are the same device. Each keeps its own switch and record.
const LINKABLE = new Set(['phone', 'tablet']);
function linkSetting(d) {
  const others = state.devices.filter(({ id, form }) => id !== d.id && LINKABLE.has(form));
  const current = others.find(({ id }) => id === d.link);
  const button = h('button', { class: 'btn compact picker', type: 'button', 'data-device-link': d.id, 'aria-label': `${t('device.link')}: ${d.name}` },
    h('span', { class: 'tip-text' }, current?.name ?? t('device.notLinked')), svg(ICONS.chevron));
  const link = async (other) => {
    try {
      const res = other ? await api('PUT', `/api/devices/${encodeURIComponent(d.id)}/link`, { other })
        : await api('DELETE', `/api/devices/${encodeURIComponent(d.id)}/link`);
      if (!res.ok) throw new Error(String(res.status));
    } catch (e) {
      if (!signedOut(e)) toast(t('devices.notChanged'));
    }
  };
  const menu = dropdown(`device-link:${d.id}`, button, (item) => [
    item(t('device.notLinked'), () => { if (current) link(null); }, { checked: !current }),
    ...others.map((other) => item(other.name, () => { if (other !== current) link(other.id); }, { checked: other === current, key: other.id })),
  ], { keyboard: true, className: 'menu-scroll' });
  return settingRow(t('device.link'), t('device.linkSub'), menu.el);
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
  const displays = clickable ? orderedDisplays(d.displays) : [];
  const chosen = clickable ? chosenDisplay(d.id) : null;
  const key = JSON.stringify(clickable ? [d.id, chosen,
    displays.map(({ id, x, y, w, h, primary }) => [id, x, y, w, h, !!primary])] : [d.id, placeholder, lang]);
  const reuse = previous?.key === key;
  const node = reuse ? previous.node : drawPreview(d, placeholder, clickable, displays, chosen);
  if (clickable && (!reuse || previous.lang !== lang || previous.name !== d.name)) labelPreview(node, d, displays);
  return { key, node, lang, name: d.name };
}

function drawPreview(d, placeholder, clickable, displays, chosen) {
  if (placeholder === 'thumb.noDesktop') return h('p', { class: 'notice' }, t('session.noDesktop'));
  if (placeholder === 'thumb.none') return h('div', { class: 'preview offline' }, thumbFor(d, 'detail.offline'));
  if (!clickable) return h('div', { class: 'preview' }, thumbFor(d, placeholder));
  const hint = h('div', { class: 'preview-hint' });
  if (displays.length < 2) {
    return h('button', { class: 'preview clickable', onclick: () => openDesktop(d) }, hint, thumbFor(d, placeholder));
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

// The computer's displays, drawn where they sit relative to each other. Clicking one takes
// over on that display. Shown only when there is more than one.
function displayLayout(d, list, chosen) {
  const minX = Math.min(...list.map((x) => x.x));
  const minY = Math.min(...list.map((x) => x.y));
  const maxX = Math.max(...list.map((x) => x.x + x.w));
  const maxY = Math.max(...list.map((x) => x.y + x.h));
  const W = maxX - minX;
  const H = maxY - minY;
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
  map.style.aspectRatio = `${W} / ${H}`;
  map.style.width = `min(100%, calc(var(--preview-h) * ${(W / H).toFixed(4)}))`;
  return map;
}
