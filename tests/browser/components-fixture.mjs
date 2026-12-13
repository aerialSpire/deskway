import { browserAppearance } from '/js/core/appearance.js';
import { h, svg } from '/js/core/dom.js';
import { setLanguage, t } from '/js/core/i18n.js';
import { installAppFeel } from '/js/ui/app-feel.js';
import { ComposeBox } from '/js/ui/compose-box.js';
import { ICONS, copyableCode, emptyState, iconButton, listRow, notice, settingRow } from '/js/ui/controls.js';
import { busy, failedCard, pendingPicture, waitingCard } from '/js/ui/waiting.js';
import { rowState } from '/js/ui/computer-status.js';
import { toast } from '/js/ui/toast.js';
import { createDialogs } from '/js/ui/dialogs.js';
import { installFocusRule } from '/js/ui/focus.js';
import { holdToOpen } from '/js/ui/hold-menu.js';
import { dropdown } from '/js/ui/menu.js';
import { modalQuestion } from '/js/ui/native-confirmation.js';
import { pageBar, pageHeading } from '/js/ui/page-bar.js';
import { passwordField } from '/js/ui/password-field.js';
import { Progress, noteCard } from '/js/ui/progress.js';
import { scrollSideways } from '/js/ui/scroll-sideways.js';
import { dragDivider } from '/js/ui/split-divider.js';
import { stepper } from '/js/ui/stepper.js';
import { installClipTips } from '/js/ui/tip.js';
import { toolButton } from '/js/ui/tool-button.js';
import { portraitOverview } from '/js/ui/terminal/portrait/overview.js';
import { terminalIconStack, terminalRow } from '/js/ui/terminal/shell/card.js';
import { fitTerminal, mountTerminal, terminalRenderer } from '/js/ui/terminal/terminal-emulator.js';
import { TerminalNotices } from '/js/ui/terminal/terminal-notices.js';
import { TerminalSearch } from '/js/ui/terminal/terminal-search.js';
import { WorkspaceAccessCard } from '/js/ui/terminal/workspace-access.js';

await setLanguage(new URLSearchParams(location.search).get('lang'));
browserAppearance();
installAppFeel();
installFocusRule();
installClipTips();

const root = document.getElementById('specimens');
const dialogs = createDialogs(document.getElementById('overlays'), (error) => error.message);
const events = [];
const record = (event) => () => events.push(event);
const button = (id, text, onclick, className = 'btn') => h('button', { id, class: className, type: 'button', onclick }, text);
const grid = (...children) => h('div', { class: 'fixture-controls' }, children);
const typing = h('input', { id: 'typing', class: 'input', value: t('common.name') });
const password = h('input', { id: 'password', type: 'password', value: 'An example password', autocomplete: 'current-password' });
const field = passwordField(password, t);
const measure = (size) => counter.update(size, t('terminal.smaller'), t('terminal.larger'));
const counter = stepper(8, 10, measure);
measure(8);

const choices = (item, heading) => [
  item(t('terminal.settings'), record('selected'), { checked: true }),
  item(t('common.loading'), record('disabled'), { disabled: true }),
  ...heading(t('terminal.new'), (entry) => [entry(t('terminal.label'), record('group-choice'), { checked: false })]),
];
const trigger = iconButton(ICONS.more, { id: 'menu', 'aria-label': t('terminal.settings') });
const menu = dropdown('specimen', trigger, choices);
const keyboardMenu = dropdown('keyboard', button('keyboard-menu', t('terminal.settings')), choices,
  { floating: 'top-layer', keyboard: true });
const pointMenu = dropdown('point', null, choices);
const row = listRow({ icon: ICONS.terminal, name: t('terminal.label'), sub: t('terminal.settings'),
  onclick: record('row'), attrs: { id: 'row' } });
holdToOpen(row, pointMenu);

const title = h('h2');
const detail = h('p');
const no = button('decline', t('common.cancel'), null, 'btn compact');
const yes = button('confirm', '', null, 'btn compact primary');
const native = h('dialog', { class: 'dialog', tabindex: -1 }, title, detail, h('div', { class: 'dialog-actions' }, no, yes));
const ask = modalQuestion({ surface: native, title, detail, cancel: no, action: yes, beforeOpen() {}, onChange() {} });
const edit = h('input', { id: 'edit', class: 'input', value: t('common.name') });
const question = () => dialogs.dialog(t('terminal.window_close_title', { id: 1 }), t('terminal.settings'), [
  { label: t('common.cancel') }, { label: t('common.close'), primary: true, run: record('overlay') },
]);
const form = () => dialogs.formDialog(t('common.name'), null, [edit], t('common.save'), () => { events.push('form'); });

const controls = h('div', { id: 'bar' }, toolButton({ onclick: record('tool') }, t('terminal.settings')));
const frame = h('div', { id: 'bar-frame' }, controls);
const progress = new Progress(h('div', {}, noteCard('warn', t('common.loading'))));
progress.draw({ label: t('terminal.settings'), detail: t('common.loading'), pct: 40,
  actions: [{ text: t('common.retry'), run: record('retry') }], close: { label: t('common.close'), run: () => progress.remove() } });

