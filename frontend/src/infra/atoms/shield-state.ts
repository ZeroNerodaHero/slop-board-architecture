import { atom } from 'jotai';

import { api, quietly, type RequestOptions, type ShieldConfig, type ShieldMe, type ShieldPasskey } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { Stay } from '@/infra/ask-beside';
import { myIdAtom, sameAccount } from '@/infra/atoms/auth-atoms';
import { onEvents } from '@/infra/events';
import { askOnOpen, type LogoutWarning, logoutWarningFrom } from '@/infra/shield/unlock-logic';
import { store } from '@/infra/store';

export type ShieldState = 'hidden' | 'unsupported' | 'off' | 'locked' | 'ready';

export const shieldConfigAtom = atom<ShieldConfig | null>(null);
export const shieldMeAtom = atom<ShieldMe | null>(null);
export const shieldStateAtom = atom<ShieldState>('hidden');
export const shieldLocksAtom = atom(0);
export const logoutWarningAtom = atom(false);
export const shieldDmsAtom = atom((get) => {
  const config = get(shieldConfigAtom);
  const state = get(shieldStateAtom);
  return !!config?.enabled.dms && config.allowed && state !== 'hidden';
});

export const shieldOptinAtom = atom((get) => get(shieldDmsAtom) && !!get(shieldConfigAtom)?.enabled.optin);

export const shieldPasskeysOnAtom = atom((get) => {
  const config = get(shieldConfigAtom);
  return !!config?.enabled.keys && !!config.enabled.passkeys && !!config.allowed;
});
export const shieldLinkOnAtom = atom((get) => {
  const config = get(shieldConfigAtom);
  return !!config?.enabled.keys && !!config.enabled.link && !!config.allowed;
});
export const shieldUnlockOnAtom = atom((get) => get(shieldPasskeysOnAtom) || get(shieldLinkOnAtom));

export type ShieldMark = 'none' | 'unknown' | 'off' | 'locked' | 'on';

export const shieldMarkAtom = atom((get): ShieldMark => {
  const config = get(shieldConfigAtom);
  const state = get(shieldStateAtom);
  if (config && (!config.enabled.keys || !config.allowed)) return 'none';
  if (state === 'unsupported') return 'off';
  if (state === 'hidden' || !get(shieldMeAtom)) return 'unknown';
  return state === 'ready' ? 'on' : state;
});

export const shieldPasskeysAtom = atom<ShieldPasskey[] | null>(null);
export const unlockSheetAtom = atom(false);
export const logoutToastAtom = atom('');

let passkeysAsked: Promise<ShieldPasskey[] | null> | null = null;

export function loadShieldPasskeys(): Promise<ShieldPasskey[] | null> {
  if (!store.get(shieldPasskeysOnAtom)) {
    store.set(shieldPasskeysAtom, null);
    return Promise.resolve(null);
  }
  if (passkeysAsked) return passkeysAsked;
  const id = store.get(myIdAtom);
  const asked: Promise<ShieldPasskey[] | null> = api
    .shieldPasskeys()
    .then((r) => {
      if (store.get(myIdAtom) !== id) return null;
      store.set(shieldPasskeysAtom, r.passkeys);
      return r.passkeys;
    })
    .catch(() => store.get(shieldPasskeysAtom))
    .finally(() => {
      if (passkeysAsked === asked) passkeysAsked = null;
    });
  passkeysAsked = asked;
  return asked;
}

export const openUnlockSheet = () => {
  if (store.get(shieldUnlockOnAtom) && store.get(shieldStateAtom) === 'locked') store.set(unlockSheetAtom, true);
};

export const openWordsSheet = () => {
  if (store.get(shieldStateAtom) === 'locked') store.set(unlockSheetAtom, true);
};

export const closeUnlockSheet = () => store.set(unlockSheetAtom, false);

export const shieldSetupAtom = atom<{ reset: boolean } | null>(null);
export const shieldOfferAtom = atom<string | null>(null);

export const openShieldSetup = (reset = false) => {
  if (!store.get(shieldSetupAtom)) store.set(shieldSetupAtom, { reset });
};

export const closeShieldSetup = () => store.set(shieldSetupAtom, null);

store.sub(shieldStateAtom, () => {
  const state = store.get(shieldStateAtom);
  if (state !== 'locked' && state !== 'ready') closeUnlockSheet();
});

let askedFor: string | null = null;

export const askUnlockOnOpen = (chat: string | null) => {
  const ask = {
    unlockOn: store.get(shieldUnlockOnAtom),
    state: store.get(shieldStateAtom),
    chat,
    asked: askedFor
  };
  if (!askOnOpen(ask)) return;
  askedFor = ask.chat;
  openUnlockSheet();
};

