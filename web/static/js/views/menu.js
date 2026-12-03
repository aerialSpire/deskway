// Browser and host menus share their items and dismissal.
import { h, svg, ICONS } from '../dom.js';

export const moreButton = (label) => h('button', { class: 'btn more', type: 'button', 'aria-label': label }, svg(ICONS.more));
export const menuSeparator = () => h('div', { class: 'menu-sep' });

let current = null;
export const closeDropdown = () => current?.close();

// A key identifies the same menu across redraws. Floating menus can escape a scroll container,
// or use the top layer to appear inside a modal dialog. With no button, open({ x, y }) places the menu at that point.
export function dropdown(key, button, items, { floating = false, align = 'end', compact = false, minAnchorWidth = false, verticalAnchor, className = '' } = {}) {
  const topLayer = !button || floating === 'top-layer';
  const classes = ['menu', !button && 'point-menu', floating === true && 'floating-menu', compact && 'compact', className];
  const menu = h('div', { class: classes.filter(Boolean).join(' '),
    role: 'menu', hidden: true, popover: topLayer ? 'manual' : null });
  const wrap = button ? h('div', { class: 'dropdown' }, button, menu) : menu;
  const entry = (label, run, { danger = false, disabled = false, checked = null, lang = null, hint } = {}) => h('button', {
    class: danger ? 'menu-item danger' : 'menu-item',
    type: 'button',
    role: checked === null ? 'menuitem' : 'menuitemradio',
    'aria-checked': checked === null ? null : String(checked),
    lang,
    disabled,
    onclick: () => {
      close();
      run();
    },
  }, h('span', {}, label), checked ? svg(ICONS.check) : null, hint);

  const outside = (event) => { if (!wrap.contains(event.target)) close(); };
  const onEscape = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  };

  function place(event) {
    if (event?.target === menu) return;
    if (!placeable()) { close(); return; }
    if (point) {
      menu.style.maxHeight = `${innerHeight}px`;
      menu.style.left = `${Math.max(0, Math.min(point.x, innerWidth - menu.offsetWidth))}px`;
      menu.style.top = `${Math.max(0, Math.min(point.y, innerHeight - menu.offsetHeight))}px`;
      return;
    }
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

  const placeable = () => wrap.isConnected && (!button || (!button.disabled && button.getClientRects().length));
  let point, resize, redraw;
  function close() {
    if (menu.hidden) return;
    if (topLayer && menu.matches(':popover-open')) menu.hidePopover();
    menu.hidden = true;
    button?.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('keydown', onEscape, true);
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    resize?.disconnect();
    redraw.disconnect();
    current = null;
  }

  function build() {
    menu.replaceChildren(...items(entry).filter(Boolean));
    return menu.childElementCount;
  }

  function open(at) {
    if (!menu.hidden || !placeable() || (!button && !at)) return;
    if (!build()) return;
    closeDropdown();
    point = button ? null : at;
    current = { key, wrap, close };
    menu.hidden = false;
    if (topLayer) menu.showPopover();
    button?.setAttribute('aria-expanded', 'true');
    place();
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', onEscape, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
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
    if (!build()) { close(); return; }
    place();
  }

  button?.setAttribute('aria-haspopup', 'menu');
  button?.setAttribute('aria-expanded', 'false');
  button?.addEventListener('click', () => menu.hidden ? open() : close());

  // A synchronous redraw can replace the anchor. Keep the open state on its replacement.
  if (button && current?.key === key) {
    const previous = current;
    queueMicrotask(() => {
      if (previous !== current || previous.wrap.isConnected || !placeable()) return;
      open();
    });
  }
  return { el: wrap, open, close, refresh };
}

export function languageChoices(item, codes, current, nameOf, pick, { skipCurrent }) {
  return codes.map((code) => item(nameOf(code), () => {
    if (!skipCurrent || code !== current) pick(code);
  }, { checked: code === current, lang: code }));
}
