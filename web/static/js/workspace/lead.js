// The start of the bar on the home page and in every tool: the way home, then the four tools. One component at one
// place, so nothing moves under the hand from page to page.
import { h, svg } from '../dom.js';
import { appMark, ICONS } from '../ui/controls.js';
import { t } from '../i18n.js';
import { TOOLS } from './place.js';

const LOOK = { terminal: ['terminal', 'terminal.label'], desktop: ['screen', 'terminal.desktop'], files: ['folder', 'files.label'], ai: ['ai', 'workspace.ai'] };
export const toolName = (tool) => t(LOOK[tool][1]);
export const toolIcon = (tool) => svg(ICONS[LOOK[tool][0]]);

export function workspaceLead({ home, select }) {
  const alert = h('span', { class: 'dot warn', 'aria-hidden': 'true', hidden: true });
  const buttons = new Map(TOOLS.map((tool) => [tool, h('button', { type: 'button', 'data-tool': tool, 'data-keyboard-focus': true,
    onclick: () => select(tool) }, toolIcon(tool), tool === 'ai' && alert)]));
  const brand = h('button', { class: 'shell-brand', type: 'button', 'data-keyboard-focus': true, onclick: home }, appMark('controller'), h('span', {}, 'Deskway'));
  const el = h('div', { class: 'workspace-lead' }, brand, h('div', { class: 'tool-switch', role: 'group' }, ...buttons.values()));
  return { el, update({ tool = null, waiting = false } = {}) {
    brand.setAttribute('aria-label', t('nav.myComputers'));
    for (const [name, button] of buttons) {
      const label = toolName(name);
      button.setAttribute('aria-label', name === 'ai' && waiting ? `${label}: ${t('terminal.groupStatus.waiting')}` : label);
      button.dataset.tip = label;
      if (tool) button.setAttribute('aria-pressed', String(name === tool));
      else button.removeAttribute('aria-pressed');
    }
    alert.hidden = !waiting;
  } };
}
