import { reducedMotion } from '../../../core/env.js';
import { pointerDrag } from './drag.js';

const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
const EDGE_SCROLL = 48;
const SCROLL_SPEED = .8;

export function tabDrag(strip, { canStart, select, dismissPreview, hitRegions, reveal, finish, signal }) {
  let drag;

  strip.addEventListener('pointerdown', (event) => {
    const tab = event.target.closest('[data-tab-id]');
    if (!tab || event.target.closest('button') || drag || !canStart()
        || !event.isPrimary || event.button !== 0 || !['mouse', 'pen'].includes(event.pointerType)) return;
    const current = drag = { tab, grab: event.clientX - tab.getBoundingClientRect().left };
    current.pointer = pointerDrag(event, { capture: strip, horizontal: true, start: startDrag,
      move: (event) => place(event.clientX), finish: (event) => {
        current.pointer = undefined;
        if (drag !== current) return;
        if (!current.active) {
          clear();
          reveal();
          return;
        }
        if (event) place(event.clientX);
        settle(!!event);
      } });
    hitRegions();
    select(tab.dataset.tabId, { chosen: false });
  });

  function startDrag() {
    dismissPreview();
    const { left, right } = strip.getBoundingClientRect();
    const scroll = strip.scrollLeft;
    const boxes = Array.from(strip.children, (el) => {
      const box = el.getBoundingClientRect();
      return { el, left: box.left - left + scroll, width: box.width };
    });
    const index = boxes.findIndex(({ el }) => el === drag.tab);
    const box = boxes[index], last = boxes.at(-1);
    const gap = boxes.length > 1 ? boxes[1].left - boxes[0].left - boxes[0].width : 0;
    Object.assign(drag, { active: true, boxes, box, index, slot: index, left, right,
      min: boxes[0].left, max: last.left + last.width - box.width, stride: box.width + gap,
      maxScroll: strip.scrollWidth - strip.clientWidth });
    document.body.classList.add('tab-dragging');
    drag.tab.setAttribute('data-dragged-tab', '');
  }

  function place(x) {
    drag.x = x;
    const { box, boxes, index, min, max, left, right } = drag;
    const position = clamp(clamp(x, left, right) - left + strip.scrollLeft - drag.grab, min, max);
    const middle = position + box.width / 2;
    let slot = index;
    // At either end a wider tab can reach the final slot before its middle reaches the last tab's.
    while (slot > 0 && (middle < boxes[slot - 1].left + boxes[slot - 1].width / 2 || position === min && position < box.left)) slot--;
    while (slot < boxes.length - 1 && (middle > boxes[slot + 1].left + boxes[slot + 1].width / 2 || position === max && position > box.left)) slot++;
    shift(slot);
    box.el.style.translate = `${position - box.left}px`;
    if (!drag.frame && drag.pointer && drag.maxScroll) drag.frame = requestAnimationFrame(scroll);
  }

  function shift(slot) {
    const { boxes, index, stride } = drag;
    if (slot === drag.slot) return;
    boxes.forEach(({ el }, i) => {
      if (i !== index) el.style.translate = i >= slot && i < index ? `${stride}px`
        : i > index && i <= slot ? `${-stride}px` : '';
    });
    drag.slot = slot;
  }

  function scroll(time) {
    const { left, right, x, maxScroll } = drag;
    const edge = Math.min(EDGE_SCROLL, (right - left) / 3);
    const speed = SCROLL_SPEED * (clamp(1 - (right - x) / edge, 0, 1) - clamp(1 - (x - left) / edge, 0, 1));
    const previous = strip.scrollLeft;
    drag.frame = undefined;
    if (speed && (speed < 0 ? previous > 0 : previous < maxScroll)) {
      const distance = speed * Math.min(32, time - (drag.scrollTime ?? time)) + (drag.scrollRemainder ?? 0);
      drag.scrollTime = time;
      strip.scrollLeft = previous + distance;
      drag.scrollRemainder = distance - (strip.scrollLeft - previous);
      place(x);
    } else {
      drag.scrollTime = drag.scrollRemainder = undefined;
    }
  }

  strip.addEventListener('scroll', () => {
    if (!drag?.active || !drag.pointer) return;
    const { left, right } = strip.getBoundingClientRect();
    Object.assign(drag, { left, right });
    place(drag.x);
  }, { passive: true });

  function settle(commit) {
    const current = drag;
    const { box, boxes, index } = current;
    cancelAnimationFrame(current.frame);
    current.frame = undefined;
    const slot = commit ? current.slot : index;
    const next = boxes[slot >= index ? slot + 1 : slot];
    const event = slot === index ? undefined : { type: 'move-tab', id: box.el.dataset.tabId, before: next?.el.dataset.tabId };
    const position = slot > index ? boxes[slot].left + boxes[slot].width - box.width : boxes[slot].left;
    // Commit the pointer position before turning on the release transition.
    box.el.getAnimations();
    box.el.setAttribute('data-tab-settling', '');
    shift(slot);
    box.el.style.translate = `${position - box.left}px`;
    const done = () => {
      if (drag !== current || current.done !== done) return;
      clear();
      finish(event);
    };
    current.done = done;
    const sliding = reducedMotion() ? [] : strip.getAnimations({ subtree: true })
      .filter((animation) => animation.transitionProperty === 'translate');
    if (sliding.length) Promise.allSettled(sliding.map((animation) => animation.finished)).then(done);
    else done();
  }

  function clear() {
    const current = drag;
    if (!current) return;
    drag = undefined;
    current.pointer?.stop();
    cancelAnimationFrame(current.frame);
    document.body.classList.remove('tab-dragging');
    current.tab.removeAttribute('data-dragged-tab');
    current.tab.removeAttribute('data-tab-settling');
    for (const { el } of current.boxes ?? []) el.style.translate = '';
    hitRegions();
  }

  window.addEventListener('blur', cancel, { signal });
  function cancel() {
    if (drag?.pointer) drag.pointer.stop();
    else if (drag?.active) settle(false);
  }

  return { get current() { return drag; }, cancel, clear,
    sync(tabs, selected) {
      if (drag && (drag.tab.dataset.tabId !== selected?.id || tabs.length !== strip.children.length
          || tabs.some(({ id }, i) => id !== strip.children[i].dataset.tabId))) clear();
    },
  };
}
