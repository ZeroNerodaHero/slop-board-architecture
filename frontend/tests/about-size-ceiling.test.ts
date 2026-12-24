import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { textPieces } from '../src/shared-components/about/long-words.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src/shared-components/about', file), 'utf8');

test('size marks that grow letters stop at one ceiling, which three of the largest just reach', () => {
  const rules = [...src('HtmlView.tsx').matchAll(/\[data-size="(\w+)"\]\]:text-\[length:([^\]]+)\]/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(rules, [
    ['xs', '0.75em'],
    ['sm', '0.875em'],
    ['lg', 'min(1.25em,8rem)'],
    ['xl', 'min(1.5em,8rem)'],
    ['2xl', 'min(2em,8rem)']
  ]);
  assert.ok(src('HtmlView.tsx').includes('[&:not([contenteditable])_[data-size]_[data-size]_[data-size]_[data-size]]:contents'));
});

test('a very long word is drawn in pieces, everything else in one', () => {
  for (const text of ['', 'plain words', 'w'.repeat(200), '字'.repeat(2000), 'word '.repeat(2000)]) assert.deepEqual(textPieces(text, true), [text]);
  const long = `a ${'😀W/'.repeat(400)} b`;
  const pieces = textPieces(long, true);
  assert.equal(pieces.join(''), long);
  assert.ok(pieces.length > 10 && pieces.every((piece) => piece.isWellFormed() && [...piece].length <= 20));
  for (const letter of ['👨‍👩‍👧', 'e\u0301', '👍🏽', '❤️', '🇫🇷'])
    for (const piece of textPieces(letter.repeat(600), true)) assert.equal(piece.length % letter.length, 0, letter);
  assert.deepEqual(textPieces(long, false), [long]);
});

test('scripts written without spaces stay in one piece', () => {
  for (const [script, words] of [
    ['Thai', 'เด็กไทยไปโรงเรียนแต่เช้า'],
    ['Lao', 'ເດັກນ້ອຍໄປໂຮງຮຽນແຕ່ເຊົ້າ'],
    ['Khmer', 'ក្មេងៗទៅសាលារៀនពីព្រឹក'],
    ['Myanmar', 'ကလေးများသည်ကျောင်းသို့သွားကြသည်']
  ]) {
    const text = words.repeat(100);
    assert.deepEqual(textPieces(text, true), [text], script);
  }
});

test('only long blocks on an overfull page wait to be drawn until they are near', () => {
  const page = src('PageView.tsx');
  assert.match(page, /FULL_PAGE = 60_000/);
  assert.match(page, /full && b\.md\.length >= LONG_BLOCK \?/);
  assert.match(page, /content-visibility:auto/);
});

test('a text box that is being edited keeps whole words', () => {
  assert.match(src('RichText.tsx'), /if \(!editable\) \{[^}]*splitLongWords\(el\);/);
});
