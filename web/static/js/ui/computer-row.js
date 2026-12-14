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

// Keep the fold on the mounted row, separate from navigation and saved group preferences.
let nextFold = 0;
export function computerFold(heading, press) {
  const members = h('div', { class: 'computer-members' });
  const body = h('div', { class: 'fold-body computer-body', id: 'computer-body-' + ++nextFold }, members);
  const closed = new Set();
  // The sidebar already has a primary button. A portrait heading needs its own full-row target.
  const button = press ?? h('button', { type: 'button', class: 'computer-fold', 'data-keyboard-focus': true, onclick: toggle });
  if (!press) heading.prepend(button);
  let key, enabled;
  function toggle() { setClosed(!closed.has(key)); }
  function setClosed(value) {
    if (!enabled) return;
    if (value) closed.add(key);
    else closed.delete(key);
    draw();
  }
  function draw() {
    const folded = enabled && closed.has(key);
    setAttr(button, 'aria-expanded', enabled ? !folded : null);
    setAttr(body, 'inert', folded ? '' : null);
  }
  return { body, members, toggle, setClosed, get enabled() { return enabled; }, get closed() { return closed.has(key); }, update(name, canFold, slot) {
    key = slot;
    enabled = canFold;
    setAttr(button, 'aria-controls', enabled ? body.id : null);
    if (!press) {
      button.hidden = !enabled;
      setAttr(button, 'aria-label', name);
    }
    draw();
  } };
}

// The heading stays mounted through renames and body updates. The owner
// supplies the fields that affect its own cards and the nodes to show.
export function computerRows(parent, render, { level, tag, className = '' } = {}) {
  const views = keyedViews(id => {
    const heading = computerRow({ level, tag });
    const fold = computerFold(heading.el);
    const el = h('section', { class: className, 'data-computer': id }, heading.el, fold.body);
    return { heading, el, fold };
  });
  return (rows, before, after) => {
    const portrait = !!parent.closest('[data-layout="portrait"]');
    const shown = views(rows.map(({ computer }) => computer.id));
    syncChildren(parent, [before, ...rows.map(({ computer, content, fields, off }) => {
      const view = shown.get(computer.id);
      view.heading.update(computerModel(computer));
      setAttr(view.el, 'data-off', off ? '' : null);
      setAttr(view.el, 'aria-label', computer.name);
      const next = [currentLang(), ...fields];
      if (view.fields?.length !== next.length || next.some((value, i) => value !== view.fields[i])) {
        view.fields = next;
        syncChildren(view.fold.members, render(computer, content));
      }
      view.fold.update(computer.name, portrait && !!view.fold.members.childElementCount);
      return view.el;
    }), after]);
  };
}
