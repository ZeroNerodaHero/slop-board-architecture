import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';

import type { AboutBlock, AboutPage } from '../src/infra/about-blocks.ts';

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const tab = context.parentURL?.match(/\?tab=\w+$/)?.[0];
    return tab && found.url.includes('/frontend/src/') && !found.url.includes('?') ? { ...found, url: found.url + tab } : found;
  }
});
await import('./alias.ts');

type Doc = { cols: number; blocks: AboutBlock[] };
type Turn = { stamp?: string; over?: string[] };
type Failure = 'error' | 'cut' | 'silent' | 'busy' | 'refused' | 'too big' | 'logged out' | 'answer lost';
type Who = { id: string | null; name: string | null };

const START = 1_800_000_000_000;
const ANN: Who = { id: 'id-ann', name: 'ann' };
const BOB: Who = { id: 'id-bob', name: 'bob' };
const nothing = () => undefined;

const disk = new Map<string, string>();
const localStorage = {
  get length() {
    return disk.size;
  },
  key: (i: number) => [...disk.keys()][i] ?? null,
  getItem: (key: string) => disk.get(key) ?? null,
  setItem: (key: string, value: string) => void disk.set(key, value),
  removeItem: (key: string) => void disk.delete(key)
};

let cookie: Who = ANN;
let whoFails = false;
let live: Doc;
let draft: Doc | null = null;
let version = 'version-0';
let writtenAt = 0;
let failure: Failure | null = null;
let line: (() => void)[] | null = null;
let saves: { at: number; by: string | null; ids: string[]; landed: boolean }[] = [];
let reports: string[] = [];
let outs: { at: number; keepalive: boolean }[] = [];
let outFails = false;

const block = (id: string, row: number): AboutBlock =>
  ({ id, kind: 'text', col: 1, row, w: 4, h: 2, phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 1, href: '', title: '', sub: '', md: id, file: 0, bg: 0 }) as unknown as AboutBlock;
const doc = (...ids: string[]): Doc => ({ cols: 16, blocks: ids.map((id, i) => block(id, 1 + i * 2)) });
const idsOf = (d: Doc | null) => d?.blocks.map((b) => b.id) ?? null;
const says = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const pageSays = (d: Doc) => says({ ...d, avatar: null, socials: { links: [] }, changed: draft !== null, version, owner: cookie.id } as unknown as AboutPage);
const elsewhere = (...ids: string[]) => {
  draft = doc(...ids);
  version = `else${Date.now()}`;
  writtenAt = Date.now();
};

AbortSignal.timeout = (ms) => {
  const end = new AbortController();
  setTimeout(() => end.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms);
  return end.signal;
};

function failed(what: Failure, signal?: AbortSignal | null): Response | Promise<Response> {
  if (what === 'cut' || what === 'answer lost') throw new TypeError('failed to fetch');
  if (what === 'silent') return new Promise((_, no) => signal?.addEventListener('abort', () => no(signal.reason)));
  if (what === 'busy') return says({ error: 'slow down', retry_after: 20 }, 429);
  if (what === 'refused') return says({ error: 'a block is wrong' }, 400);
  if (what === 'too big') return says({ error: 'too big' }, 413);
  if (what === 'logged out') return says({ error: 'log in' }, 401);
  return says({ error: 'down' }, 503);
}

globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const url = String(input);
  if (url === '/api/me') return whoFails ? says({ error: 'down' }, 503) : says(cookie);
  if (url === '/api/login') return says({ name: cookie.name });
  if (url === '/api/logout' || url === '/api/logout-all') {
    outs.push({ at: Date.now(), keepalive: init?.keepalive === true });
    if (outFails) throw new TypeError('failed to fetch');
    cookie = { id: null, name: null };
    return says(null);
  }
  if (!url.startsWith('/api/users/')) return says({});
  if (init?.method !== 'PUT') return pageSays(url.endsWith('/draft') ? (draft ?? live) : live);
  const body = JSON.parse(String(init.body)) as Doc & Turn;
  const save = { at: Date.now(), by: cookie.name, ids: idsOf(body)!, landed: false };
  saves.push(save);
  const what = failure;
  const waiting = line;
  if (waiting) await new Promise<void>((go) => waiting.push(go));
  if (what && what !== 'answer lost') return failed(what, init.signal);
  if (url !== `/api/users/${cookie.name}/about-blocks`) return says({ error: 'not yours' }, 403);
  if (body.blocks.some(({ title, sub, md, href }) => ![title, sub, md, href].every((words) => words.isWellFormed()))) return says({ error: 'bad json body' }, 400);
  if (body.over && !body.over.includes(version) && body.stamp !== version) return says({ error: 'the draft changed since', code: 'draft_moved', version, age: Date.now() - writtenAt }, 409);
  save.landed = true;
  draft = { cols: body.cols, blocks: body.blocks };
  version = body.stamp ?? `none${Date.now()}`;
  writtenAt = Date.now();
  return what ? failed(what) : pageSays(draft);
}) as typeof fetch;

const realNow = performance.now.bind(performance);
const heard = new EventTarget();
const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
type Port = { onmessage: ((e: { data: object }) => void) | null };
let port: Port | null = null;
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  localStorage,
  location: new URL('http://localhost/'),
  __BUILD__: 'test',
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard),
  SharedWorker: class {
    port = (port = Object.assign({ onmessage: null, start: nothing, close: nothing, postMessage: nothing }) as Port);
  }
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', sendBeacon: (_: string, body: string) => reports.push(body) > 0 } });

const settle = async () => {
  for (let i = 0; i < 15; i++) await new Promise((done) => setImmediate(done));
};
const pass = async (ms: number) => {
  const step = ms > 20_000 ? 1_000 : ms > 5_000 ? 500 : 50;
  for (let left = ms; left > 0; left -= step) {
    mock.timers.tick(Math.min(step, left));
    await settle();
  }
};

let tabs = 0;
const closing = new Set<() => void>();
async function openTab() {
  const tag = `s${++tabs}`;
  const src = (file: string) => import(new URL(`../src/infra/${file}?tab=${tag}`, import.meta.url).href);
  const desks = (await src('about-desk.ts')) as typeof import('../src/infra/about-desk.ts');
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts');
  const events = (await src('events.ts')) as typeof import('../src/infra/events.ts');
  const { store } = (await src('store.ts')) as typeof import('../src/infra/store.ts');
  events.startEvents();
  const own = port!;
  const link = (up: boolean) => own.onmessage?.({ data: { kind: 'phase', phase: up ? 'open' : 'closed' } });
  link(true);
  await auth.loadMe();
  const edit = async (name = cookie.name!) => {
    const opening = desks.openDesk(name);
    await settle();
    await pass(2_100);
    const desk = await opening;
    const seen = { saved: 0, told: [] as string[] };
    const open = () => {
      const end = desk.open({
        changed: () => {
          const now = desk.unsaved ? (desk.sending ? 'sending again' : 'not saved') : desk.sending ? 'sending' : 'fine';
          if (seen.told.at(-1) !== now) seen.told.push(now);
        },
        saved: () => (seen.saved += 1),
        place: nothing,
        stopped: nothing
      });
      closing.add(end);
      return end;
    };
    let close = open();
    await settle();
    return {
      desk,
      seen,
      open: () => void (close = open()),
      close: () => close(),
      shows: () => desk.latest.current.map((b) => b.id),
      undo: async () => {
        const back = desk.step('undo');
        if (back) desk.edit(back.blocks, back.cols, true);
        await pass(50);
        return back?.blocks.map((b) => b.id) ?? null;
      },
      type: async (...ids: string[]) => {
        desk.remember(true);
        desk.edit(doc(...ids).blocks, 16, true);
        await pass(50);
      }
    };
  };
  return { auth, desks, store, edit, link };
}
const show = async (state: 'visible' | 'hidden') => {
  page.visibilityState = state;
  page.dispatchEvent(new Event('visibilitychange'));
  await settle();
};
const release = async () => {
  const waiting = line ?? [];
  line = null;
  for (const go of waiting) go();
  await settle();
};
const kept = () => [...disk.keys()].filter((key) => key.startsWith('about-edit:'));

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START });
  performance.now = () => Date.now() - START + 1_000;
  disk.clear();
  cookie = ANN;
  whoFails = false;
  live = doc('a');
  draft = null;
  version = 'version-0';
  writtenAt = START - 60_000;
  failure = null;
  line = null;
  saves = [];
  reports = [];
  outs = [];
  outFails = false;
  page.visibilityState = 'visible';
});
afterEach(async () => {
  failure = null;
  await release();
  for (const end of closing) end();
  closing.clear();
  await pass(5_000);
  mock.timers.reset();
  performance.now = realNow;
});

