import { h, svg } from '../core/dom.js';
import { currentLang } from '../core/i18n.js';
import { keyedViews, setAttr, setText, syncChildren } from './dom-update.js';
import { computerModel, updateState } from './computer-status.js';

// The identity and signal are separate press targets. A heading uses the same columns
// as a sidebar button, with optional text beside its name and actions after its state.
export function computerRow({ onPress, level = 3, actions, tag } = {}) {
  const mark = h('span', { class: 'side-icon', 'aria-hidden': 'true' });
  const name = h('bdi', { class: 'side-name' });
  const press = onPress ? h('button', { class: 'computer-identity side-press', type: 'button',
    'data-keyboard-focus': true, onclick: onPress }, mark, name) : h('span', { class: 'computer-identity' }, mark, name);
  const end = h('small', { class: 'side-state' });
  const el = h(onPress ? 'div' : 'h' + level, { class: onPress ? 'computer-row side-row' : 'computer-row' }, press, end, actions);
  let icon;
  return { el, press, update(row) {
    const next = row.icon;
    if (icon !== next) {
      icon = next;
      mark.replaceChildren(typeof icon === 'string' ? svg(icon) : icon);
    }
    setText(name, row.name);
    if (tag) syncChildren(press, [mark, name, tag(row.device)]);
    const { state } = row;
    updateState(end, state);
    setAttr(el, 'data-warn', state?.warn ? '' : null);
    setAttr(el, 'data-off', state?.off ? '' : null);
  } };
}

// The heading stays mounted through renames and body updates. The owner
// supplies the fields that affect its own cards and the nodes to show.
export function computerRows(parent, render, { level, tag, className = '' } = {}) {
  const views = keyedViews(id => {
    const heading = computerRow({ level, tag });
    const el = h('section', { class: className, 'data-computer': id }, heading.el);
    return { heading, el };
  });
  return (rows, before, after) => {
    const shown = views(rows.map(({ computer }) => computer.id));
    syncChildren(parent, [before, ...rows.map(({ computer, content, fields, off }) => {
      const view = shown.get(computer.id);
      view.heading.update(computerModel(computer));
      setAttr(view.el, 'data-off', off ? '' : null);
      setAttr(view.el, 'aria-label', computer.name);
      const next = [currentLang(), ...fields];
      if (view.fields?.length !== next.length || next.some((value, i) => value !== view.fields[i])) {
        view.fields = next;
        syncChildren(view.el, [view.heading.el, ...render(computer, content)]);
      }
      return view.el;
    }), after]);
  };
}
