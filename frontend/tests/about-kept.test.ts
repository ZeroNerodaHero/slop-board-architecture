import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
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

type Doc = { cols: number; blocks: AboutBlock[] };
type Call = { method: string; url: string; keepalive: boolean; blocks: string[] };
const ANN = { id: 'id-ann', name: 'ann' };
const BOB = { id: 'id-bob', name: 'bob' };
let cookie: { id: string | null; name: string | null } = ANN;
let live: Doc;
let draft: Doc | null;
let save: 'ok' | 'fail' | 'lost' | 'cut' | 'hang' = 'ok';
let publish: 'ok' | 'fail' | 'hang' = 'ok';
let stalled: (() => void)[] | null = null;
let calls: Call[] = [];
let held: (() => void)[] | null = null;
let onPublish: (() => void) | null = null;

const block = (id: string, md = id, row = 1): AboutBlock =>
  ({ id, kind: 'text', col: 1, row, w: 4, h: 2, phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 1, href: '', title: '', sub: '', md, file: 0, bg: 0 }) as unknown as AboutBlock;
const doc = (...ids: string[]): Doc => ({ cols: 16, blocks: ids.map((id, i) => block(id, id, 1 + i * 2)) });
const idsOf = (d: Doc | null) => d?.blocks.map((b) => b.id) ?? null;
const says = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const pageOf = (d: Doc): AboutPage => ({ ...d, avatar: null, socials: { links: [] } }) as unknown as AboutPage;
const draftSays = () => says({ ...pageOf(draft ?? live), changed: draft !== null && JSON.stringify(draft) !== JSON.stringify(live) });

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
  calls.push({ method, url, keepalive: init?.keepalive === true, blocks: idsOf(body) ?? [] });
  if (url.endsWith('/publish')) {
    if (publish === 'hang') return new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(init.signal?.reason)));
    if (stalled) await new Promise<void>((go) => stalled?.push(go));
    if (publish === 'fail') return says({ error: 'no' }, 500);
    onPublish?.();
    live = body ? { cols: body.cols, blocks: body.blocks } : (draft ?? live);
    draft = null;
    return says({ ...pageOf(live), changed: false });
  }
  if (url.endsWith('/draft')) return draftSays();
  if (method === 'GET') return says(pageOf(live));
  const mode = save;
  if (held) await new Promise<void>((go) => held?.push(go));
  if (mode === 'hang') return new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(init.signal?.reason)));
  if (mode === 'cut') throw new TypeError('failed to fetch');
  if (mode === 'fail') return says({ error: 'nope' }, 500);
  draft = { cols: body!.cols, blocks: body!.blocks };
  if (mode === 'lost') throw new TypeError('failed to fetch');
  return draftSays();
}) as typeof fetch;

const settle = async () => {
  for (let i = 0; i < 25; i++) await new Promise((done) => setImmediate(done));
};

let tabs = 0;
async function openTab(who = ANN) {
  cookie = who;
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const world = () => Object.assign(globalThis, { window, document, localStorage, location: new URL('http://localhost/'), __BUILD__: 'test' });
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
const puts = () => calls.filter((c) => c.method === 'PUT');
const keptIds = () => [...disk].filter(([k]) => k.startsWith('about-kept:')).map(([k, v]) => [k, idsOf(JSON.parse(v) as Doc)] as const);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

beforeEach(() => {
  disk.clear();
  full = false;
  live = doc('a');
  draft = null;
  save = 'ok';
  publish = 'ok';
  stalled = null;
  calls = [];
  held = null;
  onPublish = null;
});

test('an edit is on the device at once and leaves it when the server has it', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'b');
  assert.deepEqual(keptIds(), [['about-kept:id-ann:', ['a', 'b']]]);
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
  assert.equal(puts().length, 0);
  e.close();
  await settle();
  assert.equal(puts().length, 0);
  assert.deepEqual(keptIds(), []);
  await failedEdit('a', 'mine');
  draft = doc('a', 'newer');
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'newer']);
  assert.equal(puts().length, 0);
  assert.deepEqual(keptIds(), []);
});