for (const what of ['error', 'cut', 'silent', 'busy', 'answer lost'] as const)
  test(`a save that failed (${what}) is made again without a press once the server is back`, async () => {
    const e = await (await openTab()).edit();
    failure = what;
    await e.type('a', 'b');
    await pass(16_000);
    assert.equal(e.desk.unsaved, true);
    failure = null;
    await pass(32_000);
    assert.deepEqual([idsOf(draft), e.desk.unsaved, e.desk.sending, kept()], [['a', 'b'], false, false, []]);
    assert.ok(e.seen.saved > 0);
    const made = saves.length;
    await pass(60_000);
    assert.equal(saves.length, made);
  });

test('the link that opens again makes the save again at once', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  tab.link(false);
  failure = 'cut';
  await e.type('a', 'b');
  await pass(60_000);
  failure = null;
  const made = saves.length;
  tab.link(true);
  await pass(2_100);
  assert.equal(saves.length, made + 1);
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'b'], false]);
});

for (const type of ['online', 'focus', 'pageshow'])
  test(`the browser's ${type} makes the save again at once`, async () => {
    const e = await (await openTab()).edit();
    failure = 'cut';
    await e.type('a', 'b');
    await pass(60_000);
    failure = null;
    const made = saves.length;
    heard.dispatchEvent(new Event(type));
    await pass(2_100);
    assert.equal(saves.length, made + 1);
    assert.equal(e.desk.unsaved, false);
  });

test('a link that opens while a try still hangs is not forgotten', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'cut';
  await e.type('a', 'b');
  await pass(60_000);
  failure = 'silent';
  heard.dispatchEvent(new Event('online'));
  await pass(2_100);
  const made = saves.length;
  tab.link(false);
  tab.link(true);
  failure = null;
  await pass(14_000);
  assert.equal(saves.length, made);
  await pass(4_000);
  assert.equal(saves.length, made + 1);
  assert.equal(e.desk.unsaved, false);
});

test('the wait between tries grows, has chance in it and ends at half a minute', async (t) => {
  const gapsOf = async (chance: number) => {
    saves = [];
    const e = await (await openTab()).edit();
    const random = t.mock.method(Math, 'random', () => chance);
    failure = 'error';
    await e.type('a', 'b');
    await pass(180_000);
    failure = null;
    e.close();
    await settle();
    random.mock.restore();
    return saves.slice(1).map((save, i) => save.at - saves[i]!.at);
  };
  const short = await gapsOf(0.1);
  const long = await gapsOf(0.9);
  for (const gaps of [short, long]) {
    assert.ok(gaps.length < 20, String(gaps));
    assert.ok(gaps[0]! <= 1_000 && gaps.at(-2)! >= 29_000, String(gaps));
    assert.ok(gaps.every((gap) => gap <= 31_000), String(gaps));
  }
  assert.notDeepEqual(long, short);
});

test('only the first failure of a series is reported', async () => {
  const e = await (await openTab()).edit();
  failure = 'error';
  reports = [];
  await e.type('a', 'b');
  await pass(60_000);
  assert.ok(saves.length > 5);
  assert.equal(reports.length, 1);
});

test('the words on the screen stay "not saved" between the tries', async () => {
  const e = await (await openTab()).edit();
  failure = 'error';
  await e.type('a', 'b');
  e.seen.told.length = 0;
  await pass(60_000);
  assert.ok(saves.length > 5);
  assert.deepEqual(e.seen.told, ['not saved']);
  failure = null;
  await pass(31_000);
  assert.deepEqual(e.seen.told, ['not saved', 'fine']);
});

