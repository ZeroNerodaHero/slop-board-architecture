import assert from 'node:assert/strict';
import { test } from 'node:test';

import { gapFor, unitPx } from '../src/infra/about-blocks.ts';
import {
  centredRect,
  cornerRect,
  drawPicture,
  drawTransform,
  keepsFile,
  maxZoom,
  movedRect,
  nextTurn,
  outputSize,
  type PictureSpec,
  type Rect,
  rotatedCrop,
  scaledRect,
  sourceRect,
  type Turns,
  turnedSize,
  turnPoint,
  turnRect,
  zoomOf
} from '../src/infra/picture.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);
const same = (a: Rect, b: Rect) => {
  near(a.x, b.x);
  near(a.y, b.y);
  near(a.w, b.w);
  near(a.h, b.h);
};
const inside = (r: Rect, width: number, height: number) => {
  assert.ok(r.x >= -1e-9 && r.y >= -1e-9, 'starts inside');
  assert.ok(r.x + r.w <= width + 1e-9 && r.y + r.h <= height + 1e-9, 'ends inside');
};
const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const FREE_PICTURE: PictureSpec = { title: 'a free picture', size: null, qualities: [0.92, 0.85, 0.75, 0.6], max: 2 * 1024 * 1024 };
const TURNS: Turns[] = [0, 1, 2, 3];
const ASPECTS = [1, 16 / 9, 4, null];

test('turns go round in quarters', () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((t) => nextTurn(t as Turns)),
    [1, 2, 3, 0]
  );
});

test('a quarter turn swaps width and height', () => {
  assert.deepEqual(turnedSize(2000, 1000, 0), { width: 2000, height: 1000 });
  assert.deepEqual(turnedSize(2000, 1000, 1), { width: 1000, height: 2000 });
  assert.deepEqual(turnedSize(2000, 1000, 2), { width: 2000, height: 1000 });
  assert.deepEqual(turnedSize(2000, 1000, 3), { width: 1000, height: 2000 });
});

test('points turn clockwise', () => {
  assert.deepEqual(turnPoint({ x: 0, y: 0 }, 2000, 1000, 1), { x: 1000, y: 0 });
  assert.deepEqual(turnPoint({ x: 2000, y: 0 }, 2000, 1000, 1), { x: 1000, y: 2000 });
  assert.deepEqual(turnPoint({ x: 0, y: 1000 }, 2000, 1000, 1), { x: 0, y: 0 });
  assert.deepEqual(turnPoint({ x: 10, y: 20 }, 2000, 1000, 2), { x: 1990, y: 980 });
  assert.deepEqual(turnPoint({ x: 10, y: 20 }, 2000, 1000, 3), { x: 20, y: 1990 });
});

test('four quarter turns give the rect back, its centre turns with it', () => {
  const start: Rect = { x: 120, y: 40, w: 300, h: 500 };
  let r = start;
  let [w, h] = [2000, 1000];
  for (let i = 0; i < 4; i++) {
    const next = turnRect(r, w, h, 1);
    const c = turnPoint(centre(r), w, h, 1);
    near(centre(next).x, c.x);
    near(centre(next).y, c.y);
    near(next.w, r.h);
    near(next.h, r.w);
    inside(next, h, w);
    r = next;
    [w, h] = [h, w];
  }
  same(r, start);
});

test('sourceRect undoes turnRect', () => {
  const r: Rect = { x: 120, y: 40, w: 300, h: 500 };
  for (const t of TURNS) same(sourceRect(turnRect(r, 2000, 1000, t), 2000, 1000, t), r);
});

test('turning the crop keeps it inside a wide picture and keeps its zoom', () => {
  for (const aspect of ASPECTS) {
    let [w, h] = [2000, 1000];
    let r = scaledRect(centredRect(w, h, aspect), 1 / 2, aspect, w, h);
    r = { ...r, x: w - r.w, y: 0 };
    const zoom = zoomOf(r, w, h);
    for (let i = 0; i < 4; i++) {
      const next = rotatedCrop(r, w, h, aspect);
      [w, h] = [h, w];
      inside(next, w, h);
      if (aspect !== null) near(next.w / next.h, aspect, 1e-6);
      near(zoomOf(next, w, h), Math.min(zoom, maxZoom(w, h, aspect)), 1e-6);
      r = next;
    }
  }
});

test('free shape swaps the box, the fitted box turns into the fitted box', () => {
  const free = rotatedCrop({ x: 100, y: 200, w: 600, h: 300 }, 2000, 1000, null);
  same(free, { x: 500, y: 100, w: 300, h: 600 });
  for (const aspect of ASPECTS) {
    let [w, h] = [2000, 1000];
    let r = centredRect(w, h, aspect);
    for (let i = 0; i < 4; i++) {
      r = rotatedCrop(r, w, h, aspect);
      [w, h] = [h, w];
      same(r, centredRect(w, h, aspect));
      near(zoomOf(r, w, h), 1);
    }
  }
});

