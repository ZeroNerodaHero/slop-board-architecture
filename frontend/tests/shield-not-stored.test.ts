import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { afterEach, beforeEach, mock, test } from 'node:test';

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const tab = context.parentURL?.match(/\?tab=\w+$/)?.[0];
    return tab && found.url.includes('/frontend/src/') && !found.url.includes('?') ? { ...found, url: found.url + tab } : found;
  }
});
await import('./alias.ts');

type Who = { id: string | null; name: string | null };
type Refuses = 'nothing' | 'keys' | 'writes' | 'everything';

const { deriveFromSeed, seedOf } = await import('../src/infra/shield/keys.ts');
const { newPhrase } = await import('../src/infra/shield/phrase.ts');
const U = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'shield-unlock-vectors.json'), 'utf8'));
const ANN: Who = { id: U.account, name: 'ann' };
const BOB: Who = { id: '22222222-2222-4222-8222-222222222222', name: 'bob' };
const NOBODY: Who = { id: null, name: null };
const START = 1_800_000_000_000;
const LOCK_MARK = 'shield-lock';
const nothing = () => undefined;
const turnOver = () => new Promise<void>((done) => setImmediate(done));

const marks = new Map<string, string>();
const localStorage = {
  get length() {
    return marks.size;
  },
  key: (i: number) => [...marks.keys()][i] ?? null,
  getItem: (key: string) => marks.get(key) ?? null,
  setItem: (key: string, value: string) => void marks.set(key, value),
  removeItem: (key: string) => void marks.delete(key)
};

type Req = { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void };
let refuses: Refuses = 'nothing';
let tables: Map<string, Map<string, unknown>> | null = null;
let offered: unknown[] = [];
let line: Promise<unknown> = Promise.resolve();

const holdsKey = (value: unknown): boolean => value instanceof CryptoKey || (!!value && typeof value === 'object' && !ArrayBuffer.isView(value) && Object.values(value).some(holdsKey));

function transaction() {
  const waiting: { req: Req; act: () => unknown }[] = [];
  const own = tables!;
  const tx: Record<string, unknown> = { error: null };
  let writes = false;
  const add = (act: () => unknown): Req => {
    const req: Req = {};
    waiting.push({ req, act });
    return req;
  };
  tx.objectStore = (name: string) => {
    const table = () => own.get(name)!;
    return {
      get: (key: string) => add(() => table().get(key)),
      put: (value: unknown, key: string) => {
        offered.push(value);
        if (refuses === 'keys' && holdsKey(value)) throw new DOMException('The object can not be cloned.', 'DataCloneError');
        writes = true;
        return add(() => void table().set(key, value));
      },
      delete: (key: string) => add(() => void table().delete(key)),
      clear: () => add(() => table().clear()),
      count: () => add(() => table().size),
      getAll: () => add(() => [...table().values()])
    };
  };
  line = line.then(async () => {
    await turnOver();
    if (refuses === 'writes' && writes) {
      tx.error = new DOMException('The disk is full.', 'QuotaExceededError');
      return (tx.onabort as (() => void) | undefined)?.();
    }
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      next.req.result = next.act();
      next.req.onsuccess?.();
      await turnOver();
    }
    (tx.oncomplete as (() => void) | undefined)?.();
  });
  return tx;
}

const indexedDB = {
  databases: async () => (tables ? [{ name: 'shield', version: 1 }] : []),
  open: () => {
    const req: Req = {};
    void turnOver().then(() => {
      if (refuses === 'everything') {
        req.error = new DOMException('The database cannot be opened.', 'UnknownError');
        return req.onerror?.();
      }
      const fresh = tables === null;
      const all = (tables ??= new Map());
      req.result = {
        version: 1,
        get objectStoreNames() {
          return [...all.keys()];
        },
        createObjectStore: (name: string) => void all.set(name, new Map()),
        transaction,
        close: nothing
      };
      if (fresh) req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  }
};

const wireOf = (who: Who, kid: string) => ({ user_id: who.id, name: who.name, kid, x25519: '', ed25519: '', binding_sig: '', created_ms: 1_767_225_600_000 });
const bobKid = Buffer.from(deriveFromSeed(seedOf(newPhrase()), BOB.id!).kid).toString('base64url');
const keyOf: Record<string, unknown> = { [ANN.id!]: wireOf(ANN, U.kid_b64u), [BOB.id!]: wireOf(BOB, bobKid) };

let cookie: Who = ANN;
let meFails = false;
let shieldMeGate: Promise<void> | null = null;
let posted: string[] = [];
const says = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const url = String(input);
  if (init?.body) posted.push(String(init.body));
  if (url === '/api/me') return meFails ? says({ error: 'down' }, 500) : says(cookie);
  if (url === '/api/login') return says({ name: cookie.name });
  if (url === '/api/shield/config') return says({ enabled: { keys: true }, allowed: true });
  if (url === '/api/shield/me') {
    const asked = cookie;
    await shieldMeGate;
    return says({ key: keyOf[asked.id ?? ''] ?? null, history: [], logins: 1 });
  }
  if (url === '/api/logout') {
    cookie = NOBODY;
    return says(null);
  }
  return says({});
}) as typeof fetch;

