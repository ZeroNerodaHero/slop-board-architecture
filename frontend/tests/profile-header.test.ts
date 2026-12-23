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
  assert.match(header, /"grid h-16 grid-cols-/);
  assert.match(header, /<Bone className="size-8 shrink-0 rounded-avatar" \/>/);
  assert.match(header, /<Bone className="h-9 w-\[118px\] shrink-0" \/>/);
  assert.match(header, /className="relative h-9 w-\[118px\] shrink-0/);
});

test('only your own profile has edit about, and focus returns to it', () => {
  assert.match(header, /\{mine && !editing && <EditButton/);
  assert.match(header, /if \(focus\) ref\.current\?\.focus\(\)/);
});

test('a draft in the header is an outline on publish, with its word kept for screen readers', () => {
  assert.match(editor, /\(changed \|\| unsaved\) && 'outline outline-2 outline-offset-2 outline-caution has-\[:focus-visible\]:outline-offset-4'/);
  assert.match(editor, /id="about-draft" role="status" className=\{quiet \|\| \(unsaved && sending\) \? 'sr-only'/);
  assert.match(editor, /const barStart = \(\s*<div role="group" aria-label="about tools"[^>]*>\s*\{tools\}/);
});

test('a failed save in the header offers retry where publish was', () => {
  assert.match(editor, /\{retrying \? 'retry' : compact \? finishWord\(changed\) : publishWord\}/);
  assert.match(editor, /const means = finger\.take\(e\);\s*if \(bar && e\.detail > 1\) return;\s*if \(means === 'retry'\) retry\(\);\s*else if \(means === 'go'\) void done\(\);/);
});
