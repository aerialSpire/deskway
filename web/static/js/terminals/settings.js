import { browserAppearance } from '../appearance.js';
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { CAPS } from '../proto.js';
import { pickerRow, shellChoiceRow, themeRow } from '../ui/terminal/shell/settings-view.js';
import { keyedViews, syncChildren } from '../ui/dom-update.js';

export function terminalSettings({ source, layout, selectLayout }) {
  const appearance = browserAppearance();
  const theme = themeRow(appearance, (mode) => { appearance.set(mode); theme.render(); });
  const arrangement = pickerRow('layout-label', () => t('terminal.layout.label'), selectLayout);
  function layoutChanged() {
    arrangement.label();
    arrangement.choose(['landscape', 'portrait'].map((id) => [id, t('terminal.layout.' + id)]), layout());
  }
  const computers = h('div', { class: 'shell-choices' });
  const warnings = h('div');
  let nextId = 0;
  const views = keyedViews(() => {
    const view = {};
    view.row = shellChoiceRow({ id: 'shell-choice-' + ++nextId,
      label: () => t('terminal.computerShell', { name: view.name }),
      control: (request) => source.control({ ...request, computer: view.id }),
    });
    return view;
  });

  function update(force = false) {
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
      if (document.getElementById('settings').open && channel.caps.has(CAPS.SHELLS)) view.row.read(force);
    }
  }
  return { rows: [theme.el, arrangement.el, computers], warnings, layoutChanged, render: () => update(), sourceChanged: () => update(),
    opened: () => update(true), restore: () => appearance.set('system') };
}
