// One terminal as the Shell shows it: an app icon followed by its summary lines. Sidebar rows,
// the compact rail's hover card, tab previews, the zoom dock and the drag card all use these views,
// so a terminal reads the same wherever it appears.
import { h, svg } from '../../../core/dom.js';
import { ICONS } from '../../controls.js';
import { agoText, t } from '../../../core/i18n.js';
import { placeTip } from '../../tip.js';
import { setAttr, setText, syncChildren } from '../../dom-update.js';
import { groupMark, terminalProgress, terminalRowDetails, terminalStatus, terminalStatusLabel } from '../terminal-groups.js';
import { DEVICE_TOOLS } from '../../../models/device-tools.js';
import { paneTitle } from './title.js';
import { progressMark } from '../../progress.js';

// Program artwork. A one-colour mark (`ink`) is drawn in the text colour where it appears, so it
// follows the window's appearance as the text does; a device tool's is its icon.
const programIcons = new Map([
  ['view:terminal', { src: new URL('./terminal-icons/nav-terminal.svg', import.meta.url).href }],
  ['view:files', { src: new URL('./terminal-icons/nav-files.svg', import.meta.url).href }],
  ['view:desktop', { src: new URL('./terminal-icons/nav-desktop.svg', import.meta.url).href }],
  ...Object.entries(DEVICE_TOOLS).map(([tool, { icon }]) => ['view:' + tool, { icon: ICONS[icon] }]),
  ['claude-code', { src: new URL('./terminal-icons/claude-code.svg', import.meta.url).href }],
  ['codex', { src: new URL('./terminal-icons/codex.svg', import.meta.url).href, ink: true }],
]);
const terminalIcon = { src: new URL('./terminal-icons/terminal.svg', import.meta.url).href };

function programArt({ src, ink, icon }) {
  if (icon) return svg(icon);
  if (!ink) return h('img', { src, alt: '' });
  const art = h('span', { class: 'sidebar-app-mark' });
  art.style.setProperty('--mark', `url("${src}")`);
  return art;
}
// Keep navigation and tab assets together. The offline build follows literal module URLs.
export function toolArtwork(tool) {
  const image = programArt(programIcons.get('view:' + tool));
  image.draggable = false;
  return image;
}

const badgeIcons = { '': ICONS.stateIdle, warn: ICONS.stateWarn, danger: ICONS.stateError, ok: ICONS.stateDone, accent: ICONS.stateNew };

export const busy = (row) => row?.attached && !row.here;
export const terminalNumber = (row) => row?.number == null ? t('terminal.window_new')
  : t('terminal.numbered', { id: row.number });

export const terminalTitle = (row) => paneTitle(row, 'program').text || row?.shell ||
  (row ? terminalNumber(row) : t('terminal.label'));

export function iconOf(row, lastShown) {
  return { program: row?.program, unread: row?.status?.unread, tone: row?.view ? null : row && terminalProgress(row, t, lastShown).tone };
}

export const terminalFolder = row => row.cwd?.split(/[/\\]/).filter(Boolean).at(-1);

