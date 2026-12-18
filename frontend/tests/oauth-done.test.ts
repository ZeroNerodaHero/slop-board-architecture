import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { afterOauthDone } from '../src/app/auth/oauth-done.ts';

const page = readFileSync(new URL('../src/app/auth/OAuthPage.tsx', import.meta.url), 'utf8');

test('a login that stuck goes back without asking again', async () => {
  let asked = false;
  assert.equal(
    await afterOauthDone(true, async () => {
      asked = true;
      return true;
    }),
    'back'
  );
  assert.equal(asked, false);
});

test('only a 401 after a login means it did not work', async () => {
  assert.equal(await afterOauthDone(false, async () => true), 'failed');
});

test('a server error after a login goes back and asks again quietly', async () => {
  assert.equal(await afterOauthDone(false, async () => false), 'retry');
  assert.match(page, /if \(next === 'retry'\) void reloadMe\(\)/);
});

test('start again on the name picker goes back and opens log in', () => {
  assert.doesNotMatch(page, /to="\/login"/);
  assert.match(page, /id="oauth-restart"[\s\S]*?goBack\(\);\s*openAuthDialog\('login'\);[\s\S]*?start again/);
});

test('home board tiles say 1 thread, not 1 threads', () => {
  const side = readFileSync(new URL('../src/app/home/side.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(side, /board\.threads\} threads/);
  assert.match(side, /counted\(board\.threads, 'thread', 'threads'\)/);
});

test('the home bulletin failure offers try again, not ok', () => {
  const bulletin = readFileSync(new URL('../src/app/home/bulletin.tsx', import.meta.url), 'utf8');
  assert.match(bulletin, /<BoardError id="bulletin-failed"[^>]*onClose=\{source\.retry\} retry \/>/);
});
