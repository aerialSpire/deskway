// A menu that drops from the button that opens it (design.css .dropdown, .menu): the account's
// under the name in the top bar, a computer's under its ⋯. Its items are made when it opens,
// so they always say what is true now. A press outside it, Esc or choosing an item closes it;
// the page being drawn again under it (the server telling of a change) does not.
import { h, svg, ICONS } from '../dom.js';

export const moreButton = (label) => h('button', { class: 'btn more', type: 'button', 'aria-label': label }, svg(ICONS.more));

// The open menu: its key, its element, and how to close it.
let current = null;
export const closeDropdown = () => current?.close();

// `key` names the menu across redraws ('account', 'computer:<id>', 'lang'). `items(item)`
// returns the menu's contents; `item(label, run, { danger, checked, lang, shortcut })` makes an entry that
// closes the menu and runs. `checked` (true or false) makes it one of a set of choices, the
// chosen one marked; `lang` is the language its words are in.
// `floating: 'top-layer'` keeps the menu above a clipping container or modal dialog.
// Returns the element to place and `open`, for ways other than the button (holding a card).
export function dropdown(key, button, items, { floating = false, align = 'end' } = {}) {
  const topLayer = floating === 'top-layer';
  const menu = h('div', { class: 'menu', role: 'menu', hidden: true, popover: topLayer ? 'manual' : null });
  const wrap = h('div', { class: 'dropdown' }, button, menu);
  const item = (label, run, { danger = false, checked = null, lang = null, shortcut } = {}) => h('button', {
    class: `menu-item ${danger ? 'danger' : ''}`,
    type: 'button',
    role: checked === null ? 'menuitem' : 'menuitemradio',
    'aria-checked': checked === null ? null : String(checked),
    tabindex: topLayer ? -1 : null,
    lang,
    onclick: () => {
      close();
      if (topLayer) button.focus();
      run();
    },
  }, h('span', {}, label), checked ? svg(ICONS.check) : null, shortcut ? h('small', {}, shortcut) : null);
  const outside = (e) => { if (!wrap.contains(e.target)) close(); };
  const keyboardTarget = topLayer ? window : document;
  const onKey = (e) => {
    if (e.key === 'Escape') {
      if (topLayer) {
        e.preventDefault();
        e.stopPropagation();
      }
      close();
      button.focus();
    } else if (topLayer && wrap.contains(e.target) && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      const buttons = [...menu.children];
      const direction = e.key === 'ArrowDown' ? 1 : -1;
      const index = buttons.indexOf(document.activeElement);
      buttons.at(index < 0 ? (direction > 0 ? 0 : -1) : (index + direction) % buttons.length)?.focus();
    }
  };
  const placePopover = () => {
    const anchor = button.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(menu).getPropertyValue('--s1'));
    const top = anchor.bottom + gap;
    const bottom = anchor.top - gap;
    const below = innerHeight - top - gap;
    const above = bottom - gap;
    const aboveButton = below < menu.firstElementChild.offsetHeight && above > below;
    menu.style.setProperty('--menu-anchor-width', `${anchor.width}px`);
    menu.style.maxHeight = `${Math.max(0, aboveButton ? above : below)}px`;
    const left = align === 'start' ? anchor.left : anchor.right - menu.offsetWidth;
    menu.style.left = `${Math.max(0, Math.min(left, innerWidth - menu.offsetWidth))}px`;
    menu.style.top = `${aboveButton ? bottom - menu.offsetHeight : top}px`;
  };
  const close = () => {
    if (menu.hidden) return;
    if (topLayer && menu.matches(':popover-open')) menu.hidePopover();
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    keyboardTarget.removeEventListener('keydown', onKey, topLayer);
    if (topLayer) window.removeEventListener('resize', placePopover);
    if (current && current.wrap === wrap) current = null;
  };
  const open = (index = 0) => {
    if (!menu.hidden) return;
    closeDropdown();
    menu.replaceChildren(...items(item).filter(Boolean));
    if (topLayer && !menu.childElementCount) return;
    menu.hidden = false;
    if (topLayer) {
      menu.showPopover();
      placePopover();
      window.addEventListener('resize', placePopover);
    } else if (floating) {
      menu.classList.add('floating-menu');
      const anchor = button.getBoundingClientRect();
      const top = anchor.bottom + menu.offsetHeight <= innerHeight ? anchor.bottom : anchor.top - menu.offsetHeight;
      menu.style.top = `${Math.max(0, top)}px`;
      // Ends where the button ends; a button too near the left edge for that starts it instead.
      const width = menu.offsetWidth;
      const fits = anchor.right >= width;
      menu.style.right = fits ? `${Math.max(0, innerWidth - anchor.right)}px` : 'auto';
      menu.style.left = fits ? '' : `${Math.max(0, Math.min(anchor.left, innerWidth - width))}px`;
    }
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
    keyboardTarget.addEventListener('keydown', onKey, topLayer);
    current = { key, wrap, menu, close };
    if (topLayer) (menu.children[index] ?? menu.firstElementChild).focus();
  };
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => (menu.hidden ? open() : close()));
  if (topLayer) button.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault();
      open();
    }
  });
  // Drawn again while its earlier self is open: once placed, it takes over, open.
  if (current && current.key === key) {
    const index = [...current.menu.children].indexOf(document.activeElement);
    queueMicrotask(() => {
      if (current?.key !== key || current.wrap.isConnected || !wrap.isConnected) return;
      if (topLayer && !button.getClientRects().length) closeDropdown();
      else open(index);
    });
  }
  return { el: wrap, open, close };
}

export const menuSeparator = () => h('div', { class: 'menu-sep' });
