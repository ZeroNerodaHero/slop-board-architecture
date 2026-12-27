import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const chat = read('shared-components/FriendChat.tsx');

test('the phone account page slides in from the right and leaves a strip of the page', () => {
  assert.match(read('shared-components/UserPanel.tsx'), /id="user-drawer"\s+side="right"/);
  assert.match(read('shared-components/UserPanel.tsx'), /label="your account"\s+strip\s+>/);
});

test('the chat sheet opens over the account page and leaves it open', () => {
  assert.doesNotMatch(chat, /friendsOpenAtom/);
  assert.match(read('shared-components/SwipeDrawer.tsx'), /held = closesFirst\(stack\) \|\| !!document\.querySelector\('dialog:modal'\);/);
});

test('the phone chat sheet has a half list and a full chat', () => {
  assert.match(chat, /const SHEET_FULL = 'min\(100dvh - 60px, /);
  assert.match(chat, /const SHEET_HALF = 'min\(57dvh, /);
  assert.match(chat, /data-sheet-open="" className=\{PHONE_LAYER\}/);
});

test('opening the phone chat list picks no chat, so nothing is marked read', () => {
  const atoms = read('infra/atoms/dm-atoms.ts');
  assert.match(atoms, /function openList\(chatsFirst: boolean\) \{\s+store\.set\(chatsFirstAtom, chatsFirst\);\s+store\.set\(dmActiveAtom, null\);\s+store\.set\(dmOpenAtom, true\);\s+\}/);
  assert.match(atoms, /export function openChats\(\) \{\s+openList\(false\);/);
  assert.match(atoms, /export function openDmList\(\) \{\s+openList\(true\);/);
  assert.match(atoms, /kept\.open && !kept\.active && window\.matchMedia\(MOBILE_QUERY\)\.matches\) openChats\(\)/);
});

test('accept, decline and message stay 44px tall on phones', () => {
  assert.match(read('shared-components/ChatList.tsx'), /const ASK_BUTTON = 'h-11 /);
  assert.match(read('app/profile/PhoneProfileActions.tsx'), /const ICON =\s+'flex size-\[44px\] shrink-0 /);
});

test('a heading on the account page answers only over its own box, never over the row above', () => {
  const heading = read('shared-components/PhoneFriends.tsx').match(/id=\{`\$\{id\}-fold`\}[\s\S]*?className="([^"]*)"/)?.[1] ?? '';
  assert.match(heading, /\bh-\[34px\] w-full group-first\/list:h-\[26px\]/);
  assert.match(read('shared-components/PhoneAccount.tsx'), /<div className="px-3\.5 pb-3 pt-3 [^"]*">\s+<SearchInput/);
  assert.doesNotMatch(heading, /after:|before:|-m[tby]?-|\babsolute\b/);
  assert.match(read('shared-components/PhoneRows.tsx'), /PHONE_ROW =\s+'flex h-12 /);
  assert.match(read('shared-components/PhoneAccount.tsx'), /id="friends-search"[\s\S]*?className="[^"]*py-0 max-md:min-h-11 max-md:pl-0"\s+inputClassName="h-\[calc\(2\.75rem-2px\)\] pl-10"/);
});

test('while the account search is in use only the search box and its results are left under the bar', () => {
  const account = read('shared-components/PhoneAccount.tsx');
  assert.match(account, /onFocus=\{enter\}/);
  assert.match(account, /data-finding=\{finding \|\| undefined\}/);
  assert.equal(account.match(/, FIND_HIDES\)/g)?.length, 5);
});

test('unread dms opens the list with the chats above the requests', () => {
  const list = read('shared-components/ChatList.tsx');
  assert.match(read('shared-components/PhoneAccount.tsx'), /id="dms-open"[^>]*onClick=\{dms\}/);
  assert.match(list, /\{!chatsFirst && requests\}\s+\{recent\}\s+\{chatsFirst && requests\}/);
});

test('the account page takes no focus while a sheet is over it', () => {
  assert.match(read('shared-components/UserPanel.tsx'), /covered=\{\(chatting && sheetUp\) \|\| \(newsOpen && newsUp\)\}/);
  const drawer = read('shared-components/SwipeDrawer.tsx');
  assert.match(drawer, /const isCovered = useCallback\(\(\) => closesFirst\(stack\), \[stack\]\);/);
  assert.match(drawer, /if \(!closesFirst\(stack\)\) panel\.current\?\.focus\(/);
  assert.match(drawer, /aria-modal=\{open && !covered\}/);
  assert.match(drawer, /inert=\{!shown \|\| covered\}/);
});

test('an empty account search that is no longer in use gives the whole page back, after the tap that left it', () => {
  const account = read('shared-components/PhoneAccount.tsx');
  assert.match(account, /const searching = query\.trim\(\) !== '';\s+const finding = typing \|\| searching;/);
  assert.match(account, /onBlur=\{leave\}/);
  assert.match(account, /setTimeout\(\(\) => \{\s+if \(document\.activeElement\?\.id !== 'friends-search'\) rest\(\);\s+\}, BLUR_GRACE_MS\)/);
});

test('results on the account page are no scroll box of their own, so a swipe on them moves the page', () => {
  assert.match(read('shared-components/PhoneFriends.tsx'), /<Results [^>]*className="overflow-visible" \/>/);
  assert.doesNotMatch(read('shared-components/Friends.tsx'), /<Results [^>]*className=/);
});

test('a chat sheet opened by touch leaves no focus outline behind', () => {
  assert.match(chat, /opener\.focus\(\{ preventScroll: true \}\);\s+if \(!keyed && opener\.matches\(':focus-visible'\)\) opener\.blur\(\);/);
});

test('a list that was scrolled or tapped keeps its place when an empty account search ends', () => {
  const account = read('shared-components/PhoneAccount.tsx');
  assert.match(account, /const at = tapped\.current;\s+const keep = at !== null \|\| page\.scrollTop > 0;[\s\S]*?const y = \(seen \?\? rows\)\.getBoundingClientRect\(\)\.top;[\s\S]*?flushSync\(\(\) => setTyping\(false\)\);\s+if \(!keep\) return;/);
  assert.match(account, /else put\(rows, y, false\);/);
  assert.match(account, /useLayoutEffect\(toTop, \[finding, searching\]\);/);
});

test('closing the account page clears the search even before the list code is there', () => {
  assert.match(read('shared-components/PhoneAccount.tsx'), /if \(open\) return;\s+if \(!shown\) setSearchQuery\(''\);\s+return \(\) => setSearchQuery\(''\);\s+\}, \[open, shown\]\);/);
  assert.doesNotMatch(read('shared-components/PhoneFriends.tsx'), /setSearchQuery/);
});

test('a tapped heading stays under the finger, and the height held for it is let go', () => {
  const account = read('shared-components/PhoneAccount.tsx');
  assert.match(account, /if \(!searching && \(finding \|\| at\.hasAttribute\('aria-expanded'\)\)\) hold\(0\);/);
  assert.match(account, /if \(at\?\.isConnected && at\.hasAttribute\('aria-expanded'\)\) put\(at, wholeAt\(at, at\.getBoundingClientRect\(\)\.top\), true\);\s+\}, \[folds\]\);/);
  assert.match(account, /const pinned = seen !== null && pin\.current\?\.at === seen && closing\.current;[\s\S]*?if \(seen\) put\(seen, wholeAt\(seen, y\), pinned\);/);
  assert.match(account, /if \(page\.scrollTop > 0 && fullOf\(rows\) < need\) rows\.style\.minHeight = /);
  assert.match(account, /if \(chatting && !finding\) letGo\(\);/);
  assert.match(account, /const reset = \(\) => \(held\.current \? toTop\(\) : letGo\(\)\);\s+if \(!shown\) reset\(\);\s+return reset;\s+\}, \[open, shown\]\);/);
  assert.match(account, /onScroll=\{scrolled\}/);
});