test('a very small picture is turned with the frame inside it', () => {
  for (const [width, height, aspect] of [
    [24, 24, 4],
    [16, 16, 4],
    [1, 1, 4],
    [300, 24, 4],
    [5, 300, 1],
    [300, 5, 1],
    [6, 6, 1],
    [6, 6, 16 / 9]
  ]) {
    let [w, h] = [width, height];
    let r = centredRect(w, h, aspect);
    for (let i = 0; i < 4; i++) {
      r = rotatedCrop(r, w, h, aspect);
      [w, h] = [h, w];
      inside(r, w, h);
      near(r.w / r.h, aspect, 1e-6);
    }
    same(r, centredRect(w, h, aspect));
  }
});

test('every other picture is turned to the same frame as ever', () => {
  const table: [number, number, number, number, [number, number, number, number]][] = [
    [2000, 1000, 1, 1, [0, 1000, 1000, 1000]],
    [2000, 1000, 4, 2, [250, 1437.5, 500, 125]],
    [1000, 2000, 4, 1, [0, 250, 2000, 500]],
    [1000, 2000, 16 / 9, 8, [777.777778, 750, 444.444444, 250]],
    [640, 480, 1, 3, [160, 480, 160, 160]],
    [300, 32, 4, 1, [0, 232, 32, 8]],
    [300, 32, 4, 4, [0, 280, 32, 8]],
    [32, 32, 4, 1, [0, 12, 32, 8]],
    [40, 40, 4, 2, [4, 20, 32, 8]],
    [40, 40, 1, 8, [15, 30, 10, 10]],
    [8, 8, 1, 1, [0, 0, 8, 8]],
    [20, 12, 1, 2, [2, 12, 8, 8]],
    [24, 400, 4, 1, [152, 0, 96, 24]]
  ];
  for (const [w, h, aspect, zoom, [x, y, tw, th]] of table) {
    const zoomed = scaledRect(centredRect(w, h, aspect), 1 / zoom, aspect, w, h);
    const next = rotatedCrop(movedRect(zoomed, w, 0, w, h), w, h, aspect);
    near(next.x, x, 1e-6);
    near(next.y, y, 1e-6);
    near(next.w, tw, 1e-6);
    near(next.h, th, 1e-6);
  }
});

test('the centre is kept when there is room', () => {
  const r = scaledRect(centredRect(2000, 1000, 1), 1 / 3, 1, 2000, 1000);
  const moved = { ...r, x: r.x + 50, y: r.y + 10 };
  const next = rotatedCrop(moved, 2000, 1000, 1);
  const c = turnPoint(centre(moved), 2000, 1000, 1);
  near(centre(next).x, c.x, 1e-6);
  near(centre(next).y, c.y, 1e-6);
});

test('the zoom limit still holds after a turn', () => {
  for (const aspect of ASPECTS) {
    let [w, h] = [2000, 1000];
    let r = centredRect(w, h, aspect);
    for (let i = 0; i < 60; i++) r = scaledRect(r, 1 / 1.1, aspect, w, h);
    near(zoomOf(r, w, h), maxZoom(w, h, aspect), 1e-6);
    r = rotatedCrop(r, w, h, aspect);
    [w, h] = [h, w];
    assert.ok(zoomOf(r, w, h) <= maxZoom(w, h, aspect) + 1e-6);
    for (let i = 0; i < 60; i++) r = scaledRect(r, 1 / 1.1, aspect, w, h);
    near(zoomOf(r, w, h), maxZoom(w, h, aspect), 1e-6);
    const pulled = cornerRect(r, 1, 1, -5000, -5000, aspect, w, h);
    assert.ok(zoomOf(pulled, w, h) <= maxZoom(w, h, aspect) + 1e-6);
    inside(pulled, w, h);
  }
});

test('the export draws each source pixel where the turned picture has it', () => {
  const [W, H] = [1600, 900];
  for (const t of TURNS) {
    const turned = turnedSize(W, H, t);
    const rect: Rect = { x: turned.width * 0.1, y: turned.height * 0.2, w: turned.width * 0.5, h: turned.height * 0.3 };
    const [ow, oh] = [400, 300];
    const src = sourceRect(rect, W, H, t);
    const local = turnedSize(ow, oh, t);
    const [a, b, c, d, e, f] = drawTransform(t, ow, oh);
    for (const [fx, fy] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [0.3, 0.7]
    ]) {
      const p = { x: src.x + src.w * fx, y: src.y + src.h * fy };
      const u = ((p.x - src.x) * local.width) / src.w;
      const v = ((p.y - src.y) * local.height) / src.h;
      const drawn = { x: a * u + c * v + e, y: b * u + d * v + f };
      const q = turnPoint(p, W, H, t);
      near(drawn.x, ((q.x - rect.x) * ow) / rect.w, 1e-6);
      near(drawn.y, ((q.y - rect.y) * oh) / rect.h, 1e-6);
    }
  }
});

