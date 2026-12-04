// The default ANSI palette and colour cube used by xterm.
const ansi = [
  '#2e3436', '#cc0000', '#4e9a06', '#c4a000', '#3465a4', '#75507b', '#06989a', '#d3d7cf',
  '#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec',
];
const names = [
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite',
];
const levels = [0, 95, 135, 175, 215, 255];
const rgb = (color) => '#' + color.toString(16).padStart(6, '0');
const palette = [
  ...ansi,
  ...levels.flatMap((r) => levels.flatMap((g) => levels.map((b) => rgb((r << 16) | (g << 8) | b)))),
  ...Array.from({ length: 24 }, (_, i) => rgb((8 + i * 10) * 0x010101)),
];

function paletteColor(theme, index) {
  return (index < 16 ? theme[names[index]] : theme.extendedAnsi?.[index - 16]) ?? palette[index];
}

function cellStyle(cell, theme, bright) {
  if (cell.isAttributeDefault()) return null;
  const bold = !!cell.isBold(), italic = !!cell.isItalic(), underline = !!cell.isUnderline();
  const inverse = cell.isInverse();
  let fg = inverse ? cell.getBgColor() : cell.getFgColor();
  const bg = inverse ? cell.getFgColor() : cell.getBgColor();
  if (bright && bold && fg >= 0 && fg < 8 && !(inverse ? cell.isBgRGB() : cell.isFgRGB())) fg += 8;
  let color = fg < 0 ? (inverse ? theme.background ?? '#000000' : '')
    : (inverse ? cell.isBgRGB() : cell.isFgRGB()) ? rgb(fg) : paletteColor(theme, fg);
  const background = bg < 0 ? (inverse ? theme.foreground ?? '#ffffff' : '')
    : (inverse ? cell.isFgRGB() : cell.isBgRGB()) ? rgb(bg) : paletteColor(theme, bg);
  if (cell.isDim()) color = 'color-mix(in srgb, ' + (color || 'currentColor') + ' 50%, transparent)';
  if (cell.isInvisible()) color = 'transparent';
  return { color, background, bold, italic, underline };
}

export function selectionRow(line, theme, bright) {
  const runs = [], fixed = [];
  let text = '', run, part, cell;
  for (let col = 0; col < line.length;) {
    cell = line.getCell(col, cell);
    const width = cell.getWidth();
    const chars = cell.getChars() || ' ';
    const style = cellStyle(cell, theme, bright);
    const key = JSON.stringify(style);
    if (!run || run.key !== key) {
      run = { key, style, parts: [] };
      runs.push(run);
      part = null;
    }
    // Keep wide cells and variable-advance glyphs on the grid. Ordinary monospace
    // text stays in a single text node per run.
    if (width !== 1 || !/^[ -~]$/.test(chars)) {
      const glyph = { text: chars, offset: text.length, column: col, width };
      fixed.push(glyph);
      run.parts.push(glyph);
      part = null;
    } else {
      if (!part) {
        part = { text: '' };
        run.parts.push(part);
      }
      part.text += chars;
    }
    text += chars;
    col += width;
  }
  return { text, runs, fixed, wrapped: line.isWrapped, emptyLastCell: cell?.getCode() === 0 && cell.getWidth() === 1 };
}

// Offsets in a DOM text selection are UTF-16 offsets. Wide and combined
// characters are indivisible terminal cells, even if a selection splits one.
export function selectionColumn(row, offset, end = false) {
  let adjustment = 0;
  for (const glyph of row.fixed) {
    if (offset <= glyph.offset) break;
    if (offset < glyph.offset + glyph.text.length) return glyph.column + (end ? glyph.width : 0);
    adjustment += glyph.width - glyph.text.length;
  }
  return offset + adjustment;
}

function textOffset(row, column) {
  let adjustment = 0;
  for (const glyph of row.fixed) {
    if (column <= glyph.column) break;
    adjustment += glyph.text.length - glyph.width;
  }
  return column + adjustment;
}

export function selectionCopyEnds(rows) {
  const ends = Array(rows.length);
  let trimming = true;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i], next = rows[i + 1];
    if (!next?.wrapped) trimming = true;
    let end = row.text.length;
    // A wide glyph wrapping at the right margin leaves an unused cell behind.
    if (next?.wrapped && next.fixed[0]?.column === 0 && next.fixed[0].width === 2 && row.emptyLastCell) end--;
    if (trimming) {
      while (end > 0 && row.text[end - 1] === ' ') end--;
      trimming = end === 0;
    }
    ends[i] = end;
  }
  return ends;
}

export function selectedBufferText(rows, ends, start, end) {
  const text = [];
  for (let i = start.row; i <= end.row && i < rows.length; i++) {
    const row = rows[i];
    if (i > start.row && !row.wrapped) text.push('\n');
    const from = i === start.row ? textOffset(row, start.column) : 0;
    const to = i === end.row ? Math.min(ends[i], textOffset(row, end.column)) : ends[i];
    text.push(row.text.slice(from, to));
  }
  return text.join('');
}
