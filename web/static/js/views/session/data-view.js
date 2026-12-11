// Terminal and Files share one authenticated connection and one toolbar.
import { dialog } from '../page-dialogs.js';
import { h, svg } from '../../dom.js';
import { ICONS, loading } from '../../ui/controls.js';
import { t } from '../../i18n.js';
import { CAPS, Control } from '../../proto.js';
import { keyedViews, setAttr, setText, syncChildren } from '../../ui/dom-update.js';
import { dropdown } from '../../ui/menu.js';
import { TerminalList } from './terminal-list.js';
import { TerminalOffers } from './terminal-offers.js';
import { displayName, pathText } from './file-listing.js';
import { FilesView } from './files-view.js';
import { fileTransferView } from './transfer-list.js';
import { TerminalView } from './terminal-view.js';
import { WorkspaceAccessCard } from '../../ui/terminal/workspace-access.js';
import { toolButton } from '../../ui/tool-button.js';

export class DataView {
  constructor(s, view, target) {
    this.s = s;
    this.terminalList = new TerminalList(this);
    this.currentView = view;
    this.accessCard = new WorkspaceAccessCard({ id: s.id,
      unlock: (password) => s.connected ? s.control.request(Control.WORKSPACE_UNLOCK, { password }) : Promise.resolve(null),
      desktop: { available: () => this.canShowDesktop, open: () => s.showView('desktop') } });
    s.stage.append(this.accessCard.el);
    this.choosingTerminal = target === 'choose';
    this.terminal = new TerminalView(s, this.choosingTerminal ? undefined : target, {
      taken: (number) => this.terminalTaken(number),
      ended: (id) => this.terminalEnded(id),
    });
    this.transfers = fileTransferView(s.stack, {
      connected: () => s.connected && !this.workspaceBlocked,
      update: () => { this.files.update(); s.updateRemoteControls(); },
      uploaded: (path) => this.files.uploaded(path),
      reopen: () => this.openTransfers(),
      uploadManager: () => {
        const manager = this.files.manager;
        if (!s.hasCap(CAPS.WORKSPACE)) return null;
        return manager?.ready ? manager : undefined;
      },
    });
    this.files = new FilesView({ device: s.device, transfers: this.transfers, connected: () => s.connected,
      hasCap: (cap) => s.hasCap(cap), onContent: () => s.firstContent(), onControls: () => {
        s.updateRemoteControls();
        s.toolbar.refreshPanel('views');
      } });
    this.buttons = this.terminal.buttons;
    this.viewText = h('span');
    this.viewButton = toolButton({
      class: 'picker', 'data-session-view': '', 'aria-expanded': 'false',
      onclick: () => s.toolbar.togglePanel('views'),
    }, this.viewText, svg(ICONS.chevron));
  }

