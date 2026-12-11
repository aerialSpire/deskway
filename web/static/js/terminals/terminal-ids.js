// A terminal anywhere in the account. The epoch is the host's run: its wire IDs start over with the next one.
export const terminalId = (computer, epoch, wire) => JSON.stringify([computer, epoch, wire]);
// A host keeps its group IDs from run to run, and with them what this browser remembers of a group.
export const groupId = (computer, id) => JSON.stringify([computer, id]);

export function terminalIdentity(id) {
  if (typeof id !== 'string') return;
  let parts;
  try { parts = JSON.parse(id); } catch { return; }
  if (!Array.isArray(parts) || typeof parts[0] !== 'string' || !parts[0]) return;
  const [computer, ...rest] = parts;
  if (rest.length === 1 && typeof rest[0] === 'string') return { computer, group: rest[0] };
  const [epoch, wire] = rest;
  if (rest.length === 2 && typeof epoch === 'string' && Number.isSafeInteger(wire)) return { computer, epoch, wire };
}

export function computerList(computer, { epoch, terminals, groups }) {
  const group = (id) => groupId(computer, id);
  return {
    terminals: terminals.map((row) => ({ ...row, computer, wire: row.id, id: terminalId(computer, epoch, row.id), group: group(row.group),
      workspace_group: group(row.workspace_group),
      here: row.attached && row.closable === true })),
    groups: groups.map((row) => ({ ...row, computer, id: group(row.id) })),
  };
}
