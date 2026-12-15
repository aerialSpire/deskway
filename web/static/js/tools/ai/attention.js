import { terminalStatusSections } from '../../ui/terminal/terminal-groups.js';

export function needsAttention(row) {
  return !row.away && (row.status?.state === 'waiting' || (row.status?.state === 'done' && !!row.status.unread));
}

// Same order as the status view, across all reachable computers regardless of local filters.
export function toHandle(rows) {
  return terminalStatusSections(rows.filter(needsAttention)).flatMap(section => section.rows);
}
