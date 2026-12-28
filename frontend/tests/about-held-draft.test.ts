import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test, type TestContext } from 'node:test';

import type { AboutBlock, AboutPage } from '../src/infra/about-blocks.ts';
import { dropTimers, pass, startClock } from './clock.ts';

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const tab = context.parentURL?.match(/\?tab=\w+$/)?.[0];
    return tab && found.url.includes('/frontend/src/') && !found.url.includes('?') ? { ...found, url: found.url + tab } : found;
  }
});
await import('./alias.ts');

const START = Date.now();
startClock();
mock.method(performance, 'now', () => Date.now() - START + 1_000);

type Doc = { cols: number; blocks: AboutBlock[] };
type Turn = { stamp?: string; over?: string[] };
type Desks = typeof import('../src/infra/about-desk.ts');
type Desk = InstanceType<Desks['AboutDesk']>;

const disk = new Map<string, string>();
let room = Infinity;
const used = () => [...disk].reduce((sum, [key, text]) => sum + key.length + text.length, 0);
const localStorage = {
  get length() {
    return disk.size;
  },
  key: (i: number) => [...disk.keys()][i] ?? null,
  getItem: (key: string) => disk.get(key) ?? null,
  setItem: (key: string, value: string) => {
    const had = disk.get(key);
    if (used() - (had === undefined ? 0 : key.length + had.length) + key.length + value.length > room) throw new DOMException('full', 'QuotaExceededError');
    disk.set(key, value);
  },
  removeItem: (key: string) => void disk.delete(key)
};
const block = (id: string, row: number): AboutBlock =>
  ({ id, kind: 'text', col: 1, row, w: 4, h: 2, phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 1, href: '', title: '', sub: '', md: id, file: 0, bg: 0 }) as unknown as AboutBlock;
const doc = (...ids: string[]): Doc => ({ cols: 16, blocks: ids.map((id, i) => block(id, 1 + i * 2)) });
const idsOf = (d: Doc | null) => d?.blocks.map((b) => b.id).join() ?? null;
const pageOf = (d: Doc): AboutPage => ({ ...d, avatar: null, socials: { links: [] } }) as unknown as AboutPage;

let live: Doc;
let draft: Doc | null;
let version: string;
let at: number;
let reads: 'ok' | 'down' | (() => void)[];
let saves: 'ok' | 'down' | (() => void)[];
let publishes: 'ok' | 'down' | (() => void)[];
let answers: 'ok' | (() => void)[];
let onPublish: 'ok' | 'down' | 'cut' | 'answer lost';
let who: { id: string | null; name: string | null };
let whoDown = false;
let calls: string[];
let failing = false;
let made = 100;

const says = (body: unknown, status = 200) => Response.json(body, { status });
const down = () => says({ error: 'down for a moment' }, 503);
const mark = (stamp: string) => {
  version = stamp;
  at = Date.now();
};
const draftSays = () => says({ ...pageOf(draft ?? live), changed: draft !== null, version, owner: who.id ?? 'id-ann', age: Date.now() - at, now: Date.now() });
const elsewhere = (...ids: string[]) => {
  draft = doc(...ids);
  mark(`elsewhere-${++made}`);
};

globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  if (url === '/api/me') return whoDown ? down() : says(who);
  if (!url.includes('/about-blocks')) return says({});
  const what = url.endsWith('/publish') ? 'publish' : url.endsWith('/draft') ? 'read' : method === 'PUT' ? 'save' : 'live';
  if (what === 'live') return says(pageOf(live));
  const wait = what === 'read' ? reads : what === 'save' ? saves : publishes;
  if (Array.isArray(wait)) await new Promise<void>((go) => wait.push(go));
  if (failing || wait === 'down' || (what === 'publish' && onPublish === 'down')) {
    calls.push(`${what} down`);
    return down();
  }
  if (what === 'publish' && onPublish === 'cut') {
    calls.push('publish cut');
    throw new TypeError('Failed to fetch');
  }
  if (what === 'read') return draftSays();
  const { cols, blocks, stamp, over } = JSON.parse(String(init?.body)) as Doc & Turn;
  if (over && !over.includes(version) && stamp !== version) {
    calls.push(`${what} refused`);
    return says({ error: 'the draft changed since', code: 'draft_moved', version, age: Date.now() - at, now: Date.now() }, 409);
  }
  calls.push(`${what} ${blocks.map((b) => b.id).join()}`);
  if (what === 'save') draft = { cols, blocks };
  else {
    live = { cols, blocks };
    draft = null;
  }
  mark(stamp!);
  const answer = draftSays();
  if (what === 'publish' && Array.isArray(answers)) await new Promise<void>((go) => (answers as (() => void)[]).push(go));
  if (what === 'publish' && onPublish === 'answer lost') throw new TypeError('Failed to fetch');
  return answer;
}) as typeof fetch;

const settle = async (ms = 0) => {
  await pass(ms);
  for (let i = 0; i < 30; i++) await new Promise((done) => setImmediate(done));
};
const release = async (list: typeof reads) => {
  assert.ok(Array.isArray(list));
  while (list.length) list.shift()!();
  await settle();
};

let tabs = 0;
async function visit() {
  Object.assign(globalThis, { window: new EventTarget(), document: Object.assign(new EventTarget(), { visibilityState: 'visible' }), localStorage, location: new URL('http://localhost/'), __BUILD__: 'test' });
  const tag = `held${tabs++}`;
  const src = (file: string) => import(new URL(`../src/infra/${file}?tab=${tag}`, import.meta.url).href);
  const desks = (await src('about-desk.ts')) as Desks;
  const { finish } = (await src('about-finish.ts')) as typeof import('../src/infra/about-finish.ts');
  const { api } = (await src('api.ts')) as typeof import('../src/infra/api.ts');
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts');
  const held = (await src('about-held.ts')) as typeof import('../src/infra/about-held.ts');
  const { store } = (await src('store.ts')) as typeof import('../src/infra/store.ts');
  await auth.loadMe();
  const unsent = () => store.get(desks.unsentAtom);
  const show = (desk: Desk) => {
    const said: string[] = [];
    let writes = false;
    const inBlock = (on: boolean) => {
      writes = on;
      if (!on) desk.wordsEnd();
    };
    const hands = { busy: false };
    const close = desk.open({ writing: () => writes, busy: () => writes || hands.busy, changed: () => undefined, saved: () => undefined, place: (_, part) => it.placed(part), stopped: (why) => void said.push(why), replaced: () => void said.push(desk.tells ? 'newer, yours kept' : 'newer'), landed: () => void said.push('landed'), closed: (page) => void said.push(`closed on ${idsOf(page)}`) });
    const set = (...ids: string[]) => {
      desk.remember(true);
      desk.edit(doc(...ids).blocks, 16, true);
    };
    const publish = async () => {
      desk.finish(true);
      const out = await finish({
        meant: 'publish',
        flush: async (asked) => {
          if (!(await desk.flush(asked))) throw new Error('not saved');
        },
        changed: () => desk.changed,
        publish: () => desk.goLive((screen, turn) => api.publishAbout('ann', screen.blocks, screen.cols, undefined, turn)),
        live: null
      });
      if (out.close) desk.close(out.live, desk.waits());
      else desk.stop(out.status);
      return out.close;
    };
    const it = { desk, close, inBlock, set, publish, said, hands, placed: (() => undefined) as (part: { file: number; video?: boolean }) => void, shows: () => idsOf({ blocks: desk.latest.current, cols: 16 }) };
    return it;
  };
  const hold = async () => {
    await desks.openDesk('ann');
    calls = [];
  };
  const press = () => {
    const desk = desks.heldDesk('ann');
    assert.ok(desk, 'the editor opens at once');
    return show(desk);
  };
  const publish = (screen: Doc, turn: Turn) => api.publishAbout('ann', screen.blocks, screen.cols, undefined, turn);
  return { desks, auth, held, unsent, show, hold, press, publish, open: async () => show(await desks.openDesk('ann')) };
}

const shut: (() => void)[] = [];
const opened = async () => {
  const tab = await visit();
  await tab.hold();
  const press = () => {
    const e = tab.press();
    shut.push(e.close);
    return e;
  };
  return { ...tab, press };
};
const undoTo = (e: { desk: Desk; shows: () => string | null }) => {
  const next = e.desk.step('undo');
  assert.ok(next, 'there is a step back');
  e.desk.edit(next.blocks, next.cols, true);
};

beforeEach(() => {
  disk.clear();
  room = Infinity;
  live = doc('a');
  draft = doc('a', 'old');
  mark(`start-${++made}`);
  reads = 'ok';
  saves = 'ok';
  publishes = 'ok';
  answers = 'ok';
  onPublish = 'ok';
  who = { id: 'id-ann', name: 'ann' };
  whoDown = false;
  failing = false;
  calls = [];
});
afterEach(async () => {
  shut.splice(0).forEach((close) => close());
  await settle();
  dropTimers();
});

test('a test may end while a page it left still looks for its publish', async () => {
  const tab = await visit();
  const e = await tab.open();
  e.set('a', 'old', 'mine');
  await settle(5);
  onPublish = 'cut';
  assert.equal(await e.publish(), false);
  e.close();
  await settle();
  assert.equal(calls.at(-1), 'publish cut');
});

test('a page the test before left asks nothing in this one', async () => {
  const late: (() => void)[] = (reads = []);
  await settle(60_000);
  assert.deepEqual([late.length, calls], [0, []]);
});

for (const read of ['late', 'down'] as const)
  test(`words typed on the held draft never go over a newer one, the read is ${read}`, async () => {
    const tab = await opened();
    elsewhere('a', 'theirs');
    reads = read === 'late' ? [] : 'down';
    const e = tab.press();
    const checked = e.desk.check().catch(() => undefined);
    e.set('a', 'mine');
    await settle(5);
    assert.deepEqual([idsOf(draft), e.shows(), calls.filter((call) => call.startsWith('save'))], ['a,theirs', 'a,mine', ['save refused']]);
    if (read === 'late') await release(reads);
    else {
      assert.equal(e.desk.unsaved, true);
      reads = 'ok';
      assert.equal(await e.desk.flush(), false);
    }
    await checked;
    assert.deepEqual([idsOf(draft), e.shows(), e.said, e.desk.unsaved, e.desk.sending, e.desk.changed], ['a,theirs', 'a,theirs', ['newer, yours kept'], false, false, true]);
    undoTo(e);
    await settle(5);
    assert.deepEqual([idsOf(draft), e.shows(), idsOf({ blocks: e.desk.future[0]!.blocks, cols: 16 })], ['a,mine', 'a,mine', 'a,theirs']);
  });

