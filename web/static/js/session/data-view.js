// Terminal and Files share one authenticated connection and one toolbar.
import { dialog } from '../dialogs.js';
import { h, ICONS, loading, svg } from '../dom.js';
import { t } from '../i18n.js';
import { CAPS, Control, validate, CHANNEL } from '../proto.js';
import { keyedViews, setAttr, setText, syncChildren } from '../terminal-groups.js';
import { dropdown } from '../views/menu.js';
import { TerminalList } from './terminal-list.js';
import { TerminalOffers } from './terminal-offers.js';
import { displayName, pathText } from './file-listing.js';
import { FilesView } from './files-view.js';
import { FileTransfers } from './file-transfers.js';
import { TerminalView } from './terminal-view.js';
import { WorkspaceAccessCard } from './workspace-access.js';
import { toolButton } from './tool-button.js';

export class DataView {
  constructor(s, view, target, deviceStatus) {
    this.s = s;
    this.terminalList = new TerminalList(this, deviceStatus);
    this.currentView = view;
    this.access = s.mode === 'unified' ? null : {};
    this.accessCard = new WorkspaceAccessCard(s);
    s.stage.append(this.accessCard.el);
    this.choosingTerminal = target === 'choose';
    this.terminal = new TerminalView(s, this.choosingTerminal ? undefined : target, {
      taken: (id) => this.terminalTaken(id),
      ended: (id) => this.terminalEnded(id),
    });
    const transferView = [s.stack, () => s.connected && !this.workspaceBlocked, () => {
      this.files.update();
      s.updateRemoteControls();
    },
      (path) => this.files.uploaded(path), () => this.openTransfers(), () => {
        const manager = this.files.manager;
        if (!s.hasCap(CAPS.WORKSPACE) || manager?.channel.readyState === 'closed') return null;
        return manager?.ready ? manager : undefined;
      }];
    this.transfers = new FileTransfers(...transferView);
    this.files = new FilesView(s, this.transfers);
    this.buttons = this.terminal.buttons;
    this.viewText = h('span');
    this.viewButton = toolButton({
      class: 'picker', 'data-session-view': '', 'aria-expanded': 'false',
      onclick: () => s.toolbar.togglePanel('views'),
    }, this.viewText, svg(ICONS.chevron));
    this.navigation = [this.viewButton];
  }

  get terminalFiles() { return this.terminalOffers ??= new TerminalOffers(this); }
  get workspaceBlocked() { return this.access === null || !!this.access?.reason; }
  get filesVisible() { return this.currentView === 'files'; }
  get searchFocused() { return this.terminal.searchFocused; }
  get keyboardInput() { return this.filesVisible ? null : this.terminal; }
  get keyboardSurface() { return this.keyboardInput?.el; }
  get canBrowse() { return this.s.caps ? this.s.hasCap(CAPS.WORKSPACE) : this.s.device.caps?.includes(CAPS.WORKSPACE); }
  get canShowDesktop() {
    return this.s.mode === 'unified' && (this.s.caps ? this.s.hasCap(CAPS.DESK) : this.s.device.caps?.includes(CAPS.DESK));
  }
  get hasTerminal() { return this.terminal.opened || !!this.terminal.stream?.attached; }
  get keeps() { return this.terminal.keeps; }
  get canClose() { return this.terminal.canClose; }
  get controlsReady() { return !this.workspaceBlocked && !this.filesVisible && this.terminal.controlsReady; }
  get keyboardAvailable() { return !this.workspaceBlocked && !this.filesVisible && !this.choosingTerminal && this.terminal.keyboardAvailable; }
  get blocked() { return !this.controlsReady; }
  get recoveringNotice() { return this.filesVisible ? null : this.terminal.recoveringNotice; }
  get waiting() { return 'common.loading'; }

  bind() {
    this.terminal.bind();
    this.s.toolbar.addPanel('views', this.viewButton, () => this.viewPanel(), () => this.openViewPanel());
    this.show(this.currentView);
  }

