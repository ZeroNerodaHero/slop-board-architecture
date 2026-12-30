import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { beforeEach, mock, test, type TestContext } from 'node:test';

import type { AboutBlock, AboutPage } from '../src/infra/about-blocks.ts';

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const tab = context.parentURL?.match(/\?tab=\w+$/)?.[0];
    return tab && found.url.includes('/frontend/src/') && !found.url.includes('?') ? { ...found, url: found.url + tab } : found;
  }
});
await import('./alias.ts');

const disk = new Map<string, string>();
let full = false;
let blocked = false;
let room = Number.POSITIVE_INFINITY;
let writes = (_key: string, value: string) => value;
const used = () => [...disk].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
const open = () => {
  if (blocked) throw new Error('blocked');
  return disk;
};
const localStorage = {
  get length() {
    return open().size;
  },
  key: (i: number) => [...open().keys()][i] ?? null,
  getItem: (key: string) => open().get(key) ?? null,
  setItem: (key: string, text: string) => {
    if (full) throw new Error('full');
    const value = writes(key, text);
    const was = open().get(key);
    if (used() + value.length - (was === undefined ? -key.length : was.length) > room) throw new Error('full');
    disk.set(key, value);
  },
  removeItem: (key: string) => void open().delete(key)
};

type Doc = { cols: number; blocks: AboutBlock[] };
type Turn = { stamp?: string; over?: string[] };
type Call = { refused?: boolean; method: string; url: string; keepalive: boolean; blocks: string[]; turn: Turn };
const ANN = { id: 'id-ann', name: 'ann' };
const BOB = { id: 'id-bob', name: 'bob' };
let cookie: { id: string | null; name: string | null } = ANN;
let live: Doc;
let draft: Doc | null;
let save: 'ok' | 'fail' | 'lost' | 'cut' | 'hang' = 'ok';
let publish: 'ok' | 'fail' | 'hang' | 'lost' = 'ok';
let stalled: (() => void)[] | null = null;
let calls: Call[] = [];
let held: (() => void)[] | null = null;
let answers: (() => void)[] | null = null;
let reads: (() => void)[] | null = null;
let onPublish: (() => void) | null = null;
let hanging = 0;
const hang = (signal?: AbortSignal | null) =>
  new Promise<Response>((_, no) => {
    hanging += 1;
    signal?.addEventListener('abort', () => {
      hanging -= 1;
      no(signal.reason);
    });
  });

const block = (id: string, md = id, row = 1): AboutBlock =>
  ({ id, kind: 'text', col: 1, row, w: 4, h: 2, phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 1, href: '', title: '', sub: '', md, file: 0, bg: 0 }) as unknown as AboutBlock;
const doc = (...ids: string[]): Doc => ({ cols: 16, blocks: ids.map((id, i) => block(id, id, 1 + i * 2)) });
const idsOf = (d: Doc | null) => d?.blocks.map((b) => b.id) ?? null;
let cleaned = (blocks: AboutBlock[]) => blocks;
const says = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const pageOf = (d: Doc): AboutPage => ({ ...d, avatar: null, socials: { links: [] } }) as unknown as AboutPage;
let stamps = true;
let age: number | (() => number) | null = null;
let clocked = true;
const written = () => ({ age: age === null ? serverNow() - mark.at : typeof age === 'number' ? age : age(), ...(clocked ? { now: serverNow() } : {}) });
const realNow = () => Math.round(performance.timeOrigin + performance.now());
let serverNow = realNow;
let made = 0;
let mark: { draft: Doc | null; live: Doc | null; version: string; at: number } = { draft: null, live: null, version: '', at: 0 };
const setMark = (version: string) => {
  mark = { draft, live, version, at: serverNow() };
};
const version = () => {
  if (mark.draft !== draft || mark.live !== live) setMark(`elsewhere${++made}`);
  return mark.version;
};
const unstamped = () => `~${String(++made).padStart(32, '0')}`;
const refused = (turn: Turn) => (stamps && turn.over && !turn.over.includes(version()) && turn.stamp !== version() ? says({ error: 'the draft changed since', code: 'draft_moved', version: version(), ...written() }, 409) : null);
const draftSays = () => says({ ...pageOf(draft ?? live), changed: draft !== null && JSON.stringify(draft) !== JSON.stringify(live), ...(stamps ? { version: version(), owner: cookie.id, ...(clocked ? written() : {}) } : {}) });

globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const body = typeof init?.body === 'string' && init.body.startsWith('{') ? (JSON.parse(init.body) as Doc & Turn) : null;
  if (url === '/api/me') return says(cookie);
  if (url === '/api/login') return says({ name: cookie.name });
  if (url === '/api/logout') {
    cookie = { id: null, name: null };
    return says(null);
  }
  if (!url.startsWith('/api/users/')) return says({});
  const call: Call = { method, url, keepalive: init?.keepalive === true, blocks: body?.blocks ? (idsOf(body) ?? []) : [], turn: { stamp: body?.stamp, over: body?.over } };
  calls.push(call);
  if (url.endsWith('/publish')) {
    if (publish === 'hang') return hang(init?.signal);
    if (stalled) await new Promise<void>((go) => stalled?.push(go));
    if (publish === 'fail') return says({ error: 'no' }, 500);
    onPublish?.();
    const moved = refused(body ?? {});
    if (moved) return moved;
    if (stamps && body?.stamp && body.stamp === version()) return draftSays();
    live = body?.blocks ? { cols: body.cols, blocks: body.blocks } : (draft ?? { ...live });
    draft = null;
    setMark(stamps ? (body?.stamp ?? `server${++made}`) : unstamped());
    if (publish === 'lost') throw new TypeError('failed to fetch');
    return draftSays();
  }
  if (url.endsWith('/draft')) {
    const said = draftSays();
    if (reads) await new Promise<void>((go) => reads?.push(go));
    return said;
  }
  if (method === 'GET') return says(pageOf(live));
  const mode = save;
  if (held) await new Promise<void>((go) => held?.push(go));
  if (mode === 'hang') return hang(init?.signal);
  if (mode === 'cut') throw new TypeError('failed to fetch');
  if (mode === 'fail') return says({ error: 'nope' }, 500);
  const moved = refused(body!);
  if (moved) {
    call.refused = true;
    return moved;
  }
  if (!stamps || body!.stamp !== version()) {
    draft = { cols: body!.cols, blocks: cleaned(body!.blocks) };
    setMark(stamps ? (body!.stamp ?? `server${++made}`) : unstamped());
  }
  if (mode === 'lost') throw new TypeError('failed to fetch');
  const said = draftSays();
  if (answers) await new Promise<void>((go) => answers?.push(go));
  return said;
}) as typeof fetch;

const settle = async () => {
  for (let i = 0; i < 25; i++) await new Promise((done) => setImmediate(done));
};

let tabs = 0;
const neverAgain = { asking: () => undefined, missed: () => false, missing: () => false, waiting: () => false, returned: () => undefined, stop: () => undefined };
async function openTab(who = ANN) {
  cookie = who;
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const world = () => Object.assign(globalThis, { window, document, localStorage, location: new URL('http://localhost/') });
  world();
  const tag = `k${tabs}`;
  const src = (file: string) => import(new URL(`../src/infra/${file}?tab=${tag}`, import.meta.url).href);
  const desks = (await src('about-desk.ts')) as typeof import('../src/infra/about-desk.ts');
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts');
  tabs += 1;
  await auth.loadMe();
  const edit = async (name = who.name) => {
    world();
    const desk = await desks.openDesk(name);
    Object.assign(desk, { again: neverAgain });
    const seen = { saved: 0 };
    const close = desk.open({ changed: () => undefined, saved: () => (seen.saved += 1), place: () => undefined, stopped: () => undefined });
    await settle();
    return {
      desk,
      seen,
      close,
      set: (now: boolean, ...ids: string[]) => {
        world();
        desk.remember(true);
        desk.edit(doc(...ids).blocks, 16, now);
      }
    };
  };
  const hide = async () => {
    world();
    window.dispatchEvent(new Event('pagehide'));
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    document.visibilityState = 'visible';
  };
  const idsSeen = async () => {
    const { store } = (await src('store.ts')) as typeof import('../src/infra/store.ts');
    const ids = [store.get(auth.myIdAtom)];
    store.sub(auth.myIdAtom, () => void ids.push(store.get(auth.myIdAtom)));
    return ids;
  };
  return { auth, desks, edit, hide, idsSeen };
}
const apiPublish = async (screen: Doc, turn: Turn) => {
  const res = await fetch('/api/users/ann/about-blocks/publish', { method: 'POST', body: JSON.stringify({ ...screen, ...turn }) });
  if (res.ok) return (await res.json()) as AboutPage;
  const { ApiError } = (await import(new URL(`../src/infra/api.ts?tab=k${tabs - 1}`, import.meta.url).href)) as typeof import('../src/infra/api.ts');
  throw new ApiError('refused', res.status, await res.json());
};
const puts = () => calls.filter((c) => c.method === 'PUT' && !c.refused);
const gaveWay = (...ids: string[]) => [['about-edit:id-ann:pressed', ids]];
const keptIds = () => [...disk].filter(([k]) => k.startsWith('about-kept:') || k.startsWith('about-edit:')).map(([k, v]) => [k, idsOf(JSON.parse(v) as Doc)] as const);
let walks: ((ms: number) => void) | null = null;
const wait = async (ms: number) => {
  await new Promise((done) => setTimeout(done, ms));
  walks?.(ms);
};

const stillClock = (t: TestContext) => {
  let tick = performance.now();
  const day = Date.now() - tick;
  t.mock.method(performance, 'now', () => tick);
  t.mock.method(Date, 'now', () => Math.round(day + tick));
  return (ms: number) => {
    tick += ms;
  };
};
const clockOfWaits = (t: TestContext) => {
  walks = stillClock(t);
};

const started = new Set<ReturnType<typeof setTimeout>>();
const startTimer = globalThis.setTimeout;
globalThis.setTimeout = ((...asked: Parameters<typeof startTimer>) => {
  const timer = startTimer(...asked);
  started.add(timer);
  return timer;
}) as typeof setTimeout;
const stopTimers = () => {
  started.forEach((timer) => clearTimeout(timer));
  started.clear();
};

beforeEach(async () => {
  stopTimers();
  await settle();
  stopTimers();
  disk.clear();
  full = false;
  blocked = false;
  room = Number.POSITIVE_INFINITY;
  writes = (_key, value) => value;
  live = doc('a');
  draft = null;
  save = 'ok';
  publish = 'ok';
  stalled = null;
  answers = null;
  reads = null;
  calls = [];
  held = null;
  onPublish = null;
  walks = null;
  stamps = true;
  age = null;
  clocked = true;
  serverNow = realNow;
  cleaned = (blocks) => blocks;
});

test('a test may end while its edit still waits', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'left');
  assert.equal(e.desk.sending, true);
});

test('an edit the test before left waiting sends nothing into this one', async () => {
  await wait(5);
  await settle();
  assert.deepEqual([calls, draft, keptIds()], [[], null, []]);
});

test('an edit is on the device at once and leaves it when the server has it', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'b');
  assert.deepEqual(keptIds(), [['about-edit:id-ann:3', ['a', 'b']]]);
  await wait(5);
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'b']);
  assert.deepEqual(keptIds(), []);
  assert.equal(e.seen.saved, 1);
});

test('hiding the page inside the wait sends the edit once, with keepalive', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(false, 'a', 'b');
  await tab.hide();
  assert.deepEqual(puts().map((c) => [c.keepalive, c.blocks]), [[true, ['a', 'b']]]);
  assert.deepEqual(idsOf(draft), ['a', 'b']);
});

test('hiding the page while an older save runs sends the newest edit too', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  held = [];
  e.set(true, 'a', 'b');
  await wait(5);
  e.set(false, 'a', 'b', 'c');
  await tab.hide();
  assert.deepEqual(puts().map((c) => c.blocks.length), [2, 3]);
  const go = held;
  held = null;
  go.forEach((run) => run());
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'b', 'c']);
  assert.deepEqual(keptIds(), []);
});

test('leaving after a failed save tries again', async () => {
  const e = await (await openTab()).edit();
  save = 'fail';
  e.set(true, 'a', 'b');
  await wait(5);
  await settle();
  assert.equal(e.desk.unsaved, true);
  save = 'ok';
  e.close();
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'b']);
  assert.deepEqual(keptIds(), []);
});

for (const mode of ['fail', 'cut', 'lost'] as const) {
  test(`an edit whose saves all ended in "${mode}" is put back and saved on the next visit`, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    save = mode;
    e.set(true, 'a', 'b');
    await wait(5);
    await settle();
    save = mode === 'lost' ? 'fail' : mode;
    e.set(true, 'a', 'b', 'c');
    await wait(5);
    await tab.hide();
    e.close();
    await settle();
    save = 'ok';
    const back = await (await openTab()).edit();
    assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'b', 'c']);
    assert.deepEqual(idsOf(draft), ['a', 'b', 'c']);
    assert.equal(back.desk.changed, true);
    assert.deepEqual(keptIds(), []);
    assert.equal(calls.some((c) => c.url.endsWith('/publish')), false);
  });
}

async function failedEdit(...ids: string[]) {
  const tab = await openTab();
  const e = await tab.edit();
  save = 'fail';
  e.set(true, ...ids);
  await wait(5);
  await settle();
  save = 'ok';
  calls = [];
  return { tab, e };
}

test('a draft saved later elsewhere wins on the next visit, on leaving and on hiding', async () => {
  const { tab, e } = await failedEdit('a', 'mine');
  draft = doc('a', 'theirs');
  await tab.hide();
  assert.deepEqual(idsOf(draft), ['a', 'theirs']);
  e.close();
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'theirs']);
  assert.deepEqual(keptIds(), gaveWay('a', 'mine'));
  await failedEdit('a', 'mine');
  draft = doc('a', 'newer');
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'newer']);
  assert.equal(puts().length, 0);
  assert.deepEqual(keptIds(), gaveWay('a', 'mine'));
});

test('a page published since wins, also when the draft reads the same', async () => {
  draft = doc('a', 'd');
  await failedEdit('a', 'd', 'mine');
  live = draft;
  draft = null;
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'd']);
  assert.equal(puts().length, 0);
  assert.deepEqual(keptIds(), gaveWay('a', 'd', 'mine'));
});

test('what is typed after a refused save gives way to the newer draft, and undo saves it', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  held = [];
  await typed(e, 'a', 'mine');
  await wait(3);
  draft = doc('a', 'theirs');
  const wrote = Date.now();
  age = () => Date.now() - wrote;
  const go = held;
  held = null;
  go[0]!();
  await settle();
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'theirs'], true]);
  await wait(5);
  await typed(e, 'a', 'mine', 'more');
  gaveWayTo(e.desk, 'a', 'theirs');
  await undone(e.desk);
  assert.deepEqual([idsOf(draft), e.desk.unsaved, keptIds()], [['a', 'mine', 'more'], false, []]);
  await typed(e, 'a', 'mine', 'last');
  assert.deepEqual(idsOf(draft), ['a', 'mine', 'last']);
});

test('a kept edit gives way to what another device saved, typed before or after it, and undo saves it', async () => {
  for (const ago of [60_000, 0]) {
    disk.clear();
    draft = null;
    age = 0;
    await failedEdit('a', 'mine');
    draft = doc('a', 'theirs');
    await wait(3);
    age = ago;
    const desk = await openedAgain();
    gaveWayTo(desk, 'a', 'theirs');
    assert.deepEqual([ago, puts().length, keptIds()], [ago, 0, gaveWay('a', 'mine')]);
    await undone(desk);
    assert.deepEqual([ago, idsOf(draft), desk.unsaved, keptIds()], [ago, ['a', 'mine'], false, []]);
  }
});

for (const other of ['saved', 'published'] as const)
  for (const end of ['reload', 'close'] as const)
    test(`a word typed in an old editor before a ${end} never goes over what another device ${other} meanwhile`, async (t) => {
      clockOfWaits(t);
      const tab = await openTab();
      const e = await tab.edit();
      if (other === 'saved') draft = doc('a', 'theirs');
      else live = doc('a', 'theirs');
      version();
      await wait(50);
      save = 'cut';
      e.set(false, 'a', 'mine');
      await tab.hide();
      if (end === 'close') e.close();
      await settle();
      save = 'ok';
      calls = [];
      const { desk } = await (await openTab()).edit();
      await settle();
      assert.deepEqual([idsOf(draft ?? live), shows(desk), desk.tells, desk.unsaved, sentNow()], [['a', 'theirs'], ['a', 'theirs'], true, false, []]);
      assert.deepEqual(desk.past.map((snap) => snap.blocks.map((b) => b.id)), [['a', 'mine']]);
      desk.told();
      const again = await openedAgain();
      assert.deepEqual([shows(again), again.tells, again.past.length, sentNow()], [['a', 'theirs'], false, 1, []]);
      await undone(again);
      assert.deepEqual([idsOf(draft), again.unsaved, keptIds()], [['a', 'mine'], false, []]);
    });

for (const how of ['hidden and never seen again', 'hidden, then seen for a second', 'hidden, then seen too briefly', 'closed at once', 'seen for a second', 'pressed away at once'])
  test(`words that give way are told at the next visit unless the notice could be read: ${how}`, async (t) => {
    clockOfWaits(t);
    const tab = await openTab();
    const e = await tab.edit();
    draft = doc('a', 'theirs');
    version();
    await wait(50);
    e.set(false, 'a', 'mine');
    if (how.startsWith('hidden')) await tab.hide();
    else await wait(800);
    await settle();
    gaveWayTo(e.desk, 'a', 'theirs');
    if (how.startsWith('hidden, then')) document.dispatchEvent(new Event('visibilitychange'));
    if (how.endsWith('for a second')) await wait(1100);
    if (how.startsWith('pressed')) e.desk.told();
    if (how === 'closed at once' || how.endsWith('briefly')) await tab.hide();
    const read = how.endsWith('for a second') || how.startsWith('pressed');
    const next = await openedAgain();
    assert.deepEqual([idsOf(draft), shows(next), next.tells, next.past.map((snap) => snap.blocks.map((b) => b.id))], [['a', 'theirs'], ['a', 'theirs'], !read, [['a', 'mine']]]);
    assert.equal((await openedAgain()).tells, false);
    await undone(next);
    assert.deepEqual([idsOf(draft), keptIds()], [['a', 'mine'], []]);
  });

test('a word typed in an old editor before a reload is saved with no notice when nothing changed elsewhere', async (t) => {
  clockOfWaits(t);
  for (const mode of ['cut', 'fail', 'lost', 'ok'] as const) {
    disk.clear();
    draft = null;
    save = 'ok';
    const tab = await openTab();
    const e = await tab.edit();
    await typed(e, 'a', 'first');
    await wait(50);
    save = mode;
    e.set(false, 'a', 'first', 'mine');
    await tab.hide();
    await settle();
    save = 'ok';
    const back = await openedAgain();
    await settle();
    assert.deepEqual([mode, shows(back), idsOf(draft), back.tells, back.past.length, keptIds()], [mode, ['a', 'first', 'mine'], ['a', 'first', 'mine'], false, 0, []]);
  }
});

for (const noted of [true, false])
  test(`a kept edit typed after a save of another tab here still goes over it with no notice, that save ${noted ? 'noted' : 'too late to be noted'}`, async (t) => {
    clockOfWaits(t);
    const one = await (await openTab()).edit();
    await typed(one, 'a', 'first');
    one.close();
    await settle();
    const saved = draft;
    if (!noted) setMark(version().replace(/-\w+$/, '-9'));
    await wait(50);
    await failedEdit('a', 'mine');
    draft = saved;
    const key = 'about-edit:id-ann:3';
    disk.set(key, JSON.stringify({ ...(JSON.parse(disk.get(key)!) as object), base: 'somebodyelse', own: {}, sent: [], whole: [], prints: [], opened: 'p:other' }));
    const list = 'about-sent:id-ann';
    const sent = JSON.parse(disk.get(list)!) as { times: unknown[] };
    disk.set(list, JSON.stringify({ ...sent, times: [...sent.times, ['late', 1, Date.now() + 5000, 1]] }));
    const desk = await openedAgain();
    await settle();
    assert.deepEqual([shows(desk), idsOf(draft), desk.tells], [['a', 'mine'], ['a', 'mine'], false]);
  });

test('what one tab types while another reads the draft stays on the device', async () => {
  const one = await (await openTab()).edit();
  save = 'cut';
  await typed(one, 'a', 'mine');
  await wait(5);
  draft = doc('a', 'theirs');
  const wrote = Date.now();
  age = () => Date.now() - wrote;
  const tab = await openTab();
  reads = [];
  const opened = tab.edit();
  while (reads.length === 0) await wait(1);
  await wait(20);
  const go = reads;
  reads = null;
  one.set(true, 'a', 'mine', 'more');
  await settle();
  save = 'ok';
  go[0]!();
  const two = await opened;
  gaveWayTo(two.desk, 'a', 'theirs');
  assert.deepEqual([two.desk.past.map((snap) => snap.blocks.map((b) => b.id)), keptIds()], [[['a', 'mine', 'more']], gaveWay('a', 'mine', 'more')]);
});

test('a save an api without stamps answered in between is known as its own', async () => {
  for (const mode of ['ok', 'lost'] as const)
    for (const again of [false, true]) {
      disk.clear();
      draft = null;
      const e = await (await openTab()).edit();
      stamps = false;
      save = mode;
      await typed(e, 'a', 'one');
      stamps = true;
      save = again ? 'cut' : 'ok';
      await typed(e, 'a', 'one', 'two');
      save = 'ok';
      if (again) await openedAgain();
      assert.deepEqual([idsOf(draft), keptIds()], [['a', 'one', 'two'], []], `${mode} ${again}`);
    }
});

test('a publish of a page that is gone lands late and the edit made since stays', async () => {
  const e = await (await openTab()).edit();
  await typed(e, 'a', 'ready');
  stalled = [];
  void e.desk.goLive(apiPublish).catch(() => undefined);
  await settle();
  const late = stalled;
  stalled = null;
  const next = await (await openTab()).edit();
  save = 'cut';
  await typed(next, 'a', 'ready', 'since');
  await wait(3);
  late[0]!();
  await settle();
  assert.deepEqual(idsOf(live), ['a', 'ready']);
  save = 'ok';
  await openedAgain();
  assert.deepEqual([idsOf(draft), keptIds()], [['a', 'ready', 'since'], []]);
});

test('a tab that took an edit over does not put it over a newer one of the tab it came from', async () => {
  for (const back of [false, true]) {
    disk.clear();
    draft = null;
    const first = await openTab();
    const e = await first.edit();
    save = 'cut';
    await typed(e, 'a', 'one');
    const second = await openTab();
    const other = await second.edit();
    await settle();
    await typed(e, 'a', 'one', 'two');
    if (back) save = 'ok';
    await second.hide();
    other.close();
    await settle();
    assert.deepEqual(keptIds().map(([, ids]) => ids), [['a', 'one', 'two']]);
    save = 'ok';
    await openedAgain();
    assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  }
});

test('the list of own saves goes with a log out and with another account', async () => {
  for (const way of ['out', 'other'] as const) {
    const tab = await openTab();
    await typed(await tab.edit(), 'a', way);
    assert.equal(disk.has('about-sent:id-ann'), true);
    if (way === 'out') await tab.auth.logout();
    else await openTab(BOB);
    assert.equal(disk.has('about-sent:id-ann'), false);
  }
});

test('an edit made after this editor published is still put back', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'b');
  await wait(5);
  assert.equal(await e.desk.flush(), true);
  await e.desk.goLive(apiPublish);
  save = 'fail';
  e.set(true, 'a', 'b', 'c');
  await wait(5);
  await settle();
  save = 'ok';
  await (await openTab()).edit();
  assert.deepEqual(idsOf(draft), ['a', 'b', 'c']);
  assert.deepEqual(idsOf(live), ['a', 'b']);
});

test('a discarded draft does not come back, even when the discard could not be saved', async () => {
  draft = doc('a', 'gone');
  const e = await (await openTab()).edit();
  save = 'fail';
  e.set(true, 'a');
  await wait(5);
  await settle();
  save = 'ok';
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a']);
  assert.deepEqual(idsOf(draft), ['a']);
  assert.deepEqual(keptIds(), []);
});

test('the discard button reads the published page at the press, or says it could not', async () => {
  const { gridded, colsOf } = await import('../src/infra/about-blocks.ts');
  const text = readFileSync(join(import.meta.dirname, '../src/shared-components/about/AboutEditor.tsx'), 'utf8');
  const body = text.match(/const discard = async \(wanted: \(\) => boolean\) => \{\n([\s\S]*?)\n {2}\};/)?.[1] ?? '';
  const names = ['desk', 'gridded', 'colsOf', 'letGo', 'record', 'keepSel', 'dropUploads', 'mine', 'wanted', 'published', 'setUnread', 'setStatus', 'setRefusal', 'wish', 'NOT_LOADED'];
  const press = new Function(...names, `return (async () => {${body}})()`);
  live = doc('new1', 'new2');
  const e = await (await openTab()).edit();
  e.set(true, 'new1', 'mine');
  assert.equal(await e.desk.flush(), true);
  const said: unknown[] = [];
  const none = () => undefined;
  const mine = { current: new Set(['new1']) };
  const shown = { current: null as AboutPage | null };
  const go = () => press(e.desk, gridded, colsOf, none, none, none, () => e.desk.dropUploads(), mine, () => true, shown, (why: string) => said.push(why), none, none, { current: null }, 'no page');
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => (url.endsWith('/about-blocks') && init?.method !== 'PUT' ? says({ error: 'down' }, 500) : real(url, init))) as typeof fetch;
  assert.equal(await go(), false);
  globalThis.fetch = real;
  assert.deepEqual([said, shown.current, mine.current.size, idsOf(draft)], [['', 'no page'], null, 1, ['new1', 'mine']]);
  assert.equal(await go(), true);
  await wait(5);
  await settle();
  assert.deepEqual([said.slice(2), idsOf(shown.current), mine.current.size, idsOf(draft), e.desk.changed], [[''], ['new1', 'new2'], 0, ['new1', 'new2'], false]);
});

test('after a publish whose answer was lost, discard knows the page that went out', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'b');
  await wait(5);
  await settle();
  await assert.rejects(
    e.desk.goLive(async () => {
      live = draft ?? live;
      draft = null;
      throw new TypeError('failed to fetch');
    })
  );
  await settle();
  assert.deepEqual((await e.desk.readLive()).page.blocks.map((b) => b.id), ['a', 'b']);
});

test('discard for the next account never holds the page of the one before', async () => {
  live = doc('ann1');
  const tab = await openTab();
  let wanted = true;
  const late = assert.rejects(tab.desks.openDesk('ann', () => wanted), /left/);
  wanted = false;
  await tab.auth.logout();
  await late;
  cookie = BOB;
  live = doc('bob1');
  await tab.auth.reloadMe();
  const bob = await tab.edit('bob');
  assert.deepEqual((await bob.desk.readLive()).page.blocks.map((b) => b.id), ['bob1']);
  bob.close();
  cookie = ANN;
  live = doc('ann2');
  await tab.auth.reloadMe();
  const ann = await tab.edit('ann');
  assert.deepEqual((await ann.desk.readLive()).page.blocks.map((b) => b.id), ['ann2']);
  ann.close();
});

const typed = async (e: { set: (now: boolean, ...ids: string[]) => void }, ...ids: string[]) => {
  await wait(3);
  e.set(true, ...ids);
  await wait(5);
  await settle();
};

const undone = async (desk: import('../src/infra/about-desk.ts').AboutDesk) => {
  await wait(3);
  const words = desk.step('undo');
  assert.ok(words, 'there is a step back');
  desk.edit(words.blocks, words.cols, true);
  await wait(5);
  await settle();
};
const gaveWayTo = (desk: import('../src/infra/about-desk.ts').AboutDesk, ...ids: string[]) => assert.deepEqual([idsOf(draft), desk.latest.current.map((b) => b.id), desk.tells, desk.unsaved], [ids, ids, true, false]);

const openedAgain = async () => (await (await openTab()).edit()).desk;

type Editor = { desk: import('../src/infra/about-desk.ts').AboutDesk };
const discard = async (e: Editor, meanwhile?: () => void) => {
  await wait(3);
  const read = await e.desk.readLive();
  meanwhile?.();
  e.desk.remember(true);
  e.desk.edit(read.page.blocks, read.page.cols, true, read);
  await wait(5);
  await settle();
};
const publishElsewhere = (...ids: string[]) => {
  live = doc(...ids);
  draft = null;
  setMark(stamps ? `elsewhere${++made}` : unstamped());
};
const isDiscarded = (e: Editor, ...ids: string[]) => {
  assert.deepEqual([idsOf(live), idsOf(draft ?? live), e.desk.latest.current.map((b) => b.id), e.desk.unsaved], [ids, ids, ids, false]);
  assert.equal(e.desk.changed, false);
  assert.deepEqual(keptIds(), []);
};

for (const api of ['stamps', 'no stamps'] as const) {
  test(`discard goes to the page that is published now, an api with ${api}`, async () => {
    stamps = api === 'stamps';
    const e = await (await openTab()).edit();
    await typed(e, 'a', 'mine');
    assert.deepEqual(idsOf(draft), ['a', 'mine']);
    publishElsewhere('a', 'theirs');
    age = 60_000;
    await discard(e);
    isDiscarded(e, 'a', 'theirs');
    assert.deepEqual((await openedAgain()).latest.current.map((b) => b.id), ['a', 'theirs']);
  });

  test(`a publish that lands while a discard is on its way is what is left, an api with ${api}`, async () => {
    stamps = api === 'stamps';
    for (const when of ['before it is sent', 'before it lands'] as const) {
      disk.clear();
      live = doc('a');
      draft = null;
      const e = await (await openTab()).edit();
      await typed(e, 'a', 'mine');
      if (when === 'before it is sent') await discard(e, () => publishElsewhere('a', 'theirs'));
      else {
        held = [];
        await discard(e);
        const go = held;
        held = null;
        publishElsewhere('a', 'theirs');
        go[0]!();
        await wait(5);
        await settle();
      }
      isDiscarded(e, 'a', 'theirs');
      await typed(e, 'a', 'theirs', 'more');
      assert.deepEqual(idsOf(draft), ['a', 'theirs', 'more']);
    }
  });
}

test('a draft another device saved after the press on discard stays, and retry shows it', async () => {
  const e = await (await openTab()).edit();
  await typed(e, 'a', 'mine');
  await discard(e, () => {
    publishElsewhere('a', 'theirs');
    draft = doc('a', 'later');
  });
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'later'], true]);
  await wait(3);
  assert.equal(await e.desk.flush(), false);
  gaveWayTo(e.desk, 'a', 'later');
});

