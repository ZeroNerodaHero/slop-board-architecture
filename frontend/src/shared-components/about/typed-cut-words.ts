import { type RefObject, useContext, useLayoutEffect, useRef } from 'react';

import { onFontArrives } from '@/infra/font-arrivals';

import { breaksInside, drawsJoined, forgetWithFonts, joins, lettersThatFit, longestStretch, MARKER, Refit, runsIn, unspaced } from './cut-words.ts';
import { NARROWS_AFTER_CUT, placesIn, squeezesFor, type Tails } from './tail-room.ts';

export type Known = Map<Element, { words: string; around: (Element | null)[]; cut: Element[]; squeeze: string }>;

type Seen = { cut: number[]; squeeze: string };

export type Memory = { lines: Map<string, Seen>; tails: Map<string, Tails> };

export const noMemory = (): Memory => ({ lines: new Map(), tails: new Map() });

const LINES = 'p,li,h2,h3';
const LOOKS_KEPT = 3;
const CHANGES = { childList: true, subtree: true, characterData: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-size', 'data-flush', 'style'] };

function textsFrom(first: Text): Text[] {
  const texts = [first];
  for (let next = first.nextSibling; next instanceof Text; next = next.nextSibling) texts.push(next);
  return texts;
}

function holdsCut(texts: Text[], whole: string, from: number, fits: number): boolean {
  const range = document.createRange();
  const place = placesIn(texts);
  const long = runsIn(texts.map(({ data }) => data).join('')).filter(({ index, 0: run }) => unspaced(whole, from + index, from + index + run.length, fits) > fits);
  if (long.length === 0) return false;
  const joined = drawsJoined(texts[0]!.parentElement!, long.map(([run]) => run));
  return long.some(({ index, 0: run }, i) => {
    if (!joined[i]) return false;
    range.setStart(...place(index));
    range.setEnd(...place(index + run.length));
    return breaksInside(range);
  });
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

const writtenOut = (el: Node) => new XMLSerializer().serializeToString(el);

const openingOf = (el: Element) => writtenOut(el.cloneNode());

function insideOf(line: Element, box: Element): string {
  let around = '';
  for (let el = line.parentElement; el && el !== box; el = el.parentElement) around += `${openingOf(el)}>`;
  return around;
}

function keep<T>(all: Map<string, T>, key: string, one: T): T {
  all.delete(key);
  all.set(key, one);
  return one;
}

function forgetOldest(all: Map<string, unknown>, most: number): void {
  for (const key of all.keys()) {
    if (all.size <= most) return;
    all.delete(key);
  }
}

function measure(box: HTMLElement, known: Known, long: readonly { line: HTMLElement; texts: Text[]; fits: number; tails: Tails | null }[]): void {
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

export function cutRules(box: HTMLElement, known: Known, memory = noMemory()): string {
  const lines = joins(box.textContent ?? '') ? linesOf(box) : new Map<Element, Text[]>();
  const was = new Map(known);
  known.clear();
  const long: { line: HTMLElement; texts: Text[]; fits: number; tails: Tails | null }[] = [];
  const asked = new Map<string, HTMLElement>();
  const alike: { line: HTMLElement; key: string }[] = [];
  for (const [one, texts] of lines) {
    const line = one as HTMLElement;
    const words = texts.map(({ data }) => data).join('\n');
    const around = texts.map((text) => text.parentElement);
    const seen = was.get(line);
    const same = seen?.words === words && around.every((el, i) => el === seen.around[i]);
    known.set(line, same ? seen : { words, around, cut: [], squeeze: '' });
    if (same || !joins(words.replaceAll('\n', ''))) continue;
    const inside = line === box ? '' : insideOf(line, box);
    const key = line === box ? '' : `${inside}${writtenOut(line)}`;
    if (key) alike.push({ line, key });
    if (key && (memory.lines.has(key) || asked.has(key))) continue;
    if (key) asked.set(key, line);
    const fits = lettersThatFit(line);
    const longest = longestStretch(texts.map(({ data }) => data).join('')) - (line.tagName === 'LI' ? 0 : MARKER);
    if (longest <= fits) continue;
    const face = `${inside}${openingOf(line)}`;
    const tails = line === box || line.firstElementChild ? null : keep(memory.tails, face, memory.tails.get(face) ?? new Map());
    long.push({ line, texts, fits, tails });
  }
  if (long.length > 0) measure(box, known, long);
  for (const [key, line] of asked) {
    const { cut, squeeze } = known.get(line)!;
    const parts = [line, ...line.querySelectorAll('*')];
    memory.lines.set(key, { cut: cut.map((el) => parts.indexOf(el as HTMLElement)), squeeze });
  }
  for (const { line, key } of alike) {
    const { cut, squeeze } = keep(memory.lines, key, memory.lines.get(key)!);
    const now = known.get(line)!;
    now.squeeze = squeeze;
    if (asked.get(key) === line || cut.length === 0) continue;
    const parts = [line, ...line.querySelectorAll('*')];
    now.cut = cut.map((at) => parts[at]!);
  }
  forgetOldest(memory.lines, LOOKS_KEPT * (lines.size + 1));
  forgetOldest(memory.tails, LOOKS_KEPT * (lines.size + 1));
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
    let memory = noMemory();
    let shape = '';
    const shapeOf = () => {
      const { width, fontFamily, fontSize } = getComputedStyle(el);
      return `${width} ${fontSize} ${fontFamily}`;
    };
    const changed = new MutationObserver((records) => look(records));
    const look = (records: readonly MutationRecord[] = []) => {
      for (const line of linesChanged([...records, ...changed.takeRecords()], el)) known.delete(line);
      const now = cutRules(el, known, memory);
      changed.takeRecords();
      if (rules.textContent === now) return;
      rules.textContent = now;
      refit();
    };
    const lookAll = () => {
      shape = shapeOf();
      known.clear();
      memory = noMemory();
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
