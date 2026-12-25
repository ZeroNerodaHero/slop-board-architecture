import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { htmlToMarkdown } from '../src/infra/about-blocks.ts';
import { composedLine, drawnLine, joinedLine, pickedLine } from '../src/infra/about-lines.ts';

type Case = { engine: string; md: string; first: string; second: string; left: string };
const CASES = JSON.parse(readFileSync(new URL('./about-joined-lines.json', import.meta.url), 'utf8')) as Case[];
type Join = { engine: string; join: string; md: string; before: string; typed: string; after: string; left: string; want: string };
const JOINS = JSON.parse(readFileSync(new URL('./about-picked-lines.json', import.meta.url), 'utf8')) as Join[];
const line = (html: string) => htmlToMarkdown(`<p>${html}</p>`);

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
    assert.notEqual(line(left), want, what);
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
