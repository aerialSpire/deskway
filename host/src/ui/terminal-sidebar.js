import { h, ICONS, svg } from './js/dom.js';
import { Control } from './js/proto.js';
import { closeDropdown, dropdown } from './js/views/menu.js';
import { placeTip } from './js/views/tip.js';
import { showDialog } from './js/confirmation.js';
import { dragDivider } from './terminal-layout.js';
import { inlineRename, textWidthFor } from './terminal-title.js';
import { groupActions, groupCounts, groupHeaderName, groupIconButton, groupMark, groupSections, groupToggle, keyedViews, setAttr, setText, syncChildren, terminalProgress, terminalProgressMark } from '../../../web/static/js/terminal-groups.js';

const DEFAULT_WIDTH = 240;
const MIN_WIDTH = 180;
const MAX_WIDTH = 480;
const iconClass = 'btn text icon inline';
const menuOptions = { floating: 'top-layer', className: 'host-menu', align: 'start' };
const numberSlot = (number) => h('span', { class: 'group-sidebar-number' }, number);

export function terminalSidebar({ $, t, send, nextLink, hitRegions, ask, save, preferences, title, focusedId, visibleIds, lastShown, open, select, drag }) {
  let rows, groups, groupRequest, groupFailed = false, editing;
  let minimumPaneWidth = 0, dragWidth, startX, startWidth;
  const sidebar = $('group-sidebar');
  const divider = $('group-sidebar-divider');
  const toggle = $('group-toggle');
  const sidebarList = $('group-sidebar-list');
  const ungroupedList = h('div', { class: 'group-sidebar-ungrouped' });
  const rowViews = keyedViews(createRow);
  const groupViews = keyedViews(createGroup);
  let groupNodes;
  const directoryDialog = $('group-directory');
  const directoryField = $('group-directory-field');
  const tipNumber = h('span');
  const tipNumberBox = numberSlot(tipNumber);
  const tipTitle = h('bdi');
  const tipHeld = h('span', { class: 'group-sidebar-use' });
  const tipGroup = h('bdi');
  const tipMark = terminalProgressMark(h, '');
  const tipStatus = h('span');
  const chipTip = h('div', { id: 'group-chip-tip', class: 'tip-surface group-chip-tip', role: 'tooltip', hidden: true },
    h('div', { class: 'group-chip-tip-line' }, tipNumberBox, tipTitle, tipHeld), tipGroup,
    h('div', { class: 'group-chip-tip-line' }, tipMark, tipStatus));
  document.body.append(chipTip);
  const chips = new Map();
  let hoveredChip, tipView;
  const icon = (image, label) => h('button', { class: iconClass, type: 'button', 'aria-label': label, title: label }, svg(image));
  const maximumWidth = () => Math.min(MAX_WIDTH, sidebar.parentElement.clientWidth - minimumPaneWidth);
  // Use numbered chips when even the smallest expanded sidebar would crowd the pane area.
  const canExpand = () => maximumWidth() >= MIN_WIDTH;
  const isExpanded = () => canExpand() && (preferences()?.groupsExpanded ?? (innerWidth >= 900));
  const clampWidth = (width) => Math.max(MIN_WIDTH, Math.min(maximumWidth(), width));

  function updateWidth() {
    toggle.disabled = !canExpand();
    if (isExpanded()) {
      const width = clampWidth(dragWidth ?? preferences()?.groupSidebarWidth ?? DEFAULT_WIDTH);
      sidebar.style.setProperty('--group-sidebar-width', `${width}px`);
    }
  }

  function saveWidth(width) {
    const prefs = preferences();
    if (prefs.groupSidebarWidth !== width) {
      prefs.groupSidebarWidth = width;
      save();
    }
    updateWidth();
  }

  dragDivider(divider, {
    start(event) {
      startX = event.clientX;
      startWidth = sidebar.getBoundingClientRect().width;
    },
    move(event) {
      if (!sidebar.hidden && isExpanded()) {
        dragWidth = clampWidth(startWidth + event.clientX - startX);
        updateWidth();
      }
      return dragWidth;
    },
    finish(width) {
      dragWidth = undefined;
      if (!sidebar.hidden && isExpanded() && width !== startWidth) saveWidth(width);
      else updateWidth();
    },
  });
  divider.ondblclick = () => saveWidth(null);

  function editDirectory(group, run) {
    closeDropdown();
    directoryField.value = group.directory ?? '';
    $('group-directory-clear').onclick = () => { directoryDialog.close(); run(''); };
    $('group-directory-form').onsubmit = (event) => {
      event.preventDefault();
      directoryDialog.close();
      run(directoryField.value.trim());
    };
    showDialog(directoryDialog);
    directoryField.select();
    hitRegions();
  }

  $('group-directory-cancel').onclick = () => directoryDialog.close();
  directoryDialog.addEventListener('close', () => hitRegions());

  function editGroup(change) {
    if (!rows || groupRequest) return;
    const link = nextLink();
    groupRequest = { link, request: { t: Control.TERMINAL_GROUP, seq: link, op: change } };
    groupFailed = false;
    renderSidebar();
    send({ cmd: 'connect', id: link });
  }

  function finishGroupRequest(failed) {
    groupRequest = undefined;
    groupFailed = failed;
    renderSidebar();
  }

  function editName(group, color, run) {
    const name = group ? groupNodes.get(group.id)?.label : groupHeaderName(h, 'group-sidebar-name');
    if (!name) return;
    if (!group) name.update({ kind: 'custom', name: '', color });
    const draft = group ? null : h('div', { class: 'group-sidebar-header' }, name.el);
    const label = name.text;
    editing?.cancel();
    const editor = inlineRename(h, label, {
      value: group?.name ?? '', maxLength: 40, name: t(group ? 'terminal.groupRename' : 'terminal.groupCreate'),
      saveOnBlur: false,
      submit(value) {
        const name = value.trim();
        if (name && name !== group?.name) run(name);
      },
      done(interactive) {
        editing = undefined;
        if (!interactive) return;
        renderSidebar();
        if (group) {
          [...sidebarList.querySelectorAll('section')].find((section) => section.dataset.group === group.id)
            ?.querySelector('.group-sidebar-header .terminal-actions .dropdown > button')?.focus({ preventScroll: true });
        } else {
          $('group-create').focus({ preventScroll: true });
        }
      },
    });
    editing = { ...editor, label, draft, id: group?.id };
    renderSidebar();
    label.scrollIntoView({ block: 'nearest' });
    editing.field.focus({ preventScroll: true });
    editing.field.select();
  }

  function sidebarActions() {
    return groupActions({ h, t, groups, edit: editGroup, open,
      input: editName, directory: editDirectory,
      confirm: (title, label, run) => ask(title, '', label, run, true),
    });
  }

  function dropTarget(element, terminal) {
    if (sidebar.hidden || !isExpanded() || !sidebarList.contains(element)) return;
    const header = element.closest('.group-sidebar-header');
    const ungrouped = element.closest('.group-sidebar-ungrouped');
    const group = header && groups.find(({ id }) => id === header.parentElement.dataset.group);
    if (!group && !ungrouped) return;
    const row = rows.find(({ id }) => id === terminal);
    if (!row) return;
    if (group?.kind === 'workspace' && group.id !== row.workspace_group) return { forbidden: true };
    if (groupRequest) return;
    if (group?.kind === 'custom' && group.id !== row.group) {
      return { membership: { terminal, group: group.id }, rect: header.getBoundingClientRect() };
    }
    if ((ungrouped || group?.kind === 'workspace') && groups.some(({ id, kind }) => id === row.group && kind === 'custom')) {
      return { membership: { terminal }, rect: (ungrouped ?? header).getBoundingClientRect() };
    }
  }

  function dropGroup({ group, terminal }) {
    const actions = sidebarActions();
    if (group) actions.assign(group, { terminal });
    else actions.unassign(terminal);
  }

  function withMenu(surface, key, items, add = null) {
    const button = add ? groupIconButton(h, svg(ICONS.more), { size: 'inline' }) : icon(ICONS.more, '');
    const anchored = dropdown(key, button, items, menuOptions);
    const point = dropdown(key, null, items, menuOptions);
    const actions = h('div', { class: 'terminal-actions' }, add, anchored.el);
    surface.append(actions, point.el);
    surface.addEventListener('contextmenu', (event) => {
      if (actions.hidden || event.target.closest('.menu, input')) return;
      event.preventDefault();
      point.open({ x: event.clientX, y: event.clientY });
    });
    return {
      setName(name) {
        const label = t('terminal.groupMenu', { name });
        setAttr(button, 'aria-label', label);
        setAttr(button, 'title', label);
      },
      setVisible(visible) {
        if (!visible) { anchored.close(); point.close(); }
        setAttr(actions, 'hidden', visible ? null : '');
      },
    };
  }

  function positionChipTip() {
    if (tipView) placeTip(tipView.button, chipTip, window.visualViewport, 'right');
  }

  function updateChipTip() {
    const view = chips.get(hoveredChip) ?? chips.get(document.activeElement?.dataset.groupTerminal);
    if (view !== tipView) {
      tipView?.button.removeAttribute('aria-describedby');
      tipView = view;
      chipTip.hidden = !view;
      view?.button.setAttribute('aria-describedby', chipTip.id);
    }
    if (!view) return;
    const { row, content } = view;
    setText(tipNumber, content.number);
    setText(tipTitle, row.label);
    setText(tipHeld, content.held);
    setAttr(tipHeld, 'hidden', content.held ? null : '');
    setText(tipGroup, content.groupName);
    terminalProgressMark(h, row.tone, tipMark);
    setText(tipStatus, content.status);
    positionChipTip();
  }

  function followChipPointer(event) {
    if (event.pointerType !== 'mouse') return;
    hoveredChip = event.target.closest('.group-sidebar-chip')?.dataset.groupTerminal;
    updateChipTip();
  }

  sidebarList.addEventListener('pointerover', followChipPointer);
  sidebarList.addEventListener('pointermove', followChipPointer);
  sidebarList.addEventListener('pointerleave', () => { hoveredChip = undefined; updateChipTip(); });
  sidebarList.addEventListener('focusin', updateChipTip);
  sidebarList.addEventListener('focusout', () => queueMicrotask(updateChipTip));
  sidebarList.addEventListener('scroll', positionChipTip);
  window.visualViewport?.addEventListener('resize', positionChipTip);
  window.visualViewport?.addEventListener('scroll', positionChipTip);

  function createRow(id) {
    const mark = terminalProgressMark(h, '');
    const number = h('span');
    const numberBox = numberSlot(number);
    const titleText = h('bdi');
    const held = h('span', { class: 'list-sub group-sidebar-use' });
    const button = h('button', { type: 'button', 'data-group-terminal': id,
      onclick: () => select(view.row), onpointerdown: (event) => drag(event, id) }, mark);
    const el = h('div', { class: 'group-sidebar-row' }, button);
    const menu = withMenu(el, 'sidebar-row:' + id, (...args) => sidebarActions().row(view.row, view.group)(...args));
    const view = { el, button, mark, number, numberBox, titleText, held, menu };
    return view;
  }

  function updateRow(view, row, group, { expanded, selected, visible }) {
    const number = t('terminal.window_tab', row);
    const groupName = group?.name ?? t('terminal.groupUngrouped');
    const held = row.inUse ? t('terminal.groupInUse') : '';
    const status = [row.detail, row.notice?.text,
      row.alert && !row.notice && row.status?.state !== 'waiting' && t('terminal.groupStatus.attention'),
      row.tone === 'accent' && t('terminal.groupStatus.unseen')].filter(Boolean).join(' · ') || t('terminal.groupStatus.idle');
    view.row = row;
    view.group = group;
    view.content = { number, groupName, held, status };
    setAttr(view.el, 'data-visible', visible.has(row.id) ? '' : null);
    setAttr(view.button, 'class', 'btn text compact ' + (expanded ? 'group-sidebar-terminal' : 'group-sidebar-chip'));
    setAttr(view.button, 'aria-current', selected === row.id ? 'true' : null);
    setAttr(view.button, 'data-keyboard-focus', expanded ? null : '');
    setAttr(view.button, 'aria-label', expanded ? null : number);
    setAttr(view.button, 'title', expanded ? [number, row.label, groupName, status, held].filter(Boolean).join(' · ') : null);
    terminalProgressMark(h, row.tone, view.mark);
    view.menu.setVisible(expanded);
    setText(view.number, expanded ? number : String(row.id));
    view.number.classList.toggle('tab-title', !expanded);
    if (expanded) {
      setText(view.titleText, row.label);
      setText(view.held, held);
      view.menu.setName(number);
    } else {
      chips.set(String(row.id), view);
    }
    syncChildren(view.button, [view.mark, view.numberBox,
      expanded && row.label && view.titleText, expanded && held && view.held]);
  }

  function createGroup(id) {
    const members = h('div');
    const body = h('div', { id: 'group-sidebar-section-' + id, class: 'group-sidebar-body' }, members);
    const control = groupToggle(h, svg(ICONS.chevron), { bodyId: body.id, size: 'inline', toggle: () => {
      const prefs = preferences();
      prefs.expandedGroups = body.inert ? [...prefs.expandedGroups, id] : prefs.expandedGroups.filter((groupId) => groupId !== id);
      renderSidebar();
      save();
    } });
    const label = groupHeaderName(h, 'group-sidebar-name');
    const counts = groupCounts(h, t);
    const header = h('div', { class: 'group-sidebar-header' }, control, label.el, counts.countText, counts.alertText);
    const el = h('section', { 'data-group': id }, header, body);
    const addLabel = t('terminal.groupNewTerminal');
    const add = groupIconButton(h, svg(ICONS.plus), { size: 'inline', title: addLabel, 'aria-label': addLabel });
    add.onclick = () => sidebarActions().open(id);
    const menu = withMenu(header, 'sidebar-group:' + id, (...args) => sidebarActions().section(view.group)(...args), add);
    const view = { el, header, body, members, label, control, counts, menu };
    return view;
  }

  function updateGroup(view, { group, rows, alerts }, expanded, open) {
    view.group = group;
    const custom = group.kind === 'custom';
    const renaming = editing?.label === view.label.text;
    setAttr(view.el, 'class', custom ? 'terminal-group-mark' : null);
    setAttr(view.el, 'data-color', group.color);
    setAttr(view.header, 'hidden', expanded ? null : '');
    setAttr(view.header, 'aria-current', !open && rows.some(({ id }) => id === focusedId()) ? 'true' : null);
    setAttr(view.control, 'aria-label', group.name);
    setAttr(view.control, 'aria-expanded', open);
    setAttr(view.body, 'inert', expanded && !open ? '' : null);
    view.label.update(group, { title: group.directory ?? group.name, editing: renaming });
    view.counts.update(rows, alerts);
    setAttr(view.counts.countText, 'hidden', renaming ? '' : null);
    if (renaming) setAttr(view.counts.alertText, 'hidden', '');
    view.menu.setVisible(expanded && !renaming);
    view.menu.setName(group.name);
  }

  function fitGroupAlerts() {
    if (sidebar.hidden || !isExpanded()) return;
    const text = document.createRange();
    const fits = [...groupNodes.values()].map(({ header, label, counts: { alertText, countText } }) => {
      if (alertText.hidden) return { header, countText, hide: false };
      text.selectNodeContents(label.text);
      const mark = label.text.nextElementSibling.getBoundingClientRect().width;
      const gap = mark ? parseFloat(getComputedStyle(label.el).columnGap) : 0;
      const nameWidth = text.getBoundingClientRect().width + mark + gap;
      let room = label.el.getBoundingClientRect().width;
      if (header.hasAttribute('data-hide-alerts')) {
        room -= alertText.getBoundingClientRect().width + parseFloat(getComputedStyle(alertText).marginInlineStart);
      }
      return { header, countText, hide: nameWidth > room };
    });
    for (const { header, countText, hide } of fits) {
      setAttr(header, 'data-hide-alerts', hide ? '' : null);
      setAttr(countText, 'aria-description', hide ? countText.title : null);
    }
  }

  function toggleSidebar() {
    const prefs = preferences();
    prefs.groupsExpanded = !isExpanded();
    renderSidebar();
    save();
  }

  function widestNumber(sample, labels) {
    const widthFor = textWidthFor(sample);
    let widest = '', width = 0;
    for (const text of labels) {
      const nextWidth = widthFor(text);
      if (nextWidth > width) {
        widest = text;
        width = nextWidth;
      }
    }
    return widest;
  }

  function alignNumbers(views, expanded) {
    const members = [...views.values()];
    if (!members.length) return;
    const widest = widestNumber(members[0].number, members.map(({ number }) => number.textContent));
    for (const { numberBox } of members) setAttr(numberBox, 'data-align', widest);
    if (!expanded) setAttr(tipNumberBox, 'data-align', widestNumber(tipNumber, members.map(({ content }) => content.number)));
  }

  function renderSidebar() {
    const prefs = preferences();
    const wasVisible = !sidebar.hidden;
    sidebar.hidden = !rows || !groups || !prefs;
    const expanded = isExpanded();
    if (!expanded || sidebar.hidden || (editing?.id && !groups.some(({ id }) => id === editing.id))) editing?.cancel();
    chips.clear();
    if (expanded || sidebar.hidden) hoveredChip = undefined;
    if (sidebar.hidden) {
      if (wasVisible) closeDropdown();
      updateChipTip();
      return;
    }
    sidebar.classList.toggle('sidebar-compact', !expanded);
    updateWidth();
    setAttr(toggle, 'aria-expanded', expanded);
    $('group-create').disabled = !!groupRequest;
    $('group-create').title = t('terminal.groupCreate');
    $('group-warning').hidden = !groupFailed || !expanded;
    setText($('group-warning'), groupFailed ? t('terminal.groupFailed') : '');
    const presented = rows.map((row) => ({
      ...row, ...terminalProgress(row, t, lastShown(row.id)), label: title(row), inUse: row.attached && !row.here,
    }));
    const { ungrouped, sections } = groupSections(groups, presented);
    const nodes = rowViews(presented.map(({ id }) => id));
    groupNodes = groupViews(sections.map(({ group }) => group.id));
    const selected = focusedId();
    const visible = new Set(visibleIds());
    const state = { expanded, selected, visible };
    const showRows = (parent, members, group) => syncChildren(parent, members.map((row) => {
      const view = nodes.get(row.id);
      updateRow(view, row, group, state);
      return view.el;
    }));
    showRows(ungroupedList, ungrouped);
    for (const section of sections) {
      const view = groupNodes.get(section.group.id);
      updateGroup(view, section, expanded, prefs.expandedGroups.includes(section.group.id));
      showRows(view.members, section.rows, section.group);
    }
    syncChildren(sidebarList, [ungroupedList, editing?.draft, ...Array.from(groupNodes.values(), ({ el }) => el)]);
    alignNumbers(nodes, expanded);
    fitGroupAlerts();
    updateChipTip();
  }

  toggle.replaceChildren(svg(ICONS.chevron));
  toggle.onclick = toggleSidebar;
  $('group-create').replaceChildren(svg(ICONS.plus));
  $('group-create').onclick = () => sidebarActions().create();
  new ResizeObserver(fitGroupAlerts).observe(sidebarList);
  document.fonts.addEventListener('loadingdone', () => {
    if (!sidebar.hidden) renderSidebar();
  });
  window.addEventListener('resize', () => {
    if (sidebar.hidden) return;
    if (sidebar.classList.contains('sidebar-compact') === isExpanded()) renderSidebar();
    else { updateWidth(); positionChipTip(); }
  });

  return {
    get dialogOpen() { return directoryDialog.open; },
    setMinimumPaneWidth(width = 0) { minimumPaneWidth = width; },
    setStatus(list, definitions) { rows = list; groups = definitions; },
    render: renderSidebar,
    dropTarget,
    dropGroup,
    heading(label, id) {
      const group = groups?.find((group) => group.id === id && group.kind !== 'other');
      label.hidden = !group;
      if (group) {
        label.replaceChildren(groupMark(h, group.color), h('bdi', {}, group.name));
        label.title = group.directory ?? group.name;
      }
    },
    connected(id) {
      if (id !== groupRequest?.link) return false;
      send({ cmd: 'send', id, binary: false, data: JSON.stringify(groupRequest.request) });
      return true;
    },
    message(id, binary, data) {
      if (id !== groupRequest?.link || binary) return false;
      const reply = JSON.parse(data);
      if (reply.t === Control.TERMINAL_GROUP_RESULT && reply.seq === groupRequest.request.seq) finishGroupRequest(!reply.ok);
      return true;
    },
    ended(id) {
      if (id !== groupRequest?.link) return false;
      finishGroupRequest(true);
      return true;
    },
  };
}
