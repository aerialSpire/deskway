// Home: the account's computers, with their previews and vitals.
import { $app } from '../page-roots.js';
import { h } from '../dom.js';
import { iconButton, loading, emptyState, ICONS } from '../ui/controls.js';
import { holdToOpen } from '../ui/hold-menu.js';
import { agoText, t } from '../i18n.js';
import { state, navigate } from '../state.js';
import { allAiNames } from '../ui/ai-names.js';
import { aiSessions, aiUsing, bindComputerStatus, holderText, staleNote, thumbFor, thumbPlaceholder, pageHead, hereTag } from './common.js';
import { computerState, latency, stateMark, statusFor } from './computer-status.js';
import { cardTool, openSettings, openWorkspace } from '../workspace/open.js';
import { workspaceLead } from '../workspace/lead.js';
import { toolName } from '../workspace/tools.js';
import { pageComputers } from '../terminals/computers.js';
import { terminalStatus } from '../ui/terminal/terminal-groups.js';
import { iconOf, terminalAppIcon, terminalTitle } from '../ui/terminal/shell/card.js';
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
    pageHead(accountMenu(), null, { lead: lead().el }),
    h('h1', { class: 'visually-hidden', tabindex: '-1', 'data-keyboard-focus': '' }, t('nav.myComputers')), stale, count, body));
}

// Pressing a tool goes where it was left.
function lead() {
  const lead = workspaceLead({ home: () => {}, select: (tool) => openWorkspace({ type: 'tool', tool }), settings: () => void openSettings() });
  lead.update({ waiting: !!pageComputers?.rows.some((row) => !row.away && terminalStatus(row) === 'waiting') });
  return lead;
}

// A computer's card has one size and every line its place, whatever the computer is doing: text that does not fit
// ends in an ellipsis, and what is special about it is one line on the picture. The picture opens the tool last gone to
// on a computer (the desktop until one was: cardTool), the icons their tool, anywhere else its details (the name is that
// button, stretched over the card).
function card(d) {
  const menu = computerMenu(d);
  const placeholder = thumbPlaceholder(d);
  const open = (tool, at) => openWorkspace({ type: 'open', tool, computer: d.id, at });
  const tool = (icon, label, view) => iconButton(icon, { size: 'compact', class: 'card-tool', title: t(label),
    'aria-label': `${t(label)}: ${d.name}`, disabled: !d.online, onclick: () => open(view) });
  const picture = h('div', { class: placeholder ? 'thumb offline' : 'thumb' }, thumbFor(d, placeholder), placeholder ? null : pictureLine(d),
    d.online && !placeholder ? h('button', { class: 'card-picture', type: 'button', 'aria-label': `${toolName(cardTool())}: ${d.name}`,
      title: allAiNames(aiSessions(d)) || null,
      onclick: () => open(cardTool()) }) : null, alertIcon(d, open));
  const name = h('button', { class: 'card-open', onclick: () => navigate('detail', d.id) }, d.name);
  const el = h('div', { class: 'card' }, picture,
    h('div', { class: 'card-body' },
      h('div', { class: 'card-head' },
        h('div', { class: 'card-name' },
          name, hereTag(d)),
        tool(ICONS.terminal, 'terminal.label', 'terminal'), tool(ICONS.folder, 'files.label', 'files'), menu.el),
      cardStatus(d, (status) => name.setAttribute('aria-label', t('list.card', { name: d.name, status }))),
      vitalsBars(d)));
  holdToOpen(el, menu);
  return el;
}

// What it needs or who is at it, over the picture's lower edge. Without a picture its words stand in the picture's place.
function pictureLine(d) {
  const status = statusFor(pageComputers, d);
  const text = ['locked', 'blocked'].includes(status.state) ? computerState(status, d) : holderText(d) || aiUsing(d);
  return text ? h('div', { class: 'thumb-line' }, h('span', {}, text)) : null;
}

// The program of a terminal that is to be handled, with the badge it has in every list.
function alertIcon(d, open) {
  const row = pageComputers?.rows.find((row) => row.computer === d.id && !row.away && terminalStatus(row) === 'waiting');
  if (!row) return null;
  const icon = terminalAppIcon();
  const { program, tone } = iconOf(row);
  icon.update(program, tone);
  return h('button', { class: 'thumb-alert', type: 'button', title: terminalTitle(row), 'aria-label': `${terminalTitle(row)}: ${d.name}`,
    onclick: () => open('terminal', row.wire) }, icon.el);
}

function cardStatus(d, onLabel) {
  const line = h('div', { class: 'computer-status' });
  return bindComputerStatus(line, d, (status, { text, dot }) => {
    const roundTrip = latency(status);
    const since = !d.online && d.last_seen ? h('span', {}, ` ${agoText(d.last_seen)}`) : null;
    const word = t(d.online ? 'status.online' : 'status.offline');
    line.replaceChildren(h('div', { class: 'status' },
      stateMark(status, d, dot),
      // The word takes a dot after it only before a reading or a time; the kept mark alone follows it plainly.
      h('span', { class: 'presence' }, roundTrip?.querySelector('.signal') || since ? h('span', { class: 'presence-word' }, `${word} ·`) : word, since),
      roundTrip,
      d.app ? h('span', { class: 'ver' }, `v${d.app}`) : null));
    onLabel(text);
  });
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
