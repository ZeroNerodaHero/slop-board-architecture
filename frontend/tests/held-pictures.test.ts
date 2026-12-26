import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';

import { movesAt, movesInCache } from '../src/infra/moving-pictures.ts';
import { backgroundOf, isPlain } from '../src/infra/still-frame.ts';

const real = globalThis.fetch;
const moves = (src: string) => movesAt(src, () => movesInCache(src));
afterEach(() => {
  globalThis.fetch = real;
});

const webp = (flags: number) => Uint8Array.from([...Buffer.from('RIFF'), 90, 0, 0, 0, ...Buffer.from('WEBPVP8X'), 10, 0, 0, 0, flags, ...Array.from({ length: 77 }, () => 0)]);
const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0];
const gif = (frames: number) => Uint8Array.from([...Buffer.from('GIF89a'), 1, 0, 1, 0, 0x80, 0, 0, ...Array.from({ length: 6 }, () => 0), ...Array.from({ length: frames }, () => frame).flat(), 0x3b]);

function serves(bytes: Uint8Array, step = bytes.length) {
  const seen = { asked: [] as unknown[][], read: 0 };
  globalThis.fetch = ((...ask: unknown[]) => {
    seen.asked.push(ask);
    const body = new ReadableStream<Uint8Array>(
      {
        pull(out) {
          if (seen.read >= bytes.length) return out.close();
          out.enqueue(bytes.slice(seen.read, seen.read + step));
          seen.read += step;
        }
      },
      { highWaterMark: 0 }
    );
    return Promise.resolve(new Response(body));
  }) as typeof fetch;
  return seen;
}

test('a moving webp is known by its first bytes, from the cache only, and asked once', async () => {
  const seen = serves(webp(2), 16);
  assert.equal(await moves('/api/one'), true);
  assert.equal(await moves('/api/one'), true);
  assert.deepEqual(seen.asked, [['/api/one', { cache: 'only-if-cached', mode: 'same-origin' }]]);
  assert.equal(seen.read, 64);
});

test('a still webp and a gif of one frame do not move, a gif of two does', async () => {
  serves(webp(0));
  assert.equal(await moves('/api/still'), false);
  serves(gif(1), 10);
  assert.equal(await moves('/api/gif1'), false);
  serves(gif(2), 10);
  assert.equal(await moves('/api/gif2'), true);
});

test('a picture on this device is read without a word about the cache', async () => {
  const seen = serves(gif(2));
  assert.equal(await moves('blob:here'), true);
  assert.deepEqual(seen.asked, [['blob:here', {}]]);
});

test('a picture that is not in the cache may move, and nobody downloads it to find out', async () => {
  globalThis.fetch = () => Promise.reject(new TypeError('not cached'));
  assert.equal(await moves('/api/away'), true);
});

test('the picture of a background is the last layer, what lies over it stays', () => {
  assert.deepEqual(backgroundOf('url("https://x/a?type=image")'), { src: 'https://x/a?type=image', over: 'none' });
  assert.deepEqual(backgroundOf('linear-gradient(rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0.55)), url("https://x/a")'), { src: 'https://x/a', over: 'linear-gradient(rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0.55))' });
  assert.equal(backgroundOf('linear-gradient(rgb(0, 0, 0), rgb(1, 1, 1))'), null);
  assert.equal(backgroundOf('none'), null);
});

test('a look that was cut short is not remembered', async () => {
  assert.equal(await movesAt('/api/cut', () => Promise.resolve(null)), false);
  assert.equal(await movesAt('/api/cut', () => Promise.resolve(true)), true);
  assert.equal(await movesAt('/api/cut', () => Promise.resolve(false)), true);
});

test('a first frame of one colour or without any is told from a picture', () => {
  assert.equal(isPlain('0,0,0,0,0,0,0,0,0,0,0,0'), true);
  assert.equal(isPlain('12,0,7,255,12,0,7,255'), true);
  assert.equal(isPlain('12,0,7,255,12,0,9,255'), true);
  assert.equal(isPlain('12,0,7,255,12,0,40,255'), false);
  assert.equal(isPlain('1,1,1,255,1,1,1,25'), false);
});

test('the page says when a window covers it', () => {
  const css = readFileSync(join(import.meta.dirname, '../src/app/globals.css'), 'utf8');
  assert.match(css, /\nhtml:has\(dialog:modal, \[data-drawer-open\], \[data-sheet-open\]\) \{[^}]*animation: page-covered 1s paused;/);
  assert.match(css, /@keyframes page-covered \{\s*\}/);
  assert.match(readFileSync(join(import.meta.dirname, '../src/main.tsx'), 'utf8'), /\nholdPictures\(\);\n/);
});
