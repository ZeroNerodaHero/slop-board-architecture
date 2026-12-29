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
const { linkPayload } = await import('../src/infra/shield/link.ts');
const { newPhrase } = await import('../src/infra/shield/phrase.ts');
const U = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'shield-unlock-vectors.json'), 'utf8'));
const ANN: Who = { id: U.account, name: 'ann' };
const BOB: Who = { id: '22222222-2222-4222-8222-222222222222', name: 'bob' };
const NOBODY: Who = { id: null, name: null };
const START = 1_800_000_000_000;
const LOCK_MARK = 'shield-lock';
const nothing = () => undefined;
const isLocked = (shown: string) => shown === 'locked';
const turnOver = () => new Promise<void>((done) => setImmediate(done));

const marks = new Map<string, string>();
const localStorage = {
  get length() {
    return marks.size;
  },
  key: (i: number) => [...marks.keys()][i] ?? null,
  getItem: (key: string) => {
    if (readsAreSteps && key === LOCK_MARK) onStep?.();
    return marks.get(key) ?? null;
  },
  setItem: (key: string, value: string) => void marks.set(key, value),
  removeItem: (key: string) => void marks.delete(key)
};

type Req = { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void };
let refuses: Refuses = 'nothing';
let tables: Map<string, Map<string, unknown>> | null = null;
let offered: unknown[] = [];
let line: Promise<unknown> = Promise.resolve();

const holdsKey = (value: unknown): boolean => value instanceof CryptoKey || (!!value && typeof value === 'object' && !ArrayBuffer.isView(value) && Object.values(value).some(holdsKey));

