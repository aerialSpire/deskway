import { copyToClipboard } from '../clipboard.js';
import { h } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { terminalPath, terminalPathActions } from './terminal-path.js';
import { selectedBufferText, selectionColumn, selectionRow } from './terminal-selection-buffer.js';

const renderAhead = 200;
const renderThreshold = 50;

function measureSpacing(output, boldWeight, cellWidth, char, width) {
  const sample = char.repeat(32);
  const probes = Array.from({ length: 4 }, (_, index) => {
    const probe = h('span', {}, sample);
    probe.style.fontWeight = index & 1 ? boldWeight : 'inherit';
    probe.style.fontStyle = index & 2 ? 'italic' : 'normal';
    return probe;
  });
  output.append(...probes);
  const spacing = probes.map((probe) => (width * cellWidth - probe.getBoundingClientRect().width / sample.length) + 'px');
  for (const probe of probes) probe.remove();
  return spacing;
}

function renderRow(runs, index, spacing, wideSpacing, cellWidth, cellHeight, boldWeight) {
  const el = h('span', { class: 'terminal-selection-row', 'data-row': index });
  el.style.top = (index * cellHeight) + 'px';
  for (const { style, parts } of runs) {
    const run = h('span');
    let font = 0;
    if (style) {
      const { color, background, bold, italic, underline } = style;
      run.style.color = color;
      run.style.backgroundColor = background;
      if (bold) run.style.fontWeight = boldWeight;
      if (italic) run.style.fontStyle = 'italic';
      if (underline) run.style.textDecoration = 'underline';
      font = Number(bold) + 2 * Number(italic);
      run.style.letterSpacing = spacing[font];
    }
    for (const part of parts) {
      if (part.width) {
        const glyph = h('span', { class: 'terminal-selection-cell' }, part.text);
        glyph.style.width = (part.width * cellWidth) + 'px';
        run.append(glyph);
      } else if (part.doubleWidth) {
        const glyphs = parts.length === 1 ? run : h('span');
        glyphs.style.letterSpacing = wideSpacing[font];
        glyphs.append(part.text);
        if (glyphs !== run) run.append(glyphs);
      } else {
        run.append(part.text);
      }
    }
    el.append(run);
  }
  return el;
}

function rowAtOrAfter(children, row) {
  let start = 0, end = children.length;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    if (Number(children[mid].dataset.row) < row) start = mid + 1;
    else end = mid;
  }
  return children[start] ?? null;
}

