import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { inline, markdownToHtml } from '../src/infra/about-blocks.ts';

const CASES = JSON.parse(readFileSync(new URL('./about-md-cases.json', import.meta.url), 'utf8')) as { md: string; html: string }[];
const DEPTH = 32;
const OPEN = '<span data-size="lg">';

const nest = (deep: number, inner = 'x') => '{lg|'.repeat(deep) + inner + '}'.repeat(deep);
const spans = (inner: string) => OPEN.repeat(DEPTH) + inner + '</span>'.repeat(DEPTH);

test('the editor draws what the server renders, text for text', () => {
  assert.ok(CASES.length >= 155, 'cases were taken out');
  for (const { md, html } of CASES) assert.equal(markdownToHtml(md), html, md);
});

test('marks nest to the limit', () => {
  assert.equal(inline(nest(DEPTH)), spans('x'));
  assert.equal(inline(nest(DEPTH - 1, '**x**')), spans('x').replace(`${OPEN}x</span>`, '<strong>x</strong>'));
});

test('deeper marks are words', () => {
  assert.equal(inline(nest(DEPTH + 1)), spans('{lg|x}'));
  assert.equal(inline(nest(1999)), spans(nest(1999 - DEPTH)));
  for (const words of ['**x**', '*x*', '_x_', '__x__', '~~x~~', '[x](nope)']) assert.equal(inline(nest(DEPTH, words)), spans(words));
  assert.equal(inline(nest(DEPTH, '\\*x\\* https://x.example <i>')), spans('*x* <a href="https://x.example/">https://x.example</a> &lt;i&gt;'));
});

test('a hostile text is fast', () => {
  const long = (unit: string, letters = 10_000) => unit.repeat(Math.floor(letters / unit.length));
  const mixed = '{lg|**a __b ~~c '.repeat(400) + ' d~~ e__ f**}'.repeat(270);
  for (const md of [long('['), `${long('[')}](`, long('*'), long('** '), long('_'), long('__ '), long('`'), long('{'), long('{lg|', 40_000), long('~~~~'), long('~~ '), long('https://'), nest(1999), mixed]) {
    let took = Infinity;
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now();
      markdownToHtml(md);
      took = Math.min(took, performance.now() - start);
    }
    assert.ok(took < 100, `${took} ms for ${md.slice(0, 20)}`);
  }
});

test('any two signs are read in one pass', () => {
  const long = (unit: string) => unit.repeat(Math.floor(20_000 / unit.length));
  const signs = ['[', '](', '(', '&', '*', '.', ' ', 'http://', ']', '“', '”'];
  const quick = (md: string) => {
    const start = performance.now();
    markdownToHtml(md);
    return performance.now() - start < 50;
  };
  for (const a of signs)
    for (const b of signs)
      for (const md of [`${long(a)}](${long(b)})`, `(${long(a)}${long(b)})`, `${long(a + b).repeat(2)})`]) assert.ok(quick(md) || quick(md) || quick(md), `${a} and ${b}`);
});
