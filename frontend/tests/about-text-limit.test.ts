import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fitGap, htmlToMarkdown, MD_MAX } from '../src/infra/about-blocks.ts';

const saved = (cut: string, gap: { before: string; line: string; after: string }) => htmlToMarkdown(gap.before + cut.split('\n').join(gap.line) + gap.after).length;
const plain = { before: '<p>twelve chars', line: '</p><p>', after: '</p>' };

test('text that fits goes in whole', () => {
  for (const text of ['', 'words', 'one\n\ntwo', '🎉', 'a'.repeat(MD_MAX - 12)]) assert.equal(fitGap(text, plain), text);
});

test('a long paste of paragraphs counts the line breaks', () => {
  const text = Array.from({ length: 120 }, () => 'x'.repeat(82)).join('\n');
  const cut = fitGap(text, plain);
  assert.ok(text.startsWith(cut));
  assert.ok(saved(cut, plain) <= MD_MAX);
  assert.ok(saved(cut, plain) > MD_MAX - 3);
});

test('every line of a paste into bold sized text pays for its marks', () => {
  const gap = { before: '<p><b><span data-size="lg">start', line: '</span></b></p><p><b><span data-size="lg">', after: '</span></b></p>' };
  const cut = fitGap(Array.from({ length: 900 }, () => 'some words').join('\n'), gap);
  assert.ok(saved(cut, gap) <= MD_MAX);
  assert.ok(saved(cut, gap) > MD_MAX - 12);
});

test('an emoji is never cut in half', () => {
  for (const before of ['', 'a', 'ab', 'abc']) {
    for (const line of ['🎉'.repeat(5100), `b${'🎉'.repeat(5100)}`, Array.from({ length: 3000 }, () => '🎉🎉').join('\n')]) {
      const gap = { ...plain, before: `<p>${before}` };
      const cut = fitGap(line, gap);
      assert.ok(cut.isWellFormed());
      assert.ok(saved(cut, gap) <= MD_MAX && saved(cut, gap) > MD_MAX - 4);
    }
  }
});

test('a space that was not counted yet is counted with the next letter', () => {
  const gap = { ...plain, before: `<p>${'a'.repeat(MD_MAX - 1)} ` };
  assert.equal(fitGap('b', gap), '');
});

test('a break or a space alone goes in only while there is room', () => {
  const free = (room: number) => ({ ...plain, before: `<p>${'a'.repeat(MD_MAX - room)}` });
  for (const blank of ['\n', ' ', '\n\n', '\u00a0']) assert.equal(fitGap(blank, free(0)), '', JSON.stringify(blank));
  for (const blank of ['\n', ' ']) assert.equal(fitGap(blank, free(1)), blank, JSON.stringify(blank));
});

test('empty lines behind pasted letters take the room that is left', () => {
  const gap = (room: number, after = '</p>') => ({ ...plain, before: `<p>${'a'.repeat(MD_MAX - room)}`, after });
  assert.equal(fitGap('b\n\n', gap(1)), 'b');
  assert.equal(fitGap('b\n\n', gap(2)), 'b\n');
  assert.equal(fitGap('b\n\n', gap(3)), 'b\n\n');
  assert.equal(fitGap('b\n', gap(6, 'cde</p>')), 'b\n');
  assert.equal(fitGap('b ', gap(5, 'cde</p>')), 'b ');
  assert.equal(fitGap('\\ ', gap(15, '<b>two</b> three</p>')), '\\ ');
});

test('nothing goes into a text that is over the limit already', () => {
  assert.equal(fitGap('words', { ...plain, before: `<p>${'a'.repeat(MD_MAX + 50)}` }), '');
});

test('signs that are written longer in html still count once', () => {
  const cut = fitGap('<&>'.repeat(5000), plain);
  assert.equal(cut.length, MD_MAX - 12);
});
