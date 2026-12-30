import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { boldHeadsHtml, htmlToMarkdown } from '../src/infra/about-blocks.ts';
import { composedLine, drawnLine, isHalfComposed, joinedLine, pickedLine, seenHtml } from '../src/infra/about-lines.ts';
import { inline, markdownToHtml } from '../src/infra/markdown.ts';

type Case = { engine: string; md: string; first: string; second: string; left: string };
const CASES = JSON.parse(readFileSync(new URL('./about-joined-lines.json', import.meta.url), 'utf8')) as Case[];
type Join = { engine: string; join: string; md: string; before: string; typed: string; after: string; left: string; want: string };
const JOINS = JSON.parse(readFileSync(new URL('./about-picked-lines.json', import.meta.url), 'utf8')) as Join[];
const line = (html: string) => htmlToMarkdown(`<p>${html}</p>`);
const unsized = (html: string) => html.replace(/<span style="[^"]*">/g, '<span>');

test('two lines that become one keep the marks the browser loses', () => {
  assert.ok(CASES.length > 25);
  for (const { engine, md, first, second, left } of CASES) {
    const want = md.split('\n')[0]?.replace(/^[->] /, '');
    assert.notEqual(line(left), want, `${engine} ${md}`);
    assert.equal(line(joinedLine(first, second)), want, `${engine} ${md}`);
  }
});

test('only marks that are the same on both sides become one', () => {
  assert.equal(joinedLine('<b>a</b>', '<strong>b</strong>'), '<strong>ab</strong>');
  assert.equal(joinedLine('<span data-size="lg">a</span>', '<span data-size="xl">b</span>'), '<span data-size="lg">a</span><span data-size="xl">b</span>');
  assert.equal(joinedLine('<a href="https://x.example/a">a</a>', '<a href="https://x.example/b">b</a>'), '<a href="https://x.example/a">a</a><a href="https://x.example/b">b</a>');
  assert.equal(joinedLine('<em><s>a</s></em>', '<em>b</em>'), '<em><s>a</s>b</em>');
  assert.equal(joinedLine('one <em>a</em>', '<em>b</em> two'), 'one <em>ab</em> two');
  assert.equal(joinedLine('<em>a</em> one', '<em>b</em>'), '<em>a</em> one<em>b</em>');
});

test('a size the browser wrote as a style is no other mark', () => {
  const lg = '<span data-size="lg">';
  assert.equal(joinedLine(`${lg}a</span>`, '<span data-size="lg" style="font-size: 2em;">b</span>'), `${lg}ab</span>`);
  assert.equal(joinedLine('<strong style="font-size: 2em;">a</strong>', '<strong>b</strong>'), '<strong style="font-size: 2em;">ab</strong>');
});

test('an empty line adds nothing', () => {
  assert.equal(joinedLine('<strong><br></strong>', '<em>b</em>'), '<em>b</em>');
  assert.equal(joinedLine('<br>', '<em>b</em>'), '<em>b</em>');
  assert.equal(joinedLine('<em>a</em>', '<em><br></em>'), '<em>a</em>');
  assert.equal(joinedLine('<em>a<br></em>', '<em>b</em>'), '<em>ab</em>');
});

test('a join by word, over a picked break or with a list line keeps the size of both sides', () => {
  for (const engine of ['chromium', 'webkit'])
    for (const join of ['word', 'pick', 'typed', 'list']) assert.ok(JOINS.filter((c) => c.engine === engine && c.join === join).length > 5, `${engine} ${join}`);
  for (const { engine, join, md, before, typed, after, left, want } of JOINS) {
    const what = `${engine} ${join} ${md}`;
    assert.notEqual(line(unsized(left)), want, what);
    assert.equal(line(pickedLine(before, after, typed) ?? ''), want, what);
  }
});

test('the browser joins lines without a size after the break itself', () => {
  assert.equal(pickedLine('<span data-size="lg">one</span>', 'two', ''), null);
  assert.equal(pickedLine('<strong>one</strong>', '<a href="https://x.example/a">two</a>', 'q'), null);
  assert.equal(pickedLine('<span data-size="lg">one</span>', '<span data-size="lg"></span>', ''), null);
  assert.equal(pickedLine('one', '<span data-size="lg">\u200b&nbsp;</span> two', ''), null);
});

test('what is typed over the break goes in with the marks before it, as text', () => {
  const lg = (words: string) => `<span data-size="lg">${words}</span>`;
  assert.equal(pickedLine(lg('one'), lg('two'), '<b>&'), lg('one&lt;b>&amp;two'));
  assert.equal(pickedLine(lg(''), '<span data-size="sm">two</span>', 'q'), `${lg('q')}<span data-size="sm">two</span>`);
  assert.equal(pickedLine(lg('one'), lg('two'), ' '), lg('one&nbsp;two'));
});

test('a space at the join stays a space that is drawn', () => {
  const lg = (words: string) => `<span data-size="lg">${words}</span>`;
  assert.equal(pickedLine(lg('one '), lg(' two'), ''), lg('one &nbsp;two'));
  assert.equal(pickedLine('', lg(' two'), ''), lg('&nbsp;two'));
  assert.equal(pickedLine(lg('one'), lg(' two'), ''), lg('one two'));
});

test('what is typed at a link goes in the link only when the link goes on after the break', () => {
  const to = '<a href="https://x.example/a">';
  const lg = (words: string) => `<span data-size="lg">${words}</span>`;
  assert.equal(pickedLine(`${to}</a>`, lg('two'), 'q'), `q${lg('two')}`);
  assert.equal(pickedLine(`${to}one</a>`, lg('two'), 'q'), `${to}one</a>q${lg('two')}`);
  assert.equal(pickedLine(lg(`${to}one</a>`), lg('two'), 'q'), lg(`${to}one</a>`) + lg('qtwo'));
  assert.equal(pickedLine(lg(`${to}one</a>`), lg(`${to}two</a>`), 'q'), lg(`${to}oneqtwo</a>`));
});

test('a space the browser does not draw at the ends of a line is left out', () => {
  assert.equal(drawnLine(' <strong>two</strong> '), '<strong>two</strong>');
  assert.equal(drawnLine('<em> <strong>\n two</strong></em> three <br>'), '<em><strong>two</strong></em> three<br>');
  assert.equal(drawnLine('&nbsp;<a href="https://x.example/a" title="a b">two</a>'), '&nbsp;<a href="https://x.example/a" title="a b">two</a>');
});

test('a line of many spaces or breaks is read once', () => {
  const began = performance.now();
  assert.equal(drawnLine(`a${' '.repeat(50000)}b`).length, 50002);
  assert.equal(drawnLine(`a${'<br>'.repeat(50000)}b`).length, 200002);
  assert.ok(performance.now() - began < 1000);
});