  get terminalFiles() {
    return this.terminalOffers ??= new TerminalOffers({ blocked: () => this.s.closed || this.workspaceBlocked,
      files: () => this.files, openFiles: (path, options) => this.openFiles(path, options), visible: () => this.filesVisible,
      device: this.s.device, here: () => this.s.here, stack: this.s.stack, note: (message) => this.s.note(message),
      numberFor: (wire) => this.terminal.attachment.wire === wire ? this.terminal.attachment.number
        : this.s.control?.rows?.find(({ id }) => id === wire)?.number });
  }
  get access() { return this.s.control?.access ?? null; }
  get workspaceBlocked() { return this.access === null || !!this.access?.reason; }
  get filesVisible() { return this.currentView === 'files'; }
  get searchFocused() { return this.terminal.searchFocused; }
  get keyboardInput() { return this.filesVisible ? null : this.terminal; }
  get keyboardSurface() { return this.keyboardInput?.el; }
  get canBrowse() { return this.s.caps ? this.s.hasCap(CAPS.WORKSPACE) : this.s.device.caps?.includes(CAPS.WORKSPACE); }
  get canShowDesktop() {
    return this.s.mode === 'unified' && (this.s.caps ? this.s.hasCap(CAPS.DESK) : this.s.device.caps?.includes(CAPS.DESK));
  }
  get hasTerminal() { return this.terminal.attachment.opened || this.terminal.attachment.attached; }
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
      if (this.s.mode === 'unified') this.terminal.suspend();
      else this.terminal.closeTerminalTools();
    }
    this.currentView = view;
    this.terminal.pauseOpening();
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
    if (this.panelView !== 'terminal') {
      this.openViewPanel('terminal');
      this.s.toolbar.refreshPanel('views');
    }
    this.s.toolbar.show();
  }

  openViewPanel(view = this.currentView) {
    this.panelView = view;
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
        this.openViewPanel(view);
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

  pickerRow(name, run, { tags = [], detail, current, item, disabled } = {}) {
    return h('button', { class: 'list-row dense view-row', type: 'button', disabled, 'data-session-item': item,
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
    const resolved = directory?.resolved;
    const rows = [
      saved && this.pickerRow(saved.length ? displayName(saved.at(-1)) : '/', () => this.openFiles(saved), {
        tags: [t('files.lastUsedFolder')], detail: this.pickerPath(saved), item: 'saved-folder',
      }),
      (resolved || directory?.pending) && this.pickerRow(t('terminal.currentDirectory', { id: stream.number }),
        () => void this.terminalFiles.useTerminalPath('reveal', stream.id, '.', resolved), {
          detail: resolved ? this.pickerPath(resolved.dir.path) : h('small', { class: 'list-sub' }, t('common.loading')),
          item: 'terminal-directory', disabled: !resolved,
        }),
      ...files.placeChoices().map(({ label, path }) => this.pickerRow(label, () => this.openFiles(path), { item: 'place' })),
    ].filter(Boolean);
    return [rows.length ? h('div', { class: 'list' }, rows) : null, h('button', {
      class: 'btn compact block', type: 'button', onclick: () => {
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
    this.terminalFiles.resolveTerminalPath(id, '.').then((resolved) => {
      directory.resolved = resolved;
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
    const choose = (target, { take, group, number } = {}) => {
      const open = () => {
        if (this.s.closed) return;
        this.terminalList.takenNumber = undefined;
        this.s.toolbar.closePanel(this.s.stage);
        this.s.showView('terminal', target, take, group);
      };
      if (take) {
        dialog(t('terminal.takeOverTitle', { id: number }), null, [
          { label: t('common.cancel') },
          { label: t('terminal.takeOver'), primary: true, run: open },
        ]);
      } else open();
    };
    const { empty, items } = this.terminalList.terminalChoices({
      stream, choose, shellMenu: this.shellMenu(),
    });
    const tools = !empty ? h('div', { class: 'terminal-tools' },
      this.terminal.canSearch ? h('button', {
        class: 'btn compact', type: 'button', onclick: () => {
          this.s.toolbar.closePanel();
          this.terminal.openSearch();
        },
      }, t('terminal.search')) : null,
      this.terminal.fontStepper()) : null;
    return [tools, ...items];
  }

  openShellPanel() {
    this.shellFailed = false;
    this.shellReadOnOpen = true;
    this.readShellSettings();
  }

  readShellSettings() {
    if (this.workspaceBlocked || !this.s.connected || !this.s.hasCap(CAPS.SHELLS) || this.shellPending || this.shellReading) return;
    const request = this.shellReading = this.s.control.request(Control.SHELLS);
    this.shellReadOnOpen = false;
    void request.then((message) => {
      if (this.shellReading !== request) return;
      this.shellReading = undefined;
      if (message) this.shellSnapshot = message;
      this.terminalList.refreshPanel();
    });
  }

  setShell(id) {
    if (!this.s.connected || !this.s.hasCap(CAPS.SHELLS) || this.shellReading || this.shellPending
        || id === this.shellSnapshot?.current?.id) return;
    const request = this.shellPending = this.s.control.request(Control.SET_SHELL, { id });
    this.shellFailed = false;
    this.terminalList.refreshPanel();
    void request.then((message) => {
      if (this.shellPending !== request) return;
      this.shellPending = undefined;
      this.shellFailed = !message?.ok;
      if (message?.ok) this.readShellSettings();
      this.terminalList.refreshPanel();
    });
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
      { floating: true, minAnchorWidth: true, preferAbove: () => this.s.osk.orientation() === 'portrait' });
    return menu.el;
  }

  terminalTaken(number) {
    if (this.s.closed) return;
    this.terminalList.takenNumber = number;
    this.openChooser();
    if (!this.filesVisible) this.s.firstContent();
  }

  terminalEnded(id) {
    // The terminal channel can deliver the end before the revised list reaches the controller.
    if (id !== undefined) (this.terminalList.endedTerminals ??= new Set()).add(id);
    this.terminalList.takenNumber = undefined;
    if (this.currentView === 'terminal') this.s.showView('terminal', 'choose');
  }

  refreshTerminalList() { this.updateControls(); }

  updateControls() {
    const stream = this.terminal.stream;
    const number = stream?.attached ? stream.number : undefined;
    const label = this.currentView === 'desktop' ? t('terminal.desktop')
      : this.filesVisible ? t('files.label')
        : number === undefined ? t('terminal.label') : t('terminal.numbered', { id: number });
    const hidden = !this.canBrowse && this.s.mode !== 'unified';
    if (this.viewButton.hidden !== hidden || this.viewText.textContent !== label) {
      this.viewText.textContent = label;
      this.viewButton.hidden = hidden;
      this.s.toolbar.fit();
    }
    this.terminalList.refreshPanel();
  }

  keyboardSink() { return this.terminal.keyboardSink(); }

  applyCaps() {
    if (!this.s.hasCap(CAPS.SHELLS)) this.clearShellSettings();
    this.readOpenedShellPanel();
    if (!this.workspaceBlocked) this.connectFiles();
    this.show(this.currentView);
  }

  connectFiles() {
    this.files.connect(this.s.control);
    this.openTransfers();
  }

  workspaceAccess(wasReady) {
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
    if (this.files.workspace) this.files.connect(this.files.workspace);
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
      this.transfers.attach(this.s.control.openTransfers());
    }
  }

  clearShellSettings() {
    this.shellSnapshot = this.shellPending = this.shellReading = undefined;
    this.shellFailed = this.shellReadOnOpen = false;
  }

  reconnect() {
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
