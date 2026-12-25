import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isCutWebp } from '../src/infra/animated.ts';
import { ABOUT_PICTURE_MAX, compressChatImage, fitPicture, UNREADABLE_PICTURE } from '../src/infra/picture.ts';

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const le = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255];
const chunk = (kind: string, body: number[]) => [...text(kind), ...le(body.length), ...body, ...(body.length & 1 ? [0] : [])];
const riff = (...chunks: number[][]) => {
  const body = [...text('WEBP'), ...chunks.flat()];
  return new Uint8Array([...text('RIFF'), ...le(body.length), ...body]);
};
const frame = chunk('ANMF', [...Array<number>(16).fill(0), ...chunk('VP8 ', Array<number>(31).fill(7))]);
const moving = riff(chunk('VP8X', [2, 0, 0, 0, 9, 0, 0, 9, 0, 0]), chunk('ANIM', [0, 0, 0, 0, 0, 0]), frame, frame, frame);
const still = riff(chunk('VP8 ', Array<number>(31).fill(7)));
const file = (bytes: Uint8Array) => new File([bytes as Uint8Array<ArrayBuffer>], 'moving.webp', { type: 'image/webp' });
const after = (extra: number[]) => new Uint8Array([...moving, ...extra]);
const sends = [compressChatImage, (f: File) => fitPicture(f, ABOUT_PICTURE_MAX)];

test('an animated webp cut short is refused like a cut still picture', async () => {
  for (const send of sends) {
    for (const lost of [1, 3, Math.round(moving.length * 0.4), frame.length]) {
      await assert.rejects(send(file(moving.slice(0, -lost))), { message: UNREADABLE_PICTURE }, `${lost} bytes lost`);
    }
  }
});

test('a whole animated webp is sent as it is, also with bytes after its end', async () => {
  for (const send of sends) {
    for (const extra of [[], [10], Array<number>(7).fill(0), Array<number>(100).fill(0), text('<!-- a page after the picture -->')]) {
      const whole = file(after(extra));
      assert.equal(await send(whole), whole);
    }
  }
});

test('every place a webp can be cut is seen', () => {
  for (let len = 12; len < moving.length; len++) assert.equal(isCutWebp(moving.slice(0, len)), true, `${len}`);
  assert.equal(isCutWebp(moving), false);
  assert.equal(isCutWebp(new Uint8Array()), false);
  assert.equal(isCutWebp(new Uint8Array(text('GIF89a and the rest'))), false);
});

const told = (bytes: Uint8Array, over: number) => {
  const out = bytes.slice();
  out.set(le(bytes.length - 8 + over), 4);
  return out;
};

test('a whole webp whose header says a little too much is sent as it is', async () => {
  for (const over of [1, 8]) {
    assert.equal(isCutWebp(told(still, over)), false, `still, ${over} too many`);
    for (const send of sends) {
      const whole = file(told(moving, over));
      assert.equal(await send(whole), whole, `${over} too many`);
    }
  }
});

test('a header that says too much never hides a cut', () => {
  const picture = chunk('VP8 ', Array<number>(30).fill(7));
  const odd = chunk('VP8L', Array<number>(31).fill(7));
  const head = chunk('VP8X', [2, 0, 0, 0, 9, 0, 0, 9, 0, 0]);
  const even = chunk('ANMF', [...Array<number>(16).fill(0), ...picture]);
  const oddFrame = chunk('ANMF', Array<number>(47).fill(0));
  const exif = chunk('EXIF', Array<number>(26).fill(1));
  for (const whole of [riff(picture), riff(odd), riff(head, even, even), riff(head, oddFrame), riff(head, picture, exif)]) {
    for (let over = 0; over <= 8; over++) assert.equal(isCutWebp(told(whole, over)), false, `${over} too many`);
    assert.equal(isCutWebp(told(whole, 9)), true);
    assert.equal(isCutWebp(told(whole, 0xffffffff - whole.length)), true);
    const padded = whole.at(-1) === 0;
    for (const over of [0, 1, 8]) {
      for (let len = 12; len < whole.length; len++) {
        const onlyThePad = padded && len === whole.length - 1 && over < 8;
        assert.equal(isCutWebp(told(whole, over).slice(0, len)), !onlyThePad, `${len} of ${whole.length}, ${over} too many`);
      }
    }
    for (let left = 1; left < 8; left++) {
      const next = [...text('ANMF'), 24, 0, 0].slice(0, left);
      assert.equal(isCutWebp(told(new Uint8Array([...whole, ...next]), 1)), true, `${left} bytes of the next part`);
    }
  }
  for (const unpictured of [riff(), riff(head), riff(head, chunk('ALPH', Array<number>(10).fill(7))), riff(exif)]) {
    assert.equal(isCutWebp(told(unpictured, 1)), true);
  }
});
