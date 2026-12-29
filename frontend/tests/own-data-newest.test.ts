import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { startClock } from './clock.ts';
import './fetch-xhr.ts';
import { nothing, page, wait } from './fake-dialog.ts';

startClock();
const text = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const doc = (label: string) => ({ layout: 'row' as const, size: 'medium' as const, links: label ? [{ kind: 'web' as const, url: 'https://example.com/', label }] : [] });
interface Held {
  what: string;
  store: () => void;
  answer: () => void;
}
const WHO = { id: 'id-1', name: 'ann', renamed_at: null, has_password: false, held: [], oauth_verified: true };
let me = WHO;
let server = { links: 'old', bio: 'old', avatar: 1 as number | null, presence: 'online' };
let holds: RegExp | null = null;
let fails = false;
let refuses: RegExp | null = null;
let rev: number | undefined;
const revOf = () => (rev === undefined ? {} : { rev });
const out: Held[] = [];
const asked: string[] = [];
const SAVES: Record<string, (body: Record<string, never>) => void> = {
  socials: ({ links }) => void (server.links = (links as { label: string }[]).map((link) => link.label).join()),
  presence: ({ status }) => void (server.presence = status),
  avatar: () => void (server.avatar = 9),
  use: () => void (server.avatar = null),
  ann: ({ bio }) => void (server.bio = bio)
};
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  const last = path.split('/').at(-1)!;
  const puts = init?.method === 'PUT';
  const what = `${puts ? 'put' : 'get'} ${last}`;
  asked.push(what);
  if (path === '/api/me') return text(200, me);
  const work = () => {
    if (puts) SAVES[last]!(last === 'avatar' ? {} : JSON.parse(String(init!.body)));
    if (puts && last !== 'presence' && rev !== undefined) rev += 1;
    const { avatar, bio, presence } = server;
    const socials = doc(server.links);
    if (last === 'presence') return { status: presence, presence: presence === 'invisible' ? 'offline' : presence };
    if (last === 'avatar') return { name: me.name, avatar, ...revOf() };
    if (last === 'about-blocks' || last === 'draft') return { cols: 16, pcols: 3, blocks: [], avatar, socials, followers: 0, joined: null, ...revOf() };
    if (last === 'use') return { avatar, custom_avatar: avatar, ...revOf() };
    return { name: me.name, bio, avatar, socials, ...revOf() };
  };
  let data: unknown;
  let worked = false;
  const run = () => {
    if (!worked) data = work();
    worked = true;
  };
  if (holds?.test(what)) await new Promise<void>((answer) => out.push({ what, store: run, answer }));
  run();
  if (refuses?.test(what)) return text(400, { error: 'no' });
  if (fails && puts) throw new TypeError('failed to fetch');
  return text(200, data);
}) as typeof fetch;
Object.assign(page, { getElementById: () => null });
Object.assign(globalThis, { location: new URL('http://local/'), localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing } });

const { store } = await import('../src/infra/store.ts');
const { meAtom, nameChanged, reloadMe } = await import('../src/infra/atoms/auth-atoms.ts');
const { identifiedAs, myPresenceAtom, presenceChoiceAtom, presenceLost, setPresenceChoice } = await import('../src/infra/atoms/presence-atoms.ts');
const { holdMyBio, letGoOfMyBio, loadMyProfile, myAvatarVersionAtom, pickMyAvatar, profileBioAtom, saveMyAvatar, saveMyBio, typeMyBio } = await import('../src/infra/atoms/profile-atoms.ts');
const { savedSocialsAtom, saveMySocials } = await import('../src/infra/atoms/socials-atoms.ts');
const { newRow, rowsOf } = await import('../src/infra/socials-merge.ts');
const { askPeek, loadPeek, peeksAtom } = await import('../src/infra/atoms/follow-atoms.ts');
const { askDraft, readPage } = await import('../src/infra/about-held.ts');
const { AboutDesk } = await import('../src/infra/about-desk.ts');
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts');
const { newestOf } = await import('../src/infra/newest.ts');

const sign = async (who: typeof WHO) => {
  me = who;
  store.set(meAtom, undefined);
  await reloadMe();
  await wait(20);
};
const open = async () => {
  server = { links: 'old', bio: 'old', avatar: 1, presence: 'online' };
  store.set(peeksAtom, {});
  await sign(WHO);
  identifiedAs('ann', 'online', 'online');
  await loadMyProfile();
  await askPeek('ann');
  await readPage('ann');
  asked.length = 0;
};
const go = async (what: string) => {
  const at = out.findIndex((one) => one.what === what);
  assert.notEqual(at, -1, `${what} is out`);
  out.splice(at, 1)[0]!.answer();
  await wait(30);
};
const stored = (what: string) => out.find((one) => one.what === what)!.store();
const label = (socials: unknown) => (socials as ReturnType<typeof doc> | undefined)?.links.map((link) => link.label).join();
const links = () => label(store.get(savedSocialsAtom)[me.name]);
const card = () => store.get(peeksAtom).ann!.card;
const save = (words: string) => saveMySocials('ann', rowsOf(doc(words)), { now: rowsOf(doc('old')) });
afterEach(async () => {
  holds = null;
  fails = false;
  refuses = null;
  rev = undefined;
  for (const { answer } of out.splice(0)) answer();
  await wait(50);
  await sign({ ...WHO, id: 'id-2', name: 'bob' });
});