test('composed words over the break keep the marks after it, with or without a size', () => {
  assert.equal(line(composedLine('<em>one t</em>', '<em>ten</em>', '日本')), '*one t日本ten*');
  assert.equal(line(composedLine('<strong>one t</strong>', '<strong>ten</strong>', '한 ')), '**one t한 ten**');
  assert.equal(line(composedLine('one t', '<s>ten</s>', '')), 'one t~~ten~~');
  assert.equal(line(composedLine('<span data-size="lg">one t</span>', '<span data-size="sm"><strong>ten</strong></span>', '你好')), '{lg|one t你好}{sm|**ten**}');
});

test('a line break at the end of bold words is no empty mark', () => {
  assert.equal(composedLine('<b>one<br></b>', 'dog', 'N'), '<strong>one<br>N</strong>dog');
  assert.equal(composedLine('<b>one<br></b><em></em>', 'dog', ''), '<strong>one</strong>dog');
  assert.equal(composedLine('<b>one<br></b><em></em>', ' dog', 'N'), '<strong>one<br></strong><em>N</em> dog');
});

const LINK = '<a href="https://x.example/a">';
const STACKS = ['', 's', 'u', 'strong', 'span data-size="lg"', 'a href="https://x.example/a"'];
const wrapped = (tags: readonly string[], words: string) => tags.reduceRight((html, tag) => (tag ? `<${tag}>${html}</${tag.split(' ')[0]}>` : html), words);

function looks(html: string): string[] {
  const open: string[] = [];
  const out: string[] = [];
  for (const [all, end, tag] of html.matchAll(/<(\/?)([^>]*)>|[^<]/g)) {
    if (tag === undefined) out.push(`${all} ${[...new Set(open)].sort().join()}`);
    else if (end) open.pop();
    else open.push(tag);
  }
  return out;
}

test('italic words that meet italic words are saved as one stretch', () => {
  assert.equal(line('<em>one tQ</em><em>ten</em>'), '*one tQten*');
  assert.equal(line('<i>one</i><em style="font-size: 1em;">ten</em>'), '*oneten*');
  assert.equal(line('<em>one</em>\u200b<em></em><span><em>ten</em></span> on'), '*oneten* on');
  assert.equal(line('<strong>x</strong><em>one</em><em>ten</em><em>six</em>'), '**x***onetensix*');
  assert.equal(line('<em><s>one</s></em><em><s>ten</s></em>'), '*~~one~~~~ten~~*');
  assert.equal(line('<em>one</em><em><em>ten</em></em>'), '*oneten*');
  assert.equal(line('<em>one</em><em> ten</em>'), '*one* *ten*');
  assert.equal(htmlToMarkdown('<ul><li><em>one</em><em>ten</em></li></ul>'), '- *oneten*');
  assert.equal(htmlToMarkdown('<h2><em>one</em><em>ten</em></h2>'), '## *oneten*');
});

test('bold words that meet inside italic words are saved as one stretch', () => {
  assert.equal(line('<em><strong>one</strong><strong>ten</strong></em>'), '***oneten***');
  assert.equal(line('<em>a <strong>one</strong><strong>ten</strong> b</em>'), '*a **oneten** b*');
});

test('marks that meet and look right are saved as before', () => {
  assert.equal(line('<strong>one</strong><strong>ten</strong>'), '**one****ten**');
  assert.equal(line('<s>one</s><s>ten</s>'), '~~one~~~~ten~~');
  assert.equal(line('<u>one</u><u>ten</u>'), '__one____ten__');
  assert.equal(line('<strong><em>one</em></strong><em>ten</em>'), '***one****ten*');
  assert.equal(line('<strong><em>one</em></strong><strong><em>ten</em></strong>'), '***one******ten***');
  assert.equal(line('<em>one</em><strong>ten</strong>'), '*one***ten**');
  assert.equal(line(`${LINK}one</a>${LINK}ten</a>`), '[one](https://x.example/a)[ten](https://x.example/a)');
  assert.equal(line('<span data-size="lg">one</span><span data-size="lg">ten</span>'), '{lg|one}{lg|ten}');
  assert.equal(line('<em>one</em>*<em>ten</em>'), '*one***ten*');
});

test('a typed star is a plain sign wherever it would be read as a mark', () => {
  for (const [html, md] of [
    ['<em>summer sale</em>*without tax', '*summer sale*\\*without tax'],
    ['<em>5 euro</em>*', '*5 euro*\\*'],
    ['<em>one *</em>', '*one \\**'],
    ['*<strong>one</strong>', '\\***one**'],
    ['<em>5*</em><em>6</em>', '*5\\*6*'],
    ['<em>5</em><em>*6</em>', '*5\\*6*'],
    ['* see 2*3*4', '* see 2\\*3\\*4'],
    ['my *star* here', 'my \\*star\\* here'],
    ['2*3*4', '2\\*3\\*4'],
    ['\\<em>one</em>', '\\\\*one*'],
    [`${LINK}5*</a>**x*`, '[5*](https://x.example/a)\\*\\*x*'],
    ['<span data-size="lg"><em>one</em>*</span>', '{lg|*one*\\*}']
  ] as const) {
    assert.equal(line(html), md);
    assert.equal(line(inline(md)), md);
  }
  assert.equal(line('<em>one</em>* https://x.example/a*b'), '*one*\\* https://x.example/a*b');
  assert.equal(htmlToMarkdown('<ul><li><em>one</em>*ten</li></ul>'), '- *one*\\*ten');
  assert.equal(htmlToMarkdown('<h2><em>one</em>*ten</h2>'), '## *one*\\*ten');
  assert.equal(htmlToMarkdown('<p><strong>one<br>*ten*</strong></p>'), '**one**\n**\\*ten\\***');
});

test('a typed star that reads as a star is saved as before', () => {
  for (const html of ['5*', 'tickets 5 euro * and * without tax', '5 * 3 = 15', 'see (*)', '* one', 'https://x.example/a*b', 'f**k']) assert.equal(line(html), html);
  for (const md of ['*a****b c*', '**5*****6**', '*one***ten*']) assert.equal(line(inline(md)), md);
  assert.equal(line('<em>one</em> *ten'), '*one* *ten');
  assert.equal(line('<strong>one</strong>*'), '**one***');
});

