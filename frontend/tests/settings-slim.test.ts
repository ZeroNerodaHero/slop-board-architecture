import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const src = new URL('../src/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, src), 'utf8');

test('only settings and group manage are slim', () => {
  const slim = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.tsx') && /<\w+[^>]*\bdata-slim\b/.test(read(path)))
    .sort();
  assert.deepEqual(slim, ['app/explore/ManageSections.tsx', 'shared-components/user-modal/TabBody.tsx']);
});

test('slim stays on phones and out of dialogs opened from a tab', () => {
  const config = readFileSync(new URL('../tailwind.config.ts', import.meta.url), 'utf8');
  assert.ok(config.includes("addVariant('slim', '@media (max-width: 767.98px) { [data-slim] &:where(:not([data-slim] dialog *)) }')"));
});
