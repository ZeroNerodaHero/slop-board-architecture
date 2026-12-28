import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { body, createElement, find, mount, nothing, page, press, wait } from './fake-dialog.ts';

const text = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const doc = (label: string) => ({ layout: 'row', size: 'medium', links: [{ kind: 'web', url: 'https://example.com/', label }] });
type Doc = ReturnType<typeof doc>;
let kept = doc('old');
const reads: (() => void)[] = [];
let slowReads = false;
const warnings: string[] = [];
console.error = (...args: unknown[]) => void warnings.push(args.map(String).join(' '));
const WHO = { id: 'id-1', name: 'ann', renamed_at: null, has_password: false, held: [], oauth_verified: true };
let me: typeof WHO | { id: string; name: string } = WHO;
const sent: string[] = [];
const held: ((refused: boolean) => void)[] = [];
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (init?.method === 'PUT' || init?.method === 'POST') {
    const body = JSON.parse(String(init.body)) as Doc & { name: string };
    sent.push(path.endsWith('/socials') ? body.links.map((link) => link.label).join(' ') : path);
    if (await new Promise<boolean>((done) => held.push(done))) return text(503, { error: 'down for a moment' });
    if (path === '/api/name') {
      me = { ...WHO, name: body.name };
      return text(200, { id: me.id, name: body.name, renamed_at: null });
    }
    if (path.endsWith('/socials')) kept = body;
    return text(200, { name: me.name, socials: body });
  }
  if (path === '/api/me') return text(200, me);
  if (path.endsWith('/avatar/use')) return text(200, { avatar: 5, custom_avatar: 5 });
  if (path.startsWith('/api/users/')) {
    const socials = kept;
    if (slowReads) await new Promise<void>((done) => reads.push(done));
    return text(200, { name: path.split('/')[3], bio: '', avatar: 5, socials });
  }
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
const { meAtom, reloadMe } = await import('../src/infra/atoms/auth-atoms.ts');
const { identifiedAs } = await import('../src/infra/atoms/presence-atoms.ts');
const { ProfileTab } = await import('../src/shared-components/user-modal/ProfileTab.tsx');
const { ProfileNotices } = await import('../src/shared-components/ProfileNotices.tsx');

let stage: ReturnType<typeof mount> | null = null;
const draw = (tab: boolean) => stage!.draw(createElement(MemoryRouter, null, tab && createElement(ProfileTab), createElement(ProfileNotices)));
const open = async () => {
  me = WHO;
  kept = doc('old');
  store.set(meAtom, undefined);
  stage = mount();
  await reloadMe();
  identifiedAs('ann', 'online', 'online');
  await draw(true);
  await wait(200);
};
const all = () => [...stage!.root.all(), ...body.all()];
const at = (id: string) => all().find((node) => node.props.id === id)!;
const change = async (id: string, value = '') => {
  (at(id).props.onChange as (e: unknown) => void)({ target: { value } });
  await wait(50);
};
const click = async (id: string) => {
  (at(id).props.onClick as (e: unknown) => void)({ target: at(id), currentTarget: at(id), preventDefault: nothing, stopPropagation: nothing });
  await wait(50);
};
const words = (node: unknown): string => {
  const { children } = ((node as { props?: { children?: unknown } })?.props ?? {}) as { children?: unknown };
  return [children].flat(9).map((one) => (typeof one === 'string' ? one : one ? words(one) : '')).join('');
};
const notices = () => all().filter((node) => node.nodeName === 'DIALOG' && node.open && String(node.props.id).endsWith('-dialog') && node.props.id !== 'avatar-dialog').map((node) => {
  const id = String(node.props.id);
  return [words(find(`${id}-title`)), words(find(`${id}-message`))].filter(Boolean).join(': ');
});
const answer = async (refused = false) => {
  held.shift()!(refused);
  await wait(300);
};
const listed = () => all().filter((node) => node.props['data-kind'] && node.nodeName === 'A').map((node) => String(node.props['aria-label']).split(',')[0]);
const typed = () => String(at('socials-label-0').props.value);
const sections = (title: string) => all().filter((node) => node.nodeName === 'H3' && words(node) === title).length;
const rename = async () => {
  await change('profile-new-name', 'annie');
  const form = all().findLast((node) => node.nodeName === 'FORM')!;
  (form.props.onSubmit as (e: unknown) => void)({ preventDefault: nothing });
  await wait(50);
};
const saveLinks = async (label: string) => {
  if (!at('socials-editor')) await click('socials-edit');
  await change('socials-label-0', label);
  await click('socials-save');
};
const reopen = async () => {
  await draw(false);
  await draw(true);
  await wait(200);
};
afterEach(async () => {
  slowReads = false;
  for (const go of reads.splice(0)) go();
  while (held.length) await answer();
  await stage?.drop();
  stage = null;
  sent.length = 0;
  warnings.length = 0;
});

test('links saved after settings was opened again show at once, and a second press sends them', async () => {
  await open();
  await saveLinks('new');
  await reopen();
  await answer();
  assert.deepEqual([listed(), notices()], [['new'], []]);
  await click('socials-edit');
  await click('socials-save');
  assert.deepEqual(sent, ['new', 'new']);
});

test('links read before the save went through do not come back when that read is answered last', async () => {
  await open();
  await saveLinks('new');
  await draw(false);
  slowReads = true;
  await draw(true);
  await wait(200);
  await answer();
  assert.deepEqual(listed(), ['new']);
  slowReads = false;
  for (const go of reads.splice(0)) go();
  await wait(300);
  assert.deepEqual(listed(), ['new']);
});

