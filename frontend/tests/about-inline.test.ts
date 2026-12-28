import assert from 'node:assert/strict';
import { test } from 'node:test';

import { escapeAll, LINK_MAX } from '../src/infra/markdown.ts';
import { MD_MAX, SUB_MAX, TITLE_MAX, boldHeadsHtml, capText, htmlToMarkdown, markdownToHtml } from '../src/infra/about-blocks.ts';

const SAMPLES = [
  "### hi i'm wolf\n\nvtuber rigger, late night\n**just chatting** and *cozy*",
  '- be nice\n- no spoilers',
  '1. one\n2. two\n3. three',
  '> quoted\n> more',
  '[my site](https://wolf.example/) and __under__ and ~~gone~~',
  '## big\n\nsmall',
  'snake_case_word and 2 * 3 * 4'
];

test('markdown survives a trip through the editor html', () => {
  for (const md of SAMPLES) {
    const back = htmlToMarkdown(markdownToHtml(md));
    assert.equal(markdownToHtml(back), markdownToHtml(md), md);
    assert.equal(htmlToMarkdown(markdownToHtml(back)), back, md);
  }
});

test('numbered lines keep their numbers when a box is opened and saved again', () => {
  const typed = '1. wake up\n\n2. eat\n\n3. sleep';
  assert.equal(htmlToMarkdown('<p>1. wake up</p><p>2. eat</p><p>3. sleep</p>'), typed);
  for (const md of [typed, '3. bronze\n\n2. silver\n\n1. gold', 'my rules\n\n7. no spam', '4. a\n5. b', '0. a', '999. a'])
    for (const html of [markdownToHtml(md), boldHeadsHtml(md)]) assert.equal(htmlToMarkdown(html), md);
  assert.equal(htmlToMarkdown(boldHeadsHtml('1. a\n1. b\n1. c')), '1. a\n2. b\n3. c');
  assert.equal(htmlToMarkdown(boldHeadsHtml('3) x')), '3. x');
});

test('a list that counts past the last number stays one list', () => {
  const md = htmlToMarkdown('<ol start="998"><li>a</li><li>b</li><li>c</li><li>d</li></ol>');
  assert.equal(md, '998. a\n999. b\n999. c\n999. d');
  assert.equal(markdownToHtml(md), '<ol start="998"><li>a</li><li>b</li><li>c</li><li>d</li></ol>');
});

test('a list begins only at a number of three digits or less', () => {
  for (const start of ['', '-3', '1000', '2.5', '1e2', ' 2', 'x', '٣']) assert.equal(htmlToMarkdown(`<ol start="${start}"><li>a</li></ol>`), '1. a', start);
  assert.equal(htmlToMarkdown('<ol data-start="4"><li>a</li></ol><ul start="4"><li>b</li></ul>'), '1. a\n\n- b');
});

test('contenteditable html turns into the same markdown', () => {
  assert.equal(htmlToMarkdown('<p>hello <b>bold</b> and <i>it</i></p><p>two</p>'), 'hello **bold** and *it*\n\ntwo');
  assert.equal(htmlToMarkdown('<div>line one<br>line two</div><div><br></div>'), 'line one\nline two');
  assert.equal(htmlToMarkdown('<ul><li>a</li><li><b>b</b></li></ul><p>after</p>'), '- a\n- **b**\n\nafter');
  assert.equal(htmlToMarkdown('<ol><li>x</li><li>y</li></ol>'), '1. x\n2. y');
  assert.equal(htmlToMarkdown('<h3>head</h3>text'), '### head\n\ntext');
  assert.equal(htmlToMarkdown('<p><a href="https://a.example/x">go</a></p>'), '[go](https://a.example/x)');
  assert.equal(htmlToMarkdown('plain&nbsp;words &amp; more\u200b'), 'plain words & more');
});

test('pasted html keeps only the allowed formatting', () => {
  const md = htmlToMarkdown(
    '<meta charset="utf-8"><style>p{color:red}</style><span style="font-size:40px">big</span> <font color="red">red</font> <a href="javascript:alert(1)">bad</a><script>x()</script><img src="x.png">'
  );
  assert.equal(md, 'big red bad');
  assert.ok(!markdownToHtml(md).includes('<a'));
});

test('caps trim pasted text and drop line breaks', () => {
  assert.equal(capText('a'.repeat(100), TITLE_MAX).length, TITLE_MAX);
  assert.equal(capText('one\ntwo', SUB_MAX), 'one two');
  assert.equal(capText('🙂'.repeat(90), TITLE_MAX), '🙂'.repeat(TITLE_MAX));
  assert.ok(MD_MAX >= 10_000);
});

const X = 'https://x.example/';
const linked = (href: string, words = 'w') => `<a href="${escapeAll(href)}">${escapeAll(words)}</a>`;

