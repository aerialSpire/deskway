// Menus: one layout for every item (its icon in a column every item of the menu keeps, its words, what it says on
// the right, its check last) with a side menu for languages. A few related choices are a labelled group in place
// (`heading`); many choices open a choice dialog from one item (choice-dialog.js).
import { h, svg, visibleArea } from '../core/dom.js';
import { ICONS } from './controls.js';
import { moveChild, setAttr, setText, syncChildren } from './dom-update.js';
import { dismissTips } from './tip.js';

export const menuSeparator = () => h('div', { class: 'menu-sep' });

// The one item of every menu (docs/design.md, Menus): its icon (`leading`), its words, a line under them (`sub`), what
// it says on the right (`hint`), its check last. `why`: an item not available now still answers a press, with what it says (the reason),
// instead of nothing. `role` and `attrs` serve a list that is not a menu (a field's suggestions) drawn as one.
export function menuItem(label, run, { danger = false, disabled = false, why, checked = null, pressed = null, lang = null, sub, hint, leading,
  keyboard = false, role, attrs = {} } = {}, button = h('button')) {
  const properties = {
    class: danger ? 'menu-item danger' : 'menu-item',
    type: 'button',
    role: role ?? (pressed !== null ? 'menuitemcheckbox' : checked === null ? 'menuitem' : 'menuitemradio'),
    'data-keyboard-focus': keyboard,
    'aria-checked': (pressed ?? checked) === null ? null : String(pressed ?? checked),
    lang,
    disabled: disabled && !why,
    'aria-disabled': disabled && why ? 'true' : null,
    ...attrs,
  };
  for (const name of button.getAttributeNames()) if (!(name in properties)) button.removeAttribute(name);
  for (const [name, value] of Object.entries(properties)) setAttr(button, name, value === false ? null : value === true ? '' : value);
  button.onclick = disabled ? why ?? null : run;
  const column = (name, value) => {
    if (!value && name !== 'label') return;
    const el = button.querySelector('.menu-item-' + name) ?? h('span', { class: 'menu-item-' + name });
    if (typeof value === 'string') setText(el, value);
    else if (el.firstChild !== value) el.replaceChildren(value);
    return el;
  };
  syncChildren(button, [column('icon', leading), column('label', label), column('sub', sub), column('hint', hint),
    (pressed ?? checked) && (button.querySelector(':scope > svg') ?? svg(ICONS.check))]);
  return button;
}

let current = null;
export const closeDropdown = () => current?.close();

// A panel opened by a menu action can leave its menu underneath. Escape belongs
// to the last surface opened, even when focus stays on the control that opened it.
const surfaces = new Map();
export function onEscape(surface, dismiss) {
  surfaces.set(surface, dismiss);
  return () => surfaces.delete(surface);
}

document.defaultView?.addEventListener('keydown', (event) => {
  if (!surfaces.size || event.key !== 'Escape') return;
  event.preventDefault();
  event.stopImmediatePropagation();
  [...surfaces.values()].at(-1)();
  // Restoring focus can itself show the trigger's tip.
  dismissTips();
}, true);

