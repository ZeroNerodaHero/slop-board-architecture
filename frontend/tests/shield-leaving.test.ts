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
type Row = { accountId: string } | undefined;

const U = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'shield-unlock-vectors.json'), 'utf8'));
const ANN: Who = { id: U.account, name: 'ann' };
const BOB: Who = { id: '22222222-2222-4222-8222-222222222222', name: 'bob' };
const NOBODY: Who = { id: null, name: null };
const START = 1_800_000_000_000;
const nothing = () => undefined;
const turnOver = () => new Promise<void>((done) => setImmediate(done));

const disk = new Map<string, string>();
const localStorage = {
  get length() {
    return disk.size;
  },
  key: (i: number) => [...disk.keys()][i] ?? null,
  getItem: (key: string) => disk.get(key) ?? null,
  setItem: (key: string, value: string) => void disk.set(key, value),
  removeItem: (key: string) => void disk.delete(key)
};

type Req = { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void };
let tables: Map<string, Map<string, unknown>> | null = null;
let dbAsks = 0;
let dbFails = false;
let gate: Promise<void> | null = null;
let line: Promise<unknown> = Promise.resolve();

function transaction() {
  const waiting: { req: Req; act: () => unknown }[] = [];
  const own = tables!;
  const tx: Record<string, unknown> = { error: new Error('the disk failed') };
  const add = (act: () => unknown): Req => {
    const req: Req = {};
    waiting.push({ req, act });
    return req;
  };
  tx.objectStore = (name: string) => {
    const table = () => own.get(name)!;
    return {
      get: (key: string) => add(() => table().get(key)),
      put: (value: unknown, key: string) => add(() => void table().set(key, value)),
      delete: (key: string) => add(() => void table().delete(key)),
      clear: () => add(() => table().clear()),
      count: () => add(() => table().size),
      getAll: () => add(() => [...table().values()])
    };
  };
  line = line.then(async () => {
    await turnOver();
    if (dbFails) return (tx.onabort as (() => void) | undefined)?.();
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
  databases: async () => {
    dbAsks += 1;
    await gate;
    return tables ? [{ name: 'shield', version: 1 }] : [];
  },
  open: () => {
    dbAsks += 1;
    const req: Req = {};
    void turnOver().then(() => {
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

let cookie: Who = ANN;
let reach: 'answered' | 'answer lost' | 'never sent' = 'answered';
let outs = 0;
const says = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const key = { user_id: U.account, name: 'ann', kid: U.kid_b64u, x25519: '', ed25519: '', binding_sig: '', created_ms: 1_767_225_600_000 };

AbortSignal.timeout = (ms) => {
  const end = new AbortController();
  setTimeout(() => end.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms);
  return end.signal;
};

globalThis.fetch = (async (input: string) => {
  const url = String(input);
  if (url === '/api/me') return says(cookie);
  if (url === '/api/login') return says({ name: cookie.name });
  if (url === '/api/shield/config') return says({ enabled: { keys: true }, allowed: true });
  if (url === '/api/shield/me') return says({ key: cookie.id === ANN.id ? key : null, history: [], logins: 1 });
  if (url === '/api/logout' || url === '/api/logout-all') {
    outs += 1;
    if (reach === 'never sent') throw new TypeError('failed to fetch');
    cookie = NOBODY;
    return reach === 'answer lost' ? new Promise<Response>(nothing) : says(null);
  }
  return says({});
}) as typeof fetch;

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
  for (let i = 0; i < 60; i++) await turnOver();
};
const until = async (done: () => boolean, what: string) => {
  for (let i = 0; i < 5_000; i++) {
    if (done()) return;
    await turnOver();
  }
  assert.fail(`never: ${what}`);
};
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 500) {
    mock.timers.tick(Math.min(500, left));
    for (let i = 0; i < 10; i++) await turnOver();
  }
};

let tabs = 0;
async function visit() {
  const tag = `k${++tabs}`;
  const src = (file: string) => import(new URL(`../src/infra/${file}?tab=${tag}`, import.meta.url).href);
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts');
  const state = (await src('atoms/shield-state.ts')) as typeof import('../src/infra/atoms/shield-state.ts');
  const shield = (await src('atoms/shield-atoms.ts')) as typeof import('../src/infra/atoms/shield-atoms.ts');
  const { store } = (await src('store.ts')) as typeof import('../src/infra/store.ts');
  const shown = () => store.get(state.shieldStateAtom);
  const tab = {
    auth,
    shown,
    hear: async () => {
      await auth.loadMe();
      await settle();
    },
    hearAgain: async () => {
      await auth.reloadMe();
      await settle();
    },
    unlock: async () => {
      await until(() => shown() === 'locked', 'locked');
      await shield.unlockShield(U.phrase);
      await until(() => shown() === 'ready', 'ready');
      await settle();
    },
    logIn: async (who: Who) => {
      cookie = who;
      assert.equal(await auth.login(who.name!, 'password'), true);
      await settle();
    },
    leaveAndGo: async (how: Press) => {
      const stop = how.waits ? auth.onLeaving(() => new Promise<void>(nothing)) : nothing;
      reach = how.reach ?? 'answer lost';
      void auth[how.out ?? 'logout']();
      await settle();
      assert.equal(outs, how.waits ? 0 : 1);
      if (how.meanwhile) await how.meanwhile();
      if (how.waits) heard.dispatchEvent(new Event('pagehide'));
      await settle();
      assert.equal(outs, 1);
      stop();
      reach = 'answered';
      outs = 0;
    }
  };
  return tab;
}
type Press = { waits: boolean; out?: 'logout' | 'logoutAll'; reach?: typeof reach; meanwhile?: () => Promise<void> };

const open = async () => {
  const tab = await visit();
  await tab.hear();
  return tab;
};
const unlocked = async () => {
  const tab = await open();
  await tab.unlock();
  assert.equal(held(), true);
  return tab;
};
const held = () => (tables?.get('self')?.get('self') as Row) !== undefined || tables?.get('device')?.has('seed') === true;
const marks = () => [...disk.keys()].filter((k) => k === 'shield-leaving');

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START });
  disk.clear();
  disk.set('login-mark', `${START - 1_000}.first 0`);
  tables = null;
  gate = null;
  dbAsks = 0;
  dbFails = false;
  cookie = ANN;
  reach = 'answered';
  outs = 0;
});
afterEach(async () => {
  await settle();
  mock.timers.reset();
});

