// One touch terminal on one stream, without the workspace around it: the emulator, the stream, the notices and the
// keyboard are the product's, the panes, tabs and lists are left out. `s` is the fixture's page.
import { finishClient } from '/js/client.js';
import { TerminalStream } from '/js/session/terminal-stream.js';
import { TouchTerminal } from '/js/ui/terminal/touch-terminal.js';
import { TerminalNotices } from '/js/ui/terminal/terminal-notices.js';
import { terminalKeyboardSink } from '/js/ui/input/keyboard.js';
import { store } from '/js/core/env.js';
import { t } from '/js/core/i18n.js';

export class FixtureTerminal extends TouchTerminal {
  constructor(s, target) {
    const shown = () => this.terminalVisible;
    super({
      root: s.root, stage: s.stage, osk: () => s.osk, keyboard: () => s.keyboard, ready: finishClient,
      visible: () => !s.stage.hidden, shown, blocked: () => s.blocked, searchable: () => this.revealed,
      context: () => this.attachment.canType ? this.selection : undefined,
      imageAccess: () => true, files: () => s.workspace, os: () => s.device.os, program: () => this.attachment.row?.program,
      canUsePaths: () => this.attachment.attached, usePath: (action, path) => s.workspace.offers.useTerminalPath(action, this.selection, path),
      programCopy: { live: () => this.attachment.running, copy: (text) => s.workspace.offers.terminalClipboard(this.attachment.number, text) },
      note: (...args) => s.note(...args), saveFont: (size) => store.set('deskway.terminalTextSize', String(size)),
      // No workspace and its confirmation here: a paste goes straight in.
      confirmPaste: (term, text, paste) => paste(text),
      mounted: () => this.setRevealPhase('pending'), scrolled: () => this.notices?.updateEarlier(), wrote: () => this.notices?.updateEarlier(),
      terminal: {
        send: (bytes, options) => this.attachment.send(bytes, options), resize: (size) => this.attachment.resize(size),
        inputReceipt: (send) => this.attachment.inputReceipt(send),
      },
    });
    this.s = s;
    const ended = () => { this.closeTerminalTools(); this.setRevealPhase('pending'); this.notices.showStatus(); this.notices.stopWaiting(); s.releaseAll(); s.ended = true; };
    this.attachment = new TerminalStream({
      workspace: () => s.control, connected: () => s.link.ready, wanted: () => true, watching: shown, target, timers: undefined,
      events: {
        reset: () => { if (this.renderer) this.mountEmulator(); this.notices.showStatus(); },
        prepare: () => this.prepare(), inputLost: (text, id) => s.osk.compose.appendDraft(id, text),
        output: (bytes, done) => this.writeOutput(bytes, done),
        changed: () => { this.notices.showWaiting(); this.notices.updateEarlier(); s.updateRemoteControls(); },
        leaving: () => { this.closeTerminalTools(); this.setRevealPhase('pending'); s.releaseAll(); },
        attached: (anchor) => { this.fit(); this.revealOutput(this.attachment, anchor); },
        drain: (done) => this.drainOutput(done), ended, taken: ended,
        failed: (why) => {
          if (why !== 'close') { this.closeTerminalTools(); this.revealOutput(this.attachment); }
          this.notices.showStatus(t(`terminal.error.${why}`));
        },
        refused: () => this.revealOutput(this.attachment),
      },
    });
    this.notices = new TerminalNotices({ stack: s.stack, stream: this.attachment, view: this, retry: () => this.attachment.retry(), choose() {},
      opening: { parent: () => !s.stage.hidden && this.el } });
    s.stage.prepend(this.el);
  }

  keyboardSink() { return terminalKeyboardSink(this); }
  get stream() { return this.attachment.channel; }
  get selection() { return this.attachment.wire; }
  get canType() { return this.revealed && this.attachment.canType; }
  resume() { this.attachment.update(); }
  select(target) { this.attachment.select(target); }

  prepare() {
    this.loading ??= this.load();
    return this.emulator ? this.dimensions() : this.loading.then(() => this.dimensions());
  }

  dimensions() {
    this.fit();
    return { rows: this.emulator.rows, cols: this.emulator.cols };
  }
}
