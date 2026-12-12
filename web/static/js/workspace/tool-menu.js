// The four tools behind one button, where the bar has no room for the capsule: portrait. On the home page no tool is
// shown yet: the button shows the four as one mark. Below them, what every page reaches from here: the switch to the
// other layout inside the workspace (`layout`: { face(), flip }), and the settings. They stay in the menu, out of the
// bar, so a thumb near the edge does not press them by chance.
import { h, svg } from '../dom.js';
import { ICONS } from '../ui/controls.js';
import { t } from '../i18n.js';
import { setAttr } from '../ui/dom-update.js';
import { dropdown } from '../ui/menu.js';
import { TOOLS } from './place.js';
import { toolIcon, toolName } from './tools.js';

// `key` names the menu across redraws (ui/menu.js): the home page draws its bar again as its computers change, and an
// open menu must stay open on the new bar.
export function toolMenu({ key, select, settings, layout }) {
  const glyph = h('span', { class: 'tool-menu-icon' }), dot = h('span', { class: 'dot warn', 'aria-hidden': 'true', hidden: true });
  const button = h('button', { class: 'btn compact capsule tool-menu', type: 'button', 'data-keyboard-focus': true },
    glyph, dot, svg(ICONS.chevron));
  let current, waiting = false;
  const menu = dropdown(key, button, (item, _submenu, separator) => [
    ...TOOLS.map((tool) => item(toolName(tool), () => select(tool), {
      leading: toolIcon(tool), checked: tool === current,
      hint: tool === 'ai' && waiting ? h('span', { class: 'dot warn', 'aria-label': t('terminal.groupStatus.waiting') }) : null,
    })),
    separator(), ...pageItems(item, { settings, layout }),
  ], { floating: 'top-layer', className: 'menu-scroll tool-menu-list', keyboard: true });
  return { el: menu.el, update({ tool, waiting: alert }) {
    if (tool !== current || !glyph.firstChild) glyph.replaceChildren(tool ? toolIcon(tool) : svg(ICONS.tools));
    current = tool;
    waiting = alert;
    dot.hidden = !alert;
    setAttr(button, 'aria-label', tool ? `${t('workspace.tools')}: ${toolName(tool)}` : t('workspace.tools'));
    menu.refresh();
  } };
}

// The layout switch and the settings, the same two items in every menu that offers them.
export function pageItems(item, { settings, layout }) {
  const face = layout?.face();
  return [
    face && item(face.label, layout.flip, { leading: svg(face.icon) }),
    item(t('terminal.settings'), settings, { leading: svg(ICONS.settings) }),
  ];
}
