import { fitTerminal, mountTerminal, terminalRenderer } from '../terminal-emulator.js';
import { h, svg } from '../../../dom.js';
import { ICONS } from '../../controls.js';
import { t } from '../../../i18n.js';
import { terminalFont } from '../terminal-font.js';
import { terminalKeyOverride } from '../terminal-keys.js';
import { TerminalOpening } from '../terminal-opening.js';
import { installTerminalLinks } from '../terminal-interaction.js';
import { holdToOpen } from '../../hold-menu.js';
import { dropdown, menuSeparator } from '../../menu.js';
import { setAttr, setText } from '../../dom-update.js';
import { isSplit, leaves } from './layout.js';
import { fitDirectory, inlineRename, textWidthFor } from './title.js';
import { busy, terminalAppIcon, terminalNumber } from './card.js';
import { onPaneHeading } from './drag.js';
import { paintTerminalGutters } from './gutters.js';

const encoder = new TextEncoder();
export const searchLabels = () => ({ search: t('terminal.search'), previous: t('terminal.previous'),
  next: t('terminal.next'), close: t('common.close') });

function localTerminalLinks(screen, term, env) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  const bubble = { signal: listeners.signal };
  const grid = term.element.querySelector('.xterm-screen');
  let press;
  const provider = installTerminalLinks(term, (event, url) => {
    if (!press || event.button !== 0 || event.detail !== 1) return;
    press = null;
    event.preventDefault();
    env.openLink(url);
  });
  function forwardPress() {
    const down = press?.down;
    press = null;
    if (down) term.element.dispatchEvent(new MouseEvent('mousedown', down));
  }
  screen.addEventListener('pointerdown', (event) => {
    press = event.isPrimary && event.button === 0
      ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  }, options);
  // The grid records the link press before xterm's outer element reports it to the program.
  grid.addEventListener('mousedown', (event) => {
    const forceSelection = env.mac ? event.altKey && term.options.macOptionClickForcesSelection : event.shiftKey;
    if (!press || event.button !== 0 || event.detail !== 1 || term.modes.mouseTrackingMode === 'none'
        || forceSelection || !provider.hasHoveredLink) return;
    press.down = event;
    event.preventDefault();
    event.stopPropagation();
  }, bubble);
  screen.addEventListener('mouseup', (event) => {
    if (event.button === 0 && press?.down) forwardPress();
  }, bubble);
  const moved = (event) => {
    if (press?.id === event.pointerId && (event.clientX !== press.x || event.clientY !== press.y)) forwardPress();
  };
  screen.addEventListener('pointermove', moved, options);
  screen.addEventListener('pointerup', moved, options);
  screen.addEventListener('pointerleave', (event) => {
    if (event.target === screen && press?.id === event.pointerId) forwardPress();
  }, options);
  screen.addEventListener('pointercancel', (event) => {
    if (press?.id === event.pointerId) press = null;
  }, options);
  return {
    dispose() {
      listeners.abort();
      provider.dispose();
    },
  };
}

