import { atom } from 'jotai';

import { api, ApiError, messageOf, type ShieldConfig, type ShieldKey, type ShieldMe } from '@/infra/api';
import { meAtom, myIdAtom, onAccountLeft, sameAccount, signOutIfGone } from '@/infra/atoms/auth-atoms';
import { isWriterChanged } from '@/infra/page-account';
import { rtIdentify } from '@/infra/rt/client';
import { b64u } from '@/infra/shield/codec';
import { dropOpened } from '@/infra/shield/db';
import { forgetBooks } from '@/infra/shield/dm-store';
import { SHIELD_REMEMBER } from '@/infra/shield/flags';
import { countLock, lastLockStands, noLockSince, onLockElsewhere, tellLock, unlockBegins } from '@/infra/shield/lock-mark';
import { deriveFromSeed, seedOf } from '@/infra/shield/keys';
import { leftCleared } from '@/infra/shield/leave-mark';
import { canLinkPhones, forgetUnstored, keepSelf, loadSelf, type SelfRecord, seedFromLink, setCanLinkPhones, signerOf, storageKind, storeLink, wipe } from '@/infra/shield/keystore';
import { addPasskey, forgetPasskey, type PasskeyFailure, PasskeyError, unlockWithPasskey } from '@/infra/shield/passkey';
import { normalize, validate } from '@/infra/shield/phrase';
import type { Signer } from '@/infra/shield/primitives';
import { receiveSeed } from '@/infra/shield/link';
import { bootFromDevice, getRememberPref, hasDeviceSeed, rememberAfterUnlock, rememberSeed, setRememberPref } from '@/infra/shield/remember';
import { forgetSealed } from '@/infra/sealed-urls';
import { shieldAuthLost } from '@/infra/session-check';
import { type SeedDeps, type SeedResult, useSeedWith } from '@/infra/shield/seed-use';
import {
  loadShieldPasskeys,
  shieldAsks,
  shieldConfigAtom,
  shieldLocksAtom,
  shieldMeAtom,
  shieldMissed,
  shieldPasskeysAtom,
  type ShieldState,
  shieldStateAtom,
  shieldTurns,
  shieldWait
} from '@/infra/atoms/shield-state';
import { store } from '@/infra/store';

export const shieldStorageAtom = atom<'device' | 'basic' | null>(null);
export const shieldCanLinkAtom = atom(canLinkPhones());
export const shieldBusyAtom = atom(false);
export const shieldErrorAtom = atom('');
export const shieldRememberAtom = atom(true);
export const shieldRememberedAtom = atom(false);

let signer: Signer | null = null;
let cacheKey: CryptoKey | null = null;
let loading: { id: string | null; work: Promise<void> } | null = null;
let pressed = false;
let unlocks = 0;

export const shieldSigner = () => signer;
export const shieldCacheKey = () => cacheKey;

const supported = () => typeof indexedDB !== 'undefined' && typeof crypto !== 'undefined' && !!crypto.subtle;

const setReady = async (record: SelfRecord, still = () => true): Promise<boolean> => {
  const opened = await signerOf(record);
  if (!still()) return false;
  signer = opened;
  cacheKey = record.cache;
  pressed = false;
  store.set(shieldStorageAtom, storageKind(record));
  store.set(shieldStateAtom, 'ready');
  return true;
};

const drop = async (owner?: string) => {
  signer = null;
  cacheKey = null;
  forgetBooks();
  store.set(shieldStorageAtom, null);
  if (SHIELD_REMEMBER) store.set(shieldRememberedAtom, false);
  await wipe(owner);
};

const forget = async (state: ShieldState, owner?: string) => {
  const dropped = drop(owner);
  store.set(shieldStateAtom, state);
  await dropped;
};

const failed = async (err: unknown, same = sameAccount(), still = () => true) => {
  if (!same()) return;
  if (await shieldAuthLost(err instanceof ApiError ? err.status : null, signOutIfGone)) {
    rtIdentify();
    await forget('hidden');
  }
  if (same() && still()) store.set(shieldErrorAtom, err instanceof Error ? messageOf(err) : 'something broke');
};

const over = (same: () => boolean) => {
  if (same()) store.set(shieldBusyAtom, false);
};

onAccountLeft(() => {
  store.set(shieldErrorAtom, '');
  store.set(shieldBusyAtom, false);
});

const loadRemember = async (myId: string, kid: string | null) => {
  store.set(shieldRememberAtom, await getRememberPref().catch(() => true));
  store.set(shieldRememberedAtom, !!kid && (await hasDeviceSeed(myId, kid).catch(() => false)));
};

