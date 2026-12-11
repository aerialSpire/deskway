import { terminalKeyboardSink } from './keyboard.js';
import { store } from '../../env.js';
import { finishClient } from '../../client.js';
import { t } from '../../i18n.js';
import { CAPS, Control } from '../../proto.js';
import { TerminalStream } from '../../session/terminal-stream.js';
import { TouchTerminal } from '../../ui/terminal/touch-terminal.js';
import { TerminalNotices } from '../../ui/terminal/terminal-notices.js';
import { typingQuestion } from '../../ui/terminal/shell/view.js';
import { dialog } from '../page-dialogs.js';

export class TerminalView extends TouchTerminal {
  constructor(s, target, { taken, ended } = {}) {
    const shown = () => this.terminalVisible && !s.workspace?.choosingTerminal;
    super({
      get root() { return s.root; },
      stage: s.stage, osk: () => s.osk, keyboard: () => s.keyboard,
      ready: finishClient,
      visible: () => !s.stage.hidden, shown, blocked: () => s.blocked,
      searchable: () => this.controlsReady,
      context: () => this.attachment.attached ? this.selection : undefined,
      imageAccess: () => this.keeps, files: () => s.workspace, os: () => s.device.os,
      program: () => this.attachment.row?.program,
      canUsePaths: () => this.attachment.attached && s.workspace?.canBrowse,
      usePath: (action, path) => s.workspace.terminalFiles.useTerminalPath(action, this.selection, path),
      programCopy: { live: () => this.attachment.running,
        copy: (text) => s.workspace?.terminalFiles.terminalClipboard(this.attachment.number, text) },
      note: (...args) => s.note(...args), saveFont: (size) => store.set('deskway.terminalTextSize', String(size)),
      beforeSearch: () => s.toolbar.hide(), closePanel: () => s.toolbar.closePanel(),
      mounted: () => this.setRevealPhase('pending'),
      scrolled: () => this.updateEarlierOutput(), wrote: () => this.updateEarlierOutput(),
      bufferChanged: () => s.workspace?.terminalList?.refreshPanel(),
      terminal: {
        send: (bytes) => this.attachment.send(bytes),
        resize: (size) => this.attachment.resize(size),
        inputReceipt: (send) => this.attachment.inputReceipt(send),
      },
    });
    this.s = s;
    this.buttons = { keyboard: s.osk.button };
    this.attachment = new TerminalStream({
      workspace: () => s.control, connected: () => s.connected,
      wanted: () => !s.workspace?.choosingTerminal && (s.currentView === 'terminal'
        || (s.mode !== 'unified' && (this.selection != null || this.attachment.opened))),
      watching: () => s.currentView === 'terminal' && shown() && !s.workspace?.workspaceBlocked,
      target,
      events: {
        reset: () => {
          this.pendingUrl = undefined;
          if (this.renderer) this.mountEmulator();
          this.notices.showStatus();
        },
        prepare: () => this.prepare(),
        output: (bytes, done) => this.writeOutput(bytes, done),
        changed: () => {
          if (!this.showWaiting() && !s.stage.hidden && !this.stream?.closing) this.stopWaiting();
          this.updateEarlierOutput();
          s.updateRemoteControls();
        },
        leaving: () => {
          this.closeTerminalTools();
          this.setRevealPhase('pending');
          s.releaseAll();
        },
        attached: (anchor) => {
          this.fit();
          this.revealOutput(this.attachment, anchor);
        },
        drain: (done) => this.drainOutput(done),
        taken: (number) => {
          this.useTouch(false);
          this.emulator?.dispose();
          this.emulator = this.fitter = null;
          taken?.(number);
        },
        ended: (id) => {
          this.closeTerminalTools();
          this.setRevealPhase('pending');
          this.notices.showStatus();
          this.stopWaiting();
          if (shown()) { s.releaseAll(); s.ready(); }
          ended?.(id);
        },
        failed: (why) => {
          if (why === 'close') s.ready();
          else {
            this.closeTerminalTools();
            this.revealOutput(this.attachment);
          }
          this.notices.showStatus(t(`terminal.error.${why}`));
        },
        refused: () => { this.closeTerminalTools(); this.revealOutput(this.attachment); this.updateReturnNotice(); },
        typing: (holder, useHere) => {
          this.stopWaiting();
          const [heading, text, label] = typingQuestion(holder);
          dialog(heading, text, [
            { label: t('common.cancel'), run: () => this.chooseAnother() },
            { label, primary: true, run: () => { if (!s.closed) useHere(); } },
          ]);
        },
        choose: () => this.chooseAnother(),
      },
    });
    this.notices = new TerminalNotices({ stack: s.stack, stream: this.attachment, view: this,
      opening: {
        parent: () => (s.currentView === undefined || s.currentView === 'terminal') && !s.stage.hidden && !s.workspace?.choosingTerminal
          && !s.workspace?.access?.reason && (this.el.hidden ? s.stage : this.el),
        show: (...args) => s.setWaiting(...args), current: (id) => s.noticeId === id,
        place: (parent) => s.placeNotice(parent), hide: (id) => s.ready(id),
      },
      retry: () => this.attachment.retry(),
      choose: () => this.chooseAnother(),
    });
    s.stage.prepend(this.el);
  }

