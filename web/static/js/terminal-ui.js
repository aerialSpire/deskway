// Terminal notices and actions.
import { terminalRowDetails } from './terminal-groups.js';

export function terminalActions(device, t, ago, open, current, takeover, lastUsed, lastShown = {}) {
  const rows = (device?.terminals ?? []).map((row) => {
    const { id, attached, here, closable, group } = row;
    const take = attached && here && takeover;
    return {
      ...terminalRowDetails(row, t, ago, { lastShown: lastShown[id], useHere: take }),
      id, closable, group, lastUsed: lastUsed !== undefined && id === lastUsed,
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
