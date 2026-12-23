// What the shared clipboard shows (clipboard.js holds its state and speaks to the computer):
// the toolbar's “Clipboard” button and its panel, and the note offering paste or showing progress. What the
// computer copied waits there, marked on the button, until the person takes it.
//
// Public surface: button, progress (the note), update(), buildPanel(), noteSoon(), drawNote(),
// destroy().
import { h, openFilePicker, svg } from '../../core/dom.js';
import { t, fmtSize, filesText } from '../../core/i18n.js';
import { CAPS } from '../../core/proto.js';
import { ClipboardNote, SHOW_AFTER, percent } from '../../ui/progress.js';
import { ICONS } from '../../ui/controls.js';
import { nameTool, toolButton } from '../../ui/tool-button.js';
import { isProxied } from '../../models/device-kind.js';

export class ClipboardUi {
  constructor(clip, s) {
    this.clip = clip;
    this.s = s;
    this.progress = new ClipboardNote(s.stack);
    this.button = toolButton({ icon: ICONS.clipboard, 'aria-pressed': 'false', onclick: () => s.toolbar.togglePanel('clip') });
  }

  // ---- the toolbar button and the panel ----

  // The button and an open panel say what is true now.
  update() {
    this.syncButton();
    this.s.toolbar.refreshPanel('clip');
  }

  syncButton() {
    const { news, mode } = this.clip;
    const shared = mode === 'shared';
    const badge = news ? h('span', { class: 'tool-badge' }, String(news)) : null;
    this.button.replaceChildren(svg(ICONS.clipboard), badge ?? '');
    this.button.toggleAttribute('data-on', shared);
    nameTool(this.button, mode === 'here' ? 'clip.name' : shared ? (news ? 'tb.clipLabelOnNew' : 'tb.clipLabelOn') : 'tb.clipLabelOff', 'clip.name');
  }

  // What the computer copied, in a few words.
  describe(rc) {
    if (rc.text) return t('clip.text', { size: fmtSize(rc.text.size || 0) });
    if (rc.image) return `${t('clip.image', { size: rc.image.w ? `${rc.image.w}×${rc.image.h}` : '' }).trim()}${rc.image.size ? ` · ${fmtSize(rc.image.size)}` : ''}`;
    if (!rc.files.length) return t('clip.folder');
    const total = rc.files.reduce((n, f) => n + (f.s || 0), 0);
    return `${filesText(rc.files.map((f) => f.n))} · ${fmtSize(total)}`;
  }

  filePicker() {
    const picker = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { this.s.transfer.send(picker.files); picker.value = ''; } });
    return picker;
  }

  sharingControls() {
    const clip = this.clip;
    const rc = clip.remote;
    // The computer's setting, which a phone or tablet reached through it follows.
    const follows = isProxied(this.s.device);
    const sw = !follows && h('button', { class: 'switch', role: 'switch', 'aria-checked': String(!!clip.share), 'aria-label': t('clip.share'), onclick: () => clip.toggleShare() }, h('span'));
    let from;
    if (!clip.share) {
      from = h('p', { class: 'clip-quiet' }, t(follows ? 'clip.offOnComputer' : 'clip.offHint'));
    } else if (!rc) {
      from = h('p', { class: 'clip-quiet' }, t('clip.onHint'));
    } else {
      from = h('div', { class: 'clip-item' },
        h('span', { class: 'clip-desc' }, this.describe(rc)),
        rc.files && !rc.files.length ? null : h('button', { class: 'btn compact', onclick: () => clip.take() }, t('clip.take')));
    }
    return [sw && h('div', { class: 'clip-share' },
        h('div', {}, h('div', { class: 'clip-title' }, t('clip.share')),
          h('div', { class: 'clip-quiet' }, t('clip.shareText'))),
        sw),
      h('div', { class: 'clip-section' }, !follows && h('div', { class: 'clip-label' }, t('clip.fromRemote')), from)];
  }

  buildPanel() {
    const picker = this.filePicker();
    const shared = this.s.hasCap(CAPS.CLIPBOARD);
    const files = this.s.hasCap(CAPS.FILES);
    const paste = this.clip.canShare() && this.s.hasCap(CAPS.INPUT);
    const preview = paste && this.clip.local?.preview;
    return h('div', { class: 'panel clip' },
      shared ? this.clip.mode === 'here' ? h('p', { class: 'clip-quiet' }, t('clip.here')) : this.sharingControls() : null,
      files || paste ? h('div', { class: 'clip-section' }, h('div', { class: 'clip-label' }, t('clip.toRemote')),
        files ? h('p', { class: 'clip-quiet' }, t('clip.filesHint')) : null,
        preview ? h('p', { class: 'clip-quiet' }, t('clip.preview', { text: preview })) : null,
        h('div', { class: 'clip-actions' },
          paste ? h('button', { class: 'btn compact clip-paste', onclick: () => this.clip.paste() }, t('clip.pasteRemote')) : null,
          files ? [h('button', { class: 'btn compact', onclick: () => openFilePicker(picker) }, t('clip.sendFiles')), picker] : null)) : null);
  }

  // ---- the offer and progress note ----

  noteSoon() {
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => this.drawNote(), SHOW_AFTER);
  }

  drawOffer(offer) {
    if (!offer || offer.panel) { this.progress.remove(); return; }
    const { failed, image, thumbnail } = offer;
    let label = t('clip.content');
    if (failed) label = t('clip.notRead');
    else if (image) label = t('clip.image', { size: image.w ? `${image.w}×${image.h}` : fmtSize(image.size) });
    this.progress.drawOffer(offer, {
      tone: failed ? 'bad' : null,
      label: [t('clip.toRemote'), this.s.device?.name].filter(Boolean).join(' · '),
      detail: thumbnail ? h('span', { class: 'clip-picture' }, h('img', { class: 'x-thumb', src: thumbnail, alt: '' }), label) : label,
      actions: [{ text: t(failed ? 'common.retry' : 'clip.paste'), accent: true, run: async () => {
        // A browser permission prompt can outlast the offer. Keep the user's paste request alive.
        this.progress.stopExpiry();
        try { await this.clip.paste(offer); }
        finally { if (this.clip.offer === offer && this.progress.el) this.drawNote(); }
      } }],
      close: { label: t('common.close'), run: () => this.clip.dismissOffer() },
    });
  }

  drawNote() {
    const clip = this.clip;
    if (clip.mode !== 'shared') { this.progress.remove(); return; }
    const job = clip.serving || clip.fetching.values().next().value;
    if (!job || performance.now() - job.started < SHOW_AFTER) {
      this.drawOffer(this.s.hasCap(CAPS.INPUT) ? clip.offer : null);
      return;
    }
    const serving = job === clip.serving;
    this.progress.stopExpiry();
    this.progress.draw({
      label: serving ? t('clip.pasting') : t('clip.taking', { name: job.format === 'files' ? job.name : t(`clip.kind.${job.format}`) }),
      pct: job.total ? percent(job.done, job.total) : null,
      more: serving ? 0 : clip.fetching.size - 1,
      close: { label: t('clip.cancel'), run: () => (serving ? clip.cancelServing() : clip.cancelFetch(job)) },
    });
  }

  destroy() {
    clearTimeout(this.noteTimer);
    this.progress.remove();
  }
}
