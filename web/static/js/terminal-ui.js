// Terminal notices and actions.
import { terminalProgress } from './terminal-groups.js';

export function terminalActions(device, t, ago, open, current, takeover, lastUsed, lastShown = {}) {
  const rows = (device?.terminals ?? []).map((row) => {
    const { id, name, left, attached, here, title, custom_name, last_output, bell, shell, closable, group, notice } = row;
    const take = attached && here && takeover;
    const key = take ? 'terminal.here' : attached ? 'terminal.attached'
      : here ? 'terminal.detachedHere' : 'terminal.detached';
    const status = t(key, take ? undefined : attached ? { name } : { name, ago: ago(left) });
    return {
      id, closable, group, heading: t('terminal.numbered', { id }), status, shell, title: custom_name ?? title,
      lastUsed: lastUsed !== undefined && id === lastUsed,
      lastOutput: last_output ? t('terminal.outputAgo', { ago: ago(last_output) }) : undefined,
      bell: bell ? t('terminal.bell') : undefined,
      notice: notice?.text,
      ...terminalProgress(row, t, lastShown[id]),
      label: t(take ? 'terminal.takeOver' : id === current ? 'terminal.current' : 'terminal.return'),
      disabled: !take && id === current,
      run: take ? () => open(id, true) : () => open(id),
    };
  });
  const last = rows.findIndex((row) => row.lastUsed);
  if (last > 0) rows.unshift(...rows.splice(last, 1));
  return { rows, newTerminal: { label: t('terminal.new'), run: () => open(null) } };
}

export function terminalTakenNotice(t, id) {
  return t('terminal.takenHere', { id });
}

export function terminalReturnNotice(t, row) {
  if (!row) return t('terminal.error.return');
  const { id, name, attached, here } = row;
  if (!attached) return t('terminal.returnDetached', { id });
  return here ? t('terminal.returnHere', { id }) : t('terminal.attached', { name });
}

export function terminalDisconnectActions(t, close, leave, canClose) {
  return [
    { label: t('common.cancel') },
    { label: t('terminal.closeAndDisconnect'), danger: true, disabled: !canClose, run: close },
    { label: t('tb.disconnect'), primary: true, run: leave },
  ];
}
