import assert from 'node:assert/strict';
import { test } from 'node:test';

import { RENAME_DAYS, renameChip, renameTip, renameWait } from '../src/infra/group-rename.ts';

const HOUR = 3_600;
const DAY = 86_400;
const NOW = 1_800_000_000_000;

test('a group never renamed can rename now', () => {
  assert.equal(renameWait(null, NOW), 0);
  assert.equal(renameWait(undefined, NOW), 0);
});

test('a fresh rename locks for 180 days', () => {
  const wait = renameWait(NOW / 1000, NOW);
  assert.equal(wait, RENAME_DAYS * DAY);
  assert.equal(renameChip(wait), '180d');
  assert.equal(renameTip(wait), 'group name locked for 180 days');
});

test('the wait counts down in whole days, rounded up', () => {
  assert.equal(renameChip(renameWait(NOW / 1000 - 38 * DAY, NOW)), '142d');
  assert.equal(renameChip(renameWait(NOW / 1000 - 38 * DAY - 1, NOW)), '142d');
  assert.equal(renameChip(renameWait(NOW / 1000 - 178 * DAY - 1, NOW)), '2d');
});

test('one day left reads as a single day', () => {
  const wait = renameWait(NOW / 1000 - 179 * DAY, NOW);
  assert.equal(renameChip(wait), '1d');
  assert.equal(renameTip(wait), 'group name locked for 1 day');
  assert.equal(renameChip(renameWait(NOW / 1000 - 179 * DAY - 60, NOW)), '1d');
  assert.equal(renameChip(renameWait(NOW / 1000 - 179 * DAY - HOUR, NOW)), '23h');
});

test('under a day it counts hours, rounded up', () => {
  const wait = renameWait(NOW / 1000 - 180 * DAY + 5 * HOUR - 10, NOW);
  assert.equal(renameChip(wait), '5h');
  assert.equal(renameTip(wait), 'group name locked for 5 hours');
  assert.equal(renameChip(renameWait(NOW / 1000 - 180 * DAY + 1, NOW)), '1h');
  assert.equal(renameTip(renameWait(NOW / 1000 - 180 * DAY + 1, NOW)), 'group name locked for 1 hour');
});

test('the tip can name what is locked', () => {
  assert.equal(renameTip(3 * DAY, 'name'), 'name locked for 3 days');
});

test('after 180 days it unlocks', () => {
  assert.equal(renameWait(NOW / 1000 - 180 * DAY, NOW), 0);
  assert.equal(renameWait(NOW / 1000 - 400 * DAY, NOW), 0);
});

test('the locked words stay short and lowercase', () => {
  const words = renameTip(142 * DAY);
  assert.equal(words, words.toLowerCase());
  assert.ok(words.split(' ').length <= 8);
});
