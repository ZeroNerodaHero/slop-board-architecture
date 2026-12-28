import assert from 'node:assert/strict';
import { test } from 'node:test';

import { htmlToMarkdown, markdownToHtml, openedHtml } from '../src/infra/about-blocks.ts';
import { addressFinder } from '../src/infra/markdown.ts';

const typed = 'https://y.example/b';
const page = '<a href="https://x.example/a">my page</a>';
const link = (words: string, href = words) => `<a href="${href}">${words}</a>`;

function shown(html: string): string {
  const out = markdownToHtml(htmlToMarkdown(html));
  assert.equal(markdownToHtml(htmlToMarkdown(openedHtml(out))), out);
  return out;
}

test('an address typed directly in front of a link stays beside it', () => {
  assert.equal(htmlToMarkdown(`<p>${typed}${page}</p>`), `[${typed}](${typed})[my page](https://x.example/a)`);
  for (const [open, close] of [
    ['<p>', '</p>'],
    ['<p>see ', ' now</p>'],
    ['<p>(“', '”)</p>'],
    ['<ul><li>', '</li></ul>'],
    ['<ol><li>', '</li></ol>'],
    ['<blockquote>', '</blockquote>'],
    ['<h2>', '</h2>'],
    ['<p><strong>', '</strong></p>'],
    ['<p>a <em>', '</em> b</p>'],
    ['<p><s>', '</s></p>'],
    ['<p>a <span data-size="lg">', '</span></p>']
  ] as const)
    for (const signs of ['', '.', ',', '!', ')']) assert.equal(shown(`${open}${typed}${signs}${page}${close}`), `${open}${link(typed)}${signs}${page}${close}`);
});

test('every address in front of a link keeps its own letters', () => {
  for (const [words, href = words] of [
    ['https://y.example/a_(b)'],
    ['https://y.example/?a=1&amp;b=2'],
    ['https://y.example/a_b'],
    ['https://y.example/', 'https://y.example/'],
    ['https://y.example/é', 'https://y.example/%C3%A9'],
    ['https://y.example/{id}', 'https://y.example/%7Bid%7D']
  ] as const)
    for (const next of [page, link('https://x.example/a'), link('[1]', 'https://x.example/a'), link('*a*', 'https://x.example/a'), link('<em>a</em> b', 'https://x.example/a')])
      assert.equal(shown(`<p>${words}${next}</p>`), `<p>${link(words, href)}${next}</p>`);
  assert.equal(shown(`<p>${typed}${page}${typed}${page} ${typed}</p>`), `<p>${link(typed)}${page}${link(typed)}${page} ${link(typed)}</p>`);
});

test('a text saved before is not changed by being opened', () => {
  for (const md of [`${typed}[my page](https://x.example/a)`, `- ${typed}.[my page](https://x.example/a)`, `https://y.example[my page](https://x.example/a)`, `${typed} [my page](https://x.example/a)`])
    assert.equal(htmlToMarkdown(openedHtml(markdownToHtml(md))), md);
});

test('an address read up to a place ends as in a text that stops there', () => {
  let seed = 20261228;
  const pick = <T>(list: readonly T[]) => list[(seed = (seed * 48271) % 2147483647) % list.length] as T;
  const parts = ['see ', '(', ') ', '“', '” ', '« ', '» ', '«', '[', '] ', 'x', '.', ', ', '/y', 'z)', '”y', '»y', '}', '{lg|'];
  let cut = 0;
  for (let i = 0; i < 4000; i += 1) {
    const before = Array.from({ length: 6 }, () => pick(parts)).join('').replace(/[\p{L}\p{N}]+$/u, '');
    const address = `https://a.example/${pick(parts)}${pick(parts)}`;
    const text = `${before}${address}${pick(parts)}${pick(parts)}`;
    const stop = before.length + address.length;
    const end = addressFinder(text).bareEndIn(before.length, stop);
    assert.equal(end, addressFinder(text.slice(0, stop)).bareEnd(before.length), text);
    if (addressFinder(text).bareEnd(before.length) > stop) cut += 1;
  }
  assert.ok(cut > 300, `${cut}`);
});

function lettersRead(html: string): number {
  const { includes, charCodeAt } = String.prototype;
  let read = 0;
  String.prototype.includes = function (...args) {
    read += 1;
    return includes.apply(this, args);
  };
  String.prototype.charCodeAt = function (at) {
    read += 1;
    return charCodeAt.call(this, at);
  };
  try {
    htmlToMarkdown(html);
  } finally {
    Object.assign(String.prototype, { includes, charCodeAt });
  }
  return read;
}

test('twice as many addresses with a bold piece in one line take twice the reading', () => {
  for (const unit of ['https://a.b/x<b>bold</b>y ', '(https://a.b/x<b>bold</b>y) ', 'https://a.b/x<b>bold</b>y\u00a0']) {
    const [half, full] = [5_000, 10_000].map((size) => lettersRead(`<p>${unit.repeat(size / unit.replace(/<[^>]*>/g, '').length)}</p>`)) as [number, number];
    assert.ok(half > 5_000 && full < half * 2.2, `${half} and ${full} for ${unit}`);
  }
});
