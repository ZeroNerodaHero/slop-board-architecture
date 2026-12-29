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
const puts: string[] = [];
const held: ((refused: boolean) => void)[] = [];
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (init?.method === 'PUT' || init?.method === 'POST') {
    const body = JSON.parse(String(init.body)) as Doc & { name: string };
    puts.push(path);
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
const { peeksAtom } = await import('../src/infra/atoms/follow-atoms.ts');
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

test('links saved after settings was opened again show at once, and a second press has nothing to send', async () => {
  await open();
  await saveLinks('new');
  await reopen();
  await answer();
  assert.deepEqual([listed(), notices()], [['new'], []]);
  await click('socials-edit');
  await click('socials-save');
  await wait(300);
  assert.deepEqual([sent, editing(), listed()], [['new'], false, ['new']]);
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

const label = (value: string) => change('socials-label-0', value);
const saveAgain = async (value: string) => {
  await label(value);
  await click('socials-save');
};
const editing = () => Boolean(at('socials-editor'));
const TOLD = 'not saved: down for a moment';

test('links corrected and saved again before the first answer: the newest go out once it is there, then the editor shuts', async () => {
  await open();
  await saveLinks('one');
  await saveAgain('two');
  assert.deepEqual(sent, ['one']);
  await answer();
  assert.deepEqual([sent, typed(), at('socials-cancel').props.disabled], [['one', 'two'], 'two', true]);
  await answer();
  assert.deepEqual([sent, listed(), kept.links[0]!.label, notices(), editing()], [['one', 'two'], ['two'], 'two', [], false]);
});

test('links corrected and saved again, settings closed before the first answer: the newest are saved', async () => {
  await open();
  await saveLinks('one');
  await saveAgain('two');
  await reopen();
  assert.deepEqual(listed(), ['two']);
  await draw(false);
  await answer();
  await answer();
  assert.deepEqual([sent, kept.links[0]!.label, notices()], [['one', 'two'], 'two', []]);
  await draw(true);
  await wait(200);
  assert.deepEqual(listed(), ['two']);
});

test('save links pressed again with the same words, or blanks around them, sends nothing more and shuts the editor', async () => {
  for (const again of [null, 'one', ' one ']) {
    await open();
    await saveLinks('one');
    if (again) await label(again);
    await click('socials-save');
    await click('socials-save');
    await answer();
    assert.deepEqual([sent, held.length, listed(), editing()], [['one'], 0, ['one'], false]);
    sent.length = 0;
    await stage!.drop();
  }
  stage = null;
});

test('links put back as they were while a save is on its way, and saved again: the older ones win', async () => {
  await open();
  await saveLinks('one');
  await saveAgain('old');
  await answer();
  await answer();
  assert.deepEqual([sent, listed(), kept.links[0]!.label], [['one', 'old'], ['old'], 'old']);
});

test('links typed on after the second press stay in the editor, what was there at the press is saved', async () => {
  await open();
  await saveLinks('one');
  await saveAgain('two');
  await label('two and');
  await answer();
  await answer();
  assert.deepEqual([sent, typed(), kept.links[0]!.label, at('socials-cancel').props.disabled], [['one', 'two'], 'two and', 'two', false]);
  await click('socials-cancel');
  await press('socials-discard-confirm-yes');
  await wait(100);
  assert.deepEqual(listed(), ['two']);
});

for (const closed of [false, true])
  for (const [older, newer, shown] of [
    [true, false, 'two'],
    [false, true, 'one'],
    [true, true, 'old']
  ] as const)
    test(`links saved twice, settings ${closed ? 'closed' : 'open'}, the first ${older ? 'refused' : 'saved'}, the second ${newer ? 'refused' : 'saved'}: told once at most`, async () => {
      await open();
      await saveLinks('one');
      await saveAgain('two');
      if (closed) await draw(false);
      await answer(older);
      assert.deepEqual([sent, notices()], [['one', 'two'], []]);
      if (!closed) assert.equal(typed(), 'two');
      await answer(newer);
      assert.deepEqual([notices(), kept.links[0]!.label], [newer ? [closed ? `links ${TOLD}` : TOLD] : [], shown]);
      if (newer) await press(closed ? 'links-refused-dialog-ok' : 'socials-status-dialog-ok');
      if (newer && !closed) {
        assert.equal(typed(), 'two');
        await click('socials-save');
        await answer();
        assert.deepEqual([sent, listed(), notices()], [['one', 'two', 'two'], ['two'], []]);
        return;
      }
      await reopen();
      assert.deepEqual([listed(), notices()], [[shown], []]);
    });

test('links saved twice, the account left before the first answer: the second is never sent and nobody is told', async () => {
  for (const refused of [false, true]) {
    await open();
    await saveLinks('one');
    await saveAgain('two');
    me = { id: 'id-2', name: 'bob' };
    kept = doc('of bob');
    await reloadMe();
    await wait(200);
    const mine = kept;
    await answer(refused);
    kept = mine;
    assert.deepEqual([sent, held.length, listed(), notices()], [['one'], 0, ['of bob'], []]);
    sent.length = 0;
    await stage!.drop();
  }
  stage = null;
});

test('a second press on a link that is no address: said at once, and the answer of the first leaves that notice up', async () => {
  await open();
  await saveLinks('one');
  await change('socials-url-0', 'javascript:alert(1)');
  await click('socials-save');
  assert.deepEqual(notices(), ['link 1 is not a url']);
  await answer();
  assert.deepEqual([sent, notices(), String(at('socials-url-0').props.value)], [['one'], ['link 1 is not a url'], 'javascript:alert(1)']);
  await press('socials-status-dialog-ok');
});

test('the card of the account has the links of the last save', async () => {
  await open();
  store.set(peeksAtom, { ann: { card: { name: 'ann', socials: doc('old') } } } as never);
  const onCard = () => (store.get(peeksAtom).ann!.card!.socials as Doc).links.map((link) => link.label);
  await saveLinks('on');
  await saveAgain('one');
  await draw(false);
  assert.deepEqual(onCard(), ['old']);
  await answer();
  assert.deepEqual(onCard(), ['on']);
  await answer();
  assert.deepEqual(onCard(), ['one']);
});

test('a correction that waits is not sent, told or shown to the next account, and its links are sent though they are the same', async () => {
  for (const refused of [false, true]) {
    await open();
    await saveLinks('on');
    await saveAgain('one');
    await draw(false);
    me = { id: 'id-2', name: 'bob' };
    await reloadMe();
    await wait(100);
    kept = doc('of bob');
    await draw(true);
    await wait(200);
    await saveLinks('on');
    assert.deepEqual([sent, puts.at(-1)], [['on', 'on'], '/api/users/bob/socials']);
    await answer(refused);
    assert.deepEqual([sent, notices(), puts.at(-1)], [['on', 'on'], [], '/api/users/bob/socials']);
    await answer();
    assert.deepEqual([listed(), notices(), held.length], [['on'], [], 0]);
    await stage!.drop();
    sent.length = 0;
  }
  stage = null;
});

test('a correction that waits through a rename is sent under the new name', async () => {
  await open();
  await saveLinks('on');
  await saveAgain('one');
  await rename();
  held.splice(1, 1)[0]!(false);
  await wait(300);
  assert.equal(store.get(meAtom), 'annie');
  await answer();
  await answer();
  assert.deepEqual([puts.at(-1), listed(), kept.links[0]!.label], ['/api/users/annie/socials', ['one'], 'one']);
});
