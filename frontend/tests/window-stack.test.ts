import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  drop,
  dropWindow,
  raise,
  raiseWindow,
  STACK_BASE,
  STACK_CEILING,
  STACK_IDS,
  stackListeners,
  stackOrder,
  stackZ,
  subscribeStack,
  zFor
} from '../src/infra/window-stack.ts';

test('every floating window kind is in the stack', () => {
  for (const id of ['messages', 'timings', 'dm', 'notifications', 'voice', 'ring', 'perf', 'attach', 'media-menu'] as const) assert.ok(STACK_IDS.includes(id));
});

test('raise moves a window to the top and keeps the rest in order', () => {
  assert.deepEqual(raise(['messages', 'dm', 'voice'], 'messages'), ['dm', 'voice', 'messages']);
  assert.deepEqual(raise(['messages', 'timings'], 'dm'), ['messages', 'timings', 'dm']);
});

test('raising the top window returns the same array', () => {
  const order = ['messages', 'dm'] as const;
  assert.equal(raise(order, 'dm'), order);
});

test('a drawer lies directly under the chat, over what lies under both', () => {
  assert.deepEqual(raise(['notifications', 'account'], 'dm'), ['notifications', 'account', 'dm']);
  assert.deepEqual(raise(['account', 'notifications'], 'dm'), ['notifications', 'account', 'dm']);
  assert.deepEqual(raise(['about-block', 'dm'], 'account'), ['about-block', 'account', 'dm']);
  assert.deepEqual(raise(['dm', 'about-block'], 'account'), ['account', 'dm', 'about-block']);
  assert.deepEqual(raise(['group', 'about-block', 'account'], 'dm'), ['about-block', 'account', 'group', 'dm']);
  const order = ['notifications', 'account', 'dm'] as const;
  assert.equal(raise(order, 'dm'), order);
  assert.equal(raise(order, 'account'), order);
});

test('without a chat the window opened last lies over a drawer, and the group drawer over the account page', () => {
  assert.deepEqual(raise(['account'], 'notifications'), ['account', 'notifications']);
  assert.deepEqual(raise(['notifications'], 'account'), ['notifications', 'account']);
  assert.deepEqual(raise(['group'], 'account'), ['account', 'group']);
});

test('a drawer moves no other window until one that closes shares the screen with it', () => {
  assert.deepEqual((['ring', 'account'] as const).map((id) => zFor(['ring', 'account'], id)), [STACK_BASE, STACK_BASE]);
  assert.deepEqual((['account', 'shield-toast'] as const).map((id) => zFor(['account', 'shield-toast'], id)), [STACK_BASE, STACK_BASE]);
  assert.deepEqual((['account', 'notifications'] as const).map((id) => zFor(['account', 'notifications'], id)), [STACK_BASE, STACK_BASE + 1]);
  assert.deepEqual((['messages', 'timings', 'account'] as const).map((id) => zFor(['messages', 'timings', 'account'], id)), [STACK_BASE, STACK_BASE + 1, STACK_BASE + 2]);
});

test('drop removes a window and is a no-op when absent', () => {
  assert.deepEqual(drop(['messages', 'dm', 'voice'], 'dm'), ['messages', 'voice']);
  const order = ['messages'] as const;
  assert.equal(drop(order, 'dm'), order);
});

test('the order never grows past the window kinds', () => {
  let order: readonly (typeof STACK_IDS)[number][] = [];
  for (let i = 0; i < 10000; i++) order = raise(order, STACK_IDS[(i * 11 + (i % 5)) % STACK_IDS.length]);
  assert.equal(order.length, STACK_IDS.length);
  assert.equal(new Set(order).size, STACK_IDS.length);
});

test('z stays under tooltips and menus for every window', () => {
  const order = [...STACK_IDS];
  assert.equal(zFor(order, order[0]), STACK_BASE);
  for (const id of STACK_IDS) assert.ok(zFor(order, id) < STACK_CEILING);
  assert.ok(zFor([], 'dm') < STACK_CEILING);
  const tooltip = readFileSync(new URL('../src/shared-components/Tooltip.tsx', import.meta.url), 'utf8');
  assert.match(tooltip, new RegExp(`z-\\[${STACK_CEILING}\\]`));
  const quotes = readFileSync(new URL('../src/app/board/quotes.tsx', import.meta.url), 'utf8');
  assert.match(quotes, new RegExp(`z-\\[${STACK_CEILING}\\]`));
});

test('clicking chat after dev windows puts chat on top, then a dev window goes back over it', () => {
  let calls = 0;
  const off = subscribeStack(() => calls++);
  raiseWindow('dm');
  raiseWindow('messages');
  raiseWindow('timings');
  assert.ok(stackZ('dm') < stackZ('timings'));
  raiseWindow('dm');
  assert.deepEqual(stackOrder(), ['messages', 'timings', 'dm']);
  assert.ok(stackZ('dm') > stackZ('timings') && stackZ('dm') > stackZ('messages'));
  raiseWindow('dm');
  assert.equal(calls, 4);
  raiseWindow('messages');
  assert.equal(stackZ('messages'), STACK_BASE + 2);
  for (const id of STACK_IDS) dropWindow(id);
  assert.deepEqual(stackOrder(), []);
  off();
  assert.equal(stackListeners(), 0);
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.tsx') ? [path] : [];
  });
}

test('stacked windows never hardcode a z-index class', () => {
  const src = new URL('../src/', import.meta.url).pathname;
  const stacked = files(src).filter((f) => /useStackedWindow\(|useStackLayer\(|useDialogBox\(/.test(readFileSync(f, 'utf8')));
  assert.ok(stacked.length >= 5);
  for (const f of stacked) {
    const s = readFileSync(f, 'utf8');
    assert.doesNotMatch(s, /'(group )?(pointer-events-none )?fixed (bottom-6 )?z-(40|50)\b/, f);
  }
});
