import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the phone editor clips past the page padding, not at the grid edge', () => {
  assert.match(read('app/profile/ProfilePage.tsx'), /editing && mine && 'overflow-x-clip max-md:-mx-4 max-md:w-auto max-md:px-4'/);
});

test('phone resize corners reach a 44px touch area', () => {
  assert.match(read('shared-components/about/GridParts.tsx'), /big \? 'before:-inset-4' : 'before:-inset-1\.5'/);
});

test('the preview and done buttons keep a thumb height on phones', () => {
  const editor = read('shared-components/about/AboutEditor.tsx');
  assert.match(editor, /const act = inBar \? 'h-auto shrink-0 px-3 py-0 text-xs' : 'px-2\.5 py-1 text-xs';/);
});
