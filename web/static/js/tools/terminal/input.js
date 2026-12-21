import { byId as $, h } from '../../core/dom.js';
import { CONTROLLER_MAC } from '../../core/env.js';
import { t } from '../../core/i18n.js';
import { Keyboard, terminalKeyboardSink } from '../../ui/input/keyboard.js';
import { OnscreenKeyboard } from '../../ui/input/onscreen-keyboard.js';
import { TouchTerminal } from '../../ui/terminal/touch-terminal.js';
import { installPathLinks } from './path-links.js';
import { toast } from '../../ui/toast.js';
import { TerminalNotices } from '../../ui/terminal/terminal-notices.js';
import { commandBar, trackCommands } from './saved-commands.js';
import { TerminalSearch } from '../../ui/terminal/terminal-search.js';

export function terminalInput({ account, root, source, files, links, orientation, workspace, signal }) {
  const stage = $('pane-area');
  stage.tabIndex = -1;
  stage.dataset.typingTarget = '';
  const stack = root.querySelector('.shell-notes');
  const mounted = new Map();
  const idleSink = { send: () => false };
  let pane, sinkView, active = false;
  const portrait = () => orientation() === 'portrait';
  const touch = () => active && (portrait() || document.documentElement.hasAttribute('data-touch'));
  const targetPane = () => pane;
  const target = () => pane?.touch;
  const blocked = () => !pane?.touch?.revealed || !pane.terminal.canType || pane.screen.inert;
  const content = () => ({ keyboardSurface: touch() && pane?.screen, keyboardInput: target(), searchFocused: target()?.searchFocused });
  const osk = new OnscreenKeyboard({ stage, stack, root: () => root, deviceId: 'terminals',
    barActions: commandBar(account, target, blocked),
    mac: () => pane?.terminal.link.device.os === 'macos', keyboard: () => keyboard, content,
    blocked, ready: () => !blocked(), note: toast, transfers: () => access()?.transfers, layout, layoutOrientation: orientation,
    placeSurface: ({ stage, bottom }) => {
      if (!portrait() && !osk.expanded && !osk.compose.opened) bottom = stage.bottom;
      root.style.setProperty('--tool-keyboard-room', Math.max(0, stage.bottom - bottom) + 'px');
    } });
  const keyboard = new Keyboard({ stage, stack, sink: idleSink, textInput: osk.textInput, blocked,
    hardware: () => osk.noteHardwareKeyboard(), releaseAll: () => { osk.release(); keyboard.release(); },
    full: () => true, enabled: touch });
  keyboard.bind();
  osk.showManually(false);

  const desktopInput = event => active && !touch() && event.target === pane?.term?.textarea && !blocked();
  let pasteKey;
  stage.addEventListener('paste', event => {
    if (!desktopInput(event)) return;
    const ctrlV = pasteKey === event.target;
    pasteKey = undefined;
    if (!ctrlV && event.clipboardData?.getData('text/plain')) return;
    const sent = osk.images.fromClipboard(event.clipboardData);
    if (!sent && !ctrlV) return;
    event.preventDefault();
    event.stopPropagation();
    if (!sent) target().typeKey({ key: 'v', ctrl: true });
  }, { capture: true, signal });

  // Let the browser deliver Ctrl+V as a trusted paste, even without clipboard-read
  // permission or host program detection. Keep xterm from sending Ctrl+V as well.
  stage.addEventListener('keydown', event => {
    pasteKey = undefined;
    if (!desktopInput(event) || CONTROLLER_MAC || event.isComposing || event.shiftKey || event.metaKey
        || event.ctrlKey === event.altKey || event.key.toLowerCase() !== 'v') return;
    if (event.ctrlKey) {
      pasteKey = event.target;
      event.stopPropagation();
      return;
    }
    if (target().options.program() !== 'claude-code') return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) paste(pane.terminal, undefined, event);
  }, { capture: true, signal });
  window.addEventListener('keyup', () => { pasteKey = undefined; }, { signal });

  async function paste(terminal, insert, shortcut) {
    const attachment = terminal.attachment;
    const current = () => active && pane?.terminal === terminal && terminal.attachment === attachment && !blocked();
    try {
      const items = await navigator.clipboard.read?.();
      const text = items?.find(item => item.types.includes('text/plain'));
      const image = items?.find(item => item.types.includes('image/png'));
      if (image && (shortcut || !text)) {
        const blob = await image.getType('image/png');
        if (current()) osk.images.send([blob], true);
        return;
      }
      if (insert) {
        const value = text ? await (await text.getType('text/plain')).text() : await navigator.clipboard.readText();
        if (current()) insert(value);
      }
    } catch {
      if (current()) toast(t('clip.readDenied'));
    }
    if (shortcut && current()) target().typeKey({ key: shortcut.key, ctrl: shortcut.ctrlKey, alt: shortcut.altKey });
  }

  function access() {
    const id = pane?.terminal.link.device.id;
    return id && files.access(id);
  }

  function layout() {
    osk.layout();
    root.toggleAttribute('data-keyboard-open', osk.expanded || osk.compose.opened || osk.imeShown);
    osk.pad?.toggleAttribute('data-landscape-closed', !portrait() && !osk.expanded);
    if (!osk.keypad || !active) root.style.removeProperty('--tool-keyboard-room');
  }

  function updateMode() {
    for (const { view, localLinks } of mounted.values()) {
      if (!view.emulator) continue;
      const enabled = touch();
      if (enabled) {
        localLinks.dispose();
        view.useTouch(true);
      } else {
        if (view.interaction) view.closeTerminalTools();
        view.useTouch(false);
        localLinks.install();
      }
      view.emulator.textarea.inert = enabled;
    }
    osk.setAvailable(!!(pane && touch() && !blocked()));
    osk.keypad?.toggleAttribute('inert', blocked());
    osk.compose.setSending(!!pane?.terminal.channel?.slowInput);
    osk.refreshActions();
    layout();
  }
  const observer = new MutationObserver(updateMode);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-touch'] });
  signal.addEventListener('abort', () => { observer.disconnect(); keyboard.destroy(); }, { once: true });
  window.addEventListener('blur', () => { osk.release(); keyboard.release(); }, { signal });

  return {
    paste,
    shortcutTarget: (target) => target === keyboard.box || target === osk.typer,
    get keyboardOpen() { return osk.expanded || osk.compose.opened; },
    closeKeyboard() { if (osk.compose.opened) osk.compose.close(true); else osk.toggle(false); },
    focus(next, options) {
      const changed = pane !== next;
      if (changed) {
        osk.resetActions(target());
        osk.release();
        keyboard.release();
      }
      pane = next;
      ({ active } = options);
      if (sinkView !== target()) {
        sinkView = target();
        keyboard.sink = sinkView ? terminalKeyboardSink(sinkView) : idleSink;
      }
      updateMode();
    },
    create(pane, { fit, choose, retry }) {
      const { terminal, screen } = pane;
      const link = terminal.link;
      const row = () => source.rows.find(({ id }) => id === pane.id);
      const shown = () => pane.el.isConnected && !screen.inert
        && (!portrait() || (active && pane === targetPane()));
      const view = new TouchTerminal({
        root, stage, screen, el: screen.parentElement, fit, terminal, shown,
        osk: () => osk, keyboard: () => keyboard, os: () => link.device.os,
        program: () => row()?.program,
        visible: () => active && target() === view && touch(),
        tapToType() {
          if (portrait() || target() !== view || !touch() || blocked() || osk.compose.opened) return;
          // Focus the system input during the gesture. Keep an explicit keypad preference.
          if (!osk.expanded) osk.toggle(true);
          else if (osk.ime && !osk.imeStart && !osk.pendingIme) osk.focusIme();
        },
        blocked: () => !view.revealed || !terminal.canType || screen.inert,
        searchable: () => view.revealed && !screen.inert,
        context: () => terminal.canType ? pane.id : undefined,
        imageAccess: () => active && targetPane() === pane, files: () => files.access(link.device.id),
        waitForUpload: () => files.waitForUpload(link.device.id),
        canUsePaths: () => terminal.attached && link.channel?.allowed && !!row(),
        usePath: (action, path, tap) => tap
          ? links.open({ path, paths: tap.paths }, { row: row(), at: { x: tap.event.clientX, y: tap.event.clientY } })
          : files.usePath(row(), action, path),
        // Without an answer, a held path names the part as written.
        resolvePath: async (text) => {
          const found = row() && await files.resolvePath(row(), text);
          if (!found) throw { why: 'not_found' };
          return found;
        },
        linkChoices: (link) => links.choices(link, row()),
        note: toast, saveFont: (size) => workspace().setSize(size),
        confirmPaste: (term, text, paste) => workspace().confirmPaste(term, text, paste),
        scrolled: () => view.notices.updateEarlier(), wrote: () => view.notices.updateEarlier(),
      });
      const stack = h('div', { class: 'stack pane-terminal-notes' });
      view.el.append(stack);
      view.notices = new TerminalNotices({ stack, stream: terminal, view, choose, retry,
        opening: { parent: () => shown() && view.el },
      });
      terminal.on({ inputLost: (text) => osk.compose.appendDraft(pane.id, text) });
      view.bind();
      mounted.set(pane, { view });
      return view;
    },
    mount(pane, mouseLinks) {
      const entry = mounted.get(pane);
      entry.localLinks?.dispose();
      const { view } = entry;
      let mouse, paths;
      const row = () => source.rows.find(({ id }) => id === pane.id);
      // With the mouse, the paths the computer finds are links too: use the same opening policy as Files.
      const pathLinks = () => installPathLinks(pane.term, {
        resolve: (text) => (row() && pane.terminal.attached ? files.resolvePath(row(), text) : Promise.resolve(null)),
        context: () => [pane.terminal.attachment, row()?.cwd],
        makeLink: mouse.makeLink,
      });
      entry.localLinks = {
        install() { mouse ??= mouseLinks(); paths ??= pathLinks(); },
        dispose() { mouse?.dispose(); paths?.dispose(); mouse = paths = undefined; },
      };
      if (!touch()) entry.localLinks.install();
      view.useTouch(false);
      view.font = pane.term.options.fontSize;
      view.useEmulator(pane.term, { touch: touch(), Search: TerminalSearch });
      trackCommands(view, pane.term, pane.commands);
      view.setRevealPhase('pending');
      pane.term.textarea.inert = touch();
    },
    remove(pane) {
      mounted.get(pane)?.localLinks?.dispose();
      mounted.delete(pane);
    },
    layout,
  };
}
