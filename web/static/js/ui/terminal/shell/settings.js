import { DEFAULT_SCROLLBACK, scrollback } from '../terminal-scrollback.js';
import { DEFAULT_TEXT_SIZE, textSize } from '../terminal-text-size.js';
import { foldedIds } from '../terminal-groups.js';

const modifiers = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const directions = ['left', 'right', 'up', 'down'];
const arrows = directions.map((direction) => 'Arrow' + direction[0].toUpperCase() + direction.slice(1));
export const shortcutGroups = [
  ['terminal.shortcut_group.tabs', [
    ['new_tab', 'Ctrl+Shift+KeyT', 'Meta+KeyT'],
    ['previous_tab', 'Ctrl+Shift+Tab', 'Shift+Meta+BracketLeft'],
    ['next_tab', 'Ctrl+Tab', 'Shift+Meta+BracketRight'],
    ['move_tab_left', 'Ctrl+Shift+PageUp', 'Ctrl+Shift+PageUp'],
    ['move_tab_right', 'Ctrl+Shift+PageDown', 'Ctrl+Shift+PageDown'],
    ['close_tab', 'Ctrl+Shift+KeyW', 'Alt+Meta+KeyW'],
    ['close_window', 'Alt+F4', 'Shift+Meta+KeyW'],
  ]],
  ['terminal.shortcut_group.panes', [
    ['find_terminal', 'Ctrl+Shift+KeyP', 'Meta+KeyP'],
    ['next_waiting', 'Alt+Shift+KeyJ', 'Meta+KeyJ'],
    ...Array.from({ length: 8 }, (_, i) => ['terminal_' + (i + 1), 'Ctrl+Shift+Digit' + (i + 1), 'Meta+Digit' + (i + 1)]),
    ['terminal_last', 'Ctrl+Shift+Digit9', 'Meta+Digit9'],
    ['right', 'Alt+Shift+KeyD', 'Meta+KeyD'],
    ['down', 'Alt+Shift+KeyE', 'Shift+Meta+KeyD'],
    ...directions.map((direction, i) => ['focus_' + direction, 'Alt+' + arrows[i], 'Alt+Meta+' + arrows[i]]),
    ...directions.map((direction, i) => ['resize_' + direction, 'Alt+Shift+' + arrows[i], 'Ctrl+Meta+' + arrows[i]]),
    ['zoom_pane', 'Alt+Shift+KeyZ', 'Shift+Meta+Enter'],
    ['close_pane', 'Alt+Shift+KeyW', 'Meta+KeyW'],
  ]],
  ['terminal.shortcut_group.appearance', [
    ['toggle_groups', 'Ctrl+Shift+KeyB', 'Meta+KeyB'],
    ['larger', 'Ctrl+Equal', 'Meta+Equal'],
    ['smaller', 'Ctrl+Minus', 'Meta+Minus'],
    ['reset_size', 'Ctrl+Digit0', 'Meta+Digit0'],
    ['settings', 'Ctrl+Comma', 'Meta+Comma'],
  ]],
  ['terminal.shortcut_group.edit', [
    ['copy', 'Ctrl+Shift+KeyC', 'Meta+KeyC'],
    ['paste', 'Ctrl+Shift+KeyV', 'Meta+KeyV'],
    ['select_all', 'Ctrl+Shift+KeyA', 'Meta+KeyA'],
    ['search', 'Ctrl+Shift+KeyF', 'Meta+KeyF'],
    ['scroll_top', 'Ctrl+Shift+Home', 'Meta+Home'],
    ['scroll_bottom', 'Ctrl+Shift+End', 'Meta+End'],
    ['previous_command', 'Ctrl+ArrowUp', 'Meta+ArrowUp'],
    ['next_command', 'Ctrl+ArrowDown', 'Meta+ArrowDown'],
  ]],
];
export const actions = shortcutGroups.flatMap(([, entries]) => entries.map(([action]) => action));

const keyNames = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', BracketLeft: '[', BracketRight: ']',
  Equal: '+', Minus: '−', Comma: ',', Enter: 'Enter',
};

export function chord(event) {
  if (event.isComposing || !event.code || /^(Control|Alt|Shift|Meta)(Left|Right)$/.test(event.code)) return '';
  const flags = [event.ctrlKey, event.altKey, event.shiftKey, event.metaKey];
  if (!flags.some(Boolean)) return '';
  return [...modifiers.filter((_, i) => flags[i]), event.code].join('+');
}

