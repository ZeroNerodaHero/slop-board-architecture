import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import './alias.ts';

const { textBound, wordsBound, previewBound } = await import('../src/shared-components/text-bound.ts');
const { closers, markedPieces, openers } = await import('../src/shared-components/direction-marks.ts');
const { BLOCK_MOST } = await import('../src/shared-components/about/drawing-cost.ts');

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');
const fill = (unit: string, n = 2_000) => {
  const letters = [...unit];
  return Array.from({ length: n }, (_, i) => letters[i % letters.length]).join('');
};
const BREAK = '\u200b';
const WORDS = {
  hebrew: ['tree=עץ', 'car=מכונית', 'milk=חלב', 'door=דלת', 'moon=ירח'],
  arabic: ['tree=شجرة', 'car=سيارة', 'milk=حليب', 'door=باب', 'moon=قمر'],
  persian: ['tree=درخت', 'car=ماشین', 'milk=شیر', 'door=در', 'moon=ماه']
};
const list = (words: string[], n: number) => Array.from({ length: n }, (_, i) => words[i % words.length]).join(',');
const LISTS = Object.values(WORDS).flatMap((words) => [27, 45, 62, 200].map((n) => `title\n${list(words, n)}`));
const HOSTILE = ['aא', 'aب', 'א1', '\u2067a\u2069', 'א\u200e', '\u202ea', '\u202e\u2067aאا\u2066'];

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
    fill('\u202a+972-50-123-4567\u202c \u200fשלום\u200f '),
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

test('a glued list in hebrew, arabic or persian is drawn as it is written, with no more places to break', () => {
  for (const text of LISTS) {
    const bound = textBound(text);
    assert.equal(bound?.text ?? text, text);
    assert.ok(!bound || bound.className === '[content-visibility:auto]', `${text.length}: ${bound?.className}`);
    assert.equal(previewBound(text).className, undefined);
    assert.ok(text.startsWith(previewBound(text).text));
  }
  for (const words of Object.values(WORDS)) {
    for (const n of [27, 45, 62]) assert.equal(wordsBound(list(words, n)), null, `${n} ${words[0]}`);
    assert.equal(wordsBound(list(words, 200))?.className, '[content-visibility:auto]');
  }
});

test('text that switches direction at every letter may break its lines anywhere, with not a letter changed', () => {
  for (const unit of HOSTILE) {
    const text = fill(unit);
    for (const bound of [textBound(text), wordsBound(text)]) {
      assert.equal(bound?.className, '[content-visibility:auto] [line-break:anywhere]', unit);
      assert.equal(bound?.text, text, unit);
    }
    assert.equal(previewBound(text).className, '[line-break:anywhere]', unit);
    assert.ok(previewBound(text).text.length < 900, unit);
  }
});

test('the letters of a text are never forced into a direction', () => {
  for (const file of ['text-bound.ts', 'direction-marks.ts', 'BoundText.tsx', 'RowText.tsx', 'LinkedText.tsx', 'ClosedText.tsx'])
    assert.doesNotMatch(src(`shared-components/${file}`), /unicode-bidi|bdo|withoutMarks/, file);
  assert.match(src('shared-components/text-bound.ts'), /import \{ BLOCK_MOST, costOf, plainWeight \} from '\.\/about\/drawing-cost\.ts'/);
  assert.equal(BLOCK_MOST, 250);
});

test('hundreds of direction marks are drawn in short pieces, every letter of them', () => {
  for (const unit of ['\u202e\u2067aאا\u2066', '\u2067\u2066', '\u2067ا😀\u2069']) {
    const text = fill(unit);
    const pieces = markedPieces(text);
    assert.ok(Array.isArray(pieces) && pieces.every((piece) => piece.length <= 160), unit);
    assert.equal(pieces.join(''), text, unit);
  }
  for (const text of ['', 'hello', fill('aא'), ...LISTS, '\u202a+972-50-123-4567\u202c \u200fשלום\u200f '.repeat(30)]) assert.equal(markedPieces(text), text);
});