const fromDevice = (myId: string, kid: string, stale: boolean, still: () => boolean): Promise<boolean> =>
  bootFromDevice({
    on: SHIELD_REMEMBER,
    accountId: myId,
    kid,
    useSeed: async (seed, expect) => {
      if (!still()) return false;
      if (stale) await drop();
      return (await useSeed(seed, expect, still)) === 'ok';
    }
  });

async function load(known?: ShieldConfig, readBefore?: string): Promise<void> {
  const me = store.get(meAtom);
  const myId = store.get(myIdAtom);
  if (!me || !myId) {
    store.set(shieldStateAtom, 'hidden');
    return;
  }
  const still = noLockSince();
  const left = () => store.get(myIdAtom) !== myId;
  let config = known;
  try {
    config ??= await api.shieldConfig(shieldWait());
  } catch (err) {
    if (!left()) shieldMissed(err);
    return;
  }
  if (left()) return;
  store.set(shieldConfigAtom, config);
  if (!config?.enabled?.keys || !config.allowed) {
    shieldAsks.stop();
    store.set(shieldStateAtom, 'hidden');
    return;
  }
  if (!supported()) {
    shieldAsks.stop();
    store.set(shieldStateAtom, 'unsupported');
    return;
  }
  const from = unlocks;
  const was = signer;
  const newsElsewhere = () => !still() || unlocks !== from;
  const changed = () => newsElsewhere() || signer !== was;
  let info: ShieldMe;
  try {
    info = await api.shieldMe(shieldWait());
  } catch (err) {
    if (!left() && !shieldMissed(err)) await failed(err);
    return;
  }
  if (left()) return;
  shieldAsks.stop();
  const cleared = leftCleared();
  if (cleared && !(await cleared)) throw new Error('not cleared yet');
  if (left()) return;
  if (changed()) return load(config);
  store.set(shieldMeAtom, info);
  if (SHIELD_REMEMBER) await loadRemember(myId, info.key?.kid ?? null);
  const local = await loadSelf().catch(() => undefined);
  if (left()) return;
  if (changed()) return load(config);
  if (local && local.accountId !== myId) {
    await forget('hidden');
  }
  const mine = local && local.accountId === myId ? local : undefined;
  const kid = mine && b64u.encode(mine.kid);
  if (kid && kid !== info.key?.kid && kid !== readBefore) return load(config, kid);
  if (!info.key) {
    if (mine || signer) await forget('off');
    else store.set(shieldStateAtom, 'off');
    return;
  }
  if (mine && kid === info.key.kid) {
    if (await setReady(mine, () => !changed() && !left())) return;
    if (left()) return;
    return load(config);
  }
  const wanted = info.key.kid;
  const fits = () => !newsElsewhere() && (!signer || signer === was || b64u.encode(signer.kid) === wanted);
  if (SHIELD_REMEMBER && (await fromDevice(myId, wanted, !!mine, fits)) && fits()) return;
  if (left()) return;
  if (changed()) return load(config);
  if (mine) await forget('locked');
  else if (signer) lockHere();
  else store.set(shieldStateAtom, 'locked');
}

export function loadShield(known?: ShieldConfig): Promise<void> {
  const id = store.get(myIdAtom);
  if (loading?.id === id) return loading.work;
  const work: Promise<void> = load(known)
    .catch(() => {
      if (store.get(myIdAtom) === id) store.set(shieldStateAtom, 'hidden');
    })
    .finally(() => {
      if (loading?.work === work) loading = null;
    });
  loading = { id, work };
  return shieldTurns(work);
}

const busy = async <T>(work: (same: () => boolean, still: () => boolean) => Promise<T>): Promise<T | null> => {
  const same = sameAccount();
  const still = noLockSince();
  store.set(shieldBusyAtom, true);
  store.set(shieldErrorAtom, '');
  try {
    return await work(same, still);
  } catch (err) {
    await failed(err, same, still);
    return null;
  } finally {
    over(same);
  }
};

const remembered = async (seed: Uint8Array, accountId: string, kid: string, still: () => boolean) => {
  const kept = await rememberAfterUnlock({ on: SHIELD_REMEMBER, pref: store.get(shieldRememberAtom), seed, accountId, kid });
  if (SHIELD_REMEMBER && still()) store.set(shieldRememberedAtom, kept);
};

