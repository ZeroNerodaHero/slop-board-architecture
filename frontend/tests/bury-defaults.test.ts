import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

import { DEFAULT_GROUP_NAME, previewGroupName } from '../src/infra/group-defaults.ts';
import { faceHash, mulberry32 } from '../src/infra/generated-face.ts';
import { AVATAR_SIZE, REGION_MAP } from '../src/shared-components/avatar-data.ts';
import { BuryMark, buryLayout, buryMarkPal, buryPixels, BuryWall, paintBuryMark, paintBuryWall, pastel, shade, stamps } from '../src/shared-components/bury-wall.ts';

test('mulberry32 matches the reference stream', () => {
  const rnd = mulberry32(faceHash('banner:t4t'));
  const a = [rnd(), rnd(), rnd()];
  const again = mulberry32(faceHash('banner:t4t'));
  assert.deepEqual([again(), again(), again()], a);
  for (const v of a) assert.ok(v >= 0 && v < 1);
});

test('the same seed and size always lays out the same buries', () => {
  const a = buryLayout(488, 112, 't4t');
  const b = buryLayout(488, 112, 't4t');
  assert.deepEqual(a, b);
  assert.equal(a.size, 128);
  assert.equal(a.items.length, 4);
  const zs = a.items.map((it) => it.z);
  assert.deepEqual(
    zs,
    [...zs].sort((x, y) => x - y)
  );
  for (const it of a.items) {
    assert.ok(it.y > 112 - 128 * 1.14 - 1e-9 && it.y <= 112 - 128 * 0.72 + 1e-9);
    for (const p of it.pal) assert.ok(Number.isInteger(p) && p >= 0 && p < 16);
  }
});

test('different seeds lay out different buries', () => {
  assert.notDeepEqual(buryLayout(1200, 340, 't4t'), buryLayout(1200, 340, 'cats'));
  assert.notDeepEqual(buryMarkPal('t4t'), buryMarkPal('cats'));
  assert.deepEqual(buryMarkPal('t4t'), buryMarkPal('t4t'));
});

test('the share card banner fits four big buries like the modal', () => {
  const { size, items } = buryLayout(1200, 340, 't4t');
  assert.equal(size, 389);
  assert.equal(items.length, 4);
  assert.equal(buryLayout(488, 112, 't4t').items.length, 4);
  assert.equal(buryLayout(200, 112, 'x').items.length, 3);
  assert.deepEqual(
    items.map((it) => [it.x, it.y, it.flip, it.pal]),
    [
      [854.2146463664249, 35.0413699562568, true, [7, 10, 8, 15]],
      [527.3049652141053, -24.942288178284628, true, [5, 5, 0, 13]],
      [282.727468455676, 13.354508422631795, true, [2, 6, 10, 11]],
      [-46.28056735196151, -23.972818188020028, true, [11, 14, 0, 3]]
    ]
  );
});

test('a bury cutout only clears the outside background', () => {
  const px = buryPixels([0, 1, 2, 3]);
  assert.equal(px.length, AVATAR_SIZE * AVATAR_SIZE * 4);
  assert.equal(px[3], 0);
  assert.deepEqual(buryPixels([0, 1, 2, 3]), px);
  assert.notDeepEqual(buryPixels([5, 6, 7, 8]), px);
  let opaque = 0;
  for (let i = 0; i < REGION_MAP.length; i++) {
    if (REGION_MAP[i] !== '6') assert.equal(px[i * 4 + 3], 255);
    if (px[i * 4 + 3]) opaque++;
  }
  assert.ok(opaque > 0 && opaque < REGION_MAP.length);
});

test('stripes, outline and pastel colors follow the group color', () => {
  assert.equal(shade('#5865f2', -0.14), 'rgb(76,87,208)');
  assert.equal(pastel('#ff0000'), 'hsl(180 70% 80%)');
  assert.equal(stamps(3).length, 16);
  assert.deepEqual(stamps(3)[0], [3, 0]);
});

type Call = [string, ...unknown[]];

