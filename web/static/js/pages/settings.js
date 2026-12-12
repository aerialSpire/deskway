// Settings: a page like Account and My devices, under the app bar with its title area, its groups one after another
// as cards. What it sets belongs to the workspace (its preferences, its computers), so the workspace lends its settings
// (frames/workspace/page.js workspaceSettings) and takes them back when the page is left. Back returns where it was opened.
import { $app } from '../core/page-roots.js';
import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';

import { registerPage, state } from '../frames/app/state.js';
import { pageHead } from './common.js';
import { showWhenSettled, waitingCard } from '../ui/waiting.js';

let lent, from = 'list';

// Where Back goes: the page the settings were opened from.
export function settingsFrom(view) { if (view !== 'settings') from = view; }

registerPage('settings', drawSettings, () => { lent?.left(); lent = undefined; });

function show(...content) {
  $app.replaceChildren(h('div', { class: 'page', 'data-page': 'settings' },
    pageHead(t('terminal.settings'), { back: from === 'terminals' ? ['terminals'] : true }), ...content));
}

async function drawSettings() {
  if (lent?.el.isConnected) return;
  // A workspace built again (a new language) lends new settings.
  lent = undefined;
  show(waitingCard());
  const { workspaceSettings } = await import('../frames/workspace/page.js');
  const settings = await workspaceSettings();
  if (state.view !== 'settings' || !settings) return;
  lent = settings;
  showWhenSettled($app, () => { show(settings.el); settings.shown(); });
}