test('a discard that could not be saved ends at the published page of the next visit', async () => {
  for (const own of [false, true]) {
    disk.clear();
    live = doc('a');
    draft = null;
    const e = await (await openTab()).edit();
    await typed(e, 'a', 'mine');
    stalled = [];
    if (own) void e.desk.goLive(apiPublish).catch(() => undefined);
    await settle();
    const late = stalled;
    stalled = null;
    const next = own ? await (await openTab()).edit() : e;
    save = 'cut';
    await discard(next);
    assert.equal(next.desk.unsaved, true);
    save = 'ok';
    if (own) {
      late[0]!();
      await settle();
    } else publishElsewhere('a', 'theirs');
    const back = await (await openTab()).edit();
    await wait(5);
    await settle();
    isDiscarded(back, 'a', own ? 'mine' : 'theirs');
  }
});

test('a draft another device saved after the press is never taken for the one that was there', async () => {
  for (const when of ['discard', 'retry'] as const) {
    disk.clear();
    live = doc('a');
    draft = null;
    const e = await (await openTab()).edit();
    await typed(e, 'a', 'mine');
    if (when === 'retry') {
      save = 'cut';
      await discard(e);
      save = 'ok';
    }
    await wait(5);
    const real = globalThis.fetch;
    let wrote = 0;
    age = () => Date.now() - wrote;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (wrote === 0 && url.includes('about-blocks')) {
        await wait(20);
        draft = doc('a', 'theirs');
        wrote = Date.now();
        await wait(10);
      }
      return real(url, init);
    }) as typeof fetch;
    const saved = when === 'retry' ? await e.desk.flush() : await discard(e).then(() => false);
    globalThis.fetch = real;
    await wait(20);
    await settle();
    assert.deepEqual([idsOf(draft), e.desk.unsaved, saved], [['a', 'theirs'], true, false], when);
  }
});

for (const api of ['stamps', 'no stamps'] as const)
  test(`a discard that failed sends nothing over a draft saved later without a press, an api with ${api}`, async () => {
    stamps = api === 'stamps';
    for (const retried of [false, true]) {
      disk.clear();
      live = doc('a');
      draft = null;
      const tab = await openTab();
      const e = await tab.edit();
      await typed(e, 'a', 'mine');
      save = 'cut';
      await discard(e);
      if (retried) {
        const real = globalThis.fetch;
        globalThis.fetch = (() => Promise.reject(new TypeError('failed to fetch'))) as typeof fetch;
        assert.equal(await e.desk.flush(), false);
        globalThis.fetch = real;
      }
      save = 'ok';
      await wait(5);
      draft = doc('a', 'theirs');
      if (!stamps) setMark(unstamped());
      const wrote = Date.now();
      age = () => Date.now() - wrote;
      await wait(5);
      await tab.hide();
      await wait(20);
      await settle();
      assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'theirs'], true], String(retried));
    }
  });

test('a tab closed right after a discard leaves nothing of a save that was stuck', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  held = [];
  e.set(true, 'a', 'mine');
  await wait(3);
  await settle();
  const read = await e.desk.readLive();
  e.desk.edit(read.page.blocks, read.page.cols, true, read);
  await tab.hide();
  const go = held;
  held = null;
  const real = globalThis.fetch;
  globalThis.fetch = (() => new Promise(() => undefined)) as typeof fetch;
  for (const one of go) one();
  await settle();
  globalThis.fetch = real;
  assert.deepEqual(idsOf(draft), ['a']);
});

test('a discard that failed never replaces what another tab typed later', async () => {
  const one = await openTab();
  const first = await one.edit();
  const second = await (await openTab()).edit();
  await typed(first, 'a', 'mine');
  save = 'cut';
  await discard(first);
  await wait(3);
  await typed(second, 'a', 'typed');
  second.close();
  await settle();
  save = 'ok';
  await one.hide();
  await settle();
  assert.deepEqual((await openedAgain()).latest.current.map((b) => b.id), ['a', 'typed']);
});

test('retry pressed twice on a discard ends with the server and the screen on the published page', async () => {
  const e = await (await openTab()).edit();
  await typed(e, 'a', 'mine');
  save = 'cut';
  await discard(e);
  save = 'ok';
  await wait(3);
  publishElsewhere('a', 'new');
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    await wait(15);
    return real(url, init);
  }) as typeof fetch;
  const once = e.desk.flush(true);
  await wait(4);
  await Promise.all([once, e.desk.flush(true)]);
  globalThis.fetch = real;
  await settle();
  isDiscarded(e, 'a', 'new');
});

test('a tab closed right after a discard drops a stuck save, also while a publish never answers', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  await typed(e, 'a', 'out');
  stalled = [];
  void e.desk.goLive(apiPublish).catch(() => undefined);
  await settle();
  held = [];
  e.set(true, 'a', 'out', 'mine');
  await wait(3);
  await tab.hide();
  assert.equal(held.length, 1);
  const read = await e.desk.readLive();
  e.desk.edit(read.page.blocks, read.page.cols, true, read);
  await tab.hide();
  const go = held;
  held = null;
  const real = globalThis.fetch;
  globalThis.fetch = (() => new Promise(() => undefined)) as typeof fetch;
  for (const one of go) one();
  await settle();
  globalThis.fetch = real;
  stalled = null;
  assert.deepEqual(idsOf(draft), ['a']);
});

test('what another tab saves after the press on discard is not wiped', async () => {
  const one = await (await openTab()).edit();
  await typed(one, 'a', 'mine');
  const two = await (await openTab()).edit();
  await wait(5);
  const real = globalThis.fetch;
  const waiting: (() => void)[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url.endsWith('/draft')) await new Promise<void>((go) => waiting.push(go));
    return real(url, init);
  }) as typeof fetch;
  const reading = one.desk.readLive();
  await wait(5);
  await typed(two, 'a', 'mine', 'typed');
  const wrote = Date.now();
  age = () => Date.now() - wrote;
  globalThis.fetch = real;
  for (const go of waiting) go();
  const read = await reading;
  one.desk.edit(read.page.blocks, read.page.cols, true, read);
  await wait(20);
  await settle();
  assert.deepEqual([idsOf(draft), one.desk.unsaved], [['a', 'mine', 'typed'], true]);
});

test('with an api without stamps one press on discard is enough after a refused save', async () => {
  stamps = false;
  const tab = await openTab();
  const e = await tab.edit();
  save = 'cut';
  await typed(e, 'a', 'mine');
  save = 'ok';
  draft = doc('a', 'theirs');
  setMark(unstamped());
  await tab.hide();
  await wait(5);
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'theirs'], true]);
  await discard(e);
  isDiscarded(e, 'a');
});

test('what is typed while a retry runs is as old as when it was typed', async () => {
  const e = await (await openTab()).edit();
  save = 'cut';
  await typed(e, 'a', 'mine');
  save = 'ok';
  const slow: (() => void)[] = [];
  held = slow;
  const pressed = e.desk.flush();
  await settle();
  e.set(false, 'a', 'mine', 'more');
  await wait(10);
  draft = doc('a', 'theirs');
  const wrote = Date.now();
  age = () => Date.now() - wrote;
  await wait(10);
  held = null;
  for (const go of slow) go();
  assert.equal(await pressed, false);
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'theirs'], true]);
});

test('without the published page a discard changes nothing', async () => {
  const e = await (await openTab()).edit();
  await typed(e, 'a', 'mine');
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => (url.endsWith('/about-blocks') ? says({ error: 'down' }, 500) : real(url, init))) as typeof fetch;
  await assert.rejects(e.desk.readLive());
  globalThis.fetch = real;
  assert.deepEqual([idsOf(draft), e.desk.latest.current.map((b) => b.id)], [['a', 'mine'], ['a', 'mine']]);
});

test('another account never reads or sends a kept edit, and it is cleared', async () => {
  await failedEdit('a', 'secret');
  assert.equal(keptIds().length, 1);
  const bob = await openTab(BOB);
  assert.deepEqual(keptIds(), []);
  await bob.edit();
  assert.equal(puts().length, 0);
});

test('logging out clears the kept edit and nothing writes it again', async () => {
  const { tab, e } = await failedEdit('a', 'secret');
  save = 'fail';
  await tab.auth.logout();
  save = 'ok';
  calls = [];
  assert.deepEqual(keptIds(), []);
  e.set(false, 'a', 'secret', 'more');
  await tab.hide();
  e.close();
  await settle();
  assert.deepEqual(keptIds(), []);
  assert.equal(puts().length, 0);
});

test('an editor in another tab stops keeping edits once this browser logged out', async () => {
  const other = await openTab();
  const e = await other.edit();
  const tab = await openTab();
  await tab.auth.logout();
  e.set(false, 'a', 'secret');
  assert.deepEqual(keptIds(), []);
  e.close();
});

test('losing the connection while asking who is signed in keeps the edit', async () => {
  await failedEdit('a', 'mine');
  const real = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError('failed to fetch');
  }) as typeof fetch;
  const tab = await openTab();
  globalThis.fetch = real;
  assert.equal(keptIds().length, 1);
  await tab.auth.reloadMe();
  const back = await tab.edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'mine']);
});

test('a new editor on the same page takes over the blocks, the undo steps and the pending save', async () => {
  const e = await (await openTab()).edit();
  e.set(false, 'a', 'b');
  e.close();
  const close = e.desk.open({ changed: () => undefined, saved: () => undefined, place: () => undefined, stopped: () => undefined });
  await settle();
  assert.equal(puts().length, 0);
  assert.equal(e.desk.past.length, 1);
  assert.deepEqual(e.desk.latest.current.map((b) => b.id), ['a', 'b']);
  assert.deepEqual(e.desk.step('undo')?.blocks.map((b) => b.id), ['a']);
  await wait(720);
  await settle();
  assert.equal(puts().length, 1);
  close();
});

test('full storage fails quietly and leaves no older copy behind', async () => {
  const { e } = await failedEdit('a', 'b');
  full = true;
  e.set(true, 'a', 'b', 'c');
  assert.deepEqual(keptIds(), []);
  await wait(5);
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'b', 'c']);
});

test('a page too big for keepalive is still sent, without it', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.desk.edit([block('a', 'x'.repeat(70_000))], 16, false);
  await tab.hide();
  assert.deepEqual(puts().map((c) => c.keepalive), [false]);
});

const keptKeys = () => [...disk.keys()].filter((key) => /^about-(kept|edit):/.test(key));
const keptText = (key = 'about-edit:id-ann:3') => JSON.parse(disk.get(key)!) as Record<string, unknown> & { blocks: Record<string, unknown>[] };

test('a kept copy that cannot be read is left alone for 30 days, never used and never in the way', async () => {
  await failedEdit('a', 'mine');
  const good = keptText();
  const bad: Record<string, unknown>[] = [
    { ...good, v: 4 },
    { ...good, base: 5 },
    { ...good, base: 'no stamp' },
    { ...good, sent: 'x' },
    { ...good, cols: '16' },
    { ...good, blocks: {} },
    { ...good, blocks: [null] },
    { ...good, blocks: [{ ...good.blocks[0], kind: 'script' }] },
    { ...good, blocks: [{ ...good.blocks[0], md: { a: 1 } }] },
    { ...good, blocks: [{ ...good.blocks[0], w: 'wide' }] },
    { ...good, blocks: [{ ...good.blocks[0], font: 'wingdings' }] },
    { ...good, blocks: [{ ...good.blocks[0], items: [7] }] },
    { ...good, blocks: [good.blocks[0], good.blocks[0]] },
    { ...good, blocks: Array.from({ length: 61 }, (_, i) => ({ ...good.blocks[0], id: `b${i}` })) }
  ];
  for (const raw of ['{', 'null', '7', '[]', '{"blocks":[null]}', ...bad.map((one) => JSON.stringify(one))]) {
    disk.clear();
    const keys = ['about-edit:id-ann:3', 'about-edit:id-ann:4', 'about-kept:id-ann:', 'about-kept:id-ann:old'];
    for (const key of keys) disk.set(key, raw);
    calls = [];
    const e = await (await openTab()).edit();
    assert.deepEqual(e.desk.latest.current.map((b) => b.id), ['a'], raw);
    assert.deepEqual([puts().length, e.desk.unsaved], [0, false], raw);
    assert.deepEqual(keys.map((key) => disk.get(key)), keys.map(() => raw));
    const real = Date.now;
    Date.now = () => real() + 29 * 86_400_000;
    await openTab({ id: null, name: null } as never);
    assert.equal(keptKeys().length, 4, raw);
    Date.now = () => real() + 31 * 86_400_000;
    await openTab({ id: null, name: null } as never);
    Date.now = real;
    assert.deepEqual([...disk.keys()].filter((key) => key.startsWith('about-')), [], raw);
  }
});

test('a copy that cannot be read goes on a pressed log out and when another account logs in', async () => {
  for (const way of ['out', 'other'] as const) {
    disk.set('about-edit:id-ann:4', '{"v":4}');
    disk.set('about-kept:id-ann:x', '{');
    const tab = await openTab();
    if (way === 'out') await tab.auth.logout();
    else await openTab(BOB);
    assert.deepEqual([...disk.keys()].filter((key) => key.startsWith('about-')), [], way);
  }
});

test('a copy with a missing word or with html in it opens and saves', async () => {
  await failedEdit('a', 'mine');
  const { blocks, ...rest } = keptText();
  disk.set('about-edit:id-ann:3', JSON.stringify({ ...rest, blocks: blocks.map(({ href: _href, ...b }) => ({ ...b, html: '<img src=x onerror=alert(1)>' })) }));
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => [b.id, b.href, b.html]), [['a', '', undefined], ['mine', '', undefined]]);
  assert.deepEqual([idsOf(draft), back.desk.unsaved, keptIds()], [['a', 'mine'], false, []]);
});

test('no older build sees the copy, and the copy an older build writes beside it does not touch it', async () => {
  await failedEdit('a', 'mine');
  assert.deepEqual(keptKeys(), ['about-edit:id-ann:3']);
  assert.equal(keptText().v, 3);
  const { printOf } = (await openTab()).desks;
  const print = printOf(doc('a'));
  const kept = disk.get('about-edit:id-ann:3')!;
  disk.set('about-kept:id-ann:', JSON.stringify({ by: 'x', at: Date.now() - 60_000, ...doc('a', 'before'), base: print, sent: [], pubs: [print] }));
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'mine']);
  assert.deepEqual(keptIds(), []);
  draft = null;
  disk.set('about-edit:id-ann:3', kept);
  disk.set('about-kept:id-ann:', JSON.stringify({ by: 'x', at: Date.now() + 1, ...doc('a', 'after'), base: print, sent: [], pubs: [print] }));
  setMark((JSON.parse(kept) as { base: string }).base);
  await wait(5);
  save = 'fail';
  const later = await (await openTab()).edit();
  assert.deepEqual(later.desk.latest.current.map((b) => b.id), ['a', 'after']);
  save = 'ok';
});

test('a copy of an older build never comes back over a later edit or discard of this one', async () => {
  const { printOf } = (await openTab()).desks;
  const print = printOf(doc('a'));
  const older = (at: number, ...ids: string[]) => disk.set('about-kept:id-ann:', JSON.stringify({ by: 'x', at, ...doc(...ids), base: print, sent: [], pubs: [print] }));
  const tab = await openTab();
  const e = await tab.edit();
  older(Date.now() - 1000, 'a', 'stale');
  e.set(true, 'a', 'b');
  await wait(5);
  await settle();
  e.set(true, 'a');
  await wait(5);
  await settle();
  assert.deepEqual(keptKeys(), []);
  assert.deepEqual((await (await openTab()).edit()).desk.latest.current.map((b) => b.id), ['a']);
  draft = doc('a', 'x');
  older(Date.now() + 1000, 'a', 'stale');
  await wait(1100);
  const { desk } = await (await openTab()).edit();
  assert.deepEqual([desk.latest.current.map((b) => b.id), desk.unsaved, idsOf(draft)], [['a', 'stale'], true, ['a', 'x']]);
});

test('a discarded edit whose copy has no time of its own stays discarded', async () => {
  const { printOf } = (await openTab()).desks;
  for (const at of [undefined, Date.now() + 86_400_000]) {
    disk.clear();
    draft = null;
    const tab = await openTab();
    disk.set('about-kept:id-ann:ann', JSON.stringify({ by: 'x', at, ...doc('a', 'old'), base: printOf(doc('a')), sent: [], pubs: [] }));
    const e = await tab.edit();
    assert.deepEqual(e.desk.latest.current.map((b) => b.id), ['a', 'old']);
    await wait(3);
    e.set(true, 'a');
    await wait(5);
    await settle();
    assert.deepEqual(keptKeys(), []);
    assert.deepEqual((await (await openTab()).edit()).desk.latest.current.map((b) => b.id), ['a']);
  }
});

test('a newer copy of the tab the edit came from is not dropped', async () => {
  await failedEdit('a', 'mine');
  const { v: _v, out: _out, nth: _nth, ...from } = keptText();
  disk.clear();
  disk.set('about-kept:id-ann:', JSON.stringify(from));
  const e = await (await openTab()).edit();
  assert.deepEqual(e.desk.latest.current.map((b) => b.id), ['a', 'mine']);
  assert.deepEqual(keptKeys(), []);
  e.set(true, 'a', 'mine');
  disk.set('about-kept:id-ann:', JSON.stringify({ ...from, at: Date.now() + 1, ...doc('a', 'mine', 'last') }));
  await wait(5);
  await settle();
  assert.deepEqual(keptIds(), [['about-kept:id-ann:', ['a', 'mine', 'last']]]);
});

test('a log out whose answer was never heard ends the copy, also when an older page was next', async () => {
  for (const [older, again, left] of [
    [true, true, 0],
    [false, true, 0],
    [true, false, 1]
  ] as const) {
    disk.clear();
    const { tab } = await failedEdit('a', 'mine');
    save = 'fail';
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => (url === '/api/logout' ? new Promise(() => undefined) : real(url, init))) as typeof fetch;
    void tab.auth.logout();
    await settle();
    globalThis.fetch = real;
    if (older) disk.delete('about-kept-leaving');
    if (again) disk.set('login-mark', `${Date.now()}.new 0`);
    await wait(2);
    const before = disk.get('about-edit:id-ann:3')!;
    disk.set('about-kept:id-ann:', JSON.stringify({ ...JSON.parse(before), v: undefined, out: undefined, nth: undefined, at: Date.now(), blocks: doc('a', 'after').blocks }));
    await openTab();
    assert.deepEqual(keptIds().map(([, ids]) => ids), [...(left ? [['a', 'mine']] : []), ['a', 'after']]);
  }
});

test('a log out pressed on an older build counts for the copy once this build is back', async () => {
  await failedEdit('a', 'mine');
  const kept = disk.get('about-edit:id-ann:3')!;
  const tab = await openTab();
  await tab.auth.logout();
  assert.deepEqual(keptKeys(), []);
  disk.set('about-edit:id-ann:3', kept);
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a']);
  assert.deepEqual([keptKeys(), draft], [[], null]);
});

test('a new edit on top of a failed save does not overwrite a newer draft', async () => {
  for (const way of ['wait', 'hide', 'leave'] as const) {
    disk.clear();
    draft = null;
    const { tab, e } = await failedEdit('a', 'mine');
    draft = doc('a', 'theirs');
    e.set(way === 'wait', 'a', 'mine', 'more');
    if (way === 'hide') await tab.hide();
    if (way === 'leave') e.close();
    await wait(10);
    await settle();
    assert.deepEqual(idsOf(draft), ['a', 'theirs'], way);
    assert.equal(e.desk.unsaved, true);
    assert.equal(e.desk.sending, false);
  }
});

test('retry after a failed save gives way to a newer draft, and undo saves', async () => {
  const { e } = await failedEdit('a', 'mine');
  draft = doc('a', 'theirs');
  age = 60_000;
  assert.equal(await e.desk.flush(), false);
  gaveWayTo(e.desk, 'a', 'theirs');
  await undone(e.desk);
  assert.deepEqual(idsOf(draft), ['a', 'mine']);
});

test('a save waits for the one sent ahead when the page was hidden', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  const line: (() => void)[] = [];
  held = line;
  e.set(true, 'a', 'b');
  await wait(5);
  e.set(false, 'a', 'b', 'c');
  await tab.hide();
  assert.equal(line.length, 2);
  line[0]!();
  await settle();
  e.set(true, 'a', 'b', 'c', 'd');
  await wait(5);
  line[2]!();
  await settle();
  assert.equal(line.length, 3);
  line[1]!();
  await settle();
  held = null;
  line[3]!();
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'b', 'c', 'd']);
  assert.equal(e.desk.sending, false);
});

test('an editor load nobody waited for takes nothing from the open editor', async () => {
  const tab = await openTab();
  let wanted = true;
  const late = tab.desks.openDesk('ann', () => wanted);
  wanted = false;
  await assert.rejects(late);
  const e = await tab.edit();
  new tab.desks.AboutDesk('ann', pageOf(live));
  save = 'fail';
  e.set(true, 'a', 'b');
  assert.equal(keptIds().length, 1);
  await wait(5);
  await settle();
});

test('an open editor does nothing for the same name on another account', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  cookie = { id: 'id-other', name: 'ann' };
  await tab.auth.reloadMe();
  e.set(false, 'a', 'secret');
  await tab.hide();
  e.close();
  await settle();
  assert.deepEqual(keptIds(), []);
  assert.equal(puts().length, 0);
});

test('an older tab does not put its edit over a newer one from another tab', async () => {
  const one = await (await openTab()).edit();
  const two = await (await openTab()).edit();
  save = 'fail';
  one.set(true, 'a', 'old');
  two.set(true, 'a', 'new');
  await wait(5);
  await settle();
  assert.deepEqual(keptIds()[0]?.[1], ['a', 'new']);
});

test('text the server cleans reads the same as what was sent', async () => {
  const { printOf } = (await openTab()).desks;
  const of = (md: string) => printOf({ cols: 16, blocks: [block('a', md)] });
  assert.equal(of('hi\u200b there\n\n\n\nyou '), of('hi there\n\nyou'));
  assert.notEqual(of('hi there'), of('hi  there'));
});

const endless = AbortSignal.timeout;
async function hung(run: (timeUp: (name?: string) => void) => Promise<void>) {
  hanging = 0;
  let limits: AbortController[] = [];
  AbortSignal.timeout = (asked) => {
    assert.ok(asked >= 15_000 && asked < 16_000, String(asked));
    const limit = new AbortController();
    limits.push(limit);
    return limit.signal;
  };
  const timeUp = (name = 'TimeoutError') => {
    assert.equal(hanging, 1, 'one request has no answer yet');
    const over = limits;
    limits = [];
    over.forEach((limit) => limit.abort(new DOMException('no answer in time', name)));
    assert.equal(hanging, 0, 'a request that never answers has a time limit');
  };
  try {
    await run(timeUp);
  } finally {
    AbortSignal.timeout = endless;
  }
}

test('a save that never answers fails after its time, shows retry, and later saves and publish work', () =>
  hung(async (timeUp) => {
    const tab = await openTab();
    const e = await tab.edit();
    save = 'hang';
    e.set(true, 'a', 'b');
    await wait(5);
    assert.equal(e.desk.sending, true);
    timeUp();
    await settle();
    assert.deepEqual([e.desk.unsaved, e.desk.sending], [true, false]);
    save = 'ok';
    assert.equal(await e.desk.flush(), true);
    e.set(true, 'a', 'b', 'c');
    assert.equal(await e.desk.flush(), true);
    assert.deepEqual(idsOf(draft), ['a', 'b', 'c']);
    assert.deepEqual(keptIds(), []);
  }));

test('edits made while a save hangs wait as one save, and a press waits for the newest', () =>
  hung(async (timeUp) => {
    const e = await (await openTab()).edit();
    save = 'hang';
    e.set(true, 'a', 'b');
    await wait(5);
    save = 'ok';
    for (const id of ['c', 'd', 'e']) {
      e.set(true, 'a', id);
      await wait(5);
    }
    const pressed = e.desk.flush();
    e.set(true, 'a', 'f');
    await wait(5);
    timeUp();
    assert.equal(await pressed, true);
    assert.deepEqual(puts().map((c) => c.blocks), [['a', 'b'], ['a', 'f']]);
    assert.deepEqual(idsOf(draft), ['a', 'f']);
    assert.deepEqual([e.desk.unsaved, e.desk.sending], [false, false]);
  }));

test('an editor opened again behind a hung save saves once that one is given up', () =>
  hung(async (timeUp) => {
    const tab = await openTab();
    const first = await tab.edit();
    save = 'hang';
    first.set(true, 'a', 'b');
    await wait(5);
    first.close();
    save = 'ok';
    const again = await tab.edit();
    assert.deepEqual(again.desk.latest.current.map((b) => b.id), ['a', 'b']);
    again.set(true, 'a', 'b', 'c');
    const pressed = again.desk.flush();
    timeUp();
    assert.equal(await pressed, true);
    assert.deepEqual(idsOf(draft), ['a', 'b', 'c']);
  }));

test('a login that ended by itself keeps the edit for the same account only', async () => {
  for (const back of [ANN, BOB]) {
    disk.clear();
    draft = null;
    const { tab } = await failedEdit('a', 'mine');
    tab.auth.forgetMe();
    const guest = await openTab({ id: null, name: null } as never);
    await guest.auth.reloadMe();
    assert.equal(keptIds().length, 1);
    assert.equal(puts().length, 0);
    const again = await (await openTab(back)).edit();
    assert.deepEqual(again.desk.latest.current.map((b) => b.id), back === ANN ? ['a', 'mine'] : ['a']);
    assert.deepEqual(keptIds(), []);
    assert.equal(puts().length, back === ANN ? 1 : 0);
  }
});

type Tab = Awaited<ReturnType<typeof openTab>>;

async function logOut(tab: Tab) {
  const stopReal = globalThis.clearTimeout;
  mock.timers.enable({ apis: ['setTimeout'] });
  const stopMocked = globalThis.clearTimeout;
  globalThis.clearTimeout = ((timer) => {
    stopReal(timer);
    stopMocked(timer);
  }) as typeof clearTimeout;
  try {
    const done = tab.auth.logout();
    await settle();
    mock.timers.tick(5_000);
    await settle();
    return await done;
  } finally {
    mock.timers.reset();
  }
}

const loginEnds: Record<string, (tab: Tab) => Promise<void>> = {
  'was asked about again': async (tab) => void tab.auth.askWhoAfresh(),
  'ended by itself': async (tab) => tab.auth.forgetMe(),
  'was ended by a pressed log out': async (tab) => {
    save = 'fail';
    await logOut(tab);
    save = 'ok';
  }
};

async function leftBehind(end: (tab: Tab) => Promise<void>) {
  const tab = await openTab();
  const old = await tab.edit();
  old.set(false, 'a', 'old');
  await end(tab);
  old.close();
  await settle();
  cookie = ANN;
  await tab.auth.login('ann', 'password');
  await settle();
  calls = [];
  return { tab, old };
}

async function publishNew(tab: Tab) {
  const next = await tab.edit();
  next.set(false, 'a', 'new');
  assert.equal(await next.desk.flush(), true);
  await next.desk.goLive(async () => {
    live = draft ?? live;
    draft = null;
    return pageOf(live);
  });
  next.close();
  await settle();
  calls = [];
}

for (const [how, end] of Object.entries(loginEnds)) {
  test(`an editor left when the login ${how} never saves over what came after`, async () => {
    const { tab } = await leftBehind(end);
    await publishNew(tab);
    await tab.hide();
    assert.deepEqual(puts().map((c) => c.blocks), []);
    assert.equal(draft, null);
    assert.deepEqual(idsOf(live), ['a', 'new']);
  });
}

test('an edit left when the login ended waits on the device and is put back', async () => {
  const { tab } = await leftBehind(loginEnds['ended by itself']!);
  await tab.hide();
  assert.deepEqual(keptIds(), [['about-edit:id-ann:3', ['a', 'old']]]);
  const back = await tab.edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'old']);
  assert.deepEqual(idsOf(draft), ['a', 'old']);
  assert.deepEqual(keptIds(), []);
});

test('an edit a pressed log out dropped is not sent after the next login', async () => {
  const { tab } = await leftBehind(loginEnds['was ended by a pressed log out']!);
  await tab.hide();
  assert.equal(puts().length, 0);
  assert.equal(draft, null);
});

test('an edit a pressed log out dropped is not sent once its wait is over', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await leftBehind(loginEnds['was ended by a pressed log out']!);
  t.mock.timers.tick(700);
  await settle();
  assert.deepEqual(puts().map((c) => c.blocks), []);
  assert.equal(draft, null);
});

test('an edit left when the login ended is never sent for another account', async () => {
  const { tab } = await leftBehind(loginEnds['ended by itself']!);
  tab.auth.forgetMe();
  cookie = BOB;
  await tab.auth.login('bob', 'password');
  await settle();
  await tab.hide();
  assert.equal(puts().length, 0);
  assert.deepEqual(keptIds(), []);
});

test('an edit the device could not store is sent after the login is back', async () => {
  full = true;
  const { tab } = await leftBehind(loginEnds['ended by itself']!);
  await tab.hide();
  assert.deepEqual(idsOf(draft), ['a', 'old']);
});

test('an edit the device could not store never goes over what came after', async () => {
  full = true;
  const here = await leftBehind(loginEnds['ended by itself']!);
  await publishNew(here.tab);
  await here.tab.hide();
  assert.equal(puts().length, 0);
  assert.equal(draft, null);

  const elsewhere = await leftBehind(loginEnds['ended by itself']!);
  draft = doc('a', 'theirs');
  await elsewhere.tab.hide();
  assert.equal(puts().length, 0);
  assert.deepEqual(idsOf(draft), ['a', 'theirs']);
});

test('an edit the device could not store is put back, and is never sent beside or after a newer save', async () => {
  full = true;
  const { tab } = await leftBehind(loginEnds['ended by itself']!);
  const next = await tab.edit();
  held = [];
  next.set(false, 'a', 'new');
  const saved = next.desk.flush();
  await tab.hide();
  const go = held;
  held = null;
  go.forEach((run) => run());
  assert.equal(await saved, true);
  await settle();
  await tab.hide();
  assert.deepEqual(puts().map((c) => c.blocks), [['a', 'old'], ['a', 'new']]);
  assert.deepEqual(idsOf(draft), ['a', 'new']);
});

test('an edit made over a running save and left when the login ended never goes over what came after', async () => {
  full = true;
  const tab = await openTab();
  const old = await tab.edit();
  held = [];
  old.set(false, 'a', 'first');
  await tab.hide();
  old.set(false, 'a', 'old');
  tab.auth.forgetMe();
  old.close();
  await settle();
  const go = held;
  held = null;
  go.forEach((run) => run());
  await settle();
  await tab.auth.login('ann', 'password');
  await settle();
  await publishNew(tab);
  await tab.hide();
  assert.equal(puts().length, 0);
  assert.equal(draft, null);
});

test('a rename keeps the edit and leaves no copy under the old name', async () => {
  await failedEdit('a', 'mine');
  const back = await (await openTab({ id: 'id-ann', name: 'annie' })).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'mine']);
  assert.deepEqual(idsOf(draft), ['a', 'mine']);
  assert.deepEqual(keptIds(), []);
});