test('links refused after settings was opened again: the kept ones show, told once', async () => {
  await open();
  await saveLinks('new');
  await reopen();
  await answer(true);
  assert.deepEqual([listed(), notices()], [['old'], ['links not saved: down for a moment']]);
  await press('links-refused-dialog-ok');
});

test('links typed since settings was opened again are not overwritten, saved or refused', async () => {
  for (const refused of [false, true]) {
    await open();
    await saveLinks('new');
    await reopen();
    await click('socials-edit');
    assert.equal(typed(), 'new');
    await change('socials-label-0', 'newer');
    await answer(refused);
    assert.equal(typed(), 'newer');
    if (refused) await press('links-refused-dialog-ok');
    await click('socials-cancel');
    await press('socials-discard-confirm-yes');
    await wait(100);
    assert.deepEqual(listed(), [refused ? 'old' : 'new']);
    await stage!.drop();
  }
  stage = null;
});

test('refused links stay in the editor that was opened on them, and can be sent again', async () => {
  await open();
  await saveLinks('new');
  await reopen();
  await click('socials-edit');
  await answer(true);
  assert.equal(typed(), 'new');
  await press('links-refused-dialog-ok');
  await click('socials-save');
  await answer();
  assert.deepEqual([sent, listed()], [['new', 'new'], ['new']]);
});

for (const [older, newer, told, shown] of [
  [false, false, [], 'newer'],
  [true, false, [], 'newer'],
  [false, true, ['not saved: down for a moment'], 'new'],
  [true, true, ['not saved: down for a moment'], 'old']
] as const)
  test(`two saves of the links, the older ${older ? 'refused' : 'saved'}, the newer ${newer ? 'refused' : 'saved'}: one at a time`, async () => {
    await open();
    await saveLinks('new');
    await reopen();
    await saveLinks('newer');
    assert.deepEqual(sent, ['new']);
    await answer(older);
    assert.deepEqual([sent, typed(), notices()], [['new', 'newer'], 'newer', []]);
    await answer(newer);
    assert.deepEqual([notices(), kept.links[0]!.label], [[...told], shown]);
    if (told.length) await press('socials-status-dialog-ok');
    await reopen();
    assert.deepEqual([listed(), notices()], [[shown], []]);
  });

test('the older of two saves goes through, the newer is refused: the editor opened on the newer keeps it unsaved', async () => {
  await open();
  await saveLinks('new');
  await reopen();
  await saveLinks('newer');
  await reopen();
  await click('socials-edit');
  assert.equal(typed(), 'newer');
  await answer();
  await answer(true);
  assert.deepEqual([typed(), notices()], ['newer', ['links not saved: down for a moment']]);
  await press('links-refused-dialog-ok');
  await click('socials-cancel');
  await press('socials-discard-confirm-yes');
  await wait(100);
  assert.deepEqual(listed(), ['new']);
});

test('refused links stay in the open editor through a rename', async () => {
  await open();
  await saveLinks('new');
  await reopen();
  await click('socials-edit');
  await answer(true);
  await press('links-refused-dialog-ok');
  await rename();
  await answer();
  assert.deepEqual([typed(), sections('links')], ['new', 1]);
});

test('links that land after a log out and a new login do not take the place of newer ones', async () => {
  await open();
  await saveLinks('new');
  await draw(false);
  me = { id: 'id-2', name: 'bob' };
  await reloadMe();
  await wait(100);
  me = WHO;
  await reloadMe();
  await draw(true);
  await wait(200);
  await saveLinks('newer');
  assert.deepEqual(sent, ['new']);
  await answer();
  await answer();
  assert.deepEqual([sent, listed(), kept.links[0]!.label], [['new', 'newer'], ['newer'], 'newer']);
});

test('a second save of the links that waits is not sent once the account is left', async () => {
  await open();
  await saveLinks('new');
  await reopen();
  await saveLinks('newer');
  await draw(false);
  me = { id: 'id-2', name: 'bob' };
  await reloadMe();
  await wait(100);
  kept = doc('of bob');
  await draw(true);
  await wait(200);
  assert.deepEqual(listed(), ['of bob']);
  await answer(true);
  assert.deepEqual([sent, listed(), notices()], [['new'], ['of bob'], []]);
});

test('a rename that is accepted keeps one links section, with the links typed in it', async () => {
  await open();
  await click('socials-edit');
  await change('socials-label-0', 'typed');
  const field = at('socials-label-0');
  await rename();
  await answer();
  assert.deepEqual([sections('links'), sections('username'), typed()], [1, 1, 'typed']);
  assert.equal(at('socials-label-0'), field);
  await change('socials-label-0', 'typed on');
  assert.equal(typed(), 'typed on');
  await click('socials-save');
  await answer();
  assert.deepEqual([sent, listed()], [['/api/name', 'typed on'], ['typed on']]);
});

test('links saved before a rename show under the new name while it is read', async () => {
  await open();
  await saveLinks('new');
  await answer();
  await rename();
  slowReads = true;
  await answer();
  assert.deepEqual([sections('links'), listed()], [1, ['new']]);
});

test('the sections of the settings tab have keys of their own', async () => {
  await open();
  await rename();
  await answer();
  assert.deepEqual(warnings.filter((line) => /key/.test(line)), []);
});
