import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boldHeadsHtml, htmlToMarkdown, markdownToHtml, openedHtml } from '../src/infra/about-blocks.ts';

const site = 'https://x.example/';
const songs = `${site}songs`;
const link = (words: string, href = words) => `<a href="${href}">${words}</a>`;
const box = (md: string) => openedHtml(boldHeadsHtml(md));
const plain = (html: string) => html.replace(/href=" {1,2}/g, 'href="');
const shown = (html: string) => {
  const page = markdownToHtml(htmlToMarkdown(html));
  assert.equal(markdownToHtml(htmlToMarkdown(openedHtml(page))), page);
  return page;
};

function edited(md: string, from: string, to: string): string {
  const html = box(md);
  const at = html.lastIndexOf(from);
  assert.ok(at >= 0, `${from} in ${html}`);
  return html.slice(0, at) + to + html.slice(at + from.length);
}

test('a saved address that is corrected leads where it says', () => {
  const md = `see ${songs} now`;
  for (const [from, to, words] of [
    ['songs</a>', 'm</a>usic', `${site}music`],
    ['songs</a>', 'music</a>', `${site}music`],
    ['songs</a>', 'son</a>', `${site}son`],
    ['songs</a>', 'songs</a>/new', `${songs}/new`],
    ['songs</a>', 'songs/new</a>', `${songs}/new`],
    [`${songs}</a>`, 'h</a>ttps://y.example/other', 'https://y.example/other'],
    [`${songs}</a>`, 'https://y.example/other</a>', 'https://y.example/other'],
    ['x.example/songs</a>', 'y.example/songs</a>', 'https://y.example/songs'],
    ['songs</a>', '</a>', site]
  ] as const) {
    const html = edited(md, from, to);
    assert.equal(htmlToMarkdown(html), `see ${words} now`);
    assert.equal(shown(html), `<p>see ${link(words)} now</p>`);
  }
});

test('signs and words typed right behind a saved address stay out of its link', () => {
  for (const behind of ['.', ', and', ' and more', '”', ')'])
    for (const [from, to] of [
      ['songs</a>', `music</a>${behind}`],
      ['songs</a>', `music${behind}</a>`]
    ] as const)
      assert.equal(shown(edited(`(“see ${songs}`, from, to)), `<p>(“see ${link(`${site}music`)}${behind}</p>`);
});

test('words over a saved address are plain text', () => {
  for (const [to, words] of [
    ['m</a>y page', 'my page'],
    ['my page</a>', 'my page'],
    ['https://</a>', 'https://'],
    ['x.example/songs</a>', 'x.example/songs']
  ] as const)
    assert.equal(shown(edited(`see ${songs} now`, `${songs}</a>`, to)), `<p>see ${words} now</p>`);
});

test('a saved address parted into two lines and joined again is one link', () => {
  const [open] = /<a [^>]*>/.exec(box(songs)) ?? [''];
  assert.equal(shown(edited(songs, 'songs</a>', `so</a></p><p>${open}ngs</a>`)), `<p>${link(`${site}so`)}</p><p>ngs</p>`);
  assert.equal(shown(edited(songs, 'songs</a>', 'so<br>ngs</a>')), `<p>${link(`${site}so`)}<br>ngs</p>`);
  assert.equal(shown(edited(songs, 'songs</a>', `so</a>${open}ngs</a>`)), `<p>${link(songs)}</p>`);
});

test('a corrected address keeps the look of its words', () => {
  for (const [mark, tag] of [
    ['**', 'strong'],
    ['*', 'em'],
    ['~~', 's']
  ] as const) {
    assert.equal(shown(edited(`${mark}see ${songs} now${mark}`, 'songs</a>', 'm</a>usic')), `<p><${tag}>see ${link(`${site}music`)} now</${tag}></p>`);
    assert.equal(shown(edited(`${mark}${songs}${mark} now`, `songs</a></${tag}>`, `songs</a></${tag}>new`)), `<p><${tag}>${link(songs)}</${tag}>new now</p>`);
    assert.equal(shown(edited(`see ${songs}`, 'songs</a>', `<${tag}>m</${tag}></a><${tag}>usic</${tag}>`)), `<p>see ${link(`${site}<${tag}>music</${tag}>`, `${site}music`)}</p>`);
  }
  assert.equal(shown(edited(`{lg|see ${songs}} now`, 'songs</a>', 'm</a>usic')), `<p><span data-size="lg">see ${link(`${site}music`)}</span> now</p>`);
});

test('two addresses that touch stay two links', () => {
  const [a, b] = [`${site}a`, `${site}b`];
  assert.equal(shown(edited(`[${a}](${a})[${b}](${b})`, `/a</a>`, `/c</a>`)), `<p>${link(`${site}c`)}${link(b)}</p>`);
  assert.equal(shown(edited(a, '</a>', `</a>${b}`)), `<p>${link(a)}${link(b)}</p>`);
});

test('a link with words of its own keeps its address', () => {
  const other = 'https://y.example/other';
  for (const words of ['my page', other, 'y.example', `${songs}s`]) {
    const md = `see [${words}](${songs}) now`;
    assert.equal(box(md), `<p>see ${link(words, songs)} now</p>`);
    assert.equal(htmlToMarkdown(box(md)), md);
    assert.equal(shown(edited(md, 'now', 'today')), `<p>see ${link(words, songs)} today</p>`);
    assert.equal(shown(edited(md, '</a>', 'x</a>')), `<p>see ${link(`${words}x`, songs)} now</p>`);
  }
  assert.equal(shown(edited(`${songs} [${other}](${songs})`, `">${songs}</a>`, `">${site}music</a>`)), `<p>${link(`${site}music`)} ${link(other, songs)}</p>`);
});

test('an address with brackets, codes or capitals is corrected too', () => {
  for (const [md, from, to, words, href = words] of [
    [`${site}a_(b)`, 'b)</a>', 'c)</a>', `${site}a_(c)`],
    [`(${site}a_(b))`, 'b)</a>', 'c)</a>', `${site}a_(c)`],
    [`${site}a?x=1&y=2`, '2</a>', '3</a>', `${site}a?x=1&amp;y=3`],
    [`[${site}a(b](${site}a%28b)`, 'b</a>', 'c</a>', `${site}a(c`, `${site}a%28c`],
    ['[HTTPS://x.example/a](https://x.example/a)', 'a</a>', 'b</a>', 'HTTPS://x.example/b', `${site}b`],
    ['https://x.example', 'x.example</a>', 'y.example</a>', 'https://y.example', 'https://y.example/']
  ] as const)
    assert.ok(shown(edited(md, from, to)).includes(link(words, href)), shown(edited(md, from, to)));
});

function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

const ADDRESSES = [songs, 'https://x.example', 'http://y.example/a_b', `${site}a_(b)`, `${site}{id}`, `${site}?a=1&b=2`, `${site}~me`, 'https://web.example/https://x.example/b', `${site}é`];

function randomText(next: () => number): string {
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  return Array.from({ length: 1 + Math.floor(next() * 4) }, () => {
    const a = pick(ADDRESSES);
    const words = pick([a, a, a, `[${a}](${a})`, `[my page](${a})`, `[https://q.example/z](${a})`, `**${a}**`, `~~${a}~~`, `{lg|${a}}`, `*see ${a} now*`]);
    return pick(['see ', '(', '“', '', 'a **bold** word, ', '- ', '\n\n']) + words + pick([' ', '. ', ', ', ') ', '” ', '/new ', ' now ', '']);
  }).join('');
}

test('a box that is only opened is saved as before', () => {
  const next = random(1397);
  for (let i = 0; i < 1500; i += 1) {
    const html = boldHeadsHtml(randomText(next));
    assert.equal(plain(openedHtml(html)), html);
    assert.equal(htmlToMarkdown(openedHtml(html)), htmlToMarkdown(html));
  }
});

test('after random edits every address leads where it says', () => {
  const next = random(20261227);
  const typed = ['m', 'music', '/new', '.', ')', ' x', 'https://y.example/other', 'new page', ''];
  let links = 0;
  for (let i = 0; i < 1500; i += 1) {
    const parts = box(randomText(next).replaceAll('[https://q.example/z]', '[my page]')).split(/(<[^>]*>)/);
    const inLinks = parts.flatMap((part, at) => (parts[at - 1]?.startsWith('<a href=" ') && parts[at + 1] === '</a>' ? [at] : []));
    const at = inLinks[Math.floor(next() * inLinks.length)];
    if (at === undefined) continue;
    const words = parts[at] ?? '';
    const from = Math.max(0, words.length - Math.floor(next() * 12));
    const letters = typed[Math.floor(next() * typed.length)] ?? '';
    const inside = Math.floor(next() * (letters.length + 1));
    parts[at] = words.slice(0, from).replace(/&\w*$/, '') + letters.slice(0, inside);
    parts[at + 1] = `</a>${letters.slice(inside)}`;
    for (const [, href = '', said = ''] of markdownToHtml(htmlToMarkdown(parts.join(''))).matchAll(/<a href="([^"]*)">(.*?)<\/a>/g)) {
      if (!/^https?:/.test(said)) continue;
      links += 1;
      const codes = (s: string) => decodeURIComponent(new URL(s.replaceAll('&amp;', '&')).href);
      assert.equal(codes(said.replace(/<[^>]*>/g, '')), codes(href), parts.join(''));
    }
  }
  assert.ok(links > 1500, `${links}`);
});
