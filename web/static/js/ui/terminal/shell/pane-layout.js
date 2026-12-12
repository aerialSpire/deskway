import { byId as $, h } from '../../../core/dom.js';
import { clampRatio, leaves, paneDivider, paneInDirection } from './layout.js';
import { dragDivider } from '../../split-divider.js';
import { playOnce } from './tabs.js';

export function paneLayout({ pane, change, zoom, empty }) {
  const paneArea = $('pane-area');
  const slot = $('panes');
  let visibleTree, shownTab, drawn;

  function holdPaneWidth(held) {
    if (held === paneArea.hasAttribute('data-sidebar-motion')) return;
    if (held) paneArea.style.setProperty('--held-panes-width', `${$('panes').getBoundingClientRect().width}px`);
    else paneArea.style.removeProperty('--held-panes-width');
    paneArea.toggleAttribute('data-sidebar-motion', held);
  }

  function splitView(tree, tab, path = []) {
    if (typeof tree === 'string') {
      const { el } = pane(tree);
      // A pane that was in a split keeps that share; alone again, it fills its place.
      el.style.flex = '';
      return el;
    }
    const first = splitView(tree.first, tab, [...path, 'first']);
    const second = splitView(tree.second, tab, [...path, 'second']);
    const seam = h('div', { class: 'gap' });
    const root = h('div', { class: 'split ' + tree.direction }, first, seam, second);
    function resize(ratio) {
      first.style.flex = String(ratio);
      second.style.flex = String(1 - ratio);
    }
    resize(tree.ratio);
    dragDivider(seam, {
      axis: tree.direction === 'right' ? 'x' : 'y',
      move(event) {
        const rect = root.getBoundingClientRect();
        const ratio = clampRatio(tree.direction === 'right' ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height);
        resize(ratio);
        return ratio;
      },
      finish: (ratio) => change({ type: 'resize', id: tab.id, path, ratio }),
    });
    return root;
  }

  return {
    holdPaneWidth,
    neighbor: (tab, direction) => pane(paneInDirection(tab.tree, tab.focus, direction)),
    resize(tab, direction) {
      const divider = paneDivider(tab.tree, tab.focus, direction);
      if (!divider) return false;
      const ratio = clampRatio(divider.ratio + (direction === 'left' || direction === 'up' ? -.05 : .05));
      if (ratio === divider.ratio) return false;
      change({ type: 'resize', id: tab.id, path: divider.path, ratio });
      return true;
    },
    clear() { slot.replaceChildren(); },
    begin(tab) {
      const zoomChange = zoom.begin(tab, tab?.id === shownTab);
      return { tree: zoom.tree(tab), zoomChange };
    },
    render(tab, view, zoomChange) {
      const ids = tab ? leaves(view) : [];
      if (!drawn || visibleTree !== view || ids.some((id) => !slot.contains(pane(id)?.el))) {
        visibleTree = view;
        slot.replaceChildren(...(tab ? [splitView(view, tab)] : empty ? [empty] : []));
        if (drawn && tab && tab.id !== shownTab) playOnce(slot.firstElementChild, 'arriving', 'panes-in');
      }
      zoom.finish(slot.firstElementChild, zoomChange);
      shownTab = tab?.id;
      drawn = true;
    },
  };
}