const takeKey = (key: ShieldKey | null) => store.set(shieldMeAtom, { ...(store.get(shieldMeAtom) ?? { history: [], logins: 1 }), key });

const keyAfterLock = (key: ShieldKey) => {
  takeKey(key);
  if (store.get(shieldStateAtom) === 'off') store.set(shieldStateAtom, 'locked');
  if (signer && b64u.encode(signer.kid) !== key.kid) void loadShield(store.get(shieldConfigAtom) ?? undefined);
};

const seedDeps = (same: () => boolean, still: () => boolean): SeedDeps => {
  let made: ShieldKey | null = null;
  const wanted = () => same() && still();
  const stillHere = () => {
    if (!same()) throw new Error('account changed');
    if (still()) return;
    if (made) keyAfterLock(made);
    throw new Error('locked since');
  };
  return {
    put: async (body) => {
      const answer = await api.putShieldKeys(body);
      made = answer.key;
      stillHere();
      return answer;
    },
    keep: async (k, id, at, s) => {
      stillHere();
      unlockBegins();
      const record = await keepSelf(k, id, at, s, undefined, wanted);
      if (!same() && store.get(myIdAtom) !== id) await wipe(id);
      stillHere();
      return record;
    },
    ready: async (record) => {
      await setReady(record, wanted);
      stillHere();
    },
    now: Date.now,
    done: async (seed, accountId, kid) => {
      stillHere();
      if (SHIELD_REMEMBER) await remembered(seed, accountId, kid, wanted);
      if (wanted()) tellLock('open');
    }
  };
};

const useSeed = async (seed: Uint8Array, expectKid: string | null, still: () => boolean): Promise<SeedResult> => {
  const myId = store.get(myIdAtom);
  if (!myId) return 'bad';
  const same = sameAccount();
  const { result, key } = await useSeedWith(seedDeps(same, still), seed, expectKid, myId, store.get(shieldMeAtom)?.key ?? null);
  if (result === 'ok' && same()) takeKey(key);
  return result;
};

const useWords = async (phrase: string, expectKid: string | null, still: () => boolean): Promise<SeedResult> => {
  if (!store.get(myIdAtom) || !validate(phrase)) return 'bad';
  const seed = seedOf(normalize(phrase));
  try {
    return await useSeed(seed, expectKid, still);
  } finally {
    seed.fill(0);
  }
};

export type PasskeyUnlock = 'ok' | PasskeyFailure;

export const loadPasskeys = loadShieldPasskeys;

export type PasskeyTry = { result: PasskeyUnlock; cred: string | null };

const tryPasskey = async (): Promise<PasskeyTry> => {
  const myId = store.get(myIdAtom);
  const config = store.get(shieldConfigAtom);
  const current = store.get(shieldMeAtom)?.key?.kid ?? null;
  if (!myId || !config?.rp_id || !current) return { result: 'unsupported', cred: null };
  const same = sameAccount();
  const still = noLockSince();
  store.set(shieldBusyAtom, true);
  store.set(shieldErrorAtom, '');
  try {
    const list = (await loadShieldPasskeys()) ?? [];
    const { row, seed } = await unlockWithPasskey(list, myId, config.rp_id);
    try {
      if (row.kid !== current) return { result: 'stale', cred: row.cred_hash };
      const result = await useSeed(seed, current, still);
      if (result !== 'ok') return { result: result === 'mismatch' ? 'stale' : 'gcm', cred: row.cred_hash };
      void api.usedShieldPasskey(row.cred_hash).catch(() => undefined);
      return { result: 'ok', cred: row.cred_hash };
    } finally {
      seed.fill(0);
    }
  } catch (err) {
    if (err instanceof PasskeyError) return { result: err.why, cred: err.cred };
    await failed(err, same, still);
    return { result: still() ? 'unsupported' : 'cancelled', cred: null };
  } finally {
    over(same);
  }
};

export const unlockPasskey = (): Promise<PasskeyTry> => shieldTurns(tryPasskey());

