// Terminal and Files share one authenticated connection and one toolbar.
import { dialog } from '../dialogs.js';
import { h, ICONS, svg } from '../dom.js';
import { agoText, t } from '../i18n.js';
import { CAPS, Control, validate, CHANNEL } from '../proto.js';
import { terminalActions, terminalTakenNotice } from '../terminal-ui.js';
import { dropdown } from '../views/menu.js';
import { FilesView } from './files-view.js';
import { FileTransfers } from './file-transfers.js';
import { TerminalView } from './terminal-view.js';

// A locked host has ended the connection. The page can reconnect with the same page handle.
const interrupted = new Map();

export class DataView {
  constructor(s, view, target, deviceStatus) {
    this.s = s;
    this.deviceStatus = deviceStatus;
    this.currentView = view;
    this.terminal = new TerminalView(s, target, (id) => this.terminalTaken(id));
    this.strip = h('div', { class: 'file-transfer-strip' });
    const transferView = [this.strip, () => s.connected, () => this.files.update(),
      (path) => this.files.uploaded(path), () => this.openTransfers(), () => {
        const manager = this.files.manager;
        if (!s.hasCap(CAPS.WORKSPACE) || manager?.channel.readyState === 'closed') return null;
        return manager?.ready ? manager : undefined;
      }];
    const previous = interrupted.get(s.device.id);
    interrupted.delete(s.device.id);
    this.transfers = previous || new FileTransfers(...transferView);
    if (previous) previous.mount(...transferView);
    this.files = new FilesView(s, this.transfers);
    this.buttons = this.terminal.buttons;
    this.viewText = h('span');
    this.viewButton = h('button', {
      class: 'tool', type: 'button', 'data-session-view': '', 'aria-expanded': 'false',
      onclick: () => s.toolbar.togglePanel('terminals'),
    }, this.viewText, h('span', { class: 'route-arrow' }, svg(ICONS.chevron)));
    this.navigation = [this.viewButton];
  }

  get filesVisible() { return this.currentView === 'files'; }
  get searchFocused() { return this.terminal.searchFocused; }
  get canBrowse() { return this.s.caps ? this.s.hasCap(CAPS.WORKSPACE) : this.s.device.caps?.includes(CAPS.WORKSPACE); }
  get hasTerminal() { return this.terminal.opened || !!this.terminal.stream?.attached; }
  get keeps() { return this.terminal.keeps; }
  get canClose() { return this.terminal.canClose; }
  get controlsReady() { return !this.filesVisible && this.terminal.controlsReady; }
  get blocked() { return !this.controlsReady; }
  get connectingNotice() { return this.filesVisible ? null : this.terminal.connectingNotice; }
  get recoveringNotice() { return this.filesVisible ? null : this.terminal.recoveringNotice; }
  get waiting() { return this.filesVisible ? 'common.loading' : this.terminal.waiting; }

  bind() {
    this.terminal.bind();
    this.s.toolbar.addPanel('terminals', this.viewButton, () => this.terminalPanel(), () => this.openShellPanel());
    this.show(this.currentView);
  }

  show(view) {
    if (this.currentView === 'terminal' && view !== 'terminal') {
      if (this.s.mode === 'unified') this.terminal.suspend();
      else this.terminal.closeTerminalTools();
    }
    this.currentView = view;
    const files = this.filesVisible;
    const canBrowse = this.canBrowse;
    this.s.root.classList.toggle('files-session', files);
    this.s.stage.hidden = files;
    if (files) this.s.root.insertBefore(this.s.stack, this.s.toolbar.panels);
    else this.s.stage.append(this.s.stack);
    this.terminal.el.hidden = view !== 'terminal';
    this.terminal.status.hidden = view !== 'terminal' || !this.terminal.status.textContent;
    if (view !== 'desktop') this.s.osk.button.hidden = files;
    if (files) this.s.osk.toggle(false);
    this.files.show(files);
    this.updateControls();
    if (view === 'desktop') return;
    if (!files) this.terminal.openKeyboard();
    this.s.updateRemoteControls();
    if (files) {
      if (this.s.caps && !canBrowse) {
        this.files.showNotice(t('files.unavailable'));
        this.s.firstContent();
      }
      if (this.files.listed) this.s.firstContent();
      if (this.s.connected && this.s.caps) this.s.ready();
    } else {
      this.terminal.resume();
      const stream = this.terminal.stream;
      if (this.s.connected && stream?.phase !== 'done' && (!stream?.attached || !this.terminal.revealed)) {
        this.s.setWaiting(t(this.terminal.waiting));
      }
      this.s.stage.focus({ preventScroll: true });
    }
    this.terminal.active();
    this.s.toolbar.show();
    this.s.layout();
    // On entry, let the caller register the session before releasing the launch cover.
    if (!files) queueMicrotask(() => { if (this.currentView === 'terminal') this.s.firstContent(); });
  }

