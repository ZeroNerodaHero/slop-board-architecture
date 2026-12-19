import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const src = readFileSync(join(import.meta.dirname, '../src/infra/keyboard.ts'), 'utf8');

test('the keyboard only counts as up while a typed field has focus', () => {
  assert.match(src, /const typing = !!focused && typedIn\(document\.activeElement\);/);
  assert.match(src, /const up = typing && full - height > KEYBOARD_GAP;/);
  assert.match(src, /const rest = !typing;/);
});