export function terminalPanes({ source, env, root, sample, prefs, rowOf, describeTitle, cards, search, actions }) {
  let menuPane;
  const zoomAction = (pane) => actions.isZoomed(pane) ? 'zoom_pane_out' : 'zoom_pane_in';
  function fit(pane) {
    if (pane.touch?.holdingOutput || !fitTerminal(pane.screen, pane.fit)) return;
    pane.terminal?.resize({ rows: pane.term.rows, cols: pane.term.cols });
    if (pane.touch?.revealPhase === 'rendering') pane.term.refresh(0, pane.term.rows - 1);
  }

  function paneNotice(pane, text, actions = []) {
    const notice = h('div', { class: 'note warn terminal-pane-notice', role: 'status' }, text,
      actions.length ? h('div', { class: 'terminal-pane-notice-actions' }, actions) : null);
    pane.screen.before(notice);
    fit(pane);
    return notice;
  }

  function mount(pane) {
    if (search.term === pane.term) search.close();
    pane.terminalLinks?.dispose();
    const dimensions = pane.touch && pane.term ? { rows: pane.term.rows, cols: pane.term.cols } : undefined;
    pane.touch?.closeTerminalTools();
    pane.term?.dispose();
    const { term, fitter } = mountTerminal(pane.screen, { family: prefs().family, shippedFont: pane.shippedFont,
      size: prefs().size, scrollback: prefs().scrollback, dimensions, paletteRoot: document.body,
      scrollbar: true, rightClickSelectsWord: false, WebglAddon: pane.WebglAddon,
      programCopy: { live: () => pane.term === term && pane.terminal.running, copy: (text) => env.programCopy(pane, text) },
    });
    sample.style.fontFamily = term.options.fontFamily;
    paintTerminalGutters(term);
    Object.assign(pane, { term, fit: fitter, terminalLinks: undefined });
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || event.isComposing || event.keyCode === 229 || term.textarea.inert) return true;
      const input = terminalKeyOverride({
        key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, alt: event.altKey, meta: event.metaKey,
        applicationCursor: term.modes.applicationCursorKeysMode,
        mac: env.mac, os: env.terminalOS(pane), program: rowOf(pane.id)?.program,
      });
      if (input === undefined) return true;
      event.preventDefault();
      term.input(input);
      return false;
    });
    if (pane.touch) env.paneMounted(pane, () => localTerminalLinks(pane.screen, term, env));
    else pane.terminalLinks = localTerminalLinks(pane.screen, term, env);
    term.onSelectionChange(() => { if (menuPane === pane) contextMenu.refresh(); });
    if (!pane.touch) {
      term.onData((value) => pane.terminal?.send(encoder.encode(value)));
      term.onBinary((value) => pane.terminal?.send(Uint8Array.from(value, (char) => char.charCodeAt(0))));
    }
    fit(pane);
    return { rows: term.rows, cols: term.cols };
  }

  function create(id, target, events) {
    const label = h('div', { class: 'pane-label' });
    const who = h('p');
    const button = h('button', { class: 'btn primary', type: 'button' });
    // Under the heading only: a taken pane still shows its name and can be dragged by it.
    const overlay = h('div', { class: 'pane-taken' }, h('div', {}, who, button));
    overlay.hidden = true;
    const screen = h('div', { class: 'emulator' });
    // The screen turns inert while taken, so the overlay is its sibling, not its child.
    const el = h('section', { class: 'pane' }, label, h('div', { class: 'pane-body' }, screen, overlay));
    const pane = { id, target, provisional: !!target, el, label, screen, overlay, who, button,
      insertLayers: (...layers) => screen.after(...layers) };
    // The host reports no attention for a terminal the person is looking at (focus), until
    // focus leaves the pane or its window (blur fires on the focused element then too).
    screen.addEventListener('focusin', () => {
      pane.terminal.seen();
    });
    screen.addEventListener('focusout', () => {
      pane.terminal.blur();
    });
    button.onclick = () => actions.take(pane);
    label.onpointerdown = (event) => actions.drag(event, pane);
    label.ondblclick = (event) => {
      if (onPaneHeading(event)) actions.toggleTitleMode();
    };
    el.onpointerdown = (event) => {
      if (!event.defaultPrevented && !event.target.closest('button')) actions.select(pane);
    };
    screen.addEventListener('contextmenu', (event) => {
      // The emulator owns right-clicks on xterm's helper textarea too.
      event.preventDefault();
      if (event.button !== 2 || pane.touch?.interaction || !pane.term || !pane.id || pane.term.modes.mouseTrackingMode !== 'none') return;
      actions.select(pane);
      pane.term.focus();
      menuPane = pane;
      contextMenu.open({ x: event.clientX, y: event.clientY });
    });

    function prepare({ current } = {}) {
      if (!current) return mount(pane);
      return terminalRenderer(env.webgl).then(({ shippedFont, WebglAddon }) => {
        if (!current()) return;
        Object.assign(pane, { shippedFont, WebglAddon });
        return mount(pane);
      });
    }
    pane.terminal = source.open({ id: target ? null : id, group: target?.group,
      shown: () => pane.el.isConnected, size: prepare });
    pane.touch = env.paneCreated?.(pane, {
      fit: () => fit(pane), retry: () => pane.terminal.retry(), choose: () => env.chooseTerminal(pane),
      take: () => actions.take(pane),
    });
    if (!pane.touch) pane.opening = new TerminalOpening({ parent: () => pane.el.isConnected && screen.parentElement });
    pane.terminal.on({
      reset() { pane.touch?.notices.showStatus(); },
      leaving() { pane.touch?.closeTerminalTools(); },
      drain(done) { return pane.touch?.drainOutput(done); },
      changed() {
        if (pane.closed) return;
        updateNotices(pane);
        if (pane.touch) events.changed(pane, 'progress');
      },
      refused() { pane.touch?.notices.updateRefusal(); },
      choose() { env.chooseTerminal(pane); },
      bound(result) {
        pane.provisional = false;
        pane.number = result.number;
        pane.shell = result.shell;
        events.bound(pane, result.id);
        if (pane.takeOnBind) { pane.takeOnBind = false; actions.take(pane); }
      },
      attached(anchor) {
        clearError(pane);
        fit(pane);
        if (!pane.touch) { events.changed(pane, 'attached'); return; }
        pane.touch.revealOutput(pane.terminal, anchor, () => events.changed(pane, 'attached'));
      },
      taken() { clearError(pane); events.ended(pane, 'taken'); },
      ended() { clearError(pane); events.ended(pane); },
      disconnected() { if (!pane.errorNotice) events.ended(pane, 'disconnected'); },
      failed(why) {
        if (pane.touch) { updateNotices(pane); return; }
        pane.errorNotice?.remove();
        pane.retryButton = h('button', { class: 'btn compact', type: 'button' }, t('local.retry'));
        pane.retryButton.onclick = () => actions.retry(pane);
        const close = h('button', { class: 'btn compact', type: 'button' }, t('terminal.close_error_pane'));
        close.onclick = () => actions.close(pane);
        const key = { open: 'terminal.open_refused', start: 'terminal.start_failed', close: 'terminal.close_failed', busy: 'terminal.pipe_busy' }[why];
        pane.errorNotice = paneNotice(pane, t(key ?? 'terminal.open_failed'), [pane.retryButton, close]);
        events.changed(pane, 'failed');
      },
      output(bytes, done) {
        if (pane.touch) pane.touch.writeOutput(bytes, done);
        else pane.term.write(bytes, done);
      },
      sendUnavailable() {
        pane.sendNotice?.remove();
        const notice = pane.sendNotice = paneNotice(pane, t('terminal.send_unavailable'));
        setTimeout(() => { notice.remove(); fit(pane); }, 4000);
      },
    });
    return pane;
  }

  // Someone else's terminal is covered until this pane starts to take it: from then on the pane shows how
  // opening goes. The list that names the new holder follows later.
  function showHolder(pane) {
    const phase = pane.terminal.openingPhase;
    const held = !!pane.heldElsewhere && (!phase || phase === 'failed');
    pane.screen.inert = held || !!pane.blocked;
    pane.overlay.hidden = !held || !!pane.blocked;
  }

  function updateNotices(pane) {
    showHolder(pane);
    if (pane.opening) {
      pane.screen.classList.toggle('replaying', !!pane.terminal.openingPhase);
      if (!pane.opening.show(pane.terminal)) pane.opening.hide();
      return;
    }
    const { notices } = pane.touch;
    if (!notices.showWaiting()) notices.stopWaiting();
    notices.updateEarlier();
    notices.refreshStatus();
  }

  function clearError(pane) {
    pane.errorNotice?.remove();
    pane.errorNotice = undefined;
  }

  function remove(pane) {
    if (menuPane === pane) {
      contextMenu.close();
      menuPane = undefined;
    }
    if (search.term === pane.term) search.close();
    pane.closed = true;
    env.paneRemoved?.(pane);
    pane.terminal.close();
    pane.terminalLinks?.dispose();
    if (pane.touch) { pane.touch.notices.stopWaiting(); pane.touch.destroy(); }
    else {
      pane.opening.hide();
      pane.term?.dispose();
    }
    pane.headingSize?.disconnect();
    pane.el.remove();
  }

  function update(pane, row, visible) {
    pane.el.dataset.paneId = pane.id;
    const unavailable = pane.heldElsewhere || pane.blocked;
    pane.blocked = env.updatePane?.(pane, row);
    pane.heldElsewhere = busy(row);
    const regained = unavailable && !pane.heldElsewhere && !pane.blocked;
    showHolder(pane);
    pane.who.textContent = row ? t('terminal.window_using', { device: row.name, id: row.number }) : '';
    pane.button.textContent = t('terminal.window_take');
    if (pane.touch) {
      pane.touch.notices.updateRefusal();
      updateNotices(pane);
    }
    pane.label.hidden = !visible;
    if (visible) renderPaneHeading(pane, row);
    return regained;
  }

  function applyPreferences(pane) {
    renderPaneTitle(pane);
    if (!pane.term) return;
    pane.term.options.fontFamily = terminalFont(prefs().family, pane.shippedFont);
    pane.term.options.fontSize = prefs().size;
    if (pane.touch) { pane.touch.font = prefs().size; pane.touch.updateFontStepper(); }
    pane.term.options.scrollback = prefs().scrollback;
    fit(pane);
  }

  const displayedTitle = (pane) => describeTitle(rowOf(pane.id));

  function renderPaneTitle(pane) {
    const label = pane.titleLabel;
    if (!label || pane.nameField) return;
    const { text, path } = displayedTitle(pane);
    const measure = path && textWidthFor(label);
    label.style.inlineSize = path ? Math.ceil(measure(text)) + 'px' : '';
    setText(label, path ? fitDirectory(text, label.clientWidth, measure) : text);
    label.toggleAttribute('data-directory', !!path);
    if (path) label.title = path;
    else label.removeAttribute('title');
  }

  function renamePane(pane) {
    if (pane.nameField) return pane.nameField.focus();
    actions.select(pane);
    pane.titleLabel.style.inlineSize = '';
    const { field } = inlineRename(h, pane.titleLabel, {
      value: rowOf(pane.id)?.custom_name ?? displayedTitle(pane).text, maxLength: 64, name: t('terminal.rename_pane'),
      submit(name) {
        pane.terminal.rename(name);
      },
      done: () => {
        pane.nameField = undefined;
        renderPaneTitle(pane);
      },
    });
    pane.nameField = field;
    field.addEventListener('keydown', (event) => {
      if (event.defaultPrevented && actions.focused() === pane) pane.term?.focus();
    });
    field.focus();
    field.select();
  }

  function createPaneActions(pane) {
    const button = (id, icon, run) => {
      const action = h('button', {
        class: 'btn on-dark icon inline', type: 'button', 'data-pane-action': id, 'data-keyboard-focus': true,
      }, svg(ICONS[icon]));
      if (run) action.onclick = run;
      return action;
    };
    const right = button('right', 'splitRight', () => actions.open({ direction: 'right', pane }));
    const down = button('down', 'splitDown', () => actions.open({ direction: 'down', pane }));
    const split = button('split_pane', 'splitRight');
    const more = button('pane_more', 'more');
    const zoom = button('zoom_pane', 'zoomPane', () => actions.zoom(pane));
    zoom.append(svg(ICONS.restorePane));
    const close = button('close_pane', 'closeThin', () => actions.close(pane));
    const options = { floating: 'top-layer', className: 'menu-scroll', keyboard: true };
    const directions = dropdown('pane-split:' + pane.id, split, (item) => paneSplitItems(item, pane), options);
    directions.el.classList.add('pane-split-picker');
    const extra = dropdown('pane-more:' + pane.id, more, (item, submenu) =>
      getComputedStyle(pane.actions.el).getPropertyValue('--pane-actions-overflow').trim() === '1'
        ? paneLayoutItems(item, submenu, pane) : paneMoreItems(item, submenu, pane), options);
    if (env.paneMounted) holdToOpen(pane.label, extra, {
      touchOnly: true, allows: (event) => event.pointerType === 'touch' && !event.target.closest('button'),
    });
    return { el: h('div', { class: 'terminal-actions' }, right, down, directions.el, extra.el, zoom, close),
      buttons: [right, down, split, more, zoom, close], close, zoom, menus: [directions, extra] };
  }

  function renderPaneHeading(pane, row) {
    if (!pane.titleLabel) {
      pane.icon = terminalAppIcon();
      pane.numberLabel = h('span', { class: 'pane-number' });
      pane.groupLabel = h('span', { class: 'pane-group', hidden: true });
      pane.titleLabel = h('bdi', { class: 'pane-title' });
      pane.shellTag = h('span', { class: 'tag terminal-shell-tag pane-shell' });
      pane.headingSize = new ResizeObserver(() => renderPaneTitle(pane));
      pane.headingSize.observe(pane.titleLabel);
      pane.actions = createPaneActions(pane);
      pane.label.append(pane.icon.el, h('span', { class: 'pane-identity' }, pane.titleLabel, pane.numberLabel), pane.groupLabel);
      pane.label.append(pane.shellTag, pane.actions.el);
    }
    const { buttons, close, zoom: zoomButton, menus } = pane.actions;
    const zoomed = actions.isZoomed(pane);
    zoomButton.hidden = !isSplit(actions.tabOf(pane));
    zoomButton.firstElementChild.toggleAttribute('hidden', zoomed);
    zoomButton.lastElementChild.toggleAttribute('hidden', !zoomed);
    close.hidden = !env.releaseOnClose && !!busy(row);
    for (const button of buttons) {
      const action = button.dataset.paneAction;
      const label = action === 'zoom_pane' ? zoomAction(pane) : action;
      setAttr(button, 'aria-label', actions.name(label));
      setAttr(button, 'title', actions.title(label, action));
    }
    setText(pane.numberLabel, terminalNumber(row ?? pane));
    setText(pane.shellTag, pane.shell ?? row?.shell);
    pane.shellTag.hidden = !pane.shellTag.textContent;
    setAttr(pane.shellTag, 'title', pane.shellTag.textContent || null);
    pane.icon.update(cards.iconOf(row ?? { id: pane.id }));
    cards.groupLabel(pane.groupLabel, row?.group);
    for (const menu of menus) menu.refresh();
    renderPaneTitle(pane);
  }

  function paneSplitItems(item, pane) {
    return ['right', 'down'].map((action) => actions.item(item, action, () => actions.run(action, pane)));
  }

  function paneMoreItems(item, submenu, pane) {
    const tab = actions.tabOf(pane);
    const others = actions.tabs().filter((entry) => entry !== tab);
    return [
      item(t('terminal.rename_pane'), () => renamePane(pane), { disabled: !pane.terminal.bound }),
      submenu(t('terminal.merge_pane'), (choice) => others.map((entry) => choice(actions.tabLabel(leaves(entry.tree), entry.focus), () => {
        actions.move({ type: 'move-to-tab', id: pane.id, tab: entry.id });
      })), { disabled: !others.length, popover: false }),
      item(t('terminal.detach_pane'), () => actions.move({ type: 'move-to-new-tab', id: pane.id }),
        { disabled: !isSplit(tab) }),
      ...env.terminalItems?.(rowOf(pane.id), item, pane, () => actions.close(pane)) ?? [],
    ];
  }

  function paneLayoutItems(item, submenu, pane) {
    return [
      ...paneSplitItems(item, pane),
      actions.item(item, zoomAction(pane), () => actions.zoom(pane), !isSplit(actions.tabOf(pane)), 'zoom_pane'),
      menuSeparator(), ...paneMoreItems(item, submenu, pane), menuSeparator(),
      actions.item(item, 'close_pane', () => actions.close(pane), !env.releaseOnClose && !!busy(rowOf(pane.id))),
    ];
  }

  const contextMenu = dropdown('terminal-context', null, (item, submenu) => {
    const pane = menuPane;
    const entry = (action, disabled) => actions.item(item, action, () => actions.run(action, pane), disabled);
    return [
      ...env.selectionItems?.(pane, item) ?? [],
      entry('copy', !pane.term.hasSelection()), entry('paste'), entry('search'), menuSeparator(),
      ...paneLayoutItems(item, submenu, pane),
    ];
  }, { className: 'menu-scroll' });
  contextMenu.el.id = 'terminal-context-menu';
  root.append(contextMenu.el);

  return {
    create, remove, update, fit, applyPreferences, renderPaneTitle, renderPaneHeading,
    relabel(pane) {
      if (pane.term) pane.term.options.fontFamily = terminalFont(prefs().family, pane.shippedFont);
      if (pane.opening) updateNotices(pane);
    },
    copy(pane) {
      const text = pane?.term?.getSelection();
      if (text) env.copy(text);
    },
    paste(pane) {
      if (pane?.terminal.running) env.paste(pane.terminal, (text) => pane.term.paste(text));
    },
    showSearch(pane, area) {
      if (pane?.touch?.terminalVisible) pane.touch.openSearch();
      else if (pane?.term && !pane.screen.inert) search.open(pane.term, area);
    },
  };
}
