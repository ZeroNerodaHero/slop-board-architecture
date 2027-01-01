import { type RefObject, useContext, useLayoutEffect, useRef } from 'react';

import { onFontArrives } from '@/infra/font-arrivals';

import { breaksInside, drawsJoined, forgetWithFonts, joins, lettersThatFit, longestStretch, MARKER, Refit, runsIn, unspaced } from './cut-words.ts';
import { NARROWS_AFTER_CUT, placesIn, squeezesFor } from './tail-room.ts';

export type Known = Map<Element, { words: string; around: (Element | null)[]; cut: Element[]; squeeze: string }>;

const LINES = 'p,li,h2,h3';
const CHANGES = { childList: true, subtree: true, characterData: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-size', 'data-flush', 'style'] };

function textsFrom(first: Text): Text[] {
  const texts = [first];
  for (let next = first.nextSibling; next instanceof Text; next = next.nextSibling) texts.push(next);
  return texts;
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

export function linesChanged(records: readonly MutationRecord[], box: Element): Set<Element> {
  const lines = new Set<Element>();
  const seen = new Map<Node, Set<string>>();
  for (const { type, target, attributeName, oldValue } of records) {
    if (type !== 'attributes' || target === box) continue;
    const names = seen.get(target) ?? new Set();
    seen.set(target, names);
    if (names.has(attributeName!)) continue;
    names.add(attributeName!);
    const el = target as Element;
    const now = el.getAttribute(attributeName!);
    if (now === oldValue || (attributeName === 'style' && !now && !oldValue)) continue;
    const near = el.closest(LINES);
    lines.add(near && box.contains(near) ? near : box);
    for (const line of el.querySelectorAll(LINES)) lines.add(line);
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
  const pathsOf = (all: Iterable<Element>) => {
    const groups: { parent: Element | null; from: number; to: number; path: string; parts: boolean }[] = [];
    for (const el of all) {
      const parent = el === box ? null : el.parentElement;
      const at = parent ? placeOf(el) : 0;
      const parts = Array.from(el.children).some(({ tagName }) => tagName !== 'BR');
      const last = groups.at(-1);
      if (last && parent && last.parent === parent && last.to === at - 1 && last.parts === parts) last.to = at;
      else groups.push({ parent, from: at, to: at, path: parent ? pathOf(parent) : root, parts });
    }
    return groups.map(({ parent, from, to, path, parts }) => ({ parts, path: !parent ? path : from === to ? `${path}>:nth-child(${from})` : `${path}>:nth-child(n+${from}):nth-child(-n+${to})` }));
  };
  const found = pathsOf(Array.from(known.values()).flatMap(({ cut }) => cut));
  const whole = found.filter(({ parts }) => parts).map(({ path }) => `${path} *`);
  const squeezed = new Map<string, Element[]>();
  for (const [line, { squeeze }] of known) if (squeeze) squeezed.set(squeeze, [...(squeezed.get(squeeze) ?? []), line]);
  const narrow = Array.from(squeezed, ([rule, lines]) => `${pathsOf(lines).map(({ path }) => path).join(',')}{${rule}}`);
  return `${whole.length ? `${whole.join(',')}{font-variant-ligatures:normal}` : ''}${found.length ? `${found.map(({ path }) => path).join(',')}{font-variant-ligatures:none}` : ''}${narrow.join('')}`;
}

function measure(box: HTMLElement, known: Known, long: readonly { line: HTMLElement; texts: Text[]; fits: number }[]): void {
  const before = new Map<HTMLElement, string | null>();
  const dress = (el: HTMLElement, style: Partial<CSSStyleDeclaration>) => {
    if (!before.has(el)) before.set(el, el.getAttribute('style'));
    Object.assign(el.style, style);
  };
  dress(box, { minHeight: `${box.offsetHeight}px` });
  for (const { line } of long) {
    dress(line, { fontVariantLigatures: 'normal', wordSpacing: 'normal', letterSpacing: 'normal' });
    for (const part of line.querySelectorAll<HTMLElement>('*')) if (part.tagName !== 'BR') dress(part, { fontVariantLigatures: 'normal' });
  }
  for (const { line, texts, fits } of long) {
    const whole = texts.map(({ data }) => data).join('');
    let at = 0;
    const starts = texts.filter((text) => {
      const from = at;
      at += text.length;
      return !(text.previousSibling instanceof Text) && holdsCut(textsFrom(text), whole, from, fits);
    });
    known.get(line)!.cut = Array.from(new Set(starts.map((text) => text.parentElement!)));
  }
  if (NARROWS_AFTER_CUT) {
    for (const { line } of long) for (const el of known.get(line)!.cut) dress(el as HTMLElement, { fontVariantLigatures: 'none' });
    for (const [line, squeeze] of squeezesFor(long)) known.get(line)!.squeeze = squeeze;
  }
  for (const [el, style] of before) {
    if (style !== null) el.style.cssText = style;
    else if (el.hasAttribute('style')) el.removeAttribute('style');
  }
}

export function cutRules(box: HTMLElement, known: Known): string {
  const lines = joins(box.textContent ?? '') ? linesOf(box) : new Map<Element, Text[]>();
  const was = new Map(known);
  known.clear();
  const long: { line: HTMLElement; texts: Text[]; fits: number }[] = [];
  for (const [one, texts] of lines) {
    const line = one as HTMLElement;
    const words = texts.map(({ data }) => data).join('\n');
    const around = texts.map((text) => text.parentElement);
    const seen = was.get(line);
    const same = seen?.words === words && around.every((el, i) => el === seen.around[i]);
    known.set(line, same ? seen : { words, around, cut: [], squeeze: '' });
    if (same || !joins(words.replaceAll('\n', ''))) continue;
    const fits = lettersThatFit(line);
    const longest = longestStretch(texts.map(({ data }) => data).join('')) - (line.tagName === 'LI' ? 0 : MARKER);
    if (longest > fits) long.push({ line, texts, fits });
  }
  if (long.length > 0) measure(box, known, long);
  return rulesFor(box, known);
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
    const changed = new MutationObserver((records) => look(records));
    const look = (records: readonly MutationRecord[] = []) => {
      for (const line of linesChanged([...records, ...changed.takeRecords()], el)) known.delete(line);
      const now = cutRules(el, known);
      changed.takeRecords();
      if (rules.textContent === now) return;
      rules.textContent = now;
      refit();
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
