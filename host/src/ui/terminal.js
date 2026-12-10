import { byId as $ } from './js/dom.js';
import { t } from './js/i18n.js';
import { shellView } from './js/shell/view.js';
import { shellWorkspace } from './js/shell/workspace.js';
import { shellBridge } from './shell-bridge.js';
import { shellChrome } from './shell-chrome.js';
import { nativeShellSettings } from './shell-settings.js';

const titleBar = document.querySelector('.hbar');
const windowButtons = titleBar.querySelector('.window-buttons');
let workspace, saved;
const source = shellBridge(send);
const settings = nativeShellSettings({ source, send, mac: () => document.body.classList.contains('mac') });
const warnings = $('native-settings-warnings').content;
shellView({
  bar: titleBar, afterTabs: $('drag'), afterSettings: windowButtons,
  settingsRows: settings.rows,
  settingsWarnings: { before: settings.warning, after: warnings.firstElementChild },
});
const chrome = shellChrome({ titleBar, workspace: () => workspace, send });
const text = {
  take: (row) => [t('terminal.window_take_title', { id: row.number }),
    t('terminal.window_take_detail', { device: row.name }), t('terminal.window_take')],
  closePane: (pane) => [t('terminal.window_close_title', { id: pane.number }),
    t('terminal.window_close_detail'), t('terminal.end_terminal')],
  closeTab(count, occupied) {
    const label = t('terminal.close_tab');
    const detail = [
      count ? t(`terminal.tab_close_detail.${count === 1 ? 'one' : 'other'}`, { count }) : '',
      ...occupied.map((row) => t('terminal.window_stays', { id: row.number, device: row.name })),
    ].filter(Boolean).join('\n');
    return [label, detail, label];
  },
};

const env = {
  chrome, text, settings,
  restore: () => saved?.version === 1 ? saved : undefined,
  save: (state) => send({ cmd: 'save', state }),
  copy: (text) => send({ cmd: 'copy', text }),
  // The program runs on this computer as this person, who could write the clipboard anyway.
  programCopy: (_pane, text) => send({ cmd: 'copy', text }),
  paste: (terminal, insert) => terminal.paste(insert),
  openLink: (url) => send({ cmd: 'open-url', url: url.href }),
};
workspace = shellWorkspace({ source, env });

window.initShell = ({ mac = false, fonts = [], saved: state = null, inset = 0, home = null, minWidth = 0, appearance = 'system' } = {}) => {
  saved = state;
  Object.assign(env, { mac, windows: !mac, fonts, home, minWidth });
  chrome.initialize(mac, inset);
  env.settings.initializeAppearance(appearance);
  workspace.initialize();
  chrome.hitRegions();
};

followLanguage(() => {
  chrome.labelMaximize();
  workspace.relabel();
});
send({ cmd: 'ready', bar_height: titleBar.getBoundingClientRect().height });
