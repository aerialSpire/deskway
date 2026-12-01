// A computer's page: its name with the way back and its ⋯, its status, and its picture (or its
// displays, where they sit), followed by the available actions, vitals, AI control and activity.
import { $app, h, loading } from '../dom.js';
import { agoText, currentLang, t } from '../i18n.js';
import { state, device, setView } from '../state.js';
import { statusLine, staleNote, thumbFor, pageHead, updateNote, hereTag, noDesktop } from './common.js';
import { accountMenu } from './account.js';
import { computerMenu } from './computer.js';
import { press } from './takeover.js';
import { workspaceActions } from './offer-message.js';
import { auditSection } from './audit.js';
import { aiControl } from './ai-control.js';
import { chosenDisplay, rememberDisplay, orderedDisplays } from '../session/displays.js';
import { CAPS } from '../proto.js';
import { keptTerminalNotice } from '../terminal-ui.js';
import { vitalsBars } from './vitals.js';

let keptAge;
const previews = new WeakMap();
const terminalAge = (since) => agoText(since, { seen: false });

export function renderDetail() {
  clearTimeout(keptAge);
  const d = device();
  if (!d && !state.devicesLoaded) {
    $app.replaceChildren(h('div', { class: 'page', 'data-page': 'detail' }, pageHead(accountMenu(), '', { back: true }), loading(t('common.loading'))));
    return;
  }
  if (!d) { setView('list'); return; }
  const cached = previewFor(d, previews.get($app.firstElementChild));
  const preview = cached.node;
  const { notice, available, disabled } = workspaceActions(d, t);
  const showActions = available && d.caps?.includes(CAPS.TERMINAL);
  const kept = keptTerminalNotice(d, t, terminalAge);
  const keptText = kept ? h('span', { class: 'text' }, kept) : null;
  const open = (view) => () => press(device() || d, false, view);
  const above = [
    ...pageHead(accountMenu(), d.name, { back: true, beside: hereTag(d), end: computerMenu(d).el, sub: statusLine(d) }),
    updateNote(),
    state.socketDown ? staleNote('detail.stale') : null,
  ].filter(Boolean);
  const below = [
    notice || kept ? h('div', { class: 'terminal-kept' },
      notice ? h('p', { class: 'notice', role: 'status' }, notice) : null,
      kept ? h('div', { class: 'notice', role: 'status' }, keptText,
        h('button', { class: 'btn compact', type: 'button', disabled, onclick: open('terminal') }, t('terminal.return'))) : null) : null,
    showActions && (!kept || d.caps.includes(CAPS.BROWSE))
      ? h('div', { class: 'computer-actions' },
        h('button', { class: 'btn', type: 'button', disabled, onclick: open('terminal') }, t('terminal.label')),
        d.caps.includes(CAPS.BROWSE)
          ? h('button', { class: 'btn', type: 'button', disabled, onclick: open('files') }, t('files.label'))
          : null)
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
  if (keptText) {
    function updateAge() {
      if (!keptText.isConnected) return;
      keptText.textContent = keptTerminalNotice(d, t, terminalAge);
      keptAge = setTimeout(updateAge, 60000);
    }
    keptAge = setTimeout(updateAge, 60000);
  }
}

function previewFor(d, previous) {
  const noDesk = Boolean(noDesktop(d));
  const displays = orderedDisplays(d.displays);
  const chosen = chosenDisplay(d.id);
  const key = JSON.stringify([d.id, Boolean(d.online), noDesk, chosen,
    displays.map(({ id, x, y, w, h, primary }) => [id, x, y, w, h, !!primary])]);
  const lang = currentLang();
  const reuse = previous?.key === key;
  const node = reuse ? previous.node : drawPreview(d, noDesk, displays, chosen);
  if (!reuse || previous.lang !== lang || previous.name !== d.name) labelPreview(node, d, noDesk, displays);
  return { key, node, lang, name: d.name };
}

function drawPreview(d, noDesk, displays, chosen) {
  if (noDesk) return h('p', { class: 'notice' });
  if (!d.online) return h('div', { class: 'preview offline' }, h('div', { class: 'thumb-inner' }));
  const hint = h('div', { class: 'preview-hint' });
  if (displays.length < 2) {
    return h('button', { class: 'preview clickable', onclick: () => press(device() || d) }, hint, thumbFor(d));
  }
  return h('section', { class: 'preview' }, hint, displayLayout(d, displays, chosen));
}

function labelPreview(preview, d, noDesk, displays) {
  if (noDesk) { preview.textContent = t('session.noDesktop'); return; }
  if (!d.online) { preview.firstElementChild.textContent = t('detail.offline'); return; }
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
