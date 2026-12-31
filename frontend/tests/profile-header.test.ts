import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const header = read('app/profile/ProfileHeader.tsx');
const page = read('app/profile/ProfilePage.tsx');
const editor = read('shared-components/about/AboutEditor.tsx');

test('the desktop profile header lends the editor its slots', () => {
  assert.match(page, /deskBar=\{\s*<ProfileHeader/);
  assert.match(page, /<AboutBar key=\{String\(mine\)\} value=\{bar\}>/);
  assert.match(page, /\{ start, end, note, compact: mobile \}/);
});

test('the row under the header is gone', () => {
  assert.doesNotMatch(page, /about-edit|RiPencilLine/);
});

test('the header keeps one height and reserves its slots', () => {
  assert.match(header, /'grid h-16 grid-cols-/);
  assert.match(header, /<Bone className="size-8 shrink-0 rounded-avatar" \/>/);
  assert.match(header, /<Bone className="h-9 w-\[118px\] shrink-0" \/>/);
  assert.match(header, /className="relative h-9 w-\[118px\] shrink-0/);
});

test('only your own profile has edit about, and focus returns to it', () => {
  assert.match(header, /\{mine && !editing && <EditButton/);
  assert.match(header, /if \(focus\) focusFromNowhere\(ref\.current\)/);
});

test('a draft in the header is an outline on publish, with its word kept for screen readers', () => {
  assert.match(editor, /\(changed \|\| unsaved\) && 'outline outline-2 outline-offset-2 outline-caution has-\[:focus-visible\]:outline-offset-4'/);
  assert.match(editor, /id="about-draft" role="status" className=\{saves \? 'sr-only'/);
  assert.match(editor, /const barStart = \(\s*<div role="group" aria-label="about tools"[^>]*>\s*\{tools\}/);
});

test('a failed save in the header offers retry where publish was', () => {
  assert.match(editor, /\{retrying \? 'retry' : compact \? word : publishWord\}/);
  assert.match(editor, /const means = finger\.take\(e, bar \? e\.detail : 1\);\s*if \(means === 'retry'\) retry\(\);\s*else if \(means === 'go'\) void done\(meant\);/);
});

test('at a text size above 100 the narrow header gives its spare width to the save words', () => {
  for (const file of [header, editor]) assert.match(file, /const tight = useAtomValue\(textSizeAtom\) > 100 &&/);
  const sized = [...header.matchAll(/max-\[960px\]:/g), ...editor.matchAll(/max-\[960px\]:/g)].length;
  const guarded = [...`${header}${editor}`.matchAll(/tight && '([^']+)'/g)].flatMap((m) => m[1]!.split(' '));
  assert.equal(guarded.filter((c) => c.startsWith('max-[960px]:')).length, sized);
  assert.equal(guarded.length, sized);
});

test('not published and not saved are never cut to make room for the reason', () => {
  assert.match(editor, /<span className="shrink-0">\{lead\}<\/span>\s*<span className="min-w-0 grow basis-\[2ch\] truncate">\{reason\}<\/span>/);
  assert.match(editor, /const lead = unpublished \? NOT_PUBLISHED : NOT_SAVED;/);
  assert.match(editor, /cn\('grow basis-\[92\.5px\]', reason && tight \? 'min-\[961px\]:flex min-\[961px\]:h-\[1lh\] min-\[961px\]:flex-wrap' : undefined\)/);
});

test('a tooltip wraps only where it would leave the window, the one of a reason also at its own width', () => {
  assert.match(editor, /className=\{unpublished \|\| why \? 'max-w-xs whitespace-normal \[overflow-wrap:anywhere\]' : undefined\}/);
  assert.match(read('shared-components/Tooltip.tsx'), /const TIP = `[^`]*whitespace-nowrap/);
});

test('the picture outline needs a device that can hover', () => {
  assert.doesNotMatch(header, /(?<!\[@media\(hover:hover\)\]:)\[&:hover/);
  assert.match(header, /\[@media\(hover:hover\)\]:\[&:hover>:first-child\]:outline /);
});
