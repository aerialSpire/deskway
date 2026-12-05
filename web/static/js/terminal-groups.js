// Shared presentation and menu actions for the controller and local shell window.
const groupColors = Object.freeze(['blue', 'teal', 'green', 'amber', 'rose', 'violet']);

export const groupName = (group, t) => group.kind === 'other' ? t('terminal.groupOther') : group.name;
export const memberCount = (t, count) => t(count === 1 ? 'terminal.groupCount.one' : 'terminal.groupCount.other', { count });
export const alertCount = (t, count) => t(count === 1 ? 'terminal.groupAlerts.one' : 'terminal.groupAlerts.other', { count });

export function terminalProgress(row, t, now) {
  const progress = row.status;
  const alert = !!(row.bell || row.notice);
  const recentUntil = row.last_output && row.last_output + 60 > now ? row.last_output + 60 : undefined;
  return {
    tone: { working: 'working', waiting: 'warn', done: 'ok' }[progress?.state] ?? (alert ? 'warn' : recentUntil ? 'ok' : ''),
    alert: alert || progress?.state === 'waiting',
    detail: progress ? `${progress.plugin} · ${t('terminal.groupStatus.' + progress.state)}` : undefined,
    recentUntil: progress || alert ? undefined : recentUntil,
  };
}

export function groupSections(groups, rows) {
  const byId = new Map(groups.map((group) => [group.id, []]));
  for (const row of rows) (byId.get(row.group) ?? byId.get('other'))?.push(row);
  return groups.map((group) => {
    const rows = byId.get(group.id);
    return { group, rows, alerts: rows.filter((row) => row.alert).length };
  });
}

export function groupMark(h, color) {
  return h('span', { class: 'dot terminal-group-mark', 'data-color': color, 'aria-hidden': 'true' });
}

export function groupActions({ h, t, groups, edit, open, input, directory, confirm, dialogLabels = false }) {
  const create = (terminal) => input(undefined, groupColors[0],
    (name) => edit({ kind: 'create', color: groupColors[0], name, terminal }));
  const custom = groups.filter((group) => group.kind === 'custom');
  const backLabel = t('common.back');
  const dialogSuffix = dialogLabels ? '…' : '';
  const move = (submenu, key, member, current) => submenu(t(key), (item) => [
    ...custom.filter(({ id }) => id !== current).map(({ id, name, color }) =>
      item(name, () => edit({ kind: 'assign', id, ...member }), { leading: groupMark(h, color) })),
    member.terminal === undefined ? null : item(t('terminal.groupCreate') + '…', () => create(member.terminal)),
  ], { backLabel });
  return {
    create, open,
    row: (row, group) => (item, submenu, separator) => [
      move(submenu, 'terminal.groupMove', { terminal: row.id }, group?.id),
      group?.kind === 'custom' ? separator() : null,
      group?.kind === 'custom' ? item(t('terminal.groupUnassign'),
        () => edit({ kind: 'unassign', terminal: row.id })) : null,
    ],
    section: (group) => (item, submenu, separator) => {
      if (group.kind === 'other') return [];
      const commands = [item(t('terminal.groupNewTerminal'), () => open(group.id))];
      if (group.kind === 'workspace' && custom.length) {
        commands.push(separator(), move(submenu, 'terminal.groupJoin', { workspace: group.id }));
      }
      if (group.kind === 'custom') {
        commands.push(separator(),
          item(t('terminal.groupRename') + dialogSuffix, () => input(group, group.color,
            (name) => edit({ kind: 'update', id: group.id, name }))),
          submenu(t('terminal.groupColor'), (choice) => groupColors.map((color) =>
            choice(t('terminal.groupColor.' + color), () => edit({ kind: 'update', id: group.id, color }),
              { leading: groupMark(h, color), checked: color === group.color })), { backLabel }),
          item(t('terminal.groupDirectory') + '…', () => directory(group,
            (directory) => edit({ kind: 'update', id: group.id, directory }))),
          separator(),
          item(t('terminal.groupDelete') + dialogSuffix, () => confirm(t('terminal.groupDeleteTitle', { name: group.name }),
            t('terminal.groupDelete'), () => edit({ kind: 'delete', id: group.id })), { danger: true }));
      }
      return commands;
    },
  };
}