for (const what of ['refused', 'too big', 'logged out'] as const)
  test(`a save the server refuses (${what}) is not made again`, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    failure = what;
    await e.type('a', 'b');
    failure = null;
    await pass(60_000);
    tab.link(false);
    tab.link(true);
    heard.dispatchEvent(new Event('online'));
    await pass(5_000);
    assert.deepEqual([saves.length, e.desk.unsaved], [1, true]);
    await e.type('a', 'b', 'c');
    assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'b', 'c'], false]);
  });

test('a newer draft of another device stays, and the tries end', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'cut';
  await e.type('a', 'b');
  await pass(10_000);
  elsewhere('a', 'newer');
  failure = null;
  await pass(40_000);
  const made = saves.length;
  assert.deepEqual([idsOf(draft), e.desk.unsaved, saves.some((save) => save.landed)], [['a', 'newer'], true, false]);
  tab.link(false);
  tab.link(true);
  await pass(60_000);
  assert.deepEqual([idsOf(draft), saves.length], [['a', 'newer'], made]);
});

test('words typed after another device saved never go over its draft: it is shown, and one undo saves the words', async () => {
  const e = await (await openTab()).edit();
  await pass(10_000);
  elsewhere('a', 'older');
  await pass(5_000);
  failure = 'cut';
  await e.type('a', 'b');
  await pass(10_000);
  failure = null;
  await pass(31_000);
  assert.deepEqual([idsOf(draft), e.shows(), e.desk.tells, e.desk.unsaved], [['a', 'older'], ['a', 'older'], true, false]);
  assert.deepEqual(await e.undo(), ['a', 'b']);
  assert.deepEqual([idsOf(draft), e.shows(), e.desk.unsaved], [['a', 'b'], ['a', 'b'], false]);
});

for (const second of ['saved', 'failed'] as const)
  test(`words typed later in another tab (${second}) are never written over`, async () => {
    const one = await (await openTab()).edit();
    const two = await (await openTab()).edit();
    failure = 'cut';
    await one.type('a', 'one');
    await pass(3_000);
    if (second === 'saved') failure = null;
    await two.type('a', 'two');
    failure = second === 'saved' ? null : 'cut';
    await pass(10_000);
    failure = null;
    await pass(60_000);
    assert.deepEqual(idsOf(draft), ['a', 'two']);
    assert.deepEqual([...new Set(saves.filter((save) => save.landed).map((save) => save.ids.at(-1)))].at(-1), 'two');
    assert.equal(two.desk.unsaved, false);
  });

test('closing the editor ends the tries after the one on leaving', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'cut';
  await e.type('a', 'b');
  await pass(10_000);
  const made = saves.length;
  e.close();
  await pass(1_000);
  assert.equal(saves.length, made + 1);
  failure = null;
  tab.link(false);
  tab.link(true);
  heard.dispatchEvent(new Event('online'));
  await pass(60_000);
  assert.equal(saves.length, made + 1);
  assert.equal(kept().length, 1);
});

test('an editor opened again after its save failed on leaving goes on trying', async () => {
  const e = await (await openTab()).edit();
  failure = 'cut';
  await e.type('a', 'b');
  e.close();
  await pass(5_000);
  e.open();
  failure = null;
  await pass(5_000);
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'b'], false]);
});

test('an edit put back from the device whose save failed before the editor showed is tried again', async () => {
  const first = await (await openTab()).edit();
  failure = 'cut';
  await first.type('a', 'b');
  first.close();
  await pass(3_000);
  const e = await (await openTab()).edit();
  assert.deepEqual([e.desk.latest.current.map((b) => b.id), e.desk.unsaved], [['a', 'b'], true]);
  failure = null;
  await pass(5_000);
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'b'], false]);
});

const HALF = 'ab d\ud83eQ\udd8aefg';
const wordsOf = (d: Doc | null) => d?.blocks.map(({ title, sub, md }) => [title, sub, md]) ?? null;

