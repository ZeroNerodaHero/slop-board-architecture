import assert from 'node:assert/strict';
import { test } from 'node:test';

import { numberRules } from '../src/shared-components/about/wide-numbers.ts';

const had = (globalThis as { CSS?: unknown }).CSS;
Object.assign(globalThis, { CSS: { escape: (name: string) => name } });
test.after(() => Object.assign(globalThis, { CSS: had }));

const rules = (...lists: [start: string, lines: number][]) =>
  numberRules({
    id: 'box',
    querySelectorAll: () => lists.map(([start, lines]) => ({ getAttribute: () => start, children: { length: lines } }))
  } as unknown as HTMLElement)
    .split('}')
    .filter(Boolean)
    .map((rule) => `${/^#box ol(.*)>li::marker/.exec(rule)?.[1]} ${/\((\d)\*0\.6/.exec(rule)?.[1]}`);

test('many lists with one start share one rule', () => {
  assert.deepEqual(rules(...Array.from({ length: 600 }, (): [string, number] => ['100', 2])), ['[start="100"] 3']);
});

test('a list from one, or one that stays below ten, has no rule', () => {
  assert.deepEqual(rules(['1', 200], ['2', 8], ['0', 10], ['1000', 3]), []);
});

test('a list that grows past ten or a hundred goes by its last number', () => {
  assert.deepEqual(rules(['9', 2], ['99', 2], ['999', 2]), ['[start="9"] 2', '[start="99"] 3', '[start="999"] 4']);
});

test('lists with one start and other lengths are told apart by the line that needs more room', () => {
  assert.deepEqual(rules(['9', 2], ['9', 1], ['98', 3], ['98', 2], ['9', 92]), [
    '[start="9"]:has(>:nth-child(2)) 2',
    '[start="9"]:has(>:nth-child(92)) 3',
    '[start="98"] 2',
    '[start="98"]:has(>:nth-child(3)) 3'
  ]);
});
