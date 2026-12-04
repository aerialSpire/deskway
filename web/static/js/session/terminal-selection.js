import { copyText, h } from '../dom.js';
import { t } from '../i18n.js';
import { selectedBufferText, selectionColumn, selectionCopyEnds, selectionRow } from './terminal-selection-buffer.js';

function measureSpacing(output, boldWeight, cellWidth) {
  const sample = 'W'.repeat(32);
  const probes = Array.from({ length: 4 }, (_, index) => {
    const probe = h('span', {}, sample);
    probe.style.fontWeight = index & 1 ? boldWeight : 'inherit';
    probe.style.fontStyle = index & 2 ? 'italic' : 'normal';
    return probe;
  });
  output.append(...probes);
  const spacing = probes.map((probe) => (cellWidth - probe.getBoundingClientRect().width / sample.length) + 'px');
  for (const probe of probes) probe.remove();
  return spacing;
}

function renderRow(runs, index, spacing, cellWidth, cellHeight, boldWeight) {
  const el = h('span', { class: 'terminal-selection-row', 'data-row': index });
  el.style.top = (index * cellHeight) + 'px';
  for (const { style, parts } of runs) {
    const run = h('span');
    if (style) {
      const { color, background, bold, italic, underline } = style;
      run.style.color = color;
      run.style.backgroundColor = background;
      if (bold) run.style.fontWeight = boldWeight;
      if (italic) run.style.fontStyle = 'italic';
      if (underline) run.style.textDecoration = 'underline';
      run.style.letterSpacing = spacing[Number(bold) + 2 * Number(italic)];
    }
    for (const part of parts) {
      if (part.width) {
        const glyph = h('span', { class: 'terminal-selection-cell' }, part.text);
        glyph.style.width = (part.width * cellWidth) + 'px';
        run.append(glyph);
      } else {
        run.append(part.text);
      }
    }
    el.append(run);
  }
  return el;
}

export class TerminalSelection {
  constructor(surface, term, done) {
    const buffer = term.buffer.active;
    const { theme, fontFamily, fontSize, fontWeight, fontWeightBold, drawBoldTextInBrightColors } = term.options;
    const output = this.output = h('pre', { class: 'terminal-selection-text' });
    const copy = h('button', {
      class: 'btn compact', type: 'button', disabled: true,
      onpointerdown: (event) => event.preventDefault(),
      onclick: async () => {
        const selected = this.selectedText();
        if (selected && await copyText(selected) && this.el.isConnected) done();
      },
    }, t('common.copy'));
    const finish = h('button', { class: 'btn compact', type: 'button', onclick: done }, t('terminal.done'));
    this.el = h('div', { class: 'terminal-selection' }, output, h('div', { class: 'terminal-selection-actions' }, copy, finish));
    this.listeners = new AbortController();
    const options = { signal: this.listeners.signal };
    document.addEventListener('selectionchange', () => { copy.disabled = !this.selection; }, options);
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

    const spacing = measureSpacing(output, fontWeightBold, cellWidth);
    output.style.letterSpacing = spacing[0];
    const rendered = document.createDocumentFragment();
    this.rows = [];
    for (let i = 0; i < buffer.length; i++) {
      const { runs, ...row } = selectionRow(buffer.getLine(i), theme, drawBoldTextInBrightColors);
      rendered.append(renderRow(runs, i, spacing, cellWidth, cellHeight, fontWeightBold));
      this.rows.push(row);
    }
    this.copyEnds = selectionCopyEnds(this.rows);
    output.append(rendered);
    output.scrollTop = buffer.viewportY * cellHeight;
  }

  get selection() {
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed
      && this.output.contains(selection.anchorNode) && this.output.contains(selection.focusNode)) return selection;
  }

  position(node, offset, end) {
    if (node === this.output) return { row: offset, column: 0 };
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const row = el.closest('[data-row]');
    const prefix = document.createRange();
    prefix.selectNodeContents(row);
    prefix.setEnd(node, offset);
    const index = Number(row.dataset.row);
    return { row: index, column: selectionColumn(this.rows[index], prefix.toString().length, end) };
  }

  selectedText() {
    const range = this.selection?.getRangeAt(0);
    if (!range) return '';
    return selectedBufferText(this.rows, this.copyEnds,
      this.position(range.startContainer, range.startOffset, false),
      this.position(range.endContainer, range.endOffset, true));
  }

  close() {
    this.listeners.abort();
    this.el.remove();
  }
}
