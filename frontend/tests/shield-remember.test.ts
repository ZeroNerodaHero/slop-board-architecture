import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { b64u, type Bytes, fromHex, sameBytes } from '../src/infra/shield/codec.ts';
import { BASE_STORES, missingStores, neededStores, nextVersion, STORES } from '../src/infra/shield/db.ts';
import { SHIELD_REMEMBER } from '../src/infra/shield/flags.ts';
import type { SelfRecord } from '../src/infra/shield/keystore.ts';
import { type SeedDeps, useSeedWith } from '../src/infra/shield/seed-use.ts';
import {
  bootFromDevice,
  type DeviceEntry,
  type DeviceStore,
  forgetDevice,
  getRememberPref,
  hasDeviceSeed,
  PREF_KEY,
  recallSeed,
  rememberAfterUnlock,
  rememberSeed,
  SEED_KEY,
  setRememberPref
} from '../src/infra/shield/remember.ts';

const U = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'shield-unlock-vectors.json'), 'utf8'));
const seed = fromHex(U.seed_hex);
const account: string = U.account;
const kid: string = U.kid_b64u;
const other = '00000000-0000-4000-8000-000000000001';

type Memory = DeviceStore & { map: Map<string, unknown>; reads: number; writes: number };

const memory = (): Memory => {
  const map = new Map<string, unknown>();
  const m: Memory = {
    map,
    reads: 0,
    writes: 0,
    get: async <T>(key: string) => {
      m.reads++;
      return map.get(key) as T | undefined;
    },
    put: async (key, value) => {
      m.writes++;
      map.set(key, value);
    },
    del: async (key) => {
      m.writes++;
      map.delete(key);
    }
  };
  return m;
};

const entryOf = (m: Memory) => m.map.get(SEED_KEY) as DeviceEntry | undefined;

test('R-1 the flag is on without a vite env', () => {
  assert.equal(SHIELD_REMEMBER, true);
});

test('R-2 remember then recall gives the same 64-byte seed, sealed with a fresh iv each time', async () => {
  const m = memory();
  await rememberSeed(seed, account, kid, m);
  const first = entryOf(m);
  assert.ok(first);
  assert.equal(first.accountId, account);
  assert.equal(first.kid, kid);
  assert.equal(first.iv.length, 12);
  assert.ok(!sameBytes(first.sealed.slice(0, seed.length), seed));
  assert.notEqual(first.sealed.length, seed.length);
  const back = await recallSeed(account, kid, m);
  assert.ok(back);
  assert.equal(back.length, 64);
  assert.ok(sameBytes(back, seed));
  await rememberSeed(seed, account, kid, m);
  const second = entryOf(m);
  assert.ok(second);
  assert.ok(!sameBytes(first.iv, second.iv));
  assert.ok(!sameBytes(first.sealed, second.sealed));
});

test('R-3 the stored key is a non-extractable CryptoKey', async () => {
  const m = memory();
  await rememberSeed(seed, account, kid, m);
  const entry = entryOf(m);
  assert.ok(entry);
  assert.ok(entry.key instanceof CryptoKey);
  assert.equal(entry.key.extractable, false);
  await assert.rejects(crypto.subtle.exportKey('raw', entry.key));
  assert.ok(!Object.values(entry).some((v) => v instanceof Uint8Array && v.length === seed.length && sameBytes(v, seed)));
});

test('R-4 a wrong account or kid gives null and deletes only the seed entry', async () => {
  const m = memory();
  await setRememberPref(true, m);
  await rememberSeed(seed, account, kid, m);
  assert.equal(await recallSeed(other, kid, m), null);
  assert.equal(entryOf(m), undefined);
  assert.equal(m.map.get(PREF_KEY), true);
  await rememberSeed(seed, account, kid, m);
  assert.equal(await recallSeed(account, b64u.encode(new Uint8Array(16)), m), null);
  assert.equal(entryOf(m), undefined);
  assert.equal(m.map.get(PREF_KEY), true);
});

test('R-5 tampered ciphertext gives null, drops the entry, keeps the pref', async () => {
  const m = memory();
  await setRememberPref(false, m);
  await rememberSeed(seed, account, kid, m);
  const entry = entryOf(m);
  assert.ok(entry);
  const sealed = Uint8Array.from(entry.sealed) as Bytes;
  sealed[0] = (sealed[0] ?? 0) ^ 1;
  m.map.set(SEED_KEY, { ...entry, sealed });
  assert.equal(await recallSeed(account, kid, m), null);
  assert.equal(entryOf(m), undefined);
  assert.equal(m.map.get(PREF_KEY), false);
});

