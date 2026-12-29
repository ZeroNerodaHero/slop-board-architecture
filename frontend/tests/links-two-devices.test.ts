import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { body, createElement, mount, nothing, page, press, wait } from './fake-dialog.ts';

const link = (word: string) => {
  const [label, address = label!.replace(/!$/, '')] = word.split('@');
  return { kind: 'web', url: `https://shop.example/${address}`, label: label! };
};
const doc = (...words: string[]) => ({ layout: 'row', size: 'medium', links: words.map(link) });
type Doc = ReturnType<typeof doc>;
const WHO = { id: 'id-1', name: 'ann', renamed_at: null, has_password: false, held: [], oauth_verified: true };
let me: { id: string; name: string } = WHO;
let kept: Doc = doc();
let puts: string[] = [];
let refuses: 'read' | 'save' | 'words' | 'answer' | null = null;
let holds: 'read' | 'save' | null = null;
let held: (() => void)[] = [];
const words = (socials: Doc) => socials.links.map(({ label, url }) => (link(label).url === url ? label : `${label}@${url.split('/').at(-1)}`)).join(' ');
const text = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const down = () => text(503, { error: 'down for a moment' });
const waits = async (what: typeof holds) => {
  if (holds === what) await new Promise<void>((done) => held.push(done));
};
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (init?.method === 'PUT') {
    const sent = JSON.parse(String(init.body)) as Doc;
    puts.push(`${path.split('/')[3]}: ${words(sent)}`);
    await waits('save');
    if (refuses === 'save') return down();
    if (sent.links.length > 20) return text(400, { error: 'too many links, 20 max' });
    kept = sent;
    if (refuses === 'answer') return down();
    return text(200, { name: me.name, socials: sent });
  }
  if (path === '/api/me') return text(200, me);
  if (path.endsWith('/avatar/use')) return text(200, { avatar: null, custom_avatar: null });
  if (path.startsWith('/api/users/')) {
    await waits('read');
    if (refuses === 'read') return down();
    return text(200, { name: path.split('/')[3], bio: '', avatar: null, ...(refuses === 'words' ? {} : { socials: kept }) });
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
const { loadMyProfile } = await import('../src/infra/atoms/profile-atoms.ts');
const { saveMySocials, sendingSocialsAtom } = await import('../src/infra/atoms/socials-atoms.ts');
const { mergeSocials, newRow, rowsOf } = await import('../src/infra/socials-merge.ts');
type SocialsRows = import('../src/infra/socials-merge.ts').SocialsRows;
type Socials = import('../src/infra/socials.ts').Socials;
const { ProfileTab } = await import('../src/shared-components/user-modal/ProfileTab.tsx');
const { ProfileNotices } = await import('../src/shared-components/ProfileNotices.tsx');

const lay = (base: Doc, mine: (rows: SocialsRows) => SocialsRows, newest: Doc) => {
  const rows = rowsOf(base as Socials);
  return mergeSocials(rows, mine(rows), newest as Socials) as Doc;
};
const from = (rows: SocialsRows, list: string[]): SocialsRows => ({
  ...rows,
  links: list.map((one) => {
    const [was, now = was] = one.split('>') as [string, string?];
    const had = rows.links.find((row) => row.label === was);
    return had ? { ...had, ...(link(now) as object) } : newRow(link(now) as never);
  })
});

const PAIRS: [string, string, string, string, string][] = [
  ['nothing here, one added there', 'a b c', 'a b c', 'a b c P', 'a b c P'],
  ['nothing here, one removed there', 'a b c', 'a b c', 'a c', 'a c'],
  ['nothing here, one changed there', 'a b c', 'a b c', 'a b2 c', 'a b2 c'],
  ['nothing here, moved there', 'a b c', 'a b c', 'c a b', 'c a b'],
  ['nothing here, all removed there', 'a b c', 'a b c', '', ''],
  ['added on both', 'a b c', 'a b c H', 'a b c P', 'a b c P H'],
  ['added here, removed there', 'a b c', 'a b c H', 'a c', 'a c H'],
  ['added here, changed there', 'a b c', 'a b c H', 'a b2 c', 'a b2 c H'],
  ['added here, moved there', 'a b c', 'a b c H', 'c a b', 'c a b H'],
  ['added here between two, moved there', 'a b c', 'a H b c', 'c a b', 'c a H b'],
  ['added here at the top, added there', 'a b', 'H a b', 'a b P', 'H a b P'],
  ['the same added on both', 'a b', 'a b H', 'a b H', 'a b H'],
  ['added to an empty list on both', '', 'H', 'P', 'P H'],
  ['removed here, added there', 'a b c', 'a c', 'a b c P', 'a c P'],
  ['removed on both', 'a b c', 'a c', 'a c', 'a c'],
  ['removed here, another removed there', 'a b c', 'a c', 'b c', 'c'],
  ['removed here, its label changed there', 'a b c', 'a c', 'a b! c', 'a c'],
  ['removed here, moved there', 'a b c', 'a c', 'b c a', 'c a'],
  ['removed here, taken away there for another one', 'a b', 'a', 'a P', 'a P'],
  ['all removed here, added there', 'a b', '', 'a b P', 'P'],
  ['changed here, added there', 'a b c', 'a b>H c', 'a b c P', 'a H c P'],
  ['changed here, removed there', 'a b c', 'a b>H c', 'a c', 'a H c'],
  ['the last changed here, removed there, others added there', 'a b', 'a b>H', 'a P Q', 'a P Q H'],
  ['the same address changed on both', 'a b c', 'a b>b@b1 c', 'a b@b2 c', 'a b@b1 c'],
  ['the same label changed on both', 'a b c', 'a b>b! c', 'a b?@b c', 'a b! c'],
  ['changed here, its address changed there', 'a b c', 'a b>H c', 'a b@b2 c', 'a H c'],
  ['changed here, another one in its place there', 'a b c', 'a b>H c', 'a P c', 'a H P c'],
  ['the same changed alike on both', 'a b c', 'a b>H c', 'a H c', 'a H c'],
  ['changed here to what was added there', 'a b', 'a>P b', 'a b P', 'b P'],
  ['stored without an answer, then one added there', 'a', 'a>H', 'H P', 'H P'],
  ['changed here, moved there', 'a b c', 'a b>H c', 'c b a', 'c H a'],
  ['moved here, added there', 'a b c', 'c a b', 'a b c P', 'c a b P'],
  ['moved here, removed there', 'a b c', 'c a b', 'b c', 'c b'],
  ['moved here, changed there', 'a b c', 'c a b', 'a b2 c', 'c a b2'],
  ['moved on both', 'a b c', 'c a b', 'b a c', 'c a b'],
  ['moved here, one put on top there', 'a b', 'b a', 'P a b', 'P b a'],
  ['two alike, one removed here', 'a a b', 'a b', 'a a b P', 'a b P'],
  ['two alike apart, the first removed here', 'a c a', '0', 'a c a', 'c a'],
  ['two alike, one removed on both', 'a a', 'a', 'a', 'a']
];
const mineOf = (rows: SocialsRows, line: string) => (line === '0' ? { ...rows, links: rows.links.slice(1) } : from(rows, list(line)));
const list = (line: string) => line.split(' ').filter(Boolean);
for (const [name, base, mine, newest, want] of PAIRS)
  test(`links laid over a newer list: ${name}`, () => {
    assert.equal(words(lay(doc(...list(base)), (rows) => mineOf(rows, mine), doc(...list(newest)))), want);
  });

test('links laid over a newer list: the layout and the size follow whoever changed them', () => {
  const there = { ...doc('a'), layout: 'grid', size: 'large' };
  const look = ({ layout, size }: Doc) => `${layout} ${size}`;
  assert.equal(look(lay(doc('a'), (rows) => rows, there)), 'grid large');
  assert.equal(look(lay(doc('a'), (rows) => ({ ...rows, size: 'small' }), there)), 'grid small');
  assert.equal(look(lay(there, (rows) => ({ ...rows, layout: 'row' }), there)), 'row large');
});

test('links laid over a newer list: random changes there are never lost, random removals here never come back', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 3000; run++) {
    const base = Array.from({ length: random(6) }, (_, i) => `b${i}`);
    const change = (mark: string) => {
      const gone = base.filter(() => random(3) === 0);
      const now = base.filter((one) => !gone.includes(one)).map((one) => (random(5) === 0 ? `${one}>${mark}${one}` : one));
      for (let i = random(3); i > 0; i--) now.splice(random(now.length + 1), 0, `${mark}${i}`);
      if (now.length > 1 && random(3) === 0) now.push(now.shift()!);
      return { now, gone };
    };
    const [here, there] = [change('h'), change('t')];
    const said = `${base} | here ${here.now} | there ${there.now}`;
    const says = (all: string[]) => all.map((one) => one.split('>').at(-1)!);
    const stored = says(there.now);
    const typed = (side: typeof here) => side.now.filter((one) => one.includes('>')).map((one) => one.split('>')[0]!);
    const got = list(words(lay(doc(...base), (rows) => from(rows, here.now), doc(...stored))));
    const want = [...base.filter((one) => ![...here.gone, ...there.gone, ...typed(here), ...typed(there)].includes(one)), ...[...says(here.now), ...stored].filter((one) => /^[ht]/.test(one))];
    assert.deepEqual([...got].sort(), want.sort(), said);
    assert.deepEqual(list(words(lay(doc(...base), (rows) => rows, doc(...stored)))), stored, said);
    assert.deepEqual(list(words(lay(doc(...base), (rows) => from(rows, here.now), doc(...base)))), says(here.now), said);
  }
});

