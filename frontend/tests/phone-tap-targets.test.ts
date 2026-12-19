import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const input = read('shared-components/input.ts');
const frame = read('shared-components/PageFrame.tsx');
const panel = read('shared-components/UserPanel.tsx');
const viewMenu = read('app/board/view-menu.tsx');

test('composer buttons reach 44px tall on phones and meet their neighbours mid-gap', () => {
  assert.match(input, /export const FIELD_BUTTON =\s+'[^']*max-md:after:-inset-\[3px\] bubble:max-md:h-8 bubble:max-md:after:-inset-x-\[3px\] bubble:max-md:after:-inset-y-\[7px\]'/);
  assert.doesNotMatch(input, /export const FIELD_BUTTON =\s+'[^']*after:z-/);
});

test('the home crumb reaches 44px on phones', () => {
  assert.match(frame, /max-md:w-8 [^"]*max-md:after:-inset-x-1\.5 max-md:after:-inset-y-\[7px\]/);
});

test('drawer sign up, log in and you reach 44px on phones', () => {
  assert.match(panel, /const AUTH_ROW_BUTTON =\s+"h-9 [^"]*max-md:after:-inset-y-\[5px\]/);
  assert.equal(panel.match(/className=\{cn\(BOX, AUTH_ROW_BUTTON\)\}/g)?.length, 2);
  assert.match(panel, /const YOU =\n\s+"relative [^"]*max-md:after:-inset-\[2px\]/);
});

test('view menu sort chips reach 44px on phones', () => {
  assert.match(viewMenu, /max-md:relative max-md:h-10 max-md:text-sm max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-\[3px\]/);
});