AbortSignal.timeout = (ms) => {
  const end = new AbortController();
  setTimeout(() => end.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms);
  return end.signal;
};

const heard = new EventTarget();
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  localStorage,
  indexedDB,
  IDBKeyRange: { bound: nothing },
  location: new URL('http://localhost/'),
  __BUILD__: 'test',
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard),
  SharedWorker: class {
    port = { onmessage: null, start: nothing, close: nothing, postMessage: nothing };
  }
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', sendBeacon: () => true } });

const settle = async () => {
  for (let i = 0; i < 80; i++) await turnOver();
};
const until = async (done: () => boolean, what: string) => {
  for (let i = 0; i < 5_000; i++) {
    if (done()) return;
    await turnOver();
  }
  assert.fail(`never: ${what}`);
};

let tabs = 0;
async function visit() {
  const tag = `n${++tabs}`;
  const src = (file: string) => import(new URL(`../src/infra/${file}?tab=${tag}`, import.meta.url).href);
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts');
  const state = (await src('atoms/shield-state.ts')) as typeof import('../src/infra/atoms/shield-state.ts');
  const shield = (await src('atoms/shield-atoms.ts')) as typeof import('../src/infra/atoms/shield-atoms.ts');
  const { store } = (await src('store.ts')) as typeof import('../src/infra/store.ts');
  const shown = () => store.get(state.shieldStateAtom);
  const logIn = async (who: Who) => {
    cookie = who;
    assert.equal(await auth.login(who.name!, 'password'), true);
  };
  await auth.loadMe();
  await until(() => shown() === 'locked', 'locked');
  return { auth, shield, store, shown, logIn };
}

const opened = async () => {
  const tab = await visit();
  const result = await tab.shield.unlockShield(U.phrase);
  assert.deepEqual([result, tab.store.get(tab.shield.shieldErrorAtom)], ['ok', '']);
  assert.equal(tab.shown(), 'ready');
  return tab;
};

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START });
  marks.clear();
  marks.set('login-mark', `${START - 1_000}.first 0`);
  tables = null;
  refuses = 'nothing';
  offered = [];
  posted = [];
  cookie = ANN;
  meFails = false;
  shieldMeGate = null;
});
afterEach(async () => {
  await settle();
  mock.timers.reset();
});

const FAULTS: [Refuses, string][] = [
  ['keys', 'cannot store keys'],
  ['writes', 'has no room left'],
  ['everything', 'cannot open its storage']
];

