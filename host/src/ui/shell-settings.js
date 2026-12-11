import { byId as $ } from './js/dom.js';
import { t } from './js/i18n.js';
import { followAppearance } from './js/appearance.js';
import { shellChoiceRow, themeRow } from './js/ui/terminal/shell/settings-view.js';

export function nativeShellSettings({ source, send, mac }) {
  let frameTheme;
  const appearance = followAppearance({ onChange: syncFrameTheme });
  const theme = themeRow(appearance, (mode) => send({ cmd: 'appearance', mode }));
  const shell = shellChoiceRow({ id: 'shell', label: () => t('terminal.new_shell'), control: source.control });

  function syncFrameTheme(dark) {
    if (!mac() || dark === frameTheme) return;
    frameTheme = dark;
    send({ cmd: 'frame-theme', dark });
  }

  const setAppearance = (mode, saved = true) => {
    appearance.set(mode);
    theme.render();
    $('appearance-warning').hidden = saved;
  };
  window.setHostAppearance = setAppearance;

  return {
    rows: { appearance: [theme.el], shell: shell.el }, warning: shell.status,
    initializeAppearance(mode) {
      setAppearance(mode);
      syncFrameTheme(document.documentElement.dataset.theme === 'dark');
    },
    render(actionTitle) {
      $('window-close').title = actionTitle('close_window');
      shell.render();
      theme.render();
    },
    opened: () => shell.read(),
    sourceChanged(available, wasAvailable) {
      if (!available) shell.clear();
      else if (!wasAvailable) shell.read();
    },
    restore: () => send({ cmd: 'appearance', mode: 'system' }),
  };
}
