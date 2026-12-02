// Terminal notices and actions.
export function terminalActions(device, t, ago, open, current, takeover) {
  const rows = (device?.terminals ?? []).map(({ id, name, left, attached, here, title, last_output, bell }) => {
    const presentation = {
      ...(title && { title }),
      ...(last_output && { lastOutput: t('terminal.outputAgo', { ago: ago(last_output) }) }),
      ...(bell && { bell: t('terminal.bell') }),
    };
    if (attached && here && takeover) {
      return { ...presentation, text: t('terminal.here', { id }), label: t('terminal.takeOver'), run: () => open(id, true) };
    }
    const text = attached ? t('terminal.attached', { id, name })
      : here ? t('terminal.detachedHere', { id, ago: ago(left) })
        : t('terminal.detached', { id, name, ago: ago(left) });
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
