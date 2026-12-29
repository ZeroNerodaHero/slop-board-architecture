import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { body, createElement, mount, nothing, page, wait } from './fake-dialog.ts';

const text = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const LINKS = { layout: 'row', size: 'medium', links: [] };
const WHO = { id: 'id-1', name: 'ann', renamed_at: null, has_password: false, held: [], oauth_verified: true };
const BOB = { ...WHO, id: 'id-2', name: 'bob' };
let me = WHO;
let kept: Record<string, string> = {};
let slow = false;
let refuses: number | false = false;
let lands: 'answered 503' | 'answer lost' | null = null;
let saveHeld: Promise<void> | null = null;
let readsFail = false;
const reads: (() => void)[] = [];
const sent: string[] = [];
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (path === '/api/me') return text(200, me);
  if (path === '/api/name') {
    const { name } = JSON.parse(String(init!.body)) as { name: string };
    kept[name] = kept[me.name]!;
    me = { ...me, name };
    return text(200, { id: me.id, name, renamed_at: null });
  }
  if (path.endsWith('/avatar/use')) return text(200, { avatar: 5, custom_avatar: 5 });
  if (path.startsWith('/api/users/')) {
    const name = path.split('/')[3]!;
    if (init?.method === 'PUT') {
      const { bio } = JSON.parse(String(init.body)) as { bio: string };
      sent.push(`${name}: ${bio}`);
      if (refuses) return text(refuses, { error: 'down for a moment' });
      const now = me.id === WHO.id ? me.name : name;
      kept[now] = bio.replace(/[\u200b\t\u202e]/g, '').trim();
      const how = lands;
      const saved = text(200, { name, bio: kept[now] });
      await saveHeld;
      if (how === 'answered 503') return text(503, { error: 'down for a moment' });
      if (how === 'answer lost') throw new TypeError('failed to fetch');
      return saved;
    }
    const bio = kept[name];
    if (slow) await new Promise<void>((done) => reads.push(done));
    if (readsFail) return text(503, { error: 'down for a moment' });
    return text(200, { name, bio, avatar: 5, socials: LINKS });
  }
  return text(200, path === '/api/groups' ? [] : {});
}) as typeof fetch;
class Watcher {
  observe = nothing;
  disconnect = nothing;
}
const listeners = new Map<string, Set<(e: unknown) => void>>();
const hears = (event: string, run: (e: unknown) => void) => void listeners.set(event, (listeners.get(event) ?? new Set()).add(run));
const unhears = (event: string, run: (e: unknown) => void) => void listeners.get(event)?.delete(run);
Object.assign(page, { getElementById: () => null, addEventListener: hears, removeEventListener: unhears });
Object.assign(globalThis, { ResizeObserver: Watcher, location: new URL('http://local/'), localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing } });

const { MemoryRouter } = await import('react-router-dom');
const { store } = await import('../src/infra/store.ts');
const { meAtom, reloadMe } = await import('../src/infra/atoms/auth-atoms.ts');
const { identifiedAs } = await import('../src/infra/atoms/presence-atoms.ts');
const { closeBioNotice, loadMyProfile, profileBioAtom, profileBioNoticeAtom } = await import('../src/infra/atoms/profile-atoms.ts');
const { userModalOpenAtom } = await import('../src/infra/atoms/user-modal-atoms.ts');
const { ProfileTab } = await import('../src/shared-components/user-modal/ProfileTab.tsx');

let stage: ReturnType<typeof mount> | null = null;
const draw = async (tab: boolean, sameVisit = false) => {
  if (!sameVisit) store.set(userModalOpenAtom, tab);
  await stage!.draw(createElement(MemoryRouter, null, tab && createElement(ProfileTab)));
  await wait(100);
};
const signIn = async (who: typeof WHO) => {
  me = who;
  store.set(meAtom, undefined);
  await reloadMe();
  identifiedAs(who.name, 'online', 'online');
};
const open = async (bios: Record<string, string>, late = false) => {
  kept = bios;
  slow = late;
  stage = mount();
  await signIn(WHO);
  await draw(true);
};
const all = () => [...stage!.root.all(), ...body.all()];
const at = (id: string) => all().find((node) => node.props.id === id)!;
const field = () => at('profile-bio');
const shows = () => String(field().props.value);
const locked = () => field().props.disabled === true;
const press = async () => {
  if (locked()) return;
  page.activeElement = field();
  (field().props.onFocus as () => void)();
  await wait(50);
};
const leave = async () => {
  page.activeElement = null;
  (field().props.onBlur as () => void)();
  await wait(100);
};
const type = async (words: string, pause = 0) => {
  if (locked()) return;
  (field().props.onChange as (e: unknown) => void)({ target: { value: shows() + words } });
  await wait(pause || 20);
};
const answer = async () => {
  for (const go of reads.splice(0)) go();
  await wait(100);
};
const SAVED = 950;
afterEach(async () => {
  slow = false;
  refuses = false;
  lands = null;
  saveHeld = null;
  readsFail = false;
  page.activeElement = null;
  if (stage) await answer();
  await stage?.drop();
  stage = null;
  sent.length = 0;
});

