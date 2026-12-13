import { h } from '../../core/dom.js';
import { fitTerminal, mountTerminal, terminalRenderer } from './terminal-emulator.js';
import { TerminalSearch } from './terminal-search.js';

export async function prepareTerminal(attachStyle) {
  const style = h('link', { rel: 'stylesheet', href: new URL('../../../vendor/xterm.css', import.meta.url) });
  const styled = new Promise((resolve, reject) => { style.onload = resolve; style.onerror = reject; });
  attachStyle(style);
  document.head.append(style);
  const [renderer] = await Promise.all([terminalRenderer(true), styled]);
  return { ...renderer, fitTerminal, mountTerminal, TerminalSearch };
}
