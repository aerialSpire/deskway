import { fileErrorText } from '../../models/file-error.js';
import { h } from '../../core/dom.js';
import { dialog, formDialog } from '../../ui/page-dialogs.js';
import { shownError } from '../../ui/dialogs.js';
import { dateTimeText, fmtSize, t } from '../../core/i18n.js';
import { chooseDownload } from '../../session/download-file.js';
import { decodeName, displayName, safeText } from '../../models/file-listing.js';
import { folderPicker } from '../../ui/folder-picker.js';
import { conflictDialog } from '../../ui/transfer-list.js';

const terminal = new Set(['done', 'partial', 'failed', 'cancelled']);
const refs = (rows) => rows.map((row) => row.ref);
const enumError = (error) => fileErrorText(error, /^[a-z_]+$/.test(error.message) ? t('files.error.' + error.message) : error.message);

export class FileActions {
  constructor(view) { this.view = view; }

  get manager() { return this.view.manager; }

  async run(label, op, onUpdate, signal) {
    const view = this.view;
    const manager = this.manager;
    let job;
    let cancelled = false;
    let interrupt;
    const cancel = () => {
      cancelled = true;
      interrupt?.();
      if (job !== undefined) void manager.request('job_cancel', { job }).catch(() => {});
    };
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    const task = view.transfers.operation(label, cancel);
    const problems = [];
    task.update(t('common.loading'));
    try {
      ({ job } = await manager.request('job_start', { op }, 'job_started'));
      if (cancelled) cancel();
      for (;;) {
        const update = await manager.request('job_next', { job }, 'job_update');
        const { counts, state } = update;
        const progress = t('files.jobProgress', { n: counts.items, size: fmtSize(counts.bytes),
          skipped: counts.skipped, failed: counts.failed });
        for (const issue of update.issues || []) {
          if (problems.length < 3) problems.push(t('files.jobIssue', { name: safeText(issue.name || ''), why: t('files.error.' + issue.why) }));
        }
        const detail = [progress, ...problems].join(' · ');
        if (!cancelled) await onUpdate?.(update);
        if (terminal.has(state)) {
          task.finish([t('files.jobState.' + state), detail, update.why && !problems.length
            ? t('files.error.' + update.why) : ''].filter(Boolean).join(' · '), state === 'done' ? 'ok' : state === 'cancelled' ? 'muted' : 'bad');
          return update;
        }
        task.update(detail);
        if (!update.conflict) await new Promise((resolve) => setTimeout(resolve, 20));
        if (update.conflict && !cancelled) {
          const conflict = update.conflict;
          const choice = await new Promise((resolve) => {
            const overlay = conflictDialog({
              name: safeText(conflict.name),
              details: [
                conflict.changed && t('files.conflictChanged'),
                t('files.conflictKinds', { incoming: t('files.kind.' + conflict.incoming), existing: t('files.kind.' + conflict.existing) }),
                conflict.size !== undefined && fmtSize(conflict.size),
                conflict.modified_ms !== undefined && dateTimeText(conflict.modified_ms),
              ].filter(Boolean),
              choices: conflict.choices,
              many: true,
              answer: (choice, rest) => resolve({ choice, rest }),
            });
            let observer;
            interrupt = () => {
              observer?.disconnect();
              overlay.remove();
              resolve(null);
            };
            if (overlay.parentElement) {
              observer = new MutationObserver(() => {
                if (!overlay.isConnected) { observer.disconnect(); resolve(null); }
              });
              observer.observe(overlay.parentElement, { childList: true });
            }
          });
          interrupt = null;
          if (!choice && !cancelled) cancel();
          if (choice && !cancelled) await manager.request('job_answer', { job, seq: conflict.seq, ...choice });
        }
      }
    } catch (error) {
      cancel();
      task.finish(enumError(error), 'bad');
      return null;
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }

  async mutate(label, op) {
    const path = this.view.path;
    const result = await this.run(label, op);
    if (result && path) await this.view.refreshFolder(path);
    return result;
  }

  async pick(kind, rows) {
    const title = t('files.' + kind + 'To');
    const dir = await folderPicker(this.manager, {
      title, path: this.view.dir?.path, accept: t('files.' + kind + 'Here'), space: (volume) => this.view.space(volume),
    });
    if (dir) void this.mutate(title, { kind, entries: refs(rows), target: dir });
  }

  async remove(rows) {
    try {
      const { items } = await this.manager.request('inspect', { entries: refs(rows) }, 'inspected');
      const trash = items.filter((item) => item.trash).map((item) => item.entry);
      const permanentOnly = items.filter((item) => !item.trash).map((item) => item.entry);
      if (!trash.length) return this.permanent(refs(rows));
      const label = t(this.view.device?.machine?.os === 'macos' ? 'files.moveToTrash' : 'files.moveToRecycle');
      const selection = h('ul', { class: 'files-delete-items' }, rows.map((row) =>
        h('li', {}, h('bdi', {}, displayName(row.entry.name)))));
      const body = h('div', {}, selection,
        h('p', {}, t(trash.length ? 'files.trashPrompt' : 'files.permanentPrompt')),
        trash.length && permanentOnly.length ? h('p', {}, t('files.trashUnsupported', {
          names: permanentOnly.map((entry) => displayName(entry.entry)).join(', '),
        })) : null);
      dialog(t('files.delete'), body, [
        { label: t('common.cancel') },
        { label: t('files.deletePermanent'), danger: true, run: () => this.permanent(refs(rows)) },
        ...(trash.length ? [{ label, primary: true, run: async () => {
          await this.mutate(label, { kind: 'delete', entries: trash, mode: 'trash' });
          if (permanentOnly.length) this.permanent(permanentOnly);
        } }] : []),
      ]);
    } catch (error) { this.view.showNotice(fileErrorText(error)); }
  }

  permanent(entries) {
    const label = t('files.deletePermanent');
    dialog(label, h('div', {},
      h('p', {}, t('files.permanentPrompt')),
      h('ul', { class: 'files-delete-items' }, entries.map((entry) => h('li', {}, h('bdi', {}, displayName(entry.entry))))),
    ), [
      { label: t('common.cancel') },
      { label, danger: true, run: () => this.mutate(label, { kind: 'delete', entries, mode: 'permanent' }) },
    ]);
  }

  zip(rows) {
    const dir = this.view.dir || rows[0].ref.dir;
    const base = rows.length === 1 ? decodeName(rows[0].entry.name).value : null;
    const name = h('input', { class: 'input', required: true, value: base ? base + '.zip' : t('files.archiveName') });
    const title = t('files.compress');
    formDialog(title, null, [h('label', { class: 'field-label' }, t('common.name'), name)], title, () => {
      const file = name.value;
      if (!file.toLowerCase().endsWith('.zip')) throw shownError('files.zipExtension');
      return () => this.mutate(title, { kind: 'zip', entries: refs(rows), target: dir, name: file });
    });
    name.select();
  }

  async extract(row) {
    try {
      const { revision, items, bytes } = await this.manager.request('archive_info', { entry: row.ref }, 'archive_info');
      const name = h('input', { class: 'input', value: displayName(row.entry.name).replace(/\.zip$/i, '') });
      const here = h('input', { type: 'checkbox', onchange: () => { name.disabled = here.checked; } });
      const title = t('files.extract');
      formDialog(title, t('files.archiveEstimate', { n: items, size: fmtSize(bytes) }), [
        h('label', { class: 'field-label' }, t('files.extractFolder'), name),
        h('label', {}, here, ' ', t('files.extractHere')),
      ], title, () => {
        if (!here.checked && !name.value) throw shownError('files.error.invalid_name');
        return () => this.mutate(title, { kind: 'extract', entry: row.ref, revision,
          target: row.ref.dir, new_folder: here.checked ? undefined : name.value });
      });
    } catch (error) { this.view.showNotice(fileErrorText(error)); }
  }

  async download(rows) {
    const view = this.view;
    const [row] = rows;
    if (rows.length === 1 && row.entry.kind === 'file') {
      view.download(row.entry, row.ref.dir.path, row.ref.stamp);
      return;
    }
    const name = rows.length === 1 ? displayName(row.entry.name) + '.zip' : t('files.archiveName');
    let reader;
    let sink;
    let cancelled = false;
    let task;
    try {
      const target = await chooseDownload(name);
      task = view.transfers.operation(name, () => { cancelled = true; void reader?.cancel().catch(() => {}); }, '', { direction: 'download' });
      task.update(t('common.loading'));
      sink = await target.open();
      reader = view.content.zip(refs(rows));
      let bytes = 0;
      while (!cancelled) {
        const { value, done } = await reader.read();
        if (done) break;
        await sink.write(value);
        bytes += value.length;
        task.update(fmtSize(bytes));
      }
      if (cancelled) {
        await sink.abort();
        task.finish(t('files.transfer.cancelled'), 'muted');
      } else {
        const actions = await sink.close();
        task.finish(t('files.jobState.done'), 'ok', { ...actions, size: bytes });
      }
    } catch (error) {
      await reader?.cancel().catch(() => {});
      await sink?.abort().catch(() => {});
      if (error.name === 'AbortError' || cancelled) {
        task?.finish(t('files.transfer.cancelled'), 'muted');
        return;
      }
      if (task) task.finish(enumError(error), 'bad');
      else view.showNotice(enumError(error));
    } finally { reader?.releaseLock(); }
  }
}