test('a bio changed elsewhere is in the field when settings opens again, and pressing and leaving sends nothing', async () => {
  await open({ ann: 'old words' });
  await draw(false);
  kept.ann = 'new words';
  await draw(true);
  assert.equal(shows(), 'new words');
  await press();
  await leave();
  assert.deepEqual([shows(), kept.ann, sent], ['new words', 'new words', []]);
});

test('a word typed behind a bio changed elsewhere is saved behind the new words', async () => {
  await open({ ann: 'old words' });
  await draw(false);
  kept.ann = 'new words';
  await draw(true);
  await press();
  await type(' x');
  await leave();
  assert.deepEqual([shows(), kept.ann, sent], ['new words x', 'new words x', ['ann: new words x']]);
});

test('a bio pressed and left before the newer one has come sends nothing and shows the newer one', async () => {
  await open({ ann: 'old words' });
  await draw(false);
  kept.ann = 'new words';
  slow = true;
  await draw(true);
  await press();
  await leave();
  await answer();
  assert.deepEqual([shows(), kept.ann, sent], ['new words', 'new words', []]);
});

test('a newer bio comes into an untouched field the cursor rests in', async () => {
  await open({ ann: 'old words' });
  slow = true;
  kept.ann = 'new words';
  await press();
  assert.equal(shows(), 'old words');
  await answer();
  assert.equal(shows(), 'new words');
  await leave();
  assert.deepEqual([kept.ann, sent], ['new words', []]);
});

test('words typed before the newer bio has come stay, and the next save is theirs', async () => {
  await open({ ann: 'old words' });
  slow = true;
  kept.ann = 'new words';
  await press();
  await type(' mine');
  await answer();
  assert.equal(shows(), 'old words mine');
  slow = false;
  await leave();
  assert.deepEqual([shows(), kept.ann, sent], ['old words mine', 'old words mine', ['ann: old words mine']]);
});

test('a bio emptied by the person stays empty when a newer one comes', async () => {
  await open({ ann: 'old words' });
  slow = true;
  kept.ann = 'new words';
  await press();
  (field().props.onChange as (e: unknown) => void)({ target: { value: '' } });
  await answer();
  assert.equal(shows(), '');
  slow = false;
  await leave();
  assert.deepEqual([kept.ann, sent], ['', ['ann: ']]);
});

test('a saved word and its space stay under the cursor when a newer bio comes, and leaving does not send them over it', async () => {
  await open({ ann: '' });
  await press();
  await type('one ', SAVED);
  assert.deepEqual(sent, ['ann: one']);
  const { loadMyProfile } = await import('../src/infra/atoms/profile-atoms.ts');
  kept.ann = 'new words';
  await loadMyProfile();
  await wait(50);
  assert.equal(shows(), 'one ');
  await leave();
  assert.deepEqual([shows(), kept.ann, sent], ['new words', 'new words', ['ann: one']]);
  await press();
  await type(' x');
  await leave();
  assert.equal(kept.ann, 'new words x');
});

test('typing goes on behind a saved word and its space although a newer bio came: the words typed last win', async () => {
  await open({ ann: '' });
  await press();
  await type('one ', SAVED);
  const { loadMyProfile } = await import('../src/infra/atoms/profile-atoms.ts');
  kept.ann = 'new words';
  await loadMyProfile();
  await type('day');
  await leave();
  assert.deepEqual([shows(), kept.ann], ['one day', 'one day']);
});

for (const bio of ['my long old bio', ''])
  test(`the field is shut until ${bio ? 'the saved bio' : 'the word that there is no bio'} has come`, async () => {
    await open({ ann: bio }, true);
    assert.deepEqual([locked(), field().props['aria-busy'], shows()], [true, true, '']);
    await type('hi', SAVED);
    assert.deepEqual(sent, []);
    slow = false;
    await answer();
    assert.deepEqual([locked(), field().props['aria-busy'], shows()], [false, undefined, bio]);
    await press();
    await type(' x');
    await leave();
    assert.equal(kept.ann, `${bio} x`.trim());
  });

