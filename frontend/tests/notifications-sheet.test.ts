import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const src = readFileSync(new URL('../src/shared-components/Notifications.tsx', import.meta.url), 'utf8');

test('the phone notifications sheet is square at the bottom', () => {
  assert.match(src, /mobile && 'inset-x-0 bottom-0 top-auto w-full max-w-none max-h-\[85dvh\] rounded-b-none /);
});

test('opening the notifications focuses the panel, not the gear', () => {
  assert.match(src, /dialog\.show\(\);\n\s*dialog\.focus\(\{ preventScroll: true \}\);/);
  assert.match(src, /aria-labelledby="notifications-title"\n\s*tabIndex=\{-1\}/);
  assert.match(src, /text-textPrimary outline-none open:flex/);
});