let stage: ReturnType<typeof mount> | null = null;
const draw = (tab: boolean) => stage!.draw(createElement(MemoryRouter, null, tab && createElement(ProfileTab), createElement(ProfileNotices)));
const open = async (...start: string[]) => {
  me = WHO;
  kept = doc(...start);
  store.set(meAtom, undefined);
  stage = mount();
  await reloadMe();
  identifiedAs('ann', 'online', 'online');
  await draw(true);
  await wait(200);
  await click('socials-edit');
  puts = [];
};
const all = () => [...stage!.root.all(), ...body.all()];
const at = (id: string) => all().find((node) => node.props.id === id)!;
const editing = () => Boolean(at('socials-editor'));
const change = async (id: string, value: string) => {
  (at(id).props.onChange as (e: unknown) => void)({ target: { value } });
  await wait(50);
};
const click = async (id: string) => {
  (at(id).props.onClick as (e: unknown) => void)({ target: at(id), currentTarget: at(id), preventDefault: nothing, stopPropagation: nothing });
  await wait(100);
};
const types = async (i: number, word: string) => {
  await change(`socials-url-${i}`, link(word).url);
  await change(`socials-label-${i}`, word);
};
const adds = async (i: number, word: string) => {
  await click('socials-add-web');
  await types(i, word);
};
const go = async () => {
  holds = null;
  for (const one of held.splice(0)) one();
  await wait(200);
};
const listed = () => all().filter((node) => node.props['data-kind'] && node.nodeName === 'A').map((node) => String(node.props['aria-label']).split(',')[0]).join(' ');
const told = () => all().filter((node) => node.nodeName === 'DIALOG' && node.open && /^(links-refused|socials-status)-dialog$/.test(String(node.props.id))).length;
afterEach(async () => {
  if (!stage) return;
  refuses = null;
  await go();
  await stage?.drop();
  stage = null;
});

