import { SHIELD_REMEMBER } from './flags.ts';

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

const run = async <T>(store: Store, mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = act(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error ?? new Error('indexeddb failed'));
    tx.onabort = () => reject(tx.error ?? new Error('indexeddb aborted'));
  });
};

export const get = <T>(store: Store, key: IDBValidKey) => run<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
export const put = (store: Store, key: IDBValidKey, value: unknown) => run(store, 'readwrite', (s) => s.put(value, key));
export const del = (store: Store, key: IDBValidKey) => run(store, 'readwrite', (s) => s.delete(key));
export const within = <T>(store: Store, lo: string, hi: string) => run<T[]>(store, 'readonly', (s) => s.getAll(IDBKeyRange.bound(lo, hi)) as IDBRequest<T[]>);

export const wipe = async (owner?: string, still?: () => boolean): Promise<boolean> => {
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
