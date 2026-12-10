import { byId as $, h, ICONS, svg } from '../dom.js';
import { dialogKeys, showDialog } from '../confirmation.js';
import { currentLang as lang, t } from '../i18n.js';
import { SCROLLBACK_VALUES } from '../terminal-scrollback.js';
import { MIN_TEXT_SIZE, MAX_TEXT_SIZE } from '../terminal-text-size.js';
import { terminalFont } from '../terminal-font.js';
import { setAttr } from '../dom-update.js';
import { closeDropdown, dropdown } from '../views/menu.js';
import { stepper } from '../views/stepper.js';
import { actions, chord, chordLabel, shortcutGroups } from './settings.js';

export function settingsPicker(label, choose) {
  const value = h('span', { id: label + '-value' });
  const button = h('button', { class: 'btn compact picker menu-trigger', type: 'button',
    'aria-labelledby': label + ' ' + value.id }, value, svg(ICONS.chevron));
  let choices, current;
  const { el, refresh } = dropdown(label, button, (item) => choices.map(([id, name]) =>
    item(name, () => choose(id), { checked: id === current })),
  { floating: 'top-layer', align: 'start', compact: true, minAnchorWidth: true, className: 'menu-scroll' });
  $(label).parentElement.append(el);
  return (nextChoices, nextValue, disabled = false) => {
    choices = nextChoices;
    current = nextValue;
    value.textContent = choices.find(([id]) => id === current)?.[1] ?? '';
    button.disabled = disabled;
    refresh();
  };
}

export const actionName = (action) => /^tab_[1-8]$/.test(action)
  ? t('terminal.tab_position', { position: action.at(-1) })
  : t(`terminal.${action}`);

export function shortcutLabels(prefs, mac, works = () => true) {
  return {
    actionTitle(action, binding = action) {
      const saved = prefs().bindings[binding];
      const key = works(saved) && chordLabel(saved, mac());
      return key ? `${actionName(action)} (${key})` : actionName(action);
    },
    actionItem(item, action, run, disabled = false, binding = action) {
      const saved = prefs().bindings[binding];
      const label = works(saved) && chordLabel(saved, mac());
      return item(actionName(action), run, { disabled, hint: label && h('small', { class: 'menu-hint' }, label) });
    },
  };
}

