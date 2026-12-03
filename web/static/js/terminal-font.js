let loaded;
let shippedAvailable = true;

export function terminalFont(installedFamily) {
  const css = getComputedStyle(document.documentElement);
  const stack = (token) => css.getPropertyValue(token).trim();
  if (installedFamily) return `${JSON.stringify(installedFamily)}, ${stack('--font-terminal-tail')}`;
  return stack(shippedAvailable ? '--font-terminal' : '--font-terminal-system');
}

export function loadTerminalFont() {
  return loaded ??= loadShippedFont();
}

async function loadShippedFont() {
  const family = terminalFont().split(',')[0];
  try {
    const faces = await Promise.all([400, 700].map((weight) => document.fonts.load(`${weight} 12px ${family}`)));
    shippedAvailable = faces.every((group) => group.length);
  } catch {
    // Measure with the system stack if a shipped face could not load.
    shippedAvailable = false;
  }
}
