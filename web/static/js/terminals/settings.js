import { appearanceOptions, browserAppearance } from '../appearance.js';
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { CAPS } from '../proto.js';
import { shellSelection } from '../shell/settings.js';
import { settingsPicker } from '../shell/settings-view.js';
import { keyedViews, syncChildren } from '../dom-update.js';

export function terminalSettings(source) {
  const theme = h('div', { class: 'setting-row dense' },
    h('span', { class: 'tip-text', id: 'terminal-theme-label' }, t('appearance.label')));
  const computers = h('div', { class: 'shell-choices' });
  const rows = document.createDocumentFragment();
  rows.append(theme, computers);
  const appearance = browserAppearance();
  let chooseTheme;
  let nextId = 0;
  const views = keyedViews(() => {
    const label = h('span', { class: 'tip-text', id: 'shell-choice-' + ++nextId });
    return { label, el: h('div', { class: 'setting-row dense' }, label) };
  });

  async function read(id, view) {
    const channel = source.link(id)?.channel;
    if (!channel?.allowed || !channel.caps.has(CAPS.SHELLS) || view.reading) return;
    view.reading = channel;
    const snapshot = await source.control({ kind: 'shells', computer: id });
    if (view.reading === channel) {
      view.reading = null;
      if (source.link(id)?.channel === channel) view.snapshot = snapshot;
      update();
    }
  }

  function update(force = false) {
    chooseTheme ??= settingsPicker('terminal-theme-label', (mode) => { appearance.set(mode); update(); });
    chooseTheme(appearanceOptions(t), appearance.mode);
    const devices = source.computers.filter(({ id }) => source.link(id)?.channel?.allowed);
    const shown = views(devices.map(({ id }) => id));
    syncChildren(computers, Array.from(shown.values(), ({ el }) => el));
    for (const { id, name } of devices) {
      const view = shown.get(id);
      view.label.textContent = t('terminal.computerShell', { name });
      view.choose ??= settingsPicker(view.label.id, async (shell) => {
        view.pending = true;
        update();
        await source.control({ kind: 'set-shell', computer: id, shell });
        view.pending = false;
        void read(id, view);
      });
      const channel = source.link(id)?.channel;
      if (view.channel !== channel) {
        view.channel = channel;
        view.snapshot = view.reading = undefined;
      }
      const { choices, current, disabled } = shellSelection(view.snapshot, view.pending);
      view.choose(choices.map(({ id, name }) => [id, name]), current, disabled || !channel?.allowed);
      if (document.getElementById('settings').open && (force || view.snapshot === undefined)) void read(id, view);
    }
  }
  return { rows, render: () => update(), sourceChanged: () => update(), opened: () => update(true), restore() {
    appearance.set('system');
  } };
}