const READS = { 'the own page': () => readPage('ann'), 'the profile': () => loadMyProfile() };
for (const [name, read] of Object.entries(READS)) {
  test(`links saved here, changed elsewhere, then ${name} is read: the changed ones`, async () => {
    await open();
    await save('one');
    assert.equal(links(), 'one');
    server.links = 'elsewhere';
    await read();
    assert.deepEqual([links(), label(card().socials)], ['elsewhere', 'elsewhere']);
  });

  test(`links changed elsewhere and read by ${name} while a save is out: its answer is not put over them`, async () => {
    await open();
    holds = /put socials/;
    const saving = save('one');
    await wait(20);
    stored('put socials');
    server.links = 'elsewhere';
    await read();
    assert.equal(links(), 'elsewhere');
    holds = /get/;
    await go('put socials');
    await saving;
    assert.equal(links(), 'elsewhere');
    holds = null;
    await go('get ann');
    assert.equal(links(), 'elsewhere');
  });

  test(`links changed elsewhere before the save was stored, read by ${name} meanwhile: the saved ones win`, async () => {
    await open();
    holds = /put socials/;
    const saving = save('one');
    await wait(20);
    server.links = 'elsewhere';
    await read();
    await go('put socials');
    await saving;
    await wait(50);
    assert.deepEqual([server.links, links()], ['one', 'one']);
  });
}

test('the former links read while a save is out: the answer is shown, and asked once more', async () => {
  await open();
  holds = /put socials/;
  const saving = save('one');
  await wait(20);
  await readPage('ann');
  asked.length = 0;
  await go('put socials');
  await saving;
  await wait(50);
  assert.deepEqual([links(), asked], ['one', ['get ann', 'get use']]);
});

test('a read asked before the save and answered after it does not bring the former links back', async () => {
  await open();
  holds = /get about-blocks/;
  const reading = readPage('ann');
  stored('get about-blocks');
  await save('one');
  await go('get about-blocks');
  await reading;
  assert.equal(links(), 'one');
});

test('links changed elsewhere in a read asked before the save and answered after it: asked again', async () => {
  await open();
  holds = /get about-blocks/;
  const reading = readPage('ann');
  await save('one');
  server.links = 'elsewhere';
  await go('get about-blocks');
  await reading;
  await wait(50);
  assert.equal(links(), 'elsewhere');
});

test('two reads answered the other way round: the one asked last counts', async () => {
  await open();
  holds = /get about-blocks/;
  const first = readPage('ann');
  stored('get about-blocks');
  holds = null;
  server.links = 'elsewhere';
  await loadMyProfile();
  await go('get about-blocks');
  await first;
  assert.equal(links(), 'elsewhere');
});

test('renamed: links saved under the former name give way to a later read', async () => {
  await open();
  await save('one');
  me = { ...WHO, name: 'annie' };
  await nameChanged('annie');
  assert.equal(links(), 'one');
  server.links = 'elsewhere';
  await readPage('annie');
  assert.equal(links(), 'elsewhere');
});

test('a bio and a picture changed elsewhere and read by the profile are on the card', async () => {
  await open();
  Object.assign(server, { bio: 'elsewhere', avatar: 7 });
  await loadMyProfile();
  assert.deepEqual([card().bio, card().avatar], ['elsewhere', 7]);
});

test('a bio and a picture changed elsewhere and read by the card are in the settings field and the corner', async () => {
  await open();
  Object.assign(server, { bio: 'elsewhere', avatar: 7 });
  store.set(peeksAtom, {});
  await askPeek('ann');
  assert.deepEqual([store.get(profileBioAtom), store.get(myAvatarVersionAtom)], ['elsewhere', 7]);
});

test('the own page visited again at once, a bio changed elsewhere: the card and the settings field have the new one', async () => {
  await open();
  await loadPeek('ann', true);
  server.bio = 'elsewhere';
  asked.length = 0;
  await loadPeek('ann', true);
  assert.deepEqual([card().bio, store.get(profileBioAtom), asked], ['elsewhere', 'elsewhere', ['get ann']]);
});

test('the own page visited again while the card of the last visit is still out: the new bio stays', async () => {
  await open();
  holds = /get ann/;
  const former = loadPeek('ann', true);
  stored('get ann');
  server.bio = 'elsewhere';
  holds = null;
  await loadPeek('ann', true);
  assert.equal(card().bio, 'elsewhere');
  await go('get ann');
  await former;
  assert.equal(card().bio, 'elsewhere');
});

test('the page of somebody else visited again, and my card opened elsewhere: the card kept for half a minute is not asked for again', async () => {
  await open();
  await loadPeek('pal1', true);
  asked.length = 0;
  await loadPeek('pal1', true);
  await loadPeek('ann');
  assert.deepEqual(asked, []);
  store.set(meAtom, null);
  await wait(20);
  await loadPeek('ann', true);
  asked.length = 0;
  await loadPeek('ann', true);
  assert.deepEqual(asked, []);
});

test('a picture changed elsewhere and read with the own page is on the card and in the corner', async () => {
  await open();
  server.avatar = 7;
  await readPage('ann');
  assert.deepEqual([card().avatar, store.get(myAvatarVersionAtom)], [7, 7]);
});

