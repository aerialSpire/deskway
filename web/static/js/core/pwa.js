// The browser's own offer to install. The account menu presents it.
//
// Public surface: startPwa(changed), canPromptInstall(), promptInstall().

let installPrompt = null;

// `changed` redraws the page when installing becomes possible or is done.
export function startPwa(changed) {
  // Chromium offers to install; the menu asks for that prompt when the person chooses to.
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; changed(); });
  addEventListener('appinstalled', () => { installPrompt = null; changed(); });
}

export const canPromptInstall = () => !!installPrompt;

// The browser's install prompt; it can be shown once.
export async function promptInstall() {
  const p = installPrompt;
  installPrompt = null;
  if (!p) return false;
  try { await p.prompt(); return true; } catch { return false; }
}