test('R-6 the entry is bound to the account by its aad', async () => {
  const m = memory();
  await rememberSeed(seed, account, kid, m);
  const entry = entryOf(m);
  assert.ok(entry);
  m.map.set(SEED_KEY, { ...entry, accountId: other });
  assert.equal(await recallSeed(other, kid, m), null);
  assert.equal(entryOf(m), undefined);
});

test('R-7 boot with the flag on and an entry unlocks with no passkey', async () => {
  const m = memory();
  await rememberSeed(seed, account, kid, m);
  let used: Uint8Array | null = null;
  let passkey = 0;
  const deps = {
    on: true,
    accountId: account,
    kid,
    store: m,
    unlockPasskey: async () => {
      passkey++;
      return false;
    },
    useSeed: async (s: Bytes, k: string) => {
      assert.equal(k, kid);
      used = Uint8Array.from(s);
      return true;
    }
  };
  const unlocked = await bootFromDevice(deps);
  assert.equal(unlocked, true);
  assert.equal(passkey, 0);
  assert.ok(used);
  assert.ok(sameBytes(used, seed));
  assert.ok(entryOf(m));
});

test('R-8 boot with the flag off never touches the store', async () => {
  const m = memory();
  await rememberSeed(seed, account, kid, m);
  m.reads = 0;
  m.writes = 0;
  let called = false;
  const unlocked = await bootFromDevice({
    on: false,
    accountId: account,
    kid,
    store: m,
    useSeed: async () => {
      called = true;
      return true;
    }
  });
  assert.equal(unlocked, false);
  assert.equal(called, false);
  assert.equal(m.reads, 0);
  assert.equal(m.writes, 0);
});

test('R-9 boot falls back when decrypt fails and deletes only the device entry', async () => {
  const m = memory();
  m.map.set(PREF_KEY, true);
  await rememberSeed(seed, account, kid, m);
  const entry = entryOf(m);
  assert.ok(entry);
  const iv = Uint8Array.from(entry.iv) as Bytes;
  iv[0] = (iv[0] ?? 0) ^ 1;
  m.map.set(SEED_KEY, { ...entry, iv });
  let called = false;
  const unlocked = await bootFromDevice({
    on: true,
    accountId: account,
    kid,
    store: m,
    useSeed: async () => {
      called = true;
      return true;
    }
  });
  assert.equal(unlocked, false);
  assert.equal(called, false);
  assert.equal(entryOf(m), undefined);
  assert.equal(m.map.get(PREF_KEY), true);
});

test('R-10 boot with no entry returns false and writes nothing', async () => {
  const m = memory();
  const unlocked = await bootFromDevice({ on: true, accountId: account, kid, store: m, useSeed: async () => true });
  assert.equal(unlocked, false);
  assert.equal(m.writes, 0);
});

test('R-11 a failed unlock from the device seed drops the entry and zeroes the seed', async () => {
  const m = memory();
  await rememberSeed(seed, account, kid, m);
  let held: Uint8Array | null = null;
  const unlocked = await bootFromDevice({
    on: true,
    accountId: account,
    kid,
    store: m,
    useSeed: async (s) => {
      held = s;
      return false;
    }
  });
  assert.equal(unlocked, false);
  assert.equal(entryOf(m), undefined);
  assert.ok(held);
  assert.ok((held as Uint8Array).every((b) => b === 0));
});

test('R-12 the pref defaults on, and turning it off or forgetting drops the entry', async () => {
  const m = memory();
  assert.equal(await getRememberPref(m), true);
  await rememberSeed(seed, account, kid, m);
  assert.equal(await hasDeviceSeed(account, kid, m), true);
  await setRememberPref(false, m);
  assert.equal(await getRememberPref(m), false);
  assert.equal(entryOf(m), undefined);
  await setRememberPref(true, m);
  assert.equal(await getRememberPref(m), true);
  await rememberSeed(seed, account, kid, m);
  await forgetDevice(m);
  assert.equal(entryOf(m), undefined);
  assert.equal(await hasDeviceSeed(account, kid, m), false);
});

test('R-13 after an unlock: flag off writes nothing, pref on seals, pref off forgets', async () => {
  const m = memory();
  assert.equal(await rememberAfterUnlock({ on: false, pref: true, seed, accountId: account, kid, store: m }), false);
  assert.equal(m.reads + m.writes, 0);
  assert.equal(await rememberAfterUnlock({ on: true, pref: true, seed, accountId: account, kid, store: m }), true);
  assert.ok(sameBytes((await recallSeed(account, kid, m)) ?? new Uint8Array(), seed));
  assert.equal(await rememberAfterUnlock({ on: true, pref: false, seed, accountId: account, kid, store: m }), false);
  assert.equal(entryOf(m), undefined);
  const broken: DeviceStore = { get: async () => undefined, put: async () => Promise.reject(new Error('full')), del: async () => undefined };
  assert.equal(await rememberAfterUnlock({ on: true, pref: true, seed, accountId: account, kid, store: broken }), false);
});