test('a page published since wins, also when the draft reads the same', async () => {
  draft = doc('a', 'd');
  await failedEdit('a', 'd', 'mine');
  live = draft;
  draft = null;
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'd']);
  assert.equal(puts().length, 0);
  assert.deepEqual(keptIds(), []);
});

test('an edit made after this editor published is still put back', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'b');
  await wait(5);
  assert.equal(await e.desk.flush(), true);
  await e.desk.goLive(async () => {
    live = draft ?? live;
    draft = null;
    return pageOf(live);
  });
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

test('discard goes to the published page of the moment the editor opened', async () => {
  const { gridded } = await import('../src/infra/about-blocks.ts');
  const text = readFileSync(join(import.meta.dirname, '../src/shared-components/about/AboutEditor.tsx'), 'utf8');
  const body = text.match(/const discard = \(\) => \{\n([\s\S]*?)\n {2}\};/)?.[1] ?? '';
  const press = new Function('desk', 'live', 'gridded', 'apply', 'saveNow', 'record', 'keepSel', 'dropUploads', `{${body}}`);
  for (const waiting of [null, doc('a', 'draft')]) {
    const tab = await openTab();
    live = doc('a', 'old');
    const loaded = pageOf(live);
    live = doc('new1', 'new2');
    draft = waiting;
    const e = await tab.edit();
    e.set(true, 'new1', 'mine');
    await wait(5);
    await settle();
    const apply = (blocks: AboutBlock[], cols: number) => e.desk.edit(blocks, cols, true);
    press(e.desk, loaded, gridded, apply, {}, () => undefined, () => undefined, () => e.desk.dropUploads());
    await wait(5);
    await settle();
    assert.deepEqual(idsOf(draft), ['new1', 'new2']);
    assert.equal(e.desk.changed, false);
    e.close();
    await settle();
  }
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
  assert.deepEqual(e.desk.live.blocks.map((b) => b.id), ['a', 'b']);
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
  assert.deepEqual(bob.desk.live.blocks.map((b) => b.id), ['bob1']);
  bob.close();
  cookie = ANN;
  live = doc('ann2');
  await tab.auth.reloadMe();
  const ann = await tab.edit('ann');
  assert.deepEqual(ann.desk.live.blocks.map((b) => b.id), ['ann2']);
  ann.close();
});

test('an editor whose published page cannot be read does not open', async () => {
  const tab = await openTab();
  draft = doc('a', 'draft');
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => (url.endsWith('/about-blocks') ? says({ error: 'down' }, 500) : real(url, init))) as typeof fetch;
  await assert.rejects(tab.desks.openDesk('ann'));
  globalThis.fetch = real;
  assert.deepEqual((await tab.edit()).desk.live.blocks.map((b) => b.id), ['a']);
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
  await tab.auth.logout();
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

test('a broken kept copy is ignored', async () => {
  for (const broken of ['{"blocks":[null]}', '{', 'null', '7']) {
    disk.set('about-kept:id-ann:', broken);
    disk.set('about-kept:id-ann:old', broken);
    const e = await (await openTab()).edit();
    assert.deepEqual(e.desk.latest.current.map((b) => b.id), ['a']);
    assert.deepEqual([...disk.keys()].filter((key) => key.startsWith('about-kept:')), []);
  }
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
    assert.equal(puts().length, 0, way);
    assert.deepEqual(idsOf(draft), ['a', 'theirs'], way);
    assert.equal(e.desk.unsaved, true);
    assert.equal(e.desk.sending, false);
  }
});