  show(view) {
    if (this.currentView === 'terminal' && view !== 'terminal') {
      this.terminal.pauseOpening();
      if (this.s.mode === 'unified') this.terminal.suspend();
      else this.terminal.closeTerminalTools();
    }
    this.currentView = view;
    const blocked = this.workspaceBlocked;
    const files = this.filesVisible && !blocked;
    this.accessCard?.show(this.access, view !== 'desktop');
    const canBrowse = this.canBrowse;
    this.s.root.classList.toggle('files-session', files);
    this.s.stage.hidden = files;
    if (files) this.s.root.insertBefore(this.s.stack, this.s.toolbar.panels);
    else this.s.stage.append(this.s.stack);
    this.terminal.el.hidden = view !== 'terminal' || blocked;
    this.terminal.updateEarlierOutput();
    if (view !== 'terminal' || this.access?.reason || this.choosingTerminal) this.terminal.stopWaiting();
    this.terminal.status.hidden = view !== 'terminal' || blocked || !this.terminal.status.textContent;
    if (view !== 'desktop') this.s.osk.button.hidden = files || blocked;
    this.files.show(files);
    this.updateControls();
    if (view === 'desktop') return;
    this.s.updateRemoteControls();
    if (blocked) {
      if (this.access) {
        this.s.ready();
        queueMicrotask(() => this.s.firstContent());
      } else this.terminal.showWaiting();
    } else if (files) {
      if (this.s.caps && !canBrowse) {
        this.files.showNotice(t('files.unavailable'));
        this.s.firstContent();
      }
      if (this.files.listed) this.s.firstContent();
      if (this.s.connected && this.s.caps) this.s.ready();
    } else if (this.choosingTerminal) {
      this.openChooser();
      if (this.s.caps) this.s.ready();
    } else {
      this.terminal.resume();
      if (this.terminal.revealed && !this.terminal.switching) this.s.ready();
      this.s.stage.focus({ preventScroll: true });
    }
    if (!blocked) this.terminal.active();
    this.s.toolbar.show();
    this.s.layout();
    // On entry, let the caller register the session before releasing the launch cover.
    if (!files) queueMicrotask(() => { if (this.currentView === 'terminal') this.s.firstContent(); });
  }

  openChooser() {
    this.terminal.stopWaiting();
    if (this.s.toolbar.panelKind !== 'views') this.s.toolbar.togglePanel('views');
    else if (this.panelView !== 'terminal') {
      this.openViewPanel();
      this.s.toolbar.refreshPanel('views');
    }
    this.s.toolbar.show();
  }

  openViewPanel() {
    this.panelView = this.currentView;
    this.panelDirectory = null;
    if (this.panelView === 'terminal') this.openShellPanel();
  }

  viewPanel() {
    const views = [
      this.canShowDesktop && ['desktop', 'terminal.desktop'],
      ['terminal', 'terminal.label'],
      this.canBrowse && ['files', 'files.label'],
    ].filter(Boolean);
    const id = 'session-section-' + this.s.id;
    this.panelRoot ??= h('section', { class: 'panel view-panel', 'aria-label': t('terminal.switchView') });
    this.panelSwitcher ??= h('div', { class: 'view-segments', role: 'tablist', 'aria-label': t('terminal.switchView') });
    this.panelSection ??= h('div', { class: 'session-section', id });
    this.panelTabs ??= keyedViews((view) => h('button', {
      class: 'btn compact', type: 'button', role: 'tab', id: id + '-' + view,
      'data-session-target': view, 'aria-controls': id,
      onclick: () => {
        if (this.panelView === view) return;
        this.panelView = view;
        if (view === 'terminal') this.openShellPanel();
        this.s.toolbar.refreshPanel('views');
      },
    }));
    if (!views.some(([view]) => view === this.panelView)) this.panelView = 'terminal';
    const availableTabs = views.length > 1 ? views : [];
    const tabs = this.panelTabs(availableTabs.map(([view]) => view));
    syncChildren(this.panelSwitcher, availableTabs.map(([view, label]) => {
      const tab = tabs.get(view);
      setAttr(tab, 'aria-selected', view === this.panelView);
      setText(tab, t(label));
      return tab;
    }));
    setAttr(this.panelSection, 'role', tabs.size ? 'tabpanel' : null);
    setAttr(this.panelSection, 'aria-labelledby', tabs.get(this.panelView)?.id);
    const items = this.panelView === 'desktop' ? this.desktopSection()
      : this.panelView === 'files' ? this.filesSection() : this.terminalSection();
    syncChildren(this.panelSection, items);
    syncChildren(this.panelRoot, [tabs.size && this.panelSwitcher, this.panelSection]);
    return this.panelRoot;
  }

