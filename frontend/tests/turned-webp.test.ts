import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { fitPicture, openPicture } from '../src/infra/picture.ts';

type Matrix = [number, number, number, number, number, number];
type Drawn = { width: number; height: number; matrix: Matrix };

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const le = (n: number, size: number) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 0xff);
const be = (n: number, size: number) => le(n, size).reverse();
const chunk = (kind: string, body: number[]) => [...text(kind), ...le(body.length, 4), ...body, ...(body.length % 2 ? [0] : [])];
const noteOf = (turn: number, big = false) => {
  const n = big ? be : le;
  return [...text(big ? 'MM\0*' : 'II*\0'), ...n(8, 4), ...n(1, 2), ...n(0x112, 2), ...n(3, 2), ...n(1, 4), ...n(turn, 2), 0, 0, 0, 0, 0, 0];
};
const webp = (note: number[] | null, { width = 80, height = 40, flags = 0x08 } = {}) => {
  const parts = [...chunk('VP8X', [flags, 0, 0, 0, ...le(width - 1, 3), ...le(height - 1, 3)]), ...chunk('VP8 ', [1, 2, 3]), ...(note ? chunk('EXIF', note) : [])];
  return new File([new Uint8Array([...text('RIFF'), ...le(parts.length + 4, 4), ...text('WEBP'), ...parts])], 'a.webp', { type: 'image/webp' });
};

class FakeCanvas {
  width = 0;
  height = 0;
  getContext() {
    return {
      setTransform: (...matrix: Matrix) => drawn.push({ width: this.width, height: this.height, matrix }),
      drawImage() {}
    };
  }
  toDataURL() {
    return 'data:image/webp';
  }
  toBlob(done: (blob: Blob) => void, type: string) {
    done(new Blob(['drawn'], { type }));
  }
}

const saved = { bitmap: globalThis.createImageBitmap, document: globalThis.document, canvas: globalThis.HTMLCanvasElement };
let drawn: Drawn[] = [];
let browserTurns = false;
let decoded: Blob[] = [];

const noted = async (file: Blob) => new TextDecoder('latin1').decode(await file.arrayBuffer()).includes('EXIF');

beforeEach(() => {
  drawn = [];
  decoded = [];
  browserTurns = false;
  globalThis.createImageBitmap = (async (source: Blob | { width: number; height: number }) => {
    if (!(source instanceof Blob)) return { width: source.width, height: source.height, close() {} };
    decoded.push(source);
    const turned = browserTurns && (await noted(source));
    return { width: turned ? 40 : 80, height: turned ? 80 : 40, close() {} };
  }) as unknown as typeof createImageBitmap;
  globalThis.document = { createElement: () => new FakeCanvas() } as unknown as Document;
  globalThis.HTMLCanvasElement = FakeCanvas as unknown as typeof HTMLCanvasElement;
});

afterEach(() => {
  globalThis.createImageBitmap = saved.bitmap;
  globalThis.document = saved.document;
  globalThis.HTMLCanvasElement = saved.canvas;
});

const lands = ({ matrix: [a, b, c, d, e, f] }: Drawn, x: number, y: number) => [a * x + c * y + e, b * x + d * y + f];

const CORNERS: Record<number, { size: [number, number]; topLeft: [number, number]; topRight: [number, number] }> = {
  2: { size: [80, 40], topLeft: [80, 0], topRight: [0, 0] },
  3: { size: [80, 40], topLeft: [80, 40], topRight: [0, 40] },
  4: { size: [80, 40], topLeft: [0, 40], topRight: [80, 40] },
  5: { size: [40, 80], topLeft: [0, 0], topRight: [0, 80] },
  6: { size: [40, 80], topLeft: [40, 0], topRight: [40, 80] },
  7: { size: [40, 80], topLeft: [40, 80], topRight: [40, 0] },
  8: { size: [40, 80], topLeft: [0, 80], topRight: [0, 0] }
};

for (const [turn, { size, topLeft, topRight }] of Object.entries(CORNERS)) {
  for (const [name, note] of [
    ['plain', noteOf(Number(turn))],
    ['big endian', noteOf(Number(turn), true)],
    ['with an extra start', [...text('Exif\0\0'), ...noteOf(Number(turn))]]
  ] as const) {
    test(`a webp with note ${turn} (${name}) opens upright`, async () => {
      const picture = await openPicture(webp(note));
      assert.deepEqual([picture.width, picture.height], size);
      assert.equal(drawn.length, 1);
      assert.deepEqual(lands(drawn[0]!, 0, 0), topLeft);
      assert.deepEqual(lands(drawn[0]!, 80, 0), topRight);
    });
  }
}

test('a browser that turns it itself is not turned twice', async () => {
  browserTurns = true;
  const side = await openPicture(webp(noteOf(6)));
  assert.deepEqual([side.width, side.height], [40, 80]);
  assert.equal(drawn.length, 0);
  const flipped = await openPicture(webp(noteOf(3)));
  assert.deepEqual([flipped.width, flipped.height], [80, 40]);
  assert.equal(drawn.length, 1);
  assert.equal(await noted(decoded.at(-1)!), false);
});

test('a webp without a turn opens as before', async () => {
  for (const file of [webp(null, { flags: 0 }), webp(noteOf(1)), webp(noteOf(9)), webp(text('II*')), webp(noteOf(6), { flags: 0x0a })]) {
    const picture = await openPicture(file);
    assert.deepEqual([picture.width, picture.height], [80, 40]);
    assert.equal(decoded.at(-1), file);
  }
  assert.equal(drawn.length, 0);
});

test('an about picture with a turn is drawn again, one without is sent as it is', async () => {
  const flat = webp(noteOf(1));
  assert.equal(await fitPicture(flat, 1024 * 1024), flat);
  const turned = webp(noteOf(6));
  const sent = await fitPicture(turned, 1024 * 1024);
  assert.notEqual(sent, turned);
  assert.equal(await sent.text(), 'drawn');
});
