const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function maskPreview(text) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const segments = graphemes.segment(normalized);
  const first = [];
  // Fifteen graphemes are enough to reach the maximum preview length.
  for (const { segment } of segments) {
    first.push(segment);
    if (first.length === 15) break;
  }
  const k = Math.floor(first.length / 5);
  const last = [];
  let end = normalized.length;
  for (let i = 0; i < k; i++) {
    const { index, segment } = segments.containing(end - 1);
    last.unshift(segment);
    end = index;
  }
  return `${first.slice(0, k).join('')}••••${last.join('')}`;
}