  pickerRow(name, run, { tags = [], detail, current, item } = {}) {
    return h('button', { class: 'list-row dense view-row', type: 'button', 'data-session-item': item,
      'aria-current': current ? 'true' : null, onclick: () => {
        this.s.toolbar.closePanel(this.s.stage);
        run();
      },
    }, h('span', { class: 'list-text text' }, h('span', { class: 'list-name' }, h('span', { class: 'name' }, name),
      tags.map((tag) => h('span', { class: 'tag' }, tag))), detail));
  }

  loadingChoices() {
    return h('div', { class: 'list' }, loading(t('common.loading'), 'list-row dense view-row'));
  }

  desktopSection() {
    const displays = this.s.displays.choices();
    if (!displays.length) return [this.loadingChoices()];
    return [h('div', { class: 'list' }, displays.map(({ id, name, primary, size, current }) =>
      this.pickerRow(name, () => this.s.showView('desktop', id), {
        tags: [primary && t('display.primary'), current && t('display.current')].filter(Boolean),
        detail: h('small', { class: 'list-sub' }, size), current, item: 'display',
      })))];
  }

  filesSection() {
    const { files } = this;
    if (!files.ready) return [this.loadingChoices()];
    const saved = files.savedFolder();
    const stream = this.terminal.stream;
    const directory = stream?.attached && !this.terminal.switching ? this.terminalDirectory(stream) : null;
    const rows = [
      saved && this.pickerRow(saved.length ? displayName(saved.at(-1)) : '/', () => this.openFiles(saved), {
        tags: [t('terminal.lastUsed')], detail: this.pickerPath(saved), item: 'saved-folder',
      }),
      directory && this.pickerRow(t('terminal.currentDirectory', { id: stream.id }),
        () => void this.terminalFiles.useTerminalPath('reveal', stream.id, '.'), {
          detail: directory.path ? this.pickerPath(directory.path) : directory.pending
            ? h('small', { class: 'list-sub' }, t('common.loading')) : null, item: 'terminal-directory',
        }),
      ...files.placeChoices().map(({ label, path }) => this.pickerRow(label, () => this.openFiles(path), { item: 'place' })),
    ].filter(Boolean);
    return [rows.length ? h('div', { class: 'list' }, rows) : null, h('button', {
      class: 'btn compact', type: 'button', onclick: () => {
        this.s.toolbar.closePanel(this.viewButton);
        files.pathDialog((path) => this.openFiles(path));
      },
    }, t('files.enterPath'))];
  }

  pickerPath(path) {
    const full = pathText(path, this.s.device.os);
    const chars = Array.from(full);
    const head = chars.slice(0, Math.max(0, chars.length - 12)).join('');
    const tail = chars.slice(-12).join('');
    return h('small', { class: 'list-sub panel-path', title: full, dir: 'ltr' }, h('span', {}, head), h('span', {}, tail));
  }

