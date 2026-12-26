import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const input = read('shared-components/input.ts');
const frame = read('shared-components/PageFrame.tsx');
const panel = read('shared-components/UserPanel.tsx');
const account = read('shared-components/PhoneAccount.tsx');
const top = read('shared-components/PhoneYou.tsx');
const viewMenu = read('app/board/view-menu.tsx');

test('composer buttons reach 44px tall on phones and meet their neighbours mid-gap', () => {
  assert.match(input, /export const FIELD_BUTTON =\s+'[^']*max-md:after:-inset-\[3px\] bubble:max-md:h-8 bubble:max-md:after:-inset-x-\[3px\] bubble:max-md:after:-inset-y-\[7px\]'/);
  assert.doesNotMatch(input, /export const FIELD_BUTTON =\s+'[^']*after:z-/);
});

test('the home crumb reaches 44px on phones', () => {
  assert.match(frame, /max-md:w-8 [^"]*max-md:after:-inset-x-1\.5 max-md:after:-inset-y-\[7px\]/);
});

test('account page sign up, log in, rows and tools reach 44px on phones', () => {
  assert.equal(account.match(/<Button id="(?:signup-link|account-login)" [^\n]* className="h-11 w-full/g)?.length, 2);
  assert.match(account, /'flex h-14 w-full items-center justify-center/);
  assert.match(account, /'flex h-12 min-h-\[44px\] w-full flex-col/);
  assert.match(top, /className="relative h-7 w-\[46px\] [^"]*after:-bottom-\[17px\] after:-top-\[12px\]/);
  assert.match(top, /h-14 w-full items-center justify-center/);
  assert.match(panel, /const YOU =\n\s+"relative [^"]*max-md:after:-inset-\[2px\]/);
});

test('view menu sort chips reach 44px on phones', () => {
  assert.match(viewMenu, /max-md:relative max-md:h-10 max-md:text-sm max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-\[3px\]/);
});