test('half an emoji in a block is left out of the save and holds up no other words', async () => {
  const e = await (await openTab()).edit();
  const { blocks } = doc('a', 'b', 'c');
  Object.assign(blocks[0]!, { md: HALF });
  Object.assign(blocks[1]!, { title: HALF, sub: '\ud83e', md: '👨‍👩‍👧 🇫🇷 👍🏿' });
  e.desk.remember(true);
  e.desk.edit(blocks, 16, true);
  await pass(5_000);
  assert.deepEqual(wordsOf(draft), [['', '', 'ab dQefg'], ['ab dQefg', '', '👨‍👩‍👧 🇫🇷 👍🏿'], ['', '', 'c']]);
  assert.deepEqual([e.desk.unsaved, saves.length, kept()], [false, 1, []]);
});

test('an edit kept on the device with half an emoji, which no server took, is saved again', async () => {
  const first = await (await openTab()).edit();
  failure = 'cut';
  await first.type('a', 'later');
  first.close();
  await pass(3_000);
  const [key] = kept();
  disk.set(key!, disk.get(key!)!.replace('"md":"a"', `"md":${JSON.stringify(HALF)}`));
  assert.ok(disk.get(key!)!.includes('\\ud83eQ'));
  failure = null;
  const e = await (await openTab()).edit();
  await pass(5_000);
  assert.deepEqual([wordsOf(draft), e.desk.unsaved], [[['', '', 'ab dQefg'], ['', '', 'later']], false]);
});

test('an edit that cannot be told from a newer draft waits for a press, also when the connection comes back', async () => {
  const first = await (await openTab()).edit();
  failure = 'cut';
  await first.type('a', 'b');
  first.close();
  await pass(3_000);
  failure = null;
  elsewhere('a', 'other');
  const tab = await openTab();
  const e = await tab.edit();
  const made = saves.length;
  tab.link(false);
  tab.link(true);
  heard.dispatchEvent(new Event('online'));
  await show('hidden');
  await show('visible');
  await pass(60_000);
  assert.deepEqual([e.desk.latest.current.map((b) => b.id), e.desk.unsaved, e.desk.sending, saves.length, idsOf(draft)], [['a', 'b'], true, false, made, ['a', 'other']]);
  failure = 'cut';
  void e.desk.flush();
  await pass(3_000);
  failure = null;
  await pass(40_000);
  assert.deepEqual([kept().length, saves.some((save) => save.landed && !save.ids.includes('b'))], [idsOf(draft)?.includes('b') ? 0 : 1, false]);
});

test('a page in the background waits until it is looked at', async () => {
  const e = await (await openTab()).edit();
  failure = 'cut';
  await e.type('a', 'b');
  await show('hidden');
  await pass(100);
  const made = saves.length;
  failure = null;
  await pass(60_000);
  assert.equal(saves.length, made);
  await show('visible');
  await pass(2_100);
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'b'], false]);
});

test('typing on while the tries run saves the last words', async () => {
  const e = await (await openTab()).edit();
  failure = 'cut';
  await e.type('a', 'b');
  await pass(8_000);
  await e.type('a', 'b', 'c');
  failure = null;
  await pass(31_000);
  assert.deepEqual([idsOf(draft), e.desk.unsaved, e.desk.sending], [['a', 'b', 'c'], false, false]);
});

test('a press while a try is on its way still saves', async () => {
  const e = await (await openTab()).edit();
  failure = 'cut';
  await e.type('a', 'b');
  failure = null;
  line = [];
  await pass(1_000);
  assert.equal(line.length, 1);
  const press = e.desk.flush();
  await settle();
  assert.equal(e.desk.sending, true);
  await release();
  assert.equal(await press, true);
  assert.deepEqual([idsOf(draft), e.desk.unsaved, e.desk.sending], [['a', 'b'], false, false]);
});

