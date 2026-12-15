import { t } from '../../core/i18n.js';
import { copyToClipboard } from '../../ui/clipboard.js';
import { toast } from '../../ui/toast.js';
import { decodeName, entryActions } from '../../models/file-listing.js';
import { sendToComputer } from './file-relay.js';

// The clipboard belongs to one live file manager. Never put remote references in the OS clipboard.
export class FileCommands {
  constructor(view) { this.view = view; }

  copyPath(dir, name, button) {
    return this.view.withPath(dir, name, async path => {
      if (!await copyToClipboard(path) || !button?.isConnected) return;
      button.setAttribute('data-copied', '');
      setTimeout(() => button.removeAttribute('data-copied'), 1500);
    });
  }

  downloadable(rows) {
    const v = this.view;
    return v.transferable(rows) && (rows.length === 1 && rows[0].entry.kind === 'file' ? v.transfers.ready : v.content?.ready);
  }

  stage(kind, rows) {
    const v = this.view;
    if (!v.ready || !v.transferable(rows)) return;
    this.pending = { kind, entries: rows.map(row => row.ref) };
    toast(t(kind === 'move' ? 'files.cutCount' : 'files.copyCount', { n: rows.length }), 1500);
  }

  get canPaste() {
    const v = this.view;
    return !!this.pending && v.ready && !!v.dir && !v.query && !v.roots && !this.pasting && !v.queue;
  }

  async paste() {
    if (!this.canPaste) return;
    const v = this.view, pending = this.pending;
    this.pasting = true;
    try {
      const result = await v.actions.mutate(t('files.' + pending.kind + 'To'), { ...pending, target: v.dir });
      if (result?.state === 'done' && pending.kind === 'move' && this.pending === pending) this.pending = null;
    } finally { this.pasting = false; }
  }

  nativeItems(item, row) {
    const v = this.view;
    return [
      v.openable(row) && item(t('files.openDefault'), () => v.openFile(row, { action: 'native' })),
      row?.ref && v.localFileBrowser && item(t('files.revealLocal'), () => v.openFile(row, { action: 'reveal' })),
    ];
  }

  // Both ⋯ and the pointer menu operate on the selected set only when the hit belongs to it.
  items(item, separator, row, entry, open) {
    const v = this.view, ref = row?.ref;
    const selection = v.selectedRows();
    const rows = ref && selection.includes(row) ? selection : [row];
    const single = rows.length === 1;
    const actions = entryActions(entry);
    const valid = ref && v.transferable(rows);
    const archive = entry.kind === 'file' && /[.]zip$/i.test(decodeName(entry.name).value || '');
    return [
      single && actions.includes('open') && item(t('files.open'), open),
      single && row?.preview && v.workspace && item(t('files.preview'), () => v.openFile(row, { action: 'preview' })),
      single && ref && v.editable(row) && item(t('files.edit'), () => v.editor.open(row)),
      ...(single ? this.nativeItems(item, row) : []),
      single && ref && entry.kind === 'folder' && v.terminals && item(t('files.terminalHere'), () => v.withPath(ref.dir, entry.name, v.terminals.openIn)),
      separator(),
      ref && this.downloadable(rows) && item(t('files.download'), () => v.actions.download(rows)),
      valid && v.content?.ready && item(t('files.send'), () => sendToComputer(v, rows)),
      separator(),
      valid && item(t('files.cut'), () => this.stage('move', rows)),
      valid && item(t('common.copy'), () => this.stage('copy', rows)),
      single && ref && item(t('files.copyPath'), () => this.copyPath(ref.dir, entry.name)),
      valid && item(t('files.moveTo'), () => v.actions.pick('move', rows)),
      valid && item(t('files.copyTo'), () => v.actions.pick('copy', rows)),
      single && actions.includes('rename') && item(t('common.rename'), () => v.nameDialog(ref?.dir.path ?? v.path, entry, ref)),
      valid && item(t('files.compress'), () => v.actions.zip(rows)),
      single && ref && archive && item(t('files.extract'), () => v.actions.extract(row)),
      separator(),
      ref && actions.includes('delete') && item(t('files.delete'), () => v.actions.remove(rows), { danger: true }),
    ];
  }

  key(event) {
    const v = this.view;
    if (!v.ready || v.queue || event.shiftKey || (event.altKey && (event.ctrlKey || event.metaKey))) return false;
    const rows = v.selectedRows(), [first] = rows;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (key === 'v' && this.canPaste) void this.paste();
      else if ((key === 'c' || key === 'x') && v.transferable(rows)) this.stage(key === 'c' ? 'copy' : 'move', rows);
      else return false;
    } else if (event.altKey && key === 'arrowup' && v.path?.length) v.open(v.path.slice(0, -1));
    else if (event.altKey) return false;
    else if (key === 'f5' && v.path) v.open(v.path);
    else if (key === 'delete' && first) v.actions.remove(rows);
    else if (key === 'f2' && rows.length === 1) v.nameDialog(first.ref.dir.path, first.entry, first.ref);
    else return false;
    return true;
  }
}
