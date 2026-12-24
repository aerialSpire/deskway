// The newest lines of a device's log, kept coming while they are followed. Scrolling up to read, or a press on Pause,
// holds them still; Follow, or the end of the list, goes on.
import { h, svg } from '../../core/dom.js';
import { bindTexts, t } from '../../core/i18n.js';
import { copyToClipboard } from '../../ui/clipboard.js';
import { emptyState, ICONS } from '../../ui/controls.js';
import { setText } from '../../ui/dom-update.js';
import { searchField } from '../../ui/search-field.js';
import { nameTool, toolButton } from '../../ui/tool-button.js';

const EVERY = 2000, LINES = 500;
// Typing in the filter asks once it rests.
const SETTLE = 300;

export function logContent({ ask, reload }) {
  let following = true, settling;
  const search = searchField();
  const lines = h('pre', { class: 'log-lines', tabindex: '0', 'data-keyboard-focus': true });
  const none = emptyState('');
  const follow = toolButton({ icon: ICONS.pause, onclick: () => setFollowing(!following) });
  const copy = toolButton({ icon: ICONS.clipboard, label: 'common.copy', onclick: () => void copyToClipboard(lines.textContent) });
  const el = h('div', { class: 'device-tool-content' }, h('div', { class: 'device-tool-bar' }, search.el, follow, copy), lines, none);

  const atEnd = () => lines.scrollHeight - lines.scrollTop - lines.clientHeight < 8;
  function setFollowing(on) {
    if (following === on) return;
    following = on;
    drawFollow();
    if (on) void reload();
  }
  function drawFollow() {
    follow.replaceChildren(svg(following ? ICONS.pause : ICONS.resume));
    nameTool(follow, following ? 'inspect.pause' : 'inspect.follow');
  }
  drawFollow();

  search.field.oninput = () => {
    clearTimeout(settling);
    settling = setTimeout(() => { following = true; drawFollow(); void reload(); }, SETTLE);
  };
  const toEnd = () => { lines.scrollTop = lines.scrollHeight; };
  // Another width wraps the lines anew: the newest stays in sight.
  const room = new ResizeObserver(() => { if (following) toEnd(); });
  lines.addEventListener('scroll', () => { if (lines.clientHeight) setFollowing(atEnd()); });
  bindTexts(search.field, () => { search.field.placeholder = search.field.ariaLabel = t('inspect.filterLog'); });
  bindTexts(lines, () => { lines.ariaLabel = t('inspect.log'); });

  // Lines being selected to copy stay as they are.
  const selecting = () => { const s = getSelection(); return !!s && !s.isCollapsed && lines.contains(s.anchorNode); };
  return {
    el, every: EVERY,
    async fetch() {
      if (!following || selecting()) return null;
      const filter = search.field.value.trim();
      return ask({ op: 'logs', lines: LINES, ...(filter && { filter }) });
    },
    draw(answer) {
      if (!answer || !following || selecting()) return;
      setText(lines, answer.lines.join('\n'));
      lines.hidden = !answer.lines.length;
      none.hidden = !lines.hidden;
      none.lastElementChild.textContent = t(search.field.value.trim() ? 'workspace.nothingFound' : 'inspect.noLog');
      copy.disabled = lines.hidden;
      toEnd();
    },
    shown(on) {
      if (on) return room.observe(lines);
      room.disconnect();
      clearTimeout(settling);
    },
  };
}