for (const running of [false, true])
  for (const askFails of [false, true]) {
    const how = `${running ? 'with a try on its way' : 'between two tries'}${askFails ? ', the refresh failing' : ''}`;

    test(`logging out and in as another account ends the tries (${how})`, async () => {
      const tab = await openTab();
      const e = await tab.edit();
      failure = 'cut';
      await e.type('a', 'b');
      if (running) {
        line = [];
        await pass(1_000);
        assert.equal(line.length, 1);
      }
      const out = tab.auth.logout();
      if (running) await pass(5_000);
      assert.equal(await out, true);
      const made = saves.length;
      whoFails = askFails;
      cookie = BOB;
      await tab.auth.login('bob', 'x');
      await settle();
      failure = null;
      await release();
      tab.link(false);
      tab.link(true);
      heard.dispatchEvent(new Event('online'));
      await pass(60_000);
      assert.equal(saves.length, made);
      assert.equal(draft, null);
      assert.deepEqual(kept(), []);
      whoFails = false;
      const bob = await tab.edit('bob');
      assert.deepEqual(bob.desk.latest.current.map((b) => b.id), ['a']);
      assert.equal(bob.desk.unsaved, false);
    });

    test(`the same account back after its login ended goes on, another one never sees it (${how})`, async () => {
      const tab = await openTab();
      const e = await tab.edit();
      failure = 'cut';
      await e.type('a', 'b');
      if (running) {
        line = [];
        await pass(1_000);
      }
      const made = saves.length;
      cookie = { id: null, name: null };
      tab.auth.forgetMe();
      await release();
      failure = null;
      await pass(60_000);
      assert.equal(saves.length, made);
      cookie = ANN;
      whoFails = askFails;
      await tab.auth.login('ann', 'x');
      await pass(3_000);
      whoFails = false;
      e.close();
      await pass(3_000);
      const back = await tab.edit('ann');
      await pass(5_000);
      assert.deepEqual([back.desk.latest.current.map((b) => b.id), idsOf(draft)], [['a', 'b'], ['a', 'b']]);
      assert.ok(saves.every((save) => save.by === 'ann'));
    });
  }

test('another tab logging in again as the same account does not end the tries', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'cut';
  await e.type('a', 'b');
  const mark = (await import('../src/infra/login-mark.ts')) as typeof import('../src/infra/login-mark.ts');
  mark.tellLogin('in');
  assert.equal(tab.auth.idOfThisLogin(), null);
  whoFails = true;
  await pass(10_000);
  failure = null;
  whoFails = false;
  await pass(61_000);
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'b'], false]);
});

test('no try is made while the page is not sure who is logged in', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'cut';
  await e.type('a', 'b');
  tab.store.set(tab.auth.viewerUnsureAtom, true);
  failure = null;
  const made = saves.length;
  await pass(60_000);
  assert.equal(saves.length, made);
  tab.store.set(tab.auth.viewerUnsureAtom, false);
  await pass(31_000);
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'b'], false]);
});

test('words typed before the page knows the account id are saved, and kept once the id is known', async () => {
  const tab = await openTab();
  cookie = { id: null, name: null };
  tab.auth.forgetMe();
  cookie = ANN;
  whoFails = true;
  await tab.auth.login('ann', 'x');
  await settle();
  const e = await tab.edit('ann');
  assert.equal(tab.auth.idOfThisLogin(), null);
  failure = 'cut';
  await e.type('a', 'b');
  assert.deepEqual(kept(), []);
  whoFails = false;
  await tab.auth.refreshMeInfo();
  await pass(5_000);
  assert.equal(kept().length, 1);
  failure = null;
  await pass(31_000);
  assert.deepEqual([idsOf(draft), e.desk.unsaved, kept()], [['a', 'b'], false, []]);
});

type Tab = Awaited<ReturnType<typeof openTab>>;
const typing = (e: Awaited<ReturnType<Tab['edit']>>, ...ids: string[]) => {
  e.desk.remember(true);
  e.desk.edit(doc(...ids).blocks, 16, false);
};
const loggingOut = async (done: Promise<boolean>) => {
  await pass(300);
  assert.equal(outs.length, 1);
  return done;
};
const landed = () => saves.filter((save) => save.landed).map((save) => [save.by, save.ids]);
const left = (tab: Tab) => [outs.length, tab.store.get(tab.auth.meAtom), [...disk.keys()].filter((key) => key.startsWith('about-'))];
const GONE = [1, null, []];

