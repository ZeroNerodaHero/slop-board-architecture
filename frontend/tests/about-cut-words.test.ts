import assert from 'node:assert/strict';
import { test } from 'node:test';

import './fake-editor.ts';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { apart, joins, joinsIn } = await import('../src/shared-components/about/cut-words.ts');

const cut = (...at: number[]) => new Set(at);
const drawn = (words: Parameters<typeof apart>[0], ...at: number[]) => renderToStaticMarkup(createElement('p', null, apart(words, cut(...at)))).replace(/ data-cut="" class="[^"]*"/g, ' cut');

test('every word and every line of arrows can have joined letters, with no list of pairs', () => {
  for (const words of ['an otter', 'a cliff', 'fig', 'moss', 'финал', 'elm --> moss', '<-']) assert.equal(joins(words), true, words);
  for (const words of ['a - b', '12 34', '川の石', 'سلام', '\u0f0b\u0f0b', '\u05d0a\u05d0a']) assert.equal(joins(words), false, words);
  assert.equal(joinsIn('<strong>12</strong> <em>-</em>'), false);
  assert.equal(joinsIn('<p>elm</p>'), true);
});

test('words that are not cut stay one text', () => {
  const words = 'an otter off the cliff';
  assert.equal(apart(words, cut()), words);
  assert.equal(drawn(words), '<p>an otter off the cliff</p>');
});

test('a cut word is counted among all words of two letters or more', () => {
  assert.equal(drawn('an otter, off the cliff', 1), '<p>an <span cut>otter</span>, off the cliff</p>');
  assert.equal(drawn('an otter, off the cliff', 4), '<p>an otter, off the <span cut>cliff</span></p>');
  assert.equal(drawn('otter otter', 0, 1), '<p><span cut>otter</span> <span cut>otter</span></p>');
});

test('the count goes on through bold words and links, and no word is lost', () => {
  const words = [createElement('b', { key: 'b' }, 'otter'), ' and ', createElement('i', { key: 'i' }, 'puff', createElement('u', null, 'fluff')), ' cliff'];
  assert.equal(drawn(words, 3, 4), '<p><b>otter</b> and <i>puff<u><span cut>fluff</span></u></i> <span cut>cliff</span></p>');
});

test('a line of arrows is drawn apart as a whole, beside its words', () => {
  assert.equal(drawn('moss-->elm', 1), '<p>moss<span cut>--&gt;</span>elm</p>');
});