  terminalDirectory(stream) {
    const { manager } = this.files;
    const id = stream.id;
    const cached = this.panelDirectory;
    if (cached?.manager === manager && cached.stream === stream && cached.id === id) return cached;
    const directory = this.panelDirectory = { manager, stream, id, pending: true };
    this.terminalFiles.resolveTerminalPath(id, '.').then(({ dir }) => {
      directory.path = dir.path;
    }, () => {}).finally(() => {
      directory.pending = false;
      if (this.panelDirectory === directory) this.s.toolbar.refreshPanel('views');
    });
    return directory;
  }

  openFiles(path, options) {
    const opened = this.files.open(path, options);
    this.s.showView('files');
    return opened;
  }

  terminalSection() {
    if (this.workspaceBlocked) return [this.access?.reason ? h('div', { class: 'list' },
      this.pickerRow(t('terminal.label'), () => this.s.showView('terminal'), {
        detail: h('small', { class: 'list-sub' }, t('workspace.' + this.access.reason)), item: 'workspace-access',
      })) : this.loadingChoices()];
    const stream = this.terminal.stream;
    const choose = (target, take, group) => {
      const open = () => {
        if (this.s.closed) return;
        this.terminalList.takenId = undefined;
        this.s.toolbar.closePanel(this.s.stage);
        this.s.showView('terminal', target, take, group);
      };
      if (take) {
        dialog(t('terminal.takeOverTitle', { id: target }), null, [
          { label: t('common.cancel') },
          { label: t('terminal.takeOver'), primary: true, run: open },
        ]);
      } else open();
    };
    const { empty, items } = this.terminalList.terminalChoices({
      stream, choose, shellMenu: this.shellMenu(),
    });
    const reason = this.terminal.searchUnavailable;
    const tools = !empty ? h('div', { class: 'terminal-tools' },
      h('span', { title: reason }, h('button', {
        class: 'btn compact', type: 'button', disabled: !this.terminal.canSearch,
        title: reason, 'aria-description': reason, onclick: () => {
          this.s.toolbar.closePanel();
          this.terminal.openSearch();
        },
      }, t('terminal.search'))),
      this.terminal.fontStepper()) : null;
    return [tools, ...items];
  }

  openShellPanel() {
    this.shellFailed = false;
    this.shellReadOnOpen = true;
    this.readShellSettings();
  }

  readShellSettings() {
    if (this.workspaceBlocked || !this.s.connected || !this.s.hasCap(CAPS.SHELLS) || this.shellPending !== undefined) return;
    if (!this.shellReading) this.shellReading = this.s.send({ t: Control.SHELLS });
    if (this.shellReading) this.shellReadOnOpen = false;
  }

  shellSettings(message) {
    if (!this.s.hasCap(CAPS.SHELLS) || !this.shellReading || validate('control', message)) return;
    this.shellReading = false;
    this.shellSnapshot = message;
    this.terminalList.refreshPanel();
  }

  setShell(id) {
    if (!this.s.connected || !this.s.hasCap(CAPS.SHELLS) || this.shellReading || this.shellPending !== undefined
        || id === this.shellSnapshot?.current?.id) return;
    const seq = this.shellSequence = ((this.shellSequence ?? 0) + 1) >>> 0;
    this.shellFailed = !this.s.send({ t: Control.SET_SHELL, seq, id });
    if (!this.shellFailed) this.shellPending = seq;
    this.terminalList.refreshPanel();
  }

  shellSetResult(message) {
    if (!this.s.hasCap(CAPS.SHELLS) || validate('control', message) || message.seq !== this.shellPending) return;
    this.shellPending = undefined;
    this.shellFailed = !message.ok;
    if (message.ok) this.readShellSettings();
    this.terminalList.refreshPanel();
  }

  shellMenu() {
    const snapshot = this.shellSnapshot;
    if (!this.s.hasCap(CAPS.SHELLS) || !snapshot?.current || snapshot.shells.length < 2) return null;
    const { current, shells } = snapshot;
    const label = t('terminal.newShell');
    const button = h('button', { class: 'btn compact', type: 'button', 'aria-label': label + ' · ' + current.name,
      disabled: this.shellReading || this.shellPending !== undefined }, current.name, svg(ICONS.chevron));
    const menu = dropdown('terminal-shell:' + this.s.id, button,
      (item) => shells.map(({ id, name }) => item(name, () => this.setShell(id), { checked: id === current.id })),
      { floating: true, minAnchorWidth: true });
    return menu.el;
  }