let onStep: (() => void) | null = null;
let readsAreSteps = false;
let working = 0;
let oldKeys = false;
let hidesKeys = false;
for (const name of ['generateKey', 'importKey', 'encrypt', 'decrypt', 'deriveBits'] as const) {
  const real = crypto.subtle[name].bind(crypto.subtle) as (...given: unknown[]) => Promise<unknown>;
  Object.defineProperty(crypto.subtle, name, {
    configurable: true,
    value: async (...given: unknown[]) => {
      if (oldKeys && JSON.stringify(given).includes('25519')) throw new DOMException('Unrecognized name.', 'NotSupportedError');
      onStep?.();
      working++;
      const made = await real(...given).finally(() => working--);
      onStep?.();
      return made;
    }
  });
}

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
      get: (key: string) =>
        add(() => {
          const found = table().get(key);
          return hidesKeys && (found as { x?: unknown } | undefined)?.x ? undefined : found;
        }),
      getKey: (key: string) => add(() => (table().has(key) ? key : undefined)),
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
  onStep?.();
  line = line.then(async () => {
    await turnOver();
    onStep?.();
    if (refuses === 'writes' && writes) {
      tx.error = new DOMException('The disk is full.', 'QuotaExceededError');
      return (tx.onabort as (() => void) | undefined)?.();
    }
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      next.req.result = next.act();
      next.req.onsuccess?.();
      onStep?.();
      await turnOver();
    }
    (tx.oncomplete as (() => void) | undefined)?.();
    onStep?.();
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
let keysGate: Promise<void> | null = null;
let keysFail = false;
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
  if (url === '/api/shield/keys') {
    const { kid } = JSON.parse(String(init!.body)) as { kid: string };
    onStep?.();
    await keysGate;
    if (keysFail) return says({ error: 'down' }, 500);
    keyOf[ANN.id!] = wireOf(ANN, kid);
    onStep?.();
    return says({ key: keyOf[ANN.id!] });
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

let heard = new EventTarget();
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  localStorage,
  indexedDB,
  IDBKeyRange: { bound: nothing },
  location: new URL('http://localhost/'),
  addEventListener: (...given: Parameters<EventTarget['addEventListener']>) => heard.addEventListener(...given),
  removeEventListener: (...given: Parameters<EventTarget['removeEventListener']>) => heard.removeEventListener(...given),
  SharedWorker: class {
    port = { onmessage: null, start: nothing, close: nothing, postMessage: nothing };
  }
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', sendBeacon: () => true } });

const LONGEST_MS = 20_000;
const inTime = () => {
  const end = performance.now() + LONGEST_MS;
  return () => performance.now() < end;
};
const settle = async () => {
  const early = inTime();
  for (let quiet = 0; quiet < 80; quiet = working ? 0 : quiet + 1) {
    assert.ok(early(), 'the browser never answers');
    await turnOver();
  }
};
const until = async (done: () => boolean, what: string) => {
  for (const early = inTime(); early(); await turnOver()) if (done()) return;
  assert.fail(`never: ${what}`);
};

let tabs = 0;
async function visit(ready: (shown: string) => boolean = isLocked) {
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
  await until(() => ready(shown()), 'the first look');
  return { auth, state, shield, store, shown, logIn };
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
  heard = new EventTarget();
  tables = null;
  refuses = 'nothing';
  offered = [];
  posted = [];
  cookie = ANN;
  meFails = false;
  shieldMeGate = null;
  keysGate = null;
  keysFail = false;
  onStep = null;
  oldKeys = false;
  hidesKeys = false;
  readsAreSteps = false;
  keyOf[ANN.id!] = wireOf(ANN, U.kid_b64u);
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

type Tab = Awaited<ReturnType<typeof visit>>;
type Lock = (tab: Tab) => Promise<unknown>;
const opens = (shown: string) => shown === 'locked' || shown === 'ready';
const hear = () => heard.dispatchEvent(new Event('storage'));

const lockHere: Lock = (tab) => tab.shield.lockShield();
const lockElsewhere = async (): Promise<Lock> => {
  const other = await visit(opens);
  return async () => {
    await other.shield.lockShield();
    hear();
  };
};
const LOCKS: [string, () => Promise<Lock>][] = [
  ['here', async () => lockHere],
  ['in another tab', lockElsewhere]
];

const stored = () => [tables?.get('self')?.get('self'), tables?.get('device')?.get('seed')].filter(Boolean).length;
const staysLocked = async (tab: Tab, when: string) => {
  assert.deepEqual(
    [tab.shown(), tab.shield.shieldSigner(), tab.shield.shieldCacheKey(), await tab.shield.hasLinkCopy(), stored()],
    ['locked', null, null, false, 0],
    when
  );
  assert.equal(marks.get(LOCK_MARK)?.split(' ')[0], 'locked', when);
  assert.deepEqual([tab.store.get(tab.shield.shieldErrorAtom), tab.store.get(tab.shield.shieldBusyAtom), tab.store.get(tab.shield.shieldRememberedAtom)], ['', false, false], when);
};

async function atEachStep(tab: Tab, stop: Lock, before: (tab: Tab) => Promise<unknown>, work: (tab: Tab) => Promise<unknown>, after: (when: string) => Promise<void>) {
  for (let at = 1; ; at++) {
    assert.ok(at < 200, 'the work never ends');
    await before(tab);
    await settle();
    let steps = 0;
    let stopped: Promise<unknown> | null = null;
    onStep = () => {
      if (++steps !== at) return;
      onStep = null;
      stopped = stop(tab);
    };
    await work(tab);
    onStep = null;
    const ended = !stopped;
    await (stopped ?? stop(tab));
    await settle();
    await after(`stopped at step ${at}`);
    if (ended) return at;
  }
}

for (const [fault, words] of [['nothing', 'stores keys'], ...FAULTS] as [Refuses, string][]) {
  for (const [where, locker] of LOCKS) {
    test(`a browser that ${words} stays locked when a new phrase is answered after a lock ${where}`, async () => {
      refuses = fault;
      const tab = await opened();
      const lock = await locker();
      let answer = nothing as () => void;
      keysGate = new Promise((done) => (answer = done));
      const phrase = newPhrase();
      const reset = tab.shield.resetShield(phrase);
      await settle();
      await lock(tab);
      await settle();
      assert.equal(tab.shown(), 'locked');
      answer();
      await reset;
      await settle();
      await staysLocked(tab, 'answered');
      assert.equal(tab.store.get(tab.state.shieldMeAtom)?.key?.kid, (keyOf[ANN.id!] as { kid: string }).kid);
      const next = await visit(opens);
      assert.equal(next.shown(), 'locked');
      assert.equal(await tab.shield.unlockShield(U.phrase), 'mismatch');
      assert.equal(await tab.shield.unlockShield(phrase), 'ok');
      assert.equal(tab.shown(), 'ready');
    });
  }

  test(`a browser that ${words} is signed out when a new phrase is answered after that`, async () => {
    refuses = fault;
    const tab = await opened();
    let answer = nothing as () => void;
    keysGate = new Promise((done) => (answer = done));
    const reset = tab.shield.resetShield(newPhrase());
    await settle();
    await tab.auth.logout();
    await settle();
    answer();
    await reset;
    await settle();
    assert.deepEqual([tab.shown(), tab.shield.shieldSigner(), await tab.shield.hasLinkCopy(), stored()], ['hidden', null, false, 0]);
  });
}

test('a new phrase that fails after a lock shows no error', async () => {
  const tab = await opened();
  let answer = nothing as () => void;
  keysGate = new Promise((done) => (answer = done));
  keysFail = true;
  const reset = tab.shield.resetShield(newPhrase());
  await settle();
  await tab.shield.lockShield();
  answer();
  await reset;
  await settle();
  await staysLocked(tab, 'failed');
});

test('the old phrase typed before a new one is answered does not stay open', async () => {
  const tab = await opened();
  let answer = nothing as () => void;
  keysGate = new Promise((done) => (answer = done));
  const phrase = newPhrase();
  const reset = tab.shield.resetShield(phrase);
  await settle();
  await tab.shield.lockShield();
  assert.equal(await tab.shield.unlockShield(U.phrase), 'ok');
  answer();
  await reset;
  await until(() => tab.shown() === 'locked', 'locked by the new key');
  assert.equal(await tab.shield.unlockShield(phrase), 'ok');
  assert.equal(tab.shown(), 'ready');
});

test('words typed after a lock open at once when the lock is heard late', async () => {
  const tab = await opened();
  const other = await visit(opens);
  await tab.shield.lockShield();
  await settle();
  hear();
  await settle();
  assert.equal(await other.shield.unlockShield(U.phrase), 'ok');
  await other.shield.lockShield();
  const unlock = tab.shield.unlockShield(U.phrase);
  hear();
  assert.equal(await unlock, 'ok');
  hear();
  await settle();
  assert.equal(tab.shown(), 'ready');
  assert.equal(stored(), 2);
  assert.equal((await visit(opens)).shown(), 'ready');
});

const WORKS: [string, (tab: Tab) => Promise<unknown>, ((tab: Tab) => Promise<unknown>)?][] = [
  ['a new phrase is saved', (tab) => tab.shield.resetShield(newPhrase())],
  ['the phrase is given to link a phone', (tab) => tab.shield.seedFromWords(U.phrase)],
  ['linking phones is turned off', (tab) => tab.shield.setLinkPhones(false)],
  ['this device is remembered', (tab) => tab.shield.setShieldRemember(true), (tab) => tab.shield.setShieldRemember(false)],
  ['settings asks again', (tab) => tab.shield.loadShield()],
  [
    'a phone is linked',
    (tab) => {
      const seed = seedOf(U.phrase);
      return tab.shield.unlockWithLink(linkPayload(seed, deriveFromSeed(seed, ANN.id!).kid, 1_767_225_600_000));
    },
    (tab) => tab.shield.lockShield()
  ],
  ['the phrase is typed', (tab) => tab.shield.unlockShield(U.phrase), (tab) => tab.shield.lockShield()]
];

for (const [what, work, before] of WORKS) {
  const begin = async (tab: Tab) => {
    keyOf[ANN.id!] = wireOf(ANN, U.kid_b64u);
    if (!cookie.id) await tab.logIn(ANN);
    await until(() => tab.shown() !== 'hidden', 'signed in');
    await settle();
    await tab.shield.setLinkPhones(true);
    await tab.shield.loadShield();
    assert.equal(await tab.shield.unlockShield(U.phrase), 'ok');
    await before?.(tab);
  };
  for (const [fault, how, old, hides] of [
    ['nothing', '', false],
    ['keys', ' in a browser that cannot store keys', false],
    ['nothing', ' in a browser without the newer keys', true],
    ['nothing', ' in a browser that does not read its keys back', false, true]
  ] as [Refuses, string, boolean, boolean?][]) {
    for (const [where, locker] of LOCKS) {
      test(`a lock ${where} counts at each step while ${what}${how}`, async () => {
        refuses = fault;
        oldKeys = old;
        hidesKeys = !!hides;
        const tab = await visit();
        const steps = await atEachStep(tab, await locker(), begin, work, (when) => staysLocked(tab, when));
        assert.ok(fault === 'keys' || hides || steps > 3, 'the work has steps');
        refuses = 'nothing';
        assert.equal((await visit(opens)).shown(), 'locked');
      });
    }

    test(`logging out counts at each step while ${what}${how}`, async () => {
      refuses = fault;
      oldKeys = old;
      hidesKeys = !!hides;
      const tab = await visit();
      await atEachStep(
        tab,
        () => tab.auth.logout(),
        begin,
        work,
        async (when) => assert.deepEqual([tab.shown(), tab.shield.shieldSigner(), await tab.shield.hasLinkCopy(), stored(), tab.store.get(tab.shield.shieldRememberedAtom)], ['hidden', null, false, 0, false], when)
      );
      refuses = 'nothing';
      cookie = ANN;
      assert.equal((await visit(opens)).shown(), 'locked');
    });
  }
}

const pressedElsewhere = (other: Tab) => other.shield.lockShield().then(hear);
const heardElsewhere = async () => {
  tables!.get('self')!.clear();
  tables!.get('device')!.delete('seed');
  marks.set(LOCK_MARK, `locked ${Math.random()}`);
  hear();
};

for (const [how, fault, old, hides, kept] of [
  ['', 'nothing', false, false],
  [' with its keys', 'nothing', false, false, true],
  [' in a browser that has no room left', 'writes', false, false],
  [' in a browser without the newer keys', 'nothing', true, false],
  [' in a browser without the newer keys that has no room left', 'writes', true, false],
  [' in a browser that does not read its keys back', 'nothing', false, true]
] as [string, Refuses, boolean, boolean, boolean?][]) {
  for (const [what, lock, reads] of [
    ['a lock', pressedElsewhere, false],
    ['the news of a lock', heardElsewhere, true]
  ] as [string, (other: Tab) => Promise<unknown>, boolean][]) {
    test(`a tab that was remembered stays locked by ${what} at each step while it opens${how}`, async () => {
      oldKeys = old;
      const other = await visit();
      let at = 1;
      for (let ended = false; !ended; at++) {
        assert.ok(at < 200, 'the work never ends');
        refuses = 'nothing';
        hidesKeys = false;
        heard = new EventTarget();
        assert.equal(await other.shield.unlockShield(U.phrase), 'ok');
        if (!kept) tables!.get('self')!.clear();
        refuses = fault;
        hidesKeys = hides;
        let steps = 0;
        let stopped: Promise<unknown> | null = null;
        readsAreSteps = reads;
        onStep = () => {
          if (++steps !== at) return;
          onStep = null;
          stopped = lock(other);
        };
        const tab = await visit(opens);
        ended = !stopped;
        onStep = null;
        await (stopped ?? lock(other));
        await settle();
        await staysLocked(tab, `stopped at step ${at}`);
        await tab.shield.loadShield();
        await settle();
        await staysLocked(tab, `asked again after step ${at}`);
      }
      assert.ok(at > 10, 'opening has steps');
      refuses = 'nothing';
      assert.equal((await visit(opens)).shown(), 'locked');
    });
  }
}

for (const [old, how] of [
  [false, ''],
  [true, ' or the newer keys']
] as [boolean, string][]) {
  test(`the news of a lock counts at each step while the phrase is typed in a browser without room${how}`, async () => {
    refuses = 'writes';
    oldKeys = old;
    const tab = await visit();
    const steps = await atEachStep(
      tab,
      heardElsewhere,
      () => tab.shield.lockShield(),
      () => tab.shield.unlockShield(U.phrase),
      async (when) => {
        await staysLocked(tab, when);
        await tab.shield.loadShield();
        await staysLocked(tab, `asked again, ${when}`);
      }
    );
    assert.ok(steps > 10, 'the work has steps');
  });
}

test('a first setup answered after a lock ends locked and its phrase opens', async () => {
  delete keyOf[ANN.id!];
  const tab = await visit((shown) => shown === 'off');
  let answer = nothing as () => void;
  keysGate = new Promise((done) => (answer = done));
  const phrase = newPhrase();
  const setup = tab.shield.confirmSetup(phrase);
  await settle();
  marks.set(LOCK_MARK, 'locked elsewhere');
  hear();
  answer();
  await setup;
  await settle();
  await staysLocked(tab, 'answered');
  assert.equal(await tab.shield.unlockShield(phrase), 'ok');
  assert.equal(tab.shown(), 'ready');
});

test('a lock in another tab counts before this tab hears of it', async () => {
  const tab = await opened();
  const other = await visit(opens);
  let answer = nothing as () => void;
  keysGate = new Promise((done) => (answer = done));
  const reset = tab.shield.resetShield(newPhrase());
  await settle();
  await other.shield.lockShield();
  const states: string[] = [];
  tab.store.sub(tab.state.shieldStateAtom, () => states.push(tab.shown()));
  answer();
  await reset;
  await settle();
  assert.deepEqual(states, ['locked']);
  await staysLocked(tab, 'answered');
});

test('a lock that is heard after another unlock leaves the new keys alone', async () => {
  const tab = await opened();
  marks.set(LOCK_MARK, 'locked elsewhere');
  hear();
  marks.set(LOCK_MARK, 'open elsewhere');
  await settle();
  assert.equal(stored(), 2);
  hear();
  await until(() => tab.shown() === 'ready', 'open again');
});

test('a browser that does not read its keys back opens them from the remembered copy', async () => {
  hidesKeys = true;
  const tab = await opened();
  assert.equal(tab.store.get(tab.shield.shieldRememberedAtom), true);
  assert.equal((await visit(opens)).shown(), 'ready');
});

const waitingPair = async () => {
  hidesKeys = true;
  const tab = await opened();
  await tab.shield.lockShield();
  hear();
  const late = await visit();
  return { tab, late };
};

test('a browser that does not read its keys back opens a waiting tab from the remembered copy', async () => {
  const { tab, late } = await waitingPair();
  const states: string[] = [];
  late.store.sub(late.state.shieldStateAtom, () => states.push(late.shown()));
  assert.equal(await tab.shield.unlockShield(U.phrase), 'ok');
  hear();
  await settle();
  assert.deepEqual([late.shown(), states], ['ready', ['ready']]);
  assert.equal(stored(), 2);
  assert.equal((await visit(opens)).shown(), 'ready');
});

test('a browser that does not read its keys back keeps a waiting tab locked when nothing is remembered', async () => {
  const { tab, late } = await waitingPair();
  await tab.shield.setShieldRemember(false);
  assert.equal(await tab.shield.unlockShield(U.phrase), 'ok');
  hear();
  await settle();
  assert.deepEqual([late.shown(), late.shield.shieldSigner()], ['locked', null]);
});

test('a browser that does not read its keys back opens nothing of the next account, and leaves its copy alone', async () => {
  const { tab, late } = await waitingPair();
  assert.equal(await tab.shield.unlockShield(U.phrase), 'ok');
  const theirs = { ...(tables!.get('device')!.get('seed') as object), accountId: BOB.id, kid: bobKid };
  tables!.get('device')!.set('seed', theirs);
  cookie = BOB;
  hear();
  await settle();
  assert.deepEqual([late.shown(), late.shield.shieldSigner()], ['locked', null]);
  assert.equal(tables!.get('device')!.get('seed') === theirs, true);
});

test('a lock at each step while a waiting tab opens from the remembered copy keeps it locked', async () => {
  const { tab, late } = await waitingPair();
  await atEachStep(
    late,
    async () => {
      await tab.shield.lockShield();
      hear();
    },
    async () => assert.equal(await tab.shield.unlockShield(U.phrase), 'ok'),
    async () => {
      hear();
      await settle();
    },
    (when) => staysLocked(late, when)
  );
});
