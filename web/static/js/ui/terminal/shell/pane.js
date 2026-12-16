import { fitTerminal, mountTerminal, terminalRenderer } from '../terminal-emulator.js';
import { pasteRuns } from '../terminal-paste.js';
import { h, svg } from '../../../core/dom.js';
import { ICONS } from '../../controls.js';
import { t } from '../../../core/i18n.js';
import { terminalFont } from '../terminal-font.js';
import { terminalKeyOverride } from '../terminal-keys.js';
import { TerminalOpening } from '../terminal-opening.js';
import { installTerminalLinks } from '../terminal-interaction.js';
import { holdToOpen } from '../../hold-menu.js';
import { chooseOne } from '../../choice-dialog.js';
import { dropdown, menuSeparator } from '../../menu.js';
import { setAttr, setText } from '../../dom-update.js';
import { noteButton, noteCard } from '../../progress.js';
import { isSplit, leaves } from './layout.js';
import { fitDirectory, inlineRename, textWidthFor } from './title.js';
import { terminalAppIcon, terminalNumber } from './card.js';
import { onPaneHeading } from './drag.js';
import { paintTerminalGutters } from './gutters.js';

const encoder = new TextEncoder();
export const searchLabels = () => ({ search: t('terminal.search'), previous: t('terminal.previous'),
  next: t('terminal.next'), close: t('common.close') });

function bufferPicture(term) {
  const buffer = term.buffer.active;
  return Array.from({ length: term.rows }, (_, index) =>
    buffer.getLine(buffer.viewportY + index)?.translateToString(true) ?? '').join('\n');
}

function holderCard(choose) {
  const text = h('span', { class: 'text' });
  const button = noteButton({ class: 'primary', onclick: choose });
  const el = noteCard('terminal-holder', text, button);
  el.hidden = true;
  return { el, button, show(holder) {
    el.hidden = !holder;
    if (!holder) return;
    setText(text, t('terminal.in_use', { device: holder }));
    setText(button, t('terminal.continue_here'));
  } };
}

function localTerminalLinks(screen, term, env) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  const bubble = { signal: listeners.signal };
  const grid = term.element.querySelector('.xterm-screen');
  let press;
  const provider = installTerminalLinks(term, (event, link) => {
    if (!press || event.button !== 0 || event.detail !== 1) return;
    press = null;
    event.preventDefault();
    env.openLink(link, event);
  });
  // Where the page can ask what to do with a link, the right button asks.
  if (env.askLink) screen.addEventListener('contextmenu', (event) => {
    if (!event.shiftKey && term.modes.mouseTrackingMode !== 'none') return;
    const link = provider.linkAt(event);
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    env.askLink(link, event);
  }, options);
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
  // A click can beat xterm's asynchronous hover lookup. xterm clears press when
  // it already handled mouseup. Never take a drag or a program's mouse report.
  grid.addEventListener('click', event => {
    if (!press || event.button !== 0 || event.detail !== 1 || term.hasSelection()
        || term.modes.mouseTrackingMode !== 'none') return;
    press = null;
    const link = provider.linkAt(event);
    if (link) env.openLink(link, event);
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
    makeLink: provider.makeLink,
    dispose() {
      listeners.abort();
      provider.dispose();
    },
  };
}

