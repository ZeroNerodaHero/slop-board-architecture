import assert from 'node:assert/strict';
import { test } from 'node:test';

import { htmlToMarkdown, levelSize, markdownToHtml, sameSize, SIZE_BASE, SIZE_LEVELS, SIZE_WORDS, sizeLevel, textSize } from '../src/infra/about-blocks.ts';

test('sized, italic and struck text survives the editor html', () => {
  const samples = ['{lg|big} and {xs|tiny}', '**{2xl|loud}** *it* ~~gone~~', '{xl|**bold** *it* ~~gone~~}', 'one {sm|two}\n{lg|three}', '{lg|a \\} b}'];
  for (const md of samples) {
    const html = markdownToHtml(md);
    assert.equal(htmlToMarkdown(html), md, md);
    assert.equal(markdownToHtml(htmlToMarkdown(html)), html, md);
  }
});

test('the size syntax becomes a whitelisted span', () => {
  assert.equal(markdownToHtml('{lg|big}'), '<p><span data-size="lg">big</span></p>');
  assert.equal(markdownToHtml('**{sm|x}**'), '<p><strong><span data-size="sm">x</span></strong></p>');
  assert.equal(markdownToHtml('{huge|no} {lg|} {lg|open'), '<p>{huge|no} {lg|} {lg|open</p>');
  assert.equal(markdownToHtml('\\{lg|literal}'), '<p>{lg|literal}</p>');
  assert.equal(markdownToHtml('{lg|<b onclick=x>}'), '<p><span data-size="lg">&lt;b onclick=x&gt;</span></p>');
});

test('plain and bold text is unchanged', () => {
  for (const md of ['plain words', '**just bold**', 'a {b} c', 'snake_case_word and 2 * 3 * 4']) {
    assert.equal(htmlToMarkdown(markdownToHtml(md)), md, md);
  }
  assert.equal(markdownToHtml('**just bold**'), '<p><strong>just bold</strong></p>');
  assert.equal(htmlToMarkdown('<p>hello <b>bold</b></p>'), 'hello **bold**');
});

test('editor html with strike and sizes turns into markdown', () => {
  assert.equal(htmlToMarkdown('<p>a <strike>b</strike> <i>c</i></p>'), 'a ~~b~~ *c*');
  assert.equal(htmlToMarkdown('<p><span data-size="xl"> big </span>end</p>'), '{xl|big} end');
  assert.equal(htmlToMarkdown("<p><b><span data-size='sm'>x</span></b></p>"), '**{sm|x}**');
  assert.equal(htmlToMarkdown('<p>{lg|typed}</p>'), '\\{lg|typed}');
  assert.equal(markdownToHtml(htmlToMarkdown('<p>{lg|typed}</p>')), '<p>{lg|typed}</p>');
});

test('a look the browser wrote as a style on a sized word or a link is kept', () => {
  const sm = (style: string, words = 'c') => `<span data-size="sm" style="${style}">${words}</span>`;
  const xs = '<span data-size="xs" style="">de</span>';
  assert.equal(htmlToMarkdown(`<p>${sm('font-weight: bold;')}${xs}</p>`), '**{sm|c}**{xs|de}');
  assert.equal(htmlToMarkdown(`<p>${sm('font-style: italic;')}${xs}</p>`), '*{sm|c}*{xs|de}');
  assert.equal(htmlToMarkdown(`<p>${sm('text-decoration-line: line-through;')}${xs}</p>`), '~~{sm|c}~~{xs|de}');
  assert.equal(htmlToMarkdown(`<p>${sm('text-decoration: line-through;')}${xs}</p>`), '~~{sm|c}~~{xs|de}');
  assert.equal(htmlToMarkdown(`<p>${sm('font-weight: bold; font-style: italic;')}${xs}</p>`), '***{sm|c}***{xs|de}');
  assert.equal(htmlToMarkdown('<p><a href="https://x.example/a" style="font-weight: bold;">c</a>d</p>'), '**[c](https://x.example/a)**d');
  assert.equal(htmlToMarkdown('<p><em style="font-weight: bold;">c</em>d</p>'), '***c***d');
});

