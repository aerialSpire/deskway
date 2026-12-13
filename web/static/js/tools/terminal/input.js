import { byId as $, h } from '../../core/dom.js';
import { Keyboard, terminalKeyboardSink } from '../../ui/input/keyboard.js';
import { OnscreenKeyboard } from '../../ui/input/onscreen-keyboard.js';
import { TouchTerminal } from '../../ui/terminal/touch-terminal.js';
import { installPathLinks } from './path-links.js';
import { toast } from '../../ui/toast.js';
import { TerminalNotices } from '../../ui/terminal/terminal-notices.js';
import { TerminalSearch } from '../../ui/terminal/terminal-search.js';

export function terminalInput({ root, source, files, links, orientation, workspace, signal }) {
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
        view.closeTerminalTools();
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
  // Worked with the mouse, files pasted into a terminal go to it as with the keyboard bar's Send files.
  stage.addEventListener('paste', (event) => {
    if (touch() || !event.clipboardData?.files?.length || !osk.images.fromClipboard(event.clipboardData)) return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });
  const observer = new MutationObserver(updateMode);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-touch'] });
  signal.addEventListener('abort', () => { observer.disconnect(); keyboard.destroy(); }, { once: true });
  window.addEventListener('blur', () => { osk.release(); keyboard.release(); }, { signal });

  return {
    button: osk.button,
    shortcutTarget: (target) => target === keyboard.box || target === osk.typer,
    get keyboardOpen() { return osk.expanded || osk.compose.opened; },
    closeKeyboard() { if (osk.compose.opened) osk.compose.close(true); else osk.toggle(false); },
    // Files for the terminal in focus, as if picked: uploaded, then their paths typed.
    filesReady(expected) { return active && pane === expected && !!target()?.imagesReady; },
    sendFiles(files) { void osk.images.send(files); },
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
        takesFiles: () => active && target() === view && !screen.inert,
        blocked: () => !view.revealed || !terminal.canType || screen.inert,
        searchable: () => view.revealed && !screen.inert,
        context: () => terminal.canType ? pane.id : undefined,
        imageAccess: () => true, files: () => files.access(link.device.id),
        canUsePaths: () => terminal.attached && link.channel?.allowed && !!row(),
        usePath: (action, path) => files.usePath(row(), action, path),
        linkChoices: (link) => links.choices(link, row()),
        note: toast, saveFont: (size) => workspace().setSize(size),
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
      // With the mouse, the paths the computer finds are links too: a file's preview, a folder, in the layer.
      const pathLinks = () => installPathLinks(pane.term, {
        resolve: (text) => (row() && pane.terminal.attached ? files.resolvePath(row(), text) : Promise.resolve(null)),
        open: (text, item) => files.usePath(row(), item.kind === 'file' && item.row?.preview ? 'preview' : 'reveal', text, item),
      });
      entry.localLinks = {
        install() { mouse ??= mouseLinks(); paths ??= pathLinks(); },
        dispose() { mouse?.dispose(); paths?.dispose(); mouse = paths = undefined; },
      };
      if (!touch()) entry.localLinks.install();
      view.useTouch(false);
      view.font = pane.term.options.fontSize;
      view.useEmulator(pane.term, { touch: touch(), Search: TerminalSearch });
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
