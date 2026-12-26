import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { tab } from './fake-history.ts';
import { says, setStage, settle, stage } from './fake-page.ts';

await setStage([], '/', /\/(router|lazy-part)\.tsx$/);
stage.answer = () => says(200, {});

const on = tab([null]);
Object.assign(globalThis, {
  history: on.history,
  sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
  addEventListener: on.window.addEventListener.bind(on.window),
  removeEventListener: () => undefined
});
Object.defineProperty(globalThis, 'location', { configurable: true, get: () => on.window.location });
Object.assign(document, { defaultView: globalThis });

const { createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RouterProvider } = await import('react-router-dom');
const { cropPicture, cropRequestAtom, dropCrop } = await import('../src/infra/atoms/crop-atoms.ts');
const { groupSlugsAtom } = await import('../src/infra/group-slugs.ts');
const { store } = await import('../src/infra/store.ts');
const { router } = await import('../src/router.tsx');

const PICTURE = { title: 'this picture', size: { width: 1, height: 1 }, qualities: [1], max: 1 };
const PNG = new File(['png'], 'a.png', { type: 'image/png' });
const ZEROS = Array.from({ length: 9 }, () => 0);
const GIF = new File([Uint8Array.from([...Buffer.from('GIF89a'), ...ZEROS.slice(2), 0x2c, ...ZEROS, 1, 1, 0, 0, 0x2c, ...ZEROS, 1, 1, 0, 0, 0x3b])], 'a.gif', { type: 'image/gif' });

createRoot(document.createElement('div')).render(createElement(RouterProvider, { router }));
await settle();

const go = async (to: string, how?: { replace?: boolean }) => {
  await router.navigate(to, how);
  await settle();
};
const answerOf = (cut: Promise<Blob | null>) => Promise.race([cut, settle().then(() => 'open' as const)]);
const openCrop = async () => {
  let answer: { picture: Blob | null } | null = null;
  void cropPicture(PNG, PICTURE).then((picture) => (answer = { picture }));
  await settle();
  assert.ok(store.get(cropRequestAtom), 'the crop step opens');
  return () => answer;
};

afterEach(() => dropCrop());

for (const [from, to] of [
  ['/profile/ann', '/'],
  ['/profile/ann', '/profile/bob'],
  ['/groups', '/groups/club'],
  ['/groups/club/general', '/groups/den/general'],
  ['/groups/club', '/groups'],
  ['/profile/ann', '/about-me/ann']
] as const)
  test(`the crop step of ${from} leaves for ${to}`, async () => {
    await go(from);
    const answer = await openCrop();
    await go(to);
    assert.equal(store.get(cropRequestAtom), null);
    assert.deepEqual(answer(), { picture: null });
  });

test('the crop step leaves with a step back', async () => {
  await go('/news');
  await go('/profile/ann');
  const answer = await openCrop();
  on.history.back();
  await on.settle();
  await settle();
  assert.equal(router.state.location.pathname, '/news');
  assert.equal(store.get(cropRequestAtom), null);
  assert.deepEqual(answer(), { picture: null });
});

for (const [what, from, to, replace] of [
  ['another query', '/groups', '/groups?q=den', false],
  ['another hash', '/profile/ann', '/profile/ann#words', false],
  ['the same address', '/profile/ann', '/profile/ann', true],
  ['another channel of the group', '/groups/club/general', '/groups/club/talk', false]
] as const)
  test(`the crop step stays for ${what}`, async () => {
    await go(from);
    const answer = await openCrop();
    const request = store.get(cropRequestAtom);
    await go(to, { replace });
    assert.equal(store.get(cropRequestAtom), request);
    assert.equal(answer(), null);
  });

test('the crop step stays when its group gets another address', async () => {
  await go('/groups/chess');
  const answer = await openCrop();
  store.set(groupSlugsAtom, { slugs: { chess: 'chess-club' }, keys: { 'chess-club': 'chess' } });
  await settle();
  assert.equal(router.state.location.pathname, '/groups/chess-club');
  assert.ok(store.get(cropRequestAtom));
  assert.equal(answer(), null);
});

for (const [what, file] of [
  ['still', PNG],
  ['moving', GIF]
] as const)
  test(`a ${what} picture still being read when its page is left gives nothing`, async () => {
    await go('/profile/ann');
    const { promise: held, resolve: read } = Promise.withResolvers<void>();
    const slow = Object.assign(new File([file], file.name, { type: file.type }), { arrayBuffer: () => held.then(() => file.arrayBuffer()) });
    const cut = cropPicture(slow, { ...PICTURE, animates: true });
    await go('/news');
    read();
    assert.equal(await answerOf(cut), null);
    assert.equal(store.get(cropRequestAtom), null);
  });
