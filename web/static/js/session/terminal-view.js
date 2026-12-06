// A terminal in the shared session stage and toolbar.
import { h } from '../dom.js';
import { CONTROLLER_MAC, store } from '../env.js';
import { fmtSize, t } from '../i18n.js';
import { CAPS, Control, TerminalMsg as Msg, CHANNEL } from '../proto.js';
import { loadTerminalFont, terminalFont } from '../terminal-font.js';
import { SCROLLBACK_KEY, scrollback } from '../terminal-scrollback.js';
import { TerminalImeAnchor } from '../terminal-ime-anchor.js';
import { TerminalSearch } from '../terminal-search.js';
import { DEFAULT_TEXT_SIZE, MAX_TEXT_SIZE, MIN_TEXT_SIZE, textSize } from '../terminal-text-size.js';
import { terminalReturnNotice } from '../terminal-ui.js';
import { stepper } from '../views/stepper.js';
import { MODIFIERS, charMessage, eventModifiers, isModifier } from './input-messages.js';
import { terminalKey, terminalNativeKey } from './terminal-keys.js';
import { TerminalChannel } from './terminal-channel.js';
import { TerminalInteraction } from './terminal-interaction.js';
import { TerminalSelection } from './terminal-selection.js';
import { terminalClipboardText } from './terminal-offers.js';
import { noteCard, noteButton } from './progress.js';

const encoder = new TextEncoder();
let imageNamePrefix;
let imageSequence = 0;
const COPY_OUTPUT_LIMIT = 16 * 1024 * 1024;
const DEFAULT_REPLAY = 80 * 1024;
const OPEN_PHASE = {
  retrying: ['terminal.openRetrying'],
  failed: ['terminal.openFailed'],
  connecting: ['terminal.openConnect', 'terminal.openAwaitChannel'],
  preparing: ['terminal.openPrepare', 'terminal.openAwaitPrepare'],
  opening: ['terminal.openRequest', 'terminal.openAwaitHost'],
  receiving: ['terminal.openReceive', 'terminal.openAwaitHistory'],
  drawing: ['terminal.openDraw', 'terminal.openAwaitRender'],
};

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

export class TerminalView {
  constructor(s, target, { taken, ended } = {}) {
    this.s = s;
    // An ID returns to that shell, null starts a new shell, and undefined uses the host's default.
    this.target = target;
    this.taken = taken;
    this.ended = ended;
    this.buttons = [s.osk.button];
    this.onscreenCapsLock = false;
    const savedSize = Number(store.get('deskway.terminalTextSize'));
    this.font = savedSize > 0 ? textSize(savedSize) : DEFAULT_TEXT_SIZE;
    this.screen = h('div', { class: 'terminal-emulator' });
    this.earlierOutput = noteCard('terminal-load-earlier',
      noteButton({ onclick: () => this.loadEarlier() }, t('terminal.loadEarlier')));
    this.earlierOutput.hidden = true;
    this.el = h('div', { class: 'terminal-surface' }, this.screen);
    this.status = noteCard('passive terminal-status');
    this.status.hidden = true;
    s.stage.prepend(this.el);
    s.stack.append(this.earlierOutput, this.status);
  }

