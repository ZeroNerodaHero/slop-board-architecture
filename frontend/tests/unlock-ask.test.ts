import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { askOnOpen } from '../src/infra/shield/unlock-logic.ts';

test('a shielded chat asks to unlock once per open, never in a loop', () => {
  const base = { unlockOn: true, state: 'locked', chat: 'dm:ann', asked: null };
  assert.equal(askOnOpen(base), true);
  assert.equal(askOnOpen({ ...base, asked: 'dm:ann' }), false);
  assert.equal(askOnOpen({ ...base, asked: 'group:fish' }), true);
  assert.equal(askOnOpen({ ...base, chat: null }), false);
  assert.equal(askOnOpen({ ...base, state: 'ready' }), false);
  assert.equal(askOnOpen({ ...base, unlockOn: false }), false);
});

test('a locked shield on page load does not open the unlock sheet', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../src/infra/atoms/shield-state.ts'), 'utf8');
  const watcher = src.slice(src.indexOf('store.sub(shieldStateAtom'), src.indexOf('let askedFor'));
  assert.ok(watcher.length > 0);
  assert.doesNotMatch(watcher, /openUnlockSheet/);
  assert.match(watcher, /closeUnlockSheet/);
});

test('a refused sealed send opens the unlock sheet', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../src/infra/shield/dm-crypto.ts'), 'utf8');
  const refused = src.slice(src.indexOf('function refused'), src.indexOf('return error;'));
  assert.match(refused, /setDmPrompt\(name, 'unlock'\);\s*openUnlockSheet\(\);/);
});
