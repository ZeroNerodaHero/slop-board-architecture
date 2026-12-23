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
let save: 'ok' | 'fail' | 'lost' | 'cut' = 'ok';
let publish: 'ok' | 'fail' = 'ok';
let calls: Call[] = [];
let held: (() => void)[] | null = null;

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
    if (publish === 'fail') return says({ error: 'no' }, 500);
    live = draft ?? live;
    draft = null;
    return says({ ...pageOf(live), changed: false });
  }
  if (url.endsWith('/draft')) return draftSays();
  if (method === 'GET') return says(pageOf(live));
  const mode = save;
  if (held) await new Promise<void>((go) => held?.push(go));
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
  const src = (file: string) => import(new URL(`../src/infra/${file}?tab=k${tabs}`, import.meta.url).href);
  const desks = (await src('about-desk.ts')) as typeof import('../src/infra/about-desk.ts');
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts');
  tabs += 1;
  await auth.loadMe();
  const edit = async (name = who.name) => {
    world();
    const desk = await desks.openDesk(name);
    const seen = { saved: 0 };
    const close = desk.open({ changed: () => undefined, saved: () => (seen.saved += 1) });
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
  return { auth, desks, edit, hide };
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
  calls = [];
  held = null;
});

test('an edit is on the device at once and leaves it when the server has it', async () => {
  const e = await (await openTab()).edit();
  e.set(true, 'a', 'b');
  assert.deepEqual(keptIds(), [['about-kept:id-ann:ann', ['a', 'b']]]);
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
  const close = e.desk.open({ changed: () => undefined, saved: () => undefined });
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
  disk.set('about-kept:id-ann:ann', '{"blocks":[null]}');
  const e = await (await openTab()).edit();
  assert.deepEqual(e.desk.latest.current.map((b) => b.id), ['a']);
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

test('the code that keeps edits has no way to publish', () => {
  for (const file of ['about-desk.ts', 'about-kept.ts']) {
    const text = readFileSync(join(import.meta.dirname, '../src/infra', file), 'utf8');
    assert.doesNotMatch(text, /publish/i, file);
    assert.doesNotMatch(text, /\bfetch\(|sendBeacon|\brequest\(/, file);
  }
});