const seedDeps = (done: SeedDeps['done'], order: string[]): SeedDeps => ({
  put: async () => Promise.reject(new Error('no put expected')),
  keep: async (_k, accountId) => {
    order.push('keep');
    return { id: 'self', accountId } as SelfRecord;
  },
  ready: async () => {
    order.push('ready');
  },
  now: () => 1767225600000,
  done
});

const current = { user_id: account, name: 'alice', kid, x25519: '', ed25519: '', binding_sig: '', created_ms: 1767225600000 - 86400000 };

test('R-16 an unlock with a seed remembers it after ready, and a failed write never fails the unlock', async () => {
  const m = memory();
  const order: string[] = [];
  const deps = seedDeps(async (s, accountId, k) => {
    order.push('done');
    return rememberAfterUnlock({ on: true, pref: true, seed: s, accountId, kid: k, store: m });
  }, order);
  const out = await useSeedWith(deps, Uint8Array.from(seed), kid, account, current);
  assert.equal(out.result, 'ok');
  assert.deepEqual(order, ['keep', 'ready', 'done']);
  assert.ok(sameBytes((await recallSeed(account, kid, m)) ?? new Uint8Array(), seed));
  const failing = await useSeedWith(
    seedDeps(async () => Promise.reject(new Error('full')), []),
    Uint8Array.from(seed),
    kid,
    account,
    current
  );
  assert.equal(failing.result, 'ok');
  const mismatch: string[] = [];
  const wrong = await useSeedWith(
    seedDeps(async () => mismatch.push('done'), mismatch),
    Uint8Array.from(seed),
    b64u.encode(new Uint8Array(16)),
    account,
    current
  );
  assert.equal(wrong.result, 'mismatch');
  assert.deepEqual(mismatch, []);
});

test('R-14 a short seed is refused', async () => {
  await assert.rejects(rememberSeed(seed.slice(0, 32), account, kid, memory()));
});

test('R-15 the device store is in the schema so wipe clears it', () => {
  assert.ok(STORES.includes('device'));
  assert.ok(STORES.includes('self'));
  assert.ok(!BASE_STORES.includes('device' as never));
});

test('R-17 the schema only grows when needed, so the flag-off build never bumps the version', () => {
  const v1 = ['self', 'peers', 'groupKeys', 'cache', 'seen', 'media'];
  assert.deepEqual(missingStores(v1, false), []);
  assert.equal(nextVersion(1, v1, false), null);
  assert.deepEqual(missingStores(v1, true), ['device']);
  assert.equal(nextVersion(1, v1, true), 2);
  assert.equal(nextVersion(2, [...v1, 'device'], true), null);
  assert.equal(nextVersion(2, [...v1, 'device'], false), null);
  assert.deepEqual(missingStores([], false), v1);
  assert.deepEqual(neededStores(true), STORES);
  assert.deepEqual(neededStores(false), BASE_STORES);
});

test('R-18 the remember check is just the checkbox and label, and the warning is gone everywhere', () => {
  const shield = (f: string) => fs.readFileSync(path.join(import.meta.dirname, '../src/shared-components/shield', f), 'utf8');
  const check = shield('RememberCheck.tsx');
  const body = check.slice(check.indexOf('export function RememberCheck'));
  assert.match(check, /export const REMEMBER_LABEL = 'remember passkey';/);
  assert.doesNotMatch(check, /REMEMBER_WARNING/);
  assert.doesNotMatch(body, /REMEMBER_WARNING|aria-describedby|-hint|<p\b/);
  assert.doesNotMatch(check, /REMEMBER_SLOT|h-16|flex-col gap-1/);
  assert.match(body, /<label htmlFor=\{id\} className=\{cn\('relative flex shrink-0 items-center gap-2 text-sm font-semibold text-textPrimary', className\)\}>/);
  assert.match(body, /\{REMEMBER_LABEL\}/);
  assert.doesNotMatch(shield('ShieldSettingsSection.tsx'), /REMEMBER_WARNING|shield-remember-hint/);
  for (const f of ['ShieldUnlockSheet.tsx', 'ShieldSetupModal.tsx']) assert.doesNotMatch(shield(f), /REMEMBER_WARNING|REMEMBER_SLOT/, f);
});
