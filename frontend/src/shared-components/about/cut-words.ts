import { cloneElement, createContext, createElement, Fragment, isValidElement, type ReactNode, type RefObject, useContext, useLayoutEffect, useRef, useState } from 'react';

import { onFontArrives } from '@/infra/font-arrivals';

export const LETTERS = '\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}\\p{Script=Armenian}';
const RUN = new RegExp(`[${LETTERS}][${LETTERS}\\p{M}]+|[-<>]{2,}`, 'gu');
const PAIR = new RegExp(`(?=([${LETTERS}]{2}|[-<>]{2}))`, 'gu');
const TAGS = /<[^>]*>/g;
export const SPACE = /[ \t\n\u2000-\u200b\u3000]/;
const HEIGHT_TURNS = 5;
const WIDEST_LETTER = 1.3;
const PROBE = 100;
const MOVED = 0.5;
export const MARKER = 3;
const SIZES_ASKED = 20;
const BLOCKS = 'p,li,blockquote,h1,h2,h3,h4,h5,h6,td,th,div,figcaption';
const NONE: ReadonlySet<number> = new Set();

export const Refit = createContext<() => void>(() => undefined);

export const runsIn = (text: string) => Array.from(text.matchAll(RUN));

export const joins = (text: string): boolean => text.search(RUN) >= 0;

export const joinsIn = (html: string): boolean => joins(html.replace(TAGS, ' '));

const drawnJoined = new Map<string, boolean>();
let forgets = false;

export function forgetWithFonts(): void {
  if (forgets) return;
  forgets = true;
  onFontArrives(() => drawnJoined.clear());
}

const faceOf = ({ fontStyle, fontWeight, fontFamily, letterSpacing }: CSSStyleDeclaration) => [fontStyle, fontWeight, fontFamily, letterSpacing] as const;

type Face = ReturnType<typeof faceOf>;

const pairKey = (face: Face, pair: string) => `${pair} ${face.join(' ')}`;

const pairsOf = (word: string) => Array.from(word.matchAll(PAIR), ([, pair]) => pair!);

export const pairsIn = (text: string): string[] => [...new Set(runsIn(text).flatMap(([run]) => pairsOf(run)))];

function askFaces(asked: ReadonlyMap<string, { face: Face; pair: string }>): void {
  if (asked.size === 0) return;
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = `position:fixed;left:0;top:0;visibility:hidden;contain:strict;width:1px;height:1px;white-space:pre;font-size:${PROBE}px`;
  const rows = Array.from(asked, ([key, { face, pair }]) => {
    const sides = ['normal', 'none'].map((ligatures) => {
      const side = document.createElement('span');
      side.style.display = 'inline-block';
      [side.style.fontStyle, side.style.fontWeight, side.style.fontFamily, side.style.letterSpacing] = face;
      side.style.fontVariantLigatures = ligatures;
      side.textContent = pair;
      probe.append(side);
      return side.firstChild as Text;
    });
    return { key, sides, half: String.fromCodePoint(pair.codePointAt(0)!).length };
  });
  document.body.append(probe);
  const range = document.createRange();
  for (const { key, sides, half } of rows) {
    const [joined, apart] = sides.map((text) => {
      range.setStart(text, 0);
      range.setEnd(text, half);
      const first = range.getBoundingClientRect().width;
      range.setEnd(text, text.length);
      return [first, range.getBoundingClientRect().width] as const;
    });
    drawnJoined.set(key, joined!.some((px, i) => Math.abs(px - apart![i]!) > MOVED));
  }
  probe.remove();
}

export const longestStretch = (text: string): number => Math.max(...text.split(SPACE).map(({ length }) => length)) + MARKER;

export function unspaced(text: string, from: number, to: number, enough: number): number {
  let start = from;
  let end = to;
  while (start > 0 && end - start <= enough && !SPACE.test(text[start - 1]!)) start--;
  while (end < text.length && end - start <= enough && !SPACE.test(text[end]!)) end++;
  return end - start + (start === 0 ? MARKER : 0);
}

export function roomIn(block: HTMLElement): number {
  const { width, paddingLeft, paddingRight } = getComputedStyle(block);
  return parseFloat(width) - parseFloat(paddingLeft) - parseFloat(paddingRight);
}

export function lettersThatFit(block: HTMLElement): number {
  const sized = block.querySelectorAll<HTMLElement>('[data-size]');
  if (sized.length > SIZES_ASKED) return 0;
  const { fontSize } = getComputedStyle(block);
  const outer = block.closest<HTMLElement>('[data-size]');
  const largest = Math.max(...[fontSize, ...Array.from(outer ? [outer, ...sized] : sized, (one) => getComputedStyle(one).fontSize)].map(parseFloat));
  return roomIn(block) / (WIDEST_LETTER * largest) || 0;
}

export function drawsJoined(holder: HTMLElement, words: readonly string[]): boolean[] {
  forgetWithFonts();
  const face = faceOf(getComputedStyle(faced(holder)));
  const pairs = words.map(pairsOf);
  askFaces(new Map(pairs.flat().flatMap((pair) => (drawnJoined.has(pairKey(face, pair)) ? [] : [[pairKey(face, pair), { face, pair }]]))));
  return pairs.map((own) => own.some((pair) => drawnJoined.get(pairKey(face, pair))));
}

interface Joined {
  node: Text;
  from: number;
  to: number;
  at: number;
}

function faced(holder: HTMLElement): HTMLElement {
  let one = holder;
  while (/^(SPAN|BDI)$/.test(one.tagName) && (one.className === '' || 'cut' in one.dataset) && !one.dataset.size && one.parentElement) one = one.parentElement;
  return one;
}

