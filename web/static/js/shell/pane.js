import { Terminal } from '../../vendor/xterm.mjs';
import { FitAddon } from '../../vendor/addon-fit.mjs';
import { h, ICONS, svg } from '../dom.js';
import { t } from '../i18n.js';
import { loadTerminalFont, terminalFont } from '../terminal-font.js';
import { TerminalImeAnchor } from '../terminal-ime-anchor.js';
import { enableUnicode11 } from '../terminal-unicode.js';
import { installTerminalLinks } from '../session/terminal-interaction.js';
import { dropdown, menuSeparator } from '../views/menu.js';
import { setAttr, setText } from '../terminal-groups.js';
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

export function terminalPanes({ source, env, sample, prefs, rowOf, describeTitle, cards, search, actions }) {
  let menuPane;
  const zoomAction = (pane) => actions.isZoomed(pane) ? 'zoom_pane_out' : 'zoom_pane_in';
  function fit(pane) {
    if (!pane.screen.clientWidth || !pane.screen.clientHeight || !pane.fit) return;
    pane.fit.fit();
    pane.terminal?.resize({ rows: pane.term.rows, cols: pane.term.cols });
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
    pane.term?.dispose();
    // Read the Shell palette even when a new pane is mounted before it enters the document.
    const css = getComputedStyle(document.body);
    const color = (name) => css.getPropertyValue(name).trim();
    const fontFamily = terminalFont(prefs().family, pane.shippedFont);
    sample.style.fontFamily = fontFamily;
    const term = new Terminal({
      allowProposedApi: true,
      scrollback: prefs().scrollback, fontFamily, fontSize: prefs().size, rightClickSelectsWord: false,
      theme: { background: color('--screen'), foreground: color('--dark-ink'), cursor: color('--dark-ink'),
        selectionBackground: color('--dark-key-down'), scrollbarSliderBackground: color('--dark-key'),
        scrollbarSliderHoverBackground: color('--dark-key-down'), scrollbarSliderActiveBackground: color('--dark-quiet') },
    });
    const fitter = new FitAddon();
    term.loadAddon(fitter);
    enableUnicode11(term);
    term.open(pane.screen);
    paintTerminalGutters(term);
    term.loadAddon(new TerminalImeAnchor());
    Object.assign(pane, { term, fit: fitter, terminalLinks: localTerminalLinks(pane.screen, term, env) });
    term.onSelectionChange(() => { if (menuPane === pane) contextMenu.refresh(); });
    term.onData((value) => pane.terminal?.send(encoder.encode(value)));
    term.onBinary((value) => pane.terminal?.send(Uint8Array.from(value, (char) => char.charCodeAt(0))));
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
    const pane = { id, target, provisional: id === null, el, label, screen, overlay, who, button };
    screen.addEventListener('focusin', () => {
      pane.terminal.seen();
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
      if (event.button !== 2 || !pane.term || !pane.id || pane.term.modes.mouseTrackingMode !== 'none') return;
      actions.select(pane);
      pane.term.focus();
      menuPane = pane;
      contextMenu.open({ x: event.clientX, y: event.clientY });
    });

    function prepare({ current } = {}) {
      if (!current) return mount(pane);
      return loadTerminalFont().then((font) => {
        if (!current()) return;
        pane.shippedFont = font;
        return mount(pane);
      });
    }
    pane.terminal = source.open({ id: target ? null : id, group: target?.group, size: prepare });
    pane.terminal.on({
      bound(result) {
        pane.provisional = false;
        pane.number = result.number;
        pane.shell = result.shell;
        events.bound(pane, result.id);
        if (pane.takeOnBind) { pane.takeOnBind = false; actions.take(pane); }
      },
      attached() {
        clearError(pane);
        fit(pane);
        events.changed(pane, 'attached');
      },
      taken() { clearError(pane); events.ended(pane, 'taken'); },
      ended() { clearError(pane); events.ended(pane); },
      disconnected() { if (!pane.errorNotice) events.ended(pane, 'disconnected'); },
      failed(why) {
        pane.errorNotice?.remove();
        pane.retryButton = h('button', { class: 'btn compact', type: 'button' }, t('local.retry'));
        pane.retryButton.onclick = () => actions.retry(pane);
        const close = h('button', { class: 'btn compact', type: 'button' }, t('terminal.close_error_pane'));
        close.onclick = () => actions.close(pane);
        const key = { open: 'terminal.open_refused', start: 'terminal.start_failed', close: 'terminal.close_failed', busy: 'terminal.pipe_busy' }[why];
        pane.errorNotice = paneNotice(pane, t(key ?? 'terminal.open_failed'), [pane.retryButton, close]);
        events.changed(pane, 'failed');
      },
      output(bytes, done) { pane.term.write(bytes, done); },
      sendUnavailable() {
        pane.sendNotice?.remove();
        const notice = pane.sendNotice = paneNotice(pane, t('terminal.send_unavailable'));
        setTimeout(() => { notice.remove(); fit(pane); }, 4000);
      },
    });
    return pane;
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
    pane.terminal.close();
    pane.terminalLinks?.dispose();
    pane.term?.dispose();
    pane.headingSize?.disconnect();
    pane.el.remove();
  }

  function update(pane, row, visible) {
    pane.el.dataset.paneId = pane.id;
    const taken = !!busy(row);
    const regained = pane.screen.inert && !taken;
    pane.screen.inert = taken;
    pane.overlay.hidden = !taken;
    pane.who.textContent = row ? t('terminal.window_using', { device: row.name, id: row.number }) : '';
    pane.button.textContent = t('terminal.window_take');
    pane.label.hidden = !visible;
    if (visible) renderPaneHeading(pane, row);
    return regained;
  }

  function applyPreferences(pane) {
    renderPaneTitle(pane);
    if (!pane.term) return;
    pane.term.options.fontFamily = terminalFont(prefs().family, pane.shippedFont);
    pane.term.options.fontSize = prefs().size;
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
    const right = button('right', 'splitRight', () => actions.open('right', pane));
    const down = button('down', 'splitDown', () => actions.open('down', pane));
    const split = button('split_pane', 'splitRight');
    const more = button('pane_more', 'moreThin');
    const zoom = button('zoom_pane', 'zoomPane', () => actions.zoom(pane));
    zoom.append(svg(ICONS.restorePane));
    const close = button('close_pane', 'closeThin', () => actions.close(pane));
    const options = { floating: 'top-layer', className: 'menu-scroll', keyboard: true };
    const directions = dropdown('pane-split:' + pane.id, split, (item) => paneSplitItems(item, pane), options);
    directions.el.classList.add('pane-split-picker');
    const extra = dropdown('pane-more:' + pane.id, more, (item, submenu) =>
      getComputedStyle(pane.actions.el).getPropertyValue('--pane-actions-overflow').trim() === '1'
        ? paneLayoutItems(item, submenu, pane) : paneMoreItems(item, submenu, pane), options);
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
      pane.label.append(pane.icon.el, h('span', { class: 'pane-identity' }, pane.titleLabel, pane.numberLabel),
        pane.groupLabel, pane.shellTag, pane.actions.el);
    }
    const { buttons, close, zoom: zoomButton, menus } = pane.actions;
    const zoomed = actions.isZoomed(pane);
    zoomButton.hidden = !isSplit(actions.tabOf(pane));
    zoomButton.firstElementChild.toggleAttribute('hidden', zoomed);
    zoomButton.lastElementChild.toggleAttribute('hidden', !zoomed);
    close.hidden = !!busy(row);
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
    const icon = cards.iconOf(row ?? { id: pane.id });
    pane.icon.update(icon.program, icon.tone);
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
      submenu(t('terminal.merge_pane'), (choice) => others.map((entry) => choice(actions.tabLabel(leaves(entry.tree)), () => {
        actions.move({ type: 'move-to-tab', id: pane.id, tab: entry.id });
      })), { disabled: !others.length, popover: false }),
      item(t('terminal.detach_pane'), () => actions.move({ type: 'move-to-new-tab', id: pane.id }),
        { disabled: !isSplit(tab) }),
    ];
  }

  function paneLayoutItems(item, submenu, pane) {
    return [
      ...paneSplitItems(item, pane),
      actions.item(item, zoomAction(pane), () => actions.zoom(pane), !isSplit(actions.tabOf(pane)), 'zoom_pane'),
      menuSeparator(), ...paneMoreItems(item, submenu, pane), menuSeparator(),
      actions.item(item, 'close_pane', () => actions.close(pane), !!busy(rowOf(pane.id))),
    ];
  }

  const contextMenu = dropdown('terminal-context', null, (item, submenu) => {
    const pane = menuPane;
    const entry = (action, disabled) => actions.item(item, action, () => actions.run(action, pane), disabled);
    return [
      entry('copy', !pane.term.hasSelection()), entry('paste'), entry('search'), menuSeparator(),
      ...paneLayoutItems(item, submenu, pane),
    ];
  }, { className: 'menu-scroll' });
  contextMenu.el.id = 'terminal-context-menu';
  document.body.append(contextMenu.el);

  return {
    create, remove, update, fit, applyPreferences, renderPaneTitle, renderPaneHeading,
    relabel(pane) {
      if (pane.term) pane.term.options.fontFamily = terminalFont(prefs().family, pane.shippedFont);
    },
    copy(pane) {
      const text = pane?.term?.getSelection();
      if (text) env.copy(text);
    },
    paste(pane) {
      if (pane?.terminal.running) env.paste(pane.terminal, (text) => pane.term.paste(text));
    },
    showSearch(pane, area) { if (pane?.term && !pane.screen.inert) search.open(pane.term, area); },
  };
}
