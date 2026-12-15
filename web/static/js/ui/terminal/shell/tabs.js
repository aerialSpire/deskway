import { byId as $, h, svg } from '../../../core/dom.js';
import { ICONS } from '../../controls.js';
import { reducedMotion } from '../../../core/env.js';
import { t } from '../../../core/i18n.js';
import { setAttr, syncChildren } from '../../dom-update.js';
import { scrollSideways } from '../../scroll-sideways.js';
import { contextActions } from '../../hold-menu.js';
import { dropdown } from '../../menu.js';
import { busy, terminalIconStack, terminalNumber } from './card.js';
import { leaves } from './layout.js';
import { tabDrag } from './tab-drag.js';
import { terminalTabPreview } from './tab-preview.js';

export function alignTabs(rail, sidebar, joined = true) {
  // A hidden rail has no origin. Its zero rect would add the sidebar width on every pass.
  if (!rail.getClientRects().length) return;
  // The computed margin is rounded when serialized, which shifts the tab during a sidebar drag.
  const current = parseFloat(rail.style.getPropertyValue('--sidebar-tab-offset')) || 0;
  const offset = sidebar.getBoundingClientRect().right - rail.getBoundingClientRect().left + current;
  const aligned = joined && !sidebar.hidden && !sidebar.classList.contains('sidebar-compact') && offset > 0;
  rail.classList.toggle('sidebar-aligned', aligned);
  if (aligned) rail.style.setProperty('--sidebar-tab-offset', `${offset}px`);
  else rail.style.removeProperty('--sidebar-tab-offset');
}

