import './alias.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { SIZES } = await import('../src/shared-components/about/drawing-cost.ts');
const { sizesBetween } = await import('../src/shared-components/about/typed-size.ts');

const pixels = (from: number, sizes: readonly string[]) => sizes.reduce((px, size) => ((SIZES[size] ?? 1) > 1 ? Math.min(px * (SIZES[size] ?? 1), 128) : px * (SIZES[size] ?? 1)), from);

test('the pixels the browser wrote are named as sizes that draw the same', () => {
  const names = Object.keys(SIZES);
  const chains = names.flatMap((a) => [[a], ...names.flatMap((b) => [[a, b], ...names.map((c) => [a, b, c])])]);
  assert.equal(chains.length, 155);
  for (const base of [14, 16, 17.5])
    for (const chain of chains) {
      const px = pixels(base, chain);
      const found = sizesBetween(base, px, 128);
      assert.ok(found && found.length <= chain.length, `${base} ${chain}`);
      assert.ok(Math.abs(pixels(base, found) - px) < px * 0.004, `${base} ${chain} is ${found}`);
    }
});

test('one size is one mark, the larger of two comes first', () => {
  assert.deepEqual(sizesBetween(14, 17.5, 128), ['lg']);
  assert.deepEqual(sizesBetween(14, 24.5, 128), ['2xl', 'sm']);
  assert.deepEqual(sizesBetween(14, 21.875, 128), ['lg', 'lg']);
  assert.deepEqual(sizesBetween(64, 128, 128), ['2xl']);
});

test('the same pixels or pixels of no size name nothing', () => {
  assert.deepEqual(sizesBetween(14, 14, 128), []);
  assert.equal(sizesBetween(14, 15, 128), null);
  assert.equal(sizesBetween(14, 300, 128), null);
});
