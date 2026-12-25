import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { mediaKey, mediaOf } from '../src/infra/media-gallery.ts';
import { mediaCount, moveKeyed, ROW_RATIO_MAX, ROW_RATIO_MIN, rowTiles, thumbWidth, usesRow } from '../src/infra/media-row.ts';

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const v = (id: string, width?: number, height?: number) => ({ id, poster: `${id}-poster`, width, height });
const keyed = (...keys: string[]) => keys.map((key) => ({ key }));
const keysOf = (list: { key: string }[]) => list.map((item) => item.key);

test('a picture moves to the place it was dropped', () => {
  const list = keyed('a', 'b', 'c', 'd');
  assert.deepEqual(keysOf(moveKeyed(list, 'a', 2)), ['b', 'c', 'a', 'd']);
  assert.deepEqual(keysOf(moveKeyed(list, 'd', 0)), ['d', 'a', 'b', 'c']);
  assert.deepEqual(keysOf(moveKeyed(list, 'b', 1)), ['a', 'b', 'c', 'd']);
});

test('a move past either end stops at the end, an unknown key moves nothing', () => {
  const list = keyed('a', 'b', 'c');
  assert.deepEqual(keysOf(moveKeyed(list, 'a', 9)), ['b', 'c', 'a']);
  assert.deepEqual(keysOf(moveKeyed(list, 'c', -4)), ['c', 'a', 'b']);
  assert.deepEqual(keysOf(moveKeyed(list, 'x', 0)), ['a', 'b', 'c']);
  assert.notEqual(moveKeyed(list, 'x', 0), list);
});

test('a move keeps each item as it was', () => {
  const list = [
    { key: 'a', status: 'ready' },
    { key: 'b', status: 'uploading' }
  ];
  const moved = moveKeyed(list, 'b', 0);
  assert.equal(moved[0], list[1]);
  assert.equal(moved[1], list[0]);
});

test('one attachment keeps its own look, two or more make a row', () => {
  assert.equal(usesRow(['p1'], null), false);
  assert.equal(usesRow([], v('v1')), false);
  assert.equal(usesRow(['p1', 'p1'], null), false);
  assert.equal(usesRow(['p1'], v('v1')), true);
  assert.equal(usesRow(['p1', 'p2'], undefined), true);
  assert.equal(mediaCount(null, null), 0);
  assert.equal(mediaCount(['p1', 'p2'], v('v1')), 3);
});

test('the row keeps the sent picture order and puts the video last', () => {
  const tiles = rowTiles(['p3', 'p1', 'p2'], v('v1', 1920, 1080), { p1: [400, 200] });
  assert.deepEqual(
    tiles.map((t) => (t.kind === 'picture' ? t.id : t.video.id)),
    ['p3', 'p1', 'p2', 'v1']
  );
  assert.deepEqual(tiles[1]?.size, [400, 200]);
  assert.equal(tiles[0]?.size, null);
  assert.deepEqual(tiles[3]?.size, [1920, 1080]);
  assert.equal(rowTiles(['p1'], v('v2'))[1]?.size, null);
});

test('the row and the viewer walk the same order', () => {
  const line = { from: 'ann', at: 1, images: ['p2', 'p1', 'p2'], video: v('v1') };
  const row = rowTiles(line.images, line.video).map((t) => (t.kind === 'picture' ? `p:${t.id}` : `v:${t.video.id}`));
  assert.deepEqual(row, mediaOf(line).map(mediaKey));
});

test('thumbnails share one height and keep a bounded shape', () => {
  assert.equal(thumbWidth([400, 200], 96), 192);
  assert.equal(thumbWidth([300, 400], 96), 72);
  assert.equal(thumbWidth(null, 96), 96);
  assert.equal(thumbWidth([4000, 100], 96), 96 * ROW_RATIO_MAX);
  assert.equal(thumbWidth([100, 4000], 96), 96 * ROW_RATIO_MIN);
  assert.equal(thumbWidth([0, 10], 64), 64);
});

test('group chat draws several attachments as one row and reorders them by handle', () => {
  const panel = source('shared-components/ChatPanel.tsx');
  assert.match(panel, /<ChatMedia ids=\{line\.images\} sizes=\{line\.sizes\} video=\{line\.video\} \/>/);
  assert.match(panel, /onMovePicture: \(key, to\) => room\.attach\.movePicture\(key, to\)/);
  const views = source('shared-components/AttachViews.tsx');
  assert.match(views, /axis: 'wrap'/);
  assert.match(views, /<DragHandle /);
});
