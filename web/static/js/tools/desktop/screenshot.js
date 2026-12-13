import { h } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { dialog } from '../../ui/page-dialogs.js';
import { toast } from '../../ui/toast.js';

// Ask before reading a frame. The preview and the uploaded crop use the same frozen pixels.
export function screenshot(label, capture, send) {
  const failed = () => toast(t('tb.noPicture'));
  const cancel = { label: t('common.cancel') };
  dialog(label, t('tb.captureVisible'), [cancel, { label: t('tb.capture'), primary: true, run() {
    try {
      const frame = capture();
      if (!frame) return failed();
      select(frame);
    } catch { failed(); }
  } }]);

  function select(frame) {
    const outline = h('span', { hidden: true });
    const preview = h('div', { class: 'shot-preview' }, frame, outline);
    const feedback = h('output');
    frame.tabIndex = 0;
    frame.setAttribute('data-keyboard-focus', '');
    frame.setAttribute('role', 'application');
    frame.setAttribute('aria-label', t('tb.drawRegion'));
    const body = h('div', {}, h('p', {}, t('tb.drawRegion')), preview, feedback);
    let region, start;
    const overlay = dialog(label, body, [cancel, { label: t('terminal.sendCompose'), primary: true, disabled: true, run() {
      if (!region || start) return;
      const { x, y, width, height } = region;
      try {
        const crop = h('canvas', { width, height });
        const context = crop.getContext('2d');
        if (!context) return failed();
        context.drawImage(frame, x, y, width, height, 0, 0, width, height);
        crop.toBlob(blob => blob ? send(blob) : failed(), 'image/png');
      } catch { failed(); }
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
      selectRegion({ x, y, width, height });
    }
    function selectRegion({ x, y, width, height }) {
      region = width && height ? { x, y, width, height } : null;
      confirm.disabled = !!start || !region;
      feedback.value = region ? t('tb.region', region) : '';
      outline.hidden = !region;
      Object.assign(outline.style, { left: x / frame.width * 100 + '%', top: y / frame.height * 100 + '%',
        width: width / frame.width * 100 + '%', height: height / frame.height * 100 + '%' });
    }
    frame.onkeydown = event => {
      if (start) return;
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!step) return;
      event.preventDefault();
      event.stopPropagation();
      const [dx, dy] = step;
      const { x, y, width, height } = region ?? { x: 0, y: 0, width: frame.width, height: frame.height };
      const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
      selectRegion(event.shiftKey
        ? { x, y, width: clamp(width + dx, 1, frame.width - x), height: clamp(height + dy, 1, frame.height - y) }
        : { x: clamp(x + dx, 0, frame.width - width), y: clamp(y + dy, 0, frame.height - height), width, height });
    };
    frame.onpointerdown = event => {
      if (start || event.button !== 0) return;
      frame.setPointerCapture(event.pointerId);
      start = { ...point(event), id: event.pointerId, box: frame.getBoundingClientRect() };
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
      start = null;
      selectRegion({ x: 0, y: 0, width: 0, height: 0 });
    };
  }
}