for (const [fault, words] of FAULTS) {
  test(`a browser that ${words} opens the chats for this visit`, async () => {
    refuses = fault;
    const tab = await opened();
    assert.ok(tab.shield.shieldSigner());
    assert.ok(tab.shield.shieldCacheKey());
    assert.equal(tab.store.get(tab.shield.shieldBusyAtom), false);
    assert.equal(tab.store.get(tab.shield.shieldRememberedAtom), false);
  });

  test(`a browser that ${words} keeps them open when settings asks again`, async () => {
    refuses = fault;
    const tab = await opened();
    await tab.shield.loadShield();
    assert.equal(tab.shown(), 'ready');
    assert.ok(await tab.shield.hasLinkCopy());
  });

  test(`a browser that ${words} asks for the words on the next visit`, async () => {
    refuses = fault;
    await opened();
    assert.equal((await visit()).shown(), 'locked');
  });

  test(`a browser that ${words} stays locked once locked`, async () => {
    refuses = fault;
    const tab = await opened();
    await tab.shield.lockShield();
    assert.equal(tab.shown(), 'locked');
    await tab.shield.loadShield();
    assert.deepEqual([tab.shown(), tab.shield.shieldSigner(), await tab.shield.hasLinkCopy()], ['locked', null, false]);
  });

  test(`a browser that ${words} is locked by a lock in another tab`, async () => {
    refuses = fault;
    const tab = await opened();
    marks.set(LOCK_MARK, 'locked elsewhere');
    heard.dispatchEvent(new Event('storage'));
    await settle();
    await tab.shield.loadShield();
    assert.deepEqual([tab.shown(), tab.shield.shieldSigner(), await tab.shield.hasLinkCopy()], ['locked', null, false]);
  });

  test(`a browser that ${words} gives nobody the keys of the account before`, async () => {
    refuses = fault;
    const tab = await opened();
    await tab.auth.logout();
    await until(() => tab.shown() === 'hidden', 'hidden');
    assert.deepEqual([tab.shield.shieldSigner(), await tab.shield.hasLinkCopy()], [null, false]);
    await tab.logIn(BOB);
    await until(() => tab.shown() === 'locked', 'locked for bob');
    assert.deepEqual([tab.shield.shieldSigner(), await tab.shield.hasLinkCopy()], [null, false]);
    await tab.logIn(ANN);
    await until(() => tab.shown() === 'locked', 'locked for ann');
    assert.equal(tab.shield.shieldSigner(), null);
  });

  test(`a browser that ${words} keeps accounts apart with a request still running and a refresh that fails`, async () => {
    refuses = fault;
    const tab = await opened();
    let answer = nothing as () => void;
    shieldMeGate = new Promise((done) => (answer = done));
    const asked = tab.shield.loadShield();
    await settle();
    meFails = true;
    await tab.logIn(BOB);
    await settle();
    assert.equal(tab.shield.shieldSigner()?.userId === ANN.id && tab.store.get(tab.auth.myIdAtom) !== ANN.id, false);
    meFails = false;
    await tab.auth.reloadMe();
    shieldMeGate = null;
    answer();
    await asked;
    await until(() => tab.store.get(tab.auth.myIdAtom) === BOB.id && tab.shown() === 'locked', 'locked for bob');
    assert.deepEqual([tab.shield.shieldSigner(), await tab.shield.hasLinkCopy()], [null, false]);
  });

  test(`a browser that ${words} is offered, and sends, nothing readable`, async () => {
    refuses = fault;
    await opened();
    const seed = seedOf(U.phrase);
    const { xsk, edSeed, cacheKey } = deriveFromSeed(seed, ANN.id!);
    const secrets = [seed, xsk, edSeed, cacheKey].map((secret) => Buffer.from(secret).toString('hex'));
    const seen = JSON.stringify(offered, (_, value) => {
      if (value instanceof CryptoKey) return { extractable: value.extractable };
      return ArrayBuffer.isView(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex') : value;
    });
    assert.ok(!seen.includes('"extractable":true'));
    for (const text of [seen, ...posted]) for (const secret of [...secrets, U.phrase]) assert.ok(!text.includes(secret));
  });

  test(`a browser that ${words} still refuses other words`, async () => {
    refuses = fault;
    const tab = await visit();
    assert.equal(await tab.shield.unlockShield(newPhrase()), 'mismatch');
    assert.deepEqual([tab.shown(), tab.shield.shieldSigner()], ['locked', null]);
  });

  test(`a browser that ${words} drops the copy for phones when that is turned off`, async () => {
    refuses = fault;
    const tab = await opened();
    await tab.shield.setLinkPhones(false).catch(nothing);
    assert.equal(await tab.shield.hasLinkCopy(), false);
    assert.equal(await tab.shield.seedFromCopy(), null);
    assert.equal(tab.shown(), 'ready');
  });
}

test('a browser that stores keys opens them again on the next visit', async () => {
  await opened();
  const next = await visitAgain();
  assert.equal(next, 'ready');
});

async function visitAgain() {
  const tag = `n${++tabs}`;
  const src = (file: string) => import(new URL(`../src/infra/${file}?tab=${tag}`, import.meta.url).href);
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts');
  const state = (await src('atoms/shield-state.ts')) as typeof import('../src/infra/atoms/shield-state.ts');
  const { store } = (await src('store.ts')) as typeof import('../src/infra/store.ts');
  await auth.loadMe();
  await until(() => store.get(state.shieldStateAtom) === 'ready', 'ready');
  return store.get(state.shieldStateAtom);
}
