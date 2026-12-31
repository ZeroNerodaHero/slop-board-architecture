import { type RefObject, useContext, useLayoutEffect, useRef } from 'react';

import { onFontArrives } from '@/infra/font-arrivals';

import { breaksInside, drawsJoined, forgetWithFonts, joins, lettersThatFit, longestStretch, Refit, runsIn, unspaced } from './cut-words.ts';

export type Known = Map<Element, { words: string; around: (Element | null)[]; cut: Element[] }>;

const LINES = 'p,li,h2,h3';
const CHANGES = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-size'] };

function textsFrom(first: Text): Text[] {
  const texts = [first];
  for (let next = first.nextSibling; next instanceof Text; next = next.nextSibling) texts.push(next);
  return texts;
}

export function placesIn(texts: readonly Text[]): (at: number) => [Text, number] {
  let on = 0;
  let before = 0;
  return (at) => {
    while (on < texts.length - 1 && at > before + texts[on]!.length) before += texts[on++]!.length;
    return [texts[on]!, Math.min(at - before, texts[on]!.length)];
  };
}

function holdsCut(texts: Text[], whole: string, from: number, fits: number): boolean {
  const range = document.createRange();
  const place = placesIn(texts);
  const broken = runsIn(texts.map(({ data }) => data).join('')).filter(({ index, 0: run }) => {
    if (unspaced(whole, from + index, from + index + run.length, fits) <= fits) return false;
    range.setStart(...place(index));
    range.setEnd(...place(index + run.length));
    return breaksInside(range);
  });
  return broken.length > 0 && drawsJoined(texts[0]!.parentElement!, broken.map(([run]) => run)).includes(true);
}

function linesOf(box: HTMLElement): Map<Element, Text[]> {
  const lines = new Map<Element, Text[]>();
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    const near = node.parentElement!.closest(LINES);
    const line = near && box.contains(near) ? near : box;
    const texts = lines.get(line);
    if (texts) texts.push(node);
    else lines.set(line, [node]);
  }
  return lines;
}

function rulesFor(box: HTMLElement, known: Known): string {
  const root = `#${CSS.escape(box.id)}`;
  const places = new Map<Element, Map<Element, number>>();
  const placeOf = (el: Element): number => {
    const parent = el.parentElement!;
    let among = places.get(parent);
    if (!among) places.set(parent, (among = new Map(Array.from(parent.children, (child, i) => [child, i + 1]))));
    return among.get(el)!;
  };
  const pathOf = (el: Element): string => (el === box ? root : `${pathOf(el.parentElement!)}>:nth-child(${placeOf(el)})`);
  const groups: { parent: Element | null; from: number; to: number; path: string; parts: boolean }[] = [];
  for (const { cut } of known.values())
    for (const el of cut) {
      const parent = el === box ? null : el.parentElement;
      const at = parent ? placeOf(el) : 0;
      const parts = Array.from(el.children).some(({ tagName }) => tagName !== 'BR');
      const last = groups.at(-1);
      if (last && parent && last.parent === parent && last.to === at - 1 && last.parts === parts) last.to = at;
      else groups.push({ parent, from: at, to: at, path: parent ? pathOf(parent) : root, parts });
    }
  const found = groups.map(({ parent, from, to, path, parts }) => ({ parts, path: !parent ? path : from === to ? `${path}>:nth-child(${from})` : `${path}>:nth-child(n+${from}):nth-child(-n+${to})` }));
  const whole = found.filter(({ parts }) => parts).map(({ path }) => `${path} *`);
  return `${whole.length ? `${whole.join(',')}{font-variant-ligatures:normal}` : ''}${found.length ? `${found.map(({ path }) => path).join(',')}{font-variant-ligatures:none}` : ''}`;
}

export function cutRules(box: HTMLElement, known: Known, drawn: boolean, write: (rules: string) => void): void {
  const lines = joins(box.textContent ?? '') ? linesOf(box) : new Map<Element, Text[]>();
  const fresh: [Element, Text[]][] = [];
  const was = new Map(known);
  known.clear();
  for (const [line, texts] of lines) {
    const words = texts.map(({ data }) => data).join('\n');
    const around = texts.map((text) => text.parentElement);
    const seen = was.get(line);
    const same = seen?.words === words && around.every((el, i) => el === seen.around[i]);
    known.set(line, same ? seen : { words, around, cut: [] });
    if (!same && joins(words.replaceAll('\n', ''))) fresh.push([line, texts]);
  }
  const rules = rulesFor(box, known);
  if (fresh.length === 0) return write(rules);
  if (drawn) write(`${rules}#${CSS.escape(box.id)}{min-height:${box.offsetHeight}px}`);
  for (const [line, texts] of fresh) {
    const fits = lettersThatFit(line as HTMLElement);
    if (longestStretch(line.textContent ?? '') <= fits) continue;
    const whole = texts.map(({ data }) => data).join('');
    let at = 0;
    const starts = texts.filter((text) => {
      const from = at;
      at += text.length;
      return !(text.previousSibling instanceof Text) && holdsCut(textsFrom(text), whole, from, fits);
    });
    known.get(line)!.cut = Array.from(new Set(starts.map((text) => text.parentElement!)));
  }
  write(rulesFor(box, known));
}

export function useTypedCutWords(root: RefObject<HTMLElement | null>) {
  const sheet = useRef<HTMLStyleElement>(null);
  const again = useRef<() => void>(null);
  const refit = useContext(Refit);
  useLayoutEffect(() => {
    const el = root.current;
    const rules = sheet.current;
    if (!el || !rules) return;
    forgetWithFonts();
    const known: Known = new Map();
    let shape = '';
    const shapeOf = () => {
      const { width, fontFamily, fontSize } = getComputedStyle(el);
      return `${width} ${fontSize} ${fontFamily}`;
    };
    const write = (now: string) => {
      if (rules.textContent !== now) rules.textContent = now;
    };
    const look = () => {
      const before = rules.textContent;
      cutRules(el, known, before !== '', write);
      if (rules.textContent !== before) refit();
    };
    const lookAll = () => {
      shape = shapeOf();
      known.clear();
      look();
    };
    again.current = () => {
      if (shape !== shapeOf()) lookAll();
    };
    lookAll();
    const changed = new MutationObserver((changes) => (changes.some(({ type }) => type === 'attributes') ? lookAll() : look()));
    changed.observe(el, CHANGES);
    const sized = new ResizeObserver(again.current);
    sized.observe(el);
    const stop = onFontArrives(lookAll);
    return () => {
      again.current = null;
      changed.disconnect();
      sized.disconnect();
      stop();
    };
  }, [root, refit]);
  useLayoutEffect(() => again.current?.());
  return sheet;
}
