// The bar of a tool in portrait, other than the terminals': the way back, what is shown and where, the link of the computer
// shown (the workspace's one connection button, placed in `slot`), the four tools, and ⋯ with what the tool keeps out of
// sight. A computer shown is named with its system's mark.
import { h, svg } from '../dom.js';
import { computerIcon, ICONS } from '../ui/controls.js';
import { t } from '../i18n.js';
import { setText } from '../ui/dom-update.js';
import { dropdown } from '../ui/menu.js';
import { barBack, pageBar } from '../ui/page-bar.js';
import { button } from '../ui/terminal/portrait/controls.js';
import { toolMenu } from './tool-menu.js';

export function portraitBar({ back, select, settings, layout }) {
  const os = h('span', { class: 'workspace-portrait-os', 'aria-hidden': 'true' }), slot = h('span', { class: 'connection-slot' });
  const name = h('bdi', { class: 'tip-text' }), detail = h('span', { class: 'tip-text' });
  const tools = toolMenu({ key: 'portrait-tools', select, settings, layout });
  let items = () => [], shownOs;
  const more = dropdown('portrait-tool-more', button(ICONS.more, t('tb.more')), (item, submenu) => items(item, submenu),
    { floating: 'top-layer', className: 'menu-scroll workspace-portrait-menu', keyboard: true });
  const el = pageBar({ class: 'workspace-portrait-bar', leading: barBack(back),
    title: h('h1', { class: 'page-bar-title workspace-portrait-title' }, os, h('span', {}, name, h('small', {}, detail))),
    trailing: [slot, tools.el, more.el] });
  return { el, tools, slot, update({ title, sub, menu, computer, named }) {
    setText(name, title);
    setText(detail, sub ?? '');
    const system = named && computer ? computer.os ?? '' : null;
    if (system !== shownOs) {
      shownOs = system;
      os.replaceChildren(...system === null ? [] : [svg(computerIcon(computer))]);
    }
    os.hidden = system === null;
    items = menu ?? (() => []);
    more.el.hidden = !menu;
    more.refresh();
  } };
}