test('settings closed before the bio has come sends nothing', async () => {
  await open({ ann: 'my long old bio' }, true);
  await draw(false);
  await answer();
  await draw(true);
  await answer();
  assert.deepEqual([shows(), sent], ['my long old bio', []]);
});

test('a bio that does not come says so after ten seconds, and try again brings it', async () => {
  await open({ ann: 'my long old bio' }, true);
  assert.equal(at('profile-bio-retry'), undefined);
  await wait(10_100);
  assert.deepEqual([Boolean(at('profile-bio-late')), locked()], [true, true]);
  slow = false;
  (at('profile-bio-retry').props.onClick as (e: unknown) => void)({ target: null, currentTarget: null, preventDefault: nothing, stopPropagation: nothing });
  await wait(150);
  assert.deepEqual([shows(), locked(), at('profile-bio-retry')], ['my long old bio', false, undefined]);
});

const rename = async () => {
  (at('profile-new-name').props.onChange as (e: unknown) => void)({ target: { value: 'annie' } });
  await wait(50);
  const form = all().findLast((node) => node.nodeName === 'FORM')!;
  (form.props.onSubmit as (e: unknown) => void)({ preventDefault: nothing });
  await wait(150);
};

test('a rename leaves the bio in the field, and a word typed before the profile comes is behind it', async () => {
  await open({ ann: 'my long old bio' });
  slow = true;
  await rename();
  assert.equal(store.get(meAtom), 'annie');
  assert.deepEqual([shows(), locked()], ['my long old bio', false]);
  await press();
  await type(' x', SAVED);
  slow = false;
  await answer();
  await leave();
  assert.deepEqual([shows(), kept.annie, sent], ['my long old bio x', 'my long old bio x', ['annie: my long old bio x']]);
});

test('a rename keeps words that were not saved, also when they are none', async () => {
  for (const words of ['mine', '']) {
    await open({ ann: 'my long old bio' });
    refuses = 503;
    (field().props.onChange as (e: unknown) => void)({ target: { value: words } });
    await wait(SAVED);
    closeBioNotice();
    slow = true;
    await rename();
    refuses = false;
    slow = false;
    await answer();
    assert.equal(shows(), words);
    await press();
    await leave();
    assert.equal(kept.annie, words);
    await stage!.drop();
  }
  stage = null;
});

test('another account while the profile is loading: nothing of the first one, and the field waits for its own bio', async () => {
  await open({ ann: 'ann words', bob: 'bob words' }, true);
  await signIn(BOB);
  const { loadMyProfile } = await import('../src/infra/atoms/profile-atoms.ts');
  void loadMyProfile();
  await wait(50);
  assert.deepEqual([locked(), shows()], [true, '']);
  reads.shift()!();
  await wait(50);
  assert.deepEqual([locked(), shows()], [true, '']);
  await answer();
  assert.deepEqual([locked(), shows(), sent], [false, 'bob words', []]);
});

const NOT_SAVED = 'not saved: down for a moment';
const told = () => store.get(profileBioNoticeAtom);
const refusedAndClosed = async (how: () => void) => {
  await open({ ann: 'old words' });
  how();
  await press();
  await type(' mine', SAVED);
  assert.notEqual(told(), '');
  closeBioNotice();
  await leave();
  await draw(false);
  refuses = false;
  lands = null;
  sent.length = 0;
};
const plainly = () => {
  refuses = 503;
};

test('refused words that wait in the field are told each time settings opens again, and nothing is sent by that', async () => {
  await refusedAndClosed(plainly);
  for (const _ of [1, 2]) {
    await draw(true);
    assert.deepEqual([shows(), told(), kept.ann, sent], ['old words mine', NOT_SAVED, 'old words', []]);
    closeBioNotice();
    await draw(false);
    assert.deepEqual([told(), sent], ['', []]);
  }
});

test('refused words told when settings opens again are saved by pressing and leaving, and no longer told', async () => {
  await refusedAndClosed(plainly);
  await draw(true);
  closeBioNotice();
  await press();
  await leave();
  assert.deepEqual([kept.ann, told()], ['old words mine', '']);
  await draw(false);
  await draw(true);
  assert.deepEqual([shows(), told()], ['old words mine', '']);
});

test('refused words told when settings opens again and refused once more on leaving are told once more', async () => {
  await refusedAndClosed(plainly);
  await draw(true);
  closeBioNotice();
  refuses = 503;
  await press();
  await leave();
  assert.deepEqual([told(), sent], [NOT_SAVED, ['ann: old words mine']]);
  closeBioNotice();
  await leave();
  assert.deepEqual([told(), sent.length], ['', 1]);
});