for (const read of ['late', 'down'] as const)
  test(`publish on the held draft makes nothing public over a newer one, the read is ${read}`, async () => {
    const tab = await opened();
    elsewhere('a', 'theirs');
    reads = read === 'late' ? [] : 'down';
    const e = tab.press();
    const pressed = e.publish();
    await settle();
    if (read === 'late') await release(reads);
    assert.equal(await pressed, false);
    assert.deepEqual([idsOf(live), idsOf(draft)], ['a', 'a,theirs']);
    if (read === 'down') {
      assert.deepEqual([e.said, e.desk.unsaved], [['not saved'], true]);
      reads = 'ok';
      assert.equal(await e.publish(), false);
    }
    assert.deepEqual([e.shows(), idsOf(live), idsOf(draft), e.desk.past.length, e.desk.tells], ['a,theirs', 'a', 'a,theirs', 0, false]);
    assert.ok(e.said.includes('newer'));
    assert.equal(await e.publish(), true);
    assert.equal(idsOf(live), 'a,theirs');
  });

test('publish with words typed before it keeps both and makes neither public', async () => {
  const tab = await opened();
  elsewhere('a', 'theirs');
  reads = [];
  const e = tab.press();
  e.set('a', 'mine');
  const pressed = e.publish();
  await settle();
  await release(reads);
  assert.equal(await pressed, false);
  assert.deepEqual([idsOf(live), idsOf(draft), e.shows(), e.desk.tells], ['a', 'a,theirs', 'a,theirs', true]);
  undoTo(e);
  assert.equal(e.shows(), 'a,mine');
});

test('a publish pressed while an older save waits for the read does not take the newer draft public', async () => {
  const tab = await opened();
  elsewhere('a', 'theirs');
  reads = [];
  const e = tab.press();
  e.set('a', 'mine');
  await settle(5);
  e.desk.remember(true);
  const pressed = e.publish();
  await settle();
  await release(reads);
  assert.equal(await pressed, false);
  await settle(20);
  assert.deepEqual([idsOf(live), idsOf(draft), e.shows()], ['a', 'a,theirs', 'a,theirs']);
});

test('a publish goes through by itself when the draft is the same', async () => {
  const tab = await opened();
  reads = [];
  const e = tab.press();
  const checked = e.desk.check();
  const pressed = e.publish();
  await settle();
  await release(reads);
  await checked;
  assert.equal(await pressed, true);
  assert.deepEqual([idsOf(live), e.said], ['a,old', ['closed on a,old']]);
});

test('typing goes on as ever when the draft is the same', async () => {
  const tab = await opened();
  reads = [];
  const e = tab.press();
  const checked = e.desk.check();
  e.set('a', 'old', 'mine');
  await settle(5);
  await release(reads);
  await checked;
  assert.deepEqual([idsOf(draft), e.shows(), e.said, e.desk.past.length], ['a,old,mine', 'a,old,mine', [], 1]);
});

test('the save of this page is no newer draft: the reason of a refused publish stays', async () => {
  const tab = await opened();
  reads = [];
  publishes = 'down';
  const e = tab.press();
  const checked = e.desk.check();
  assert.equal(await e.publish(), false);
  await release(reads);
  await checked;
  assert.deepEqual([e.said, e.shows()], [['not published: down for a moment'], 'a,old']);
});

test('nothing touched: the newer draft takes its place in the open editor', async () => {
  const tab = await opened();
  elsewhere('a', 'theirs');
  const e = tab.press();
  assert.equal(e.shows(), 'a,old');
  await e.desk.check();
  assert.deepEqual([e.shows(), e.said, e.desk.past.length, calls], ['a,theirs', ['newer'], 0, []]);
  e.set('a', 'theirs', 'more');
  await settle(5);
  assert.equal(idsOf(draft), 'a,theirs,more');
});

test('the newer draft waits while somebody still types', async () => {
  const tab = await opened();
  elsewhere('a', 'theirs');
  const e = tab.press();
  e.desk.remember(true);
  e.desk.edit(doc('a', 'mi').blocks, 16, false);
  await e.desk.check();
  assert.equal(e.shows(), 'a,mi');
  e.desk.edit(doc('a', 'mine').blocks, 16, true);
  await settle(5);
  assert.deepEqual([e.shows(), idsOf(draft), e.desk.tells], ['a,theirs', 'a,theirs', true]);
});

for (const next of ['this page', 'another visit'])
  test(`left before the read answers: ${next} shows the newer draft and undo has the words`, async () => {
    const tab = await opened();
    elsewhere('a', 'theirs');
    reads = [];
    const e = tab.press();
    e.set('a', 'mine');
    e.close();
    await settle(5);
    await release(reads);
    assert.equal(idsOf(draft), 'a,theirs');
    reads = 'ok';
    const again = await (next === 'this page' ? tab : await visit()).open();
    assert.deepEqual([again.shows(), again.desk.tells, idsOf(draft)], ['a,theirs', true, 'a,theirs']);
    again.close();
    await settle();
    const third = await (await visit()).open();
    assert.deepEqual([third.shows(), third.desk.tells, third.desk.past.length], ['a,theirs', false, 1]);
    undoTo(third);
    await settle(5);
    assert.deepEqual([third.shows(), idsOf(draft)], ['a,mine', 'a,mine']);
    third.close();
    await settle();
    assert.equal((await (await visit()).open()).desk.past.length, 0);
  });

const publishedElsewhere = (...ids: string[]) => {
  live = doc(...ids);
  draft = null;
  mark(`elsewhere-${++made}`);
};
const copies = () => [...disk.keys()].filter((key) => key.startsWith('about-edit:'));
async function leftUnsaved(press = false) {
  const tab = await visit();
  const e = await tab.open();
  saves = 'down';
  publishes = 'down';
  e.set('a', 'old', 'mine');
  await settle(5);
  assert.equal(e.desk.unsaved, true);
  if (press) assert.equal(await e.publish(), false);
  e.close();
  await settle(5);
  assert.equal(idsOf(draft), 'a,old');
  await settle(5);
  return tab;
}

for (const [how, other] of [['saved', elsewhere], ['published', publishedElsewhere]] as const)
  for (const press of [false, true])
    for (const next of ['this page', 'another visit'])
      test(`words the server never took and a draft ${how} elsewhere later, publish ${press ? 'pressed' : 'not pressed'}: ${next} says so and undo has them`, async () => {
        const tab = await leftUnsaved(press);
        other('a', 'theirs');
        saves = publishes = 'ok';
        const again = await (next === 'this page' ? tab : await visit()).open();
        assert.deepEqual([again.shows(), again.desk.tells, again.desk.past.length], ['a,theirs', true, 1]);
        const reloaded = await (await visit()).open();
        assert.deepEqual([reloaded.shows(), reloaded.desk.tells, reloaded.desk.past.length], ['a,theirs', false, 1]);
        undoTo(reloaded);
        await settle(5);
        assert.deepEqual([reloaded.shows(), idsOf(draft), copies()], ['a,old,mine', 'a,old,mine', []]);
        reloaded.close();
        await settle();
        const last = await (await visit()).open();
        assert.deepEqual([last.shows(), last.desk.tells, last.desk.past.length], ['a,old,mine', false, 0]);
      });

test('words refused on leaving, because another device saved after them, are told at the next visit', async () => {
  const tab = await visit();
  const e = await tab.open();
  saves = 'down';
  e.set('a', 'old', 'mine');
  await settle(20);
  elsewhere('a', 'theirs');
  await settle(5);
  saves = 'ok';
  e.close();
  await settle(5);
  assert.equal(calls.at(-1), 'save refused');
  const again = await tab.open();
  assert.deepEqual([again.shows(), again.desk.tells, again.desk.past.length], ['a,theirs', true, 1]);
  undoTo(again);
  await settle(5);
  assert.deepEqual([idsOf(draft), copies()], ['a,old,mine', []]);
});

test('an editor that was never shown does not use up the notice, and what is saved beside it does not drop the words', async () => {
  await leftUnsaved();
  const beside = await (await visit()).open();
  elsewhere('a', 'theirs');
  saves = 'ok';
  await (await visit()).desks.openDesk('ann');
  await (await visit()).desks.openDesk('ann');
  const again = await (await visit()).open();
  assert.deepEqual([again.shows(), again.desk.tells, again.desk.past.length], ['a,theirs', true, 1]);
  beside.close();
});

test('nothing is told when the server has the words, when nothing differs and when nothing was typed', async () => {
  for (const why of ['answer lost', 'same words elsewhere', 'typed and taken back'] as const) {
    disk.clear();
    draft = doc('a', 'old');
    mark(`start-${++made}`);
    saves = 'ok';
    if (why === 'answer lost') {
      const e = await (await visit()).open();
      saves = [];
      e.set('a', 'old', 'mine');
      await settle(5);
      const [stamp] = (JSON.parse(disk.get('about-edit:id-ann:3')!) as { whole: string[] }).whole;
      draft = doc('a', 'old', 'mine');
      mark(stamp!);
    } else if (why === 'same words elsewhere') {
      await leftUnsaved();
      elsewhere('a', 'old', 'mine');
    } else {
      const e = await (await visit()).open();
      saves = 'down';
      e.set('a', 'old', 'mine');
      await settle(5);
      e.set('a', 'old');
      await settle(5);
      e.close();
      await settle(5);
      elsewhere('a', 'theirs');
    }
    saves = 'ok';
    const again = await (await visit()).open();
    assert.deepEqual([why, again.desk.tells, again.desk.past.length, copies()], [why, false, 0, []]);
    again.close();
    await settle();
  }
});