test('of copies kept under names the one of the current name is put back, and none is left', async () => {
  await failedEdit('a', 'mine');
  const { printOf } = (await openTab()).desks;
  const old = { by: 'x', base: printOf(doc('a')), sent: [], pubs: [] };
  disk.clear();
  disk.set('about-kept:id-ann:before', JSON.stringify({ ...old, ...doc('a', 'stranded') }));
  disk.set('about-kept:id-ann:ann', JSON.stringify({ ...old, ...doc('a', 'mine') }));
  await openTab({ id: null, name: null } as never);
  assert.equal(keptIds().length, 2);
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'mine']);
  assert.deepEqual([idsOf(draft), keptIds()], [['a', 'mine'], []]);
});

test('a kept edit ends 30 days after the last change', async () => {
  for (const [days, left] of [
    [29, 1],
    [31, 0]
  ] as const) {
    disk.clear();
    await failedEdit('a', 'mine');
    const kept = JSON.parse(disk.get('about-edit:id-ann:3')!) as object;
    disk.set('about-edit:id-ann:3', JSON.stringify({ ...kept, at: Date.now() - days * 86_400_000 }));
    await openTab({ id: null, name: null } as never);
    assert.equal(keptIds().length, left);
  }
});

test('an edit on top of one sent while hiding is still known after its save fails', async () => {
  for (const end of ['reload', 'leave', 'type'] as const) {
    disk.clear();
    draft = null;
    save = 'ok';
    const tab = await openTab();
    const e = await tab.edit();
    const line: (() => void)[] = [];
    held = line;
    e.set(true, 'a', 'x');
    await wait(5);
    e.set(false, 'a', 'x', 'y');
    await tab.hide();
    e.set(true, 'a', 'x', 'y', 'z');
    await wait(5);
    held = null;
    save = 'cut';
    line[0]!();
    await settle();
    line[1]!();
    await settle();
    await wait(20);
    assert.equal(e.desk.unsaved, true);
    save = 'ok';
    if (end === 'leave') e.close();
    if (end === 'type') e.set(true, 'a', 'x', 'y', 'z', 'w');
    await wait(10);
    await settle();
    const back = await (await openTab()).edit();
    const want = end === 'type' ? ['a', 'x', 'y', 'z', 'w'] : ['a', 'x', 'y', 'z'];
    assert.deepEqual(back.desk.latest.current.map((b) => b.id), want, end);
    assert.deepEqual(idsOf(draft), want, end);
  }
});

test('a press during a save also saves what was typed since', async () => {
  const e = await (await openTab()).edit();
  const line: (() => void)[] = [];
  held = line;
  e.set(true, 'a', 'b');
  await wait(5);
  const pressed = e.desk.flush();
  e.set(false, 'a', 'b', 'typed');
  held = null;
  line[0]!();
  assert.equal(await pressed, true);
  assert.deepEqual(idsOf(draft), ['a', 'b', 'typed']);
});

const pressedThenTyped = async (after: (e: Awaited<ReturnType<Awaited<ReturnType<typeof openTab>>['edit']>>, tab: Awaited<ReturnType<typeof openTab>>) => unknown = () => undefined, noRoom = false) => {
  const tab = await openTab();
  const e = await tab.edit();
  full = noRoom;
  const line: (() => void)[] = [];
  held = line;
  e.set(true, 'a', 'b');
  await wait(5);
  e.desk.finish(true);
  const saved = e.desk.flush(true);
  e.set(false, 'a', 'b', 'typed');
  await after(e, tab);
  held = null;
  line.splice(0).forEach((go) => go());
  assert.equal(await saved, true);
  return { tab, e };
};
const SLOW_LOGIN_MS = 900;
const goesOut = () => calls.filter((c) => !c.refused && (c.method === 'PUT' || c.url.endsWith('/publish'))).map((c) => `${c.method} ${c.blocks.join()}`);

test('what is typed after a press on publish is saved as the draft and not published', async () => {
  const { e } = await pressedThenTyped();
  assert.deepEqual([idsOf(draft), keptIds().map(([, ids]) => ids)], [['a', 'b'], [['a', 'b', 'typed']]]);
  await e.desk.goLive(apiPublish);
  assert.deepEqual([idsOf(live), e.desk.waits()], [['a', 'b'], true]);
  e.close();
  await settle();
  assert.deepEqual([idsOf(live), idsOf(draft), keptIds().length], [['a', 'b'], ['a', 'b', 'typed'], 0]);
  assert.deepEqual(goesOut(), ['PUT a,b', 'POST a,b', 'PUT a,b,typed']);
  const back = await (await openTab()).edit();
  assert.deepEqual([shows(back.desk), back.desk.changed], [['a', 'b', 'typed'], true]);
});

test('a press on publish with nothing typed after it saves and publishes once and leaves no copy', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'b');
  await wait(5);
  e.desk.finish(true);
  assert.equal(await e.desk.flush(true), true);
  await e.desk.goLive(apiPublish);
  e.close();
  await settle();
  assert.deepEqual([idsOf(live), draft, keptIds().length, calls.filter((c) => c.url.endsWith('/publish')).length], [['a', 'b'], null, 0, 1]);
});

test('what was typed after the press is at the next visit when the page ends right after the publish', async () => {
  for (const mode of ['ok', 'lost'] as const) {
    disk.clear();
    draft = null;
    live = doc('a');
    const { e } = await pressedThenTyped();
    publish = mode;
    save = 'cut';
    await e.desk.goLive(apiPublish).catch(() => undefined);
    await settle();
    assert.deepEqual([idsOf(live), draft, keptIds().map(([, ids]) => ids)], [['a', 'b'], null, [['a', 'b', 'typed']]], mode);
    publish = 'ok';
    save = 'ok';
    const back = await (await openTab()).edit();
    assert.deepEqual(shows(back.desk), ['a', 'b', 'typed'], mode);
    e.close();
    back.close();
    await settle();
    assert.deepEqual([idsOf(live), idsOf(draft)], [['a', 'b'], ['a', 'b', 'typed']], mode);
  }
});

test('a publish that fails after more was typed keeps what was typed and publishes nothing by itself', async () => {
  const { e } = await pressedThenTyped();
  publish = 'fail';
  await assert.rejects(e.desk.goLive(apiPublish));
  e.desk.stop('not published');
  await wait(800);
  await settle();
  assert.deepEqual([idsOf(live), idsOf(draft), shows(e.desk), e.desk.unsaved, e.desk.sending], [['a'], ['a', 'b', 'typed'], ['a', 'b', 'typed'], false, false]);
  publish = 'ok';
  e.desk.finish(true);
  assert.equal(await e.desk.flush(true), true);
  await e.desk.goLive(apiPublish);
  assert.deepEqual([idsOf(live), draft], [['a', 'b', 'typed'], null]);
});

test('a page hidden between the press and the publish keeps what was typed after the press', async () => {
  const { e, tab } = await pressedThenTyped((_, at) => at.hide());
  const { answer, free } = once();
  const pressed = e.desk.goLive(apiPublish).catch((err: Error) => err.message);
  await settle();
  await tab.hide();
  answer();
  await pressed;
  free();
  e.close();
  await settle();
  assert.equal(idsOf(live)!.includes('typed'), false);
  assert.deepEqual(shows((await (await openTab()).edit()).desk), ['a', 'b', 'typed']);
});

test('without room on the device what was typed after the press is saved and nothing goes live until the next press', async () => {
  const { e } = await pressedThenTyped(() => undefined, true);
  await assert.rejects(e.desk.goLive(apiPublish), /the draft changed since/);
  e.desk.stop('not published');
  await wait(800);
  await settle();
  assert.deepEqual([idsOf(live), idsOf(draft), e.desk.unsaved], [['a'], ['a', 'b', 'typed'], false]);
  e.desk.finish(true);
  assert.equal(await e.desk.flush(true), true);
  await e.desk.goLive(apiPublish);
  full = false;
  assert.deepEqual([idsOf(live), draft], [['a', 'b', 'typed'], null]);
});

test('an editor left and opened again during a slow publish keeps what was typed after the press', async () => {
  const { e, tab } = await pressedThenTyped();
  stalled = [];
  const pressed = e.desk.goLive(apiPublish);
  await settle();
  const line = stalled;
  e.close();
  const again = await tab.edit();
  save = 'fail';
  stalled = null;
  line.splice(0).forEach((go) => go());
  await pressed;
  await settle();
  save = 'ok';
  again.close();
  await wait(50);
  await settle();
  assert.deepEqual([idsOf(live), shows((await (await openTab()).edit()).desk)], [['a', 'b'], ['a', 'b', 'typed']]);
});

const neverSpins = (desk: object) => {
  const at = desk as { pressedScreen: () => unknown };
  const look = at.pressedScreen;
  let looks = 0;
  at.pressedScreen = () => {
    looks += 1;
    if (looks > 500) throw new Error('the press never lets the page breathe');
    return look.call(desk);
  };
};

for (const stuck of ['lands', 'is cut', 'fails'] as const)
  test(`a press with more typed after it waits for a stuck save and then publishes its page, the stuck save ${stuck}`, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    const line: (() => void)[] = [];
    held = line;
    e.set(true, 'a', 'b');
    await wait(5);
    e.set(false, 'a', 'b', 'c');
    if (stuck !== 'lands') save = stuck === 'fails' ? 'fail' : 'cut';
    await tab.hide();
    save = 'ok';
    assert.equal(line.length, 2);
    held = null;
    line[0]!();
    await settle();
    assert.deepEqual([idsOf(draft), e.desk.sending], [['a', 'b', 'c'], false]);
    neverSpins(e.desk);
    e.desk.finish(true);
    e.set(false, 'a', 'b', 'c', 'typed');
    let ended = false;
    const saved = e.desk.flush(true).finally(() => (ended = true));
    await wait(5);
    await settle();
    assert.equal(ended, false);
    line[1]!();
    assert.equal(await saved, true);
    await e.desk.goLive(apiPublish);
    assert.deepEqual(idsOf(live), ['a', 'b', 'c']);
    e.close();
    await settle();
    assert.deepEqual([idsOf(live), idsOf(draft), keptIds().length], [['a', 'b', 'c'], ['a', 'b', 'c', 'typed'], 0]);
    assert.equal(calls.filter((c) => c.url.endsWith('/publish')).length, 1);
  });

for (const stuck of ['lands', 'fails'] as const)
  test(`a press after a failed save waits for the one sent as the page was hidden and is saved all the same, that one ${stuck}`, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    const line: (() => void)[] = [];
    held = line;
    e.set(true, 'a', 'b');
    await wait(5);
    e.set(false, 'a', 'b', 'c');
    save = stuck === 'fails' ? 'fail' : 'ok';
    await tab.hide();
    save = 'fail';
    assert.equal(line.length, 2);
    held = null;
    line[0]!();
    await settle();
    save = 'ok';
    assert.deepEqual([e.desk.unsaved, e.desk.sending], [true, false]);
    neverSpins(e.desk);
    e.desk.finish(true);
    e.set(false, 'a', 'b', 'c', 'typed');
    const saved = e.desk.flush(true);
    await wait(5);
    await settle();
    line[1]!();
    assert.equal(await saved, true);
    await e.desk.goLive(apiPublish);
    assert.deepEqual(idsOf(live), ['a', 'b', 'c']);
  });

test('on a simulated clock a press during a slow publish of an editor left before waits for it and then publishes its page', async (t) => {
  const tab = await openTab();
  const first = await tab.edit();
  first.set(true, 'a', 'b');
  await wait(5);
  await settle();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  first.desk.finish(true);
  assert.equal(await first.desk.flush(true), true);
  stalled = [];
  const line = stalled;
  const slow = first.desk.goLive(apiPublish);
  await settle();
  assert.equal(line.length, 1);
  first.close();
  await settle();
  const opening = tab.edit();
  await pass(4000);
  const again = await opening;
  neverSpins(again.desk);
  again.desk.finish(true);
  again.set(false, 'a', 'b', 'typed');
  let ended = false;
  const saved = again.desk.flush(true).finally(() => (ended = true));
  await pass(700);
  await pass(14_000);
  assert.equal(ended, false);
  stalled = null;
  line.splice(0).forEach((go) => go());
  await slow;
  assert.equal(await saved, true);
  await again.desk.goLive(apiPublish);
  again.close();
  await pass(5000);
  assert.deepEqual([idsOf(live), idsOf(draft)], [['a', 'b'], ['a', 'b', 'typed']]);
});

test('what was typed after the press is not sent under another login', async () => {
  const { e } = await pressedThenTyped();
  cookie = OTHER_ANN;
  calls = [];
  await assert.rejects(e.desk.goLive(apiPublish), /not logged in/);
  e.desk.stop('not published: not logged in');
  e.close();
  await settle();
  assert.deepEqual(sentTo(), []);
});

test('a login check slower than the save wait still publishes the page of the press, and what was typed after it is saved behind it', async () => {
  const { e } = await pressedThenTyped();
  const { answer, free } = once();
  const pressed = e.desk.goLive(apiPublish);
  await wait(SLOW_LOGIN_MS);
  await settle();
  assert.deepEqual([goesOut(), idsOf(live), keptIds().map(([, ids]) => ids)], [['PUT a,b'], ['a'], [['a', 'b', 'typed']]]);
  answer();
  await pressed;
  free();
  e.close();
  await settle();
  assert.deepEqual(goesOut(), ['PUT a,b', 'POST a,b', 'PUT a,b,typed']);
  assert.deepEqual([idsOf(live), idsOf(draft), keptIds().length], [['a', 'b'], ['a', 'b', 'typed'], 0]);
  const back = await (await openTab()).edit();
  assert.deepEqual([shows(back.desk), back.desk.changed], [['a', 'b', 'typed'], true]);
});

test('words typed during a slow login check are saved behind the publish and are not in it', async () => {
  const { e } = await pressedThenTyped();
  const { answer, free } = once();
  const pressed = e.desk.goLive(apiPublish);
  await settle();
  e.set(false, 'a', 'b', 'typed', 'more');
  await wait(SLOW_LOGIN_MS);
  await settle();
  assert.deepEqual(goesOut(), ['PUT a,b']);
  answer();
  await pressed;
  free();
  e.close();
  await settle();
  assert.deepEqual(goesOut(), ['PUT a,b', 'POST a,b', 'PUT a,b,typed,more']);
});

test('a slow login check that is never answered publishes nothing and saves what was typed after the press', async () => {
  const { e } = await pressedThenTyped();
  let end = (): void => undefined;
  const free = askedWho((nth) => (nth === 1 ? new Promise((_, no) => (end = () => no(new DOMException('late', 'TimeoutError')))) : Promise.resolve(null)));
  const pressed = assert.rejects(e.desk.goLive(apiPublish), /no answer/);
  await wait(SLOW_LOGIN_MS);
  assert.deepEqual(goesOut(), ['PUT a,b']);
  end();
  await pressed;
  free();
  e.desk.stop('not published: no answer');
  await wait(SLOW_LOGIN_MS);
  await settle();
  assert.deepEqual([goesOut(), idsOf(live), idsOf(draft)], [['PUT a,b', 'PUT a,b,typed'], ['a'], ['a', 'b', 'typed']]);
});

test('when the device runs out of room during a slow login check nothing goes live and what was typed is saved', async () => {
  const { e } = await pressedThenTyped();
  const { answer, free } = once();
  const pressed = assert.rejects(e.desk.goLive(apiPublish), /the draft changed since/);
  await settle();
  full = true;
  e.set(false, 'a', 'b', 'typed', 'more');
  await wait(SLOW_LOGIN_MS);
  answer();
  await pressed;
  free();
  e.desk.stop('not published: the draft changed since');
  await wait(SLOW_LOGIN_MS);
  await settle();
  full = false;
  assert.deepEqual([goesOut(), idsOf(live), idsOf(draft)], [['PUT a,b', 'PUT a,b,typed,more'], ['a'], ['a', 'b', 'typed', 'more']]);
});

test('a pressed log out whose answer was never heard still clears the edit', async () => {
  const { tab } = await failedEdit('a', 'secret');
  save = 'fail';
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    if (url !== '/api/logout') return real(url, init);
    cookie = { id: null, name: null };
    return new Promise(() => undefined);
  }) as typeof fetch;
  void tab.auth.logout();
  await settle();
  globalThis.fetch = real;
  assert.equal(keptIds().length, 1);
  const closed = new Map(disk);
  tab.auth.forgetMe();
  assert.equal(keptIds().length, 0);
  for (const [key, value] of closed) disk.set(key, value);
  await openTab({ id: null, name: null } as never);
  assert.equal(keptIds().length, 0);
  assert.equal(disk.has('about-kept-leaving'), false);
});

test('a log out that did not go through keeps the edit and forgets the press', async () => {
  await failedEdit('a', 'mine');
  disk.set('about-kept-leaving', '1');
  await openTab();
  assert.equal(disk.has('about-kept-leaving'), false);
  assert.equal(keptIds().length, 1);
});

test('an edit kept after an unanswered log out stays when the login ends by itself', async () => {
  const { tab } = await failedEdit('a', 'before');
  save = 'fail';
  const { base, sent, whole, prints, cols } = keptText();
  const { by, blocks } = keptText();
  disk.set('about-kept:id-ann:ann', JSON.stringify({ by, blocks, cols, base: 'x', sent: [], pubs: [] }));
  disk.set('about-edit:id-ann:9', JSON.stringify({ v: 9, at: Date.now() + 3_600_000, later: true }));
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init?: RequestInit) => (url === '/api/logout' ? new Promise(() => undefined) : real(url, init))) as typeof fetch;
  void tab.auth.logout();
  await settle();
  globalThis.fetch = real;
  assert.equal(keptKeys().length, 3);
  await wait(3);
  disk.set('about-kept:id-ann:', JSON.stringify({ by: 'later', at: Date.now(), blocks: doc('a', 'after').blocks, cols, base, sent, whole, prints }));
  await openTab({ id: null, name: null } as never);
  assert.deepEqual(keptIds(), [['about-kept:id-ann:', ['a', 'after']]]);
  assert.deepEqual([disk.has('about-edit-leaving'), disk.has('about-kept-leaving')], [false, false]);
});

test('a copy another tab put back after an unanswered log out clears too', async () => {
  const { tab } = await failedEdit('a', 'secret');
  const other = await openTab();
  save = 'fail';
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init?: RequestInit) => (url === '/api/logout' ? new Promise(() => undefined) : real(url, init))) as typeof fetch;
  void tab.auth.logout();
  await settle();
  globalThis.fetch = real;
  save = 'fail';
  assert.deepEqual((await other.edit()).desk.latest.current.map((b) => b.id), ['a', 'secret']);
  assert.equal(keptIds().length, 1);
  await openTab({ id: null, name: null } as never);
  assert.deepEqual(keptIds(), []);
});

test('a newer edit under the same key does not get the time of the one before', async (t) => {
  const { printOf } = (await openTab()).desks;
  const older = (...ids: string[]) => disk.set('about-kept:id-ann:ann', JSON.stringify({ by: 'x', ...doc(...ids), base: printOf(doc('a')), sent: [], pubs: [] }));
  older('a', 'first');
  const e = await (await openTab()).edit();
  assert.deepEqual(e.desk.latest.current.map((b) => b.id), ['a', 'first']);
  assert.deepEqual(keptKeys(), []);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  older('a', 'first', 'second');
  t.mock.timers.tick(3);
  e.set(true, 'a', 'first');
  t.mock.timers.tick(1);
  older('a', 'first', 'third');
  await wait(5);
  await settle();
  assert.deepEqual(keptIds(), [['about-kept:id-ann:ann', ['a', 'first', 'third']]]);
});

test('an editor opened before the account id is known never writes over the kept edit', async () => {
  await failedEdit('a', 'mine');
  const real = globalThis.fetch;
  const tab = await openTab();
  tab.auth.forgetMe();
  globalThis.fetch = ((url: string, init?: RequestInit) => (url === '/api/me' ? Promise.resolve(says({ error: 'busy' }, 503)) : real(url, init))) as typeof fetch;
  await tab.auth.login('ann', 'password');
  await assert.rejects(tab.desks.openDesk('ann'), /could not open the editor/);
  assert.equal(keptIds().length, 1);
  globalThis.fetch = real;
  const back = await tab.edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'mine']);
});

async function loginAfterLostMe(who: typeof ANN, tab: Awaited<ReturnType<typeof openTab>>) {
  const real = globalThis.fetch;
  let release = () => undefined as void;
  const gate = new Promise<void>((go) => (release = go));
  globalThis.fetch = ((url: string, init?: RequestInit) => (url === '/api/me' ? Promise.resolve(says({ error: 'busy' }, 503)) : real(url, init))) as typeof fetch;
  await tab.auth.reloadMe();
  cookie = who;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url === '/api/me') await gate;
    return real(url, init);
  }) as typeof fetch;
  assert.equal(await tab.auth.login(who.name, 'password'), true);
  return () => {
    release();
    globalThis.fetch = real;
  };
}

test('an editor opened right after another account logs in never takes the edit of the account before', async () => {
  live = doc();
  const { tab, e } = await failedEdit('secret');
  assert.deepEqual(keptIds(), [['about-edit:id-ann:3', ['secret']]]);
  const ids = await tab.idsSeen();
  const release = await loginAfterLostMe(BOB, tab);
  e.close();
  try {
    const opened = tab.edit('bob');
    await settle();
    assert.deepEqual(ids, ['id-ann']);
    assert.equal(puts().length, 0);
    assert.equal(keptIds().length, 1);
    release();
    const bob = await opened;
    assert.deepEqual(ids, ['id-ann', 'id-bob']);
    assert.deepEqual(bob.desk.latest.current, []);
    assert.equal(bob.desk.changed, false);
    assert.equal(puts().length, 0);
    assert.equal(draft, null);
    assert.deepEqual(keptIds(), []);
  } finally {
    release();
  }
});

test('the same account logging in again keeps its id all along and gets its edit back', async () => {
  const { tab, e } = await failedEdit('a', 'mine');
  const ids = await tab.idsSeen();
  const release = await loginAfterLostMe(ANN, tab);
  e.close();
  try {
    const opened = tab.edit();
    await settle();
    release();
    const back = await opened;
    assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'mine']);
    assert.deepEqual(ids, ['id-ann']);
  } finally {
    release();
  }
});

test('an editor that opened before the new account id came files nothing under the old one and still saves', async () => {
  const tab = await openTab();
  const release = await loginAfterLostMe(BOB, tab);
  try {
    const bob = await tab.edit('bob');
    save = 'fail';
    bob.set(false, 'a', 'early');
    assert.deepEqual(keptIds(), []);
    release();
    await settle();
    bob.set(false, 'a', 'later');
    assert.deepEqual(keptIds(), [['about-edit:id-bob:3', ['a', 'later']]]);
    save = 'ok';
    assert.equal(await bob.desk.flush(true), true);
    assert.deepEqual(idsOf(draft), ['a', 'later']);
  } finally {
    release();
  }
});

for (const kept of ['with stamps', 'by the build before stamps'])
  for (const me of ['answers', 'is down'])
    test(`an edit kept ${kept} never reaches the account that has the name now, /api/me ${me}`, async () => {
      const { tab, e } = await failedEdit('a', 'secret');
      e.close();
      await settle();
      if (kept !== 'with stamps') {
        const { printOf } = tab.desks;
        disk.set('about-edit:id-ann:3', JSON.stringify({ by: 'x', at: Date.now(), ...doc('a', 'secret'), base: 'p:', sent: [], whole: [], prints: [`p:${printOf(doc('a'))}`] }));
      }
      cookie = { id: 'id-other', name: 'ann' };
      draft = null;
      save = 'ok';
      calls = [];
      const real = globalThis.fetch;
      if (me === 'is down') globalThis.fetch = ((url: string, init?: RequestInit) => (url === '/api/me' ? Promise.resolve(says({ error: 'busy' }, 503)) : real(url, init))) as typeof fetch;
      try {
        const other = await tab.edit('ann');
        assert.deepEqual(other.desk.latest.current.map((b) => b.id), ['a']);
        assert.equal(puts().length, 0);
        assert.equal(draft, null);
        globalThis.fetch = real;
        await tab.auth.reloadMe();
        assert.deepEqual(keptIds(), []);
      } finally {
        globalThis.fetch = real;
      }
    });

test('a clock that was ahead does not cost the edit', async () => {
  await failedEdit('a', 'mine');
  const kept = JSON.parse(disk.get('about-edit:id-ann:3')!) as object;
  disk.set('about-edit:id-ann:3', JSON.stringify({ ...kept, at: Date.now() + 365 * 86_400_000 }));
  await openTab({ id: null, name: null } as never);
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'mine']);
});

async function pressPublish(desk: import('../src/infra/about-desk.ts').AboutDesk, again = false) {
  const { finish, NOT_PUBLISHED, NOT_SAVED, notPublished } = await import('../src/infra/about-finish.ts');
  const { wireBlock } = await import('../src/infra/about-blocks.ts');
  const { api } = (await import(new URL(`../src/infra/api.ts?tab=k${tabs - 1}`, import.meta.url).href)) as typeof import('../src/infra/api.ts');
  const { draftMoved } = (await import(new URL(`../src/infra/about-desk.ts?tab=k${tabs - 1}`, import.meta.url).href)) as typeof import('../src/infra/about-desk.ts');
  const text = readFileSync(join(import.meta.dirname, '../src/shared-components/about/AboutEditor.tsx'), 'utf8');
  const part = (name: string) => text.match(new RegExp(`  const ${name} = async \\([^)]*\\) => \\{\\n[\\s\\S]*?\\n {2}\\};`))?.[0] ?? '';
  const seen = { closed: null as AboutPage | null, draft: false, status: '', wish: false };
  const world = {
    desk,
    finish,
    NOT_SAVED,
    UPLOAD_FAILED: 'upload failed',
    api,
    wireBlock,
    name: desk.name,
    keptPcols: desk.pcols,
    unsaved: desk.unsaved,
    published: { current: null },
    keepNotice: false,
    freePress: () => undefined,
    finger: { countNext: () => undefined },
    setRefusal: () => undefined,
    setStatus: () => undefined,
    wish: { current: null as unknown },
    lastLogin: () => '',
    draftMoved,
    NOT_PUBLISHED,
    notPublished,
    setFinishes: () => undefined,
    setTrying: () => undefined,
    setRead: () => undefined,
    heardOut: false,
    onClose: () => assert.fail('only the desk closes the editor')
  };
  const { stop, close } = desk;
  desk.stop = (why, press) => {
    seen.status = why;
    seen.wish = press !== undefined && (desk.unsaved || desk.sending);
    stop.call(desk, why, press);
  };
  desk.close = (page, left) => {
    Object.assign(seen, { closed: page, draft: left });
    close.call(desk, page, left);
  };
  const press = new Function(...Object.keys(world), `${part('flush')}\n${part('done').replace('(meant: FinishWord, again = false)', '(meant, again = false)')}\nreturn done(desk.changed ? 'publish' : 'done', ${again});`);
  await press(...Object.values(world));
  await settle();
  return seen;
}

test('publish refused by a draft saved elsewhere puts nothing live, and after undo puts live what is on the screen', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(true, 'a', 'ready');
  await wait(5);
  await settle();
  draft = doc('a', 'half', 'secret');
  age = 60_000;
  assert.equal((await pressPublish(e.desk)).closed, null);
  assert.deepEqual([idsOf(live), idsOf(draft)], [['a'], ['a', 'half', 'secret']]);
  assert.equal(await e.desk.flush(), false);
  gaveWayTo(e.desk, 'a', 'half', 'secret');
  await undone(e.desk);
  const seen = await pressPublish(e.desk);
  assert.deepEqual(idsOf(live), ['a', 'ready']);
  assert.deepEqual(seen.closed?.blocks.map((b) => b.id), ['a', 'ready']);
  assert.equal(draft, null);
});

test('a draft saved elsewhere between the save and the publish does not go live and is not lost', async () => {
  for (const known of [true, false]) {
    live = doc('a');
    draft = null;
    stamps = known;
    const e = await (await openTab()).edit();
    e.set(true, 'a', 'ready');
    await wait(5);
    await settle();
    onPublish = () => (draft = doc('a', 'half', 'secret'));
    const seen = await pressPublish(e.desk);
    assert.deepEqual(idsOf(live), known ? ['a'] : ['a', 'ready']);
    assert.deepEqual(idsOf(draft), known ? ['a', 'half', 'secret'] : null);
    onPublish = null;
    if (!known) continue;
    assert.deepEqual([seen.closed, e.desk.unsaved], [null, true]);
    age = 60_000;
    assert.equal(await e.desk.flush(), false);
    gaveWayTo(e.desk, 'a', 'half', 'secret');
    await undone(e.desk);
    await pressPublish(e.desk);
    assert.deepEqual(idsOf(live), ['a', 'ready']);
  }
});

test('nothing is published when the screen could not be saved', async () => {
  for (const mode of ['fail', 'cut', 'lost'] as const) {
    const tab = await openTab();
    live = doc('a');
    draft = null;
    save = 'ok';
    const e = await tab.edit();
    e.set(true, 'a', 'ready');
    await wait(5);
    await settle();
    draft = doc('a', 'half', 'secret');
    age = 60_000;
    calls = [];
    save = mode;
    const seen = await pressPublish(e.desk);
    assert.equal(calls.some((c) => c.url.endsWith('/publish')), false, mode);
    assert.deepEqual(idsOf(live), ['a'], mode);
    assert.deepEqual([seen.closed, seen.status, e.desk.unsaved, e.desk.sending], mode === 'lost' ? [null, 'not published', false, false] : [null, 'not saved', true, false], mode);
    save = 'ok';
    if (mode !== 'lost') assert.equal(await e.desk.flush(), false);
    gaveWayTo(e.desk, 'a', 'half', 'secret');
    await undone(e.desk);
    await pressPublish(e.desk);
    assert.deepEqual(idsOf(live), ['a', 'ready'], mode);
    e.close();
    await settle();
  }
});

test('a save stuck before a reload is refused when it arrives over newer ones', async () => {
  const e = await (await openTab()).edit();
  const line: (() => void)[] = [];
  held = line;
  e.set(true, 'a', 'stuck');
  await wait(5);
  held = null;
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'stuck']);
  back.set(true, 'a', 'stuck', 'newer');
  await wait(5);
  await settle();
  line[0]!();
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'stuck', 'newer']);
  await back.desk.goLive(apiPublish);
  assert.deepEqual(idsOf(live), ['a', 'stuck', 'newer']);
});

test('an edit is known again whatever the server did to its text', async () => {
  cleaned = (blocks) => blocks.map((b) => ({ ...b, md: b.md.slice(0, 1) }));
  const e = await (await openTab()).edit();
  save = 'lost';
  e.set(true, 'a', 'zalgo');
  await wait(5);
  await settle();
  save = 'fail';
  e.set(true, 'a', 'zalgo', 'next');
  await wait(5);
  await settle();
  save = 'ok';
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'zalgo', 'next']);
  assert.deepEqual(idsOf(draft), ['a', 'zalgo', 'next']);
});