for (const [out, waits] of [['logout', true], ['logout', false], ['logoutAll', false]] as const)
  test(`${out}: a page gone ${waits ? 'while it waits' : 'during the request'} clears this device on the next visit`, async () => {
    await (await unlocked()).leaveAndGo({ out, waits });
    assert.equal(held(), true);
    await open();
    assert.deepEqual([held(), marks()], [false, []]);
  });

for (const who of [ANN, BOB])
  test(`${who.name} signed in as the next thing heard finds a clear device`, async () => {
    await (await unlocked()).leaveAndGo({ waits: true });
    const next = await visit();
    await next.logIn(who);
    await until(() => next.shown() !== 'hidden', 'shown');
    assert.deepEqual([held(), marks(), next.shown()], [false, [], who === ANN ? 'locked' : 'off']);
  });

test('a newer login waits for a slow clearing', async () => {
  await (await unlocked()).leaveAndGo({ waits: true });
  let go = nothing as () => void;
  gate = new Promise((done) => (go = done));
  const next = await visit();
  await next.logIn(ANN);
  assert.equal(next.shown(), 'hidden');
  go();
  await until(() => next.shown() !== 'hidden', 'shown');
  assert.deepEqual([held(), next.shown()], [false, 'locked']);
});

test('a visit that ends before the clearing is done leaves it to the next one', async () => {
  await (await unlocked()).leaveAndGo({ waits: true });
  gate = new Promise(nothing);
  await open();
  assert.equal(held(), true);
  gate = null;
  await open();
  assert.deepEqual([held(), marks()], [false, []]);
});

test('a clearing that fails is made again on the next visit', async () => {
  await (await unlocked()).leaveAndGo({ waits: true });
  dbFails = true;
  const next = await visit();
  await next.logIn(ANN);
  assert.equal(next.shown(), 'hidden');
  dbFails = false;
  const later = await open();
  await until(() => later.shown() !== 'hidden', 'shown');
  assert.deepEqual([held(), marks(), later.shown()], [false, [], 'locked']);
});

