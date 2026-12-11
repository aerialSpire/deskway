// The four tools behind one button, where the bar has no room for the capsule: portrait.
import { h, svg } from '../dom.js';
import { ICONS } from '../ui/controls.js';
import { t } from '../i18n.js';
import { setAttr } from '../ui/dom-update.js';
import { dropdown } from '../ui/menu.js';
import { TOOLS } from './place.js';
import { toolIcon, toolName } from './lead.js';

export function toolMenu({ select }) {
  const glyph = h('span', { class: 'tool-menu-icon' }), dot = h('span', { class: 'dot warn', 'aria-hidden': 'true', hidden: true });
  const button = h('button', { class: 'btn text compact capsule tool-menu', type: 'button', 'data-keyboard-focus': true },
    glyph, dot, svg(ICONS.chevron));
  let current, waiting = false;
  const menu = dropdown(Symbol(), button, (item) => TOOLS.map((tool) => item(toolName(tool), () => select(tool), {
    leading: toolIcon(tool), checked: tool === current,
    hint: tool === 'ai' && waiting ? h('span', { class: 'dot warn', 'aria-label': t('terminal.groupStatus.waiting') }) : null,
  })), { floating: 'top-layer', className: 'menu-scroll terminal-portrait-menu tool-menu-list', keyboard: true });
  return { el: menu.el, update({ tool, waiting: alert }) {
    if (tool !== current) glyph.replaceChildren(toolIcon(tool));
    current = tool;
    waiting = alert;
    dot.hidden = !alert;
    setAttr(button, 'aria-label', `${t('workspace.tools')}: ${toolName(tool)}`);
    menu.refresh();
  } };
}
