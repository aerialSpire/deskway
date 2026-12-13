export function applyTerminalList(previous, frames) {
  const { epoch, rev } = frames[0];
  const sameRun = previous?.epoch === epoch;
  const rows = new Map((sameRun ? previous.terminals : []).map((row) => [row.id, row]));
  let order;
  let groups;
  for (const frame of frames) {
    for (const id of frame.removed ?? []) rows.delete(id);
    for (const row of frame.terminals) rows.set(row.id, row);
    if (frame.order) (order ??= []).push(...frame.order);
    if (frame.groups) (groups ??= []).push(...frame.groups);
  }
  if (order?.some((id) => !rows.has(id))) return;
  return { epoch, rev, terminals: order ? order.map((id) => rows.get(id)) : [...rows.values()],
    groups: groups ?? (sameRun ? previous.groups : []) };
}