test('control: a log out that never went through clears nothing, also after the login ended by itself', async () => {
  await (await unlocked()).leaveAndGo({ waits: true, reach: 'never sent' });
  const next = await open();
  await until(() => next.shown() === 'ready', 'ready');
  assert.deepEqual([held(), marks()], [true, []]);
  cookie = NOBODY;
  await open();
  assert.equal(held(), true);
});

test('control: a log out that failed in its own page leaves no mark', async () => {
  const tab = await unlocked();
  reach = 'never sent';
  const done = tab.auth.logout();
  await pass(60_000);
  assert.equal(await done, false);
  assert.deepEqual([held(), marks()], [true, []]);
  cookie = NOBODY;
  await open();
  assert.equal(held(), true);
});

test('control: a login that ended by itself clears nothing on the next visit', async () => {
  await unlocked();
  cookie = NOBODY;
  await open();
  assert.equal(held(), true);
  cookie = ANN;
  const next = await open();
  await until(() => next.shown() === 'ready', 'ready');
});

test('control: a log out that is heard leaves no mark', async () => {
  const tab = await unlocked();
  assert.equal(await tab.auth.logout(), true);
  assert.deepEqual([held(), marks()], [false, []]);
});

test('control: a guest without a mark never opens the database', async () => {
  cookie = NOBODY;
  await open();
  assert.equal(dbAsks, 0);
});

test('a login unlocked after the press is kept, also when an older tab hears late', async () => {
  const older = await unlocked();
  await (await open()).leaveAndGo({ waits: true });
  const next = await visit();
  await next.logIn(ANN);
  await next.unlock();
  await older.hearAgain();
  const last = await open();
  await until(() => last.shown() === 'ready', 'ready');
  assert.deepEqual([held(), marks()], [true, []]);
});

test('a second tab whose clearing is slow does not clear what is unlocked since', async () => {
  await (await unlocked()).leaveAndGo({ waits: true });
  let go = nothing as () => void;
  gate = new Promise((done) => (go = done));
  await open();
  gate = null;
  const next = await visit();
  await next.logIn(ANN);
  await next.unlock();
  go();
  await settle();
  assert.equal(held(), true);
});

for (const who of [ANN, BOB])
  test(`${who.name} signed in by another tab during the wait keeps what is unlocked since`, async () => {
    const tab = await unlocked();
    tab.auth.onLeaving(() => new Promise<void>(nothing));
    const done = tab.auth.logout();
    await settle();
    const other = await visit();
    await other.logIn(who);
    if (who === ANN) await other.unlock();
    else tables!.get('self')!.set('self', { accountId: BOB.id });
    await pass(6_000);
    assert.deepEqual([await done, outs, marks()], [false, 0, []]);
    cookie = NOBODY;
    await open();
    assert.equal(held(), true);
  });

test('a login that changed without a mark during the wait is not cleared later', async () => {
  const tab = await unlocked();
  tab.auth.onLeaving(() => new Promise<void>(nothing));
  const done = tab.auth.logout();
  await settle();
  cookie = BOB;
  await tab.auth.askWhoAfresh();
  await pass(6_000);
  assert.equal(await done, false);
  await settle();
  tables!.get('self')!.set('self', { accountId: BOB.id });
  cookie = NOBODY;
  await open();
  assert.deepEqual([held(), marks()], [true, []]);
});

test('another tab that still hears the login during the wait does not undo the press', async () => {
  const other = await unlocked();
  const tab = await open();
  await tab.leaveAndGo({ waits: true, meanwhile: other.hearAgain });
  await open();
  assert.deepEqual([held(), marks()], [false, []]);
});

test('the page itself hearing the login while the request is out does not undo the press', async () => {
  const tab = await unlocked();
  reach = 'answer lost';
  void tab.auth.logout();
  cookie = ANN;
  await tab.hearAgain();
  cookie = NOBODY;
  await open();
  assert.deepEqual([held(), marks()], [false, []]);
});

test('a second press for every device while the first waits keeps the mark of the press', async () => {
  const tab = await unlocked();
  tab.auth.onLeaving(() => new Promise<void>(nothing));
  void tab.auth.logout();
  await pass(1_000);
  reach = 'answer lost';
  void tab.auth.logoutAll();
  assert.equal(outs, 1);
  await pass(5_000);
  assert.equal(outs, 1);
  await open();
  assert.deepEqual([held(), marks()], [false, []]);
});