test('links added on another device stay when the editor that stood open here is saved with nothing typed', async () => {
  await open('a');
  kept = doc('a', 'P');
  await click('socials-save');
  assert.deepEqual([puts, words(kept), listed(), editing(), told()], [[], 'a P', 'a P', false, 0]);
});

test('links added on both devices are all kept, and settings shows what is stored', async () => {
  await open('a');
  await adds(1, 'H');
  kept = doc('a', 'P');
  await click('socials-save');
  assert.deepEqual([puts, listed(), editing(), told()], [['ann: a P H'], 'a P H', false, 0]);
  await click('socials-edit');
  kept = doc('a', 'P', 'H', 'Q');
  await click('socials-remove-2');
  await click('socials-save');
  assert.deepEqual([words(kept), listed()], ['a P Q', 'a P Q']);
});

test('a newer list read while links are typed here: only what was typed here is laid over it', async () => {
  await open('a', 'b');
  await types(1, 'H');
  kept = doc('b', 'P');
  await loadMyProfile();
  await wait(100);
  await click('socials-save');
  assert.deepEqual([words(kept), listed()], ['H P', 'H P']);
});

test('the newest links can not be read: nothing is sent, it is told, and the words stay for the next press', async () => {
  for (const why of ['read', 'words'] as const) {
    await open('a');
    await adds(1, 'H');
    kept = doc('a', 'P');
    refuses = why;
    await click('socials-save');
    assert.deepEqual([puts, words(kept), told(), editing(), String(at('socials-label-1').props.value)], [[], 'a P', 1, true, 'H']);
    refuses = null;
    await press('socials-status-dialog-ok');
    await click('socials-save');
    assert.deepEqual([words(kept), listed(), told()], ['a P H', 'a P H', 0]);
    await stage!.drop();
  }
  stage = null;
});

