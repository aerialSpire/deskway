// Browser and host menus share their items and dismissal.
import { h, svg, visibleArea } from '../dom.js';
import { ICONS } from './controls.js';
import { moveChild } from './dom-update.js';

export const menuSeparator = () => h('div', { class: 'menu-sep' });

let current = null;
export const closeDropdown = () => current?.close();

document.defaultView?.addEventListener('keydown', (event) => {
  if (!current || event.key !== 'Escape') return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!current.back()) closeDropdown();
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
  // `why`: an item not available now still answers a press, with what it says (the reason), instead of nothing.
  const entry = (label, run, { danger = false, disabled = false, why, checked = null, pressed = null, lang = null, hint, leading } = {}) => h('button', {
    class: danger ? 'menu-item danger' : 'menu-item',
    type: 'button',
    role: pressed !== null ? 'menuitemcheckbox' : checked === null ? 'menuitem' : 'menuitemradio',
    'data-keyboard-focus': keyboard,
    'aria-checked': (pressed ?? checked) === null ? null : String(pressed ?? checked),
    lang,
    disabled: disabled && !why,
    'aria-disabled': disabled && why ? 'true' : null,
    onclick: () => {
      close();
      if (disabled) why();
      else run();
    },
  }, leading, h('span', {}, label), (pressed ?? checked) ? svg(ICONS.check) : null, hint);

  let branch, restoreTrigger;
  function placeBranch() {
    if (!branch || branch.inPlace) return;
    const { trigger, panel } = branch;
    const rect = trigger.getBoundingClientRect();
    const width = panel.offsetWidth;
    const left = rect.right + width <= document.documentElement.clientWidth ? rect.right : rect.left - width;
    const first = panel.querySelector('.menu-item')?.getBoundingClientRect();
    const top = first ? rect.top + (rect.height - first.height) / 2 -
      (first.top - panel.getBoundingClientRect().top + panel.scrollTop) : rect.top;
    panel.style.left = `${Math.max(0, left)}px`;
    panel.style.top = `${Math.max(0, Math.min(top, innerHeight - panel.offsetHeight))}px`;
  }

  function closeBranch() {
    if (!branch) return;
    const { trigger, panel } = branch;
    if (panel?.matches(':popover-open')) panel.hidePopover();
    if (panel) panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    branch = null;
  }

  function back() {
    if (!branch?.panel.hasAttribute('popover')) return false;
    const { label, inPlace, trigger } = branch;
    closeBranch();
    if (inPlace) {
      build({ label, focus: true });
      place();
      applyRestore();
    } else {
      trigger.focus({ preventScroll: true });
    }
    return true;
  }

  function submenu(label, choices, { disabled = false, backLabel = label, popover = true } = {}) {
    const trigger = h('button', { class: 'menu-item submenu-trigger', type: 'button', role: 'menuitem', 'data-keyboard-focus': keyboard,
      disabled, 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    h('span', {}, label), svg(ICONS.chevron));
    const panel = h('div', { class: ['menu', 'submenu', className].filter(Boolean).join(' '),
      role: 'menu', 'aria-label': label, hidden: true, popover: popover ? 'manual' : null });
    const group = h('div', {}, trigger, panel);
    function show(inPlace, focus = false) {
      if (trigger.disabled) return;
      closeBranch();
      branch = { label, trigger, panel, inPlace };
      trigger.setAttribute('aria-expanded', 'true');
      const children = choices(entry).filter(Boolean);
      if (inPlace) {
        const backItem = h('button', { class: 'menu-item submenu-back', type: 'button', role: 'menuitem', 'data-keyboard-focus': keyboard, onclick: back },
          svg(ICONS.chevron), h('span', {}, backLabel));
        menu.replaceChildren(backItem, menuSeparator(), ...children);
        place();
        if (focus) backItem.focus({ preventScroll: true });
      } else {
        panel.replaceChildren(...children);
        panel.hidden = false;
        if (popover) panel.showPopover();
        placeBranch();
        if (focus) panel.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
      }
    }
    const touch = (event) => event.pointerType ? event.pointerType === 'touch'
      : document.documentElement.hasAttribute('data-touch') || matchMedia('(hover: none)').matches;
    // A fixed child flyout leaves focus where it was when the parent menu opened.
    trigger.onclick = (event) => show(popover && touch(event), popover);
    trigger.onpointerenter = (event) => { if (!popover || !touch(event)) show(false); };
    trigger.onkeydown = (event) => {
      if (!popover || event.key !== 'ArrowRight') return;
      event.preventDefault();
      show(touch(event), true);
    };
    group.onpointerleave = () => {
      if (branch?.trigger === trigger && !branch.inPlace && (!popover || !panel.contains(document.activeElement))) closeBranch();
    };
    group.onkeydown = (event) => {
      if (!popover || event.key !== 'ArrowLeft' || branch?.trigger !== trigger) return;
      event.preventDefault();
      back();
    };
    if (restoreTrigger?.label === label) restoreTrigger.apply = () => {
      if (restoreTrigger.focus) trigger.focus({ preventScroll: true });
      else show(restoreTrigger.inPlace);
    };
    return group;
  }

  const outside = (event) => { if (!wrap.contains(event.target) && !menu.contains(event.target)) close(); };
  function placeRoot(event) {
    if (event?.target === menu) return;
    if (!placeable()) { close(); return; }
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

  function place(event) {
    placeRoot(event);
    placeBranch();
  }

  const placeable = () => pinned ? menu.isConnected && pinned.live() :
    wrap.isConnected && (!button || (!button.disabled && button.getClientRects().length));
  let point, resize, redraw, pinned;

  // Keep an open popover at its last anchor when its row moves into a folded group.
  function keepOpenIn(root, live) {
    if (menu.hidden || !topLayer || pinned) return;
    pinned = { parent: menu.parentElement, anchor: button?.getBoundingClientRect(), live };
    moveChild(root, menu);
  }

  function close() {
    if (menu.hidden) return;
    closeBranch();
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
    current = null;
  }

  function applyRestore() {
    restoreTrigger?.apply?.();
    restoreTrigger = null;
  }

  function build(restore) {
    closeBranch();
    restoreTrigger = restore;
    menu.replaceChildren(...items(entry, submenu, menuSeparator).filter(Boolean));
    return menu.childElementCount;
  }

  function open(at, restore) {
    if (!menu.hidden || !placeable() || (!button && !at)) return;
    if (!build(restore)) return;
    closeDropdown();
    point = button ? null : at;
    current = { key, wrap, close, back, branch: () => branch && { label: branch.label, inPlace: branch.inPlace } };
    menu.hidden = false;
    if (topLayer) menu.showPopover();
    button?.setAttribute('aria-expanded', 'true');
    place();
    applyRestore();
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    if (button) {
      resize = new ResizeObserver(() => place());
      resize.observe(button);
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
    const focused = menu.contains(document.activeElement) ? document.activeElement.closest('.menu-item') : null;
    const label = focused?.querySelector('span')?.textContent;
    if (!build(current.branch())) { close(); return; }
    place();
    applyRestore();
    if (focused && !menu.contains(document.activeElement)) {
      const choices = [...menu.querySelectorAll('.menu-item:enabled')].filter((choice) => choice.getClientRects().length);
      const next = choices.find((choice) => choice.querySelector('span')?.textContent === label) ?? choices[0] ?? button;
      next?.focus({ preventScroll: true });
    }
  }

  button?.setAttribute('aria-haspopup', 'menu');
  button?.setAttribute('aria-expanded', 'false');
  button?.addEventListener('click', () => menu.hidden ? open() : close());

  // A synchronous redraw can replace the anchor. Keep the open state on its replacement.
  if (button && current?.key === key) {
    const previous = current;
    queueMicrotask(() => {
      if (previous !== current || previous.wrap.isConnected || !placeable()) return;
      open(null, previous.branch());
    });
  }
  return { el: wrap, open, close, refresh, keepOpenIn };
}

export function languageChoices(item, codes, current, nameOf, pick) {
  return codes.map((code) => item(nameOf(code), () => pick(code), { checked: code === current, lang: code }));
}
