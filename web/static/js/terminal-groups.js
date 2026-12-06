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
  const alertText = h('span', { class: 'list-sub terminal-group-alerts', hidden: true });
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
    setText(alertText, alertLabel ? '· ' + alertLabel : '');
  } };
}

// All headers in a list share the widest count and alert tracks.
export function groupHeaderLayout(list) {
  const text = document.createRange();
  const textWidth = (el) => {
    text.selectNodeContents(el);
    return text.getBoundingClientRect().width;
  };
  const setWidth = (name, width) => {
    const value = `${width}px`;
    if (list.style.getPropertyValue(name) !== value) list.style.setProperty(name, value);
  };
  const fit = () => {
    if (!list.getClientRects().length) return;
    const headers = [];
    let countWidth = 0;
    let alertWidth = 0;
    for (const stats of list.querySelectorAll('.terminal-group-stats')) {
      if (!stats.getClientRects().length) continue;
      const [count, alert] = stats.children;
      const label = stats.previousElementSibling;
      const [name, mark] = label.children;
      const markWidth = mark.getBoundingClientRect().width;
      const gap = markWidth ? parseFloat(getComputedStyle(label).columnGap) : 0;
      const labelWidth = textWidth(name) + markWidth + gap;
      const available = label.getBoundingClientRect().width + stats.getBoundingClientRect().width;
      countWidth = Math.max(countWidth, textWidth(count));
      if (!alert.hidden) {
        alertWidth = Math.max(alertWidth, textWidth(alert) + parseFloat(getComputedStyle(alert).marginInlineStart));
      }
      headers.push({ count, labelWidth, available });
    }
    const hideAlerts = alertWidth > 0 && headers.some(({ labelWidth, available }) =>
      labelWidth + countWidth + alertWidth > available);
    setWidth('--group-count-width', countWidth);
    setWidth('--group-alert-width', hideAlerts ? 0 : alertWidth);
    setAttr(list, 'data-hide-alerts', hideAlerts ? '' : null);
    for (const { count } of headers) setAttr(count, 'aria-description', hideAlerts && count.title ? count.title : null);
  };
  new ResizeObserver(fit).observe(list);
  return fit;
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

export function groupIconButton(h, icon, { size = 'compact', extraClass = '', ...attrs } = {}) {
  const className = `btn text icon ${size} terminal-group-icon ${extraClass}`.trimEnd();
  return h('button', { class: className, type: 'button', ...attrs }, icon);
}

export function groupToggle(h, chevron, { bodyId, size, toggle }) {
  return groupIconButton(h, chevron, { size, extraClass: 'terminal-group-toggle', 'aria-controls': bodyId, onclick: toggle });
}

export function groupMark(h, color) {
  return h('span', { class: 'dot terminal-group-mark', 'data-color': color, 'aria-hidden': 'true' });
}

export function groupHeaderName(h, extraClass = '') {
  const text = h('bdi', { class: 'name' });
  const mark = groupMark(h);
  const el = h('span', { class: `list-name ${extraClass}`.trimEnd() }, text, mark);
  return { el, text, update(group, { title = group.name, editing = false } = {}) {
    setAttr(mark, 'hidden', group.kind === 'custom' ? null : '');
    setAttr(mark, 'data-color', group.color);
    if (!editing) {
      setText(text, group.name);
      setAttr(text, 'title', title);
    }
  } };
}

export function groupActions({ h, t, groups, edit, open, input, directory, confirm }) {
  const create = (terminal) => input(undefined, groupColors[0],
    (name) => edit({ kind: 'create', color: groupColors[0], name, terminal }));
  const custom = groups.filter((group) => group.kind === 'custom');
  const backLabel = t('common.back');
  const assign = (id, member) => edit({ kind: 'assign', id, ...member });
  const unassign = (terminal) => edit({ kind: 'unassign', terminal });
  const move = (submenu, key, member, current) => submenu(t(key), (item) => [
    ...custom.filter(({ id }) => id !== current).map(({ id, name, color }) =>
      item(name, () => assign(id, member), { leading: groupMark(h, color) })),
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
          item(t('terminal.groupRenameMenu'), () => input(group, group.color,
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
