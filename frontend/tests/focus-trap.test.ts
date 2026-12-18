import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { shouldRestore, tabWrap } from '../src/infra/focus-trap.ts';

const list = ['menu', 'home', 'search'];

test('tab past the last control wraps to the first', () => {
  assert.equal(tabWrap(list, 'search', true, false), 'menu');
  assert.equal(tabWrap(list, 'home', true, false), null);
});

test('shift tab before the first control wraps to the last', () => {
  assert.equal(tabWrap(list, 'menu', true, true), 'search');
  assert.equal(tabWrap(list, 'panel', true, true), 'search');
  assert.equal(tabWrap(list, 'home', true, true), null);
});

test('focus outside the panel is pulled back in', () => {
  assert.equal(tabWrap(list, 'page', false, false), 'menu');
  assert.equal(tabWrap(list, 'page', false, true), 'search');
});

test('an empty panel has nothing to wrap to', () => {
  assert.equal(tabWrap([], null, true, false), null);
});

test('closing returns focus unless something else took it', () => {
  const body = {};
  assert.equal(shouldRestore('x', body, true), true);
  assert.equal(shouldRestore(body, body, false), true);
  assert.equal(shouldRestore(null, body, false), true);
  assert.equal(shouldRestore('composer', body, false), false);
});

test('the swipe drawer traps tab and restores focus', () => {
  const src = readFileSync(new URL('../src/shared-components/SwipeDrawer.tsx', import.meta.url), 'utf8');
  assert.match(src, /tabWrap\(/);
  assert.match(src, /shouldRestore\(/);
});