  terminalTaken(id) {
    if (this.s.closed) return;
    this.terminalList.takenId = id;
    const { toolbar } = this.s;
    if (toolbar.panelKind !== 'views') toolbar.togglePanel('views');
    toolbar.show();
    if (!this.filesVisible) this.s.firstContent();
  }

  terminalEnded(id) {
    // The terminal channel can deliver the end before the revised list reaches the controller.
    if (id !== undefined) (this.terminalList.endedTerminals ??= new Set()).add(id);
    this.terminalList.takenId = undefined;
    if (this.currentView === 'terminal') this.s.showView('terminal', 'choose');
  }

  refreshTerminalList() { this.updateControls(); }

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
    this.terminalList.refreshPanel();
  }

  keyboardSink() { return this.terminal.keyboardSink(); }
  useChannels(channels) { if (channels.terminal) this.terminal.useChannels(channels); }

  applyCaps() {
    if (!this.s.hasCap(CAPS.WORKSPACE)) { this.s.connection.end('no_terminal'); return; }
    if (!this.s.hasCap(CAPS.SHELLS)) this.clearShellSettings();
    this.readOpenedShellPanel();
    if (!this.workspaceBlocked) this.connectFiles();
    this.show(this.currentView);
  }

  connectFiles() {
    this.files.connect(this.s.connection.pc);
    this.openTransfers();
  }

  workspaceAccess(message) {
    if (validate('control', message)) return;
    const { reason, account } = message;
    if (reason && this.access?.reason === reason && this.access.account === account) return;
    const wasReady = this.access !== null && !this.workspaceBlocked;
    this.access = { reason, account };
    if (wasReady) this.resetWorkspace();
    if (!this.workspaceBlocked) this.connectFiles();
    this.show(this.currentView);
    this.readOpenedShellPanel();
  }

  readOpenedShellPanel() {
    if (this.shellReadOnOpen && this.s.toolbar?.panelKind === 'views') this.readShellSettings();
  }

  active() {
    if (this.workspaceBlocked) return;
    this.readOpenedShellPanel();
    this.openTransfers();
    this.transfers.next();
    this.files.update();
    if (this.filesVisible && this.s.caps) this.s.ready();
    this.terminal.active();
  }

  recover() {
    this.terminal.pauseOpening();
    this.transfers.recover();
  }

  openTransfers() {
    if (!this.workspaceBlocked && this.s.connected && this.s.hasCap(CAPS.WORKSPACE) && !this.transfers.channel) {
      this.transfers.attach(this.s.connection.pc.createDataChannel(CHANNEL.FILE_TRANSFER));
    }
  }

  clearShellSettings() {
    this.shellSnapshot = this.shellPending = undefined;
    this.shellReading = this.shellFailed = this.shellReadOnOpen = false;
  }

  reconnect() {
    if (this.s.mode === 'unified') this.access = null;
    this.resetWorkspace();
    this.show(this.currentView);
  }

  resetWorkspace() {
    this.clearShellSettings();
    this.shellReadOnOpen = this.s.toolbar?.panelKind === 'views' && this.panelView === 'terminal';
    this.transfers.recover({ managerReplaced: true });
    this.terminalList.reset();
    this.terminalOffers?.clear();
    this.terminal.transportLost();
    this.files.detach();
  }
  terminate() { this.terminal.terminate({ then: () => this.s.leave() }); }

  destroy() {
    this.accessCard?.destroy();
    this.transfers.destroy();
    this.terminalOffers?.clear();
    this.files.destroy();
    this.terminal.destroy();
  }
}
