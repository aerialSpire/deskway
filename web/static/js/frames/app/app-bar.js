// The app's one bar, made once and kept for the whole visit: every page and the workspace stand below it, and none
// draws a bar of its own (docs/design.md, The frame).
//
// Start: home and the resource tools share a menu in portrait and have separate buttons in landscape.
// Middle, in landscape only: the terminals' tabs shrink and scroll without pushing the rest. End, in every layout alike: the
// notifications, language, the appearance and the settings, then the account menu, which always holds all of them as well as Scan to
// open and the layout switch, so nothing moves into it or out of it as space runs out: CSS width tiers keep the direct
// actions ahead of optional wording.
//
// In an installed window with the title bar overlay the bar is drawn in the title bar; page headings never go there.
import { h, svg } from '../../core/dom.js';
import { appMark, ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';
import { setAttr, setText } from '../../ui/dom-update.js';
import { dropdown } from '../../ui/menu.js';
import { terminalStatus, terminalStatusLabel, terminalTone } from '../../ui/terminal/terminal-groups.js';
import { terminalTitle, terminalNumber, terminalBadge } from '../../ui/terminal/shell/card.js';
import { captionLine } from '../../ui/window-title.js';
import { initialSidebarWidth } from '../workspace/saved.js';
import { toolMenu } from '../workspace/tool-menu.js';
import { TOOLS } from '../../models/place.js';
import { toolArtwork, toolIcon, toolName } from '../workspace/tools.js';
import { appearanceItems, barChoice, languageItems, accountMenu } from './account-menu.js';
import { ownComputer, ownDesktop } from './windows.js';
import { transferCenter } from '../../ui/transfer-center.js';
import { state } from './state.js';
import { browserAppearance } from '../../core/appearance.js';
import { appLayout, onLayout } from './layout.js';

let bar;

// The brand stays put in the regular frame and in a desktop's own window.
function serverStatus(parent) {
  const mark = parent.querySelector('.server-status');
  if (!state.me || !state.socketDown) { mark?.remove(); return; }
  const message = t('server.reconnecting');
  const badge = mark ?? parent.appendChild(h('span', { class: 'server-status dot warn', role: 'status' }));
  setAttr(badge, 'aria-label', message);
  setAttr(badge, 'data-tip', message);
}

// `actions`: { home(), select(tool), scan(), layout: { face(), flip }, settings() } — what the bar's controls do.
export function appBar(actions) {
  if (bar) return bar;
  const transfers = transferCenter();
  if (ownDesktop) {
    document.body.append(transfers.trigger);
    const title = h('span', { class: 'tip-text' });
    const el = h('header', { class: 'app-bar desktop-title' }, appMark(), title, captionLine());
    function relabel() {
      serverStatus(el);
      transfers.relabel(state.me?.user);
      const name = state.devices.find(d => d.id === ownComputer)?.name;
      const text = name ? t('windows.desktopTitle', { name }) : t('terminal.desktop');
      if (title.textContent !== text) title.textContent = document.title = text;
    }
    relabel();
    return bar = { el, transfers, relabel, update: relabel };
  }
  const brandName = 'Deskway';
  const word = h('span', { class: 'app-bar-word' }, brandName);
  const brand = h('button', { class: 'app-bar-brand', type: 'button', onclick: () => actions.home() },
    appMark(), word);
  let shown = { tool: null, attention: [], signedIn: false };
  function attentionMenu(anchor) {
    const button = h('button', { type: 'button', class: 'attention-count tool-badge', hidden: true });
    const menu = dropdown(Symbol(), button, item => shown.attention.map(row => {
      const host = state.devices.find(device => device.id === row.computer)?.name;
      const detail = [host, terminalNumber(row), terminalStatusLabel(row, t)].filter(Boolean).join(' · ');
      const label = h('span', { class: 'attention-entry' },
        h('bdi', {}, terminalTitle(row)), h('small', {}, detail));
      return item(label, () => actions.terminal(row), { key: row.id, leading: terminalBadge(terminalTone(terminalStatus(row))) });
    }), { keyboard: true, align: 'start', verticalAnchor: anchor, className: 'menu-scroll attention-menu' });
    return { el: menu.el, update() {
      const count = shown.attention.length;
      button.hidden = !count;
      if (count) {
        setText(button, count > 99 ? '99+' : String(count));
        setAttr(button, 'data-tone', terminalTone(terminalStatus(shown.attention[0])));
        setAttr(button, 'aria-label', t('terminal.attention') + ' · ' + count);
      }
      menu.refresh();
    } };
  }
  const buttons = new Map(TOOLS.map((tool) => [tool, h('button', { type: 'button', 'data-tool': tool,
    onclick: () => actions.select(tool) }, toolIcon(tool), toolArtwork(tool))]));
  const tools = h('div', { class: 'tool-switch', role: 'group' }, ...buttons.values());
  const wide = attentionMenu(tools);
  tools.append(wide.el);
  const capsule = toolMenu({ key: 'app-bar-tools', select: actions.select,
    home: { name: brandName, icon: appMark, open: actions.home, current: () => state.view === 'list' } });
  const compact = attentionMenu(capsule.el);
  const slot = h('div', { class: 'app-bar-slot' });
  const iconButton = (cls, icon, run) => h('button', { class: `btn icon compact ${cls}`, type: 'button', onclick: run },
    svg(icon));
  const notifications = iconButton('app-bar-notifications', ICONS.bellOff, actions.notifications);
  const settings = iconButton('app-bar-settings', ICONS.settings, () => actions.settings());
  const account = accountMenu({ ...actions, transfers: transfers.toggle });
  const appearance = browserAppearance();
  const language = barChoice('language', ICONS.globe, (item) => languageItems(item, actions));
  const theme = barChoice('theme', ICONS.appearance, (item) => appearanceItems(item, appearance));
  const end = h('div', { class: 'app-bar-end' }, transfers.trigger, notifications, language.el, theme.el, settings, account.el);
  const el = h('header', { class: 'app-bar' },
    h('div', { class: 'app-bar-start' }, brand, tools, h('div', { class: 'app-bar-capsule' }, capsule.el, compact.el)),
    slot, h('span', { class: 'app-bar-drag', 'aria-hidden': 'true' }),
    end, captionLine());
  let pageAccount;

  function placeTransfers() {
    const floating = el.hidden || appLayout.get() === 'portrait';
    const parent = floating ? document.body : end;
    if (transfers.trigger.parentElement !== parent) parent.prepend(transfers.trigger);
  }

  function label(button, text) {
    setAttr(button, 'aria-label', text);
    setAttr(button, 'data-tip', text);
  }

  // The words follow the language.
  function relabel() {
    serverStatus(el);
    wide.update();
    compact.update();
    capsule.update(shown, appLayout.get() === 'portrait');
    setAttr(brand, 'aria-label', t('nav.myComputers'));
    for (const [tool, button] of buttons) {
      label(button, toolName(tool));
    }
    const on = !!state.me?.notifications;
    if (notifications.getAttribute('aria-pressed') !== String(on)) {
      notifications.replaceChildren(svg(on ? ICONS.bell : ICONS.bellOff));
      setAttr(notifications, 'aria-pressed', on);
    }
    label(notifications, t(on ? 'notify.on' : 'notify.off'));
    label(settings, t('terminal.settings'));
    label(language.button, t('lang.label'));
    label(theme.button, t('appearance.label'));
    language.refresh();
    theme.refresh();
    account.relabel();
    placeTransfers();
    transfers.relabel(state.me?.user);
  }

  onLayout(relabel);
  bar = {
    el, slot, transfers,
    align(width, compact) {
      el.toggleAttribute('data-rail', compact);
      el.toggleAttribute('data-narrow', width > 0 && width < 264);
      if (width) el.style.setProperty('--tree-width', width + 'px');
      else el.style.removeProperty('--tree-width');
    },
    // What the bar shows: the tool in view (none on the pages outside the workspace), terminals needing attention, signed in.
    update(next = {}) {
      shown = { ...shown, ...next };
      if (!shown.tool && el.hidden) bar.hide(false);
      // The live tree owns alignment inside the workspace. Read its preference only on page entry.
      const user = shown.signedIn && !shown.tool ? state.me?.user : undefined;
      if (!shown.tool && user !== pageAccount) bar.align(user ? initialSidebarWidth(user) : 0, false);
      pageAccount = user;
      for (const [tool, button] of buttons) {
        if (shown.tool) setAttr(button, 'aria-pressed', String(tool === shown.tool));
        else button.removeAttribute('aria-pressed');
      }
      setAttr(tools, 'data-current', shown.tool ?? '');
      el.toggleAttribute('data-signed-in', shown.signedIn);
      relabel();
    },
    // The middle: what the business in view places there; none leaves it empty.
    place(...nodes) {
      if (nodes.length === slot.childNodes.length && nodes.every((node, i) => slot.childNodes[i] === node)) return;
      if (!nodes.length) bar.align(0, false);
      slot.replaceChildren(...nodes);
    },
    // Hidden while a leaf takes the whole screen (a terminal or a desktop in portrait).
    hide(hidden) {
      if (el.hidden === hidden) return;
      el.hidden = hidden;
      placeTransfers();
    },
    relabel,
  };
  return bar;
}

