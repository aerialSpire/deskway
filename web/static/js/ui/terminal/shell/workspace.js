// source is one computer: rows (opaque id and display number), groups, epoch, locked. Its owner calls `refresh` when it changes.
// open({ id, group, shown, size }) returns a terminal. size prepares the renderer and returns rows/cols.
// On connect, size({ current }) waits for fonts and mounts only while the connection is current.
// A terminal sends bytes, resizes, follows a person's choice, terminates, renames, reports seen,
// retries or closes. Its on() handlers receive bound, attached, output(bytes, done), typing, taken,
// ended, disconnected, failed(why) and sendUnavailable. control(request) returns a promise.
// env restores and saves state, supplies fonts, clipboard and link actions (programCopy: what a program in a pane
// copies itself), confirmation text,
// window chrome hooks, and the appearance and other environment-specific settings rows.
// Where several computers are shown, env also says: releaseOnClose (closing leaves the terminal running), adoptTerminals
// (false: terminals the layout does not name stay out of it), initialLayout(rows), chooseComputer(request) for a new terminal,
// sidebar (the list in parts, one per computer), tabTitle and tabNumber, terminalItems and selectionItems for menus,
// computerTag and labelComputer for headings, and updatePane (true: the pane takes no input), paneMounted, paneRemoved.
import { byId as $, h } from '../../../core/dom.js';
import { t } from '../../../core/i18n.js';
import { TerminalSearch } from '../terminal-search.js';
import { DEFAULT_TEXT_SIZE, textSize } from '../terminal-text-size.js';
import { recordShownOutput } from '../terminal-groups.js';
import { closeDropdown, menuSeparator } from '../../menu.js';
import { pasteLines, pasteRuns } from '../terminal-paste.js';
import { modalQuestion } from '../../native-confirmation.js';
import { busy, terminalCards } from './card.js';
import { terminalDrag } from './drag.js';
import { emptyLayout, isSplit, leaves, paneTab, reduceLayout } from './layout.js';
import { paneLayout } from './pane-layout.js';
import { searchLabels, terminalPanes } from './pane.js';
import { actions as allActions, chordLabel, defaults, preferences, savedPreferences, shortcutFor, shortcutGroups } from './settings.js';
import { actionName, shellSettings, shortcutLabels } from './settings-view.js';
import { terminalSidebar } from './sidebar.js';
import { playOnce, terminalTabs } from './tabs.js';
import { paneTitle } from './title.js';
import { paneZoom } from './zoom.js';
import { typingQuestion } from './view.js';

