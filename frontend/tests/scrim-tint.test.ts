import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

for (const [path, dim] of [
  ['shared-components/SwipeDrawer.tsx', 'fraction \\* \\(strip \\? 0 : DIM\\)'],
  ['shared-components/FriendChat.tsx', 'shown \\* SHEET_DIM'],
  ['app/explore/PinSheet.tsx', 'dim']
] as const) {
  test(`${path} dims with a see-through black so safari does not tint its bars black`, () => {
    const src = read(path);
    assert.match(src, /'absolute inset-0 touch-none', drag === null && cn\('transition-colors',/);
    assert.match(src, new RegExp(`style=\\{\\{ backgroundColor: \`rgb\\(0 0 0 / \\$\\{${dim}\\}\\)\` \\}\\}`));
    assert.ok(!src.includes("'absolute inset-0 touch-none bg-black'"));
  });
}
