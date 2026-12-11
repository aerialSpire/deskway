import { h } from '../../dom.js';
import { CONTROLLER_MAC, store } from '../../env.js';
import { t } from '../../i18n.js';
import { SCROLLBACK_KEY, scrollback } from './terminal-scrollback.js';
import { TerminalSearch } from './terminal-search.js';
import { DEFAULT_TEXT_SIZE, MAX_TEXT_SIZE, MIN_TEXT_SIZE, textSize } from './terminal-text-size.js';
import { stepper } from '../stepper.js';
import { MODIFIERS, eventModifiers, isModifier, modsOfCodes } from '../../key-modifiers.js';
import { terminalKey, terminalNativeKey } from './terminal-keys.js';
import { TerminalInteraction } from './terminal-interaction.js';
import { TerminalSelection } from './terminal-selection.js';

const encoder = new TextEncoder();
let imageNamePrefix;
let imageSequence = 0;
const COPY_OUTPUT_LIMIT = 16 * 1024 * 1024;

// Keep cache names distinct across batches in the same second.
function cacheFiles(prepared) {
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const prefix = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`
    + `-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  if (prefix !== imageNamePrefix) {
    imageNamePrefix = prefix;
    imageSequence = 0;
  }
  return prepared.map(({ blob, ext }) =>
    new File([blob], `${prefix}-${++imageSequence}.${ext}`, { type: blob.type }));
}

// The terminal supplies send(bytes) and resize({ rows, cols }). The surrounding view owns
// the attachment, availability and file access.
export class TouchTerminal {
  constructor(options) {
    this.options = options;
    this.onscreenCapsLock = false;
    const savedSize = Number(store.get('deskway.terminalTextSize'));
    this.font = options.font ?? (savedSize > 0 ? textSize(savedSize) : DEFAULT_TEXT_SIZE);
    this.screen = options.screen ?? h('div', { class: 'terminal-emulator' });
    this.el = options.el ?? h('div', { class: 'terminal-surface' }, this.screen);
  }

  get revealed() { return !!this.emulator && this.revealPhase === 'visible'; }

  setRevealPhase(phase) {
    this.revealPhase = phase;
    this.screen.classList.toggle('pending', phase === 'pending');
    this.screen.classList.toggle('unrendered', phase !== 'visible');
    this.options.scrolled?.();
  }

  revealOutput(stream, anchor, ready) {
    const attachment = stream.attachment;
    this.reveal({ anchor, current: () => !this.destroyed && stream.attachment === attachment && !stream.switching,
      ready: () => { if (stream.drawnFrame(attachment)) ready?.(); } });
  }

  reveal({ current, ready, anchor }) {
    const { emulator } = this;
    if (!emulator || this.revealPhase !== 'pending') return;
    if (anchor !== undefined) emulator.scrollToLine(Math.max(0, emulator.buffer.active.length - anchor));
    const render = emulator.onRender(() => {
      render.dispose();
      if (this.emulator !== emulator || this.revealPhase !== 'rendering' || !current()) return;
      this.setRevealPhase('visible');
      ready();
    });
    this.setRevealPhase('rendering');
    emulator.refresh(0, emulator.rows - 1);
  }

  drainOutput(done) {
    this.closeSelection();
    if (!this.copyFlush) return false;
    this.copyFlush.onDone = done;
    return true;
  }

  get holdingOutput() { return !!(this.copyWrites || this.copyFlush); }
  get terminalVisible() { return !this.el.hidden && this.options.visible(); }
  get searchFocused() { return this.search?.input === document.activeElement; }
  get canSearch() {
    return this.terminalVisible && this.options.searchable() && this.emulator?.buffer.active.type === 'normal';
  }
  get composeContext() {
    if (this.terminalVisible && !this.options.blocked()) return this.options.context();
  }
  get imagesSupported() { return this.options.imageAccess(); }
  get imageDropSurface() { return this.el; }
  get imagesReady() {
    if (!this.imagesSupported || !this.terminalVisible || this.options.blocked()) return false;
    const access = this.options.files();
    return access?.files?.manager?.ready && access.transfers?.ready;
  }
  get composeActions() {
    return [
      { label: 'terminal.pasteOnly', send: (text) => this.sendCompose(text, false) },
      { label: 'terminal.sendCompose', primary: true, send: (text) => this.sendCompose(text) },
    ];
  }