for (const when of ['at a new visit', 'while the draft is read', 'while the save on leaving runs'] as const)
  test(`words that gave way are never told or shown to another account that logs in ${when}`, async () => {
    const own = who;
    const tab = await leftUnsaved();
    elsewhere('a', 'theirs');
    const bob = async (at: typeof tab) => {
      who = { id: 'id-bob', name: 'ann' };
      await at.auth.reloadMe();
      assert.equal(at.auth.idOfThisLogin(), 'id-bob');
    };
    if (when === 'at a new visit') await bob(tab);
    if (when === 'while the draft is read') {
      const late: (() => void)[] = (reads = []);
      const asked = tab.desks.openDesk('ann').catch(() => null);
      await settle(5);
      assert.equal(late.length, 1);
      await bob(tab);
      reads = 'ok';
      await release(late);
      const got = await asked;
      assert.deepEqual([got?.tells ?? false, got?.past.length ?? 0], [false, 0]);
    }
    if (when === 'while the save on leaving runs') {
      who = own;
      const later = await visit();
      saves = 'ok';
      const e = await later.open();
      const late: (() => void)[] = (saves = []);
      e.set('a', 'theirs', 'private');
      await settle(5);
      e.close();
      elsewhere('a', 'newest');
      await bob(later);
      saves = 'ok';
      await release(late);
    }
    saves = 'ok';
    const other = await (await visit()).open();
    assert.deepEqual([other.desk.tells, other.desk.past.length, other.shows()], [false, 0, idsOf(draft)]);
    other.close();
    await settle();
    assert.equal([...disk.values()].some((text) => text.includes('mine') || text.includes('private')), false);
  });

test('words that gave way go with a pressed log out and wait through a login that ended by itself', async () => {
  for (const pressed of [true, false]) {
    disk.clear();
    draft = doc('a', 'old');
    mark(`start-${++made}`);
    saves = publishes = 'ok';
    const own = { id: 'id-ann', name: 'ann' };
    who = own;
    const tab = await leftUnsaved();
    elsewhere('a', 'theirs');
    saves = 'ok';
    await tab.desks.openDesk('ann');
    if (pressed) await tab.auth.logout();
    who = { id: null, name: null };
    await (await visit()).auth.loadMe();
    who = own;
    const again = await (await visit()).open();
    assert.deepEqual([pressed, again.shows(), again.desk.tells, again.desk.past.length], [pressed, 'a,theirs', !pressed, pressed ? 0 : 1]);
    again.close();
    await settle();
  }
});

test('while the draft cannot be read the words stay on the device, and the notice comes with the next read', async () => {
  const tab = await leftUnsaved();
  elsewhere('a', 'theirs');
  saves = 'ok';
  reads = 'down';
  await assert.rejects(tab.desks.openDesk('ann'));
  reads = 'ok';
  const again = await tab.open();
  assert.deepEqual([again.shows(), again.desk.tells, again.desk.past.length], ['a,theirs', true, 1]);
});

async function keptFromBefore() {
  live = doc('a', 'old');
  draft = null;
  mark(`start-${++made}`);
  const tab = await visit();
  const e = await tab.open();
  saves = publishes = 'down';
  e.set('a', 'old', 'mine');
  await settle(5);
  assert.equal(await e.publish(), false);
  e.close();
  await settle(5);
  saves = publishes = 'ok';
  assert.deepEqual([draft, copies()], [null, ['about-edit:id-ann:3']]);
}
const dots = async (tab: Awaited<ReturnType<typeof visit>>) => [await tab.desks.draftWaits('ann'), tab.desks.heldWaits('ann')];

test('words the server never had show the dot after a reload, until they are published', async () => {
  await keptFromBefore();
  const tab = await visit();
  assert.equal(tab.desks.heldWaits('ann'), null);
  assert.deepEqual(await dots(tab), [true, true]);
  const e = await tab.open();
  await settle(5);
  assert.deepEqual([e.shows(), idsOf(draft)], ['a,old,mine', 'a,old,mine']);
  assert.equal(await e.publish(), true);
  e.close();
  await settle();
  assert.deepEqual([await dots(tab), await (await visit()).desks.draftWaits('ann'), copies()], [[false, false], false, []]);
});

test('the dot of words kept here goes with a discard', async () => {
  await keptFromBefore();
  const e = await (await visit()).open();
  await settle(5);
  const { page, ...read } = await e.desk.readLive();
  e.desk.edit(page.blocks, 16, true, read);
  await settle(5);
  e.close();
  await settle();
  assert.deepEqual([idsOf(draft), copies()], ['a,old', []]);
  draft = null;
  assert.equal(await (await visit()).desks.draftWaits('ann'), false);
});

test('the dot of words that gave way stays until that was told', async () => {
  await keptFromBefore();
  publishedElsewhere('a', 'theirs');
  const tab = await visit();
  assert.deepEqual(await dots(tab), [true, true]);
  await tab.desks.openDesk('ann');
  assert.deepEqual(await dots(tab), [true, true]);
  const told = await tab.open();
  assert.equal(told.desk.tells, true);
  told.close();
  await settle();
  assert.deepEqual([await dots(tab), await (await visit()).desks.draftWaits('ann')], [[false, false], false]);
});

const LOST = 'about-edit:id-ann:pressed';
const KEPT = 'about-edit:id-ann:3';
const opens = async (tab: Awaited<ReturnType<typeof visit>>) => {
  const e = await tab.open();
  const got = [e.shows(), e.desk.tells, e.desk.past.map((snap) => idsOf(snap)).join('|')];
  e.close();
  await settle();
  return [...got, ...(await dots(tab))];
};
const TOLD = ['a,theirs', true, 'a,old,mine', false, false];
const QUIET = ['a,theirs', false, 'a,old,mine', false, false];
async function gaveWay() {
  await keptFromBefore();
  publishedElsewhere('a', 'theirs');
}

test('storage full to the byte: words that gave way are told once, and the dot goes', async () => {
  await gaveWay();
  room = used();
  assert.deepEqual(await dots(await visit()), [true, true]);
  assert.deepEqual([await opens(await visit()), copies()], [TOLD, [LOST]]);
  for (let i = 0; i < 3; i++) assert.deepEqual(await opens(await visit()), QUIET);
  assert.ok(used() <= room);
});

test('storage full to the byte after the words were moved: they are told once', async () => {
  await gaveWay();
  await (await visit()).desks.openDesk('ann');
  assert.deepEqual([copies(), JSON.parse(disk.get(LOST)!).untold], [[LOST], true]);
  room = used();
  assert.deepEqual(await opens(await visit()), TOLD);
  assert.deepEqual(await opens(await visit()), QUIET);
});

test('no storage at all: within one page words that gave way are told once and undo keeps them', async () => {
  room = -1;
  const tab = await leftUnsaved();
  publishedElsewhere('a', 'theirs');
  saves = publishes = 'ok';
  assert.deepEqual(await opens(tab), TOLD);
  for (let i = 0; i < 3; i++) assert.deepEqual(await opens(tab), QUIET);
  assert.equal(disk.size, 0);
  await tab.auth.logout();
  who = { id: 'id-ann', name: 'ann' };
  await tab.auth.reloadMe();
  assert.deepEqual(await opens(tab), ['a,theirs', false, '', false, false]);
});

test('a machine that stands still during the first read changes nothing: words that gave way are told', async (t) => {
  const real = globalThis.fetch;
  let stood = false;
  t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) => {
    if (!stood && url.endsWith('/draft')) {
      stood = true;
      for (const end = process.hrtime.bigint() + 400_000_000n; process.hrtime.bigint() < end; );
    }
    return real(url, init);
  });
  const tab = await leftUnsaved();
  assert.ok(stood);
  publishedElsewhere('a', 'theirs');
  saves = publishes = 'ok';
  assert.deepEqual(await opens(tab), TOLD);
});

test('the read was slower than the time between both, so nobody can say which came last: nothing is sent and both stay', async () => {
  const tab = await visit();
  reads = [];
  const list = reads;
  const opening = tab.open();
  await settle(40);
  reads = 'ok';
  await release(list);
  const e = await opening;
  saves = 'down';
  e.set('a', 'old', 'mine');
  await settle(5);
  e.close();
  await settle(5);
  publishedElsewhere('a', 'theirs');
  saves = 'ok';
  calls = [];
  const again = await tab.open();
  await settle(2_000);
  assert.deepEqual([again.shows(), again.desk.unsaved, idsOf(live), draft, calls], ['a,old,mine', true, 'a,theirs', null, []]);
  undoTo(again);
  await settle(5);
  assert.deepEqual([again.shows(), again.desk.unsaved, idsOf(live), idsOf(draft)], ['a,theirs', false, 'a,theirs', 'a,theirs']);
  again.close();
});

test('a failed move keeps the words: the device has them as before, and the page tells them once', async () => {
  await gaveWay();
  const before = disk.get(KEPT);
  room = -1;
  const tab = await visit();
  assert.deepEqual(await opens(tab), TOLD);
  assert.deepEqual(await opens(tab), QUIET);
  assert.deepEqual([copies(), disk.get(KEPT) === before], [[KEPT], true]);
  assert.deepEqual(await opens(await visit()), TOLD);
  room = Infinity;
  assert.deepEqual([await opens(await visit()), copies()], [TOLD, [LOST]]);
  assert.deepEqual(await opens(await visit()), QUIET);
});

test('a moved copy that does not fit even in the room of the old one leaves the old one there', async () => {
  await gaveWay();
  const { unsure: _unsure, reset: _reset, ...slim } = JSON.parse(disk.get(KEPT)!) as Record<string, unknown>;
  const before = JSON.stringify(slim);
  disk.set(KEPT, before);
  room = used();
  const tab = await visit();
  await tab.desks.openDesk('ann');
  assert.deepEqual([copies(), disk.get(KEPT) === before, await dots(tab)], [[KEPT], true, [true, true]]);
  assert.deepEqual(await opens(tab), TOLD);
  assert.deepEqual(await opens(tab), QUIET);
  assert.ok([...disk.values()].some((text) => text.includes('mine')));
});