test('retry is a press and still saves', async () => {
  const { e } = await failedEdit('a', 'mine');
  draft = doc('a', 'theirs');
  assert.equal(await e.desk.flush(), true);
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
  new tab.desks.AboutDesk('ann', pageOf(live), pageOf(live));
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
async function hung(ms: number, run: () => Promise<void>) {
  AbortSignal.timeout = (asked) => {
    assert.ok(asked >= 15_000 && asked < 16_000, String(asked));
    return endless.call(AbortSignal, ms);
  };
  try {
    await run();
  } finally {
    AbortSignal.timeout = endless;
  }
}

test('a save that never answers fails after its time, shows retry, and later saves and publish work', () =>
  hung(60, async () => {
    const tab = await openTab();
    const e = await tab.edit();
    save = 'hang';
    e.set(true, 'a', 'b');
    await wait(5);
    assert.equal(e.desk.sending, true);
    await wait(80);
    assert.deepEqual([e.desk.unsaved, e.desk.sending], [true, false]);
    save = 'ok';
    assert.equal(await e.desk.flush(), true);
    e.set(true, 'a', 'b', 'c');
    assert.equal(await e.desk.flush(), true);
    assert.deepEqual(idsOf(draft), ['a', 'b', 'c']);
    assert.deepEqual(keptIds(), []);
  }));

test('edits made while a save hangs wait as one save, and a press waits for the newest', () =>
  hung(80, async () => {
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
    assert.equal(await pressed, true);
    assert.deepEqual(puts().map((c) => c.blocks), [['a', 'b'], ['a', 'f']]);
    assert.deepEqual(idsOf(draft), ['a', 'f']);
    assert.deepEqual([e.desk.unsaved, e.desk.sending], [false, false]);
  }));

test('an editor opened again behind a hung save saves once that one is given up', () =>
  hung(200, async () => {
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
    assert.equal(await again.desk.flush(), true);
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

const loginEnds: Record<string, (tab: Tab) => Promise<void>> = {
  'was asked about again': async (tab) => void tab.auth.askWhoAfresh(),
  'ended by itself': async (tab) => tab.auth.forgetMe(),
  'was ended by a pressed log out': async (tab) => void (await tab.auth.logout())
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
  assert.deepEqual(keptIds(), [['about-kept:id-ann:', ['a', 'old']]]);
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

test('an edit the device could not store is not sent beside a newer save on its way', async () => {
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
  assert.deepEqual(puts().map((c) => c.blocks), [['a', 'new']]);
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

test('copies kept under a name move to the account, the current name first', async () => {
  await failedEdit('a', 'mine');
  const { at, ...old } = JSON.parse(disk.get('about-kept:id-ann:')!) as { at: number } & Doc;
  assert.ok(Date.now() - at < 5000);
  disk.clear();
  disk.set('about-kept:id-ann:before', JSON.stringify({ ...old, blocks: doc('a', 'stranded').blocks }));
  disk.set('about-kept:id-ann:ann', JSON.stringify(old));
  await openTab({ id: null, name: null } as never);
  assert.equal(keptIds().length, 2);
  await openTab();
  assert.deepEqual(keptIds(), [['about-kept:id-ann:', ['a', 'mine']]]);
});

test('a kept edit ends 30 days after the last change', async () => {
  for (const [days, left] of [
    [29, 1],
    [31, 0]
  ] as const) {
    disk.clear();
    await failedEdit('a', 'mine');
    const kept = JSON.parse(disk.get('about-kept:id-ann:')!) as object;
    disk.set('about-kept:id-ann:', JSON.stringify({ ...kept, at: Date.now() - days * 86_400_000 }));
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

test('a pressed log out whose answer was never heard still clears the edit', async () => {
  const { tab } = await failedEdit('a', 'secret');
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
  assert.deepEqual(keptIds(), [['about-kept:id-ann:', ['secret']]]);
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
    assert.deepEqual(keptIds(), [['about-kept:id-bob:', ['a', 'later']]]);
    save = 'ok';
    assert.equal(await bob.desk.flush(true), true);
    assert.deepEqual(idsOf(draft), ['a', 'later']);
  } finally {
    release();
  }
});

test('a clock that was ahead does not cost the edit', async () => {
  await failedEdit('a', 'mine');
  const kept = JSON.parse(disk.get('about-kept:id-ann:')!) as object;
  disk.set('about-kept:id-ann:', JSON.stringify({ ...kept, at: Date.now() + 365 * 86_400_000 }));
  await openTab({ id: null, name: null } as never);
  const { at } = JSON.parse(disk.get('about-kept:id-ann:')!) as { at: number };
  assert.ok(at <= Date.now());
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'mine']);
});

async function pressPublish(desk: import('../src/infra/about-desk.ts').AboutDesk) {
  const { finish, NOT_SAVED } = await import('../src/infra/about-finish.ts');
  const { wireBlock } = await import('../src/infra/about-blocks.ts');
  const { api } = await import('../src/infra/api.ts');
  const text = readFileSync(join(import.meta.dirname, '../src/shared-components/about/AboutEditor.tsx'), 'utf8');
  const part = (name: string) => text.match(new RegExp(`  const ${name} = async \\([^)]*\\) => \\{\\n[\\s\\S]*?\\n {2}\\};`))?.[0] ?? '';
  const seen = { closed: null as AboutPage | null, draft: false, status: '' };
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
    onClose: (page: AboutPage | null, left: boolean) => Object.assign(seen, { closed: page, draft: left })
  };
  const stop = desk.stop.bind(desk);
  desk.stop = (why) => {
    seen.status = why;
    stop(why);
  };
  const press = new Function(...Object.keys(world), `${part('flush')}\n${part('done')}\nreturn done();`);
  await press(...Object.values(world));
  await settle();
  return seen;
}

test('publish puts live what is on the screen, not a draft saved elsewhere', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(true, 'a', 'ready');
  await wait(5);
  await settle();
  draft = doc('a', 'half', 'secret');
  const seen = await pressPublish(e.desk);
  assert.deepEqual(idsOf(live), ['a', 'ready']);
  assert.deepEqual(seen.closed?.blocks.map((b) => b.id), ['a', 'ready']);
  assert.equal(draft, null);
});

test('a draft saved elsewhere between the save and the publish does not go live', async () => {
  const tab = await openTab();
  const e = await tab.edit();
  e.set(true, 'a', 'ready');
  await wait(5);
  await settle();
  onPublish = () => (draft = doc('a', 'half', 'secret'));
  await pressPublish(e.desk);
  assert.deepEqual(idsOf(live), ['a', 'ready']);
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
    calls = [];
    save = mode;
    const seen = await pressPublish(e.desk);
    assert.equal(calls.some((c) => c.url.endsWith('/publish')), false, mode);
    assert.deepEqual(idsOf(live), ['a'], mode);
    assert.deepEqual([seen.closed, seen.status, e.desk.unsaved, e.desk.sending], [null, 'not saved', true, false], mode);
    save = 'ok';
    assert.equal(await e.desk.flush(), true);
    await pressPublish(e.desk);
    assert.deepEqual(idsOf(live), ['a', 'ready'], mode);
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
  assert.equal(calls.filter((c) => c.url.endsWith('/publish')).length, 1);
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
  return { tab, e, answer };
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

test('a publish that never answers ends after its time and the edit is saved', () =>
  hung(60, async () => {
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

test('an edit whose page closed while publish ran is put back on the next visit', async () => {
  await editedWhilePublishing();
  live = draft!;
  draft = null;
  const back = await (await openTab()).edit();
  assert.deepEqual(back.desk.latest.current.map((b) => b.id), ['a', 'ready', 'more']);
  assert.deepEqual([idsOf(live), idsOf(draft)], [['a', 'ready'], ['a', 'ready', 'more']]);
});

test('an edit waiting for publish is not sent once somebody else is signed in', async () => {
  for (const next of [null, BOB]) {
    live = doc('a');
    draft = null;
    const { tab, answer } = await editedWhilePublishing();
    await tab.auth.logout();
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
