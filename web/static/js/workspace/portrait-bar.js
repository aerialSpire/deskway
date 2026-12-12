// The bar of a tool in portrait, other than the terminals': the way back, what is shown and where, the four tools, and ⋯
// with what the tool keeps out of sight. A computer shown is named with its system's mark, and how it is reached is its
// link's mark beside the tool's name (views/computer-status.js), one size in every state.
import { h, svg } from '../dom.js';
import { computerIcon, ICONS } from '../ui/controls.js';
import { t } from '../i18n.js';
import { setText } from '../ui/dom-update.js';
import { dropdown } from '../ui/menu.js';
import { barBack, pageBar } from '../ui/page-bar.js';
import { button } from '../ui/terminal/portrait/controls.js';
import { linkMark } from '../views/computer-status.js';
import { toolMenu } from './tool-menu.js';

export function portraitBar({ back, select }) {
  const os = h('span', { class: 'workspace-portrait-os', 'aria-hidden': 'true' }), mark = linkMark();
  const name = h('bdi', { class: 'tip-text' }), detail = h('span', { class: 'tip-text' });
  const tools = toolMenu({ select });
  let items = () => [], shownOs;
  const more = dropdown('portrait-tool-more', button(ICONS.more, t('tb.more')), (item, submenu) => items(item, submenu),
    { floating: 'top-layer', className: 'menu-scroll workspace-portrait-menu', keyboard: true });
  const el = pageBar({ class: 'workspace-portrait-bar', leading: barBack(back),
    title: h('h1', { class: 'page-bar-title workspace-portrait-title' }, os, h('span', {}, name, h('small', {}, detail, mark.el))),
    trailing: [tools.el, more.el] });
  return { el, tools, update({ title, sub, menu, computer, named }) {
    setText(name, title);
    setText(detail, sub ?? '');
    const system = named && computer ? computer.os ?? '' : null;
    if (system !== shownOs) {
      shownOs = system;
      os.replaceChildren(...system === null ? [] : [svg(computerIcon(computer))]);
    }
    os.hidden = system === null;
    mark.el.hidden = !computer;
    if (computer) mark.update(computer.status, computer);
    items = menu ?? (() => []);
    more.el.hidden = !menu;
    more.refresh();
  } };
}
