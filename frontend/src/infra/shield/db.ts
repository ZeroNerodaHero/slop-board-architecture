import { allLogoutsHeard } from '../login-mark.ts';
import { SHIELD_REMEMBER } from './flags.ts';
import { noLockSince } from './lock-mark.ts';

const DB = 'shield';
export const BASE_STORES = ['self', 'peers', 'groupKeys', 'cache', 'seen', 'media'] as const;
export const STORES = [...BASE_STORES, 'device'] as const;
export type Store = (typeof STORES)[number];

export const neededStores = (remember: boolean): readonly Store[] => (remember ? STORES : BASE_STORES);

export const missingStores = (have: Iterable<string>, remember: boolean): Store[] => {
  const got = new Set(have);
  return neededStores(remember).filter((name) => !got.has(name));
};

export const nextVersion = (current: number, have: Iterable<string>, remember: boolean): number | null => (missingStores(have, remember).length ? current + 1 : null);

let opened: Promise<IDBDatabase> | null = null;

const request = (version?: number): Promise<IDBDatabase> =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = version === undefined ? indexedDB.open(DB) : indexedDB.open(DB, version);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of missingStores(db.objectStoreNames, SHIELD_REMEMBER)) db.createObjectStore(name);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexeddb failed'));
  });

const watch = (db: IDBDatabase): IDBDatabase => {
  db.onversionchange = () => {
    db.close();
    opened = null;
  };
  return db;
};

function open(): Promise<IDBDatabase> {
  opened ??= (async () => {
    if (typeof indexedDB === 'undefined') throw new Error('no indexeddb here');
    const db = await request();
    const bump = nextVersion(db.version, db.objectStoreNames, SHIELD_REMEMBER);
    if (bump === null) return watch(db);
    db.close();
    return watch(await request(bump));
  })().catch((err: unknown) => {
    opened = null;
    throw err;
  });
  return opened;
}

let wipes = 0;

export const noWipeSince = (): (() => boolean) => {
  const from = wipes;
  const unlocked = noLockSince();
  return () => unlocked() && allLogoutsHeard() && wipes === from;
};

const run = async <T>(store: Store, mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>, still = () => true): Promise<T> => {
  const db = await open();
  if (!still()) throw new Error('no longer wanted');
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = act(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error ?? new Error('indexeddb failed'));
    tx.onabort = () => reject(tx.error ?? new Error('indexeddb aborted'));
  });
};

export const get = <T>(store: Store, key: IDBValidKey) => run<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
export const put = (store: Store, key: IDBValidKey, value: unknown, still?: () => boolean) => run(store, 'readwrite', (s) => s.put(value, key), still);
export const putIf = <T>(store: Store, key: IDBValidKey, value: unknown, fits: (there: T | undefined) => boolean, still: () => boolean) =>
  run<T | undefined>(
    store,
    'readwrite',
    (s) => {
      const there = s.get(key) as IDBRequest<T | undefined>;
      there.onsuccess = () => {
        if (fits(there.result)) s.put(value, key);
      };
      return there;
    },
    still
  );
export const del = (store: Store, key: IDBValidKey) => run(store, 'readwrite', (s) => s.delete(key));
export const keysWithin = (store: Store, lo: string, hi: string) => run(store, 'readonly', (s) => s.getAllKeys(IDBKeyRange.bound(lo, hi)));
export const within = <T>(store: Store, lo: string, hi: string) => run<T[]>(store, 'readonly', (s) => s.getAll(IDBKeyRange.bound(lo, hi)) as IDBRequest<T[]>);

const withSelf = async (stores: Store[], act: (tx: IDBTransaction, held: boolean, self: unknown) => boolean): Promise<boolean> => {
  const db = await open();
  return new Promise((resolve, reject) => {
    let done = false;
    const tx = db.transaction(stores, 'readwrite');
    const held = tx.objectStore('self').getKey('self');
    const self = tx.objectStore('self').get('self');
    self.onsuccess = () => {
      try {
        done = act(tx, held.result !== undefined, self.result);
      } catch (err) {
        reject(err);
      }
    };
    tx.oncomplete = () => resolve(done);
    tx.onerror = () => reject(tx.error ?? new Error('indexeddb failed'));
    tx.onabort = () => reject(tx.error ?? new Error('indexeddb aborted'));
  });
};

export const putBeside = <T>(store: Store, key: IDBValidKey, value: unknown, fits: (self: T) => boolean): Promise<boolean> =>
  withSelf(store === 'self' ? ['self'] : ['self', store], (tx, held, self) => {
    if (!held || (self && !fits(self as T))) return false;
    tx.objectStore(store).put(value, key);
    return true;
  });

const OPENED = ['groupKeys', 'cache', 'seen'] as const;

export const dropOpened = (still: () => boolean): Promise<boolean> =>
  withSelf(SHIELD_REMEMBER ? ['self', 'device', ...OPENED] : ['self', ...OPENED], (tx) => {
    if (!still()) return false;
    tx.objectStore('self').delete('self');
    if (SHIELD_REMEMBER) tx.objectStore('device').delete('seed');
    for (const name of OPENED) tx.objectStore(name).clear();
    return true;
  });

export const wipe = async (owner?: string, still?: () => boolean): Promise<boolean> => {
  wipes++;
  try {
    if (typeof indexedDB === 'undefined') return true;
    if (!opened && typeof indexedDB.databases === 'function') {
      const known = await indexedDB.databases();
      if (!known.some((d) => d.name === DB)) return true;
    }
    const db = await open();
    const names = [...db.objectStoreNames];
    if (!names.length) return true;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(names, 'readwrite');
      const clear = () => {
        for (const name of names) tx.objectStore(name).clear();
      };
      if (still) {
        const first = tx.objectStore(names[0]!).count();
        first.onsuccess = () => {
          if (still()) clear();
        };
      } else if (owner === undefined || !names.includes('self')) clear();
      else {
        const self = tx.objectStore('self').get('self') as IDBRequest<{ accountId: string } | undefined>;
        self.onsuccess = () => {
          if (!self.result || self.result.accountId === owner) clear();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('indexeddb failed'));
      tx.onabort = () => reject(tx.error ?? new Error('indexeddb aborted'));
    });
    return true;
  } catch {
    return false;
  }
};
