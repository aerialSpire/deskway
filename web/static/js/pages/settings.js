// Settings: a page like Account and My devices, under the app bar with its title area, its groups one after another
// as cards. What it sets belongs to the workspace (its preferences, its computers), so the workspace lends its settings
// (frames/workspace/page.js workspaceSettings) and takes them back when the page is left. Back returns where it was opened.
import { retryClient } from '../client.js';
import { $app } from '../core/page-roots.js';
import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';

import { registerPage, state } from '../frames/app/state.js';
import { pageHead } from './common.js';
import { failedCard, showWhenSettled, waitingCard } from '../ui/waiting.js';

let lent, attempt;

registerPage('settings', drawSettings, () => { attempt = undefined; lent?.left(); lent = undefined; });

function show(...content) {
  $app.replaceChildren(h('div', { class: 'page', 'data-page': 'settings' },
    pageHead(t('terminal.settings'), { back: true }), ...content));
}

async function drawSettings() {
  if (lent?.el.isConnected) {
    lent.relabel();
    $app.querySelector('.title-text').textContent = t('terminal.settings');
    return;
  }
  lent = undefined;
  show(waitingCard());
  const token = attempt = {};
  const current = () => token === attempt && state.view === 'settings';
  const failed = () => {
    if (!current()) return;
    lent = undefined;
    show(failedCard(t('boot.startFailed'), () => retryClient()));
  };
  try {
    const { workspaceSettings } = await import('../frames/workspace/page.js');
    if (!current()) return;
    const settings = await workspaceSettings();
    if (!current()) return;
    if (!settings) return failed();
    showWhenSettled($app, () => {
      if (!current()) return;
      try {
        lent = settings;
        show(settings.el);
        settings.shown();
      } catch { failed(); }
    });
  } catch { failed(); }
}
