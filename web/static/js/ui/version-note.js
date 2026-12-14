import { h } from '../core/dom.js';
import { notice } from './controls.js';

export function versionNote(text, { action, label, warning = false } = {}) {
  return notice([
    h('span', { class: 'dot ' + (warning ? 'warn' : 'accent'), 'aria-hidden': 'true' }),
    h('span', { class: 'text' }, text),
    action ? h('button', { type: 'button', class: 'btn primary compact', onclick: action }, label) : null,
  ], { class: 'notice version-note' });
}

