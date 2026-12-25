import type { CSSProperties } from 'react';

import { loadOf, withoutMarks } from './about/directions.ts';

const GAPS = /[\s/\-\p{Ideographic}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\p{RI}]+/u;
const SIMPLE = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Common}]/gu;
const SPACELESS = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;
const STACKS = /(?:\p{L}\u1039){30}/gu;

const LAZY = '[content-visibility:auto]';
const TYPED = '[unicode-bidi:isolate-override] [&_*]:[unicode-bidi:isolate-override]';

const WORD = 40;
const SENTENCE = 400;
const LETTER_COST = 5_000;
const LINE_COST = 2_500;
const MOST = 500_000;
const LINE_LETTERS = 45;
const PREVIEW = 800;
const NOT_LATIN = /[\u0250-\uffff]/;
const LONG = /\S{40}(?!\p{M})/gu;
const LONG_NOT_LATIN = /(?:(?!\s)[^\0-\u024f]){40}(?!\p{M})/gu;

export interface TextBound {
  text: string;
  typed: boolean;
  className: string;
  style: CSSProperties;
}

function runCost(run: string): number {
  const letters = run.length;
  if (letters <= WORD) return 0;
  if (letters <= SENTENCE && run.replace(SPACELESS, '').length * 2 < letters) return 0;
  return letters ** 2 + run.replace(SIMPLE, '').length * LETTER_COST;
}

export function textBound(raw: string): TextBound | null {
  if (raw.length <= WORD) return null;
  const typed = raw.split('\n').reduce((sum, line) => sum + loadOf(line), 0) > 1;
  const loose = raw.replace(STACKS, '$&\u200b');
  const text = typed ? withoutMarks(loose) : loose;
  const lines = text.split('\n');
  const cost = text.split(GAPS).reduce((sum, run) => sum + runCost(run), lines.length * LINE_COST);
  if (text === raw && !typed && cost <= MOST) return null;
  const tall = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / LINE_LETTERS)), 0);
  return {
    text,
    typed,
    className: typed ? `${LAZY} ${TYPED}` : LAZY,
    style: { containIntrinsicSize: `100vw auto ${tall}lh` }
  };
}

export function wordsBound(raw: string): TextBound | null {
  return NOT_LATIN.test(raw) ? textBound(raw) : null;
}

export function previewBound(raw: string): { text: string; className?: string } {
  if (!wordsBound(raw)) return { text: raw };
  const start = raw.slice(0, PREVIEW).replace(/[\ud800-\udbff]$/, '');
  const bound = textBound(start);
  const text = bound?.text ?? start;
  if (bound?.typed) return { text: text.replace(LONG, '$&\u200b'), className: TYPED };
  return { text: text.replace(LONG_NOT_LATIN, '$&\u200b') };
}
