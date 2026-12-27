import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import type { AboutPage } from '../src/infra/about-blocks.ts';
import { body, Box, createElement, find, mount, page as doc, press } from './fake-dialog.ts';

const { store } = await import('../src/infra/store.ts');
const { unsentAtom } = await import('../src/infra/about-desk.ts');
const { askWhoAfresh } = await import('../src/infra/atoms/auth-atoms.ts');
const { About } = await import('../src/shared-components/About.tsx');

const page = { blocks: [], cols: 16, avatar: null, socials: { links: [] } } as unknown as AboutPage;
const owned = { name: 'ann', why: 'not published: down for a moment', owner: 'id-ann', nth: 1 };
const loose = { name: 'ann', why: 'not published: not logged in' };
let who = { id: 'id-ann', name: 'ann' };

globalThis.fetch = (async (url: string) => Response.json(url === '/api/me' ? who : page)) as typeof fetch;

let stage: ReturnType<typeof mount> | null = null;
const show = (props: { name?: string; edit?: boolean; seen?: boolean; editing?: boolean } = {}) => stage!.draw(createElement(About, { name: 'ann', edit: true, start: page, ...props }));
const leave = async () => {
  await stage?.drop();
  stage = null;
};
const said = () => find('about-unsent-notice-message')?.props.children;
const login = async (id: string, name: string) => {
  who = { id, name };
  await askWhoAfresh();
};

beforeEach(async () => {
  await login('id-ann', 'ann');
  store.set(unsentAtom, owned);
  stage = mount();
});
afterEach(leave);

test('leaving the profile keeps the reason, and it is there on the way back', async () => {
  await show();
  assert.equal(said(), 'down for a moment');
  await leave();
  assert.deepEqual(store.get(unsentAtom), owned);
  stage = mount();
  await show();
  assert.equal(said(), 'down for a moment');
});

test('hiding the notice while the profile stays keeps the reason', async () => {
  await show();
  await show({ seen: false });
  assert.deepEqual([said(), store.get(unsentAtom)], [undefined, owned]);
  await show({ seen: true });
  assert.equal(said(), 'down for a moment');
});

test('opening the editor keeps the reason for the editor to say', async () => {
  await show();
  await show({ editing: true });
  assert.deepEqual([said(), store.get(unsentAtom)], [undefined, owned]);
});

for (const button of ['ok', 'close'])
  test(`a press on ${button} clears the reason`, async () => {
    await show();
    await press(`about-unsent-notice-${button}`);
    assert.deepEqual([said(), store.get(unsentAtom)], [undefined, null]);
  });

test('ok still clears the reason after it was hidden and shown again', async () => {
  await show();
  await show({ seen: false });
  await show({ seen: true });
  await press('about-unsent-notice-ok');
  assert.equal(store.get(unsentAtom), null);
});

test('another account does not see the reason, and it waits for its owner', async () => {
  await login('id-bob', 'bob');
  await show({ name: 'bob' });
  assert.equal(said(), undefined);
  await show({ name: 'ann', edit: false });
  assert.equal(said(), undefined);
  await login('id-other', 'ann');
  await show({ name: 'ann' });
  assert.equal(said(), undefined);
  assert.equal(body.all().some((node) => node.nodeName === 'DIALOG'), false);
  assert.deepEqual(store.get(unsentAtom), owned);
});

test('the account changing under the open notice hides it and keeps the reason', async () => {
  await show();
  await login('id-bob', 'bob');
  await show();
  assert.deepEqual([said(), store.get(unsentAtom)], [undefined, owned]);
});

test('a reason with no owner still goes with the page', async () => {
  store.set(unsentAtom, loose);
  await show({ edit: false });
  assert.equal(said(), 'not logged in');
  await leave();
  assert.equal(store.get(unsentAtom), null);
});

test('somebody types as the notice comes: it is told and takes no focus, leaving the page keeps it, ok closes it', async () => {
  const modals = mock.method(Box.prototype, 'showModal');
  Object.assign(doc, { activeElement: Object.assign(new Box('div', doc), { isContentEditable: true, closest: () => null }) });
  try {
    await show();
    assert.deepEqual([modals.mock.callCount(), said(), find('about-unsent-notice')?.open, Boolean(find('about-unsent-notice-said')?.props.children)], [0, 'down for a moment', true, true]);
    await leave();
    assert.deepEqual(store.get(unsentAtom), owned);
    stage = mount();
    await show();
    await press('about-unsent-notice-ok');
    assert.deepEqual([said(), store.get(unsentAtom), modals.mock.callCount()], [undefined, null, 0]);
  } finally {
    Object.assign(doc, { activeElement: null });
    modals.mock.restore();
  }
});
