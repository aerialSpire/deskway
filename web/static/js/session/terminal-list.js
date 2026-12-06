// Controller terminal list, group menus and revisioned presentation.
import { dialog, formDialog, shownError } from '../dialogs.js';
import { h, ICONS, svg } from '../dom.js';
import { agoText, t } from '../i18n.js';
import { CAPS, Control, validate } from '../proto.js';
import { terminalActions, terminalTakenNotice } from '../terminal-ui.js';
import { dropdown, moreButton } from '../views/menu.js';
import { holdToOpen } from '../views/hold-menu.js';
import { store } from '../env.js';
import { groupActions, groupCounts, groupIconButton, groupMark, groupSections, groupToggle, keyedViews, outputTimes, recordShownOutput, setAttr, setText, syncChildren, terminalProgressMark } from '../terminal-groups.js';
import { folderPicker } from './folder-picker.js';

export class TerminalList {
  constructor(view, deviceStatus) {
    this.view = view;
    this.s = view.s;
    this.deviceStatus = deviceStatus;
    this.rowViews = keyedViews((id) => this.createTerminalRow(id));
    this.shortcutViews = keyedViews((id) => this.createTerminalRow(id, 'terminal-shortcut:'));
    this.groupViews = keyedViews((id) => this.createTerminalSection(id));
    this.topList = h('div', { class: 'list' });
    this.groupList = h('div', { class: 'terminal-group-list' });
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
    const { rows, newTerminal } = terminalActions(this.terminalDevice(), t, (since) => agoText(since, { seen: false }),
      choose, stream?.attached ? stream.id : undefined, this.s.takeover, this.view.terminal.lastUsed, this.lastShown);
    const empty = this.view.choosingTerminal && !rows.length;
    if (this.view.workspaceBlocked) return { empty, items: [] };
    const newButton = h('button', { class: 'btn compact', type: 'button', onclick: newTerminal.run }, newTerminal.label);
    if (empty) return { empty, items: [
      h('div', { class: 'list-sub' }, t('terminal.empty')),
      h('div', { class: 'terminal-create' }, newButton,
        h('button', { class: 'btn compact', type: 'button', onclick: () => this.s.leave() }, t('tb.disconnect'))),
    ] };
    const actions = this.groups && this.terminalGroupActions((group) => choose(null, false, group));
    const { ungrouped, sections } = groupSections(this.groups ?? [], rows);
    const pinned = rows.find((row) => row.lastUsed);
    const pinnedGroup = pinned && sections.find((section) => section.rows.includes(pinned))?.group;
    const nodes = this.rowViews(rows.map(({ id }) => id));
    const shortcuts = this.shortcutViews(actions && pinnedGroup ? [pinned.id] : []);
    const members = (rows, group) => rows.map((row) => this.terminalRow(nodes.get(row.id), row, group, actions));
    const topLevel = actions ? [...(pinned ? [this.terminalRow((pinnedGroup ? shortcuts : nodes).get(pinned.id), pinned, pinnedGroup, actions)] : []),
      ...members(ungrouped.filter((row) => row !== pinned))] : members(rows);
    syncChildren(this.topList, topLevel);
    const top = topLevel.length ? this.topList : null;
    const groups = this.groupViews(actions ? sections.map(({ group }) => group.id) : []);
    if (actions) syncChildren(this.groupList, [top, ...sections.map((section) =>
      this.terminalSection(groups.get(section.group.id), section, actions, members))]);
    return { empty, items: [
      this.takenId === undefined ? null : h('div', { class: 'notice', role: 'status' }, terminalTakenNotice(t, this.takenId)),
      actions ? this.groupList : top,
      this.s.hasCap(CAPS.WORKSPACE)
        ? h('div', { class: 'terminal-create' }, newButton, actions && this.s.connected ? h('button', { class: 'btn compact', type: 'button',
          onclick: () => actions.create() }, t('terminal.groupCreateMenu')) : null, shellMenu) : null,
      this.view.shellFailed ? h('small', { class: 'list-sub', role: 'status' }, t('terminal.shellSetFailed')) : null] };
  }

  createTerminalRow(id, menuPrefix = 'terminal-row:') {
    const headingText = h('span', { class: 'name' });
    const name = h('span', { class: 'list-name terminal-row-name' }, headingText);
    const shellTag = h('span', { class: 'tag' });
    const lastTag = h('span', { class: 'tag' }, t('terminal.lastUsed'));
    const mark = terminalProgressMark(h, '');
    const lineText = document.createTextNode('');
    const line = h('small', { class: 'list-sub terminal-row-status' }, mark, lineText);
    const titleText = h('small', { class: 'list-sub' });
    const text = h('span', { class: 'list-text text' }, name);
    const open = h('button', { class: 'btn compact', type: 'button', onclick: () => view.row.run() });
    const end = h('button', { class: 'btn icon compact', type: 'button', 'aria-label': t('terminal.closeLabel', { id }),
      onclick: () => this.confirmEndTerminal(id) }, svg(ICONS.close));
    const menu = this.groupMenu(menuPrefix + id, (...args) => view.actions.row(view.row, view.group)(...args));
    const el = h('div', { class: 'list-row dense view-row' }, text, open);
    const view = { el, text, name, headingText, shellTag, lastTag, mark, lineText, line, titleText, open, end, menu };
    holdToOpen(el, menu);
    return view;
  }

