import { svg } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { computerIcon } from '../../ui/controls.js';
import { rowState, updateState } from '../../ui/computer-status.js';

export const portraitMenu = { className: 'menu-scroll terminal-portrait-menu', keyboard: true };

// null follows the whole inventory, including arrivals. An empty selection shows nothing.
export function listFilter({ computers, changed }) {
  let selected = null;
  const shows = id => !selected || selected.has(id);
  const shown = () => computers().filter(({ id }) => shows(id));
  const active = () => computers().some(({ id }) => !shows(id));
  const all = Symbol();
  function toggle(id) {
    if (id === all) selected = active() ? null : new Set();
    else {
      selected = new Set(shown().map(computer => computer.id));
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      if (!active()) selected = null;
    }
    changed();
  }
  return {
    shows, shown, active,
    reset(id) { selected = id == null ? null : new Set([id]); },
    items(item) {
      const choice = (key, name, computer) => item(name, () => toggle(key), {
        key, stayOpen: true, attrs: { 'data-filter-choice': true }, pressed: computer ? shows(key) : !active(), leading: svg(computerIcon(computer)),
        side: computer && (slot => updateState(slot, rowState(computer, { compact: false }))),
      });
      return [choice(all, t('terminal.allComputers')), ...computers().map(c => choice(c.id, c.name, c))];
    },
  };
}
