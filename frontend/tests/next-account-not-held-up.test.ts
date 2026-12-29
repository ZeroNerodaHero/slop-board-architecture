import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { says, setStage, settle, stage } from './fake-page.ts';

const maps: Map<unknown, unknown>[] = [];
globalThis.Map = class<K, V> extends Map<K, V> {
  constructor(entries?: Iterable<readonly [K, V]> | null) {
    super(entries);
    maps.push(this);
  }
} as MapConstructor;

await setStage([], '/', /nothing\.tsx$/);

const auth = await import('../src/infra/atoms/auth-atoms.ts');
const { groupsBusyAtom, groupsStatusAtom, setPrimaryGroup } = await import('../src/infra/atoms/groups-atoms.ts');
const { identifiedAs, presenceChoiceAtom, presenceChoiceNoteAtom, setPresenceChoice } = await import('../src/infra/atoms/presence-atoms.ts');
const { myBioWaits, profileBioNoticeAtom, saveMyBio, typeMyBio } = await import('../src/infra/atoms/profile-atoms.ts');
const { savedSocialsAtom, saveMySocials: saveRows, sendingSocialsAtom } = await import('../src/infra/atoms/socials-atoms.ts');
const { rowsOf } = await import('../src/infra/socials-merge.ts');
const { queryClient } = await import('../src/infra/query-client.ts');
const { store } = await import('../src/infra/store.ts');
const { meAtom, reloadMe } = auth;
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } });

type Who = { id: string | null; name: string | null };
const ANN: Who = { id: 'id-1', name: 'ann' };
const PAL: Who = { id: 'id-2', name: 'pal1' };
const NOBODY: Who = { id: null, name: null };
type Call = { path: string; body: Record<string, unknown>; answer: (status: number, data: unknown) => Promise<void> };

const NO_LINKS = { layout: 'row' as const, size: 'medium' as const, links: [] };
let me = ANN;
let out: Call[] = [];
let meDown = false;
const reads: string[] = [];
stage.answer = (path) => says(path === '/api/me' && meDown ? 503 : 200, path === '/api/me' ? me : path === '/api/groups' ? [] : /^\/api\/users\/\w+$/.test(path) ? { socials: NO_LINKS } : path === '/api/explore' ? { yours: [], discover: [], groups_per_owner: 2 } : {});
const inner = globalThis.fetch;
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (!init?.method || init.method === 'GET') {
    reads.push(path);
    return inner(path, init);
  }
  return new Promise<Response>((done) => {
    const answer = async (status: number, data: unknown) => {
      done(says(status, data));
      await settle();
      await settle();
    };
    out.push({ path, body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}, answer });
  });
}) as typeof fetch;

const become = async (who: Who) => {
  me = who;
  await reloadMe();
  identifiedAs(who.name, 'online', 'online');
  await settle();
};
const doc = (label: string) => ({ layout: 'row' as const, size: 'medium' as const, links: [{ kind: 'web' as const, url: 'https://example.com/', label }] });
const saveMySocials = (name: string, words: ReturnType<typeof doc>) => saveRows(name, rowsOf(words), { now: rowsOf(NO_LINKS) });
const DOWN = { error: 'down for a moment' };

beforeEach(async () => {
  await become(NOBODY);
  await become(ANN);
  out = [];
});