export function elapsedOutput(unix, now = Date.now() / 1000) {
  if (!unix) return '';
  const minutes = Math.max(0, Math.floor((now - unix) / 60));
  if (!minutes) return t('time.now');
  if (minutes < 60) return t('terminal.sidebar_minutes', { minutes });
  return t('terminal.sidebar_hours_minutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

export function terminalBadge(tone, mark = h('span', { class: 'sidebar-badge', 'aria-hidden': 'true' })) {
  if (mark.dataset.tone !== tone) {
    mark.dataset.tone = tone;
    mark.replaceChildren(tone === 'working' ? progressMark(tone) : svg(badgeIcons[tone]));
  }
  return mark;
}

// The program's icon with the terminal's state as a badge.
export function terminalAppIcon() {
  const mark = h('span', { class: 'sidebar-badge' });
  let image = terminalIcon;
  const el = h('span', { class: 'sidebar-app-icon', 'aria-hidden': 'true' }, programArt(image), mark);
  return { el, update({ program, tone, unread }) {
    mark.toggleAttribute('data-read', (tone === 'ok' || tone === 'danger') && !unread);
    const source = programIcons.get(program) ?? terminalIcon;
    if (image !== source) {
      image = source;
      el.firstElementChild.replaceWith(programArt(image));
    }
    mark.hidden = program?.startsWith('view:') ?? false;
    if (!mark.hidden) terminalBadge(tone, mark);
  } };
}

// Overlapping program icons. `entries` are { program, tone }.
export function terminalIconStack({ max = 3 } = {}) {
  const el = h('span', { class: 'tab-icons', 'aria-hidden': 'true' });
  const icons = [];
  return { el, update(entries) {
    const shown = entries.slice(0, max);
    while (icons.length < shown.length) {
      const icon = terminalAppIcon();
      icon.el.classList.add('tab-icon-tile');
      icons.push(icon);
    }
    shown.forEach((entry, i) => icons[i].update(entry));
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
      parts.number.toggleAttribute('data-computer', !!row.computer);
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
      syncChildren(parts.heading, [parts.number, row.name && separator, row.name && parts.name,
        showShell && row.shell && parts.shell]);
      syncChildren(parts.status, [parts.statusText]);
      syncChildren(parts.el, [parts.heading, parts.status, row.title && parts.title]);
    }
  } };
}

// Presents terminal rows for every Shell surface. `describeTitle` gives a terminal's program or
// directory title; `statusView` says whether the sidebar sorts by status, so the status line names
// the group instead.
export function terminalCards({ groups, lastShown, describeTitle, statusView }) {
  const namedGroup = (id) => groups()?.find((group) => group.id === id);

  function describe(list, computer) {
    const ago = (time) => agoText(time, { seen: false, now: t('time.now') });
    const now = Date.now() / 1000;
    return list.map((row) => ({
      id: row.id, group: row.group,
      elapsed: elapsedOutput(row.last_output, now),
      ...terminalRowDetails(row, t, ago, { lastShown: lastShown(row.id) }), sourceRow: row,
      heading: [terminalNumber(row), computer].filter(Boolean).join(' · '), computer,
    }));
  }

  function summary(row) {
    if (row.sourceRow.view) return { row: { ...row, name: row.sourceRow.view, heading: '' }, options: {} };
    const { text: name, path } = describeTitle(row.sourceRow);
    const title = [row.notice, row.bell, row.title, row.sourceRow.cwd]
      .find((value) => value && value !== name && value !== path && value !== row.shell);
    const state = terminalStatus(row.sourceRow);
    const label = state === 'idle' && row.tone === 'accent' ? t('terminal.groupStatus.unseen') : terminalStatusLabel(row.sourceRow, t);
    const group = statusView() && namedGroup(row.group)?.name;
    return {
      row: { ...row, name, title },
      options: {
        statusLabel: group && (row.sourceRow.status?.unread || state === 'waiting' && row.sourceRow.status?.reason)
          ? group + ' · ' + label : group || label,
        timeLabel: row.elapsed,
      },
    };
  }

  function show(icon, lines, row, options) {
    const presented = summary(row);
    icon.update({ program: row.sourceRow.program, tone: row.tone, unread: row.sourceRow.status?.unread });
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
        terminal: describeTitle(row.sourceRow).text || row.heading, state: [row.computer, row.state].filter(Boolean).join(' · '),
      }));
      setAttr(button, 'aria-description', singleLine ? row.state : null);
      if (!expanded || singleLine) setAttr(button, 'title', null);
      if (expanded) {
        show(icon, lines, row, { singleLine, titleTarget: preview || singleLine ? null : button });
        syncChildren(button, [icon.el, lines.el]);
      } else {
        icon.update({ program: row.sourceRow.program, tone: row.tone, unread: row.sourceRow.status?.unread });
        syncChildren(button, [icon.el]);
      }
    } };
    return view;
  }

  // A pane can render while its computer is still loading the groups.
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
    namedGroup, describe, card, item, iconOf: (row) => iconOf(row, lastShown(row.id)), groupLabel, dragCard,
  };
}
