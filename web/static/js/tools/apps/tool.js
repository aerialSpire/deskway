// A device's apps: found by name, opened, quit and, on a phone or tablet, uninstalled after a question. A computer's
// running programs come first: it quits those (models/device-apps.js).
import { h } from '../../core/dom.js';
import { bindTexts, t } from '../../core/i18n.js';
import { appSections, matchesApp } from '../../models/device-apps.js';
import { emptyState, entryOpen, ICONS, listRow } from '../../ui/controls.js';
import { keyedViews, syncChildren } from '../../ui/dom-update.js';
import { dialog } from '../../ui/page-dialogs.js';
import { searchField } from '../../ui/search-field.js';
import { toast } from '../../ui/toast.js';
import { toolButton } from '../../ui/tool-button.js';
import { busy } from '../../ui/waiting.js';

export function appsContent({ device, can, ask, act, reload }) {
  let data = { apps: [], windows: [] };
  const search = searchField();
  search.field.oninput = () => draw();
  const refresh = toolButton({ icon: ICONS.refresh, label: 'files.refresh', onclick: () => busy(refresh, reload) });
  const sections = { running: section('inspect.running'), installed: section('inspect.installed') };
  const none = emptyState('');
  const el = h('div', { class: 'device-tool-content' }, h('div', { class: 'device-tool-bar' }, search.el, refresh),
    h('div', { class: 'device-tool-scroll' }, sections.running.el, sections.installed.el, none));

  function section(name) {
    const list = h('div', { class: 'list' });
    return { list, el: h('section', { hidden: true }, h('h3', { class: 'device-tool-heading', 'data-i18n': name }, t(name)), list), rows: keyedViews(() => ({})) };
  }

  function appRow({ name, detail, open, quit, uninstall }) {
    const buttons = [
      quit && toolButton({ icon: ICONS.close, label: 'inspect.quit', onclick: ({ currentTarget }) => busy(currentTarget, async () => {
        const done = await act(quit);
        if (done?.still_running?.length) toast(t('inspect.stillRunning', { name }));
        if (done !== undefined) await reload();
      }) }),
      uninstall && toolButton({ icon: ICONS.remove, label: 'inspect.uninstall', onclick: () => dialog(t('inspect.uninstallTitle', { name }), t('inspect.uninstallText'), [
        { label: t('common.cancel') },
        { label: t('inspect.uninstall'), primary: true, danger: true, run: async () => { if (await act(uninstall) !== undefined) await reload(); } },
      ]) }),
    ].filter(Boolean);
    return listRow({ dense: true, name: open ? entryOpen(name, () => void act(open)) : name, sub: detail, end: buttons.length ? buttons : null,
      attrs: { 'data-app': name } });
  }

  // A row is made again only when what it says or offers changed.
  function drawSection({ el: box, list, rows }, items) {
    const views = rows(items.map(({ key }) => key));
    syncChildren(list, items.map((item) => {
      const view = views.get(item.key), says = JSON.stringify(item);
      if (view.says !== says) Object.assign(view, { says, el: appRow(item) });
      return view.el;
    }));
    box.hidden = !items.length;
  }

  function draw() {
    const { running, installed } = appSections(device(), data);
    const found = (rows) => rows.filter((row) => matchesApp(row, search.field.value));
    drawSection(sections.running, found(running));
    drawSection(sections.installed, found(installed));
    none.hidden = !sections.running.el.hidden || !sections.installed.el.hidden;
    none.lastElementChild.textContent = t(search.field.value.trim() ? 'workspace.nothingFound' : 'inspect.noApps');
  }

  bindTexts(search.field, () => { search.field.placeholder = search.field.ariaLabel = t('inspect.searchApps'); });
  return {
    el,
    async fetch() {
      const [apps, windows] = await Promise.all([ask({ op: 'app_list' }), can('windows') ? ask({ op: 'windows' }) : []]);
      return { apps, windows };
    },
    draw(answer) { data = answer; draw(); },
    relabel: draw,
  };
}
