import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');
const parts = read('shared-components/PhoneTabs.tsx');
const settings = read('shared-components/UserModal.tsx');
const manage = read('app/explore/ServerRoom.tsx');
const part = (name: string) => parts.match(new RegExp(`function ${name}[\\s\\S]*?\\n}\\n`))?.[0] ?? '';

test('settings and group manage share the phone header, list, rail and sheet', () => {
  for (const file of [settings, manage]) for (const name of ['PhoneHead', 'PhoneTabList', 'PhoneRail', 'PhoneTabSheet']) assert.match(file, new RegExp(`<${name}\\b`));
});

test('nothing in the phone tabs scrolls sideways', () => {
  assert.doesNotMatch(parts, /overflow-x-(auto|scroll)|snap-x/);
  for (const name of ['PhoneTabList', 'PhoneRail', 'TabSheet']) assert.match(part(name), /overflow-x-hidden/);
});

test('the header keeps one height and one x, on the list and in a tab', () => {
  const head = part('PhoneHead');
  assert.match(head, /<header className="flex h-\[52px\] shrink-0 /);
  assert.equal(head.match(/aria-label="close"/g)?.length, 1);
  assert.match(head, /<\/h2>\s*<button id=\{`\$\{id\}-close`\}/);
});

test('phone tab targets are at least 44px', () => {
  assert.match(parts, /HEAD_BUTTON =\s*'flex h-11 w-11 /);
  assert.match(part('PhoneTabList'), /h-12 /);
  assert.match(part('PhoneRail'), /h-\[50px\] w-full/);
  assert.match(part('TabSheet'), /rows \? 'h-12 [^']*' : 'h-20 /);
});

test('icon-only rail tabs say their name', () => {
  const rail = part('PhoneRail');
  assert.match(rail, /<Tooltip key=\{own\} content=\{label\} at="right">/);
  assert.match(rail, /aria-label=\{label\}/);
  assert.match(rail, /<Tooltip content=\{danger\.label\} at="right">/);
});

test('back leaves a tab for the list only when the list was the way in', () => {
  assert.match(settings, /useSheetBack\(close\);\s*useSheetBack\(openTabList, place === 'tab'\);/);
  assert.match(manage, /useSheetBack\(close\);\s*useSheetBack\(openList, place === 'tab'\);/);
});