const divider = button('divider', svg(ICONS.grip), null, 'btn text icon');
dragDivider(divider, { move: (event) => event.clientX, finish: (x) => events.push(['split', x]) });
const strip = h('div', { id: 'split' }, divider, t('workspace.lockedText').repeat(8));
scrollSideways(strip);
const compose = new ComposeBox({ deviceId: 'components', target: () => ({ composeContext: 'terminal',
  composeActions: [{ label: 'common.save', primary: true, send: (text) => { events.push(text); return true; } }] }),
  composeFocus() {}, layout() {}, focusStage: () => typing.focus(), orientation: () => 'landscape' });
const screen = h('div', { id: 'terminal-frame', class: 'terminal-emulator terminal-surface' });
const stream = { target: 1, openingPhase: 'receiving', channel: { replayTotal: 4096, replayLeft: 2048 } };
const notices = new TerminalNotices({ stack: screen, stream, view: { options: { shown: () => true } },
  retry: record('retry-terminal'), choose: record('choose-terminal'), opening: { parent: () => screen } });
const search = new TerminalSearch({ search: t('terminal.search'), previous: t('terminal.previous'),
  next: t('terminal.next'), close: t('common.close') }, () => typing.focus());
const termSpecs = { id: 'term', number: 1, computer: 'host', group: 'ws:home', title: 'Build', shell: 'PowerShell' };
const terminal = terminalRow();
terminal.update({ ...termSpecs, heading: '#1', tone: 'working' });
const icons = terminalIconStack();
icons.update([{ program: 'codex', tone: 'working' }, { program: 'claude-code', tone: 'warn' }]);
const overview = portraitOverview({ source: { computers: [{ id: 'host', name: 'Workstation' }], groups: [{ id: 'ws:home', computer: 'host', name: 'Home', kind: 'workspace' }],
  rows: [termSpecs] },
  pictures: () => 'Build ready', select: record('tile'), back: record('back') });
const access = new WorkspaceAccessCard({ id: 1, unlock: async () => ({ result: 'ok' }) });

root.append(pageBar({ title: t('terminal.label') }), pageHeading(t('terminal.settings'), { onBack: record('back') }),
  grid(typing, field.el, menu.el, keyboardMenu.el, h('span', { id: 'clipped', class: 'tip-text' }, t('workspace.lockedText'))),
  h('div', { class: 'list' }, row, settingRow(t('terminal.settings'), null, counter.el)), pointMenu.el,
  grid(button('question', t('common.close'), question), button('form', t('common.save'), form),
    button('native', t('terminal.settings'), () => ask(t('terminal.settings'), t('terminal.label'), t('common.save'), record('native'))),
    button('compose', t('terminal.compose'), () => compose.open()),
    button('search', t('terminal.search'), () => search.open(term, screen))), native,
  notice(t('common.loading')), waitingCard(), emptyState(t('list.emptyText')), copyableCode('deskway'),
  progress.stack, strip, frame, h('div', { id: 'composition' }, compose.el), icons.el, terminal.el, screen,
  h('div', { style: 'position: relative; min-height: 18rem' }, access.el), overview.el);

const query = new URLSearchParams(location.search);
if (query.has('gallery')) {
  const doc = document.documentElement;
  doc.dataset.layout = matchMedia('(orientation: portrait)').matches ? 'portrait' : 'landscape';
  doc.dataset.window = query.get('gallery') === 'caption' ? 'caption' : 'page';
  root.classList.add('gallery');
  const save = button('save', t('common.save'), () => toast(t('common.save')), 'btn primary');
  const retry = () => toast(t('route.reconnecting'));
  const states = [{ state: 'idle' }, { state: 'connecting' }, { state: 'ready', bars: 4, rtt: 12 },
    { state: 'ready', bars: 2, rtt: 220, kept: true }, { state: 'ready', stale: true }, { state: 'locked' }];
  const card = h('div', { class: 'card' }, h('div', { class: 'thumb' }, pendingPicture()),
    h('div', { class: 'card-body' }, h('bdi', {}, 'Workstation')));
  const work = button('busy', t('files.upload'), () => busy(work, () => new Promise(resolve => {
    window.components.finishUpload = resolve;
  })));
  root.prepend(h('section', {}, pageHeading(t('nav.myComputers')), grid(save, work, menu.el, keyboardMenu.el),
    h('div', { class: 'list' }, states.map((status, i) => listRow({ icon: ICONS.laptop, name: 'Workstation ' + (i + 1),
      end: rowState({ id: i, status }).node() })))),
    h('section', {}, grid(...['question', 'form', 'native'].map(id => document.getElementById(id))),
      card, waitingCard(), failedCard(t('err.noServer'), retry), emptyState(t('list.emptyText'))));
  toast(t('route.reconnecting'), { id: 'example' });
}

const { term, fitter } = mountTerminal(screen, { ...(await terminalRenderer(false)), size: 12, scrollback: 1000 });
fitTerminal(screen, fitter);
term.write('Build ready\r\nBuild complete');
window.components = { events, dialogs, field, compose, search, term, access, overview, menu, keyboardMenu,
  notices, stream };
