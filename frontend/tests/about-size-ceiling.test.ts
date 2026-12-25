import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src/shared-components/about', file), 'utf8');

test('size marks that grow letters stop at one ceiling, which three of the largest just reach', () => {
  const rules = [...src('HtmlView.tsx').matchAll(/\[data-size="(\w+)"\]\]:text-\[length:([^\]]+)\]/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(rules, [
    ['xs', '0.75em'],
    ['sm', '0.875em'],
    ['lg', 'min(1.25em,8rem)'],
    ['xl', 'min(1.5em,8rem)'],
    ['2xl', 'min(2em,8rem)']
  ]);
  assert.ok(src('HtmlView.tsx').includes('[&:not([contenteditable])_[data-size]_[data-size]_[data-size]_[data-size]]:contents'));
});
