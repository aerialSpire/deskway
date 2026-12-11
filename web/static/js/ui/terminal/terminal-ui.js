// Terminal notices and actions.
import { terminalRowDetails } from './terminal-groups.js';

export function terminalActions(terminals, { t, ago, open, current, takeover, lastShown = {} }) {
  const rows = terminals.map((row) => {
    const { id, number, attached, here, closable, group, program } = row;
    const take = attached && here && takeover;
    return {
      ...terminalRowDetails(row, t, ago, { lastShown: lastShown[id], useHere: take }),
      id, number, closable, group, program,
      label: t(take ? 'terminal.takeOver' : id === current ? 'terminal.current' : 'terminal.return'),
      disabled: !take && id === current,
      run: take ? () => open(id, { take: true, number }) : () => open(id),
    };
  });
  return { rows, newTerminal: { label: t('terminal.new'), run: () => open(null) } };
}

export function terminalTakenNotice(t, number) {
  return t('terminal.takenHere', { id: number });
}

export function terminalReturnNotice(t, row) {
  if (!row) return t('terminal.error.return');
  const { number, name, attached, here } = row;
  if (!attached) return t('terminal.returnDetached', { id: number });
  return here ? t('terminal.returnHere', { id: number }) : t('terminal.attached', { name });
}

export function terminalDisconnectActions(t, close, leave, canClose) {
  return [
    { label: t('common.cancel') },
    { label: t('terminal.closeAndDisconnect'), danger: true, disabled: !canClose, run: close },
    { label: t('tb.disconnect'), primary: true, run: leave },
  ];
}