function joinedIn(root: HTMLElement): Joined[] {
  forgetWithFonts();
  const faces = new Map<HTMLElement, { face: Face; words: Map<string, string[]> }>();
  const asked = new Map<string, { face: Face; pair: string }>();
  const runs: (Joined & { keys: string[] })[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let at = 0;
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    const found = runsIn(node.data);
    if (found.length === 0) continue;
    const holder = faced(node.parentElement ?? root);
    let known = faces.get(holder);
    if (!known) faces.set(holder, (known = { face: faceOf(getComputedStyle(holder)), words: new Map() }));
    const { face, words } = known;
    for (const { 0: word, index } of found) {
      let keys = words.get(word);
      if (!keys) {
        keys = pairsOf(word).map((pair) => {
          const key = pairKey(face, pair);
          if (!drawnJoined.has(key)) asked.set(key, { face, pair });
          return key;
        });
        words.set(word, keys);
      }
      runs.push({ node, from: index, to: index + word.length, at, keys });
      at += 1;
    }
  }
  askFaces(asked);
  return runs.filter(({ keys }) => keys.some((key) => drawnJoined.get(key)));
}

function longOnes(root: HTMLElement, joined: readonly Joined[]): Joined[] {
  const blocks = new Map<HTMLElement, { whole: string; starts: Map<Text, number>; fits: number }>();
  const blockOf = (node: Text) => node.parentElement?.closest<HTMLElement>(BLOCKS) ?? root;
  for (const { node } of joined) {
    const block = blockOf(node);
    if (!blocks.has(block)) blocks.set(block, { whole: '', starts: new Map(), fits: lettersThatFit(block) });
  }
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    const known = blocks.get(blockOf(node));
    if (!known) continue;
    known.starts.set(node, known.whole.length);
    known.whole += node.data;
  }
  return joined.filter(({ node, from, to }) => {
    const { whole, starts, fits } = blocks.get(blockOf(node))!;
    const start = starts.get(node)!;
    return unspaced(whole, start + from, start + to, fits) > fits;
  });
}

export function breaksInside(range: Range): boolean {
  const lines = Array.from(range.getClientRects()).filter(({ width }) => width > 0);
  const first = lines[0];
  return first !== undefined && lines.some(({ top }) => Math.abs(top - first.top) > first.height / 2);
}

function cutIn(root: HTMLElement): ReadonlySet<number> {
  const cut = new Set<number>();
  const long = longOnes(root, joinedIn(root));
  if (long.length === 0) return cut;
  const apart = root.querySelectorAll<HTMLElement>('[data-cut]');
  for (const one of apart) one.style.fontVariantLigatures = 'normal';
  const range = document.createRange();
  for (const { node, from, to, at } of long) {
    range.setStart(node, from);
    range.setEnd(node, to);
    if (breaksInside(range)) cut.add(at);
  }
  for (const one of apart) one.style.fontVariantLigatures = '';
  return cut;
}

export function apart(words: ReactNode, cut: ReadonlySet<number>): ReactNode {
  if (cut.size === 0) return words;
  let at = 0;
  const inText = (text: string): ReactNode => {
    const pieces: ReactNode[] = [];
    let from = 0;
    for (const run of runsIn(text)) {
      if (cut.has(at)) {
        pieces.push(text.slice(from, run.index), createElement('span', { 'data-cut': '', className: '[font-variant-ligatures:none]' }, run[0]));
        from = run.index + run[0].length;
      }
      at += 1;
    }
    return from === 0 ? text : createElement(Fragment, { key: `cut${at}` }, ...pieces, text.slice(from));
  };
  const walk = (one: ReactNode): ReactNode => {
    if (typeof one === 'string') return inText(one);
    if (Array.isArray(one)) return one.map(walk);
    if (!isValidElement<{ children?: ReactNode }>(one) || one.props.children === undefined) return one;
    const { children } = one.props;
    return Array.isArray(children) ? cloneElement(one, undefined, ...children.map(walk)) : cloneElement(one, undefined, walk(children));
  };
  return walk(words);
}

export function useCutWords(root: RefObject<HTMLElement | null>, words: unknown, on: boolean): ReadonlySet<number> {
  const [seen, setSeen] = useState({ words, cut: NONE });
  const refit = useContext(Refit);
  const cut = on && seen.words === words ? seen.cut : NONE;
  const drawn = useRef(NONE);
  useLayoutEffect(() => {
    const el = root.current;
    if (!on || !el) return;
    let wide = '';
    let high = '';
    let turns = 0;
    let any = true;
    const put = (now: ReadonlySet<number>) => setSeen((was) => (was.words === words && was.cut.size === now.size && [...now].every((one) => was.cut.has(one)) ? was : { words, cut: now }));
    const look = (always: boolean) => {
      if (always) any = joinedIn(el).length > 0;
      if (!any) {
        if (always) put(NONE);
        return;
      }
      const { width, height } = getComputedStyle(el);
      if (!always && wide === width && (high === height || turns >= HEIGHT_TURNS)) return;
      turns = wide === width ? turns + 1 : 0;
      wide = width;
      high = height;
      put(cutIn(el));
    };
    look(true);
    const sized = new ResizeObserver(() => look(false));
    sized.observe(el);
    const stop = onFontArrives(() => look(true));
    return () => {
      sized.disconnect();
      stop();
    };
  }, [root, words, on]);
  useLayoutEffect(() => {
    if (drawn.current === cut) return;
    drawn.current = cut;
    refit();
  }, [cut, refit]);
  return cut;
}
