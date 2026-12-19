import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../src');
const src = (file: string) => readFileSync(join(root, file), 'utf8');

test('a failed human check can be tried again', () => {
  const ts = src('shared-components/Turnstile.tsx');
  assert.match(ts, /failed: on && failed,/);
  assert.match(ts, /retry: \(\) => \{[\s\S]*?setAttempt\(\(a\) => a \+ 1\)/);
  assert.match(ts, /<Turnstile\s+key=\{attempt\}[\s\S]*?onFail=\{\(\) => setFailed\(true\)\}/);
  assert.match(ts, /'error-callback': \(\) => \{\s*say\(null\);\s*if \(!gone\) onFailRef\.current\?\.\(\);/);
  assert.match(ts, /retry: \(\) => \{\s*refocus\.current = true;/);
  assert.match(src('shared-components/AuthForm.tsx'), /useTurnstile\('auth-turnstile', 'auth-submit'\)/);
  assert.match(src('app/auth/OAuthPage.tsx'), /useTurnstile\('oauth-turnstile', 'oauth-submit'\)/);
  for (const file of ['shared-components/AuthForm.tsx', 'app/auth/OAuthPage.tsx']) {
    assert.match(src(file), /human\.failed \? \([\s\S]*?onClick=\{human\.retry\}>\s*retry human check/, file);
  }
});

test('the logged in view only shows when already logged in', () => {
  const form = src('shared-components/AuthForm.tsx');
  assert.match(form, /setTried\(true\);/);
  assert.match(form, /if \(me && !tried\) \{/);
});

test('submit buttons spin while sending without changing width', () => {
  const pairs = [
    ['shared-components/AuthForm.tsx', 'working', '\\{submitLabel\\(intent\\)\\}'],
    ['app/auth/OAuthPage.tsx', 'busy', 'claim']
  ];
  for (const [file, flag, label] of pairs) {
    const s = src(file);
    assert.match(s, new RegExp(`aria-busy=\\{${flag}\\}`), file);
    assert.match(s, new RegExp(`<span className=\\{cn\\(${flag} && 'invisible'\\)\\}>${label}</span>`), file);
    assert.match(s, new RegExp(`\\{${flag} && \\(\\s*<span className="absolute inset-0 flex items-center justify-center">\\s*<RiLoader4Line`), file);
  }
});

test('busy submit buttons keep their name for screen readers', () => {
  assert.match(src('shared-components/AuthForm.tsx'), /aria-busy=\{working\}\s+aria-label=\{submitLabel\(intent\)\}/);
  assert.match(src('app/auth/OAuthPage.tsx'), /aria-busy=\{busy\} aria-label="claim"/);
});

test('the username field moves on to the password', () => {
  const form = src('shared-components/AuthForm.tsx');
  const name = form.match(/<input\s+id="auth-name"[\s\S]*?\/>/)?.[0] ?? '';
  assert.match(name, /autoCorrect="off"/);
  assert.match(name, /autoCapitalize="none"/);
  assert.match(name, /enterKeyHint="next"/);
  assert.match(name, /getElementById\('auth-password'\)\?\.focus\(\)/);
  const pass = form.match(/<input\s+id="auth-password"[\s\S]*?\/>/)?.[0] ?? '';
  assert.match(pass, /enterKeyHint="go"/);
});

test('the human check has a fixed slot so the sheet never grows', () => {
  const form = src('shared-components/AuthForm.tsx');
  assert.match(form, /const \[humanSlot\] = useState\(humanOn !== false\);/);
  assert.match(form, /\{humanSlot \? \(\s*<div\s+id="auth-human-slot"[\s\S]*?'relative h-\[65px\] overflow-hidden rounded-\[min\(var\(--r-control\),10px\)\] border'/);
  assert.match(form, /<div className="relative -m-px w-\[calc\(100%\+2px\)\] leading-none">\{human\.widget\}<\/div>\s*<\/div>\s*\) : \(\s*human\.widget\s*\)\}/);
});

test('the sign in sheet waits for the human check config before it opens', () => {
  const dialog = src('shared-components/AuthDialog.tsx');
  assert.match(dialog, /void loadTurnstileConfig\(\);/);
  assert.match(dialog, /return mode && \(human !== undefined \|\| waited\) \? <AuthBox mode=\{mode\} \/> : null;/);
});
