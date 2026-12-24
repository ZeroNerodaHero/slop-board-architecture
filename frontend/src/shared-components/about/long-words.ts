const LONG_RUNS = /([^ \t\n\p{Ideographic}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]{201,})/u;
const PIECES = /(?:[^](?:[\p{M}\p{EMod}\p{RI}\u{e0020}-\u{e007f}]|\u200d[^]?)*){1,20}/gu;

const BLINK = typeof navigator !== 'undefined' && 'userAgentData' in navigator;

export function textPieces(text: string, slow = BLINK): string[] {
  if (!slow || text.length <= 200) return [text];
  return text.split(LONG_RUNS).flatMap((run, i) => (i % 2 === 1 ? (run.match(PIECES) ?? []) : run === '' ? [] : [run]));
}

export function splitLongWords(root: HTMLElement): void {
  if (!BLINK) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walk.nextNode(); node; node = walk.nextNode()) texts.push(node as Text);
  for (const text of texts) {
    const pieces = textPieces(text.data);
    if (pieces.length > 1) text.replaceWith(...pieces);
  }
}