test('a refused save, a link added on another device, saved again: both are kept', async () => {
  await open('a');
  await adds(1, 'H');
  refuses = 'save';
  await click('socials-save');
  refuses = null;
  await press('socials-status-dialog-ok');
  kept = doc('a', 'P');
  await click('socials-save');
  assert.deepEqual([words(kept), listed()], ['a P H', 'a P H']);
});

test('corrected and saved again while the first save is out, another link added elsewhere between them', async () => {
  await open('a');
  await adds(1, 'H');
  holds = 'save';
  await click('socials-save');
  await types(1, 'I');
  await click('socials-save');
  assert.deepEqual(puts, ['ann: a H']);
  holds = 'read';
  held.shift()!();
  await wait(100);
  kept = doc('a', 'H', 'P');
  await go();
  assert.deepEqual([words(kept), listed(), editing()], ['a I P', 'a I P', false]);
});

test('the editor closed and opened on links that are still on their way lays only its own changes over the list', async () => {
  for (const refused of [false, true]) {
    await open('a');
    await adds(1, 'H');
    holds = 'save';
    await click('socials-save');
    await draw(false);
    await draw(true);
    await wait(200);
    await click('socials-edit');
    await adds(2, 'I');
    refuses = refused ? 'save' : null;
    await go();
    refuses = null;
    if (refused) await press('links-refused-dialog-ok');
    kept = doc(...list(words(kept)), 'P');
    await click('socials-save');
    assert.deepEqual([words(kept), listed()], refused ? ['a P H I', 'a P H I'] : ['a H P I', 'a H P I']);
    await stage!.drop();
  }
  stage = null;
});

const LOST: [string, string[], () => Promise<unknown>, () => Promise<unknown>, string][] = [
  ['removed again', ['a'], () => adds(1, 'H'), () => click('socials-remove-1'), 'a P'],
  ['corrected', ['a'], () => adds(1, 'H'), () => types(1, 'I'), 'a I P'],
  ['typed back', ['a', 'b'], () => types(0, 'H'), () => types(0, 'a'), 'a b P'],
  ['saved again', ['a', 'b'], () => click('socials-remove-0'), async () => undefined, 'b P']
];
for (const [name, start, first, then, want] of LOST)
  test(`a save is stored but its answer is lost, one is added elsewhere, then the links are ${name}: the last press counts`, async () => {
    await open(...start);
    await first();
    refuses = 'answer';
    await click('socials-save');
    refuses = null;
    await press('socials-status-dialog-ok');
    kept = doc(...list(words(kept)), 'P');
    await then();
    await click('socials-save');
    assert.deepEqual([words(kept), listed(), told()], [want, want, 0]);
  });