interface Save {
  press: () => Promise<unknown>;
  busy: () => unknown;
  saved: (name: string) => unknown;
  told: () => string;
}
const SAVES: Record<string, Save> = {
  links: {
    press: () => saveMySocials(store.get(meAtom)!, doc('new')),
    busy: () => store.get(sendingSocialsAtom) !== null,
    saved: (name) => ({ name, socials: doc('new') }),
    told: () => ''
  },
  'status text': {
    press: () => {
      typeMyBio('new words');
      return saveMyBio();
    },
    busy: () => myBioWaits(),
    saved: (name) => ({ name, bio: 'new words' }),
    told: () => store.get(profileBioNoticeAtom)
  },
  presence: {
    press: () => setPresenceChoice(store.get(meAtom)!, 'dnd'),
    busy: () => store.get(presenceChoiceAtom) === 'dnd',
    saved: () => ({ status: 'dnd', presence: 'dnd' }),
    told: () => store.get(presenceChoiceNoteAtom)
  },
  username: {
    press: () => auth.renameMe(`${store.get(meAtom)}-new`, 'teapot42!'),
    busy: () => store.get(auth.renameBusyAtom),
    saved: (name) => ({ id: 'id-1', name: `${name}-new`, renamed_at: '2026-12-28T00:00:00Z' }),
    told: () => store.get(auth.renameStatusAtom)
  },
  password: {
    press: () => auth.askPassword('teapot42!', 'kettle77!', false),
    busy: () => store.get(auth.passwordBusyAtom),
    saved: () => ({}),
    told: () => store.get(auth.passwordStatusAtom)
  },
  'primary group': {
    press: () => setPrimaryGroup('club', true),
    busy: () => store.get(groupsBusyAtom),
    saved: () => ({}),
    told: () => store.get(groupsStatusAtom)
  }
};

for (const [name, save] of Object.entries(SAVES))
  for (const way of ['a log out', 'another login in the same tab'])
    for (const end of ['saved', 'refused'])
      test(`${name}: a save of ann without an answer holds nobody up after ${way}, and ${end} late it changes nothing`, async () => {
        const first = save.press().catch(() => undefined);
        await settle();
        assert.deepEqual([out.length, save.busy()], [1, true]);
        if (way === 'a log out') await become(NOBODY);
        await become(PAL);
        assert.equal(save.busy(), false, 'the control of pal1 waits');
        const second = save.press().catch(() => undefined);
        await settle();
        assert.equal(out.length, 2, 'the save of pal1 is not sent');
        assert.equal(save.busy(), true);
        await out[0]!.answer(end === 'saved' ? 200 : 503, end === 'saved' ? save.saved('ann') : DOWN);
        await first;
        assert.deepEqual([store.get(meAtom), save.busy(), save.told()], ['pal1', true, ''], 'the late answer reached pal1');
        assert.deepEqual([store.get(auth.renamedAtAtom), store.get(savedSocialsAtom).pal1?.links], [null, []]);
        await out[1]!.answer(503, DOWN);
        await second;
        assert.equal(save.told().includes(DOWN.error), name !== 'links' && name !== 'password');
      });

test('links of ann that wait are never sent once pal1 is here, and those of pal1 go under the own name', async () => {
  const saves = [saveMySocials('ann', doc('one')), saveMySocials('ann', doc('two'))];
  const ends = Promise.allSettled(saves);
  await settle();
  await become(PAL);
  const third = saveMySocials('pal1', doc('three'));
  await settle();
  assert.equal(out.length, 2);
  await out[0]!.answer(200, { name: 'ann', socials: doc('one') });
  await out[1]!.answer(200, { name: 'pal1', socials: doc('three') });
  await third;
  assert.deepEqual((await ends).map((one) => one.status), ['fulfilled', 'rejected']);
  assert.deepEqual(out.map(({ path }) => path), ['/api/users/ann/socials', '/api/users/pal1/socials']);
  assert.equal(store.get(savedSocialsAtom).pal1?.links[0]?.label, 'three');
});

test('ann renamed late, while the page already shows pal1 without a log out: pal1 keeps the own name', async () => {
  const renaming = auth.renameMe('anna', 'teapot42!');
  await settle();
  await become(PAL);
  await out[0]!.answer(200, { id: 'id-1', name: 'anna', renamed_at: '2026-12-28T00:00:00Z' });
  assert.equal(await renaming, false);
  assert.deepEqual([store.get(meAtom), store.get(auth.renamedAtAtom)], ['pal1', null]);
});

