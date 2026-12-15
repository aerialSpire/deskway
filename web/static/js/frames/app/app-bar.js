// The app's one bar, made once and kept for the whole visit: every page and the workspace stand below it, and none
// draws a bar of its own (docs/design.md, The frame).
//
// Start: home and the resource tools share a menu in portrait and have separate buttons in landscape.
// Middle, in landscape only: the terminals' tabs shrink and scroll without pushing the rest. End, in every layout alike: the
// language, the appearance and the settings, then the account menu, which always holds all of them as well as Scan to
// open and the layout switch, so nothing moves into it or out of it as space runs out: CSS width tiers keep the direct
// actions ahead of optional wording.
//
// In an installed window with the title bar overlay the bar is drawn in the title bar; page headings never go there.
import { h, svg } from '../../core/dom.js';
import { appMark, ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';
import { setAttr } from '../../ui/dom-update.js';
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
  if (ownDesktop) {
    const title = h('span', { class: 'tip-text' });
    const el = h('header', { class: 'app-bar desktop-title' }, appMark(), title, captionLine());
    function relabel() {
      serverStatus(el);
      const name = state.devices.find(d => d.id === ownComputer)?.name;
      const text = name ? t('windows.desktopTitle', { name }) : t('terminal.desktop');
      if (title.textContent !== text) title.textContent = document.title = text;
    }
    relabel();
    return bar = { el, relabel, update: relabel };
  }
  const brandName = 'Deskway';
  const word = h('span', { class: 'app-bar-word' }, brandName);
  const brand = h('button', { class: 'app-bar-brand', type: 'button', onclick: () => actions.home() },
    appMark(), word);
  const alert = h('span', { class: 'dot warn', 'aria-hidden': 'true', hidden: true });
  const buttons = new Map(TOOLS.map((tool) => [tool, h('button', { type: 'button', 'data-tool': tool,
    onclick: () => actions.select(tool) }, toolIcon(tool), toolArtwork(tool), tool === 'terminal' && alert)]));
  const tools = h('div', { class: 'tool-switch', role: 'group' }, ...buttons.values());
  const capsule = toolMenu({ key: 'app-bar-tools', select: actions.select,
    home: { name: brandName, icon: appMark, open: actions.home, current: () => state.view === 'list' } });
  const slot = h('div', { class: 'app-bar-slot' });
  const iconButton = (cls, icon, run) => h('button', { class: `btn icon compact ${cls}`, type: 'button', onclick: run },
    svg(icon));
  const settings = iconButton('app-bar-settings', ICONS.settings, () => actions.settings());
  const transfers = transferCenter();
  const account = accountMenu({ ...actions, transfers: transfers.toggle });
  const appearance = browserAppearance();
  const language = barChoice('language', ICONS.globe, (item) => languageItems(item, actions));
  const theme = barChoice('theme', ICONS.appearance, (item) => appearanceItems(item, appearance));
  const end = h('div', { class: 'app-bar-end' }, transfers.trigger, language.el, theme.el, settings, account.el);
  const el = h('header', { class: 'app-bar' },
    h('div', { class: 'app-bar-start' }, brand, tools, h('div', { class: 'app-bar-capsule' }, capsule.el)),
    slot, h('span', { class: 'app-bar-drag', 'aria-hidden': 'true' }),
    end, captionLine());
  let pageAccount;
  let shown = { tool: null, waiting: false, signedIn: false };

  function label(button, text) {
    setAttr(button, 'aria-label', text);
    setAttr(button, 'data-tip', text);
  }

  // The words follow the language.
  function relabel() {
    serverStatus(el);
    capsule.update(shown, appLayout.get() === 'portrait');
    setAttr(brand, 'aria-label', t('nav.myComputers'));
    for (const [tool, button] of buttons) {
      label(button, tool === 'terminal' && shown.waiting ? `${toolName(tool)}: ${t('terminal.groupStatus.waiting')}` : toolName(tool));
    }
    label(settings, t('terminal.settings'));
    label(language.button, t('lang.label'));
    label(theme.button, t('appearance.label'));
    language.refresh();
    theme.refresh();
    account.relabel();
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
    // What the bar shows: the tool in view (none on the pages outside the workspace), whether AI waits, signed in.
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
      alert.hidden = !shown.waiting;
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
      if (hidden) document.body.append(transfers.trigger);
      else end.prepend(transfers.trigger);
    },
    relabel,
  };
  return bar;
}

