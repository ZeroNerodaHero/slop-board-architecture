import { b64u, type Bytes, cat, L, random, uuid16 } from './codec.ts';
import { del, get, put, putBeside } from './db.ts';
import { SEED_BYTES } from './keys.ts';
import type { SelfRecord } from './keystore.ts';
import { gcmOpen, gcmSeal } from './primitives.ts';

export type DeviceStore = {
  get: <T>(key: string) => Promise<T | undefined>;
  put: (key: string, value: unknown) => Promise<unknown>;
  del: (key: string) => Promise<unknown>;
};

export type DeviceEntry = { accountId: string; kid: string; key: CryptoKey; iv: Bytes; sealed: Bytes };

export const SEED_KEY = 'seed';
export const PREF_KEY = 'pref';

const putSeed = async (entry: DeviceEntry): Promise<void> => {
  const kept = await putBeside<SelfRecord>('device', SEED_KEY, entry, (self) => self.accountId === entry.accountId && b64u.encode(self.kid) === entry.kid);
  if (!kept) throw new Error('no longer wanted');
};

export const deviceStore: DeviceStore = {
  get: <T>(key: string) => get<T>('device', key),
  put: (key, value) => (key === SEED_KEY ? putSeed(value as DeviceEntry) : put('device', key, value)),
  del: (key) => del('device', key)
};

export const deviceAad = (accountId: string): Bytes => cat(L('nodentity/shield/v1/device:'), uuid16(accountId));

export const sealDevice = async (seed: Uint8Array, accountId: string, kid: string): Promise<DeviceEntry> => {
  if (seed.length !== SEED_BYTES) throw new Error('bad seed');
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = random(12);
  return { accountId, kid, key, iv, sealed: await gcmSeal(key, iv, seed, deviceAad(accountId)) };
};

export const rememberSeed = async (seed: Uint8Array, accountId: string, kid: string, s: DeviceStore = deviceStore): Promise<void> => {
  await s.put(SEED_KEY, await sealDevice(seed, accountId, kid));
};

export const forgetDevice = async (s: DeviceStore = deviceStore): Promise<void> => {
  await s.del(SEED_KEY);
};

export const recallSeed = async (accountId: string, kid: string, s: DeviceStore = deviceStore): Promise<Bytes | null> => {
  const entry = await s.get<DeviceEntry>(SEED_KEY);
  if (!entry) return null;
  let seed: Bytes | null = null;
  try {
    if (entry.accountId !== accountId || entry.kid !== kid) throw new Error('not this key');
    seed = await gcmOpen(entry.key, entry.iv, entry.sealed, deviceAad(accountId));
    if (seed.length !== SEED_BYTES) throw new Error('bad seed');
    return seed;
  } catch {
    seed?.fill(0);
    await forgetDevice(s).catch(() => undefined);
    return null;
  }
};

export const hasDeviceSeed = async (accountId: string, kid: string, s: DeviceStore = deviceStore): Promise<boolean> => {
  const entry = await s.get<DeviceEntry>(SEED_KEY);
  return !!entry && entry.accountId === accountId && entry.kid === kid;
};

export const getRememberPref = async (s: DeviceStore = deviceStore): Promise<boolean> => (await s.get<boolean>(PREF_KEY)) !== false;

export const setRememberPref = async (on: boolean, s: DeviceStore = deviceStore): Promise<void> => {
  await s.put(PREF_KEY, on);
  if (!on) await forgetDevice(s);
};

export type DeviceBoot = {
  on: boolean;
  accountId: string;
  kid: string;
  useSeed: (seed: Bytes, kid: string) => Promise<boolean>;
  store?: DeviceStore;
};

export const bootFromDevice = async ({ on, accountId, kid, useSeed, store = deviceStore }: DeviceBoot): Promise<boolean> => {
  if (!on) return false;
  const seed = await recallSeed(accountId, kid, store).catch(() => null);
  if (!seed) return false;
  try {
    if (await useSeed(seed, kid)) return true;
  } catch {
  } finally {
    seed.fill(0);
  }
  await forgetDevice(store).catch(() => undefined);
  return false;
};

export type AfterUnlock = {
  on: boolean;
  pref: boolean;
  seed: Uint8Array;
  accountId: string;
  kid: string;
  store?: DeviceStore;
};

export const rememberAfterUnlock = async ({ on, pref, seed, accountId, kid, store = deviceStore }: AfterUnlock): Promise<boolean> => {
  if (!on) return false;
  try {
    if (pref) {
      await rememberSeed(seed, accountId, kid, store);
      return true;
    }
    await forgetDevice(store);
  } catch {}
  return false;
};
