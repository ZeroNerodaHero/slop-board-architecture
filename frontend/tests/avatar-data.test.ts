import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { AVATAR_SIZE, REGION_MAP } from '../src/shared-components/avatar-data.ts';

test('the region map unpacks to the same 256x256 face it always was', () => {
  assert.equal(REGION_MAP.length, AVATAR_SIZE * AVATAR_SIZE);
  assert.match(REGION_MAP, /^[0-6]+$/);
  assert.equal(createHash('sha256').update(REGION_MAP).digest('hex'), 'd49d89a4d1766dd4a8b37375f0f3e5a9ee1f1378a982f5c290e3874a3b6613c7');
});

test('the region map ships packed, not as a 64 kB string', () => {
  const source = readFileSync(new URL('../src/shared-components/avatar-data.ts', import.meta.url), 'utf8');
  assert.ok(source.length < 20_000, `avatar-data.ts is ${source.length} bytes`);
  assert.doesNotMatch(source, /[0-6]{200}/);
});