for (const how of ['logs out', 'saves them again', 'logs in as somebody else'] as const)
  test(`words the device could not move go from it too when the person ${how}`, async () => {
    await gaveWay();
    room = -1;
    const tab = await visit();
    assert.deepEqual(await opens(tab), TOLD);
    assert.deepEqual(copies(), [KEPT]);
    if (how === 'logs out') await tab.auth.logout();
    if (how === 'logs in as somebody else') {
      who = { id: 'id-bob', name: 'ann' };
      await tab.auth.reloadMe();
      assert.deepEqual(await opens(tab), ['a,theirs', false, '', false, false]);
    }
    if (how === 'saves them again') {
      const e = await tab.open();
      undoTo(e);
      await settle(5);
      assert.equal(idsOf(draft), 'a,old,mine');
      e.close();
      await settle();
    }
    assert.deepEqual(copies(), []);
  });

test('no dot for words the server has and for words typed and taken back', async () => {
  await keptFromBefore();
  publishedElsewhere('a', 'old', 'mine');
  assert.deepEqual(await dots(await visit()), [false, false]);
  disk.clear();
  await keptFromBefore();
  const kept = JSON.parse(disk.get('about-edit:id-ann:3')!) as { whole: string[] };
  live = doc('a', 'cleaned');
  mark(kept.whole[0]!);
  assert.deepEqual(await dots(await visit()), [false, false]);
  disk.clear();
  await keptFromBefore();
  const again = JSON.parse(disk.get('about-edit:id-ann:3')!) as Record<string, unknown>;
  disk.set('about-edit:id-ann:3', JSON.stringify({ ...again, blocks: doc('a', 'old').blocks }));
  assert.deepEqual(await dots(await visit()), [false, false]);
});

test('while the draft cannot be read the dot shows for words kept here, and nothing is said without them', async () => {
  failing = true;
  await assert.rejects((await visit()).desks.draftWaits('ann'));
  failing = false;
  await keptFromBefore();
  failing = true;
  assert.equal(await (await visit()).desks.draftWaits('ann'), true);
});

for (const when of ['before', 'while the draft is read', 'while the read fails'] as const)
  test(`the dot never shows for another account that logs in ${when}`, async () => {
    await keptFromBefore();
    const tab = await visit();
    const late: (() => void)[] = [];
    const bob = async () => {
      who = { id: 'id-bob', name: 'ann' };
      await tab.auth.reloadMe();
      assert.equal(tab.auth.idOfThisLogin(), 'id-bob');
    };
    if (when === 'before') await bob();
    else reads = late;
    const asked = tab.desks.draftWaits('ann').catch(() => null);
    await settle(5);
    if (when !== 'before') await bob();
    failing = when === 'while the read fails';
    late.forEach((go) => go());
    assert.notEqual(await asked, true);
    assert.notEqual(tab.desks.heldWaits('ann'), true);
  });

test('closed before the save is heard, nothing changed elsewhere: the next visit saves the words', async () => {
  const tab = await opened();
  saves = [];
  const e = tab.press();
  e.set('a', 'old', 'mine');
  await settle(5);
  saves = 'ok';
  const again = await (await visit()).open();
  await settle(5);
  assert.deepEqual([again.shows(), again.desk.tells, idsOf(draft)], ['a,old,mine', false, 'a,old,mine']);
  again.close();
});

test('what another tab of this browser saved is not passed over either', async () => {
  const tab = await opened();
  const other = await (await visit()).open();
  other.set('a', 'theirs');
  await settle(5);
  other.close();
  await settle();
  const e = tab.press();
  e.set('a', 'mine');
  await settle(5);
  assert.deepEqual([idsOf(draft), e.shows(), e.desk.tells], ['a,theirs', 'a,theirs', true]);
});

test('discard on the held draft does not drop a newer one', async () => {
  const tab = await opened();
  elsewhere('a', 'theirs');
  const e = tab.press();
  assert.equal(e.desk.givesWayTo(await e.desk.readLive(true)), true);
  assert.deepEqual([e.shows(), idsOf(draft), e.desk.tells], ['a,theirs', 'a,theirs', false]);
});

async function leftWhilePublishing(...words: string[]) {
  const tab = await visit();
  const e = await tab.open();
  shut.push(() => e.desk.finish());
  if (words.length > 0) e.set(...words);
  await settle(5);
  publishes = [];
  const pressed = e.publish();
  await settle();
  assert.equal((publishes as unknown[]).length, 1, 'the publish is out');
  e.close();
  await settle();
  const answer = async () => {
    const list = publishes;
    publishes = 'ok';
    await release(list as typeof reads);
    return pressed;
  };
  return { tab, e, answer };
}

test('refused after the page was left: the reason waits for this account and is given to the next editor', async () => {
  const { tab, answer } = await leftWhilePublishing('a', 'mine');
  onPublish = 'down';
  assert.equal(tab.unsent(), null);
  assert.equal(await answer(), false);
  const { name, why, owner } = tab.unsent()!;
  assert.deepEqual([name, why, owner, idsOf(live)], ['ann', 'not published: down for a moment', 'id-ann', 'a']);
  assert.deepEqual([tab.desks.isUnsentOf(tab.unsent(), 'id-ann'), tab.desks.isUnsentOf(tab.unsent(), 'id-bob'), tab.desks.isUnsentOf(tab.unsent(), null)], [true, false, false]);
  const next = await tab.open();
  assert.equal(next.desk.unsent(), 'not published: down for a moment');
  next.desk.forgetUnsent();
  assert.deepEqual([tab.unsent(), next.desk.unsent()], [null, '']);
  next.close();
});

test('the reason of a save that failed after the page was left is said too', async () => {
  const tab = await visit();
  const e = await tab.open();
  e.set('a', 'mine');
  await settle(5);
  saves = [];
  e.set('a', 'mine', 'more');
  const pressed = e.publish();
  await settle();
  e.close();
  await settle();
  const list = saves;
  saves = 'down';
  elsewhere('a', 'theirs');
  await release(list);
  assert.equal(await pressed, false);
  assert.deepEqual([tab.unsent()?.why, idsOf(live)], ['not published: the draft changed since', 'a']);
});

test('the next publish takes the reason away', async () => {
  const { tab, answer } = await leftWhilePublishing('a', 'mine');
  onPublish = 'down';
  await answer();
  onPublish = 'ok';
  const next = await tab.open();
  assert.notEqual(tab.unsent(), null);
  assert.equal(await next.publish(), true);
  assert.deepEqual([tab.unsent(), idsOf(live)], [null, 'a,mine']);
  next.close();
});

test('another account on the same browser never gets the reason, and its publish does not take it away', async () => {
  const { tab, answer } = await leftWhilePublishing('a', 'mine');
  onPublish = 'down';
  await answer();
  onPublish = 'ok';
  who = { id: 'id-other', name: 'ann' };
  await tab.auth.askWhoAfresh();
  const other = new tab.desks.AboutDesk('ann', { ...pageOf(doc('a', 'x')), changed: true, version: 'v-1', owner: 'id-other' } as AboutPage);
  assert.equal(other.unsent(), '');
  other.forgetUnsent();
  assert.equal(tab.unsent()?.owner, 'id-ann');
});

test('went through after the page was left: the held page is new and whoever shows it hears', async () => {
  const { tab, answer } = await leftWhilePublishing('a', 'mine');
  tab.held.holdLive('ann', pageOf(doc('a')));
  const heard: (string | null)[] = [];
  const unhear = tab.held.onLive('ann', (page) => heard.push(idsOf(page)));
  assert.equal(await answer(), true);
  unhear();
  assert.deepEqual([heard, idsOf(tab.held.heldPage('ann')), tab.unsent(), tab.desks.heldWaits('ann')], [['a,mine'], 'a,mine', null, false]);
  tab.held.holdLive('ann', pageOf(doc('a')));
  assert.equal(heard.length, 1);
});

test('the answer is lost but it went through: that is found out after the page was left', async () => {
  const { tab, answer } = await leftWhilePublishing('a', 'mine');
  onPublish = 'answer lost';
  assert.equal(await answer(), true);
  assert.deepEqual([idsOf(tab.held.heldPage('ann')), tab.unsent()], ['a,mine', null]);
});

test('nobody could say at first: the reason goes once the publish turns out to be live', async (t) => {
  t.mock.method(Math, 'random', () => 0);
  const { tab, answer } = await leftWhilePublishing('a', 'mine');
  onPublish = 'answer lost';
  reads = 'down';
  assert.equal(await answer(), false);
  assert.equal(tab.unsent()?.why, 'not published: could not reach the server');
  reads = 'ok';
  for (let i = 0; i < 80 && tab.unsent(); i++) await settle(100);
  assert.deepEqual([tab.unsent(), idsOf(tab.held.heldPage('ann'))], [null, 'a,mine']);
});

const lostInTheEditor = async () => {
  const tab = await visit();
  const e = await tab.open();
  e.set('a', 'mine');
  await settle(5);
  tab.held.holdLive('ann', pageOf(doc('a')));
  publishes = [];
  const list = publishes;
  e.desk.finish(true);
  assert.equal(await e.desk.flush(true), true);
  const refused = assert.rejects(e.desk.goLive((screen, turn) => tab.publish(screen, turn)));
  await settle();
  reads = 'down';
  shut.push(() => e.desk.finish());
  return { tab, e, answer: () => release(list).then(() => refused) };
};
const looksFor = async (over: () => boolean) => {
  for (let i = 0; i < 80 && !over(); i++) await settle(100);
};

test('the editor closes on a lost publish: it is still looked for, and the live page takes the reason away', async (t) => {
  t.mock.method(Math, 'random', () => 0);
  const { tab, e, answer } = await lostInTheEditor();
  onPublish = 'answer lost';
  await answer();
  e.close();
  e.desk.stop('not published: could not reach the server');
  await settle();
  assert.deepEqual([tab.unsent()?.owner, idsOf(tab.held.heldPage('ann'))], ['id-ann', 'a']);
  calls = [];
  reads = 'ok';
  await looksFor(() => tab.unsent() === null);
  assert.deepEqual([tab.unsent(), idsOf(tab.held.heldPage('ann')), calls.filter((call) => call.startsWith('publish'))], [null, 'a,mine', []]);
});

