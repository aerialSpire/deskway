// Named layouts, from the account menu's Layouts: the saved ones, each opened by its name and renamed or removed under
// its ⋯, and the workspace's current arrangement saved under a name (models/named-layouts.js, kept by saved.js).
import { h, svg } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { emptyState, entryOpen, iconButton, ICONS, listRow } from '../../ui/controls.js';
import { dropdown } from '../../ui/menu.js';
import { closeDialogs, dialog, nameDialog } from '../../ui/page-dialogs.js';
import { toast } from '../../ui/toast.js';
import { state } from '../app/state.js';
import { readLayouts, readWorkspace, saveLayouts } from './saved.js';
import { renamed, withLayout, without } from '../../models/named-layouts.js';
import { openLayout } from './open.js';

const MAX_NAME = 40;

export function showLayouts() {
  const account = state.me.user;
  const rows = readLayouts(account).map((named) => {
    const menu = dropdown(`layout:${named.name}`, iconButton(ICONS.more, { 'aria-label': t('computer.menu', { name: named.name }), 'data-keyboard-focus': true }),
      (item) => [
        item(t('common.rename'), () => nameDialog(t('layouts.renameTitle'), t('common.name'), named.name,
          async (name) => keep(account, renamed(readLayouts(account), named.name, name)), { maxLength: MAX_NAME }), { leading: svg(ICONS.rename) }),
        item(t('common.remove'), () => { saveLayouts(account, without(readLayouts(account), named.name)); showLayouts(); },
          { danger: true, leading: svg(ICONS.remove) }),
      ], { keyboard: true });
    return listRow({ icon: ICONS.layouts, attrs: { 'data-layout-name': named.name }, end: menu.el,
      name: entryOpen(named.name, () => { closeDialogs(); void openLayout(named); }) });
  });
  dialog(t('layouts.title'), rows.length ? h('div', { class: 'list layouts' }, rows) : emptyState(t('layouts.none')), [
    { label: t('common.close') },
    // The arrangement the workspace saved last (it saves each change): its landscape tabs and the views in them.
    { label: t('layouts.save'), primary: true, run: () => nameDialog(t('layouts.saveTitle'), t('common.name'), '',
      async (name) => keep(account, withLayout(readLayouts(account), name, readWorkspace(account).workspace)), { maxLength: MAX_NAME }) },
  ]);
}

// Null: the name is another layout's already.
function keep(account, layouts) {
  if (!layouts) return false;
  saveLayouts(account, layouts);
  toast(t('layouts.saved'));
  return true;
}