test('log out: words typed right before it are saved first', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  typing(e, 'a', 'last');
  line = [];
  const done = tab.auth.logout();
  await pass(1_000);
  assert.deepEqual([saves.map((save) => save.ids), outs], [[['a', 'last']], []]);
  await release();
  assert.equal(await loggingOut(done), true);
  assert.deepEqual([landed(), idsOf(draft), left(tab)], [[['ann', ['a', 'last']]], ['a', 'last'], GONE]);
});

for (const answered of [true, false])
  test(`log out everywhere goes out in the same moment with words waiting, their save ${answered ? 'answered' : 'never answered'}`, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    if (!answered) failure = 'silent';
    typing(e, 'a', 'last');
    const done = tab.auth.logoutAll();
    assert.equal(outs.length, 1);
    assert.equal(await done, true);
    await pass(30_000);
    assert.deepEqual(left(tab), GONE);
  });

test('log out: words typed while an older save is answered are saved first', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  line = [];
  await e.type('a', 'one');
  typing(e, 'a', 'one', 'two');
  const done = tab.auth.logout();
  await pass(1_000);
  assert.deepEqual([saves.length, outs], [1, []]);
  await release();
  assert.equal(await loggingOut(done), true);
  assert.deepEqual([idsOf(draft), left(tab)], [['a', 'one', 'two'], GONE]);
});

test('log out: words typed while it waits are saved too', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  typing(e, 'a', 'one');
  line = [];
  const done = tab.auth.logout();
  await pass(100);
  typing(e, 'a', 'one', 'two');
  await release();
  assert.equal(await loggingOut(done), true);
  assert.deepEqual([idsOf(draft), left(tab)], [['a', 'one', 'two'], GONE]);
});

for (const open of [true, false])
  test(`log out: words whose save failed in an outage are saved once the server is back, editor ${open ? 'open' : 'left'}`, async (t) => {
    t.mock.method(Math, 'random', () => 0.9);
    const tab = await openTab();
    const e = await tab.edit();
    failure = 'cut';
    await e.type('a', 'last');
    await pass(16_000);
    if (!open) e.close();
    await settle();
    assert.equal(e.desk.unsaved, true);
    failure = null;
    assert.equal(await loggingOut(tab.auth.logout()), true);
    assert.deepEqual([idsOf(draft), left(tab)], [['a', 'last'], GONE]);
  });

test('log out: a save from before the press that fails after it is made once more', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'cut';
  line = [];
  await e.type('a', 'last');
  failure = null;
  const done = tab.auth.logout();
  await pass(500);
  assert.deepEqual(outs, []);
  await release();
  assert.equal(await loggingOut(done), true);
  assert.deepEqual([saves.length, idsOf(draft), left(tab)], [2, ['a', 'last'], GONE]);
});

test('log out: a draft discarded in an outage does not come back', async (t) => {
  t.mock.method(Math, 'random', () => 0.9);
  const tab = await openTab();
  const e = await tab.edit();
  await e.type('a', 'draft');
  assert.deepEqual(idsOf(draft), ['a', 'draft']);
  const now = await e.desk.readLive(true);
  failure = 'cut';
  e.desk.edit(now.page.blocks, 16, true, now);
  await pass(16_000);
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'draft'], true]);
  failure = null;
  assert.equal(await loggingOut(tab.auth.logout()), true);
  assert.deepEqual([idsOf(draft), left(tab)], [['a'], GONE]);
});

test('log out: a save that is never answered holds it for five seconds and no more', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'silent';
  typing(e, 'a', 'last');
  const pressed = Date.now();
  const done = tab.auth.logout();
  await pass(4_900);
  assert.deepEqual(outs, []);
  assert.equal(await loggingOut(done), true);
  assert.equal(outs[0]!.at - pressed, 5_000);
  await pass(30_000);
  assert.deepEqual([draft, saves.length, left(tab)], [null, 1, GONE]);
});

