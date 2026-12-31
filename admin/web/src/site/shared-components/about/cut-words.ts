import { cloneElement, createContext, createElement, Fragment, isValidElement, type ReactNode, type RefObject, useContext, useLayoutEffect, useRef, useState } from 'react';

import { onFontArrives } from '@/infra/font-arrivals';

const RUN = /[\p{L}\p{M}]+/gu;
const JOINS = /tt|ff/;
const HEIGHT_TURNS = 5;
const NONE: ReadonlySet<number> = new Set();

export const Refit = createContext<() => void>(() => undefined);

export const joins = (text: string): boolean => JOINS.test(text);

const joinedRuns = (text: string) => (joins(text) ? Array.from(text.matchAll(RUN)).filter(([run]) => joins(run)) : []);

export function cutIn(root: HTMLElement): ReadonlySet<number> {
  const apart = root.querySelectorAll<HTMLElement>('[data-cut]');
  for (const one of apart) one.style.fontVariantLigatures = 'normal';
  const cut = new Set<number>();
  const range = document.createRange();
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let at = 0;
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    for (const run of joinedRuns(node.data)) {
      range.setStart(node, run.index);
      range.setEnd(node, run.index + run[0].length);
      const lines = Array.from(range.getClientRects()).filter(({ width }) => width > 0);
      const first = lines[0];
      if (first && lines.some(({ top }) => Math.abs(top - first.top) > first.height / 2)) cut.add(at);
      at += 1;
    }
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
    for (const run of joinedRuns(text)) {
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
    const look = (always: boolean) => {
      const { width, height } = getComputedStyle(el);
      if (!always && wide === width && (high === height || turns >= HEIGHT_TURNS)) return;
      turns = wide === width ? turns + 1 : 0;
      wide = width;
      high = height;
      const now = cutIn(el);
      setSeen((was) => (was.words === words && was.cut.size === now.size && [...now].every((one) => was.cut.has(one)) ? was : { words, cut: now }));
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