  get controlsReady() { return this.revealed && !!this.stream?.running && !this.switching; }
  get keyboardAvailable() { return !this.switching && this.stream?.phase !== 'done'; }
  get composeContext() {
    if (this.stream?.attached && this.terminalVisible && !this.switching && !this.s.blocked) return this.stream.id ?? 'terminal';
  }
  get composeActions() {
    return [
      { label: 'terminal.pasteOnly', send: (text) => this.sendCompose(text, false) },
      { label: 'terminal.sendCompose', primary: true, send: (text) => this.sendCompose(text) },
    ];
  }
  get imagesSupported() { return this.keeps; }
  get imageDropSurface() { return this.el; }
  get imagesReady() {
    const workspace = this.s.workspace;
    return this.imagesSupported && this.terminalVisible && this.controlsReady && !this.s.blocked
      && workspace?.files?.manager?.ready && workspace.transfers?.ready;
  }
  get keeps() {
    return this.s.caps ? this.s.hasCap(CAPS.WORKSPACE) : this.s.device.caps?.includes(CAPS.WORKSPACE);
  }
  get canClose() { return !!this.stream?.attached && !this.stream.closing && !this.switching; }
  get canSwitch() { return this.s.connected && this.s.hasCap(CAPS.WORKSPACE) && !!this.stream && !this.switching && !this.stream.closing; }
  // A switch owns the next open as soon as the user chooses it.
  get selection() { return this.switching ? this.target : this.stream?.id ?? this.target; }
  get openingPhase() {
    const { stream, s } = this;
    if ((s.currentView && s.currentView !== 'terminal') || s.stage.hidden
        || s.workspace?.choosingTerminal || s.workspace?.access?.reason || stream?.closing) return;
    if (this.openFailure) return 'failed';
    if (this.openRetried && (this.switching || !stream || stream.phase === 'ready' || stream.phase === 'opening')) return 'retrying';
    if (this.switching || !stream || stream.phase === 'ready') {
      return stream?.channel.readyState === 'open' ? 'preparing' : 'connecting';
    }
    if (stream.phase === 'opening') return 'opening';
    if (this.revealed || (stream.phase === 'done' && (!this.emulator || !this.opening))) return;
    return stream.phase === 'running' && stream.replayLeft ? 'receiving' : 'drawing';
  }

  showWaiting() {
    const phase = this.openingPhase;
    if (!phase) return false;
    const [key, detailKey] = OPEN_PHASE[phase];
    const parent = this.el.hidden ? this.s.stage : this.el;
    let card = this.opening;
    if (card?.phase !== phase || card.notice !== this.s.noticeId) {
      clearTimeout(card?.timer);
      const label = h('span');
      const detail = detailKey ? h('small', { hidden: true }, t(detailKey)) : null;
      const bar = phase === 'receiving' ? h('progress', { 'aria-label': t(key) }) : null;
      const actions = phase === 'failed' ? h('div', { class: 'terminal-create' },
        noteButton({ class: 'primary', onclick: () => {
          console.warn(`Retrying terminal ${this.target} after timeout during ${this.openFailure}`);
          this.openFailure = this.openRetried = false;
          this.resume();
        } }, t('common.retry')),
        noteButton({ onclick: () => this.chooseAfterTimeout() }, t('terminal.chooseAnother'))) : null;
      const content = h('div', { class: 'terminal-opening-body' }, label, bar, detail, actions);
      const notice = this.s.setWaiting(content, parent, { busy: phase !== 'failed' });
      const timer = detail && setTimeout(() => { if (this.s.noticeId === notice) detail.hidden = false; }, 5000);
      card = this.opening = { phase, notice, timer, label, bar, parent };
    } else if (card.parent !== parent) {
      this.s.placeNotice(parent);
      card.parent = parent;
    }
    const { replayTotal, replayLeft } = this.stream ?? {};
    const id = this.target;
    let text = t(key, { id });
    if (phase === 'opening' && id != null) text = t('terminal.openNumbered', { id });
    if (card.bar) {
      const received = replayTotal - replayLeft;
      card.bar.max = replayTotal;
      card.bar.value = received;
      text = t('terminal.openReceiveBytes', { received: fmtSize(received), total: fmtSize(replayTotal) });
    }
    if (card.label.textContent !== text) card.label.textContent = text;
    return true;
  }

  stopWaiting() {
    if (!this.opening) return;
    const { notice, timer } = this.opening;
    this.opening = null;
    clearTimeout(timer);
    this.s.ready(notice);
  }
  get recoveringNotice() {
    if (this.stream?.attached && this.keeps) return 'terminal.reconnecting';
  }

