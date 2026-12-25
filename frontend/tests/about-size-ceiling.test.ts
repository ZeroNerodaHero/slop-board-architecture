import './alias.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const { markdownToHtml } = await import('../src/infra/markdown.ts');
const { SIZES } = await import('../src/shared-components/about/drawing-cost.ts');
const { BOXED_MOST, deepSizes, wayOf } = await import('../src/shared-components/about/size-boxes.ts');

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src/shared-components/about', file), 'utf8');

test('size marks that grow letters stop at one ceiling, which three of the largest just reach', () => {
  const rules = [...src('HtmlView.tsx').matchAll(/\[data-size="(\w+)"\]\]:text-\[length:([^\]]+)\]/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(rules, [
    ['xs', '0.75em'],
    ['sm', '0.875em'],
    ['lg', 'min(1.25em,8rem)'],
    ['xl', 'min(1.5em,8rem)'],
    ['2xl', 'min(2em,8rem)']
  ]);
  assert.ok(src('HtmlView.tsx').includes('[&:not([contenteditable])_[data-size]_[data-size]_[data-size]_[data-size]]:contents'));
});

test('every size that grows letters grows the lines of a heading too', () => {
  const view = src('HtmlView.tsx');
  const grown = [...view.matchAll(/\[&_\[data-size="(\w+)"\]\]:leading-relaxed/g)].map((m) => m[1]);
  assert.deepEqual(grown, Object.keys(SIZES).filter((size) => SIZES[size]! > 1));
  for (const head of ['h2', 'h3']) assert.match(view, new RegExp(`^  ${head}: `.concat('`[^`]*\\$\\{BIG_WORDS\\}`'), 'm'));
});

test('only a size mark inside three others is deep', () => {
  const nest = (n: number, words: string) => '{lg|'.repeat(n) + words + '}'.repeat(n);
  for (const md of ['words', nest(3, 'a **b** c'), `${nest(3, 'a')} ${nest(3, 'b')}`, nest(1, 'a ').repeat(20), `**${nest(3, '[a](https://x.example)')}**`]) assert.equal(deepSizes(markdownToHtml(md)), false, md);
  for (const md of [nest(4, 'a'), `# ${nest(4, 'a')}`, `${nest(2, 'a')}\n- ${nest(3, `b **${nest(1, 'c')}**`)}`]) assert.equal(deepSizes(markdownToHtml(md)), true, md);
});

const MARKS = ['xs', 'sm', 'lg', 'xl', '2xl'];
const nested = (marks: string[], words: string) => marks.reduceRight((inner, mark) => `{${mark}|${inner}}`, words);
const many = (n: number, mark: string) => Array<string>(n).fill(mark);
const steps = (n: number, left: string, right: string, mark = (i: number) => MARKS[i % 5]!) => {
  let text = 'z';
  for (let i = n; i--; ) text = `${left} {${mark(i)}|${text}} ${right}`;
  return text;
};
const wayFor = (md: string) => wayOf(markdownToHtml(md));

test('a text of very many pieces in nested sizes gets no box for each of them', () => {
  const lines: Record<string, string> = {
    'every size in turn': `${steps(31, 'a', 'b')} `.repeat(6),
    'one size': `${steps(31, 'a', 'b', () => 'xl')} `.repeat(6),
    '8 deep': `${steps(8, 'a', 'b')} `.repeat(25),
    '16 deep': `${steps(16, 'a', 'b')} `.repeat(12),
    'a paragraph each': `${steps(31, 'a', 'b')}\n`.repeat(6),
    'bold at every level': `${steps(20, 'a **b** c', 'd **e** f')} `.repeat(6),
    'a link at every level': `${steps(16, 'a [b](https://x.example) c', 'd')} `.repeat(12)
  };
  for (const [name, md] of Object.entries(lines)) assert.equal(wayFor(md), 'lines', name);
  const runs: Record<string, string> = {
    'bold words': nested(many(4, 'xl'), 'a **b** '.repeat(500)),
    'small italic words': nested(many(8, 'sm'), 'a *b* '.repeat(500)),
    links: nested(many(4, 'lg'), 'a [b](https://x.example) '.repeat(300))
  };
  for (const [name, md] of Object.entries(runs)) assert.equal(wayFor(md), 'runs', name);
});

test('a text with a few nested sizes keeps a box around each run of words', () => {
  const five = steps(5, 'one', 'two');
  const texts = [five, `${five}\n`.repeat(12), nested(many(5, 'lg'), 'cat **bold** and [link](https://x.example)'), steps(31, 'a', 'b'), nested(many(32, 'xl'), 'river '.repeat(1_500)), `${nested(many(3, 'xl'), 'a **b** c')} `.repeat(60)];
  for (const md of texts) assert.equal(wayFor(md), 'words', md.slice(0, 60));
});

test('the last text with a box for each piece has as many pieces as the limit', () => {
  const deep = (md: string) => nested(many(4, 'xl'), md);
  assert.equal(wayFor(deep('a**b**'.repeat(BOXED_MOST))), 'words');
  assert.equal(wayFor(deep('a**b**'.repeat(BOXED_MOST + 1))), 'runs');
  const apart = (n: number) => nested(many(4, 'xl'), 'a{sm|**b**}'.repeat(n));
  assert.equal(wayFor(apart(BOXED_MOST / 2)), 'words');
  assert.equal(wayFor(apart(BOXED_MOST / 2 + 1)), 'words');
  assert.equal(wayFor(apart(BOXED_MOST + 1)), 'lines');
});
