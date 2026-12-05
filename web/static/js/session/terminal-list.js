// Controller terminal list, group menus and revisioned presentation.
import { dialog, formDialog, shownError } from '../dialogs.js';
import { h, ICONS, svg } from '../dom.js';
import { agoText, t } from '../i18n.js';
import { CAPS, Control, validate } from '../proto.js';
import { terminalActions, terminalTakenNotice } from '../terminal-ui.js';
import { dropdown, moreButton } from '../views/menu.js';
import { holdToOpen } from '../views/hold-menu.js';
import { store } from '../env.js';
import { alertCount, groupActions, groupMark, groupSections, groupToggle, memberCount, outputTimes, recordShownOutput, terminalProgressClass } from '../terminal-groups.js';
import { folderPicker } from './folder-picker.js';

export class TerminalList {
  constructor(view, deviceStatus) {
    this.view = view;
    this.s = view.s;
    this.deviceStatus = deviceStatus;
  }

  get groupKey() { return `deskway.terminalGroupsExpanded.${this.s.device.id}`; }
  get expandedGroups() {
    if (!this.groupExpansion) {
      let saved;
      try { saved = JSON.parse(store.get(this.groupKey)); }
      catch { /* Ignore malformed saved state. */ }
      this.groupExpansion = new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : []);
    }
    return this.groupExpansion;
  }
  get outputKey() { return `deskway.terminalLastShown.${this.s.device.id}`; }
  get lastShown() {
    if (!this.shownOutput) {
      let saved;
      try { saved = JSON.parse(store.get(this.outputKey)); }
      catch { /* Ignore malformed saved state. */ }
      this.shownOutput = outputTimes(saved);
    }
    return this.shownOutput;
  }

  recordCurrentOutput() {
    const { terminal, currentView, choosingTerminal } = this.view;
    if (document.hidden || currentView !== 'terminal' || choosingTerminal || !terminal.controlsReady || !terminal.terminalVisible) return;
    const row = this.terminalDevice()?.terminals?.find(({ id }) => id === terminal.stream.id);
    if (row && recordShownOutput(this.lastShown, row)) store.set(this.outputKey, JSON.stringify(this.lastShown));
  }

  terminalChoices({ stream, choose, shellMenu }) {
    this.panelPending = false;
    this.rowHolds = [];
    const { rows, newTerminal } = terminalActions(this.terminalDevice(), t, (since) => agoText(since, { seen: false }),
      choose, stream?.attached ? stream.id : undefined, this.s.takeover, this.view.terminal.lastUsed, this.lastShown);
    const empty = this.view.choosingTerminal && !rows.length;
    if (this.view.workspaceBlocked) return { empty, items: [] };
    const newButton = h('button', { class: 'btn compact', type: 'button', onclick: newTerminal.run }, newTerminal.label);
    if (empty) return { empty, items: [
      h('div', { class: 'sub' }, t('terminal.empty')),
      h('div', { class: 'terminal-create' }, newButton,
        h('button', { class: 'btn compact', type: 'button', onclick: () => this.s.leave() }, t('tb.disconnect'))),
    ] };
    const actions = this.groups && this.terminalGroupActions((group) => choose(null, false, group));
    const { ungrouped, sections } = groupSections(this.groups ?? [], rows);
    const pinned = rows.find((row) => row.lastUsed);
    const pinnedGroup = pinned && sections.find((section) => section.rows.includes(pinned))?.group;
    const topLevel = actions ? [pinned && this.terminalRow(pinned, pinnedGroup, actions),
      ...ungrouped.filter((row) => row !== pinned).map((row) => this.terminalRow(row, undefined, actions))].filter(Boolean) : [];
    return { empty, items: [
      this.takenId === undefined ? null : h('div', { class: 'notice', role: 'status' }, terminalTakenNotice(t, this.takenId)),
      actions ? h('div', { class: 'terminal-group-list' },
        topLevel.length ? h('div', { class: 'list' }, topLevel) : null,
        sections.map((section) => this.terminalSection(section, actions, pinned)))
        : rows.length ? h('div', { class: 'list' }, rows.map((row) => this.terminalRow(row))) : null,
      this.s.hasCap(CAPS.WORKSPACE)
        ? h('div', { class: 'terminal-create' }, newButton, actions && this.s.connected ? h('button', { class: 'btn compact', type: 'button',
          onclick: () => actions.create() }, t('terminal.groupCreateMenu')) : null, shellMenu) : null,
      this.view.shellFailed ? h('small', { class: 'sub', role: 'status' }, t('terminal.shellSetFailed')) : null] };
  }

  terminalRow(row, group, actions) {
    const { id, closable, heading, status, tone, label, run, disabled, title, lastOutput, bell, shell, detail, notice, lastUsed } = row;
    const menu = actions && this.groupMenu(`terminal-row:${id}`, heading, actions.row(row, group));
    const line = [detail ?? bell ?? lastOutput, status].filter(Boolean).join(' · ');
    const el = h('div', { class: 'list-row dense view-row' },
      h('span', { class: 'list-text text' }, heading,
        shell && this.s.hasCap(CAPS.SHELLS) ? h('span', { class: 'tag' }, shell) : null,
        lastUsed ? h('span', { class: 'tag' }, t('terminal.lastUsed')) : null,
        h('small', { class: 'sub', title: [line, notice].filter(Boolean).join(' · ') },
          h('span', { class: terminalProgressClass(tone), 'aria-hidden': 'true' }), line),
        title ? h('small', { class: 'sub' }, title) : null),
      h('button', { class: 'btn compact', type: 'button', 'aria-label': label + ' · ' + heading, disabled, onclick: run }, label),
      menu?.el,
      this.s.connected && this.rows && closable ? h('button', {
        class: 'btn icon compact', type: 'button', 'aria-label': t('terminal.closeLabel', { id }),
        disabled: this.endingTerminals?.has(id), onclick: () => this.confirmEndTerminal(id),
      }, svg(ICONS.close)) : null);
    if (menu) this.rowHolds.push(holdToOpen(el, menu, () => {
      if (this.panelPending) this.refreshPanel();
    }));
    return el;
  }

  groupMenu(id, label, items) {
    if (!this.s.connected) return undefined;
    const menu = dropdown(id, moreButton(t('terminal.groupMenu', { name: label })), items, { floating: 'top-layer', className: 'terminal-group-menu' });
    menu.el.querySelector(':scope > .menu').addEventListener('toggle', (event) => {
      if (event.newState === 'closed' && this.panelPending) this.refreshPanel();
    });
    return menu;
  }

  refreshPanel() {
    this.recordCurrentOutput();
    const { toolbar } = this.s;
    this.panelPending = !!this.groups && this.s.connected && !this.view.workspaceBlocked
      && (this.rowHolds?.some((hold) => hold.pending) || !!toolbar.panels.querySelector('.terminal-group-list [role="menu"]:not([hidden])'));
    if (!this.panelPending) toolbar.refreshPanel('terminals');
  }

  terminalSection({ group, rows, alerts }, actions, pinned) {
    const visible = rows.filter((row) => row !== pinned);
    const { name } = group;
    const expanded = this.expandedGroups.has(group.id);
    const canCreate = this.s.connected;
    const menu = canCreate && this.groupMenu(`terminal-group:${group.id}`, name, actions.section(group));
    const bodyId = `terminal-section-${group.id}`;
    return h('section', { class: 'terminal-group-section', 'data-group': group.id },
      h('div', { class: 'terminal-group-header' },
        groupToggle(h, svg(ICONS.chevron), { bodyId, name, expanded, toggle: () => {
          if (expanded) this.expandedGroups.delete(group.id);
          else this.expandedGroups.add(group.id);
          store.set(this.groupKey, JSON.stringify([...this.expandedGroups]));
          this.refreshPanel();
        } }),
        group.kind === 'custom' ? groupMark(h, group.color) : null,
        h('bdi', { title: name }, name), h('span', { class: 'terminal-group-count' }, memberCount(t, rows.length)),
        alerts ? h('span', { class: 'warn terminal-group-alerts' }, '· ', alertCount(t, alerts)) : null,
        canCreate ? h('button', { class: 'btn text icon compact', type: 'button',
          'aria-label': t('terminal.groupNewTerminal'), title: t('terminal.groupNewTerminal'),
          onclick: () => actions.open(group.id) }, svg(ICONS.plus)) : null, menu?.el),
      h('div', { id: bodyId, class: 'terminal-group-body', hidden: !expanded },
        expanded && visible.length ? h('div', { class: 'list' }, visible.map((row) => this.terminalRow(row, group, actions))) : null));
  }

  terminalGroupActions(open) {
    return groupActions({ h, t, groups: this.groups, open,
      edit: (change) => this.editTerminalGroup(change),
      input: (group, _color, run) => {
        const title = t(group ? 'terminal.groupRename' : 'terminal.groupCreate');
        const field = h('input', { class: 'input', required: true, value: group?.name ?? '' });
        formDialog(title, null, [h('label', { class: 'field-label' }, t('common.name'), field)], t('common.save'), () => {
          const name = field.value.trim();
          if (!name || [...name].length > 40) throw shownError('terminal.groupNameInvalid');
          if (name !== group?.name) run(name);
        });
        field.select();
      },
      directory: (group, run) => dialog(t('terminal.groupDirectory'), group.directory,
        [{ label: t('common.cancel') }, group.directory && { label: t('terminal.groupClearDirectory'), run: () => run('') },
          { label: t('terminal.groupChooseDirectory'), primary: true, run: () => void this.chooseGroupDirectory(group, run) }]),
      confirm: (title, label, run) => dialog(title, null, [{ label: t('common.cancel') }, { label, run, danger: true }]),
    });
  }

  async chooseGroupDirectory(group, run) {
    const manager = this.view.files.manager;
    if (!manager?.ready) { this.s.note(t('terminal.groupFailed')); return; }
    try {
      const path = group.directory ? (await manager.request('resolve_dir', { text: group.directory }, 'directory').catch(() => null))?.dir.path : undefined;
      const dir = await folderPicker(manager, { title: t('terminal.groupDirectory'), accept: t('common.save'), path, space: (volume) => this.view.files.space(volume) });
      if (!dir || this.view.files.manager !== manager) return;
      const { absolute } = await manager.request('resolve_dir', { dir }, 'directory');
      if (this.view.files.manager !== manager) return;
      if (!absolute) { this.s.note(t('terminal.groupFailed')); return; }
      run(absolute);
    } catch { this.s.note(t('terminal.groupFailed')); }
  }

  editTerminalGroup(change) {
    if (this.view.workspaceBlocked || !this.s.connected || !this.groups) return;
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
          this.refreshPanel();
        } else {
          this.s.note(t('terminal.closeFailed', { id }));
        }
      } },
    ]);
  }

  endTerminalResult(message) {
    if (validate('control', message) || message.ok || !this.endingTerminals?.delete(message.id)) return;
    this.s.note(t('terminal.closeFailed', { id: message.id }));
    this.refreshPanel();
  }

  terminalDevice() {
    const device = this.deviceStatus();
    if (!this.s.hasCap(CAPS.WORKSPACE)) return device;
    const terminals = this.rows ?? device?.terminals;
    return {
      ...device,
      terminals: this.endedTerminals?.size ? terminals?.filter(({ id }) => !this.endedTerminals.has(id)) : terminals,
    };
  }

  receive(message) {
    if (this.view.workspaceBlocked || !this.s.hasCap(CAPS.WORKSPACE) || validate('control', message) || message.rev <= (this.revision ?? 0)) return;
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
    this.view.terminal.updateReturnNotice(this.rows);
    for (const id of this.endingTerminals ?? []) {
      if (!this.rows.some((row) => row.id === id)) this.endingTerminals.delete(id);
    }
    for (const id of this.endedTerminals ?? []) {
      if (!this.rows.some((row) => row.id === id)) this.endedTerminals.delete(id);
    }
    this.view.updateControls();
  }

  reset() {
    this.revision = this.pendingRevision = undefined;
    this.pendingRows = this.rows = undefined;
    this.pendingGroups = this.groups = undefined;
    this.groupPending?.clear();
    this.endingTerminals?.clear();
    this.endedTerminals?.clear();
  }
}
