// The view can be docked, floating, or a portrait page. Measure the space the host
// actually gives it, including scrollbars and list zoom. Never persist temporary column choices.
const small = ['name', 'size'], medium = [...small, 'modified'];

export function observeFiles(view, minimum) {
  const { el, rows, list, bar, columns } = view;
  const size = new ResizeObserver(() => {
    const width = el.clientWidth, height = el.clientHeight;
    if (!width || !height) return;
    const short = height < 400;
    el.toggleAttribute('data-short', short);
    el.toggleAttribute('data-narrow', width < 560 && (!short || width < 440));
    const available = rows.clientWidth;
    const scale = Number(list.style.getPropertyValue('--file-scale')) || 1;
    view.details.layout(width / Math.max(1, scale), height);
    if (!available) return;
    const stacked = available < 490 && !short;
    const compact = !stacked && available < (scale > 1 ? 760 : 660);
    columns.limit(compact ? (available < 550 ? small : medium) : null);
    list.toggleAttribute('data-stacked', stacked || available < minimum.offsetWidth);
    const inset = list.getBoundingClientRect().right - rows.getBoundingClientRect().right;
    bar.style.setProperty('--files-end', Math.round(inset) + 'px');
  });
  for (const node of [el, rows, minimum]) size.observe(node);
  return size;
}