test('a typed underscore or tilde is a plain sign wherever it would be read as a mark', () => {
  for (const [html, md] of [
    ['see _ok_', 'see \\_ok\\_'],
    ['see ~~ok~~', 'see \\~\\~ok~~'],
    ['see __init__ here', 'see \\_\\_init__ here'],
    [' _ok_ ~~no~~ *it* **bo** end', '\\_ok\\_ \\~\\~no\\~\\~ \\*it\\* \\*\\*bo\\*\\* end'],
    ['my_file_name and _ok_', 'my_file_name and \\_ok\\_'],
    ['_ok_ and my_file_name, 5~6 and _no_', '\\_ok\\_ and my_file_name, 5~6 and \\_no\\_'],
    ['a__b__c', 'a\\_\\_b__c'],
    ['<u>a_</u>', '__a\\___'],
    ['<strong>one</strong> _ok_', '**one** \\_ok\\_'],
    ['<em>_ok_</em>', '*\\_ok\\_*'],
    ['<span data-size="lg">_ok_</span>', '{lg|\\_ok\\_}']
  ] as const) {
    assert.equal(line(html), md);
    assert.equal(line(inline(md)), md);
  }
  assert.equal(line('_ok_ https://x.example/a_b'), '\\_ok\\_ https://x.example/a_b');
  assert.equal(line('<a href="https://x.example/a">https://x.example/a</a>_ok_'), '[https://x.example/a](https://x.example/a)\\_ok\\_');
  assert.equal(line('_ok_ <a href="https://x.example/q">https://x.example/_a_</a>'), '\\_ok\\_ [https://x.example/\\_a\\_](https://x.example/q)');
  assert.equal(htmlToMarkdown('<ul><li>_ok_</li></ul>'), '- \\_ok\\_');
  assert.equal(htmlToMarkdown('<h2>__init__</h2>'), '## \\_\\_init__');
  assert.equal(line('\u00af_(\u30c4)_/\u00af'), '\u00af\\_(\u30c4)\\_/\u00af');
});

test('an underscore or tilde that reads as a plain sign is saved as before', () => {
  for (const html of ['my_file_name', 'a_b_c', '_note', 'name_', '5 ~ 6', '~5 and ~6', '~~ x ~~', 'https://x.example/a_b_c', 'https://x.example/_a_', '5*_', '___']) assert.equal(line(html), html);
  assert.equal(line('*_*'), '\\*_\\*');
  assert.equal(line('<em>ok</em> <s>no</s> <u>so</u>'), '*ok* ~~no~~ __so__');
  assert.equal(line(inline('_ok_ __so__ ~~no~~')), '*ok* __so__ ~~no~~');
});

test('an underscore behind a web address at the end of underlined words stays', () => {
  const md = line('<u><strong>_*</strong> https://x.example/_a_</u> one');
  assert.equal(md, '__**\\_\\*** [https://x.example/\\_a](https://x.example/_a)\\___ one');
  assert.equal(inline(md), '<u><strong>_*</strong> <a href="https://x.example/_a">https://x.example/_a</a>_</u> one');
});

test('a lone tilde beside the marks of struck words is a tilde', () => {
  assert.equal(line('see <s>~</s>'), 'see ~~\\~~~');
  assert.equal(inline('see ~~\\~~~'), 'see <s>~</s>');
  assert.equal(inline(line('see <s>a~</s> b')), 'see <s>a~</s> b');
});

test('a web address between typed stars and tildes is a link and the signs stay', () => {
  const md = line('*~~<strong>https://x.example/a~~b*</strong>');
  assert.equal(md, '\\*\\~\\~**[https://x.example/a\\~\\~b](https://x.example/a~~b)\\***');
  assert.equal(inline(md), '*~~<strong><a href="https://x.example/a~~b">https://x.example/a~~b</a>*</strong>');
});

test('a typed link or web address in styled words is one link with its look', () => {
  const site = 'https://x.example/';
  const coded = (html: string) => html.replace(/%2A/g, '*').replace(/%7E/g, '~').replace(/%5F/g, '_');
  for (const end of ['a~~b', 'a*b', 'a**b', 'a__b', 'a~~b~~c', 'a*b_c__d', '_a_b', 'ab'])
    for (const [open, close] of [
      ['<p>', '</p>'],
      ['<p><s>', '</s></p>'],
      ['<p><em>', '</em></p>'],
      ['<p><strong>', '</strong></p>'],
      ['<p><u>', '</u></p>'],
      ['<h2><s>', '</s></h2>'],
      ['<ul><li><s>', '</s></li></ul>'],
      ['<blockquote><em>', '</em></blockquote>'],
      ['<p><span data-size="lg"><s>', '</s></span></p>'],
      ['<p>k <s><strong>', '</strong></s> k</p>']
    ] as const)
      for (const [typed, words] of [
        [`[my page](${site}${end})`, 'my page'],
        [`${site}${end}`, `${site}${end}`]
      ] as const) {
        const saved = htmlToMarkdown(`${open}see ${typed} now${close}`);
        assert.equal(coded(markdownToHtml(saved)), `${open}see <a href="${site}${end}">${words}</a> now${close}`);
        const again = htmlToMarkdown(markdownToHtml(saved));
        assert.equal(markdownToHtml(again), markdownToHtml(saved));
        assert.equal(htmlToMarkdown(markdownToHtml(again)), again);
      }
});

test('typed link code whose marks end in the middle of it keeps the look', () => {
  const html = inline(line('[<em>](https://x.example/ab5*)\\</em>)'));
  assert.ok(html.startsWith('[<em>](') && html.endsWith('</em>)'), html);
});

test('two tildes behind a web address do not end the struck words', () => {
  assert.equal(line('<s>see https://x.example/a~~ now</s>'), '~~see [https://x.example/a](https://x.example/a)\\~\\~ now~~');
});

test('typed brackets before a link whose words are an address with a bracket stay', () => {
  const words = inline('[my page](https://x.example/ab)\\[my page](https://x.example/ab)# - **');
  assert.equal(inline(line(words)).replace('%29', ')'), words);
});

test('a typed link or web address with a mark beside other signs reads as typed', () => {
  const site = 'https://x.example/';
  const link = (end: string, words: string) => `<a href="${site}${end}">${words}</a>`;
  const bare = (end: string) => link(end, site + end);
  for (const [typed, html] of [
    [`<em>[${site}a*b](${site}ab)</em>`, `<em>${link('ab', `${site}a*b`)}</em>`],
    [`[ ](${site}ab) <s>${site}a~~b</s>`, `${link('ab', ' ')} <s>${bare('a~~b')}</s>`],
    [`<s>[k](${site}ab)${site}a~~b</s>`, `<s>${link('ab', 'k')}${bare('a~~b')}</s>`],
    [`<s>${site}a~~b<strong>k</strong></s>`, `<s>${bare('a~~b')}<strong>k</strong></s>`],
    [`<s>${site}a(b~~</s>`, `<s>${bare('a(b')}~~</s>`],
    [`<s>[ [k](${site}a~~b)</s>`, `<s>[ ${link('a~~b', 'k')}</s>`],
    [`<s>\\${site}a~~b</s>`, `<s>\\${bare('a~~b')}</s>`],
    [`<s>${site}ab ${site}a~~b</s>`, `<s>${bare('ab')} ${bare('a~~b')}</s>`],
    [`<s>[k](${site}a~~b)${site}ab</s>`, `<s>${link('a~~b', 'k')}${bare('ab')}</s>`],
    [`<s>\\[k](${site}a~~b)</s>`, `<s>\\${link('a~~b', 'k')}</s>`]
  ] as const)
    assert.equal(inline(line(typed)).replace(/%2A/g, '*').replace(/%7E/g, '~').replace(/%28/g, '('), html);
});