test('a card asked before a bio was saved and answered after it does not bring the former one back', async () => {
  await open();
  holds = /get ann/;
  store.set(peeksAtom, {});
  const reading = askPeek('ann');
  stored('get ann');
  typeMyBio('one');
  await saveMyBio();
  await go('get ann');
  await reading;
  assert.deepEqual([card().bio, store.get(profileBioAtom)], ['one', 'one']);
});

test('a bio changed elsewhere and read while a save is out: the answer is not put over it', async () => {
  await open();
  holds = /put ann/;
  typeMyBio('one');
  const saving = saveMyBio();
  await wait(20);
  stored('put ann');
  server.bio = 'elsewhere';
  await loadMyProfile();
  assert.equal(card().bio, 'elsewhere');
  holds = /get/;
  await go('put ann');
  await saving;
  assert.deepEqual([card().bio, store.get(profileBioAtom)], ['elsewhere', 'elsewhere']);
  holds = null;
  await go('get ann');
  assert.deepEqual([card().bio, store.get(profileBioAtom)], ['elsewhere', 'elsewhere']);
});

test('a picture changed elsewhere and read while a save is out: the answer is not put over it', async () => {
  await open();
  holds = /put use/;
  const saving = pickMyAvatar('generated');
  await wait(20);
  stored('put use');
  server.avatar = 7;
  await loadMyProfile();
  holds = /get/;
  await go('put use');
  await saving;
  assert.deepEqual([card().avatar, store.get(myAvatarVersionAtom)], [7, 7]);
  holds = null;
  await go('get ann');
  assert.deepEqual([card().avatar, store.get(myAvatarVersionAtom)], [7, 7]);
});

test('a bio save with a lost answer: a card asked before it does not count', async () => {
  await open();
  holds = /get ann/;
  store.set(peeksAtom, {});
  const reading = askPeek('ann');
  stored('get ann');
  fails = true;
  typeMyBio('one');
  await saveMyBio();
  await go('get ann');
  await reading;
  holds = null;
  await go('get ann');
  assert.equal(card().bio, 'one');
});

test('links put back elsewhere to the former ones while a save is out: those show in the end', async () => {
  await open();
  holds = /put socials/;
  const saving = save('one');
  await wait(20);
  stored('put socials');
  server.links = 'old';
  await readPage('ann');
  await go('put socials');
  await saving;
  await wait(50);
  assert.equal(links(), 'old');
});

test('two pictures out at once, answered in turn: the last one shows, nothing is asked again', async () => {
  await open();
  server.avatar = 4;
  await loadMyProfile();
  asked.length = 0;
  holds = /put (use|avatar)/;
  const first = saveMyAvatar(new Blob(['x']));
  await wait(20);
  const second = pickMyAvatar('generated');
  await wait(20);
  await go('put avatar');
  await first;
  assert.equal(store.get(myAvatarVersionAtom), 9);
  await go('put use');
  await second;
  assert.deepEqual([card().avatar, store.get(myAvatarVersionAtom), asked.filter((what) => what.startsWith('get'))], [null, null, []]);
});

for (const next of [{ ...WHO, id: 'id-2', name: 'bob' }, null]) {
  test(`links read by ann, then ${next ? 'bob logs in' : 'nobody is logged in'} and ann changes them elsewhere: her page shows the changed ones`, async () => {
    await open();
    assert.equal(links(), 'old');
    if (next) await sign(next);
    else store.set(meAtom, null);
    await wait(20);
    server.links = 'elsewhere';
    await readPage('ann');
    assert.equal(label(store.get(savedSocialsAtom).ann), 'elsewhere');
  });
}

test('the name ann had before a rename holds no links of hers', async () => {
  await open();
  me = { ...WHO, name: 'annie' };
  await nameChanged('annie');
  assert.deepEqual([links(), store.get(savedSocialsAtom).ann], ['old', undefined]);
});

test('links changed elsewhere come with the draft of the about page', async () => {
  await open();
  server.links = 'elsewhere';
  await askDraft('ann');
  assert.equal(links(), 'elsewhere');
});

test('renamed while links are being saved: the saved ones show under the new name', async () => {
  await open();
  holds = /put socials/;
  const saving = save('one');
  await wait(20);
  me = { ...WHO, name: 'annie' };
  await nameChanged('annie');
  await go('put socials');
  await saving;
  assert.equal(links(), 'one');
});

test('a page read under the name ann had before a rename holds no links', async () => {
  await open();
  me = { ...WHO, name: 'annie' };
  await nameChanged('annie');
  await readPage('ann');
  assert.equal(store.get(savedSocialsAtom).ann, undefined);
});

test('nobody is logged in: a card, which may come from a cache, does not change the links held from ann', async () => {
  await open();
  store.set(meAtom, null);
  await wait(20);
  server.links = 'cached';
  store.set(peeksAtom, {});
  await askPeek('ann');
  assert.equal(label(store.get(savedSocialsAtom).ann), 'old');
});

test('a bio of ann answered after bob logged in does not cover what bob is told', async () => {
  await open();
  holds = /put ann/;
  typeMyBio('one');
  const saving = saveMyBio();
  await wait(20);
  holds = /get bob/;
  await sign({ ...WHO, id: 'id-2', name: 'bob' });
  void loadMyProfile();
  await wait(20);
  server.bio = 'words of bob';
  await go('put ann');
  await saving;
  server.bio = 'words of bob';
  holds = null;
  for (const { answer } of out.splice(0)) answer();
  await wait(50);
  assert.equal(store.get(profileBioAtom), 'words of bob');
});

