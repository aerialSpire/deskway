import { byId as $, svg } from './js/dom.js';
import { t } from './js/i18n.js';
import { ICONS } from './js/ui/controls.js';
import { endTerminalQuestion, shellView, takeQuestion } from './js/ui/terminal/shell/view.js';
import { shellWorkspace } from './js/ui/terminal/shell/workspace.js';
import { shellBridge } from './shell-bridge.js';
import { shellChrome } from './shell-chrome.js';
import { nativeShellSettings } from './shell-settings.js';

const titleBar = document.querySelector('.hbar');
const windowButtons = titleBar.querySelector('.window-buttons');
$('brand').prepend(svg(ICONS.mark));
let workspace, saved;
const source = shellBridge({ send, onStatus: () => $('shell-loading')?.remove() });
const settings = nativeShellSettings({ source, send, mac: () => document.body.classList.contains('mac') });
const warnings = $('native-settings-warnings').content;
shellView({
  bar: titleBar, afterTabs: $('drag'), afterSettings: windowButtons,
  settingsRows: settings.rows,
  settingsWarnings: { before: settings.warning, after: warnings.firstElementChild },
});
const chrome = shellChrome({ titleBar, workspace: () => workspace, send });
const text = {
  take: takeQuestion,
  closePane: endTerminalQuestion,
  closeTab(count, occupied) {
    const label = t('terminal.close_tab');
    const detail = [
      count ? t(`terminal.tab_close_detail.${count === 1 ? 'one' : 'other'}`, { count }) : '',
      ...occupied.map((row) => t('terminal.window_stays', { id: row.number, device: row.name })),
    ].filter(Boolean).join('\n');
    return [label, detail, label];
  },
};

const copy = (text) => send({ cmd: 'copy', text });
const env = {
  chrome, text, settings,
  terminalOS: () => env.mac ? 'macos' : 'windows',
  restore: () => saved?.version === 1 ? saved : undefined,
  save: (state) => send({ cmd: 'save', state }),
  copy,
  // The program runs on this computer as this person, who could write the clipboard anyway.
  programCopy: (_pane, text) => copy(text),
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
