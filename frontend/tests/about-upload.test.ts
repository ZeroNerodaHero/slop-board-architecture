import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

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
const localStorage = {
  get length() {
    return disk.size;
  },
  key: (i: number) => [...disk.keys()][i] ?? null,
  getItem: (key: string) => disk.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (full) throw new Error('full');
    disk.set(key, value);
  },
  removeItem: (key: string) => void disk.delete(key)
};

const stamped = process.env.ABOUT_STAMPS === '1';
let stamps = stamped;
type Doc = { cols: number; blocks: AboutBlock[]; stamp?: string; over?: string[] };
type Call = { method: string; url: string; keepalive: boolean; blocks: string[] };
const ANN = { id: 'id-ann', name: 'ann' };
const BOB = { id: 'id-bob', name: 'bob' };
let cookie: { id: string | null; name: string | null } = ANN;
let live: Doc;
let draft: Doc | null;
let save: 'ok' | 'fail' | 'lost' | 'cut' = 'ok';
let publish: 'ok' | 'fail' = 'ok';
let calls: Call[] = [];
let held: (() => void)[] | null = null;
let reading: (() => void)[] | null = null;

const block = (id: string, md = id, row = 1, file = 0): AboutBlock =>
  ({ id, kind: 'text', col: 1, row, w: 4, h: 2, phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 1, href: '', title: '', sub: '', md, file, bg: 0 }) as unknown as AboutBlock;
const doc = (...ids: string[]): Doc => ({ cols: 16, blocks: ids.map((id, i) => block(id, id, 1 + i * 2)) });
const idsOf = (d: Doc | null) => d?.blocks.map((b) => (b.file ? `${b.id}:${b.file}` : b.id)) ?? null;
const says = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const pageOf = (d: Doc): AboutPage => ({ ...d, avatar: null, socials: { links: [] } }) as unknown as AboutPage;
let made = 0;
let refusals = 0;
let age = 0;
let answers: (() => void)[] | null = null;
const marks = new WeakMap<Doc, string>();
const version = () => {
  const now = draft ?? live;
  if (!marks.has(now)) marks.set(now, `fromserver${++made}`);
  return marks.get(now)!;
};
const draftSays = () => says({ ...pageOf(draft ?? live), changed: draft !== null && JSON.stringify(draft) !== JSON.stringify(live), ...(stamps ? { version: version(), owner: cookie.id, age, now: Date.now() } : {}) });

globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const body = typeof init?.body === 'string' && init.body.startsWith('{') ? (JSON.parse(init.body) as Doc) : null;
  if (url === '/api/me') return says(cookie);
  if (url === '/api/login') return says({ name: cookie.name });
  if (url === '/api/logout') {
    cookie = { id: null, name: null };
    return says(null);
  }
  if (!url.startsWith('/api/users/')) return says({});
  const okS = (x: string) => /^[A-Za-z0-9-]{8,64}$/.test(x);
  if (stamps && body && ((body.stamp !== undefined && !okS(body.stamp)) || (body.over && (body.over.length > 64)))) throw new Error('BAD STAMP');
  calls.push({ method, url, keepalive: init?.keepalive === true, blocks: idsOf(body) ?? [] });
  if (url.endsWith('/publish')) {
    if (publish === 'fail') return says({ error: 'no' }, 500);
    if (stamps && body?.stamp && body.stamp === version()) return draftSays();
    if (stamps && body?.over && !body.over.includes(version())) { return says({ error: 'the draft changed since', code: 'draft_moved', version: version(), age, now: Date.now() }, 409); }
    live = body?.blocks ? { cols: body.cols, blocks: body.blocks } : { ...(draft ?? live) };
    draft = null;
    if (stamps) marks.set(live, body?.stamp ?? `fromserver${++made}`);
    return draftSays();
  }
  if (url.endsWith('/draft')) {
    const answer = draftSays();
    if (reading) await new Promise<void>((go) => reading?.push(go));
    return answer;
  }
  if (method === 'GET') return says(pageOf(live));
  const mode = save;
  if (held) await new Promise<void>((go) => held?.push(go));
  if (mode === 'cut') throw new TypeError('failed to fetch');
  if (mode === 'fail') return says({ error: 'nope' }, 500);
  if (stamps && body!.over && !body!.over.includes(version()) && body!.stamp !== version()) {
    refusals += 1;
    return says({ error: 'the draft changed since', code: 'draft_moved', version: version(), age, now: Date.now() }, 409);
  }
  draft = { cols: body!.cols, blocks: body!.blocks };
  if (stamps && body!.stamp) marks.set(draft, body!.stamp);
  if (mode === 'lost') throw new TypeError('failed to fetch');
  const answer = draftSays();
  if (answers) await new Promise<void>((go) => answers?.push(go));
  return answer;
}) as typeof fetch;

