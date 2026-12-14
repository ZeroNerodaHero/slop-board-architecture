import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const view = readFileSync(join(import.meta.dirname, '../src/shared-components/about/BlockView.tsx'), 'utf8');

test('link buttons shrink to a short cell before the row grows, down to a floor', () => {
  const cls = /const LINK_BUTTON = '([^']+)';/.exec(view)?.[1] ?? '';
  const set = new Set(cls.split(/\s+/));
  for (const c of ['w-full', 'py-0', 'text-xs', 'flex-[1_1_0px]', 'min-h-[26px]', 'max-h-[34px]']) assert.ok(set.has(c), c);
  assert.ok(![...set].some((c) => /^py-[1-9]/.test(c)));
  const line = 16;
  const border = 2;
  const floor = 4;
  assert.equal(Number(/min-h-\[(\d+)px\]/.exec(cls)?.[1]), line + border + 2 * floor);
  assert.equal(Number(/max-h-\[(\d+)px\]/.exec(cls)?.[1]), line + border + 2 * 8);
});

test('the link list fills the block so buttons can share its height', () => {
  const body = /function Buttons\([\s\S]*?\n}\n/.exec(view)?.[0] ?? '';
  assert.match(body, /<div className="flex min-h-0 flex-1 flex-col gap-2">/);
  assert.match(body, /buttonClassName\(i === 0 \? 'primary' : 'secondary', LINK_BUTTON, 'sm'\)/);
  assert.doesNotMatch(body, /title=|shadow|ring-|zIndex|z-\d/);
});
