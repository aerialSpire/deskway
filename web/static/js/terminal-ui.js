// Terminal notices and actions.
export function terminalActions(device, t, ago, open, current, takeover) {
  const rows = (device?.terminals ?? []).map(({ id, name, left, attached, here, title, last_output, bell, shell }) => {
    const presentation = {
      ...(title && { title }),
      ...(last_output && { lastOutput: t('terminal.outputAgo', { ago: ago(last_output) }) }),
      ...(bell && { bell: t('terminal.bell') }),
    };
    const take = attached && here && takeover;
    const key = take ? 'terminal.here' : attached ? 'terminal.attached' : here ? 'terminal.detachedHere' : 'terminal.detached';
    const args = take ? { id } : attached ? { id, name }
      : here ? { id, ago: ago(left) } : { id, name, ago: ago(left) };
    const text = t(key, args);
    if (shell) {
      const mark = '\u0001';
      const split = t(key, { ...args, id: id + mark }).split(mark);
      if (split.length === 2) Object.assign(presentation, { shell, split });
    }
    if (take) {
      return { ...presentation, text, label: t('terminal.takeOver'), run: () => open(id, true) };
    }
    return {
      ...presentation,
      text,
      label: t(id === current ? 'terminal.current' : 'terminal.return'),
      disabled: id === current,
      run: () => open(id),
    };
  });
  return { rows, newTerminal: { label: t('terminal.new'), run: () => open(null) } };
}

export function terminalTakenNotice(t, id) {
  return t('terminal.takenHere', { id });
}

export function terminalDisconnectActions(t, cancel, close, leave, canClose) {
  return [
    { label: t('common.cancel'), run: cancel },
    { label: t('terminal.closeAndDisconnect'), danger: true, disabled: !canClose, run: close },
    { label: t('tb.disconnect'), primary: true, run: leave },
  ];
}
