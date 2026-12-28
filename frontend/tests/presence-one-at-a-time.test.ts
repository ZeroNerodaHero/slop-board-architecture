import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import './fetch-xhr.ts';
import { body, createElement, mount, nothing, page, wait } from './fake-dialog.ts';

type Choice = 'online' | 'dnd' | 'invisible';
type End = 'saved' | 'refused';
const text = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const seen = (choice: string) => (choice === 'invisible' ? 'offline' : choice);
const LINKS = { layout: 'row', size: 'medium', links: [] };
const WHO = { id: 'id-1', name: 'ann', renamed_at: null, has_password: false, held: [], oauth_verified: true };
let me: typeof WHO | { id: string; name: string } = WHO;
let server: Choice = 'online';
const puts: { to: string; pick: Choice; reach: (end: End) => void; answer: () => void; giveUp: () => void }[] = [];
let cut: (() => void) | null = null;
AbortSignal.timeout = () => {
  const limit = new AbortController();
  cut = () => limit.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  return limit.signal;
};
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (path.endsWith('/presence')) {
    const pick = (JSON.parse(String(init!.body)) as { status: Choice }).status;
    const giveUp = cut!;
    let reach!: (end: End) => void;
    let answer!: () => void;
    const reached = new Promise<End>((done) => (reach = done));
    const answered = new Promise<void>((done) => (answer = done));
    puts.push({ to: path.split('/')[3]!, pick, reach, answer, giveUp });
    const work = reached.then(async (end) => {
      if (end === 'saved') server = pick;
      await answered;
      return end === 'saved' ? text(200, { status: pick, presence: seen(pick) }) : text(503, { error: 'down for a moment' });
    });
    return Promise.race([work, new Promise<never>((_, stop) => init!.signal?.addEventListener('abort', () => stop(init!.signal!.reason)))]);
  }
  if (path === '/api/me') return text(200, me);
  if (path.endsWith('/avatar/use')) return text(200, { avatar: 5, custom_avatar: 5 });
  if (path.startsWith('/api/users/')) return text(200, { name: path.split('/')[3], bio: '', avatar: 5, socials: LINKS });
  return text(200, path === '/api/groups' ? [] : {});
}) as typeof fetch;
class Watcher {
  observe = nothing;
  disconnect = nothing;
}
Object.assign(page, { getElementById: () => null });
Object.assign(globalThis, { ResizeObserver: Watcher, location: new URL('http://local/'), localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing } });

const { MemoryRouter } = await import('react-router-dom');
const { store } = await import('../src/infra/store.ts');
const { meAtom, nameChanged, reloadMe } = await import('../src/infra/atoms/auth-atoms.ts');
const { identifiedAs, presenceChoiceAtom } = await import('../src/infra/atoms/presence-atoms.ts');
const { ProfileTab } = await import('../src/shared-components/user-modal/ProfileTab.tsx');
const { MyPicture } = await import('../src/app/profile/ProfileHeader.tsx');
const { WindowKeeper } = await import('../src/shared-components/WindowKeeper.tsx');
const { ProfileNotices } = await import('../src/shared-components/ProfileNotices.tsx');

let stage: ReturnType<typeof mount> | null = null;
const draw = (header: boolean, tab: boolean) =>
  stage!.draw(createElement(MemoryRouter, null, header && createElement(WindowKeeper, null, createElement(MyPicture, { name: 'ann', avatar: null })), tab && createElement(ProfileTab), createElement(ProfileNotices)));
const open = async () => {
  me = WHO;
  server = 'online';
  store.set(meAtom, undefined);
  stage = mount();
  await reloadMe();
  identifiedAs('ann', 'online', 'online');
  await draw(true, true);
  await wait(200);
};
const all = () => [...stage!.root.all(), ...body.all()];
const at = (id: string) => all().find((node) => node.props.id === id)!;
const click = async (id: string) => {
  (at(id).props.onClick as (e: unknown) => void)({ target: at(id), currentTarget: at(id), preventDefault: nothing, stopPropagation: nothing });
  await wait(50);
};
const PICK = {
  settings: async (choice: Choice) => {
    (at(`presence-${choice}`).props.onChange as (e: unknown) => void)({ target: { value: '' } });
    await wait(50);
  },
  page: async (choice: Choice) => {
    await click('profile-picture');
    await click(`profile-status-${choice}`);
  }
};
const marked = async () => {
  const inSettings = all().filter((node) => /^presence-(online|dnd|invisible)$/.test(String(node.props.id)) && node.props.checked).map((node) => String(node.props.id).slice('presence-'.length));
  await click('profile-picture');
  const onPage = all().filter((node) => node.props['aria-checked'] === true).map((node) => String(node.props.id).slice('profile-status-'.length));
  await click('profile-picture');
  assert.deepEqual(inSettings, onPage);
  return inSettings.join();
};
const told = () => all().filter((node) => node.nodeName === 'DIALOG' && node.open).map((node) => node.props.id);
const out = () => puts.map(({ pick }) => pick);
const ends = async (n: number, end: End = 'saved') => {
  puts[n]!.reach(end);
  puts[n]!.answer();
  await wait(300);
};
afterEach(async () => {
  for (const { reach, answer } of puts) {
    reach('refused');
    answer();
  }
  await wait(300);
  await stage?.drop();
  stage = null;
  puts.length = 0;
});

