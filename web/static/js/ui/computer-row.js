import { h, svg } from '../core/dom.js';
import { currentLang } from '../core/i18n.js';
import { computerIcon } from './controls.js';
import { keyedViews, setAttr, setText, syncChildren } from './dom-update.js';
import { rowState, updateState } from './computer-status.js';

// The identity and signal are separate press targets. A heading uses the same columns
// as a sidebar button, with optional text beside its name and actions after its state.
export function computerRow({ onPress, level = 3, actions, tag } = {}) {
  const mark = h('span', { class: 'side-icon', 'aria-hidden': 'true' });
  const name = h('bdi', { class: 'side-name' });
  const press = onPress ? h('button', { class: 'computer-identity side-press', type: 'button',
    'data-keyboard-focus': true, onclick: onPress }, mark, name) : h('span', { class: 'computer-identity' }, mark, name, tag);
  const end = h('small', { class: 'side-state' });
  const el = h(onPress ? 'div' : 'h' + level, { class: onPress ? 'computer-row side-row' : 'computer-row' }, press, end, actions);
  let icon;
  return { el, press, update(row) {
    const next = row.icon ?? computerIcon(row);
    if (icon !== next) {
      icon = next;
      mark.replaceChildren(typeof icon === 'string' ? svg(icon) : icon);
    }
    setText(name, row.name);
    const state = row.status ? row.status.reason === 'locked' ? null : rowState(row) : row.state;
    updateState(end, state);
    setAttr(el, 'data-warn', state?.warn ? '' : null);
    setAttr(el, 'data-off', state?.off ? '' : null);
  } };
}

export function computerRows(parent, render, { level, tag } = {}) {
  const views = keyedViews(() => ({}));
  return (rows, before, after) => {
    const shown = views(rows.map(({ computer }) => computer.id));
    syncChildren(parent, [before, ...rows.map(({ computer, content }) => {
      const view = shown.get(computer.id);
      const key = JSON.stringify([currentLang(), computer.name, computer.os, content]);
      if (key !== view.key) {
        view.key = key;
        view.heading = computerRow({ level, tag: tag?.(computer) });
        view.el = render(computer, content, view.heading.el);
      }
      view.heading.update(computer);
      return view.el;
    }), after]);
  };
}
