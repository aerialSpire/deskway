let loaded;

export function loadTerminalFont() {
  return loaded ??= resolveTerminalFont();
}

async function resolveTerminalFont() {
  const css = getComputedStyle(document.documentElement);
  const stack = css.getPropertyValue('--font-terminal').trim();
  const fallback = css.getPropertyValue('--font-mono').trim();
  const family = stack.split(',')[0];
  try {
    const faces = await Promise.all([400, 700].map((weight) => document.fonts.load(`${weight} 12px ${family}`)));
    if (faces.every((group) => group.length)) return stack;
  } catch {
    // Measure with the system stack if a shipped face could not load.
  }
  return fallback;
}
