import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../src/shared-components');
const src = (file: string) => readFileSync(join(root, file), 'utf8');
const tag = (file: string, id: string) => src(file).match(new RegExp(`<(?:button|Button)[^>]*?id="${id}"[\\s\\S]*?onClick`))?.[0] ?? '';

test('the panel log out button is disabled and busy while it works', () => {
  const button = tag('UserPanel.tsx', 'logout');
  assert.match(button, /disabled=\{busy\}/);
  assert.match(button, /aria-busy=\{busy\}/);
  assert.match(tag('UserPanel.tsx', 'logout'), /onClick/);
  assert.match(src('PhoneAccount.tsx'), /id="logout"[^>]*\/>\} word="log out" busy=\{busy\}/);
  assert.match(src('PhoneAccount.tsx'), /disabled=\{busy\}\s+aria-busy=\{busy\}/);
  assert.match(src('useLogout.ts'), /if \(busy\) return;[\s\S]*?\.finally\(\(\) => setBusy\(false\)\)/);
});

test('the settings log out button stays focusable but inert while it works', () => {
  const file = 'user-modal/SecurityTab.tsx';
  const button = tag(file, 'sec-logout');
  assert.match(button, /aria-disabled=\{loggingOut\}/);
  assert.doesNotMatch(button, /\sdisabled=/);
  assert.match(button, /aria-busy=\{loggingOut\}/);
  assert.match(src(file), /if \(loggingOut\) return;[\s\S]*?\.finally\(\(\) => setLoggingOut\(false\)\)/);
});

test('the passkey toast closes settings first so it shows on top', () => {
  assert.match(src('user-modal/SecurityTab.tsx'), /if \(w === 'toast'\) \{\s*closeUserModal\(\);\s*store\.set\(logoutToastAtom/);
});

test('the push to talk note is 8 words or fewer', () => {
  const text = src('user-modal/VoiceTab.tsx').match(/release delay\s*<Info tip="([^"]*)"/)?.[1].trim() ?? '';
  assert.ok(text.length > 0);
  assert.ok(text.split(/\s+/).length <= 8, text);
});
