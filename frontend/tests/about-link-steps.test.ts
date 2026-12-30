import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LinkSteps } from '../src/shared-components/about/link-steps.ts';

const [old, raw, clean] = ['https://fern.example/', 'https://shop.example)', 'https://shop.example/'];

const left = () => {
  const steps = new LinkSteps(old);
  steps.typed(raw);
  steps.wrote(clean);
  return steps;
};

test("a link field that was never written by the page leaves the browser's undo alone", () => {
  const steps = new LinkSteps(old);
  steps.typed(clean);
  steps.rests(clean);
  assert.deepEqual([steps.stepped('undo', old), steps.stepped('redo', clean), steps.stepped('undo', clean)], [null, null, null]);
});

test('an old undo of a written link field gives the link before, an old redo the clean one', () => {
  const steps = left();
  assert.equal(steps.stepped('undo', clean), old);
  assert.equal(steps.stepped('undo', old), old);
  assert.equal(steps.stepped('redo', `${clean}${raw}`), clean);
  assert.equal(steps.stepped('redo', `${clean}${raw}`), clean);
  assert.equal(steps.stepped('undo', 'https://sh'), old);
});

test('letters typed behind the clean link are undone by the browser first', () => {
  const steps = left();
  steps.typed(`${clean}a`);
  assert.equal(steps.stepped('undo', clean), null);
  assert.equal(steps.stepped('redo', `${clean}a`), null);
  assert.equal(steps.stepped('undo', clean), null);
  assert.equal(steps.stepped('undo', clean), old);
});

test('every link a field was left with is one step, and typing drops the ones ahead', () => {
  const steps = left();
  const [moss, elk] = ['https://moss.example/', 'https://elk.example/'];
  steps.typed('moss.example)');
  steps.wrote(moss);
  assert.deepEqual([steps.stepped('undo', moss), steps.stepped('undo', clean), steps.stepped('redo', 'x')], [clean, old, clean]);
  steps.typed('elk.example');
  steps.wrote(elk);
  assert.deepEqual([steps.stepped('redo', 'x'), steps.stepped('undo', elk), steps.stepped('undo', clean)], [elk, clean, old]);
});
