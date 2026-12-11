import { h } from '../dom.js';
import { t } from '../i18n.js';
import { notice } from './controls.js';

export function versionNote(text, { action, label, warning = false } = {}) {
  return notice([
    h('span', { class: 'dot ' + (warning ? 'warn' : 'accent'), 'aria-hidden': 'true' }),
    h('span', { class: 'text' }, text),
    action ? h('button', { type: 'button', class: 'btn compact', onclick: action }, label) : null,
  ], { class: 'notice version-note' });
}

export const computerUpdateText = (name) => t('update.computer', { name });
export const computerUpdateNote = (name) => versionNote(computerUpdateText(name), { warning: true });