for (const [first, then] of [['settings', 'settings'], ['page', 'page'], ['page', 'settings'], ['settings', 'page']] as const) {
  const where = `a pick in ${first}, then one in ${then}`;

  test(`${where}: the server that hears the first one late keeps the last one`, async () => {
    await open();
    await PICK[first]('dnd');
    await PICK[then]('invisible');
    assert.equal(await marked(), 'invisible');
    if (puts[1]) await ends(1);
    await ends(0);
    if (puts[1]) await ends(1);
    assert.deepEqual([server, await marked(), out(), told()], ['invisible', 'invisible', ['dnd', 'invisible'], []]);
  });

  test(`${where}: the late answer of the first one does not move the mark`, async () => {
    await open();
    await PICK[first]('dnd');
    puts[0]!.reach('saved');
    await PICK[then]('invisible');
    if (puts[1]) await ends(1);
    puts[0]!.answer();
    await wait(300);
    assert.equal(await marked(), 'invisible');
    await ends(1);
    assert.deepEqual([server, await marked(), told()], ['invisible', 'invisible', []]);
  });
}

test('one save at a time: a pick in between is never sent', async () => {
  await open();
  await PICK.settings('dnd');
  await PICK.settings('online');
  await PICK.settings('invisible');
  assert.deepEqual([out(), await marked()], [['dnd'], 'invisible']);
  await ends(0);
  assert.deepEqual([out(), await marked()], [['dnd', 'invisible'], 'invisible']);
  await ends(1);
  assert.deepEqual([out(), server, await marked()], [['dnd', 'invisible'], 'invisible', 'invisible']);
});

test('a first pick that is never answered lets the waiting one go after its limit', async () => {
  await open();
  await PICK.settings('dnd');
  await PICK.settings('invisible');
  assert.deepEqual(out(), ['dnd']);
  puts[0]!.giveUp();
  await wait(300);
  assert.deepEqual([out(), await marked(), told()], [['dnd', 'invisible'], 'invisible', []]);
  await ends(1);
  assert.deepEqual([server, await marked(), told()], ['invisible', 'invisible', []]);
});

test('the socket says the first pick is stored while the last one waits: the mark stays on the last one', async () => {
  await open();
  await PICK.settings('dnd');
  await PICK.settings('invisible');
  puts[0]!.reach('saved');
  identifiedAs('ann', 'dnd', 'dnd');
  await wait(50);
  assert.equal(await marked(), 'invisible');
  puts[0]!.answer();
  await wait(300);
  await ends(1, 'refused');
  assert.deepEqual([server, await marked(), told()], ['dnd', 'dnd', ['presence-note-dialog']]);
  identifiedAs('ann', 'online', 'online');
  await wait(50);
  assert.equal(await marked(), 'online');
});

test('a waiting pick is not sent after a log out, nor to the next account, whose own pick does not wait', async () => {
  await open();
  await PICK.settings('dnd');
  await PICK.settings('invisible');
  me = { id: 'id-2', name: 'bob' };
  await reloadMe();
  identifiedAs('bob', 'online', 'online');
  await wait(100);
  await PICK.settings('dnd');
  assert.deepEqual(puts.map(({ to, pick }) => `${to} ${pick}`), ['ann dnd', 'bob dnd']);
  await ends(0, 'refused');
  assert.deepEqual([puts.length, store.get(presenceChoiceAtom), told()], [2, 'dnd', []]);
  await ends(1);
  assert.deepEqual([puts.length, store.get(presenceChoiceAtom), told()], [2, 'dnd', []]);
});

test('renamed while a pick waits: it is sent under the new name', async () => {
  await open();
  await PICK.settings('dnd');
  await PICK.settings('invisible');
  me = { ...WHO, name: 'annie' };
  await nameChanged('annie');
  await ends(0);
  assert.deepEqual(puts.map(({ to, pick }) => `${to} ${pick}`), ['ann dnd', 'annie invisible']);
  await ends(1);
  assert.deepEqual([server, store.get(presenceChoiceAtom)], ['invisible', 'invisible']);
});

test('a waiting pick is not sent to the next account when that one picks nothing', async () => {
  await open();
  await PICK.settings('dnd');
  await PICK.settings('invisible');
  me = { id: 'id-2', name: 'bob' };
  await reloadMe();
  await wait(100);
  await ends(0);
  assert.deepEqual(puts.map(({ to, pick }) => `${to} ${pick}`), ['ann dnd']);
});

test('the socket names the next account before the page knows it: its own choice is marked', async () => {
  await open();
  await PICK.settings('invisible');
  identifiedAs('bob', 'dnd', 'dnd');
  me = { id: 'id-2', name: 'bob' };
  await reloadMe();
  await wait(100);
  await ends(0);
  assert.deepEqual([store.get(presenceChoiceAtom), told()], ['dnd', []]);
});