export const forgetUnlockAsk = (chat: string) => {
  if (askedFor === chat) askedFor = null;
};

onEvents((event) => {
  if (event.type === 'shield_unlock' && event.what === 'passkeys') void loadShieldPasskeys();
});

const turning = new Set<Promise<unknown>>();
const onTurned = new Set<() => void>();

export function shieldTurns<T>(work: Promise<T>): Promise<T> {
  const over = () => {
    turning.delete(work);
    for (const run of onTurned) run();
  };
  turning.add(work);
  work.then(over, over);
  return work;
}

export const shieldStill = (): boolean => turning.size === 0 || store.get(shieldStateAtom) === 'ready';

export function untilShieldStill(): Promise<void> {
  if (shieldStill()) return Promise.resolve();
  return new Promise((done) => {
    const check = () => {
      if (!shieldStill()) return;
      stop();
      onTurned.delete(check);
      done();
    };
    const stop = store.sub(shieldStateAtom, check);
    onTurned.add(check);
  });
}

const loadShield = (config?: ShieldConfig) => import('@/infra/atoms/shield-atoms').then((m) => m.loadShield(config));

const unsure = () => store.get(shieldStateAtom) === 'hidden' || !store.get(shieldMeAtom);

export const shieldAsks = askAgain(
  () => {
    const id = store.get(myIdAtom);
    void shieldTurns(loadShield()).catch((err: unknown) => {
      if (store.get(myIdAtom) === id) shieldMissed(err);
    });
  },
  unsure
);

export function shieldMissed(err: unknown): boolean {
  if (unsure() && shieldAsks.missed(err)) return true;
  shieldAsks.stop();
  return false;
}

export function shieldWait(): RequestOptions {
  const id = store.get(myIdAtom);
  return shieldAsks.missing() ? quietly(true) : { beside: new Stay(() => store.get(myIdAtom) === id) };
}

let bootedFor: string | null | undefined;

function boot() {
  const id = store.get(myIdAtom);
  if (id === bootedFor) return;
  bootedFor = id;
  shieldAsks.stop();
  askedFor = null;
  passkeysAsked = null;
  store.set(shieldMeAtom, null);
  store.set(shieldPasskeysAtom, null);
  store.set(shieldOfferAtom, null);
  closeShieldSetup();
  if (!id) {
    store.set(unlockSheetAtom, false);
    store.set(shieldStateAtom, 'hidden');
    return;
  }
  const booting = api
    .shieldConfig(shieldWait())
    .then(async (config) => {
      if (store.get(myIdAtom) !== id) return;
      store.set(shieldConfigAtom, config);
      if (!config?.enabled?.keys || !config.allowed) {
        shieldAsks.stop();
        store.set(shieldStateAtom, 'hidden');
        return;
      }
      await loadShield(config);
    })
    .catch((err: unknown) => {
      if (store.get(myIdAtom) !== id || !unsure()) return;
      store.set(shieldConfigAtom, null);
      store.set(shieldStateAtom, 'hidden');
      shieldMissed(err);
    });
  void shieldTurns(booting);
}
store.sub(myIdAtom, boot);
boot();

export async function lastDeviceWarning(): Promise<boolean> {
  if (store.get(shieldStateAtom) !== 'ready') return false;
  const same = sameAccount();
  try {
    const info = await api.shieldMe();
    if (!same()) return false;
    store.set(shieldMeAtom, info);
    return info.logins <= 1;
  } catch {
    return false;
  }
}

export const logoutWarnKindAtom = atom<'last' | 'note'>('last');

export const PASSKEY_TOAST = 'next time, unlock with your passkey';

export async function logoutCheck(): Promise<LogoutWarning> {
  if (!store.get(shieldPasskeysOnAtom)) return (await lastDeviceWarning()) ? 'last' : 'none';
  return logoutWarning();
}

export async function logoutWarning(): Promise<LogoutWarning> {
  if (store.get(shieldStateAtom) !== 'ready') return 'none';
  const passkeysOn = store.get(shieldPasskeysOnAtom);
  const same = sameAccount();
  try {
    const info = await api.shieldMe();
    if (!same()) return 'none';
    store.set(shieldMeAtom, info);
    const passkeys = passkeysOn ? ((await loadShieldPasskeys()) ?? []).length : 0;
    return logoutWarningFrom({ ready: true, passkeysOn, passkeys, logins: info.logins });
  } catch {
    return 'none';
  }
}