export function shortcutFor(event, bindings, { mac, works, supports } = {}) {
  const pressed = chord(event);
  if (!pressed || works?.(pressed) === false) return;
  const exact = actions.find((action) => bindings[action] === pressed && supports?.(action) !== false);
  if (exact) return exact;
  // A saved physical shortcut takes precedence over the alternate keys.
  if (mac && pressed === 'Ctrl+Tab') return 'next_tab';
  if (mac && pressed === 'Ctrl+Shift+Tab') return 'previous_tab';
  if (event.code === 'NumpadSubtract' && bindings.smaller === pressed.replace(/NumpadSubtract$/, 'Minus')
      && works?.(bindings.smaller) !== false) return 'smaller';
  if (event.code === 'NumpadAdd' && bindings.larger === pressed.replace(/NumpadAdd$/, 'Equal')
      && works?.(bindings.larger) !== false) return 'larger';
  if (event.code === 'Equal' && event.key === '+' && bindings.larger === pressed.replace('Shift+', '')
      && works?.(bindings.larger) !== false) return 'larger';
}

export function chordLabel(binding, mac) {
  if (!binding) return '';
  const pieces = binding.split('+').map((part) => keyNames[part] ?? part.replace(/^(Key|Digit)(?=[A-Z0-9]$)/, ''));
  return mac ? pieces.map((part) => ({ Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘', Enter: '↩' })[part] ?? part).join('') : pieces.join('+');
}

function defaultBindings(mac) {
  return Object.fromEntries(shortcutGroups.flatMap(([, entries]) => entries.map(([action, win, apple]) => [action, mac ? apple : win])));
}

export function defaults(mac) {
  return {
    family: null,
    size: DEFAULT_TEXT_SIZE,
    scrollback: DEFAULT_SCROLLBACK,
    titleMode: 'program',
    confirmTerminalClose: true,
    screenReader: false,
    groupsExpanded: null,
    groupSidebarMode: 'groups',
    groupSidebarSingleLine: false,
    groupSidebarWidth: null,
    foldedGroups: [],
    collapsedStatuses: [],
    bindings: defaultBindings(mac),
  };
}

export function shellSelection(snapshot, pending) {
  const choices = snapshot?.shells ?? [];
  const current = choices.find(({ id }) => id === snapshot?.current?.id)?.id;
  return { choices, current, disabled: pending || current === undefined };
}

export function preferences(saved, mac, fonts) {
  const base = defaults(mac);
  const bindings = {};
  const used = new Set();
  // Restore existing bindings first. A newly added default must yield to a saved custom key.
  for (const action of actions) {
    const value = saved?.shortcuts?.[action];
    if (value === null || typeof value === 'string' && value && !used.has(value)) {
      bindings[action] = value;
      if (value) used.add(value);
    }
  }
  for (const [action, key] of Object.entries(base.bindings)) {
    if (Object.hasOwn(bindings, action)) continue;
    bindings[action] = used.has(key) ? null : key;
    used.add(key);
  }
  return {
    family: fonts.includes(saved?.family) ? saved.family : base.family,
    size: Number.isFinite(saved?.size) ? textSize(saved.size) : base.size,
    scrollback: scrollback(saved?.scrollback),
    titleMode: saved?.titleMode === 'cwd' ? 'cwd' : base.titleMode,
    confirmTerminalClose: typeof saved?.confirmTerminalClose === 'boolean' ? saved.confirmTerminalClose : base.confirmTerminalClose,
    screenReader: saved?.screenReader === true,
    groupsExpanded: typeof saved?.groupsExpanded === 'boolean' ? saved.groupsExpanded : base.groupsExpanded,
    groupSidebarMode: saved?.groupSidebarMode === 'status' ? 'status' : base.groupSidebarMode,
    groupSidebarSingleLine: saved?.groupSidebarSingleLine === true,
    groupSidebarWidth: Number.isFinite(saved?.groupSidebarWidth) ? saved.groupSidebarWidth : base.groupSidebarWidth,
    foldedGroups: foldedIds(saved?.foldedGroups),
    collapsedStatuses: foldedIds(saved?.collapsedStatuses),
    bindings,
  };
}

export function savedPreferences({ bindings, ...prefs }, mac) {
  const base = defaultBindings(mac);
  return { ...prefs, shortcuts: Object.fromEntries(actions.filter((action) => bindings[action] !== base[action])
    .map((action) => [action, bindings[action]])) };
}