const look = (socials: Doc) => `${socials.layout} ${socials.size} ${words(socials)}`.trim();
const looks = (line: string) => {
  const [layout, size, ...links] = line.split(' ');
  return { ...doc(...links), layout: layout!, size: size! };
};
const H = () => adds(1, 'H');
const sets = (id: string) => () => change(`socials-${id}`, '');
const PROMISES: [string, 'save' | 'answer', (() => Promise<unknown>)[], string, (() => Promise<unknown>)[], string, number][] = [
  ['a link and the size, not stored; the same link added there', 'save', [H, sets('size-large')], 'row medium a H', [], 'row large a H', 1],
  ['a link and the layout, not stored; the same link added there', 'save', [H, sets('layout-grid')], 'row medium a H', [], 'grid medium a H', 1],
  ['a link and the size, not stored; the size and another layout set there', 'save', [H, sets('size-large')], 'grid large a', [], 'grid large a H', 1],
  ['two copies, not stored; one of them added there', 'save', [H, () => adds(2, 'H')], 'row medium a H', [], 'row medium a H H', 1],
  ['three copies, not stored; two of them added there', 'save', [H, () => adds(2, 'H'), () => adds(3, 'H')], 'row medium a H H', [], 'row medium a H H H', 1],
  ['only the size, not stored; a link added there', 'save', [sets('size-large')], 'row medium a P', [], 'row large a P', 1],
  ['only a link, not stored; another one added there', 'save', [H], 'row medium a P', [], 'row medium a P H', 1],
  ['only a link, not stored; the same one added there', 'save', [H], 'row medium a H', [], 'row medium a H', 0],
  ['a link and the size, stored', 'answer', [H, sets('size-large')], 'row large a H', [], 'row large a H', 0],
  ['a link and the size, stored; a link added there', 'answer', [H, sets('size-large')], 'row large a H P', [], 'row large a H P', 0],
  ['only the size, stored; a link added there', 'answer', [sets('size-large')], 'row large a P', [], 'row large a P', 0],
  ['a link and the size, stored; another size set there', 'answer', [H, sets('size-large')], 'row small a H', [], 'row large a H', 1],
  ['a link and the size, stored; another size set there, the link removed here', 'answer', [H, sets('size-large')], 'row small a H', [() => click('socials-remove-1')], 'row large a', 1],
  ['a link and the size, stored; another size set there, the link corrected here', 'answer', [H, sets('size-large')], 'row small a H', [() => types(1, 'I')], 'row large a I', 1],
  ['a link and the size, stored; the link removed there, the size put back here', 'answer', [H, sets('size-large')], 'row large a', [sets('size-medium')], 'row medium a H', 1],
  ['a link and the size, stored; another size set there, the first size picked here', 'answer', [H, sets('size-large')], 'row small a H', [sets('size-medium')], 'row medium a H', 1],
  ['a link and the size, not stored; another size set there, the first size picked here', 'save', [H, sets('size-large')], 'row small a', [sets('size-medium')], 'row medium a H', 1],
  ['a link corrected and the size, not stored; the corrected one added there', 'save', [() => types(0, 'H'), sets('size-large')], 'row medium a H', [], 'row large H', 1]
];
for (const [name, lost, first, there, then, want, sends] of PROMISES)
  test(`a save without an answer, saved again: ${name}`, async () => {
    await open('a');
    for (const step of first) await step();
    refuses = lost;
    await click('socials-save');
    refuses = null;
    assert.equal(told(), 1);
    await press('socials-status-dialog-ok');
    kept = looks(there);
    for (const step of then) await step();
    puts = [];
    await click('socials-save');
    assert.deepEqual([look(kept), puts.length, listed(), editing(), told()], [want, sends, want.split(' ').slice(2).join(' '), false, 0]);
  });

