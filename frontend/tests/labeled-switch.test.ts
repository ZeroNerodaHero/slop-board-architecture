import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/shared-components/LabeledSwitch.tsx', import.meta.url), 'utf8');

test('labeled switch hugs its label next to the knob', () => {
  assert.doesNotMatch(src, /w-\[104px\]|max-md:w-28|justify-center[^']*leading-none|right-3|-translate-y-1\/2/);
  assert.match(src, /inline-flex h-\[34px\] shrink-0 items-center/);
  assert.match(src, /pl-\[37px\] pr-3 max-md:pl-\[43px\]/);
  assert.match(src, /pl-3 pr-\[37px\] max-md:pr-\[43px\]/);
  assert.match(src, /flex h-\[26px\] w-\[26px\] items-center justify-center/);
});

test('labeled switch keeps one width across both labels', () => {
  assert.match(src, /invisible col-start-1 row-start-1">\{on\.text\}/);
  assert.match(src, /invisible col-start-1 row-start-1">\{off\.text\}/);
});