export function terminalTabs({ signal, root, displayTitle, tabDescription, numberOf = terminalNumber, selectBeforeClose, layout, focusedId, describe, cards, canCloseTab, actionTitle, select, closeTab,
  selectGroupTerminal, hidden, canDrag, hitRegions, dropTab, context, rename }) {
  const tabElements = new Map();
  const tabStrip = $('tabs');
  const titleBar = tabStrip.closest('.hbar');
  let drawn;

  function tabLabel(ids, focus = ids[0]) {
    const name = rename && layout().tabs.find(tab => tab.focus === focus)?.name;
    // A split is named in tree order. Changing focus must not rename the tab.
    const title = name ? { name } : ids.length === 1 ? displayTitle?.(describe(focus)) : null;
    if (title) return h('span', { class: 'tab-title' }, h('span', {}, title.name),
      ...(title.folder ? [' ', h('small', {}, title.folder)] : []));
    const content = h('span', { class: 'tab-title' });
    ids.forEach((id, index) => {
      const row = describe(id);
      content.append(index ? ' · ' : '', h('span', { class: busy(row) ? 'warn' : '' }, displayTitle?.(row)?.name ?? numberOf(row)));
    });
    return content;
  }

  // A tab's terminals as the tab strip and the tab list show them: their icons, then their numbers.
  const iconsOf = (ids) => ids.map((id) => cards.iconOf(describe(id)));

  function tabDisplay() {
    const icons = terminalIconStack();
    const el = h('span', { class: 'tab-display' }, icons.el, h('span', { class: 'tab-title' }));
    return { el, update(ids, focus) {
      icons.update(iconsOf(ids));
      const label = tabLabel(ids, focus);
      if (!el.lastElementChild.isEqualNode(label)) el.lastElementChild.replaceWith(label);
    } };
  }

  function tabPickerItem(item, tab) {
    const display = tabDisplay();
    display.update(leaves(tab.tree), tab.focus);
    const entry = item(display.el, () => select(tab.id));
    entry.dataset.previewTab = tab.id;
    entry.dataset.ownTip = '';
    setAttr(entry, 'aria-current', tab.id === layout().selected ? 'true' : null);
    return entry;
  }

  const tabList = h('button', { class: 'btn icon compact', type: 'button' }, svg(ICONS.chevron));
  const tabPreview = terminalTabPreview(cards, selectGroupTerminal, (id, onlyHidden) => {
    const tab = layout().tabs.find((entry) => entry.id === id);
    if (!tab) return;
    const ids = onlyHidden ? hidden(tab) : leaves(tab.tree);
    const rows = ids.map((id) => describe(id)).filter(row => onlyHidden || !row.view);
    if (!rows.length) return;
    return { title: onlyHidden ? t('terminal.zoom_hidden') : tabLabel(ids, tab.focus).textContent, selected: focusedId(),
      rows: cards.describe(rows) };
  }, { root, signal });
  const drag = tabDrag(tabStrip, { canStart: canDrag, select, dismissPreview: tabPreview.dismiss, hitRegions,
    reveal: overflow, finish: dropTab, signal });
  const tabMenu = dropdown('tab-list', tabList, (item) => layout().tabs.map((tab) => tabPickerItem(item, tab)),
    { verticalAnchor: titleBar, className: 'menu-scroll', compact: true });
  tabMenu.el.id = 'tab-picker';
  tabMenu.el.hidden = true;
  tabMenu.el.querySelector('[role="menu"]').addEventListener('beforetoggle', (event) => {
    if (event.newState === 'closed') tabPreview.dismiss();
  });
  $('tab-picker').replaceWith(tabMenu.el);

  function createTab(id) {
    const display = tabDisplay();
    const close = h('button', { class: 'btn icon inline tab-close', type: 'button' }, svg(ICONS.closeThin));
    close.onclick = () => {
      if (selectBeforeClose && layout().selected !== id) select(id, { chosen: false });
      closeTab(layout().tabs.find((tab) => tab.id === id));
    };
    // The tab preview shows the full text of a tab's terminals.
    const el = h('div', { class: 'tab', role: 'tab', 'data-tab-id': id, 'data-own-tip': true }, display.el, close);
    el.onclick = (event) => { if (!event.target.closest('button, .menu')) select(id); };
    if (rename) el.ondblclick = event => {
      if (!event.target.closest('button')) rename(id);
    };
    if (context) {
      el.addEventListener('keydown', event => {
        if (event.target !== el || !['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        select(id);
      });
      contextActions(el, (item, heading) => {
        tabPreview.dismiss();
        return context(id, item, heading);
      }, event => !event.target.closest('button'));
    }
    return { el, display, close };
  }

  function render(activeTab) {
    const { tabs } = layout();
    drag.sync(tabs, activeTab);
    if (drag.current?.active) return;
    const tabEls = tabs.map((tab) => {
      const active = tab === activeTab;
      const id = tab.id;
      let view = tabElements.get(id);
      if (!view) {
        view = createTab(id);
        // A tab opened while the window is up arrives; the ones there when it opens are simply there.
        if (drawn) playOnce(view.el, 'entering', 'tab-in');
        tabElements.set(id, view);
      }
      view.display.update(leaves(tab.tree), tab.focus);
      setAttr(view.el, 'aria-selected', active);
      if (context) view.el.tabIndex = active ? 0 : -1;
      setAttr(view.el, 'aria-description', tabDescription?.(describe(tab.focus)));
      setAttr(view.close, 'aria-label', t('terminal.close_tab'));
      view.close.classList.toggle('on-dark', active && !displayTitle?.(describe(tab.focus)));
      return view.el;
    });
    for (const id of tabElements.keys()) if (!tabs.some((tab) => tab.id === id)) tabElements.delete(id);
    syncChildren(tabStrip, tabEls);
    setAttr(tabList, 'aria-label', t('terminal.all_tabs'));
    tabMenu.refresh();
    drawn = true;
  }

  const tabRail = $('tab-rail');
  const add = $('add');
  if (context) contextActions(add, (item, heading) => context(null, item, heading));
  if (context) contextActions(tabRail, (item, heading) => context(null, item, heading),
    event => !event.target.closest('.tab, button, .menu'));
  let revealedTab, revealedWidth, revealedTabLeft, revealedTabWidth;
  let trailingTab;
  function overflow({ reveal = true } = {}) {
    if (drag.current || !tabStrip.getClientRects().length) return;
    // A visible picker takes space from the tabs. Include its gap when deciding whether we still need it.
    const picker = tabMenu.el;
    const reserved = picker.hidden ? 0 : picker.getBoundingClientRect().right - add.getBoundingClientRect().right;
    const over = tabStrip.scrollWidth > tabStrip.clientWidth + Math.round(reserved);
    picker.hidden = !over;
    if (!over) tabMenu.close();
    const active = tabStrip.querySelector('[aria-selected="true"]');
    if (active !== revealedTab || tabStrip.clientWidth !== revealedWidth
        || active?.offsetLeft !== revealedTabLeft || active?.offsetWidth !== revealedTabWidth) {
      revealedTab = active;
      revealedWidth = tabStrip.clientWidth;
      revealedTabLeft = active?.offsetLeft;
      revealedTabWidth = active?.offsetWidth;
      if (reveal) active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    updateTabScrollEdges();
  }

  function updateTabScrollEdges() {
    const { scrollLeft, scrollWidth, clientWidth } = tabStrip;
    const rightEdge = scrollLeft + clientWidth;
    tabRail.toggleAttribute('data-before', scrollLeft > 1);
    tabRail.toggleAttribute('data-after', scrollWidth - rightEdge > 1);
    let next = tabStrip.lastElementChild;
    while (next && next.offsetLeft >= rightEdge) next = next.previousElementSibling;
    if (next !== trailingTab) {
      trailingTab?.removeAttribute('data-trailing-tab');
      next?.setAttribute('data-trailing-tab', '');
      trailingTab = next;
    }
  }

  tabStrip.addEventListener('scroll', updateTabScrollEdges, { passive: true });
  scrollSideways(tabStrip);

  function updateCloseTab() {
    for (const tab of layout().tabs) {
      const close = tabElements.get(tab.id)?.close;
      if (close) {
        close.disabled = !canCloseTab(tab);
        close.title = actionTitle('close_tab');
      }
    }
  }

  function selectPosition(index) {
    const { tabs, selected } = layout();
    const tab = tabs[index];
    if (tab && tab.id !== selected) select(tab.id);
  }

  return {
    render, overflow, updateCloseTab, preview: tabPreview, tabLabel, iconsOf, drag,
    shift(offset) {
      const { tabs, selected } = layout();
      if (tabs.length) selectPosition((tabs.findIndex((tab) => tab.id === selected) + offset + tabs.length) % tabs.length);
    },
    clear() {
      drag.clear();
      tabStrip.replaceChildren();
      tabMenu.el.hidden = true;
      tabMenu.close();
      updateTabScrollEdges();
    },
  };
}

// Remove the entrance class when the animated tab or pane leaves the document mid-transition.
export function playOnce(el, cls, name) {
  if (reducedMotion()) return;
  el.classList.add(cls);
  const ended = (event) => {
    if (event.animationName !== name) return;
    el.classList.remove(cls);
    el.removeEventListener('animationend', ended);
    el.removeEventListener('animationcancel', ended);
  };
  el.addEventListener('animationend', ended);
  el.addEventListener('animationcancel', ended);
}
