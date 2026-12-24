// The way into the workspace from the pages outside it. Its modules load with the first use: signing in and the home
// page do without them.
import { dialog } from '../../ui/page-dialogs.js';
import { DownloadError, finishClient, retryClient } from '../../client.js';
import { navigate, restoreUpdatePlace, setView, startView, state } from '../app/state.js';
import { TOOLS } from '../../models/place.js';
import { nameOwnLaunch } from '../../core/own-launch.js';
import { t } from '../../core/i18n.js';
import { ownCard, onWindowView, openWindow, ownComputer, ownDesktop, ownTerminals } from '../app/windows.js';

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

export function openStartView() {
  if (ownComputer || ownTerminals || ownCard) return openWorkspace(ownPlace());
  if (restoreUpdatePlace()) return;
  const tool = startView();
  if (TOOLS.includes(tool)) return openWorkspace({ type: 'tool', tool });
  setView('list');
}

export async function openWorkspace(move) {
  const fromPage = state.view !== 'terminals';
  await entry(async current => {
    if (!ownDesktop && !move?.windowChecked && move?.type === 'open' && move.tool === 'desktop') {
      const d = state.devices.find(({ id }) => id === move.computer);
      move = { ...move, windowChecked: true };
      if (d && openWindow(d, { fallback: () => current() && openWorkspace(move) })) return;
    }
    if (await finishClient() === false) return;
    page ??= await import('./page.js');
    if (!current()) return;
    if (fromPage) navigate('terminals');
    await entry(() => page.openWorkspace(move, { fromPage }));
  });
}

export function closeWorkspace() { page?.closeWorkspace(); }

// A named layout: the workspace is entered where it was, then shows the layout's tabs.
export async function openLayout(named) {
  await openWorkspace();
  page?.useLayout(named);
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

// A computer's own window opens what its address names; a window opened from a notification, its terminal.
export function ownPlace() {
  const query = new URLSearchParams(location.search);
  const [computer, terminal] = query.get('notified')?.split('.') ?? [];
  if (computer && terminalOf(terminal)) return { type: 'open', tool: 'terminal', computer, at: terminalOf(terminal) };
  if (!ownComputer) return;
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
