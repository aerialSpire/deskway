import { h, svg } from '../../../dom.js';
import { ICONS } from '../../controls.js';
import { applyTexts, t } from '../../../i18n.js';

export const typingQuestion = (holder) => [t('terminal.in_use', { device: holder }),
  t('terminal.typing'), t('terminal.use_here')];
export const endTerminalQuestion = ({ number }) => [t('terminal.window_close_title', { id: number }),
  t('terminal.window_close_detail'), t('terminal.end_terminal')];

// The Shell supplies the workspace elements. The enclosing page supplies the title bar and its
// insertion points, plus the settings controls that belong to that environment.
export function shellView({ bar, afterTabs, afterSettings, settingsRows, settingsWarnings, root = document.body }) {
  const structure = document.createElement('template');
  structure.innerHTML = `<div id="tab-rail" class="tab-rail"><div id="tabs" class="tabs" role="tablist"></div></div>
  <button id="add" class="btn icon compact" type="button" data-i18n-attr="aria-label=terminal.window_new"></button>
  <div id="tab-picker" hidden></div>
<button id="gear" class="btn icon compact" type="button" data-i18n-attr="aria-label=terminal.settings"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2.25"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/></svg></button>
<p id="status" class="note warn" role="status" hidden></p>
<div class="terminal-workspace">
  <aside id="group-sidebar" data-i18n-attr="aria-label=terminal.groupSidebar" hidden>
    <small id="group-warning" class="list-sub" role="status" hidden></small>
    <div class="group-sidebar-viewport">
      <div id="group-sidebar-scroll">
        <div id="group-sidebar-list"></div>
      </div>
    </div>
    <div class="group-sidebar-footer"></div>
    <div id="group-sidebar-divider" aria-hidden="true"></div>
  </aside>
  <main id="pane-area"><div id="panes"></div></main>
</div>
<div id="pane-drop-preview" aria-hidden="true" hidden></div>
<dialog id="settings" autofocus class="dialog dialog-wide compact" aria-labelledby="settings-title">
  <div class="dialog-head">
    <h2 id="settings-title" data-i18n="terminal.settings"></h2>
  </div>
  <div class="dialog-content settings-columns">
    <div id="settings-fields" class="thin-scrollbar">
      <section>
        <h3 data-i18n="terminal.settings_appearance"></h3>
        <div id="settings-appearance" class="list"></div>
      </section>
      <section>
        <h3 data-i18n="terminal.settings_shell"></h3>
        <div id="settings-shell" class="list">
          <label id="confirm-close-row" class="setting-row dense">
            <span id="confirm-close-label" class="tip-text" data-i18n="terminal.confirm_close"></span>
            <button id="confirm-terminal-close" class="switch" type="button" role="switch" aria-labelledby="confirm-close-label" data-keyboard-focus><span></span></button>
          </label>
        </div>
      </section>
      <section>
        <h3 data-i18n="terminal.settings_text"></h3>
        <div class="list">
          <div class="setting-row dense"><span id="history-label" class="tip-text" data-i18n="terminal.scrollback"></span></div>
          <div class="setting-row dense"><span id="font-label" class="tip-text" data-i18n="terminal.font"></span></div>
          <div class="setting-row dense"><span id="title-mode-label" class="tip-text" data-i18n="terminal.title_mode"></span></div>
          <div class="settings-text-size">
            <div class="setting-row dense"><span id="text-size-label" class="tip-text" data-i18n="terminal.text_size"></span></div>
            <pre id="sample">$ git status  0Oo1lI</pre>
          </div>
        </div>
      </section>
      <section>
        <h3 data-i18n="terminal.settings_sidebar"></h3>
        <div class="list">
          <div class="setting-row dense"><span id="sidebar-mode-label" class="tip-text" data-i18n="terminal.sidebar_view"></span></div>
          <label class="setting-row dense">
            <span id="sidebar-single-line-label" class="tip-text" data-i18n="terminal.sidebar_single_line"></span>
            <button id="sidebar-single-line" class="switch" type="button" role="switch" aria-labelledby="sidebar-single-line-label" data-keyboard-focus><span></span></button>
          </label>
          <label class="setting-row dense">
            <span id="sidebar-collapse-label" class="tip-text" data-i18n="terminal.collapse_groups"></span>
            <button id="sidebar-collapse" class="switch" type="button" role="switch" aria-labelledby="sidebar-collapse-label" data-keyboard-focus><span></span></button>
          </label>
        </div>
      </section>
    </div>
    <div id="shortcuts" class="thin-scrollbar" role="group" data-i18n-attr="aria-label=terminal.shortcuts"></div>
  </div>
  <form method="dialog" class="dialog-actions">
    <div class="dialog-status">
      <p id="shortcut-warning" class="note warn" role="status" hidden></p>
    </div>
    <button id="restore" type="button" class="btn text compact" data-i18n="terminal.restore"></button>
    <button class="btn primary compact" data-i18n="terminal.done"></button>
  </form>
</dialog>
<dialog id="confirm" autofocus class="dialog" aria-labelledby="question" aria-describedby="detail">
  <h2 id="question"></h2>
  <p id="detail"></p>
  <div class="dialog-actions">
    <button class="btn compact" id="confirm-cancel" type="button" data-i18n="common.cancel"></button>
    <button class="btn primary compact" id="confirm-action" type="button"></button>
  </div>
</dialog>
<dialog id="group-name-dialog" class="dialog" aria-labelledby="group-name-title">
  <h2 id="group-name-title" data-i18n="terminal.groupCreate"></h2>
  <form id="group-name-form" method="dialog">
    <div class="fields">
      <label class="field-label">
        <span class="tip-text" data-i18n="terminal.groupName"></span>
        <input id="group-name-field" class="input" type="text" maxlength="40" required autofocus>
      </label>
    </div>
    <div class="dialog-actions">
      <button id="group-name-cancel" class="btn compact" type="button" data-i18n="common.cancel" data-keyboard-focus></button>
      <button id="group-name-confirm" class="btn primary compact" type="submit" data-i18n="common.confirm" data-keyboard-focus></button>
    </div>
  </form>
</dialog>
<dialog id="group-directory" class="dialog compact" aria-labelledby="group-directory-title">
  <div class="dialog-head">
    <h2 id="group-directory-title" data-i18n="terminal.groupDirectory"></h2>
  </div>
  <form id="group-directory-form" method="dialog" class="dialog-content">
    <div class="fields">
      <label class="field-label">
        <span class="tip-text" data-i18n="terminal.groupDirectoryField"></span>
        <input id="group-directory-field" class="input" type="text" autofocus>
      </label>
    </div>
    <div class="dialog-actions">
      <button id="group-directory-clear" class="btn compact" type="button" data-i18n="terminal.groupDirectoryClear"></button>
      <button id="group-directory-cancel" class="btn compact" type="button" data-i18n="common.cancel"></button>
      <button class="btn primary compact" type="submit" data-i18n="common.save"></button>
    </div>
  </form>
</dialog>
`;
  const content = structure.content;
  const get = (id) => content.getElementById(id);
  const add = get('add');
  add.append(svg(ICONS.plusThin));
  const mount = (before, ...elements) => before ? before.before(...elements) : bar.append(...elements);
  mount(afterTabs, get('tab-rail'), add, get('tab-picker'));
  mount(afterSettings, get('gear'));
  if (settingsRows) {
    get('settings-appearance').append(...settingsRows.appearance);
    get('settings-appearance').parentElement.hidden = !settingsRows.appearance.length;
    get('settings-shell').prepend(settingsRows.shell);
    // Sections of the environment's own, first: { title (a text key), rows }.
    get('settings-fields').prepend(...(settingsRows.sections ?? []).map(({ title, rows }) =>
      h('section', {}, h('h3', { 'data-i18n': title }), h('div', { class: 'list' }, ...rows))));
  }
  const warnings = get('settings').querySelector('.dialog-status');
  if (settingsWarnings?.before) warnings.prepend(settingsWarnings.before);
  if (settingsWarnings?.after) warnings.append(settingsWarnings.after);
  document.body.classList.add('shell-view');
  root.append(content);
  applyTexts();
}
