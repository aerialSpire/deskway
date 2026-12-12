// The side gutters beside a terminal's text, painted with the background of each row's first and
// last cell so full-width backgrounds reach the pane edge. This reads the DOM renderer's row
// element and palette classes; it does nothing with a renderer that has no `.xterm-rows`.
import { h } from '../../../core/dom.js';

function terminalGutterColor(slot, cell) {
  const inverse = cell?.isInverse();
  let palette = '', background = '';
  if (inverse && cell.isFgDefault()) {
    // The DOM renderer uses this palette entry for the default foreground under inverse video.
    palette = 'xterm-bg-257';
  } else if (cell && (inverse || !cell.isBgDefault())) {
    const color = inverse ? cell.getFgColor() : cell.getBgColor();
    if (inverse ? cell.isFgRGB() : cell.isBgRGB()) background = `#${color.toString(16).padStart(6, '0')}`;
    else palette = `xterm-bg-${color}`;
  }
  if (slot.className !== palette) slot.className = palette;
  slot.style.backgroundColor = background;
}

export function paintTerminalGutters(term) {
  if (!term.element.querySelector('.xterm-rows')) return;
  const [left, right] = ['start', 'end'].map((edge) => h('div', {
    class: 'terminal-gutter', 'data-edge': edge, 'aria-hidden': 'true',
  }));
  term.element.querySelector('.xterm-screen').append(left, right);
  const cell = term.buffer.active.getNullCell();
  term.onRender(({ start, end }) => {
    if (left.childElementCount !== term.rows) {
      for (const edge of [left, right]) edge.replaceChildren(...Array.from({ length: term.rows }, () => h('span')));
      start = 0;
      end = term.rows - 1;
    }
    const buffer = term.buffer.active;
    const last = term.cols - 1;
    for (let y = start; y <= end; y++) {
      const line = buffer.getLine(buffer.viewportY + y);
      terminalGutterColor(left.children[y], line?.getCell(0, cell));
      const lastCell = line?.getCell(last, cell);
      // A wide glyph's background is set on the cell where it begins.
      terminalGutterColor(right.children[y], last > 0 && lastCell?.getWidth() === 0 ? line.getCell(last - 1, cell) : lastCell);
    }
  });
}