test('a look that is there as a tag and as a style is written once', () => {
  assert.equal(htmlToMarkdown('<p>a <strong style="font-weight: bold;">b</strong></p>'), 'a **b**');
  assert.equal(htmlToMarkdown('<p>a <strong><span data-size="sm" style="font-weight: bold;">b</span></strong></p>'), 'a **{sm|b}**');
});

test('a look on a link and again inside it is written once, around the link', () => {
  const at = 'https://x.example/a';
  const looks = [
    ['font-weight: bold;', '**', 'strong', ['b', 'strong']],
    ['font-style: italic;', '*', 'em', ['i', 'em']],
    ['text-decoration: line-through;', '~~', 's', ['s', 'strike', 'del']]
  ] as const;
  for (const [style, mark, tag, tags] of looks) {
    const link = (inner: string, on = style as string) => `<p><a href="${at}" style="${on}">${inner}</a></p>`;
    const sm = (on = '') => `<span data-size="sm" style="${on}">c</span>`;
    const around = `${mark}[{sm|c}](${at})${mark}`;
    assert.equal(htmlToMarkdown(link(sm(style))), around);
    assert.equal(htmlToMarkdown(link(sm())), around);
    assert.equal(htmlToMarkdown(link(sm(style), '')), `[${mark}{sm|c}${mark}](${at})`);
    assert.equal(htmlToMarkdown(link(`<u style="${style}">${sm(style)}</u>`)), `${mark}[__{sm|c}__](${at})${mark}`);
    for (const t of tags) {
      assert.equal(htmlToMarkdown(link(`<${t}>${sm(style)}</${t}>`)), around, t);
      assert.equal(htmlToMarkdown(link(`<${t} style="${style}">c</${t}> d`)), `${mark}[c d](${at})${mark}`, t);
      assert.equal(htmlToMarkdown(`<p><${t}><a href="${at}" style="${style}">${sm(style)}</a></${t}></p>`), around, t);
    }
    const html = markdownToHtml(around);
    assert.match(html, new RegExp(`^<p><${tag}><a [^>]*href="${at}"[^>]*><span data-size="sm">c</span></a></${tag}></p>$`));
    assert.equal(htmlToMarkdown(html), around);
  }
});

test('a look on a link ends with the link, and another look inside it stays', () => {
  const link = '<a href="https://x.example/a" style="font-weight: bold;">';
  const sm = '<span data-size="sm" style="font-weight: bold; font-style: italic;">c</span>';
  assert.equal(htmlToMarkdown(`<p>${link}${sm}</a></p>`), '**[*{sm|c}*](https://x.example/a)**');
  assert.equal(htmlToMarkdown(`<p>${link}c</a> d <b>e</b></p>`), '**[c](https://x.example/a)** d **e**');
  assert.equal(htmlToMarkdown(`<p>${link}<b>c</b></a> d ${sm}</p>`), '**[c](https://x.example/a)** d ***{sm|c}***');
});

test('a style that is no look, or stands on pasted words, changes nothing', () => {
  assert.equal(htmlToMarkdown('<p><span data-size="sm" style="font-weight: normal; font-size: 14px;">c</span></p>'), '{sm|c}');
  assert.equal(htmlToMarkdown('<p><span style="font-weight: bold;">c</span></p>'), 'c');
});

test('unsafe or unknown spans are dropped', () => {
  assert.equal(htmlToMarkdown('<span style="font-size:90px" onclick="x()">a</span>'), 'a');
  assert.equal(htmlToMarkdown('<span data-size="huge">a</span>'), 'a');
  assert.equal(htmlToMarkdown('<span data-size="lg" onclick="x()" style="color:red">a</span>'), '{lg|a}');
  assert.equal(htmlToMarkdown('<span data-size="lg&quot; onclick=&quot;x">a</span>'), 'a');
  assert.equal(htmlToMarkdown('<font size="7">a</font>'), 'a');
});

