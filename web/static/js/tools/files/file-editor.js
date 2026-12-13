import { fileErrorText } from '../../models/file-error.js';
import { h } from '../../core/dom.js';
import { dialog } from '../../ui/page-dialogs.js';
import { shownError } from '../../ui/dialogs.js';
import { fmtSize, t } from '../../core/i18n.js';
import { Sha256 } from '../../session/sha256.js';
import { displayName } from '../../models/file-listing.js';
import { fileButton } from '../../ui/folder-picker.js';

const LIMIT = 1024 * 1024;
const BOM = new Uint8Array([0xef, 0xbb, 0xbf]);
const encoder = new TextEncoder();

function digest(bytes) {
  const hash = new Sha256();
  hash.update(bytes);
  return hash.finish();
}

function decode(bytes) {
  const bom = BOM.every((byte, index) => bytes[index] === byte);
  const value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(bom ? BOM.length : 0));
  const endings = new Set(value.match(/\r\n|\r|\n/g));
  const eol = endings.size > 1 ? null : endings.values().next().value || '\n';
  return { bom, eol, value: value.replace(/\r\n|\r/g, '\n') };
}

function encode(value, eol, bom) {
  const body = encoder.encode(eol === '\n' ? value : value.replaceAll('\n', eol));
  if (!bom) return body;
  const data = new Uint8Array(BOM.length + body.length);
  data.set(BOM);
  data.set(body, BOM.length);
  return data;
}

export class FileEditor {
  constructor(view) { this.view = view; }

  async open(row) {
    if (!this.close()) return;
    const view = this.view;
    view.preview?.close();
    const editor = { row, manager: view.manager };
    this.editor = editor;
    try {
      if (await this.load(editor) && this.editor === editor) this.mount(editor);
    } catch (error) {
      if (this.editor === editor) {
        this.close();
        view.showNotice(fileErrorText(error, t('files.error.io')));
      }
    }
  }

  async load(editor) {
    const manager = this.view.manager;
    const content = await this.view.openContent();
    const loaded = await this.read(editor, manager, content);
    if (!loaded) return false;
    const { bytes, meta } = loaded;
    let draft;
    try { draft = decode(bytes); }
    catch (error) { this.closeHandle({ manager, meta }); throw error; }
    this.closeHandle(editor);
    Object.assign(editor, draft, { manager, meta, digest: digest(bytes) });
    return true;
  }

  async read(editor, manager, content) {
    if (this.editor !== editor || this.view.manager !== manager) return;
    let ref = editor.row.ref;
    let meta;
    try {
      meta = await manager.request('content_open', { entry: ref, purpose: 'edit' }, 'content');
    } catch (error) {
      if (error.why !== 'stale') throw error;
      let cursor;
      do {
        const listing = await manager.request('list', {
          path: ref.dir.path, sort: { by: 'name', direction: 'asc' }, hidden: true, folders_only: false, cursor,
        }, 'listing');
        const matching = listing.rows.find((row) => row.entry.name === ref.entry);
        if (matching) {
          ref = { dir: listing.dir, entry: ref.entry, stamp: matching.stamp };
          meta = await manager.request('content_open', { entry: ref, purpose: 'edit' }, 'content');
          editor.row.ref = ref;
          break;
        }
        cursor = listing.cursor;
      } while (cursor);
      if (!meta) throw error;
    }
    let loaded;
    try {
      if (this.editor !== editor || this.view.manager !== manager) return;
      if (meta.size > LIMIT) throw shownError('files.error.limit');
      const bytes = await content.bytes(meta.handle, meta.size);
      if (this.editor !== editor || this.view.manager !== manager) return;
      loaded = { bytes, meta };
      return loaded;
    } finally {
      if (!loaded) this.closeHandle({ manager, meta });
    }
  }

  closeHandle({ manager, meta }) {
    if (meta) void manager.request('content_close', { handle: meta.handle }).catch(() => {});
  }