export class TerminalSelection {
  constructor(surface, term, done, usePath) {
    const buffer = term.buffer.active;
    const { theme, fontFamily, fontSize, fontWeight, fontWeightBold, drawBoldTextInBrightColors } = term.options;
    const output = this.output = h('pre', { class: 'terminal-selection-text' });
    const copy = h('button', {
      class: 'btn on-dark compact', type: 'button', disabled: true,
      onpointerdown: (event) => event.preventDefault(),
      onclick: async () => {
        const selected = this.selectedText();
        if (selected && await copyToClipboard(selected) && this.el.isConnected) done();
      },
    }, t('common.copy'));
    const finish = h('button', { class: 'btn on-dark compact', type: 'button', onclick: done }, t('terminal.done'));
    let path;
    const fileActions = usePath ? terminalPathActions.map(([action, key]) => h('button', {
      class: 'btn on-dark compact', type: 'button', hidden: true,
      onpointerdown: (event) => event.preventDefault(),
      onclick: () => { if (path) usePath(action, path); },
    }, t(key))) : [];
    this.el = h('div', { class: 'terminal-selection' }, output,
      h('div', { class: 'terminal-selection-actions' }, copy, ...fileActions, finish));
    this.listeners = new AbortController();
    const options = { signal: this.listeners.signal };
    document.addEventListener('selectionchange', () => {
      copy.disabled = !this.selection;
      if (usePath) {
        path = terminalPath(this.selectedText());
        for (const action of fileActions) action.hidden = !path;
      }
    }, options);
    document.addEventListener('copy', (event) => {
      if (!this.selection || !event.clipboardData) return;
      event.clipboardData.setData('text/plain', this.selectedText());
      event.preventDefault();
    }, options);

    // Both renderers size the public screen element to the terminal grid.
    const screen = term.element.querySelector('.xterm-screen');
    const { width, height } = screen.getBoundingClientRect();
    const cellWidth = width / term.cols, cellHeight = height / term.rows;
    output.style.fontFamily = fontFamily;
    output.style.fontSize = fontSize + 'px';
    output.style.fontWeight = fontWeight;
    output.style.lineHeight = cellHeight + 'px';
    output.style.width = width + 'px';
    output.style.maxHeight = height + 'px';
    this.el.style.backgroundColor = theme.background ?? '#000000';
    this.el.style.color = theme.foreground ?? '#ffffff';
    surface.append(this.el);

    const spacing = measureSpacing(output, fontWeightBold, cellWidth, 'W', 1);
    const wideSpacing = measureSpacing(output, fontWeightBold, cellWidth, '\u4e2d', 2);
    output.style.letterSpacing = spacing[0];
    this.content = h('span', { class: 'terminal-selection-content' });
    this.length = buffer.length;
    this.content.style.height = (this.length * cellHeight) + 'px';
    output.append(this.content);
    this.rows = new Map();
    this.readRow = (index) => {
      if (index >= this.length) return;
      const line = buffer.getLine(index);
      return line && selectionRow(line, theme, drawBoldTextInBrightColors);
    };
    this.renderRow = (runs, index) => renderRow(runs, index, spacing, wideSpacing, cellWidth, cellHeight, fontWeightBold);

    const scrollTop = buffer.viewportY * cellHeight;
    const renderViewport = (top) => {
      const start = Math.floor(top / cellHeight), end = Math.ceil((top + output.clientHeight) / cellHeight);
      const first = Math.max(0, start - renderThreshold), last = Math.min(this.length, end + renderThreshold);
      for (let index = first; index < last; index++) {
        if (this.rows.has(index)) continue;
        this.renderRows(Math.max(0, start - renderAhead), Math.min(this.length, end + renderAhead));
        break;
      }
    };
    renderViewport(scrollTop);
    output.scrollTop = scrollTop;
    output.addEventListener('scroll', () => renderViewport(output.scrollTop), options);
  }

  renderRows(start, end) {
    const fragment = document.createDocumentFragment();
    // Insert gaps in buffer order without moving any existing selection endpoints.
    for (let index = start; index < end; index++) {
      const existing = this.rows.get(index);
      if (existing) {
        if (fragment.firstChild) this.content.insertBefore(fragment, existing.element);
        continue;
      }
      const line = this.readRow(index);
      if (!line) break;
      const { runs, ...row } = line;
      const element = this.renderRow(runs, index);
      fragment.append(element);
      this.rows.set(index, { ...row, element });
    }
    if (fragment.firstChild) this.content.insertBefore(fragment, rowAtOrAfter(this.content.children, end));
  }

  get selection() {
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed
      && this.output.contains(selection.anchorNode) && this.output.contains(selection.focusNode)) return selection;
  }

  position(node, offset, end) {
    if (node === this.output) offset = offset ? this.content.childElementCount : 0;
    if (node === this.output || node === this.content) {
      const next = this.content.children[offset];
      const previous = this.content.children[offset - 1];
      if (end && previous) {
        const row = Number(previous.dataset.row);
        return { row, column: selectionColumn(this.rows.get(row), previous.textContent.length) };
      }
      return { row: next ? Number(next.dataset.row) : this.length, column: 0 };
    }
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const row = el.closest('[data-row]');
    const prefix = document.createRange();
    prefix.selectNodeContents(row);
    prefix.setEnd(node, offset);
    const index = Number(row.dataset.row);
    return { row: index, column: selectionColumn(this.rows.get(index), prefix.toString().length, end) };
  }

  selectedText() {
    const range = this.selection?.getRangeAt(0);
    if (!range) return '';
    return selectedBufferText((index) => this.rows.get(index) ?? this.readRow(index),
      this.position(range.startContainer, range.startOffset, false),
      this.position(range.endContainer, range.endOffset, true));
  }

  close() {
    this.listeners.abort();
    this.el.remove();
  }
}
