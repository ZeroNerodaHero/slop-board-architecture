import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import './alias.ts';

const { lateSigns, SIGN_FACE, SIGNS_MOST, signFace, signsIn } = await import('../src/shared-components/about/sign-font.ts');
const { markedPieces, signPieces } = await import('../src/shared-components/direction-marks.ts');
const { cardBound, previewBound, textBound, wordsBound } = await import('../src/shared-components/text-bound.ts');
const { costOf, NO_LIMITS, plainWeight, roomOf, tooDear, waitOf } = await import('../src/shared-components/about/drawing-cost.ts');

const src = (file: string) => readFileSync(join(import.meta.dirname, '..', file), 'utf8');
const of = (...codes: number[]) => String.fromCodePoint(...codes);
const rows = (all: number[][]) => all.map((codes) => of(...codes));
const DOVE = 0x1f54a;
const HEART = 0x2764;
const NAMED = rows([[DOVE, 0x1f385], [0x1f1e6, 0x7d5], [0x1f336, 0x20], [0x200d, 0x1f1f0], [0x1f3fb], [0x1f34b, 0x1f3ff]]);
const LATE = rows([[0x1f3fb, 0x20], [0x1f171, 0x1f3fd], [0x1f3ff, DOVE], [DOVE, 0xb298, 0x3002], [DOVE, 0xa7c0], [DOVE, 0xfe0e], [DOVE, 0x301], [0x1f1f7, 0x1f1eb], [0x1f1eb, 0x1f1f7, 0x200d], [DOVE, HEART], [DOVE, 0x20, 0x2600]]);
const ORDINARY = ['😂', '❤️', '❤', '👍🏻', '👋🏽', '🇫🇷', '🇯🇵🇧🇷', '👨‍👩‍👧', '👩🏽‍🚀', '🏳️‍🌈', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '❤️‍🔥', '1️⃣', '#️⃣', '☀️', '☀', '✌️', '✌🏽', '🕊️', '🌶️', '🕵️‍♂️', '🧑‍🤝‍🧑', '👁️‍🗨️', '™', '→', '★'];
const words = (node: unknown): string => {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(words).join('');
  return words((node as { props: { children: unknown } }).props.children);
};

test('ordinary emoji are drawn as ever, however many there are', () => {
  for (const sign of ORDINARY) {
    const text = `${sign} `.repeat(200);
    assert.equal(signsIn(text), 'as ever', sign);
    assert.equal(lateSigns(text), 0, sign);
    assert.equal(signPieces(text), text, sign);
  }
  for (const words of ['שלום ', 'مرحبا ', 'नमस्ते ', 'สวัสดี ', '你好 ']) assert.equal(signsIn(`${words}${ORDINARY.join('')}`.repeat(20)), 'as ever', words);
});

test('a row of plain signs changes nothing up to the limit', () => {
  for (const row of [...NAMED, ...LATE]) {
    const some = row.repeat(SIGNS_MOST / 2);
    assert.equal(signsIn(some), 'as ever', row);
    assert.equal(textBound(some), textBound('ab'.repeat(20)), row);
  }
});

test('over the limit a text names its font as a whole, with the same letters', () => {
  for (const row of NAMED) {
    const text = row.repeat(400);
    assert.equal(signsIn(text), 'named', row);
    assert.equal(lateSigns(text), 0, row);
    const drawn = signPieces(text) as unknown as { type: string; props: { className: string; children: unknown } };
    assert.equal(drawn.type, 'span');
    assert.equal(drawn.props.className, SIGN_FACE);
    assert.equal(drawn.props.children, text);
    assert.equal(words(markedPieces(text)), text);
  }
});

test('a text that a name would change is drawn as ever and only waits until it is near', () => {
  for (const row of LATE) {
    const text = row.repeat(400);
    assert.equal(signsIn(text), 'late', row);
    assert.equal(signPieces(text), text, row);
    assert.equal(signFace(signsIn(text)), '');
    assert.ok(textBound(text)?.className.startsWith('[content-visibility:auto]'), row);
  }
});

test('rows and previews keep their layout', () => {
  for (const row of [...NAMED, ...LATE].filter((row) => !/\p{Script=Nko}/u.test(row))) {
    const text = row.repeat(40);
    assert.equal(wordsBound(text), null, row);
    assert.equal(cardBound(text).text, text, row);
    assert.equal(previewBound(text).text, text, row);
  }
});

test('an about page lets such a block wait, and never draws it another way', () => {
  const room = roomOf(1_000, 1, 12, NO_LIMITS);
  for (const row of LATE.slice(0, 4)) {
    const weight = plainWeight(`${row} `.repeat(900));
    assert.ok(waitOf(weight, room.wide) > costOf(weight, room.wide) + 200, row);
    assert.equal(tooDear(weight, room), false, row);
  }
});

test('the site and the admin pages know the font by its name', () => {
  for (const file of ['src/app/globals.css', '../admin/web/src/index.css']) assert.match(src(file), /@font-face \{\s*font-family: Signs;\s*src: local\('Apple Color Emoji'\)/, file);
  assert.match(SIGN_FACE, /'Geist_Variable',system-ui,Signs/);
});