test('a page read before ann logged out and in again does not bring the former picture back', async () => {
  await open();
  holds = /get about-blocks/;
  const reading = readPage('ann').catch(nothing);
  stored('get about-blocks');
  await sign({ ...WHO, id: 'id-2', name: 'bob' });
  server.avatar = 7;
  await sign(WHO);
  await loadMyProfile();
  await go('get about-blocks');
  await reading;
  assert.equal(store.get(myAvatarVersionAtom), 7);
});

test('a picture changed elsewhere and read while an upload is out: the answer is not put over it', async () => {
  await open();
  holds = /put avatar/;
  const saving = saveMyAvatar(new Blob(['x']));
  await wait(20);
  stored('put avatar');
  server.avatar = 7;
  await loadMyProfile();
  holds = /get/;
  await go('put avatar');
  await saving;
  assert.deepEqual([card().avatar, store.get(myAvatarVersionAtom)], [7, 7]);
});

const ORDERS = ['first', 'second'].flatMap((read) => ['first', 'second'].map((answered) => [read, answered] as const));
const CROSSING: Record<string, [string, () => unknown][]> = {
  'the profile and the card': [
    ['get ann', () => loadMyProfile()],
    ['get ann', () => askPeek('ann')]
  ],
  'the own page and the profile': [
    ['get about-blocks', () => readPage('ann')],
    ['get ann', () => loadMyProfile()]
  ],
  'the own page and the card': [
    ['get about-blocks', () => readPage('ann')],
    ['get ann', () => askPeek('ann')]
  ],
  'the profile and the draft': [
    ['get ann', () => loadMyProfile()],
    ['get draft', () => askDraft('ann')]
  ]
};
const shownNow = () => [links(), label(card()?.socials), store.get(profileBioAtom), card()?.bio, store.get(myAvatarVersionAtom), card()?.avatar];
for (const [name, reads] of Object.entries(CROSSING)) {
  for (const [read, answered] of ORDERS) {
    test(`${name} are out together, changed elsewhere, the ${read} is read first, the ${answered} answered first: the changed ones stay`, async () => {
      await open();
      store.set(peeksAtom, {});
      await askPeek('ann');
      const kept = card();
      asked.length = 0;
      holds = /^get (ann|about-blocks|draft)$/;
      store.set(peeksAtom, { ann: { card: kept, at: 0 } });
      for (const [, ask] of reads) void ask();
      await wait(20);
      assert.deepEqual(out.map((one) => one.what), reads.map(([what]) => what));
      const both = out.splice(0);
      const [before, after] = read === 'first' ? both : [both[1]!, both[0]!];
      before!.store();
      Object.assign(server, { links: 'elsewhere', bio: 'elsewhere', avatar: 7 });
      after!.store();
      const seen: unknown[][] = [];
      for (const one of answered === 'first' ? both : [both[1]!, both[0]!]) {
        one.answer();
        await wait(30);
        seen.push(shownNow());
      }
      holds = null;
      for (const { answer } of out.splice(0)) answer();
      await wait(50);
      const carriesBio = reads.every(([what]) => what === 'get ann');
      const [socials, onCard, bio, cardBio, avatar, cardAvatar] = shownNow();
      assert.deepEqual([socials, onCard, avatar, cardAvatar], ['elsewhere', 'elsewhere', 7, 7]);
      if (carriesBio) assert.deepEqual([bio, cardBio], ['elsewhere', 'elsewhere']);
      seen[0]!.forEach((value, i) => {
        if (value === 'elsewhere' || value === 7) assert.equal(seen[1]![i], value);
      });
      assert.ok(asked.filter((what) => what === 'get ann').length <= reads.filter(([what]) => what === 'get ann').length + 1);
    });
  }
}

test('two reads out together that bring the same: nothing is asked again', async () => {
  await open();
  Object.assign(server, { links: 'elsewhere', bio: 'elsewhere', avatar: 7 });
  await Promise.all([loadMyProfile(), readPage('ann')]);
  await wait(50);
  assert.deepEqual([links(), asked], ['elsewhere', ['get ann', 'get about-blocks', 'get use']]);
});

const EARLY = { 'the card': [() => askPeek('ann'), 'get ann'], 'the own page': [() => readPage('ann'), 'get about-blocks'] } as const;
for (const [name, [read, what]] of Object.entries(EARLY)) {
  test(`${name} asked before it is known who is logged in, answered after a newer read: the changed ones stay`, async () => {
    server = { links: 'old', bio: 'old', avatar: 1, presence: 'online' };
    me = WHO;
    store.set(peeksAtom, {});
    store.set(meAtom, undefined);
    holds = new RegExp(`^${what}$`);
    const early = read();
    await wait(5);
    stored(what);
    holds = null;
    server = { ...server, links: 'new', bio: 'new', avatar: 2 };
    await reloadMe();
    await loadMyProfile();
    await wait(20);
    const shown = () => [links(), store.get(profileBioAtom), store.get(myAvatarVersionAtom)];
    assert.deepEqual(shown(), ['new', 'new', 2]);
    asked.length = 0;
    await go(what);
    await early;
    await wait(30);
    assert.deepEqual(shown(), ['new', 'new', 2]);
    await askPeek('ann');
    assert.deepEqual([card().bio, card().avatar, label(card().socials)], ['new', 2, 'new']);
    assert.ok(asked.filter((one) => one === 'get ann').length <= 2, asked.join());
  });
}

