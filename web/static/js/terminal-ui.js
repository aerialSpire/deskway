// Terminal notices and actions.
export function terminalActions(device, t, ago, open, current, takeover, now = Date.now() / 1000) {
  const rows = (device?.terminals ?? []).map(({ id, name, left, attached, here, title, custom_name, last_output, bell, shell, closable }) => {
    const take = attached && here && takeover;
    const key = take ? 'terminal.here' : attached ? 'terminal.attached'
      : here ? 'terminal.detachedHere' : 'terminal.detached';
    const status = t(key, take ? undefined : attached ? { name } : { name, ago: ago(left) });
    const recentUntil = last_output && last_output + 60 > now ? last_output + 60 : undefined;
    return {
      id, closable, heading: t('terminal.numbered', { id }), status, shell, title: custom_name ?? title,
      lastOutput: last_output ? t('terminal.outputAgo', { ago: ago(last_output) }) : undefined,
      bell: bell ? t('terminal.bell') : undefined,
      tone: bell ? 'warn' : recentUntil ? 'ok' : '',
      recentUntil: bell ? undefined : recentUntil,
      label: t(take ? 'terminal.takeOver' : id === current ? 'terminal.current' : 'terminal.return'),
      disabled: !take && id === current,
      run: take ? () => open(id, true) : () => open(id),
    };
  });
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
