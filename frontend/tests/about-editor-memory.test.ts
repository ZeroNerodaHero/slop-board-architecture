import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import './alias.ts';
import type { AboutBlock, AboutPage } from '../src/infra/about-blocks.ts';
import { dropTimers, pass, startClock } from './clock.ts';

const START = Date.now();
startClock();
const clock = mock.method(performance, 'now', () => Date.now() - START + 1_000);

const maps: Map<unknown, unknown>[] = [];
const PlainMap = globalThis.Map;
globalThis.Map = class<K, V> extends PlainMap<K, V> {
  constructor(entries?: Iterable<readonly [K, V]> | null) {
    super(entries);
    maps.push(this);
  }
} as MapConstructor;

setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;

const disk = new PlainMap<string, string>();
const localStorage = {
  get length() {
    return disk.size;
  },
  key: (i: number) => [...disk.keys()][i] ?? null,
  getItem: (key: string) => disk.get(key) ?? null,
  setItem: (key: string, value: string) => void disk.set(key, value),
  removeItem: (key: string) => void disk.delete(key)
};
Object.assign(globalThis, { window: Object.assign(new EventTarget(), { innerWidth: 1280 }), document: Object.assign(new EventTarget(), { visibilityState: 'visible' }), localStorage, sessionStorage: localStorage, location: new URL('http://localhost/'), __BUILD__: 'test' });

const listeners = new Set<string>();
let listenerIds = 0;
const idsOfListeners = new WeakMap<object, number>();
for (const target of [window, document]) {
  const { addEventListener, removeEventListener } = target;
  const keyOf = (type: string, run: object) => {
    if (!idsOfListeners.has(run)) idsOfListeners.set(run, ++listenerIds);
    return `${target === window ? 'window' : 'document'} ${type} ${idsOfListeners.get(run)}`;
  };
  target.addEventListener = (type: string, run: EventListener, how?: AddEventListenerOptions) => {
    listeners.add(keyOf(type, run));
    addEventListener.call(target, type, run, how);
  };
  target.removeEventListener = (type: string, run: EventListener, how?: EventListenerOptions) => {
    listeners.delete(keyOf(type, run));
    removeEventListener.call(target, type, run, how);
  };
}

const ANN = { id: 'id-ann', name: 'ann' };
const BOB = { id: 'id-bob', name: 'bob' };
const NOBODY = { id: null, name: null };
type Who = typeof ANN | typeof NOBODY;

const block = (md: string): AboutBlock =>
  ({ id: 'one', kind: 'text', col: 1, row: 1, w: 4, h: 2, phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 1, href: '', title: '', sub: '', md, file: 0, bg: 0 }) as unknown as AboutBlock;
const pageOf = (md: string): AboutPage => ({ cols: 16, blocks: [block(md)], avatar: null, socials: { links: [] } }) as unknown as AboutPage;

let who: Who;
let whoDown: boolean;
let drafts: Record<string, { md: string; version: string; at: number }>;
let saves: 'ok' | 'down' | (() => void)[];
let sent: string[];
let lives: Record<string, string>;
let publishes: (() => void)[];
let stamped: string;
let holdsReads: boolean;
let reads: (() => void)[];

const says = (body: unknown, status = 200) => Response.json(body, { status });
const draftSays = (name: string) => says({ ...pageOf(drafts[name]!.md), changed: true, version: drafts[name]!.version, owner: `id-${name}`, age: Date.now() - drafts[name]!.at, now: Date.now() });
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (url === '/api/me') return whoDown ? says({ error: 'down' }, 503) : says(who);
  if (url === '/api/login') return says({ name: who.name });
  if (url === '/api/logout') {
    who = NOBODY;
    return says(null);
  }
  const name = /^\/api\/users\/(\w+)\/about-blocks/.exec(url)?.[1];
  if (!name) return says({});
  if (url.endsWith('/publish')) {
    stamped = (JSON.parse(String(init!.body)) as { stamp: string }).stamp;
    await new Promise<void>((go) => publishes.push(go));
    throw new TypeError('no answer');
  }
  if (init?.method !== 'PUT' && url.endsWith('/draft') && holdsReads) await new Promise<void>((go) => reads.push(go));
  if (init?.method !== 'PUT') return url.endsWith('/draft') ? draftSays(name) : says(pageOf(lives[name]!));
  const { blocks, stamp } = JSON.parse(String(init.body)) as { blocks: AboutBlock[]; stamp: string };
  if (Array.isArray(saves)) await new Promise<void>((go) => (saves as (() => void)[]).push(go));
  if (saves === 'down') return says({ error: 'down' }, 503);
  drafts[name] = { md: blocks[0]!.md, version: stamp, at: Date.now() };
  sent.push(`${name} ${blocks[0]!.md}`);
  return draftSays(name);
}) as typeof fetch;