export const addShieldPasskey = async (phrase?: string): Promise<PasskeyUnlock> => {
  const myId = store.get(myIdAtom);
  const me = store.get(meAtom);
  const config = store.get(shieldConfigAtom);
  const kid = store.get(shieldMeAtom)?.key?.kid;
  if (!myId || !me || !config?.rp_id || !kid || store.get(shieldStateAtom) !== 'ready') return 'unsupported';
  const same = sameAccount();
  const still = noLockSince();
  store.set(shieldBusyAtom, true);
  store.set(shieldErrorAtom, '');
  let seed: Uint8Array | null = null;
  try {
    seed = phrase && validate(phrase) ? seedOf(normalize(phrase)) : await seedFromLink(await loadSelf());
    if (!seed) return 'none';
    if (b64u.encode(deriveFromSeed(seed, myId).kid) !== kid) return 'stale';
    const existing = ((await loadShieldPasskeys()) ?? []).map((p) => p.cred_id);
    const body = await addPasskey({ seed, accountId: myId, name: me, kid: b64u.decode(kid), rpId: config.rp_id, existing });
    if (!same()) return 'cancelled';
    const { passkey } = await api.addShieldPasskey(body);
    if (!same()) return 'cancelled';
    store.set(shieldPasskeysAtom, [...(store.get(shieldPasskeysAtom) ?? []).filter((p) => p.cred_hash !== passkey.cred_hash), passkey]);
    if (phrase) await storeLink(seed).catch(() => undefined);
    return 'ok';
  } catch (err) {
    if (err instanceof PasskeyError) return err.why;
    const changed = err instanceof ApiError && isWriterChanged(err.data);
    if (err instanceof ApiError && err.status === 409 && !changed) return err.message === 'keys changed' ? 'stale' : 'already';
    await failed(err, same, still);
    return changed || !same() || !still() ? 'cancelled' : 'unsupported';
  } finally {
    seed?.fill(0);
    over(same);
  }
};

export const renameShieldPasskey = (cred: string, label: string) =>
  busy(async (same) => {
    const { passkey } = await api.renameShieldPasskey(cred, label);
    if (!same()) return null;
    store.set(shieldPasskeysAtom, (store.get(shieldPasskeysAtom) ?? []).map((p) => (p.cred_hash === cred ? passkey : p)));
    return passkey;
  });

export const removeShieldPasskey = (cred: string) =>
  busy(async (same) => {
    const row = (store.get(shieldPasskeysAtom) ?? []).find((p) => p.cred_hash === cred);
    await api.removeShieldPasskey(cred);
    if (!same()) return null;
    store.set(shieldPasskeysAtom, (store.get(shieldPasskeysAtom) ?? []).filter((p) => p.cred_hash !== cred));
    const rpId = store.get(shieldConfigAtom)?.rp_id;
    if (row && rpId) forgetPasskey(rpId, row.cred_id);
    return true;
  });

const tryLink = async (payload: Uint8Array): Promise<'ok' | 'bad' | 'stale'> => {
  const myId = store.get(myIdAtom);
  if (!myId || store.get(shieldStateAtom) !== 'locked') return 'bad';
  const same = sameAccount();
  const still = noLockSince();
  store.set(shieldBusyAtom, true);
  try {
    return await receiveSeed(seedDeps(same, still), payload, myId, store.get(shieldMeAtom)?.key ?? null);
  } catch (err) {
    await failed(err, same, still);
    return 'bad';
  } finally {
    over(same);
  }
};

export const unlockWithLink = (payload: Uint8Array): Promise<'ok' | 'bad' | 'stale'> => shieldTurns(tryLink(payload));

export type GiveSeed = { seed: Uint8Array; kid: Uint8Array; createdMs: number };

const giveSeedOf = (seed: Uint8Array): GiveSeed | 'stale' => {
  const myId = store.get(myIdAtom);
  const key = store.get(shieldMeAtom)?.key;
  if (!myId || !key || store.get(shieldStateAtom) !== 'ready') return 'stale';
  const derived = deriveFromSeed(seed, myId);
  const kid = derived.kid;
  derived.xsk.fill(0);
  derived.edSeed.fill(0);
  derived.cacheKey.fill(0);
  if (b64u.encode(kid) !== key.kid) return 'stale';
  return { seed, kid, createdMs: key.created_ms };
};

export const seedFromCopy = async (): Promise<GiveSeed | null> => {
  const seed = await seedFromLink(await loadSelf().catch(() => undefined));
  if (!seed) return null;
  const got = giveSeedOf(seed);
  if (got === 'stale') {
    seed.fill(0);
    return null;
  }
  return got;
};