const RENAMED: [string, 'save' | 'answer', string, string, string, string][] = [
  ['its address changed here, stored; its name changed there', 'answer', 'a b c', 'a b>b@new c', 'a B@new c', 'a B@new c'],
  ['added here, stored; its name changed there', 'answer', 'a b', 'a b n', 'a b N@n', 'a b N@n'],
  ['added here, stored; its name changed there and moved to the top', 'answer', 'a b', 'a b n', 'N@n a b', 'N@n a b'],
  ['added here, stored; its name changed there, one added there', 'answer', 'a', 'a n', 'a N@n P', 'a N@n P'],
  ['two addresses changed here, stored; both names changed there', 'answer', 'a b', 'a>a@x b>b@y', 'A@x B@y', 'A@x B@y'],
  ['the same address added twice here, stored; one name changed there', 'answer', 'a', 'a n m@n', 'a N@n m@n', 'a N@n m@n'],
  ['a second one with the same address added here, not stored; the first renamed there', 'save', 'a', 'a b@a', 'A@a', 'A@a b@a'],
  ['one renamed, a second one with its address added here, not stored; the first renamed there', 'save', 'a', 'a>a!@a b@a', 'A@a', 'a! b@a'],
  ['one removed, one with its address added here, not stored', 'save', 'a b', 'b n@a', 'a b', 'b n@a'],
  ['one renamed and one added here, not stored; the same address added there with another name', 'save', 'a', 'a>a!@a n', 'a N@n', 'a! N@n n'],
  ['added here, not stored; the address of another one changed to it there', 'save', 'a b', 'a b n', 'a b@n', 'a b@n n'],
  ['renamed here, stored; its address changed there: both stay', 'answer', 'a b c', 'a b>B@b c', 'a B@x c', 'a B@b B@x c']
];
for (const [name, lost, base, mine, there, want] of RENAMED)
  test(`a save without an answer, a link ${name}: saved again`, async () => {
    const rows = rowsOf(doc(...list(base)) as Socials);
    const typed = from(rows, list(mine));
    const ground = { now: rows };
    me = WHO;
    store.set(meAtom, undefined);
    await reloadMe();
    kept = doc(...list(base));
    refuses = lost;
    await assert.rejects(saveMySocials('ann', typed, ground));
    refuses = null;
    kept = doc(...list(there));
    await saveMySocials('ann', typed, ground);
    assert.equal(words(kept), want);
  });

const GUESSED: [string, [string, string][], string, string][] = [
  ['removed here', [['B@2', 'A@2']], '', 'A@2'],
  ['its address changed here', [['B@2', 'A@2']], 'B>B@0', 'A@2 B@0'],
  ['removed here and added anew', [['B@2', 'A@2']], 'D@2', 'A@2 D@2'],
  ['saved again without an answer, removed there', [['B@3', 'C@3'], ['B>B@3', '']], 'B>B@3', 'B@3'],
  ['saved again without an answer, removed here', [['B@3', 'C@3'], ['B>B@3', 'C@3']], '', 'C@3']
];
for (const [name, presses, last, want] of GUESSED)
  test(`a link added here, not stored, the same address added there, ${name}: only what was taken out goes`, async () => {
    let mine = rowsOf(doc() as Socials);
    const ground = { now: mine };
    me = WHO;
    store.set(meAtom, undefined);
    await reloadMe();
    kept = doc();
    for (const [typed, there] of presses) {
      mine = from(mine, list(typed));
      refuses = 'save';
      await assert.rejects(saveMySocials('ann', mine, ground));
      refuses = null;
      kept = doc(...list(there));
    }
    await saveMySocials('ann', from(mine, list(last)), ground);
    assert.equal(words(kept), want);
  });

test('a save without an answer: two alike, one corrected and moved up, the corrected one removed there, saved again: the other one stays', async () => {
  const base = rowsOf(doc('v', 'v') as Socials);
  const [one, two] = base.links;
  const mine = { ...base, links: [{ ...two!, ...(link('X') as object) }, one!] } as SocialsRows;
  const ground = { now: base };
  me = WHO;
  store.set(meAtom, undefined);
  await reloadMe();
  kept = doc('v', 'v');
  refuses = 'answer';
  await assert.rejects(saveMySocials('ann', mine, ground));
  refuses = null;
  kept = doc('v');
  await saveMySocials('ann', mine, ground);
  assert.equal(words(kept), 'X v');
});

test('a save without an answer, only some of it shown, and the next one refused too: it is told again, and the third press sends it all', async () => {
  await open('a');
  await H();
  await change('socials-size-large', '');
  refuses = 'save';
  await click('socials-save');
  await press('socials-status-dialog-ok');
  kept = doc('a', 'H');
  await click('socials-save');
  assert.deepEqual([look(kept), told(), editing()], ['row medium a H', 1, true]);
  refuses = null;
  await press('socials-status-dialog-ok');
  await click('socials-save');
  assert.deepEqual([look(kept), told(), editing()], ['row large a H', 0, false]);
});

