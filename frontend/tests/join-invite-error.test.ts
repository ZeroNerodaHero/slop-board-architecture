import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { inviteError } from '../src/app/join/invite-error.ts';

const page = readFileSync(new URL('../src/app/join/JoinPage.tsx', import.meta.url), 'utf8');

test('an invite error names what the visitor can do', () => {
  assert.equal(inviteError(404), 'missing');
  assert.equal(inviteError(401), 'login');
  assert.equal(inviteError(500), 'failed');
  assert.equal(inviteError(undefined), 'failed');
});

test('a logged out visitor gets a log in button, not try again', () => {
  const login = page.slice(page.indexOf("error === 'login'"), page.indexOf("error === 'failed'"));
  assert.ok(login.includes('log in to see this invite'));
  assert.ok(login.includes("openAuthDialog('login')"));
  assert.ok(!login.includes('setTries'));
});

test('the invite preview reloads after logging in', () => {
  assert.match(page, /\}, \[code, tries, me\]\);/);
});
