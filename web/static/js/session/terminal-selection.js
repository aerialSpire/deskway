import { copyText, h, keepEvents } from '../dom.js';
import { t } from '../i18n.js';

export function selectableText(buffer) {
  const lines = [];
  let offset = 0, length = 0;
  let line = buffer.getLine(0);
  for (let row = 0; row < buffer.length && line; row++) {
    const next = row + 1 < buffer.length ? buffer.getLine(row + 1) : null;
    if (row > 0 && !line.isWrapped) {
      lines.push('\n');
      length++;
    }
    if (row === buffer.viewportY) offset = length;
    const wrapped = !!next?.isWrapped;
    let end = line.length;
    // A wide character that wrapped can leave an unused cell at the end of the row.
    if (wrapped && next.getCell(0)?.getWidth() === 2) {
      const last = line.getCell(end - 1);
      if (last?.getWidth() === 1 && last.getCode() === 0) end--;
    }
    const text = line.translateToString(!wrapped, 0, end);
    lines.push(text);
    length += text.length;
    line = next;
  }
  return { text: lines.join(''), offset };
}

export class TerminalSelection {
  constructor(surface, term, done) {
    const { text, offset } = selectableText(term.buffer.active);
    const output = h('pre', { class: 'terminal-selection-text' }, text);
    const selectedText = () => {
      const selection = document.getSelection();
      return selection && output.contains(selection.anchorNode) && output.contains(selection.focusNode)
        ? selection.toString() : '';
    };
    const copy = h('button', {
      class: 'btn compact', type: 'button', disabled: true,
      onpointerdown: (event) => event.preventDefault(),
      onclick: async () => {
        const selected = selectedText();
        if (selected && await copyText(selected) && this.el.isConnected) done();
      },
    }, t('terminal.copy'));
    this.finish = h('button', { class: 'btn compact', type: 'button', onclick: done }, t('terminal.done'));
    this.el = h('div', { class: 'terminal-selection' }, output, h('div', { class: 'terminal-selection-actions' }, copy, this.finish));
    this.listeners = new AbortController();
    document.addEventListener('selectionchange', () => { copy.disabled = !selectedText(); }, { signal: this.listeners.signal });
    keepEvents(this.el, ['keydown', 'keyup']);
    const screen = surface.querySelector('.xterm-screen');
    output.style.fontSize = `${term.options.fontSize}px`;
    output.style.lineHeight = `${screen.clientHeight / term.rows}px`;
    output.style.setProperty('--terminal-columns-width', `${screen.clientWidth}px`);
    surface.append(this.el);

    // Locate the first visible row in the joined text, even inside a wrapped line.
    if (offset) {
      const range = document.createRange();
      range.setStart(output.firstChild, offset);
      range.setEnd(output.firstChild, Math.min(offset + 1, text.length));
      output.scrollTop = range.getBoundingClientRect().top - output.getBoundingClientRect().top;
    }
  }

  focusDone() { this.finish.focus({ preventScroll: true }); }

  close() {
    this.listeners.abort();
    this.el.remove();
  }
}
