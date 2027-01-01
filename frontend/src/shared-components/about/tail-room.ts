import { breaksInside, roomIn, SPACE } from './cut-words.ts';

export const NARROWS_AFTER_CUT = !!globalThis.CSS?.supports?.('-webkit-nbsp-mode', 'space');
const LEAST = 0.05;
const LEAST_OF_LETTERS = 1;
const SPACE_GIVES = 0.13;
const SPACE_KEEPS = 0.75;
const LETTER_GIVES = 0.05;
const STEPS = 20;

export function placesIn(texts: readonly Text[]): (at: number) => [Text, number] {
  let on = 0;
  let before = 0;
  return (at) => {
    while (on < texts.length - 1 && at > before + texts[on]!.length) before += texts[on++]!.length;
    while (on > 0 && at <= before) before -= texts[--on]!.length;
    return [texts[on]!, Math.min(at - before, texts[on]!.length)];
  };
}

export function squeezed(words: string, over: number, size: number, space: number): string {
  if (over <= LEAST) return '';
  const up = (px: number) => Math.ceil(px * STEPS) / STEPS;
  const spaces = words.split(' ').length - 1;
  const most = Math.floor(space * (1 - SPACE_KEEPS) * STEPS) / STEPS;
  const lessSpace = `word-spacing:-${up(over / spaces)}px`;
  const inSpaces = spaces > 0 && over / spaces <= most;
  if (inSpaces && over / spaces <= size * SPACE_GIVES) return lessSpace;
  const evenly = over / words.length;
  if (inSpaces) return over > LEAST_OF_LETTERS && evenly <= size * LETTER_GIVES ? `letter-spacing:-${up(evenly)}px` : lessSpace;
  const each = (over - spaces * most) / (words.length - spaces);
  if ((spaces === 0 && over <= LEAST_OF_LETTERS) || each > size * LETTER_GIVES) return '';
  const left = Math.round((most - up(each)) * STEPS) / STEPS;
  return `${spaces > 0 && left > 0 ? `word-spacing:-${left}px;` : ''}letter-spacing:-${up(each)}px`;
}

function endsOfBroken(texts: readonly Text[], words: string, fits: number): number[] {
  const range = document.createRange();
  const place = placesIn(texts);
  const breaks = (from: number, to: number) => {
    range.setStart(...place(from));
    range.setEnd(...place(to));
    return breaksInside(range);
  };
  const ends: number[] = [];
  let from = 0;
  for (let at = 0; at <= words.length; at += 1) {
    if (at < words.length && !SPACE.test(words[at]!)) continue;
    if (at - from > fits && breaks(from, at)) ends.push(at);
    from = at + 1;
  }
  return ends;
}

function rowAround(texts: readonly Text[], words: string, end: number): [number, number] | null {
  const range = document.createRange();
  const place = placesIn(texts);
  const spotOf = (at: number) => {
    const [text, offset] = place(at + 1);
    range.setStart(text, offset - 1);
    range.setEnd(text, offset);
    return Array.from(range.getClientRects()).findLast(({ width }) => width > 0);
  };
  const last = spotOf(end - 1);
  if (!last) return null;
  const middle = last.top + last.height / 2;
  const beside = (at: number) => {
    const spot = spotOf(at);
    return !spot || Math.abs(spot.top + spot.height / 2 - middle) <= Math.min(spot.height, last.height) / 2;
  };
  let from = end - 1;
  while (from > 0 && beside(from - 1)) from -= 1;
  if (from === 0 || SPACE.test(words[from]!) || SPACE.test(words[from - 1]!)) return null;
  let to = end;
  while (to < words.length && beside(to)) to += 1;
  return [from, from + words.slice(from, to).trimEnd().length];
}

function rowIn(texts: readonly Text[], from: number, to: number, probe: HTMLElement): { row: HTMLElement; spaces: HTMLElement[] } {
  const spaces: HTMLElement[] = [];
  const row = document.createElement('span');
  row.style.display = 'inline-block';
  let start = 0;
  for (const text of texts) {
    const part = text.data.slice(Math.max(0, from - start), Math.max(0, to - start));
    start += text.length;
    if (!part) continue;
    const { fontStyle, fontWeight, fontSize, fontFamily, letterSpacing, fontVariantLigatures } = getComputedStyle(text.parentElement!);
    const piece = document.createElement('span');
    Object.assign(piece.style, { fontStyle, fontWeight, fontSize, fontFamily, letterSpacing, fontVariantLigatures });
    piece.textContent = part;
    row.append(piece);
    if (!part.includes(' ')) continue;
    const space = piece.cloneNode() as HTMLElement;
    space.style.display = 'inline-block';
    space.textContent = ' ';
    spaces.push(space);
  }
  probe.append(row, ...spaces);
  return { row, spaces };
}

export function squeezesFor(lines: readonly { line: HTMLElement; texts: readonly Text[]; fits: number }[]): Map<Element, string> {
  const found = new Map<Element, string>();
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;contain:strict;width:1px;height:1px;white-space:pre';
  const rows = lines.flatMap(({ line, texts, fits }) => {
    const words = texts.map(({ data }) => data).join('');
    return endsOfBroken(texts, words, fits).flatMap((end) => {
      const row = rowAround(texts, words, end);
      return row ? [{ line, words: words.slice(...row), ...rowIn(texts, ...row, probe) }] : [];
    });
  });
  if (rows.length === 0) return found;
  document.body.append(probe);
  const most = new Map<HTMLElement, { words: string; over: number; space: number }>();
  for (const { line, words, row, spaces } of rows) {
    const over = row.getBoundingClientRect().width - roomIn(line);
    if (over > (most.get(line)?.over ?? 0)) most.set(line, { words, over, space: spaces.length > 0 ? Math.min(...spaces.map((one) => one.getBoundingClientRect().width)) : 0 });
  }
  probe.remove();
  for (const [line, { words, over, space }] of most) {
    const rule = squeezed(words, over, parseFloat(getComputedStyle(line).fontSize), space);
    if (rule) found.set(line, rule);
  }
  return found;
}