export function shellSettings({ env, prefs, sidebar, preview, hitRegions, applyPreferences, save, restore,
  setTitleMode, setSize, actionTitle, updateCloseTab, shippedFont }) {
  const settings = $('settings');
  const sample = $('sample');
  let recording;
  const shippedName = 'Maple Mono';
  const closeSettings = () => settings.close();
  dialogKeys(settings, { enter: closeSettings, escape: closeSettings });

  const historyPicker = settingsPicker('history-label', (lines) => { prefs().scrollback = lines; applyPreferences(); });
  const fontPicker = settingsPicker('font-label', (font) => { prefs().family = font; applyPreferences(); });
  const titlePicker = settingsPicker('title-mode-label', setTitleMode);
  function renderTitleMode() {
    titlePicker([['program', t('terminal.title_program')], ['cwd', t('terminal.title_directory')]], prefs().titleMode);
  }
  const sidebarModePicker = settingsPicker('sidebar-mode-label', (mode) => sidebar.setView('groupSidebarMode', mode));
  const singleLineSetting = $('sidebar-single-line');
  const collapseSetting = $('sidebar-collapse');
  singleLineSetting.onclick = () => sidebar.setView('groupSidebarSingleLine', !prefs().groupSidebarSingleLine);
  collapseSetting.onclick = sidebar.toggle;
  function renderSidebarSettings() {
    sidebarModePicker([['groups', t('terminal.sidebar_by_group')], ['status', t('terminal.sidebar_by_status')]], prefs().groupSidebarMode);
    setAttr(singleLineSetting, 'aria-checked', prefs().groupSidebarSingleLine);
    setAttr(collapseSetting, 'aria-checked', !sidebar.expanded);
    collapseSetting.disabled = !sidebar.expandable;
  }
  const sizeStepper = stepper(MIN_TEXT_SIZE, MAX_TEXT_SIZE, setSize);
  $('text-size-label').parentElement.append(sizeStepper.el);
  const confirmClose = $('confirm-terminal-close');
  $('confirm-close-row').hidden = !!env.releaseOnClose;
  const renderConfirmClose = () => setAttr(confirmClose, 'aria-checked', prefs().confirmTerminalClose);
  confirmClose.onclick = () => {
    prefs().confirmTerminalClose = !prefs().confirmTerminalClose;
    renderConfirmClose();
    save();
  };
  function renderSettings() {
    for (const [id, action] of [['add', 'new_tab'], ['gear', 'settings']]) {
      $(id).title = actionTitle(action);
    }
    updateCloseTab();
    env.settings.render(actionTitle);
    fontPicker([[null, shippedName], ...env.fonts.map((font) => [font,
      font.toLowerCase() === shippedName.toLowerCase() ? t('terminal.installed_font', { font }) : font,
    ])], prefs().family);
    sizeStepper.update(prefs().size, t('terminal.smaller'), t('terminal.larger'));
    renderConfirmClose();
    renderSidebarSettings();
    const number = new Intl.NumberFormat(lang() === 'zh-Hant' ? 'zh-TW' : lang());
    historyPicker(SCROLLBACK_VALUES.map((lines) => [lines, number.format(lines)]), prefs().scrollback);
    renderTitleMode();

    sample.style.fontFamily = terminalFont(prefs().family, shippedFont());
    sample.style.fontSize = prefs().size + 'px';
    const list = $('shortcuts');
    const offset = list.scrollTop;
    const active = list.contains(document.activeElement) ? document.activeElement.dataset.shortcutAction : undefined;
    const row = (action) => {
      const button = h('button', { type: 'button', class: 'btn compact', 'data-shortcut-action': action, 'aria-label': actionName(action) },
        action === recording ? t('terminal.record') : ((!env.shortcutWorks || env.shortcutWorks(prefs().bindings[action])) && chordLabel(prefs().bindings[action], env.mac)) || t('terminal.shortcut_unassigned'));
      button.onclick = () => {
        recording = action;
        $('shortcut-warning').hidden = true;
        renderSettings();
      };
      return h('div', { class: 'setting-row dense' }, h('span', { class: 'tip-text' }, actionName(action)), button);
    };
    list.replaceChildren(...shortcutGroups.map(([group, entries]) =>
      h('section', {}, h('h3', {}, t(group)), ...entries.map(([action]) => row(action)))));
    list.scrollTop = offset;
    if (active) list.querySelector(`[data-shortcut-action="${active}"]`)?.focus({ preventScroll: true });
  }
  function record(event) {
    if (!recording || !settings.open) return false;
    const candidate = chord(event);
    if (!candidate && event.key !== 'Escape') return false;
    event.preventDefault();
    event.stopPropagation();
    if (event.key !== 'Escape') {
      const used = actions.find((action) => action !== recording && prefs().bindings[action] === candidate);
      if (used) {
        $('shortcut-warning').textContent = t('terminal.shortcut_conflict', { chord: chordLabel(candidate, env.mac), action: actionName(used) });
        $('shortcut-warning').hidden = false;
        return true;
      }
      prefs().bindings[recording] = candidate;
      save();
    }
    recording = undefined;
    $('shortcut-warning').hidden = true;
    renderSettings();
    return true;
  }

  function openSettings() {
    closeDropdown();
    preview.dismiss();
    renderSettings();
    showDialog(settings);
    hitRegions();
    env.settings.opened();
  }
  $('gear').onclick = openSettings;
  // A press outside the dialog closes it. A press on its backdrop is told to the dialog itself.
  settings.onpointerdown = (event) => {
    const { left, top, right, bottom } = settings.getBoundingClientRect();
    if (event.target === settings && (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom)) {
      event.preventDefault();
      settings.close();
    }
  };
  settings.onclose = () => {
    closeDropdown();
    hitRegions();
    recording = undefined;
    $('shortcut-warning').hidden = true;
  };
  $('restore').onclick = () => {
    recording = undefined;
    $('shortcut-warning').hidden = true;
    restore();
    env.settings.restore();
    applyPreferences();
  };

  return {
    render: renderSettings, renderSidebar: renderSidebarSettings, renderTitleMode,
    show: openSettings, record, sample, get open() { return settings.open; },
  };
}
