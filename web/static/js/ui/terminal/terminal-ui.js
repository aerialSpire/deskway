// Terminal notices and actions.
import { terminalRowDetails } from './terminal-groups.js';

export function terminalActions(terminals, { t, ago, open, current, takeover, lastShown = {} }) {
  const rows = terminals.map((row) => {
    const { id, number, attached, here, closable, group, program } = row;
    return {
      ...terminalRowDetails(row, t, ago, { lastShown: lastShown[id], useHere: attached && here && takeover }),
      id, number, closable, group, program,
      label: t(id === current ? 'terminal.current' : 'terminal.return'),
      disabled: id === current,
      run: () => open(id, { chosen: takeover }),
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
