import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('focus going back to a control in the bar on top never scrolls the page', () => {
  assert.match(read('shared-components/Notifications.tsx'), /getElementById\('notifications'\)\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(read('shared-components/about/AboutSettings.tsx'), /gear\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(read('app/profile/PhoneProfileBar.tsx'), /ref\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(read('app/profile/ProfileHeader.tsx'), /ref\.current\?\.focus\(\{ preventScroll: true \}\)/);
  const menu = read('shared-components/MenuButton.tsx');
  assert.match(menu, /button\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.doesNotMatch(menu, /button\.current\?\.focus\(\)/);
});

test('a tap beside the notifications hands the focus to the bell without a ring', () => {
  const src = read('shared-components/Notifications.tsx');
  assert.match(src, /id="notifications-dim"[^>]*onClick=\{leaveByTap\}/);
  assert.match(src, /const QUIET[^=]*= \{ preventScroll: true, focusVisible: false \};/);
  assert.match(src, /function leaveByTap\(\) \{\n\s*document\.getElementById\('notifications'\)\?\.focus\(QUIET\);\n\s*closeNotifications\(\);/);
});
