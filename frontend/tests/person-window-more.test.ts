import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { FAILURES, leave, openPage, pass, says, see, setStage, stage } from './fake-page.ts';

await setStage([], '/groups/garden', /\/GroupMod\.tsx$/);

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { GroupModHost, memberInfoAtom, openMemberInfo } = await import('../src/shared-components/GroupMod.tsx');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { roomAtom } = await import('../src/infra/atoms/room-atoms.ts');
const { RETRY_FIRST_MS } = await import('../src/infra/rt/wire.ts');
const { store } = await import('../src/infra/store.ts');

const FRAME_MS = 16;
const ANSWER_MS = 30;
const PART = 50;
const LINES = 120;
const WEB_PAGE = () => new Response('<!doctype html><title>log in</title>', { status: 200, headers: { 'content-type': 'text/html' } });
const NOT_LOADED = 'messages did not load';
const UNREACHED = 'could not reach the server';

type Node = Record<string, unknown>;
let nodes: Node[] = [];
const make = document.createElement.bind(document) as unknown as (name: string) => Node;
Object.assign(document, {
  createElement: (name: string) => {
    const node = Object.assign(make(name), { removeChild: (child: Node) => void (child.gone = true) });
    nodes.push(node);
    return node;
  }
});
const propsOf = (node: Node) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Record<string, unknown> | undefined;
const drawn = () => nodes.filter((node) => !node.gone).map((node) => propsOf(node) ?? {});
const said = () => drawn().find((props) => props.id === 'member-info-lines-status')?.children ?? '';
const lines = () => drawn().filter((props) => props['data-id']).map((props) => props['data-id']);

let inView = true;
let watching: (() => void) | null = null;
globalThis.IntersectionObserver = class {
  tell: () => void;
  constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
    this.tell = () => void setTimeout(() => watching === this.tell && seen([{ isIntersecting: inView }]), FRAME_MS);
  }
  observe() {
    watching = this.tell;
    this.tell();
  }
  disconnect() {
    if (watching === this.tell) watching = null;
  }
} as unknown as typeof IntersectionObserver;

let asks: number[] = [];
const instant = globalThis.fetch;
globalThis.fetch = async (...ask) => {
  if (String(ask[0]).includes('before=')) asks.push(Date.now());
  await new Promise((done) => setTimeout(done, ANSWER_MS));
  return instant(...ask);
};

const scrollTo = (end: boolean) => {
  inView = end;
  watching?.();
};

let fails: (() => Response) | null = null;
let failsAt: (from: number) => boolean = (from) => from > 0;
stage.answer = (path, search) => {
  if (!path.endsWith('/messages')) return says(200, { name: 'dan', owner: false, avatar: null, joined: 1, roles: [] });
  const from = Number(search.get('before') ?? 0);
  if (fails && failsAt(from)) return fails;
  const found = Array.from({ length: Math.min(PART, LINES - from) }, (_, i) => ({ id: `${from + i}-0`, channel: 'general', from: 'dan', text: 'words', at: 1, images: [] }));
  return says(200, { lines: found, next: from + PART < LINES ? String(from + PART) : null });
};

const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const ROOM = { name: 'garden', slug: 'garden', title: 'garden', owner: true, mine: true, public: true, perms: PERMS, roles: [], channels: [], roster: [], roster_next: null, voice: {} };

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 });
  mock.method(Math, 'random', () => 0);
  store.set(meAtom, 'ann');
  store.set(roomAtom, structuredClone(ROOM) as never);
  nodes = [];
  inView = true;
  fails = null;
  failsAt = (from) => from > 0;
  asks = [];
});
afterEach(async () => {
  leave();
  await see('visible');
  mock.timers.reset();
  mock.restoreAll();
});

const open = async () => {
  await openPage('/groups/garden', { '/groups/garden': () => createElement(GroupModHost, { server: 'garden' }) });
  flushSync(() => openMemberInfo('dan'));
  await pass(100);
};
const waits = () => asks.slice(1).map((at, i) => at - asks[i]!);

const WAYS: [string, () => Response, string][] = [
  ...FAILURES.map(([what, answer], i): [string, () => Response, string] => [what, answer, [UNREACHED, 'broke', UNREACHED][i]!]),
  ['a 503', () => says(503, { error: 'down' }), 'down'],
  ['a 429', () => says(429, { error: 'slow down' }), 'slow down'],
  ['a refusal', () => says(403, { error: 'not allowed' }), 'not allowed'],
  ['a web page', WEB_PAGE, UNREACHED],
  ['an answer without messages', () => says(200, null), NOT_LOADED]
];
for (const [what, answer, words] of WAYS)
  test(`the next part of a person's messages answers with ${what}: it is asked for again after longer and longer waits`, async () => {
    fails = answer;
    await open();
    await pass(30_000);
    assert.equal(asks.length, 7);
    assert.ok(waits().every((ms, i) => ms >= RETRY_FIRST_MS * 2 ** i), String(waits()));
    assert.deepEqual([lines().length, said()], [PART, words]);
    fails = null;
    await pass(30_000);
    assert.deepEqual([lines().length, new Set(lines()).size, said()], [LINES, LINES, '']);
    assert.equal(asks.length, 9);
  });

test('a server that names a wait is not asked before it is over', async () => {
  fails = () => says(429, { error: 'slow down', retry_after: 12 });
  await open();
  await pass(11_000);
  assert.equal(asks.length, 1);
  await pass(3_000);
  assert.equal(asks.length, 2);
});

test('nothing is asked while the end is out of view or the page is hidden', async () => {
  fails = () => says(500, { error: 'broke' });
  await open();
  await pass(100);
  scrollTo(false);
  await pass(60_000);
  assert.equal(asks.length, 1);
  scrollTo(true);
  await pass(100);
  assert.equal(asks.length, 2);
  await see('hidden');
  await pass(60_000);
  assert.equal(asks.length, 2);
  await see('visible');
  await pass(100);
  assert.equal(asks.length, 3);
});

test('a web page in place of the first messages ends the wait with words', async () => {
  fails = WEB_PAGE;
  failsAt = () => true;
  await open();
  await pass(5_000);
  assert.deepEqual([lines().length, said()], [0, UNREACHED]);
});

test('a closed window asks for nothing more', async () => {
  fails = () => says(500, { error: 'broke' });
  await open();
  await pass(1_000);
  const before = asks.length;
  assert.ok(before > 1);
  flushSync(() => store.set(memberInfoAtom, null));
  await see('hidden');
  await see('visible');
  await pass(60_000);
  assert.equal(asks.length, before);
});

test('nothing is asked once the right to read is gone, and all of it comes when it is back', async () => {
  const mayRead = (kick: boolean) => flushSync(() => store.set(roomAtom, { ...structuredClone(ROOM), perms: { ...PERMS, kick, ban: kick } } as never));
  fails = () => says(500, { error: 'broke' });
  await open();
  await pass(1_000);
  mayRead(false);
  const before = asks.length;
  await pass(60_000);
  assert.equal(asks.length, before);
  fails = null;
  mayRead(true);
  await pass(500);
  assert.deepEqual([lines().length, new Set(lines()).size, said()], [LINES, LINES, '']);
});
