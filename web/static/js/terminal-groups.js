// Shared presentation and menu actions for the controller and local shell window.
const groupColors = Object.freeze(['blue', 'teal', 'green', 'amber', 'rose', 'violet']);

// Keep view records by key even when a row moves to a different group.
export function keyedViews(create) {
  let views = new Map();
  return (keys) => {
    views = new Map(keys.map((key) => [key, views.get(key) ?? create(key)]));
    return views;
  };
}

// Leave children already in the requested order attached.
export function syncChildren(parent, children) {
  const nodes = children.filter(Boolean);
  const keep = new Set(nodes);
  for (const child of Array.from(parent.children)) if (!keep.has(child)) child.remove();
  let next = parent.firstElementChild;
  for (const node of nodes) {
    if (node !== next) parent.insertBefore(node, next);
    next = node.nextElementSibling;
  }
}

export function setText(el, value = '') {
  if (el.textContent !== value) el.textContent = value;
}

export function setAttr(el, name, value) {
  if (value == null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== String(value)) el.setAttribute(name, value);
}

export function groupCounts(h, t) {
  const countText = h('span', { class: 'list-sub terminal-group-count', role: 'img' });
  const alertText = h('span', { class: 'list-sub terminal-group-alerts', 'aria-hidden': 'true', hidden: true });
  const el = h('span', { class: 'terminal-group-stats' }, countText, alertText);
  const plural = (key, count, values) => t(`${key}.${count === 1 ? 'one' : 'other'}`, { count, ...values });
  return { el, update(rows, alerts) {
    const count = rows.length;
    const working = rows.filter((row) => row.tone === 'working').length;
    setText(countText, t('terminal.groupCount', { count, working }));
    setAttr(countText, 'aria-label', plural('terminal.groupCountLabel', count, { working }));
    setAttr(alertText, 'hidden', alerts ? null : '');
    const alertLabel = alerts ? plural('terminal.groupAlerts', alerts) : null;
    setAttr(countText, 'title', alertLabel);
    setAttr(countText, 'aria-description', alertLabel);
    setText(alertText, alertLabel ? '· ' + alertLabel : '');
  } };
}

export function terminalProgress(row, t, lastShown = 0) {
  const progress = row.status;
  const alert = Boolean(row.bell || row.notice || progress?.state === 'waiting');
  const pluginTone = { working: 'working', done: 'ok' }[progress?.state];
  return {
    tone: alert ? 'warn' : pluginTone ?? (row.last_output > lastShown ? 'accent' : ''),
    alert,
    detail: progress ? `${progress.plugin} · ${t('terminal.groupStatus.' + progress.state)}` : undefined,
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
  const { id, name, attached, here, left, custom_name, title, last_output, bell, shell, notice } = row;
  const key = useHere ? 'terminal.here' : attached ? 'terminal.attached'
    : here ? 'terminal.detachedHere' : 'terminal.detached';
  const status = t(key, useHere ? undefined : attached ? { name } : { name, ago: ago(left) });
  const progress = terminalProgress(row, t, lastShown);
  const lastOutput = last_output ? t('terminal.outputAgo', { ago: ago(last_output) }) : undefined;
  const bellText = bell ? t('terminal.bell') : undefined;
  const state = [notice?.text, progress.detail ?? bellText ?? lastOutput,
    progress.tone === 'accent' && t('terminal.groupStatus.unseen')].filter(Boolean).join(' · ') ||
    t('terminal.groupStatus.idle');
  const holder = attached ? (here ? t('terminal.here') : name ? status : t('terminal.groupInUse')) : left ? status : '';
  return { ...progress, heading: t('terminal.numbered', { id }), status, state, holder,
    name: custom_name, title, shell, lastOutput, bell: bellText, notice: notice?.text };
}

export function terminalRowContent(h, t) {
  const number = h('span', { class: 'name terminal-row-number' });
  const separator = h('span', { class: 'list-sub', 'aria-hidden': 'true' }, '·');
  const name = h('bdi', { class: 'terminal-row-label' });
  const shell = h('span', { class: 'tag terminal-shell-tag' });
  const last = h('span', { class: 'tag' });
  const heading = h('span', { class: 'list-name terminal-row-heading' }, number);
  const mark = terminalProgressMark(h, '');
  const statusText = h('bdi', { class: 'terminal-row-status-text' });
  const time = h('small', { class: 'list-sub terminal-row-time' });
  const status = h('small', { class: 'list-sub terminal-row-status' }, mark, statusText);
  const title = h('small', { class: 'list-sub terminal-row-title' });
  const detail = h('span', { class: 'terminal-row-detail' });
  const el = h('span', { class: 'list-text text terminal-row-content' }, heading, status);
  return { el, update(row, { showShell = true, showMark = true, nameFirst = false, shellOnDetail = false,
    statusLabel, timeLabel, titleTarget = el, singleLine = false } = {}) {
    const fullStatus = [row.state, row.holder].filter(Boolean).join(' · ');
    if (titleTarget) setAttr(titleTarget, 'title', fullStatus);
    setText(number, row.heading);
    setText(name, row.name);
    const shellTag = showShell && row.shell && shell;
    setText(shell, row.shell);
    setAttr(shell, 'title', row.shell || null);
    if (row.lastUsed) setText(last, t('terminal.lastUsed'));
    syncChildren(heading, [nameFirst ? row.name && name : number,
      nameFirst ? number : row.name && separator, !nameFirst && row.name && name,
      !shellOnDetail && shellTag, row.lastUsed && last]);
    if (singleLine) {
      syncChildren(el, [heading]);
      return;
    }
    const description = statusLabel ?? fullStatus;
    setText(statusText, description);
    if (timeLabel) setText(time, timeLabel);
    setText(title, row.title);
    if (showMark) terminalProgressMark(h, row.tone, mark);
    syncChildren(status, [showMark && mark, statusText, timeLabel && time]);
    if (shellOnDetail) syncChildren(detail, [row.title && title, shellTag]);
    const footer = shellOnDetail ? detail : (row.title && title);
    syncChildren(el, [heading, (description || showMark || timeLabel) && status, footer]);
  } };
}

export function outputTimes(saved) {
  return Object.fromEntries(Object.entries(saved ?? {}).filter(([id, time]) => /^\d+$/.test(id) && Number.isFinite(time)));
}

// The output timestamp of the newest row shown on this surface uses the host's clock.
export function recordShownOutput(lastShown, { id, last_output }) {
  if (!(last_output > (lastShown[id] ?? 0))) return false;
  lastShown[id] = last_output;
  return true;
}

export function groupSections(groups, rows) {
  const namedGroups = groups.filter((group) => group.kind !== 'other');
  const byId = new Map(namedGroups.map((group) => [group.id, []]));
  const ungrouped = [];
  for (const row of rows) (byId.get(row.group) ?? ungrouped).push(row);
  const sections = namedGroups.map((group) => {
    const rows = byId.get(group.id);
    return { group, rows, alerts: rows.filter((row) => row.alert).length };
  });
  return { ungrouped, sections };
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
      move(submenu, 'terminal.groupMove', { terminal: row.id }, group?.id),
      group?.kind === 'custom' ? separator() : null,
      group?.kind === 'custom' ? item(t('terminal.groupUnassign'), () => unassign(row.id)) : null,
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
