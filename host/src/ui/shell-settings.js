import { byId as $ } from './js/dom.js';
import { t } from './js/i18n.js';
import { appearanceOptions, hostAppearance } from './appearance.js';
import { shellSelection } from './js/shell/settings.js';
import { settingsPicker } from './js/shell/settings-view.js';

export function nativeShellSettings({ source, send, mac }) {
  let snapshot, pending, warning, frameTheme, appearance = 'system';
  const applyAppearance = hostAppearance(syncFrameTheme);
  const themePicker = settingsPicker('theme-label', (mode) => send({ cmd: 'appearance', mode }));
  const shellPicker = settingsPicker('shell-label', (id) => {
    if (pending || id === snapshot?.current?.id) return;
    warning = undefined;
    query({ kind: 'set-shell', shell: id });
  });

  function syncFrameTheme(dark) {
    if (!mac() || dark === frameTheme) return;
    frameTheme = dark;
    send({ cmd: 'frame-theme', dark });
  }

  function renderShellSelection() {
    const { choices, current, disabled } = shellSelection(snapshot, !!pending);
    shellPicker(choices.map(({ id, name }) => [id, name]), current, disabled);
    $('shell-warning').hidden = !warning;
    $('shell-warning').textContent = warning ? t(warning) : '';
  }

  async function query(request = { kind: 'shells' }) {
    pending = source.control(request);
    renderShellSelection();
    const result = await pending;
    pending = undefined;
    if (request.kind === 'shells') {
      snapshot = result;
      warning = snapshot?.current ? undefined : 'terminal.shell_load_failed';
    } else {
      warning = result ? undefined : 'terminal.shell_set_failed';
      if (result) return query();
    }
    renderShellSelection();
  }

  const renderTheme = () => themePicker(appearanceOptions(t), appearance);
  const setAppearance = (mode, saved = true) => {
    appearance = mode;
    applyAppearance(mode);
    renderTheme();
    $('appearance-warning').hidden = saved;
  };
  window.setHostAppearance = setAppearance;

  return {
    initializeAppearance(mode) {
      setAppearance(mode);
      syncFrameTheme(document.documentElement.dataset.hostTheme === 'dark');
    },
    render(actionTitle) {
      $('window-close').title = actionTitle('close_window');
      renderShellSelection();
      renderTheme();
    },
    opened() {
      warning = undefined;
      if (!pending) query();
      else renderShellSelection();
    },
    sourceChanged(available, wasAvailable) {
      if (!available) snapshot = undefined;
      else if (!wasAvailable && !pending) query();
    },
    restore: () => send({ cmd: 'appearance', mode: 'system' }),
  };
}
