export function appearanceOptions(t) {
  return [['system', t('terminal.theme_system')], ['light', t('terminal.theme_light')], ['dark', t('terminal.theme_dark')]];
}

export function hostAppearance(onChange) {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  let mode = 'system';
  function apply() {
    const dark = mode === 'system' ? system.matches : mode === 'dark';
    const theme = dark ? 'dark' : 'light';
    if (root.dataset.hostTheme === theme) return;
    root.dataset.hostTheme = theme;
    onChange?.(dark);
  }
  system.addEventListener('change', () => { if (mode === 'system') apply(); });
  apply();
  return (choice) => {
    mode = choice;
    apply();
  };
}
