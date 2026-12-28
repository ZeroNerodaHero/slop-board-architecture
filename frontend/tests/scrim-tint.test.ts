import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

for (const [path, dim] of [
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

test('shared-components/SwipeDrawer.tsx shades with a see-through black too, also where the shade fades by opacity, which safari does not look at', () => {
  const src = read('shared-components/SwipeDrawer.tsx');
  assert.match(src, /'absolute inset-0 touch-none', strip && 'bg-black\/35', drag === null && cn\(/);
  assert.match(src, /: \{ backgroundColor: `rgb\(0 0 0 \/ \$\{fraction \* DIM\}\)` \}\}/);
  assert.doesNotMatch(src, /bg-black(?!\/35)/);
});
