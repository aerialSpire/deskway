// Home: the account's computers, with their previews and vitals.
import { $app } from '../core/page-roots.js';
import { h } from '../core/dom.js';
import { emptyState } from '../ui/controls.js';
import { holdToOpen } from '../ui/hold-menu.js';
import { t } from '../core/i18n.js';
import { state, navigate } from '../frames/app/state.js';
import { allAiNames } from '../ui/ai-names.js';
import { aiSessions, aiUsing, statusLine, holderText, thumbFor, thumbPlaceholder, pageHead, hereTag } from './common.js';
import { openWorkspace } from '../frames/workspace/open.js';
import { pageComputers } from '../session/computers.js';
import { terminalStatus } from '../ui/terminal/terminal-groups.js';
import { iconOf, terminalAppIcon, terminalTitle } from '../ui/terminal/shell/card.js';
import { computerMenu } from './computer.js';
import { frameBar } from '../frames/app/frame.js';
import { vitalsBars } from '../ui/vitals.js';
import { settled, waitingCard } from '../ui/waiting.js';

export function renderList() {
  if (state.devicesLoaded && !settled($app, renderList)) return;
  // The app bar's AI tool marks a program waiting to be handled, here as in the workspace.
  frameBar().update({ waiting: !!pageComputers?.rows.some((row) => !row.away && terminalStatus(row) === 'waiting') });
  const online = state.devices.filter((d) => d.online).length;
  const count = state.devices.length ? h('div', { class: 'heading home-count' }, t('list.count', { online, total: state.devices.length })) : null;
  const body = !state.devicesLoaded
    ? waitingCard(state.socketDown ? t('list.connecting') : t('list.loading'))
    : state.devices.length
    ? h('div', { class: 'grid' }, state.devices.map(card))
    : emptyState(t('list.emptyText'), { title: t('list.emptyTitle') });
  $app.replaceChildren(h('div', { class: 'page', 'data-page': 'list' },
    pageHead(null),
    h('h1', { class: 'visually-hidden', tabindex: '-1', 'data-keyboard-focus': '' }, t('nav.myComputers')), count, body));
}


// The name button stretches over the picture too. The waiting terminal keeps its own button.
function card(d) {
  const menu = computerMenu(d);
  const placeholder = thumbPlaceholder(d);
  const picture = h('div', { class: placeholder ? 'thumb offline' : 'thumb' }, thumbFor(d, placeholder),
    placeholder ? null : pictureLine(d), alertIcon(d));
  const name = h('button', { class: 'card-open', title: allAiNames(aiSessions(d)) || null,
    onclick: () => navigate('detail', d.id) }, d.name);
  const el = h('div', { class: 'card' }, picture,
    h('div', { class: 'card-body' },
      h('div', { class: 'card-head' },
        h('div', { class: 'card-name' },
          name, hereTag(d)),
        menu.el),
      statusLine(d, (status) => name.setAttribute('aria-label', t('list.card', { name: d.name, status }))),
      vitalsBars(d)));
  holdToOpen(el, menu);
  return el;
}

// Who is at it, over the picture's lower edge. Without a picture its words stand in the picture's place.
function pictureLine(d) {
  const text = holderText(d) || aiUsing(d);
  return text ? h('div', { class: 'thumb-line' }, h('span', {}, text)) : null;
}

// The program of a terminal that is to be handled, with the badge it has in every list.
function alertIcon(d) {
  const row = pageComputers?.rows.find((row) => row.computer === d.id && !row.away && terminalStatus(row) === 'waiting');
  if (!row) return null;
  const icon = terminalAppIcon();
  const { program, tone } = iconOf(row);
  icon.update(program, tone);
  return h('button', { class: 'thumb-alert', type: 'button', title: terminalTitle(row), 'aria-label': `${terminalTitle(row)}: ${d.name}`,
    onclick: () => openWorkspace({ type: 'open', tool: 'terminal', computer: d.id, at: row.wire }) }, icon.el);
}

// A thumbnail from the server: into the list's cards and the detail page's display tiles.
export function onThumb(m) {
  const url = `data:image/jpeg;base64,${m.data}`;
  if (m.screen) {
    state.screenThumbs[`${m.device}|${m.screen}`] = url;
    for (const img of document.querySelectorAll('img[data-screen-thumb]')) {
      if (img.dataset.screenThumb === `${m.device}|${m.screen}`) { img.src = url; img.hidden = false; img.parentElement?.querySelector('[data-placeholder]')?.remove(); }
    }
  }
  // The list card shows the primary display (or the only one).
  const d = state.devices.find((x) => x.id === m.device);
  const primary = d && Array.isArray(d.displays) ? (d.displays.find((x) => x.primary) || d.displays[0]) : null;
  if (m.screen && primary && primary.id !== m.screen) return;
  state.thumbs[m.device] = url;
  for (const img of document.querySelectorAll(`img[data-thumb="${m.device}"]`)) {
    img.src = state.thumbs[m.device];
    img.hidden = false;
  }
  for (const p of document.querySelectorAll(`[data-placeholder="${m.device}"]`)) p.remove();
}
