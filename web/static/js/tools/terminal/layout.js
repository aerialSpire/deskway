import { emptyLayout, reduceLayout } from '../../ui/terminal/shell/layout.js';
import { terminalIdentity } from '../../models/terminal-ids.js';

// The terminal used last among those nobody else holds.
function latestTerminal(rows) {
  const recent = (row) => Math.max(row.left ?? 0, row.last_output ?? 0, row.since ?? 0);
  return rows.filter(({ attached, away }) => !attached && !away)
    .reduce((best, row) => !best || recent(row) > recent(best) ? row : best, null);
}

export function firstLayout(rows) {
  const row = latestTerminal(rows);
  return row ? reduceLayout(emptyLayout(), { type: 'open', id: row.id }) : emptyLayout();
}

// Terminals can connect on demand and prompt in the pane. Group edits need a ready channel.
export function terminalTargets({ computer, group, scope, computers, creatingGroup }) {
  const named = group == null ? computer : terminalIdentity(group)?.computer;
  const target = group == null ? computer ?? scope : named;
  return computers.filter(({ id, status }) => (creatingGroup ? status.state === 'ready' : !['offline', 'blocked'].includes(status.state)) &&
    ((group == null && target == null) || target === id));
}

// Selection directs actions. Only the explicit computer filter limits the sidebar.
export function sidebarScope(computers, rows, groups) {
  return computers.map((host) => ({
    host, rows: rows.filter(row => row.computer === host.id), groups: groups.filter(group => group.computer === host.id),
  }));
}
