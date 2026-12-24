import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const modal = readFileSync(join(import.meta.dirname, '../src/shared-components/UserModal.tsx'), 'utf8');

test('settings close sits on the 20px phone gutter, centred on the tab row', () => {
  assert.match(modal, /<div className="absolute right-3 top-3 z-10 max-sm:right-5 max-sm:top-2">/);
  assert.match(modal, /px-5 py-4 \[scrollbar-gutter:stable\]/);
  assert.match(modal, /grid-cols-\[repeat\(4,auto\)\] gap-1 p-2 max-sm:mr-\[68px\] /);
});

test('settings tabs are at least 44px tall on phones', () => {
  assert.match(modal, /const SIDE_TAB = cn\(\n\s+'flex shrink-0 [^']*max-sm:min-h-12'/);
});

test('settings tabs never scroll sideways, and each keeps its name on phones', () => {
  const strip = modal.match(/id="user-tabs"[\s\S]*?<\/button>/)?.[0] ?? '';
  assert.doesNotMatch(strip, /overflow-x/);
  assert.match(strip, /<Icon aria-hidden size=\{18\} \/>\s*\{label\}/);
});
