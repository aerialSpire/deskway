// Shared presentation and menu actions for the controller and local shell window.
import { setAttr, setText } from '../dom-update.js';

const groupColors = Object.freeze(['blue', 'teal', 'green', 'amber', 'rose', 'violet']);
const MAX_FOLDS = 256;

export function foldedIds(saved) {
  return Array.isArray(saved) ? [...new Set(saved.filter((id) => typeof id === 'string'))].slice(-MAX_FOLDS) : [];
}

export function toggleFold(ids, id, save) {
  const index = ids.indexOf(id);
  if (index >= 0) ids.splice(index, 1);
  else {
    // Keep folds for absent groups until newer folds need the space.
    if (ids.length === MAX_FOLDS) ids.shift();
    ids.push(id);
  }
  save();
}

export function groupCounts(h, t) {
  const countText = h('span', { class: 'list-sub terminal-group-count', role: 'img' });
  const alertText = h('span', { class: 'list-sub terminal-group-alerts', 'aria-hidden': 'true', hidden: true });
  const el = h('span', { class: 'terminal-group-stats' }, countText, alertText);
  const plural = (key, count, values) => t(`${key}.${count === 1 ? 'one' : 'other'}`, { count, ...values });
  return { el, update(rows, alerts) {
    const count = rows.length;
    const working = rows.filter((row) => row.sourceRow?.status?.state === 'working').length;
    setText(countText, t('terminal.groupCount', { count, working }));
    setAttr(countText, 'aria-label', plural('terminal.groupCountLabel', count, { working }));
    setAttr(alertText, 'hidden', alerts ? null : '');
    const alertLabel = alerts ? plural('terminal.groupAlerts', alerts) : null;
    setAttr(countText, 'title', alertLabel);
    setAttr(countText, 'aria-description', alertLabel);
    setText(alertText, alertLabel ? '· ' + alertLabel : '');
  } };
}

export const terminalAlert = (row) => Boolean(row?.bell || row?.notice || row?.status?.state === 'waiting');

export const terminalStatuses = new Map([
  ['waiting', 'terminal.groupStatus.waiting'],
  ['error', 'terminal.groupStatus.error'],
  ['done', 'terminal.groupStatus.done'],
  ['working', 'terminal.groupStatus.working'],
  ['notice', 'terminal.groupStatus.notice'],
  ['idle', 'terminal.groupStatus.idle'],
]);

export function terminalStatus(row) {
  const progress = row?.status;
  if (progress?.state === 'working' && progress.reason === 'question') return 'waiting';
  if (progress?.state === 'done' && progress.reason === 'error') return 'error';
  if (terminalStatuses.has(progress?.state)) return progress.state;
  return terminalAlert(row) ? 'notice' : 'idle';
}

export function needsAttention(row) {
  return !row.away && (terminalStatus(row) === 'waiting' || (row.status?.state === 'done' && !!row.status.unread));
}

export function terminalStatusSections(rows, source = (row) => row) {
  const buckets = new Map(Array.from(terminalStatuses.keys(), (state) => [state, []]));
  for (const row of rows) {
    const terminal = source(row);
    if (!terminal.away) buckets.get(terminalStatus(terminal)).push(row);
  }
  const unread = (row) => Number(!!source(row).status?.unread);
  for (const state of ['error', 'done']) buckets.get(state).sort((a, b) => unread(b) - unread(a));
  return Array.from(buckets, ([state, rows]) => ({ state, rows })).filter(({ rows }) => rows.length);
}

export function terminalStatusLabel(row, t) {
  const state = terminalStatus(row);
  const reason = state === 'waiting' && row.status.reason;
  const label = t(reason ? 'terminal.groupStatus.' + reason : terminalStatuses.get(state));
  if (state === 'waiting' && row.status.state === 'working') return t(terminalStatuses.get('working')) + ' · ' + label;
  return row.status?.unread ? label + ' · ' + t('terminal.groupStatus.unread') : label;
}

export function terminalProgress(row, t, lastShown = 0) {
  const progress = row.status;
  const alert = needsAttention(row) || terminalAlert(row);
  const tone = { waiting: 'warn', working: 'working', done: 'ok', error: 'danger', notice: 'accent' }[terminalStatus(row)];
  return {
    tone: tone ?? (row.last_output > lastShown ? 'accent' : ''),
    alert,
    detail: progress ? `${progress.plugin} · ${terminalStatusLabel(row, t)}` : undefined,
  };
}

export function terminalProgressMark(h, tone, slot = h('span', { class: 'terminal-progress', 'aria-hidden': 'true' })) {
  if (slot.dataset.tone !== tone) {
    slot.dataset.tone = tone;
    const working = tone === 'working';
    const className = working ? 'terminal-progress-ring' : `dot ${tone}`.trimEnd();
    const mark = slot.firstElementChild;
    if (mark && mark.classList.contains('terminal-progress-ring') === working) mark.className = className;
    else slot.replaceChildren(h('span', { class: className }));
  }
  return slot;
}