function fakeCanvas(log: Call[]) {
  const ctx = {
    canvas: null as unknown,
    fillStyle: '',
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => log.push(['putImageData']),
    fillRect: (...a: number[]) => log.push(['fillRect', ctx.fillStyle, ...a]),
    drawImage: (_src: unknown, ...a: number[]) => log.push(['drawImage', ctx.imageSmoothingEnabled, ...a]),
    save: () => log.push(['save']),
    restore: () => log.push(['restore']),
    translate: (...a: number[]) => log.push(['translate', ...a]),
    scale: (...a: number[]) => log.push(['scale', ...a]),
    beginPath: () => log.push(['beginPath']),
    moveTo: (...a: number[]) => log.push(['moveTo', ...a]),
    lineTo: (...a: number[]) => log.push(['lineTo', ...a]),
    fill: () => log.push(['fill', ctx.fillStyle])
  };
  return { width: 0, height: 0, getContext: () => ctx, ctx };
}

function painted(paint: typeof paintBuryWall, w: number, h: number, color: string, seed: string, dpr = 2): Call[] {
  const log: Call[] = [];
  const g = globalThis as { document?: unknown };
  const before = g.document;
  g.document = { createElement: () => fakeCanvas(log) };
  try {
    paint(fakeCanvas(log).ctx as unknown as CanvasRenderingContext2D, dpr, w, h, color, seed);
  } finally {
    g.document = before;
  }
  return log.filter((c) => c[0] !== 'putImageData');
}

test('painting the same wall twice gives identical draw calls', () => {
  const a = painted(paintBuryWall, 488, 112, '#5865f2', 't4t');
  const b = painted(paintBuryWall, 488, 112, '#5865f2', 't4t');
  assert.deepEqual(a, b);
  assert.deepEqual(a[0], ['fillRect', '#5865f2', 0, 0, 976, 224]);
  assert.ok(a.some((c) => c[0] === 'fill' && c[1] === 'rgb(76,87,208)'));
  const draws = a.filter((c) => c[0] === 'drawImage');
  assert.equal(draws.length, 4 * 17 + 1);
  assert.ok(draws.every((c) => c[1] === false));
  assert.notDeepEqual(painted(paintBuryWall, 488, 112, '#5865f2', 'cats'), a);
  assert.notDeepEqual(painted(paintBuryWall, 488, 112, '#ff0000', 't4t'), a);
});

test('the default image is a crisp 2x face on the complementary pastel', () => {
  const a = painted(paintBuryMark, 48, 48, '#ff0000', 't4t');
  assert.deepEqual(a, painted(paintBuryMark, 48, 48, '#ff0000', 't4t'));
  assert.deepEqual(a[0], ['fillRect', 'hsl(180 70% 80%)', 0, 0, 96, 96]);
  const draw = a.filter((c) => c[0] === 'drawImage');
  assert.deepEqual(draw, [['drawImage', false, -96, -96, 192, 192]]);
  assert.deepEqual(
    a.find((c) => c[0] === 'translate'),
    ['translate', Math.round((-48 * 0.6 + 48) * 2), Math.round((-48 * 0.62 + 48) * 2)]
  );
});

test('the walls render as canvases on the server', () => {
  const wall = renderToString(createElement(BuryWall, { color: '#5865f2', seed: 't4t', className: 'block h-full w-full' }));
  assert.match(wall, /^<canvas[^>]*data-fallback="bury-wall"/);
  assert.match(wall, /class="block h-full w-full"/);
  assert.match(wall, /image-rendering:pixelated/);
  assert.match(wall, /background-color:#5865f2/);
  const mark = renderToString(createElement(BuryMark, { color: '#ff0000', seed: 't4t', className: 'block h-full w-full' }));
  assert.match(mark, /^<canvas[^>]*data-fallback="bury"/);
  assert.match(mark, /image-rendering:pixelated/);
  assert.doesNotMatch(wall + mark, /<svg|<title|<!--/);
});

test('an unnamed group previews as frens', () => {
  assert.equal(DEFAULT_GROUP_NAME, 'frens');
  assert.equal(previewGroupName(''), 'frens');
  assert.equal(previewGroupName('cats'), 'cats');
});