test('the reason was said in the editor before it closed: the page that went live is still shown', async (t) => {
  t.mock.method(Math, 'random', () => 0);
  const { tab, e, answer } = await lostInTheEditor();
  onPublish = 'answer lost';
  await answer();
  e.desk.stop('not published: could not reach the server');
  await settle();
  e.close();
  await settle();
  assert.deepEqual([e.said, tab.unsent(), idsOf(tab.held.heldPage('ann'))], [['not published: could not reach the server'], null, 'a']);
  reads = 'ok';
  await looksFor(() => idsOf(tab.held.heldPage('ann')) === 'a,mine');
  assert.equal(idsOf(tab.held.heldPage('ann')), 'a,mine');
});

for (const now of ['the draft as it was', 'a newer draft'] as const)
  test(`a lost publish that never went live is not shown as the page, the server has ${now}`, async (t) => {
    t.mock.method(Math, 'random', () => 0);
    const { tab, e, answer } = await lostInTheEditor();
    onPublish = 'down';
    await answer();
    e.close();
    e.desk.stop('not published: down for a moment');
    if (now === 'a newer draft') elsewhere('a', 'mine');
    await settle();
    let asked = 0;
    const real = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) => {
      if (url.endsWith('/draft')) asked += 1;
      return real(url, init);
    });
    calls = [];
    reads = 'ok';
    await looksFor(() => asked > 0);
    await settle(300);
    assert.equal(asked, 1);
    assert.deepEqual([idsOf(draft), idsOf(live), idsOf(tab.held.heldPage('ann')), tab.unsent()?.owner, calls], ['a,mine', 'a', 'a', 'id-ann', []]);
  });

const RETURNS = {
  'a focus alone': () => void window.dispatchEvent(new Event('focus')),
  'a shown tab and its focus': () => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  }
};
const leftOnALostPublish = async (t: TestContext, how: typeof onPublish) => {
  const { tab, e, answer } = await lostInTheEditor();
  onPublish = how;
  await answer();
  e.close();
  e.desk.stop('not published: could not reach the server');
  await settle();
  let asked = 0;
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) => {
    if (url.endsWith('/draft')) asked += 1;
    return real(url, init);
  });
  const reads = async (seconds: number) => {
    const before = asked;
    for (let i = 0; i < seconds; i++) {
      mock.timers.tick(1_000);
      await settle();
    }
    return asked - before;
  };
  return { tab, reads };
};

for (const [what, comeBack] of Object.entries(RETURNS))
  for (const gap of [3, 60])
    test(`a publish that never arrived, page left, tries over: ${what} after ${gap} s asks once`, async (t) => {
      const { tab, reads: readsIn } = await leftOnALostPublish(t, 'cut');
      reads = 'ok';
      for (let quiet = 0; quiet < 60; ) quiet = (await readsIn(1)) ? 0 : quiet + 1;
      const each: number[] = [];
      for (let i = 0; i < 3; i++) {
        comeBack();
        each.push(await readsIn(gap));
      }
      each.push(await readsIn(300));
      assert.deepEqual(each, [1, 1, 1, 0]);
      assert.deepEqual([tab.unsent()?.owner, idsOf(live), idsOf(tab.held.heldPage('ann'))], ['id-ann', 'a', 'a']);
    });

test('a publish that went through is still told by the one ask of a return after the tries are over', async (t) => {
  const { tab, reads: readsIn } = await leftOnALostPublish(t, 'answer lost');
  assert.equal(await readsIn(600), 9);
  assert.deepEqual([tab.unsent()?.owner, idsOf(tab.held.heldPage('ann'))], ['id-ann', 'a']);
  RETURNS['a shown tab and its focus']();
  assert.equal(await readsIn(60), 1);
  assert.notEqual(tab.unsent(), null);
  reads = 'ok';
  RETURNS['a shown tab and its focus']();
  assert.equal(await readsIn(60), 1);
  assert.deepEqual([tab.unsent(), idsOf(tab.held.heldPage('ann'))], [null, 'a,mine']);
  RETURNS['a shown tab and its focus']();
  assert.equal(await readsIn(60), 0);
});

for (const next of [{ id: 'id-bob', name: 'bob' }, { id: null, name: null }, { id: 'id-ann', name: 'ann' }])
  for (const running of [false, true])
    for (const refresh of ['works', 'fails'] as const)
      test(`tries over, then ${next.name ?? 'nobody'} logs in${running ? ' during an ask' : ''}, the refresh ${refresh}: no ask and no news of the old publish`, async (t) => {
        const { tab, reads: readsIn } = await leftOnALostPublish(t, 'answer lost');
        await readsIn(600);
        const held: (() => void)[] = [];
        if (running) {
          reads = held;
          RETURNS['a focus alone']();
          assert.equal(await readsIn(1), 1);
        }
        const heard: (string | null)[] = [];
        const unhear = tab.held.onLive('ann', (page) => heard.push(idsOf(page)));
        who = { id: null, name: null };
        tab.auth.forgetMe();
        await tab.auth.loadMe();
        who = next;
        if (refresh === 'fails') {
          whoDown = true;
          reads = 'down';
          void tab.auth.loadMe();
          RETURNS['a shown tab and its focus']();
          assert.equal(await readsIn(5), 0);
          whoDown = false;
          await readsIn(60);
        } else {
          reads = 'ok';
          await tab.auth.loadMe();
        }
        await release(held);
        for (const comeBack of Object.values(RETURNS)) {
          comeBack();
          assert.equal(await readsIn(60), 0);
        }
        unhear();
        assert.deepEqual(heard, []);
      });

test('while it is out nothing is claimed, and the editor opens on the same publish', async () => {
  const { tab, e, answer } = await leftWhilePublishing('a', 'mine');
  assert.equal(tab.desks.heldWaits('ann'), false);
  let waits: boolean | null = null;
  const asked = tab.desks.draftWaits('ann').then((so) => (waits = so));
  await settle(20);
  assert.deepEqual([waits, tab.unsent()], [null, null]);
  assert.equal(tab.desks.heldDesk('ann'), e.desk);
  const back = tab.show(e.desk);
  assert.equal(e.desk.finishing, true);
  assert.equal(tab.desks.heldDesk('ann') === e.desk, false);
  assert.equal(await answer(), true);
  await asked;
  assert.deepEqual([back.said, waits, e.desk.finishing, idsOf(live)], [['closed on a,mine'], false, false, 'a,mine']);
  back.close();
  await settle();
  assert.notEqual(tab.desks.heldDesk('ann'), e.desk);
});

test('refused in the editor that was opened on it: the reason is said there and nowhere else', async () => {
  const { tab, e, answer } = await leftWhilePublishing('a', 'mine');
  onPublish = 'down';
  const back = tab.show(tab.desks.heldDesk('ann')!);
  assert.equal(await answer(), false);
  assert.deepEqual([back.said, tab.unsent(), e.desk.finishing], [['not published: down for a moment'], null, false]);
  back.close();
});

test('an older publish that ends after a newer one says and shows nothing', async () => {
  for (const ends of ['refused', 'live'] as const) {
    live = doc('a');
    draft = doc('a', 'old');
    disk.clear();
    onPublish = 'ok';
    const { tab, e, answer } = await leftWhilePublishing('a', 'mine');
    const newer = new tab.desks.AboutDesk('ann', { ...pageOf(doc('a', 'mine')), changed: true, version, owner: 'id-ann' } as AboutPage);
    const shown = tab.show(newer);
    newer.finish(true);
    newer.close(pageOf(doc('a', 'new')), false);
    tab.held.holdLive('ann', pageOf(doc('a', 'new')));
    if (ends === 'refused') onPublish = 'down';
    assert.equal(await answer(), ends === 'live');
    assert.deepEqual([tab.unsent(), idsOf(tab.held.heldPage('ann')), e.desk.finishing], [null, 'a,new', false]);
    shown.close();
    await settle();
  }
});

const ENDS = { 'answer lost': 'its answer is lost', down: 'it is refused', second: 'it comes after the other save', ok: 'it goes through late' } as const;
type End = keyof typeof ENDS;
const EVERY_END = Object.keys(ENDS) as End[];
const backOnThePublish = async (how: End, read: typeof reads = 'ok', other: (...ids: string[]) => void = elsewhere) => {
  const { tab, e, answer } = await leftWhilePublishing('a', 'mine');
  onPublish = how === 'second' ? 'ok' : how;
  answers = [];
  const isTaken = how === 'ok' || how === 'answer lost';
  let ended = isTaken ? answer() : null;
  await settle();
  if (isTaken) assert.equal(idsOf(live), 'a,mine');
  other('a', 'theirs');
  reads = read;
  const desk = tab.desks.heldDesk('ann');
  assert.equal(desk, e.desk, 'the editor opens at once on the same publish');
  const back = tab.show(desk!);
  shut.push(back.close);
  assert.deepEqual([back.shows(), back.said], ['a,mine', []]);
  const checked = desk!.check().catch(() => undefined);
  await settle();
  assert.deepEqual([back.shows(), back.said], ['a,mine', []]);
  const end = async () => {
    ended ??= answer();
    await settle();
    const list = answers;
    answers = 'ok';
    await release(list as typeof reads);
    if (how === 'answer lost' && Array.isArray(reads)) await release(reads);
    const went = await ended;
    onPublish = 'ok';
    await settle(5);
    return went;
  };
  return { tab, back, checked, end };
};

