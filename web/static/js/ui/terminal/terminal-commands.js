// Commands as units, from the marks a shell sends itself (OSC 133: A prompt, B command, C output, D;code end; fish
// and configured shells do, Deskway never adds them). Each finished command gets a thin bar beside it, green when it
// succeeded and red when it failed; pressing the bar opens a menu to copy the command or its output, or to put it back
// at the prompt: the shell shows it as typed, and Enter is the person's (output can mark text that does not show).
// While its output is read with the prompt scrolled away, that prompt stays pinned at the top; pressing it goes back.
// Without marks nothing shows. Replay carries the marks, so a reattached terminal has them again.
//
// A command can also be read at submission, before the shell starts its output.
import { h, svg } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { ICONS } from '../controls.js';
import { copyToClipboard } from '../clipboard.js';
import { dropdown } from '../menu.js';

const MAX_COMMANDS = 500;

export function terminalCommands(term, screen) {
  const commands = [];
  let current = null, opened = null;
  const buffer = () => term.buffer.active;
  const alternate = () => buffer().type === 'alternate';
  const mark = () => term.registerMarker(0);

  // The text from (line, column) up to line `end` (excluded), joining wrapped rows.
  function text(start, column, end) {
    let out = '';
    for (let y = start; y < end; y++) {
      const line = buffer().getLine(y);
      if (!line) break;
      const next = buffer().getLine(y + 1);
      out += line.translateToString(!next?.isWrapped, y === start ? column : 0) + (next?.isWrapped || y === end - 1 ? '' : '\n');
    }
    return out.trimEnd();
  }
  const commandText = (c) => c.command && c.output ? text(c.command.line, c.column, Math.max(c.output.line, c.command.line + 1)) : '';
  // The line after the output: an end mark after text on its line ends the output after that line.
  const afterOutput = (c) => c.end.line + (c.endColumn > 0 ? 1 : 0);
  const outputText = (c) => c.output && c.end ? text(Math.max(c.output.line, c.prompt.line + 1), 0, afterOutput(c)) : '';
  const promptLine = (c) => c.prompt.line;
  const promptText = (c) => text(promptLine(c), 0, Math.max((c.output ?? c.end).line, promptLine(c) + 1)).split('\n').at(-1);

  const menu = dropdown(Symbol('command'), null, (item, heading) => {
    const c = opened;
    if (!c) return [];
    const failed = c.exit !== 0;
    const atPrompt = current && !current.output && !alternate();
    return [
      heading(failed ? t('terminal.command.failed', { code: c.exit ?? '?' }) : t('terminal.command.succeeded'), () => []),
      item(t('terminal.command.copyCommand'), () => copyToClipboard(commandText(c)), { leading: svg(ICONS.terminal), disabled: !commandText(c) }),
      item(t('terminal.command.copyOutput'), () => copyToClipboard(outputText(c)), { leading: svg(ICONS.clipboard), disabled: !outputText(c) }),
      item(t('terminal.command.toPrompt'), () => { term.input(commandText(c)); term.focus(); },
        { leading: svg(ICONS.refresh), disabled: !atPrompt || !commandText(c) || commandText(c).includes('\n') }),
    ];
  }, { onClose: () => { opened?.bar?.classList.remove('open'); opened = null; } });
  screen.append(menu.el);

  // The bar beside a finished command, from its prompt to its last line of output, for the part in view. The marks are
  // placed by line here, as xterm draws its own decorations only while their first line is in view.
  const layer = h('div', { class: 'command-marks' });
  const surface = term.element.querySelector('.xterm-screen');
  surface.append(layer);
  function bar(c) {
    const failed = c.exit !== 0;
    const el = h('button', { type: 'button', class: `command-mark${failed ? ' failed' : ''}`, tabindex: -1,
      'aria-label': failed ? t('terminal.command.failed', { code: c.exit ?? '?' }) : t('terminal.command.succeeded') });
    el.onpointerdown = (event) => event.stopPropagation();
    el.onclick = (event) => {
      event.stopPropagation();
      opened = c;
      el.classList.add('open');
      const box = el.getBoundingClientRect();
      menu.open({ x: box.left, y: Math.min(box.bottom, box.top + cellHeight() * 2) });
    };
    return el;
  }
  const cellHeight = () => surface.clientHeight / term.rows;
  function draw() {
    const top = buffer().viewportY, bottom = top + term.rows, cell = cellHeight();
    const shown = alternate() ? [] : live().filter((c) => promptLine(c) < bottom && afterOutput(c) > top);
    for (const c of shown) {
      c.bar ??= bar(c);
      const from = Math.max(promptLine(c), top), to = Math.min(afterOutput(c), bottom);
      Object.assign(c.bar.style, { top: `${(from - top) * cell}px`, height: `${(to - from) * cell}px` });
    }
    if (shown.length !== layer.childElementCount || shown.some((c, i) => layer.children[i] !== c.bar)) layer.replaceChildren(...shown.map((c) => c.bar));
  }

  function osc(data) {
    const [kind, ...rest] = data.split(';');
    if (kind === 'A') {
      current = { prompt: mark() };
    } else if (kind === 'B' && current) {
      current.command = mark();
      current.column = buffer().cursorX;
    } else if (kind === 'C' && current) {
      current.output = mark();
    } else if (kind === 'D' && current?.output) {
      const exit = Number.parseInt(rest[0], 10);
      Object.assign(current, { end: mark(), endColumn: buffer().cursorX, exit: Number.isNaN(exit) ? null : exit });
      commands.push(current);
      while (commands.length > MAX_COMMANDS) drop(commands.shift());
      current = null;
      pin();
    }
    return true;
  }
  const drop = (c) => { c.bar?.remove(); for (const marker of [c.prompt, c.command, c.output, c.end]) marker?.dispose(); };
  const live = () => commands.filter((c) => !c.prompt.isDisposed);

  // The pinned prompt: the command whose output starts above the view and goes on into it.
  const pinned = h('button', { type: 'button', class: 'command-pinned', hidden: true });
  screen.append(pinned);
  let pinnedCommand = null;
  pinned.onclick = () => { if (pinnedCommand) { term.scrollToLine(promptLine(pinnedCommand)); term.focus(); } };
  function pin() {
    const top = buffer().viewportY;
    const c = alternate() ? null : live().find((c) => promptLine(c) < top && afterOutput(c) > top);
    pinnedCommand = c ?? null;
    pinned.hidden = !c;
    if (c) {
      Object.assign(pinned.style, { fontFamily: term.options.fontFamily, fontSize: `${term.options.fontSize}px` });
      pinned.textContent = promptText(c);
      pinned.classList.toggle('failed', c.exit !== 0);
    }
  }
  const watching = [term.parser.registerOscHandler(133, osc), term.onScroll(pin), term.onResize(pin), term.buffer.onBufferChange(pin),
    term.onRender(draw)];

  // Jumping: the nearest command start above or below the top of the view.
  function jump(direction) {
    if (alternate()) return false;
    const top = buffer().viewportY;
    const starts = [...live().map(promptLine), ...(current ? [promptLine(current)] : [])];
    const target = direction < 0 ? starts.filter((y) => y < top).at(-1) : starts.find((y) => y > top);
    if (target === undefined) {
      if (direction > 0) term.scrollToBottom();
      return direction > 0;
    }
    term.scrollToLine(target);
    return true;
  }

  return {
    input() {
      if (!current?.command || current.command.isDisposed || current.output || alternate()) return;
      return text(current.command.line, current.column, buffer().baseY + buffer().cursorY + 1);
    },
    previous: () => jump(-1),
    next: () => jump(1),
    // Whether the shell sends marks: only then do the jumps take their keys.
    present: () => !alternate() && (commands.length > 0 || !!current),
    dispose() {
      for (const watch of watching) watch.dispose();
      for (const c of commands) drop(c);
      menu.close();
      menu.el.remove();
      pinned.remove();
      layer.remove();
    },
  };
}
