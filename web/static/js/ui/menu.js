// Menus: one layout for every item (its icon in a column every item of the menu keeps, its words, what it says on
// the right, its check last) and no menu inside a menu. A few related choices are a labelled group in place
// (`heading`); many choices open a choice dialog from one item (choice-dialog.js).
import { h, svg, visibleArea } from '../core/dom.js';
import { ICONS } from './controls.js';
import { moveChild, syncChildren } from './dom-update.js';
import { dismissTips } from './tip.js';

export const menuSeparator = () => h('div', { class: 'menu-sep' });

// The one item of every menu (docs/design.md, Menus): its icon (`leading`), its words, what it says on the right
// (`hint`), its check last. `why`: an item not available now still answers a press, with what it says (the reason),
// instead of nothing. `role` and `attrs` serve a list that is not a menu (a field's suggestions) drawn as one.
export function menuItem(label, run, { danger = false, disabled = false, why, checked = null, pressed = null, lang = null, hint, leading,
  keyboard = false, role, attrs = {} } = {}) {
  return h('button', {
    class: danger ? 'menu-item danger' : 'menu-item',
    type: 'button',
    role: role ?? (pressed !== null ? 'menuitemcheckbox' : checked === null ? 'menuitem' : 'menuitemradio'),
    'data-keyboard-focus': keyboard,
    'aria-checked': (pressed ?? checked) === null ? null : String(pressed ?? checked),
    lang,
    disabled: disabled && !why,
    'aria-disabled': disabled && why ? 'true' : null,
    ...attrs,
    onclick: () => (disabled ? why() : run()),
  }, leading ? h('span', { class: 'menu-item-icon' }, leading) : null, h('span', { class: 'menu-item-label' }, label),
  hint ? h('span', { class: 'menu-item-hint' }, hint) : null, (pressed ?? checked) ? svg(ICONS.check) : null);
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

// A key identifies the same menu across redraws. Floating menus can escape a scroll container,
// or use the top layer to appear inside a modal dialog. With no button, open({ x, y }) places the menu at that point.
// A floating menu can choose upward placement each time it is positioned.
export function dropdown(key, button, items, {
  floating = false, align = 'end', compact = false, minAnchorWidth = false, verticalAnchor, preferAbove, className = '', keyboard = false,
} = {}) {
  const topLayer = !button || floating === 'top-layer';
  const viewport = floating ? window.visualViewport : null;
  const classes = ['menu', !button && 'point-menu', floating === true && 'floating-menu', compact && 'compact', className];
  const menu = h('div', { class: classes.filter(Boolean).join(' '),
    role: 'menu', hidden: true, popover: topLayer ? 'manual' : null });
  const wrap = button ? h('div', { class: 'dropdown' }, button, menu) : menu;
  // An item closes its menu, then does what it does (or says why it cannot).
  // Keep unchanged choices mounted through a refresh. A second control beside the
  // choice gets its own slot, outside the button, and updates independently.
  let rows = new Map(), nextRows;
  const entry = (label, run, { key = label, side, ...options } = {}) => {
    const row = nextRows.has(key) ? {} : rows.get(key) ?? {};
    nextRows.set(key, row);
    row.run = run;
    row.why = options.why;
    const choice = menuItem(label, () => { close(); row.run(); },
      { ...options, keyboard, why: options.why && (() => { close(); row.why(); }) });
    if (!choice.isEqualNode(row.choice ?? null)) row.choice = choice;
    if (!side) return row.choice;
    row.slot ??= h('small', { class: 'menu-hint' });
    row.el ??= h('div', { class: 'menu-choice' });
    side(row.slot);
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
  function placeRoot(event) {
    if (event?.target === menu) return;
    if (!placeable()) { close(); return; }
    // Floating and point menus both use viewport coordinates, even inside a zoomed table.
    if (floating || point) menu.style.zoom = 1 / (menu.parentElement.currentCSSZoom || 1);
    if (point) {
      menu.style.maxHeight = `${innerHeight}px`;
      menu.style.left = `${Math.max(0, Math.min(point.x, innerWidth - menu.offsetWidth))}px`;
      menu.style.top = `${Math.max(0, Math.min(point.y, innerHeight - menu.offsetHeight))}px`;
      return;
    }
    const anchor = pinned?.anchor ?? button.getBoundingClientRect();
    if (minAnchorWidth) menu.style.setProperty('--menu-anchor-width', `${anchor.width}px`);
    if (!floating) {
      // A menu in the left column of a narrow grid can be wider than its right-aligned anchor.
      const right = wrap.getBoundingClientRect().right;
      const width = menu.getBoundingClientRect().width;
      const edge = Math.max(width, Math.min(right, document.documentElement.clientWidth));
      menu.style.right = `${right - edge}px`;
      return;
    }
    const gap = parseFloat(getComputedStyle(menu).getPropertyValue('--s1'));
    const vertical = verticalAnchor?.getBoundingClientRect() ?? anchor;
    const { x, y, w, h: height } = visibleArea();
    const viewportBottom = y + height;
    const top = Math.max(y + gap, vertical.bottom + gap);
    const bottom = Math.min(viewportBottom - gap, vertical.top - gap);
    const below = viewportBottom - top - gap;
    const above = bottom - y - gap;
    menu.style.setProperty('--menu-viewport-width', `${w}px`);
    const aboveButton = preferAbove?.() || (below < menu.scrollHeight && above > below);
    menu.style.maxHeight = `${Math.max(0, aboveButton ? above : below)}px`;
    const width = menu.getBoundingClientRect().width;
    const left = align === 'start' || (!topLayer && anchor.right - x < width) ? anchor.left : anchor.right - width;
    const menuHeight = menu.offsetHeight;
    menu.style.left = `${Math.max(x, Math.min(left, x + w - width))}px`;
    menu.style.top = `${Math.max(y, Math.min(aboveButton ? bottom - menuHeight : top, viewportBottom - menuHeight))}px`;
  }

  const place = (event) => placeRoot(event);

  const placeable = () => pinned ? menu.isConnected && pinned.live() :
    wrap.isConnected && (!button || (!button.disabled && button.getClientRects().length));
  let point, resize, redraw, pinned, offEscape;

  // Keep an open popover at its last anchor when its row moves into a folded group.
  function keepOpenIn(root, live) {
    if (menu.hidden || !topLayer || pinned) return;
    pinned = { parent: menu.parentElement, anchor: button?.getBoundingClientRect(), live };
    moveChild(root, menu);
  }

  function close() {
    if (menu.hidden) return;
    const restore = menu.contains(document.activeElement);
    if (topLayer && menu.matches(':popover-open')) menu.hidePopover();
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
    if (restore) button?.focus({ preventScroll: true });
    offEscape();
    current = null;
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
    if (!menu.hidden || !placeable() || (!button && !at)) return;
    if (!build()) return;
    closeDropdown();
    point = button ? null : at;
    current = { key, wrap, close };
    offEscape = onEscape(menu, close);
    menu.hidden = false;
    if (topLayer) menu.showPopover();
    button?.setAttribute('aria-expanded', 'true');
    place();
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    if (button) {
      resize = new ResizeObserver(() => place());
      resize.observe(button);
      if (floating) resize.observe(menu);
      if (verticalAnchor) resize.observe(verticalAnchor);
    }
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
    const label = focused?.querySelector('.menu-item-label')?.textContent;
    if (!build()) { close(); return; }
    place();
    if (focused && !menu.contains(document.activeElement)) {
      const choices = [...menu.querySelectorAll('.menu-item:enabled')].filter((choice) => choice.getClientRects().length);
      const next = choices.find((choice) => choice.querySelector('.menu-item-label')?.textContent === label) ?? choices[0] ?? button;
      next?.focus({ preventScroll: true });
    }
  }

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
