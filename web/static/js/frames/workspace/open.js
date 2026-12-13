// The way into the workspace from the pages outside it. Its modules load with the first use: signing in and the home
// page do without them.
import { dialog } from '../../ui/page-dialogs.js';
import { DownloadError, finishClient, retryClient } from '../../client.js';
import { navigate, state, terminalToolGuard } from '../app/state.js';
import { nameOwnLaunch } from '../../core/own-launch.js';
import { t } from '../../core/i18n.js';
import { onWindowView, openWindow, ownComputer, ownDesktop, ownTerminals } from '../app/windows.js';
import { store } from '../../core/env.js';
import { placeKey, restorePlace } from '../../models/place.js';

let page;

// A failed module import is cached for this document. Retry in a new document.
async function entry(run) {
  const { me, view, deviceId } = state;
  const current = () => state.me === me && state.view === view && state.deviceId === deviceId;
  try { await run(current); }
  catch (error) {
    if (current()) dialog(t(error instanceof DownloadError ? 'boot.downloadFailed' : 'boot.startFailed'), null, [
      { label: t('common.cancel') }, { label: t('common.retry'), primary: true, run: () => retryClient() },
    ]);
  }
}

// After a reload the workspace opens again where it was.
export const resumesWorkspace = () => history.state?.user === state.me?.user
  && (history.state?.deskway === terminalToolGuard || history.state?.view === 'terminals');

export async function openWorkspace(move) {
  if (!ownDesktop && move?.type === 'open' && move.tool === 'desktop') {
    const d = state.devices.find(({ id }) => id === move.computer);
    if (d) openWindow(d, move.tool);
    // The desktop tool receives this same move. It must not retry a refused popup.
    move = { ...move, windowChecked: true };
  }
  const fromPage = state.view !== 'terminals';
  await entry(async current => {
    if (await finishClient() === false) return;
    page ??= await import('./page.js');
    if (!current()) return;
    if (fromPage) navigate('terminals');
    await entry(() => page.openWorkspace(move, { fromPage }));
  });
}

export function closeWorkspace() { page?.closeWorkspace(); }

// The tool a computer's card opens: the one last gone to on a computer, kept in this browser (place.js).
export function cardTool() {
  let saved;
  try { saved = JSON.parse(store.get(placeKey(state.me.user))); } catch { /* A fresh place. */ }
  return restorePlace(saved?.place).last;
}

// The one settings page (pages/settings.js), from wherever the app bar or a menu opens it.
export async function openSettings() {
  await entry(async current => {
    await import('../../pages/settings.js');
    if (current()) navigate('settings');
  });
}

const toolOf = (view) => ['terminal', 'files'].includes(view) ? view : 'desktop';
const terminalOf = (value) => value === 'new' ? null : /^[1-9]\d*$/.test(value ?? '') ? Number(value) : undefined;

// A computer's own window opens what its address names.
export function ownPlace() {
  if (!ownComputer) return;
  const query = new URLSearchParams(location.search);
  return { type: 'open', tool: toolOf(query.get('view')), computer: ownComputer, at: terminalOf(query.get('terminal')) };
}

// Asked for again while its window is open, the window shows that.
onWindowView((view, target) => { if (ownComputer && !ownDesktop && state.me) void openWorkspace({ type: 'open', tool: toolOf(view), computer: ownComputer, at: target }); });

// A window of its own says what it is for: the installed terminals, or one computer.
export function nameOwnWindow() {
  if (ownTerminals) {
    document.title = `${t('terminal.label')} · Deskway`;
    document.querySelector('link[rel="icon"]').href = new URL('../../../icons/terminal-192.png', import.meta.url);
    return;
  }
  const d = ownComputer && state.devices.find(({ id }) => id === ownComputer);
  if (!d) return;
  if (!ownDesktop) document.title = `${d.name} · Deskway`;
  nameOwnLaunch(d.name);
}