test('a save without an answer, random changes here and there around it: no press is dropped, nothing removed here comes back', async () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const one = <T>(all: T[]) => all[random(all.length)]!;
  me = WHO;
  store.set(meAtom, undefined);
  await reloadMe();
  const change = (doc: SocialsRows, mark: string): SocialsRows => {
    const links = doc.links.filter(() => random(4) > 0).map((row) => (random(5) === 0 ? { ...row, ...(link(`${row.label}${mark}`) as object) } : row));
    for (let i = random(3); i > 0; i--) links.splice(random(links.length + 1), 0, newRow(link(`${mark}${i}`) as never));
    return { layout: random(4) ? doc.layout : one(['row', 'grid']), size: random(3) ? doc.size : one(['small', 'medium', 'large']), links };
  };
  const labels = (socials: Socials) => socials.links.map(({ label }) => label);
  for (let run = 0; run < 3000; run++) {
    const base = rowsOf({ ...doc(...Array.from({ length: random(5) }, (_, i) => `b${i}`)), size: one(['small', 'medium', 'large']) } as Socials);
    const first = change(base, 'x');
    const ground = { now: base };
    kept = base as unknown as Doc;
    refuses = one(['save', 'answer']);
    const lost = refuses;
    puts = [];
    await saveMySocials('ann', first, ground).catch(() => undefined);
    refuses = null;
    const sent = puts.length > 0;
    const left = kept as unknown as Socials;
    const there = random(4) ? change(rowsOf(left), 't') : rowsOf(left);
    if (random(4) === 0)
      for (const row of first.links) if (!base.links.some((had) => had.label === row.label) && !there.links.some((had) => had.label === row.label) && random(2)) there.links.push(newRow(row));
    kept = there as unknown as Doc;
    const last = random(2) ? change(first, 'y') : first;
    puts = [];
    await saveMySocials('ann', last, ground);
    const got = kept as unknown as Socials;
    const said = JSON.stringify([run, lost, sent, base, first, left, there, last, got].map((it) => (typeof it === 'object' ? `${it.layout} ${it.size} ${labels(it)}` : it)));
    const stood = sent && there.layout === first.layout && there.size === first.size;
    for (const part of ['layout', 'size'] as const) {
      if (last[part] !== first[part] || (first[part] !== base[part] && !stood)) assert.equal(got[part], last[part], said);
      if (last[part] === first[part] && first[part] === base[part]) assert.equal(got[part], there[part], said);
    }
    const shown = [...labels(base), ...labels(first), ...labels(left)];
    for (const label of labels(there)) if (!shown.includes(label) && !labels(first).some((mine) => mine.startsWith(label))) assert.ok(labels(got).includes(label), `lost ${label} ${said}`);
    for (const label of [...labels(base), ...labels(first)]) if (!labels(last).includes(label) && !labels(there).some((it) => it !== label && (it.startsWith(label) || label === `${it}x`))) assert.ok(!labels(got).includes(label), `came back ${label} ${said}`);
    for (const label of labels(last)) if (!labels(base).includes(label) && !(labels(left).includes(label) && !labels(there).includes(label))) assert.ok(labels(got).includes(label), `dropped ${label} ${said}`);
  }
});

