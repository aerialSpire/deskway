import { h, svg } from '../../core/dom.js';
import { computerIcon } from '../controls.js';
import { rowState } from '../computer-status.js';

export const computerTag = () => h('span', { class: 'tag terminal-shell-tag pane-computer' });
export const computerHint = computer => computer ? [computer.name, rowState(computer).text].join(' · ') : '';
export function labelComputerTag(tag, computer) {
  const name = computer?.name ?? '';
  const title = computerHint(computer);
  if (tag.title === title) return;
  tag.title = title;
  tag.replaceChildren(svg(computerIcon(computer)), h('bdi', {}, name));
}
