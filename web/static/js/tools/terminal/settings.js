import { browserAppearance } from '../../core/appearance.js';
import { h } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { CAPS } from '../../core/proto.js';
import { pickerRow, shellChoiceRow, themeRow } from '../../ui/terminal/shell/settings-view.js';
import { keyedViews, syncChildren } from '../../ui/dom-update.js';
import { settingsRows } from '../../frames/workspace/settings-rows.js';

// The browser's rows of the one settings page: General (language, appearance, layout), Desktop, and each computer's
// shell for new terminals. `relanguage(code)`: a language was chosen.
export function terminalSettings({ source, layout, selectLayout, relanguage }) {
  const own = settingsRows({ relanguage });
  const appearance = browserAppearance();
  const theme = themeRow(appearance, (mode) => { appearance.set(mode); theme.render(); });
  const arrangement = pickerRow('layout-label', () => t('terminal.layout.label'), selectLayout);
  function layoutChanged() {
    arrangement.label();
    arrangement.choose(['landscape', 'portrait'].map((id) => [id, t('terminal.layout.' + id)]), layout());
  }
  const computers = h('div', { class: 'list-rows' });
  const warnings = h('div');
  let nextId = 0;
  const views = keyedViews(() => {
    const view = {};
    view.row = shellChoiceRow({ id: 'shell-choice-' + ++nextId,
      label: () => view.name,
      control: (request) => source.control({ ...request, computer: view.id }),
    });
    return view;
  });

  function update(force = false) {
    own.render();
    theme.render();
    layoutChanged();
    const reachable = source.computers.map(({ id, name }) => ({ id, name, channel: source.link(id)?.channel }))
      .filter(({ channel }) => channel?.allowed);
    const shown = views(reachable.map(({ channel }) => channel));
    syncChildren(computers, Array.from(shown.values(), ({ row }) => row.el));
    syncChildren(warnings, Array.from(shown.values(), ({ row }) => row.status));
    for (const { id, name, channel } of reachable) {
      const view = shown.get(channel);
      Object.assign(view, { id, name });
      view.row.render();
      if (!document.getElementById('settings').hidden && channel.caps.has(CAPS.SHELLS)) view.row.read(force);
    }
  }
  return { rows: { appearance: [], shell: computers, sections: [{ title: 'settings.general', rows: [...own.general, theme.el, arrangement.el] },
    { title: 'settings.notifications', rows: own.notify }, { title: 'settings.desktop', rows: own.desktop }] }, warnings, layoutChanged, render: () => update(), sourceChanged: () => update(),
    opened: () => update(true) };
}
