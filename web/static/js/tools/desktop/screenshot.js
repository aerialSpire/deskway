import { h } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { dialog } from '../../ui/page-dialogs.js';
import { toast } from '../../ui/toast.js';

// Ask before reading a frame. The preview and the uploaded crop use the same frozen pixels.
export function screenshot(label, capture, send) {
  const cancel = { label: t('common.cancel') };
  dialog(label, t('tb.captureVisible'), [cancel, { label: t('tb.capture'), primary: true, run() {
    try {
      const frame = capture();
      if (!frame) return toast(t('tb.noPicture'));
      select(frame);
    } catch { toast(t('tb.noPicture')); }
  } }]);

  function select(frame) {
    const outline = h('span', { hidden: true });
    const preview = h('div', { class: 'shot-preview' }, frame, outline);
    const body = h('div', {}, h('p', {}, t('tb.drawRegion')), preview);
    let region, start;
    const overlay = dialog(label, body, [cancel, { label: t('terminal.sendCompose'), primary: true, disabled: true, run() {
      if (!region || start) return;
      const { x, y, width, height } = region;
      const crop = h('canvas', { width, height });
      crop.getContext('2d').drawImage(frame, x, y, width, height, 0, 0, width, height);
      crop.toBlob(blob => blob ? send(blob) : toast(t('tb.noPicture')), 'image/png');
    } }]);
    const confirm = overlay.querySelector('.dialog-actions .primary');
    const point = event => {
      const box = start?.box ?? frame.getBoundingClientRect();
      const pixel = (distance, size, pixels) => Math.round(Math.min(1, Math.max(0, distance / size)) * pixels);
      return { x: pixel(event.clientX - box.left, box.width, frame.width),
        y: pixel(event.clientY - box.top, box.height, frame.height) };
    };
    function draw(event) {
      if (start?.id !== event.pointerId) return;
      const end = point(event);
      const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
      const width = Math.abs(end.x - start.x), height = Math.abs(end.y - start.y);
      region = width && height ? { x, y, width, height } : null;
      outline.hidden = !region;
      Object.assign(outline.style, { left: x / frame.width * 100 + '%', top: y / frame.height * 100 + '%',
        width: width / frame.width * 100 + '%', height: height / frame.height * 100 + '%' });
    }
    frame.onpointerdown = event => {
      if (start || event.button !== 0) return;
      frame.setPointerCapture(event.pointerId);
      start = { ...point(event), id: event.pointerId, box: frame.getBoundingClientRect() };
      confirm.disabled = true;
      draw(event);
    };
    frame.onpointermove = draw;
    frame.onpointerup = event => {
      if (start?.id !== event.pointerId) return;
      draw(event);
      start = null;
      confirm.disabled = !region;
    };
    frame.onlostpointercapture = event => {
      if (start?.id !== event.pointerId) return;
      start = region = null;
      outline.hidden = true;
    };
  }
}