test('a save without an answer, names and addresses that are there twice, renamed, moved, added and removed there: no address is lost, none removed nowhere stands once too often', async () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let fresh = 10;
  const some = (at: number | string = random(6), names = 'ABCDEFGH') => link(`${names[random(8)]}@${at}`);
  const change = (rows: SocialsRows, here: boolean, taken = rows): SocialsRows => {
    const links = [...rows.links];
    for (let i = random(4); i > 0; i--) {
      const at = random(links.length + 1);
      const had = links[at];
      const what = random(here ? 5 : 4);
      if (!had || what === 0) links.splice(at, 0, newRow(here ? some() : some(taken.links[random(taken.links.length * 2)]?.url.split('/').at(-1) ?? fresh++, 'STUVWXYZ') as never));
      else if (what === 1) links.splice(at, 1);
      else if (what === 2) links.push(...links.splice(at, 1));
      else links[at] = { ...had, ...(what === 3 ? { label: some(0, here ? undefined : 'STUVWXYZ').label } : { url: some().url }) };
    }
    return { ...rows, links };
  };
  const urls = (socials: Socials) => socials.links.map(({ url }) => url).sort();
  const single = (socials: Socials) => new Set(urls(socials)).size === socials.links.length;
  me = WHO;
  store.set(meAtom, undefined);
  await reloadMe();
  for (let run = 0; run < 4000; run++) {
    const base = rowsOf({ ...doc(), links: Array.from({ length: random(4) }, () => some()) } as Socials);
    const ground = { now: base };
    const said = [words(base as never)];
    let [mine, truth, gone] = [base, base, false];
    kept = { ...doc(), links: base.links as never };
    const presses = 1 + random(3);
    let clear = single(base);
    for (let press = 0; press < presses; press++) {
      if (mine === base || random(3) === 0) mine = change(mine, true);
      refuses = random(2) ? 'answer' : 'save';
      puts = [];
      const answered = await saveMySocials('ann', mine, ground).then(() => true, () => false);
      if (answered || refuses === 'answer') [truth, gone] = [mine, false];
      said.push(words(mine as never), `${answered ? 'nothing sent' : refuses} ${words(kept)}`);
      const was = rowsOf(kept as unknown as Socials);
      const there = change(was, false, random(2) ? mine : was);
      gone ||= was.links.some(({ row }) => !there.links.some((one) => one.row === row));
      kept = { ...kept, links: there.links as never };
      said.push(`there ${words(kept)}`);
      clear &&= single(mine) && single(was) && single(there);
    }
    refuses = null;
    const want = mergeSocials(truth, mine, kept as unknown as Socials);
    await saveMySocials('ann', mine, ground);
    if (presses > 1 && !clear) continue;
    const got = urls(kept as unknown as Socials);
    const line = `${run}: ${said.join(' | ')} | got ${words(kept)} | want ${words(want as never)}`;
    for (const url of urls(want)) assert.ok(got.includes(url), `lost ${line}`);
    if (truth === mine && !gone) for (const url of got) assert.ok(got.filter((one) => one === url).length <= Math.max(1, urls(want).filter((one) => one === url).length), `twice ${line}`);
  }
});

test('a save without an answer that is not stored yet, then the links put back: they are sent, so the late one does not stand', async () => {
  await open('a');
  await adds(1, 'H');
  refuses = 'save';
  await click('socials-save');
  refuses = null;
  await press('socials-status-dialog-ok');
  await click('socials-remove-1');
  await click('socials-save');
  assert.deepEqual(puts, ['ann: a H', 'ann: a']);
});

test('two rows swapped, stored, the answer lost, saved again: they stay swapped', async () => {
  await open('a', 'b');
  await types(0, 'b');
  await types(1, 'a');
  refuses = 'answer';
  await click('socials-save');
  refuses = null;
  await press('socials-status-dialog-ok');
  await click('socials-save');
  assert.equal(words(kept), 'b a');
});

test('links pressed while nobody knows who is logged in are not sent, and never shown to the next one', async () => {
  await open('a');
  store.set(meAtom, undefined);
  holds = 'read';
  const saving = saveMySocials('ann', rowsOf(doc('a', 'H') as Socials), { now: rowsOf(doc('a') as Socials) }).catch(() => undefined);
  await wait(50);
  store.set(meAtom, 'bob');
  assert.equal(store.get(sendingSocialsAtom), null);
  await go();
  await saving;
  assert.deepEqual(puts, []);
});

test('20 links on the other device and one more here: told, nothing lost on either side', async () => {
  const many = Array.from({ length: 20 }, (_, i) => `p${i}`);
  await open('p0');
  await adds(1, 'H');
  kept = doc(...many);
  await click('socials-save');
  assert.deepEqual([words(kept), told(), editing(), String(at('socials-label-1').props.value)], [many.join(' '), 1, true, 'H']);
  await press('socials-status-dialog-ok');
  await click('socials-remove-0');
  await click('socials-save');
  assert.equal(words(kept), [...many.slice(1), 'H'].join(' '));
});

test('the account left while the newest links are read: nothing of ann is sent, told or shown to bob', async () => {
  await open('a');
  await adds(1, 'H');
  holds = 'read';
  await click('socials-save');
  await draw(false);
  me = { id: 'id-2', name: 'bob' };
  holds = null;
  await reloadMe();
  kept = doc('of-bob');
  await draw(true);
  await wait(200);
  await go();
  assert.deepEqual([puts, listed(), told()], [[], 'of-bob', 0]);
});
