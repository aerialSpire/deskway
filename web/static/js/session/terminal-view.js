// The remote session opens, switches and reports its one terminal.
import { h } from '../dom.js';
import { store } from '../env.js';
import { fmtSize, t } from '../i18n.js';
import { CAPS, Control, TerminalMsg as Msg, CHANNEL } from '../proto.js';
import { terminalReturnNotice } from '../terminal-ui.js';
import { TerminalChannel } from './terminal-channel.js';
import { TouchTerminal } from './touch-terminal.js';
import { noteCard, noteButton } from './progress.js';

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

export class TerminalView extends TouchTerminal {
  constructor(s, target, { taken, ended } = {}) {
    super({
      get root() { return s.root; },
      stage: s.stage, osk: () => s.osk, keyboard: () => s.keyboard,
      visible: () => !s.stage.hidden, blocked: () => s.blocked,
      searchable: () => this.revealed && !this.switching,
      context: () => this.stream?.attached && !this.switching ? this.stream.id ?? 'terminal' : undefined,
      imageAccess: () => this.keeps, files: () => s.workspace, os: () => s.device.os,
      canUsePaths: () => !!this.stream?.attached && s.workspace?.canBrowse && !this.switching,
      usePath: (action, path) => s.workspace.terminalFiles.useTerminalPath(action, this.stream.id, path),
      clipboard: (text) => {
        if (this.stream?.attached && !this.stream.replayPending && !this.switching) {
          s.workspace?.terminalFiles.terminalClipboard(this.stream.id, text);
        }
      },
      note: (...args) => s.note(...args), saveFont: (size) => store.set('deskway.terminalTextSize', String(size)),
      beforeSearch: () => s.toolbar.hide(), closePanel: () => s.toolbar.closePanel(),
      mounted: () => this.setRevealPhase('pending'), loadFailed: () => this.stream?.finish({ t: Msg.ERROR, why: 'load' }),
      scrolled: () => this.updateEarlierOutput(), wrote: () => { if (this.stream?.truncated) this.updateEarlierOutput(); },
      bufferChanged: () => s.workspace?.terminalList?.refreshPanel(),
      terminal: {
        send: (bytes) => this.stream?.input(bytes),
        resize: () => {
          if (this.stream && s.connected && !this.switching && s.hasCap(CAPS.WORKSPACE)) this.size();
        },
        inputReceipt: (send) => this.stream?.inputReceipt(send),
      },
    });
    this.s = s;
    // An ID returns to that shell, null starts a new shell, and undefined uses the host's default.
    this.target = target;
    this.taken = taken;
    this.ended = ended;
    this.buttons = [s.osk.button];
    this.earlierOutput = noteCard('terminal-load-earlier',
      noteButton({ onclick: () => this.loadEarlier() }, t('terminal.loadEarlier')));
    this.earlierOutput.hidden = true;
    this.status = noteCard('passive terminal-status');
    this.status.hidden = true;
    s.stage.prepend(this.el);
    s.stack.append(this.earlierOutput, this.status);
  }

  get controlsReady() { return this.revealed && !!this.stream?.running && !this.switching; }
  get keyboardAvailable() { return !this.switching && this.stream?.phase !== 'done'; }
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

  useChannels({ terminal }, take = false) {
    this.target = this.selection;
    this.take = take;
    terminal.binaryType = 'arraybuffer';
    this.stream?.dispose();
    // xterm keeps queued writes across reset. Each stream needs its own emulator.
    if (this.renderer) this.mountEmulator();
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
    return this.s.hasCap(CAPS.DESK) && this.s.hasCap(CAPS.INPUT)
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

  mountEmulator(shippedFont) {
    this.pendingUrl = undefined;
    super.mountEmulator(shippedFont);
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

  get revealed() { return !!this.emulator && this.revealPhase === 'visible'; }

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
    super.destroy();
    this.stream?.dispose();
  }
}