export function shellWorkspace({ source, env }) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const root = env.root ?? document.body;
  const { views } = env;
  const panes = new Map();
  const ending = new Set(), closing = new Set(), created = new Set(), dismissed = new Set();
  const confirm = $('confirm');
  let pending, epoch, available, first = true;
  let layout = emptyLayout(), shownOutputDirty = false, provisional = 0;
  let lastShown = Object.create(null);
  let restored, restoredLayout, prefs;
  const nextProvisionalId = () => 'pane:' + ++provisional;
  const status = (id) => source.rows?.find((row) => row.id === id);
  const selected = () => layout.tabs.find(({ id }) => id === (drag.current?.tab ?? layout.selected));
  const focused = () => panes.get(selected()?.focus);
  const describe = (id, shell) => status(id) ?? views?.describe(id) ?? { id, number: panes.get(id)?.number, shell: panes.get(id)?.shell ?? shell };
  const describeTitle = (row) => row?.view ? { text: row.view } : paneTitle(row, prefs.titleMode, env.home, env.windows);
  const search = new TerminalSearch(searchLabels(), () => focused()?.term?.focus());
  const hitRegions = () => env.chrome.hitRegions();
  const { actionTitle, actionItem } = shortcutLabels(() => prefs, () => env.mac, env.shortcutWorks);
  const supportsShortcut = (action) => action !== 'find_terminal' || !!env.findTerminal;
  const cards = terminalCards({ groups: () => source.groups, lastShown: (id) => lastShown[id], describeTitle,
    statusView: () => prefs.groupSidebarMode === 'status' });
  const dragCard = cards.dragCard(root);
  const ask = modalQuestion({ surface: confirm, title: $('question'), detail: $('detail'), preview: $('confirm-preview'),
    cancel: $('confirm-cancel'), action: $('confirm-action'), beforeOpen: () => preview.dismiss(), onChange: hitRegions });
  // The actions a search lists beside the terminals it finds (a command palette): those whose name contains the words,
  // with their keys. Portrait shows one terminal at a time, so no tab, pane or split actions there.
  const groupOf = new Map(shortcutGroups.flatMap(([group, entries]) => entries.map(([action]) => [action, group])));
  // Choosing a terminal by number or finding one is the search itself; closing the window is not an action to look up.
  const unlisted = new Set(['find_terminal', 'terminal_last', 'close_window', ...Array.from({ length: 8 }, (_, i) => `terminal_${i + 1}`)]);
  const panesOnly = (action) => ['terminal.shortcut_group.tabs', 'terminal.shortcut_group.panes'].includes(groupOf.get(action))
    && action !== 'next_waiting' || action === 'toggle_groups';
  function paletteActions(query, { portrait = false } = {}) {
    const words = query.trim().toLocaleLowerCase();
    if (!words || !prefs) return [];
    return allActions.filter((action) => supportsShortcut(action) && !unlisted.has(action) && !(portrait && panesOnly(action))
      && (!shortcutApplies[action] || shortcutApplies[action](focused())))
      .map((action) => ({ action, name: actionName(action), hint: chordLabel(prefs.bindings[action], env.mac) || '' }))
      .filter(({ name }) => name.toLocaleLowerCase().includes(words));
  }
  const runAction = (action) => shortcutActions[action](focused());

  // A paste of several lines that would each run is asked about first, showing the lines (terminal-paste.js).
  function confirmPaste(term, text, paste) {
    if (!pasteRuns(term, text)) return paste(text);
    const lines = pasteLines(text);
    const shown = lines.slice(0, 6).join('\n') + (lines.length > 6 ? '\n…' : '');
    ask(t('terminal.pasteLines', { n: lines.length }), t('terminal.pasteLinesDetail'), t('terminal.paste'), () => paste(text), { shown });
  }
  const sidebar = terminalSidebar({
    source, root, workspace: root.querySelector('.terminal-workspace'), signal, scope: env.sidebar, extraItems: env.terminalItems, hitRegions, ask, save, preferences: () => prefs,
    onViewChange: () => settings.renderSidebar(), focusedId: () => focused()?.id, cards, dragCard,
    open, select: selectGroupTerminal,
    drag: (event, id) => drag.startSidebar(event, id),
  });
  const tabs = terminalTabs({
    signal, root, displayTitle: env.tabTitle, tabDescription: env.tabDescription, numberOf: env.tabNumber, selectBeforeClose: !env.releaseOnClose, layout: () => layout, focusedId: () => focused()?.id, describe, cards, canCloseTab, actionTitle, select, closeTab,
    rename: env.renameTab && renameTab,
    context: env.releaseOnClose ? tabContext : null,
    selectGroupTerminal, hidden: (tab) => zoom.hidden(tab), canDrag: () => !drag.current, hitRegions, dropTab,
  });
  const preview = tabs.preview;
  const area = $('pane-area');
  const zoom = paneZoom(area, {
    paneElement: (id) => panes.get(id)?.el,
    preview(trigger) { closeDropdown(); preview.toggleHiddenPanes(trigger, selected()?.id); },
    restore: () => togglePaneZoom(), reposition: preview.reposition,
  });
  const empty = env.initialLayout && h('button', { class: 'btn primary shell-empty', type: 'button',
    onclick: () => open(), 'data-i18n': 'terminal.window_new' }, t('terminal.window_new'));
  const deck = paneLayout({ pane: (id) => panes.get(id), change, zoom, empty });
  const drag = terminalDrag({
    paneArea: area, sidebar, dragCard, layout: () => layout, describe, search, dismissPreview: preview.dismiss,
    movePane, openExisting: (id) => { layout = reduceLayout(layout, { type: 'open', id }); }, newTabTarget: env.chrome.newTabTarget,
    focusTerminal: () => focused()?.term?.focus(), render, hitRegions, canStart: () => !tabs.drag.current,
  });
  const settings = shellSettings({
    env, prefs: () => prefs, sidebar, preview, hitRegions, applyPreferences, save, supportsShortcut,
    restore: () => { prefs.bindings = defaults(env.mac).bindings; }, setTitleMode, setSize, actionTitle,
    updateCloseTab: tabs.updateCloseTab, shippedFont: () => focused()?.shippedFont,
  });
  const paneView = terminalPanes({
    source, env, root, sample: settings.sample, prefs: () => prefs, rowOf: status, describeTitle, cards, search,
    actions: {
      open, select: selectPane, focused, close: closePane, retry,
      drag: drag.startPane, zoom: togglePaneZoom, isZoomed: (pane) => zoom.pane === pane.id,
      tabs: () => layout.tabs, tabOf: (pane) => paneTab(layout, pane.id), tabLabel: tabs.tabLabel, move: movePane,
      name: actionName, title: actionTitle, item: actionItem, run: (action, pane) => shortcutActions[action](pane), confirmPaste,
      toggleTitleMode: () => setTitleMode(prefs.titleMode === 'program' ? 'cwd' : 'program'),
    },
  });

  function save() {
    const savedLayout = layout.tabs.flatMap(({ tree }) => leaves(tree)).filter((id) => panes.get(id)?.provisional)
      .reduce((result, id) => reduceLayout(result, { type: 'replace-pane', id, replacement: null }), layout);
    env.save({ prefs: savedPreferences(prefs, env.mac), epoch, layout: savedLayout, lastShown });
    shownOutputDirty = false;
  }

  function checkpoint() { if (shownOutputDirty) save(); }
  function closeWindow() { checkpoint(); env.chrome.close(); }

  function seen(pane, row = status(pane.id)) {
    if (!pane.drawn || !pane.terminal.running || pane !== focused() || document.hidden || !document.hasFocus()
        || !pane.screen.getClientRects().length || pane.screen.inert || (env.canFocus && !env.canFocus())) return;
    if (!pane.touch?.terminalVisible && !pane.screen.contains(document.activeElement)) return;
    // Consecutive results can reach the list without an intervening working frame.
    const previous = pane.seenResult;
    const attachment = pane.terminal.attachment;
    if (row?.status?.unread && previous && previous.attachment === attachment &&
        previous.output === row.last_output && previous.reason === row.status.reason) return;
    if (!pane.terminal.seen()) return;
    if (row?.status?.unread) pane.seenResult = { attachment, output: row.last_output, reason: row.status.reason };
  }

  function recordPaneOutput(pane, row) {
    if (document.hidden || !pane.terminal.running || (pane.touch && !pane.touch.revealed) || !row) return false;
    if (row.status?.unread) seen(pane, row);
    else pane.seenResult = undefined;
    if (!recordShownOutput(lastShown, row)) return false;
    shownOutputDirty = true;
    return true;
  }

  function change(event, options) {
    layout = reduceLayout(layout, event);
    render(options);
    save();
  }

  function closePane(pane) {
    if (!pane) return;
    if (env.releaseOnClose) {
      change({ type: 'replace-pane', id: pane.id, replacement: null });
      return;
    }
    if (pane.errorNotice || pane.terminal.held) {
      if (status(pane.id) || created.delete(pane.id)) dismissed.add(pane.id);
      layout = reduceLayout(layout, { type: 'replace-pane', id: pane.id, replacement: null });
      reconcile();
      save();
      return;
    }
    if (!pane.terminal.attached) return;
    const attachment = pane.terminal.attachment;
    confirmClose(env.text.closePane(pane), () => {
      if (pane.terminal.attachment === attachment && pane.terminal.attached) pane.terminal.terminate();
    }, true);
  }

  function renameTab(id) {
    const tab = layout.tabs.find(tab => tab.id === id);
    if (!tab) return;
    const label = tabs.tabLabel(leaves(tab.tree), tab.focus);
    env.renameTab(label.textContent, name => {
      change({ type: 'rename-tab', id, name });
      return true;
    });
  }

  // Controller tabs release attachments. Bulk close must never terminate programs
  // on any computer in the workspace.
  function tabContext(id, item, heading) {
    const add = item(t('terminal.new_tab'), () => open());
    if (id === null) return [add, ...(env.tabTools?.(item) ?? [])];
    const visible = layout.tabs;
    const tab = visible.find(t => t.id === id);
    if (!tab) return [];
    const pane = panes.get(tab.focus);
    const others = visible.filter(t => t !== tab);
    const right = visible.slice(visible.indexOf(tab) + 1);
    const release = targets => {
      const live = new Map(layout.tabs.map(t => [t.id, t.tree]));
      releasePanes(targets.filter(t => live.get(t.id) === t.tree).flatMap(t => leaves(t.tree)));
    };
    return [add, item(t('terminal.renameTab'), () => renameTab(id)),
      tab.name && item(t('terminal.autoTabName'), () => change({ type: 'rename-tab', id })),
      ...(pane?.terminal ? paneView.tabItems(item, heading, pane) : []), menuSeparator(),
      item(t('terminal.close_tab'), () => release([tab])),
      item(t('terminal.closeOthers'), () => release(others), { disabled: !others.length }),
      item(t('terminal.closeRight'), () => release(right), { disabled: !right.length })];
  }

  function canCloseTab(tab) {
    return env.releaseOnClose || leaves(tab.tree).every((id) => {
      const pane = panes.get(id);
      return busy(status(id)) || pane?.errorNotice || pane?.terminal.attached;
    });
  }

  function confirmClose(text, run, danger) {
    if (prefs.confirmTerminalClose) ask(...text, run, { danger });
    else run();
  }

  function releasePanes(ids) {
    if (!ids.length) return;
    for (const id of ids) layout = reduceLayout(layout, { type: 'replace-pane', id, replacement: null });
    render();
    save();
  }

  function closeTab(tab) {
    if (!tab || !canCloseTab(tab)) return;
    const ids = leaves(tab.tree);
    if (env.releaseOnClose) return releasePanes(ids);
    const held = ids.map((id) => {
      const terminal = panes.get(id)?.terminal;
      return { id, terminal, attachment: terminal?.attachment };
    }).filter(({ terminal }) => terminal?.attached);
    const occupied = ids.filter((id) => !panes.get(id)?.terminal.attached).map(status).filter(busy);
    confirmClose(env.text.closeTab(held.length, occupied), () => {
      if (layout.tabs.find(({ id }) => id === tab.id)?.tree !== tab.tree) return;
      for (const { id, terminal, attachment } of held) {
        if (panes.get(id)?.terminal === terminal && terminal.attachment === attachment && terminal.terminate()) closing.add(id);
      }
      for (const id of ids) if (panes.get(id)?.errorNotice && !closing.has(id) && status(id)) dismissed.add(id);
      layout = reduceLayout(layout, { type: 'dismiss', id: tab.id, busy: occupied.map(({ id }) => id) });
      reconcile();
      save();
    }, held.length > 0);
  }

  const paneEvents = {
    seen,
    typing(pane, holder, useHere) {
      if (focused() === pane) ask(...typingQuestion(holder), () => {
        if (!pane.closed && focused() === pane) useHere();
      });
    },
    bound(pane, id) {
      if (pane.id === id) {
        if (pane.errorNotice && busy(status(id))) pane.retryButton.disabled = false;
        render();
        return;
      }
      const previous = pane.id;
      panes.delete(previous);
      pane.id = id;
      panes.set(id, pane);
      created.delete(previous);
      if (!status(id)) created.add(id);
      if (pending === pane) pending = undefined;
      change(previous === null ? { ...pane.target, type: 'open', id }
        : { type: 'replace-pane', id: previous, replacement: id });
      reconcile();
    },
    changed(pane, reason) {
      if (reason === 'progress') {
        if (focused() === pane) env.focusChanged?.({ row: status(pane.id), pane });
        return;
      }
      if (reason === 'failed') {
        if (pending === pane) pending = undefined;
        if (pane.id === null) {
          pane.id = nextProvisionalId();
          panes.set(pane.id, pane);
          layout = reduceLayout(layout, { ...pane.target, type: 'open', id: pane.id });
        }
        closing.delete(pane.id);
        reconcile();
        return;
      }
      tabs.updateCloseTab();
      const row = status(pane.id);
      if (focused() === pane) env.focusChanged?.({ row, pane });
      if ($('panes').contains(pane.el) && recordPaneOutput(pane, row)) {
        paneView.renderPaneHeading(pane, row);
        sidebar.render();
      }
      if (pane.term && focused() === pane && (!env.canFocus || env.canFocus()) && !pane.nameField && !search.term && !document.querySelector('dialog[open]')) pane.term.focus();
    },
    ended(pane, reason) {
      tabs.updateCloseTab();
      if (reason === 'disconnected') {
        disconnect(pane);
        if (created.delete(pane.id)) reconcile();
      } else if (reason === 'taken' && closing.delete(pane.id)) {
        // A takeover can win after terminate. Keep the dismissed tab closed while the other holder is active.
        if (!paneTab(layout, pane.id)) layout = { ...layout, waiting: [...layout.waiting, pane.id] };
        if (busy(status(pane.id))) reconcile();
        save();
      }
    },
  };

  function retry(pane) {
    const provisional = pane.provisional;
    if (pane.retryButton.disabled || (provisional && pending)) return;
    pane.retryButton.disabled = true;
    if (provisional) pending = pane;
    pane.terminal.retry();
  }

  function disconnect(pane) {
    if (pending === pane) pending = undefined;
    if (drag.current?.pane === pane) drag.end();
    if (pane.resource) pane.resource.destroy();
    else paneView.remove(pane);
    panes.delete(pane.id);
    if (pane.provisional) created.delete(pane.id);
  }

  // One terminal opens at a time. A pane waiting for its computer's password does not count.
  const opening = () => pending && !pending.blocked;
  function open({ direction, replace, pane = focused(), group, dir, computer } = {}) {
    if (!source.rows || opening()) return;
    function start(computer) {
      if (!source.rows || opening() || (direction && pane?.closed)) return;
      if (direction && zoom.pane !== undefined) { zoom.clear(); render(); }
      const tab = pane ? paneTab(layout, pane.id) : selected();
      const target = { tab: tab?.id, focus: pane?.id ?? tab?.focus, direction, group, dir, computer };
      if (!env.paneTree) { pending = paneView.create(null, target, paneEvents); return; }
      const id = nextProvisionalId();
      pending = paneView.create(id, target, paneEvents);
      panes.set(id, pending);
      created.add(id);
      change(replace ? { type: 'replace-pane', id: replace.id, replacement: id } : { ...target, type: 'open', id });
    }
    if (env.chooseComputer) env.chooseComputer({ computer, group, pane: status(pane?.id), run: start });
    else start();
  }

  function selectGroupTerminal(row) {
    if (!views?.describe(row.id)) env.beforeSelectTerminal?.();
    dismissed.delete(row.id);
    closeDropdown();
    search.close();
    const tab = paneTab(layout, row.id);
    if (tab) {
      layout = reduceLayout(layout, { type: 'select', id: tab.id });
      change({ type: 'focus', id: row.id }, { chosen: row.id });
    } else change({ type: 'open', id: row.id }, { chosen: row.id });
    const target = $('group-sidebar-list').querySelector(':is(.group-sidebar-header, [data-group-terminal])[aria-current="true"]');
    target?.scrollIntoView({ block: 'nearest' });
    for (const el of [target?.closest('.group-sidebar-row'), focused()?.el]) {
      if (el?.getClientRects().length) playOnce(el, 'locating', 'terminal-locate');
    }
    focused()?.term?.focus();
  }

  function select(id, { chosen = true } = {}) {
    closeDropdown();
    search.close();
    if (layout.selected !== id) change({ type: 'select', id }, { chosen: chosen ? layout.tabs.find((tab) => tab.id === id)?.focus : undefined });
    else if (chosen) focused()?.terminal?.choose();
    focused()?.term?.focus();
  }

  function selectPane(pane) {
    if (!pane.id || drag.current?.active || focused() === pane) return;
    if (zoom.pane !== undefined) change({ type: 'focus', id: pane.id });
    else {
      layout = reduceLayout(layout, { type: 'focus', id: pane.id });
      if (env.tabTitle) tabs.render(selected());
      showFocus();
      sidebar.render();
      save();
    }
  }

  function showFocus() {
    const pane = focused();
    env.focusChanged?.({ row: status(pane?.id), pane });
    if (search.term && (search.term !== pane?.term || pane.terminal.held)) search.close();
    for (const item of panes.values()) item.el.classList.toggle('focused', item === pane);
  }

  function render({ revealTab = true, chosen } = {}) {
    const tab = selected();
    const { tree, zoomChange } = deck.begin(tab);
    const shown = env.paneTree ? env.paneTree(tree, tab?.focus) : tree;
    const visible = new Set(shown ? leaves(shown) : []);
    if (env.canOpen) $('add').disabled = !env.canOpen();
    if (empty) {
      empty.hidden = first;
      empty.disabled = $('add').disabled;
    }
    tabs.render(tab);
    let untaken;
    for (const pane of panes.values()) {
      if (!paneTab(layout, pane.id) && !closing.has(pane.id)) disconnect(pane);
    }
    for (const { tree } of layout.tabs) for (const id of leaves(tree)) {
      if (!panes.has(id) && (!env.paneTree || visible.has(id))) {
        const pane = views?.create(id, {
          select: selectPane, close: closePane, popout: env.popout, drag: drag.startPane, zoom: togglePaneZoom,
          changed() { tabs.render(selected()); save(); },
        }) ?? paneView.create(id, undefined, paneEvents);
        panes.set(id, pane);
      }
      const pane = panes.get(id), row = status(id);
      if (!pane) continue;
      if (pane.resource) { pane.resource.update(visible.has(id)); continue; }
      if (id === chosen) pane.terminal.choose();
      if (visible.has(id)) recordPaneOutput(pane, row);
      if (paneView.update(pane, row, visible.has(id)) && id === tab?.focus) untaken = pane;
    }
    tabs.updateCloseTab();
    deck.render(shown && tab, shown, zoomChange);
    for (const pane of panes.values()) pane.terminal?.changed();
    const hidden = zoom.hidden(tab);
    zoom.showDock(tabs.iconsOf(hidden), { peekLabel: t('terminal.zoom_show_hidden', { count: hidden.length }),
      restoreLabel: actionName('zoom_pane_out'), restoreHint: actionTitle('zoom_pane_out', 'zoom_pane') });
    preview.refresh();
    showFocus();
    sidebar.render();
    drag.reposition();
    tabs.overflow({ reveal: revealTab });
    for (const id of visible) if (panes.get(id)?.terminal) paneView.fit(panes.get(id));
    if (untaken?.terminal.attached && (!env.canFocus || env.canFocus()) && !untaken.nameField && !document.querySelector('dialog[open]')) untaken.term.focus();
  }

  function reconcile() {
    if (!source.rows) return;
    const retained = layout.tabs.flatMap(({ tree }) => leaves(tree)).filter((id) => panes.get(id)?.errorNotice);
    const unlisted = [...new Set([...created, ...retained])].filter((id) => !status(id));
    const live = [...source.rows, ...unlisted.map((id) => ({ id, here: true, attached: true }))]
      .filter(({ id }) => !closing.has(id) && !dismissed.has(id));
    const base = views?.reconcile(layout, live, ending) ?? layout;
    const next = reduceLayout(base, { type: 'reconcile', rows: live, adopt: env.adoptTerminals });
    const changed = JSON.stringify(next) !== JSON.stringify(layout);
    layout = next;
    if (drag.current && !layout.tabs.some(({ id }) => id === drag.current.tab)) drag.end();
    const remaining = new Set(layout.tabs.flatMap(({ tree }) => leaves(tree)));
    for (const pane of panes.values()) if (!remaining.has(pane.id) && !closing.has(pane.id)) disconnect(pane);
    render();
    if (changed) save();
  }

  function disconnectPanes() {
    if (pending && !panes.has(pending.id)) disconnect(pending);
    for (const pane of panes.values()) disconnect(pane);
    closing.clear();
  }

  function sourceChanged() {
    const { rows, locked, epoch: incarnation } = source;
    $('add').disabled = !rows || (env.canOpen && !env.canOpen());
    const key = rows ? '' : locked ? 'terminal.window_locked' : 'terminal.window_unavailable';
    $('status').textContent = key ? t(key) : '';
    $('status').hidden = !key;
    env.settings.sourceChanged(!!rows, available);
    available = !!rows;
    if (!rows) {
      zoom.reset();
      preview.dismiss();
      drag.end();
      if (!settings.open) closeDropdown();
      disconnectPanes();
      deck.clear();
      tabs.clear();
      sidebar.render();
      return;
    }
    if (epoch !== incarnation) {
      drag.end();
      tabs.drag.clear();
      disconnectPanes();
      created.clear();
      dismissed.clear();
      epoch = incarnation;
      const saved = restored?.epoch === epoch ? restored : undefined;
      lastShown = Object.assign(Object.create(null),
        Object.fromEntries(Object.entries(saved?.lastShown ?? {}).filter(([, stamp]) => Number.isFinite(stamp))));
      shownOutputDirty = false;
      layout = Array.isArray(saved?.layout?.tabs) && Array.isArray(saved.layout.waiting) ? saved.layout : emptyLayout();
      restoredLayout = !!saved?.layout;
      restored = undefined;
    }
    const live = new Set(rows.map(({ id }) => id));
    if (drag.current?.sidebar && !views?.describe(drag.current.pane.id) && !live.has(drag.current.pane.id)) drag.end();
    for (const id of Object.keys(lastShown)) if (!live.has(id)) {
      delete lastShown[id];
      shownOutputDirty = true;
    }
    for (const id of closing) if (!live.has(id)) closing.delete(id);
    for (const id of created) if (live.has(id)) created.delete(id);
    for (const id of dismissed) if (!live.has(id)) dismissed.delete(id);
    if (pending && !env.paneTree) return;
    if (first && env.initialLayout) {
      if (!layout.tabs.length && !restoredLayout) {
        const initial = env.initialLayout(rows);
        if (!initial) { render(); return; }
        layout = initial;
      }
      first = false;
      reconcile();
      save();
      return;
    }
    reconcile();
    paneView.prunePictures(live);
    if (first && !layout.tabs.length) open();
    first = false;
  }

  function setTitleMode(mode) {
    if (prefs.titleMode === mode) return;
    prefs.titleMode = mode;
    for (const pane of panes.values()) if (pane.terminal) paneView.renderPaneTitle(pane);
    sidebar.render();
    preview.refresh();
    settings.renderTitleMode();
    save();
  }

  function applyPreferences() {
    sidebar.render();
    for (const pane of panes.values()) if (pane.terminal) paneView.applyPreferences(pane);
    settings.render();
    save();
  }

  function setSize(size) {
    const next = textSize(size);
    if (next === prefs.size) return;
    prefs.size = next;
    applyPreferences();
  }

  function movePane(event) { search.close(); change(event); focused()?.term?.focus(); }

  function dropTab(event) {
    const options = { revealTab: false };
    if (event) change(event, options);
    else render(options);
  }

  function moveSelectedTab(offset) {
    const { tabs, selected } = layout;
    const index = tabs.findIndex(({ id }) => id === selected);
    if (index < 0 || !tabs[index + offset]) return;
    change({ type: 'move-tab', id: selected, before: tabs[index + (offset < 0 ? -1 : 2)]?.id });
  }

  function togglePaneZoom(pane = focused()) {
    const tab = paneTab(layout, pane?.id);
    if (!isSplit(tab) || layout.selected !== tab.id) return;
    const previous = layout;
    if (tab.focus !== pane.id) layout = reduceLayout(layout, { type: 'focus', id: pane.id });
    zoom.toggle(pane.id);
    render();
    if (layout !== previous) save();
    if (pane.screen?.inert) pane.holderCard.button.focus();
    else pane.term?.focus();
  }

  function focusDirection(direction) {
    const tab = selected();
    if (!isSplit(tab)) return;
    const pane = deck.neighbor(tab, direction);
    if (pane) {
      selectPane(pane);
      pane.terminal?.choose();
      if (pane.screen?.inert) pane.holderCard.button.focus();
      else pane.term?.focus();
    }
  }

  function resizeDirection(direction) {
    const tab = selected();
    if (tab && zoom.pane === undefined && deck.resize(tab, direction)) focused()?.term?.focus();
  }

  function selectNumber(number) {
    if (!source.rows) return;
    const computer = status(focused()?.id)?.computer ?? env.sidebar?.selectedComputer() ?? sidebar.firstComputer();
    const rows = source.rows.filter((row) => row.computer === computer && row.number !== undefined);
    const row = number === undefined ? rows.reduce((last, row) => !last || row.number > last.number ? row : last, undefined)
      : rows.find((row) => row.number === number);
    if (row) selectGroupTerminal(row);
  }

  const shortcutActions = {
    new_tab: () => open(), previous_tab: () => tabs.shift(-1), next_tab: () => tabs.shift(1),
    move_tab_left: () => moveSelectedTab(-1), move_tab_right: () => moveSelectedTab(1),
    find_terminal: env.findTerminal, next_waiting: (pane) => {
      const row = sidebar.waitingAfter(pane?.id);
      if (row) selectGroupTerminal(row);
    },
    ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['terminal_' + (i + 1), () => selectNumber(i + 1)])),
    terminal_last: () => selectNumber(), right: (pane) => open({ direction: 'right', pane }), down: (pane) => open({ direction: 'down', pane }),
    ...Object.fromEntries(['left', 'right', 'up', 'down'].flatMap((direction) => [
      ['focus_' + direction, () => focusDirection(direction)], ['resize_' + direction, () => resizeDirection(direction)],
    ])),
    zoom_pane: togglePaneZoom, close_pane: closePane, close_tab: () => closeTab(selected()), close_window: closeWindow,
    toggle_groups: sidebar.toggle, larger: () => setSize(prefs.size + 1), smaller: () => setSize(prefs.size - 1),
    reset_size: () => setSize(DEFAULT_TEXT_SIZE), settings: settings.show,
    copy: paneView.copy, paste: paneView.paste, search: (pane) => paneView.showSearch(pane, area),
    scroll_top: (pane) => pane?.term?.scrollToTop(), scroll_bottom: (pane) => pane?.term?.scrollToBottom(),
    select_all: (pane) => pane?.term?.selectAll(),
    previous_command: (pane) => pane?.commands?.previous(), next_command: (pane) => pane?.commands?.next(),
  };
  // Keys that act only where they mean something; elsewhere the program in the terminal gets them.
  const shortcutApplies = { previous_command: (pane) => !!pane?.commands?.present(), next_command: (pane) => !!pane?.commands?.present() };

  const modalOpen = () => !!root.querySelector('dialog[open]');
  window.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && (drag.current || tabs.drag.current)) {
      event.preventDefault();
      event.stopPropagation();
      drag.end();
      tabs.drag.cancel();
      return;
    }
    if (!prefs || event.target.closest?.('.editing input, #group-directory') || event.defaultPrevented) return;
    if (settings.record(event) || modalOpen() || drag.current?.active || tabs.drag.current?.active) return;
    if (search.escape(event) || search.navigate(event, env.mac) || search.el.contains(event.target)
        || env.acceptShortcut?.(event.target) === false) return;
    const action = shortcutFor(event, prefs.bindings, { mac: env.mac, works: env.shortcutWorks, supports: supportsShortcut });
    if (action) {
      if (focused()?.resource && ['copy', 'paste', 'search'].includes(action)) return;
      if (shortcutApplies[action] && !shortcutApplies[action](focused())) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat || /^(focus_|resize_|larger$|smaller$)/.test(action)) shortcutActions[action](focused());
    }
  }, { capture: true, signal });

  $('add').onclick = () => open();
  const size = new ResizeObserver(() => { for (const pane of panes.values()) if (pane.terminal) paneView.fit(pane); });
  size.observe($('panes'));
  window.addEventListener('blur', checkpoint, { signal });
  window.addEventListener('focus', () => {
    const pane = focused();
    if (pane?.terminal && status(pane.id)?.status?.unread) seen(pane);
  }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) checkpoint();
    else if (source.rows && prefs) render();
  }, { signal });
  return {
    async endTerminal(id) {
      // The updated terminal list can arrive before the reply.
      ending.add(id);
      try {
        if (!await source.end(id)) return false;
        if (paneTab(layout, id)) releasePanes([id]);
        return true;
      } finally {
        ending.delete(id);
      }
    },
    showTerminal(preferred, shows) {
      const rows = layout.tabs.flatMap(({ tree }) => leaves(tree)).map(status).filter(row => row && shows(row.computer));
      const row = rows.find(row => row.id === preferred) ?? rows[0];
      if (row) selectGroupTerminal(row);
    },
    replaceTerminal: (pane, computer, row) => {
      if (!paneTab(layout, pane.id)) return;
      if (!row) open({ replace: pane, computer });
      else if (paneTab(layout, row.id)) selectGroupTerminal(row);
      else if (status(row.id)) change({ type: 'replace-pane', id: pane.id, replacement: row.id });
    },
    // Another view in the pane's place; one already open elsewhere stays there and the pane goes.
    replaceView: (pane, id) => change({ type: 'replace-pane', id: pane.id, replacement: paneTab(layout, id) ? null : id }),
    dragResource: drag.startSidebar,
    switchLayout(next) {
      drag.end();
      tabs.drag.clear();
      zoom.reset();
      preview.dismiss();
      layout = next ?? emptyLayout();
      reconcile();
    },
    close: closeWindow, checkpoint, selectTerminal: selectGroupTerminal,
    // A new terminal on `computer`, in `group` or starting in the folder `dir`.
    startTerminal: (computer, { group, dir } = {}) => open({ computer, group, dir }),
    release: (pane) => { if (pending && !panes.has(pending.id)) disconnect(pending); closePane(pane); },
    park: disconnect,
    picture: (id) => paneView.picture(id, panes.get(id)),
    openPanes: () => layout.tabs.flatMap(({ tree }) => leaves(tree)).map((id) => panes.get(id)).filter(pane => pane?.terminal),
    get byStatus() { return prefs?.groupSidebarMode === 'status'; },
    set byStatus(value) { sidebar.setView('groupSidebarMode', value ? 'status' : 'groups'); },
    ask, confirmPaste, paletteActions, runAction, setSize, render, showSettings: settings.show, settingsShown: settings.shown, settingsLeft: settings.left,
    refresh: sourceChanged,
    destroy() {
      checkpoint();
      lifetime.abort();
      size.disconnect();
      closeDropdown();
      preview.dismiss();
      drag.end();
      tabs.drag.clear();
      disconnectPanes();
    },
    refreshTabs: tabs.overflow, modalOpen, dragging: () => drag.current ?? tabs.drag.current,
    initialize() {
      restored = env.restore();
      prefs = preferences(restored?.prefs, env.mac, env.fonts);
      sidebar.setMinimumPaneWidth(env.minWidth);
      settings.render();
    },
    relabel() {
      search.labels(searchLabels());
      if (!prefs) return;
      for (const pane of panes.values()) if (pane.terminal) paneView.relabel(pane);
      settings.render();
      render();
    },
  };
}
