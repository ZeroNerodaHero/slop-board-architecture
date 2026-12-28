import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../src/shared-components');
const chat = readFileSync(join(root, 'FriendChat.tsx'), 'utf8');
const ring = readFileSync(join(root, 'CallRing.tsx'), 'utf8');

const section = (src: string, id: string) => src.match(new RegExp(`<section\\s+ref=\\{ref\\}\\s+id="${id}"[\\s\\S]*?>\\n`))?.[0] ?? '';

test('escape anywhere in the desktop dm window closes it unless a modal is open', () => {
  const win = section(chat, 'friend-chat');
  assert.match(win, /onKeyDown=\{\(e\) => \{\s*if \(e\.key === 'Escape' && !shouldIgnore\(e\.nativeEvent\) && !e\.defaultPrevented && !tipHolds\(given\(\)\) && !picked && !closesFirst\('dm'\) && !document\.querySelector\('dialog:modal'\)\) \{\s*e\.preventDefault\(\);\s*hideDms\(\);/);
});

test('the dm window gives focus back to its opener when it closes', () => {
  assert.match(chat, /const opener = document\.activeElement;/);
  assert.match(chat, /opener\.isConnected && !behindBox\(opener\)\) opener\.focus\(\)/);
});

test('the dm window keeps focus in the phone sheet when the screen narrows', () => {
  const restore = chat.slice(chat.indexOf('const opener = document.activeElement;'), chat.indexOf('}, [open, mobile]);'));
  assert.match(restore, /if \(store\.get\(dmOpenAtom\)\) return;/);
});

test('a dm tab shows its card on focus only when focus is visible', () => {
  const tab = chat.slice(chat.indexOf('function Tab('), chat.indexOf('function Rail('));
  assert.match(tab, /onFocus=\{\(e\) => peek\.focus\(e,/);
  assert.doesNotMatch(tab, /onFocus=\{\(e\) => peek\.show/);
});

test('closing a dm tab by keyboard moves focus to the next tab or the new chat button', () => {
  assert.match(
    chat,
    /if \(e\.currentTarget\.matches\(':focus-visible'\)\) \{[\s\S]*?\(tabs\[at \+ 1\] \?\? tabs\[at - 1\] \?\? document\.getElementById\('friend-chat-new'\)\)\?\.focus\(\);\s*\}\s*removeDm\(dm\.name\);/
  );
});

test('the call ring takes focus only from body, declines on escape and gives focus back', () => {
  const card = section(ring, 'call-ring');
  assert.match(card, /tabIndex=\{-1\}/);
  assert.match(card, /if \(e\.key !== 'Escape' \|\| e\.defaultPrevented\) return;\s*e\.stopPropagation\(\);\s*declineDmCall\(\);/);
  assert.match(ring, /if \(was === null \|\| was === document\.body\) section\?\.focus\(\);/);
  assert.match(ring, /before\.isConnected\) before\.focus\(\)/);
});

test('a new call replacing an old one keeps focus on the card', () => {
  assert.match(ring, /return \(\) => \{\s*if \(section\?\.isConnected\) return;/);
  assert.match(ring, /if \(!section\?\.contains\(was\)\) opener\.current = was;/);
});

test('escape that hides a tooltip does not also close the dm window or sheet', () => {
  const tip = readFileSync(join(root, 'Tooltip.tsx'), 'utf8');
  const escapes = tip.split("=== 'Escape'").slice(1);
  assert.ok(escapes.length >= 2);
  for (const after of escapes) assert.doesNotMatch(after.slice(0, 160), /preventDefault|stopPropagation/);
  assert.match(tip, /data-shown=\{drawn \? \(alone \? 'alone' : focus \? 'focus' : ''\) : undefined\}/);
  assert.match(chat, /const keyTip = \(\) => \[\.\.\.document\.querySelectorAll\('\[data-shown="focus"\]'\)\]\.some\(\(tip\) => !tip\.querySelector\('#notifications'\)\);/);
  assert.match(chat, /const tipHolds = \(given = false\) => !!document\.querySelector\('\[data-shown="alone"\]'\) \|\| \(!given && keyTip\(\)\);/);
  assert.match(chat, /held = tipHolds\(true\) \|\| closesFirst\('dm'\);\s*named = keyTip\(\);/);
  assert.match(chat, /window\.addEventListener\('keydown', look, true\);/);
  assert.match(chat, /if \(e\.key !== 'Escape' \|\| e\.defaultPrevented \|\| shouldIgnore\(e\) \|\| held \|\| \(named && !wasGiven\.current\(\)\) \|\| document\.querySelector\('dialog:modal'\)\) return;\s*setLeaving\(true\);/);
  assert.match(chat, /if \(e\.key === 'Escape' && !shouldIgnore\(e\.nativeEvent\) && !e\.defaultPrevented && !tipHolds\(given\(\)\) && !picked && !closesFirst\('dm'\) && !document\.querySelector\('dialog:modal'\)\) \{\s*e\.preventDefault\(\);\s*hideDms\(\);/);
});
