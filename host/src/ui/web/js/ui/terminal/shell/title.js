export function paneTitle(row, mode, home, windows) {
  if (mode !== 'cwd') {
    const programTitle = row?.title !== row?.shell ? row.title : '';
    return { text: row?.custom_name || programTitle || row?.status?.plugin || '' };
  }
  if (!row?.cwd) return { text: row?.custom_name || '' };

  const native = (path) => windows ? path.replaceAll('/', '\\') : path;
  const compare = (path) => windows ? path.toLowerCase() : path;
  const path = native(row.cwd);
  const separator = windows ? '\\' : '/';
  let root = native(home ?? '');
  while (root.endsWith(separator) && root.length > 1) root = root.slice(0, -1);
  const prefix = root.endsWith(separator) ? root : root + separator;
  let text = path;
  if (root && (compare(path) === compare(root) || compare(path) === compare(prefix))) text = '~';
  else if (root && compare(path).startsWith(compare(prefix))) text = '~' + separator + path.slice(prefix.length);
  return { text, path };
}

export function fitDirectory(path, width, measure) {
  if (measure(path) <= width) return path;
  const chars = Array.from(path);
  let suffix = '';
  for (let i = chars.length - 1; i >= 0; i--) {
    const candidate = chars[i] + suffix;
    if (measure('…' + candidate) > width) break;
    suffix = candidate;
  }
  return '…' + suffix;
}

let textMeasure;
export function textWidthFor(element) {
  textMeasure ??= document.createElement('canvas').getContext('2d');
  const { fontWeight, fontSize, fontFamily } = getComputedStyle(element);
  textMeasure.font = `${fontWeight} ${fontSize} ${fontFamily}`;
  return (text) => textMeasure.measureText(text).width;
}

// Pane titles and group headers use the same editor and composition-safe keyboard handling.
export function inlineRename(h, label, { value, maxLength, name, prefix, submit, done, saveOnBlur = true }) {
  const field = h('input', { type: 'text', class: 'input', maxlength: maxLength, 'aria-label': name, value });
  let editing = true;
  label.removeAttribute('title');
  label.classList.add('editing');
  label.replaceChildren(...(prefix ? [prefix, field] : [field]));
  function finish(save, interactive) {
    if (!editing) return;
    editing = false;
    label.classList.remove('editing');
    if (save) submit(field.value);
    done(interactive);
  }
  if (saveOnBlur) field.onblur = () => finish(true, true);
  field.onkeydown = (event) => {
    if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key === 'Enter', true);
  };
  return { field, cancel: () => finish(false, false) };
}