  terminalRow(view, row, group, actions) {
    const { id, closable, heading, status, tone, label, disabled, title, lastOutput, bell, shell, detail, notice, lastUsed } = row;
    const line = [detail ?? bell ?? lastOutput, status].filter(Boolean).join(' · ');
    Object.assign(view, { row, group, actions });
    setText(view.headingText, heading);
    setText(view.shellTag, shell);
    setText(view.lastTag, t('terminal.lastUsed'));
    setText(view.lineText, line);
    setAttr(view.line, 'title', [line, notice].filter(Boolean).join(' · '));
    terminalProgressMark(h, tone, view.mark);
    setText(view.titleText, title);
    syncChildren(view.name, [view.headingText, shell && this.s.hasCap(CAPS.SHELLS) && view.shellTag, lastUsed && view.lastTag]);
    syncChildren(view.text, [view.name, view.line, title && view.titleText]);
    setText(view.open, label);
    setAttr(view.open, 'aria-label', label + ' · ' + heading);
    setAttr(view.open, 'disabled', disabled ? '' : null);
    setAttr(view.end, 'aria-label', t('terminal.closeLabel', { id }));
    setAttr(view.end, 'disabled', this.endingTerminals?.has(id) ? '' : null);
    view.menu.setName(heading);
    syncChildren(view.el, [view.text, view.open, actions && this.s.connected && view.menu.el,
      this.s.connected && this.rows && closable && view.end]);
    return view.el;
  }

  groupMenu(id, items, button = moreButton('')) {
    const menu = dropdown(id, button, items, { floating: 'top-layer', className: 'terminal-group-menu' });
    return { ...menu, setName(name) { setAttr(button, 'aria-label', t('terminal.groupMenu', { name })); } };
  }

  refreshPanel() {
    this.recordCurrentOutput();
    this.s.toolbar.refreshPanel('terminals');
  }

  createTerminalSection(id) {
    const body = h('div', { id: 'terminal-section-' + id, class: 'list-rows terminal-group-body' });
    const control = groupToggle(h, svg(ICONS.chevron), { bodyId: body.id, toggle: () => {
      if (!this.expandedGroups.delete(id)) this.expandedGroups.add(id);
      store.set(this.groupKey, JSON.stringify([...this.expandedGroups]));
      this.refreshPanel();
    } });
    const mark = groupMark(h);
    const nameText = h('bdi', { class: 'name' });
    const name = h('span', { class: 'list-name' }, nameText);
    const counts = groupCounts(h, t);
    const add = groupIconButton(h, svg(ICONS.plus), { onclick: () => view.actions.open(id) });
    const menu = this.groupMenu('terminal-group:' + id, (...args) => view.actions.section(view.group)(...args),
      groupIconButton(h, svg(ICONS.more)));
    const header = h('div', { class: 'list-row dense terminal-group-header' }, control, mark, name, counts.countText, counts.alertText, add, menu.el);
    const el = h('section', { class: 'list terminal-group-section', 'data-group': id }, header, body);
    const view = { el, body, control, mark, nameText, counts, add, menu };
    return view;
  }

  terminalSection(view, { group, rows, alerts }, actions, members) {
    const { id, name } = group;
    const expanded = this.expandedGroups.has(id);
    const canCreate = this.s.connected;
    Object.assign(view, { group, actions });
    setAttr(view.control, 'aria-label', name);
    setAttr(view.control, 'aria-expanded', expanded);
    setAttr(view.mark, 'hidden', group.kind === 'custom' ? null : '');
    setAttr(view.mark, 'data-color', group.color);
    setAttr(view.nameText, 'title', name);
    setText(view.nameText, name);
    view.counts.update(rows, alerts);
    setAttr(view.add, 'aria-label', t('terminal.groupNewTerminal'));
    setAttr(view.add, 'title', t('terminal.groupNewTerminal'));
    setAttr(view.add, 'hidden', canCreate ? null : '');
    setAttr(view.menu.el, 'hidden', canCreate ? null : '');
    view.menu.setName(name);
    setAttr(view.body, 'hidden', expanded ? null : '');
    syncChildren(view.body, expanded ? members(rows, group) : []);
    return view.el;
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
