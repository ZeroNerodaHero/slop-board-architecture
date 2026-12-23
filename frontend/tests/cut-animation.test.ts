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
