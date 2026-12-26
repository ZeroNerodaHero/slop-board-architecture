import assert from 'node:assert/strict';
import { test } from 'node:test';

import { flipFrom } from '../src/shared-components/useFlip.ts';

test('a moved box starts where it was, also in the middle of a move', () => {
  const rest = { x: 0, y: 0, sx: 1, sy: 1 };
  const box = { x: 3, y: 3, w: 26, h: 26 };
  assert.equal(flipFrom(box, box, rest), null);
  assert.equal(flipFrom(box, { ...box, x: 43 }, rest), 'translate(-40px, 0px) scale(1, 1)');
  assert.equal(flipFrom({ ...box, x: 43 }, box, { ...rest, x: -10 }), 'translate(30px, 0px) scale(1, 1)');
  assert.equal(flipFrom({ ...box, w: 20 }, { ...box, w: 40 }, rest, 'x'), 'translate(0px, 0px) scale(0.5, 1)');
  assert.equal(flipFrom({ ...box, w: 40 }, { ...box, w: 80 }, { ...rest, sx: 0.75 }, 'x'), 'translate(0px, 0px) scale(0.375, 1)');
  assert.equal(flipFrom({ ...box, h: 0 }, { ...box, h: 0 }, rest, 'y'), null);
});
