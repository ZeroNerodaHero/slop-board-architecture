import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boldHeadsHtml, htmlToMarkdown, markdownToHtml } from '../src/infra/about-blocks.ts';

const LEVELS = ['#', '##', '###', '####', '#####', '######'];
const MARKS: readonly ((words: string) => string)[] = [
  (w) => `**${w}**`,
  (w) => `*${w}*`,
  (w) => `~~${w}~~`,
  (w) => `__${w}__`,
  (w) => `[${w}](https://x.example/a)`,
  (w) => `{lg|${w}}`
];
const LINES = [
  ...MARKS.flatMap((mark) => [`My ${mark('best')} friends`, mark('best friends'), `${mark('My')} best friends`, `My best ${mark('friends')}`]),
  ...MARKS.flatMap((a) => MARKS.filter((b) => b !== a).flatMap((b) => [`My ${a('best')} old ${b('friends')}`, `My ${a(`very ${b('best')}`)} friends`])),
  '**Big** and **bold**',
  '{lg|My **best** friends}'
];
const shown = (html: string) => html.replace(/<[^>]+>/g, '');
const typed = (html: string, at: string, words: string) => {
  const spot = at === 'end' ? html.lastIndexOf('</strong></p>') : html.indexOf('>', html.indexOf('data-head')) + 1;
  return html.slice(0, spot) + words + html.slice(spot);
};

test('a heading with marks shows none of them and is saved as it was', () => {
  for (const level of LEVELS)
    for (const line of LINES) {
      const md = `${level} ${line}`;
      const drawn = boldHeadsHtml(md);
      assert.equal(shown(drawn), shown(markdownToHtml(md)), md);
      assert.match(drawn, /^<p><strong data-head="[1-6]">.*<\/strong><\/p>$/, md);
      assert.equal(htmlToMarkdown(drawn), md);
    }
});

test('typing in a heading with marks keeps the heading and its marks', () => {
  for (const level of LEVELS)
    for (const line of LINES) {
      const drawn = boldHeadsHtml(`${level} ${line}`);
      assert.equal(htmlToMarkdown(typed(drawn, 'end', ' x')), `${level} ${line} x`);
      assert.equal(htmlToMarkdown(typed(drawn, 'start', 'x ')), `${level} x ${line}`);
      assert.equal(htmlToMarkdown(drawn.replace('</strong></p>', '</strong><b> x</b></p>')), `${level} ${line} x`);
    }
});

test('a heading that is no longer all bold is a line with the bold left in it', () => {
  const drawn = boldHeadsHtml('# My **best** friends');
  assert.equal(htmlToMarkdown(drawn.replace('</p>', ' and more</p>')), '**My best friends** and more');
  assert.equal(htmlToMarkdown(drawn.replace('<p>', '<p>all ')), 'all **My best friends**');
  assert.equal(htmlToMarkdown('<p>My best friends</p>'), 'My best friends');
});

test('a line made from a heading is bold once and no heading', () => {
  assert.equal(htmlToMarkdown('<p><strong data-head="0"><strong>two</strong></strong></p>'), '**two**');
  assert.equal(htmlToMarkdown('<p><strong data-head="0"><span data-size="lg"><strong>two</strong></span></strong></p>'), '**{lg|two}**');
  assert.equal(htmlToMarkdown('<p><strong data-head="1">My <strong>best</strong> friends<br>two</strong></p>'), '# My **best** friends\n**two**');
});

test('bold taken off and put back leaves a heading', () => {
  assert.equal(htmlToMarkdown('<p><span data-head="1"><b>My</b></span><strong data-head="1"> <strong>best</strong> friends</strong></p>'), '# My **best** friends');
  assert.equal(htmlToMarkdown('<p><span data-head="1">My</span><strong data-head="1"> <strong>best</strong> friends</strong></p>'), 'My **best friends**');
});

test('a heading between other lines keeps them apart', () => {
  const md = 'one\n\n## a *b*\n\n- c\n- d\n\n> e';
  assert.equal(htmlToMarkdown(boldHeadsHtml('one\n## a *b*\n- c\n- d\n> e')), md);
});

test('a bare address and a lone star in a heading are saved as the same heading', () => {
  for (const md of ['## see https://x.example/a here', '# a ** b', '# a **b']) {
    const back = htmlToMarkdown(boldHeadsHtml(md));
    assert.equal(markdownToHtml(back), markdownToHtml(md), md);
  }
});
