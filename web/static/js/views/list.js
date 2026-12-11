// Home: the account's computers, with their previews and vitals.
import { $app } from '../page-roots.js';
import { h, svg } from '../dom.js';
import { loading, emptyState, ICONS } from '../ui/controls.js';
import { holdToOpen } from '../ui/hold-menu.js';
import { openTerminalWindow } from '../windows.js';
import { t } from '../i18n.js';
import { state, navigate } from '../state.js';
import { statusLine, staleNote, thumbFor, thumbPlaceholder, pageHead, hereTag, needsComputerUpdate } from './common.js';
import { computerUpdateNote } from '../ui/version-note.js';
import { accountMenu } from './account.js';
import { computerMenu } from './computer.js';
import { vitalsBars } from './vitals.js';

export function renderList() {
  const online = state.devices.filter((d) => d.online).length;
  const count = state.devices.length ? h('div', { class: 'home-count' }, t('list.count', { online, total: state.devices.length })) : null;
  const stale = state.socketDown ? staleNote('list.stale') : null;
  const body = !state.devicesLoaded
    ? loading(state.socketDown ? t('list.connecting') : t('list.loading'))
    : state.devices.length
    ? h('div', { class: 'grid' }, state.devices.map(card))
    : emptyState(t('list.emptyText'), { title: t('list.emptyTitle') });
  $app.replaceChildren(h('div', { class: 'page', 'data-page': 'list' },
    pageHead(accountMenu(), null, { first: h('button', { class: 'btn text terminal-tool-entry', type: 'button',
      'aria-label': t('terminal.label'), onclick: openTerminalWindow }, svg(ICONS.terminal), h('span', {}, t('terminal.label'))) }),
    h('h1', { class: 'visually-hidden', tabindex: '-1', 'data-keyboard-focus': '' }, t('nav.myComputers')), stale, count, body));
}

// A computer: anywhere on its card opens it (its name is the button, stretched over the card);
// its ⋯ sits at the end of the name's row, and holding the card opens the same menu.
function card(d) {
  const menu = computerMenu(d);
  const placeholder = thumbPlaceholder(d);
  const open = h('button', { class: 'card-open', onclick: () => navigate('detail', d.id) }, d.name);
  const el = h('div', { class: 'card' },
    h('div', { class: placeholder === 'thumb.none' ? 'thumb offline' : 'thumb' }, thumbFor(d, placeholder)),
    h('div', { class: 'card-body' },
      h('div', { class: 'card-head' },
        h('div', { class: 'card-name' },
          open,
          hereTag(d)),
        menu.el),
      statusLine(d, (status) => open.setAttribute('aria-label', t('list.card', { name: d.name, status }))),
      needsComputerUpdate(d) ? computerUpdateNote(d.name) : null,
      vitalsBars(d)));
  holdToOpen(el, menu);
  return el;
}

// A thumbnail from the server: into the list's cards and the detail page's display tiles.
export function onThumb(m) {
  const url = `data:image/jpeg;base64,${m.data}`;
  if (m.screen) {
    state.screenThumbs[`${m.device}|${m.screen}`] = url;
    for (const img of document.querySelectorAll('img[data-screen-thumb]')) {
      if (img.dataset.screenThumb === `${m.device}|${m.screen}`) { img.src = url; img.hidden = false; img.parentElement?.querySelector('.display-wait')?.remove(); }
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