test('refused words do not go over a bio changed elsewhere when settings opens again', async () => {
  await refusedAndClosed(plainly);
  kept.ann = 'new words';
  await draw(true);
  closeBioNotice();
  await draw(false);
  assert.deepEqual([kept.ann, sent], ['new words', []]);
});

for (const typed of [' mine', '  mine'])
  test(`words${typed} whose answer was lost but which are saved are not told as unsaved when settings opens again`, async () => {
    await open({ ann: 'old words' });
    lands = 'answer lost';
    await press();
    await type(typed, SAVED);
    kept.ann = 'old words mine';
    closeBioNotice();
    await leave();
    await draw(false);
    lands = null;
    await draw(true);
    assert.equal(told(), '');
    sent.length = 0;
    await press();
    await leave();
    assert.deepEqual([shows(), kept.ann, sent], ['old words mine', 'old words mine', []]);
  });

const heard: string[] = [];
const says = () => String(at('profile-bio-status').props.children ?? '');
const landedOrNot = async (landed: boolean) => {
  await refusedAndClosed(() => {
    if (landed) lands = 'answered 503';
    else refuses = 503;
  });
  assert.equal(kept.ann, landed ? 'old words mine' : 'old words');
  slow = true;
  heard.length = 0;
};
const listen = () => store.sub(profileBioNoticeAtom, () => heard.push(told()));
const heardWhile = async (work: () => Promise<void>) => {
  const stop = listen();
  await work();
  stop();
  return heard.splice(0);
};

test('a save that landed behind a 503: settings opens and the read finds the words, nothing is told, not for a moment', async () => {
  await landedOrNot(true);
  const said = await heardWhile(async () => {
    await draw(true);
    await wait(1000);
    assert.deepEqual([shows(), says()], ['old words mine', '']);
    await answer();
    await wait(300);
  });
  assert.deepEqual([said, says(), sent], [[], '', []]);
  await draw(false);
  assert.deepEqual(await heardWhile(() => draw(true)), []);
});

for (const [what, set] of [
  ['fails', () => (readsFail = true)],
  ['brings the older words', nothing],
  ['brings words from another device', () => (kept.ann = 'new words')]
] as const)
  test(`settings opens with refused words and the read ${what}: they are told once, when it has answered`, async () => {
    await landedOrNot(false);
    set();
    const said = await heardWhile(async () => {
      await draw(true);
      await wait(1000);
      assert.deepEqual([heard, says()], [[], '']);
      await answer();
      readsFail = false;
      slow = false;
      await wait(4000);
    });
    assert.deepEqual([said, says(), shows(), sent], [[NOT_SAVED], NOT_SAVED, 'old words mine', []]);
  });

test('settings opens with refused words and the read has no answer for ten seconds: they are told once, and the notice goes if it finds them', async () => {
  await landedOrNot(true);
  const said = await heardWhile(async () => {
    await draw(true);
    await wait(9700);
    assert.deepEqual(heard, []);
    await wait(400);
    assert.deepEqual(heard, [NOT_SAVED]);
    await answer();
  });
  assert.deepEqual([said, says()], [[NOT_SAVED, ''], '']);
});

for (const tab of [false, true])
  test(`${tab ? 'another settings tab' : 'settings closed'} before the read has answered: nothing is told then, and it is told at the next opening`, async () => {
    await landedOrNot(false);
    const said = await heardWhile(async () => {
      await draw(true);
      await draw(false, tab);
      await answer();
      await wait(11000);
      assert.deepEqual(heard, []);
      await draw(true, tab);
      assert.deepEqual(heard, []);
      await answer();
    });
    assert.deepEqual([said, sent], [[NOT_SAVED], []]);
  });

test('settings closed before the read has answered, and the next opening finds the words: nothing is told', async () => {
  await landedOrNot(true);
  const said = await heardWhile(async () => {
    await draw(true);
    await draw(false);
    await draw(true);
    await answer();
  });
  assert.deepEqual(said, []);
});

for (const works of [true, false])
  test(`other words typed over the refused ones before the read has answered: only what becomes of the new ones is told (${works ? 'saved' : 'refused'})`, async () => {
    await landedOrNot(false);
    const said = await heardWhile(async () => {
      await draw(true);
      await press();
      await type(' too');
      await answer();
      slow = false;
      assert.deepEqual([heard, says(), shows()], [[], '', 'old words mine too']);
      refuses = works ? false : 503;
      await wait(SAVED);
      await wait(300);
    });
    assert.deepEqual([said, sent, shows()], [works ? [] : [NOT_SAVED], ['ann: old words mine too'], 'old words mine too']);
  });

