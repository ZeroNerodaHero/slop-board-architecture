import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');
const parts = read('shared-components/PhoneTabs.tsx');
const settings = read('shared-components/UserModal.tsx');
const manage = read('app/explore/ServerRoom.tsx');
const part = (name: string) => parts.match(new RegExp(`function ${name}[\\s\\S]*?\\n}\\n`))?.[0] ?? '';

test('settings and group manage share the phone header, list and rail', () => {
  for (const file of [settings, manage]) for (const name of ['PhoneHead', 'PhoneTabList', 'PhoneRail']) assert.match(file, new RegExp(`<${name}\\b`));
});

test('nothing in the phone tabs scrolls sideways', () => {
  assert.doesNotMatch(parts, /overflow-x-(auto|scroll)|snap-x/);
  for (const name of ['PhoneTabList', 'PhoneRail']) assert.match(part(name), /overflow-x-hidden/);
});

test('the header keeps one height and one x, on the list and in a tab', () => {
  const head = part('PhoneHead');
  assert.match(head, /<header className="flex h-\[52px\] shrink-0 /);
  assert.equal(head.match(/aria-label="close"/g)?.length, 1);
  assert.match(head, /<\/h2>\s*<button id=\{`\$\{id\}-close`\}/);
});

test('an open tab is a plain heading, the size of the list title', () => {
  const heading = part('PhoneHead').match(/<h2[\s\S]*?<\/h2>/)?.[0] ?? '';
  assert.match(heading, /<span className="[^"]*text-\[17px\]">\{open \?\? title\}<\/span>/);
  assert.doesNotMatch(heading, /<button|onClick|aria-haspopup|Icon|RiArrow/);
});

test('no sheet of tabs is left, nor its step in the back button', () => {
  assert.doesNotMatch(parts, /Sheet|<dialog|createPortal/);
  for (const file of [settings, manage]) assert.doesNotMatch(file, /PhoneTabSheet|tab-sheet|setPicking|(modal|manage)-pick/);
});

test('delete group closes the list of tabs and asks first', () => {
  assert.match(part('PhoneTabList'), /\{danger && \(\s*<Button id=\{danger\.id\}[\s\S]*?\)\}\s*<\/nav>/);
  assert.match(manage, /<PhoneTabList [^>]*danger=\{danger\}/);
  assert.match(manage, /const danger = room\.owner \? \{ id: 'room-delete-ask', label: 'delete group', onClick: \(\) => setDeleting\(true\) \}/);
});

test('phone tab targets are at least 44px', () => {
  assert.match(parts, /HEAD_BUTTON =\s*'flex h-11 w-11 /);
  assert.match(part('PhoneTabList'), /h-12 /);
  assert.match(part('PhoneRail'), /h-\[50px\] w-full/);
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
