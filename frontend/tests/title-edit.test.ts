import assert from 'node:assert/strict';
import { test } from 'node:test';

import { capLines, capText, fitGap, htmlToMarkdown, MD_MAX, SUB_MAX, TITLE_MAX } from '../src/infra/about-blocks.ts';
import { fitInsert } from '../src/infra/composer-state.ts';
import { fitAdded, type Full, fullTeller } from '../src/infra/title-edit.ts';

const SIGNS: [string, string][] = [
  ['a flag', '\u{1F1EB}\u{1F1F7}'],
  ['a family', '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}\u200d\u{1F466}'],
  ['a skin tone', '\u{1F44D}\u{1F3FF}'],
  ['a loose accent', 'e\u0301'],
  ['two loose accents', 'o\u0302\u0301'],
  ['a key cap', '1\ufe0f\u20e3'],
  ['a smile', '\u{1F600}']
];
const points = (s: string) => [...s].length;
const plain = { before: '<p>', line: '</p><p>', after: '</p>' };

for (const [name, sign] of SIGNS) {
  test(`${name} at the limit of a title or tagline stays whole or is left out`, () => {
    for (const max of [TITLE_MAX, SUB_MAX]) {
      for (let free = 0; free <= points(sign) + 1; free += 1) {
        const words = 'x'.repeat(max - free);
        const want = free >= points(sign) ? words + sign : words;
        assert.equal(capText(words + sign, max), want);
        assert.equal(capLines(words + sign, max), want);
      }
    }
  });

  test(`${name} at the limit of a text box stays whole or is left out`, () => {
    for (let free = 0; free <= sign.length + 1; free += 1) {
      const want = free >= sign.length ? `ab${sign}` : 'ab';
      assert.equal(fitInsert('abc', 1, 1, `ab${sign}`, 5 + free), want);
      const before = `<p>${'x'.repeat(MD_MAX - 2 - free)}`;
      assert.equal(fitGap(`ab${sign}`, { ...plain, before }), want);
      assert.equal(fitGap(`ab${sign}${sign}`, { ...plain, before }), free > sign.length * 2 - 1 ? `ab${sign}${sign}` : want);
    }
  });
}

test('a row of flags is cut between two flags', () => {
  const flags = '\u{1F1EB}\u{1F1F7}'.repeat(60);
  assert.equal(capText(flags, 79), '\u{1F1EB}\u{1F1F7}'.repeat(39));
  assert.equal(fitInsert('', 0, 0, flags, 10), '\u{1F1EB}\u{1F1F7}'.repeat(2));
});

test('a text cut in a gap still fits and is a start of what was pasted', () => {
  const pool = [...SIGNS.map(([, sign]) => sign), 'word ', '*', '_', '\n', '- ', '<', '&', '1. ', 'https://a.example/b '];
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 400; i += 1) {
    const text = Array.from({ length: 1 + next(12) }, () => pool[next(pool.length)]).join('');
    const before = `<p>${'x'.repeat(MD_MAX - next(24))}`;
    const cut = fitGap(text, { ...plain, before });
    assert.ok(text.startsWith(cut));
    if (cut && !cut.includes('\n')) assert.ok(htmlToMarkdown(`${before}${cut.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`).length <= MD_MAX, JSON.stringify([text, cut]));
  }
});

const settled = (was: string, now: string, at: [number, number] | null, max = 10) => {
  const { from, to, cut } = fitAdded(was, now, at, max, capText);
  return now.slice(0, from) + cut + now.slice(to);
};

test('what was in a full title stays, only what was added is cut', () => {
  assert.equal(settled('0123456789', '01234X56789', [5, 5]), '0123456789');
  assert.equal(settled('01234567', '0123你好你4567', [4, 4]), '0123你好4567');
  assert.equal(settled('01234567', '01234567你好', [8, 8]), '01234567你好');
  assert.equal(settled('0123456789', '01XYZ789', [2, 7]), '01XYZ789');
  assert.equal(settled('0123456789', '01UVWXYZ789', [2, 7]), '01UVWXY789');
  assert.equal(settled('012345678', '0123\u{1F44D}\u{1F3FF}45678', [4, 4]), '012345678');
});

test('a composed word that took letters beside it in still leaves the old ones', () => {
  assert.equal(settled('wolves run', 'wolxves run', null), 'wolves run');
  assert.equal(settled('aaaaaaaaaa', 'aaaaaaaaaaa', null), 'aaaaaaaaaa');
  assert.equal(settled('cafe', 'cafe\u0301', null, 4), 'cafe');
  assert.equal(settled('\u{1F600}23456789a', '\u{1F600}\u{1F601}23456789a', null), '\u{1F600}23456789a');
  assert.equal(settled('123456789\u{1F600}', '123456789\u{1F601}\u{1F600}', null), '123456789\u{1F600}');
});

const teller = () => {
  const said: (Full | null)[] = [];
  return { said, ...fullTeller((what) => said.push(what)) };
};

test('a letter refused by a full title is told once, and again only after there was room', () => {
  const { said, typed, room } = teller();
  room();
  assert.deepEqual(said, []);
  for (let i = 0; i < 6; i += 1) typed('full', '');
  assert.deepEqual(said, ['look']);
  room();
  room();
  assert.deepEqual(said, ['look', null]);
  typed('full', '');
  assert.deepEqual(said, ['look', null, 'look']);
});

test('a paste or drop that is cut is told every time, one that fits is not', () => {
  const { said, put, typed } = teller();
  put('full', 'abc', 'abc');
  put('full', 'abc  ', 'abc');
  assert.deepEqual(said, []);
  put('full', 'abcd', 'abc');
  put('full', 'more', '');
  assert.deepEqual(said, ['words', 'words']);
  typed('full', '');
  assert.deepEqual(said, ['words', 'words']);
});

test('typed or composed words that go in partly are told as cut', () => {
  const { said, typed } = teller();
  typed('full', '你好');
  typed('full', '');
  assert.deepEqual(said, ['words']);
});

test('undo ends the line, and a redo of the cut words tells it again', () => {
  const { said, put, stepped } = teller();
  put('a title that was cut', 'cut off', 'cut');
  stepped('a title');
  assert.deepEqual(said, ['words', null]);
  stepped('a title that was cut');
  stepped('a title that was cut');
  assert.deepEqual(said, ['words', null, 'words']);
});

test('a redo to a full title that lost nothing says nothing', () => {
  const { said, put, typed, stepped } = teller();
  put('full', 'more', '');
  typed('full', '');
  stepped('ful');
  stepped('full');
  assert.deepEqual(said, ['words', null]);
});

test('a redo of a typed letter that fits says nothing, though a cut gave the same words before', () => {
  const { said, put, room, stepped } = teller();
  put('full', 'll more', 'll');
  room('ful');
  room('full');
  stepped('ful');
  stepped('full');
  assert.deepEqual(said, ['words', null]);
});
