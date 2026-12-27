import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';

import { derive, importEd25519, importX25519 } from '../src/infra/shield/keys.ts';
import { cryptoKeySigner, ephemeral, sharedWith, verifySig } from '../src/infra/shield/primitives.ts';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const BOTH_ZERO = 'barely float industry interest innocent fragile soon flash afraid document ride cheap';
const PKCS8_HEAD = 16;
const keys = derive(BOTH_ZERO, ACCOUNT);
const real = crypto.subtle.importKey.bind(crypto.subtle) as (...args: unknown[]) => Promise<CryptoKey>;
const refused = () => Promise.reject(new DOMException('Data provided to an operation does not meet requirements', 'DataError'));

const engine = (refuses: (format: string, raw: Uint8Array) => boolean) => {
  const asked: string[] = [];
  mock.method(crypto.subtle, 'importKey', (...args: unknown[]) => {
    const format = args[0] as string;
    asked.push(format);
    return refuses(format, args[1] as Uint8Array) ? refused() : real(...args);
  });
  return asked;
};
const webkitOnLinux = (format: string, raw: Uint8Array) => format === 'pkcs8' && raw[PKCS8_HEAD] === 0;

afterEach(() => mock.restoreAll());

test('both private keys of the test account begin with a zero byte', () => {
  assert.deepEqual([keys.xsk[0], keys.edSeed[0]], [0, 0]);
});

test('an engine that refuses a private key with a leading zero still opens the account', async () => {
  engine(webkitOnLinux);
  const [x, ed] = await Promise.all([importX25519(keys.xsk), importEd25519(keys.edSeed)]);
  const me = cryptoKeySigner({ userId: ACCOUNT, kid: keys.kid, xpk: keys.xpk, edpk: keys.edpk, x, ed });
  const other = ephemeral();
  assert.deepEqual(await me.dh(other.pk), sharedWith(other.sk, keys.xpk));
  const message = new TextEncoder().encode('hello');
  assert.ok(verifySig(await me.sign(message), message, keys.edpk));
});

test('a key let in the second way cannot be read out either, and does one job', async () => {
  engine(webkitOnLinux);
  const [x, ed] = await Promise.all([importX25519(keys.xsk), importEd25519(keys.edSeed)]);
  assert.deepEqual([x.type, x.extractable, x.usages], ['private', false, ['deriveBits']]);
  assert.deepEqual([ed.type, ed.extractable, ed.usages], ['private', false, ['sign']]);
  for (const key of [x, ed]) for (const format of ['pkcs8', 'jwk'] as const) await assert.rejects(crypto.subtle.exportKey(format, key), { name: 'InvalidAccessError' });
});

test('an engine that takes the key is asked once', async () => {
  const asked = engine(() => false);
  await importX25519(keys.xsk);
  await importEd25519(keys.edSeed);
  assert.deepEqual(asked, ['pkcs8', 'pkcs8']);
});

test('a key no engine takes is still an error', async () => {
  engine(() => true);
  await assert.rejects(importX25519(keys.xsk), { name: 'DataError' });
  await assert.rejects(importEd25519(keys.edSeed), { name: 'DataError' });
});
