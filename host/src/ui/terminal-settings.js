import { DEFAULT_SCROLLBACK, scrollback } from '../../../web/static/js/terminal-scrollback.js';
import { DEFAULT_TEXT_SIZE, textSize } from '../../../web/static/js/terminal-text-size.js';

export const actions = ['right', 'down', 'close_pane', 'copy', 'paste', 'search'];
const modifiers = ['Ctrl', 'Alt', 'Shift', 'Meta'];

export function chord(event) {
  if (event.isComposing || !event.code || /^(Control|Alt|Shift|Meta)(Left|Right)$/.test(event.code)) return '';
  const flags = [event.ctrlKey, event.altKey, event.shiftKey, event.metaKey];
  if (!flags.some(Boolean)) return '';
  return [...modifiers.filter((_, i) => flags[i]), event.code].join('+');
}

export function chordLabel(binding, mac) {
  const pieces = binding.split('+').map((part) => part.replace(/^(Key|Digit)(?=[A-Z0-9]$)/, ''));
  return mac ? pieces.map((part) => ({ Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' })[part] ?? part).join('') : pieces.join('+');
}

export function defaults(mac) {
  const edit = mac ? 'Meta' : 'Ctrl+Shift';
  return {
    family: null,
    size: DEFAULT_TEXT_SIZE,
    scrollback: DEFAULT_SCROLLBACK,
    titleMode: 'program',
    groupsExpanded: null,
    groupSidebarWidth: null,
    expandedGroups: [],
    bindings: Object.fromEntries(actions.map((action, i) => [action,
      i < 3 ? 'Alt+Shift+Key' + 'DEW'[i] : edit + '+Key' + 'CVF'[i - 3]])),
  };
}

export function shellSelection(snapshot, pending) {
  const choices = snapshot?.shells ?? [];
  const current = choices.find(({ id }) => id === snapshot?.current?.id)?.id;
  return { choices, current, disabled: pending || current === undefined };
}

export function preferences(saved, mac, fonts) {
  const base = defaults(mac);
  const candidate = actions.map((action) => saved?.bindings?.[action]);
  return {
    family: fonts.includes(saved?.family) ? saved.family : base.family,
    size: Number.isFinite(saved?.size) ? textSize(saved.size) : base.size,
    scrollback: scrollback(saved?.scrollback),
    titleMode: saved?.titleMode === 'cwd' ? 'cwd' : base.titleMode,
    groupsExpanded: typeof saved?.groupsExpanded === 'boolean' ? saved.groupsExpanded : base.groupsExpanded,
    groupSidebarWidth: Number.isFinite(saved?.groupSidebarWidth) ? saved.groupSidebarWidth : base.groupSidebarWidth,
    expandedGroups: Array.isArray(saved?.expandedGroups) ? saved.expandedGroups.filter((id) => typeof id === 'string') : base.expandedGroups,
    bindings: candidate.every((value) => typeof value === 'string' && value.length > 0)
      && new Set(candidate).size === actions.length ? saved.bindings : base.bindings,
  };
}