test('a part of the page that loads while a read is out hears its answer as one asked before', async () => {
  const { askOwn, onOwnReads } = await import('../src/infra/own-reads.ts');
  const told: unknown[] = [];
  const hear = askOwn('fo3');
  onOwnReads((name, _what, early) => (name === 'fo3' ? ({ bio }) => void told.push([early, bio]) : null));
  hear({ bio: 'new' });
  askOwn('fo3')({ bio: 'newer' });
  assert.deepEqual(told, [[true, 'new'], [false, 'newer']]);
});

test('two reads cross while a bio is typed: the letters stay', async () => {
  await open();
  holdMyBio();
  typeMyBio('old and mine');
  store.set(peeksAtom, {});
  holds = /get ann/;
  void loadMyProfile();
  void askPeek('ann');
  await wait(20);
  const [late, early] = out.splice(0);
  early!.store();
  server.bio = 'elsewhere';
  holds = null;
  late!.answer();
  await wait(30);
  early!.answer();
  await wait(50);
  assert.deepEqual([store.get(profileBioAtom), card().bio, server.bio], ['old and mine', 'elsewhere', 'elsewhere']);
  letGoOfMyBio();
  typeMyBio('');
});

test('bob is logged in, two reads of the page of ann cross: his profile is not asked for, the one asked last counts', async () => {
  await open();
  await sign({ ...WHO, id: 'id-2', name: 'bob' });
  asked.length = 0;
  holds = /get about-blocks/;
  void readPage('ann');
  void readPage('ann');
  await wait(20);
  out[0]!.store();
  server.links = 'elsewhere';
  holds = null;
  for (const { answer } of out.splice(0)) {
    answer();
    await wait(20);
  }
  assert.deepEqual([label(store.get(savedSocialsAtom).ann), asked], ['elsewhere', ['get about-blocks', 'get about-blocks']]);
});

test('newest: every order of two and three reads and answers ends on what was read last, with one more read at a time', () => {
  const orders = (all: number[]): number[][] => (all.length < 2 ? [all] : all.flatMap((one, i) => orders(all.toSpliced(i, 1)).map((rest) => [one, ...rest])));
  let rows = 0;
  for (const count of [2, 3]) {
    const all = [...Array(count).keys()];
    for (const read of orders(all)) {
      for (const answered of orders(all)) {
        for (let changed = 0; changed <= count; changed += 1) {
          for (const early of [false, true]) {
            const waits: ((value: string) => boolean)[] = [];
            let asks = 0;
            const one = newestOf<string>(String, () => {
              asks += 1;
              waits.push(one.ask());
            });
            one.ask()('old');
            const hears = all.map(() => one.ask());
            const brings = (i: number) => (read.indexOf(i) < changed ? 'old' : 'new');
            const ends = changed < count ? 'new' : 'old';
            let newer = false;
            for (const i of answered) {
              hears[i]!(brings(i));
              if (newer) assert.equal(one.now(), 'new');
              newer ||= one.now() === 'new';
              if (early) for (let hear = waits.shift(); hear; hear = waits.shift()) hear(ends);
              assert.ok(waits.length <= 1);
            }
            for (let hear = waits.shift(); hear; hear = waits.shift()) hear(ends);
            assert.equal(one.now(), ends, `${count} reads, read ${read}, answered ${answered}, ${changed} before the change`);
            assert.ok(asks < count);
            if (changed === 0 || changed === count) assert.equal(asks, 0);
            rows += 1;
          }
        }
      }
    }
  }
  assert.equal(rows, 2 * (2 * 2 * 3 + 6 * 6 * 4));
});

const doubting = () => {
  const extra: ((value: string) => boolean)[] = [];
  const one = newestOf<string>(String, () => extra.push(one.ask()));
  one.ask()('old');
  return { one, extra };
};

test('newest: two reads crossed right before a save, the extra read answers while it is out: the saved value shows at once', () => {
  const { one, extra } = doubting();
  const [card, before] = [one.ask(), one.ask()];
  card('old');
  before('elsewhere');
  assert.equal(extra.length, 1);
  const save = one.send();
  extra[0]!('elsewhere');
  assert.deepEqual([save.landed('merged'), one.now(), extra.length], [true, 'merged', 1]);
});

test('newest: a newer value held back while the extra read is out is asked for when that one brings only what was saved', () => {
  const { one, extra } = doubting();
  const [early, late, slow] = [one.ask(), one.ask(), one.ask()];
  early('old');
  late('elsewhere');
  one.send().landed('saved');
  slow('newer');
  assert.deepEqual([one.now(), extra.length], ['saved', 1]);
  extra[0]!('saved');
  assert.deepEqual([one.now(), extra.length], ['saved', 2]);
  extra[1]!('newer');
  assert.deepEqual([one.now(), extra.length], ['newer', 2]);
});

test('newest: the first value heard while a save is out does not hold the answer back, and is asked for again', () => {
  let again = 0;
  const one = newestOf<string>(String, () => (again += 1));
  const save = one.send();
  one.ask()('read');
  assert.deepEqual([save.landed('saved'), one.now(), again], [true, 'saved', 1]);
});

