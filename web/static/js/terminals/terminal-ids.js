// A terminal or a group anywhere in the account. The epoch is the host's run: its numbers start over with the next one.
export const terminalId = (computer, epoch, id) => JSON.stringify([computer, epoch, id]);

export function terminalIdentity(id) {
  if (typeof id !== 'string') return;
  let parts;
  try { parts = JSON.parse(id); } catch { return; }
  if (!Array.isArray(parts) || parts.length !== 3) return;
  const [computer, epoch, hostId] = parts;
  if (typeof computer !== 'string' || !computer || typeof epoch !== 'string') return;
  if (typeof hostId !== 'string' && !Number.isSafeInteger(hostId)) return;
  return { computer, epoch, id: hostId };
}

export function computerList(computer, { epoch, terminals, groups }) {
  const encode = (id) => terminalId(computer, epoch, id);
  return {
    terminals: terminals.map((row) => ({ ...row, computer, number: row.id, id: encode(row.id), group: encode(row.group),
      workspace_group: encode(row.workspace_group),
      here: row.attached && row.closable === true, program: row.status?.plugin })),
    groups: groups.map((group) => ({ ...group, computer, id: encode(group.id) })),
  };
}
