// A view id follows the pane, even when the directory changes. Only descriptors in
// the saved tree survive a reload. Connections and DOM nodes never enter storage.
import { h, svg } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { dropdown } from '../../ui/menu.js';
import { terminalNumber, terminalTitle } from '../../ui/terminal/shell/card.js';
import { ICONS } from '../../ui/controls.js';
import { WorkspaceAccessCard } from '../../ui/terminal/workspace-access.js';
import { leaves, reduceLayout } from '../../ui/terminal/shell/layout.js';
import { terminalIdentity } from '../../models/terminal-ids.js';
import { displayName } from '../../models/file-listing.js';
import { desktopTool } from '../../tools/desktop/tool.js';
import { rememberDisplay } from '../../tools/desktop/displays.js';
import { filesTool } from '../../tools/files/tool.js';
import { toolIcon, toolName } from './tools.js';

function descriptor({ tool, computer = null, type, at }) {
  return { tool, computer, folder: tool === 'files' && !!computer && type === 'open', at };
}

export function workspaceViews({ saved, source, files, problem, dropFiles, go, workspace, visible }) {
  const entries = new Map(Object.entries(saved ?? {}).filter(([id, value]) =>
    id.startsWith('view:') && ['desktop', 'files', 'terminal'].includes(value?.tool)
    && (value.computer === null || typeof value.computer === 'string')
    && (value.tool !== 'files' || value.at == null || Array.isArray(value.at))));
  const mounted = new Map();
  const name = id => source.computers.find(d => d.id === id)?.name;
  const filter = { shown: () => source.computers };
  let draft, docking;

  function describe(id) {
    const view = entries.get(id);
    if (!view) return;
    const { tool, computer, at } = view;
    const title = view.folder && at?.length ? displayName(at.at(-1)) : toolName(tool);
    return { id, computer, program: 'view:' + tool, view: title, host: name(computer) };
  }

  function insert(value) {
    const id = 'view:' + crypto.randomUUID();
    entries.set(id, value);
    return id;
  }

  function resolve(move, duplicate) {
    const value = descriptor(move);
    const { tool, computer, folder, at } = value;
    // A computer owns one remote desktop session. Switching displays reuses it.
    for (const [id, item] of entries) {
      if (item.tool !== tool || item.computer !== computer || item.folder !== folder) continue;
      if (tool === 'desktop' && computer) return id;
      if (!duplicate && JSON.stringify(at) === JSON.stringify(item.at)) return id;
    }
    return insert(value);
  }

  function open(move, duplicate = false) {
    const id = resolve(move, duplicate || !!move.selection);
    if (move.tool === 'desktop' && move.at != null) {
      rememberDisplay(move.computer, move.at);
      mounted.get(id)?.choose(move.at);
    }
    docking = move.selection;
    try { workspace().selectTerminal({ id }); }
    finally { docking = undefined; }
  }

  function create(id, actions) {
    const value = entries.get(id);
    if (!value) return;
    const { tool, computer } = value;
    const title = h('bdi', { class: 'pane-title' });
    const button = (icon, label, run) => h('button', { type: 'button', class: 'btn icon inline',
      'aria-label': t(label), title: t(label), onclick: run }, svg(icon));
    const heading = h('div', { class: 'pane-label' }, toolIcon(tool), title,
      button(ICONS.zoomPane, 'terminal.zoom_pane', () => actions.zoom(pane)),
      button(ICONS.closeThin, 'terminal.close_pane', () => actions.close(pane)));
    const area = h('div', { class: 'resource-body', 'data-tool-area': tool });
    const el = h('section', { class: 'pane resource-pane', 'data-pane-id': id }, heading, area);
    const pane = { id, el };
    heading.onpointerdown = event => actions.drag(event, pane);
    heading.ondblclick = event => { if (!event.target.closest('button')) actions.zoom(pane); };
    el.addEventListener('pointerdown', () => actions.select(pane), true);
    el.addEventListener('focusin', () => actions.select(pane));
    let active = false, release, disposed = false;
    const options = { source, area, filter, problem, go(move) {
      if (move.type === 'all') { actions.close(pane); return; }
      go({ tool, ...move });
    } };
    const controller = tool === 'desktop' ? desktopTool({ ...options, dropFiles })
      : tool === 'files' ? filesTool({ ...options, files, selection: docking, computerName: name, changed() {},
        onPath(path) {
          if (disposed || !path || JSON.stringify(value.at) === JSON.stringify(path)) return;
          value.at = path;
          label();
          actions.changed();
        } }) : undefined;
    let chooser;
    if (!controller) {
      const choose = h('button', { class: 'btn', type: 'button' }, t('terminal.chooseAnother'));
      chooser = dropdown(id, choose, item => source.rows.filter(row => row.computer === computer && !row.away)
        .map(row => item(terminalTitle(row) + ' ' + terminalNumber(row), () => workspace().replaceTerminal(pane, computer, row),
          { key: row.id })), { keyboard: true, className: 'menu-scroll' });
      area.append(h('div', { class: 'resource-vacancy' }, h('p', {}, t('terminal.ended')),
        h('button', { type: 'button', class: 'btn primary', onclick: () => workspace().replaceTerminal(pane, computer) },
          t('terminal.window_new')), chooser.el));
    }
    const access = computer && tool === 'files' && new WorkspaceAccessCard({ id, unlock: password => source.link(computer).unlock(password) });
    if (access) area.append(access.el);
    function label() {
      const row = describe(id);
      title.textContent = [row.view, row.host].filter(Boolean).join(' · ');
    }
    function hide() {
      if (!active) return;
      active = false;
      chooser?.close();
      controller?.hide();
      release?.();
      release = undefined;
    }
    pane.resource = {
      hide,
      choose: screen => controller.choose(screen),
      update(shown) {
        label();
        if (!shown || !visible() || (computer && !source.link(computer))) { hide(); return; }
        if (access) {
          const { status } = source.link(computer);
          access.show(status.state === 'locked' ? status : null, status.state === 'locked');
        }
        chooser?.refresh();
        if (active) { controller?.refresh(); return; }
        active = true;
        if (computer) release = source.use(computer);
        controller?.show(computer, value.at, { type: value.folder ? 'open' : 'computer', tool });
      },
      destroy() {
        disposed = true;
        hide();
        controller?.destroy();
        if (access) access.destroy();
        mounted.delete(id);
      },
    };
    mounted.set(id, pane.resource);
    return pane;
  }

  return {
    open, describe, create,
    hide() { for (const pane of mounted.values()) pane.hide(); },
    drag(event, move) {
      if (event.button !== 0) return;
      if (draft) entries.delete(draft);
      const id = resolve(move);
      draft = mounted.has(id) ? undefined : id;
      workspace().dragResource(event, id);
    },
    snapshot(layout) {
      const ids = new Set(layout.tabs.flatMap(tab => leaves(tab.tree)));
      for (const id of entries.keys()) if (!ids.has(id) && id !== draft) entries.delete(id);
      if (ids.has(draft)) draft = undefined;
      return Object.fromEntries([...entries].filter(([id]) => ids.has(id)));
    },
    reconcile(layout, rows) {
      const live = new Set(rows.map(row => row.id));
      for (const { tree } of layout.tabs) {
        const ids = leaves(tree);
        for (const id of ids) {
          const view = entries.get(id);
          if (view) {
            if (!view.computer || !source.loaded || source.link(view.computer)) rows.push({ id });
            continue;
          }
          // Offline terminals remain in source.rows. Only a confirmed exit leaves a vacancy.
          if (ids.length === 1 || live.has(id)) continue;
          const computer = terminalIdentity(id)?.computer;
          if (!computer || !source.link(computer)) continue;
          const replacement = insert({ tool: 'terminal', computer });
          rows.push({ id: replacement });
          layout = reduceLayout(layout, { type: 'replace-pane', id, replacement });
        }
      }
      return layout;
    },
  };
}
