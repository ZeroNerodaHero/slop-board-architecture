import type { CSSProperties } from 'react';

import { mixes } from './about/directions.ts';
import { BLOCK_MOST, costOf, plainWeight } from './about/drawing-cost.ts';
import { lateSigns, type Signs, SIGNS_MOST, signsIn } from './about/sign-font.ts';
import { fewTurns } from './few-turns.ts';

const GAPS = /[\s/\-\p{Ideographic}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\p{RI}]+/u;
const SIMPLE = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Common}]/gu;
const SPACELESS = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;
const STACKS = /(?:\p{L}\u1039){30}/gu;

const LAZY = '[content-visibility:auto]';
export const WAITING = '[class*="content-visibility:auto"]';
const UNCLIPPED = '[overflow-clip-margin:4rem]';
const ANYWHERE = '[line-break:anywhere]';

const WORD = 40;
const SENTENCE = 400;
const LETTER_COST = 5_000;
const LINE_COST = 2_500;
const MOST = 500_000;
const LINE_LETTERS = 45;
const PREVIEW = 800;
const UNBROKEN = 150;
const NARROW = 300;
const NEAR_MOST = 5;
const ROW_MOST = 10;
const PREVIEW_MOST = 20;
const WEBKIT = !!globalThis.CSS?.supports?.('-webkit-nbsp-mode', 'space');
const GLUE = /[\u0f0b\u180e\u2060\ufeff]|\u00a0(?=\p{M})|(?<=\p{RI})\u200d/gu;
const GLUE_MOST = 100;
const FIVE_WORDS = /(?:[^\s\u200b]+[\s\u200b]*|[\s\u200b]+){1,5}/g;
const NOT_LATIN = /[\u0250-\uffff]/;
const LONG_NOT_LATIN = /(?:(?!\s)[^\0-\u024f]){40}(?!\p{M})/gu;

export interface TextBound {
  text: string;
  className: string;
  style: CSSProperties;
}

function runCost(run: string): number {
  const letters = run.length;
  if (letters <= WORD) return 0;
  if (letters <= SENTENCE && run.replace(SPACELESS, '').length * 2 < letters) return 0;
  return letters ** 2 + run.replace(SIMPLE, '').length * LETTER_COST;
}

const turnsMs = (text: string): number => (mixes(text) && !fewTurns(text) ? costOf({ ...plainWeight(text), directions: 0, reach: 0 }, NARROW) : 0);

const switches = (text: string): boolean => mixes(text) && plainWeight(text).runs.some(({ turns, letters }) => turns * 20 > letters);

const waits = (text: string): boolean => (WEBKIT ? (text.match(GLUE)?.length ?? 0) > GLUE_MOST : lateSigns(text) > SIGNS_MOST);

const HEIGHTS_MOST = 300;
const heights = new Map<string, string>();

function keepHeight(raw: string, height: string): void {
  heights.delete(raw);
  heights.set(raw, height);
  if (heights.size > HEIGHTS_MOST) heights.delete(heights.keys().next().value!);
}

export const drawnWhole = (raw: string) => (el: HTMLElement | null) => {
  if (!el) return;
  const seen = (e: Event) => {
    if (e.target !== el || (e as ContentVisibilityAutoStateChangeEvent).skipped) return;
    if (el.classList.contains(UNCLIPPED)) el.style.contentVisibility = 'visible';
    const { height } = getComputedStyle(el);
    if (parseFloat(height) > 0) keepHeight(raw, height);
  };
  el.addEventListener('contentvisibilityautostatechange', seen);
  return () => el.removeEventListener('contentvisibilityautostatechange', seen);
};

export function textBound(raw: string): TextBound | null {
  const bound = boundOf(raw, waits(raw));
  const height = heights.get(raw);
  return bound && height ? { ...bound, style: { containIntrinsicSize: `100vw auto ${height}` } } : bound;
}

function boundOf(raw: string, late = false): TextBound | null {
  if (raw.length <= WORD) return null;
  const ms = turnsMs(raw);
  const text = raw.replace(STACKS, '$&\u200b');
  const lines = text.split('\n');
  const cost = text.split(GAPS).reduce((sum, run) => sum + runCost(run), lines.length * LINE_COST);
  const light = text === raw && ms <= NEAR_MOST && cost <= MOST;
  if (light && !late) return null;
  const tall = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / LINE_LETTERS)), 0);
  return {
    text,
    className: ms > BLOCK_MOST ? `${LAZY} ${ANYWHERE}` : light ? `${LAZY} ${UNCLIPPED}` : LAZY,
    style: { containIntrinsicSize: `100vw auto ${tall}lh` }
  };
}

const phrases = 'Segmenter' in Intl ? new Intl.Segmenter('th', { granularity: 'word' }) : null;

function unbroken(run: string): number {
  if (run.length <= WORD) return 0;
  const parts = !phrases || run.search(SPACELESS) < 0 ? [run] : Array.from(phrases.segment(run), (part) => part.segment);
  return parts.reduce((sum, part) => sum + (part.length > WORD ? part.replace(SIMPLE, '').length : 0), 0);
}

export function wordsBound(raw: string): TextBound | null {
  const bound = NOT_LATIN.test(raw) ? boundOf(raw) : null;
  if (!bound || bound.text !== raw) return bound;
  if (switches(raw)) return turnsMs(raw) > ROW_MOST ? bound : null;
  return raw.split(GAPS).reduce((sum, run) => sum + unbroken(run), 0) > UNBROKEN ? bound : null;
}

interface CardWords {
  text: string;
  className?: string;
}

export interface CardBound extends CardWords {
  signs: Signs;
}

export function cardWords(raw: string): CardWords {
  return wordsBound(raw) ? previewWords(raw) : { text: raw };
}

export function cardBound(raw: string): CardBound {
  return { ...cardWords(raw), signs: signsIn(raw) };
}

export function rowPieces(text: string): string[] {
  return (WEBKIT && NOT_LATIN.test(text) && text.match(FIVE_WORDS)) || [text];
}

export function previewBound(raw: string): CardBound {
  return { ...previewWords(raw), signs: signsIn(raw) };
}

function previewWords(raw: string): CardWords {
  if (!NOT_LATIN.test(raw) || !boundOf(raw)) return { text: raw };
  const start = raw.slice(0, PREVIEW).replace(/[\ud800-\udbff]$/, '');
  const text = (boundOf(start)?.text ?? start).replace(LONG_NOT_LATIN, '$&\u200b');
  return turnsMs(start) > PREVIEW_MOST ? { text, className: ANYWHERE } : { text };
}