test('the refused words pressed and left before the read has answered are sent, and only that save is told', async () => {
  for (const works of [true, false]) {
    await landedOrNot(false);
    const said = await heardWhile(async () => {
      await draw(true);
      refuses = works ? false : 503;
      await press();
      await leave();
      slow = false;
      await answer();
      await wait(300);
    });
    assert.deepEqual([said, sent], [works ? [] : [NOT_SAVED], ['ann: old words mine']]);
    if (works) {
      await stage!.drop();
      stage = null;
      await signIn(BOB);
    }
  }
});

test('the read answers while the refused words are being saved again: the older refusal is not told', async () => {
  await landedOrNot(false);
  let go = nothing as () => void;
  saveHeld = new Promise((done) => (go = done));
  const said = await heardWhile(async () => {
    await draw(true);
    await press();
    await leave();
    await answer();
    go();
    slow = false;
    await wait(300);
  });
  assert.deepEqual([said, kept.ann], [[], 'old words mine']);
});

test('the refused words refused again before the read has answered, and that notice closed: the read tells nothing more', async () => {
  await landedOrNot(false);
  const said = await heardWhile(async () => {
    await draw(true);
    refuses = 429;
    await press();
    await leave();
    closeBioNotice();
    await answer();
    await wait(11000);
  });
  assert.deepEqual(said, [NOT_SAVED, '']);
});

test('refused words are not told again by another settings tab and back', async () => {
  await refusedAndClosed(plainly);
  await draw(true);
  closeBioNotice();
  await draw(false, true);
  await draw(true, true);
  assert.deepEqual([shows(), told()], ['old words mine', '']);
  await draw(false);
  await draw(true);
  assert.equal(told(), NOT_SAVED);
});

test('settings opened again beside the notice, closed there, and the words refused once more: told once more', async () => {
  await open({ ann: 'old words' });
  refuses = 429;
  await press();
  await type(' mine', SAVED);
  await leave();
  await draw(false);
  await draw(true);
  assert.equal(told(), NOT_SAVED);
  closeBioNotice();
  await press();
  await leave();
  assert.equal(told(), NOT_SAVED);
});

for (const [what, first, next, server] of [
  ['the first save never landed, the second did', ' mine', ' now', 'old words mine now'],
  ['a save never landed, and the old words typed back were refused', ' mine', null, 'old words']
] as const)
  test(`${what}: the saved words are not told as unsaved, and a bio changed elsewhere then comes`, async () => {
    await open({ ann: 'old words' });
    refuses = 503;
    await press();
    await type(first, SAVED);
    closeBioNotice();
    if (next) {
      refuses = false;
      lands = 'answered 503';
      await type(next, SAVED);
    } else {
      refuses = 429;
      put('old words');
      await wait(SAVED);
    }
    await leave();
    closeBioNotice();
    await draw(false);
    refuses = false;
    lands = null;
    assert.equal(kept.ann, server);
    await draw(true);
    assert.deepEqual([shows(), told()], [server, '']);
    await draw(false);
    kept.ann = 'new words';
    sent.length = 0;
    await draw(true);
    await press();
    await leave();
    assert.deepEqual([shows(), kept.ann, sent], ['new words', 'new words', []]);
  });

for (const sign of ['\u200b', '\t', '\u202e'])
  test(`words with the sign ${JSON.stringify(sign)} that the server drops, landed behind a 503, are not told as unsaved`, async () => {
    await open({ ann: 'old words' });
    lands = 'answered 503';
    await press();
    await type(` mi${sign}ne`, SAVED);
    closeBioNotice();
    await leave();
    await draw(false);
    lands = null;
    await draw(true);
    assert.deepEqual([kept.ann, told()], ['old words mine', '']);
  });

test('a refused emoji that differs only by a joining sign is still told and sent', async () => {
  const joined = '\u{1F468}\u200D\u{1F469}';
  await open({ ann: '\u{1F468}\u{1F469}' });
  refuses = 503;
  await press();
  put(joined);
  await wait(SAVED);
  closeBioNotice();
  await leave();
  await draw(false);
  refuses = false;
  await draw(true);
  assert.equal(told(), NOT_SAVED);
  closeBioNotice();
  await press();
  await leave();
  assert.deepEqual([shows(), kept.ann], [joined, joined]);
});

test('a refused second space is not told as unsaved when settings opens again', async () => {
  await open({ ann: 'one day' });
  refuses = 429;
  await press();
  put('one  day');
  await wait(SAVED);
  assert.notEqual(told(), '');
  closeBioNotice();
  await leave();
  await draw(false);
  await draw(true);
  assert.equal(told(), '');
});

