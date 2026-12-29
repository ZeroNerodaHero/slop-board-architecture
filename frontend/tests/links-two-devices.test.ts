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