const settle = async (ms = 0) => {
  await pass(ms);
  for (let i = 0; i < 30; i++) await new Promise((done) => setImmediate(done));
};

const { htmlToMarkdown, markdownToHtml } = await import('../src/infra/about-blocks.ts');
const auth = await import('../src/infra/atoms/auth-atoms.ts');
const { onLive } = await import('../src/infra/about-held.ts');
const { api } = await import('../src/infra/api.ts');
const { AboutDesk, openDesk } = await import('../src/infra/about-desk.ts');
const { weightOf } = await import('../src/shared-components/about/drawing-cost.ts');
const { editorLimits } = await import('../src/shared-components/about/editor-room.ts');

const desksHeld = () => maps.reduce((n, map) => n + [...map.values()].filter((value) => value instanceof AboutDesk).length, 0);
const textsHeld = (word: string) => maps.reduce((n, map) => n + [...map.keys()].filter((key) => typeof key === 'string' && key.includes(word)).length, 0);

async function openEditor(name = 'ann') {
  const desk = await openDesk(name);
  const close = desk.open({ changed: () => undefined, saved: () => undefined, place: () => undefined, stopped: () => undefined });
  await settle();
  return {
    shown: () => desk.latest.current[0]!.md,
    close: async () => {
      close();
      await settle();
    },
    type: (md: string) => {
      desk.remember(true);
      desk.edit([block(md)], 16, false);
      editorLimits(desk.latest.current, 16, false);
      weightOf(markdownToHtml(md));
    }
  };
}

async function logIn(next: typeof ANN) {
  who = next;
  await auth.login(next.name, 'password');
  await settle();
}

beforeEach(async () => {
  disk.clear();
  whoDown = false;
  saves = 'ok';
  sent = [];
  lives = { ann: 'live', bob: 'live' };
  publishes = [];
  holdsReads = false;
  reads = [];
  drafts = { ann: { md: 'start', version: 'elsewhere-1', at: Date.now() - 60_000 }, bob: { md: 'bobs', version: 'elsewhere-2', at: Date.now() - 60_000 } };
  await logIn(ANN);
});

afterEach(async () => {
  who = NOBODY;
  auth.forgetMe();
  await logIn(BOB);
  await settle(60_000);
  dropTimers();
});

const changes: Record<string, () => Promise<unknown>> = {
  one: () => auth.logout(),
  two: () => logIn(BOB),
  three: async () => auth.forgetMe(),
  four: () => {
    whoDown = true;
    return logIn(BOB);
  }
};

for (const [way, change] of Object.entries(changes)) {
  test(`the editor starts afresh, way ${way}`, async () => {
    const editor = await openEditor();
    editor.type('sunflower **seeds**');
    await settle(1_000);
    htmlToMarkdown('<p>sunflower field</p>');
    htmlToMarkdown('<p>sunflower oil</p>');
    await editor.close();
    assert.deepEqual([desksHeld(), textsHeld('sunflower') >= 4], [1, true]);
    await change();
    await settle();
    assert.deepEqual([desksHeld(), textsHeld('sunflower')], [0, 0]);
    assert.deepEqual(sent, ['ann sunflower **seeds**']);
  });
}

test('the editor starts afresh, closed late', async () => {
  const editor = await openEditor();
  editor.type('sunflower');
  await settle(1_000);
  await auth.logout();
  await editor.close();
  assert.deepEqual([desksHeld(), textsHeld('sunflower')], [0, 0]);
});

test('a save on its way ends as before', async () => {
  const editor = await openEditor();
  const waiting: (() => void)[] = [];
  saves = waiting;
  editor.type('sunflower');
  await settle(1_000);
  assert.equal(waiting.length, 1);
  await editor.close();
  auth.forgetMe();
  await settle();
  assert.equal(desksHeld(), 1);
  saves = 'ok';
  waiting.forEach((go) => go());
  await settle();
  assert.deepEqual(sent, ['ann sunflower']);
  assert.equal(desksHeld(), 0);
});

test('an unsent edit comes back', async () => {
  const editor = await openEditor();
  saves = 'down';
  editor.type('sunflower');
  await settle(1_000);
  await editor.close();
  auth.forgetMe();
  await settle();
  saves = 'ok';
  await logIn(ANN);
  const again = await openEditor();
  assert.equal(again.shown(), 'sunflower');
  await settle(1_000);
  assert.deepEqual(sent, ['ann sunflower']);
  await again.close();
});

