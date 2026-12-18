import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../src');
const src = (file: string) => readFileSync(join(root, file), 'utf8');

test('a bare oauth page goes home instead of waiting forever', () => {
  const page = src('app/auth/OAuthPage.tsx');
  assert.match(page, /if \(pick !== null\) return <PickName \/>;\s*if \(done === null\) return <Navigate to="\/" replace \/>;/);
});

test('a login that left you logged out shows the error', () => {
  const page = src('app/auth/OAuthPage.tsx');
  assert.match(page, /await afterOauthDone\(!!store\.get\(meAtom\), sessionGone\)/);
  assert.match(page, /if \(next === 'failed'\) return setFailed\(true\);/);
  assert.match(page, /if \(error !== null \|\| failed\) \{/);
});

test('back to log in returns to your page and opens the login dialog', () => {
  const page = src('app/auth/OAuthPage.tsx');
  assert.match(page, /onClick=\{\(\) => \{\s*goBack\(\);\s*openAuthDialog\('login'\);\s*\}\}\s*>\s*back to log in/);
  assert.doesNotMatch(page, /to="\/login"[^>]*>\s*back to log in/);
});

test('the new name box is not filled by password managers and the tab is named', () => {
  const page = src('app/auth/OAuthPage.tsx');
  assert.match(page, /id="oauth-name"[\s\S]*?autoComplete="off"/);
  assert.match(page, /useTabTitle\(/);
});

test('escape in the rail keeps focus on you without reopening', () => {
  const panel = src('shared-components/UserPanel.tsx');
  assert.match(panel, /parked\.current = true;\s*closeFriends\(\);/);
  assert.match(panel, /if \(parked\.current\) \{\s*panel\.current\?\.querySelector<HTMLElement>\('#you'\)\?\.focus\(\);\s*return;\s*\}/);
  assert.match(panel, /function stayOpen\(\) \{\s*if \(parked\.current\) return;/);
  assert.match(panel, /e\.target\.id === 'you' && e\.relatedTarget\) parked\.current = false;/);
});
