import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { RUN_MAX, textRuns } from '../src/shared-components/about/long-words.ts';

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

test('a run people write is one text, however it is made', () => {
  assert.equal(RUN_MAX, 2_048);
  for (const unit of ['w', 'fi', 'لا', '=', '😀', 'ab\u00a0', 'བཀྲ་ཤིས་', 'https://shop.example/office/first?offer=waffle&']) {
    const letters = [...unit.repeat(RUN_MAX)];
    for (const length of [201, 400, 1_000, RUN_MAX]) {
      const run = letters.slice(0, length).join('');
      assert.deepEqual(textRuns(`see ${run} there`, true), [`see ${run} there`], `${length} of ${unit}`);
    }
  }
  for (const text of ['', 'plain words', '字'.repeat(9_000), 'word '.repeat(2_000)]) assert.deepEqual(textRuns(text, true).join(''), text);
});

test('a longer run is drawn in short pieces, the words around it whole', () => {
  const run = 'W/'.repeat(1_025);
  const [before, pieces, after, ...more] = textRuns(`a ${run} b`, true);
  assert.deepEqual([before, after, more], ['a ', ' b', []]);
  assert.ok(Array.isArray(pieces) && pieces.length > 100 && pieces.every((piece) => piece.length <= 20));
  assert.equal(pieces.join(''), run);
  assert.deepEqual(textRuns(run, false), [run]);
});

test('no cut falls inside letters that are drawn as one', () => {
  for (const letter of ['👨\u200d👩\u200d👧', '👩\u200d💻', 'e\u0301', '👍🏽', '❤️', '🇫🇷', '1️⃣', 'لا', 'لَا', 'क्ष', 'ക്ഷ', 'ක්\u200dෂ'])
    for (const lead of ['', 'a', 'ab']) {
      const pieces = textRuns(lead + letter.repeat(2_500), true).flat();
      assert.ok(pieces.length > 50, letter);
      let at = -lead.length;
      for (const piece of pieces) {
        assert.equal(Math.max(at, 0) % letter.length, 0, `${letter} after ${lead.length}`);
        at += piece.length;
      }
    }
});

test('letters a font may join are drawn apart in a cut run', () => {
  assert.match(src('long-words.ts'), /\[data-cut\]\]:\[font-variant-ligatures:none\]/);
  assert.match(src('HtmlView.tsx'), /SIZED, TYPED, CUT, className/);
  assert.match(src('RichText.tsx'), /\$\{SIZED\} \$\{TYPED\} \$\{CUT\}/);
});

test('scripts written without spaces stay in one piece', () => {
  for (const [script, words] of [
    ['Thai', 'เด็กไทยไปโรงเรียนแต่เช้า'],
    ['Lao', 'ເດັກນ້ອຍໄປໂຮງຮຽນແຕ່ເຊົ້າ'],
    ['Khmer', 'ក្មេងៗទៅសាលារៀនពីព្រឹក'],
    ['Myanmar', 'ကလေးများသည်ကျောင်းသို့သွားကြသည်']
  ]) {
    const text = words.repeat(100);
    assert.deepEqual(textRuns(text, true), [text], script);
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