test('a word or a link glued behind a typed link is saved as with a space between', () => {
  const site = 'https://x.example/';
  for (const [typed, md] of [
    [`\\[5*](${site}ab)<s>k*</s>`, `\\\\\\[5\\*](${site}ab)~~k\\*~~`],
    [`\\[5*](${site}ab)5*3`, `\\\\\\[5\\*](${site}ab)5\\*3`],
    [`[a\\](${site}a*b)[5*](${site}ab)`, `[a\\\\](${site}a*b)[5\\*](${site}ab)`]
  ] as const)
    assert.equal(line(typed), md);
});

test('a line that reads right without help keeps its bytes', () => {
  const site = 'https://x.example/';
  for (const [typed, md] of [
    [`<strong>[k](${site}a*b) 5* ${site}a*c<em>__</em></strong>`, `**[k](${site}a*b) 5\\* ${site}a*c*__***`],
    [`\\[k](${site}ab)`, `\\\\\\[k](${site}ab)`],
    [`<em>${site}ab</em>[k](${site}a*b)`, `*${site}ab*[k](${site}a*b)`],
    [`${site}ab\\${site}a*b`, `${site}ab\\${site}a*b`],
    [`[](${site}ab)*`, `[](${site}ab)*`],
    [`one 5*[k](${site}ab )`, `one 5*[k](${site}ab )`],
    [`5*[*\\[k](${site}ab)`, `5\\*\\[\\*\\\\\\[k](${site}ab)`],
    [`<em>${site}a*b\\ [ ~~</em>`, `*${site}a*b\\ [ ~~*`],
    [`[1]]( ${site}ab* <a href="${site}q">k</a>`, `\\[1]]( ${site}ab* [k](${site}q)`],
    [`[a] [x] ]( ${site}a*b (x2)`, `[a] [x] ]( ${site}a*b (x2)`],
    [`<em>[k](${site}ab y)</em>*`, `*[k](${site}ab y)*\\*`],
    [`<s>[k](${site}a~~b y)</s>`, `~~[k](${site}a%7E%7Eb%20y)~~`],
    [`<strong>${site}ab</strong>[k](${site}a*b)`, `**${site}ab**[k](${site}a*b)`],
    [`<s>${site}ab</s>[k](${site}a*b)`, `~~${site}ab~~[k](${site}a*b)`],
    [`[ <em>${site}ab</em>[k](${site}ab)`, `\\[ *${site}ab*[k](${site}ab)`],
    [`*\\[k](${site}ab)`, `\\*\\\\\\[k](${site}ab)`],
    [`<strong>[k](${site}ab</strong>)a~~b`, `**[k](${site}ab**)a~~b`]
  ] as const)
    assert.equal(line(typed), md);
});

test('a line with a link that is stored right keeps its bytes when a mark is in the address', () => {
  for (const md of ['see [my page](https://x.example/a~~b) now', '*see* [k](https://x.example/a*b) now', '~~see [my page](https://x.example/a%7E%7Eb) now~~']) assert.equal(line(inline(md)), md);
});

test('a typed backslash before a sign is a backslash for visitors', () => {
  for (const [words, md] of [
    ['¯\\_(ツ)_/¯', '¯\\\\\\_(ツ)_/¯'],
    ['\\(^o^)/ yes', '\\\\(^o^)/ yes'],
    ['C:\\_old', 'C:\\\\_old'],
    ['C:\\-new\\_old', 'C:\\\\-new\\\\_old'],
    ['_/\\_', '_/\\\\\\_'],
    ['\\[x\\]', '\\\\[x\\\\]'],
    ['a\\-b', 'a\\\\-b'],
    ['\\*one\\*', '\\\\\\*one\\\\\\*'],
    ['\\_ok\\_', '\\\\\\_ok\\\\\\_'],
    ['\\~~ok~~', '\\\\\\~~ok~~'],
    ['\\\\server\\share', '\\\\\\server\\share'],
    ['\\{lg|x}', '\\\\\\{lg|x}']
  ] as const)
    for (const [open, close, before, after] of [
      ['<p>', '</p>', '', ''],
      ['<p>x <strong>', '</strong></p>', 'x **', '**'],
      ['<ul><li>', '</li></ul>', '- ', ''],
      ['<h2>', '</h2>', '## ', '']
    ] as const) {
      const saved = htmlToMarkdown(open + words + close);
      if (!open.includes('strong')) assert.equal(saved, before + md + after);
      assert.equal(markdownToHtml(saved), open + words + close);
      assert.equal(htmlToMarkdown(markdownToHtml(saved)), saved);
    }
  const link = '<a href="https://x.example/a">\\[x\\]</a>';
  assert.equal(inline(line(link)), link);
  const big = '<span data-size="lg">a\\{b\\}c</span>';
  assert.equal(inline(line(big)), big);
  const drive = '<span data-size="lg">{C:\\}</span>';
  assert.equal(inline(line(drive)), drive);
  assert.equal(line('<span data-size="lg">a {lg|b</span>'), '{lg|a \\{lg|b}');
  assert.equal(line('\\[a](https://x.example/q)'), '\\\\\\[a](https://x.example/q)');
  assert.equal(line('a\\<em>one</em>/'), 'a\\\\*one*/');
});

test('a backslash that shows as it is gets no other backslash', () => {
  for (const html of ['\\o/ \\m/', 'C:\\new\\old', 'one\\', '\\', '\\ one', 'https://x.example/a\\_b', '\\é']) assert.equal(line(html), html);
});

