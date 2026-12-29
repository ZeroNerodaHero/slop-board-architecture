import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { TAB_DEAD_MS, TAB_PING_MS } from '../src/infra/rt/wire.ts';
import { rig } from './rt-harness.ts';

await import('./alias.ts');

const TOPIC = 'chat:club/*';
const ROOM = 'chat:club/general';

const { clock, core, socket, tab, up } = rig();
const heardByWindow = new Map<string, (e: object) => void>();
let reloads = 0;
let viewer: string | null = 'amy';
let whoFails = false;
let onItsWay: Promise<void> | null = null;
let whoAsked = 0;

class Port {
  onmessage: ((e: { data: object }) => void) | null = null;
  open = true;
  heard = true;
  say = core.connect({ post: (msg) => queueMicrotask(() => this.open && this.onmessage?.({ data: msg })), close: () => (this.heard = false) });
  start() {}
  close() {
    this.open = false;
  }
  postMessage(msg: Parameters<typeof this.say>[0]) {
    if (this.open && this.heard) this.say(msg);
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
  const name = viewer;
  await onItsWay;
  return whoFails ? new Response('{"error":"down"}', { status: 503 }) : new Response(JSON.stringify({ id: name, name }));
}) as typeof fetch;

const { startEvents, onEvents } = await import('../src/infra/events.ts');
const { loadMe, meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts');
const { store } = await import('../src/infra/store.ts');

mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 1_000_000 });
await loadMe();
startEvents();
let other = tab();
up();

const room = serverChat('club');
room.showChannel('general');
room.join();
let opened = 0;
onEvents((event) => {
  if (event.type === 'link' && event.phase === 'open') opened += 1;
});

let ids = 0;
const line = (id: number, text = `line ${id}`, from = 'ben') => ({ type: 'message', topic: ROOM, id: `${id}-0`, from, text, verified: true, groups: [], avatar: null, at: id });
const live = (text?: string, from?: string) => socket().hear(line(++ids, text, from));
const lines = () => store.get(room.linesAtom).map((one) => one.text);
const grey = () => store.get(room.pendingAtom).filter((one) => one.pending === 'sending').length;
const says = () => socket().sent.filter((frame) => frame.type === 'say');
const asked = () => socket().lastSub()?.topics ?? [];

async function settle() {
  for (let i = 0; i < 40; i++) await Promise.resolve();
  await new Promise((done) => setImmediate(done));
  const sub = socket().lastSub();
  if (sub) socket().hear({ type: 'subbed', rev: sub.rev, topics: sub.topics, refused: [], evicted: [] });
  await new Promise((done) => setImmediate(done));
}

async function pass(ms: number) {
  for (let done = 0; done < ms; done += 500) {
    mock.timers.tick(500);
    await settle();
  }
}

const leave = () => heardByWindow.get('pagehide')!({ persisted: true });
const back = () => heardByWindow.get('pageshow')!({ persisted: true });

function silent(ms: number) {
  for (let done = 0; done < ms; done += TAB_PING_MS) {
    clock.advance(TAB_PING_MS);
    other.send({ kind: 'ping' });
    socket().hear({ type: 'beat', at: 0 });
  }
}

async function send(text: string) {
  room.setDraft(text);
  await room.send();
  await settle();
}

await settle();

test('a page that comes back from the page cache hears its topics again, and what it missed', async () => {
  live();
  await settle();
  assert.deepEqual(lines(), ['line 1']);
  leave();
  assert.deepEqual(asked(), [], 'a page that left holds nothing');
  const before = opened;
  back();
  await settle();
  assert.deepEqual(asked(), [TOPIC]);
  assert.equal(opened, before + 1, 'the pages catch up once');
  assert.ok(socket().subs().some((sub) => sub.since?.[ROOM] === '1-0'), 'the lines after the last one it has are asked for');
  live();
  await settle();
  assert.deepEqual(lines(), ['line 1', 'line 2']);
});

test('a page the worker dropped for its silence is told so, and comes back the same way', async () => {
  silent(TAB_DEAD_MS * 2);
  await settle();
  assert.equal(core.tabCount(), 2);
  assert.deepEqual(asked(), [TOPIC]);
  live();
  await settle();
  assert.deepEqual(lines().at(-1), `line ${ids}`);
});

test('after a laptop sleeps for minutes every tab was let go and the socket is shut, and the page comes back on a new one', async () => {
  const asleep = socket();
  clock.advance(TAB_DEAD_MS * 10);
  assert.notEqual(asleep.closedBy, null);
  assert.equal(other.closed, true);
  await settle();
  assert.notEqual(socket(), asleep);
  assert.equal(core.tabCount(), 1);
  other = tab();
  up();
  await settle();
  assert.deepEqual(asked(), [TOPIC]);
  assert.ok(socket().subs().some((sub) => sub.since?.[ROOM] === `${ids}-0`));
  live();
  await settle();
  assert.equal(lines().at(-1), `line ${ids}`);
});

test('a tab that is really gone is still let go', () => {
  const dead = tab();
  assert.equal(core.tabCount(), 3);
  for (let i = 0; i < 9; i++) {
    mock.timers.tick(TAB_PING_MS);
    silent(TAB_PING_MS);
  }
  assert.equal(dead.closed, true);
  assert.equal(core.tabCount(), 2);
});

