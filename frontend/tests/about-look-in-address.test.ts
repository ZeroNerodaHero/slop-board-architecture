import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boldHeadsHtml, htmlToMarkdown, markdownToHtml, openedHtml } from '../src/infra/about-blocks.ts';

const site = 'https://x.example/';
const LOOKS = [
  ['<strong>', '</strong>'],
  ['<em>', '</em>'],
  ['<s>', '</s>'],
  ['<span data-size="lg">', '</span>'],
  ['<span data-size="sm">', '</span>']
] as const;

function shown(words: string): string {
  const page = markdownToHtml(htmlToMarkdown(`<p>${words}</p>`));
  assert.equal(markdownToHtml(htmlToMarkdown(openedHtml(page))), page);
  return page;
}

test('a word with a look inside a fresh address stays in its link', () => {
  for (const [open, close] of LOOKS)
    for (const [before, word, behind] of [
      [site, 'songs', ''],
      [site, 'songs', '/new'],
      [`${site}a/`, 'songs', '?a=1'],
      [`${site}?a=`, 'songs', ''],
      ['https://x.', 'example', '/songs'],
      [`${site}a-`, 'b', '-c']
    ] as const)
      for (const [start, end] of [
        ['', ''],
        ['see ', ' now'],
        ['(', '), and'],
        ['“', '”. next']
      ] as const)
        assert.equal(
          shown(`${start}${before}${open}${word}${close}${behind}${end}`),
          `<p>${start}<a href="${before}${word}${behind}">${before}${open}${word}${close}${behind}</a>${end}</p>`
        );
});

test('two words with looks in one address and two such addresses are whole links', () => {
  assert.equal(shown(`${site}<strong>a</strong>/<em>b</em>/c`), `<p><a href="${site}a/b/c">${site}<strong>a</strong>/<em>b</em>/c</a></p>`);
  const one = (word: string) => `<a href="${site}${word}">${site}<strong>${word}</strong></a>`;
  assert.equal(shown(`${site}<strong>a</strong> and ${site}<strong>b</strong>`), `<p>${one('a')} and ${one('b')}</p>`);
});

test('a word with a look right behind an address stays out of its link', () => {
  const link = `<a href="${site}ab">${site}ab</a>`;
  for (const [open, close] of LOOKS) for (const signs of ['', '.', ',', ')']) assert.equal(shown(`${site}ab${signs}${open}Next${close} end`), `<p>${link}${signs}${open}Next${close} end</p>`);
});

test('an address that begins with a look gets no new link', () => {
  for (const [open, close] of LOOKS) assert.doesNotMatch(shown(`https://${open}your-name${close}.example`), /<a [^>]*your-name/);
});

test('an address with a look that was saved before keeps its links', () => {
  for (const md of [`${site}{lg|songs}`, `[${site}](${site})**songs**`, `${site}{lg|songs}/new end`, `[https://x](https://x).**example**/songs`, 'https://{lg|x}.example/a']) {
    const page = markdownToHtml(md);
    assert.equal(markdownToHtml(htmlToMarkdown(openedHtml(boldHeadsHtml(`${md}\n\nlast`)).replace('last</p>', 'lasts</p>'))), `${page}<p>lasts</p>`);
  }
});

test('an address with a look loses no letter where the signs around it could', () => {
  for (const words of [`<em>${site}so<em>ng</em>s.)http<strong>s://x.example/?a</strong>=1</em>`, `~~${site}<s>a</s>/z~~http://y.example/<strong>a</strong>_b`, `<u>see ${site}<u>songs</u>. </u>`]) {
    const letters = (html: string) => html.replace(/<[^>]*>/g, '').trim();
    assert.equal(letters(markdownToHtml(htmlToMarkdown(`<p>${words}</p>`))), letters(words));
  }
});

test('a typed list, heading, quote or link in the box keeps an address with a look whole', () => {
  for (const [open, close] of LOOKS) {
    const words = `${site}${open}songs${close}`;
    const link = `<a href="${site}songs">${words}</a>`;
    const kept = (box: string) => {
      const page = markdownToHtml(htmlToMarkdown(box));
      assert.ok(page.includes(link), `${box} gives ${page}`);
      assert.equal(page.split('<a ').length, box.includes('](') ? 3 : 2, page);
      assert.equal(markdownToHtml(htmlToMarkdown(openedHtml(page))), page);
    };
    for (const typed of ['- milk', '1. wake up', '# me', '> hi', '[a](https://b.example)']) {
      kept(`<p>${typed}</p><p>${words}</p>`);
      kept(`<p>${words}</p><p>${typed}</p>`);
      kept(`<p>${typed} ${words}</p>`);
    }
  }
});