test('typed brackets stay on the page and in the box', () => {
  const page = '[my page](https://x.example/ab)';
  const link = '<a href="https://x.example/ab">my page</a>';
  const long = `https://x.example/${'a'.repeat(500)}`;
  for (const [words, md, html = words] of [
    ['Verse one, [Chorus](x2), verse two', 'Verse one, [Chorus](x2), verse two'],
    ['use arr[0](x) here', 'use arr[0](x) here'],
    ['a fact [1](note) end', 'a fact [1](note) end'],
    ['see [this](#top)', 'see [this](#top)'],
    [`sad :[ see ${page} today`, `sad :\\[ see ${page} today`, `sad :[ see ${link} today`],
    [`[[ ${page} ${page}`, `\\[\\[ ${page} ${page}`, `[[ ${link} ${link}`],
    [`[Chorus](x2) ${page}`, `[Chorus](x2) ${page}`, `[Chorus](x2) ${link}`],
    [`sad :[ see ${link} today`, `sad :\\[ see ${page} today`],
    [`hi \\[ see ${link} today`, `hi \\\\\\[ see ${page} today`],
    [`hi \\\\[ see ${link} today`, `hi \\\\\\\\\\[ see ${page} today`],
    ['[Chorus\\](x2)', '\\[Chorus\\\\](x2)'],
    ['\\[Chorus](x2)', '\\\\\\[Chorus](x2)'],
    [`a [b] ${link}`, `a [b] ${page}`],
    ['[bad](javascript:alert(1))', '\\[bad](javascript:alert(1))'],
    ['[bad](JaVaScRipt:alert(1))', '\\[bad](JaVaScRipt:alert(1))'],
    ['[bad](data:text/html,a)', '\\[bad](data:text/html,a)'],
    ['[bad](vbscript:a)', '\\[bad](vbscript:a)'],
    ['[bad](//x.example)', '\\[bad](//x.example)'],
    ['[bad](https://ann:pw@x.example/)', '\\[bad](https://ann:pw@x.example/)'],
    ['[bad](java script:a)', '[bad](java script:a)'],
    [`[bad](${long})`, `\\[bad](${long})`],
    ['[Chorus](*x2*)', '[Chorus](\\*x2\\*)'],
    ['[wave](\\)', '[wave](\\\\)'],
    ['[arms](\\_o_/)', '[arms](\\\\\\_o_/)'],
    ['[ ]([1](/u/x)', '[ ](\\[1](/u/x)'],
    ['\\[bad](javascript:a)', '\\\\\\[bad](javascript:a)']
  ] as const)
    for (const [open, close, before, after] of [
      ['<p>', '</p>', '', ''],
      ['<p>x <strong>', '</strong></p>', 'x **', '**'],
      ['<ul><li>', '</li></ul>', '- ', ''],
      ['<p><span data-size="lg">', '</span></p>', '{lg|', '}']
    ] as const) {
      const saved = htmlToMarkdown(open + words + close);
      assert.equal(saved, before + md + after);
      assert.equal(markdownToHtml(saved), open + html + close);
      assert.equal(htmlToMarkdown(markdownToHtml(saved)), saved);
    }
});

test('a link that is stored right keeps its bytes beside brackets', () => {
  for (const md of ['[see [a page](https://x.example/ab)', '[see [a page](https://x.example/ab) [1](note)', '*a :[ b* see [my](https://x.example/ab)', '[a] [b] [my](https://x.example/ab) (c)']) assert.equal(line(inline(md)), md);
});

test('any sign in the words of a link stays in them, typed or linked', () => {
  const site = 'https://x.example/ab';
  for (const words of ['see [a] here', '[a]', '[a] b', 'b [a]', 'a [b [c]] d', 'see ] here', 'a] b', 'ab\\', '[a] \\', 'C:\\dir\\', '\\[a\\]', '*a* [b] _c_', '~~a~~ __b__', 'arr[0](x) b', `${site}\\`, `${site}]`])
    for (const [open, close] of [
      ['<p>', '</p>'],
      ['<p>', ' now</p>'],
      ['<p>see ', ' now</p>'],
      ['<p>[1] ', ' now</p>'],
      ['<p>x <strong>see ', '</strong></p>'],
      ['<p><s>', '</s></p>'],
      ['<ul><li>', '</li></ul>'],
      ['<p><span data-size="lg">', '</span></p>']
    ] as const)
      for (const typed of [`<a href="${site}">${words}</a>`, `[${words}](${site})`]) {
        if (words.startsWith(site) && typed.startsWith('[')) continue;
        const saved = htmlToMarkdown(open + typed + close);
        assert.equal(markdownToHtml(saved), `${open}<a href="${site}">${words}</a>${close}`, typed);
        assert.equal(htmlToMarkdown(markdownToHtml(saved)), saved, typed);
      }
});

test('a web address that ends in a backslash settles at the second save', () => {
  for (const words of ['see https://x.example/ab\\ now', 'https://x.example/ab\\', '(https://x.example/ab\\)', '[https://x.example/ab\\](x2)']) {
    const shown = inline(line(words));
    const second = line(shown);
    assert.equal(inline(second), shown);
    assert.equal(line(inline(second)), second);
  }
});