export function terminalPanes({ source, env, root, sample, prefs, rowOf, describeTitle, cards, search, actions }) {
  let menuPane;
  const pictures = new Map();
  const picture = (id, pane) => pane?.drawn ? bufferPicture(pane.term) : pictures.get(id);
  function remember(pane) {
    if (pane.drawn) pictures.set(pane.id, bufferPicture(pane.term));
  }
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
    remember(pane);
    pane.drawn = pane.written = false;
    const previous = pictures.get(pane.id);
    pane.picture.hidden = previous === undefined;
    setText(pane.picture, previous ?? '');
    if (search.term === pane.term) search.close();
    pane.terminalLinks?.dispose();
    const dimensions = pane.touch && pane.term ? { rows: pane.term.rows, cols: pane.term.cols } : undefined;
    pane.touch?.closeTerminalTools();
    pane.term?.dispose();
    const { term, fitter, commands } = mountTerminal(pane.screen, { family: prefs().family, shippedFont: pane.shippedFont,
      size: prefs().size, scrollback: prefs().scrollback, screenReader: prefs().screenReader, dimensions, paletteRoot: document.body,
      scrollbar: true, rightClickSelectsWord: false, WebglAddon: pane.WebglAddon,
      programCopy: { live: () => pane.term === term && pane.terminal.running, copy: (text) => env.programCopy(pane, text) },
    });
    sample.style.fontFamily = term.options.fontFamily;
    paintTerminalGutters(term);
    Object.assign(pane, { term, fit: fitter, commands, terminalLinks: undefined });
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
    // The browser's own paste into the terminal (a menu, Cmd+V): lines that would each run are asked about first.
    term.textarea.addEventListener('paste', (event) => {
      const text = event.clipboardData?.getData('text/plain');
      if (!text || !pasteRuns(term, text)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      actions.confirmPaste(term, text, (value) => term.paste(value));
    }, { capture: true });
    if (!pane.touch) {
      term.onData((value) => pane.terminal?.send(encoder.encode(value)));
      term.onBinary((value) => pane.terminal?.send(Uint8Array.from(value, (char) => char.charCodeAt(0))));
    }
    fit(pane);
    return { rows: term.rows, cols: term.cols };
  }

  function create(id, target, events) {
    const label = h('div', { class: 'pane-label' });
    const holder = holderCard(() => pane.terminal.choose());
    const screen = h('div', { class: 'emulator' });
    const preview = h('pre', { class: 'terminal-picture', 'aria-hidden': 'true', hidden: !pictures.has(id) }, pictures.get(id));
    const el = h('section', { class: 'pane' }, label, h('div', { class: 'pane-body' }, screen, preview, holder.el));
    const pane = { id, target, provisional: !!target, el, label, screen, picture: preview, holderCard: holder,
      insertLayers: (...layers) => screen.after(...layers) };
    screen.addEventListener('focusin', () => events.seen(pane));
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
      if (event.button !== 2 || event.pointerType === 'touch' || !pane.term || !pane.id ||
          (pane.term.modes.mouseTrackingMode !== 'none' && !event.shiftKey)) return;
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
    pane.terminal = source.open({ id: target ? null : id, group: target?.group, dir: target?.dir, computer: target?.computer,
      shown: () => pane.el.isConnected, size: prepare });
    pane.touch = env.paneCreated?.(pane, {
      fit: () => fit(pane), retry: () => pane.terminal.retry(), choose: () => env.chooseTerminal(pane),
    });
    if (!pane.touch) pane.opening = new TerminalOpening({ parent: () => pane.el.isConnected && screen.parentElement });
    let anchor;
    function reveal() {
      const { terminal, term } = pane;
      if (pane.drawn || !terminal.running || !term || (!pane.written && !preview.hidden)) return;
      const current = terminal.attachment;
      if (pane.revealing === current) return;
      pane.revealing = current;
      const ready = () => {
        pane.drawn = true;
        preview.hidden = true;
        if (pane.touch) events.changed(pane, 'attached');
        else events.seen(pane);
      };
      if (pane.touch) pane.touch.revealOutput(terminal, anchor, ready);
      else {
        const render = term.onRender(() => {
          render.dispose();
          if (!pane.closed && terminal.drawnFrame(current)) ready();
        });
        term.refresh(0, term.rows - 1);
      }
    }
    pane.terminal.on({
      reset() { pane.touch?.notices.showStatus(); },
      leaving() { pane.touch?.closeTerminalTools(); },
      drain(done) { return pane.touch?.drainOutput(done); },
      changed() {
        if (pane.closed) return;
        updateNotices(pane);
        if (pane.touch) events.changed(pane, 'progress');
      },
      choose() { env.chooseTerminal(pane); },
      bound(result) {
        pane.provisional = false;
        pane.number = result.number;
        pane.shell = result.shell;
        events.bound(pane, result.id);
      },
      attached(historyAnchor) {
        anchor = historyAnchor;
        clearError(pane);
        fit(pane);
        // It can be closed and typed into from now on, before its first frame.
        if (!pane.touch) events.changed(pane, 'attached');
        reveal();
      },
      typing(holder, useHere) { events.typing(pane, holder, useHere); },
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
        const term = pane.term;
        const written = () => {
          if (pane.term === term) pane.written = true;
          done();
          reveal();
        };
        if (pane.touch) pane.touch.writeOutput(bytes, written);
        else term.write(bytes, written);
      },
      sendUnavailable() {
        pane.sendNotice?.remove();
        const notice = pane.sendNotice = paneNotice(pane, t('terminal.send_unavailable'));
        setTimeout(() => { notice.remove(); fit(pane); }, 4000);
      },
    });
    return pane;
  }

  function updateNotices(pane) {
    const { held, holder } = pane.terminal;
    pane.screen.inert = held || !!pane.blocked;
    pane.el.toggleAttribute('data-held', held && !pane.blocked);
    pane.holderCard.show(pane.blocked ? undefined : holder);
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
    remember(pane);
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
    const unavailable = pane.screen.inert;
    pane.blocked = env.updatePane?.(pane, row);
    updateNotices(pane);
    const regained = unavailable && !pane.screen.inert;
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
    pane.term.options.screenReaderMode = prefs().screenReader;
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
    const button = (id, icon, onclick) => h('button', {
      class: 'btn on-dark icon inline', type: 'button', 'data-keyboard-focus': true, 'data-pane-action': id, onclick,
    }, svg(ICONS[icon]));
    const right = button('right', 'splitRight', () => actions.open({ direction: 'right', pane }));
    const down = button('down', 'splitDown', () => actions.open({ direction: 'down', pane }));
    const split = button('split_pane', 'splitRight');
    const more = button('pane_more', 'more');
    const popout = env.popout ? [button('popout', 'popout', () => env.popout(pane))] : [];
    const zoom = button('zoom_pane', 'zoomPane', () => actions.zoom(pane));
    zoom.append(svg(ICONS.restorePane));
    const close = button('close_pane', 'closeThin', () => actions.close(pane));
    const options = { className: 'menu-scroll', keyboard: true };
    const directions = dropdown('pane-split:' + pane.id, split, (item) => paneSplitItems(item, pane), options);
    directions.el.classList.add('pane-split-picker');
    const extra = dropdown('pane-more:' + pane.id, more, (item, heading) =>
      getComputedStyle(pane.actions.el).getPropertyValue('--pane-actions-overflow').trim() === '1'
        ? paneLayoutItems(item, heading, pane) : paneMoreItems(item, heading, pane), options);
    if (env.paneMounted) holdToOpen(pane.label, extra, {
      touchOnly: true, keyboard: true, allows: (event) => !event.target.closest('button, input, .menu'),
    });
    return { el: h('div', { class: 'terminal-actions' }, right, down, directions.el, extra.el, ...popout, zoom, close),
      buttons: [right, down, split, more, ...popout, zoom, close], close, zoom, menus: [directions, extra] };
  }

  function renderPaneHeading(pane, row) {
    if (!pane.titleLabel) {
      pane.icon = terminalAppIcon();
      pane.numberLabel = h('span', { class: 'pane-number' });
      pane.groupLabel = h('span', { class: 'pane-group', hidden: true });
      pane.titleLabel = h('bdi', { class: 'pane-title' });
      pane.computerTag = env.computerTag?.(pane);
      pane.shellTag = h('span', { class: 'tag terminal-shell-tag pane-shell' });
      pane.headingSize = new ResizeObserver(() => renderPaneTitle(pane));
      pane.headingSize.observe(pane.titleLabel);
      pane.actions = createPaneActions(pane);
      pane.label.append(pane.icon.el, h('span', { class: 'pane-identity' }, pane.titleLabel, pane.numberLabel), pane.groupLabel);
      if (pane.computerTag) pane.label.append(pane.computerTag);
      pane.label.append(pane.shellTag, pane.actions.el);
    }
    const { buttons, zoom: zoomButton, menus } = pane.actions;
    const zoomed = actions.isZoomed(pane);
    zoomButton.hidden = !isSplit(actions.tabOf(pane));
    zoomButton.firstElementChild.toggleAttribute('hidden', zoomed);
    zoomButton.lastElementChild.toggleAttribute('hidden', !zoomed);
    env.labelComputer?.(pane.computerTag, row);
    for (const button of buttons) {
      const action = button.dataset.paneAction;
      if (action === 'popout') button.disabled = !!pane.provisional;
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

  function paneMoreItems(item, heading, pane, tabMenu = false) {
    const tab = actions.tabOf(pane);
    const others = actions.tabs().filter((entry) => entry !== tab);
    return [
      item(t('terminal.rename_pane'), () => renamePane(pane), { disabled: !pane.terminal.bound }),
      // The tab to merge into is one of possibly many: chosen in a dialog.
      item(t('terminal.merge_pane'), () => void chooseOne({ heading: t('terminal.merge_pane'), cancelLabel: t('common.cancel'),
        rows: () => others.map((entry) => ({ id: entry.id, name: actions.tabLabel(leaves(entry.tree), entry.focus).textContent })) })
        .then((tab) => { if (tab !== undefined) actions.move({ type: 'move-to-tab', id: pane.id, tab }); }), { disabled: !others.length }),
      item(t('terminal.detach_pane'), () => actions.move({ type: 'move-to-new-tab', id: pane.id }),
        { disabled: !isSplit(tab) }),
      ...(tabMenu ? [menuSeparator(), ...env.terminalViews(rowOf(pane.id), item)]
        : env.terminalItems?.(rowOf(pane.id), item, pane, () => actions.close(pane)) ?? []),
    ];
  }

  function paneLayoutItems(item, heading, pane) {
    return [
      ...paneSplitItems(item, pane),
      actions.item(item, zoomAction(pane), () => actions.zoom(pane), !isSplit(actions.tabOf(pane)), 'zoom_pane'),
      menuSeparator(), ...paneMoreItems(item, heading, pane), menuSeparator(),
      actions.item(item, 'close_pane', () => actions.close(pane)),
    ];
  }

  const contextMenu = dropdown('terminal-context', null, (item, heading) => {
    const pane = menuPane;
    const entry = (action, disabled) => actions.item(item, action, () => actions.run(action, pane), disabled);
    return [
      ...env.selectionItems?.(pane, item) ?? [],
      entry('copy', !pane.term.hasSelection()), entry('paste'), entry('search'),
      item(t('terminal.select_all'), () => pane.term.selectAll()), menuSeparator(),
      ...paneLayoutItems(item, heading, pane),
    ];
  }, { className: 'menu-scroll', keyboard: true });
  contextMenu.el.id = 'terminal-context-menu';
  root.append(contextMenu.el);

  return {
    create, remove, update, fit, picture, applyPreferences, renderPaneTitle, renderPaneHeading,
    tabItems(item, heading, pane) {
      return [...paneSplitItems(item, pane), menuSeparator(), ...paneMoreItems(item, heading, pane, true)];
    },
    prunePictures(live) { for (const id of pictures.keys()) if (!live.has(id)) pictures.delete(id); },
    relabel(pane) {
      if (pane.term) pane.term.options.fontFamily = terminalFont(prefs().family, pane.shippedFont);
      if (pane.opening) updateNotices(pane);
    },
    copy(pane) {
      const text = pane?.term?.getSelection();
      if (text) env.copy(text);
    },
    paste(pane) {
      if (pane?.terminal.running) env.paste(pane.terminal, (text) => actions.confirmPaste(pane.term, text, (value) => pane.term.paste(value)));
    },
    showSearch(pane, area) {
      if (pane?.touch?.terminalVisible) pane.touch.openSearch();
      else if (pane?.term && !pane.screen.inert) search.open(pane.term, area);
    },
  };
}