test('the old words typed back after a save landed behind a 503 are sent, also when a read brings them from before that save', async () => {
  await open({ ann: 'old words' });
  lands = 'answered 503';
  await press();
  put('new words');
  await wait(SAVED);
  closeBioNotice();
  await leave();
  lands = null;
  assert.equal(kept.ann, 'new words');
  slow = true;
  kept.ann = 'old words';
  await press();
  put('old words');
  await answer();
  kept.ann = 'new words';
  slow = false;
  await leave();
  await wait(SAVED);
  assert.deepEqual([shows(), kept.ann], ['old words', 'old words']);
});

test('a save that landed behind a 503 is found by a read that answers under the cursor: a bio changed elsewhere after that is not undone by leaving', async () => {
  await open({ ann: 'old words' });
  lands = 'answered 503';
  await press();
  await type(' mine', SAVED);
  closeBioNotice();
  await leave();
  await draw(false);
  lands = null;
  sent.length = 0;
  slow = true;
  await draw(true);
  closeBioNotice();
  await press();
  await answer();
  kept.ann = 'new words';
  await leave();
  await wait(SAVED);
  assert.deepEqual([kept.ann, sent], ['new words', []]);
});

test('a second space typed while the saved bio is read is saved like any other', async () => {
  await open({ ann: 'one day' });
  slow = true;
  await press();
  put('one  day');
  await answer();
  await wait(SAVED);
  assert.deepEqual(sent, ['ann: one  day']);
});

test('a read asked for before a save was lost is made again: the old words typed back are sent', async () => {
  await open({ ann: 'old words' });
  let go = nothing as () => void;
  await press();
  put('new words');
  slow = true;
  await leave();
  await draw(false);
  await draw(true);
  lands = 'answer lost';
  saveHeld = new Promise((done) => (go = done));
  put('newer words');
  await wait(SAVED);
  go();
  await wait(50);
  lands = null;
  saveHeld = null;
  slow = false;
  put('new words');
  await answer();
  await wait(SAVED);
  assert.deepEqual([shows(), kept.ann], ['new words', 'new words']);
});

test('refused words are told when settings opens again after a rename too', async () => {
  await open({ ann: 'old words' });
  refuses = 503;
  await press();
  await type(' mine', SAVED);
  closeBioNotice();
  await leave();
  refuses = false;
  await rename();
  await draw(false);
  await draw(true);
  assert.deepEqual([shows(), told()], ['old words mine', NOT_SAVED]);
});

const put = (words: string) => (field().props.onChange as (e: unknown) => void)({ target: { value: words } });

test('renamed while a save is out: the old words typed back are saved', async () => {
  for (const early of [true, false]) {
    await open({ ann: 'old words' });
    let go = nothing as () => void;
    saveHeld = new Promise((done) => (go = done));
    await press();
    put('new words');
    await wait(SAVED);
    slow = true;
    await rename();
    if (early) put('old words');
    if (early) await wait(SAVED);
    go();
    await wait(50);
    saveHeld = null;
    if (!early) put('old words');
    slow = false;
    await answer();
    await wait(SAVED);
    await leave();
    assert.deepEqual([shows(), kept.annie], ['old words', 'old words'], String(early));
    await stage!.drop();
  }
  stage = null;
});

for (const how of ['answered 503', 'answer lost'] as const) {
  test(`a save that landed but was ${how}: the old words typed back are not taken for outdated ones`, async () => {
    await open({ ann: 'old words' });
    await press();
    lands = how;
    put('new words');
    await wait(SAVED);
    closeBioNotice();
    lands = null;
    put('old words');
    await leave();
    await wait(SAVED);
    await press();
    await wait(50);
    await leave();
    assert.deepEqual([shows(), kept.ann], ['old words', 'old words']);
  });

  test(`a save that landed but was ${how}, then a bio changed elsewhere: pressing and leaving does not undo that one`, async () => {
    await open({ ann: 'old words' });
    await press();
    lands = how;
    put('new words');
    await wait(SAVED);
    closeBioNotice();
    lands = null;
    await leave();
    await draw(false);
    await draw(true);
    assert.equal(kept.ann, 'new words');
    await draw(false);
    kept.ann = 'other words';
    sent.length = 0;
    await draw(true);
    await press();
    await leave();
    assert.deepEqual([shows(), kept.ann, sent], ['other words', 'other words', []]);
  });
}

test('the old words typed back while a save is out stay, also when a read brings the words of that save', async () => {
  await open({ ann: 'old words' });
  let go = nothing as () => void;
  saveHeld = new Promise((done) => (go = done));
  await press();
  put('new words');
  await wait(SAVED);
  put('old words');
  await press();
  assert.equal(shows(), 'old words');
  await leave();
  saveHeld = null;
  go();
  await wait(SAVED);
  assert.deepEqual([shows(), kept.ann, sent], ['old words', 'old words', ['ann: new words', 'ann: old words']]);
});

