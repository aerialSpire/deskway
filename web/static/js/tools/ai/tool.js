import { contextActions } from '../../ui/hold-menu.js';
// The AI tool: programs to handle, what is at work, what AI clients did, and what they may do, on one computer or on all.
import { h, svg } from '../../core/dom.js';
import { currentLang, t } from '../../core/i18n.js';
import { emptyState, ICONS, listRow } from '../../ui/controls.js';
import { keyedViews } from '../../ui/dom-update.js';
import { iconOf, terminalAppIcon, terminalTitle } from '../../ui/terminal/shell/card.js';
import { signedOut } from '../../core/net.js';
import { setAi } from '../../core/ai-grants.js';
import { state } from '../../frames/app/state.js';
import { statusFor } from '../../ui/computer-status.js';
import { aiControls } from '../../pages/ai-control.js';
import { addAiClientRow } from '../../pages/ai-client.js';
import { aiSessions } from '../../pages/common.js';
import { gotIt } from '../../ui/page-dialogs.js';
import { atWork, programs, toHandle } from './attention.js';
import { aiRecord } from './record.js';
import { toolName } from '../../frames/workspace/tools.js';
import { setView } from '../../frames/workspace/view-frame.js';

const timeText = (at) => new Intl.DateTimeFormat(currentLang(), { hour: '2-digit', minute: '2-digit' }).format(at * 1000);

export function aiTool({ source, filter, area, go, openTerminal, openDesktop, terminalViews }) {
  const record = aiRecord({ devices: () => devices() });
  const now = h('div', { class: 'ai-now-list' }), permissions = h('section', { class: 'ai-permissions', 'data-section': 'permissions' });
  // Its sections are several things, each its own cards (view-frame.js).
  const el = setView('ai-page', now, record.el, permissions);
  area.append(el);
  let shown = null, visible = false, drawnNow;
  const here = (id) => (!shown || id === shown) && filter.shows(id);
  const devices = () => state.devices.filter(({ id }) => here(id));
  const rowsHere = () => source.rows.filter(({ computer }) => here(computer));
  const nameOf = (id) => state.devices.find((d) => d.id === id)?.name ?? '';
  const icons = keyedViews(() => terminalAppIcon());
  const button = (label, run, attrs) => h('button', { class: 'btn compact', type: 'button', onclick: run, ...attrs }, label);

  const section = (id, title, rows) => rows.length ? h('section', { 'data-section': id }, h('h3', { class: 'form-heading' }, title), h('div', { class: 'list' }, rows)) : null;

  async function stop(id) {
    try {
      await setAi(id, false, false);
      gotIt(t('ai.stopped', { name: nameOf(id) }), t('ai.stoppedText'));
    } catch (error) { if (!signedOut(error)) gotIt(t('devices.notChanged'), t('common.tryAgain')); }
  }

  function sessionItems(device, item) {
    return [item(t('ai.viewDesktop'), () => openDesktop(device)),
      item(t('ai.stop'), () => stop(device), { danger: true })];
  }

  function drawNow() {
    const rows = rowsHere(), waiting = toHandle(rows), working = atWork(rows).filter(({ program }) => program);
    const sessions = devices().filter(({ online }) => online).flatMap((d) => aiSessions(d).map((session) => ({ device: d.id, computer: d.name, ...session })));
    const key = JSON.stringify([currentLang(), [...waiting, ...working].map((row) => [row.id, terminalTitle(row), row.program, row.status, nameOf(row.computer), row.notice?.text]), sessions]);
    if (key === drawnNow) return;
    drawnNow = key;
    const views = icons([...waiting, ...working].map(({ id }) => id));
    const terminal = (row, sub) => {
      const icon = views.get(row.id), { program, tone } = iconOf(row);
      icon.update(program, tone);
      const open = () => openTerminal(row);
      const button = listRow({ icon: icon.el, name: terminalTitle(row),
        sub: [nameOf(row.computer), sub].filter(Boolean).join(' · '), onclick: open });
      return contextActions(button, item => [item(t('terminal.viewTerminals'), open), ...terminalViews(row, item)]);
    };
    const sections = [
      section('waiting', t('terminal.groupStatus.waiting'), waiting.map((row) => terminal(row, row.notice?.text))),
      section('running', t('ai.running'), [...working.map((row) => terminal(row, row.notice?.text)),
        ...sessions.map(({ device, computer, name, since }) => contextActions(listRow({ icon: svg(ICONS.screen), name: t('status.aiUsing', { name }),
          sub: [computer, since && t('ai.since', { time: timeText(since) })].filter(Boolean).join(' · '),
          end: h('div', { class: 'row-actions' }, button(t('ai.viewDesktop'), () => openDesktop(device)), button(t('ai.stop'), () => stop(device), { class: 'btn compact danger' })) }),
        item => sessionItems(device, item)))]),
    ].filter(Boolean);
    now.replaceChildren(...(sections.length ? sections : [emptyState(t('ai.quiet'))]));
  }

  const controls = aiControls(permissions);
  const title = h('h3', { class: 'form-heading' }, t('ai.permissions'));
  const add = h('div', { class: 'list' }, addAiClientRow('ai.addSub'));
  function drawPermissions() {
    controls(devices().map(d => ({ ...d, status: statusFor(source, d) })), title, add);
  }

  function refresh() {
    if (!visible) return;
    drawNow();
    drawPermissions();
    record.refresh();
  }

  return {
    show(computer) {
      if (shown !== computer) record.hide();
      shown = computer;
      visible = true;
      refresh();
      record.show();
    },
    hide() { visible = false; record.hide(); },
    refresh,
    relabel() {
      title.textContent = t('ai.permissions');
      add.replaceChildren(addAiClientRow('ai.addSub'));
    },
    portrait: () => ({ title: toolName('ai'), filter }),
    // In the sidebar its programs are the terminals' own items, listed by status (ui/terminal/shell/sidebar.js), and
    // under each computer the AI clients using it.
    slot: {
      terminals: true, foldOnPress: true, byStatus: true, shows: (row) => programs([row]).length > 0,
      items: (computer) => aiSessions(state.devices.find(({ id }) => id === computer.id))
        .map(({ name }, i) => ({ id: `client ${i}`, name: t('status.aiUsing', { name }), icon: ICONS.screen, press: () => openDesktop(computer.id),
          menu: item => sessionItems(computer.id, item) })),
    },
    destroy() { record.hide(); },
  };
}
