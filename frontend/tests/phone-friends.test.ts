import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const chat = read('shared-components/FriendChat.tsx');

test('the phone account page is full screen and slides in from the right', () => {
  assert.match(read('shared-components/UserPanel.tsx'), /id="user-drawer"\s+side="right"/);
  assert.match(read('shared-components/UserPanel.tsx'), /label="your account"\s+className="w-full border-l-0"/);
});

test('the chat sheet opens over the account page and leaves it open', () => {
  assert.doesNotMatch(chat, /friendsOpenAtom/);
  assert.match(read('shared-components/SwipeDrawer.tsx'), /'dialog:modal, \[data-sheet-open\]'/);
});

test('the phone chat sheet has a half list and a full chat', () => {
  assert.match(chat, /const SHEET_FULL = 'min\(100dvh - 60px, /);
  assert.match(chat, /const SHEET_HALF = 'min\(57dvh, /);
  assert.match(chat, /if \(full\) onHalf\(\);\s+else setLeaving\(true\);/);
  assert.match(chat, /data-sheet-open="" className=\{PHONE_LAYER\}/);
});

test('opening the phone chat list picks no chat, so nothing is marked read', () => {
  const atoms = read('infra/atoms/dm-atoms.ts');
  assert.match(atoms, /export function openChats\(\) \{\s+store\.set\(dmActiveAtom, null\);\s+store\.set\(dmOpenAtom, true\);\s+\}/);
  assert.match(atoms, /kept\.open && !kept\.active && window\.matchMedia\(MOBILE_QUERY\)\.matches\) openChats\(\)/);
});

test('accept, decline and message stay 44px tall on phones', () => {
  assert.match(read('shared-components/ChatList.tsx'), /const ASK_BUTTON = 'h-11 /);
  assert.match(read('app/profile/PhoneProfile.tsx'), /const ACTION = 'h-11 /);
});