test('newest: reads from before a save that bring the former or the standing value ask nothing', () => {
  let again = 0;
  const one = newestOf<string>(String, () => (again += 1));
  one.ask()('old');
  const early = one.ask();
  const plain = one.send();
  plain.landed('one');
  assert.deepEqual([early('old'), one.now(), again], [false, 'one', 0]);
  const save = one.send();
  const beside = one.ask();
  one.ask()('elsewhere');
  assert.deepEqual([save.landed('two'), one.now(), again], [false, 'elsewhere', 1]);
  assert.deepEqual([beside('elsewhere'), one.now(), again], [false, 'elsewhere', 1]);
});

const permuted = (all: number[]): number[][] => (all.length < 2 ? [all] : all.flatMap((one, i) => permuted(all.toSpliced(i, 1)).map((rest) => [one, ...rest])));
const states = (count: number): number[][] => (count === 0 ? [[]] : states(count - 1).flatMap((rest) => [0, 1, 2].map((rev) => [...rest, rev])));

test('newest: every order of two and three answers with a stamp, from copies that lag too, never goes back and asks nothing', () => {
  let rows = 0;
  for (const count of [2, 3]) {
    const all = [...Array(count).keys()];
    for (const answered of permuted(all)) {
      for (const revs of states(count)) {
        for (let later = 0; later <= count; later += 1) {
          let asks = 0;
          const box = newestOf<string>(String, () => (asks += 1));
          box.ask()('words 0', 0);
          const hears: ((value: string, rev: number) => boolean)[] = [];
          for (const i of all.slice(0, count - later)) hears[i] = box.ask();
          let most = 0;
          for (const i of answered) {
            hears[i] ??= box.ask();
            hears[i](`words ${revs[i]}`, revs[i]!);
            most = Math.max(most, revs[i]!);
            assert.equal(box.now(), `words ${most}`, `answered ${answered}, stamps ${revs}`);
          }
          assert.equal(asks, 0);
          rows += 1;
        }
      }
    }
  }
  assert.equal(rows, 2 * 9 * 3 + 6 * 27 * 4);
});

test('newest: the new words are shown, a read asked later brings the old ones with a lower stamp: the new ones stay', () => {
  let asks = 0;
  const box = newestOf<string>(String, () => (asks += 1));
  box.ask()('old', 4);
  box.ask()('new', 5);
  assert.deepEqual([box.ask()('old', 4), box.now(), box.orNewer('old', 4), box.orNewer('newer', 6), asks], [false, 'new', 'new', 'newer', 0]);
  assert.deepEqual([box.ask()('newer', 6), box.now(), asks], [true, 'newer', 0]);
});

test('newest: a save between reads: the ones from before it are dropped by their stamp, a later change is taken', () => {
  let asks = 0;
  const box = newestOf<string>(String, () => (asks += 1));
  box.ask()('old', 4);
  const [before, beside] = [box.ask(), box.ask()];
  const save = box.send();
  assert.equal(save.landed('saved', 5), true);
  before('old', 4);
  assert.equal(box.now(), 'saved');
  beside('elsewhere', 6);
  assert.deepEqual([box.now(), asks], ['elsewhere', 0]);
  const late = box.send();
  box.ask()('elsewhere again', 8);
  assert.deepEqual([late.landed('mine', 7), box.now(), asks], [false, 'elsewhere again', 0]);
});

test('newest: a save with a lost answer: a read of the former words with the same stamp from before it does not count, a higher stamp does', () => {
  const box = newestOf<string>(String, () => false);
  box.ask()('old', 4);
  const [before, beside] = [box.ask(), box.ask()];
  box.send().lost();
  assert.equal(before('old', 4), false);
  assert.deepEqual([beside('stored after all', 5), box.now()], [true, 'stored after all']);
});

for (const [name, first, second] of [
  ['the same stamp, as after a save by an older build', 4, 4],
  ['no stamp on the first', undefined, 5],
  ['no stamp on the second', 5, undefined]
] as const) {
  test(`newest: two reads cross with other words and ${name}: one more read decides`, () => {
    const extra: ((value: string, rev?: number) => boolean)[] = [];
    const box = newestOf<string>(String, () => extra.push(box.ask()));
    box.ask()('old');
    const [one, two] = [box.ask(), box.ask()];
    two('new', second);
    one('old', first);
    assert.deepEqual([box.now(), extra.length], ['new', 1]);
    extra[0]!('new', 5);
    assert.deepEqual([box.now(), extra.length], ['new', 1]);
  });
}

test('newest: the read that should decide is older by its stamp than one held back meanwhile: that one is asked for', () => {
  const extra: ((value: string, rev?: number) => boolean)[] = [];
  const box = newestOf<string>(String, () => extra.push(box.ask()));
  box.ask()('old');
  const [one, two, three] = [box.ask(), box.ask(), box.ask()];
  one('old');
  two('new', 5);
  three('newer', 7);
  assert.deepEqual([box.now(), extra.length], ['old', 1]);
  extra[0]!('new', 5);
  assert.equal(extra.length, 2);
  extra[1]!('newer', 7);
  assert.deepEqual([box.now(), extra.length], ['newer', 2]);
});