  get canUsePaths() { return !!this.options.canUsePaths?.(); }
  get canOpenUrl() { return !!this.options.canOpenUrl?.(); }
  openUrl(url) { this.options.openUrl?.(url); }

  bind() {
    this.listeners = new AbortController();
    const options = { signal: this.listeners.signal };
    const capture = { ...options, capture: true };
    const { stage, root, osk } = this.options;
    this.screen.addEventListener('pointerdown', () => { if (this.terminalVisible) stage.focus({ preventScroll: true }); }, options);
    root.addEventListener('keydown', (e) => this.localKey(e), capture);
    root.addEventListener('keyup', (e) => {
      if (e.key !== 'Escape' || !this.physicalEscape) return;
      this.physicalEscape = false;
      e.preventDefault();
      e.stopPropagation();
    }, capture);
    root.addEventListener('paste', (e) => {
      if (!this.terminalVisible) return;
      if (this.search?.el.contains(e.target) || this.selectionOverlay?.el.contains(e.target)) return;
      if (!stage.contains(e.target) && e.target !== osk().typer) return;
      const text = e.clipboardData?.getData('text/plain');
      const { compose, images } = osk();
      const composing = compose.el.contains(e.target);
      if (composing && (text || !images.fromClipboard(e.clipboardData))) return;
      e.preventDefault();
      e.stopPropagation();
      if (composing) return;
      if (text) this.paste(text);
      else images.fromClipboard(e.clipboardData);
    }, capture);
    window.addEventListener('storage', (e) => {
      if (!this.options.fit && (e.key === SCROLLBACK_KEY || e.key === null)) this.syncScrollback();
    }, options);
  }

  syncScrollback() {
    if (this.emulator && !this.copyWrites && !this.copyFlush) {
      this.emulator.options.scrollback = scrollback(store.get(SCROLLBACK_KEY));
      this.options.scrolled?.();
    }
  }

  setFont(value) {
    const size = textSize(value);
    if (size === this.font) return;
    this.font = size;
    this.options.saveFont(this.font);
    if (this.emulator) this.emulator.options.fontSize = this.font;
    this.fit();
    this.updateFontStepper();
  }

  updateFontStepper() {
    this.sizeStepper?.update(this.font, t('terminal.smaller'), t('terminal.larger'));
  }

  fontStepper() {
    this.sizeStepper ??= stepper(MIN_TEXT_SIZE, MAX_TEXT_SIZE, (value) => this.setFont(value), ['A−', 'A+']);
    this.sizeStepper.el.setAttribute('role', 'group');
    this.sizeStepper.el.setAttribute('aria-label', t('terminal.textSize'));
    this.updateFontStepper();
    return this.sizeStepper.el;
  }

  openSearch() {
    if (!this.canSearch) return;
    this.closeSelection();
    this.interaction?.cancel();
    this.options.beforeSearch?.();
    this.search ??= new TerminalSearch({ search: t('terminal.search'), previous: t('terminal.previous'),
      next: t('terminal.next'), close: t('common.close') }, () => this.options.stage.focus({ preventScroll: true }));
    this.search.open(this.emulator, this.el);
  }

  usePath(action, text) {
    if (!this.canUsePaths) return;
    this.closeSelection(true);
    return this.options.usePath(action, text);
  }

  openSelection() {
    if (this.copyWrites) return;
    this.search?.close();
    // Stop admitting writes to xterm before waiting for ones it already has to finish parsing.
    this.copyWrites = { chunks: [], bytes: 0 };
    this.showSelection();
  }

