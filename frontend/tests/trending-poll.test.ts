import './alias.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, mock, test } from 'node:test';

type Reply = (response: Response) => void;

const asked: string[] = [];
let held: Reply[] | null = null;
let joined: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const answer = (mine: string[]) => json({ updated_at: 1, groups: ['otters', 'crabs'].map((name) => ({ name, members: 1, mine: mine.includes(name) })) });
const kept = new Map<string, string>();
const page = Object.assign(new EventTarget(), { location: { pathname: '/', href: 'https://example.test/', origin: 'https://example.test' } });
Object.assign(globalThis, {
  window: page,
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  location: page.location,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', cookie: '' }),
  fetch: (url: string) => {
    const path = new URL(url, page.location.href).pathname;
    asked.push(path);
    if (path === '/api/explore') return Promise.resolve(json({ yours: [], discover: [] }));
    if (path !== '/api/groups/trending') return Promise.resolve(json(path === '/api/groups' ? [] : {}));
    const waiting = held;
    if (waiting) return new Promise<Response>((reply) => waiting.push(reply));
    return Promise.resolve(answer(joined));
  }
});

const { focusManager, onlineManager, QueryObserver } = await import('@tanstack/react-query');
const { trendingQuery } = await import('../src/infra/atoms/home-atoms.ts');
const { joinGroup, leaveGroup } = await import('../src/infra/atoms/groups-atoms.ts');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { queryClient } = await import('../src/infra/query-client.ts');
const { store } = await import('../src/infra/store.ts');
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } });
queryClient.mount();

const trending = () => asked.filter((path) => path === '/api/groups/trending').length;
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
};

const comeBack = async () => {
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await settle();
};

let leave = () => {};
let marks = (): string[] | undefined => undefined;
function mountHome() {
  const home = new QueryObserver(queryClient, trendingQuery);
  leave = home.subscribe(() => {});
  marks = () => home.getCurrentResult().data?.groups.filter((group) => group.mine).map((group) => group.name);
}

async function openHome() {
  queryClient.clear();
  asked.length = 0;
  mountHome();
  await settle();
  assert.equal(trending(), 1);
}

async function openHomeAs(name: string, mine: string[]) {
  store.set(meAtom, name);
  joined = mine;
  await openHome();
  assert.deepEqual(marks(), mine);
}

after(() => queryClient.unmount());
afterEach(async () => {
  for (const reply of held ?? []) reply(answer([]));
  await settle();
  leave();
  queryClient.clear();
  held = null;
  joined = [];
  mock.timers.reset();
  kept.clear();
});

test('an open home page asks for trending groups at most once a minute', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  await openHome();
  for (let second = 1; second <= 60; second++) {
    mock.timers.tick(1000);
    await settle();
  }
  assert.equal(trending() - 1, 1);
});

test('leaving a group asks for the joined marks right away', async () => {
  await openHome();
  await leaveGroup('otters');
  await settle();
  assert.equal(trending(), 2);
});

test('logging in or out asks for the joined marks right away, the first answer about me does not', async () => {
  await openHome();
  store.set(meAtom, 'otter');
  await settle();
  assert.equal(trending(), 1);
  store.set(meAtom, null);
  await settle();
  assert.equal(trending(), 2);
  store.set(meAtom, 'otter');
  await settle();
  assert.equal(trending(), 3);
});

for (const next of [null, 'bob']) {
  const change = next === null ? 'signing out' : 'another account signing in';

  test(`${change} clears the joined marks before the new answer lands, and keeps the list`, async () => {
    await openHomeAs('ann', ['otters']);
    const replies: Reply[] = (held = []);
    store.set(meAtom, next);
    assert.deepEqual(marks(), []);
    await settle();
    assert.equal(trending(), 2);
    assert.deepEqual(marks(), []);
    assert.equal(queryClient.getQueryData(trendingQuery.queryKey)?.groups.length, 2);
    replies[0](answer(['crabs']));
    await settle();
    assert.deepEqual(marks(), ['crabs']);
  });

  test(`${change} leaves no old joined mark when the new request fails`, async () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
    await openHomeAs('ann', ['otters']);
    const replies: Reply[] = (held = []);
    store.set(meAtom, next);
    await settle();
    replies[0](json({}, 500));
    await settle();
    mock.timers.tick(1000);
    await settle();
    replies[1](json({}, 500));
    await settle();
    assert.equal(queryClient.getQueryState(trendingQuery.queryKey)?.status, 'error');
    assert.deepEqual(marks(), []);
  });

  test(`${change} away from home shows no old joined mark on the way back`, async () => {
    await openHomeAs('ann', ['otters']);
    leave();
    held = [];
    store.set(meAtom, next);
    await settle();
    assert.equal(trending(), 1);
    mountHome();
    await settle();
    assert.equal(trending(), 2);
    assert.deepEqual(marks(), []);
  });

  test(`${change} drops a first answer asked for as the old account`, async () => {
    store.set(meAtom, 'ann');
    const replies: Reply[] = (held = []);
    await openHome();
    store.set(meAtom, next);
    await settle();
    replies[0](answer(['otters']));
    await settle();
    assert.equal(marks(), undefined);
    assert.equal(trending(), 2);
    replies[1](answer(['crabs']));
    await settle();
    assert.deepEqual(marks(), ['crabs']);
  });
}