test('an unsent edit of before is not taken over', async () => {
  const editor = await openEditor();
  saves = 'down';
  editor.type('sunflower');
  await settle(1_000);
  await editor.close();
  auth.forgetMe();
  await settle();
  assert.equal(desksHeld(), 1);
  saves = 'ok';
  await logIn(BOB);
  assert.equal(desksHeld(), 0);
  const bobs = await openEditor('bob');
  assert.equal(bobs.shown(), 'bobs');
  await bobs.close();
  assert.deepEqual(sent, []);
});

async function publishUnanswered(closes: 'before' | 'after' = 'after') {
  const before = new Set(listeners);
  const shown: string[] = [];
  onLive('ann', (live) => void shown.push(live.blocks[0]!.md));
  let desk: InstanceType<typeof AboutDesk> | null = await openDesk('ann');
  const close = desk.open({ changed: () => undefined, saved: () => undefined, place: () => undefined, stopped: () => undefined });
  await settle();
  desk.remember(true);
  desk.edit([block('sunflower')], 16, false);
  await settle(1_000);
  await desk.flush(true);
  const held = new WeakRef(desk);
  void desk.goLive((screen, turn, timeoutMs) => api.publishAbout('ann', screen.blocks, screen.cols, undefined, turn, timeoutMs)).catch(() => undefined);
  desk = null;
  await settle();
  assert.equal(publishes.length, 1);
  const fail = async () => {
    publishes.shift()!();
    await settle();
  };
  if (closes === 'after') await fail();
  close();
  await settle();
  const more = () => [...listeners].filter((one) => !before.has(one)).map((one) => one.split(' ').slice(0, 2).join(' ')).sort();
  return {
    shown,
    fail,
    more,
    isHeld: async () => {
      for (let i = 0; i < 5; i++) {
        await settle();
        clock.mock.resetCalls();
        collect();
      }
      return held.deref() !== undefined;
    }
  };
}

const LOOKING = ['document visibilitychange', 'window focus', 'window online', 'window pageshow'];

const ends: Record<string, () => Promise<unknown>> = {
  one: () => auth.logout(),
  two: () => logIn(BOB),
  three: async () => {
    auth.forgetMe();
    await settle();
    await logIn(BOB);
  },
  four: async () => {
    whoDown = true;
    await logIn(BOB);
    whoDown = false;
    await auth.reloadMe();
  },
  five: async () => {
    await auth.logout();
    await logIn(ANN);
  }
};

for (const [way, end] of Object.entries(ends)) {
  test(`the check after an unanswered publish ends, way ${way}`, async () => {
    const press = await publishUnanswered();
    assert.deepEqual(press.more(), LOOKING);
    await end();
    await settle();
    assert.deepEqual(press.more(), []);
    assert.equal(await press.isHeld(), false);
    assert.equal(desksHeld(), 0);
  });

  test(`the check after an unanswered publish ends when the publish fails late, way ${way}`, async () => {
    const press = await publishUnanswered('before');
    await end();
    await settle();
    await press.fail();
    assert.deepEqual(press.more(), []);
    if (way === 'five') await auth.logout();
    assert.equal(await press.isHeld(), false);
    assert.equal(desksHeld(), 0);
  });
}

test('the check after an unanswered publish ends for an editor of before', async () => {
  const press = await publishUnanswered();
  const editor = await openEditor();
  await editor.close();
  assert.deepEqual(press.more(), LOOKING);
  await auth.logout();
  await settle();
  assert.deepEqual(press.more(), []);
  assert.equal(await press.isHeld(), false);
});

test('a running check after an unanswered publish ends and shows nothing', async () => {
  const press = await publishUnanswered();
  holdsReads = true;
  await settle(20_000);
  assert.equal(reads.length, 1);
  await auth.logout();
  await settle();
  assert.deepEqual(press.more(), []);
  holdsReads = false;
  reads.forEach((go) => go());
  await settle();
  assert.deepEqual(press.more(), []);
  assert.deepEqual(press.shown, []);
  assert.equal(await press.isHeld(), false);
});

for (const late of [false, true]) {
  test(`the check after an unanswered publish goes on for the same person${late ? ', failed late' : ''}`, async () => {
    const press = await publishUnanswered(late ? 'before' : 'after');
    auth.forgetMe();
    await settle();
    if (late) await press.fail();
    assert.deepEqual(press.more(), LOOKING);
    await logIn(ANN);
    assert.deepEqual(press.more(), LOOKING);
    drafts.ann = { md: 'sunflower', version: stamped, at: Date.now() };
    lives.ann = 'sunflower';
    window.dispatchEvent(new Event('focus'));
    await settle(20_000);
    assert.deepEqual(press.more(), []);
    assert.deepEqual(press.shown, ['sunflower']);
  });
}
