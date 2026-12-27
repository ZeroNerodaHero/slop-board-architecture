import assert from 'node:assert/strict';
import { test } from 'node:test';

import { setStage, settle } from './fake-page.ts';

await setStage([], '/', /\/page-turns\.ts$/);

const { createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RouterProvider, createMemoryRouter } = await import('react-router-dom');
const { RENAMED, pageAfter, usePageTurns } = await import('../src/infra/page-turns.ts');

const RENAME = { replace: true, state: RENAMED };

async function visit(...entries: string[]) {
  const drawn: [string, number][] = [];
  const router = createMemoryRouter([{ path: '*', Component: () => (drawn.push([router.state.location.pathname, usePageTurns()]), null) }], { initialEntries: entries });
  createRoot(document.createElement('div')).render(createElement(RouterProvider, { router }));
  await settle();
  return {
    drawn,
    turns: () => drawn.at(-1)?.[1],
    go: async (to: string | number, how?: object) => {
      await (typeof to === 'number' ? router.navigate(to) : router.navigate(to, how));
      await settle();
    }
  };
}

test('a renamed page is the same page, however often it is renamed', async () => {
  const at = await visit('/groups/club/old');
  await at.go('/groups/crew/old', RENAME);
  await at.go('/groups/crew/fresh', RENAME);
  assert.deepEqual([at.turns(), at.drawn.at(-1)?.[0]], [0, '/groups/crew/fresh']);
  assert.ok(at.drawn.every(([, turns]) => turns === 0));
});

test('a press is another page, also when that page took the old name', async () => {
  const at = await visit('/groups/club/old');
  await at.go('/groups/club/fresh', RENAME);
  await at.go('/groups/club/old');
  assert.equal(at.turns(), 1);
});

test('a press that replaces the address is another page', async () => {
  const at = await visit('/groups/club/old');
  await at.go('/groups/club/side', { replace: true });
  assert.equal(at.turns(), 1);
});

test('back and forward are other pages, also to an address left by a rename', async () => {
  const at = await visit('/groups/club/old');
  await at.go('/groups/club/fresh', RENAME);
  await at.go('/people');
  await at.go(-1);
  await at.go(1);
  assert.equal(at.turns(), 3);
});

test('another query, another hash and the same address are the same page', async () => {
  const at = await visit('/groups/club/old');
  await at.go('/groups/club/old?voice=talk');
  await at.go('/groups/club/old#words');
  await at.go('/groups/club/old');
  assert.equal(at.turns(), 0);
});

test('a rename and a press drawn at once are another page', () => {
  const at = { pathname: '/groups/club/old', turns: 0 };
  assert.deepEqual(pageAfter(at, { pathname: '/groups/club/side', state: null }, 'PUSH'), { pathname: '/groups/club/side', turns: 1 });
  assert.deepEqual(pageAfter(at, { pathname: '/groups/club/fresh', state: RENAMED }, 'POP'), { pathname: '/groups/club/fresh', turns: 1 });
});
