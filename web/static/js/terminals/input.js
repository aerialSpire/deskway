import { byId as $, h } from '../dom.js';
import { spinner } from '../ui/controls.js';
import { Keyboard, terminalKeyboardSink } from '../views/session/keyboard.js';
import { OnscreenKeyboard } from '../views/session/onscreen-keyboard.js';
import { TouchTerminal } from '../ui/terminal/touch-terminal.js';
import { TerminalNotices } from '../ui/terminal/terminal-notices.js';
import { noteCard } from '../ui/progress.js';

export function terminalInput({ root, source, files, workspace, signal }) {
  const stage = $('pane-area');
  stage.tabIndex = -1;
  stage.dataset.typingTarget = '';
  const stack = root.querySelector('.shell-notes');
  const mounted = new Map();
  const idleSink = { send: () => false };
  let pane, sinkView, portrait = false, active = false;
  const touch = () => active && (portrait || document.documentElement.hasAttribute('data-touch'));
  const targetPane = () => pane;
  const target = () => pane?.touch;
  const blocked = () => !pane?.touch?.revealed || !pane.terminal.running || pane.screen.inert;
  const content = () => ({ keyboardSurface: touch() && pane?.screen, keyboardInput: target(), searchFocused: target()?.searchFocused });
  const osk = new OnscreenKeyboard({ stage, stack, root: () => root, deviceId: 'terminals',
    mac: () => pane?.terminal.link.device.os === 'macos', keyboard: () => keyboard, content,
    blocked, ready: () => !blocked(), note: files.notify, transfers: () => access()?.transfers, layout,
    placeSurface: ({ stage, bottom }) => {
      if (!portrait && !osk.expanded && !osk.compose.opened) bottom = stage.bottom;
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
    osk.pad?.toggleAttribute('data-landscape-closed', !portrait && !osk.expanded);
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
  const observer = new MutationObserver(updateMode);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-touch'] });
  signal.addEventListener('abort', () => { observer.disconnect(); keyboard.destroy(); }, { once: true });
  window.addEventListener('blur', () => { osk.release(); keyboard.release(); }, { signal });

  return {
    button: osk.button,
    get orientation() { return osk.orientation(); },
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
      ({ portrait, active } = options);
      if (sinkView !== target()) {
        sinkView = target();
        keyboard.sink = sinkView ? terminalKeyboardSink(sinkView) : idleSink;
      }
      updateMode();
    },
    create(pane, { fit, choose, retry, take }) {
      const { terminal, screen } = pane;
      const link = terminal.link;
      const row = () => source.rows.find(({ id }) => id === pane.id);
      const shown = () => pane.el.isConnected && !screen.inert
        && (!root.dataset.portraitView || (active && pane === targetPane()));
      const view = new TouchTerminal({
        root, stage, screen, el: screen.parentElement, fit, terminal, shown,
        osk: () => osk, keyboard: () => keyboard, os: () => link.device.os,
        visible: () => active && target() === view && touch(),
        blocked: () => !view.revealed || !terminal.running || screen.inert,
        searchable: () => terminal.running && view.revealed && !screen.inert,
        context: () => terminal.running ? pane.id : undefined,
        imageAccess: () => true, files: () => files.access(link.device.id),
        canUsePaths: () => terminal.attached && link.channel?.allowed && !!row(),
        usePath: (action, path) => files.usePath(row(), action, path),
        canOpenUrl: () => true, openUrl: (url) => window.open(url.href, '_blank', 'noopener,noreferrer'),
        note: files.notify, saveFont: (size) => workspace().setSize(size),
        scrolled: () => view.notices.updateEarlier(), wrote: () => view.notices.updateEarlier(),
      });
      const stack = h('div', { class: 'stack pane-terminal-notes' });
      const waiting = noteCard('terminal-opening');
      waiting.hidden = true;
      view.el.append(stack, waiting);
      view.notices = new TerminalNotices({ stack, stream: terminal, view, choose, retry, take,
        opening: {
          parent: () => shown() && view.el,
          current: () => !waiting.hidden,
          show(content, _parent, { busy }) {
            waiting.hidden = false;
            waiting.replaceChildren(...(busy ? [spinner(), content] : [content]));
          },
          hide: () => { waiting.hidden = true; },
        },
      });
      view.bind();
      mounted.set(pane, { view });
      return view;
    },
    mount(pane, mouseLinks) {
      const entry = mounted.get(pane);
      entry.localLinks?.dispose();
      const { view } = entry;
      let mouse;
      entry.localLinks = {
        install() { mouse ??= mouseLinks(); },
        dispose() { mouse?.dispose(); mouse = undefined; },
      };
      if (!touch()) entry.localLinks.install();
      view.useTouch(false);
      view.font = pane.term.options.fontSize;
      view.useEmulator(pane.term, { touch: touch() });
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