test('a word typed and taken back after a newer bio came is saved like any other', async () => {
  await open({ ann: '' });
  await press();
  await type('one ', SAVED);
  const { loadMyProfile } = await import('../src/infra/atoms/profile-atoms.ts');
  kept.ann = 'new words';
  await loadMyProfile();
  await type('x', SAVED);
  put('one ');
  await leave();
  assert.deepEqual([shows(), kept.ann, sent], ['one', 'one', ['ann: one', 'ann: one x', 'ann: one']]);
});

test('two saves that failed in a row, only the first landed: the old words typed back are saved', async () => {
  await open({ ann: 'old words' });
  let go = nothing as () => void;
  saveHeld = new Promise((done) => (go = done));
  lands = 'answered 503';
  await press();
  put('new words');
  await wait(SAVED);
  put('mid words');
  await wait(SAVED);
  saveHeld = null;
  lands = null;
  refuses = 503;
  go();
  await wait(100);
  assert.deepEqual(sent, ['ann: new words', 'ann: mid words']);
  refuses = false;
  put('old words');
  await leave();
  await press();
  await leave();
  assert.deepEqual([shows(), kept.ann], ['old words', 'old words']);
});

test('a save read back before its answer is lost, then a bio changed elsewhere: pressing and leaving does not undo that one', async () => {
  await open({ ann: 'old words' });
  let go = nothing as () => void;
  saveHeld = new Promise((done) => (go = done));
  lands = 'answer lost';
  await press();
  put('new words');
  await wait(SAVED);
  await leave();
  await press();
  await leave();
  go();
  await wait(100);
  closeBioNotice();
  saveHeld = null;
  lands = null;
  await draw(false);
  await draw(true);
  await draw(false);
  kept.ann = 'other words';
  sent.length = 0;
  await draw(true);
  await press();
  await leave();
  assert.deepEqual([shows(), kept.ann, sent], ['other words', 'other words', []]);
});

test('words plainly refused here and then saved elsewhere are the saved bio', async () => {
  await open({ ann: 'old words' });
  refuses = 429;
  await press();
  put('new words');
  await wait(SAVED);
  closeBioNotice();
  put('old words');
  await leave();
  await draw(false);
  refuses = false;
  kept.ann = 'new words';
  sent.length = 0;
  await draw(true);
  await press();
  await leave();
  assert.deepEqual([shows(), kept.ann, sent], ['new words', 'new words', []]);
});

const tells = (event: string) => listeners.get(event)?.forEach((run) => run({ type: event, target: null }));
const selects = async (from: number, to: number) => {
  Object.assign(field(), { selectionStart: from, selectionEnd: to });
  tells('selectionchange');
  await wait(20);
};
const typesOver = async (words: string) => {
  Object.assign(field(), { selectionStart: words.length, selectionEnd: words.length });
  (field().props.onChange as (e: unknown) => void)({ target: { value: words } });
  tells('selectionchange');
  await wait(20);
};
const picksWhileRead = async (from: number, to: number) => {
  await open({ ann: 'old words' });
  slow = true;
  kept.ann = 'new words';
  await press();
  await selects(from, to);
  await answer();
};

for (const [what, from, to, over, left] of [
  ['all of it', 0, 9, 'typed over', 'zz'],
  ['the first word', 0, 3, 'typed over', 'zz words'],
  ['the last word', 4, 9, 'typed over', 'old zz'],
  ['all of it', 0, 9, 'emptied', '']
] as const) {
  test(`a bio changed elsewhere comes while ${what} is picked, and the pick is ${over}: the field and the save are what that leaves`, async () => {
    await picksWhileRead(from, to);
    assert.equal(shows(), 'old words');
    await typesOver(left);
    assert.equal(shows(), left);
    await wait(SAVED);
    await leave();
    assert.deepEqual([shows(), kept.ann, sent], [left, left, [`ann: ${left}`]]);
  });
}

for (const [how, ends] of [
  ['a caret set in the field', () => selects(3, 3)],
  ['leaving the field', leave],
  ['another settings tab', () => draw(false, true)],
  ['closing settings', () => draw(false)]
] as const) {
  test(`a bio changed elsewhere comes while the field is picked, and ${how} ends the pick: the newer bio is there and nothing is sent`, async () => {
    await picksWhileRead(0, 9);
    assert.equal(shows(), 'old words');
    await ends();
    slow = false;
    if (!field()) assert.equal(store.get(profileBioAtom), 'new words');
    if (!field()) await draw(true);
    assert.equal(shows(), 'new words');
    await press();
    await leave();
    assert.deepEqual([shows(), kept.ann, sent, store.get(profileBioNoticeAtom)], ['new words', 'new words', [], '']);
  });
}

