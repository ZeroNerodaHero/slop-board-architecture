import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { htmlToMarkdown } from '../src/infra/about-blocks.ts';
import { joinedLine } from '../src/infra/about-lines.ts';

type Case = { engine: string; md: string; first: string; second: string; left: string };
const CASES = JSON.parse(readFileSync(new URL('./about-joined-lines.json', import.meta.url), 'utf8')) as Case[];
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

test('an empty line adds nothing', () => {
  assert.equal(joinedLine('<br>', '<em>b</em>'), '<em>b</em>');
  assert.equal(joinedLine('<em>a</em>', '<em><br></em>'), '<em>a</em>');
  assert.equal(joinedLine('<em>a<br></em>', '<em>b</em>'), '<em>ab</em>');
});
