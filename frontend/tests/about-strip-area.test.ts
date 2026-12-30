import assert from 'node:assert/strict';
import test from 'node:test';

import { stripArea } from '../src/shared-components/about/strip-area.ts';

const words = { left: 280, right: 374, top: 56, bottom: 67 };

test('the area of the strip starts above its words and is 44 pixels tall', () => {
  assert.deepEqual(stripArea(words, 16), { left: 268, right: 386, top: 48, bottom: 92 });
});

test('the area grows with large text and never shrinks below 44 pixels', () => {
  const large = stripArea(words, 20);
  const small = stripArea(words, 14);
  assert.deepEqual([large.bottom - large.top, small.bottom - small.top], [55, 44]);
});
