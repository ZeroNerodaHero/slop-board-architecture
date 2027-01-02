import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cardSide, copyOf, fills, type Shape, thumbSrc } from '../src/infra/thumb.ts';

test('a posted picture asks for its thumbnail', () => {
  assert.equal(thumbSrc('/api/chat-images/f4f2f46d-8eed-4920-9675-eacb774a5a65', 160), '/api/chat-images/f4f2f46d-8eed-4920-9675-eacb774a5a65?thumb=160');
  assert.equal(thumbSrc('/api/chat-images/abc', 320), '/api/chat-images/abc?thumb=320');
});

test('a card asks for the large size only with more than two pixels per point', () => {
  assert.deepEqual([1, 1.5, 2, 2.625, 3, 3.5].map(cardSide), [320, 320, 320, 816, 816, 816]);
  assert.equal(thumbSrc('/api/chat-images/abc', cardSide(3)), '/api/chat-images/abc?thumb=816');
});

test('anything else is left as it is', () => {
  assert.equal(thumbSrc('/api/chat-images/abc?show=1', 160), '/api/chat-images/abc?show=1');
  assert.equal(thumbSrc('blob:https://nodentity.xyz/abc', 160), 'blob:https://nodentity.xyz/abc');
  assert.equal(thumbSrc('/api/groups/x/banner?v=1', 160), '/api/groups/x/banner?v=1');
  assert.equal(thumbSrc('https://example.com/api/chat-images/abc', 160), 'https://example.com/api/chat-images/abc');
});

const PICTURE = '/api/chat-images/abc';
const ABOUT = '/api/users/ann/about-file/7';
const sideOf = (box: [number, number], dots: number, shape?: Shape, src = PICTURE, hint?: Shape) => {
  const { side, sure } = copyOf(src, box, dots, shape, hint);
  return sure ? side : `${side} to look at`;
};

test('a picture of an about page has small ones too', () => {
  assert.equal(thumbSrc(ABOUT, 320), `${ABOUT}?thumb=320`);
  assert.equal(thumbSrc('/api/users/ann/about-file/7/more', 320), '/api/users/ann/about-file/7/more');
});

test('every box gets the smallest copy that has all its points', () => {
  const PLACES: [string, [number, number], Shape, (number | string)[]][] = [
    ['a row of a thread', [213, 160], [2000, 1500], [320, 816, 816]],
    ['a wide one in a row of a thread', [320, 160], [3000, 1500], [320, 816, 816]],
    ['a picture of a thread on a phone', [112, 92], [2000, 1500], [320, 816, 816]],
    ['a pinned message', [32, 32], undefined, [320, 816, 816]],
    ['a tile of an about page', [180, 84], undefined, [320, 816, 816]],
    ['a picture of an about page', [620, 400], undefined, [816, '816 to look at', Infinity]],
    ['the lead of the front page', [358, 200], undefined, [816, 816, '816 to look at']],
    ['a picture in a chat', [240, 180], [2000, 1500], [320, 816, 816]],
    ['a tall one in a chat', [240, 320], [1500, 4000], [320, 816, 816]]
  ];
  for (const [what, box, shape, sides] of PLACES) assert.deepEqual([1, 2, 3].map((dots) => sideOf(box, dots, shape)), sides, what);
});

test('a picture of an about page of unknown shape is asked for whole', () => {
  for (const box of [[620, 400], [180, 84]] as [number, number][]) assert.deepEqual([1, 2, 3].map((dots) => sideOf(box, dots, undefined, ABOUT)), [Infinity, Infinity, Infinity]);
});

test('a hint about the shape only settles whether a doubtful copy is large enough', () => {
  for (const src of [PICTURE, ABOUT])
    for (const hint of [1.5, [3000, 2000], 1.333, [1600, 1200], 0.6, [1000, 1600], [640, 480]] as Shape[])
      for (const box of [[620, 400], [180, 84], [358, 200], [900, 300], [368, 154]] as [number, number][])
        for (const dots of [1, 2, 3]) {
          const bare = copyOf(PICTURE, box, dots);
          const told = copyOf(src, box, dots, null, hint);
          assert.equal(told.sure, true);
          if (bare.sure) assert.equal(told.side, bare.side);
          else assert.ok([bare.side, Infinity].includes(told.side));
        }
  const lead = (hint: Shape) => [1, 2, 3].map((dots) => sideOf([368, 154], dots, null, PICTURE, hint));
  assert.deepEqual([lead(1.5), lead(1.333), lead([640, 480])], [[816, 816, 816], [816, 816, Infinity], [816, 816, Infinity]]);
});

test('no copy is ever taken that has fewer points than its box', () => {
  for (const ratio of [0.1, 0.33, 0.56, 0.75, 1, 1.33, 1.78, 3, 10])
    for (const width of [32, 84, 112, 160, 240, 320, 480, 640, 816, 1200])
      for (const height of [32, 84, 92, 160, 240, 320, 480, 640])
        for (const dots of [1, 1.25, 1.5, 2, 2.625, 3]) {
          const { side, sure } = copyOf(PICTURE, [width, height], dots, ratio);
          if (side === Infinity) continue;
          assert.equal(sure, true);
          const copy: [number, number] = ratio >= 1 ? [Math.floor(side * ratio), side] : [side, Math.floor(side / ratio)];
          assert.ok(fills(copy, [width, height], dots), `${ratio} in ${width} x ${height} at ${dots}`);
          if (dots > 1) assert.equal(side, 816);
        }
});

test('a picture no larger than a copy is asked for whole', () => {
  assert.equal(sideOf([32, 32], 1, [300, 300]), Infinity);
  assert.equal(sideOf([32, 32], 2, [900, 800]), Infinity);
  assert.equal(sideOf([32, 32], 1, [900, 800]), 320);
});

test('locked, shown and foreign pictures are asked for whole', () => {
  for (const src of ['blob:https://nodentity.xyz/abc', `${PICTURE}?show=1`, 'https://example.com/a.png', '/api/emotes/e1'])
    for (const dots of [1, 2, 3]) assert.deepEqual(copyOf(src, [100, 100], dots, [3000, 2000]), { src, side: Infinity, sure: true });
});