for (const [saved, other] of [['saved', elsewhere], ['published', publishedElsewhere]] as const)
  for (const how of EVERY_END)
    for (const read of ['at once', 'late'] as const)
      test(`back on a publish that is out, ${ENDS[how]}, another device ${saved} meanwhile, the read answers ${read}: publish again never goes over it unseen`, async () => {
        const { tab, back, checked, end } = await backOnThePublish(how, read === 'late' ? [] : 'ok', other);
        const own = how === 'ok' || how === 'answer lost' ? 'a,mine' : 'a';
        const page = saved === 'published' ? 'a,theirs' : own;
        const held = reads;
        const isHeld = read === 'late' && how !== 'answer lost';
        assert.equal(await end(), how === 'ok');
        if (how === 'ok') {
          if (isHeld) await release(held);
          await checked;
          assert.deepEqual([back.said, idsOf(live), idsOf(draft ?? live)], [['closed on a,mine'], page, 'a,theirs']);
          back.close();
          await settle();
          reads = 'ok';
          assert.equal((await tab.open()).shows(), 'a,theirs');
          return;
        }
        if (isHeld) {
          assert.equal(back.shows(), 'a,mine');
          const pressed = back.publish();
          await settle();
          assert.equal(idsOf(live), page);
          reads = 'ok';
          await release(held);
          assert.equal(await pressed, false);
        }
        await checked;
        assert.deepEqual([back.shows(), back.desk.tells, idsOf(live), idsOf(draft ?? live)], ['a,theirs', true, page, 'a,theirs']);
        assert.ok(back.said.includes('newer, yours kept'));
        undoTo(back);
        await settle(5);
        assert.deepEqual([back.shows(), idsOf(draft), idsOf(live)], ['a,mine', 'a,mine', page]);
        assert.equal(await back.publish(), true);
        assert.equal(idsOf(live), 'a,mine');
      });

for (const how of EVERY_END)
  for (const read of ['at once', 'late', 'down'] as const)
    test(`back on a publish that is out, ${ENDS[how]}, another device saved meanwhile, the read ${read === 'down' ? 'fails' : `answers ${read}`}: a typed word never goes over it unseen and is not lost`, async () => {
      const { tab, back, checked, end } = await backOnThePublish(how, read === 'late' ? [] : read === 'down' ? 'down' : 'ok');
      const page = how === 'ok' || how === 'answer lost' ? 'a,mine' : 'a';
      back.set('a', 'mine', 'more');
      await settle(5);
      const held = reads;
      const isHeld = read === 'late' && how !== 'answer lost';
      assert.equal(await end(), how === 'ok');
      if (how === 'ok') back.close();
      await settle(800);
      assert.deepEqual([idsOf(draft), idsOf(live)], ['a,theirs', page]);
      if (how !== 'ok') assert.equal(back.shows(), isHeld || read === 'down' ? 'a,mine,more' : 'a,theirs');
      reads = 'ok';
      if (isHeld) await release(held);
      if (read === 'down' && how !== 'ok') assert.equal(await back.publish(), false);
      await checked;
      await settle(5);
      const shown = how === 'ok' ? tab.show(await tab.desks.openDesk('ann')) : back;
      assert.deepEqual([shown.shows(), shown.desk.tells, idsOf(draft), idsOf(live)], ['a,theirs', true, 'a,theirs', page]);
      undoTo(shown);
      await settle(5);
      assert.deepEqual([shown.shows(), idsOf(draft)], ['a,mine,more', 'a,mine,more']);
      shown.close();
    });

for (const how of EVERY_END)
  for (const typed of [false, true])
    test(`back on a publish that is out, ${ENDS[how]}, nothing happened elsewhere${typed ? ', words typed' : ''}: all goes on as ever`, async () => {
      const { tab, back, checked, end } = await backOnThePublish(how, 'ok', () => undefined);
      if (typed) back.set('a', 'mine', 'more');
      const went = await end();
      assert.equal(went, how !== 'down');
      if (went) back.close();
      await checked;
      await settle(800);
      const words = typed ? 'a,mine,more' : 'a,mine';
      assert.deepEqual([idsOf(draft ?? live), idsOf(live), back.shows(), back.desk.tells, back.said.filter((one) => one.startsWith('newer'))], [words, went ? 'a,mine' : 'a', words, false, []]);
      if (went) return assert.deepEqual([(await tab.open()).shows(), copies()], [words, []]);
      assert.equal(await back.publish(), true);
      assert.equal(idsOf(live), words);
    });

for (const next of ['this page', 'another visit'])
  test(`back on a publish that is out, refused, the words gave way and the page is left: ${next} still has them one undo away and says nothing twice`, async () => {
    const { tab, back, end } = await backOnThePublish('down');
    assert.equal(await end(), false);
    assert.deepEqual([back.shows(), back.desk.tells], ['a,theirs', true]);
    back.close();
    await settle();
    const again = await (next === 'this page' ? tab : await visit()).open();
    assert.deepEqual([again.shows(), again.desk.tells, again.desk.past.length], ['a,theirs', false, 1]);
    undoTo(again);
    await settle(5);
    assert.deepEqual([again.shows(), idsOf(draft)], ['a,mine', 'a,mine']);
    again.close();
  });

test('back on a publish that is out twice, words typed in between: another device keeps its draft and the words are told', async () => {
  const { tab, back, end } = await backOnThePublish('down');
  back.set('a', 'mine', 'more');
  back.close();
  await settle(5);
  assert.equal(tab.desks.heldDesk('ann'), back.desk);
  const again = tab.show(back.desk);
  assert.equal(await end(), false);
  await settle(800);
  assert.deepEqual([again.shows(), again.desk.tells, idsOf(draft), idsOf(live)], ['a,theirs', true, 'a,theirs', 'a']);
  undoTo(again);
  await settle(5);
  assert.equal(idsOf(draft), 'a,mine,more');
  again.close();
});

test('back on a publish that is out, words typed and the tab is closed: the next visit tells them', async () => {
  const { back } = await backOnThePublish('down');
  back.set('a', 'mine', 'more');
  await settle(5);
  const again = await (await visit()).open();
  assert.deepEqual([again.shows(), again.desk.tells, idsOf(draft)], ['a,theirs', true, 'a,theirs']);
  undoTo(again);
  await settle(5);
  assert.equal(idsOf(draft), 'a,mine,more');
  again.close();
});

for (const what of ['words', 'a discard'] as const)
  for (const when of ['before', 'after'] as const)
    test(`back on a publish whose save of ${what} is still out, another device saved ${when} the press: its draft stays and is shown`, async () => {
      const tab = await visit();
      const e = await tab.open();
      e.set('a', 'mine');
      await settle(5);
      const read = await e.desk.readLive(true);
      saves = [];
      if (what === 'words') e.set('a', 'mine', 'more');
      else e.desk.edit(doc('a').blocks, 16, true, read);
      await settle(20);
      if (when === 'before') elsewhere('a', 'theirs');
      await settle(20);
      const pressed = e.publish();
      await settle();
      e.close();
      await settle(20);
      if (when === 'after') elsewhere('a', 'theirs');
      const desk = tab.desks.heldDesk('ann');
      assert.equal(desk, e.desk);
      const back = tab.show(desk!);
      shut.push(back.close);
      await desk!.check();
      const list = saves;
      saves = 'ok';
      await release(list);
      assert.equal(await pressed, false);
      await settle(5);
      assert.deepEqual([idsOf(draft), back.shows(), idsOf(live), back.desk.unsaved], ['a,theirs', 'a,theirs', 'a', false]);
    });

const neverClosed = async (...words: string[]) => {
  const tab = await visit();
  const e = await tab.open();
  shut.push(e.close);
  if (words.length > 0) {
    e.set(...words);
    await settle(5);
    assert.equal(idsOf(draft), words.join());
  }
  assert.equal(e.desk.unread, false);
  await settle(5);
  return { tab, e };
};
const typedOn = async (e: Awaited<ReturnType<typeof neverClosed>>['e'], ...words: string[]) => {
  e.set(...words);
  await settle(5);
};

for (const [how, other] of [['saved', elsewhere], ['published', publishedElsewhere]] as const)
  for (const next of ['a typed word', 'a publish', 'a second publish'] as const)
    for (const read of ['answers', 'fails and then recovers'] as const)
      test(`an editor that never closed, another device ${how}, the read ${read}: ${next} shows its draft with the notice, and undo has the words`, async () => {
        const { e } = await neverClosed('a', 'mine');
        if (next === 'a second publish') {
          publishes = [];
          const held = publishes;
          const pressed = e.publish();
          await settle(5);
          assert.equal(held.length, 1);
          other('a', 'theirs');
          publishes = 'ok';
          await release(held);
          assert.equal(await pressed, false);
          assert.deepEqual([e.said.at(-1), e.shows()], ['not published: the draft changed since', 'a,mine']);
        } else other('a', 'theirs');
        const page = how === 'saved' ? 'a' : 'a,theirs';
        await settle(5);
        if (read !== 'answers') reads = 'down';
        const own = next === 'a typed word' ? 'a,mine,more' : 'a,mine';
        if (next === 'a typed word') await typedOn(e, 'a', 'mine', 'more');
        else assert.equal(await e.publish(), false);
        if (read !== 'answers') {
          assert.deepEqual([e.shows(), e.desk.unsaved, e.desk.tells, idsOf(draft ?? live), idsOf(live)], [own, true, false, 'a,theirs', page]);
          assert.ok([...disk.values()].some((text) => text.includes('mine')), 'the words are on the device');
          reads = 'ok';
          assert.equal(await e.publish(), false);
        }
        await settle(5);
        assert.deepEqual([e.shows(), e.desk.tells, e.desk.unsaved, e.desk.sending, idsOf(draft ?? live), idsOf(live)], ['a,theirs', true, false, false, 'a,theirs', page]);
        assert.equal(e.said.filter((one) => one === 'newer, yours kept').length, 1);
        undoTo(e);
        await settle(5);
        assert.deepEqual([e.shows(), idsOf(draft), idsOf(live)], [own, own, page]);
        assert.equal(await e.publish(), true);
        assert.equal(idsOf(live), own);
      });

test('an editor that never closed, the read fails: it is asked again by itself and the newer draft comes', async (t) => {
  t.mock.method(Math, 'random', () => 0);
  const { e } = await neverClosed();
  elsewhere('a', 'theirs');
  await settle(5);
  reads = 'down';
  await typedOn(e, 'a', 'mine');
  assert.deepEqual([e.shows(), e.desk.unsaved], ['a,mine', true]);
  reads = 'ok';
  await looksFor(() => e.desk.tells);
  assert.deepEqual([e.shows(), e.desk.tells, idsOf(draft)], ['a,theirs', true, 'a,theirs']);
});