test('size levels step around the base size', () => {
  assert.equal(SIZE_LEVELS.length, SIZE_WORDS.length);
  assert.equal(sizeLevel(null), SIZE_BASE);
  assert.equal(levelSize(SIZE_BASE), null);
  assert.equal(levelSize(sizeLevel(null) + 1), 'lg');
  assert.equal(levelSize(sizeLevel('lg') - 1), null);
  assert.equal(levelSize(sizeLevel('2xl') + 1), '2xl');
  assert.equal(levelSize(sizeLevel('xs') - 1), 'xs');
  assert.equal(textSize('md'), null);
  assert.equal(textSize('xl'), 'xl');
});

test('a selection has one size only when every run agrees', () => {
  assert.equal(sameSize(['lg', 'lg']), 'lg');
  assert.equal(sameSize(['lg', null]), null);
  assert.equal(sameSize([null, null]), null);
  assert.equal(sameSize([]), null);
});

const MIXED: readonly [string, string][] = [
  ['***x***', '<p><strong><em>x</em></strong></p>'],
  ['***~~x~~***', '<p><strong><em><s>x</s></em></strong></p>'],
  ['{lg|***x***}', '<p><span data-size="lg"><strong><em>x</em></strong></span></p>'],
  ['***x** y*', '<p><em><strong>x</strong> y</em></p>'],
  ['***x* y**', '<p><strong><em>x</em> y</strong></p>'],
  ['gu**es***s*', '<p>gu<strong>es</strong><em>s</em></p>'],
  ['gu*es***s**', '<p>gu<em>es</em><strong>s</strong></p>'],
  ['**ab*c***', '<p><strong>ab<em>c</em></strong></p>'],
  ['*a**b***c', '<p><em>a<strong>b</strong></em>c</p>']
];

const LEGACY: readonly [string, string][] = [
  ['plain', '<p>plain</p>'],
  ['**bold**', '<p><strong>bold</strong></p>'],
  ['*it*', '<p><em>it</em></p>'],
  ['_it_', '<p><em>it</em></p>'],
  ['snake_case_words', '<p>snake_case_words</p>'],
  ['2*3*4', '<p>2<em>3</em>4</p>'],
  ['2 * 3 * 4', '<p>2 * 3 * 4</p>'],
  ['**a*b**', '<p><strong>a*b</strong></p>'],
  ['*a **b** c*', '<p><em>a <strong>b</strong> c</em></p>']
];

const EDITOR: readonly [string, string][] = [
  ['<b><i>x</i></b>', '<strong><em>x</em></strong>'],
  ['<i><b>x</b></i>', '<strong><em>x</em></strong>'],
  ['<b><i><strike>guess</strike></i></b>', '<strong><em><s>guess</s></em></strong>'],
  ['gu<b>ess</b>', 'gu<strong>ess</strong>'],
  ['g<b>u</b><i>e</i>ss', 'g<strong>u</strong><em>e</em>ss'],
  ['g<i>u</i><b>e</b>ss', 'g<em>u</em><strong>e</strong>ss'],
  ['<b>ab<i>c</i></b>', '<strong>ab<em>c</em></strong>'],
  ['<i>a<b>b</b></i>c', '<em>a<strong>b</strong></em>c'],
  ['g<b>u<i>e<strike>s</strike></i></b>s', 'g<strong>u<em>e<s>s</s></em></strong>s'],
  ['g<strike>u<b>e</b></strike><i>ss</i>', 'g<s>u<strong>e</strong></s><em>ss</em>']
];

test('mixed bold and italic markdown renders without stray marks', () => {
  for (const [md, html] of MIXED) assert.equal(markdownToHtml(md), html, md);
  for (const [md, html] of LEGACY) assert.equal(markdownToHtml(md), html, md);
});

test('mixed editor marks survive a markdown round trip', () => {
  for (const [html, want] of EDITOR) {
    const md = htmlToMarkdown(`<p>${html}</p>`);
    assert.equal(markdownToHtml(md), `<p>${want}</p>`, md);
  }
});