test('a saved edit whose answer was lost is dropped without sending, and stays discarded', async () => {
  for (const discarded of [false, true]) {
    disk.clear();
    draft = null;
    save = 'lost';
    const e = await (await openTab()).edit();
    e.set(true, 'a', 'b');
    await wait(5);
    await settle();
    assert.equal(keptIds().length, 1);
    save = 'ok';
    if (discarded) draft = { ...live };
    calls = [];
    const back = await (await openTab()).edit();
    assert.deepEqual(back.desk.latest.current.map((b) => b.id), discarded ? ['a'] : ['a', 'b']);
    assert.equal(puts().length, 0);
    assert.deepEqual(keptIds(), discarded ? gaveWay('a', 'b') : []);
  }
});

test('a window that failed once does not undo a discard made in another, on leaving or hiding', async () => {
  for (const way of ['leave', 'hide'] as const) {
    disk.clear();
    draft = null;
    const { tab, e } = await failedEdit('a', 'mine');
    const other = await (await openTab()).edit();
    assert.deepEqual(idsOf(draft), ['a', 'mine']);
    other.set(true, 'a');
    await wait(5);
    await settle();
    if (way === 'leave') e.close();
    else await tab.hide();
    await settle();
    assert.deepEqual(idsOf(draft), ['a'], way);
  }
});

test('a fresh edit never goes over a save made elsewhere, before it or after it', async () => {
  for (const ms of [60_000, 0]) {
    draft = null;
    const e = await (await openTab()).edit();
    draft = doc('a', 'theirs');
    age = ms;
    e.set(true, 'a', 'mine');
    await wait(5);
    await settle();
    assert.deepEqual(idsOf(draft), ['a', 'theirs']);
    assert.equal(e.desk.unsaved, ms === 0);
    age = 60_000;
    if (ms === 0) assert.equal(await e.desk.flush(), false);
    gaveWayTo(e.desk, 'a', 'theirs');
    await undone(e.desk);
    assert.deepEqual(idsOf(draft), ['a', 'mine']);
    e.close();
    await settle();
  }
});

test('publish sends one save, also when one is still running, and shows no new state', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  const line: (() => void)[] = [];
  held = line;
  e.set(true, 'a', 'ready');
  await wait(5);
  const pressed = pressPublish(e.desk);
  await settle();
  held = null;
  line[0]!();
  await pressed;
  assert.equal(puts().length, 1);
  assert.deepEqual(idsOf(live), ['a', 'ready']);

  draft = doc('a', 'later');
  const next = await tab.edit();
  const states: unknown[] = [];
  next.desk.open({ changed: () => states.push([next.desk.sending, next.desk.unsaved, next.desk.changed]), saved: () => states.push('saved'), place: () => undefined, stopped: () => undefined });
  states.length = 0;
  calls = [];
  assert.equal(await next.desk.flush(true), true);
  assert.equal(puts().length, 1);
  assert.deepEqual([...new Set(states.map((s) => JSON.stringify(s)))], ['[false,false,true]']);
});

test('publish shows the live page when the same page was already published elsewhere', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(true, 'a', 'ready');
  await wait(5);
  await settle();
  live = draft!;
  draft = null;
  age = 60_000;
  const seen = await pressPublish(e.desk);
  assert.deepEqual(seen.closed?.blocks.map((b) => b.id), ['a', 'ready']);
});

test('done with nothing to publish leaves a draft saved elsewhere alone', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  draft = doc('a', 'half');
  calls = [];
  await pressPublish(e.desk);
  assert.deepEqual(calls, []);
  assert.deepEqual([idsOf(draft), idsOf(live)], [['a', 'half'], ['a']]);
});

test('publish in an editor of the account before sends nothing', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(true, 'a', 'secret');
  await wait(5);
  await settle();
  cookie = { id: 'id-new', name: 'ann' };
  await tab.auth.reloadMe();
  calls = [];
  const seen = await pressPublish(e.desk);
  assert.deepEqual(calls.filter((c) => c.method !== 'GET'), []);
  assert.equal(seen.closed, null);
});

