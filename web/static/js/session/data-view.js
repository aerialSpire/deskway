// Terminal and Files share one authenticated connection and one toolbar.
import { dialog, formDialog, shownError } from '../dialogs.js';
import { h, ICONS, svg } from '../dom.js';
import { agoText, t } from '../i18n.js';
import { CAPS, Control, validate, CHANNEL } from '../proto.js';
import { terminalActions, terminalTakenNotice } from '../terminal-ui.js';
import { dropdown, moreButton } from '../views/menu.js';
import { store } from '../env.js';
import { alertCount, groupActions, groupName, groupSections, memberCount, rowCommands, sectionCommands } from '../terminal-groups.js';
import { TerminalOffers } from './terminal-offers.js';
import { FilesView } from './files-view.js';
import { folderPicker } from './folder-picker.js';
import { decodeName } from './file-listing.js';
import { FileTransfers } from './file-transfers.js';
import { TerminalView } from './terminal-view.js';
import { WorkspaceAccessCard } from './workspace-access.js';
import { toolButton } from './tool-button.js';

export class DataView {
  constructor(s, view, target, deviceStatus) {
    this.s = s;
    this.deviceStatus = deviceStatus;
    this.currentView = view;
    this.access = s.mode === 'unified' ? null : {};
    this.accessCard = new WorkspaceAccessCard(s);
    s.stage.append(this.accessCard.el);
    this.choosingTerminal = target === 'choose';
    this.terminal = new TerminalView(s, this.choosingTerminal ? undefined : target, {
      taken: (id) => this.terminalTaken(id),
      ended: (id) => this.terminalEnded(id),
    });
    const transferView = [s.stack, () => s.connected && !this.workspaceBlocked, () => this.files.update(),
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
      onclick: () => s.toolbar.togglePanel('terminals'),
    }, this.viewText, svg(ICONS.chevron));
    this.navigation = [this.viewButton];
  }

  get workspaceBlocked() { return this.access === null || !!this.access?.reason; }
  get groupKey() { return `deskway.terminalGroups.${this.s.device.id}`; }
  get collapsedGroups() {
    if (!this.groupCollapse) {
      let saved;
      try { saved = JSON.parse(store.get(this.groupKey)); }
      catch { /* A visit without saved state starts expanded. */ }
      this.groupCollapse = new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : []);
    }
    return this.groupCollapse;
  }
  get filesVisible() { return this.currentView === 'files'; }
  get searchFocused() { return this.terminal.searchFocused; }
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
    this.s.toolbar.addPanel('terminals', this.viewButton, () => this.terminalPanel(), () => this.openShellPanel());
    this.show(this.currentView);
  }

  show(view) {
    if (this.currentView === 'terminal' && view !== 'terminal') {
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
      if (this.terminal.stream?.attached && !this.terminal.switching) this.terminal.compose.restore(this.terminal.stream.id);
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
    if (this.s.toolbar.panelKind !== 'terminals') this.s.toolbar.togglePanel('terminals');
    this.s.toolbar.show();
  }

  terminalPanel() {
    const stream = this.terminal.stream;
    const choose = (target, take, group) => {
      const open = () => {
        if (this.s.closed) return;
        this.takenId = undefined;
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
    const now = Date.now() / 1000;
    const { rows, newTerminal } = terminalActions(this.terminalDevice(), t, (since) => agoText(since, { seen: false }),
      choose, stream?.attached ? stream.id : undefined, this.s.takeover, now, this.terminal.lastUsed);
    const empty = this.choosingTerminal && !rows.length;
    clearTimeout(this.statusTimer);
    const next = Math.min(...rows.map((row) => row.recentUntil ?? Infinity));
    if (Number.isFinite(next)) this.statusTimer = setTimeout(() => this.s.toolbar.refreshPanel('terminals'), Math.min(60, next - now) * 1000);
    const views = [
      this.canShowDesktop && ['desktop', 'terminal.desktop'],
      ['terminal', 'terminal.label'],
      this.canBrowse && ['files', 'files.label'],
    ].filter(Boolean);
    const switcher = views.length > 1 ? h('div', { class: 'view-segments', role: 'group', 'aria-label': t('terminal.switchView') },
      views.map(([view, label]) => h('button', {
        class: 'btn compact', type: 'button', 'data-session-target': view, 'aria-pressed': String(this.currentView === view),
        onclick: () => {
          this.s.toolbar.closePanel(this.viewButton);
          if (this.currentView === view) return;
          const target = view === 'terminal' && (!stream?.attached || this.terminal.switching)
            ? this.terminalDevice()?.terminals?.length ? 'choose' : null
            : undefined;
          this.s.showView(view, target);
        },
      }, t(label)))) : null;
    const reason = this.terminal.searchUnavailable;
    const tools = !empty && !this.workspaceBlocked && this.currentView === 'terminal' ? h('div', { class: 'terminal-tools' },
      h('span', { title: reason }, h('button', {
        class: 'btn compact', type: 'button', disabled: !this.terminal.canSearch,
        title: reason, 'aria-description': reason, onclick: () => {
          this.s.toolbar.closePanel();
          this.terminal.openSearch();
        },
      }, t('terminal.search'))),
      this.terminal.compose.button('btn compact', () => this.s.toolbar.closePanel()),
      this.terminal.fontStepper(),
      stream?.attached ? h('button', { class: 'btn compact', type: 'button', onclick: () => {
        this.s.toolbar.closePanel();
        void this.useTerminalPath('reveal', stream.id, '.');
      } }, t('terminal.cwdInFiles')) : null) : null;
    const shellMenu = this.workspaceBlocked ? null : this.shellMenu();
    return h('section', { class: 'panel terminal-picker', 'aria-label': t('terminal.switchView') },
      switcher, tools,
      ...(this.workspaceBlocked ? [] : this.terminalChoices(rows, newTerminal, shellMenu, (group) => choose(null, false, group), empty)));
  }

  terminalChoices(rows, newTerminal, shellMenu, open, empty) {
    const newButton = h('button', { class: 'btn compact', type: 'button', onclick: newTerminal.run }, newTerminal.label);
    if (empty) return [
      h('div', { class: 'sub' }, t('terminal.empty')),
      h('div', { class: 'terminal-create' }, newButton,
        h('button', { class: 'btn compact', type: 'button', onclick: () => this.s.leave() }, t('tb.disconnect'))),
    ];
    const actions = this.groups && this.terminalGroupActions(open);
    const sections = actions ? groupSections(this.groups, rows) : [];
    const pinned = rows.find((row) => row.lastUsed);
    const pinnedGroup = pinned && sections.find((section) => section.rows.includes(pinned))?.group;
    return [
      this.takenId === undefined ? null : h('div', { class: 'notice', role: 'status' }, terminalTakenNotice(t, this.takenId)),
      actions ? h('div', { class: 'terminal-group-list' },
        pinnedGroup ? h('div', { class: 'list' }, this.terminalRow(pinned, pinnedGroup, actions)) : null,
        sections.map((section) => this.terminalSection(section, actions, pinned)))
        : rows.length ? h('div', { class: 'list' }, rows.map((row) => this.terminalRow(row))) : null,
      this.s.hasCap(CAPS.WORKSPACE)
        ? h('div', { class: 'terminal-create' }, newButton, actions && this.s.connected ? h('button', { class: 'btn compact', type: 'button',
          onclick: () => actions.create() }, t('terminal.groupCreate')) : null, shellMenu) : null,
      this.shellFailed ? h('small', { class: 'sub', role: 'status' }, t('terminal.shellSetFailed')) : null];
  }

  terminalRow(row, group, actions) {
    const { id, closable, heading, status, tone, label, run, disabled, title, lastOutput, bell, shell, detail, notice, lastUsed } = row;
    const menu = actions && this.groupMenu(`terminal-row:${id}`, heading, rowCommands(row, group, t, actions));
    return h('div', { class: 'list-row dense view-row', oncontextmenu: menu ? (event) => {
      event.preventDefault();
      menu.open();
    } : null }, h('span', { class: 'list-text text' }, heading,
      shell && this.s.hasCap(CAPS.SHELLS) ? h('span', { class: 'tag' }, shell) : null,
      lastUsed ? h('span', { class: 'tag' }, t('terminal.lastUsed')) : null,
      h('small', { class: 'sub' }, h('span', { class: `dot ${tone}`, 'aria-hidden': 'true' }),
        [detail, notice ?? bell, lastOutput, status].filter(Boolean).join(' · ')),
      title ? h('small', { class: 'sub' }, title) : null),
    h('button', { class: 'btn compact', type: 'button', 'aria-label': label + ' · ' + heading, disabled, onclick: run }, label), menu?.el,
    this.s.connected && this.rows && closable ? h('button', {
      class: 'btn icon compact', type: 'button', 'aria-label': t('terminal.closeLabel', { id }),
      disabled: this.endingTerminals?.has(id), onclick: () => this.confirmEndTerminal(id),
    }, svg(ICONS.close)) : null);
  }

  groupMenu(id, label, commands) {
    if (!commands.length || !this.s.connected) return undefined;
    return dropdown(id, moreButton(t('terminal.groupMenu', { name: label })),
      (item) => commands.map(([label, run]) => item(label, run)), { floating: 'top-layer' });
  }

  terminalSection({ group, rows, alerts }, actions, pinned) {
    const visible = rows.filter((row) => row !== pinned);
    const name = groupName(group, t);
    const collapsed = this.collapsedGroups.has(group.id);
    const menu = this.groupMenu(`terminal-group:${group.id}`, name, sectionCommands(group, this.groups, t, actions));
    return h('section', { class: 'terminal-group-section', 'data-group': group.id },
      h('div', { class: 'terminal-group-header' },
        h('button', { class: 'btn text compact terminal-group-toggle', type: 'button', 'aria-expanded': String(!collapsed), onclick: () => {
          if (collapsed) this.collapsedGroups.delete(group.id);
          else this.collapsedGroups.add(group.id);
          store.set(this.groupKey, JSON.stringify([...this.collapsedGroups]));
          this.s.toolbar.refreshPanel('terminals');
        } }, h('span', { class: 'terminal-group-mark', 'data-color': group.color, 'aria-hidden': 'true' }),
        h('bdi', {}, name), h('small', {}, memberCount(t, rows.length)),
        alerts ? h('small', { class: 'warn' }, alertCount(t, alerts)) : null, svg(ICONS.chevron)), menu?.el),
      collapsed ? null : h('div', { class: 'terminal-group-body' },
        visible.length ? h('div', { class: 'list' }, visible.map((row) => this.terminalRow(row, group, actions))) : null,
        group.kind !== 'other' ? h('button', { class: 'btn compact', type: 'button', onclick: () => actions.open(group.id) },
          t('terminal.groupNewTerminal')) : null));
  }

  terminalGroupActions(open) {
    return groupActions({ t, groups: this.groups, open,
      edit: (change) => this.editTerminalGroup(change),
      input: (title, value, run) => {
        const field = h('input', { class: 'input', required: true, value, 'aria-label': title });
        formDialog(title, null, [field], t('common.save'), () => {
          const name = field.value.trim();
          if (!name || [...name].length > 40) throw shownError('terminal.groupNameInvalid');
          run(name);
        });
      },
      choose: (title, choices) => dialog(title, null, [
        { label: t('common.cancel') },
        ...choices.map(([label, run, color]) => ({ label: [color && h('span', { class: 'terminal-group-mark', 'data-color': color }), label], run })),
      ]),
      directory: (group, run) => dialog(t('terminal.groupDirectory'), group.directory,
        [{ label: t('common.cancel') }, group.directory && { label: t('terminal.groupClearDirectory'), run: () => run('') },
          { label: t('terminal.groupChooseDirectory'), primary: true, run: () => void this.chooseGroupDirectory(group, run) }]),
      confirm: (title, label, run) => dialog(title, null, [{ label: t('common.cancel') }, { label, run, danger: true }]),
    });
  }

  async chooseGroupDirectory(group, run) {
    const manager = this.files.manager;
    if (!manager?.ready) { this.s.note(t('terminal.groupFailed')); return; }
    try {
      const path = group.directory ? (await manager.request('resolve_dir', { text: group.directory }, 'directory').catch(() => null))?.dir.path : undefined;
      const dir = await folderPicker(manager, { title: t('terminal.groupDirectory'), accept: t('common.save'), path, space: (volume) => this.files.space(volume) });
      if (!dir || this.files.manager !== manager) return;
      const parts = dir.path.map((key) => decodeName(key).value);
      if (parts.some((part) => part === undefined)) { this.s.note(t('terminal.groupFailed')); return; }
      const directory = this.s.device.os === 'windows' ? parts.join('\\') + (parts.length === 1 ? '\\' : '') : '/' + parts.join('/');
      run(directory);
    } catch { this.s.note(t('terminal.groupFailed')); }
  }

  editTerminalGroup(change) {
    if (this.workspaceBlocked || !this.s.connected || !this.groups) return;
    const seq = this.groupSequence = ((this.groupSequence ?? 0) + 1) >>> 0;
    if (!this.s.send({ t: Control.TERMINAL_GROUP, seq, op: change })) this.s.note(t('terminal.groupFailed'));
    else (this.groupPending ??= new Set()).add(seq);
  }

  terminalGroupResult(message) {
    if (validate('control', message) || !this.groupPending?.delete(message.seq)) return;
    if (!message.ok) this.s.note(t('terminal.groupFailed'));
  }

  confirmEndTerminal(id) {
    const connection = this.s.connection;
    dialog(t('terminal.closeTitle', { id }), t('terminal.closeDetail'), [
      { label: t('common.cancel') },
      { label: t('common.close'), danger: true, run: () => {
        if (this.s.closed || !this.s.connected || this.s.connection !== connection) return;
        const pending = this.endingTerminals ??= new Set();
        if (pending.has(id)) return;
        if (this.s.send({ t: Control.END_TERMINAL, id })) {
          pending.add(id);
          this.s.toolbar.refreshPanel('terminals');
        } else {
          this.s.note(t('terminal.closeFailed', { id }));
        }
      } },
    ]);
  }

  endTerminalResult(message) {
    if (validate('control', message) || message.ok || !this.endingTerminals?.delete(message.id)) return;
    this.s.note(t('terminal.closeFailed', { id: message.id }));
    this.s.toolbar.refreshPanel('terminals');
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
    this.takenId = id;
    const { toolbar } = this.s;
    if (toolbar.panelKind !== 'terminals') toolbar.togglePanel('terminals');
    toolbar.show();
    if (!this.filesVisible) this.s.firstContent();
  }

  terminalEnded(id) {
    // The terminal channel can deliver the end before the revised list reaches the controller.
    if (id !== undefined) (this.endedTerminals ??= new Set()).add(id);
    this.takenId = undefined;
    if (this.currentView === 'terminal') this.s.showView('terminal', 'choose');
  }

  refreshTerminalList() { this.updateControls(); }

  terminalDevice() {
    const device = this.deviceStatus();
    if (!this.s.hasCap(CAPS.WORKSPACE)) return device;
    const terminals = this.rows ?? device?.terminals;
    return {
      ...device,
      terminals: this.endedTerminals?.size ? terminals?.filter(({ id }) => !this.endedTerminals.has(id)) : terminals,
    };
  }

  resolveTerminalPath(id, text) {
    if (this.workspaceBlocked || !this.files.manager?.ready) return Promise.reject(shownError('files.disconnected'));
    return this.files.manager.request('resolve-terminal-path', { id, text }, 'resolved-terminal-path');
  }

  async useTerminalPath(action, id, text) {
    try {
      const item = await this.resolveTerminalPath(id, text);
      if (this.s.closed || this.workspaceBlocked) return;
      if (action === 'download') {
        if (!item.row) throw shownError('terminal.regularFileRequired');
        this.files.download(item.row.entry, item.dir.path, item.row.stamp);
      } else {
        if (action === 'preview' && !item.row?.preview) throw shownError('files.previewUnavailable');
        this.s.showView('files');
        await this.files.open(item.dir.path, { reveal: action === 'reveal' ? item.row : undefined });
        if (action === 'preview' && this.filesVisible) this.files.previewResolved(item);
      }
    } catch (error) {
      this.s.note(error.message);
    }
  }

  async saveTerminalFiles(id, files) {
    let message;
    for (const { path } of files) {
      try {
        const item = await this.resolveTerminalPath(id, path);
        if (this.s.closed || this.workspaceBlocked) return;
        if (!item.row) throw shownError('terminal.regularFileRequired');
        this.files.download(item.row.entry, item.dir.path, item.row.stamp, item.row.preview === 'image');
      } catch (error) { message = error.message; }
    }
    if (message) this.s.note(message);
  }

  terminalSendOffer(message) {
    if (this.workspaceBlocked || validate('control', message)) return;
    (this.terminalOffers ??= new TerminalOffers(this)).files(message);
  }

  terminalClipboard(id, text) {
    if (this.workspaceBlocked) return;
    (this.terminalOffers ??= new TerminalOffers(this)).clipboard(id, text);
  }

  terminalList(message) {
    if (this.workspaceBlocked || !this.s.hasCap(CAPS.WORKSPACE) || validate('control', message) || message.rev <= (this.revision ?? 0)) return;
    if (message.rev !== this.pendingRevision) {
      if (message.rev < (this.pendingRevision ?? 0)) return;
      this.pendingRevision = message.rev;
      this.pendingRows = [];
      this.pendingGroups = [];
    }
    this.pendingRows.push(...message.terminals);
    this.pendingGroups.push(...message.groups);
    if (message.more) return;
    this.revision = message.rev;
    this.rows = this.pendingRows;
    this.groups = this.pendingGroups;
    this.pendingRows = null;
    this.pendingGroups = null;
    this.terminal.updateReturnNotice(this.rows);
    for (const id of this.endingTerminals ?? []) {
      if (!this.rows.some((row) => row.id === id)) this.endingTerminals.delete(id);
    }
    for (const id of this.endedTerminals ?? []) {
      if (!this.rows.some((row) => row.id === id)) this.endedTerminals.delete(id);
    }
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
    if (this.shellReadOnOpen && this.s.toolbar?.panelKind === 'terminals') this.readShellSettings();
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
    this.shellReadOnOpen = this.s.toolbar?.panelKind === 'terminals';
    this.transfers.recover({ managerReplaced: true });
    this.revision = this.pendingRevision = undefined;
    this.pendingRows = this.rows = undefined;
    this.pendingGroups = this.groups = undefined;
    this.groupPending?.clear();
    this.endingTerminals?.clear();
    this.endedTerminals?.clear();
    this.terminalOffers?.clear();
    this.terminal.transportLost();
    this.files.detach();
  }
  placeIme(...args) { this.terminal.placeIme(...args); }
  placeKeypad(...args) { this.terminal.placeKeypad(...args); }
  terminate() { this.terminal.terminate({ then: () => this.s.leave() }); }

  destroy() {
    clearTimeout(this.statusTimer);
    this.accessCard?.destroy();
    this.transfers.destroy();
    this.terminalOffers?.clear();
    this.files.destroy();
    this.terminal.destroy();
  }
}
