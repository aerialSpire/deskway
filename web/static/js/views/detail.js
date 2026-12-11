// A computer's page: its name with the way back and its ⋯, its status, and its picture (or its
// displays, where they sit), followed by the available actions, vitals, AI control and activity.
import { $app } from '../page-roots.js';
import { h } from '../dom.js';
import { loading, notice as statusNotice } from '../ui/controls.js';
import { currentLang, t } from '../i18n.js';
import { state, device, setView } from '../state.js';
import { statusLine, staleNote, thumbFor, thumbPlaceholder, pageHead, hereTag, needsComputerUpdate } from './common.js';
import { computerUpdateNote } from '../ui/version-note.js';
import { accountMenu } from './account.js';
import { computerMenu } from './computer.js';
import { press } from './takeover.js';
import { workspaceActions } from './offer-message.js';
import { auditSection } from './audit.js';
import { aiControl } from './ai-control.js';
import { chosenDisplay, rememberDisplay, orderedDisplays } from './session/displays.js';
import { CAPS } from '../proto.js';
import { vitalsBars } from './vitals.js';

const previews = new WeakMap();

export function renderDetail() {
  const d = device();
  if (!d && !state.devicesLoaded) {
    $app.replaceChildren(h('div', { class: 'page', 'data-page': 'detail' }, pageHead(accountMenu(), '', { back: true }), loading(t('common.loading'))));
    return;
  }
  if (!d) { setView('list'); return; }
  const cached = previewFor(d, previews.get($app.firstElementChild));
  const preview = cached.node;
  const { notice, available, disabled } = workspaceActions(d, t);
  const needsUpdate = needsComputerUpdate(d);
  const showActions = !needsUpdate && available && d.caps?.includes(CAPS.WORKSPACE);
  const open = (view) => () => {
    const live = device() || d;
    press(live, false, view);
  };
  const above = [
    ...pageHead(accountMenu(), d.name, { back: true, beside: hereTag(d), end: computerMenu(d).el, sub: statusLine(d) }),
    needsUpdate ? computerUpdateNote(d.name) : null,
    state.socketDown ? staleNote('detail.stale') : null,
  ].filter(Boolean);
  const below = [
    notice ? h('div', { class: 'terminal-kept' }, statusNotice(notice, { tag: 'p' })) : null,
    showActions
      ? h('div', { class: 'computer-actions' },
        h('button', { class: 'btn', type: 'button', disabled, onclick: open('terminal') }, t('terminal.label')),
        h('button', { class: 'btn', type: 'button', disabled, onclick: open('files') }, t('files.label')))
      : null,
    vitalsBars(d, { detail: true }),
    aiControl(d),
    auditSection(d),
  ].filter(Boolean);
  let page = preview.parentElement;
  if (page) {
    // Keep the preview attached so its images, hover and focus survive the redraw.
    while (preview.previousSibling) preview.previousSibling.remove();
    while (preview.nextSibling) preview.nextSibling.remove();
    preview.before(...above);
    preview.after(...below);
  } else {
    page = h('div', { class: 'page', 'data-page': 'detail' }, above, preview, below);
    $app.replaceChildren(page);
  }
  previews.set(page, cached);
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
    return h('button', { class: 'preview clickable', onclick: () => press(device() || d) }, hint, thumbFor(d, placeholder));
  }
  return h('section', { class: 'preview' }, hint, displayLayout(d, displays, chosen));
}

function labelPreview(preview, d, displays) {
  preview.firstElementChild.textContent = t('detail.hint');
  for (const wait of preview.querySelectorAll('[data-placeholder], .display-wait')) wait.textContent = t('thumb.loading');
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
        press(device() || d);
      },
    },
    h('img', { alt: '', hidden: !thumb, src: thumb || undefined, 'data-screen-thumb': `${d.id}|${x.id}` }),
    thumb ? null : h('span', { class: 'display-wait' }),
    h('span', { class: 'display-label' }));
    Object.assign(tile.style, { left: `${((x.x - minX) / W) * 100}%`, top: `${((x.y - minY) / H) * 100}%`, width: `${(x.w / W) * 100}%`, height: `${(x.h / H) * 100}%` });
    return tile;
  });
  const map = h('div', { class: 'display-map' }, tiles);
  map.style.aspectRatio = `${W} / ${H}`;
  map.style.width = `min(100%, calc(var(--preview-h) * ${(W / H).toFixed(4)}))`;
  return map;
}