  showSelection() {
    if (this.copyWrites && !this.selectionOverlay && !this.writing) {
      this.selectionOverlay = new TerminalSelection(this.el, this.emulator, () => this.closeSelection(true),
        this.canUsePaths ? (action, text) => this.usePath(action, text) : undefined);
    }
  }

  closeSelection(focus = false) {
    if (!this.copyWrites) return;
    const { chunks } = this.copyWrites;
    this.selectionOverlay?.close();
    this.selectionOverlay = null;
    this.copyWrites = null;
    if (focus) this.options.stage.focus({ preventScroll: true });
    if (!chunks.length) {
      this.syncScrollback();
      this.fit();
      return;
    }
    // Finish writing at the old size before fitting to any layout changes made during copy mode.
    const flush = this.copyFlush = {};
    const last = chunks.pop();
    for (const bytes of chunks) this.renderOutput(bytes);
    this.renderOutput(last, () => {
      if (this.copyFlush === flush) {
        this.copyFlush = null;
        this.syncScrollback();
        this.fit();
      }
      flush.onDone?.();
    });
  }

  writeOutput(bytes, done) {
    const held = this.copyWrites;
    if (!held) { this.renderOutput(bytes, done); return; }
    if (held.bytes + bytes.byteLength <= COPY_OUTPUT_LIMIT) {
      held.chunks.push(bytes);
      held.bytes += bytes.byteLength;
      done();
      if (held.bytes < COPY_OUTPUT_LIMIT) return;
      this.closeSelection(true);
    } else {
      this.closeSelection(true);
      this.renderOutput(bytes, done);
    }
    this.options.note(t('terminal.copyOutputLimit'), 3000, { passive: true });
  }

  renderOutput(bytes, done) {
    const emulator = this.emulator;
    this.writing++;
    emulator.write(bytes, () => {
      if (emulator === this.emulator) this.writing--;
      done?.();
      if (emulator === this.emulator) {
        this.options.wrote?.();
        this.showSelection();
      }
    });
  }

  closeTerminalTools() {
    this.interaction?.cancelHold();
    this.search?.close();
    this.closeSelection();
    this.options.osk()?.resetActions?.(this);
  }

  sendCompose(text, enter = true) {
    return this.options.terminal.inputReceipt(() => this.paste(text, enter));
  }

  async sendImages(prepared, { cancel, finish, task, signal }) {
    const context = this.options.context();
    const { files, transfers } = this.options.files();
    const { manager } = files;
    const { dir, absolute } = await manager.request('image_cache', {}, 'image_cache_dir');
    if (signal.aborted) return;
    if (!this.imagesReady || files.manager !== manager || this.options.context() !== context) throw new Error();
    const images = cacheFiles(prepared);
    const separator = this.options.os() === 'windows' ? '\\' : '/';
    const paths = images.map(({ name }) => {
      const path = absolute + separator + name;
      return path.includes(' ') ? `"${path}"` : path;
    }).join(' ');
    const stop = () => transfers.cancelBatch(batch);
    const end = (detail, tone) => {
      signal.removeEventListener('abort', stop);
      return finish(detail, tone);
    };
    let done = 0;
    const batch = { complete: (problem) => {
      if (signal.aborted) return;
      if (problem) {
        if (problem === 'cancelled') cancel();
        else if (end(t('terminal.imageUploadFailed'), 'bad')) stop();
        return;
      }
      const detail = t('terminal.imageUploadProgress', { done: ++done, total: images.length });
      if (done < images.length) { task.update(detail); return; }
      if (!end(t('terminal.imageSent'), 'ok') || this.options.context() !== context || !this.terminalVisible) return;
      const { compose } = this.options.osk();
      if (compose.opened) compose.insert(paths);
      else this.paste(paths);
    } };
    signal.addEventListener('abort', stop, { once: true });
    transfers.uploadTree(images.map((file) => ({ file, path: dir.path, stamp: dir.stamp })), batch);
  }

