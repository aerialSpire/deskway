import { h, svg } from '../../core/dom.js';
import { store } from '../../core/env.js';
import { t } from '../../core/i18n.js';
import { ICONS, iconButton } from '../../ui/controls.js';
import { dropdown } from '../../ui/menu.js';
import { closeDialogs, formDialog } from '../../ui/page-dialogs.js';
import { shownError } from '../../ui/dialogs.js';
import { toast } from '../../ui/toast.js';
import { draggable } from '../../ui/floating.js';

const singleLine = text => typeof text === 'string' && text.trim() && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(text);
const program = view => view.options.program() ?? '';

// Count simple input without keeping keystrokes. Only read text actually echoed on screen.
// Shell marks also cover lines edited with history, completion or cursor movement.
export function trackCommands(view, term, commands) {
  const recent = new Map();
  let start, count = 0;
  function submitted(text) {
    const scope = program(view);
    if (singleLine(text) && !/^[*•]+$/.test(text)) recent.set(scope, text);
    else recent.delete(scope);
    start = undefined;
    count = 0;
  }
  view.commands = {
    submitted, recent: () => recent.get(program(view)),
    pending: () => !!(count || commands.input()),
  };
  term.onData(data => {
    if (view.options.blocked()) return;
    const buffer = term.buffer.active;
    const row = buffer.baseY + buffer.cursorY;
    if (data === '\r') {
      let line = commands.input();
      if (line == null && start?.row === row && start.scope === program(view)) {
        const echo = buffer.getLine(row)?.translateToString(false, start.x, buffer.cursorX);
        if (echo && [...echo].length === count) line = echo;
      }
      submitted(line);
    } else if (data === '\x03' || data === '\x15') {
      start = undefined;
      count = 0;
    } else if (data === '\x7f' && count > 0) {
      count--;
      if (!count) start = undefined;
    } else if (count >= 0 && !/[\x00-\x1f\x7f]/.test(data)) {
      start ??= { row, x: buffer.cursorX, scope: program(view) };
      count += [...data].length;
    } else if (data !== '\x1b[I' && data !== '\x1b[O') {
      // History or cursor movement makes the unmarked line uncertain until the next submission.
      count = -1;
    }
  });
}

function read(key) {
  try {
    const saved = JSON.parse(store.get(key));
    if (Array.isArray(saved)) return [...new Set(saved.filter(singleLine))];
  } catch { /* Ignore invalid local preferences. */ }
  return [];
}

export function commandBar(account, target, blocked) {
  const action = (name, icon, label) => h('button', {
    class: 'btn on-dark icon compact kb-action ' + name, type: 'button', title: label, 'aria-label': label,
  }, svg(icon));
  const send = action('command-send', ICONS.command, t('terminal.cmd'));
  const manage = action('command-manage', ICONS.editCommand, t('terminal.manageCmd'));

  function list(button, editing) {
    let view, scope, key, last;
    const current = () => !blocked() && target() === view && program(view) === scope;

    function run(text) {
      if (!current()) return;
      const osk = view.options.osk();
      if (view.commands.pending() || osk.preview.textContent || osk.compose.drafts.has(osk.compose.context)) {
        toast(t('terminal.cmdPending'));
        return;
      }
      view.paste(text, true);
    }

    const menu = dropdown(Symbol('commands'), button, item => {
      const saved = read(key);
      if (!editing) {
        if (!saved.length) return [item(t('terminal.addCmd'), () => edit())];
        return saved.map(text => item(text, () => run(text)));
      }

      const candidate = last && !saved.includes(last) ? last : '';
      const add = item(candidate || t('terminal.addCmd'), () => edit(candidate), {
        key: null, side: slot => {
          const plus = iconButton(ICONS.plus, { class: 'plain', size: 'control', 'aria-label': t('terminal.addCmd'),
            onclick: () => candidate ? save(candidate) : edit() });
          slot.replaceChildren(plus);
        },
      });
      add.classList.add('command-add');
      const rows = saved.map(text => {
        const row = item(text, () => edit(text, text), {
          side: slot => slot.replaceChildren(svg(ICONS.rename)),
        });
        row.classList.toggle('command-current', text === last);
        if (saved.length > 1) row.prepend(gripFor(row, text, saved));
        return row;
      });
      const selected = rows[saved.indexOf(last)];
      queueMicrotask(() => (selected ?? add).scrollIntoView({ block: 'nearest' }));
      return [add, ...rows];
    }, { className: 'command-menu', preferAbove: () => true });

    button.addEventListener('click', () => {
      view = target();
      scope = program(view);
      key = 'deskway.commands.' + JSON.stringify([account, scope]);
      last = view.commands.recent();
    }, true);

    function write(values) {
      const data = JSON.stringify(values);
      store.set(key, data);
      if (store.get(key) === data) return true;
      toast(t('err.notSaved'));
      return false;
    }

    function save(value, original) {
      const saved = read(key);
      if (value !== original && saved.includes(value)) return false;
      if (original && !saved.includes(original)) return false;
      const next = original ? saved.map(text => text === original ? value : text) : [value, ...saved];
      if (!write(next.filter(Boolean))) return false;
      last = value;
      menu.refresh();
      return true;
    }

    function edit(value = '', original) {
      menu.close();
      const field = h('input', { class: 'input', required: true, value, autocomplete: 'off', autocapitalize: 'off',
        spellcheck: 'false', 'aria-label': t('terminal.cmd') });
      const overlay = formDialog(t(original ? 'terminal.editCmd' : 'terminal.addCmd'), null, [field], t('common.save'), async () => {
        if (!singleLine(field.value) || !save(field.value, original)) throw shownError('err.notSaved');
        return () => { if (current()) menu.open(); };
      });
      if (original) overlay.querySelector('.dialog-actions').prepend(h('button', { class: 'btn danger compact', type: 'button',
        onclick: () => {
          if (!save('', original)) return;
          closeDialogs();
          if (current()) menu.open();
        } }, t('common.remove')));
    }

    function gripFor(row, text, saved) {
      const grip = h('span', { class: 'command-grip' }, svg(ICONS.grip));
      const from = saved.indexOf(text);
      let rows, y, to;
      draggable(grip, {
        axis: 'y', slop: 4,
        start(event) {
          rows = [...row.parentElement.querySelectorAll('.menu-choice:not(.command-add)')];
          y = event.clientY;
          to = from;
        },
        move(dx, dy) {
          row.classList.add('command-dragging');
          const next = rows.findIndex(el => y + dy < el.getBoundingClientRect().bottom);
          to = next < 0 ? rows.length - 1 : next;
          rows.forEach((el, i) => el.classList.toggle('command-drop', i === to && i !== from));
        },
        end(moved, cancelled) {
          row.classList.remove('command-dragging');
          rows[to].classList.remove('command-drop');
          if (!moved || cancelled || to === from || !current()) return;
          const next = read(key);
          if (!next.includes(text)) return;
          next.splice(next.indexOf(text), 1);
          next.splice(to, 0, text);
          if (write(next)) menu.refresh();
        },
      });
      return grip;
    }
    return menu.el;
  }
  return [list(send, false), list(manage, true)];
}
