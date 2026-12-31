const signs = 'Segmenter' in Intl ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;

function* signsOf(text: string): Generator<{ index: number; segment: string }> {
  if (signs) return yield* signs.segment(text);
  let index = 0;
  for (const segment of text) {
    yield { index, segment };
    index += segment.length;
  }
}

export function letterAt(line: HTMLElement, x: number): number {
  const backwards = getComputedStyle(line).direction === 'rtl';
  const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let before = 0;
  let near = Infinity;
  let at = 0;
  while (walk.nextNode()) {
    const text = walk.currentNode as Text;
    for (const { index, segment } of signsOf(text.data)) {
      range.setStart(text, index);
      range.setEnd(text, index + segment.length);
      const { left, right } = range.getBoundingClientRect();
      const off = Math.max(left - x, x - right, 0);
      if (off >= near) continue;
      near = off;
      at = before + index + (x > (left + right) / 2 !== backwards ? segment.length : 0);
    }
    before += text.data.length;
  }
  return at;
}
