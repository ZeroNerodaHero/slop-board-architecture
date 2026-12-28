import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boldHeadsHtml, htmlToMarkdown, markdownToHtml } from '../src/infra/about-blocks.ts';

const site = 'https://x.example/';
const large = (html: string) => `<p><span data-size="lg">${html}</span></p>`;
const link = (words: string, href: string) => `<a href="${href}">${words}</a>`;
const coded = (s: string) => s.replace(/%7B/g, '{').replace(/%7D/g, '}');

function opened(html: string, times = 3): string[] {
  const saved = [htmlToMarkdown(html)];
  for (let i = 0; i < times; i += 1) saved.push(htmlToMarkdown(boldHeadsHtml(saved.at(-1) ?? '')));
  return saved;
}

test('an address with braces in large text leads where it says', () => {
  const saved = opened(large(`${site}{id}`));
  assert.deepEqual(new Set(saved), new Set([`{lg|${site}{id}}`]));
  assert.equal(markdownToHtml(saved[0] ?? ''), large(link(`${site}{id}`, `${site}%7Bid%7D`)));
});

test('a large address with pairs of braces is the same link each time the box is opened', () => {
  for (const end of ['{id}', '{{id}}', '{a}/{b}', '{a{b}c}', '{}', '?q={id}', 'search{?q}', '{a?b=c}', '#{id}', '{a_b}', '{id}~me'])
    for (const [before, after] of [
      ['', ''],
      ['see ', ' now'],
      ['{', '}'],
      ['a {b} ', ', {c}']
    ])
      for (const [open, close] of [
        ['', ''],
        ['<strong>', '</strong>'],
        ['<s>', '</s>']
      ])
        for (const saved of opened(large(`${open}${before}${site}${end}${after}${close}`)))
          assert.equal(coded(markdownToHtml(saved)), large(`${open}${before}${link(site + end, site + end)}${after}${close}`), saved);
});

test('a large address with braces before its path is the same link each time the box is opened', () => {
  for (const words of ['https://{user}.x.example/a', 'https://x.example{a}/{b}', `${site}{a}/${site}{b}`]) assert.deepEqual(new Set(opened(large(words))), new Set([`{lg|${words}}`]));
});

test('a named link in large text keeps an address with braces', () => {
  for (const end of ['{id}', 's{?q}', '?q={id}', '?a}b', '?a{b']) {
    const html = large(link('my page', site + end));
    for (const saved of opened(html)) assert.equal(coded(markdownToHtml(saved)), html, saved);
  }
  for (const saved of opened(large(`[my page](${site}s{?q})`))) assert.equal(coded(markdownToHtml(saved)), large(link('my page', `${site}s{?q}`)), saved);
});

test('braces beside an address, alone in it or spelled like a size are saved as before', () => {
  for (const [html, md] of [
    ['a {b} c', '{lg|a \\{b\\} c}'],
    [`{${site}ab}`, `{lg|\\{${site}ab\\}}`],
    [`${site}ab {c}`, `{lg|${site}ab \\{c\\}}`],
    [`${site}a}b`, `{lg|${site}a\\}b}`],
    [`${site}{a`, `{lg|${site}\\{a}`],
    [`${site}{lg|}`, `{lg|${site}\\{lg|\\}}`],
    ['https://x.example{a}', '{lg|https://x.example\\{a\\}}'],
    [`${site}ab,https://x.example{a}`, `{lg|${site}ab,https://x.example\\{a\\}}`],
    ['https://x.example{a}[', '{lg|https://x.example\\{a\\}[}'],
    [`{b\\} ${site}{id}`, `{lg|\\{b\\\\\\} ${site}\\{id\\}}`],
    [`${site}{lg|a}/{id}`, `{lg|${site}\\{lg|a\\}/\\{id\\}}`]
  ] as const) {
    assert.equal(htmlToMarkdown(large(html)), md);
    assert.equal(opened(large(html))[3], md);
  }
  assert.equal(htmlToMarkdown(`<p>${site}{id} ${link('my page', `${site}?a}b`)}</p>`), `${site}{id} [my page](${site}?a}b)`);
});

test('a large address that was saved with backslashes stays as it is', () => {
  const md = `see {lg|${site}\\{id\\}}`;
  assert.deepEqual(new Set(opened(markdownToHtml(md))), new Set([md]));
});

test('a large address with braces that touches another address is saved as it was typed', () => {
  for (const words of ['https://a.example|https://b.example/{id}', 'see https://a.example|https://{u}.b.example/ now']) {
    const saved = opened(large(words));
    assert.deepEqual(new Set(saved), new Set([`{lg|${words}}`]));
    assert.equal(coded(markdownToHtml(saved[0] ?? '')).replace(/<\/?a\b[^>]*>/g, ''), large(words));
  }
});

const sizes = ['xs', 'sm', 'lg', 'xl', '2xl'];
const sizedAs = (size: string, words: string) => `<span data-size="${size}">${words}</span>`;

test('a large full stop behind an address stays out of the link', () => {
  for (const size of sizes)
    for (const address of [`${site}ab`, `${site}a_(b)`, `${site}{id}`, `${site}?a=1`])
      for (const sign of ['.', ',', '!', ')', '”', '. Next', `. ${link(`${site}c`, `${site}c`)}`]) {
        const html = `<p>see ${link(address, address)}${sizedAs(size, sign)}</p>`;
        for (const typed of [html, `<p>see ${address}${sizedAs(size, sign)}</p>`]) for (const saved of opened(typed)) assert.equal(coded(markdownToHtml(saved)), html, saved);
      }
});

test('a size ends an address where a space would, but not behind a slash', () => {
  const linked = (html: string) => /<a href="[^"]*">(.*?)<\/a>/.exec(markdownToHtml(htmlToMarkdown(html)))?.[1]?.replace(/<[^>]*>/g, '');
  for (const address of [`${site}ab`, `${site}ab/`, `${site}a(b`, `${site}q?a=1`, 'https://x.example'])
    for (const signs of ['', '.', ',', ':', '?', ')', "'", '-', '/', ']', '”', '?!', ')).'])
      for (const before of ['', '(', '(see ', '“']) {
        const typed = `${before}${address}${signs}`;
        for (const size of sizes) assert.equal(linked(`<p>${typed}${sizedAs(size, 'Next')}</p>`), linked(typed.endsWith('/') ? `<p>${typed}Next</p>` : `<p>${typed} next</p>`), typed);
      }
});

test('a size behind an address keeps its look inside other looks', () => {
  for (const tag of ['strong', 'em', 's', 'u'])
    for (const html of [
      `<p><${tag}>${link(`${site}ab`, `${site}ab`)}${sizedAs('lg', '.')}</${tag}></p>`,
      `<p>${link(`${site}ab`, `${site}ab`)}${sizedAs('lg', `<${tag}>Next</${tag}>`)}</p>`,
      large(`${link(`${site}ab`, `${site}ab`)}${sizedAs('sm', '.')}<${tag}>Next</${tag}>`)
    ])
      for (const saved of opened(html)) assert.equal(markdownToHtml(saved), html, saved);
});