  mount(editor) {
    const name = displayName(editor.row.entry.name);
    const lines = h('pre', { class: 'editor-lines', 'aria-hidden': 'true' });
    const status = h('p', { class: 'editor-status', role: 'status', hidden: true });
    const foot = h('div', { class: 'editor-foot' });
    const title = h('strong', {}, h('bdi', {}, name));
    const input = h('textarea', { class: 'editor-text', spellcheck: 'false', wrap: 'off', 'aria-label': name });
    input.value = editor.value;
    const go = fileButton(t('common.save'), () => this.save(editor), true);
    const stop = fileButton(t('common.close'), () => {
      const finish = () => {
        const changed = editor.changed;
        this.close({ discard: true });
        if (changed) void this.view.open(this.view.path);
      };
      if (input.value === editor.value) finish();
      else dialog(t('files.edit'), t('files.discardDraft'), [
        { label: t('common.cancel') }, { label: t('files.discard'), danger: true, run: finish },
      ]);
    });
    const update = () => {
      const before = input.value.slice(0, input.selectionStart);
      const line = 1 + (before.match(/\n/g)?.length || 0);
      const column = 1 + Array.from(before.slice(before.lastIndexOf('\n') + 1)).length;
      const count = 1 + (input.value.match(/\n/g)?.length || 0);
      if (count !== editor.linesCount) {
        lines.textContent = Array.from({ length: count }, (_, index) => index + 1).join('\n') + '\n';
        editor.linesCount = count;
      }
      const bytes = encode(input.value, editor.eol || '\n', editor.bom).length;
      go.disabled = editor.saving || bytes > LIMIT || input.value === editor.value;
      stop.disabled = !!editor.saving;
      title.replaceChildren(h('bdi', {}, name), input.value !== editor.value ? ' · ' + t('files.editorModified') : '');
      foot.replaceChildren(h('span', {}, editor.bom ? 'UTF-8 BOM' : 'UTF-8'),
        h('span', {}, editor.eol === '\r\n' ? 'CRLF' : editor.eol === '\r' ? 'CR' : editor.eol ? 'LF' : t('files.mixedEol')),
        h('span', {}, t('files.editorPosition', { line, column })),
        h('span', {}, fmtSize(bytes)));
      if (bytes > LIMIT) notify(t('files.error.limit'));
      else if (status.textContent === t('files.error.limit')) notify('');
    };
    const notify = (message) => {
      status.textContent = message;
      status.hidden = !message;
    };
    input.addEventListener('input', update);
    input.addEventListener('keyup', update);
    input.addEventListener('click', update);
    input.addEventListener('select', update);
    input.addEventListener('scroll', () => { lines.scrollTop = input.scrollTop; });
    input.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!go.disabled) void this.save(editor);
      }
    });
    const find = fileButton(t('files.search'), () => {
      search.hidden = !search.hidden;
      if (!search.hidden) searchInput.focus();
    });
    const searchInput = h('input', { class: 'input', type: 'search', 'aria-label': t('files.search') });
    const search = h('form', { class: 'editor-search', hidden: true, onsubmit: (event) => {
      event.preventDefault();
      if (!searchInput.value) return;
      const offset = input.value.indexOf(searchInput.value, input.selectionEnd);
      const index = offset < 0 ? input.value.indexOf(searchInput.value) : offset;
      if (index < 0) return;
      input.focus();
      input.setSelectionRange(index, index + searchInput.value.length);
      update();
    } }, searchInput, h('button', { class: 'btn compact', type: 'submit' }, t('files.search')));
    editor.el = h('section', { class: 'editor', 'aria-label': name },
      h('div', { class: 'editor-bar' }, title, find, stop, go), search, status,
      h('div', { class: 'editor-body' }, lines, input), foot);
    Object.assign(editor, { input, update, notify });
    this.view.el.classList.add('editing');
    this.view.el.append(editor.el);
    update();
    input.focus();
  }

  async save(editor, overwrite, eol = editor.eol) {
    if (editor.saving || this.editor !== editor) return;
    if (eol === null) {
      dialog(t('files.mixedEol'), t('files.chooseEol'), [
        { label: t('common.cancel') },
        { label: 'LF', run: () => this.save(editor, overwrite, '\n') },
        { label: 'CRLF', run: () => this.save(editor, overwrite, '\r\n') },
      ]);
      return;
    }
    const draft = editor.input.value;
    const bytes = encode(draft, eol, editor.bom);
    if (bytes.length > LIMIT) return;
    editor.saving = true;
    editor.notify('');
    editor.update();
    try {
      const manager = this.view.manager;
      const content = await this.view.openContent();
      if (editor.manager !== manager) {
        const loaded = await this.read(editor, manager, content);
        if (!loaded) return;
        // A manager's revision only applies to its own handles.
        if (editor.digest !== digest(loaded.bytes)) loaded.meta.revision = editor.meta.revision;
        this.closeHandle(editor);
        Object.assign(editor, { manager, meta: loaded.meta });
        overwrite = undefined;
      }
      const reply = await content.save(editor.meta.handle, bytes, editor.meta.revision, overwrite);
      if (this.editor !== editor) return;
      if (reply.t === 'text_changed') {
        dialog(t('files.editorChanged'), t('files.editorChangedText'), [
          { label: t('common.cancel') },
          { label: t('files.reloadText'), run: async () => {
            try {
              if (!await this.load(editor) || this.editor !== editor) return;
              editor.input.value = editor.value;
              editor.update();
            } catch (error) { editor.notify(fileErrorText(error, t('files.error.io'))); }
          } },
          { label: t('files.saveAnyway'), danger: true, run: () => this.save(editor, reply.revision, eol) },
        ]);
      } else {
        editor.meta.revision = reply.revision;
        editor.digest = digest(bytes);
        editor.value = draft;
        editor.eol = eol;
        editor.changed = true;
        editor.notify(t('files.editorSaved'));
      }
    } catch (error) {
      if (this.editor === editor) editor.notify(fileErrorText(error, t('files.error.io')));
    } finally {
      editor.saving = false;
      editor.update();
    }
  }

  close({ discard = false } = {}) {
    const editor = this.editor;
    if (!editor) return true;
    if (!discard && (editor.saving || (editor.input && editor.input.value !== editor.value))) return false;
    this.editor = null;
    this.view.el.classList.remove('editing');
    editor.el?.remove();
    this.closeHandle(editor);
    return true;
  }
}