test('a saved link leads where it did when its address has a bracket without a partner', () => {
  for (const [address, kept] of [
    ['a)b', 'a%29b'],
    ['a)b(c)', 'a%29b(c)'],
    ['a(b)c)d', 'a(b)c%29d'],
    ['a)', 'a%29'],
    ['a(', 'a%28'],
    ['a((b)', 'a%28(b)'],
    [')(', '%29%28'],
    ['a?q=(1#)', 'a?q=(1#)'],
    ['Mercury_(planet)', 'Mercury_(planet)'],
    ['a_(b_(c))', 'a_(b_(c))'],
    ['a%29b', 'a%29b']
  ] as const) {
    for (const words of ['w', X + address]) {
      const md = htmlToMarkdown(`<p>(${linked(X + address, words)}) b)</p>`);
      assert.equal(md, words === X + kept ? `(${words}) b)` : `([${words}](${X}${kept})) b)`);
      assert.equal(markdownToHtml(md), `<p>(${linked(X + kept, words)}) b)</p>`);
    }
  }
  for (const address of ['a)b', 'a)b(c)', 'a(b)c)d']) {
    const md = htmlToMarkdown(markdownToHtml(X + address));
    assert.ok(markdownToHtml(md).endsWith(`>${X}${address}</a></p>`), md);
  }
});

test('a link stays a link when its address has no room for the longer brackets', () => {
  const full = (end: string) => X + 'a'.repeat(LINK_MAX - X.length - end.length) + end;
  assert.equal(htmlToMarkdown(`<p>${linked(full('(aa'))}</p>`), `[w](${full('(aa')})`);
  assert.equal(markdownToHtml(`[w](${full('(aa')})`), `<p>${linked(full('(aa'))}</p>`);
  const fits = full('(aa').slice(0, -2);
  assert.equal(htmlToMarkdown(`<p>${linked(fits)}</p>`), `[w](${fits.slice(0, -1)}%28)`);
});

test('a space at the edge of the words of a link is saved beside the link', () => {
  const to = 'https://x.example/a';
  const link = (words: string) => `<a href="${to}">${words}</a>`;
  for (const [box, md] of [
    [`see our page${link(' sale prices')} here`, `see our page [sale prices](${to}) here`],
    [`see our page${link('&nbsp;sale prices')} here`, `see our page [sale prices](${to}) here`],
    [`we like ${link(' sale ')} here`, `we like [sale](${to}) here`],
    [`${link('summer sale ')}here`, `[summer sale](${to}) here`],
    [`one${link(' <strong> two </strong> ')}three`, `one [**two**](${to}) three`],
    [`one<strong>${link(' two ')}</strong>three`, `one **[two](${to})** three`],
    [`${link('the')}${link(' shop ')}${link('now')}`, `[the](${to}) [shop](${to}) [now](${to})`],
    [`one${link(' ')}two`, 'one two'],
    [`one${link('')}two`, 'onetwo'],
    [`${link(' sale ')}`, `[sale](${to})`],
    [`one${link('two')}three`, `one[two](${to})three`],
    [`see ${link('<div>shop</div>')}, then`, `see [shop](${to}), then`]
  ] as const) {
    assert.equal(htmlToMarkdown(`<p>${box}</p>`), md);
    assert.equal(htmlToMarkdown(markdownToHtml(md)), md);
  }
});

function withoutPartner(address: string): string {
  let paired = address;
  for (let was = ''; was !== paired; ) {
    was = paired;
    paired = paired.replace(/\(([^()]*)\)/g, '\u0001$1\u0002');
  }
  return paired.replaceAll('(', '%28').replaceAll(')', '%29').replaceAll('\u0001', '(').replaceAll('\u0002', ')');
}

test('random links with brackets keep every address and every word', () => {
  let seed = 7;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const some = (from: readonly string[], most: number) => Array.from({ length: pick(most + 1) }, () => from[pick(from.length)]).join('');
  for (let i = 0; i < 20_000; i += 1) {
    let html = '';
    let want = '';
    for (let n = pick(3); n >= 0; n -= 1) {
      const before = some(['(', ')', 'b', ' b '], 3);
      const after = some(['(', ')', 'c', '.', ' c'], 3);
      const href = X + some(['(', ')', 'a', '?', '#', '/', '%28'], 9);
      const words = `w${some(['(', ')', 'v', ' v'], 4)}`;
      html += before + linked(href, words) + after;
      want += before + linked(withoutPartner(href), words) + after;
    }
    const tidy = (s: string) => `<p>${s.replace(/ {2,}/g, ' ').trim()}</p>`;
    const md = htmlToMarkdown(`<p>${html}</p>`);
    assert.equal(markdownToHtml(md), tidy(want), md);
    assert.equal(htmlToMarkdown(markdownToHtml(md)), md);
  }
});
