import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { PHONE_TAB } from '../src/utils/tabs.ts';

const read = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');
const room = read('app/explore/ServerRoom.tsx');
const settings = read('shared-components/UserModal.tsx');

test('the group manage tabs never scroll sideways on a phone', () => {
  const rail = room.match(/<div className="[^"]*">\s*<div\s+id="manage-tabs"[\s\S]*?id="room-delete-ask"/)?.[0] ?? '';
  assert.notEqual(rail, '');
  assert.doesNotMatch(rail, /overflow-x-(auto|scroll)/);
  assert.match(rail, /grid-cols-\[repeat\(var\(--phone-columns\),auto\)\]/);
});

test('settings and group manage share one phone tab, at least 44px each way', () => {
  assert.match(PHONE_TAB, /max-sm:min-h-12 max-sm:min-w-11 /);
  assert.match(room, /const RAIL_TAB = cn\([^;]*PHONE_TAB,/);
  assert.match(settings, /const SIDE_TAB = cn\([^;]*PHONE_TAB,/);
});