test('newest: the read that should decide brings a higher stamp while an answer without one was held back: that one is asked for', () => {
  const extra: ((value: string, rev?: number) => boolean)[] = [];
  const box = newestOf<string>(String, () => extra.push(box.ask()));
  box.ask()('old', 4);
  const [one, two, three] = [box.ask(), box.ask(), box.ask()];
  one('old', 4);
  two('new');
  three('newest');
  assert.deepEqual([box.now(), extra.length], ['old', 1]);
  extra[0]!('newer', 6);
  assert.deepEqual([box.now(), extra.length], ['newer', 2]);
  extra[1]!('newest', 7);
  assert.deepEqual([box.now(), extra.length], ['newest', 2]);
});

test('newest: the read that should decide ends without an answer: a slower one from before still gets its turn', async () => {
  let ends = nothing;
  const extra: ((value: string) => boolean)[] = [];
  const box = newestOf<string>(String, () => {
    extra.push(box.ask());
    return new Promise<void>((done) => (ends = done));
  });
  box.ask()('old');
  const [one, two, slow] = [box.ask(), box.ask(), box.ask()];
  one('old');
  two('new');
  assert.deepEqual([box.now(), extra.length], ['old', 1]);
  ends();
  await wait(1);
  slow('new');
  assert.equal(extra.length, 2);
  extra[1]!('new');
  assert.equal(box.now(), 'new');
});

test('newest: a read for a save is never answered by something older than it brought', () => {
  const box = newestOf<string>(String, () => true);
  box.ask()('one');
  const [first, second] = [box.ask(), box.ask()];
  first('one');
  second('three', 5);
  assert.deepEqual([box.now(), box.orNewer('two', 4)], ['one', 'two']);
});

test('the read that should decide is refused: a slower one from before asks again, and the changed ones show', async () => {
  await open();
  store.set(peeksAtom, {});
  holds = /^get (ann|about-blocks|draft)$/;
  void askPeek('ann');
  void readPage('ann');
  void askDraft('ann');
  await wait(20);
  stored('get ann');
  server.links = 'elsewhere';
  holds = null;
  refuses = /^get ann$/;
  const [card, own, draft] = out.splice(0);
  refuses = null;
  card!.answer();
  await wait(5);
  refuses = /^get ann$/;
  own!.answer();
  await wait(30);
  refuses = null;
  draft!.answer();
  await wait(50);
  assert.equal(links(), 'elsewhere');
});

test('ann is renamed and her name goes to another account with fewer changes, which logs in here: it sees and saves its own links', async () => {
  rev = 50;
  await open();
  assert.equal(links(), 'old');
  await sign({ ...WHO, id: 'id-2', name: 'bob' });
  server = { links: 'theirs', bio: '', avatar: null, presence: 'online' };
  rev = 2;
  await sign({ ...WHO, id: 'id-3' });
  await loadMyProfile();
  await wait(20);
  assert.equal(links(), 'theirs');
  const opened = rowsOf(doc('theirs'));
  await saveMySocials('ann', { ...opened, links: [...opened.links, newRow({ kind: 'web', url: 'https://shop.example/', label: 'mine' })] }, { now: opened });
  assert.deepEqual([server.links, links()], ['theirs,mine', 'theirs,mine']);
});

for (const [name, read, what] of [
  ['the profile', () => loadMyProfile(), 'get ann'],
  ['the card', () => askPeek('ann'), 'get ann'],
  ['the own page', () => readPage('ann'), 'get about-blocks']
] as const) {
  test(`${name} is read again from a copy that lags: the changed ones stay, nothing more is asked`, async () => {
    rev = 1;
    await open();
    const old = server;
    server = { ...server, links: 'elsewhere', bio: 'elsewhere', avatar: 7 };
    rev = 2;
    await loadMyProfile();
    server = old;
    rev = 1;
    store.set(peeksAtom, name === 'the card' ? {} : store.get(peeksAtom));
    asked.length = 0;
    await read();
    await wait(30);
    assert.deepEqual([links(), store.get(profileBioAtom), store.get(myAvatarVersionAtom), card().bio, card().avatar], ['elsewhere', 'elsewhere', 7, 'elsewhere', 7]);
    assert.deepEqual(asked.filter((one) => one !== 'get use'), [what]);
  });
}

test('two reads with stamps cross: the newer one shows in either order, nothing more is asked', async () => {
  for (const order of ['newer first', 'older first']) {
    rev = 1;
    await open();
    store.set(peeksAtom, {});
    holds = /^get (ann|about-blocks)$/;
    void askPeek('ann');
    void readPage('ann');
    await wait(20);
    out[1]!.store();
    Object.assign(server, { links: 'elsewhere', bio: 'elsewhere', avatar: 7 });
    rev = 2;
    out[0]!.store();
    const both = out.splice(0);
    for (const { answer } of order === 'newer first' ? both : both.toReversed()) {
      answer();
      await wait(30);
    }
    assert.deepEqual([links(), card().bio, card().avatar, asked], ['elsewhere', 'elsewhere', 7, ['get ann', 'get about-blocks']], order);
    holds = null;
    rev = undefined;
  }
});

test('links are saved after a read from a copy that lags: what was changed elsewhere and shown before is not written away', async () => {
  rev = 1;
  await open();
  server.links = 'elsewhere';
  rev = 2;
  await loadMyProfile();
  holds = /^get ann$/;
  const opened = rowsOf(doc('elsewhere'));
  const mine = { ...opened, links: [...opened.links, newRow({ kind: 'web', url: 'https://shop.example/', label: 'mine' })] };
  const saving = saveMySocials('ann', mine, { now: opened });
  await wait(20);
  server.links = 'old';
  rev = 1;
  stored('get ann');
  server.links = 'elsewhere';
  rev = 2;
  holds = null;
  await go('get ann');
  await saving;
  assert.deepEqual([server.links, links()], ['elsewhere,mine', 'elsewhere,mine']);
});

