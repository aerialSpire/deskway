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

// Full-screen programs can repaint the prompt before Enter. Keep only a bare slash
// command in memory while typing. Other input must be visible or marked by the shell.
const slashCommand = text => /^\/[\w-]*$/.test(text);

export function trackCommands(view, term, commands) {
  const recent = new Map();
  let scope = program(view), start, count = 0, slash = '';
  function reset() {
    scope = program(view);
    start = undefined;
    count = 0;
    slash = '';
  }
  function sync() {
    if (scope !== program(view)) reset();
  }
  function submitted(text) {
    reset();
    if (singleLine(text) && !/^[*•]+$/.test(text)) recent.set(scope, text);
    else recent.delete(scope);
  }
  view.commands = {
    submitted,
    recent() {
      sync();
      return slash || recent.get(scope);
    },
    pending() {
      sync();
      return !!(count || commands.input());
    },
  };
  term.onData(data => {
    if (view.options.blocked()) return;
    sync();
    const buffer = term.buffer.active;
    const row = buffer.baseY + buffer.cursorY;
    if (data === '\r' || data === '\n') {
      let line = slash || commands.input();
      if (line == null && start?.row === row) {
        const echo = buffer.getLine(row)?.translateToString(false, start.x, buffer.cursorX);
        if (echo && [...echo].length === count) line = echo;
      }
      submitted(line);
      return;
    }
    if (data === '\x03' || data === '\x15') return reset();
    if (data === '\x7f' || data === '\b') {
      if (count > 0) count--;
      if (!count) reset();
      else slash = slash.slice(0, -1);
      return;
    }
    // onData also receives terminal replies (cursor position, colours, focus).
    // They are neither typing nor edits. Navigation invalidates only a line already in progress.
    if (data.startsWith('\x1b[200~') && data.endsWith('\x1b[201~')) data = data.slice(6, -6);
    if (/[\x00-\x1f\x7f]/.test(data)) {
      if (count && (data === '\t' || /^\x1b(?:O|\[)[\d;]*[A-DFH~]$/.test(data))) {
        start = undefined;
        slash = '';
      }
      return;
    }
    if (!count) start = { row, x: buffer.cursorX };
    if (!count || slash) slash = slashCommand(slash + data) ? slash + data : '';
    count += [...data].length;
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
      if (view.commands.pending() || !osk.preview.hidden || (osk.compose.opened && osk.compose.input.value)) {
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
    }, { className: 'command-menu compose-surface', preferAbove: () => true });
    menu.el.querySelector('.command-menu').dataset.surface = 'dark';

    button.addEventListener('click', () => {
      view = target();
      scope = program(view);
      key = 'deskway.commands.' + JSON.stringify([account, scope]);
      const { compose } = view.options.osk();
      last = compose.opened && singleLine(compose.input.value) ? compose.input.value : view.commands.recent();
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
      view.options.osk().toggle(false);
      const field = h('input', { class: 'input on-dark', required: true, value, autocomplete: 'off', autocapitalize: 'off',
        spellcheck: 'false', 'aria-label': t('terminal.cmd') });
      const overlay = formDialog(t(original ? 'terminal.editCmd' : 'terminal.addCmd'), null, [field], t('common.save'), async () => {
        if (!singleLine(field.value) || !save(field.value, original)) throw shownError('err.notSaved');
        return () => { if (current()) menu.open(); };
      });
      const form = overlay.querySelector('form');
      form.dataset.surface = 'dark';
      form.classList.add('compose-surface', 'command-editor');
      if (original) form.querySelector('.dialog-actions').prepend(h('button', { class: 'btn danger compact', type: 'button',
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
