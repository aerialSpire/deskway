// A phone's notifications as they are shown there now, and an answer sent through one that takes it.
import { h } from '../../core/dom.js';
import { agoText, t } from '../../core/i18n.js';
import { emptyState, listRow } from '../../ui/controls.js';
import { keyedViews, syncChildren } from '../../ui/dom-update.js';
import { textDialog } from '../device/text-dialog.js';

const EVERY = 10_000;

export function notificationsContent({ can, ask, act, reload }) {
  let shown = [], names;
  const list = h('div', { class: 'list' }), none = emptyState('');
  const el = h('div', { class: 'device-tool-content' }, h('div', { class: 'device-tool-scroll' }, list, none));
  const rows = keyedViews(() => ({}));

  const reply = ({ key, title }, app) => textDialog({ title: title || app, label: t('inspect.reply'), action: t('terminal.sendCompose'), required: true,
    run: async (text) => { if (await act({ op: 'notifications', action: 'reply', key, text }) !== undefined) await reload(); } });

  function row(entry) {
    const { title, text, time, replyable } = entry, app = names.get(entry.package) ?? entry.package;
    return listRow({ name: title || app, sub: [h('span', { class: 'line tip-text' }, text ?? ''), h('span', { class: 'line tip-text' }, `${app} · ${agoText(time / 1000, { seen: false })}`)],
      end: replyable ? h('button', { class: 'btn compact', type: 'button', onclick: () => reply(entry, app) }, t('inspect.reply')) : null });
  }

  function draw() {
    const views = rows(shown.map(({ key }) => key));
    syncChildren(list, shown.map((entry) => {
      const view = views.get(entry.key), says = JSON.stringify([entry, agoText(entry.time / 1000, { seen: false }), t('inspect.reply')]);
      if (view.says !== says) Object.assign(view, { says, el: row(entry) });
      return view.el;
    }));
    list.hidden = !shown.length;
    none.hidden = !list.hidden;
    none.lastElementChild.textContent = t('inspect.noNotifications');
  }

  return {
    el, every: EVERY,
    // A notification names its app by package; the phone's list of apps, asked for once, has its name.
    async fetch() {
      names ??= new Map((can('app_list') ? await ask({ op: 'app_list' }) : []).map(({ path, name }) => [path, name]));
      return ask({ op: 'notifications', action: 'list' });
    },
    draw(answer) {
      shown = [...answer.notifications].sort((a, b) => b.time - a.time);
      draw();
    },
    relabel: draw,
  };
}
