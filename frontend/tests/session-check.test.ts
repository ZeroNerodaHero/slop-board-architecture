import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { chatErrorAction, sessionGoneWith, shieldAuthLost } from '../src/infra/session-check.ts';

const src = (rel: string) => fs.readFileSync(path.join(import.meta.dirname, '..', 'src', rel), 'utf8');

class Http extends Error {
  status: number;
  constructor(status: number) {
    super('http ' + status);
    this.status = status;
  }
}
const statusOf = (err: unknown) => (err instanceof Http ? err.status : null);

test('S-1 a missing channel or bad name only hangs up the chat', () => {
  for (const e of ['no such channel', 'not a server', 'that name is reserved', 'bad name']) assert.equal(chatErrorAction(e), 'hang-up');
});

test('S-2 a refused login asks the server whether the session is gone', () => {
  assert.equal(chatErrorAction('log in to talk'), 'recheck');
});

test('S-3 rate limits do nothing to the session', () => {
  for (const e of ['slow down', 'timed out', 'cooldown', 'you are banned from this chat']) assert.equal(chatErrorAction(e), 'none');
});

test('S-4 the session is gone only when /api/me answers 401 or no name', async () => {
  assert.equal(await sessionGoneWith(async () => ({ name: 'ann' }), statusOf), false);
  assert.equal(await sessionGoneWith(async () => ({ name: null }), statusOf), true);
  assert.equal(await sessionGoneWith(async () => null, statusOf), false);
  assert.equal(await sessionGoneWith(async () => Promise.reject(new Http(401)), statusOf), true);
  assert.equal(await sessionGoneWith(async () => Promise.reject(new Http(500)), statusOf), false);
  assert.equal(await sessionGoneWith(async () => Promise.reject(new Http(502)), statusOf), false);
  assert.equal(await sessionGoneWith(async () => Promise.reject(new TypeError('failed to fetch')), statusOf), false);
});

test('S-5 a shield 401 forgets only when the session is really gone', async () => {
  let asked = 0;
  const gone = (v: boolean) => async () => {
    asked++;
    return v;
  };
  assert.equal(await shieldAuthLost(401, gone(true)), true);
  assert.equal(await shieldAuthLost(401, gone(false)), false);
  assert.equal(asked, 2);
  assert.equal(await shieldAuthLost(500, gone(true)), false);
  assert.equal(await shieldAuthLost(null, gone(true)), false);
  assert.equal(asked, 2);
});

test('S-6 chat errors never call forgetMe directly, and a shield 401 rechecks the session', () => {
  const chat = src('infra/atoms/chat-atoms.ts');
  assert.doesNotMatch(chat, /forgetMe\(\)/);
  assert.match(chat, /chatErrorAction\(error\)/);
  assert.match(chat, /signOutIfGone\(\)/);
  const shield = src('infra/atoms/shield-atoms.ts');
  assert.match(shield, /shieldAuthLost\(err instanceof ApiError \? err.status : null, signOutIfGone\)/);
  assert.doesNotMatch(shield, /err\.status === 401\) await forget/);
});
