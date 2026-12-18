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
  assert.match(win, /onKeyDown=\{\(e\) => \{\s*if \(e\.key === 'Escape' && !e\.defaultPrevented && !document\.querySelector\('dialog:modal'\)\) hideDms\(\);/);
});

test('the dm window gives focus back to its opener when it closes', () => {
  assert.match(chat, /const opener = document\.activeElement;/);
  assert.match(chat, /opener\.isConnected\) opener\.focus\(\)/);
});

test('closing a dm tab moves focus to the next tab or the new chat button', () => {
  assert.match(chat, /\(tabs\[at \+ 1\] \?\? tabs\[at - 1\] \?\? document\.getElementById\('friend-chat-new'\)\)\?\.focus\(\);\s*removeDm\(dm\.name\);/);
});

test('the call ring takes focus only from body, declines on escape and gives focus back', () => {
  const card = section(ring, 'call-ring');
  assert.match(card, /tabIndex=\{-1\}/);
  assert.match(card, /if \(e\.key !== 'Escape' \|\| e\.defaultPrevented\) return;\s*e\.stopPropagation\(\);\s*declineDmCall\(\);/);
  assert.match(ring, /if \(before === null \|\| before === document\.body\) ref\.current\?\.focus\(\);/);
  assert.match(ring, /before\.isConnected\) before\.focus\(\)/);
});
