const SHIPPED_FONT_TIMEOUT_MS = 2000;
let loading;
let shippedAvailable;

export function terminalFont(installedFamily, shipped = shippedAvailable ?? !loading) {
  const css = getComputedStyle(document.documentElement);
  const stack = (token) => css.getPropertyValue(token).trim();
  if (installedFamily) return `${JSON.stringify(installedFamily)}, ${stack('--font-terminal-system')}`;
  return stack(shipped ? '--font-terminal' : '--font-terminal-system');
}

export async function loadTerminalFont() {
  if (shippedAvailable !== undefined) return shippedAvailable;
  loading ??= loadShippedFont().then((available) => {
    shippedAvailable = available;
    return available;
  });
  let timer;
  try {
    return await Promise.race([
      loading,
      new Promise((resolve) => { timer = setTimeout(resolve, SHIPPED_FONT_TIMEOUT_MS, false); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function loadShippedFont() {
  const family = terminalFont(undefined, true).split(',')[0];
  try {
    const faces = await Promise.all([400, 700].map((weight) => document.fonts.load(`${weight} 12px ${family}`)));
    return faces.every((group) => group.length);
  } catch {
    return false;
  }
}
