import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { textBound } from '../src/shared-components/text-bound.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');
const fill = (unit: string, n = 2_000) => {
  const letters = [...unit];
  return Array.from({ length: n }, (_, i) => letters[i % letters.length]).join('');
};
const BREAK = '\u200b';

test('posts and chat lines people write are left as they are', () => {
  for (const text of [
    '',
    'hello',
    fill('hello there my friend, '),
    `https://a.example/${fill('final-office_flow%20', 480)}?token=${'f'.repeat(200)}`,
    `look ${'ha'.repeat(100)} ${'😀👍🏽👨‍👩‍👧🇫🇷❤️'.repeat(100)}`,
    fill('漢字かな交じり文한국어'),
    fill('שלום hello עולם 2024, ב-5:30 '),
    fill('مرحبا hello بالعالم ٢٠٢٤، (١٢٣) '),
    'ه'.repeat(39),
    fill('नमस्ते दुनिया यह एक परीक्षण है '),
    fill('ကလေးများသည် ကျောင်းသို့ သွားကြသည် ဗုဒ္ဓ '),
    fill('เด็กไทยไปโรงเรียนแต่เช้า ทุกวัน '),
    fill('ក្មេងៗទៅសាលារៀនពីព្រឹក', 400),
    '>green\n'.repeat(150)
  ])
    assert.equal(textBound(text), null, text.slice(0, 40));
});

test('a long unbroken run waits to be drawn until it is near, with not a letter changed', () => {
  for (const unit of ['W', 'ж', 'ب', 'لا', 'ᠠ', 'aбγաაकক', 'a\u0301', '\u1000', '\u1000\u103a', '\u0e40']) {
    const text = fill(unit);
    const bound = textBound(text);
    assert.equal(bound?.text, text, unit);
    assert.equal(bound?.className, '[content-visibility:auto]', unit);
  }
  assert.ok(textBound('a\n'.repeat(400)));
});

test('a waiting post keeps about the height it will have', () => {
  const size = (text: string) => textBound(text)?.style.containIntrinsicSize;
  assert.equal(size('W'.repeat(2_000)), '100vw auto 45lh');
  assert.equal(size(`${'W'.repeat(900)}\nshort\n\nend`), '100vw auto 23lh');
});

test('text that switches direction at every letter is drawn in the order it was typed', () => {
  for (const unit of ['aא', 'aب', 'א1', '\u2067a\u2069', 'א\u200e']) {
    const bound = textBound(fill(unit));
    assert.match(bound?.className ?? '', /\[unicode-bidi:isolate-override\] \[&_\*\]:\[unicode-bidi:isolate-override\]/, unit);
    assert.doesNotMatch(bound?.text ?? '', /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/, unit);
  }
  assert.equal(textBound(fill('aא'))?.text, fill('aא'));
});

test('a burmese stack no word has gets places to break, a real one does not', () => {
  const pair = '\u1000\u1039';
  assert.equal(textBound(pair.repeat(1_000))?.text, `${pair.repeat(30)}${BREAK}`.repeat(33) + pair.repeat(10));
  assert.equal(textBound(`${pair.repeat(30)} `.repeat(4))?.text, `${pair.repeat(30)}${BREAK} `.repeat(4));
  const real = fill('ဗုဒ္ဓဿန္တြ');
  assert.equal(textBound(real)?.text, real);
});

test('board posts and chat lines each pass their text through the bound', () => {
  assert.match(src('app/board/quotes.tsx'), /useMemo\(\(\) => textBound\(text\), \[text\]\)/);
  assert.match(src('app/board/quotes.tsx'), /parsePost\(bound\?\.text \?\? text, location\.origin\)/);
  assert.match(src('shared-components/LinkedText.tsx'), /useMemo\(\(\) => textBound\(text\), \[text\]\)/);
  assert.match(src('shared-components/LinkedText.tsx'), /<LineText text=\{bound\.text\}/);
  for (const file of ['shared-components/FriendChat.tsx', 'shared-components/ChatPanel.tsx']) assert.match(src(file), /<LinkedText text=/, file);
  for (const file of ['app/board/ThreadPage.tsx', 'app/board/phone-thread.tsx']) assert.match(src(file), /<PostText text=\{post\.text\}/, file);
});
