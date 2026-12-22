import './alias.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, mock, test } from 'node:test';

const asked: string[] = [];
const page = Object.assign(new EventTarget(), { location: { pathname: '/', href: 'https://example.test/', origin: 'https://example.test' } });
Object.assign(globalThis, {
  window: page,
  location: page.location,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', cookie: '' }),
  fetch: (url: string) => {
    const path = new URL(url, page.location.href).pathname;
    asked.push(path);
    const body = path === '/api/groups/trending' ? { updated_at: 1, groups: [] } : path === '/api/groups' ? [] : {};
    return Promise.resolve(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }));
  }
});

const { QueryObserver } = await import('@tanstack/react-query');
const { trendingQuery } = await import('../src/infra/atoms/home-atoms.ts');
const { leaveGroup } = await import('../src/infra/atoms/groups-atoms.ts');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { queryClient } = await import('../src/infra/query-client.ts');
const { store } = await import('../src/infra/store.ts');

const trending = () => asked.filter((path) => path === '/api/groups/trending').length;
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
};

let leave = () => {};
async function openHome() {
  queryClient.clear();
  asked.length = 0;
  leave = new QueryObserver(queryClient, trendingQuery).subscribe(() => {});
  await settle();
  assert.equal(trending(), 1);
}

afterEach(() => {
  leave();
  queryClient.clear();
  mock.timers.reset();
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

test('the desktop and the phone home share the one trending query', () => {
  for (const file of ['HomePage.tsx', 'phone-lists.tsx']) {
    const src = readFileSync(new URL(`../src/app/home/${file}`, import.meta.url), 'utf8');
    assert.ok(src.includes('useQuery(trendingQuery)'), file);
    assert.ok(!src.includes('refetchInterval'), file);
  }
});
