import { breaksInside, LETTERS, roomIn, SPACE } from './cut-words.ts';

export const NARROWS_AFTER_CUT = !!globalThis.CSS?.supports?.('-webkit-nbsp-mode', 'space');
const LEAST = 0.05;
const LEAST_OF_LETTERS = 1;
const SPACE_GIVES = 0.13;
const SPACE_KEEPS = 0.75;
const LETTER_GIVES = 0.05;
const STEPS = 20;

const WHOLE = new RegExp(`^[${LETTERS}0-9][${LETTERS}\\p{M}0-9]*[.,;:!?]*$`, 'u');
const TAILS_KEPT = 4000;
const RESTS_KEPT = 1000;

type Tail = { words: string; over: number; space: number };
type Kept = { broken: boolean; after: Map<string, Tail> };

export type Tails = Map<string, Kept>;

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

const alone = (words: string, from: number, at: number) => from > 0 && words[from - 1] === ' ' && (at === words.length || words[at] === ' ') && WHOLE.test(words.slice(from, at));

function tailKept({ after }: Kept, ended: string, end: number): Tail | undefined {
  for (const [rest, tail] of after) if (ended.startsWith(rest, end)) return tail;
  return undefined;
}

function restOf(ended: string, end: number, to: number): string {
  const space = ended.indexOf(' ', to + 1);
  return ended.slice(end, space < 0 ? undefined : space + 1);
}

function brokenIn(texts: readonly Text[], words: string, fits: number, tails: Tails | null): { end: number; kept?: Kept }[] {
  const range = document.createRange();
  const place = placesIn(texts);
  const breaks = (from: number, to: number) => {
    range.setStart(...place(from));
    range.setEnd(...place(to));
    return breaksInside(range);
  };
  const found: { end: number; kept?: Kept }[] = [];
  let from = 0;
  for (let at = 0; at <= words.length; at += 1) {
    if (at < words.length && !SPACE.test(words[at]!)) continue;
    if (at - from > fits) {
      const word = words.slice(from, at);
      let kept = tails && alone(words, from, at) ? tails.get(word) : undefined;
      if (!kept) {
        kept = { broken: breaks(from, at), after: new Map() };
        if (tails && alone(words, from, at)) tails.set(word, kept);
      }
      if (kept.broken) found.push(tails?.get(word) === kept ? { end: at, kept } : { end: at });
    }
    from = at + 1;
  }
  return found;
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

export function squeezesFor(lines: readonly { line: HTMLElement; texts: readonly Text[]; fits: number; tails: Tails | null }[]): Map<Element, string> {
  const found = new Map<Element, string>();
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;contain:strict;width:1px;height:1px;white-space:pre';
  const rows = lines.flatMap(({ line, texts, fits, tails }) => {
    const words = texts.map(({ data }) => data).join('');
    const ended = `${words}\n`;
    const asked = new Set<string>();
    if (tails && tails.size > TAILS_KEPT) tails.clear();
    return brokenIn(texts, words, fits, tails).flatMap(({ end, kept }): { line: HTMLElement; tail: () => Tail }[] => {
      const known = kept && tailKept(kept, ended, end);
      if (known) return [{ line, tail: () => known }];
      if (kept && kept.after.size > RESTS_KEPT) kept.after.clear();
      const row = rowAround(texts, words, end);
      if (!row) return [];
      const rest = restOf(ended, end, row[1]);
      const key = `${words.slice(words.lastIndexOf(' ', end - 1) + 1, end)} ${rest}`;
      if (kept && asked.has(key)) return [];
      if (kept) asked.add(key);
      const { row: wide, spaces } = rowIn(texts, ...row, probe);
      const tail = () => {
        const one = { words: words.slice(...row), over: wide.getBoundingClientRect().width - roomIn(line), space: spaces.length > 0 ? Math.min(...spaces.map((gap) => gap.getBoundingClientRect().width)) : 0 };
        kept?.after.set(rest, one);
        return one;
      };
      return [{ line, tail }];
    });
  });
  if (probe.firstChild) document.body.append(probe);
  const most = new Map<HTMLElement, Tail>();
  for (const { line, tail } of rows) {
    const one = tail();
    if (one.over > (most.get(line)?.over ?? 0)) most.set(line, one);
  }
  probe.remove();
  for (const [line, { words, over, space }] of most) {
    const rule = squeezed(words, over, parseFloat(getComputedStyle(line).fontSize), space);
    if (rule) found.set(line, rule);
  }
  return found;
}
