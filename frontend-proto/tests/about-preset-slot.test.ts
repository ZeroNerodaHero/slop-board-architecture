import assert from 'node:assert/strict';
import { test } from 'node:test';

import { slotLabel } from '../src/shared-components/about/preset-slot.ts';

test('a filled slot says replace, an empty one says save to', () => {
  assert.equal(slotLabel(0, true), 'replace preset 1');
  assert.equal(slotLabel(2, true), 'replace preset 3');
  assert.equal(slotLabel(0, false), 'save to preset 1');
  assert.equal(slotLabel(1, false), 'save to preset 2');
});
