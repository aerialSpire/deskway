// A view id follows the pane, even when the directory changes. Only descriptors in
// the saved tree survive a reload. Connections and DOM nodes never enter storage.
import { h, svg } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { dropdown } from '../../ui/menu.js';
import { terminalNumber, terminalTitle } from '../../ui/terminal/shell/card.js';
import { ICONS } from '../../ui/controls.js';
import { WorkspaceAccessCard } from '../../ui/terminal/workspace-access.js';
import { leaves, reduceLayout } from '../../ui/terminal/shell/layout.js';
import { TOOLS } from '../../models/place.js';
import { isDeviceTool } from '../../models/device-tools.js';
import { terminalIdentity } from '../../models/terminal-ids.js';
import { displayName } from '../../models/file-listing.js';
import { windowOpen } from '../app/windows.js';
import { desktopTool } from '../../tools/desktop/tool.js';
import { rememberDisplay } from '../../tools/desktop/displays.js';
import { filesTool } from '../../tools/files/tool.js';
import { deviceTool } from '../../tools/device/view.js';
import { toolIcon, toolName } from './tools.js';

function descriptor({ tool, computer = null, type, at }) {
  return { tool, computer, folder: tool === 'files' && !!computer && type === 'open', at };
}

// The saved descriptors of the shape this version reads.
const savedViews = (saved) => Object.entries(saved ?? {}).filter(([id, value]) =>
  id.startsWith('view:') && (TOOLS.includes(value?.tool) || (isDeviceTool(value?.tool) && value.computer))
  && (value.computer === null || typeof value.computer === 'string')
  && (value.scope == null || Array.isArray(value.scope))
  && (value.tool !== 'files' || value.at == null || Array.isArray(value.at)));

export function workspaceViews({ saved, source, files, filter, problem, dropFiles, go, workspace, visible }) {
  const entries = new Map(savedViews(saved));
  const mounted = new Map();
  const name = id => source.computers.find(d => d.id === id)?.name;
  let draft, opening;

  function describe(id) {
    const view = entries.get(id);
    if (!view) return;
    const { tool, computer, at } = view;
    const title = view.folder && at?.length ? displayName(at.at(-1)) : toolName(tool);
    const scope = view.scope ?? (filter.active() ? filter.selection : null);
    const host = computer ? name(computer) : scope?.length === 1 ? name(scope[0])
      : scope?.length ? scope.length + '/' + source.computers.length : undefined;
    return { id, computer, program: 'view:' + tool, view: title, host };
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
      if (item.scope || item.tool !== tool || item.computer !== computer || item.folder !== folder) continue;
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
    opening = { id, move };
    try { workspace().selectTerminal({ id }); }
    finally { opening = undefined; }
  }

  function create(id, actions) {
    const value = entries.get(id);
    if (!value) return;
    const { tool, computer } = value;
    const title = h('bdi', { class: 'pane-title' });
    const button = (icon, label, run) => h('button', { type: 'button', class: 'btn icon inline',
      'aria-label': t(label), title: t(label), onclick: run }, svg(icon));
    const pin = !computer && button(ICONS.filter, 'workspace.pinFilter', () => {
      if (value.scope) delete value.scope;
      else value.scope = filter.shown().map(item => item.id);
      label();
      controller.refresh();
      actions.changed();
    });
    const heading = h('div', { class: 'pane-label' }, toolIcon(tool), title, pin,
      actions.popout && button(ICONS.popout, 'terminal.popout', () => actions.popout(pane)),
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
    const scope = {
      shows: id => computer ? id === computer : value.scope ? value.scope.includes(id) : filter.shows(id),
      shown: () => source.computers.filter(item => scope.shows(item.id)),
    };
    const options = { source, area, filter: scope, problem, go(move) {
      if (move.type === 'all') {
        actions.close(pane);
        if (tool === 'desktop') go({ type: 'tool', tool });
        return;
      }
      // The other entry of the same device takes this pane's place.
      if (move.instead) workspace().replaceView(pane, resolve({ ...move, tool }));
      go({ tool, ...move });
    } };
    const initial = opening?.id === id ? opening.move : undefined;
    const controller = tool === 'desktop' ? desktopTool({ ...options, dropFiles })
      : tool === 'files' ? filesTool({ ...options, files, selection: initial?.selection, computerName: name, changed() {},
        onPath(path) {
          if (disposed || !path || JSON.stringify(value.at) === JSON.stringify(path)) return;
          value.at = path;
          label();
          actions.changed();
        } })
      : isDeviceTool(tool) ? deviceTool({ tool, computer, link: () => source.link(computer), area, problem,
        showDesktop: () => go({ type: 'open', tool: 'desktop', computer }) }) : undefined;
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
      if (pin) {
        pin.title = pin.ariaLabel = t(value.scope ? 'workspace.followFilter' : 'workspace.pinFilter');
        pin.setAttribute('aria-pressed', String(!!value.scope));
      }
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
    descriptor: id => entries.get(id),
    // A named layout's views join the ones shown; those its tabs no longer reach go with the next snapshot. One that
    // moved on since joins anew, as it was saved. Returns the layout with these views in it.
    adopt({ layout, views: saved }) {
      let text = JSON.stringify(layout);
      for (const [id, value] of savedViews(saved)) {
        const shown = entries.get(id);
        if (!shown) entries.set(id, structuredClone(value));
        else if (JSON.stringify(shown) !== JSON.stringify(value)) text = text.replaceAll(JSON.stringify(id), JSON.stringify(insert(structuredClone(value))));
      }
      return JSON.parse(text);
    },
    overview(tool, duplicate) {
      go({ type: 'all' });
      open({ type: 'tool', tool }, duplicate);
    },
    hide() { for (const pane of mounted.values()) pane.hide(); },
    drag(event, move) {
      if (event.button !== 0) return;
      if (draft) entries.delete(draft);
      const size = entries.size;
      const id = resolve(move);
      draft = entries.size > size ? id : undefined;
      workspace().dragResource(event, id);
    },
    snapshot(layout) {
      const ids = new Set(layout.tabs.flatMap(tab => leaves(tab.tree)));
      for (const id of entries.keys()) if (!ids.has(id) && id !== draft) entries.delete(id);
      if (ids.has(draft)) draft = undefined;
      return Object.fromEntries([...entries].filter(([id]) => ids.has(id)));
    },
    reconcile(layout, rows, ending) {
      const live = new Set(rows.map(row => row.id));
      for (const { tree } of layout.tabs) {
        const ids = leaves(tree);
        for (const id of ids) {
          const view = entries.get(id);
          if (view) {
            // Older layouts can contain a session list. Only host-specific vacancies survive.
            if (view.tool === 'terminal' && !view.computer) {
              layout = reduceLayout(layout, { type: 'replace-pane', id, replacement: null });
              continue;
            }
            if (view.tool === 'desktop' && view.computer && windowOpen(view.computer)) continue;
            if (!view.computer || !source.loaded || source.link(view.computer)) rows.push({ id });
            continue;
          }
          // Keep a split slot only for a terminal that exited on its own.
          if (ids.length === 1 || live.has(id) || ending.has(id)) continue;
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