test('typed brackets around an address that is not allowed make no link', () => {
  for (const address of ['javascript:alert(1)', 'data:text/html,a', 'vbscript:a', 'JavaScript:a', '//x.example', '#top', 'x2', 'https://ann:pw@x.example/']) {
    const words = `[see [a] here](${address})`;
    assert.equal(inline(line(words)).replace(/<a href="https:[^>]*>|<\/a>/g, ''), words);
    assert.ok(!/href="(?!https:)/.test(inline(line(words))), words);
  }
});

test('typed link code whose brackets are not in one look stays as typed', () => {
  assert.equal(line('<strong>[see</strong> [a] here](https://x.example/ab)'), '**[see** [a] here](https://x.example/ab)');
});

test('typed link code that is struck from its middle on stays as typed', () => {
  const words = '[a <s>b](https://x.example/ab)</s>';
  assert.equal(line(words), '\\[a ~~b](https://x.example/ab)~~');
  assert.equal(inline(line(words)).replace(/<a [^>]*>|<\/a>/g, ''), words);
});

test('a word glued behind an address in brackets keeps its look after another address', () => {
  const site = 'https://x.example/ab';
  for (const tag of ['u', 's', 'em', 'strong'])
    for (const words of [`${site}](${site})<${tag}>word</${tag}>`, `${site}](${site}<${tag}>word</${tag}>)`]) {
      let html = words;
      for (let save = 0; save < 3; save++) {
        html = inline(line(html));
        assert.equal(html.replace(/<a [^>]*>|<\/a>/g, ''), words);
      }
    }
});

test('a word glued behind an address without a square bracket keeps its look', () => {
  const site = 'https://x.example/ab';
  const looks = ['<em>word</em>', '<strong>word</strong>', '<strong><em>word</em></strong>', '<s>word</s>', '<u>word</u>', '<em>one</em><strong>two</strong>'];
  for (const before of [site, `(${site})`, `(${site}),`, `(${site}).`, `(see ${site}.)`, `${site}.`])
    for (const look of looks) {
      const words = `${before}${look}`;
      let html = words;
      for (let save = 0; save < 3; save++) {
        html = inline(line(html));
        assert.match(html, /<a href="https:\/\/x\.example\/ab">https:\/\/x\.example\/ab<\/a>/, words);
        assert.equal(html.replace(/<a [^>]*>|<\/a>/g, ''), words);
      }
    }
});

test('a closing sign between an address and a word with a look is not in the link', () => {
  const link = (href: string) => `<a href="${href}">${href}</a>`;
  const looks = ['strong', 'em', 's', 'u'].map((tag) => `<${tag}>Next</${tag}>`);
  for (const site of ['https://x.example/ab', 'https://x.example/Mercury_(planet)', 'https://x.example/a,b', 'https://x.example/a*b'])
    for (const signs of ['.', ',', ';', ':', '!', '?', ')', "'", '_', '~', '...', '?!', ').'])
      for (const look of [...looks, '<strong><em>Next</em></strong>', '<strong>Next</strong>, <em>then</em>'])
        for (const [typed, html] of [
          [`see ${site}${signs}${look} end`, `see ${link(site)}${signs}${look} end`],
          [`<s>see ${site}${signs}</s>${look}`, `<s>see ${link(site)}${signs}</s>${look}`]
        ] as const) {
          if (typed.includes('</s><s>')) continue;
          let now = typed;
          for (let save = 0; save < 3; save++) {
            now = inline(line(now));
            assert.equal(now, html);
          }
        }
});

test('a look ends an address where a space would, but not behind a slash', () => {
  const linked = (words: string) => /<a href="[^"]*">(.*?)<\/a>/.exec(inline(line(words)))?.[1]?.replace(/<[^>]*>/g, '');
  for (const site of ['https://x.example/ab', 'https://x.example/ab/', 'https://x.example/a(b', 'https://x.example/ab\\', 'https://x.example/q?a=1'])
    for (const signs of ['', '.', ',', ';', ':', '!', '?', ')', "'", '_', '*', '~', '-', '/', ']', '\u201d', '?!', ')).'])
      for (const before of ['', '(', '(see ']) {
        const typed = `${before}${site}${signs}`;
        for (const tag of ['strong', 'em', 's', 'u']) assert.equal(linked(`${typed}<${tag}>Next</${tag}>`), linked(typed.endsWith('/') && tag !== 'u' ? `${typed}Next` : `${typed} next`), `${typed} ${tag}`);
      }
});

test('a word with a look right behind the start of an address keeps its look', () => {
  for (const start of ['https://', 'http://', 'https://.', 'https://*'])
    for (const tag of ['strong', 'em', 's', 'u']) {
      const words = `type ${start}<${tag}>your-name</${tag}>.example`;
      let html = words;
      for (let save = 0; save < 3; save++) {
        html = inline(line(html));
        assert.equal(html.replace(/<a [^>]*>|<\/a>/g, ''), words);
      }
    }
});

test('a sign between an address and a word with no look stays in the link', () => {
  for (const words of ['https://x.example/ab,Next', 'https://x.example/ab.Next']) assert.equal(inline(line(`see ${words} <strong>end</strong>`)), `see <a href="${words}">${words}</a> <strong>end</strong>`);
});

test('a stored link with the sign in it is left as it is', () => {
  const md = 'see [https://x.example/ab.](https://x.example/ab.)**Next** end';
  assert.equal(line(inline(md)), md);
});

test('a bracket opened before an address closes behind the link and not in it', () => {
  const site = 'https://x.example/ab';
  const link = (href: string) => `<a href="${href}">${href}</a>`;
  const bold = (words: string) => `<strong>${words}</strong>`;
  for (const [typed, html] of [
    ...['word', ',now', '/cd', '<em>word</em>', '<strong>word</strong>', '<s>word</s>', '<u>word</u>', '<span data-size="lg">word</span>', '_x_ *y*', '\\](c)'].flatMap((behind) => [
      [`(${site})${behind}`, `(${link(site)})${behind}`],
      [`(see ${site}.)${behind}`, `(see ${link(site)}.)${behind}`],
      [`(https://x.example/Mercury_(planet))${behind}`, `(${link('https://x.example/Mercury_(planet)')})${behind}`]
    ]),
    [`${bold(`(see ${site})`)}word`, `${bold(`(see ${link(site)})`)}word`],
    [`(${bold(`see ${site})word`)}`, `(${bold(`see ${link(site)})word`)}`],
    [`(${link(site)})word`, `(${link(site)})word`],
    [`(${site}]()\\)`, `(${link(site)}]()\\)`],
    [`_\u{1d400}${site}_`, `_\u{1d400}${link(site)}_`],
    [`(${site}).word${site}*b <em>x*</em>`, `(${link(site)}).word${site}*b <em>x*</em>`],
    [`word${site}<em>c</em>(<a href="${site}">${site}\\&amp;</a>`, `word${site}<em>c</em>(<a href="${site}">${site}\\&amp;</a>`]
  ] as const) {
    let now = typed;
    for (let save = 0; save < 3; save++) {
      now = inline(line(now));
      assert.equal(now, html);
    }
  }
});

test('a bracket of another link or of an address is not the start of a typed link', () => {
  const site = 'https://x.example/';
  const link = `<a href="${site}q">k</a>`;
  const bare = `<a href="${site}ab">${site}ab</a>`;
  for (const [typed, html] of [
    [`[a ${link} b](${site}ab)`, `[a ${link} b](${bare})`],
    [`[a] ${link} b](${site}ab)`, `[a] ${link} b](${bare})`],
    [`[a] [k](${site}q) b](${site}ab)`, `[a] ${link} b](${bare})`],
    [`[a [k](${site}q) b](${site}ab)`, `[a ${link} b](${bare})`],
    [`see ](${site}ab)`, `see ](${bare})`],
    [`~\\[[\\]${link}`, `~\\[[\\]${link}`],
    [`<s>[ <a href="${site}q">k</a> [a] b](${site}ab)</s>`, `<s>[ ${link} <a href="${site}ab">a] b</a></s>`],
    [`[k](${site}q)](${site}ab)`, `${link}](${bare})`],
    [`[a\\](${site}ab)[ ](${site}ab)`, `<a href="${site}ab">a\\</a><a href="${site}ab"> </a>`],
    [`<s>[ [a] b](${site}ab)</s>`, `<s><a href="${site}ab"> [a] b</a></s>`],
    [`:[ <s>[a] b](${site}a~~b)</s>`, `:[ <s>[a] b](<a href="${site}a%7E%7Eb">${site}a~~b</a>)</s>`],
    [`:[ <u>[a] b](${site}a__b)</u>`, `:[ <u>[a] b](<a href="${site}a%5F%5Fb">${site}a__b</a>)</u>`],
    [`[a ${link} b](${site}ab) <s>${site}a~~b</s>`, `[a ${link} b](${bare}) <s><a href="${site}a%7E%7Eb">${site}a~~b</a></s>`],
    [`[ ](${site}ab) <s>${site}a~~b</s>`, `<a href="${site}ab"> </a> <s><a href="${site}a%7E%7Eb">${site}a~~b</a></s>`]
  ] as const)
    assert.equal(inline(line(typed)), html);
  assert.ok(!inline(line(`${site}[a]b](${site}ab)`)).includes(`<a href="${site}ab">a`));
});

test('a bracket before a link whose words end in a backslash stays outside it', () => {
  const words = '<em>[ <a href="https://x.example/ab">a\\</a></em>';
  assert.equal(line(words), '*\\[ [a\\\\](https://x.example/ab)*');
  assert.equal(line(inline(line(words))), line(words));
});

test('a web address that ends in a backslash and a bracket settles behind an open bracket', () => {
  const second = line(inline(line('[ https://x.example/ab\\]')));
  assert.equal(inline(second), '[ <a href="https://x.example/ab">https://x.example/ab</a>\\]');
  assert.equal(line(inline(second)), second);
});

