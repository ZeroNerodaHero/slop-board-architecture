import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { type Box, createElement, mount, nothing, page, wait } from './fake-dialog.ts';

const text = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const WHO = { id: 'id-1', name: 'ann', renamed_at: null, has_password: false, held: [], oauth_verified: true };
let kept = '';
let refuses = false;
let readHeld: Promise<void> | null = null;
let saveHeld: Promise<void> | null = null;
const sent: string[] = [];
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (path === '/api/me') return text(200, WHO);
  if (path !== '/api/users/ann') return text(200, {});
  if (init?.method === 'PUT') {
    const { bio } = JSON.parse(String(init.body)) as { bio: string };
    sent.push(bio);
    await saveHeld;
    if (refuses) return text(503, { error: 'down for a moment' });
    kept = bio.trim();
    return text(200, { name: 'ann', bio: kept });
  }
  await readHeld;
  return text(200, { name: 'ann', bio: kept, avatar: null });
}) as typeof fetch;
const onWindow = new Map<string, (e: unknown) => void>();
const onPage = new Map<string, Set<(e: unknown) => void>>();
Object.assign(page, {
  getElementById: () => null,
  addEventListener: (name: string, run: (e: unknown) => void) => void onPage.set(name, (onPage.get(name) ?? new Set()).add(run)),
  removeEventListener: (name: string, run: (e: unknown) => void) => void onPage.get(name)?.delete(run)
});
const lift = () => onPage.get('pointerup')?.forEach((run) => run({ pointerType: 'mouse' }));
Object.assign(globalThis, {
  location: new URL('http://local/'),
  localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  addEventListener: (name: string, run: (e: unknown) => void) => void onWindow.set(name, run)
});

const { useAtomValue } = await import('jotai');
const { store } = await import('../src/infra/store.ts');
const { installTabKey } = await import('../src/infra/tab-key.ts');
const { meAtom, reloadMe } = await import('../src/infra/atoms/auth-atoms.ts');
const { peeksAtom } = await import('../src/infra/atoms/follow-atoms.ts');
const { BIO_MOST, closeBioNotice, loadMyProfile, profileBioNoticeAtom } = await import('../src/infra/atoms/profile-atoms.ts');
const { OwnStatus } = await import('../src/app/profile/OwnStatus.tsx');
installTabKey();
const tabKey = (type: string) => onWindow.get(type)!({ key: 'Tab' });

const Head = () => createElement(OwnStatus, { saved: useAtomValue(peeksAtom).ann?.card.bio ?? '' });
let stage: ReturnType<typeof mount> | null = null;
const at = (id: string) => stage!.root.all().find((node) => node.props.id === id)!;
type Field = Box & { selectionStart: number; selectionEnd: number; blur: () => void; setSelectionRange: (from: number, to: number) => void };
const field = () => at('profile-status') as Field;
const does = (what: string, e: unknown = {}) => (field().props[what] as (e: unknown) => void)(e);
const words = () => {
  const shown = at('profile-line').props.children;
  return [shown].flat().join('');
};
const border = () => Boolean(at('profile-status-line'));
const NOT_SAVED = 'not saved: down for a moment';
const told = () => store.get(profileBioNoticeAtom);

const open = async (bio: string) => {
  kept = bio;
  store.set(meAtom, undefined);
  await reloadMe();
  store.set(peeksAtom, { ann: { card: { name: 'ann', bio } as never, at: Date.now() } });
  stage = mount();
  await stage.draw(createElement(Head));
  void loadMyProfile();
  await wait(100);
  Object.assign(field(), {
    selectionStart: 0,
    selectionEnd: 0,
    setSelectionRange: nothing,
    blur: () => {
      if (page.activeElement !== field()) return;
      page.activeElement = null;
      does('onBlur');
    }
  });
};
const press = async () => {
  if (field().props.disabled) return;
  does('onPointerDown', { pointerType: 'mouse', clientX: 0 });
  page.activeElement = field();
  does('onFocus');
  lift();
  does('onClick');
  await wait(50);
};
const type = async (value: string) => {
  does('onChange', { target: { value, selectionEnd: value.length, setSelectionRange: nothing } });
  await wait(50);
};
const key = async (name: string) => {
  does('onKeyDown', { key: name, nativeEvent: { isComposing: false, keyCode: 0 }, preventDefault: nothing, stopPropagation: nothing });
  await wait(100);
};
const elsewhere = async () => {
  field().blur();
  await wait(100);
};
afterEach(async () => {
  refuses = false;
  readHeld = null;
  saveHeld = null;
  closeBioNotice();
  page.activeElement = null;
  store.set(meAtom, null);
  await wait(50);
  await stage?.drop();
  stage = null;
  sent.length = 0;
});