export function terminalRowDetails(row, t, ago, { lastShown, useHere = false } = {}) {
  const { number, name, attached, here, left, custom_name, title, last_output, bell, shell, notice } = row;
  const key = useHere ? 'terminal.here' : attached ? 'terminal.attached'
    : here ? 'terminal.detachedHere' : 'terminal.detached';
  const status = t(key, useHere ? undefined : attached ? { name } : { name, ago: ago(left) });
  const progress = terminalProgress(row, t, lastShown);
  const lastOutput = last_output ? t('terminal.outputAgo', { ago: ago(last_output) }) : undefined;
  const bellText = bell ? t('terminal.bell') : undefined;
  const state = [notice?.text, progress.detail ?? bellText ?? lastOutput,
    progress.tone === 'accent' && !progress.alert && t('terminal.groupStatus.unseen')].filter(Boolean).join(' · ') ||
    t('terminal.groupStatus.idle');
  const holder = attached ? (here ? t('terminal.here') : name ? status : t('terminal.groupInUse')) : left ? status : '';
  return { ...progress, heading: number === undefined ? t('terminal.label') : t('terminal.numbered', { id: number }), status, state, holder,
    name: custom_name, title, shell, lastOutput, bell: bellText, notice: notice?.text };
}

// The output timestamp of the newest row shown on this surface uses the host's clock.
export function recordShownOutput(lastShown, { id, last_output }) {
  if (!(last_output > (lastShown[id] ?? 0))) return false;
  lastShown[id] = last_output;
  return true;
}

export function groupSections(groups, rows) {
  const byId = new Map(groups.map((group) => [group.id, []]));
  for (const row of rows) byId.get(row.group)?.push(row);
  return groups.map((group) => {
    const rows = byId.get(group.id);
    return { group, rows, alerts: rows.filter((row) => needsAttention(row.sourceRow ?? row)).length };
  });
}

export function groupToggle(button, { bodyId, toggle }) {
  return button({
    'aria-controls': bodyId, 'data-keyboard-focus': true, onclick: toggle,
    onkeydown: (event) => {
      if (event.isComposing || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      if (!event.repeat) toggle();
    },
  });
}

export function groupHeader(h, className, control, ...content) {
  return h('div', { class: className, onclick: (event) => {
    if (event.target.closest('button, input, a, select, textarea, [role="menu"], [contenteditable]')) return;
    control.click();
  } }, control, content);
}

export function groupMark(h, color) {
  return h('span', { class: 'dot terminal-group-mark', 'data-color': color, 'aria-hidden': 'true' });
}

export function groupHeaderName(h, extraClass = '', { showMark = true } = {}) {
  const text = h('bdi', { class: 'name' });
  const mark = showMark ? groupMark(h) : null;
  const el = h('span', { class: `list-name terminal-group-name ${extraClass}`.trimEnd() }, text, mark);
  return { el, text, update(group, { title = group.name, editing = false } = {}) {
    if (mark) {
      setAttr(mark, 'hidden', group.kind === 'custom' ? null : '');
      setAttr(mark, 'data-color', group.color);
    }
    if (!editing) {
      setText(text, group.name);
      setAttr(text, 'title', title);
    }
  } };
}

export function groupActions({ h, t, groups, edit, open, input, directory, confirm, showMoveMarks = true }) {
  const create = (terminal) => input(undefined,
    (name) => edit({ kind: 'create', color: groupColors[0], name, terminal }));
  const custom = groups.filter((group) => group.kind === 'custom');
  const backLabel = t('common.back');
  const assign = (id, member) => edit({ kind: 'assign', id, ...member });
  const unassign = (terminal) => edit({ kind: 'unassign', terminal });
  const move = (submenu, key, member, current) => submenu(t(key), (item) => [
    ...custom.filter(({ id }) => id !== current).map(({ id, name, color }) =>
      item(name, () => assign(id, member), showMoveMarks ? { leading: groupMark(h, color) } : undefined)),
    member.terminal === undefined ? null : item(t('terminal.groupCreateMenu'), () => create(member.terminal)),
  ], { backLabel });
  return {
    create, open, assign, unassign,
    row: (row, group) => (item, submenu, separator) => [
      move(submenu, 'terminal.groupMove', { terminal: row.id }, group.id),
      group.kind === 'custom' ? separator() : null,
      group.kind === 'custom' ? item(t('terminal.groupUnassign'), () => unassign(row.id)) : null,
    ],
    section: (group) => (item, submenu, separator) => {
      const commands = [item(t('terminal.groupNewTerminal'), () => open(group.id))];
      if (group.kind === 'workspace' && custom.length) {
        commands.push(separator(), move(submenu, 'terminal.groupJoin', { workspace: group.id }));
      }
      if (group.kind === 'custom') {
        commands.push(separator(),
          item(t('terminal.groupRenameMenu'), () => input(group,
            (name) => edit({ kind: 'update', id: group.id, name }))),
          submenu(t('terminal.groupColor'), (choice) => groupColors.map((color) =>
            choice(t('terminal.groupColor.' + color), () => edit({ kind: 'update', id: group.id, color }),
              { leading: groupMark(h, color), checked: color === group.color })), { backLabel }),
          item(t('terminal.groupDirectoryMenu'), () => directory(group,
            (directory) => edit({ kind: 'update', id: group.id, directory }))),
          separator(),
          item(t('terminal.groupDeleteMenu'), () => confirm(t('terminal.groupDeleteTitle', { name: group.name }),
            t('terminal.groupDelete'), () => edit({ kind: 'delete', id: group.id })), { danger: true }));
      }
      return commands;
    },
  };
}
