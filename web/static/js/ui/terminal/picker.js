import { h, svg } from '../../core/dom.js';
import { computerIcon, ICONS } from '../controls.js';
import { t } from '../../core/i18n.js';
import { iconOf, terminalAppIcon, terminalNumber, terminalTitle } from './shell/card.js';
import { terminalStatus } from './terminal-groups.js';
import { dropdown } from '../menu.js';
import { computerState, latency, statusMark } from '../computer-status.js';

export const computerTag = () => h('span', { class: 'tag terminal-shell-tag pane-computer' });
export function labelComputerTag(tag, computer) {
  const name = computer?.name ?? '';
  if (tag.title === name) return;
  tag.title = name;
  tag.replaceChildren(svg(computerIcon(computer)), h('bdi', {}, name));
}

// The choice of all computers or one, the same entries in every menu that offers it: each computer with its mark and
// how it is reached.
export const allComputersItem = (item, checked, run) => item(t('terminal.allComputers'), run, { leading: svg(computerIcon()), checked });
export function computerItem(item, computer, checked, run) {
  return item(computer.name, run, { leading: svg(computerIcon(computer)), checked,
    hint: statusMark(computer.status, computer) ?? latency(computer.status, computer.id)
      ?? h('small', { class: 'menu-hint' }, computerState(computer.status, computer)) });
}
