import { Terminal } from '../../../vendor/xterm.mjs';
import { FitAddon } from '../../../vendor/addon-fit.mjs';
import { loadTerminalFont, terminalFont } from './terminal-font.js';
import { onProgramCopy } from './terminal-clipboard.js';
import { TerminalImeAnchor } from './terminal-ime-anchor.js';
import { enableUnicode11 } from './terminal-unicode.js';
import { terminalCommands } from './terminal-commands.js';

export async function terminalRenderer(webgl) {
  const [shippedFont, addon] = await Promise.all([
    loadTerminalFont(), webgl && import('../../../vendor/addon-webgl.mjs').catch(() => null),
  ]);
  return { shippedFont, WebglAddon: addon?.WebglAddon };
}

export function mountTerminal(screen, { family, shippedFont, size, scrollback, screenReader = false, dimensions, WebglAddon,
  paletteRoot = document.documentElement, scrollbar = false, rightClickSelectsWord, programCopy }) {
  const css = getComputedStyle(paletteRoot);
  const color = (token) => css.getPropertyValue(token).trim();
  const term = new Terminal({
    ...dimensions, allowProposedApi: true, scrollback, screenReaderMode: screenReader, fontFamily: terminalFont(family, shippedFont), fontSize: size,
    ...(rightClickSelectsWord !== undefined && { rightClickSelectsWord }),
    theme: { background: color('--terminal-screen'), foreground: color('--dark-ink'), cursor: color('--dark-ink'),
      selectionBackground: color('--dark-key-down'), ...(scrollbar && {
        scrollbarSliderBackground: color('--dark-key'), scrollbarSliderHoverBackground: color('--dark-key-down'),
        scrollbarSliderActiveBackground: color('--dark-quiet'),
      }) },
  });
  const fitter = new FitAddon();
  term.loadAddon(fitter);
  enableUnicode11(term);
  term.open(screen);
  term.parser.registerEscHandler({ final: 'c' }, () => {
    // xterm resets its buffers and attributes on RIS. The palette lives in its theme.
    term.options.theme = { ...term.options.theme };
    return false;
  });
  if (WebglAddon) {
    let addon;
    try {
      addon = new WebglAddon();
      addon.onContextLoss(() => addon.dispose());
      term.loadAddon(addon);
    } catch { addon?.dispose(); }
  }
  term.loadAddon(new TerminalImeAnchor());
  if (programCopy) onProgramCopy(term, programCopy.live, programCopy.copy);
  const commands = terminalCommands(term, screen);
  term.loadAddon({ activate() {}, dispose: commands.dispose });
  return { term, fitter, commands };
}

export function fitTerminal(screen, fitter) {
  if (!fitter || !screen.clientWidth || !screen.clientHeight) return false;
  fitter.fit();
  return true;
}
