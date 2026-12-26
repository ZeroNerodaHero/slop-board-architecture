import assert from 'node:assert/strict';
import { test } from 'node:test';

import { html, pageOf, show } from './fake-editor.ts';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { markdownToHtml } = await import('../src/infra/markdown.ts');
const { HtmlView } = await import('../src/shared-components/about/HtmlView.tsx');
const { boxWords } = await import('../src/shared-components/about/size-boxes.ts');

const typed = (n: number, words: string) => '{lg|'.repeat(n) + words + '}'.repeat(n);
const sized = (n: number, words: string) => '<span data-size="lg">'.repeat(n) + words + '</span>'.repeat(n);
const boxed = (words: string) => `<span>${words}</span>`;
const view = (md: string) =>
  renderToStaticMarkup(createElement(HtmlView, { html: markdownToHtml(md) }))
    .replace(/ class="[^"]*"/g, '')
    .replace(/^<div>|<\/div>$/g, '');

const DEEP = typed(4, 'a **b** c');
const WITH_BOXES = `<p>${sized(4, `${boxed('a ')}<strong>b</strong>${boxed(' c')}`)}</p>`;

test('words in a size mark inside three others get a box on the public page', () => {
  assert.equal(view(DEEP), WITH_BOXES);
  assert.equal(view(typed(3, `a ${typed(1, 'b')} c`)), `<p>${sized(3, `a ${sized(1, boxed('b'))} c`)}</p>`);
});

test('words in up to three size marks get no box', () => {
  assert.equal(view(typed(3, 'a **b** c')), `<p>${sized(3, 'a <strong>b</strong> c')}</p>`);
});

test('line breaks stand in the box of the words around them', () => {
  for (const words of ['a<br>b', 'a<wbr>b<wbr>c', '<br>a']) {
    const body = pageOf(sized(4, `${words}<em>d</em>`));
    boxWords(body as unknown as Element, 'words');
    assert.equal(body.innerHTML, sized(4, `${boxed(words)}<em>d</em>`));
  }
});

test('the editor draws the same boxes at rest, and none in the open box', () => {
  const plain = WITH_BOXES.replaceAll(boxed('a '), 'a ').replaceAll(boxed(' c'), ' c');
  for (const [editable, want] of [[false, WITH_BOXES], [true, plain], [false, WITH_BOXES]] as const) {
    show(DEEP, editable);
    assert.equal(html(), want);
  }
});