const OTHER_ANN = { id: 'id-new', name: 'ann' };
const loggedInElsewhere = (change: 'in' | 'out') => {
  const [last = '0', out = '0'] = (disk.get('login-mark') ?? '0 0').split(' ');
  const now = `${Date.now()}.${++made}`;
  disk.set('login-mark', change === 'in' ? `${now} ${out}` : `${last} ${now}`);
};
const accountChanges: Record<string, { who: typeof cookie; mark?: 'in' | 'out' }> = {
  'another account in another tab': { who: BOB, mark: 'in' },
  'another account that nothing on the device tells of': { who: BOB },
  'another account that has the name now': { who: OTHER_ANN },
  'another account that has the name now, in another tab': { who: OTHER_ANN, mark: 'in' },
  'a log out in another tab': { who: { id: null, name: null }, mark: 'out' },
  'a login that ended by itself': { who: { id: null, name: null } }
};
const sentTo = () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url}`);

for (const [how, { who, mark: change }] of Object.entries(accountChanges)) {
  test(`a publish pressed while a save runs is never sent after ${how}`, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    answers = [];
    e.set(true, 'a', 'mine');
    await wait(5);
    await settle();
    const pressed = pressPublish(e.desk);
    await settle();
    cookie = who;
    if (change) loggedInElsewhere(change);
    calls = [];
    const go = answers;
    answers = null;
    go.forEach((run) => run());
    const seen = await pressed;
    await settle();
    assert.deepEqual([seen.closed, seen.status, sentTo(), idsOf(live)], [null, 'not published: not logged in', [], ['a']]);
    const { store } = (await import(new URL(`../src/infra/store.ts?tab=k${tabs - 1}`, import.meta.url).href)) as typeof import('../src/infra/store.ts');
    assert.deepEqual(store.get(tab.desks.unsentAtom), { name: 'ann', why: 'not published: not logged in' });
    e.close();
    await settle();
    assert.deepEqual(sentTo(), []);
  });
}

for (const [how, who, why] of [
  ['another login', BOB, 'not logged in'],
  ['a new name', { ...ANN, name: 'ann2' }, 'that is not your name']
] as const)
  test(`a publish whose own save is refused after ${how} is said on the page the editor left`, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    e.set(true, 'a', 'mine');
    await wait(5);
    await settle();
    cookie = who;
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (init?.method !== 'PUT') return real(url, init);
      calls.push({ method: 'PUT', url, keepalive: false, blocks: [], turn: {} });
      return says({ error: 'who you post as changed', code: 'post_as_changed' }, 409);
    }) as typeof fetch;
    calls = [];
    const seen = await pressPublish(e.desk);
    await settle();
    const { store } = (await import(new URL(`../src/infra/store.ts?tab=k${tabs - 1}`, import.meta.url).href)) as typeof import('../src/infra/store.ts');
    const said = store.get(tab.desks.unsentAtom);
    store.set(tab.desks.unsentAtom, null);
    e.close();
    await settle();
    globalThis.fetch = real;
    assert.deepEqual([seen.closed, seen.status, said], [null, `not published: ${why}`, { name: 'ann', why: `not published: ${why}` }]);
    assert.deepEqual([sentTo().filter((call) => call.startsWith('POST')), idsOf(live), idsOf(draft)], [[], ['a'], ['a', 'mine']]);
  });

test('a press on retry and on publish never goes over the draft of another account that has the name now', async () => {
  for (const change of [undefined, 'in'] as const) {
    draft = null;
    calls = [];
    disk.clear();
    const tab = await openTab();
    const e = await tab.edit();
    e.set(true, 'a', 'mine');
    await wait(5);
    await settle();
    cookie = OTHER_ANN;
    if (change) loggedInElsewhere(change);
    draft = doc('a', 'theirs');
    age = 60_000;
    e.set(false, 'a', 'mine', 'more');
    await pressPublish(e.desk);
    await e.desk.flush(true);
    await pressPublish(e.desk);
    e.close();
    await settle();
    assert.deepEqual([puts().length, calls.some((c) => c.url.endsWith('/publish')), idsOf(draft), idsOf(live)], [1, false, ['a', 'theirs'], ['a']], String(change));
  }
});

test('a publish waits for who is logged in, and is not sent when that is not answered', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'mine');
  assert.equal(await e.desk.flush(), true);
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => (url === '/api/me' ? says({ error: 'no' }, 503) : real(url, init))) as typeof fetch;
  calls = [];
  await assert.rejects(e.desk.goLive(apiPublish));
  globalThis.fetch = real;
  assert.deepEqual([sentTo(), idsOf(draft)], [[], ['a', 'mine']]);
  await e.desk.goLive(apiPublish);
  assert.deepEqual(idsOf(live), ['a', 'mine']);
});

test('after a login in another tab a save asks who it is first: the same account goes on, another one gets nothing', async () => {
  for (const who of [ANN, BOB, OTHER_ANN]) {
    draft = null;
    disk.clear();
    const e = await (await openTab()).edit();
    cookie = who;
    loggedInElsewhere('in');
    calls = [];
    e.set(true, 'a', 'mine');
    await wait(5);
    await settle();
    const preset = await e.desk.asOwner(async () => 'sent').catch(() => 'held');
    assert.deepEqual([puts().length, preset], who === ANN ? [1, 'sent'] : [0, 'held'], `${who.id} ${who.name}`);
    e.close();
    await settle();
  }
});

const askedWho = (run: (nth: number) => Promise<Response | null>) => {
  const real = globalThis.fetch;
  let nth = 0;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url !== '/api/me') return real(url, init);
    const said = says(cookie);
    return (await run(++nth)) ?? said;
  }) as typeof fetch;
  return () => void (globalThis.fetch = real);
};
const once = () => {
  let go: () => void = () => undefined;
  const free = askedWho((nth) => (nth === 1 ? new Promise((done) => (go = () => done(null))) : Promise.resolve(null)));
  return { answer: () => go(), free };
};
const theirsOnServer = () => {
  draft = doc('a', 'theirs');
  setMark('~theirs00000');
};

test('a publish after the own account got a new name elsewhere is not sent and leaves the account id alone', async () => {
  const tab = await openTab();
  await import(new URL(`../src/infra/atoms/profile-atoms.ts?tab=k${tabs - 1}`, import.meta.url).href);
  const e = await tab.edit();
  e.set(true, 'a', 'mine');
  assert.equal(await e.desk.flush(), true);
  const ids = await tab.idsSeen();
  cookie = { id: 'id-ann', name: 'annie' };
  calls = [];
  await assert.rejects(e.desk.goLive(apiPublish), /that is not your name/);
  await wait(50);
  await settle();
  assert.deepEqual([[...new Set(ids)], sentTo(), idsOf(draft)], [['id-ann'], [], ['a', 'mine']]);
});

for (const without of [false, true]) {
  test(`what is typed while a publish waits for who is logged in stays the newest, ${without ? 'without' : 'with'} room on the device`, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    e.set(true, 'a', 'one');
    assert.equal(await e.desk.flush(), true);
    const { answer, free } = once();
    const pressed = e.desk.goLive(apiPublish).then(
      () => 'published',
      (err: Error) => err.message
    );
    await settle();
    full = without;
    e.set(false, 'a', 'one', 'two');
    await tab.hide();
    assert.deepEqual([idsOf(draft), keptIds().length], without ? [['a', 'one', 'two'], 0] : [['a', 'one'], 1]);
    answer();
    const said = await pressed;
    await settle();
    free();
    full = false;
    assert.deepEqual([said, idsOf(live)], without ? ['the draft changed since', ['a']] : ['published', ['a', 'one']]);
    assert.deepEqual([idsOf(draft), e.desk.unsaved, keptIds().length], [['a', 'one', 'two'], false, 0]);
    e.close();
    await settle();
    assert.deepEqual(shows((await (await openTab()).edit()).desk), ['a', 'one', 'two']);
  });
}

test('an account that changes while the publish asks who is logged in is asked for again', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'mine');
  assert.equal(await e.desk.flush(), true);
  const { answer, free } = once();
  calls = [];
  const pressed = assert.rejects(e.desk.goLive(apiPublish), /not logged in/);
  await settle();
  cookie = OTHER_ANN;
  loggedInElsewhere('in');
  answer();
  await pressed;
  free();
  assert.deepEqual(sentTo(), []);
});

test('an editor opened before the account id is known works only for the account whose draft it read', async () => {
  for (const who of [ANN, OTHER_ANN]) {
    disk.clear();
    draft = null;
    live = doc('a');
    const tab = await openTab();
    loggedInElsewhere('in');
    const free = askedWho(() => new Promise(() => undefined));
    const e = await tab.edit();
    free();
    e.set(false, 'a', 'mine');
    cookie = who;
    if (who !== ANN) theirsOnServer();
    age = who === ANN ? null : 60_000;
    calls = [];
    await pressPublish(e.desk);
    e.close();
    await settle();
    assert.deepEqual([idsOf(draft), idsOf(live)], who === ANN ? [null, ['a', 'mine']] : [['a', 'theirs'], ['a']], who.id);
  }
});

test('discard, a preset and a read never touch another account that has the name now', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'mine');
  assert.equal(await e.desk.flush(), true);
  const now = await e.desk.readLive();
  cookie = OTHER_ANN;
  theirsOnServer();
  age = 60_000;
  calls = [];
  await assert.rejects(e.desk.readLive(), /not logged in/);
  e.desk.remember(true);
  e.desk.edit(now.page.blocks, 16, true, now);
  await wait(10);
  await settle();
  assert.deepEqual([puts().length, idsOf(draft)], [0, ['a', 'theirs']]);
  let sent = false;
  await assert.rejects(e.desk.asOwner(async () => (sent = true)), /not logged in/);
  assert.equal(sent, false);
});

test('an edit the device could not store does not wait for who is logged in when the page ends', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  loggedInElsewhere('in');
  const free = askedWho(() => new Promise(() => undefined));
  full = true;
  e.set(false, 'a', 'mine');
  await tab.hide();
  free();
  full = false;
  assert.deepEqual(idsOf(draft), ['a', 'mine']);
});

test('once the page knows of another account nothing is sent from the editor of the one before', async () => {
  for (const known of [true, false]) {
    disk.clear();
    draft = null;
    const tab = await openTab();
    if (!known) loggedInElsewhere('in');
    const free = known ? () => undefined : askedWho(() => new Promise(() => undefined));
    const e = await tab.edit();
    free();
    cookie = OTHER_ANN;
    await tab.auth.reloadMe();
    calls = [];
    e.set(false, 'a', 'mine');
    assert.equal(await e.desk.flush(), false);
    e.close();
    await tab.hide();
    assert.deepEqual([sentTo(), draft], [[], null], String(known));
  }
});

test('a late answer about who is logged in does not send a publish once the page knows of a log out', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(true, 'a', 'mine');
  assert.equal(await e.desk.flush(), true);
  const { answer, free } = once();
  calls = [];
  const pressed = assert.rejects(e.desk.goLive(apiPublish), /not logged in/);
  await settle();
  tab.auth.forgetMe();
  answer();
  await pressed;
  free();
  assert.deepEqual(sentTo(), []);
});

test('a preset holds the page of the press, not what is typed while it asks who is logged in', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'pressed');
  assert.equal(await e.desk.flush(), true);
  const text = readFileSync(join(import.meta.dirname, '../src/shared-components/about/AboutEditor.tsx'), 'utf8');
  const source = text.match(/ {2}const savePreset = [\s\S]*?\n {2}\};/)![0].replace('(i: number)', '(i)');
  const got: string[][] = [];
  const world = {
    desk: e.desk,
    api: { saveAboutPreset: async (_name: string, _slot: number, blocks: AboutBlock[]) => void got.push(blocks.map((b) => b.id)) },
    name: 'ann',
    latest: e.desk.latest,
    latestCols: e.desk.latestCols,
    wireBlock: (b: AboutBlock) => b,
    keptPcols: 3,
    setPresets: () => undefined,
    setPresetError: () => undefined,
    PRESET_NOT_SAVED: ''
  };
  const press = new Function(...Object.keys(world), `${source}; return savePreset;`)(...Object.values(world)) as (i: number) => void;
  const { answer, free } = once();
  press(0);
  await settle();
  e.set(false, 'a', 'later');
  answer();
  await settle();
  free();
  assert.deepEqual(got, [['a', 'pressed']]);
  e.close();
  await settle();
});

test('without room on the device a publish that a newer save overtook does not go over it', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(true, 'a', 'one');
  assert.equal(await e.desk.flush(), true);
  stalled = [];
  const pressed = assert.rejects(e.desk.goLive(apiPublish), /the draft changed since/);
  await settle();
  full = true;
  e.set(false, 'a', 'one', 'two');
  await tab.hide();
  const go = stalled;
  stalled = null;
  go.forEach((run) => run());
  await pressed;
  await settle();
  full = false;
  assert.deepEqual([idsOf(draft), idsOf(live)], [['a', 'one', 'two'], ['a']]);
});

test('after a publish that asked who is logged in a hidden page sends its newest edit ahead again', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(true, 'a', 'one');
  assert.equal(await e.desk.flush(), true);
  await e.desk.goLive(apiPublish);
  held = [];
  e.set(true, 'a', 'one', 'two');
  await wait(5);
  e.set(false, 'a', 'one', 'two', 'three');
  calls = [];
  await tab.hide();
  assert.deepEqual(puts().map((c) => c.blocks), [['a', 'one', 'two', 'three']]);
  const go = held;
  held = null;
  go.forEach((run) => run());
  await settle();
});

const typedAt = ['before the save is refused', 'during the first read', 'during the second read'];
for (const [steps, typed] of typedAt.entries()) {
  for (const way of ['by a link', 'by hiding the page', 'both ways'] as const) {
    test(`words typed ${typed} in an editor opened on an api without stamps are never lost, left ${way}`, async () => {
      for (let ends = 0; ends < 5; ends++) {
        const { tab, e, next } = await refusedOnNewApi('a', 'mine');
        for (let i = 0; i < steps; i++) await next();
        e.set(false, 'a', 'mine', 'newest');
        if (way !== 'by hiding the page') e.close();
        await settle();
        if (way !== 'by a link') await tab.hide();
        for (let i = 0; i < ends; i++) await next();
        const saved = idsOf(draft)?.includes('newest');
        held = null;
        reads = null;
        calls = [];
        const back = await (await openTab()).edit();
        assert.ok(saved || shows(back.desk).includes('newest') || back.desk.past.at(-1)?.blocks.some((b) => b.id === 'newest'), `the page ends after ${ends} answers`);
        assert.deepEqual([calls.some((c) => c.url.endsWith('/publish')), idsOf(live)], [false, ['a']]);
      }
    });
  }
}

async function refusedOnNewApi(...ids: string[]) {
  disk.clear();
  draft = null;
  live = doc('a');
  stamps = false;
  const tab = await openTab();
  const e = await tab.edit();
  stamps = true;
  held = [];
  e.set(true, ...ids);
  await wait(5);
  await settle();
  draft = doc('a', 'theirs');
  version();
  await wait(5);
  reads = [];
  const next = async () => {
    (held?.shift() ?? reads?.shift())?.();
    await settle();
  };
  return { tab, e, next };
}

for (const change of ['typed and undone', 'the grid size changed'] as const) {
  test(`an edit made while a save is refused stays on the device, ${change}`, async () => {
    for (let ends = 0; ends < 5; ends++) {
      const { e, next } = await refusedOnNewApi('a', 'mine');
      if (change === 'typed and undone') {
        e.set(false, 'a', 'mine', 'newest');
        const back = e.desk.step('undo')!;
        e.desk.edit(back.blocks, back.cols, false);
      } else {
        e.desk.remember(true);
        e.desk.edit(e.desk.latest.current, 32, false);
      }
      e.close();
      await settle();
      for (let i = 0; i < ends; i++) await next();
      const saved = idsOf(draft)?.includes('mine') && (change === 'typed and undone' || draft?.cols === 32);
      held = null;
      reads = null;
      const { desk } = await (await openTab()).edit();
      assert.ok(saved || (shows(desk).includes('mine') && (change === 'typed and undone' || desk.latestCols.current === 32)), `the page ends after ${ends} answers`);
    }
  });
}

test('a picture that lands while a save is refused is not lost when the next save fails', async () => {
  for (const mode of ['ok', 'cut', 'fail'] as const) {
    let land: (part: { file: number; video: boolean }) => void = () => undefined;
    const { e } = await refusedOnNewApi('a', 'mine');
    reads = null;
    const done = e.desk.carry('a', () => new Promise((go) => (land = go)));
    e.close();
    await settle();
    land({ file: 7, video: false });
    await settle();
    save = mode;
    const go = held;
    held = null;
    go?.forEach((run) => run());
    await done;
    await wait(20);
    await settle();
    save = 'ok';
    const { desk } = await (await openTab()).edit();
    await settle();
    assert.equal(desk.latest.current.find((b) => b.id === 'a')?.file, 7, mode);
  }
});

test('a publish is refused when the draft is no longer the one shown, and a press on retry shows that one', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'mine');
  assert.equal(await e.desk.flush(), true);
  draft = doc('a', 'theirs');
  age = 60_000;
  await assert.rejects(e.desk.goLive(apiPublish));
  assert.deepEqual([e.desk.unsaved, idsOf(live)], [true, ['a']]);
  assert.equal(await e.desk.flush(), false);
  gaveWayTo(e.desk, 'a', 'theirs');
  await undone(e.desk);
  await e.desk.goLive(apiPublish);
  assert.deepEqual(idsOf(live), ['a', 'mine']);
});

test('a publish whose answer was lost is known as this editor and can be pressed again', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'b');
  assert.equal(await e.desk.flush(), true);
  publish = 'lost';
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url.endsWith('/draft')) throw new TypeError('failed to fetch');
    return real(url, init);
  }) as typeof fetch;
  await assert.rejects(e.desk.goLive(apiPublish));
  globalThis.fetch = real;
  publish = 'ok';
  await e.desk.goLive(apiPublish);
  assert.deepEqual(idsOf(live), ['a', 'b']);
  e.set(true, 'a', 'b', 'c');
  assert.equal(await e.desk.flush(), true);
  assert.deepEqual(idsOf(draft), ['a', 'b', 'c']);
});

test('a publish whose answer was lost and that landed ends as published when the desk can ask', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'b');
  assert.equal(await e.desk.flush(), true);
  publish = 'lost';
  const page = await e.desk.goLive(apiPublish);
  assert.deepEqual([idsOf(live), page.changed, e.desk.unsaved], [['a', 'b'], false, false]);
  publish = 'ok';
  e.set(true, 'a', 'b', 'c');
  assert.equal(await e.desk.flush(), true);
  assert.deepEqual([idsOf(draft), idsOf(live)], [['a', 'b', 'c'], ['a', 'b']]);
});

test('an older api that knows no stamps keeps working, and so does the change to a newer one', async () => {
  stamps = false;
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'b');
  assert.equal(await e.desk.flush(), true);
  await failedEdit('a', 'b', 'c');
  const back = await (await openTab()).edit();
  assert.deepEqual(idsOf(draft), ['a', 'b', 'c']);
  stamps = true;
  back.set(true, 'a', 'b', 'c', 'd');
  assert.equal(await back.desk.flush(), true);
  assert.deepEqual(idsOf(draft), ['a', 'b', 'c', 'd']);
  back.set(true, 'a', 'e');
  assert.equal(await back.desk.flush(), true);
  assert.ok(puts().at(-1)!.turn.over);
});

test('a copy the build before stamps kept is still put back', async () => {
  const { printOf } = (await openTab()).desks;
  const old = { by: 'x', at: Date.now(), ...doc('a', 'mine'), base: printOf(doc('a')), sent: [], pubs: [printOf(doc('a'))] };
  disk.set('about-kept:id-ann:', JSON.stringify(old));
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'mine']);
  assert.deepEqual(idsOf(draft), ['a', 'mine']);
});

test('a stuck press never goes over a save made elsewhere after it', async () => {
  const { e } = await failedEdit('a', 'mine');
  const line: (() => void)[] = [];
  held = line;
  void e.desk.flush();
  await wait(35);
  draft = doc('a', 'after');
  age = 15;
  line.at(-1)!();
  held = null;
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'after']);
  assert.equal(e.desk.unsaved, true);
  age = 60_000;
  assert.equal(await e.desk.flush(), false);
  gaveWayTo(e.desk, 'a', 'after');
  await undone(e.desk);
  assert.deepEqual(idsOf(draft), ['a', 'mine']);
});

test('a draft saved elsewhere while the one before it is read is the one that is shown', async () => {
  const e = await (await openTab()).edit();
  draft = doc('a', 'before');
  age = 60_000;
  const line: (() => void)[] = (reads = []);
  await typed(e, 'a', 'mine');
  assert.equal(line.length, 1);
  reads = null;
  line[0]!();
  await settle();
  gaveWayTo(e.desk, 'a', 'before');
  draft = doc('a', 'after');
  await typed(e, 'a', 'before', 'mine');
  gaveWayTo(e.desk, 'a', 'after');
  await undone(e.desk);
  assert.deepEqual(idsOf(draft), ['a', 'before', 'mine']);
});

test('a press that had to wait its turn counts from the press', async () => {
  const { e } = await failedEdit('a', 'mine');
  const line: (() => void)[] = [];
  held = line;
  e.set(true, 'a', 'mine', 'more');
  await wait(5);
  const pressed = e.desk.flush();
  await wait(30);
  draft = doc('a', 'after');
  age = 15;
  line[0]!();
  held = null;
  assert.equal(await pressed, false);
  assert.deepEqual(idsOf(draft), ['a', 'after']);
  assert.equal(e.desk.unsaved, true);
});

test('an api that goes back to a build without stamps still puts the edit back', async () => {
  for (const landed of [false, true]) {
    disk.clear();
    draft = null;
    stamps = true;
    save = 'ok';
    const e = await (await openTab()).edit();
    if (landed) {
      stamps = false;
      save = 'lost';
      e.set(true, 'a', 'landed');
      await wait(5);
      await settle();
    }
    save = 'fail';
    e.set(true, 'a', 'mine');
    await wait(5);
    await settle();
    save = 'ok';
    stamps = false;
    const back = await (await openTab()).edit();
    assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'mine']);
    assert.deepEqual(idsOf(draft), ['a', 'mine']);
  }
});

test('a publish answered after a later save does not take the editor back', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(true, 'a', 'b');
  assert.equal(await e.desk.flush(), true);
  let answer = () => undefined as void;
  const live1 = e.desk.goLive(async (screen, turn) => {
    const page = await apiPublish(screen, turn);
    await new Promise<void>((go) => (answer = go));
    return page;
  });
  await settle();
  e.set(true, 'a', 'b', 'c');
  await tab.hide();
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'b', 'c']);
  answer();
  await live1;
  save = 'fail';
  e.set(true, 'a', 'b', 'c', 'd');
  await wait(5);
  await settle();
  save = 'ok';
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'b', 'c', 'd']);
});

test('discard after a publish that landed late goes to the page that is live', async () => {
  for (const when of ['before the press', 'after the press'] as const) {
    disk.clear();
    live = doc('a');
    draft = null;
    const e = await (await openTab()).edit();
    await typed(e, 'a', 'b');
    stalled = [];
    void e.desk.goLive(apiPublish).catch(() => undefined);
    await settle();
    const late = stalled;
    stalled = null;
    const land = () => late[0]!();
    if (when === 'before the press') land();
    await settle();
    await discard(e, when === 'after the press' ? land : undefined);
    await wait(5);
    await settle();
    assert.deepEqual([idsOf(live), idsOf(draft ?? live)], [['a', 'b'], ['a', 'b']], when);
  }
});

test('the code that keeps edits has no way to publish', () => {
  for (const file of ['about-desk.ts', 'about-kept.ts']) {
    const text = readFileSync(join(import.meta.dirname, '../src/infra', file), 'utf8');
    assert.doesNotMatch(text, /publish/i, file);
    assert.doesNotMatch(text, /\bfetch\(|sendBeacon|\brequest\(/, file);
  }
});

async function editedWhilePublishing() {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(true, 'a', 'ready');
  await wait(5);
  await settle();
  const line: (() => void)[] = [];
  stalled = line;
  calls = [];
  const pressed = pressPublish(e.desk);
  await settle();
  const sent = calls.filter((c) => c.url.endsWith('/publish'));
  assert.equal(sent.length, 1);
  calls = [];
  e.set(true, 'a', 'ready', 'more');
  await wait(5);
  await settle();
  const answer = async () => {
    stalled = null;
    line.forEach((go) => go());
    const seen = await pressed;
    await settle();
    return seen;
  };
  return { tab, e, answer, stamp: sent[0].turn.stamp! };
}

test('an edit made while publish runs is saved after it and kept on the device until then', async () => {
  const { e, answer } = await editedWhilePublishing();
  assert.equal(puts().length, 0);
  assert.deepEqual(keptIds()[0]?.[1], ['a', 'ready', 'more']);
  const seen = await answer();
  assert.deepEqual([idsOf(live), idsOf(draft)], [['a', 'ready'], ['a', 'ready', 'more']]);
  assert.equal(seen.draft, true);
  assert.equal(puts().length, 1);
  assert.deepEqual(keptIds(), []);
  e.close();
});

test('an edit still in its wait when publish is answered is saved and said', async () => {
  const { e, answer } = await editedWhilePublishing();
  e.set(false, 'a', 'ready', 'last');
  const seen = await answer();
  assert.deepEqual([idsOf(live), idsOf(draft)], [['a', 'ready'], ['a', 'ready', 'last']]);
  assert.equal(seen.draft, true);
  assert.deepEqual(keptIds(), []);
  e.close();
});

test('a publish with no edit since says no draft', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'ready');
  const seen = await pressPublish(e.desk);
  assert.deepEqual([idsOf(live), idsOf(draft), seen.draft], [['a', 'ready'], null, false]);
});

test('an edit made while publish runs is saved when the publish fails, and publish works again', async () => {
  const { e, answer } = await editedWhilePublishing();
  publish = 'fail';
  const seen = await answer();
  assert.deepEqual([seen.closed, seen.status], [null, 'not published: no']);
  assert.deepEqual([idsOf(live), idsOf(draft)], [['a'], ['a', 'ready', 'more']]);
  assert.deepEqual([e.desk.unsaved, e.desk.sending, keptIds().length], [false, false, 0]);
  publish = 'ok';
  await pressPublish(e.desk);
  assert.deepEqual(idsOf(live), ['a', 'ready', 'more']);
});

for (const name of ['TimeoutError', 'AbortError'])
  test(`a publish that never answers ends after its time, called ${name}, and the edit is saved`, () =>
    hung(async (timeUp) => {
      const e = await (await openTab()).edit();
      e.set(true, 'a', 'ready');
      await wait(5);
      publish = 'hang';
      calls = [];
      const pressed = pressPublish(e.desk);
      await settle();
      e.set(true, 'a', 'ready', 'more');
      await wait(5);
      assert.deepEqual([idsOf(draft), keptIds().length], [['a', 'ready'], 1]);
      timeUp(name);
      const seen = await pressed;
      await settle();
      assert.equal(seen.status, 'not published: no answer');
      assert.deepEqual([idsOf(draft), keptIds().length], [['a', 'ready', 'more'], 0]);
    }));

test('leaving or hiding the page while publish runs does not lose the edit', async () => {
  for (const way of ['leave', 'hide'] as const) {
    live = doc('a');
    draft = null;
    const { tab, e, answer } = await editedWhilePublishing();
    if (way === 'leave') e.close();
    else await tab.hide();
    await settle();
    assert.equal(keptIds().length, 1, way);
    await answer();
    assert.deepEqual([idsOf(live), idsOf(draft)], [['a', 'ready'], ['a', 'ready', 'more']], way);
    assert.deepEqual(keptIds(), [], way);
  }
});

test('a save sent ahead of its publish never undoes the press, and the edit is on the device until it is saved again', async () => {
  const { tab, answer } = await editedWhilePublishing();
  await tab.hide();
  await settle();
  assert.deepEqual([idsOf(draft), keptIds().length], [['a', 'ready', 'more'], 1]);
  save = 'fail';
  await answer();
  assert.deepEqual([idsOf(live), idsOf(draft)], [['a', 'ready'], null]);
  assert.deepEqual(keptIds()[0]?.[1], ['a', 'ready', 'more']);
  save = 'ok';
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'ready', 'more']);
  assert.deepEqual(idsOf(draft), ['a', 'ready', 'more']);
});

test('the copy stays while a publish runs, also when the save sent ahead is answered before the publish goes again', async () => {
  for (const known of [true, false]) {
    stamps = known;
    live = doc('a');
    draft = null;
    const { tab, answer } = await editedWhilePublishing();
    const slow: (() => void)[] = (answers = []);
    await tab.hide();
    assert.equal(slow.length, 1);
    slow.forEach((go) => go());
    answers = null;
    await settle();
    assert.deepEqual(keptIds()[0]?.[1], ['a', 'ready', 'more']);
    await answer();
    assert.deepEqual([idsOf(live), idsOf(draft), keptIds()], [['a', 'ready'], ['a', 'ready', 'more'], []]);
  }
});

test('with an api without stamps the edit comes back when the page dies right after its publish', async () => {
  stamps = false;
  const { tab } = await editedWhilePublishing();
  await tab.hide();
  live = doc('a', 'ready');
  draft = null;
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'ready', 'more']);
});

test('with an api without stamps an older save that lands after the one sent ahead does not lose the edit', async () => {
  stamps = false;
  const tab = await openTab();
  const e = await tab.edit();
  const line: (() => void)[] = [];
  held = line;
  e.set(false, 'a', 'one');
  await tab.hide();
  held = null;
  e.set(false, 'a', 'one', 'two');
  await tab.hide();
  assert.equal(puts().length, 2);
  assert.deepEqual(keptIds()[0]?.[1], ['a', 'one', 'two']);
  draft = doc('a', 'one');
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'one', 'two']);
});

test('an editor opened again behind a slow save or publish knows both as its own', async () => {
  for (const known of [true, false]) {
    for (const slow of ['save', 'publish'] as const) {
      stamps = known;
      live = doc('a');
      draft = null;
      const tab = await openTab();
      const e = await tab.edit();
      const line: (() => void)[] = [];
      if (slow === 'save') held = line;
      e.set(true, 'a', 'b');
      await wait(5);
      await settle();
      if (slow === 'publish') {
        stalled = line;
        void pressPublish(e.desk);
        await settle();
      }
      e.set(false, 'a', 'b', 'c');
      e.close();
      await settle();
      const two = await tab.edit();
      held = null;
      stalled = null;
      line.forEach((go) => go());
      await wait(30);
      await settle();
      assert.equal(two.desk.unsaved, false, slow);
      two.set(true, 'a', 'b', 'c', 'd');
      await wait(30);
      await settle();
      assert.deepEqual([idsOf(draft), two.desk.unsaved, keptIds()], [['a', 'b', 'c', 'd'], false, []], slow);
      two.close();
    }
  }
});

test('a save of an editor left behind never goes over one of the editor opened after it', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  const line: (() => void)[] = [];
  held = line;
  e.set(true, 'a', 'b');
  await wait(5);
  e.close();
  const two = await tab.edit();
  held = null;
  two.set(true, 'a', 'new');
  await tab.hide();
  const over = puts().at(-1)!.turn.over!;
  assert.ok(over.includes(puts()[0].turn.stamp!));
  draft = doc('a', 'new');
  setMark(puts().at(-1)!.turn.stamp!);
  line.forEach((go) => go());
  await wait(30);
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'new']);
});

test('a save never names more versions than the api takes', async () => {
  const tab = await openTab();
  for (let visit = 0; visit < 2; visit++) {
    const e = await tab.edit();
    save = 'fail';
    for (let i = 0; i < 60; i++) {
      e.set(true, 'a', `b${visit}${i}`);
      await wait(1);
      await settle();
    }
    e.close();
    await settle();
  }
  const most = Math.max(...puts().map((c) => c.turn.over?.length ?? 0));
  assert.ok(most > 40 && most <= 64, String(most));
  save = 'ok';
  assert.deepEqual((await tab.edit()).desk.latest.current.map((b) => b.id), ['a', 'b159']);
});

test('a refused publish is not sent again once the login ended', async () => {
  const { tab, answer } = await editedWhilePublishing();
  await tab.hide();
  await logOut(tab);
  cookie = ANN;
  await tab.auth.reloadMe();
  calls = [];
  await answer();
  assert.equal(calls.filter((c) => c.url.endsWith('/publish')).length, 0);
  assert.deepEqual(idsOf(live), ['a']);
});

test('time the computer slept counts for how old a press is', async () => {
  for (const told of [true, false]) {
    draft = null;
    age = null;
    clocked = told;
    serverNow = realNow;
    const e = await (await openTab()).edit();
    const line: (() => void)[] = [];
    held = line;
    e.set(true, 'a', 'b');
    await wait(5);
    draft = doc('a', 'theirs');
    version();
    age = 3_600_000;
    const real = Date.now;
    serverNow = () => realNow() + 7_200_000;
    Date.now = () => real() + 7_200_000;
    held = null;
    line.forEach((go) => go());
    await wait(5);
    await settle();
    Date.now = real;
    assert.deepEqual(idsOf(draft), ['a', 'theirs']);
  }
});

test('a publish that another device was faster than is refused and not sent again', async () => {
  const { answer } = await editedWhilePublishing();
  draft = doc('a', 'theirs');
  const seen = await answer();
  assert.equal(seen.closed, null);
  assert.deepEqual([idsOf(live), idsOf(draft)], [['a'], ['a', 'theirs']]);
  assert.equal(calls.filter((c) => c.url.endsWith('/publish')).length, 0);
});

test('an edit whose page closed while publish ran is put back on the next visit', async () => {
  const { stamp } = await editedWhilePublishing();
  live = draft!;
  draft = null;
  setMark(stamp);
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'ready', 'more']);
  assert.deepEqual([idsOf(live), idsOf(draft)], [['a', 'ready'], ['a', 'ready', 'more']]);
});

test('an edit waiting for publish is not sent once somebody else is signed in', async () => {
  for (const next of [null, BOB]) {
    live = doc('a');
    draft = null;
    const { tab, answer } = await editedWhilePublishing();
    await logOut(tab);
    if (next) {
      cookie = next;
      await tab.auth.reloadMe();
    }
    await answer();
    assert.equal(puts().length, 0);
    assert.deepEqual(keptIds(), []);
  }
});

for (const [how, end] of Object.entries(loginEnds)) {
  for (const back of ['before', 'after'] as const) {
    test(`an edit waiting for publish when the login ${how} is ${how.includes('pressed') ? 'dropped' : 'put back'}, the login back ${back} the answer`, async () => {
      const { tab, e, answer } = await editedWhilePublishing();
      await end(tab);
      e.close();
      await settle();
      const login = async () => {
        cookie = ANN;
        await tab.auth.login('ann', 'password');
        await settle();
      };
      if (back === 'before') await login();
      await answer();
      if (back === 'after') await login();
      await tab.hide();
      const pressed = how.includes('pressed');
      if (pressed) assert.equal(puts().length, 0);
      const next = await tab.edit();
      assert.deepEqual(next.desk.latest.current.map((b) => b.id), pressed ? ['a', 'ready'] : ['a', 'ready', 'more']);
      assert.deepEqual(idsOf(draft), pressed ? null : ['a', 'ready', 'more']);
      assert.deepEqual(keptIds(), []);
    });
  }
}

test('an edit left waiting for publish never goes over a draft saved elsewhere since', async () => {
  const { tab, e, answer } = await editedWhilePublishing();
  tab.auth.forgetMe();
  e.close();
  await settle();
  await tab.auth.login('ann', 'password');
  await settle();
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url.endsWith('/draft')) draft = doc('a', 'theirs');
    return real(url, init);
  }) as typeof fetch;
  await answer();
  globalThis.fetch = real;
  assert.equal(puts().length, 0);
  assert.deepEqual(idsOf(draft), ['a', 'theirs']);
});

test('an edit waiting for publish that the device could not store is sent once the login is back', async () => {
  full = true;
  const { tab, e, answer } = await editedWhilePublishing();
  tab.auth.forgetMe();
  e.close();
  await answer();
  assert.equal(puts().length, 0);
  await tab.auth.login('ann', 'password');
  await settle();
  await tab.hide();
  assert.deepEqual(idsOf(draft), ['a', 'ready', 'more']);
});

test('a draft waits while its save runs or has failed, and not once it is published', async () => {
  const { tab, e, answer } = await editedWhilePublishing();
  save = 'fail';
  await answer();
  assert.equal(e.desk.unsaved, true);
  assert.equal(await tab.desks.draftWaits('ann'), true);
  save = 'ok';
  assert.equal(await e.desk.flush(), true);
  assert.equal(await tab.desks.draftWaits('ann'), true);
  e.close();
  await pressPublish((await tab.edit()).desk);
  assert.equal(await tab.desks.draftWaits('ann'), false);
});

const letGo = async (line: (() => void)[]) => {
  line.splice(0).forEach((go) => go());
  await wait(5);
  await settle();
};

async function reopened(tab: Tab) {
  const drafts: (() => void)[] = [];
  reads = drafts;
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const again = tab.edit();
    await settle();
    assert.equal(drafts.length, 0);
    mock.timers.tick(4000);
    await settle();
    assert.equal(drafts.length, 1);
    return { drafts, again };
  } finally {
    mock.timers.reset();
  }
}

async function reopenedBehindSaves(edits: string[][]) {
  const tab = await openTab();
  const old = await tab.edit();
  const saves: (() => void)[] = [];
  held = saves;
  for (const ids of edits) {
    old.set(true, ...ids);
    await wait(5);
  }
  old.close();
  await settle();
  return { saves, ...(await reopened(tab)) };
}

const shownIn = (e: { desk: { latest: { current: AboutBlock[] } } }) => e.desk.latest.current.map((b) => b.id);

for (const stored of [true, false]) {
  test(`an editor opened again keeps edits saved while it read the draft, ${stored ? 'kept' : 'not kept'} on the device`, async () => {
    full = !stored;
    const { saves, drafts, again } = await reopenedBehindSaves([['a', 'one'], ['a', 'one', 'two']]);
    await letGo(saves);
    assert.deepEqual(idsOf(draft), ['a', 'one']);
    assert.equal(saves.length, 1);
    reads = null;
    held = null;
    await letGo(drafts);
    await letGo(saves);
    const back = await again;
    assert.deepEqual(shownIn(back), ['a', 'one', 'two']);
    back.set(true, ...shownIn(back), 'three');
    await wait(5);
    await settle();
    assert.deepEqual(idsOf(draft), ['a', 'one', 'two', 'three']);
    assert.deepEqual(keptIds(), []);
  });
}

test('an editor opened again behind a save on its way gives way to an older one made elsewhere', async () => {
  const tab = await openTab();
  const old = await tab.edit();
  draft = doc('a', 'theirs');
  age = 60_000;
  const saves: (() => void)[] = [];
  held = saves;
  old.set(true, 'a', 'mine');
  await wait(5);
  old.close();
  await settle();
  const { drafts, again } = await reopened(tab);
  reads = null;
  await letGo(drafts);
  held = null;
  await letGo(saves);
  const { desk } = await again;
  gaveWayTo(desk, 'a', 'theirs');
  assert.deepEqual(desk.past.map((snap) => snap.blocks.map((b) => b.id)), [['a', 'mine']]);
});

test('an editor opened again behind slow saves still shows a discard made elsewhere since', async () => {
  const { saves, drafts, again } = await reopenedBehindSaves([['a', 'one'], ['a', 'one', 'two']]);
  await letGo(saves);
  draft = null;
  age = 0;
  reads = null;
  held = null;
  await letGo(saves);
  await letGo(drafts);
  assert.deepEqual(shownIn(await again), ['a']);
  assert.equal(draft, null);
  assert.deepEqual(keptIds(), gaveWay('a', 'one', 'two'));
});

test('an editor opened again knows a repeated save another tab still has on its way', async () => {
  const one = await (await openTab()).edit();
  const saves: (() => void)[] = [];
  held = saves;
  one.set(true, 'a', 'one');
  await wait(5);
  const [first] = puts();
  draft = doc('a', 'one');
  setMark(first!.turn.stamp!);
  const copy = JSON.parse(disk.get('about-edit:id-ann:3')!) as { sent: string[]; whole: string[] };
  const repeat = 'repeat00';
  disk.set('about-edit:id-ann:3', JSON.stringify({ ...copy, sent: [...copy.sent, repeat], whole: [...copy.whole, repeat] }));
  held = null;
  const two = await (await openTab()).edit();
  assert.deepEqual(shownIn(two), ['a', 'one']);
  assert.deepEqual(keptIds(), []);
  draft = doc('a', 'one');
  setMark(repeat);
  two.set(true, 'a', 'one', 'two');
  await wait(5);
  await settle();
  assert.equal(two.desk.unsaved, false);
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  await letGo(saves);
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
});

for (const how of ['another account logs in', 'a pressed log out', 'the second read fails'] as const) {
  test(`an edit saved while the editor opens again stays with its account, ${how}`, async () => {
    const tab = await openTab();
    const old = await tab.edit();
    const saves: (() => void)[] = [];
    held = saves;
    old.set(true, 'a', 'one');
    await wait(5);
    old.set(true, 'a', 'one', 'two');
    old.close();
    await settle();
    const { drafts, again } = await reopened(tab);
    const ended = again.then(shownIn, () => 'failed');
    await letGo(saves);
    calls = [];
    if (how === 'another account logs in') {
      tab.auth.forgetMe();
      cookie = BOB;
      await tab.auth.login('bob', 'password');
    }
    if (how === 'a pressed log out') await logOut(tab);
    await settle();
    held = null;
    if (how === 'the second read fails') {
      const fetched = globalThis.fetch;
      let failed = 0;
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (!url.endsWith('/draft')) return fetched(url, init);
        failed += 1;
        throw new TypeError('failed to fetch');
      }) as typeof fetch;
      try {
        await letGo(saves);
        await letGo(drafts);
        assert.equal(await ended, 'failed');
        assert.ok(failed > 0);
      } finally {
        globalThis.fetch = fetched;
      }
      reads = null;
      assert.deepEqual(shownIn(await tab.edit()), ['a', 'one', 'two']);
      assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
      return;
    }
    reads = null;
    await letGo(drafts);
    const seen = await ended;
    assert.ok(!seen.includes('two'), String(seen));
    assert.deepEqual(puts(), []);
    assert.deepEqual(keptIds(), []);
    await letGo(saves);
  });
}

test('a copy whose time cannot be told or noted never keeps the editor from opening', async () => {
  for (const at of [undefined, Date.now() + 600_000]) {
    full = false;
    disk.clear();
    draft = null;
    await failedEdit('a', 'mine');
    const { at: _, typed: _typed, ...copy } = JSON.parse(disk.get('about-edit:id-ann:3')!) as { at: number; typed: unknown };
    disk.set('about-edit:id-ann:3', JSON.stringify({ ...copy, at }));
    draft = doc('a', 'theirs');
    full = true;
    const tab = await openTab();
    calls = [];
    const clock = Date.now;
    let ticks = 0;
    Date.now = () => clock() + ++ticks;
    try {
      const opened = tab.desks.openDesk('ann', () => calls.length < 20);
      const desk = await opened;
      assert.deepEqual([desk.latest.current.map((b) => b.id), desk.unsaved], [['a', 'mine'], true]);
    } finally {
      Date.now = clock;
    }
    assert.equal(calls.filter((c) => c.url.endsWith('/draft')).length, 1);
  }
});

async function typedOverQueued(change: (two: Awaited<ReturnType<Tab['edit']>>) => void) {
  const one = await openTab();
  const old = await one.edit();
  const saves: (() => void)[] = [];
  held = saves;
  old.set(true, 'a', 'one');
  await wait(5);
  old.set(true, 'a', 'one', 'two');
  await wait(5);
  const [first] = saves.splice(0);
  const two = await (await openTab()).edit();
  assert.deepEqual(shownIn(two), ['a', 'one', 'two']);
  const [second] = saves.splice(0);
  await wait(5);
  change(two);
  await wait(5);
  first!();
  await wait(5);
  await settle();
  const [queued] = saves.splice(0);
  return { two, saves, second: second!, queued: queued! };
}

for (const [what, want] of [
  ['typed', ['a', 'one', 'two', 'three']],
  ['discarded', ['a']]
] as const) {
  for (const then of ['stays open', 'is closed at once'] as const) {
    test(`what was ${what} last goes over an older edit another tab sends later, and the tab ${then}`, async () => {
      const { two, saves, second, queued } = await typedOverQueued((e) => e.set(true, ...want));
      queued();
      await wait(5);
      await settle();
      assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
      if (then === 'stays open') {
        held = null;
        second();
        await wait(5);
        await settle();
        await letGo(saves);
        assert.equal(two.desk.unsaved, false);
      } else {
        held = null;
        assert.deepEqual(shownIn(await (await openTab()).edit()), [...want]);
        await settle();
      }
      assert.deepEqual(idsOf(draft), [...want]);
      assert.deepEqual(keptIds(), []);
    });
  }
}

async function discardedOverQueued(retried: boolean) {
  disk.clear();
  live = doc('a');
  draft = null;
  save = 'ok';
  const two = await (await openTab()).edit();
  const old = await (await openTab()).edit();
  const saves: (() => void)[] = [];
  held = saves;
  old.set(true, 'a', 'one');
  await wait(5);
  old.set(true, 'a', 'one', 'two');
  await wait(5);
  const [first] = saves.splice(0);
  if (retried) save = 'cut';
  await discard(two);
  save = 'ok';
  let pressed: Promise<boolean> | null = null;
  if (retried) {
    await letGo(saves);
    assert.equal(two.desk.unsaved, true);
    pressed = two.desk.flush();
    await wait(5);
    await settle();
  }
  const [reset] = saves.splice(0);
  await letGo([first!]);
  await letGo(saves);
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  held = null;
  return { two, land: () => letGo([reset!]), pressed };
}

for (const press of ['discard', 'retry of a discard'] as const) {
  test(`a press on ${press} goes over an older edit another tab sends later`, async () => {
    const { two, land, pressed } = await discardedOverQueued(press !== 'discard');
    await land();
    if (pressed) assert.equal(await pressed, true);
    isDiscarded(two, 'a');
    assert.deepEqual(shownIn(await (await openTab()).edit()), ['a']);
  });

  test(`what another device saved after a press on ${press} stays, also behind an older edit of this one`, async () => {
    const { two, land, pressed } = await discardedOverQueued(press !== 'discard');
    draft = doc('a', 'theirs');
    setMark('phone-1');
    await land();
    if (pressed) assert.equal(await pressed, false);
    assert.deepEqual([idsOf(draft), two.desk.unsaved], [['a', 'theirs'], true]);
    assert.deepEqual(shownIn(await (await openTab()).edit()), ['a', 'theirs']);
  });
}

test('a press on retry in another tab after the typing is not gone over', async () => {
  const { e: old } = await failedEdit('a', 'one');
  const saves: (() => void)[] = [];
  held = saves;
  const two = await (await openTab()).edit();
  two.set(true, 'a', 'one', 'two');
  await wait(5);
  held = null;
  assert.equal(await old.desk.flush(), true);
  assert.deepEqual(idsOf(draft), ['a', 'one']);
  await letGo(saves);
  assert.deepEqual(idsOf(draft), ['a', 'one']);
  assert.equal(two.desk.unsaved, true);
  assert.equal(await two.desk.flush(), true);
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
});

test('what another device saved after the typing is not gone over, also behind an older edit of this one', async (t) => {
  clockOfWaits(t);
  const { two, second, queued } = await typedOverQueued((e) => e.set(true, 'a', 'one', 'two', 'three'));
  queued();
  await wait(5);
  draft = doc('a', 'theirs');
  setMark('phone-1');
  held = null;
  second();
  await wait(5);
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'theirs']);
  assert.equal(two.desk.unsaved, true);
  assert.deepEqual(shownIn(await (await openTab()).edit()), ['a', 'theirs']);
});

test('an older edit kept again after a newer one was saved is not taken for the last one typed', async () => {
  const one = await (await openTab()).edit();
  const saves: (() => void)[] = [];
  held = saves;
  one.set(true, 'a', 'one');
  await wait(5);
  one.set(true, 'a', 'one', 'two');
  await wait(5);
  const [first] = saves.splice(0);
  const two = await (await openTab()).edit();
  await letGo(saves);
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  const drafts: (() => void)[] = [];
  reads = drafts;
  const third = await openTab();
  const again = third.edit();
  await settle();
  reads = null;
  held = null;
  two.set(true, 'a', 'one', 'two', 'three');
  await wait(5);
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two', 'three']);
  held = saves;
  first!();
  await wait(5);
  await settle();
  assert.deepEqual(keptIds().map(([, ids]) => ids), [['a', 'one', 'two']]);
  held = null;
  await letGo(drafts);
  assert.deepEqual(shownIn(await again), ['a', 'one', 'two', 'three']);
  await letGo(saves);
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two', 'three']);
});

test('a press that waits for a save of its own is not gone over by what another tab typed before it', async () => {
  const old = await (await openTab()).edit();
  const saves: (() => void)[] = [];
  held = saves;
  old.set(true, 'a', 'one');
  await wait(5);
  old.set(true, 'a', 'one', 'two');
  await wait(5);
  const [first] = saves.splice(0);
  const other = await openTab();
  const two = await other.edit();
  const [second] = saves.splice(0);
  await wait(5);
  two.set(true, 'a', 'three');
  await wait(5);
  first!();
  await wait(5);
  await settle();
  const pressed = old.desk.flush();
  held = null;
  await letGo(saves.splice(0));
  assert.equal(await pressed, true);
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  second!();
  await wait(5);
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  assert.equal(two.desk.unsaved, true);
  await other.hide();
  assert.deepEqual(shownIn(await (await openTab()).edit()), ['a', 'one', 'two']);
});

for (const how of ['presses retry', 'types'] as const) {
  test(`who ${how} after the clock was set back is not gone over by what another tab typed before`, async (t) => {
    clockOfWaits(t);
    const real = Date.now;
    try {
      const two = await (await openTab()).edit();
      const { e: old } = await failedEdit('a', 'one');
      const saves: (() => void)[] = [];
      held = saves;
      two.set(true, 'a', 'two');
      await wait(5);
      Date.now = () => real() - 60_000;
      held = null;
      if (how === 'types') old.set(true, 'a', 'one', 'more');
      assert.equal(await old.desk.flush(), true);
      const want = how === 'types' ? ['a', 'one', 'more'] : ['a', 'one'];
      assert.deepEqual(idsOf(draft), want);
      await letGo(saves);
      assert.deepEqual(idsOf(draft), want);
      assert.equal(two.desk.unsaved, true);
      Date.now = () => real() + 1000;
      assert.deepEqual(shownIn(await (await openTab()).edit()), want);
      await settle();
      assert.deepEqual(idsOf(draft), want);
    } finally {
      Date.now = real;
    }
  });
}

test('a picture that lands after its editor was left is not gone over by the copy that editor was opened from', async () => {
  const { tab, e: old } = await failedEdit('a', 'one');
  const copy = disk.get('about-edit:id-ann:3')!;
  const two = await (await openTab()).edit();
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'one']);
  await wait(5);
  let landed: (got: { file: number } | null) => void = () => undefined;
  const part = { file: 7 };
  const run = two.desk.carry('one', () => new Promise((done) => (landed = done)));
  two.close();
  await settle();
  landed(part);
  await run;
  await settle();
  assert.equal(draft!.blocks[1]!.file, 7);
  old.close();
  await tab.hide();
  disk.set('about-edit:id-ann:3', copy);
  await settle();
  const back = await (await openTab()).edit();
  assert.equal(back.desk.latest.current[1]!.file, 7);
  await settle();
  assert.equal(draft!.blocks[1]!.file, 7);
});

test('what is typed after publish was pressed in another tab stays, however late that publish goes out', async () => {
  const one = await openTab();
  const old = await one.edit();
  const saves: (() => void)[] = [];
  held = saves;
  old.set(true, 'a', 'one');
  await wait(5);
  const two = await (await openTab()).edit();
  await wait(5);
  const [first, second] = saves.splice(0);
  const pressed = old.desk.flush(true);
  await wait(5);
  two.set(true, 'a', 'one', 'two');
  await wait(5);
  first!();
  assert.equal(await pressed, true);
  held = null;
  await old.desk.goLive((screen, turn) => apiPublish(screen, turn) as never);
  assert.deepEqual(idsOf(live), ['a', 'one']);
  second!();
  await wait(5);
  await settle();
  await letGo(saves);
  assert.equal(two.desk.unsaved, false);
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  assert.deepEqual(idsOf(live), ['a', 'one']);
});

const refusing: Record<string, () => void> = {
  'is full': () => {
    full = true;
  },
  'cannot be reached': () => {
    blocked = true;
  }
};

async function failedWithoutRoom(refuse: () => void, ...ids: string[]) {
  const tab = await openTab();
  const e = await tab.edit();
  refuse();
  save = 'fail';
  await typed(e, ...ids);
  await settle();
  assert.equal(e.desk.unsaved, true);
  assert.deepEqual(keptIds(), []);
  return { tab, e };
}

async function leaveBy(e: { close: () => void }) {
  e.close();
  await settle();
  save = 'ok';
  calls = [];
}

for (const [how, refuse] of Object.entries(refusing)) {
  test(`an edit whose save failed is there after leaving by a link while the storage ${how}`, async () => {
    const { tab, e } = await failedWithoutRoom(refuse, 'a', 'mine');
    await leaveBy(e);
    const back = await tab.edit();
    assert.deepEqual(shownIn(back), ['a', 'mine']);
    assert.deepEqual(idsOf(draft), ['a', 'mine']);
    back.close();
    await settle();
    assert.deepEqual(shownIn(await tab.edit()), ['a', 'mine']);
    await tab.hide();
    assert.equal(puts().length, 1);
  });
}

const olderCopy = async (tab: Tab, ids: string[], pad = '') => {
  const print = tab.desks.printOf(pageOf(live));
  const blocks = doc(...ids).blocks.map((b) => (b.id === ids.at(-1) ? { ...b, md: b.md + pad } : b));
  disk.set('about-kept:id-ann:', JSON.stringify({ by: 'older', at: Date.now() - 1000, blocks, cols: 16, base: print, sent: [], pubs: [print] }));
};

test('an older copy never comes back over an edit the device had no room for', async () => {
  const tab = await openTab();
  await olderCopy(tab, ['a', 'old']);
  full = true;
  save = 'fail';
  const e = await tab.edit();
  assert.deepEqual(shownIn(e), ['a', 'old']);
  await typed(e, 'a', 'old', 'new');
  await settle();
  assert.deepEqual(keptIds(), []);
  await leaveBy(e);
  assert.deepEqual(shownIn(await tab.edit()), ['a', 'old', 'new']);
  assert.deepEqual(idsOf(draft), ['a', 'old', 'new']);
});

test('older copies make room for the newest edit, which is there after a reload', async () => {
  const tab = await openTab();
  await olderCopy(tab, ['a', 'old'], 'x'.repeat(5000));
  room = used() + 200;
  save = 'fail';
  const e = await tab.edit();
  await typed(e, 'a', 'new');
  await settle();
  assert.deepEqual(keptIds(), [['about-edit:id-ann:3', ['a', 'new']]]);
  save = 'ok';
  assert.deepEqual(shownIn(await (await openTab()).edit()), ['a', 'new']);
  assert.deepEqual(idsOf(draft), ['a', 'new']);
});

test('a discard on a full device stays after leaving by a link', async () => {
  const { tab, e } = await failedWithoutRoom(refusing['is full']!, 'a', 'mine');
  const from = await e.desk.readLive();
  e.desk.edit(from.page.blocks, 16, true, from);
  await wait(5);
  await settle();
  await leaveBy(e);
  assert.deepEqual(shownIn(await tab.edit()), ['a']);
  await tab.hide();
  assert.deepEqual(idsOf(draft), ['a']);
});

test('an edit the device had no room for gives way to a draft saved later elsewhere', async (t) => {
  clockOfWaits(t);
  const { tab, e } = await failedWithoutRoom(refusing['is full']!, 'a', 'mine');
  await leaveBy(e);
  draft = doc('a', 'theirs');
  assert.deepEqual(shownIn(await tab.edit()), ['a', 'theirs']);
  await tab.hide();
  assert.deepEqual(idsOf(draft), ['a', 'theirs']);
  assert.equal(puts().length, 0);
});

test('the later of an edit held in this tab and one another tab stored is put back', async () => {
  for (const last of ['here', 'there'] as const) {
    disk.clear();
    draft = null;
    full = false;
    const there = await openTab();
    const other = await there.edit();
    const tab = await openTab();
    const e = await tab.edit();
    save = 'fail';
    const type = async (where: 'here' | 'there') => {
      full = where === 'here';
      await wait(3);
      if (where === 'here') await typed(e, 'a', 'here');
      else await typed(other, 'a', 'there');
      await settle();
    };
    await type(last === 'here' ? 'there' : 'here');
    await type(last);
    full = false;
    await leaveBy(e);
    assert.deepEqual(shownIn(await tab.edit()), ['a', last]);
    assert.deepEqual(idsOf(draft), ['a', last]);
  }
});

for (const [how, end] of Object.entries(loginEnds)) {
  for (const running of [true, false]) {
    test(`an edit held in the tab is only ever for its account, the login ${how}${running ? ' with a save running' : ''}`, async () => {
      const { tab, e } = await failedWithoutRoom(refusing['is full']!, 'a', 'mine');
      save = 'ok';
      calls = [];
      const saves: (() => void)[] = [];
      if (running) {
        held = saves;
        save = 'cut';
        void e.desk.flush();
        await settle();
        save = 'ok';
      }
      const mine = live;
      await end(tab);
      e.close();
      await settle();
      calls = [];
      cookie = BOB;
      live = doc('bobs');
      const fetched = globalThis.fetch;
      let failing = 2;
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (url === '/api/me' && failing-- > 0) throw new TypeError('failed to fetch');
        return fetched(url, init);
      }) as typeof fetch;
      try {
        await tab.auth.login('bob', 'password');
        await settle();
        await tab.auth.reloadMe();
        await settle();
        await tab.auth.reloadMe();
      } finally {
        globalThis.fetch = fetched;
      }
      held = null;
      await letGo(saves);
      const bobs = await tab.edit('bob');
      assert.deepEqual(shownIn(bobs), ['bobs']);
      await tab.hide();
      bobs.close();
      await settle();
      assert.deepEqual(puts(), []);
      cookie = ANN;
      live = mine;
      await tab.auth.login('ann', 'password');
      await settle();
      assert.deepEqual(shownIn(await tab.edit()), ['a']);
      assert.equal(draft, null);
    });
  }
}

test('an edit held in the tab is put back when its own login is back, and not after a pressed log out', async () => {
  for (const [how, want] of [['ended by itself', ['a', 'mine']], ['was ended by a pressed log out', ['a']]] as const) {
    full = false;
    draft = null;
    const { tab, e } = await failedWithoutRoom(refusing['is full']!, 'a', 'mine');
    await loginEnds[how]!(tab);
    await leaveBy(e);
    cookie = ANN;
    await tab.auth.login('ann', 'password');
    await settle();
    assert.deepEqual(shownIn(await tab.edit()), want);
    assert.deepEqual(idsOf(draft), want.length > 1 ? want : null);
  }
});

test('a log out pressed in another tab ends an edit held in this one', async () => {
  const { tab, e } = await failedWithoutRoom(refusing['is full']!, 'a', 'mine');
  await leaveBy(e);
  full = false;
  await (await openTab()).auth.logout();
  await tab.auth.reloadMe();
  cookie = ANN;
  await tab.auth.login('ann', 'password');
  await settle();
  assert.deepEqual(shownIn(await tab.edit()), ['a']);
  assert.equal(draft, null);
});

const clockFast = async (ms: number, work: () => Promise<unknown>) => {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    await work();
  } finally {
    Date.now = real;
  }
};

test('a clock that ran ahead and is corrected never puts an old edit over a newer draft', async (t) => {
  clockOfWaits(t);
  for (const ahead of [6000, 300_000, 3_600_000]) {
    disk.clear();
    draft = null;
    save = 'ok';
    serverNow = realNow;
    await clockFast(ahead, () => failedEdit('a', 'mine'));
    await wait(5);
    draft = doc('a', 'theirs');
    version();
    serverNow = () => realNow() + ahead / 2;
    calls = [];
    const { desk } = await (await openTab()).edit();
    assert.deepEqual([desk.latest.current.map((b) => b.id), idsOf(draft), keptIds()], [['a', 'theirs'], ['a', 'theirs'], gaveWay('a', 'mine')]);
    assert.equal(calls.filter((c) => c.method !== 'GET').length, 0);
  }
});

test('a clock that was wrong and is corrected never drops the newer edit without a word, and asks when the server clock may have gone back instead', async () => {
  for (const wrong of [6000, 3_600_000, -6000, -3_600_000]) {
    disk.clear();
    save = 'ok';
    serverNow = realNow;
    draft = doc('a', 'theirs');
    version();
    await wait(5);
    await clockFast(wrong, () => failedEdit('a', 'mine'));
    const text = JSON.parse(disk.get('about-edit:id-ann:3')!) as object;
    disk.set('about-edit:id-ann:3', JSON.stringify({ ...text, base: 'somebodyelse', own: {}, sent: [], whole: [] }));
    const { desk } = await (await openTab()).edit();
    await settle();
    const asks = wrong < 0;
    assert.deepEqual([wrong, shows(desk), desk.unsaved, desk.tells, idsOf(draft)], [wrong, ['a', asks ? 'mine' : 'theirs'], asks, !asks, ['a', 'theirs']]);
    if (asks) assert.equal(await desk.flush(), true);
    else await undone(desk);
    assert.deepEqual(idsOf(draft), ['a', 'mine']);
  }
});

const untold = {
  'the copy has only the time of the device': () => {
    const { typed: _, nth: _nth, ...copy } = JSON.parse(disk.get('about-edit:id-ann:3')!) as { typed: unknown; nth: unknown };
    disk.set('about-edit:id-ann:3', JSON.stringify(copy));
  },
  'the api does not say how old the draft is': () => {
    clocked = false;
  },
  'the api has no stamps': () => {
    stamps = false;
  },
  'the computer may have slept before the edit': () => {
    const copy = JSON.parse(disk.get('about-edit:id-ann:3')!) as { typed: { first: number } };
    disk.set('about-edit:id-ann:3', JSON.stringify({ ...copy, typed: { first: copy.typed.first, last: null } }));
  }
};
for (const [why, make] of Object.entries(untold))
  test(`an edit stays on retry and nothing is sent until a press when ${why}`, async () => {
    for (const way of ['retry', 'type', 'undo'] as const) {
      disk.clear();
      stamps = true;
      clocked = true;
      save = 'ok';
      draft = null;
      await failedEdit('a', 'mine');
      await wait(5);
      draft = doc('a', 'theirs');
      version();
      make();
      calls = [];
      for (let visit = 0; visit < 2; visit++) {
        const tab = await openTab();
        const e = await tab.edit();
        assert.deepEqual([e.desk.latest.current.map((b) => b.id), e.desk.unsaved, e.desk.sending], [['a', 'mine'], true, false]);
        await tab.hide();
        e.close();
        await settle();
        assert.deepEqual([idsOf(draft), keptIds().map(([, ids]) => ids)], [['a', 'theirs'], [['a', 'mine']]]);
      }
      const e = await (await openTab()).edit();
      assert.equal(calls.filter((c) => c.method !== 'GET').length, 0);
      await wait(5);
      if (way === 'retry') assert.equal(await e.desk.flush(), true);
      if (way === 'type') await typed(e, 'a', 'mine', 'more');
      if (way === 'undo') {
        const back = e.desk.step('undo')!;
        e.desk.edit(back.blocks, back.cols, true);
        await wait(5);
      }
      await settle();
      const end = { retry: ['a', 'mine'], type: ['a', 'mine', 'more'], undo: ['a', 'theirs'] }[way];
      assert.deepEqual([idsOf(draft), e.desk.unsaved, keptIds()], [end, false, []]);
    }
  });

test('opening the editor sends nothing but an edit of the version that is still there', async () => {
  for (const kept of ['none', 'older', 'same words', 'newer', 'nothing elsewhere'] as const) {
    disk.clear();
    draft = null;
    save = 'ok';
    age = null;
    if (kept !== 'none') await failedEdit('a', 'mine');
    await wait(5);
    if (kept !== 'none' && kept !== 'nothing elsewhere') draft = doc('a', kept === 'same words' ? 'mine' : 'theirs');
    if (kept === 'newer') age = 60_000;
    calls = [];
    const e = await (await openTab()).edit();
    await settle();
    e.close();
    await settle();
    assert.deepEqual([kept, calls.filter((c) => c.method !== 'GET').map((c) => c.blocks)], [kept, kept === 'nothing elsewhere' ? [['a', 'mine']] : []]);
  }
});

test('a picture that lands after an undecided edit was left keeps it undecided', async () => {
  await failedEdit('a', 'mine');
  untold['the copy has only the time of the device']();
  draft = doc('a', 'theirs');
  const tab = await openTab();
  const e = await tab.edit();
  let end: (part: { file: number; video: boolean }) => void = () => undefined;
  const done = e.desk.carry('mine', () => new Promise((go) => (end = go)));
  e.close();
  await settle();
  end({ file: 7, video: false });
  await done;
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'theirs']);
  const back = await (await openTab()).edit();
  assert.deepEqual([back.desk.latest.current.map((b) => [b.id, b.file]), back.desk.unsaved, idsOf(draft)], [[['a', 0], ['mine', 7]], true, ['a', 'theirs']]);
});

test('a copy is found only under the account id it was kept for', async () => {
  const kept = (await import('../src/infra/about-kept.ts')) as typeof import('../src/infra/about-kept.ts');
  await failedEdit('a', 'mine');
  const text = disk.get('about-edit:id-ann:3')!;
  for (const key of ['about-edit:id-bob:3', 'about-edit:id-bob:2', 'about-kept:id-bob:', 'about-kept:id-bob:ann', 'about-edit:id-ann2:3']) disk.set(key, text);
  assert.deepEqual(kept.keptOf('id-ann', 'ann').map((edit) => edit.key), ['about-edit:id-ann:3']);
  disk.delete('about-edit:id-ann:3');
  assert.deepEqual(kept.keptOf('id-ann', 'ann'), []);
  assert.deepEqual(kept.keptOf('id-carl', 'ann'), []);
});

test('a picture that lands in the open editor of an undecided edit keeps it undecided', async () => {
  await failedEdit('a', 'mine');
  untold['the copy has only the time of the device']();
  draft = doc('a', 'theirs');
  version();
  await wait(5);
  const { desks } = await openTab();
  const desk = await desks.openDesk('ann');
  const place = (id: string, part: { file?: number }) => desk.edit(desk.latest.current.map((b) => (b.id === id ? { ...b, ...part } : b)), 16, true);
  desk.open({ changed: () => undefined, saved: () => undefined, place, stopped: () => undefined });
  await desk.carry('mine', async () => ({ file: 7, video: false }));
  await wait(5);
  await settle();
  calls = [];
  const back = await (await openTab()).edit();
  assert.deepEqual([back.desk.latest.current.map((b) => [b.id, b.file]), back.desk.unsaved, idsOf(draft)], [[['a', 0], ['mine', 7]], true, ['a', 'theirs']]);
  assert.equal(calls.filter((c) => c.method !== 'GET').length, 0);
});

test('a press on the latest undecided edit ends the older ones, also when its save fails', async () => {
  for (const way of ['press', 'fails', 'full', 'rewritten', 'type'] as const) {
    disk.clear();
    save = 'ok';
    draft = null;
    await failedEdit('a', 'last');
    untold['the copy has only the time of the device']();
    const last = JSON.parse(disk.get('about-edit:id-ann:3')!) as { at: number };
    const older = { ...last, v: undefined, own: undefined, by: 'older', at: last.at - 1000, ...doc('a', 'first') };
    disk.set('about-kept:id-ann:', JSON.stringify(older));
    draft = doc('a', 'theirs');
    version();
    await wait(5);
    const e = await (await openTab()).edit();
    assert.deepEqual(e.desk.latest.current.map((b) => b.id), ['a', 'last']);
    if (way === 'rewritten') disk.set('about-kept:id-ann:', JSON.stringify({ ...older, at: older.at - 1000 }));
    full = way === 'full';
    save = way === 'press' ? 'ok' : 'cut';
    if (way === 'type') await typed(e, 'a', 'last', 'more');
    else assert.equal(await e.desk.flush(), way === 'press');
    full = false;
    assert.equal(disk.has('about-kept:id-ann:'), way === 'full' || way === 'rewritten', way);
    save = 'ok';
    if (way !== 'fails' && way !== 'type') continue;
    e.close();
    await settle();
    for (let visit = 0; visit < 2; visit++) {
      const back = await (await openTab()).edit();
      await settle();
      assert.deepEqual([back.desk.latest.current.map((b) => b.id), back.desk.unsaved, idsOf(draft)], [way === 'type' ? ['a', 'last', 'more'] : ['a', 'last'], false, way === 'type' ? ['a', 'last', 'more'] : ['a', 'last']]);
    }
  }
});

test('a saved press ends the older undecided copies, also when nothing could be stored at the press', async () => {
  for (const way of ['full', 'full and dated ahead', 'older copy in the slot'] as const) {
    disk.clear();
    save = 'ok';
    draft = null;
    await failedEdit('a', 'last');
    untold['the copy has only the time of the device']();
    const last = JSON.parse(disk.get('about-edit:id-ann:3')!) as { at: number };
    const past = { by: 'older', at: last.at - 1000, ...doc('a', 'first') };
    const under = { ...last, v: undefined, own: undefined };
    const ahead = way === 'full and dated ahead';
    if (way === 'full') disk.set('about-kept:id-ann:', JSON.stringify({ ...under, ...past }));
    else if (ahead) {
      disk.delete('about-edit:id-ann:3');
      disk.set('about-kept:id-ann:', JSON.stringify({ ...under, ...past, at: last.at + 3_600_000 }));
      disk.set('about-edit:id-ann:3', JSON.stringify({ ...last, at: last.at + 3_601_000 }));
    }
    else {
      disk.set('about-kept:id-ann:', JSON.stringify(under));
      disk.set('about-edit:id-ann:3', JSON.stringify({ ...last, ...past }));
    }
    draft = doc('a', 'theirs');
    version();
    await wait(5);
    full = ahead;
    const e = await (await openTab()).edit();
    assert.deepEqual([way, shownIn(e)], [way, ['a', 'last']]);
    full = way !== 'older copy in the slot';
    assert.equal(await e.desk.flush(), true);
    full = false;
    e.close();
    await settle();
    assert.deepEqual([way, keptIds()], [way, []]);
    const back = await (await openTab()).edit();
    assert.deepEqual([shownIn(back), back.desk.unsaved, idsOf(draft)], [['a', 'last'], false, ['a', 'last']]);
  }
});

test('an undecided edit stays on a full device through a picture, a failed press and an api without stamps', async () => {
  for (const [way, where] of ['picture', 'press', 'no stamps'].flatMap((one) => ['slot', 'future', 'v2', 'older key'].map((two) => [one, two]))) {
    disk.clear();
    stamps = true;
    save = 'ok';
    draft = null;
    await failedEdit('a', 'mine');
    untold['the copy has only the time of the device']();
    draft = doc('a', 'theirs');
    version();
    await wait(5);
    const slot = JSON.parse(disk.get('about-edit:id-ann:3')!);
    const { opened, ...rest } = slot;
    const copies: Record<string, [string, unknown]> = {
      slot: ['about-edit:id-ann:3', slot],
      future: ['about-edit:id-ann:3', { ...slot, at: Date.now() + 3_600_000 }],
      v2: ['about-edit:id-ann:2', { ...rest, v: 2, prints: [opened, ...slot.prints] }],
      'older key': ['about-kept:id-ann:', { ...slot, v: undefined, own: undefined }]
    };
    const [key, copy] = copies[where!]!;
    disk.delete('about-edit:id-ann:3');
    disk.set(key, JSON.stringify(copy));
    stamps = way !== 'no stamps';
    full = true;
    const { desks } = await openTab();
    const desk = await desks.openDesk('ann');
    const place = (id: string, part: { file?: number }) => desk.edit(desk.latest.current.map((b) => (b.id === id ? { ...b, ...part } : b)), 16, true);
    const close = desk.open({ changed: () => undefined, saved: () => undefined, place, stopped: () => undefined });
    save = 'cut';
    if (way === 'picture') await desk.carry('mine', async () => ({ file: 7, video: false }));
    if (way === 'press') assert.equal(await desk.flush(), false);
    await wait(5);
    assert.deepEqual([way, where, keptIds()], [way, where, [[key, ['a', 'mine']]]]);
    if (way === 'picture') assert.deepEqual([where, (await desks.openDesk('ann')).latest.current.map((b) => b.file)], [where, [0, 7]]);
    close();
    await settle();
    full = false;
    const back = await (await openTab()).edit();
    assert.deepEqual([way, where, shownIn(back), back.desk.unsaved, idsOf(draft)], [way, where, ['a', 'mine'], true, ['a', 'theirs']]);
    save = 'ok';
  }
});

test('a picture that lands on an undecided edit leaves the older copies on the device', async () => {
  await failedEdit('a', 'mine');
  untold['the copy has only the time of the device']();
  const slot = JSON.parse(disk.get('about-edit:id-ann:3')!) as { at: number };
  disk.set('about-kept:id-ann:', JSON.stringify({ ...slot, v: undefined, own: undefined, by: 'older', at: slot.at - 1000, base: 'p:old', ...doc('a', 'first') }));
  draft = doc('a', 'theirs');
  version();
  await wait(5);
  const e = await (await openTab()).edit();
  assert.deepEqual(shownIn(e), ['a', 'mine']);
  const done = e.desk.carry('mine', async () => ({ file: 7, video: false }));
  e.close();
  await done;
  await settle();
  assert.deepEqual(keptIds().map(([, ids]) => ids).sort(), [['a', 'first'], ['a', 'mine']]);
});

test('an edit put back from an older key on a full device does not come back once it is saved', async () => {
  for (const key of ['about-kept:id-ann:', 'about-edit:id-ann:2'] as const)
    for (const more of [false, true]) {
      disk.clear();
      full = false;
      save = 'ok';
      draft = null;
      await failedEdit('a', 'mine');
      untold['the copy has only the time of the device']();
      const { opened, ...slot } = JSON.parse(disk.get('about-edit:id-ann:3')!);
      disk.delete('about-edit:id-ann:3');
      disk.set(key, JSON.stringify({ ...slot, v: key.endsWith('2') ? 2 : undefined, prints: [opened, ...slot.prints] }));
      draft = doc('a', 'theirs');
      version();
      await wait(5);
      full = true;
      const tab = await openTab();
      const e = await tab.edit();
      save = 'cut';
      assert.equal(await e.desk.flush(), false);
      await leaveBy(e);
      const back = await tab.edit();
      await settle();
      if (more) await typed(back, 'a', 'mine', 'more');
      await settle();
      const end = more ? ['a', 'mine', 'more'] : ['a', 'mine'];
      assert.deepEqual([key, idsOf(draft), keptIds()], [key, end, []]);
      back.close();
      await settle();
      const later = await (await openTab()).edit();
      assert.deepEqual([key, shownIn(later), later.desk.unsaved], [key, end, false]);
    }
});

test('a typed edit on the device stays there when a later try to save it no longer fits', async () => {
  for (const way of ['press', 'leave'] as const) {
    disk.clear();
    room = Number.POSITIVE_INFINITY;
    save = 'fail';
    draft = null;
    const e = await (await openTab()).edit();
    await typed(e, 'a', 'mine');
    await settle();
    assert.deepEqual(keptIds(), [['about-edit:id-ann:3', ['a', 'mine']]]);
    room = used();
    if (way === 'press') assert.equal(await e.desk.flush(), false);
    else e.close();
    await settle();
    assert.deepEqual([way, keptIds()], [way, [['about-edit:id-ann:3', ['a', 'mine']]]]);
    room = Number.POSITIVE_INFINITY;
    save = 'ok';
    assert.deepEqual(shownIn(await (await openTab()).edit()), ['a', 'mine']);
  }
});

for (const other of ['older', 'older without a time', 'newer'] as const)
  test(`an ${other} copy on the device ${other === 'newer' ? 'stops' : 'does not stop'} the edit that is shown from saving by itself`, async () => {
    await failedEdit('a', 'first');
    const slot = JSON.parse(disk.get('about-edit:id-ann:3')!) as { at: number; nth?: number; typed?: unknown };
    delete slot.nth;
    if (other !== 'older') delete slot.typed;
    if (other === 'newer') Object.assign(slot, { at: slot.at + 5, base: 'elsewhere', opened: 'p:', prints: [], own: {}, sent: [], whole: [] });
    disk.set('about-edit:id-ann:3', JSON.stringify(slot));
    const print = (await openTab()).desks.printOf(doc('a'));
    const last = { by: 'older page', at: slot.at + (other === 'newer' ? -5 : 5), ...doc('a', 'last'), base: 'p:' + print, sent: [], whole: [], prints: ['p:' + print] };
    disk.set('about-kept:id-ann:', JSON.stringify(last));
    await wait(20);
    calls = [];
    const e = await (await openTab()).edit();
    await settle();
    if (other === 'newer') {
      assert.deepEqual([keptIds().some(([, ids]) => ids?.includes('first')), idsOf(draft)], [true, null]);
      return;
    }
    assert.deepEqual([shownIn(e), e.desk.unsaved, idsOf(draft), puts().length], [['a', 'last'], false, ['a', 'last'], 1]);
    e.close();
    await settle();
    assert.deepEqual(idsOf(draft), ['a', 'last']);
    const back = await (await openTab()).edit();
    if (other === 'older') assert.deepEqual([shownIn(back), back.desk.unsaved, keptIds()], [['a', 'last'], false, []]);
  });

for (const time of ['ahead of the clock', 'missing'] as const)
  test(`a copy of a page before stamps whose time is ${time} does not go over words kept on the device`, async () => {
    await failedEdit('a', 'last');
    const print = 'p:' + (await openTab()).desks.printOf(doc('a'));
    disk.set('about-kept:id-ann:', JSON.stringify({ by: 'older page', at: time === 'missing' ? undefined : Date.now() + 3_600_000, ...doc('a', 'stray'), base: print, sent: [], whole: [], prints: [print] }));
    await wait(5);
    const e = await (await openTab()).edit();
    await settle();
    assert.deepEqual([shownIn(e), idsOf(draft), puts().length], [['a', 'stray'], null, 0]);
    assert.deepEqual(keptIds().map(([, ids]) => ids).sort(), [['a', 'last'], ['a', 'stray']]);
  });

test('a copy with stamps whose time is ahead of the clock does not go over words kept on the device', async () => {
  await failedEdit('a', 'last');
  const slot = JSON.parse(disk.get('about-edit:id-ann:3')!);
  const { opened, nth: _, ...rest } = slot;
  disk.set('about-edit:id-ann:2', JSON.stringify({ ...rest, v: 2, by: 'older page', at: Date.now() + 3_600_000, ...doc('a', 'stray'), prints: [opened, ...slot.prints] }));
  await wait(5);
  calls = [];
  const e = await (await openTab()).edit();
  await settle();
  assert.deepEqual([shownIn(e), idsOf(draft), puts().length], [['a', 'stray'], null, 0]);
  assert.deepEqual(keptIds().map(([, ids]) => ids).sort(), [['a', 'last'], ['a', 'stray']]);
});

test('a tab whose save is refused because a second tab saved the same words shows them as saved', async () => {
  for (const other of ['same', 'more'] as const) {
    disk.clear();
    draft = null;
    const one = await (await openTab()).edit();
    held = [];
    one.set(true, 'a', 'mine');
    await wait(5);
    await settle();
    const [slow] = held!;
    held = null;
    const two = await (await openTab()).edit();
    await settle();
    if (other === 'more') await typed(two, 'a', 'mine', 'more');
    await settle();
    const end = other === 'more' ? ['a', 'mine', 'more'] : ['a', 'mine'];
    assert.deepEqual([shownIn(two), idsOf(draft)], [end, end]);
    slow!();
    await settle();
    assert.deepEqual([other, one.desk.unsaved, one.desk.sending, idsOf(draft)], [other, other === 'more', false, end]);
    await typed(one, 'a', 'mine', 'again');
    await settle();
    assert.deepEqual([one.desk.unsaved, idsOf(draft)], [false, ['a', 'mine', 'again']]);
  }
});

test('a picture that cannot be told from a newer draft lands in it when the text before it was saved', async () => {
  for (const saved of [true, false]) {
    disk.clear();
    stamps = false;
    save = 'ok';
    draft = null;
    const e = await (await openTab()).edit();
    save = saved ? 'ok' : 'cut';
    await typed(e, 'a', 'mine');
    save = 'ok';
    let end: (part: { file: number; video: boolean }) => void = () => undefined;
    const done = e.desk.carry('a', () => new Promise((go) => (end = go)));
    if (saved) e.close();
    await settle();
    draft = doc('a', 'theirs');
    if (!saved) e.close();
    end({ file: 7, video: false });
    await done;
    await settle();
    const back = await (await openTab()).edit();
    assert.deepEqual([back.desk.latest.current.map((b) => [b.id, b.file]), back.desk.unsaved], saved ? [[['a', 7], ['theirs', 0]], false] : [[['a', 7], ['mine', 0]], true]);
    assert.deepEqual(idsOf(draft), ['a', 'theirs']);
  }
});

test('a page set ahead whose answer has no version does not count as the last typing saved', async () => {
  stamps = false;
  const tab = await openTab();
  const e = await tab.edit();
  let end: (part: { file: number; video: boolean }) => void = () => undefined;
  const done = e.desk.carry('a', () => new Promise((go) => (end = go)));
  const line: (() => void)[] = [];
  held = line;
  e.set(true, 'a', 'one');
  await wait(5);
  held = null;
  e.set(false, 'a', 'one', 'two');
  await tab.hide();
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  save = 'cut';
  line.forEach((go) => go());
  await wait(5);
  await settle();
  e.close();
  await settle();
  draft = doc('a', 'theirs');
  save = 'ok';
  end({ file: 7, video: false });
  await done;
  await settle();
  const back = await (await openTab()).edit();
  assert.deepEqual([back.desk.latest.current.map((b) => b.id), back.desk.unsaved, idsOf(draft)], [['a', 'one', 'two'], true, ['a', 'theirs']]);
});

const shows = (desk: { latest: { current: AboutBlock[] } }) => desk.latest.current.map((b) => b.id);
const pageCopy = (at: number, ...ids: string[]) => ({ by: 'older', at, cols: 16, blocks: doc(...ids).blocks, base: 'beforestamp', sent: ['oldpage1-1'], whole: ['oldpage1-1'], prints: [] });
const olderKeeps = { 'about-kept:id-ann:': undefined, 'about-edit:id-ann:2': 2 };
const sharedKeep = { 'about-edit:id-ann:3': 3 };
const inForm = (v: number | undefined, copy: object) => JSON.stringify(v === 3 ? { v, out: '0', ...copy, opened: 'p:', own: {}, reset: false } : { v, ...copy });
const pastKey = 'about-past:id-ann';

for (const [key, v] of Object.entries({ ...olderKeeps, ...sharedKeep }))
  test(`an older text that cannot be dated never covers a newer one this device saved, kept under ${key}`, async () => {
    for (const way of ['saved', 'kept and saved at the next visit', 'saved without an answer', 'saved, then another device', 'dated ahead', 'the older page keeps it again'] as const) {
      disk.clear();
      save = 'ok';
      answers = null;
      draft = null;
      const e = await (await openTab()).edit();
      const older = inForm(v, pageCopy(way === 'dated ahead' ? Date.now() + 50 : Date.now() - 1000, 'a', 'older'));
      disk.set(key, older);
      if (way === 'dated ahead') await wait(60);
      if (way === 'kept and saved at the next visit') save = 'cut';
      if (way === 'saved without an answer') save = 'lost';
      await typed(e, 'a', 'newest');
      if (way === 'saved without an answer') save = 'cut';
      e.close();
      await settle();
      save = 'ok';
      if (way === 'the older page keeps it again') disk.set(key, older);
      if (way === 'saved, then another device') draft = doc('a', 'theirs');
      const end = way === 'saved, then another device' ? ['a', 'theirs'] : ['a', 'newest'];
      for (let visit = 0; visit < 3; visit++) {
        calls = [];
        const back = await (await openTab()).edit();
        await settle();
        assert.deepEqual([way, back.desk.latest.current.map((b) => b.id), back.desk.unsaved, idsOf(draft)], [way, end, false, end]);
        if (way !== 'kept and saved at the next visit') assert.equal(calls.filter((c) => c.method !== 'GET').length, 0);
        back.close();
        await settle();
        assert.deepEqual([way, keptIds()], [way, []]);
        if (way === 'the older page keeps it again') disk.set(key, older);
      }
      disk.delete(key);
      const last = await (await openTab()).edit();
      await typed(last, ...end, 'more');
      assert.deepEqual([idsOf(draft), keptIds()], [[...end, 'more'], []]);
    }
  });

for (const [key, v] of Object.entries({ ...olderKeeps, ...sharedKeep }))
  test(`an older text that cannot be dated and was not saved past is never dropped, kept under ${key}`, async () => {
    for (const way of ['typed after', 'typed while the save runs', 'typed on in the older page', 'saved on another device', 'the save failed'] as const) {
      if (way === 'the save failed' && v === 3) continue;
      disk.clear();
      save = 'ok';
      draft = null;
      const e = await (await openTab()).edit();
      const older = (...ids: string[]) => disk.set(key, inForm(v, pageCopy(Date.now(), ...ids)));
      if (way === 'typed on in the older page' || way === 'the save failed') older('a', 'older');
      if (way === 'typed while the save runs') held = [];
      if (way === 'the save failed') save = 'fail';
      if (way !== 'saved on another device') await typed(e, 'a', 'newest');
      if (way === 'the save failed') {
        assert.deepEqual(keptIds().map(([, ids]) => ids), [['a', 'older'], ['a', 'newest']]);
        e.close();
        await settle();
        continue;
      }
      if (way === 'saved on another device') draft = doc('a', 'newest');
      older('a', 'later');
      const go = held;
      held = null;
      go?.forEach((run) => run());
      await settle();
      e.close();
      await settle();
      for (let visit = 0; visit < 2; visit++) {
        calls = [];
        const back = await (await openTab()).edit();
        const listed = v === 3 && way !== 'saved on another device';
        assert.deepEqual([way, back.desk.latest.current.map((b) => b.id), back.desk.unsaved, idsOf(draft)], [way, ['a', 'later'], !listed, ['a', listed ? 'later' : 'newest']]);
        back.close();
        await settle();
        assert.equal(calls.filter((c) => c.method !== 'GET').length, listed && visit === 0 ? 1 : 0);
      }
    }
  });

for (const [key, v] of Object.entries(olderKeeps))
  test(`a text typed last in an older page and never saved is offered and outlives typing on, kept under ${key}`, async () => {
    for (const way of ['the newer save was not heard', 'the newer save was not heard by a build that notes nothing', 'the newer text waits to be saved'] as const)
      for (const heard of [true, false]) {
        disk.clear();
        draft = null;
        save = way === 'the newer text waits to be saved' ? 'cut' : 'lost';
        const e = await (await openTab()).edit();
        await typed(e, 'a', 'mine');
        await wait(5);
        save = 'cut';
        e.close();
        await settle();
        const own = JSON.parse(disk.get('about-edit:id-ann:3')!);
        if (way === 'the newer save was not heard by a build that notes nothing') disk.set('about-edit:id-ann:3', JSON.stringify({ ...own, past: undefined }));
        disk.set(key, JSON.stringify({ v, ...pageCopy(Date.now(), 'a', 'last') }));
        await wait(5);
        save = 'ok';
        const first = await (await openTab()).edit();
        const offered = way === 'the newer save was not heard';
        assert.deepEqual([way, shows(first.desk), first.desk.unsaved, idsOf(draft)], [way, ['a', offered ? 'last' : 'mine'], offered, ['a', 'mine']]);
        if (offered) {
          assert.deepEqual(idsOf({ cols: 16, blocks: first.desk.step('undo')!.blocks }), ['a', 'mine']);
          first.close();
          await settle();
          assert.deepEqual([idsOf(draft), keptIds()], [['a', 'mine'], [[key, ['a', 'last']]]]);
          continue;
        }
        save = heard ? 'ok' : 'lost';
        await typed(first, 'a', 'mine', 'more');
        assert.deepEqual([way, idsOf(draft)], [way, ['a', 'mine', 'more']]);
        save = 'cut';
        first.close();
        await settle();
        save = 'ok';
        const second = await (await openTab()).edit();
        assert.deepEqual([way, heard, shows(second.desk), second.desk.unsaved, idsOf(draft)], [way, heard, ['a', 'last'], true, ['a', 'mine', 'more']]);
        second.close();
        await settle();
      }
  });

for (const [key, v] of Object.entries({ ...olderKeeps, ...sharedKeep }))
  test(`an older text the server already held never covers what was typed after it, kept under ${key}`, async () => {
    for (const way of ['its own save landed', 'the draft has its words'] as const) {
      disk.clear();
      draft = doc('a', 'older');
      setMark(way === 'its own save landed' ? 'oldpage1-1' : 'somebody1');
      const older = inForm(v, pageCopy(Date.now() - 1000, 'a', 'older'));
      disk.set(key, older);
      const e = await (await openTab()).edit();
      assert.deepEqual([way, shows(e.desk), e.desk.unsaved, keptIds()], [way, ['a', 'older'], false, []]);
      await typed(e, 'a', 'newest');
      e.close();
      await settle();
      disk.set(key, older);
      const back = await (await openTab()).edit();
      assert.deepEqual([way, shows(back.desk), back.desk.unsaved, idsOf(draft)], [way, ['a', 'newest'], false, ['a', 'newest']]);
      back.close();
      await settle();
    }
  });

test('the list of copies saved past outlives an older page that clears the keys it does not know', async () => {
  const older = inForm(3, pageCopy(Date.now() - 1000, 'a', 'older'));
  const e = await (await openTab()).edit();
  disk.set('about-edit:id-ann:3', older);
  await typed(e, 'a', 'newest');
  e.close();
  await settle();
  for (const key of disk.keys()) if (key.startsWith('about-sent:') && key !== 'about-sent:id-ann') disk.delete(key);
  disk.set('about-edit:id-ann:3', older);
  const back = await (await openTab()).edit();
  assert.deepEqual([shows(back.desk), back.desk.unsaved], [['a', 'newest'], false]);
  back.close();
  await settle();
  disk.set('about-sent:id-ann:past', disk.get(pastKey)!);
  disk.delete(pastKey);
  disk.set('about-edit:id-ann:3', older);
  const moved = await (await openTab()).edit();
  assert.deepEqual([shows(moved.desk), moved.desk.unsaved], [['a', 'newest'], false]);
});

for (const beside of ['an older page', 'a lost press'] as const)
  test(`many letters typed in one go keep every older text known, with ${beside} next to a page of Dec 23`, async () => {
    const dec = inForm(3, pageCopy(Date.now() - 1000, 'a', 'december'));
    const other = beside === 'a lost press' ? 'about-edit:id-ann:pressed' : 'about-edit:id-ann:2';
    const e = await (await openTab()).edit();
    disk.set(other, inForm(beside === 'a lost press' ? 3 : 2, pageCopy(Date.now() - 2000, 'a', 'morning')));
    disk.set('about-edit:id-ann:3', dec);
    for (let n = 0; n < 60; n++) e.set(false, 'a', `newest${n}`);
    const { past } = JSON.parse(disk.get('about-edit:id-ann:3')!) as { past: string[] };
    assert.deepEqual([past.length, new Set(past).size], [2, 2]);
    await typed(e, 'a', 'newest');
    assert.deepEqual([...(JSON.parse(disk.get(pastKey)!) as { past: string[] }).past].sort(), [...past].sort());
    e.close();
    await settle();
    for (let visit = 0; visit < 2; visit++) {
      disk.set('about-edit:id-ann:3', dec);
      const back = await (await openTab()).edit();
      assert.deepEqual([shows(back.desk), back.desk.unsaved, idsOf(draft)], [['a', 'newest'], false, ['a', 'newest']]);
      back.close();
      await settle();
    }
  });

test('the full list of copies saved past drops the oldest of those not on the device', async () => {
  const tab = await openTab();
  await tab.edit();
  const kept = (await import(new URL(`../src/infra/about-kept.ts?tab=k${tabs - 1}`, import.meta.url).href)) as typeof import('../src/infra/about-kept.ts');
  disk.set('about-edit:id-ann:2', inForm(2, pageCopy(Date.now() - 1000, 'a', 'older')));
  const [lies] = kept.lyingBeside('id-ann');
  const names = Array.from({ length: 60 }, (_, i) => `m${i}`);
  disk.set(pastKey, JSON.stringify({ at: Date.now(), past: [lies, 'gone', 'gone', ...names.slice(0, 30)] }));
  kept.noteSavedPast('id-ann', names.slice(20));
  assert.deepEqual(kept.savedPast('id-ann'), [...names.slice(11), lies]);
  const back = await (await openTab()).edit();
  assert.deepEqual([shows(back.desk), back.desk.unsaved, keptIds()], [['a'], false, []]);
});

test('an older text stays known when a second tab types over the edit that knew it', async () => {
  const first = await (await openTab()).edit();
  const second = await (await openTab()).edit();
  const older = inForm(3, pageCopy(Date.now() - 1000, 'a', 'older'));
  disk.set('about-edit:id-ann:3', older);
  save = 'cut';
  await typed(first, 'a', 'mine');
  save = 'ok';
  await typed(second, 'a', 'newest');
  first.close();
  second.close();
  await settle();
  disk.set('about-edit:id-ann:3', older);
  const back = await (await openTab()).edit();
  assert.deepEqual([shows(back.desk), back.desk.unsaved], [['a', 'newest'], false]);
});

test('a running upload lands in the draft its block is in, and the text typed last in an older page is offered after it', async () => {
  const tab = await openTab();
  const first = await tab.edit();
  let end: (part: { file: number; video: boolean }) => void = () => undefined;
  save = 'lost';
  await typed(first, 'a', 'pic');
  const done = first.desk.carry('pic', () => new Promise((go) => (end = go)));
  save = 'cut';
  first.close();
  await settle();
  disk.set('about-kept:id-ann:', JSON.stringify(pageCopy(Date.now(), 'a', 'last')));
  await wait(3);
  save = 'ok';
  const desk = await tab.desks.openDesk('ann');
  const close = desk.open({ changed: () => undefined, saved: () => undefined, stopped: () => undefined, place: (id, part) => desk.edit(desk.latest.current.map((b) => (b.id === id ? { ...b, ...part } : b)), 16, true) });
  assert.deepEqual([shows(desk), desk.unsaved], [['a', 'pic'], false]);
  end({ file: 7, video: false });
  await done;
  await wait(5);
  await settle();
  assert.equal(draft!.blocks[1]!.file, 7);
  close();
  await settle();
  const back = await (await openTab()).edit();
  assert.deepEqual([shows(back.desk), back.desk.unsaved, idsOf(draft)], [['a', 'last'], true, ['a', 'pic']]);
});

test('a text nobody has seen outlives typing on, also when a picture lands in it in the older page', async () => {
  const e = await (await openTab()).edit();
  save = 'cut';
  await typed(e, 'a', 'mine');
  await wait(5);
  e.close();
  await settle();
  const copy = pageCopy(Date.now(), 'a', 'last');
  disk.set('about-kept:id-ann:', JSON.stringify(copy));
  await wait(3);
  save = 'ok';
  const back = await (await openTab()).edit();
  disk.set('about-kept:id-ann:', JSON.stringify({ ...copy, blocks: copy.blocks.map((b) => ({ ...b, file: 7 })) }));
  await typed(back, 'a', 'more');
  back.close();
  await settle();
  const last = await (await openTab()).edit();
  assert.deepEqual([shows(last.desk), last.desk.unsaved, idsOf(draft)], [['a', 'last'], true, ['a', 'more']]);
});

for (const [key, v] of Object.entries(olderKeeps))
  test(`a text typed last in an older page that nobody has seen is offered after a discard, kept under ${key}`, async () => {
    const e = await (await openTab()).edit();
    save = 'cut';
    await typed(e, 'a', 'mine');
    e.close();
    await settle();
    await wait(5);
    disk.set(key, inForm(v, pageCopy(Date.now(), 'a', 'last')));
    await wait(5);
    save = 'ok';
    const back = await (await openTab()).edit();
    assert.deepEqual([shows(back.desk), idsOf(draft)], [['a', 'mine'], ['a', 'mine']]);
    await discard(back);
    await wait(5);
    await settle();
    assert.deepEqual([shows(back.desk), idsOf(draft)], [['a'], ['a']]);
    back.close();
    await settle();
    const next = await (await openTab()).edit();
    assert.deepEqual([shows(next.desk), next.desk.unsaved, idsOf(draft)], [['a', 'last'], true, ['a']]);
  });

test('an older page whose own slow save lands last keeps what was typed after it', async () => {
  for (const saved of [true, false]) {
    disk.clear();
    const older = { ...pageCopy(Date.now() - 1000, 'a', 'one', 'two'), whole: ['oldpage1-2'], sent: ['oldpage1-1', 'oldpage1-2'] };
    save = 'ok';
    draft = null;
    const e = await (await openTab()).edit();
    disk.set('about-kept:id-ann:', JSON.stringify(older));
    save = saved ? 'ok' : 'cut';
    await typed(e, 'a', 'three');
    await wait(5);
    draft = doc('a', 'one');
    setMark('oldpage1-1');
    e.close();
    await settle();
    save = 'ok';
    disk.set('about-kept:id-ann:', JSON.stringify(older));
    const back = await (await openTab()).edit();
    await settle();
    assert.deepEqual([saved, shows(back.desk), back.desk.unsaved, idsOf(draft)], [saved, ['a', 'one', 'two'], !saved, saved ? ['a', 'one', 'two'] : ['a', 'one']]);
  }
});

test('an older text stays on offer when the newer one kept here was never saved', async () => {
  const e = await (await openTab()).edit();
  disk.set('about-kept:id-ann:', JSON.stringify(pageCopy(Date.now() - 1000, 'a', 'older')));
  save = 'cut';
  await typed(e, 'a', 'mine');
  await wait(5);
  e.close();
  await settle();
  save = 'ok';
  draft = doc('a', 'theirs');
  for (let visit = 0; visit < 2; visit++) {
    const back = await (await openTab()).edit();
    assert.deepEqual([shows(back.desk), back.desk.unsaved, idsOf(draft)], [['a', 'older'], true, ['a', 'theirs']]);
    back.close();
    await settle();
  }
});

test('an undecided text that was saved by a press or typed over does not come back from an older page', async () => {
  for (const way of ['press', 'type'] as const) {
    disk.clear();
    save = 'ok';
    draft = doc('a', 'theirs');
    const older = JSON.stringify(pageCopy(Date.now() - 1000, 'a', 'older'));
    disk.set('about-kept:id-ann:', older);
    const e = await (await openTab()).edit();
    assert.deepEqual([e.desk.latest.current.map((b) => b.id), e.desk.unsaved], [['a', 'older'], true]);
    await wait(5);
    if (way === 'press') assert.equal(await e.desk.flush(), true);
    await typed(e, 'a', 'newest');
    disk.set('about-kept:id-ann:', older);
    e.close();
    await settle();
    const back = await (await openTab()).edit();
    assert.deepEqual([way, back.desk.latest.current.map((b) => b.id), back.desk.unsaved, idsOf(draft), keptIds()], [way, ['a', 'newest'], false, ['a', 'newest'], []]);
  }
});

test('the list of copies saved past stays for its account only and ends with a log out', async () => {
  const kept = (await import('../src/infra/about-kept.ts')) as typeof import('../src/infra/about-kept.ts');
  const e = await (await openTab()).edit();
  disk.set('about-kept:id-ann:', JSON.stringify(pageCopy(Date.now() - 1000, 'a', 'older')));
  await typed(e, 'a', 'newest');
  assert.equal(kept.savedPast('id-ann').length, 1);
  assert.deepEqual([disk.get(pastKey)!.includes('older'), kept.savedPast('id-bob')], [false, []]);
  await openTab();
  assert.equal(disk.has(pastKey), true);
  await openTab(BOB);
  assert.equal(disk.has(pastKey), false);
  kept.noteSavedPast('id-ann', ['x']);
  await (await openTab()).auth.logout();
  assert.equal(disk.has(pastKey), false);
});

async function refusedEdit() {
  const tab = await openTab();
  const e = await tab.edit();
  held = [];
  await typed(e, 'a', 'mine');
  draft = doc('a', 'theirs');
  version();
  const go = held;
  held = null;
  go.forEach((run) => run());
  await settle();
  assert.deepEqual([e.desk.unsaved, idsOf(draft)], [true, ['a', 'theirs']]);
  await wait(5);
  return { tab, e };
}
const sentNow = () => calls.filter((c) => c.method !== 'GET').map((c) => c.blocks);

test('a press on retry that could not be sent gives way to a draft never shown here, also after a reload or a close', async () => {
  for (const way of ['reload', 'close', 'close and leave', 'two visits offline', 'press again', 'queued'] as const) {
    disk.clear();
    draft = null;
    save = 'ok';
    const { tab, e } = await refusedEdit();
    save = 'cut';
    if (way === 'queued') {
      const line: (() => void)[] = [];
      held = line;
      void e.desk.flush();
      await settle();
      held = null;
    } else assert.equal(await e.desk.flush(), false);
    if (way === 'press again') assert.equal(await e.desk.flush(), false);
    if (way !== 'reload' && way !== 'queued') await tab.hide();
    if (way === 'close and leave') e.close();
    await settle();
    if (way === 'two visits offline') {
      const off = await (await openTab()).edit();
      gaveWayTo(off.desk, 'a', 'theirs');
      off.desk.told();
      off.close();
      await settle();
    }
    assert.deepEqual([way, keptIds().map(([, ids]) => ids), idsOf(draft)], [way, [['a', 'mine']], ['a', 'theirs']]);
    calls = [];
    save = 'ok';
    const back = await (await openTab()).edit();
    await settle();
    assert.deepEqual([way, shows(back.desk), back.desk.unsaved, back.desk.tells, idsOf(draft), keptIds(), sentNow()], [way, ['a', 'theirs'], false, way !== 'two visits offline', ['a', 'theirs'], gaveWay('a', 'mine'), []]);
    await undone(back.desk);
    assert.deepEqual([way, idsOf(draft), back.desk.unsaved, keptIds()], [way, ['a', 'mine'], false, []]);
    assert.equal(calls.some((c) => c.url.endsWith('/publish')), false);
  }
});

test('a press that failed never goes over a newer draft on leaving, and the next visit tells the words', async () => {
  const { e } = await refusedEdit();
  save = 'cut';
  assert.equal(await e.desk.flush(), false);
  save = 'ok';
  e.close();
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'theirs']);
  const next = await openedAgain();
  assert.deepEqual([shows(next), next.tells, next.past.map((snap) => snap.blocks.map((b) => b.id))], [['a', 'theirs'], true, [['a', 'mine']]]);
});

test('what another device saves after the press stays, and the pressed text is one undo away', async (t) => {
  clockOfWaits(t);
  for (const end of ['undo', 'type', 'undo and redo'] as const)
    for (const left of ['closed', 'left with the network back'] as const) {
      disk.clear();
      draft = null;
      save = 'ok';
      const { e } = await refusedEdit();
      save = 'cut';
      assert.equal(await e.desk.flush(), false);
      await wait(5);
      draft = doc('a', 'later');
      version();
      if (left === 'left with the network back') save = 'ok';
      e.close();
      await settle();
      save = 'ok';
      assert.deepEqual([left, idsOf(draft)], [left, ['a', 'later']]);
      calls = [];
      for (let visit = 0; visit < 2; visit++) {
        const back = await (await openTab()).edit();
        assert.deepEqual([shows(back.desk), back.desk.unsaved, back.desk.past.length], [['a', 'later'], false, 1]);
        back.close();
        await settle();
      }
      assert.deepEqual([sentNow(), idsOf(draft)], [[], ['a', 'later']]);
      const { desk, set } = await (await openTab()).edit();
      const step = async (way: 'undo' | 'redo') => {
        const to = desk.step(way)!;
        desk.edit(to.blocks, to.cols, true);
        await wait(5);
        await settle();
      };
      if (end === 'type') await typed({ set }, 'a', 'later', 'more');
      else await step('undo');
      if (end === 'undo and redo') await step('redo');
      const want = { undo: ['a', 'mine'], type: ['a', 'later', 'more'], 'undo and redo': ['a', 'later'] }[end];
      assert.deepEqual([end, shows(desk), idsOf(draft), keptIds()], [end, want, want, []]);
      const last = (await (await openTab()).edit()).desk;
      assert.deepEqual([shows(last), last.past.length], [want, 0]);
    }
});

test('without a press a refused text older than the draft gives way and is one undo away, and so does what is typed after a press', async () => {
  const { e } = await refusedEdit();
  e.close();
  await settle();
  const none = await (await openTab()).edit();
  assert.deepEqual([shows(none.desk), none.desk.tells, none.desk.past.length, idsOf(draft), keptIds()], [['a', 'theirs'], true, 1, ['a', 'theirs'], gaveWay('a', 'mine')]);
  for (const later of [false, true]) {
    disk.clear();
    draft = null;
    save = 'ok';
    const two = await refusedEdit();
    save = 'cut';
    assert.equal(await two.e.desk.flush(), false);
    await typed(two.e, 'a', 'mine', 'more');
    await wait(5);
    if (later) draft = doc('a', 'later');
    version();
    two.e.close();
    await settle();
    save = 'ok';
    const back = await (await openTab()).edit();
    await settle();
    const want = ['a', later ? 'later' : 'theirs'];
    assert.deepEqual([shows(back.desk), idsOf(draft), back.desk.tells, keptIds()], [want, want, true, gaveWay('a', 'mine', 'more')]);
  }
});

test('a press whose time cannot be told is asked for again, not dropped', async () => {
  for (const why of ['slept', 'no time'] as const) {
    disk.clear();
    draft = null;
    save = 'ok';
    const { e } = await refusedEdit();
    save = 'cut';
    assert.equal(await e.desk.flush(), false);
    e.close();
    await settle();
    save = 'ok';
    const copy = JSON.parse(disk.get('about-edit:id-ann:3')!) as { typed: { first: number }; pressed: { at: number; typed: object } };
    const unsure = why === 'slept' ? { first: copy.typed.first, last: null } : null;
    disk.set('about-edit:id-ann:3', JSON.stringify({ ...copy, pressed: { at: copy.pressed.at, typed: unsure } }));
    calls = [];
    for (let visit = 0; visit < 2; visit++) {
      const back = await (await openTab()).edit();
      assert.deepEqual([why, shows(back.desk), back.desk.unsaved, sentNow()], [why, ['a', 'mine'], true, []]);
      back.close();
      await settle();
    }
    const last = await (await openTab()).edit();
    assert.equal(await last.desk.flush(), true);
    assert.deepEqual([idsOf(draft), keptIds()], [['a', 'mine'], []]);
  }
});

test('a press on retry of a discard gives way to a newer draft, also after a reload', async (t) => {
  clockOfWaits(t);
  const e = await (await openTab()).edit();
  await typed(e, 'a', 'mine');
  save = 'cut';
  const read = await e.desk.readLive();
  e.desk.edit(read.page.blocks, read.page.cols, true, read);
  await wait(5);
  await settle();
  draft = doc('a', 'theirs');
  version();
  await wait(5);
  assert.equal(await e.desk.flush(), false);
  save = 'ok';
  const back = await (await openTab()).edit();
  await settle();
  assert.deepEqual([shows(back.desk), idsOf(draft), keptIds()], [['a', 'theirs'], ['a', 'theirs'], []]);
});

test('a pressed text that lost to a later draft does not keep another tab from keeping its own', async (t) => {
  clockOfWaits(t);
  for (const way of ['press', 'no press'] as const) {
    disk.clear();
    draft = null;
    save = 'ok';
    clocked = false;
    const c = await (await openTab()).edit();
    clocked = true;
    const a = await (await openTab()).edit();
    save = 'cut';
    await typed(c, 'a', 'cc');
    await typed(a, 'a', 'aa');
    draft = doc('a', 'theirs');
    version();
    await wait(5);
    assert.equal(await a.desk.flush(), false);
    a.close();
    await settle();
    await wait(5);
    draft = doc('a', 'later');
    version();
    save = 'ok';
    const n = await (await openTab()).edit();
    assert.deepEqual([shows(n.desk), n.desk.past.length, keptIds()], [['a', 'later'], 1, [['about-edit:id-ann:pressed', ['a', 'aa']]]]);
    save = 'cut';
    if (way === 'press') assert.equal(await c.desk.flush(), false);
    c.close();
    await settle();
    assert.equal(keptIds().length, 2);
    save = 'ok';
    const back = await (await openTab()).edit();
    await settle();
    assert.deepEqual([way, shows(back.desk), back.desk.unsaved, idsOf(draft)], [way, ['a', 'cc'], true, ['a', 'later']]);
  }
});

test('a press while the save before it runs is told when that one is refused after leaving', async (t) => {
  const pass = stillClock(t);
  const e = await (await openTab()).edit();
  held = [];
  await typed(e, 'a', 'mine');
  pass(10);
  draft = doc('a', 'theirs');
  version();
  pass(10);
  void e.desk.flush();
  await settle();
  e.close();
  save = 'cut';
  const go = held;
  held = null;
  go.forEach((run) => run());
  await settle();
  save = 'ok';
  const back = await (await openTab()).edit();
  await settle();
  gaveWayTo(back.desk, 'a', 'theirs');
  await undone(back.desk);
  assert.deepEqual([shows(back.desk), idsOf(draft)], [['a', 'mine'], ['a', 'mine']]);
});

test('a text whose publish a later draft refused is one undo away after a reload', async () => {
  const e = await (await openTab()).edit();
  await typed(e, 'a', 'mine');
  await wait(5);
  assert.equal(await e.desk.flush(true), true);
  await wait(5);
  onPublish = () => {
    draft = doc('a', 'theirs');
    version();
  };
  await assert.rejects(e.desk.goLive((screen, turn) => apiPublish({ ...doc('a', 'mine'), cols: screen.cols }, turn)));
  onPublish = null;
  assert.equal(e.desk.unsaved, true);
  calls = [];
  const back = await (await openTab()).edit();
  assert.deepEqual([shows(back.desk), back.desk.unsaved, back.desk.past[0]?.blocks.map((b) => b.id), sentNow()], [['a', 'theirs'], false, ['a', 'mine'], []]);
});

test('what is typed while the editor looks whether its refused save is there stays on the device', async () => {
  const one = await (await openTab()).edit();
  held = [];
  await typed(one, 'a', 'mine');
  const [slow] = held;
  held = null;
  await (await openTab()).edit();
  await settle();
  const line: (() => void)[] = [];
  reads = line;
  slow!();
  await settle();
  for (let read = 0; read < 2; read++) {
    assert.equal(line.length, 1);
    if (read === 1) {
      one.set(false, 'a', 'mine', 'newest');
      save = 'cut';
      reads = null;
    }
    line.shift()!();
    await settle();
  }
  assert.deepEqual(keptIds().map(([, ids]) => ids), [['a', 'mine', 'newest']]);
  one.close();
  await settle();
});

test('the time in the answer to a save, landed or refused with no read after it, dates an edit typed when the api had not said it', async () => {
  for (const way of ['landed', 'refused'] as const) {
    disk.clear();
    draft = null;
    save = 'ok';
    clocked = false;
    const e = await (await openTab()).edit();
    clocked = true;
    if (way === 'landed') {
      await typed(e, 'a', 'one');
      save = 'cut';
      await typed(e, 'a', 'mine');
    } else {
      held = [];
      await typed(e, 'a', 'mine');
      const go = held;
      held = null;
      draft = doc('a', 'first');
      version();
      const real = globalThis.fetch;
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (url.endsWith('/draft')) throw new TypeError('failed to fetch');
        return real(url, init);
      }) as typeof fetch;
      go.forEach((run) => run());
      await settle();
      globalThis.fetch = real;
      assert.deepEqual([calls.some((c) => c.refused), e.desk.unsaved], [true, true]);
      save = 'cut';
    }
    await wait(5);
    e.close();
    await settle();
    assert.equal(keptIds().length, 1);
    draft = doc('a', 'theirs');
    version();
    save = 'ok';
    const back = await (await openTab()).edit();
    assert.deepEqual([way, shows(back.desk), back.desk.unsaved, keptIds()], [way, ['a', 'theirs'], false, gaveWay('a', 'mine')]);
  }
});

test('a draft written without a stamp never counts as newer than an edit kept here', async () => {
  await failedEdit('a', 'mine');
  await wait(5);
  draft = doc('a', 'theirs');
  setMark(unstamped());
  calls = [];
  for (let visit = 0; visit < 2; visit++) {
    const back = await (await openTab()).edit();
    assert.deepEqual([shows(back.desk), back.desk.unsaved, sentNow()], [['a', 'mine'], true, []]);
    back.close();
    await settle();
  }
});

test('an undecided edit is not saved by itself when an api without stamps holds the page it was made on again', async () => {
  stamps = false;
  await failedEdit('a', 'mine');
  draft = doc('a', 'theirs');
  const first = await (await openTab()).edit();
  assert.equal(first.desk.unsaved, true);
  first.close();
  await settle();
  draft = null;
  calls = [];
  const back = await (await openTab()).edit();
  await settle();
  assert.deepEqual([shows(back.desk), back.desk.unsaved, sentNow(), idsOf(draft)], [['a', 'mine'], true, [], null]);
});

test('an undecided edit with the words of the draft asks for nothing and goes', async () => {
  await failedEdit('a', 'mine');
  untold['the copy has only the time of the device']();
  draft = doc('a', 'mine');
  version();
  calls = [];
  const back = await (await openTab()).edit();
  assert.deepEqual([shows(back.desk), back.desk.unsaved, back.desk.past.length, sentNow(), keptIds()], [['a', 'mine'], false, 0, [], []]);
});

const besideOlder = async (undecided: boolean) => {
  await failedEdit('a', 'first');
  const first = JSON.parse(disk.get('about-edit:id-ann:3')!) as { at: number; typed: unknown };
  if (undecided) untold['the copy has only the time of the device']();
  await wait(5);
  const { base } = first as unknown as { base: string };
  disk.set('about-kept:id-ann:', JSON.stringify({ ...pageCopy(Date.now(), 'a', 'last'), base: undecided ? 'beforestamp' : base }));
  if (undecided) draft = doc('a', 'theirs');
  version();
  await wait(5);
  const typedOn = (...ids: string[]) => disk.set('about-edit:id-ann:3', JSON.stringify({ ...first, at: Date.now(), nth: Date.now(), ...doc(...ids) }));
  return { typedOn };
};

test('an edit stops saving by itself once the tab of an older copy beside it typed on', async () => {
  for (const on of [false, true]) {
    disk.clear();
    draft = null;
    save = 'ok';
    const { typedOn } = await besideOlder(false);
    save = 'cut';
    const e = await (await openTab()).edit();
    assert.deepEqual([shows(e.desk), e.desk.unsaved], [['a', 'last'], true]);
    if (on) typedOn('a', 'first', 'later');
    save = 'ok';
    calls = [];
    e.close();
    await settle();
    assert.deepEqual([on, sentNow()], [on, on ? [] : [['a', 'last']]]);
  }
});

test('a press on an undecided edit that failed is sent on leaving, also with an older copy beside it', async () => {
  await besideOlder(true);
  const e = await (await openTab()).edit();
  assert.deepEqual([shows(e.desk), e.desk.unsaved], [['a', 'last'], true]);
  save = 'cut';
  assert.equal(await e.desk.flush(), false);
  save = 'ok';
  e.close();
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'last']);
});

test('a picture that lands after the editor was left goes into the draft with an older copy beside it', async () => {
  await besideOlder(false);
  const e = await (await openTab()).edit();
  let end: (part: { file: number; video: boolean }) => void = () => undefined;
  const done = e.desk.carry('last', () => new Promise((go) => (end = go)));
  e.close();
  await settle();
  calls = [];
  end({ file: 7, video: false });
  await done;
  await settle();
  assert.deepEqual([idsOf(draft), draft!.blocks.map((b) => b.file)], [['a', 'last'], [0, 7]]);
  assert.equal(calls.filter((c) => c.method === 'GET').length, 0);
});

async function refusedWithTheSameWords() {
  const tab = await openTab();
  const e = await tab.edit();
  held = [];
  await typed(e, 'a', 'mine');
  const go = held;
  held = null;
  await wait(4);
  draft = doc('a', 'mine');
  version();
  await wait(4);
  const line: (() => void)[] = [];
  reads = line;
  calls = [];
  go.forEach((run) => run());
  await settle();
  const answer = async () => {
    assert.equal(line.length, 1);
    line.shift()!();
    await settle();
  };
  return { tab, e, answer };
}

test('what is typed during the first look at a refused save is sent at once, not after a second look', async () => {
  for (const without of [false, true]) {
    disk.clear();
    draft = null;
    const { tab, e, answer } = await refusedWithTheSameWords();
    full = without;
    if (without) disk.clear();
    e.set(false, 'a', 'mine', 'more');
    await answer();
    await wait(800);
    await tab.hide();
    full = false;
    reads = null;
    assert.deepEqual([without, idsOf(draft)], [without, ['a', 'mine', 'more']]);
  }
});

test('a publish pressed during the look at a refused save is not sent once another account is in', async () => {
  for (const who of [BOB, { id: 'id-new', name: 'ann' }]) {
    disk.clear();
    draft = null;
    const { tab, e, answer } = await refusedWithTheSameWords();
    await answer();
    const pressed = pressPublish(e.desk);
    await settle();
    if (who === BOB) await logOut(tab);
    cookie = who;
    await tab.auth.reloadMe();
    await settle();
    await answer();
    reads = null;
    const { closed, status } = await pressed;
    assert.deepEqual([closed, status, e.desk.unsaved], [null, 'not saved', true]);
    assert.equal(calls.some((c) => c.url.endsWith('/publish')), false);
  }
});

const until = async (check: () => boolean) => {
  for (let looks = 0; !check(); looks++) {
    assert.ok(looks < 5000);
    await wait(1);
  }
};

async function undoneThenTypedOn() {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'one');
  await until(() => e.seen.saved === 1);
  const slow: (() => void)[] = (answers = []);
  e.set(true, 'a');
  await until(() => slow.length === 1);
  e.set(false, 'a', 'half');
  slow.forEach((go) => go());
  answers = null;
  await until(() => e.seen.saved === 2);
  return e;
}

test('an answer to an older save never says nothing changed while newer words wait', async () => {
  const e = await undoneThenTypedOn();
  assert.deepEqual([idsOf(draft), e.desk.changed], [['a'], true]);
  e.set(true, 'a');
  await until(() => e.seen.saved === 3);
  assert.equal(e.desk.changed, false);
});

test('the press after an undo was saved and more was typed is a publish, and done publishes nothing', async () => {
  const { finishWord } = await import('../src/infra/about-finish.ts');
  const e = await undoneThenTypedOn();
  const word = finishWord(e.desk.changed);
  await pressPublish(e.desk);
  assert.deepEqual([word, idsOf(live)], ['publish', ['a', 'half']]);
  const next = await (await openTab()).edit();
  assert.equal(finishWord(next.desk.changed), 'done');
  await pressPublish(next.desk);
  assert.equal(calls.filter((c) => c.url.endsWith('/publish')).length, 1);
});

for (const by of [-4000, 4000, -300])
  test(`words typed after another device saved give way with no press when the server clock moved by ${by} ms meanwhile`, async () => {
    const e = await (await openTab()).edit();
    e.set(true, 'a', 'one');
    await wait(5);
    await settle();
    serverNow = () => realNow() + by;
    e.set(true, 'a', 'one', 'two');
    await wait(400);
    draft = doc('a', 'theirs');
    version();
    await wait(400);
    e.set(true, 'a', 'mine');
    await wait(5);
    await settle();
    gaveWayTo(e.desk, 'a', 'theirs');
    await undone(e.desk);
    assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'mine'], false]);
  });

test('an old text of a closed page never replaces a newer one by itself once the server clock went back', async () => {
  const real = Date.now;
  const goOn = (ms: number) => {
    Date.now = () => real() + ms;
    serverNow = () => realNow() + ms - 15_000;
  };
  try {
    for (const later of [5000, 21_000, 3_600_000]) {
      disk.clear();
      draft = null;
      Date.now = real;
      serverNow = realNow;
      await failedEdit('a', 'phone');
      goOn(5000);
      draft = doc('a', 'newer');
      version();
      goOn(later);
      calls = [];
      for (let visit = 0; visit < 2; visit++) {
        const tab = await openTab();
        const e = await tab.edit();
        assert.deepEqual([later, shows(e.desk), e.desk.unsaved, idsOf(draft)], [later, ['a', 'phone'], true, ['a', 'newer']]);
        await tab.hide();
        e.close();
        await settle();
      }
      assert.deepEqual([idsOf(draft), sentNow()], [['a', 'newer'], []]);
      const e = await (await openTab()).edit();
      assert.equal(await e.desk.flush(), true);
      assert.deepEqual(idsOf(draft), ['a', 'phone']);
    }
  } finally {
    Date.now = real;
  }
});

test('an old text retry was pressed on never replaces a newer one by itself once the server clock went back', async () => {
  const real = Date.now;
  const goOn = (ms: number) => {
    Date.now = () => real() + ms;
    serverNow = () => realNow() + ms - 15_000;
  };
  try {
    for (const later of [21_000, 3_600_000]) {
      disk.clear();
      draft = null;
      Date.now = real;
      serverNow = realNow;
      const { e: left } = await failedEdit('a', 'phone');
      save = 'cut';
      assert.equal(await left.desk.flush(), false);
      left.close();
      await settle();
      assert.ok(JSON.parse(disk.get('about-edit:id-ann:3')!).pressed);
      goOn(5000);
      draft = doc('a', 'computer');
      version();
      goOn(later);
      save = 'ok';
      calls = [];
      for (let visit = 0; visit < 2; visit++) {
        const e = await (await openTab()).edit();
        assert.deepEqual([later, shows(e.desk), e.desk.unsaved, idsOf(draft)], [later, ['a', 'phone'], true, ['a', 'computer']]);
        e.close();
        await settle();
      }
      assert.deepEqual(sentNow(), []);
    }
  } finally {
    Date.now = real;
  }
});

test('a text a visit found undecidable is still offered when the clock put right shows the other device saved later', async () => {
  const e = await (await openTab()).edit();
  save = 'cut';
  await typed(e, 'a', 'mine');
  await wait(5);
  e.close();
  await settle();
  serverNow = () => realNow() - 60_000;
  draft = doc('a', 'theirs');
  version();
  save = 'ok';
  const first = await (await openTab()).edit();
  assert.deepEqual([shows(first.desk), first.desk.unsaved], [['a', 'mine'], true]);
  first.close();
  await settle();
  serverNow = realNow;
  mark.at = realNow();
  calls = [];
  for (let visit = 0; visit < 2; visit++) {
    const back = await (await openTab()).edit();
    assert.deepEqual([shows(back.desk), back.desk.unsaved, idsOf(draft)], [['a', 'mine'], true, ['a', 'theirs']]);
    back.close();
    await settle();
  }
  assert.deepEqual(sentNow(), []);
});

for (const clock of ['run ahead', 'been put right'] as const)
  for (const then of ['looks again', 'press', 'type', 'undo', 'press without network'] as const)
    test(`a text a visit found undecidable is never saved by itself when the clock has ${clock}, then ${then}`, async () => {
      const e = await (await openTab()).edit();
      save = 'cut';
      await typed(e, 'a', 'mine');
      await wait(5);
      e.close();
      await settle();
      serverNow = () => realNow() - 60_000;
      draft = doc('a', 'theirs');
      version();
      save = 'ok';
      const first = await (await openTab()).edit();
      assert.deepEqual([shows(first.desk), first.desk.unsaved, idsOf(draft)], [['a', 'mine'], true, ['a', 'theirs']]);
      first.close();
      await settle();
      serverNow = clock === 'run ahead' ? () => realNow() + 60_000 : realNow;
      mark.at = realNow() - 60_000;
      calls = [];
      for (let visit = 0; visit < 2; visit++) {
        const back = await (await openTab()).edit();
        assert.deepEqual([shows(back.desk), back.desk.unsaved, idsOf(draft)], [['a', 'mine'], true, ['a', 'theirs']]);
        back.close();
        await settle();
      }
      assert.deepEqual(sentNow(), []);
      const last = await (await openTab()).edit();
      if (then === 'looks again') return;
      if (then === 'press without network') {
        save = 'cut';
        assert.equal(await last.desk.flush(), false);
        last.close();
        await settle();
        save = 'ok';
        await (await openTab()).edit();
        await settle();
        assert.deepEqual(idsOf(draft), ['a', 'mine']);
        return;
      }
      if (then === 'press') await last.desk.flush();
      if (then === 'type') await typed(last, 'a', 'mine', 'more');
      if (then === 'undo') {
        const undone = last.desk.step('undo')!;
        last.desk.edit(undone.blocks, undone.cols, true);
        await wait(5);
        await settle();
      }
      const end = { press: ['a', 'mine'], type: ['a', 'mine', 'more'], undo: ['a', 'theirs'] }[then];
      assert.deepEqual([last.desk.unsaved, idsOf(draft), keptIds()], [false, end, []]);
      last.close();
      await settle();
      const after = await (await openTab()).edit();
      assert.deepEqual([shows(after.desk), after.desk.unsaved], [end, false]);
    });

test('a picture that lands in an undecided text leaves it undecided when the clock is put right', async () => {
  const e = await (await openTab()).edit();
  save = 'cut';
  await typed(e, 'a', 'mine');
  await wait(5);
  e.close();
  await settle();
  serverNow = () => realNow() - 60_000;
  draft = doc('a', 'theirs');
  version();
  save = 'ok';
  const back = await (await openTab()).edit();
  const placed = back.desk.latest.current.map((b) => ({ ...b, file: 7 }));
  Object.assign(back.desk, { placing: { day: Date.now(), tick: performance.now() } });
  back.desk.edit(placed, 16, true);
  Object.assign(back.desk, { placing: null });
  back.close();
  await settle();
  serverNow = realNow;
  mark.at = realNow() - 60_000;
  const last = await (await openTab()).edit();
  assert.deepEqual([shows(last.desk), last.desk.latest.current[1]!.file, last.desk.unsaved, idsOf(draft)], [['a', 'mine'], 7, true, ['a', 'theirs']]);
});

test('a text left undecided never goes by itself over what another tab saved on a press', async () => {
  const b = await (await openTab()).edit();
  const a = await (await openTab()).edit();
  save = 'cut';
  await typed(b, 'a', 'pressed');
  await typed(a, 'a', 'left');
  await wait(5);
  a.close();
  await settle();
  draft = doc('a', 'other');
  version();
  serverNow = () => realNow() - 60_000;
  mark.at = serverNow();
  save = 'ok';
  const first = await (await openTab()).edit();
  assert.deepEqual([shows(first.desk), first.desk.unsaved], [['a', 'left'], true]);
  first.close();
  await settle();
  await wait(5);
  for (let i = 0; i < 2 && !b.desk.tells; i++) assert.equal(await b.desk.flush(), false);
  gaveWayTo(b.desk, 'a', 'other');
  await undone(b.desk);
  assert.deepEqual(idsOf(draft), ['a', 'pressed']);
  serverNow = realNow;
  const next = await (await openTab()).edit();
  await settle();
  next.close();
  await settle();
  assert.deepEqual([shows(next.desk), next.desk.unsaved, idsOf(draft)], [['a', 'pressed'], false, ['a', 'pressed']]);
});

test('a text left undecided gives way to what a second tab of this device saved after it', async () => {
  const e = await (await openTab()).edit();
  save = 'cut';
  await typed(e, 'a', 'mine');
  await wait(5);
  e.close();
  await settle();
  serverNow = () => realNow() - 60_000;
  draft = doc('a', 'theirs');
  version();
  save = 'ok';
  const first = await (await openTab()).edit();
  assert.equal(first.desk.unsaved, true);
  const copy = disk.get('about-edit:id-ann:3')!;
  assert.equal(JSON.parse(copy).unsure, true);
  const second = await (await openTab()).edit();
  serverNow = realNow;
  await typed(second, 'a', 'mine', 'more');
  second.close();
  await settle();
  disk.set('about-edit:id-ann:3', copy);
  const back = await (await openTab()).edit();
  assert.deepEqual([shows(back.desk), back.desk.unsaved, idsOf(draft)], [['a', 'mine', 'more'], false, ['a', 'mine', 'more']]);
});

const slotNow = () => JSON.parse(disk.get('about-edit:id-ann:3')!) as { at: number; nth?: number; pressed?: { nth?: number }; source?: object };
const withClock = async (ms: number, work: () => Promise<void>) => {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    await work();
  } finally {
    Date.now = real;
  }
};

for (const back of [0, 20_000, 60_000, 3_600_000])
  for (const past of [false, true])
    test(`words typed on in a second tab stay after a reload of the first, ${back} ms set back, ${past ? 'long' : 'right'} after`, async () => {
      const { tab, e: one } = await failedEdit('a', 'one');
      await withClock(-back, async () => {
        const two = await (await openTab()).edit();
        await settle();
        assert.deepEqual([shownIn(two), idsOf(draft)], [['a', 'one'], ['a', 'one']]);
        await typed(two, 'a', 'one', 'two');
        two.close();
        await settle();
        assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
        await tab.hide();
        await settle();
        assert.deepEqual([one.desk.unsaved, idsOf(draft)], [true, ['a', 'one', 'two']]);
      });
      await withClock(past ? 5000 : 5000 - back, async () => {
        const next = await (await openTab()).edit();
        await settle();
        assert.deepEqual([shownIn(next), idsOf(draft)], [['a', 'one', 'two'], ['a', 'one', 'two']]);
      });
    });

test('of two open tabs the one typed in last wins, also when the clock went back between the two edits', async () => {
  for (const back of [0, 60_000]) {
    disk.clear();
    draft = null;
    const one = await (await openTab()).edit();
    const two = await (await openTab()).edit();
    one.set(false, 'a', 'one');
    await wait(5);
    await withClock(-back, async () => {
      two.set(false, 'a', 'two');
      await wait(900);
      await settle();
      assert.deepEqual([back, idsOf(draft), two.desk.unsaved], [back, ['a', 'two'], false]);
      two.close();
      await settle();
      const next = await (await openTab()).edit();
      assert.deepEqual([back, shownIn(next), idsOf(draft)], [back, ['a', 'two'], ['a', 'two']]);
    });
  }
});

test('every edit has a higher number than all before it on the device, whatever the clock says', async () => {
  const { e: one } = await failedEdit('a', 'one');
  const first = slotNow().nth!;
  await withClock(-3_600_000, async () => {
    save = 'fail';
    one.set(true, 'a', 'one', 'more');
    const second = slotNow().nth!;
    const two = await (await openTab()).edit();
    two.set(true, 'a', 'two');
    const third = slotNow().nth!;
    assert.ok(first < second && second < third, `${first} ${second} ${third}`);
    assert.ok(slotNow().at < first);
  });
});

test('a copy kept before edits had a number is read as before, and what is typed after it counts as later', async () => {
  for (const back of [0, 60_000]) {
    disk.clear();
    draft = null;
    await failedEdit('a', 'one');
    const { nth, ...copy } = slotNow();
    assert.equal(typeof nth, 'number');
    disk.set('about-edit:id-ann:3', JSON.stringify(copy));
    const sent = JSON.parse(disk.get('about-sent:id-ann')!) as { times: [string, number, number][] };
    disk.set('about-sent:id-ann', JSON.stringify({ ...sent, times: sent.times.map(([desk, n]) => [desk, n, copy.at]) }));
    await withClock(-back, async () => {
      const next = await (await openTab()).edit();
      await settle();
      assert.deepEqual([back, shownIn(next), idsOf(draft), keptIds()], [back, ['a', 'one'], ['a', 'one'], []]);
      save = 'fail';
      next.set(true, 'a', 'one', 'two');
      assert.ok(slotNow().nth! > copy.at);
      save = 'ok';
      await settle();
    });
  }
});

const pickedIn = async (tab: Tab, e: Editor) => {
  await wait(3);
  let end: (part: { file: number; video: boolean }) => void = () => undefined;
  const done = e.desk.carry('a', () => new Promise((go) => (end = go)));
  await wait(3);
  const land = async () => {
    const { desks } = tab;
    const desk = await desks.openDesk('ann');
    Object.assign(desk, { again: neverAgain });
    const place = (id: string, part: object) => desk.edit(desk.latest.current.map((b) => (b.id === id ? { ...b, ...part } : b)), 16, true);
    const close = desk.open({ changed: () => undefined, saved: () => undefined, place, stopped: () => undefined });
    await settle();
    end({ file: 7, video: false });
    await done;
    await wait(5);
    await settle();
    assert.equal(desk.latest.current[0]!.file, 7);
    return { desk, close };
  };
  return land;
};

test('a picture picked before the words leaves them their time when it lands in an editor opened again', async () => {
  for (const back of [0, 60_000]) {
    disk.clear();
    draft = null;
    save = 'ok';
    const tab = await openTab();
    const e = await tab.edit();
    const land = await pickedIn(tab, e);
    e.close();
    await settle();
    draft = doc('a', 'theirs');
    version();
    await wait(5);
    await withClock(-back, async () => {
      const two = await tab.edit();
      save = 'fail';
      await typed(two, 'a', 'mine');
      two.close();
      await settle();
      const { nth, typed: at } = slotNow() as { nth?: number; typed?: { first: number } };
      const again = await land();
      const now = slotNow() as { nth?: number; typed?: { first: number } };
      assert.deepEqual([back, now.nth], [back, nth]);
      assert.ok(Math.abs(now.typed!.first - at!.first) <= 2, `${now.typed!.first} ${at!.first}`);
      save = 'ok';
      again.close();
      await settle();
      assert.deepEqual([back, draft?.blocks.map((b) => [b.id, b.file])], [back, [['a', 7], ['mine', 0]]]);
    });
  }
});

test('words typed after a pick win over an older edit another tab sends late, also when the picture landed in an editor opened again', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  const other = await (await openTab()).edit();
  const land = await pickedIn(tab, e);
  const saves: (() => void)[] = [];
  held = saves;
  other.set(true, 'a', 'one');
  await wait(5);
  other.set(true, 'a', 'one', 'two');
  await wait(5);
  held = null;
  save = 'fail';
  await typed(e, 'a', 'mine');
  e.close();
  await settle();
  const again = await land();
  save = 'ok';
  await letGo(saves);
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  again.close();
  await settle();
  assert.deepEqual(draft?.blocks.map((b) => [b.id, b.file]), [['a', 7], ['mine', 0]]);
});

test('a press on retry after the pick is still known when the picture lands in an editor opened again', async (t) => {
  clockOfWaits(t);
  const tab = await openTab();
  const e = await tab.edit();
  save = 'fail';
  await typed(e, 'a', 'mine');
  const land = await pickedIn(tab, e);
  assert.equal(await e.desk.flush(true), false);
  e.close();
  await settle();
  const { pressed } = slotNow();
  assert.equal(typeof pressed?.nth, 'number');
  const again = await land();
  assert.deepEqual(slotNow().pressed, pressed);
  draft = doc('a', 'theirs');
  version();
  save = 'ok';
  again.close();
  await settle();
  const next = await (await openTab()).edit();
  assert.deepEqual([shownIn(next), next.desk.past.map((s) => s.blocks.map((b) => [b.id, b.file]))], [['a', 'theirs'], [[['a', 7], ['mine', 0]]]]);
});

test('a picture picked after the words and the press still moves their time when it lands in an editor opened again', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  save = 'fail';
  await typed(e, 'a', 'mine');
  assert.equal(await e.desk.flush(true), false);
  const before = slotNow();
  assert.ok(before.pressed);
  const land = await pickedIn(tab, e);
  e.close();
  await settle();
  await land();
  assert.ok(slotNow().nth! > before.pressed.nth!);
  assert.equal(slotNow().pressed, undefined);
});

type Row = [string, number, number, ...unknown[]];
const beforeNumbers = (typedAt: () => number) => (key: string, text: string): string => {
  const raw = JSON.parse(text) as Record<string, unknown> & { at: number; times: Row[] };
  if (key === 'about-sent:id-ann') return JSON.stringify({ at: raw.at, own: raw.own, times: [...raw.times.slice(0, -1), [...raw.times.at(-1)!.slice(0, 2), typedAt()]] });
  if (!key.startsWith('about-edit:id-ann')) return text;
  return JSON.stringify({ ...raw, nth: undefined });
};
const inOlderBuild = async (work: () => Promise<void>, typedAt = () => Date.now()) => {
  writes = beforeNumbers(typedAt);
  try {
    await work();
  } finally {
    writes = (_key, value) => value;
  }
};
const putsSent = () => calls.filter((c) => c.method === 'PUT').length;

const openForPicture = async () => {
  const { desk } = await (await openTab()).edit();
  const two = await (await openTab()).edit();
  await wait(3);
  const place = (id: string, part: object) => desk.edit(desk.latest.current.map((b) => (b.id === id ? { ...b, ...part } : b)), 16, true);
  const close = desk.open({ changed: () => undefined, saved: () => undefined, place, stopped: () => undefined });
  let end: (part: { file: number; video: boolean }) => void = () => undefined;
  const done = desk.carry('a', () => new Promise((go) => (end = go)));
  await wait(3);
  const land = async () => {
    end({ file: 7, video: false });
    await done;
    await wait(5);
    await settle();
  };
  return { desk, close, land, two };
};

for (const older of [false, true])
  for (const left of [false, true])
    test(`words typed in ${older ? 'an older' : 'a second'} tab after a pick stay when the picture lands ${left ? 'after its editor was left' : 'in the open editor'}, whatever the device clock did`, async () => {
      for (const back of [0, 8000, 3_600_000]) {
        disk.clear();
        draft = null;
        const { two, ...one } = await openForPicture();
        await withClock(-back, async () => {
          const type = async () => {
            await typed(two, 'a', 'newest');
            await wait(5);
            await settle();
          };
          await (older ? inOlderBuild(type) : type());
          assert.deepEqual([back, idsOf(draft)], [back, ['a', 'newest']]);
          if (left) {
            one.close();
            await settle();
          }
          await one.land();
          assert.deepEqual([back, idsOf(draft)], [back, ['a', 'newest']]);
          if (!left) assert.deepEqual([back, one.desk.unsaved], [back, true]);
          one.close();
          two.close();
          await settle();
          const next = await (await openTab()).edit();
          assert.deepEqual([back, shownIn(next), idsOf(draft)], [back, ['a', 'newest'], ['a', 'newest']]);
        });
        assert.equal(calls.some((c) => c.url.endsWith('/publish')), false);
      }
    });

test('a pick has a number the other tab counts on from, also once the other tab has saved', async () => {
  const { two } = await openForPicture();
  const { picked } = JSON.parse(disk.get('about-sent:id-ann')!) as { picked: number };
  await withClock(-60_000, async () => {
    for (const word of ['one', 'two']) {
      await typed(two, 'a', word);
      await wait(5);
      await settle();
      const sent = JSON.parse(disk.get('about-sent:id-ann')!) as { picked: number; times: Row[] };
      assert.equal(sent.picked, picked);
      assert.ok(sent.times.at(-1)![2] > picked);
    }
  });
});

for (const stepped of ['before both', 'between the two', 'not at all'] as const)
  for (const reopened of ['with the clock still back', 'with the clock put right'] as const)
    test(`the newest words of a tab from a build without numbers stay, clock set back ${stepped}, opened again ${reopened}`, async () => {
      for (const back of [8000, 60_000, 3_600_000]) {
        disk.clear();
        draft = null;
        calls = [];
        const one = await (await openTab()).edit();
        await typed(one, 'a', 'first');
        await wait(5);
        const two = await (await openTab()).edit();
        const early = stepped === 'before both' ? -back : 0;
        const late = stepped === 'not at all' ? 0 : -back;
        await withClock(early, async () => {
          save = 'cut';
          await typed(one, 'a', 'first', 'older');
          await wait(5);
          save = 'ok';
        });
        await withClock(late, () => inOlderBuild(async () => {
          await typed(two, 'a', 'first', 'newest');
          await wait(5);
          await settle();
        }));
        assert.deepEqual([back, idsOf(draft)], [back, ['a', 'first', 'newest']]);
        await withClock(late, async () => {
          one.close();
          await settle();
          two.close();
          await settle();
          assert.deepEqual([back, one.desk.unsaved, idsOf(draft)], [back, true, ['a', 'first', 'newest']]);
        });
        await withClock(reopened === 'with the clock still back' ? late : 0, async () => {
          for (let visit = 0; visit < 2; visit++) {
            const next = await (await openTab()).edit();
            await settle();
            next.close();
            await settle();
            assert.deepEqual([back, visit, idsOf(draft)], [back, visit, ['a', 'first', 'newest']]);
          }
        });
        assert.equal(calls.some((c) => c.url.endsWith('/publish')), false);
      }
    });

test('with a steady clock words typed last still go over an older save an older tab sends late', async () => {
  const one = await (await openTab()).edit();
  const two = await (await openTab()).edit();
  const saves: (() => void)[] = [];
  held = saves;
  let twoTyped = 0;
  await inOlderBuild(async () => {
    two.set(true, 'a', 'one');
    await wait(5);
    two.set(true, 'a', 'one', 'two');
    twoTyped = Date.now();
    await wait(5);
  });
  held = null;
  save = 'fail';
  await typed(one, 'a', 'mine');
  one.close();
  await settle();
  save = 'ok';
  await inOlderBuild(() => letGo(saves), () => twoTyped);
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  const next = await (await openTab()).edit();
  await settle();
  assert.deepEqual([shownIn(next), idsOf(draft), next.desk.unsaved], [['a', 'mine'], ['a', 'mine'], false]);
});

for (const by of [0, -300, -4000, -60_000, -3_600_000])
  for (const again of [false, true])
    test(`words typed after another device saved, the server clock went ${by} ms: ${again ? 'one press on retry after a reload saves them' : 'one press on retry gives way and undo has them'}`, async (t) => {
      if (by === 0) clockOfWaits(t);
      const tab = await openTab();
      const e = await tab.edit();
      await typed(e, 'a', 'one');
      await wait(20);
      draft = doc('a', 'theirs');
      version();
      await wait(20);
      serverNow = () => realNow() + by;
      await typed(e, 'a', 'one', 'two');
      await wait(5);
      await settle();
      if (by === 0) {
        gaveWayTo(e.desk, 'a', 'theirs');
        return;
      }
      assert.deepEqual([e.desk.unsaved, idsOf(draft)], [true, ['a', 'theirs']]);
      if (again) await tab.hide();
      const shown = again ? await (await openTab()).edit() : e;
      assert.deepEqual([shownIn(shown), shown.desk.unsaved], [['a', 'one', 'two'], true]);
      const before = putsSent();
      assert.equal(await shown.desk.flush(true), again);
      if (!again) {
        gaveWayTo(e.desk, 'a', 'theirs');
        await undone(e.desk);
      }
      assert.deepEqual([shown.desk.unsaved, idsOf(draft)], [false, ['a', 'one', 'two']]);
      assert.ok(putsSent() - before <= 2);
    });

const MINUTES = 600_000;
async function closedAfterSleep(t: TestContext) {
  const first = await openTab();
  const one = await first.edit();
  const day = Date.now;
  t.mock.method(Date, 'now', () => day() + MINUTES);
  save = 'fail';
  await typed(one, 'a', 'one');
  save = 'ok';
  const two = await (await openTab()).edit();
  await settle();
  await typed(two, 'a', 'one', 'two');
  two.close();
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two']);
  await first.hide();
  await settle();
  const slot = JSON.parse(disk.get('about-edit:id-ann:3')!) as { typed: { last: number | null } };
  assert.deepEqual([keptIds(), slot.typed.last], [[['about-edit:id-ann:3', ['a', 'one']]], null]);
  calls = [];
}

test('words saved in a second tab stay when the first tab, asleep before its last words, is closed later', async (t) => {
  await closedAfterSleep(t);
  for (let visit = 0; visit < 2; visit++) {
    const next = await (await openTab()).edit();
    await settle();
    assert.deepEqual([shownIn(next), next.desk.unsaved, idsOf(draft), keptIds(), sentNow()], [['a', 'one', 'two'], false, ['a', 'one', 'two'], [], []]);
  }
  await typed(await (await openTab()).edit(), 'a', 'one', 'two', 'more');
  assert.deepEqual(idsOf(draft), ['a', 'one', 'two', 'more']);
});

test('after a sleep a text another device saved past still waits for a press', async (t) => {
  await closedAfterSleep(t);
  draft = doc('a', 'theirs');
  version();
  for (let visit = 0; visit < 2; visit++) {
    const next = await (await openTab()).edit();
    await settle();
    assert.deepEqual([shownIn(next), next.desk.unsaved, idsOf(draft), sentNow()], [['a', 'one'], true, ['a', 'theirs'], []]);
  }
  const next = await (await openTab()).edit();
  assert.equal(await next.desk.flush(true), true);
  assert.deepEqual(idsOf(draft), ['a', 'one']);
});

test('after a sleep a save that does not tell what number it was sent with decides nothing', async (t) => {
  await closedAfterSleep(t);
  const list = JSON.parse(disk.get('about-sent:id-ann')!) as { times: unknown[][] };
  disk.set('about-sent:id-ann', JSON.stringify({ ...list, times: list.times.map((row) => row.slice(0, 4)) }));
  const next = await (await openTab()).edit();
  await settle();
  assert.deepEqual([shownIn(next), next.desk.unsaved, idsOf(draft), sentNow()], [['a', 'one'], true, ['a', 'one', 'two'], []]);
});

test('a press on retry does not make a save sent before other words were typed newer than them', async (t) => {
  await closedAfterSleep(t);
  const { savedAfter, notePress } = await import('../src/infra/about-kept.ts');
  const slot = JSON.parse(disk.get('about-edit:id-ann:3')!) as { nth: number };
  const list = JSON.parse(disk.get('about-sent:id-ann')!) as { times: [string, number, number, number, number][] };
  const [desk, n] = list.times.find((row) => row[4] > slot.nth)!;
  const later = (nth: number, pressed?: number) => savedAfter('id-ann', `${desk}-${n.toString(36)}`, { numbered: true, nth, ...(pressed ? { pressed: { at: 1, nth: pressed, typed: null } } : {}) } as never);
  const sent = list.times.find((row) => row[0] === desk && row[1] === n)![4];
  notePress('id-ann', desk, sent + 50);
  assert.deepEqual([later(sent - 1), later(sent), later(sent + 10), later(sent - 1, sent + 1)], [true, false, false, false]);
});

test('words typed while a discard in another tab still reads are not dropped for it after a sleep', async (t) => {
  await typed(await (await openTab()).edit(), 'a', 'one');
  const first = await openTab();
  const one = await first.edit();
  const two = await (await openTab()).edit();
  const day = Date.now;
  t.mock.method(Date, 'now', () => day() + MINUTES);
  const read = await two.desk.readLive();
  save = 'fail';
  await typed(one, 'a', 'one', 'two');
  save = 'ok';
  two.desk.edit(read.page.blocks, 16, true, read);
  await settle();
  assert.equal(await two.desk.flush(true), true);
  assert.deepEqual(idsOf(draft), ['a']);
  two.close();
  await first.hide();
  calls = [];
  const next = await (await openTab()).edit();
  await settle();
  assert.deepEqual([shownIn(next), next.desk.unsaved, idsOf(draft), sentNow()], [['a', 'one', 'two'], true, ['a'], []]);
});

test('older words sent again while newer ones wait do not note the number of the newer ones', async (t) => {
  const pass = stillClock(t);
  serverNow = Date.now;
  const e = await (await openTab()).edit();
  const other = await (await openTab()).edit();
  await typed(other, 'a', 'theirs');
  other.close();
  calls = [];
  pass(1_000);
  const saves: (() => void)[] = [];
  held = saves;
  e.set(true, 'a', 'one');
  await wait(5);
  const numberNow = () => (JSON.parse(disk.get('about-edit:id-ann:3')!) as { nth: number }).nth;
  const first = numberNow();
  pass(1_000);
  e.set(true, 'a', 'one', 'two');
  await wait(5);
  const newer = numberNow();
  held = null;
  for (const go of saves) go();
  await settle();
  assert.equal(await e.desk.flush(), true);
  const { times } = JSON.parse(disk.get('about-sent:id-ann')!) as { times: (number | null)[][] };
  assert.deepEqual([times.slice(1).map((row) => row[4]), puts().map((c) => c.blocks)], [[first, null, newer], [['a', 'one'], ['a', 'one', 'two']]]);
});

for (const way of ['another account', 'a log out'])
  test(`after a sleep nothing of the edit is left for ${way}`, async (t) => {
    await closedAfterSleep(t);
    if (way === 'a log out') await (await openTab()).auth.logout();
    else {
      const bob = await (await openTab(BOB)).edit();
      await settle();
      assert.deepEqual([shownIn(bob), bob.desk.unsaved], [idsOf(draft), false]);
    }
    assert.deepEqual([keptIds(), [...disk.keys()].filter((key) => key.includes('id-ann')), sentNow()], [[], [], []]);
  });
