// One terminal as the Shell shows it: an app icon followed by its summary lines. Sidebar rows,
// the compact rail's hover card, tab previews, the zoom dock and the drag card all use these views,
// so a terminal reads the same wherever it appears.
import { h, svg } from '../dom.js';
import { agoText, t } from '../i18n.js';
import { placeTip } from '../views/tip.js';
import { setAttr, setText, syncChildren } from '../dom-update.js';
import { groupMark, terminalProgress, terminalProgressMark, terminalRowDetails } from '../terminal-groups.js';

export const terminalStatuses = new Map([
  ['working', 'terminal.groupStatus.working'],
  ['waiting', 'terminal.groupStatus.waiting'],
  ['done', 'terminal.groupStatus.done'],
  ['idle', 'terminal.groupStatus.idle'],
]);

// Program artwork. A one-colour mark (`ink`) is drawn in the text colour where it appears, so it
// follows the window's appearance as the text does.
const programIcons = new Map([
  ['claude-code', { src: new URL('./terminal-icons/claude-code.svg', import.meta.url).href }],
  ['codex', { src: new URL('./terminal-icons/codex.svg', import.meta.url).href, ink: true }],
]);

function programArt({ src, ink }) {
  if (!ink) return h('img', { src, alt: '' });
  const art = h('span', { class: 'sidebar-app-mark' });
  art.style.setProperty('--mark', `url("${src}")`);
  return art;
}
// Artwork, like the program icons above: its colours do not follow the window's appearance.
const defaultIcon = `<svg viewBox="0 0 28 28" fill="none" aria-hidden="true">
  <rect x=".5" y=".5" width="27" height="27" rx="5.8" fill="#21272e" stroke="#181d23"/>
  <path d="M1 5.95A4.95 4.95 0 0 1 5.95 1h16.1A4.95 4.95 0 0 1 27 5.95V8H1Z" fill="#343e49"/>
  <path d="M6.2 4.65h2.6" stroke="#a1adb8" stroke-linecap="round"/>
  <path d="m7.5 12 3.35 3.25L7.5 18.5" stroke="#f7f9fc" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M13.75 18.5h5.7" stroke="#a7c4ef" stroke-width="1.65" stroke-linecap="round"/>
</svg>`;
const badge = (paths) =>
  `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const badgeIcons = {
  '': badge('<path d="M3.3 8h9.4" stroke-width="2.25"/>'),
  warn: badge('<path d="M8 3.55v5" stroke-width="2.5"/><circle cx="8" cy="12" r="1.2" fill="currentColor" stroke="none"/>'),
  ok: badge('<path d="m3.5 8 2.8 2.85 5.95-5.75" stroke-width="2.15"/>'),
  accent: badge('<circle cx="8" cy="8" r="3" fill="currentColor" stroke="none"/>'),
};

export const busy = (row) => row?.attached && !row.here;
export const terminalNumber = (row) => row?.number == null ? t('terminal.window_new')
  : t('terminal.numbered', { id: row.number });

export function terminalStatus(row) {
  if (row.alert) return 'waiting';
  const status = row.sourceRow.status?.state;
  return terminalStatuses.has(status) ? status : 'idle';
}

function elapsedOutput(unix, now) {
  const minutes = Math.max(0, Math.floor((now - unix) / 60));
  if (!minutes) return t('time.now');
  if (minutes < 60) return t('terminal.sidebar_minutes', { minutes });
  return t('terminal.sidebar_hours_minutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

// The program's icon with the terminal's state as a badge.
export function terminalAppIcon() {
  const mark = h('span', { class: 'sidebar-badge' });
  const el = h('span', { class: 'sidebar-app-icon', 'aria-hidden': 'true' }, svg(defaultIcon), mark);
  let image;
  return { el, update(program, tone) {
    const source = programIcons.get(program);
    if (image !== source) {
      image = source;
      el.firstElementChild.replaceWith(image ? programArt(image) : svg(defaultIcon));
    }
    if (mark.dataset.tone !== tone) {
      mark.dataset.tone = tone;
      mark.replaceChildren(tone === 'working' ? terminalProgressMark(h, tone) : svg(badgeIcons[tone]));
    }
  } };
}

// Up to three overlapping icons, for a tab or the panes a zoom hides. `entries` are { program, tone }.
export function terminalIconStack() {
  const el = h('span', { class: 'tab-icons', 'aria-hidden': 'true' });
  const icons = [];
  return { el, update(entries) {
    const shown = entries.slice(0, 3);
    while (icons.length < shown.length) {
      const icon = terminalAppIcon();
      icon.el.classList.add('tab-icon-tile');
      icons.push(icon);
    }
    shown.forEach(({ program, tone }, i) => icons[i].update(program, tone));
    syncChildren(el, icons.slice(0, shown.length).map((icon) => icon.el));
  } };
}

// The pieces every terminal row shows. Each surface arranges them in its own lines;
// `fill` returns the full status, which surfaces show as text or as a title.
function terminalRowParts() {
  const parts = {
    number: h('span', { class: 'name terminal-row-number' }),
    name: h('bdi', { class: 'terminal-row-label' }),
    shell: h('span', { class: 'tag terminal-shell-tag' }),
    heading: h('span', { class: 'list-name terminal-row-heading' }),
    statusText: h('bdi', { class: 'terminal-row-status-text' }),
    status: h('small', { class: 'list-sub terminal-row-status' }),
    title: h('small', { class: 'list-sub terminal-row-title' }),
    el: h('span', { class: 'list-text text terminal-row-content' }),
    fill(row) {
      setText(parts.number, row.heading);
      setText(parts.name, row.name);
      setText(parts.shell, row.shell);
      setAttr(parts.shell, 'title', row.shell || null);
      setText(parts.title, row.title);
      return [row.state, row.holder].filter(Boolean).join(' · ');
    },
  };
  return parts;
}

// The Shell's summaries and the controller's list arrange the same terminal fields differently.
export function terminalRow({ summary = false } = {}) {
  const parts = terminalRowParts();
  const time = summary && h('small', { class: 'list-sub terminal-row-time' });
  const detail = summary && h('span', { class: 'terminal-row-detail' });
  const separator = !summary && h('span', { class: 'list-sub', 'aria-hidden': 'true' }, '·');
  const last = !summary && h('span', { class: 'tag' });
  const mark = !summary && terminalProgressMark(h, '');
  return { el: parts.el, update(row, { statusLabel, timeLabel, singleLine, showShell = true,
    titleTarget = summary ? null : parts.el } = {}) {
    const fullStatus = parts.fill(row);
    if (titleTarget) setAttr(titleTarget, 'title', fullStatus);
    const description = statusLabel ?? fullStatus;
    setText(parts.statusText, description);
    if (summary) {
      syncChildren(parts.heading, [row.name && parts.name, parts.number]);
      if (singleLine) { syncChildren(parts.el, [parts.heading]); return; }
      if (timeLabel) setText(time, timeLabel);
      syncChildren(parts.status, [parts.statusText, timeLabel && time]);
      syncChildren(detail, [row.title && parts.title, row.shell && parts.shell]);
      syncChildren(parts.el, [parts.heading, (description || timeLabel) && parts.status, detail]);
    } else {
      if (row.lastUsed) setText(last, t('terminal.lastUsed'));
      terminalProgressMark(h, row.tone, mark);
      syncChildren(parts.heading, [parts.number, row.name && separator, row.name && parts.name,
        showShell && row.shell && parts.shell, row.lastUsed && last]);
      syncChildren(parts.status, [mark, parts.statusText]);
      syncChildren(parts.el, [parts.heading, parts.status, row.title && parts.title]);
    }
  } };
}

// Presents terminal rows for every Shell surface. `describeTitle` gives a terminal's program or
// directory title; `statusView` says whether the sidebar sorts by status, so the status line names
// the group instead.
export function terminalCards({ groups, lastShown, describeTitle, statusView }) {
  const namedGroup = (id) => groups()?.find((group) => group.id === id && group.kind !== 'other');

  function describe(list) {
    const ago = (time) => agoText(time, { seen: false, now: t('time.now') });
    const now = Date.now() / 1000;
    return list.map((row) => ({
      id: row.id, group: row.group,
      elapsed: row.last_output ? elapsedOutput(row.last_output, now) : undefined,
      ...terminalRowDetails(row, t, ago, { lastShown: lastShown(row.id) }), heading: terminalNumber(row), sourceRow: row,
    }));
  }

  function summary(row) {
    const { text: name, path } = describeTitle(row.sourceRow);
    const title = [row.notice, row.bell, row.title, row.sourceRow.cwd]
      .find((value) => value && value !== name && value !== path && value !== row.shell);
    const state = terminalStatus(row);
    const statusKey = state === 'idle' && row.tone === 'accent' ? 'terminal.groupStatus.unseen' : terminalStatuses.get(state);
    return {
      row: { ...row, name, title },
      options: {
        statusLabel: statusView() ? (namedGroup(row.group)?.name || t('terminal.groupUngrouped')) : t(statusKey),
        timeLabel: row.elapsed,
      },
    };
  }

  function show(icon, lines, row, options) {
    const presented = summary(row);
    icon.update(row.sourceRow.program, row.tone);
    lines.update(presented.row, { ...presented.options, ...options });
  }

  // A card that only shows a terminal: the compact rail's hover card and the drag card.
  function card(attributes) {
    const icon = terminalAppIcon();
    const lines = terminalRow({ summary: true });
    const el = h('div', { class: 'terminal-summary terminal-summary-card', hidden: true, ...attributes }, icon.el, lines.el);
    return { el, update: (row) => show(icon, lines, row) };
  }

  // A terminal that can be chosen: a sidebar row, or a row of a tab preview. Collapsed, it is only
  // its icon; in one-line density, only the icon and the first line.
  function item(id, { onSelect, onPointerDown, preview = false }) {
    const icon = terminalAppIcon();
    const lines = terminalRow({ summary: true });
    // The summary card or tab preview shows the full text.
    const button = h('button', { type: 'button', 'data-group-terminal': id, 'data-own-tip': true,
      onclick: () => onSelect(view.row.sourceRow), onpointerdown: onPointerDown });
    const el = h('div', { class: 'group-sidebar-row', role: preview ? 'listitem' : null }, button);
    const view = { el, button, update(row, { expanded, selected, singleLine = false }) {
      view.row = row;
      el.toggleAttribute('data-single-line', singleLine);
      el.toggleAttribute('data-away', !!row.sourceRow.away);
      setAttr(button, 'class', 'btn text compact ' + (expanded ? 'group-sidebar-terminal terminal-summary' : 'group-sidebar-chip'));
      setAttr(button, 'aria-current', selected === row.id ? 'true' : null);
      setAttr(button, 'data-keyboard-focus', '');
      setAttr(button, 'aria-label', expanded ? null : t('terminal.sidebar_terminal', {
        terminal: describeTitle(row.sourceRow).text || row.heading, state: row.state,
      }));
      setAttr(button, 'aria-description', singleLine ? row.state : null);
      if (!expanded || singleLine) setAttr(button, 'title', null);
      if (expanded) {
        show(icon, lines, row, { singleLine, titleTarget: preview || singleLine ? null : button });
        syncChildren(button, [icon.el, lines.el]);
      } else {
        icon.update(row.sourceRow.program, row.tone);
        syncChildren(button, [icon.el]);
      }
    } };
    return view;
  }

  // A terminal's icon: its program and the tone of its state.
  function iconOf(row) {
    return { program: row.program, tone: terminalProgress(row, t, lastShown(row.id)).tone };
  }

  // A pane heading's group name, shown only for a named group.
  function groupLabel(label, id) {
    const group = namedGroup(id);
    label.hidden = !group;
    if (!group) return;
    if (!label.firstElementChild) label.append(groupMark(h, group.color), h('bdi'));
    setAttr(label.firstElementChild, 'data-color', group.color);
    setText(label.lastElementChild, group.name);
    setAttr(label, 'title', group.directory ?? group.name);
  }

  // The card under the pointer while a terminal is dragged.
  function dragCard(root = document.body) {
    const view = card({ id: 'pane-drag-item', 'aria-hidden': 'true' });
    root.append(view.el);
    return {
      el: view.el,
      show(row) {
        view.update(describe([row])[0]);
        view.el.hidden = false;
      },
      move(x, y) {
        // Leave room for the cursor and use the same edge handling as other terminal cards.
        placeTip({ getBoundingClientRect: () => new DOMRect(x, y - 8, 1, 28) }, view.el, window.visualViewport);
      },
      hide() { view.el.hidden = true; },
    };
  }

  return {
    namedGroup, describe, card, item, iconOf, groupLabel, dragCard,
  };
}
