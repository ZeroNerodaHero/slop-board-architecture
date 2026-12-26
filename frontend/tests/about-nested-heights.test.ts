import assert from 'node:assert/strict';
import { test } from 'node:test';

import './fake-editor.ts';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { HtmlView } = await import('../src/shared-components/about/HtmlView.tsx');
const { markdownToHtml } = await import('../src/infra/about-blocks.ts');
const { BOXED_MOST } = await import('../src/shared-components/about/size-boxes.ts');

const draw = (md: string) => renderToStaticMarkup(createElement(HtmlView, { html: markdownToHtml(md) }));
const nest = (marks: string[], words: string) => marks.reduceRight((inner, mark) => `{${mark}|${inner}}`, words);
const four = (mark: string, words: string) => nest([mark, mark, mark, mark], words);
const MANY = 'a{sm|b}'.repeat(BOXED_MOST);
const raised = (html: string) => [...html.matchAll(/<(\w+)[^>]*? style="line-height:calc\(min\(([\d.]+)em, 8rem\) \* 1\.625\)"/g)].map((m) => [m[1], Number(m[2])]);

test('past the limit only the mark around the large letters gets their line height, not the sentences beside it', () => {
  assert.deepEqual(raised(draw(`we go home ${four('xl', MANY)} again\nand sleep`)), [['span', 1.5]]);
  assert.deepEqual(raised(draw(`${four('xl', MANY)} we sleep ${four('2xl', 'z')}`)), [
    ['span', 1.5],
    ['span', 2]
  ]);
  assert.deepEqual(raised(draw(four('sm', MANY.replaceAll('sm', 'xs')))), []);
});

test('bold words and links inside a mark get the line height of their own letters', () => {
  assert.deepEqual(raised(draw(`${four('sm', MANY)} ${nest(['lg', 'lg', 'lg'], '**{xl|a}** [{2xl|b}](https://x.example)')}`)), [
    ['strong', 1.5],
    ['a', 2]
  ]);
});

test('a text with very many large marks gets one line height for each paragraph', () => {
  const apart = (n: number) => `${four('lg', 'a')} `.repeat(n);
  assert.deepEqual(raised(draw(`${four('sm', MANY)} ${apart(BOXED_MOST)}`)).length, BOXED_MOST);
  assert.deepEqual(raised(draw(`${four('sm', MANY)} ${apart(BOXED_MOST + 1)}\nand sleep`)), [['p', 1.25 ** 4]]);
});

const inside = (md: string) =>
  /<span data-size="xl"><span data-size="xl"><span data-size="xl"><span data-size="xl">(.*?)<\/span><\/span><\/span><\/span><\/p>/.exec(draw(md))?.[1];

test('up to the limit each run of words has a box, past it each row of words, bold words and links', () => {
  assert.equal(inside(four('xl', 'a **b** c')), '<span>a </span><strong class="font-bold text-textPrimary">b</strong><span> c</span>');
  const rows = inside(four('xl', 'a**b**'.repeat(BOXED_MOST + 1)))!;
  assert.equal(rows, `<span>${'a<strong class="font-bold text-textPrimary">b</strong>'.repeat(BOXED_MOST + 1)}</span>`);
  const mixed = inside(four('xl', `${'a**b**'.repeat(BOXED_MOST + 1)}{sm|c}d`))!;
  assert.ok(mixed.endsWith('</strong></span><span data-size="sm"><span>c</span></span><span>d</span>'), mixed.slice(-120));
});

test('a text that gets line heights has no boxes', () => {
  assert.doesNotMatch(draw(four('xl', MANY)), /<span>/);
});

test('large letters in one line of a list or a quote raise no other line', () => {
  const apart = `${four('lg', 'a')} `.repeat(BOXED_MOST + 1);
  const lines = raised(draw(`${four('sm', MANY)}\n- we sleep\n- ${apart}\n- we go\n\n> and go\n\nhome`));
  assert.deepEqual(lines, [['li', 1.25 ** 4]]);
});