const RENAMED = { id: 'id-1', name: 'anna', renamed_at: '2026-12-28T00:00:00Z' };
const lost = async () => {
  meDown = true;
  await reloadMe();
  await settle();
  meDown = false;
};

test('a late rename of ann counts for nobody else, also when nobody could be asked who is here', async () => {
  const renaming = auth.renameMe('anna', 'teapot42!');
  await settle();
  await become(PAL);
  await lost();
  assert.equal(store.get(meAtom), null);
  await out[0]!.answer(200, RENAMED);
  assert.deepEqual([await renaming, store.get(meAtom)], [false, null]);
});

for (const back of [false, true])
  test(`ann keeps the new name when the page lost sight of her meanwhile${back ? ' and found her again' : ''}`, async () => {
    const renaming = auth.renameMe('anna', 'teapot42!');
    await settle();
    await lost();
    if (back) await become(ANN);
    me = { ...ANN, name: 'anna' };
    await out[0]!.answer(200, RENAMED);
    assert.deepEqual([await renaming, store.get(meAtom)], [true, 'anna']);
  });

test('a group save of ann that lands late asks for nothing in the name of pal1', async () => {
  const first = setPrimaryGroup('club', true);
  await settle();
  await become(PAL);
  reads.length = 0;
  await out[0]!.answer(200, {});
  await first;
  assert.deepEqual(reads, []);
});

test('ann is back while her older links are still out: the newer wait, so they are the ones that stay', async () => {
  const older = saveMySocials('ann', doc('older'));
  await settle();
  await become(PAL);
  await become(ANN);
  const newer = saveMySocials('ann', doc('newer'));
  await settle();
  assert.equal(out.length, 1);
  await out[0]!.answer(200, { name: 'ann', socials: doc('older') });
  await older;
  await out[1]!.answer(200, { name: 'ann', socials: doc('newer') });
  await newer;
  assert.deepEqual([out.length, store.get(savedSocialsAtom).ann?.links[0]?.label], [2, 'newer']);
});

const inLine = () => maps.flatMap((map) => [...map].filter(([name, save]) => ['ann', 'anna', 'pal1'].includes(String(name)) && save instanceof Promise)).length;
const MEANWHILE: Record<string, () => Promise<unknown>> = {
  'nothing else': settle,
  'a new name': () => auth.nameChanged('anna'),
  'another account': () => become(PAL),
  'a new name and another account': () => auth.nameChanged('anna').then(() => become(PAL))
};
for (const [what, happens] of Object.entries(MEANWHILE))
  for (const status of [200, 503])
    test(`links: a save answered with ${status}, with ${what} meanwhile, leaves the line once it has ended`, async () => {
      const save = saveMySocials('ann', doc('one')).catch(() => undefined);
      await settle();
      const before = inLine();
      await happens();
      await settle();
      const meanwhile = inLine();
      await out[0]!.answer(status, status === 200 ? { name: 'ann', socials: doc('one') } : DOWN);
      await save;
      assert.deepEqual([before, meanwhile, inLine()], [1, 1, 0]);
    });

test('links: an older save that ends leaves the newer one in line', async () => {
  const saves = [saveMySocials('ann', doc('one')), saveMySocials('ann', doc('two'))];
  const ends = Promise.allSettled(saves);
  await settle();
  await out[0]!.answer(503, DOWN);
  assert.deepEqual([out.length, inLine()], [2, 1]);
  const third = saveMySocials('ann', doc('three'));
  await settle();
  assert.equal(out.length, 2);
  await out[1]!.answer(200, { name: 'ann', socials: doc('two') });
  await out[2]!.answer(200, { name: 'ann', socials: doc('three') });
  await third;
  assert.deepEqual((await ends).map((one) => one.status), ['rejected', 'fulfilled']);
  assert.deepEqual([inLine(), store.get(savedSocialsAtom).ann?.links[0]?.label], [0, 'three']);
});
