import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const friends = read('shared-components/Friends.tsx');
const notifications = read('shared-components/Notifications.tsx');
const blocks = read('shared-components/about/BlockView.tsx');

test('drawer list headers are 36px on phones with a 44px reach, and the fit counts them', () => {
  assert.match(friends, /const MOBILE_HEAD_PX = 36;/);
  assert.match(friends, /head: mobile \? MOBILE_HEAD_PX : HEAD_PX/);
  assert.match(friends, /lists \* head \+/);
  assert.match(friends, /style=\{\{ height, marginBottom: below \}\}/);
  assert.match(friends, /const FOLD =\s+"relative [^"]*max-md:self-stretch max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-1 /);
  assert.match(friends, /'absolute inset-y-0 my-auto transition-transform'/);
});

test('drawer chat and unfollow keep a 22px look with a 44px reach that does not overlap', () => {
  assert.match(friends, /const ROW_ICON_REACH = "max-md:relative max-md:after:absolute max-md:after:-inset-3 max-md:after:content-\[''\]";/);
  assert.match(friends, /cn\(ICON_BUTTON, ROW_ICON_REACH, 'hover:text-decrease max-md:ml-\[18px\] max-md:mr-\[3px\]'\)/);
  assert.match(friends, /cn\(ICON_BUTTON, ROW_ICON_REACH, 'relative hover:text-textPrimary max-md:ml-\[7px\]'\)/);
});

test('notification settings and remove reach 44px on phones', () => {
  assert.match(notifications, /onClick=\{toSettings\} className=\{cn\(ICON_BUTTON, SHEET_CLOSE\)\}/);
  assert.match(notifications, /max-md:h-9 max-md:w-9 [^\n]*\n\s+"max-md:after:absolute max-md:after:-inset-\[5px\] max-md:after:content-\[''\]"/);
});

test('profile social chips keep 28px with a 44px reach and room between them', () => {
  assert.match(blocks, /flex-wrap gap-1\.5 p-0 max-md:gap-\[18px\]/);
  assert.match(blocks, /"relative flex size-7 [^"]*max-md:after:-inset-\[9px\] max-md:after:content-\[''\]"/);
});