  bind() {
    this.screen.addEventListener('pointerdown', () => this.s.stage.focus({ preventScroll: true }));
    this.s.root.addEventListener('keydown', (e) => this.localKey(e), true);
    this.s.root.addEventListener('keyup', (e) => {
      if (e.key !== 'Escape' || !this.physicalEscape) return;
      this.physicalEscape = false;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    this.s.root.addEventListener('paste', (e) => {
      if (!this.terminalVisible) return;
      if (this.search?.el.contains(e.target) || this.selectionOverlay?.el.contains(e.target)) return;
      if (!this.s.stage.contains(e.target) && e.target !== this.s.osk.typer) return;
      const text = e.clipboardData?.getData('text/plain');
      const { compose, images } = this.s.osk;
      const composing = compose.el.contains(e.target);
      if (composing && (text || !images.fromClipboard(e.clipboardData))) return;
      e.preventDefault();
      e.stopPropagation();
      if (composing) return;
      if (text) this.paste(text);
      else images.fromClipboard(e.clipboardData);
    }, true);
    this.listeners = new AbortController();
    const options = { signal: this.listeners.signal };
    window.addEventListener('storage', (e) => {
      if (e.key === SCROLLBACK_KEY || e.key === null) this.syncScrollback();
    }, options);
  }

  syncScrollback() {
    if (this.emulator && !this.copyWrites && !this.copyFlush) {
      this.emulator.options.scrollback = scrollback(store.get(SCROLLBACK_KEY));
      this.updateEarlierOutput();
    }
  }

  useChannels({ terminal }, take = false) {
    this.target = this.selection;
    this.take = take;
    terminal.binaryType = 'arraybuffer';
    this.stream?.dispose();
    // xterm keeps queued writes across reset. Each stream needs its own emulator.
    if (this.xterm) this.mountEmulator();
    this.status.replaceChildren();
    this.status.hidden = true;
    this.refusedReturn = undefined;
    this.afterTerminate = undefined;
    this.switching = false;
    const stream = this.stream = new TerminalChannel(terminal, (bytes, done) => this.writeOutput(bytes, done),
      (m) => this.onStatus(m), () => (this.s.caps?.has(CAPS.WORKSPACE) ?? false), () => this.s.replayGzip, {
        openingProgress: () => this.showWaiting(),
        onInputPending: () => this.s.updateRemoteControls(),
        onOpenTimeout: (phase) => { if (this.stream === stream) this.onOpenTimeout(phase); },
      });
    this.watchOpening();
    terminal.onopen = () => {
      this.showWaiting();
      this.active();
    };
    this.showWaiting();
    this.s.updateRemoteControls();
  }

  select(target, take = false, holderRev, { group, historyAnchor } = {}) {
    const stream = this.stream;
    if (stream && stream.phase !== 'ready') {
      if (target != null && target === stream.id && stream.attached && !this.switching && historyAnchor === undefined) return;
      if (this.s.mode !== 'unified' && !this.canSwitch) return;
      this.closeTerminalTools();
    }
    this.openFailure = this.openRetried = false;
    this.target = target;
    this.take = take;
    this.holderRev = holderRev;
    this.group = group;
    this.historyAnchor = historyAnchor;
    if (stream && stream.phase !== 'ready') this.releaseCurrent();
  }

  loadEarlier() {
    if (this.earlierOutput.hidden || !this.canSwitch) return;
    const { length, viewportY } = this.emulator.buffer.active;
    this.s.stage.focus({ preventScroll: true });
    this.select(this.stream.id, false, undefined, { historyAnchor: length - viewportY });
  }

  updateEarlierOutput() {
    const buffer = this.emulator?.buffer.active;
    this.earlierOutput.hidden = !this.terminalVisible || this.s.workspace?.choosingTerminal || !this.controlsReady || !this.stream.truncated
      || buffer?.type !== 'normal' || buffer.viewportY !== 0 || buffer.length >= this.emulator.options.scrollback;
  }

  resume() {
    this.showWaiting();
    if (this.openFailure || this.s.workspace?.choosingTerminal || this.s.workspace?.workspaceBlocked) return;
    if (!this.stream && this.s.connected && this.s.hasCap(CAPS.WORKSPACE)) {
      this.useChannels({ terminal: this.s.connection.pc.createDataChannel(CHANNEL.TERMINAL) }, this.take);
    }
    this.active();
  }

  suspend() {
    this.closeTerminalTools();
    this.pendingUrl = undefined;
    this.interaction?.cancel();
    if (!this.switching) {
      this.target = this.selection;
      this.take = false;
      this.holderRev = undefined;
    }
    this.releaseCurrent();
  }

  watchOpening() {
    const visible = this.s.currentView === 'terminal' && this.terminalVisible;
    this.stream?.watchOpen(visible && this.s.connected && !this.s.workspace?.choosingTerminal && !this.s.workspace?.workspaceBlocked);
  }

  pauseOpening() { this.stream?.watchOpen(false); }

  onOpenTimeout(phase) {
    if (this.s.closed || !this.s.connected || !this.terminalVisible || this.s.currentView !== 'terminal') return;
    const id = this.target;
    const retry = Number.isSafeInteger(id) && !this.openRetried;
    console.warn(`Terminal open timed out during ${phase} (target ${id === null ? 'new' : id ?? 'default'})${retry ? ', retrying' : ''}`);
    if (Number.isSafeInteger(id)) {
      this.openFailure = retry ? false : phase;
      this.openRetried = true;
    } else this.chooseAfterTimeout();
    this.abandonOpen();
  }

  chooseAfterTimeout() {
    this.openFailure = this.openRetried = false;
    this.target = this.holderRev = this.group = this.historyAnchor = undefined;
    this.take = false;
    this.s.showView('terminal', 'choose');
  }

  abandonOpen() {
    const stream = this.stream;
    if (!this.switching) this.beginSwitch();
    stream.abandon(() => this.finishSwitch(stream));
  }

  releaseCurrent() {
    const stream = this.stream;
    if (!stream || this.switching) return;
    this.beginSwitch();
    stream.leave(() => this.finishSwitch(stream));
  }

  finishSwitch(stream) {
    if (this.s.closed || this.stream !== stream) return;
    this.stream = null;
    this.switching = false;
    if (this.s.currentView === 'terminal') this.resume();
  }

  beginSwitch() {
    this.switching = true;
    this.opened = false;
    this.setRevealPhase('pending');
    this.showWaiting();
    this.s.releaseAll();
    this.s.updateRemoteControls();
  }

  transportLost() {
    this.openFailure = this.openRetried = false;
    this.closeTerminalTools();
    this.pendingUrl = undefined;
    this.interaction?.cancel();
    if (!this.stream) return;
    this.target = this.selection;
    if (this.holderRev !== undefined || this.stream.phase === 'opening') this.take = false;
    if (this.stream.phase === 'opening') this.group = undefined;
    this.holderRev = undefined;
    this.stream.dispose();
    this.stream = null;
    this.afterTerminate = undefined;
    this.switching = false;
    this.setRevealPhase('pending');
    this.showWaiting();
  }

  get canOpenUrl() {
    return this.s.mode === 'unified' && this.s.hasCap(CAPS.INPUT)
      && Number.isSafeInteger(this.stream?.id) && this.stream.running;
  }

  openUrl(url) {
    if (!this.canOpenUrl) return;
    this.urlSeq = ((this.urlSeq ?? 0) + 1) >>> 0;
    this.pendingUrl = this.urlSeq;
    this.s.send({ t: Control.OPEN_TERMINAL_URL, seq: this.urlSeq, id: this.stream.id, url: url.href });
  }

  urlResult({ seq, ok }) {
    if (seq !== this.pendingUrl || this.s.currentView !== 'terminal') return;
    this.pendingUrl = undefined;
    if (ok) this.s.showView('desktop');
    else this.showStatus(t('terminal.openLinkFailed'));
  }

  setFont(value) {
    const size = textSize(value);
    if (size === this.font) return;
    this.font = size;
    store.set('deskway.terminalTextSize', String(this.font));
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

  get revealed() { return !!this.emulator && this.revealPhase === 'visible'; }
  get canSearch() { return this.revealed && this.emulator.buffer.active.type === 'normal' && !this.switching; }
  get searchUnavailable() {
    return this.emulator?.buffer.active.type === 'alternate' ? t('terminal.searchFullscreen') : undefined;
  }
  get searchFocused() { return this.search?.input === document.activeElement; }

  openSearch() {
    if (!this.canSearch) return;
    this.closeSelection();
    this.interaction?.cancel();
    this.s.toolbar.hide();
    this.search ??= new TerminalSearch({ search: t('terminal.search'), previous: t('terminal.previous'),
      next: t('terminal.next'), close: t('common.close') }, () => this.s.stage.focus({ preventScroll: true }));
    this.search.open(this.emulator, this.el);
  }

  get canUsePaths() { return !!this.stream?.attached && this.s.workspace?.canBrowse && !this.switching; }

  usePath(action, text) {
    if (!this.canUsePaths) return;
    this.closeSelection(true);
    return this.s.workspace.terminalFiles.useTerminalPath(action, this.stream.id, text);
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
    if (focus) this.s.stage.focus({ preventScroll: true });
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
    this.s.note(t('terminal.copyOutputLimit'), 3000, { passive: true });
  }

  renderOutput(bytes, done) {
    const emulator = this.emulator;
    this.writing++;
    emulator.write(bytes, () => {
      if (emulator === this.emulator) this.writing--;
      done?.();
      if (emulator === this.emulator) {
        if (this.stream?.truncated) this.updateEarlierOutput();
        this.showSelection();
      }
    });
  }

  closeTerminalTools() {
    this.interaction?.cancelHold();
    this.search?.close();
    this.closeSelection();
    this.s.osk.resetActions?.(this);
  }

  sendCompose(text, enter = true) {
    return this.stream?.inputReceipt(() => this.paste(text, enter));
  }

  async sendImages(prepared, { cancel, finish, task, signal }) {
    const { stream } = this;
    const { files, transfers } = this.s.workspace;
    const { manager } = files;
    const { dir, absolute } = await manager.request('image_cache', {}, 'image_cache_dir');
    if (signal.aborted) return;
    if (!this.imagesReady || files.manager !== manager || this.stream !== stream) throw new Error();
    const images = cacheFiles(prepared);
    const separator = this.s.device.os === 'windows' ? '\\' : '/';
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
      if (!end(t('terminal.imageSent'), 'ok') || this.stream !== stream || !this.terminalVisible) return;
      const { compose } = this.s.osk;
      if (compose.opened) compose.insert(paths);
      else this.paste(paths);
    } };
    signal.addEventListener('abort', stop, { once: true });
    transfers.uploadTree(images.map((file) => ({ file, path: dir.path, stamp: dir.stamp })), batch);
  }

  paste(text, enter = false) {
    if (!text || this.s.blocked || !this.controlsReady || !this.terminalVisible) return false;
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
    if (this.el.hidden || e.isComposing || this.s.osk.compose.el.contains(e.target)
        || (e.target !== this.s.osk.typer && !this.s.stage.contains(e.target))) return;
    const search = e.code === 'KeyF' && !e.altKey
      && ((e.ctrlKey && e.shiftKey && !e.metaKey) || (CONTROLLER_MAC && e.metaKey && !e.ctrlKey && !e.shiftKey));
    if (e.key === 'Escape' && !(e.repeat && this.physicalEscape)) this.physicalEscape = this.toolKey(e.key);
    if (!search && !(e.key === 'Escape' && this.physicalEscape)) return;
    e.preventDefault();
    e.stopPropagation();
    if (search && this.canSearch && !e.repeat) {
      this.s.toolbar.closePanel();
      this.openSearch();
    }
  }

  active() {
    this.watchOpening();
    if (this.s.workspace?.choosingTerminal || this.s.workspace?.workspaceBlocked) return;
    if (this.s.mode === 'unified' && this.s.currentView !== 'terminal') return;
    if (this.switching || !this.s.connected || !this.s.hasCap(CAPS.WORKSPACE) || this.stream?.channel.readyState !== 'open') return;
    if (this.s.stage.hidden) {
      if ((this.opened || (this.s.hasCap(CAPS.WORKSPACE) && this.target !== undefined)) && this.emulator) this.size();
      return;
    }
    if (!this.loading) this.loading = this.load();
    this.fit();
  }

  async load() {
    const style = h('link', { rel: 'stylesheet', href: new URL('../../vendor/xterm.css', import.meta.url) });
    this.style = style;
    const styled = new Promise((resolve, reject) => { style.onload = resolve; style.onerror = reject; });
    document.head.append(style);
    try {
      const [{ Terminal }, { FitAddon }, { enableUnicode11 }, webgl, shippedFont] = await Promise.all([
        import('../../vendor/xterm.mjs'), import('../../vendor/addon-fit.mjs'),
        import('../terminal-unicode.js'),
        import('../../vendor/addon-webgl.mjs').catch(() => null), loadTerminalFont(), styled,
      ]);
      if (this.s.closed) return;
      this.xterm = { Terminal, FitAddon, enableUnicode11, WebglAddon: webgl?.WebglAddon };
      this.mountEmulator(shippedFont);
      this.resize = new ResizeObserver(() => this.fit());
      this.resize.observe(this.screen);
      this.fit();
    } catch {
      this.stream?.finish({ t: Msg.ERROR, why: 'load' });
    }
  }

  mountEmulator(shippedFont) {
    this.closeTerminalTools();
    this.interaction?.destroy();
    this.pendingUrl = undefined;
    // Files can keep the terminal attached at its last size while the stage is hidden.
    const size = this.emulator ? { rows: this.emulator.rows, cols: this.emulator.cols } : {};
    this.emulator?.dispose();
    this.writing = 0;
    this.copyFlush = null;
    const { Terminal, FitAddon, enableUnicode11 } = this.xterm;
    const css = getComputedStyle(document.documentElement);
    const value = (token) => css.getPropertyValue(token).trim();
    const emulator = new Terminal({
      ...size,
      allowProposedApi: true,
      scrollback: scrollback(store.get(SCROLLBACK_KEY)),
      fontFamily: terminalFont(undefined, shippedFont),
      fontSize: this.font,
      theme: { background: value('--screen'), foreground: value('--dark-ink'), cursor: value('--dark-ink'), selectionBackground: value('--dark-key-down') },
    });
    this.emulator = emulator;
    emulator.parser.registerOscHandler(52, (data) => {
      if (emulator === this.emulator && this.stream?.attached && !this.stream.replayPending && !this.switching) {
        const text = terminalClipboardText(data);
        if (text !== null) this.s.workspace?.terminalFiles.terminalClipboard(this.stream.id, text);
      }
      return true;
    });
    this.setRevealPhase('pending');
    this.fitter = new FitAddon();
    emulator.loadAddon(this.fitter);
    enableUnicode11(emulator);
    emulator.open(this.screen);
    this.useWebgl(emulator);
    emulator.loadAddon(new TerminalImeAnchor());
    // The session's text boxes own keyboard focus and IME.
    emulator.textarea.inert = true;
    emulator.onData((text) => {
      if (!this.s.blocked) this.stream?.input(encoder.encode(text));
    });
    emulator.onBinary((text) => {
      if (!this.s.blocked) this.stream?.input(Uint8Array.from(text, (char) => char.charCodeAt(0)));
    });
    this.interaction = new TerminalInteraction(this, emulator);
    emulator.onScroll(() => this.updateEarlierOutput());
    emulator.buffer?.onBufferChange((buffer) => {
      if (buffer.type === 'alternate') this.search?.close(this.search.el.contains(document.activeElement));
      this.updateEarlierOutput();
      this.s.workspace?.terminalList?.refreshPanel();
    });
  }

  useWebgl(emulator) {
    const { WebglAddon } = this.xterm;
    if (!WebglAddon) return;
    let addon;
    try {
      addon = new WebglAddon();
      addon.onContextLoss(() => addon.dispose());
      emulator.loadAddon(addon);
    } catch {
      addon?.dispose();
    }
  }

  fit() {
    if (this.copyWrites || this.copyFlush || !this.fitter || !this.screen.clientWidth || !this.screen.clientHeight) return;
    this.fitter.fit();
    if (this.stream && this.s.connected && !this.switching && this.s.hasCap(CAPS.WORKSPACE)) this.size();
  }

  size() {
    if (this.s.workspace?.choosingTerminal || this.s.workspace?.workspaceBlocked) return;
    const target = this.s.hasCap(CAPS.WORKSPACE) ? this.target : undefined;
    const { stream } = this;
    const take = this.take && this.s.takeover;
    if (stream.phase === 'ready' && stream.channel.readyState === 'open') {
      // Save the effective takeover for retries until onStatus clears the open options.
      this.take = take;
    }
    stream.size(this.emulator.rows, this.emulator.cols, target,
      take, this.holderRev, this.group, this.historyAnchor === undefined ? DEFAULT_REPLAY : undefined);
  }

  keyboardSink() {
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

  key(m, event, latched = []) {
    const escape = m.t === Control.KEY && m.c === 'Escape';
    if (escape && this.onscreenEscape) {
      if (!m.d) this.onscreenEscape = false;
      return false;
    }
    if (this.toolKey(escape && m.d ? m.c : undefined)) {
      // Repeats from the key that closed the tool stay local until it is lifted.
      if (escape && m.d && !event) this.onscreenEscape = true;
      return false;
    }
    if (this.s.blocked) return false;
    if (m.t === Control.TEXT) this.emulator.input(m.v);
    else if (m.t === Control.CHAR) this.typeKey({ key: m.ch, ...m.mods });
    else if (m.t === Control.KEY && m.d && !isModifier(m.c)) {
      if (m.c === 'CapsLock') {
        if (!event) this.onscreenCapsLock = !this.onscreenCapsLock;
      } else {
        const held = charMessage('', [...this.s.keyboard.onscreen, ...latched]).mods;
        const physical = event ? eventModifiers(event) : this.s.keyboard.physicalMods;
        const altGraph = event?.getModifierState('AltGraph');
        this.typeKey({
          code: m.c, key: event?.key || undefined, caps: this.onscreenCapsLock,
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
      const input = terminalKey({ ...key, applicationCursor: this.emulator.modes.applicationCursorKeysMode });
      if (input) this.emulator.input(input);
    }
  }

  onStatus(m) {
    if (m.t === Msg.OPENED || this.stream.phase === 'done') {
      this.openFailure = this.openRetried = false;
      this.take = false;
      this.holderRev = this.group = undefined;
    }
    if ([Msg.EXIT, Msg.DETACHED, Msg.CLOSED].includes(m.t)) {
      // Held writes have already returned credit, so the end status can arrive before xterm parses them.
      this.closeSelection();
      if (this.copyFlush) {
        const stream = this.stream;
        this.copyFlush.onDone = () => {
          if (this.stream === stream && !this.s.closed) this.onStatus(m);
        };
        return;
      }
    }
    const then = this.afterTerminate;
    if (m.t !== Msg.OPENED) this.afterTerminate = undefined;
    if (m.t !== Msg.OPENED && m.why !== 'close') this.historyAnchor = undefined;
    if (m.t === Msg.EXIT || m.t === Msg.CLOSED) {
      if (then) { then(); return; }
      const id = this.stream.id;
      this.closeTerminalTools();
      this.opened = false;
      this.target = this.stream.id = undefined;
      this.pendingUrl = this.refusedReturn = undefined;
      this.setRevealPhase('pending');
      this.status.replaceChildren();
      this.status.hidden = true;
      this.stopWaiting();
      if (this.terminalVisible) {
        this.s.releaseAll();
        this.s.ready();
      }
      this.ended?.(id);
      this.s.updateRemoteControls();
      return;
    }
    if (m.t !== Msg.OPENED && m.why !== 'close') this.closeTerminalTools();
    if (m.why === 'close' && this.terminalVisible && !this.revealed) this.showWaiting();
    else if (m.t !== Msg.OPENED && (!this.emulator || this.revealed || m.t === Msg.DETACHED) && this.terminalVisible) {
      this.stopWaiting();
      this.s.ready();
    }
    if (m.t === Msg.OPENED) {
      this.opened = true;
      this.lastUsed = this.stream.id;
      this.fit();
      if (this.historyAnchor !== undefined) {
        const buffer = this.emulator.buffer.active;
        this.emulator.scrollToLine(Math.max(0, buffer.length - this.historyAnchor));
        this.historyAnchor = undefined;
      }
      this.reveal();
    } else if (m.t === Msg.DETACHED) {
      const id = this.stream.id;
      this.opened = false;
      this.target = this.stream.id = undefined;
      this.interaction?.destroy();
      this.interaction = null;
      this.emulator?.dispose();
      this.emulator = this.fitter = null;
      this.taken?.(id);
    } else {
      if (m.why !== 'close') this.reveal();
      const refused = m.why === 'open' && this.target != null && this.s.hasCap(CAPS.WORKSPACE);
      if (refused) this.refusedReturn = { id: this.target };
      if (m.why !== 'close' && this.stream.channel.readyState === 'open') {
        this.opened = false;
        this.target = this.stream.id = undefined;
      }
      if (refused) this.updateReturnNotice(this.s.workspace?.terminalList.rows);
      else this.showStatus(t(`terminal.error.${m.why}`));
    }
    this.updateEarlierOutput();
    if (!this.s.closed) this.s.updateRemoteControls();
  }

  get terminalVisible() { return !this.el.hidden && !this.s.stage.hidden; }

  setRevealPhase(phase) {
    this.revealPhase = phase;
    this.screen.className = `terminal-emulator${phase === 'pending' ? ' pending' : ''}${phase === 'visible' ? '' : ' unrendered'}`;
    this.updateEarlierOutput();
  }

  reveal() {
    const { emulator, stream } = this;
    if (!emulator || this.revealPhase !== 'pending') return;
    // Bring xterm within the viewport so it can render the received output before showing it.
    const render = emulator.onRender(() => {
      render.dispose();
      if (this.emulator !== emulator || this.stream !== stream || this.revealPhase !== 'rendering'
          || this.switching || this.s.closed) return;
      this.setRevealPhase('visible');
      this.stopWaiting();
      this.s.updateRemoteControls();
    });
    this.setRevealPhase('rendering');
    emulator.refresh(0, emulator.rows - 1);
  }

  updateReturnNotice(rows) {
    const refused = this.refusedReturn;
    if (!refused || !rows) return;
    const row = rows.find(({ id }) => id === refused.id);
    const text = terminalReturnNotice(t, row);
    const revision = this.s.takeover ? row?.holder_rev : undefined;
    if (text === refused.text && revision === refused.revision) return;
    refused.text = text;
    refused.revision = revision;
    const action = Number.isSafeInteger(revision) && noteButton({ onclick: () => {
      if (this.canSwitch && !this.s.closed) this.select(refused.id, true, revision);
    } }, t('terminal.takeOver'));
    this.showStatus(text, action);
  }

  showStatus(text, action) {
    this.status.replaceChildren(h('span', { class: 'text' }, text), ...(action ? [action] : []));
    if (action) this.status.classList.remove('passive');
    else this.status.classList.add('passive');
    this.status.hidden = !this.terminalVisible;
  }

  terminate({ then } = {}) {
    if (this.stream?.terminate()) {
      this.afterTerminate = then;
      this.s.setWaiting(t('terminal.closing'));
      this.s.updateRemoteControls();
    }
  }

  destroy() {
    this.stopWaiting();
    this.closeTerminalTools();
    this.listeners?.abort();
    this.interaction?.destroy();
    this.stream?.dispose();
    this.resize?.disconnect();
    this.emulator?.dispose();
    this.style?.remove();
  }
}
