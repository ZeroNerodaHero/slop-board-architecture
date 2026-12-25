import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { boldHeadsHtml, htmlToMarkdown, markdownToHtml, MD_MAX } from '../src/infra/about-blocks.ts';
import { mendMarks } from '../src/infra/about-mend.ts';

const A = 'https://x.example/a';
const lg = (words: string) => `<span data-size="lg">${words}</span>`;

test('a line break inside marked words gives each line its own marks', () => {
  for (const [html, md] of [
    [lg('summer<br>holidays'), '{lg|summer}\n{lg|holidays}'],
    ['<b>summer<br>holidays</b>', '**summer**\n**holidays**'],
    ['we had <strong>summer<br>holidays</strong> there', 'we had **summer**\n**holidays** there'],
    ['<em>summer<br>holidays</em>', '*summer*\n*holidays*'],
    ['<strike>summer<br>holidays</strike>', '~~summer~~\n~~holidays~~'],
    [`<a href="${A}">summer<br>holidays</a>`, `[summer](${A})\n[holidays](${A})`],
    [`<strong>${lg('a <em>b<br>c</em> d')}</strong>`, '**{lg|a *b*}**\n**{lg|*c* d}**'],
    [lg('summer<br><br>'), '{lg|summer}'],
    [lg('one<br>two<br>three'), '{lg|one}\n{lg|two}\n{lg|three}']
  ] as const) {
    assert.equal(htmlToMarkdown(`<p>${html}</p>`), md);
    assert.equal(htmlToMarkdown(`<blockquote>${html}</blockquote>`), md.replace(/^/gm, '> '));
    assert.equal(markdownToHtml(md).replace(/<[^>]*>|[^<]+/g, (x) => (x.startsWith('<') ? '' : x)).match(/[*{}~[\]]/), null, md);
  }
});

test('a line break in a heading keeps the marks and the level of both lines', () => {
  const head = (html: string) => htmlToMarkdown(`<p><strong data-head="2">${html}</strong></p>`);
  assert.equal(head('My <strong>summer<br>holidays</strong>'), '## My **summer**\n## **holidays**');
  assert.equal(head('My <em>summer<br>holidays</em>'), '## My *summer*\n## *holidays*');
  assert.equal(head(`My ${lg('summer<br>holidays')}`), '## My {lg|summer}\n## {lg|holidays}');
});

test('a list line stays one line with one pair of marks', () => {
  assert.equal(htmlToMarkdown(`<ul><li>${lg('summer<br>holidays')}</li><li>two</li></ul>`), '- {lg|summer holidays}\n- two');
});

const BROKEN: readonly [string, string][] = [
  ['{lg|summer\nholidays}', '{lg|summer}\n{lg|holidays}'],
  ['\\{lg|summer\nholidays}', '{lg|summer}\n{lg|holidays}'],
  ['we had **summer\nholidays** there', 'we had **summer**\n**holidays** there'],
  ['*summer\nholidays*', '*summer*\n*holidays*'],
  ['~~summer\nholidays~~', '~~summer~~\n~~holidays~~'],
  ['我们**夏天\n假期**很好', '我们**夏天**\n**假期**很好'],
  [`[summer\nholidays](${A})`, `[summer](${A})\n[holidays](${A})`],
  [`[summer\nholidays](${A}_(b))`, `[summer](${A}_(b))\n[holidays](${A}_(b))`],
  [`[summer\nholidays](${A}](${A}))`, `[summer](${A}](${A}))\n[holidays](${A}](${A}))`],
  [`[summer\nholidays]([${A}](${A}))`, `[summer](${A})\n[holidays](${A})`],
  ['{xl|a **b\nc** d}', '{xl|a **b**}\n{xl|**c** d}'],
  ['***a\nb***', '***a***\n***b***'],
  ['{lg|a\nb\nc}', '{lg|a}\n{lg|b}\n{lg|c}'],
  ['> {lg|a\n> b}', '> {lg|a}\n> {lg|b}'],
  ['# My **summer\n# holidays**', '# My **summer**\n# **holidays**'],
  ['# My **summer\n\n# holidays**', '# My **summer**\n\n# **holidays**'],
  ['## My {lg|summer\n**holidays}**', '## My {lg|summer}\n## {lg|holidays}'],
  ['one\n\n**a\nb**\n\n- *c\n- d*', 'one\n\n**a**\n**b**\n\n- *c\n- d*']
];

test('a mark that an older save broke over two lines is whole again when the text opens', () => {
  for (const [broken, whole] of BROKEN) {
    assert.equal(mendMarks(broken), whole);
    assert.equal(mendMarks(whole), whole);
    const saved = htmlToMarkdown(boldHeadsHtml(mendMarks(broken)));
    assert.equal(markdownToHtml(saved).replace(/<\/p><p>/g, ''), markdownToHtml(whole).replace(/<\/p><p>/g, ''), broken);
  }
});

test('signs that are no broken mark stay as they are', () => {
  for (const md of [
    'f**k this\nsh**t',
    'price* here\nterms* apply',
    '*free\n*terms\n*more',
    '2 ** 3\n4 ** 5',
    'snake__case\nx__y',
    '** hi\nyou **',
    '***\nhi\n***',
    '*~\nhi\n~*',
    '_a\nb_',
    '[a\nb](c)',
    '{a\nb}',
    '{lg|a}\n\\{lg|b}',
    '*one\n\ntwo*',
    '**a**\n**b**',
    '\\*\\*a\nb\\*\\*',
    '- **a\n- b**',
    '{lg|a\\\nb}'
  ])
    assert.equal(mendMarks(md), md);
});

test('a text that would grow over the limit is not repaired', () => {
  const md = `{lg|${'a\n'.repeat(3000)}b}`;
  assert.ok(md.length < MD_MAX);
  assert.equal(mendMarks(md), md);
});

test('only the open box shows the repair', () => {
  const src = readFileSync(new URL('../src/shared-components/about/RichText.tsx', import.meta.url), 'utf8');
  assert.match(src, /boldHeadsHtml\(editable \? mended : md\)/);
});