  terminalPanel() {
    const stream = this.terminal.stream;
    const choose = (target, take) => {
      const open = () => {
        if (this.s.closed) return;
        this.takenId = undefined;
        this.s.toolbar.closePanel(this.s.stage);
        this.s.showView('terminal', target, take);
      };
      if (take) {
        dialog(t('terminal.takeOverTitle', { id: target }), null, [
          { label: t('common.cancel') },
          { label: t('terminal.takeOver'), primary: true, run: open },
        ]);
      } else open();
    };
    const { rows, newTerminal } = terminalActions(this.terminalDevice(), t, (since) => agoText(since, { seen: false }),
      choose, stream?.attached ? stream.id : undefined, this.s.takeover);
    const viewRow = (view, label, detail) => {
      const current = this.currentView === view;
      return h('div', { class: 'notice view-row' },
        h('span', { class: 'text' }, t(label), detail ? h('small', { class: 'sub' }, detail) : null),
        h('button', { class: 'btn compact', type: 'button', 'data-session-target': view, disabled: current, onclick: () => {
          this.s.toolbar.closePanel(this.viewButton);
          this.s.showView(view);
        } }, t(current ? 'terminal.currentView' : 'terminal.openView')));
    };
    const fallback = !this.s.hasCap(CAPS.WORKSPACE) && this.currentView !== 'terminal';
    const search = this.currentView === 'terminal' ? h('div', { class: 'notice view-row' },
      h('span', { class: 'text' }, t('terminal.search')),
      h('button', { class: 'btn compact', type: 'button', disabled: !this.terminal.canSearch, onclick: () => {
        this.s.toolbar.closePanel();
        this.terminal.openSearch();
      } }, t('terminal.openView'))) : null;
    return h('section', { class: 'panel terminal-picker', 'aria-label': t('terminal.switchView') },
      this.s.mode === 'unified' ? viewRow('desktop', 'terminal.desktop', this.s.video.pictureBtn.textContent) : null,
      this.canBrowse ? viewRow('files', 'files.label', this.files.lastFolder) : null,
      fallback ? viewRow('terminal', 'terminal.label') : null,
      this.takenId === undefined ? null : h('div', { class: 'notice', role: 'status' }, terminalTakenNotice(t, this.takenId)),
      rows.map(({ text, label, run, disabled, title, lastOutput, bell, shell, split }) => {
        const detail = [title, lastOutput, bell].filter(Boolean).join(' · ');
        const heading = split && this.s.hasCap(CAPS.SHELLS)
          ? [split[0], ' ', h('span', { class: 'tag' }, shell), split[1]] : text;
        return h('div', { class: 'notice view-row' }, h('span', { class: 'text' }, heading,
          detail ? h('small', { class: 'sub' }, detail) : null),
        h('button', { class: 'btn compact', type: 'button', 'aria-label': label + ' · ' + text, disabled, onclick: run }, label));
      }),
      this.s.hasCap(CAPS.WORKSPACE)
        ? h('button', { class: 'btn compact block', type: 'button', onclick: newTerminal.run }, newTerminal.label) : null,
      this.shellRow(),
      search,
      this.currentView === 'terminal' ? this.terminal.fontStepper() : null);
  }

  openShellPanel() {
    this.shellFailed = false;
    this.shellReadOnOpen = true;
    this.readShellSettings();
  }

  readShellSettings() {
    if (!this.s.connected || !this.s.hasCap(CAPS.SHELLS) || this.shellPending !== undefined) return;
    if (!this.shellReading) this.shellReading = this.s.send({ t: Control.SHELLS });
    if (this.shellReading) this.shellReadOnOpen = false;
  }

  shellSettings(message) {
    if (!this.s.hasCap(CAPS.SHELLS) || !this.shellReading || validate('control', message)) return;
    this.shellReading = false;
    this.shellSnapshot = message;
    this.s.toolbar.refreshPanel('terminals');
  }

  setShell(id) {
    if (!this.s.connected || !this.s.hasCap(CAPS.SHELLS) || this.shellReading || this.shellPending !== undefined
        || id === this.shellSnapshot?.current?.id) return;
    const seq = this.shellSequence = ((this.shellSequence ?? 0) + 1) >>> 0;
    this.shellFailed = !this.s.send({ t: Control.SET_SHELL, seq, id });
    if (!this.shellFailed) this.shellPending = seq;
    this.s.toolbar.refreshPanel('terminals');
  }

  shellSetResult(message) {
    if (!this.s.hasCap(CAPS.SHELLS) || validate('control', message) || message.seq !== this.shellPending) return;
    this.shellPending = undefined;
    this.shellFailed = !message.ok;
    if (message.ok) this.readShellSettings();
    this.s.toolbar.refreshPanel('terminals');
  }

