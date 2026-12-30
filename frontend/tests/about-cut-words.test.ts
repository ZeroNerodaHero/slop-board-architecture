import assert from 'node:assert/strict';
import { test } from 'node:test';

import './fake-editor.ts';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { apart, joins } = await import('../src/shared-components/about/cut-words.ts');

const cut = (...at: number[]) => new Set(at);
const drawn = (words: Parameters<typeof apart>[0], ...at: number[]) => renderToStaticMarkup(createElement('p', null, apart(words, cut(...at)))).replace(/ data-cut="" class="[^"]*"/g, ' cut');

test('only a word with tt or ff can have joined letters', () => {
  assert.equal(joins('an otter'), true);
  assert.equal(joins('a cliff'), true);
  assert.equal(joins('moss by the river'), false);
});

test('words that are not cut stay one text', () => {
  const words = 'an otter off the cliff';
  assert.equal(apart(words, cut()), words);
  assert.equal(drawn(words), '<p>an otter off the cliff</p>');
});

test('a cut word is counted among the words with joined letters', () => {
  assert.equal(drawn('an otter, off the cliff', 0), '<p>an <span cut>otter</span>, off the cliff</p>');
  assert.equal(drawn('an otter, off the cliff', 2), '<p>an otter, off the <span cut>cliff</span></p>');
  assert.equal(drawn('otter otter', 0, 1), '<p><span cut>otter</span> <span cut>otter</span></p>');
});

test('the count goes on through bold words and links, and no word is lost', () => {
  const words = [createElement('b', { key: 'b' }, 'otter'), ' and ', createElement('i', { key: 'i' }, 'puff', createElement('u', null, 'fluff')), ' cliff'];
  assert.equal(drawn(words, 2, 3), '<p><b>otter</b> and <i>puff<u><span cut>fluff</span></u></i> <span cut>cliff</span></p>');
});