test('links are saved, ann logs out and in again before the answer: the saved ones show', async () => {
  rev = 1;
  await open();
  holds = /^put socials$/;
  const saving = save('mine');
  await wait(20);
  await sign({ ...WHO, id: 'id-2', name: 'bob' });
  await sign(WHO);
  await loadMyProfile();
  await go('put socials');
  await saving;
  await wait(30);
  assert.deepEqual([server.links, links()], ['mine', 'mine']);
});

test('bob is logged in, the name ann goes to another account with fewer changes: her page shows its links', async () => {
  rev = 50;
  await open();
  await sign({ ...WHO, id: 'id-2', name: 'bob' });
  server.links = 'theirs';
  rev = 2;
  await readPage('ann');
  assert.equal(label(store.get(savedSocialsAtom).ann), 'theirs');
});

test('renamed while the links are read for a save, from a copy that lags: what was shown before is not written away', async () => {
  rev = 2;
  await open();
  const opened = rowsOf(doc('elsewhere'));
  server.links = 'elsewhere';
  rev = 3;
  await loadMyProfile();
  holds = /^get ann$/;
  const saving = saveMySocials('ann', { ...opened, links: [...opened.links, newRow({ kind: 'web', url: 'https://shop.example/', label: 'mine' })] }, { now: opened });
  await wait(20);
  server.links = 'old';
  rev = 2;
  stored('get ann');
  server.links = 'elsewhere';
  rev = 3;
  holds = null;
  me = { ...WHO, name: 'annie' };
  nameChanged('annie');
  await go('get ann');
  await saving;
  assert.equal(server.links, 'elsewhere,mine');
});

test('links changed elsewhere come with the answer of a publish', async () => {
  await open();
  const live = await askDraft('ann');
  const desk = new AboutDesk('ann', { ...live.draft, version: 'v1' });
  server.links = 'elsewhere';
  assert.equal(links(), 'old');
  await desk.goLive(async () => ({ ...live.draft, socials: doc('elsewhere'), version: 'v2' }));
  assert.equal(links(), 'elsewhere');
});

test('a picture changed elsewhere and read by the profile is beside my lines in an open chat', async () => {
  await open();
  const room = serverChat('fo3');
  const line = { id: '1-0', from: 'ann', text: 'hi', at: 1, verified: true, avatar: 1 };
  store.set(room.linesAtom, [line, { ...line, id: '2-0', from: 'pal1', avatar: 5 }] as never);
  server.avatar = 7;
  await loadMyProfile();
  assert.deepEqual(store.get(room.linesAtom).map((one) => one.avatar), [7, 5]);
});

const pick = async (choice: 'online' | 'dnd' | 'invisible') => {
  const done = setPresenceChoice('ann', choice);
  await wait(20);
  return done;
};
const choice = () => [store.get(presenceChoiceAtom), store.get(myPresenceAtom)];

test('another tab picks a presence after this one was stored: the late answer is not put over it', async () => {
  await open();
  holds = /put presence/;
  const picking = pick('dnd');
  await wait(30);
  identifiedAs('ann', 'dnd', 'dnd');
  identifiedAs('ann', 'offline', 'invisible');
  assert.equal(choice()[0], 'dnd');
  await go('put presence');
  await picking;
  assert.deepEqual(choice(), ['invisible', 'offline']);
});

test('another tab picks a presence before this one is stored: this one stands once the line tells it', async () => {
  await open();
  holds = /put presence/;
  const picking = pick('dnd');
  await wait(30);
  identifiedAs('ann', 'offline', 'invisible');
  identifiedAs('ann', 'dnd', 'dnd');
  await go('put presence');
  await picking;
  assert.deepEqual(choice(), ['dnd', 'dnd']);
});

test('the answer comes first, the other tab after it: the other tab stands', async () => {
  await open();
  await pick('dnd');
  assert.deepEqual(choice(), ['dnd', 'dnd']);
  identifiedAs('ann', 'offline', 'invisible');
  assert.deepEqual(choice(), ['invisible', 'offline']);
});

test('the line tells the first of two picks late: the second stays marked at its answer', async () => {
  await open();
  holds = /put presence/;
  const first = pick('dnd');
  await wait(30);
  const second = pick('invisible');
  await go('put presence');
  await first;
  identifiedAs('ann', 'dnd', 'dnd');
  await go('put presence');
  await second;
  assert.deepEqual(choice(), ['invisible', 'offline']);
});

test('the line comes back while a pick is out and tells the choice of another tab: it stands', async () => {
  await open();
  holds = /put presence/;
  const picking = pick('dnd');
  await wait(30);
  presenceLost();
  identifiedAs('ann', 'online', 'online');
  await go('put presence');
  await picking;
  assert.deepEqual(choice(), ['online', 'online']);
});

test('no live line: the answer of a pick is what is shown', async () => {
  await open();
  presenceLost();
  await pick('dnd');
  assert.deepEqual(choice(), ['dnd', 'dnd']);
});