  paste(text, enter = false) {
    if (!text || this.options.blocked() || !this.terminalVisible) return false;
    this.emulator.paste(text);
    if (enter) this.typeKey({ code: 'Enter' });
    return true;
  }

  toolKey(code) {
    if (!this.search?.term && !this.copyWrites) return false;
    if (code === 'Escape') {
      if (this.search?.term) this.search.close(true);
      else this.closeSelection(true);
    }
    return true;
  }

  localKey(e) {
    if (!this.terminalVisible || e.isComposing || this.options.osk().compose.el.contains(e.target)
        || (e.target !== this.options.osk().typer && !this.options.stage.contains(e.target))) return;
    if (this.search?.navigate(e, CONTROLLER_MAC)) return;
    const search = e.code === 'KeyF' && !e.altKey
      && ((e.ctrlKey && e.shiftKey && !e.metaKey) || (CONTROLLER_MAC && e.metaKey && !e.ctrlKey && !e.shiftKey));
    if (e.key === 'Escape' && !(e.repeat && this.physicalEscape)) this.physicalEscape = this.toolKey(e.key);
    if (!search && !(e.key === 'Escape' && this.physicalEscape)) return;
    e.preventDefault();
    e.stopPropagation();
    if (search && this.canSearch && !e.repeat) {
      this.options.closePanel?.();
      this.openSearch();
    }
  }

  async load() {
    const style = h('link', { rel: 'stylesheet', href: new URL('../../../vendor/xterm.css', import.meta.url) });
    this.style = style;
    const styled = new Promise((resolve, reject) => { style.onload = resolve; style.onerror = reject; });
    document.head.append(style);
    try {
      const [renderer] = await Promise.all([import('./terminal-emulator.js').then(async (module) =>
        ({ ...module, ...await module.terminalRenderer(true) })), styled]);
      if (this.destroyed) return;
      this.renderer = renderer;
      this.mountEmulator(renderer.shippedFont);
      this.resize = new ResizeObserver(() => this.fit());
      this.resize.observe(this.screen);
      this.fit();
    } catch {
      this.options.loadFailed?.();
    }
  }

  mountEmulator(shippedFont) {
    this.closeTerminalTools();
    this.useTouch(false);
    // Files can keep the terminal attached at its last size while the stage is hidden.
    const size = this.emulator ? { rows: this.emulator.rows, cols: this.emulator.cols } : {};
    this.emulator?.dispose();
    this.writing = 0;
    this.copyFlush = null;
    const copy = this.options.programCopy;
    const { term: emulator, fitter } = this.renderer.mountTerminal(this.screen, {
      dimensions: size, scrollback: scrollback(store.get(SCROLLBACK_KEY)), size: this.font,
      shippedFont, WebglAddon: this.renderer.WebglAddon, programCopy: copy && { live: () => this.emulator === emulator && copy.live(), copy: copy.copy },
    });
    this.fitter = fitter;
    this.useEmulator(emulator);
    // The text boxes own keyboard focus and IME.
    emulator.textarea.inert = true;
    this.options.mounted?.();
  }

  useEmulator(emulator, { touch = true } = {}) {
    this.writing = 0;
    this.emulator = emulator;
    emulator.onData((text) => {
      if (!this.options.blocked()) this.options.terminal.send(encoder.encode(text));
    });
    emulator.onBinary((text) => {
      if (!this.options.blocked()) this.options.terminal.send(Uint8Array.from(text, (char) => char.charCodeAt(0)));
    });
    this.useTouch(touch);
    emulator.onScroll(() => this.options.scrolled?.());
    emulator.buffer?.onBufferChange((buffer) => {
      if (buffer.type === 'alternate') this.search?.close(this.search.el.contains(document.activeElement));
      this.interaction?.scrollPosition();
      this.options.scrolled?.();
      this.options.bufferChanged?.();
    });
  }

