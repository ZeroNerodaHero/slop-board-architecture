import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';

import type { ToCore } from '../src/infra/rt/core.ts';
import { rig } from './rt-harness.ts';

await import('./alias.ts');

const TOPIC = 'chat:club/*';
const ROOM = 'chat:club/general';

let bed = rig();
const ports = new Set<Port>();
const heardByWindow = new Map<string, (e: object) => void>();
let reloads = 0;
let viewer: string | null = 'amy';
let whoFails = false;
let whoAsked = 0;

class Port {
  onmessage: ((e: { data: object }) => void) | null = null;
  heard = true;
  say: (msg: ToCore) => void = () => undefined;
  constructor() {
    ports.add(this);
    this.join();
  }
  join() {
    this.say = bed.core.connect({ post: (msg) => queueMicrotask(() => ports.has(this) && this.onmessage?.({ data: msg })), close: () => (this.heard = false) });
  }
  start() {}
  close() {
    ports.delete(this);
  }
  postMessage(msg: ToCore) {
    if (ports.has(this) && this.heard) this.say(msg);
  }
}

const page = Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector: () => ({ content: 'b1' }) });
const location = Object.assign(new URL('http://local/groups/club'), { reload: () => void (reloads += 1) });
Object.assign(globalThis, { window: globalThis, document: page, location });
Object.assign(globalThis, { addEventListener: (type: string, fn: (e: object) => void) => heardByWindow.set(type, fn), removeEventListener: () => undefined });
Object.assign(globalThis, { SharedWorker: class { port = new Port() } });
globalThis.fetch = (async (path: string) => {
  if (path !== '/api/me') return new Response('{}');
  whoAsked += 1;
  return whoFails ? new Response('{"error":"down"}', { status: 503 }) : new Response(JSON.stringify({ id: viewer, name: viewer }));
}) as typeof fetch;

const { startEvents } = await import('../src/infra/events.ts');
const { loadMe } = await import('../src/infra/atoms/auth-atoms.ts');
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts');
const { store } = await import('../src/infra/store.ts');

mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 1_000_000 });
await loadMe();
startEvents();
bed.up();
const room = serverChat('club');
room.showChannel('general');
room.join();

let ids = 0;
const live = () => bed.socket().hear({ type: 'message', topic: ROOM, id: `${++ids}-0`, from: 'ben', text: `line ${ids}`, verified: true, groups: [], avatar: null, at: ids });
const lines = () => store.get(room.linesAtom).map((one) => one.text);
const asked = () => bed.sockets.at(-1)?.lastSub()?.topics ?? [];

async function settle() {
  await new Promise((done) => setImmediate(done));
  const socket = bed.sockets.at(-1);
  if (socket?.readyState === 0) bed.up();
  const sub = socket?.lastSub();
  if (sub) socket!.hear({ type: 'subbed', rev: sub.rev, topics: sub.topics, refused: [], evicted: [] });
  await new Promise((done) => setImmediate(done));
}

async function pass(ms: number) {
  for (let done = 0; done < ms; done += 500) {
    mock.timers.tick(500);
    bed.clock.advance(500);
    await settle();
  }
}

function newWorker() {
  bed.core.stop();
  bed = rig();
  for (const port of ports) {
    port.heard = true;
    port.join();
  }
}

afterEach(async () => {
  viewer = 'amy';
  whoFails = false;
  await pass(40_000);
  reloads = 0;
});

await settle();

test('a tab whose worker was started anew hears its topics again within three seconds, and what it missed', async () => {
  live();
  await settle();
  assert.deepEqual(lines(), ['line 1']);
  newWorker();
  await pass(3_000);
  assert.deepEqual(asked(), [TOPIC]);
  assert.ok(bed.socket().subs().some((sub) => sub.since?.[ROOM] === '1-0'), 'the lines after the last one it has are asked for');
  live();
  await settle();
  assert.deepEqual(lines(), ['line 1', 'line 2']);
  assert.deepEqual([bed.sockets.length, bed.core.tabCount(), ports.size], [1, 1, 1]);
});

test('after 40 new workers the tab has one port, and asked once each time who it is', async () => {
  whoAsked = 0;
  for (let i = 0; i < 40; i++) {
    newWorker();
    await pass(3_000);
    assert.deepEqual([bed.sockets.length, bed.core.tabCount(), ports.size], [1, 1, 1]);
  }
  assert.equal(whoAsked, 40);
  live();
  await settle();
  assert.equal(lines().at(-1), `line ${ids}`);
});

test('40 other tabs opened and closed on the same worker change nothing for it', async () => {
  whoAsked = 0;
  for (let i = 0; i < 40; i++) {
    const other = bed.tab();
    await pass(1_500);
    other.send({ kind: 'bye' });
  }
  assert.deepEqual([whoAsked, bed.sockets.length, bed.core.tabCount(), ports.size], [0, 1, 1, 1]);
});

test('while it is not known who is signed in nothing is heard, and it asks again until it is', async () => {
  whoFails = true;
  whoAsked = 0;
  newWorker();
  await pass(5_000);
  assert.ok(whoAsked > 1);
  assert.deepEqual([asked(), bed.sockets.length], [[], 0]);
  whoFails = false;
  await pass(10_000);
  assert.deepEqual([asked(), bed.sockets.length, reloads], [[TOPIC], 1, 0]);
});

for (const [what, now] of [['signed out', null], ['switched account', 'cat']] as const) {
  test(`${what} in the tab that was closed: the page loads afresh and hears nothing`, async () => {
    newWorker();
    viewer = now;
    await pass(3_000);
    assert.equal(reloads, 1);
    assert.deepEqual([asked(), bed.sockets.length], [[], 0]);
    newWorker();
    viewer = 'amy';
    heardByWindow.get('pageshow')!({ persisted: true });
  });
}