test('a curly bracket behind a typed backslash is left as it is in an address', () => {
  assert.equal(line('https://x.example/ab\\{lg|'), 'https://x.example/ab\\{lg|');
});

test('a curly bracket that has its backslash gets no second one in large words', () => {
  const words = '<span data-size="lg">{lg|{</span>';
  assert.equal(line(words), '{lg|\\{lg|\\{}');
  assert.equal(inline(line(words)), words);
});

test('the last sign after a typed backslash and a bracket needs no backslash', () => {
  const words = '*\\{_\\{_';
  assert.equal(line(words), '\\*\\\\\\{\\_\\\\\\{_');
  assert.equal(inline(line(words)), words);
});

test('only the mark that breaks the line is written as a code in the address', () => {
  const link = (end: string) => `<a href="https://x.example/${end}">k</a>`;
  assert.equal(line(`<s>${link('a*b~~c')}</s>`), '~~[k](https://x.example/a*b%7E%7Ec)~~');
  assert.equal(line(`<s>${link('a~b~~c')}</s>`), '~~[k](https://x.example/a~b%7E%7Ec)~~');
  assert.equal(line(`<u>${link('a*b__c')}</u>`), '__[k](https://x.example/a*b%5F%5Fc)__');
  assert.equal(line(`<em>${link('a*b~~c')}</em>`), '*[k](https://x.example/a%2Ab~~c)*');
});

test('a bracket inside a web address stays in the address', () => {
  const link = ' [my page](https://x.example/ab)';
  for (const words of [`https://x.example/ab?q=[${link}`, 'https://x.example/ab[1](c:d)', `(https://x.example/[a)${link}`]) assert.equal(line(words), words);
});

test('a closing bracket in the words of a link does not end them', () => {
  const link = '<a href="https://x.example/ab">see [a] page</a>';
  assert.equal(line(link), '[see [a\\] page](https://x.example/ab)');
  assert.equal(inline(line(link)), link);
  const bare = line('[https://x.example/ab](x2) z');
  const again = line(inline(bare));
  assert.equal(inline(again), inline(bare));
  assert.equal(line(inline(again)), again);
});

test('a full text of brackets is read and written in a moment', () => {
  const before = performance.now();
  for (const words of ['[a](b)'.repeat(1600), `${'[a]('.repeat(1200)}${'('.repeat(2500)}${')'.repeat(2500)}`, `${'['.repeat(9900)}](x)`, `${'[a](&&&&'.repeat(1200)})`]) assert.equal(inline(line(words)), words.replaceAll('&', '&amp;'));
  for (const words of [':[ [a](https://x.example/ab) '.repeat(300), '[a](javascript:a) '.repeat(500)]) assert.ok(inline(line(words)).includes('['));
  assert.ok(performance.now() - before < 3000, `${performance.now() - before} ms`);
});

test('a full text of typed backslashes is written in a moment', () => {
  const before = performance.now();
  for (const words of ['\\'.repeat(9900), '\\_a_ '.repeat(1900), '\\{'.repeat(4900), '\\[a](b) '.repeat(1200)]) assert.equal(inline(line(words)), words.trim());
  assert.ok(performance.now() - before < 3000, `${performance.now() - before} ms`);
});

test('a full text of typed underscores is written in a moment', () => {
  const before = performance.now();
  for (const html of ['_'.repeat(9900), '_a_ '.repeat(2400), '~~a~~ '.repeat(1600)]) {
    const md = line(html);
    assert.ok(!inline(md).includes('<'), md.slice(0, 40));
  }
  assert.ok(performance.now() - before < 3000, `${performance.now() - before} ms`);
});

test('a star in the address of a link is written as %2A only where it would be read as a mark', () => {
  const to = (address: string, words: string) => `<a href="https://x.example/${address}">${words}</a>`;
  for (const [html, md] of [
    [`<strong>${to('a*b', '5*')}<em>one</em></strong>`, '**[5\\*](https://x.example/a%2Ab)*one***'],
    [`<strong>${to('a*b', 'five')}</strong><em>one</em>`, '**[five](https://x.example/a%2Ab)***one*'],
    [`<strong>${to('a**b', 'five')}</strong> one`, '**[five](https://x.example/a%2A%2Ab)** one'],
    [`<strong>${to('a*b', '5*')}</strong> and <em>one</em>`, '**[5*](https://x.example/a*b)** and *one*'],
    [to('a**b', 'five'), '[five](https://x.example/a**b)'],
    [`<em>${to('((a*b))', 'five')}</em>`, '*[five](https://x.example/((a%2Ab)))*'],
    [`<strong>${to('a*b', 'https://x.example/a*b')}</strong><em>one</em>`, '**[https://x.example/a*b](https://x.example/a*b)***one*']
  ])
    assert.equal(htmlToMarkdown(`<p>${html}</p>`), md);
  const long = `${'*'.repeat(200)}${'a'.repeat(200)}`;
  assert.ok(htmlToMarkdown(`<p><strong>${to(long, 'five')}</strong></p>`).includes(long));
});

test('two tildes or underscores in the address of a link are written as %7E or %5F only where they would be read as a mark', () => {
  const to = (address: string, words: string) => `<a href="https://x.example/${address}">${words}</a>`;
  for (const [html, md] of [
    [`<s>see ${to('a~~b~~c', 'my page')} now</s>`, '~~see [my page](https://x.example/a%7E%7Eb%7E%7Ec) now~~'],
    [`<s>see ${to('a~~b', 'my page')} now</s>`, '~~see [my page](https://x.example/a%7E%7Eb) now~~'],
    [`see <s>${to('a~~b', 'my page')}</s> now`, 'see ~~[my page](https://x.example/a%7E%7Eb)~~ now'],
    [`<u>see ${to('__init__.py', 'my page')} now</u>`, '__see [my page](https://x.example/%5F%5Finit%5F%5F.py) now__'],
    [`<s><u><b>${to('a~~b__c*d', 'my page')}</b></u></s>`, '~~__**[my page](https://x.example/a%7E%7Eb%5F%5Fc%2Ad)**__~~']
  ] as const) {
    assert.equal(line(html), md);
    assert.equal(inline(md).replace(/%7E/g, '~').replace(/%5F/g, '_').replace(/%2A/g, '*').replace(/strong>/g, 'b>'), html);
    assert.equal(line(inline(md)), md);
  }
  for (const [html, md] of [
    [`see ${to('a~~b~~c', '<s>my page</s>')} now`, 'see [~~my page~~](https://x.example/a~~b~~c) now'],
    [`${to('a~~b', 'my page')} and <s>no</s>`, '[my page](https://x.example/a~~b) and ~~no~~'],
    [`<s>${to('~me/a_b', 'my page')}</s>`, '~~[my page](https://x.example/~me/a_b)~~'],
    [to('__init__.py', 'my page'), '[my page](https://x.example/__init__.py)']
  ] as const)
    assert.equal(line(html), md);
});