for (const next of ['a typed word', 'a publish'] as const)
  test(`an editor that never closed, the draft is unchanged: ${next} goes on as ever`, async () => {
    const { e } = await neverClosed('a', 'mine');
    calls = [];
    if (next === 'a typed word') await typedOn(e, 'a', 'mine', 'more');
    else assert.equal(await e.publish(), true);
    assert.deepEqual(calls, next === 'a typed word' ? ['save a,mine,more'] : ['save a,mine', 'publish a,mine']);
    assert.deepEqual([idsOf(draft ?? live), e.desk.tells, e.said.filter((one) => one.startsWith('newer'))], [next === 'a typed word' ? 'a,mine,more' : 'a,mine', false, []]);
  });

test('an editor that never closed, another device has the words this one had: they are known, and typing goes on', async () => {
  const { e } = await neverClosed('a', 'mine');
  elsewhere('a', 'mine');
  await settle(5);
  await typedOn(e, 'a', 'mine', 'more');
  assert.deepEqual([idsOf(draft), e.shows(), e.desk.tells, e.said], ['a,mine,more', 'a,mine,more', false, []]);
});

test('an editor that never closed and typed nothing: a publish shows the newer draft and names no undo', async () => {
  const { e } = await neverClosed();
  elsewhere('a', 'theirs');
  await settle(5);
  assert.equal(await e.publish(), false);
  assert.deepEqual([e.shows(), e.desk.tells, e.desk.past.length, idsOf(draft), idsOf(live)], ['a,theirs', false, 0, 'a,theirs', 'a']);
  assert.ok(e.said.includes('newer'));
  assert.equal(await e.publish(), true);
  assert.equal(idsOf(live), 'a,theirs');
});

test('an editor that never closed gives way again to a draft that is newer still', async () => {
  const { e } = await neverClosed('a', 'mine');
  for (const theirs of ['first', 'second']) {
    elsewhere('a', theirs);
    await settle(5);
    await typedOn(e, 'a', 'mine', theirs, 'more');
    assert.deepEqual([e.shows(), idsOf(draft), e.desk.tells], [`a,${theirs}`, `a,${theirs}`, true]);
    e.desk.told();
    undoTo(e);
    await settle(5);
    assert.equal(idsOf(draft), `a,mine,${theirs},more`);
  }
});

test('an editor that never closed, more is typed while the newer draft is read: it waits, and undo has every word', async () => {
  const { e } = await neverClosed('a', 'mine');
  elsewhere('a', 'theirs');
  await settle(5);
  reads = [];
  const held = reads;
  await typedOn(e, 'a', 'mine', 'mo');
  e.desk.remember(true);
  e.desk.edit(doc('a', 'mine', 'more').blocks, 16, false);
  reads = 'ok';
  await release(held);
  assert.deepEqual([e.shows(), idsOf(draft)], ['a,mine,more', 'a,theirs']);
  await settle(800);
  assert.deepEqual([e.shows(), idsOf(draft), e.desk.tells], ['a,theirs', 'a,theirs', true]);
  undoTo(e);
  await settle(5);
  assert.equal(idsOf(draft), 'a,mine,more');
});

test('an editor that never closed, discard: a newer draft is shown and not thrown away', async () => {
  const { e } = await neverClosed('a', 'mine');
  elsewhere('a', 'theirs');
  assert.equal(e.desk.givesWayTo(await e.desk.readLive(true)), true);
  assert.deepEqual([e.shows(), idsOf(draft), e.desk.tells], ['a,theirs', 'a,theirs', true]);
  assert.equal(e.desk.givesWayTo(await e.desk.readLive(true)), false);
  undoTo(e);
  await settle(5);
  assert.equal(idsOf(draft), 'a,mine');
});

for (const read of ['answers', 'fails'] as const)
  test(`the editor is left right after a typed word, the read ${read}: the newer draft stays and the next visit tells the words`, async () => {
    const { e } = await neverClosed('a', 'mine');
    elsewhere('a', 'theirs');
    await settle(5);
    if (read === 'fails') reads = 'down';
    e.desk.remember(true);
    e.desk.edit(doc('a', 'mine', 'more').blocks, 16, false);
    e.close();
    await settle(20);
    assert.equal(idsOf(draft), 'a,theirs');
    reads = 'ok';
    const again = await (await visit()).open();
    assert.deepEqual([again.shows(), again.desk.tells], ['a,theirs', true]);
    undoTo(again);
    await settle(5);
    assert.equal(idsOf(draft), 'a,mine,more');
    again.close();
  });

for (const when of ['before the read answers', 'after the read failed'] as const)
  test(`an editor that never closed, another account logs in ${when}: it never sees or sends the words`, async () => {
    const { tab, e } = await neverClosed('a', 'mine');
    elsewhere('a', 'theirs');
    await settle(5);
    const held: (() => void)[] = [];
    reads = when === 'before the read answers' ? held : 'down';
    await typedOn(e, 'a', 'mine', 'private');
    who = { id: 'id-bob', name: 'ann' };
    await tab.auth.reloadMe();
    assert.equal(tab.auth.idOfThisLogin(), 'id-bob');
    draft = doc('b');
    mark('of-bob-1');
    calls = [];
    reads = 'ok';
    await release(held);
    e.close();
    await settle(20);
    assert.deepEqual([idsOf(draft), calls.filter((call) => call.startsWith('save') || call.startsWith('publish')), e.desk.tells], ['b', [], false]);
    const other = await (await visit()).open();
    assert.deepEqual([other.shows(), other.desk.tells, other.desk.past.length], ['b', false, 0]);
    assert.equal([...disk.values()].some((text) => text.includes('private') || text.includes('mine')), false);
    other.close();
  });

const writingOver = async () => {
  const { e } = await neverClosed('a', 'mine');
  e.inBlock(true);
  elsewhere('a', 'theirs');
  await settle(5);
  await typedOn(e, 'a', 'mine', 'more');
  assert.deepEqual([e.shows(), idsOf(draft), e.desk.tells, e.desk.holdsBack(), e.desk.waits(), e.said], ['a,mine,more', 'a,theirs', false, true, true, []]);
  return e;
};
const givenBack = async (e: Awaited<ReturnType<typeof writingOver>>, own: string, theirs: string) => {
  await settle(5);
  assert.deepEqual([e.shows(), idsOf(draft), e.desk.tells, e.desk.holdsBack(), e.said.filter((one) => one.startsWith('newer'))], [theirs, theirs, true, false, ['newer, yours kept']]);
  undoTo(e);
  await settle(5);
  assert.deepEqual([e.shows(), idsOf(draft)], [own, own]);
};

test('a newer draft waits for the end of the block somebody types in, and undo has every word', async () => {
  const e = await writingOver();
  await typedOn(e, 'a', 'mine', 'more', 'still');
  assert.deepEqual([e.shows(), idsOf(draft)], ['a,mine,more,still', 'a,theirs']);
  e.inBlock(false);
  await givenBack(e, 'a,mine,more,still', 'a,theirs');
});

test('the block ends within the wait before a save: the newer draft comes after it', async () => {
  const e = await writingOver();
  e.desk.remember(true);
  e.desk.edit(doc('a', 'mine', 'last').blocks, 16, false);
  e.inBlock(false);
  await settle(5);
  assert.equal(e.shows(), 'a,mine,last');
  await settle(800);
  await givenBack(e, 'a,mine,last', 'a,theirs');
});

test('the draft shown after the block is the newest one there is', async () => {
  const e = await writingOver();
  elsewhere('a', 'newest');
  await settle(5);
  e.inBlock(false);
  await givenBack(e, 'a,mine,more', 'a,newest');
});

test('the read after the block fails: the newer draft known by then comes', async () => {
  const e = await writingOver();
  reads = 'down';
  e.inBlock(false);
  await settle(5);
  assert.deepEqual([e.shows(), e.desk.tells], ['a,theirs', true]);
  reads = 'ok';
  await givenBack(e, 'a,mine,more', 'a,theirs');
});

test('the other device goes back to the words of this one: the block is saved over them', async () => {
  const e = await writingOver();
  elsewhere('a', 'mine');
  await settle(5);
  e.inBlock(false);
  await settle(5);
  assert.deepEqual([e.shows(), idsOf(draft), e.desk.tells, e.desk.holdsBack()], ['a,mine,more', 'a,mine,more', false, false]);
});

test('a publish that was out while somebody types leaves the words in the block and publishes nothing', async () => {
  const e = await writingOver();
  assert.equal(await e.publish(), false);
  assert.deepEqual([e.shows(), idsOf(draft), idsOf(live)], ['a,mine,more', 'a,theirs', 'a']);
  e.inBlock(false);
  await givenBack(e, 'a,mine,more', 'a,theirs');
  assert.equal(idsOf(live), 'a');
});

test('a reload with the block still open tells the words and has them one undo away', async () => {
  const e = await writingOver();
  e.close();
  const again = await (await visit()).open();
  assert.deepEqual([again.shows(), again.desk.tells], ['a,theirs', true]);
  undoTo(again);
  await settle(5);
  assert.equal(idsOf(draft), 'a,mine,more');
});

test('an open block nobody typed in takes the newer draft at once', async () => {
  const tab = await opened();
  elsewhere('a', 'theirs');
  const e = tab.press();
  e.inBlock(true);
  await e.desk.check();
  assert.deepEqual([e.shows(), e.said], ['a,theirs', ['newer']]);
});

const publishIsOut = async (...words: string[]) => {
  const tab = await visit();
  const e = await tab.open();
  shut.push(e.close);
  e.set(...words);
  await settle(5);
  publishes = [];
  const held = publishes;
  const pressed = e.publish();
  await settle();
  assert.equal(held.length, 1, 'the publish is out');
  const answer = async () => {
    publishes = 'ok';
    await release(held);
    return pressed;
  };
  return { tab, e, answer };
};
const closedOn = (said: string[]) => said.filter((one) => one.startsWith('closed'));