test('a free cut is sized in the turned picture, and a turned picture never goes up as it is', () => {
  const turned = turnedSize(2000, 1000, 1);
  const whole = centredRect(turned.width, turned.height, null);
  assert.deepEqual(outputSize(FREE_PICTURE, whole, turned.width, turned.height), { width: 1000, height: 2000 });
  const file = new Blob([new Uint8Array(10)], { type: 'image/png' });
  assert.equal(keepsFile(FREE_PICTURE, file, centredRect(2000, 1000, null), 2000, 1000, 0), true);
  for (const t of [1, 2, 3] as Turns[]) {
    const size = turnedSize(2000, 1000, t);
    assert.equal(keepsFile(FREE_PICTURE, file, centredRect(size.width, size.height, null), size.width, size.height, t), false);
  }
});

class FakeCanvas {
  width = 0;
  height = 0;
  getContext() {
    return { setTransform: () => undefined, drawImage: (source: { width: number; height: number }, ...at: number[]) => drawn.push({ source: [source.width, source.height], at }) };
  }
}
const drawn: { source: [number, number]; at: number[] }[] = [];
const drawnFrom = (rect: Rect, width: number, height: number, out: number, t: Turns = 0) => {
  const { document: page, HTMLCanvasElement: canvas } = globalThis;
  Object.assign(globalThis, { document: { createElement: () => new FakeCanvas() }, HTMLCanvasElement: FakeCanvas });
  drawn.length = 0;
  try {
    drawPicture({ width, height } as ImageBitmap, rect, out, out, t);
  } finally {
    Object.assign(globalThis, { document: page, HTMLCanvasElement: canvas });
  }
  return drawn.map(({ source, at }) => ({ source: { width: source[0], height: source[1] }, at }));
};
const fits = (at: number, length: number, most: number) => at >= 0 && length > 0 && at + length <= most && Math.fround(Math.fround(at) + Math.fround(length)) <= most;
const wholly = ([x, y, w, h]: number[], width: number, height: number) => fits(x, w, width) && fits(y, h, height);
const held = (rect: Rect, width: number, height: number, t: Turns = 0) => {
  const from = [rect.x, rect.y, rect.w, rect.h];
  const steps = drawnFrom(rect, width, height, 1600, t);
  for (const { source, at } of steps) assert.ok(wholly(at, source.width, source.height), `${at.slice(0, 4)} is not inside ${source.width} x ${source.height}`);
  const [first] = steps;
  if (wholly(from, width, height)) assert.deepEqual(first.at.slice(0, 4), from);
  else first.at.slice(0, 4).forEach((n, i) => near(n, from[i], Math.max(width, height) * 2 ** -22));
};

test('the frame of a block is drawn from inside the picture', () => {
  const photos = [
    [4032, 3024],
    [3024, 4032],
    [4000, 3000],
    [1920, 1080],
    [1179, 2556],
    [6000, 4000],
    [1023, 767],
    [333, 1000],
    [97, 61],
    [1, 20000]
  ];
  for (const [width, height] of photos)
    for (let bw = 1; bw <= 16; bw++)
      for (let bh = 1; bh <= 14; bh++) {
        const cells = (unitPx(16) * bw - gapFor(16)) / (unitPx(16) * bh - gapFor(16));
        const aspect = cells >= 1 ? 1600 / Math.round(1600 / cells) : Math.round(1600 * cells) / 1600;
        let [w, h] = [width, height];
        let r = centredRect(w, h, aspect);
        for (const t of TURNS) {
          held(sourceRect(r, width, height, t), width, height, t);
          held(sourceRect(movedRect(scaledRect(r, 1 / 1.7, aspect, w, h), w, h, w, h), width, height, t), width, height, t);
          r = rotatedCrop(r, w, h, aspect);
          [w, h] = [h, w];
        }
      }
});

test('a frame that ends at the edge is drawn from inside a picture of any size', () => {
  for (const most of [1, 2, 3, 7, 97, 1023, 3024, 4032, 4097, 20000])
    for (let i = 0; i <= 500; i++) {
      const at = (most * i) / 501;
      held({ x: at, y: 0, w: most - at, h: 1 }, most, 1);
      held({ x: 0, y: at, w: 1, h: most - at }, 1, most);
    }
});