test('a line grows only by the stars that would be marks', () => {
  for (const html of [`*${'5* '.repeat(3000)}`, `${'5* '.repeat(3000)}*a* b`]) {
    const md = line(html);
    assert.ok(md !== html.trim() && md.length < html.length + 4, `${md.length}`);
  }
});

test('a long row of typed stars before italic words is written in a moment', () => {
  const before = performance.now();
  assert.equal(line(`${'*'.repeat(9600)}<em>a</em>`), `${'\\*'.repeat(9600)}*a*`);
  assert.ok(performance.now() - before < 3000, `${performance.now() - before} ms`);
});

test('no two marks that meet show a sign or lose a look', () => {
  const stacks = STACKS.flatMap((a) => [[a], ['em', a], [a, 'em'], ['em', 'strong', a], ['strong', 'em', a]]).filter((tags) => new Set(tags).size === tags.length);
  for (const a of stacks)
    for (const b of stacks) {
      const html = `x ${wrapped(a, 'one')}${wrapped(b, 'ten')} y`;
      const inside = `<em>x ${wrapped(a.filter((tag) => tag !== 'em'), 'one')}${wrapped(b.filter((tag) => tag !== 'em'), 'ten')} y</em>`;
      for (const all of [html, inside]) assert.deepEqual(looks(inline(line(all))), looks(all), `${all} is ${line(all)}`);
    }
});

test('a letter typed between two halves of a link stays in the link', () => {
  for (const soft of [false, true]) {
    assert.equal(pickedLine(`${LINK}one t</a>`, `${LINK}ten</a>`, 'q', soft), `${LINK}one tqten</a>`);
    assert.equal(line(pickedLine(`<strong>${LINK}one</a></strong>`, `${LINK}<strong>ten</strong></a>`, 'q', soft) ?? ''), '**[oneq](https://x.example/a)**[**ten**](https://x.example/a)');
    assert.equal(pickedLine(`${LINK}one</a>`, '<a href="https://x.example/b">ten</a>', 'q', soft), null);
    assert.equal(pickedLine(`${LINK}one</a>`, `${LINK}ten</a>`, '', soft), null);
    assert.equal(pickedLine(`${LINK}one</a>`, `${LINK}ten</a>`, ' ', soft), null);
    assert.equal(pickedLine(`${LINK}one</a>`, `${LINK}</a> ten`, 'q', soft), null);
    assert.equal(pickedLine(`${LINK}</a>`, `${LINK}ten</a>`, 'q', soft), null);
  }
});

test('a letter over a break inside a paragraph keeps the marks the lines share', () => {
  assert.equal(pickedLine('<strong><em>one</em></strong>', '<strong><em>ten</em></strong>', 'q', true), '<strong><em>oneq</em></strong><strong><em>ten</em></strong>');
  assert.equal(pickedLine('<b>one</b>', '<em><strong>ten</strong></em>', 'q', true), '<b>oneq</b><em><strong>ten</strong></em>');
  assert.equal(pickedLine('<strong>one</strong>', '<em>ten</em>', 'q', true), null);
  assert.equal(pickedLine('<strong>one</strong>', '<strong>ten</strong>', '', true), null);
  assert.equal(pickedLine('<strong></strong>', '<strong>ten</strong>', 'q', true), null);
  assert.equal(pickedLine('<strong>one</strong>', '<strong>ten</strong>', 'q'), null);
});

test('a left over font size and a bare span do not count as a difference', () => {
  for (const [html, seen] of [
    ['<p>a</p>', '<p>a</p>'],
    ['<p><span style="font-size: 0.875rem;">a</span></p>', '<p>a</p>'],
    ['<p><span>a<span data-size="lg">b<span>c</span></span></span></p>', '<p>a<span data-size="lg">bc</span></p>'],
    ['<p><b style="font-size: 14px; font-weight: 400;">a</b></p>', '<p><b style="font-weight: 400;">a</b></p>'],
    ['<p><a href="https://x.example/a" style="font-weight: bold; font-size: 14px;">a</a></p>', '<p><a href="https://x.example/a" style="font-weight: bold;">a</a></p>'],
    ['<p><span data-size="lg" style="font-size: 14px;">a</span></p>', '<p><span data-size="lg">a</span></p>']
  ] as const)
    assert.equal(seenHtml(html), seen);
});

test('the first letter of a composed word left in its place is half an undo', () => {
  const [done, half] = ['日本', 'n'].map((words) => `<p>a &amp; b</p><p><span data-size="lg">${words}</span>noon</p>`) as [string, string];
  const composed = [{ first: 'n', words: '日本' }];
  assert.equal(isHalfComposed(done, half, composed), true);
  assert.equal(isHalfComposed(done, half, []), false);
  assert.equal(isHalfComposed(done, half, [{ first: 'k', words: '日本' }]), false);
  assert.equal(isHalfComposed(done, '<p>a &amp; b</p><p>noon</p>', composed), false);
  assert.equal(isHalfComposed(done, half.replace('noon', 'moon'), composed), false);
  assert.equal(isHalfComposed(half, done, composed), false);
  assert.equal(isHalfComposed('<p>a</p><p>日本b</p>', '<p>anb</p>', composed), false);
  assert.equal(isHalfComposed('<p>hey</p>', '<p>h</p>', [{ first: 'h', words: 'hey' }]), true);
});

test('a sign that closes around a web address stays out of the link, and the saved line stays the same', () => {
  const to = 'https://x.example/ab';
  const link = `<a href="${to}">${to}</a>`;
  const around = ['“”', '‘’', '«»', '‹›', '[]', '{}', '「」', '（）', '„“', '»«'].map((pair) => [...pair]);
  const behind = ['…', '。', '、', '，', '’s', '”'].map((sign) => ['', sign]);
  const boxes = [
    ['<p>', '</p>'],
    ['<h2>', '</h2>'],
    ['<ul><li>', '</li></ul>'],
    ['<p><strong>', '</strong></p>'],
    ['<p><span data-size="lg">', '</span></p>']
  ];
  for (const [open, close] of [...around, ...behind])
    for (const after of [' end', 'end', ''])
      for (const [start, end] of boxes) {
        const words = (address: string) => `${start}see ${open}${address}${close}${after}${end}`;
        const saved = htmlToMarkdown(words(to));
        assert.equal(markdownToHtml(saved), words(link));
        let again = saved;
        for (let i = 0; i < 3; i += 1) again = htmlToMarkdown(boldHeadsHtml(again));
        assert.equal(again, saved);
      }
});

test('a web address in square brackets keeps its own pair and gains no backslash', () => {
  const words = '[https://x.example/a[1]] [see https://x.example/ab now]';
  assert.equal(line(words), words);
  assert.equal(line(inline(words)), words);
  assert.equal(line(inline('\\[https://x.example/ab')), '\\[https://x.example/ab');
});