export const seedFromPasskey = async (): Promise<GiveSeed | PasskeyFailure> => {
  const myId = store.get(myIdAtom);
  const rpId = store.get(shieldConfigAtom)?.rp_id;
  if (!myId || !rpId) return 'unsupported';
  const same = sameAccount();
  const still = noLockSince();
  try {
    const { row, seed } = await unlockWithPasskey((await loadShieldPasskeys()) ?? [], myId, rpId);
    const got = giveSeedOf(seed);
    if (got === 'stale') {
      seed.fill(0);
      return 'stale';
    }
    if (!same()) {
      seed.fill(0);
      return 'cancelled';
    }
    void api.usedShieldPasskey(row.cred_hash).catch(() => undefined);
    await storeLink(seed).catch(() => undefined);
    return got;
  } catch (err) {
    if (err instanceof PasskeyError) return err.why;
    await failed(err, same, still);
    return same() && still() ? 'unsupported' : 'cancelled';
  }
};

export const seedFromWords = async (phrase: string): Promise<GiveSeed | 'bad' | 'stale'> => {
  if (!validate(phrase)) return 'bad';
  const seed = seedOf(normalize(phrase));
  const got = giveSeedOf(seed);
  if (got === 'stale') {
    seed.fill(0);
    return 'stale';
  }
  await storeLink(seed).catch(() => undefined);
  return got;
};

export const hasLinkCopy = async (): Promise<boolean> => !!(await loadSelf().catch(() => undefined))?.link;

export const setLinkPhones = async (on: boolean) => {
  await setCanLinkPhones(on);
  store.set(shieldCanLinkAtom, on);
};

export const confirmSetup = (phrase: string) => shieldTurns(busy((_, still) => useWords(phrase, null, still)));

export const unlockShield = (phrase: string) => shieldTurns(busy((_, still) => useWords(phrase, store.get(shieldMeAtom)?.key?.kid ?? null, still)));

export const resetShield = (phrase: string) => busy((_, still) => useWords(phrase, null, still));

const lockHere = () => {
  pressed = true;
  signer = null;
  cacheKey = null;
  forgetUnstored();
  forgetBooks();
  store.set(shieldStorageAtom, null);
  if (SHIELD_REMEMBER) store.set(shieldRememberedAtom, false);
  store.set(shieldStateAtom, 'locked');
  store.set(shieldLocksAtom, (n) => n + 1);
  forgetSealed();
};

export const lockShield = () =>
  busy(async () => {
    countLock();
    const wiped = wipe();
    tellLock('locked');
    lockHere();
    await wiped;
  });

const waits = () => pressed || store.get(shieldStateAtom) === 'locked';

const openAgain = async () => {
  const myId = store.get(myIdAtom);
  const unlocked = noLockSince();
  const still = () => waits() && unlocked() && store.get(myIdAtom) === myId;
  const local = await loadSelf().catch(() => undefined);
  const kid = store.get(shieldMeAtom)?.key?.kid;
  if (!still() || !myId || (local && local.accountId !== myId)) return;
  if (!local) {
    const copied = SHIELD_REMEMBER && !!kid && (await hasDeviceSeed(myId, kid).catch(() => false));
    if (copied && still()) await fromDevice(myId, kid, false, unlocked);
  } else if (b64u.encode(local.kid) === kid) await setReady(local, still);
  else await loadShield(store.get(shieldConfigAtom) ?? undefined);
};

onLockElsewhere((change) => {
  if (change === 'open') {
    unlocks++;
    if (waits()) void shieldTurns(openAgain());
    return;
  }
  forgetUnstored();
  if (signer || store.get(shieldStateAtom) === 'ready') lockHere();
  else if (loading || shieldAsks.missing()) pressed = true;
  void dropOpened(lastLockStands()).catch(() => undefined);
});

let lastId = store.get(myIdAtom);
store.sub(myIdAtom, () => {
  const id = store.get(myIdAtom);
  if (id === lastId) return;
  const was = lastId;
  lastId = id;
  if (was && was !== id) {
    pressed = false;
    void forget('hidden', was);
  }
});
export const setShieldRemember = async (on: boolean): Promise<void> => {
  if (!SHIELD_REMEMBER) return;
  store.set(shieldRememberAtom, on);
  await setRememberPref(on).catch(() => undefined);
  if (!on) {
    store.set(shieldRememberedAtom, false);
    return;
  }
  if (store.get(shieldStateAtom) !== 'ready') return;
  const record = await loadSelf().catch(() => undefined);
  const seed = await seedFromLink(record);
  if (!record || !seed) return;
  try {
    if (!store.get(shieldRememberAtom) || store.get(shieldStateAtom) !== 'ready') return;
    await rememberSeed(seed, record.accountId, b64u.encode(record.kid));
    if (store.get(shieldStateAtom) === 'ready') store.set(shieldRememberedAtom, true);
  } catch {
  } finally {
    seed.fill(0);
  }
};