test('enter saves the words, shows them at once and ends the editing', async () => {
  await open('old words');
  assert.deepEqual([words(), border()], ['old words', false]);
  await press();
  assert.equal(border(), true);
  await type('new words');
  assert.deepEqual([sent, border()], [[], true]);
  let go = nothing as () => void;
  saveHeld = new Promise((done) => (go = done));
  await key('Enter');
  assert.deepEqual([words(), border(), page.activeElement, kept], ['new words', false, null, 'old words']);
  go();
  await wait(100);
  assert.deepEqual([words(), kept, sent, told()], ['new words', 'new words', ['new words'], '']);
  assert.equal(store.get(peeksAtom).ann?.card.bio, 'new words');
});

test('escape puts the stored words back and sends nothing', async () => {
  await open('old words');
  await press();
  await type('new words');
  await key('Escape');
  assert.deepEqual([words(), field().props.value, border(), page.activeElement, sent], ['old words', 'old words', false, null, []]);
});

test('a press elsewhere saves, and a press without a change sends nothing', async () => {
  await open('old words');
  await press();
  await elsewhere();
  assert.deepEqual([words(), sent], ['old words', []]);
  await press();
  await type('new words');
  await elsewhere();
  assert.deepEqual([words(), kept, sent, border()], ['new words', 'new words', ['new words'], false]);
});

test('the field stops at the letters settings stops at, and a line break becomes a space', async () => {
  await open('');
  await press();
  assert.equal(field().props.maxLength, BIO_MOST);
  await type('one\r\ntwo\nthree');
  assert.equal(field().props.value, 'one two three');
  await key('Enter');
  assert.deepEqual(sent, ['one two three']);
});

test('a refused save is told once, the words stay, and pressed and left again they are sent again', async () => {
  await open('old words');
  refuses = true;
  await press();
  await type('new words');
  await key('Enter');
  assert.deepEqual([told(), words(), kept], [NOT_SAVED, 'new words', 'old words']);
  closeBioNotice();
  await wait(12_000);
  assert.deepEqual([told(), words(), sent.length], ['', 'new words', 1]);
  await press();
  assert.equal(field().props.value, 'new words');
  await key('Enter');
  assert.deepEqual([told(), sent.length], [NOT_SAVED, 2]);
  closeBioNotice();
  refuses = false;
  await press();
  await elsewhere();
  assert.deepEqual([told(), words(), kept], ['', 'new words', 'new words']);
});

test('escape after a refused save goes back to the stored words', async () => {
  await open('old words');
  refuses = true;
  await press();
  await type('new words');
  await key('Enter');
  closeBioNotice();
  await press();
  await key('Escape');
  assert.deepEqual([words(), field().props.value, sent.length, told()], ['old words', 'old words', 1, '']);
});

test('escape while the last words are still being saved goes back to those', async () => {
  await open('old words');
  let go = nothing as () => void;
  saveHeld = new Promise((done) => (go = done));
  await press();
  await type('new words');
  await key('Enter');
  await press();
  await type('newer words');
  await key('Escape');
  assert.equal(words(), 'new words');
  go();
  await wait(200);
  assert.deepEqual([words(), kept, sent], ['new words', 'new words', ['new words']]);
});

test('the line is shut until the status has come', async () => {
  let go = nothing as () => void;
  readHeld = new Promise((done) => (go = done));
  await open('old words');
  assert.deepEqual([field().props.disabled, field().props['aria-busy'], words()], [true, true, 'old words']);
  await press();
  assert.equal(border(), false);
  go();
  await wait(100);
  assert.equal(field().props.disabled, false);
  await press();
  assert.deepEqual([border(), field().props.value], [true, 'old words']);
});

test('tab reaches the line without editing it, enter starts, and enter again saves and stays there', async () => {
  await open('old words');
  tabKey('keydown');
  page.activeElement = field();
  does('onFocus');
  tabKey('keyup');
  await wait(50);
  assert.deepEqual([field().props.readOnly, border(), field().props['aria-label']], [true, false, 'status']);
  await key('Enter');
  assert.deepEqual([field().props.readOnly, border()], [false, true]);
  await type('new words');
  await key('Enter');
  assert.deepEqual([field().props.readOnly, border(), page.activeElement === field(), kept], [true, false, true, 'new words']);
});

test('a page left in the middle of editing saves the words', async () => {
  await open('old words');
  await press();
  await type('new words');
  await stage!.draw(null as never);
  await wait(100);
  assert.deepEqual([kept, sent], ['new words', ['new words']]);
});

test('newer words from another device come into a line nobody typed in, and typed words stay', async () => {
  await open('old words');
  kept = 'new words';
  await press();
  await wait(100);
  assert.equal(field().props.value, 'new words');
  await type('my words');
  kept = 'other words';
  void loadMyProfile();
  await wait(100);
  assert.equal(field().props.value, 'my words');
  await key('Escape');
  assert.deepEqual([words(), sent], ['other words', []]);
});
