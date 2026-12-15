// Portrait combines home and the tools. Narrow landscape keeps the separate home button.
import { h, svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';
import { setAttr, setText } from '../../ui/dom-update.js';
import { dropdown } from '../../ui/menu.js';
import { TOOLS } from '../../models/place.js';
import { toolArtwork, toolName } from './tools.js';

// `key` names the menu across redraws (ui/menu.js): the home page draws its bar again as its computers change, and an
// open menu must stay open on the new bar.
export function toolMenu({ key, home, select }) {
  const glyph = h('span', { class: 'tool-menu-icon' }), dot = h('span', { class: 'dot warn', 'aria-hidden': 'true', hidden: true });
  const name = h('span', { class: 'tool-menu-name' });
  const button = h('button', { class: 'btn compact picker tool-menu', type: 'button', 'data-keyboard-focus': true },
    glyph, dot, name, svg(ICONS.chevron));
  let current, waiting, portrait;
  const menu = dropdown(key, button, (item) => [
    portrait && item(t('nav.devices'), home.open, { leading: home.icon(), checked: !current && home.current() }),
    ...TOOLS.map((tool) => item(toolName(tool), () => select(tool), {
      leading: toolArtwork(tool), checked: tool === current,
      hint: tool === 'terminal' && waiting ? h('span', { class: 'dot warn', 'aria-label': t('terminal.groupStatus.waiting') }) : null,
    })),
  ], { className: 'menu-scroll tool-menu-list', align: 'start', keyboard: true });
  return { el: menu.el, update({ tool, waiting: alert }, merged) {
    if (tool !== current || portrait !== merged) {
      glyph.replaceChildren(tool ? toolArtwork(tool) : merged ? home.icon() : svg(ICONS.tools));
    }
    portrait = merged;
    current = tool;
    waiting = alert;
    dot.hidden = !alert;
    const title = tool ? toolName(tool) : home.name;
    setText(name, title);
    setAttr(button, 'aria-label', portrait || tool ? `${title} · ${t('workspace.tools')}` : t('workspace.tools'));
    menu.refresh();
  } };
}