test('signing in while a poll is running never brings the old joined marks back', async () => {
  await openHomeAs('ann', ['otters']);
  const replies: Reply[] = (held = []);
  void queryClient.refetchQueries({ queryKey: trendingQuery.queryKey });
  await settle();
  store.set(meAtom, null);
  store.set(meAtom, 'bob');
  await settle();
  replies[0](answer(['otters']));
  await settle();
  assert.deepEqual(marks(), []);
  replies.at(-1)?.(answer(['crabs']));
  await settle();
  assert.deepEqual(marks(), ['crabs']);
});

test('the desktop and the phone home share the one trending query', () => {
  for (const file of ['HomePage.tsx', 'phone-groups.tsx']) {
    const src = readFileSync(new URL(`../src/app/home/${file}`, import.meta.url), 'utf8');
    assert.ok(src.includes('useTrending()'), file);
    assert.ok(!src.includes('refetchInterval'), file);
  }
});

test('coming back to the tab asks for trending groups only once they are a minute old', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 3_600_000 });
  await openHome();
  for (let second = 2; second < 60; second += 2) {
    mock.timers.tick(2000);
    await comeBack();
  }
  assert.equal(trending(), 1);
  mock.timers.tick(2000);
  await comeBack();
  assert.equal(trending(), 2);
  await comeBack();
  assert.equal(trending(), 2);
});

test('coming back after the last request failed asks for trending groups at once', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() + 7_200_000 });
  await openHome();
  const replies: Reply[] = (held = []);
  void queryClient.refetchQueries({ queryKey: trendingQuery.queryKey });
  await settle();
  replies[0](json({}, 500));
  await settle();
  mock.timers.tick(1000);
  await settle();
  replies[1](json({}, 500));
  await settle();
  const before = trending();
  held = null;
  await comeBack();
  assert.equal(trending(), before + 1);
});

test('coming back after joining a group asks for the joined marks once', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 10_800_000 });
  await openHomeAs('ann', []);
  mock.timers.tick(1000);
  joined = ['crabs'];
  await joinGroup('crabs');
  mock.timers.tick(1000);
  await comeBack();
  assert.deepEqual(marks(), ['crabs']);
  assert.equal(trending(), 2);
  mock.timers.tick(1000);
  await comeBack();
  assert.equal(trending(), 2);
});

test('coming back after joining a group in another tab asks for the joined marks once', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 14_400_000 });
  await openHomeAs('ann', []);
  mock.timers.tick(1000);
  joined = ['crabs'];
  kept.set('groups-mark', String(Date.now()));
  mock.timers.tick(1000);
  await comeBack();
  assert.deepEqual(marks(), ['crabs']);
  mock.timers.tick(1000);
  await comeBack();
  assert.equal(trending(), 2);
});

test('opening home again and a reconnect ask for trending groups however new they are', async () => {
  await openHome();
  leave();
  mountHome();
  await settle();
  assert.equal(trending(), 2);
  onlineManager.setOnline(false);
  onlineManager.setOnline(true);
  await settle();
  assert.equal(trending(), 3);
});

for (const next of [null, 'bob']) {
  test(`coming back right after ${next ? 'another account signed in' : 'signing out'} shows nothing of the old account, even when the refresh fails`, async () => {
    await openHomeAs('ann', ['otters']);
    const replies: Reply[] = (held = []);
    void queryClient.refetchQueries({ queryKey: trendingQuery.queryKey });
    await settle();
    store.set(meAtom, next);
    await settle();
    replies[0](answer(['otters']));
    await comeBack();
    assert.deepEqual(marks(), []);
    mock.timers.enable({ apis: ['setTimeout'] });
    replies[1](json({}, 500));
    await settle();
    mock.timers.tick(1000);
    await settle();
    replies[2]?.(json({}, 500));
    await settle();
    assert.deepEqual(marks(), []);
    const before = trending();
    held = null;
    joined = next ? ['crabs'] : [];
    await comeBack();
    assert.equal(trending(), before + 1);
    assert.deepEqual(marks(), joined);
  });
}

test('home opened in a short break has its groups seconds after it, not a minute', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  queryClient.clear();
  asked.length = 0;
  const replies: Reply[] = (held = []);
  mountHome();
  await settle();
  replies[0](json({}, 503));
  await settle();
  mock.timers.tick(1000);
  await settle();
  replies[1](json({}, 503));
  await settle();
  held = null;
  for (let second = 1; second <= 5; second++) {
    mock.timers.tick(1000);
    await settle();
  }
  assert.equal(trending(), 3);
  assert.equal(queryClient.getQueryData(trendingQuery.queryKey)?.groups.length, 2);
});
