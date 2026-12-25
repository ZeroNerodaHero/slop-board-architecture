import './alias.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { NO_LIMITS, onlyReaches, plainWeight, roomOf, tooDear } = await import('../src/shared-components/about/drawing-cost.ts');
const { cheapPieces, ELLIPSIS } = await import('../src/shared-components/about/cheap-drawing.ts');
const { turnReader } = await import('../src/shared-components/about/directions.ts');

const fill = (unit: string, n = 9_900) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const DESK = roomOf(1_000, 1, 12);
const NARROW = roomOf(1_000, 1 / 16, 12);
const CALM = roomOf(1_000, 1 / 32, 12, { ...NO_LIMITS, calm: true });
const drawn = (text: string, room = NARROW) => cheapPieces(text, room).join('').length;
const longest = (pieces: string[]) => Math.max(...pieces.map((piece) => piece.length));
const chains = (text: string) => plainWeight(text).chains.length;
const PAIRS = 'א, a, ';

test('a doubled arabic letter counts twice in its run', () => {
  const letters = (text: string) => plainWeight(text).runs[0]!.letters;
  assert.equal(letters('\u0620'.repeat(50)), 2 * letters('\u0628'.repeat(50)));
});

test('a cheap drawing pays for marks of another script and for piles of marks, not for keycaps', () => {
  const foreign = fill('и\u0e34');
  assert.ok(drawn(foreign) < 0.7 * foreign.length, `${drawn(foreign)}`);
  const pile = `a${'\u0301'.repeat(9_000)}`;
  assert.ok(drawn(pile) < 0.5 * pile.length, `${drawn(pile)}`);
  const keycaps = fill('1\ufe0f\u20e3');
  assert.ok(drawn(keycaps) > 0.8 * keycaps.length, `${drawn(keycaps)}`);
});

test('a row of tibetan dots may break between its dots', () => {
  const pieces = cheapPieces(fill('\u0f0b'), DESK);
  assert.ok(longest(pieces) <= 40, `${longest(pieces)}`);
});

test('letters that lean on a hyphen or a soft hyphen are one stretch from 40 letters on, beside the signs that lean', () => {
  for (const words of ['to\u00adday ', 'semi\u00adcon\u00adduc\u00adtor ', 'T-1-7-4 ']) assert.equal(chains(fill(words, 600)), 0, words);
  assert.equal(chains(fill('T-', 38)), 0);
  for (const pair of ['T-', '1-', '7-']) assert.equal(chains(fill(pair, 200)), 1, pair);
  for (const pair of ['a-', 'b-', 'A-', '0-']) assert.equal(chains(fill(pair, 200)), 0, pair);
});

test('words of two directions get a break after 60 switches, not after each few', () => {
  const pieces = cheapPieces(fill('שלום, hello, עולם, world, '), DESK);
  assert.ok(pieces.length > 10 && pieces.length < 40, `${pieces.length}`);
});

test('a text that is over only for how far its switches are keeps its long words and all its letters', () => {
  const word = 'x'.repeat(1_200);
  const text = fill(PAIRS, 8_400) + word;
  assert.ok(tooDear(plainWeight(text), CALM) && onlyReaches(plainWeight(text), CALM));
  const pieces = cheapPieces(text, CALM);
  assert.ok(pieces.length > 10 && pieces.some((piece) => piece.includes(word)));
  assert.equal(pieces.join(''), text);
  assert.ok(
    cheapPieces(fill(PAIRS), { ...CALM, calm: false })
      .join('')
      .endsWith(ELLIPSIS)
  );
});

test('a switch beside thai, lao, khmer or burmese costs three times as much', () => {
  const dear = (text: string) => {
    const reader = turnReader();
    for (const c of text) reader.read(c);
    return reader.dear();
  };
  assert.equal(dear('א,b'), 1);
  for (const c of ['ก', 'ກ', 'ក', 'က']) assert.deepEqual([dear(`א${c}`), dear(`${c}א`), dear(`א,${c}`)], [3, 3, 3], c);
});

test('a sign at the end of a line costs nothing on the next line, at the end of a stretch it does', () => {
  const after = (step: 'line' | 'end') => {
    const reader = turnReader();
    for (const c of 'א,') reader.read(c);
    reader[step]();
    reader.read('a');
    return reader.dear();
  };
  assert.deepEqual([after('line'), after('end')], [0, 1]);
});
