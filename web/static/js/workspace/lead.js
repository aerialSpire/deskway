// The start of the bar on the home page and in every tool: the way home, then the four tools. One component at one
// place, so nothing moves under the hand from page to page. A portrait bar has no room for the four: they stand behind
// one capsule there (tool-menu.js), and the bar keeps its other buttons.
import { h } from '../dom.js';
import { appMark } from '../ui/controls.js';
import { t } from '../i18n.js';
import { TOOLS } from './place.js';
import { toolMenu } from './tool-menu.js';
import { toolIcon, toolName } from './tools.js';

export function workspaceLead({ home, select, settings, layout }) {
  const alert = h('span', { class: 'dot warn', 'aria-hidden': 'true', hidden: true });
  const buttons = new Map(TOOLS.map((tool) => [tool, h('button', { type: 'button', 'data-tool': tool,
    onclick: () => select(tool) }, toolIcon(tool), tool === 'ai' && alert)]));
  const brand = h('button', { class: 'shell-brand', type: 'button', onclick: home }, appMark('controller'), h('span', {}, 'Deskway'));
  const menu = toolMenu({ key: 'lead-tools', select, settings, layout });
  const el = h('div', { class: 'workspace-lead' }, brand, h('div', { class: 'tool-switch', role: 'group' }, ...buttons.values()),
    h('div', { class: 'lead-tools' }, menu.el));
  return { el, update({ tool = null, waiting = false } = {}) {
    menu.update({ tool, waiting });
    brand.setAttribute('aria-label', t('nav.myComputers'));
    for (const [name, button] of buttons) {
      const label = toolName(name);
      button.setAttribute('aria-label', name === 'ai' && waiting ? `${label}: ${t('terminal.groupStatus.waiting')}` : label);
      button.setAttribute('data-tip', label);
      if (tool) button.setAttribute('aria-pressed', String(name === tool));
      else button.removeAttribute('aria-pressed');
    }
    alert.hidden = !waiting;
  } };
}