  keyboardSink() { return terminalKeyboardSink(this); }

  get stream() { return this.attachment.channel; }
  get selection() { return this.attachment.wire; }
  get switching() { return this.attachment.switching; }
  get status() { return this.notices.status; }
  get controlsReady() { return this.revealed && this.attachment.running; }
  get keyboardAvailable() { return !this.switching && this.stream?.phase !== 'done'; }
  get keeps() { return this.s.caps ? this.s.hasCap(CAPS.WORKSPACE) : this.s.device.caps?.includes(CAPS.WORKSPACE); }
  get canClose() { return this.attachment.attached && !this.stream.closing; }
  get canSwitch() { return this.s.connected && this.keeps && !!this.stream && !this.switching && !this.stream.closing; }
  get recoveringNotice() { if (this.attachment.attached && this.keeps) return 'terminal.reconnecting'; }

  showWaiting() { return this.notices.showWaiting(); }
  stopWaiting() { this.notices.stopWaiting(); }
  updateEarlierOutput() { this.notices?.updateEarlier(); }
  updateReturnNotice() { this.notices.updateRefusal(); }
  resume() { this.attachment.update(); }
  active() { this.resume(); this.fit(); }
  pauseOpening() { this.attachment.changed(); }

  select(target, { chosen, group } = {}) {
    if (this.stream && this.stream.phase !== 'ready' && this.s.mode !== 'unified' && !this.canSwitch) return;
    this.attachment.select(target, { chosen: chosen && this.s.takeover, group });
  }

  chooseAnother() {
    this.s.showView('terminal', 'choose');
    this.attachment.select(undefined);
  }

  suspend() {
    this.closeTerminalTools();
    this.pendingUrl = undefined;
    this.interaction?.cancel();
    this.attachment.suspend();
  }

  transportLost() {
    this.closeTerminalTools();
    this.pendingUrl = undefined;
    this.interaction?.cancel();
    this.setRevealPhase('pending');
    this.attachment.transportLost();
  }

  prepare() {
    if (!this.loading) this.loading = this.load();
    if (this.emulator) return this.dimensions();
    return this.loading.then(() => {
      if (!this.emulator) throw new Error('terminal emulator');
      return this.dimensions();
    });
  }

  dimensions() {
    this.fit();
    return { rows: this.emulator.rows, cols: this.emulator.cols };
  }

  get canOpenUrl() {
    return this.s.hasCap(CAPS.DESK) && this.s.hasCap(CAPS.INPUT) && this.attachment.running;
  }

  openUrl(url) {
    if (!this.canOpenUrl) return;
    this.urlSeq = ((this.urlSeq ?? 0) + 1) >>> 0;
    this.pendingUrl = this.urlSeq;
    this.s.send({ t: Control.OPEN_TERMINAL_URL, seq: this.urlSeq, id: this.selection, url: url.href });
  }

  urlResult({ seq, ok }) {
    if (seq !== this.pendingUrl || this.s.currentView !== 'terminal') return;
    this.pendingUrl = undefined;
    if (ok) this.s.showView('desktop');
    else this.notices.showStatus(t('terminal.openLinkFailed'));
  }

  terminate({ then } = {}) {
    if (this.attachment.terminate(then)) {
      this.s.setWaiting(t('terminal.closing'));
      this.s.updateRemoteControls();
    }
  }

  destroy() {
    this.attachment.close();
    this.stopWaiting();
    super.destroy();
  }
}
