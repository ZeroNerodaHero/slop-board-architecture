import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('focus going back to a control in the bar on top never scrolls the page', () => {
  assert.match(read('shared-components/Notifications.tsx'), /backToBell\(\{ preventScroll: true \}\)/);
  assert.match(read('shared-components/about/AboutSettings.tsx'), /gear\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(read('app/profile/PhoneProfileBar.tsx'), /focusFromNowhere\(ref\.current\)/);
  assert.match(read('app/profile/ProfileHeader.tsx'), /focusFromNowhere\(ref\.current\)/);
  assert.match(read('infra/focus-back.ts'), /function focusFromNowhere\(el: HTMLElement \| null, how: FocusOptions = \{ preventScroll: true \}\) \{\n[^}]*el\.focus\(how\);/);
});

test('a tap beside the notifications hands the focus to the bell without a ring', () => {
  const src = read('shared-components/Notifications.tsx');
  assert.match(src, /id="notifications-dim"[^>]*onClick=\{leaveByTap\}/);
  assert.match(read('infra/focus-trap.ts'), /const QUIET[^=]*= \{ preventScroll: true, focusVisible: false \};/);
  assert.match(src, /function leaveByTap\(\) \{\n\s*backToBell\(QUIET\);\n\s*closeNotifications\(\);/);
});
