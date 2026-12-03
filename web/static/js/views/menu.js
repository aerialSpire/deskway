// Browser and host menus share their items and dismissal.
import { h, svg, ICONS } from '../dom.js';

export const moreButton = (label) => h('button', { class: 'btn more', type: 'button', 'aria-label': label }, svg(ICONS.more));
export const menuSeparator = () => h('div', { class: 'menu-sep' });

let current = null;
export const closeDropdown = () => current?.close();

// A key identifies the same menu across redraws. Floating menus can escape a scroll container,
// or use the top layer to appear inside a modal dialog.
export function dropdown(key, button, items, { floating = false, align = 'end', compact = false, minAnchorWidth = false, verticalAnchor, host = false } = {}) {
  const topLayer = floating === 'top-layer';
  const classes = ['menu', floating === true && 'floating-menu', compact && 'compact', host && 'host-menu'];
  const menu = h('div', { class: classes.filter(Boolean).join(' '),
    role: 'menu', hidden: true, popover: topLayer ? 'manual' : null });
  const wrap = h('div', { class: 'dropdown' }, button, menu);
  const entries = () => [...menu.querySelectorAll('.menu-item:enabled')];
  const entry = (label, run, { danger = false, checked = null, lang = null, hint } = {}) => h('button', {
    class: danger ? 'menu-item danger' : 'menu-item',
    type: 'button',
    role: checked === null ? 'menuitem' : 'menuitemradio',
    'aria-checked': checked === null ? null : String(checked),
    tabindex: host ? -1 : null,
    lang,
    onclick: () => {
      close({ restoreFocus: host });
      run();
    },
  }, h('span', {}, label), checked ? svg(ICONS.check) : null, hint ? h('small', { class: 'menu-hint' }, hint) : null);

  const outside = (event) => { if (!wrap.contains(event.target)) close(); };
  const onEscape = (event) => { if (event.key === 'Escape') close({ restoreFocus: true }); };
  const onKey = (event) => {
    if (event.key === 'Escape' || (event.key === 'Tab' && wrap.contains(event.target))) {
      close({ restoreFocus: true });
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (!wrap.contains(event.target)) return;
    const buttons = entries();
    const index = buttons.indexOf(document.activeElement);
    const last = buttons.length - 1;
    let next;
    switch (event.key) {
      case 'ArrowDown': next = index === last ? 0 : index + 1; break;
      case 'ArrowUp': next = index <= 0 ? last : index - 1; break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    buttons[next]?.focus();
  };
  const keyTarget = host ? window : document;
  const keyHandler = host ? onKey : onEscape;

  function place(event) {
    if (event?.target === menu) return;
    if (!placeable()) { close(); return; }
    const anchor = button.getBoundingClientRect();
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
    const top = vertical.bottom + gap;
    const bottom = vertical.top - gap;
    const below = innerHeight - top - gap;
    const above = bottom - gap;
    const aboveButton = below < menu.scrollHeight && above > below;
    menu.style.maxHeight = `${Math.max(0, aboveButton ? above : below)}px`;
    const width = menu.getBoundingClientRect().width;
    const left = align === 'start' || (!topLayer && anchor.right < width) ? anchor.left : anchor.right - width;
    menu.style.left = `${Math.max(0, Math.min(left, innerWidth - width))}px`;
    menu.style.top = `${aboveButton ? bottom - menu.offsetHeight : top}px`;
  }

  const placeable = () => wrap.isConnected && !button.disabled && button.getClientRects().length;
  let resize, redraw, pointerOrigin;
  function close({ restoreFocus = false } = {}) {
    if (menu.hidden) return;
    const restore = restoreFocus || (host && menu.contains(document.activeElement));
    if (topLayer && menu.matches(':popover-open')) menu.hidePopover();
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    keyTarget.removeEventListener('keydown', keyHandler, host);
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    resize.disconnect();
    redraw.disconnect();
    current = null;
    if (restore) (pointerOrigin ?? button).focus();
  }

  function build() {
    menu.replaceChildren(...items(entry).filter(Boolean));
    return entries();
  }

  function open(index = 0, origin = null) {
    if (!menu.hidden || !placeable()) return;
    const buttons = build();
    if (!buttons.length) return;
    closeDropdown();
    pointerOrigin = origin;
    current = { key, wrap, menu, close, pointerOrigin };
    menu.hidden = false;
    if (topLayer) menu.showPopover();
    button.setAttribute('aria-expanded', 'true');
    place();
    document.addEventListener('pointerdown', outside, true);
    keyTarget.addEventListener('keydown', keyHandler, host);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    resize = new ResizeObserver(() => place());
    resize.observe(button);
    if (verticalAnchor) resize.observe(verticalAnchor);
    redraw = new MutationObserver(() => {
      // Let a replacement created during the redraw inherit the open menu first.
      queueMicrotask(() => { if (!menu.hidden) place(); });
    });
    redraw.observe(document.body, { childList: true, subtree: true });
    if (host) (buttons.at(index) ?? buttons[0]).focus();
  }

  function refresh() {
    if (menu.hidden) return;
    if (!placeable()) { close(); return; }
    const index = entries().indexOf(document.activeElement);
    const buttons = build();
    if (!buttons.length) { close(); return; }
    place();
    if (host && index >= 0) (buttons[index] ?? buttons[0]).focus();
  }

  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', (event) => {
    if (menu.hidden) open(0, host && event.detail > 0 ? document.activeElement : null);
    else close();
  });
  if (host) button.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    open(event.key === 'ArrowUp' ? -1 : 0);
  });

  // A synchronous redraw can replace the anchor. Keep the open state and focused item on
  // its replacement, and let the observer close it when the anchor simply disappears.
  if (current?.key === key) {
    const previous = current;
    const index = [...previous.menu.querySelectorAll('.menu-item:enabled')].indexOf(document.activeElement);
    queueMicrotask(() => {
      if (previous !== current || previous.wrap.isConnected || !placeable()) return;
      open(Math.max(0, index), previous.pointerOrigin);
    });
  }
  return { el: wrap, open, close, refresh };
}

export function languageChoices(item, codes, current, nameOf, pick, { skipCurrent }) {
  return codes.map((code) => item(nameOf(code), () => {
    if (!skipCurrent || code !== current) pick(code);
  }, { checked: code === current, lang: code }));
}

export function languageMenu(codes, pick) {
  const name = h('span', { class: 'lang-name' });
  const button = h('button', { type: 'button', class: 'btn text compact bar-btn lang-btn' },
    svg(ICONS.globe), name, svg(ICONS.chevron));
  let current, names;
  const { el, refresh } = dropdown('lang', button, (item) => languageChoices(item, codes, current, (code) => names[code], pick, { skipCurrent: true }), { host: true });
  return { el, update(code, label, ownNames) {
    current = code;
    names = ownNames;
    name.textContent = names[code];
    button.setAttribute('aria-label', `${label}: ${names[code]}`);
    refresh();
  } };
}
