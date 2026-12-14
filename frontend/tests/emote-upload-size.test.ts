import assert from 'node:assert/strict';
import { test } from 'node:test';

import { EMOTE_SIDE, emoteNativeSize } from '../src/infra/emote-text.ts';
import { EMOTE_PICTURE, outputSize, pictureFor } from '../src/infra/picture.ts';

interface FakeCanvas {
  width: number;
  height: number;
  getContext: () => object;
  toBlob: (done: (blob: Blob | null) => void, type?: string) => void;
}

function NoCanvas() {}

function fakeCanvases(): { encoded: { width: number; height: number; type?: string }[]; restore: () => void } {
  const encoded: { width: number; height: number; type?: string }[] = [];
  const g = globalThis as Record<string, unknown>;
  const before = { document: g.document, HTMLCanvasElement: g.HTMLCanvasElement };
  g.HTMLCanvasElement = NoCanvas;
  g.document = {
    createElement: (): FakeCanvas => {
      const canvas: FakeCanvas = {
        width: 0,
        height: 0,
        getContext: () => ({ setTransform() {}, drawImage() {}, imageSmoothingEnabled: false, imageSmoothingQuality: 'low' }),
        toBlob: (done, type) => {
          encoded.push({ width: canvas.width, height: canvas.height, type });
          done(new Blob([new Uint8Array(64)], { type }));
        }
      };
      return canvas;
    }
  };
  return {
    encoded,
    restore: () => {
      g.document = before.document;
      g.HTMLCanvasElement = before.HTMLCanvasElement;
    }
  };
}

test('a new emote is cut at 256x256', () => {
  assert.equal(EMOTE_SIDE, 256);
  assert.deepEqual(EMOTE_PICTURE.size, { width: 256, height: 256 });
  assert.deepEqual(EMOTE_PICTURE.stored, { width: 256, height: 256, type: 'image/webp' });
  assert.deepEqual(outputSize(EMOTE_PICTURE, { x: 10, y: 20, w: 900, h: 900 }, 1200, 1000), { width: 256, height: 256 });
});

test('the upload pipeline draws the emote at 256x256', async () => {
  const fake = fakeCanvases();
  try {
    const picture = { width: 1200, height: 800, close() {} } as unknown as ImageBitmap;
    const blob = await pictureFor(EMOTE_PICTURE, new Blob(), picture, { x: 100, y: 0, w: 800, h: 800 });
    assert.equal(blob.type, 'image/png');
    assert.ok(blob.size <= EMOTE_PICTURE.max);
    assert.deepEqual(fake.encoded.at(-1), { width: 256, height: 256, type: 'image/png' });
  } finally {
    fake.restore();
  }
});

test('an emote under 256px is drawn at its own size, a 256 one fills', () => {
  assert.deepEqual(emoteNativeSize(128, 128), { width: 128, height: 128 });
  assert.deepEqual(emoteNativeSize(200, 100), { width: 200, height: 100 });
  assert.equal(emoteNativeSize(256, 256), null);
  assert.equal(emoteNativeSize(512, 128), null);
  assert.equal(emoteNativeSize(0, 0), null);
});