for (const what of ['error', 'cut', 'busy', 'refused', 'logged out'] as const)
  test(`log out: a save that fails (${what}) is tried once and does not hold it`, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    failure = what;
    typing(e, 'a', 'last');
    const pressed = Date.now();
    const done = tab.auth.logout();
    await settle();
    assert.deepEqual([outs.map((out) => out.at - pressed), saves.length], [[0], 1]);
    assert.equal(await done, true);
    failure = null;
    await pass(60_000);
    assert.deepEqual([draft, saves.length, left(tab)], [null, 1, GONE]);
  });

test('log out: with nothing to save it goes out in the same moment', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  await e.type('a', 'saved');
  const made = saves.length;
  const done = tab.auth.logout();
  assert.equal(outs.length, 1);
  assert.equal(await done, true);
  assert.deepEqual([saves.length, left(tab)], [made, GONE]);
});

test('log out: the words never go over a newer draft of another device', async (t) => {
  t.mock.method(Math, 'random', () => 0.9);
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'cut';
  await e.type('a', 'mine');
  await pass(8_000);
  elsewhere('a', 'theirs');
  failure = null;
  assert.equal(await loggingOut(tab.auth.logout()), true);
  assert.deepEqual([idsOf(draft), left(tab)], [['a', 'theirs'], GONE]);
});

for (const way of ['pagehide', 'hidden'] as const)
  test(`log out: a page that goes (${way}) while it waits sends it at once`, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    failure = 'silent';
    typing(e, 'a', 'last');
    const done = tab.auth.logout();
    await pass(200);
    assert.deepEqual(outs, []);
    if (way === 'hidden') await show('hidden');
    else heard.dispatchEvent(new Event('pagehide'));
    await settle();
    assert.deepEqual(outs.map((out) => out.keepalive), [true]);
    assert.equal(await done, true);
    assert.deepEqual(left(tab), GONE);
  });

for (const next of [BOB, ANN, null])
  test(`log out: ${next?.name ?? 'nobody'} signed in by another tab while it waits is left alone`, async () => {
    const tab = await openTab();
    const mark = (await import(new URL(`../src/infra/login-mark.ts?tab=s${tabs}`, import.meta.url).href)) as typeof import('../src/infra/login-mark.ts');
    const e = await tab.edit();
    line = [];
    failure = 'cut';
    typing(e, 'a', 'secret');
    const done = tab.auth.logout();
    await pass(200);
    cookie = next ?? { id: null, name: null };
    mark.tellLogin(next ? 'in' : 'out');
    await tab.auth.askWhoAfresh();
    failure = null;
    await release();
    await pass(6_000);
    assert.equal(await done, false);
    await pass(60_000);
    assert.deepEqual([outs, cookie.name, landed()], [[], next?.name ?? null, next === ANN ? [['ann', ['a', 'secret']]] : []]);
    assert.deepEqual([tab.store.get(tab.auth.meAtom), kept()], [next?.name ?? null, []]);
  });

test('log out: a login that ends elsewhere while it waits leaves nothing on the device', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'silent';
  typing(e, 'a', 'secret');
  const done = tab.auth.logout();
  await pass(200);
  assert.equal(kept().length, 1);
  cookie = { id: null, name: null };
  tab.auth.forgetMe();
  assert.deepEqual(kept(), []);
  await pass(6_000);
  assert.equal(await done, false);
  assert.deepEqual(kept(), []);
});

test('log out everywhere goes out in the same moment while a plain log out waits', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'silent';
  typing(e, 'a', 'last');
  const one = tab.auth.logout();
  await pass(1_000);
  assert.equal(outs.length, 0);
  const all = tab.auth.logoutAll();
  assert.equal(outs.length, 1);
  await pass(5_100);
  assert.deepEqual([await one, await all, left(tab)], [false, true, GONE]);
});

test('log out: when it fails after the wait the words stay and the editor goes on saving', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  failure = 'cut';
  outFails = true;
  typing(e, 'a', 'last');
  const done = tab.auth.logout();
  await pass(60_000);
  assert.equal(await done, false);
  assert.equal(kept().length, 1);
  failure = null;
  await pass(31_000);
  assert.deepEqual([idsOf(draft), e.desk.unsaved, tab.store.get(tab.auth.meAtom)], [['a', 'last'], false, 'ann']);
});