for (const wait of ['the save waits', 'the save was due'] as const)
  test(`typed while a publish is out, ${wait}: the editor stays, the words are a draft, and only the next press publishes them`, async () => {
    const { tab, e, answer } = await publishIsOut('a', 'mine');
    e.desk.remember(true);
    e.desk.edit(doc('a', 'mine', 'more').blocks, 16, wait === 'the save was due');
    await settle(5);
    assert.equal(await answer(), true);
    assert.deepEqual([closedOn(e.said), e.said.at(-1), e.shows(), e.desk.finishing, idsOf(tab.held.heldPage('ann'))], [[], 'landed', 'a,mine,more', false, 'a,mine']);
    await settle(20);
    assert.deepEqual([idsOf(live), idsOf(draft), e.desk.changed, e.desk.sending, e.desk.unsaved], ['a,mine', 'a,mine,more', true, false, false]);
    assert.deepEqual(calls.filter((call) => call.startsWith('publish')), ['publish a,mine']);
    undoTo(e);
    await settle(5);
    assert.deepEqual([e.shows(), idsOf(draft)], ['a,mine', 'a,mine']);
    e.set('a', 'mine', 'more');
    assert.equal(await e.publish(), true);
    assert.deepEqual([closedOn(e.said), idsOf(live), idsOf(draft)], [['closed on a,mine,more'], 'a,mine,more', null]);
  });

test('a block is open when a publish lands and nothing was typed: the editor stays with nothing to publish', async () => {
  const { e, answer } = await publishIsOut('a', 'mine');
  e.inBlock(true);
  assert.equal(await answer(), true);
  assert.deepEqual([closedOn(e.said), e.said.at(-1), e.desk.changed, e.desk.finishing, e.desk.waits(), idsOf(live), idsOf(draft)], [[], 'landed', false, false, false, 'a,mine', null]);
  await typedOn(e, 'a', 'mine', 'more');
  assert.deepEqual([idsOf(live), idsOf(draft), e.desk.changed], ['a,mine', 'a,mine,more', true]);
});

test('nothing is open and nothing was typed: the editor closes on the publish', async () => {
  const { e, answer } = await publishIsOut('a', 'mine');
  assert.equal(await answer(), true);
  assert.deepEqual([closedOn(e.said), idsOf(draft)], [['closed on a,mine'], null]);
});

test('a picture picked while a publish is out: the editor stays and the picture goes into the draft', async () => {
  const { e, answer } = await publishIsOut('a', 'mine');
  let arrives: (part: { file: number; video: boolean }) => void = () => undefined;
  const carried = e.desk.carry('mine', () => new Promise((done) => (arrives = done)));
  assert.equal(await answer(), true);
  assert.deepEqual(closedOn(e.said), []);
  arrives({ file: 77, video: false });
  await carried;
  assert.deepEqual(closedOn(e.said), []);
});

for (const next of ['a retry', 'a typed word'] as const)
  test(`typed while a publish is out, another device saves as it lands: nothing goes over it, ${next} shows it with the notice, and undo has every word`, async () => {
    const { e, answer } = await publishIsOut('a', 'mine');
    e.desk.remember(true);
    e.desk.edit(doc('a', 'mine', 'more').blocks, 16, false);
    answers = [];
    const late = answers;
    const landed = answer();
    await settle(5);
    assert.equal(late.length, 1);
    elsewhere('a', 'theirs');
    answers = 'ok';
    await release(late);
    assert.equal(await landed, true);
    await settle(20);
    assert.deepEqual([closedOn(e.said), e.shows(), e.desk.unsaved, e.desk.finishing, idsOf(draft), idsOf(live)], [[], 'a,mine,more', true, false, 'a,theirs', 'a,mine']);
    if (next === 'a retry') assert.equal(await e.desk.flush(true), false);
    else await typedOn(e, 'a', 'mine', 'more', 'still');
    await settle(20);
    assert.deepEqual([closedOn(e.said), e.shows(), e.desk.tells, idsOf(draft), idsOf(live)], [[], 'a,theirs', true, 'a,theirs', 'a,mine']);
    undoTo(e);
    await settle(5);
    const own = next === 'a retry' ? 'a,mine,more' : 'a,mine,more,still';
    assert.deepEqual([e.shows(), idsOf(draft), idsOf(live)], [own, own, 'a,mine']);
  });

test('back in the editor while a publish is out, and typed: it stays', async () => {
  const { tab, e, answer } = await leftWhilePublishing('a', 'mine');
  const back = tab.show(tab.desks.heldDesk('ann')!);
  shut.push(back.close);
  back.set('a', 'mine', 'more');
  assert.equal(await answer(), true);
  await settle(20);
  assert.deepEqual([closedOn(back.said), back.shows(), e.desk.finishing, idsOf(live), idsOf(draft)], [[], 'a,mine,more', false, 'a,mine', 'a,mine,more']);
});

test('the words of a reload are published and nothing is touched: the editor closes', async () => {
  mark(`start-page-${++made}`);
  const first = await (await visit()).open();
  saves = 'down';
  first.set('a', 'mine');
  await settle(5);
  first.close();
  await settle(5);
  saves = 'ok';
  const e = await (await visit()).open();
  shut.push(e.close);
  await settle(5);
  assert.deepEqual([e.shows(), idsOf(draft)], ['a,mine', 'a,mine'], 'the kept words are back');
  assert.equal(await e.publish(), true);
  assert.deepEqual([closedOn(e.said), idsOf(live)], [['closed on a,mine'], 'a,mine']);
});

for (const hands of ['a block', 'the block picker'] as const)
  test(`back in the editor with ${hands} open, another device saves before the late answer: its draft is shown with the notice`, async () => {
    const tab = await visit();
    const e = await tab.open();
    e.set('a', 'mine');
    await settle(5);
    answers = [];
    const late = answers;
    const pressed = e.publish();
    await settle(5);
    assert.equal(late.length, 1);
    e.close();
    elsewhere('a', 'theirs');
    const back = tab.show(tab.desks.heldDesk('ann')!);
    shut.push(back.close);
    if (hands === 'a block') back.inBlock(true);
    else back.hands.busy = true;
    await back.desk.check();
    assert.equal(back.shows(), 'a,mine');
    answers = 'ok';
    await release(late);
    assert.equal(await pressed, true);
    await settle(20);
    if (hands === 'a block') {
      assert.deepEqual([closedOn(back.said), back.shows(), back.desk.holdsBack()], [[], 'a,mine', true]);
      back.inBlock(false);
      await settle(20);
    }
    assert.deepEqual([closedOn(back.said), back.shows(), back.desk.tells, idsOf(draft), idsOf(live)], [[], 'a,theirs', true, 'a,theirs', 'a,mine']);
    undoTo(back);
    await settle(5);
    assert.deepEqual([idsOf(draft), idsOf(live)], ['a,mine', 'a,mine']);
  });

test('back in the editor, done is pressed as the block closes and the newer draft is still read: the editor stays and shows it', async () => {
  const tab = await visit();
  const e = await tab.open();
  e.set('a', 'mine');
  await settle(5);
  answers = [];
  const late = answers;
  const pressed = e.publish();
  await settle(5);
  e.close();
  elsewhere('a', 'theirs');
  const back = tab.show(tab.desks.heldDesk('ann')!);
  shut.push(back.close);
  back.inBlock(true);
  await back.desk.check();
  await release(late);
  await pressed;
  await settle(20);
  assert.deepEqual([back.shows(), back.desk.holdsBack(), back.desk.changed], ['a,mine', true, false]);
  reads = [];
  const read = reads;
  back.inBlock(false);
  back.desk.finish(false);
  const saved = back.desk.flush().then((all) => (all ? back.desk.close(null, back.desk.waits()) : back.desk.stop('not saved')));
  await settle(5);
  reads = 'ok';
  await release(read);
  await saved;
  assert.deepEqual([closedOn(back.said), back.shows(), back.desk.tells], [[], 'a,theirs', true]);
});

const doneWaits = async () => {
  draft = null;
  mark(`start-page-${++made}`);
  const tab = await visit();
  const e = await tab.open();
  shut.push(e.close);
  assert.equal(e.desk.changed, false);
  let arrives: (part: { file: number; video: boolean }) => void = () => undefined;
  void e.desk.carry('a', () => new Promise((done) => (arrives = done)));
  const { finish } = await import('../src/infra/about-finish.ts');
  e.desk.finish(false);
  const pressed = finish({
    meant: 'done',
    uploads: () => e.desk.settled(),
    flush: async (asked) => void assert.ok(await e.desk.flush(asked)),
    changed: () => e.desk.changed,
    publish: () => assert.fail('done publishes'),
    live: pageOf(live)
  });
  await settle();
  const lands = async () => {
    e.desk.remember(true);
    arrives({ file: 77, video: false });
    const out = await pressed;
    if (out.close) e.desk.close(out.live, true);
    else e.desk.stop(out.status);
    await settle(20);
  };
  return { e, lands };
};

for (const hand of ['typed', 'a block is open', 'nothing'] as const)
  test(`done waits for a picture, ${hand}: ${hand === 'nothing' ? 'the editor closes' : 'the editor stays'} and nothing is public`, async () => {
    const { e, lands } = await doneWaits();
    if (hand === 'typed') e.set('a', 'more');
    if (hand === 'a block is open') e.inBlock(true);
    await settle(5);
    e.placed = (part) => e.desk.edit(e.desk.latest.current.map((b) => (b.id === 'a' ? { ...b, ...part } : b)), 16, true);
    await lands();
    const words = hand === 'typed' ? 'a,more' : 'a';
    assert.deepEqual([closedOn(e.said), e.desk.finishing, e.desk.changed, e.shows()], [hand === 'nothing' ? ['closed on a'] : [], false, true, words]);
    assert.deepEqual([idsOf(draft), draft?.blocks[0]?.file, idsOf(live), calls.filter((call) => call.startsWith('publish'))], [words, 77, 'a', []]);
  });