  useTouch(on) {
    if (on === !!this.interaction) return;
    this.screen.toggleAttribute('data-terminal-touch', on);
    if (on) this.interaction = new TerminalInteraction({ el: this.el, screen: this.screen, term: this.emulator,
      font: () => this.font, setFont: (size) => this.setFont(size), openSelection: () => this.openSelection(),
      canUsePaths: () => this.canUsePaths, usePath: (action, path) => this.usePath(action, path),
      canOpenUrl: () => this.canOpenUrl, openUrl: (url) => this.openUrl(url) });
    else {
      this.interaction.destroy();
      this.interaction = null;
    }
  }

  fit() {

    if (this.holdingOutput) return;
    if (this.options.fit) { this.options.fit(); return; }
    if (!this.renderer?.fitTerminal(this.screen, this.fitter)) return;
    this.options.terminal.resize({ rows: this.emulator.rows, cols: this.emulator.cols });
  }

  keyboardInput() {
    const hasNativeSelection = () => !!this.selectionOverlay?.selection;
    return {
      send: (...args) => this.key(...args),
      acceptsModifiedText: true,
      hasNativeSelection,
      nativeKey: (e) => terminalNativeKey(e, CONTROLLER_MAC, hasNativeSelection()),
      // Shift alone can start a composed word; shortcuts retain the typed case.
      compositionKey: (ch, mods) => [...mods.keys()].some((m) => !MODIFIERS.shift.includes(m)) ? ch : null,
    };
  }

  key({ code, down, text, character, modifiers }, event, latched = []) {
    const escape = code === 'Escape';
    if (escape && this.onscreenEscape) {
      if (!down) this.onscreenEscape = false;
      return false;
    }
    if (this.toolKey(escape && down ? code : undefined)) {
      // Repeats from the key that closed the tool stay local until it is lifted.
      if (escape && down && !event) this.onscreenEscape = true;
      return false;
    }
    if (this.options.blocked()) return false;
    if (text !== undefined) this.emulator.input(text);
    else if (character !== undefined) this.typeKey({ key: character, ...modifiers });
    else if (code && down && !isModifier(code)) {
      if (code === 'CapsLock') {
        if (!event) this.onscreenCapsLock = !this.onscreenCapsLock;
      } else {
        const held = modsOfCodes([...this.options.keyboard().onscreen, ...latched]);
        const physical = event ? eventModifiers(event) : this.options.keyboard().physicalMods;
        const altGraph = event?.getModifierState('AltGraph');
        this.typeKey({
          code, key: event?.key || undefined, caps: this.onscreenCapsLock,
          shift: held.shift || physical.shift, meta: held.meta || physical.meta,
          ctrl: held.ctrl || (!altGraph && physical.ctrl), alt: held.alt || (!altGraph && physical.alt),
        });
      }
    }
    return true;
  }

  typeKey(key) {
    const { code, shift, ctrl, alt, meta } = key;
    if (shift && (code === 'PageUp' || code === 'PageDown')) {
      this.emulator.scrollLines((this.emulator.rows - 1) * (code === 'PageUp' ? -1 : 1));
    } else if (CONTROLLER_MAC && meta && !shift && !ctrl && !alt && /^[a]$/i.test(key.key)) {
      this.emulator.selectAll();
    } else {
      const input = terminalKey({ ...key, applicationCursor: this.emulator.modes.applicationCursorKeysMode,
        mac: CONTROLLER_MAC, os: this.options.os(), program: this.options.program?.() });
      if (input) this.emulator.input(input);
    }
  }

  destroy() {
    this.destroyed = true;
    this.closeTerminalTools();
    this.listeners?.abort();
    this.useTouch(false);
    this.resize?.disconnect();
    this.emulator?.dispose();
    this.style?.remove();
  }
}