test('a row of marks is drawn in short pieces in every script, words with marks are not', () => {
  const pieces = (text: string) => [markedPieces(text)].flat();
  for (const code of [0x102b, 0x1063, 0x1087, 0x11046, 0x1134d, 0x1a61, 0x1b44, 0x1bf2, 0xa9c0, 0xaa7d]) {
    const mark = String.fromCodePoint(code);
    for (const unit of [mark, `\u1b13${mark}${mark}`, `${mark}a`]) {
      const text = fill(unit, 1_000);
      for (const words of [text, `hello ${text} there`]) {
        assert.equal(pieces(words).join(''), words, unit);
        assert.ok(pieces(words).length > 10 && pieces(words).every((piece) => piece.length <= 90), unit);
      }
      assert.equal(pieces(`hello ${text} there`)[0], 'hello ', unit);
    }
  }
  for (const words of ['ᬲ᭄ᬯᬲ᭄ᬢ᭄ᬬᬲ᭄ᬢᬸ', 'ꦱꦸꦒꦼꦁꦫꦮꦸꦃ', 'ကလေးများသည်ကျောင်းသို့', 'क्षत्रिय,', 'பள்ளி,', 'བཀྲ་ཤིས་', 'گَرمِی', 'שָׁלוֹם', 'z̷̢̛̈́̓a̶̡̛̾̏', '1️⃣', 'か\u3099', '👨‍👩‍👧', 'e\u0301'])
    assert.equal(markedPieces(fill(words, 1_000)), fill(words, 1_000), words);
});

test('no piece starts inside a letter', () => {
  for (const letter of ['\u1000\u102b\u102b', '\u{11315}\u{1134d}\u{1134d}', '\u0915\u094d\u0937\u093e\u093e']) {
    const found = markedPieces(fill(letter, 1_200));
    assert.ok(Array.isArray(found));
    for (const piece of found.slice(1)) assert.match(piece, /^\p{L}/u, letter);
  }
});

test('ordinary words of two directions are not weighed letter by letter', async () => {
  const { fewTurns } = await import('../src/shared-components/few-turns.ts');
  const weighed = (text: string) => !fewTurns(text);
  for (const words of ['مرحبا hello بالعالم، رقمي (GitHub) 😀 شكرا! ', 'שלום hello עולם 2024, ב-5:30 ', 'هَذَا نص with some English words. ']) assert.equal(weighed(fill(words)), false, words);
  for (const unit of [...HOSTILE, 'ب', 'א ', 'בָּ', '\u0661a', 'ب\u064e\u064e', '( ( ב', 'ﷺ ']) assert.equal(weighed(fill(unit)), true, unit);
});

test('direction marks left open in a text are closed behind it', () => {
  for (const [text, close] of [
    ['hello', ''],
    ['\u200fשלום\u200e', ''],
    ['\u202a+972\u202c \u2067a\u2069', ''],
    ['\u202ea', '\u202c'],
    ['\u2069\u202c\u202ea', '\u202c'],
    ['\u202e\u2067a', '\u2069\u202c'],
    ['\u2067\u202ea\u2069', ''],
    ['\u2067\u202c\u202ea', '\u202c\u2069'],
    ['\u202ea\nb', '\u202c'],
    ['\u202ea\u202c\nb', ''],
    ['\u2067a\n\u202eb', '\u202c\u2069'],
    ['\u2067a\n\u202eb\u2069', '\u202c']
  ])
    assert.equal(closers(text!), close, JSON.stringify(text));
});

test('an isolate a text closes without having opened it is opened before it', () => {
  for (const [text, count] of [['hello', 0], ['\u2069', 1], ['a\u2069b\u2069\u202ec', 2], ['\u2067a\u2069', 0], ['\u2067a\u2069\u2069\u2066', 1], ['\u202e\u202c', 0]] as const)
    assert.equal(openers(text), '\u2066'.repeat(count), JSON.stringify(text));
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