test('a pick made smaller or larger is still a pick', async () => {
  await picksWhileRead(0, 9);
  await selects(0, 3);
  await selects(2, 9);
  assert.equal(shows(), 'old words');
  await selects(9, 9);
  assert.equal(shows(), 'new words');
});

test('a drag that comes back to where it began ends the pick when the button is let go', async () => {
  await open({ ann: 'old words' });
  slow = true;
  kept.ann = 'new words';
  await press();
  (field().props.onPointerDown as (() => void) | undefined)?.();
  await selects(4, 9);
  await answer();
  await selects(9, 9);
  assert.equal(shows(), 'old words');
  tells('pointerup');
  await wait(20);
  assert.equal(shows(), 'new words');
  await leave();
  assert.deepEqual([kept.ann, sent], ['new words', []]);
});

for (const end of ['pointerup', 'pointercancel', 'contextmenu', 'dragend']) {
  test(`a newer bio that comes while the button is still down waits until ${end}`, async () => {
    await open({ ann: 'old words' });
    slow = true;
    kept.ann = 'new words';
    await press();
    (field().props.onPointerDown as (() => void) | undefined)?.();
    await answer();
    assert.equal(shows(), 'old words');
    tells(end);
    await wait(20);
    assert.equal(shows(), 'new words');
  });
}

test('two newer bios come while the field is picked: the end of the pick shows the last one', async () => {
  await picksWhileRead(0, 9);
  kept.ann = 'newest words';
  await press();
  await answer();
  assert.equal(shows(), 'old words');
  await selects(9, 9);
  assert.equal(shows(), 'newest words');
  await leave();
  assert.deepEqual([kept.ann, sent], ['newest words', []]);
});

test('a newer bio comes while the field is picked and is taken back elsewhere: the end of the pick shows what is saved', async () => {
  await picksWhileRead(0, 9);
  kept.ann = 'old words';
  await press();
  await answer();
  await selects(9, 9);
  await leave();
  assert.deepEqual([shows(), kept.ann, sent], ['old words', 'old words', []]);
});

test('another window and back leaves the pick and its words', async () => {
  await picksWhileRead(0, 9);
  (field().props.onBlur as () => void)();
  await press();
  await answer();
  assert.equal(shows(), 'old words');
  await typesOver('zz');
  await wait(SAVED);
  assert.deepEqual([shows(), kept.ann, sent], ['zz', 'zz', ['ann: zz']]);
});

test('enter while the field is picked sends nothing', async () => {
  await picksWhileRead(0, 9);
  (field().props.onKeyDown as (e: unknown) => void)({ key: 'Enter', nativeEvent: {}, preventDefault: () => undefined });
  await wait(100);
  assert.deepEqual([shows(), kept.ann, sent], ['old words', 'new words', []]);
});

test('words saved and then picked stay when a newer bio comes, as they do without a pick, until the field is left', async () => {
  await open({ ann: 'old words' });
  await press();
  await type(' x');
  await wait(SAVED);
  await selects(0, 11);
  slow = true;
  kept.ann = 'new words';
  const read = loadMyProfile();
  await answer();
  await read;
  await selects(11, 11);
  assert.equal(shows(), 'old words x');
  await leave();
  assert.deepEqual([shows(), kept.ann, sent], ['new words', 'new words', ['ann: old words x']]);
});

test('refused words that are picked stay when a newer bio comes, and are not sent by that', async () => {
  await open({ ann: 'old words' });
  await press();
  refuses = 503;
  await type(' x');
  await wait(SAVED);
  closeBioNotice();
  refuses = false;
  await selects(0, 11);
  slow = true;
  kept.ann = 'new words';
  await press();
  await answer();
  await selects(11, 11);
  assert.equal(shows(), 'old words x');
  assert.deepEqual([kept.ann, sent], ['new words', ['ann: old words x']]);
});

test('a pick of one account holds nothing back from the next one in the same tab', async () => {
  await open({ ann: 'old words', bob: 'words of bob' });
  Object.assign(field(), { blur: () => void leave() });
  await press();
  await selects(0, 9);
  slow = true;
  me = BOB;
  await reloadMe();
  identifiedAs(BOB.name, 'online', 'online');
  void loadMyProfile();
  await wait(100);
  await answer();
  assert.deepEqual([shows(), sent], ['words of bob', []]);
});