function placeMenu(menu, anchor, { x, y, w, h }, { vertical, gap, start, preferAbove, parent }) {
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const top = clamp(vertical.bottom + gap, y + gap, y + h - gap);
  const bottom = clamp(vertical.top - gap, y + gap, y + h - gap);
  const below = y + h - top - gap, above = bottom - y - gap;
  menu.style.setProperty('--menu-viewport-width', `${w}px`);
  if (parent) {
    const left = parent.left - gap - menu.offsetWidth;
    const right = parent.right + gap;
    if (left >= x || right + menu.offsetWidth <= x + w) {
      menu.style.maxHeight = `${Math.max(0, h - 2 * gap)}px`;
      menu.style.left = `${left >= x ? left : right}px`;
      menu.style.top = `${clamp(anchor.top - gap, y + gap, y + h - gap - menu.offsetHeight)}px`;
      return;
    }
  }
  const up = preferAbove || (below < menu.scrollHeight && above > below);
  menu.style.maxHeight = `${Math.max(0, up ? above : below)}px`;
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${clamp(start ? anchor.left : anchor.right - width, x, x + w - width)}px`;
  menu.style.top = `${clamp(up ? bottom - height : top, y, y + h - height)}px`;
}

// Every menu opens in the top layer, beside its button or at open({ x, y }). A key survives redraws.
export function dropdown(key, button, items, {
  align = 'end', compact = false, minAnchorWidth = false, verticalAnchor, preferAbove, className = '', keyboard = false, onClose, submenuOf,
} = {}) {
  const viewport = window.visualViewport;
  const classes = ['menu', !button && 'point-menu', compact && 'compact', className];
  const menu = h('div', { class: classes.filter(Boolean).join(' '),
    role: 'menu', hidden: true, popover: 'manual' });
  const wrap = button ? h('div', { class: 'dropdown' }, button, menu) : menu;
  // A filter can keep its menu open between choices. Other actions dismiss it first.
  // Keep unchanged choices mounted through a refresh. A second control beside the
  // choice gets its own slot, outside the button, and updates independently.
  let rows = new Map(), nextRows;
  const entry = (label, run, { key = label, side, stayOpen = false, ...options } = {}) => {
    const row = nextRows.has(key) ? {} : rows.get(key) ?? {};
    nextRows.set(key, row);
    row.choice = menuItem(label, () => { if (!stayOpen) close(); run(); },
      { ...options, keyboard, why: options.why && (() => { close(); options.why(); }) }, row.choice);
    if (!side) return row.choice;
    row.slot ??= h('small', { class: 'menu-hint' });
    row.el ??= h('div', { class: 'menu-choice' });
    side(row.slot, () => row.choice.getClientRects().length ? row.choice : button);
    syncChildren(row.el, [row.choice, row.slot]);
    return row.el;
  };
  // A few related choices under a small heading, in the menu itself.
  const heading = (label, choices) => [h('div', { class: 'menu-label' }, label), ...choices(entry)];

  const outside = (event) => {
    if (wrap.contains(event.target) || menu.contains(event.target)) return;
    for (const surface of surfaces.keys()) if (surface.contains(event.target)) return;
    close();
  };
  function place(event) {
    if (event?.target === menu) return;
    if (!placeable()) { close(); return; }
    // Floating and point menus both use viewport coordinates, even inside a zoomed table.
    menu.style.zoom = 1 / (menu.parentElement.currentCSSZoom || 1);
    const trigger = submenuOf?.() ?? button;
    const anchor = point ? { left: point.x, right: point.x, top: point.y, bottom: point.y, width: 0 }
      : pinned?.anchor ?? trigger.getBoundingClientRect();
    if (minAnchorWidth) menu.style.setProperty('--menu-anchor-width', `${anchor.width}px`);
    placeMenu(menu, anchor, visibleArea(), {
      parent: submenuOf && trigger.parentElement.getBoundingClientRect(),
      vertical: verticalAnchor?.getBoundingClientRect() ?? anchor, start: !!point || align === 'start',
      gap: point ? 0 : parseFloat(getComputedStyle(menu).getPropertyValue('--s1')), preferAbove: preferAbove?.(),
    });
  }

  const placeable = () => pinned ? menu.isConnected && pinned.live() :
    wrap.isConnected && (!button || (!button.disabled && button.getClientRects().length));
  let point, resize, redraw, pinned, offEscape;

  // Keep an open popover at its last anchor when its row moves into a folded group.
  function keepOpenIn(root, live) {
    if (menu.hidden || pinned) return;
    pinned = { parent: menu.parentElement, anchor: button?.getBoundingClientRect(), live };
    moveChild(root, menu);
  }

  function close() {
    if (menu.hidden) return;
    const restore = menu.contains(document.activeElement);
    if (menu.matches(':popover-open')) menu.hidePopover();
    menu.hidden = true;
    if (pinned) {
      pinned.parent.append(menu);
      pinned = undefined;
    }
    button?.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    viewport?.removeEventListener('resize', place);
    viewport?.removeEventListener('scroll', place);
    resize?.disconnect();
    redraw.disconnect();
    if (restore) (submenuOf?.() ?? button)?.focus({ preventScroll: true });
    offEscape();
    if (!submenuOf) current = null;
    onClose?.();
  }

  // Every item of a menu with icons keeps the icons' column, so their words start on one line.
  // A line only between choices: none first, last or twice, whatever a menu's parts left out (a group's actions in a
  // view without groups).
  function build() {
    nextRows = new Map();
    const drawn = items(entry, heading, menuSeparator).flat().filter(Boolean);
    rows = nextRows;
    const line = (node) => node.classList?.contains('menu-sep');
    syncChildren(menu, drawn.filter((node, i) => !line(node)
      || (drawn.slice(0, i).some((before) => !line(before)) && drawn.slice(i + 1).some((after) => !line(after)) && !line(drawn[i + 1]))));
    const choices = [...menu.querySelectorAll(':scope > .menu-item, :scope > * > .menu-item')];
    const icons = choices.some((choice) => choice.querySelector(':scope > .menu-item-icon'));
    menu.toggleAttribute('data-icons', icons);
    if (icons) for (const choice of choices) if (!choice.querySelector(':scope > .menu-item-icon')) choice.prepend(h('span', { class: 'menu-item-icon' }));
    return menu.childElementCount;
  }

  function open(at) {
    if (!menu.hidden || !placeable() || (!button && !at && !submenuOf)) return;
    if (!build()) return;
    if (!submenuOf) {
      closeDropdown();
      current = { key, wrap, close };
    }
    point = at ?? null;
    offEscape = onEscape(menu, close);
    menu.hidden = false;
    menu.showPopover();
    button?.setAttribute('aria-expanded', 'true');
    place();
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    resize = new ResizeObserver(() => place());
    if (button) resize.observe(button);
    resize.observe(menu);
    if (verticalAnchor) resize.observe(verticalAnchor);
    redraw = new MutationObserver(() => {
      // Let a replacement created during the redraw inherit the open menu first.
      queueMicrotask(() => { if (!menu.hidden) place(); });
    });
    redraw.observe(document.body, { childList: true, subtree: true });
  }

  function refresh() {
    if (menu.hidden) return;
    if (!placeable()) { close(); return; }
    const active = document.activeElement;
    const focused = menu.contains(active) ? active.closest('.menu-item') ?? active.closest('.menu-choice')?.querySelector('.menu-item') : null;
    const row = focused && [...rows.values()].find(row => row.choice === focused);
    if (!build()) { close(); return; }
    place();
    if (focused && !menu.contains(document.activeElement)) {
      const choices = [...menu.querySelectorAll('.menu-item:enabled')].filter((choice) => choice.getClientRects().length);
      const next = [focused, row?.choice].find(choice => choices.includes(choice)) ?? choices[0] ?? button;
      next?.focus({ preventScroll: true });
    }
  }

  if (keyboard) menu.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.target.closest('input, textarea')) return;
    const choices = [...menu.querySelectorAll('.menu-item:enabled')].filter(el => el.getClientRects().length);
    if (!choices.length) return;
    event.preventDefault();
    event.stopPropagation();
    const index = choices.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
    choices[next].focus();
  });
  if (keyboard) button?.setAttribute('data-keyboard-focus', '');
  button?.setAttribute('aria-haspopup', 'menu');
  button?.setAttribute('aria-expanded', 'false');
  button?.addEventListener('click', () => menu.hidden ? open() : close());

  // A synchronous redraw can replace the anchor. Keep the open state on its replacement.
  if (button && current?.key === key) {
    const previous = current;
    queueMicrotask(() => {
      if (previous !== current || previous.wrap.isConnected || !placeable()) return;
      open(null);
    });
  }
  return { el: wrap, open, close, refresh, keepOpenIn };
}

export function languageChoices(item, codes, current, nameOf, pick) {
  return codes.map((code) => item(nameOf(code), () => pick(code), { checked: code === current, lang: code }));
}