const settle = async () => {
  for (let i = 0; i < 25; i++) await new Promise((done) => setImmediate(done));
  for (const from = performance.now(); performance.now() < from + 4; );
};

let tabs = 0;
const neverAgain = { asking: () => undefined, missed: () => false, missing: () => false, waiting: () => false, returned: () => undefined, stop: () => undefined };
async function openTab(who = ANN) {
  cookie = who;
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const world = () => Object.assign(globalThis, { window, document, localStorage, location: new URL('http://localhost/'), __BUILD__: 'test' });
  world();
  const src = (file: string) => import(new URL(`../src/infra/${file}?tab=k${tabs}`, import.meta.url).href);
  const desks = (await src('about-desk.ts')) as typeof import('../src/infra/about-desk.ts');
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts');
  tabs += 1;
  await auth.loadMe();
  const edit = async (name = who.name) => {
    world();
    const desk = await desks.openDesk(name);
    Object.assign(desk, { again: neverAgain });
    const close = desk.open({
      changed: () => undefined,
      saved: () => undefined,
      place: (id, part) => {
        desk.remember(true);
        desk.edit(desk.latest.current.map((b) => (b.id === id ? { ...b, ...part } : b)), 16, true);
      },
      stopped: () => undefined
    });
    await settle();
    return {
      desk,
      close,
      shows: () => idsOf({ cols: 16, blocks: desk.latest.current }),
      undo: async () => {
        world();
        const back = desk.step('undo');
        if (back) desk.edit(back.blocks, back.cols, true);
        await wait(5);
        await settle();
        return idsOf(back);
      },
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
  return { auth, desks, edit, hide };
}
type Tab = Awaited<ReturnType<typeof openTab>>;
const puts = () => calls.filter((c) => c.method === 'PUT');
const keptIds = () => [...disk].filter(([k]) => k.startsWith('about-kept:') || k.startsWith('about-edit:')).map(([k, v]) => [k, idsOf(JSON.parse(v) as Doc)] as const);
type Desk = import('../src/infra/about-desk.ts').AboutDesk;
const uploading = (desk: Desk, id: string) => {
  let end: (file: number | null) => void = () => undefined;
  const file = new Promise<number | null>((done) => (end = done));
  const done = desk.carry(id, (carry) => carry(async () => file).then((n) => (n === null ? null : { file: n, video: false })));
  return { done, end };
};
const went = async (desk: Desk) => {
  let said: boolean | 'lost' | null = null;
  void desk.settled().then((landed) => (said = landed), () => (said = 'lost'));
  await settle();
  return () => said;
};
const shown = (desk: Desk) => idsOf({ cols: 16, blocks: desk.latest.current });
const replaced = (desk: Desk, page: Doc) => {
  desk.dropUploads();
  desk.remember(true);
  desk.edit(page.blocks, page.cols, true);
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

beforeEach(() => {
  stamps = stamped;
  refusals = 0;
  age = 0;
  answers = null;
  disk.clear();
  full = false;
  live = doc('a');
  draft = null;
  save = 'ok';
  publish = 'ok';
  calls = [];
  held = null;
  reading = null;
});

test('publish waits for a running upload and the saved draft names the picture', async () => {
  const e = await (await openTab()).edit();
  const up = uploading(e.desk, 'a');
  const said = await went(e.desk);
  assert.equal(said(), null);
  up.end(77);
  await settle();
  assert.equal(said(), true);
  assert.equal(await e.desk.flush(), true);
  assert.deepEqual(idsOf(draft), ['a:77']);
});

test('publish does not wait without an upload, for a deleted block or after a failed one', async () => {
  live = doc('a', 'b');
  const e = await (await openTab()).edit();
  assert.equal((await went(e.desk))(), false);
  const gone = uploading(e.desk, 'b');
  e.set(true, 'a');
  assert.equal((await went(e.desk))(), false);
  const failed = uploading(e.desk, 'a');
  failed.end(null);
  await failed.done;
  assert.equal((await went(e.desk))(), false);
  gone.end(5);
  await settle();
  assert.equal(await e.desk.flush(), true);
  assert.deepEqual(idsOf(draft), ['a']);
});

test('an upload that fails while publish waits stops that press, the next one goes on', async () => {
  const e = await (await openTab()).edit();
  const up = uploading(e.desk, 'a');
  const said = await went(e.desk);
  up.end(null);
  await settle();
  assert.equal(said(), 'lost');
  assert.equal((await went(e.desk))(), false);
});

test('an endless upload gives publish back and its late answer changes nothing', async (t) => {
  const tab = await openTab();
  const e = await tab.edit();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const up = uploading(e.desk, 'a');
  const said = await went(e.desk);
  for (let ms = 0; ms < tab.desks.QUIET_MS; ms += 1000) {
    assert.equal(said(), null);
    t.mock.timers.tick(1000);
    await settle();
  }
  assert.equal(said(), 'lost');
  assert.equal((await went(e.desk))(), false);
  up.end(77);
  await up.done;
  assert.deepEqual(idsOf({ cols: 16, blocks: e.desk.latest.current }), ['a']);
});

test('a slow upload that keeps moving is waited for', async (t) => {
  const e = await (await openTab()).edit();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let move = (): void => undefined;
  let end = (): void => undefined;
  void e.desk.carry('a', (carry) =>
    carry(async (seen) => {
      move = seen;
      await new Promise<void>((done) => (end = done));
      return { file: 77, video: false };
    })
  );
  const said = await went(e.desk);
  for (let s = 0; s < 120; s++) {
    if (s % 20 === 0) move();
    t.mock.timers.tick(1000);
    await settle();
  }
  assert.equal(said(), null);
  end();
  await settle();
  assert.equal(said(), true);
});

test('the newest picture of a block wins, in any order of answers', async () => {
  const e = await (await openTab()).edit();
  const first = uploading(e.desk, 'a');
  const second = uploading(e.desk, 'a');
  second.end(2);
  first.end(1);
  await Promise.all([first.done, second.done]);
  assert.deepEqual(idsOf({ cols: 16, blocks: e.desk.latest.current }), ['a:2']);
});

test('an upload that ends after leaving lands in the draft, and never live', async () => {
  live = doc('a', 'b');
  const e = await (await openTab()).edit();
  const one = uploading(e.desk, 'a');
  const two = uploading(e.desk, 'b');
  e.set(false, 'a', 'b', 'c');
  e.close();
  await settle();
  one.end(1);
  two.end(2);
  await Promise.all([one.done, two.done]);
  assert.deepEqual(idsOf(draft), ['a:1', 'b:2', 'c']);
  assert.deepEqual(idsOf(live), ['a', 'b']);
  assert.deepEqual(keptIds(), []);
});

test('an upload that ends after leaving lands in the newer draft, not over it', async () => {
  const e = await (await openTab()).edit();
  const up = uploading(e.desk, 'a');
  e.set(false, 'a', 'old');
  e.close();
  await settle();
  draft = doc('a', 'newer');
  up.end(77);
  await up.done;
  assert.deepEqual(idsOf(draft), ['a:77', 'newer']);
});

test('uploads that end together all land in the newer draft', async () => {
  live = doc('a', 'b', 'c');
  const e = await (await openTab()).edit();
  const ups = ['a', 'b', 'c'].map((id) => uploading(e.desk, id));
  e.close();
  await settle();
  draft = doc('a', 'b', 'c', 'newer');
  ups.forEach((up, i) => up.end(i + 1));
  await Promise.all(ups.map((up) => up.done));
  assert.deepEqual(idsOf(draft), ['a:1', 'b:2', 'c:3', 'newer']);
});

test('a picture that lands in an open editor does not go over what was saved after it was picked', { skip: !stamped }, async () => {
  for (const typed of [false, true]) {
    draft = null;
    const e = await (await openTab()).edit();
    const up = uploading(e.desk, 'a');
    await wait(3);
    if (typed) e.set(false, 'a', 'mine');
    await wait(5);
    draft = doc('a', 'phone');
    age = 0;
    up.end(9);
    await up.done;
    await e.desk.flush(true).catch(() => undefined);
    await settle();
    assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a', 'phone'], true]);
    const later = uploading(e.desk, 'a');
    age = 60_000;
    later.end(10);
    await later.done;
    await wait(800);
    await settle();
    assert.deepEqual([idsOf(draft), e.shows(), e.desk.tells, e.desk.unsaved], [['a', 'phone'], ['a', 'phone'], true, false]);
    const own = typed ? ['a:10', 'mine'] : ['a:10'];
    assert.deepEqual(await e.undo(), own);
    assert.deepEqual([idsOf(draft), e.shows(), e.desk.unsaved], [own, own, false]);
  }
});

test('a picture picked after another device saved never goes over its draft in an editor opened with a kept edit: one undo saves the picture', { skip: !stamped }, async () => {
  const first = await (await openTab()).edit();
  save = 'cut';
  first.set(true, 'a', 'mine');
  await wait(5);
  await settle();
  save = 'ok';
  const e = await (await openTab()).edit();
  await settle();
  assert.deepEqual([idsOf(draft), keptIds()], [['a', 'mine'], []]);
  draft = doc('a', 'phone');
  const wrote = Date.now();
  await wait(150);
  const up = uploading(e.desk, 'a');
  await wait(20);
  age = Date.now() - wrote - 5;
  up.end(9);
  await up.done;
  await wait(20);
  await settle();
  assert.deepEqual([idsOf(draft), e.shows(), e.desk.tells, e.desk.unsaved], [['a', 'phone'], ['a', 'phone'], true, false]);
  assert.deepEqual(await e.undo(), ['a:9', 'mine']);
  assert.deepEqual([idsOf(draft), e.shows(), e.desk.unsaved], [['a:9', 'mine'], ['a:9', 'mine'], false]);
});

test('a picture that lands leaves the newer kept edit of another tab on the device', { skip: !stamped }, async () => {
  const e = await (await openTab()).edit();
  const up = uploading(e.desk, 'a');
  await wait(3);
  const other = await (await openTab()).edit();
  save = 'cut';
  other.set(true, 'a', 'newer');
  await wait(5);
  await settle();
  up.end(7);
  await up.done;
  await wait(5);
  await settle();
  assert.deepEqual(keptIds().map(([, ids]) => ids), [['a', 'newer']]);
});

test('a picture that lands does not bring back what another tab discarded', { skip: !stamped }, async () => {
  const e = await (await openTab()).edit();
  const up = uploading(e.desk, 'a');
  save = 'cut';
  e.set(true, 'a', 'mine');
  await wait(5);
  await settle();
  save = 'ok';
  const other = await (await openTab()).edit();
  await wait(5);
  await settle();
  assert.deepEqual(idsOf(draft), ['a', 'mine']);
  await wait(3);
  other.set(true, 'a');
  await wait(5);
  await settle();
  up.end(7);
  await up.done;
  await wait(800);
  await settle();
  assert.deepEqual([idsOf(draft), e.desk.unsaved], [['a'], true]);
});

for (const first of ['an edit', 'another picture']) {
  test(`a picture waiting behind ${first} whose answer is slow never goes over a newer draft`, async () => {
    live = doc('a', 'b');
    const e = await (await openTab()).edit();
    const a = uploading(e.desk, 'a');
    const b = uploading(e.desk, 'b');
    const slow: (() => void)[] = [];
    answers = slow;
    if (first === 'an edit') e.set(false, 'a', 'b', 'typed');
    e.close();
    await settle();
    if (first === 'another picture') a.end(1);
    await settle();
    assert.equal(slow.length, 1);
    await wait(20);
    draft = { cols: 16, blocks: [...draft!.blocks, block('phone')] };
    age = 5;
    b.end(2);
    await settle();
    answers = null;
    slow[0]!();
    if (first === 'an edit') a.end(null);
    await Promise.all([a.done, b.done]);
    assert.deepEqual(idsOf(draft), first === 'an edit' ? ['a', 'b:2', 'typed', 'phone'] : ['a:1', 'b:2', 'phone']);
  });
}

for (const newer of [false, true]) test(`a picture that lands after a publish of another device's draft leaves that draft in place${newer ? ', the api changed to stamps meanwhile' : ''}`, { skip: stamped }, async () => {
  const e = await (await openTab()).edit();
  const up = uploading(e.desk, 'a');
  e.set(true, 'a', 'mine');
  await wait(5);
  await settle();
  draft = doc('a', 'phone');
  stamps = newer;
  await e.desk.goLive(async () => (await (await fetch('/api/users/ann/about-blocks/publish', { method: 'POST' })).json()) as AboutPage);
  e.close();
  await settle();
  up.end(9);
  await up.done;
  assert.deepEqual(idsOf(draft), ['a:9', 'phone']);
});

test('a landing refused after a switch of account asks for nothing more', { skip: !stamped }, async () => {
  const tab = await openTab();
  const e = await tab.edit();
  const up = uploading(e.desk, 'a');
  e.close();
  await settle();
  draft = doc('a', 'phone');
  const slow: (() => void)[] = [];
  held = slow;
  up.end(9);
  await settle();
  assert.equal(slow.length, 1);
  await tab.auth.logout();
  cookie = BOB;
  await tab.auth.login('bob', 'x');
  held = null;
  calls = [];
  slow[0]!();
  await up.done;
  await settle();
  assert.deepEqual(calls, []);
  assert.deepEqual(idsOf(draft), ['a', 'phone']);
});

test('a newer draft without the block, or with another picture in it, is left alone', async () => {
  for (const theirs of [doc('other'), { cols: 16, blocks: [block('a', 'a', 1, 5)] }]) {
    draft = null;
    calls = [];
    refusals = 0;
    const e = await (await openTab()).edit();
    const up = uploading(e.desk, 'a');
    e.close();
    await settle();
    draft = theirs;
    up.end(77);
    await up.done;
    assert.equal(puts().length - refusals, 0);
  }
});

test('an upload that ends in a reopened editor lands there', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  const up = uploading(e.desk, 'a');
  e.close();
  await settle();
  const back = await tab.edit();
  back.set(false, 'a', 'typed');
  assert.equal((await went(back.desk))(), null);
  up.end(77);
  await up.done;
  assert.deepEqual(idsOf({ cols: 16, blocks: back.desk.latest.current }), ['a:77', 'typed']);
  assert.equal(await back.desk.flush(), true);
  assert.deepEqual(idsOf(draft), ['a:77', 'typed']);
});

test('an upload that ends while the editor is being reopened is in the reopened editor', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  const up = uploading(e.desk, 'a');
  e.close();
  await settle();
  const slow: (() => void)[] = [];
  reading = slow;
  const opening = tab.edit();
  await settle();
  assert.equal(slow.length, 1);
  reading = null;
  up.end(77);
  await settle();
  slow[0]!();
  const back = await opening;
  await up.done;
  assert.deepEqual(idsOf({ cols: 16, blocks: back.desk.latest.current }), ['a:77']);
  back.set(true, 'a', 'b');
  await wait(5);
  await settle();
  assert.equal(back.desk.unsaved, false);
});

test('a picture whose save failed after leaving is back on the next visit', async () => {
  const e = await (await openTab()).edit();
  const up = uploading(e.desk, 'a');
  e.close();
  await settle();
  save = 'fail';
  up.end(77);
  await up.done;
  save = 'ok';
  assert.deepEqual(keptIds(), [['about-edit:id-ann:3', ['a:77']]]);
  await (await openTab()).edit();
  await settle();
  assert.deepEqual(idsOf(draft), ['a:77']);
});

test('an unsaved edit of another tab is not lost to a finished upload', async () => {
  const one = await (await openTab()).edit();
  const up = uploading(one.desk, 'a');
  one.close();
  await settle();
  const two = await (await openTab()).edit();
  save = 'fail';
  two.set(true, 'a', 'theirs');
  await wait(5);
  await settle();
  save = 'ok';
  up.end(77);
  await up.done;
  assert.deepEqual(idsOf(draft), ['a:77', 'theirs']);
});

test('hiding the page while a landing checks for a newer draft sends nothing unchecked', async () => {
  refusals = 0;
  const tab = await openTab();
  const e = await tab.edit();
  const up = uploading(e.desk, 'a');
  e.close();
  await settle();
  draft = doc('a', 'newer');
  const slow: (() => void)[] = [];
  reading = slow;
  up.end(77);
  await settle();
  await tab.hide();
  assert.equal(puts().length - refusals, 0);
  reading = null;
  slow.forEach((go) => go());
  await up.done;
  assert.deepEqual(idsOf(draft), ['a:77', 'newer']);
});

test('a discarded upload lands nowhere, editor open or left, and publish does not wait for it', async () => {
  for (const left of [false, true]) {
    draft = null;
    live = doc('a');
    const e = await (await openTab()).edit();
    const up = uploading(e.desk, 'a');
    replaced(e.desk, live);
    assert.equal((await went(e.desk))(), false);
    assert.equal(await e.desk.flush(), true);
    if (left) e.close();
    await settle();
    calls = [];
    up.end(77);
    await up.done;
    await settle();
    assert.deepEqual(shown(e.desk), ['a']);
    assert.deepEqual(idsOf(draft), ['a']);
    assert.equal(puts().length, 0);
    assert.equal(e.desk.changed, false);
  }
});

test('a discard while publish waits lets it go on, whatever the upload says later', async () => {
  for (const answer of [77, null]) {
    const e = await (await openTab()).edit();
    const up = uploading(e.desk, 'a');
    const said = await went(e.desk);
    assert.equal(said(), null);
    replaced(e.desk, live);
    await settle();
    assert.equal(said(), false);
    up.end(answer);
    await up.done;
    assert.equal((await went(e.desk))(), false);
    assert.deepEqual(shown(e.desk), ['a']);
    e.close();
    await settle();
  }
});

test('a discard drops the upload of a removed block and of an editor left before', async () => {
  live = doc('a', 'b');
  const tab = await openTab();
  const e = await tab.edit();
  const before = uploading(e.desk, 'a');
  e.close();
  await settle();
  const back = await tab.edit();
  const removed = uploading(back.desk, 'b');
  back.set(true, 'a');
  replaced(back.desk, live);
  before.end(1);
  removed.end(2);
  await Promise.all([before.done, removed.done]);
  assert.deepEqual(shown(back.desk), ['a', 'b']);
  await back.desk.flush();
});

test('an upload after a discard works on the same block, before and after the old one answers', async () => {
  const e = await (await openTab()).edit();
  const old = uploading(e.desk, 'a');
  replaced(e.desk, live);
  const next = uploading(e.desk, 'a');
  const said = await went(e.desk);
  old.end(1);
  await old.done;
  assert.equal(said(), null);
  next.end(2);
  await settle();
  assert.equal(said(), true);
  assert.equal(await e.desk.flush(), true);
  assert.deepEqual(idsOf(draft), ['a:2']);
});

const goLive = (desk: Desk) =>
  desk.goLive(async (screen, turn) => (await (await fetch('/api/users/ann/about-blocks/publish', { method: 'POST', body: JSON.stringify({ ...screen, ...turn }) })).json()) as AboutPage);

for (const [what, after] of [
  ['nothing', null],
  ['more words', ['a', 'typed']],
  ['its block removed', ['b']]
] as const)
  test(`a press on publish during an upload puts the picture live, ${what} after the press`, async () => {
    live = doc('a', 'b');
    const e = await (await openTab()).edit();
    const { done, end } = uploading(e.desk, 'a');
    e.desk.finish(true);
    if (after) e.set(true, ...after);
    const said = await went(e.desk);
    assert.equal(said(), null);
    end(77);
    await done;
    await settle();
    assert.equal(said(), true);
    assert.equal(await e.desk.flush(true), true);
    await goLive(e.desk);
    e.close();
    await settle();
    assert.deepEqual([idsOf(live), idsOf(draft)], [['a:77', 'b'], after ? after.map((id) => (id === 'a' ? 'a:77' : id)) : null]);
  });

test('a press on publish whose picture was dropped by a preset puts nothing live', async () => {
  const e = await (await openTab()).edit();
  const { end } = uploading(e.desk, 'a');
  e.desk.finish(true);
  const said = await went(e.desk);
  replaced(e.desk, doc('preset'));
  end(77);
  await settle();
  assert.equal(said(), 'lost');
  e.desk.stop('not published: upload failed');
  assert.equal(await e.desk.flush(), true);
  assert.deepEqual([idsOf(live), idsOf(draft), e.desk.changed], [['a'], ['preset'], true]);
});

test('an upload discarded before it was sent knows it', async () => {
  const e = await (await openTab()).edit();
  let ready = (): void => undefined;
  let sent = false;
  const done = e.desk.carry('a', async (carry, dropped) => {
    await new Promise<void>((go) => (ready = go));
    if (dropped()) return null;
    sent = true;
    return carry(async () => ({ file: 77, video: false }));
  });
  replaced(e.desk, live);
  ready();
  await done;
  assert.equal(sent, false);
  assert.deepEqual(shown(e.desk), ['a']);
  await e.desk.flush();
});

for (const [how, leave] of [
  ['signed out', async (tab: Tab) => tab.auth.logout()],
  ['signed out and in again', async (tab: Tab) => {
    await tab.auth.logout();
    cookie = ANN;
    await tab.auth.login('ann', 'x');
  }],
  ['switched to another account', async (tab: Tab) => {
    await tab.auth.logout();
    cookie = BOB;
    await tab.auth.login('bob', 'x');
  }],
  ['switched with the refresh failing', async (tab: Tab) => {
    await tab.auth.logout();
    cookie = BOB;
    await tab.auth.login('bob', 'x');
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/me') throw new TypeError('failed to fetch');
      return real(url, init);
    }) as typeof fetch;
    await tab.auth.reloadMe();
    globalThis.fetch = real;
  }],
  ['the name now another account', async (tab: Tab) => {
    cookie = { id: 'id-other', name: 'ann' };
    await tab.auth.reloadMe();
  }],
  ['signed out in another tab', async () => {
    await (await openTab()).auth.logout();
  }]
] as const) {
  for (const closed of [true, false]) {
    test(`${how}: an upload still running writes and reads nothing, editor ${closed ? 'left' : 'open'}`, async () => {
      const tab = await openTab();
      const e = await tab.edit();
      const up = uploading(e.desk, 'a');
      if (closed) e.close();
      await settle();
      await leave(tab);
      await settle();
      calls = [];
      up.end(77);
      await up.done;
      await settle();
      assert.deepEqual(calls, []);
      assert.deepEqual(keptIds(), []);
      assert.equal(draft, null);
    });
  }
}

test('an account change while the landing reads the draft writes nothing', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  const up = uploading(e.desk, 'a');
  e.close();
  await settle();
  const slow: (() => void)[] = [];
  reading = slow;
  up.end(77);
  await settle();
  const sentBefore = puts().length;
  await tab.auth.logout();
  cookie = BOB;
  await tab.auth.login('bob', 'x');
  reading = null;
  slow.forEach((go) => go());
  await up.done;
  await settle();
  assert.equal(puts().length, sentBefore);
  assert.equal(sentBefore, stamps ? 1 : 0);
  assert.deepEqual(keptIds(), []);
});