  shellRow() {
    const snapshot = this.shellSnapshot;
    if (!this.s.hasCap(CAPS.SHELLS) || !snapshot?.current || snapshot.shells.length < 2) return null;
    const { current, directory, shells } = snapshot;
    const label = t('terminal.newShell');
    const button = h('button', { class: 'btn compact', type: 'button', 'aria-label': label + ' · ' + current.name,
      disabled: this.shellReading || this.shellPending !== undefined }, current.name, svg(ICONS.chevron));
    const menu = dropdown('terminal-shell:' + this.s.id, button,
      (item) => shells.map(({ id, name }) => item(name, () => this.setShell(id), { checked: id === current.id })),
      { floating: true });
    return h('div', { class: 'notice view-row' },
      h('span', { class: 'text' }, label,
        directory ? h('small', { class: 'sub' }, directory) : null,
        this.shellFailed ? h('small', { class: 'sub', role: 'status' }, t('terminal.shellSetFailed')) : null),
      menu.el);
  }

  terminalTaken(id) {
    if (this.s.closed) return;
    this.takenId = id;
    const { toolbar } = this.s;
    if (toolbar.panelKind !== 'terminals') toolbar.togglePanel('terminals');
    toolbar.show();
    if (!this.filesVisible) this.s.firstContent();
  }

  refreshTerminalList() { this.updateControls(); }

  terminalDevice() {
    const device = this.deviceStatus();
    return this.s.hasCap(CAPS.WORKSPACE) ? { ...device, terminals: this.rows ?? device?.terminals } : device;
  }

  terminalList(message) {
    if (!this.s.hasCap(CAPS.WORKSPACE) || validate('control', message) || message.rev <= (this.revision ?? 0)) return;
    if (message.rev !== this.pendingRevision) {
      if (message.rev < (this.pendingRevision ?? 0)) return;
      this.pendingRevision = message.rev;
      this.pendingRows = [];
    }
    this.pendingRows.push(...message.terminals);
    if (message.more) return;
    this.revision = message.rev;
    this.rows = this.pendingRows;
    this.pendingRows = null;
    this.updateControls();
  }

  updateControls() {
    const stream = this.terminal.stream;
    const id = stream?.attached ? stream.id : undefined;
    const label = this.currentView === 'desktop' ? t('terminal.desktop')
      : this.filesVisible ? t('files.label')
        : id === undefined ? t('terminal.label') : t('terminal.numbered', { id });
    const hidden = !this.canBrowse && this.s.mode !== 'unified';
    if (this.viewButton.hidden !== hidden || this.viewText.textContent !== label) {
      this.viewText.textContent = label;
      this.viewButton.hidden = hidden;
      this.s.toolbar.fit();
    }
    this.s.toolbar.refreshPanel('terminals');
  }

  keyboardSink() { return this.terminal.keyboardSink(); }
  useChannels(channels) { if (channels.terminal) this.terminal.useChannels(channels); }

  applyCaps() {
    if (!this.s.hasCap(CAPS.WORKSPACE)) { this.s.connection.end('no_terminal'); return; }
    if (!this.s.hasCap(CAPS.SHELLS)) this.clearShellSettings();
    this.readOpenedShellPanel();
    this.files.connect(this.s.connection.pc);
    this.openTransfers();
    this.show(this.currentView);
  }

  readOpenedShellPanel() {
    if (this.shellReadOnOpen && this.s.toolbar?.panelKind === 'terminals') this.readShellSettings();
  }

  active() {
    this.readOpenedShellPanel();
    this.openTransfers();
    this.transfers.next();
    this.files.update();
    if (this.filesVisible && this.s.caps) this.s.ready();
    this.terminal.active();
  }

  recover() {
    this.transfers.recover();
  }

  openTransfers() {
    if (this.s.connected && this.s.hasCap(CAPS.WORKSPACE) && !this.transfers.channel) {
      this.transfers.attach(this.s.connection.pc.createDataChannel(CHANNEL.FILE_TRANSFER));
    }
  }

  clearShellSettings() {
    this.shellSnapshot = this.shellPending = undefined;
    this.shellReading = this.shellFailed = this.shellReadOnOpen = false;
  }

  reconnect() {
    this.clearShellSettings();
    this.shellReadOnOpen = this.s.toolbar?.panelKind === 'terminals';
    this.recover();
    this.revision = this.pendingRevision = undefined;
    this.pendingRows = this.rows = undefined;
    this.terminal.transportLost();
    this.files.detach();
  }
  placeIme(...args) { this.terminal.placeIme(...args); }
  placeKeypad(...args) { this.terminal.placeKeypad(...args); }
  terminate() { this.terminal.terminate(); }

  destroy(locked) {
    if (locked && this.transfers.park()) {
      interrupted.set(this.s.device.id, this.transfers);
    } else {
      this.transfers.destroy();
    }
    this.files.destroy();
    this.terminal.destroy();
  }
}
