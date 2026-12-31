import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { FAILURES, leave, openPage, pass, says, see, setStage, stage } from './fake-page.ts';

await setStage([], '/groups/garden', /\/ModLists\.tsx$/);

const { createElement, useEffect, useState } = await import('react');
const { flushSync } = await import('react-dom');
const { api } = await import('../src/infra/api.ts');
const { RETRY_FIRST_MS } = await import('../src/infra/rt/wire.ts');
const { ListBox, usePaged } = await import('../src/app/explore/ModLists.tsx');

const FRAME_MS = 16;
const ANSWER_MS = 30;
const PART = 30;
const PEOPLE = Array.from({ length: 80 }, (_, i) => `pal${i}`);
const WEB_PAGE = () => new Response('<!doctype html><title>log in</title>', { status: 200, headers: { 'content-type': 'text/html' } });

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
  if (String(ask[0]).includes('cursor=')) asks.push(Date.now());
  await new Promise((done) => setTimeout(done, ANSWER_MS));
  return instant(...ask);
};

const scrollTo = (end: boolean) => {
  inView = end;
  watching?.();
};

let fails: (() => Response) | null = null;
stage.answer = (_, search) => {
  const from = Number(search.get('cursor') ?? 0);
  if (from && fails) return fails;
  const all = PEOPLE.filter((name) => name.includes(search.get('q') ?? ''));
  const items = all.slice(from, from + PART).map((name) => ({ name, avatar: null, reason: '', banned_at: 1, by: 'ann' }));
  return says(200, { items, next_cursor: from + PART < all.length ? String(from + PART) : null, total: all.length });
};

let names: string[] = [];
let more = false;
let type: (q: string) => void = () => undefined;
let refresh: () => void = () => undefined;
function Bans() {
  const [q, setQ] = useState('');
  const [round, setRound] = useState(0);
  const list = usePaged((ask) => api.groupBans('garden', ask), q, (ban) => ban.name, round);
  useEffect(() => {
    names = list.items?.map((ban) => ban.name) ?? [];
    more = list.more;
    type = (words) => flushSync(() => setQ(words));
    refresh = () => flushSync(() => setRound((n) => n + 1));
  });
  const box = { id: 'bans', label: 'banned', count: '', kind: 'cards', loading: list.items === null, empty: null, query: '', more: list.more, hasMore: list.hasMore, onMore: list.loadMore, children: null } as const;
  return createElement(ListBox, box);
}

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 });
  mock.method(Math, 'random', () => 0);
  inView = true;
  fails = null;
  asks = [];
});
afterEach(async () => {
  leave();
  await see('visible');
  mock.timers.reset();
  mock.restoreAll();
});

const open = async () => {
  await openPage('/groups/garden', { '/groups/garden': Bans });
  await pass(100);
};
const waits = () => asks.slice(1).map((at, i) => at - asks[i]!);

for (const [what, answer] of [...FAILURES, ['a 503', () => says(503, { error: 'down' })], ['a 429', () => says(429, { error: 'slow down' })], ['a refusal', () => says(403, { error: 'not allowed' })], ['a web page', WEB_PAGE]] as [string, () => Response][])
  test(`the next part of a list answers with ${what}: it is asked for again after longer and longer waits`, async () => {
    fails = answer;
    await open();
    await pass(30_000);
    assert.equal(asks.length, 7);
    assert.ok(waits().every((ms, i) => ms >= RETRY_FIRST_MS * 2 ** i), String(waits()));
    assert.deepEqual([names.length, more], [PART, true]);
    fails = null;
    await pass(30_000);
    assert.deepEqual([names, more], [PEOPLE, false]);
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
  fails = FAILURES[1]![1];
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

test('a list asked anew does not wait for the part that failed', async () => {
  fails = WEB_PAGE;
  await open();
  await pass(5_000);
  fails = null;
  asks = [];
  refresh();
  await pass(500);
  assert.deepEqual([names, more, asks.length], [PEOPLE, false, 2]);
});

test('a search after a failed part shows only what it found', async () => {
  fails = FAILURES[1]![1];
  await open();
  await pass(5_000);
  fails = null;
  type('pal1');
  await pass(2_000);
  assert.deepEqual([names, more], [PEOPLE.filter((name) => name.includes('pal1')), false]);
});

test('a closed list asks for nothing more', async () => {
  fails = FAILURES[1]![1];
  await open();
  await pass(1_000);
  const before = asks.length;
  leave();
  await see('hidden');
  await see('visible');
  await pass(60_000);
  assert.equal(asks.length, before);
});