test('lines that come late are put where they belong, older than all that is kept stay out', async () => {
  const from = ids;
  ids += 5;
  socket().hear(line(from + 5));
  socket().hear(line(from + 3));
  socket().hear(line(from + 4));
  socket().hear(line(0));
  await settle();
  assert.deepEqual(lines().slice(-3), [`line ${from + 3}`, `line ${from + 4}`, `line ${from + 5}`]);
  assert.equal(lines().includes('line 0'), false);
});

test('a line that reached the server while its answer was lost stops being grey, with no word that it failed', async () => {
  await send('made it');
  assert.equal(grey(), 1);
  leave();
  back();
  await settle();
  live('made it', 'amy');
  await settle();
  assert.equal(grey(), 0);
  await pass(11_000);
  assert.equal(lines().filter((text) => text === 'made it').length, 1);
  assert.equal(store.get(room.draftAtom), '');
  assert.equal(store.get(room.noticeAtom), null);
});

test('a line that never got an answer goes back in the box, and goes again under the same key', async () => {
  await send('lost one');
  const key = says().at(-1)!.key;
  leave();
  back();
  await pass(11_000);
  assert.equal(grey(), 0);
  assert.equal(store.get(room.draftAtom), 'lost one');
  await room.send();
  await settle();
  assert.equal(says().at(-1)!.key, key);
  live('lost one', 'amy');
  await settle();
  assert.equal(grey(), 0);
});

test('a line that failed because the page was away waits for an empty box, whole and in its own channel', async () => {
  const photo = { key: 'photo', file: new File(['x'], 'x.png'), previewUrl: 'blob:photo', status: 'ready' as const, id: 'photo' };
  store.set(room.picturesAtom, [photo]);
  await send('lost while away');
  const { key } = says().at(-1)!;
  room.setDraft('next words');
  leave();
  back();
  await pass(11_000);
  assert.equal(grey(), 0);
  assert.equal(store.get(room.draftAtom), 'next words');
  assert.deepEqual(store.get(room.readyIdsAtom), []);
  room.showChannel('side');
  assert.equal(store.get(room.draftAtom), '');
  await pass(2_000);
  assert.equal(store.get(room.draftAtom), '');
  const before = says().length;
  room.showChannel('general');
  await settle();
  assert.equal(store.get(room.draftAtom), 'next words');
  room.setDraft('');
  await pass(2_000);
  assert.equal(store.get(room.draftAtom), 'lost while away');
  assert.deepEqual(store.get(room.readyIdsAtom), ['photo']);
  assert.equal(says().length, before, 'nothing goes out by itself');
  await room.send();
  await settle();
  assert.equal(says().at(-1)!.key, key);
  socket().hear({ ...line(++ids, 'lost while away', 'amy'), images: ['photo'] });
  await settle();
  assert.equal(grey(), 0);
});

test('a line that failed because the page was away, but turns up later, is not given back', async () => {
  room.seedChannels({ general: [] });
  await send('late but there');
  room.setDraft('next words');
  leave();
  back();
  await pass(11_000);
  live('late but there', 'amy');
  await settle();
  room.setDraft('');
  await pass(2_000);
  assert.equal(store.get(room.draftAtom), '');
  assert.equal(lines().filter((text) => text === 'late but there').length, 1);
});

test('a line sent before the page knows who it is waits, and goes out once', async () => {
  let go = () => {};
  await pass(10_000);
  onItsWay = new Promise((done) => (go = done));
  const before = says().length;
  leave();
  back();
  await send('early');
  assert.equal(says().length, before);
  assert.deepEqual(asked(), []);
  onItsWay = null;
  go();
  await settle();
  assert.equal(says().length, before + 1);
  live('early', 'amy');
  await settle();
  assert.equal(grey(), 0);
});

test('while it is not known who is signed in nothing is heard, and it asks again until it is', async () => {
  leave();
  whoFails = true;
  whoAsked = 0;
  back();
  await pass(5_000);
  assert.ok(whoAsked > 1);
  assert.deepEqual(asked(), []);
  assert.equal(store.get(meAtom), 'amy', 'a failed ask signs nobody out');
  assert.equal(store.get(room.phaseAtom), 'closed');
  whoFails = false;
  await pass(10_000);
  assert.deepEqual(asked(), [TOPIC]);
  assert.equal(store.get(room.phaseAtom), 'open');
  assert.equal(reloads, 0);
});

test('an answer from an earlier return does not count', async () => {
  let go = () => {};
  onItsWay = new Promise((done) => (go = done));
  leave();
  back();
  await settle();
  leave();
  viewer = null;
  back();
  go();
  onItsWay = null;
  await settle();
  assert.equal(reloads, 1);
  assert.deepEqual(asked(), []);
  viewer = 'amy';
});

for (const [what, now] of [['signed out', null], ['switched account', 'cat']] as const) {
  test(`${what} in another tab meanwhile: the page loads afresh and hears nothing`, async () => {
    leave();
    viewer = 'amy';
    back();
    await settle();
    assert.deepEqual(asked(), [TOPIC]);
    leave();
    reloads = 0;
    viewer = now;
    const before = opened;
    back();
    await settle();
    assert.equal(reloads, 1);
    assert.deepEqual(asked(), []);
    assert.equal(opened, before, 'no page asks for anything as the other account');
  });
}
