import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CHUNK_RELOAD_KEY,
  CHUNK_RELOAD_QUIET_MS,
  CLIENT_EVENTS_URL,
  chunkEventFor,
  claimChunkReload,
  clientEventBody,
  installChunkReload,
  isChunkLoadError,
  mendPart,
  ownChunkError,
  preloadFailure,
  reloadOnChunkError,
  sameOriginAssets,
  sendClientEvent
} from '../src/infra/chunk-reload.ts';

function memory(): { getItem(key: string): string | null; setItem(key: string, value: string): void; data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}

test('every browser wording of a failed chunk import counts', () => {
  assert.equal(isChunkLoadError(new TypeError('Importing a module script failed.')), true);
  assert.equal(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://nodentity.xyz/assets/WatchPage-DRQL-CZ9.js')), true);
  assert.equal(isChunkLoadError(new TypeError('error loading dynamically imported module: https://nodentity.xyz/assets/WatchPage-DRQL-CZ9.js')), true);
  assert.equal(isChunkLoadError(new Error('Unable to preload CSS for https://nodentity.xyz/assets/index-CIZU-k5T.css')), true);
  assert.equal(isChunkLoadError('Importing a module script failed.'), true);
});

test('ordinary crashes do not reload', () => {
  assert.equal(isChunkLoadError(new TypeError("undefined is not an object (evaluating 'e.name')")), false);
  assert.equal(isChunkLoadError(new Error('404 Not Found')), false);
  assert.equal(isChunkLoadError(null), false);
  assert.equal(isChunkLoadError({ message: 'Importing a module script failed.' }), false);
});

test('one reload, then the crash page stays until the quiet time passes', () => {
  const store = memory();
  assert.equal(claimChunkReload(store, 1_000), true);
  assert.equal(store.data.get(CHUNK_RELOAD_KEY), '1000');
  assert.equal(claimChunkReload(store, 1_000 + CHUNK_RELOAD_QUIET_MS - 1), false);
  assert.equal(claimChunkReload(store, 1_000 + CHUNK_RELOAD_QUIET_MS), true);
});

test('a store that throws never reloads', () => {
  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => undefined
  };
  assert.equal(claimChunkReload(broken, 5), false);
  const readOnly = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota');
    }
  };
  assert.equal(claimChunkReload(readOnly, 5), false);
});

test('only our own built assets get fetched again', () => {
  assert.deepEqual(
    sameOriginAssets(
      [
        'https://nodentity.xyz/assets/index-Dm1_yGcZ.js',
        'https://nodentity.xyz/assets/index-Dm1_yGcZ.js',
        '/assets/WatchPage-DRQL-CZ9.js',
        'https://challenges.cloudflare.com/turnstile/v0/api.js',
        'https://nodentity.xyz/api/me',
        'http://[bad'
      ],
      'https://nodentity.xyz'
    ),
    ['https://nodentity.xyz/assets/index-Dm1_yGcZ.js', 'https://nodentity.xyz/assets/WatchPage-DRQL-CZ9.js']
  );
});

test('a failed preload reloads once, and the same failure after that reload shows the crash page', () => {
  const store = memory();
  const event = Object.assign(new Event('vite:preloadError'), {
    payload: new TypeError('Failed to fetch dynamically imported module: https://nodentity.xyz/assets/AboutEditor-old.js')
  });
  assert.equal(chunkEventFor(preloadFailure(event), store, 10_000), 'chunk_reload');
  assert.equal(chunkEventFor(preloadFailure(event), store, 10_000 + 2_000), 'chunk_stuck');
  assert.equal(chunkEventFor(preloadFailure(event), store, 10_000 + CHUNK_RELOAD_QUIET_MS), 'chunk_reload');
});

test('an ordinary crash never spends the reload', () => {
  const store = memory();
  assert.equal(chunkEventFor(new TypeError("cannot read properties of undefined (reading 'x')"), store, 1_000), null);
  assert.equal(store.data.has(CHUNK_RELOAD_KEY), false);
  assert.equal(chunkEventFor(preloadFailure(new Event('vite:preloadError')), store, 1_000), null);
  assert.equal(chunkEventFor(new Error('Unable to preload CSS for /assets/index-old.css'), store, 1_000), 'chunk_reload');
});

test('a chunk failure is counted as a reload, then as stuck while the reload did not fix it', () => {
  const store = memory();
  const chunk = new TypeError('Importing a module script failed.');
  assert.equal(chunkEventFor(new Error('boom'), store, 1_000), null);
  assert.equal(store.data.size, 0);
  assert.equal(chunkEventFor(chunk, store, 1_000), 'chunk_reload');
  assert.equal(chunkEventFor(chunk, store, 2_000), 'chunk_stuck');
  assert.equal(chunkEventFor(chunk, store, 1_000 + CHUNK_RELOAD_QUIET_MS), 'chunk_reload');
});

test('the beacon carries the build and the kind, nothing else', () => {
  const sent: [string, string][] = [];
  assert.equal(sendClientEvent('chunk_reload', 'aa18f3d', (url, body) => (sent.push([url, body]), true)), true);
  assert.deepEqual(sent, [[CLIENT_EVENTS_URL, '{"build":"aa18f3d","kind":"chunk_reload"}']]);
  assert.deepEqual(Object.keys(JSON.parse(clientEventBody('chunk_stuck', 'x'.repeat(80)))), ['build', 'kind']);
  assert.equal(JSON.parse(clientEventBody('chunk_stuck', 'x'.repeat(80))).build.length, 40);
  assert.equal(sendClientEvent('chunk_stuck', 'aa18f3d', () => { throw new Error('no beacon'); }), false);
});

const MISSING = 'Failed to fetch dynamically imported module: http://site.test/assets/Notifications-old.js';

function browser({ onLine = true, answer = () => new Response(null, { status: 404 }) as Response } = {}) {
  const store = memory();
  const asked: string[] = [];
  const seen = { reloads: 0, asked, store };
  const globals: Record<string, unknown> = {
    navigator: { onLine, sendBeacon: () => true },
    sessionStorage: store,
    location: { origin: 'http://site.test', reload: () => void (seen.reloads += 1) },
    document: { querySelectorAll: () => [] },
    fetch: async (url: string) => {
      asked.push(url);
      return answer();
    }
  };
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  return seen;
}

test('offline, a part that does not load never reloads the page', async () => {
  const seen = browser({ onLine: false });
  assert.equal(await reloadOnChunkError(new TypeError(MISSING)), false);
  assert.equal(seen.reloads, 0);
  assert.equal(seen.store.data.size, 0);
});

test('a network error never reloads the page, even when the browser says it is online', async () => {
  const seen = browser({
    answer: () => {
      throw new TypeError('Failed to fetch');
    }
  });
  assert.equal(await reloadOnChunkError(new TypeError(MISSING)), false);
  assert.deepEqual(seen.asked, ['http://site.test/assets/Notifications-old.js']);
  assert.equal(await reloadOnChunkError(new TypeError('Importing a module script failed.')), false);
  assert.equal(seen.asked[1], '/');
  assert.equal(seen.reloads, 0);
  assert.equal(seen.store.data.size, 0);
});

test('a file missing after a deploy reloads the page once, not over and over', async () => {
  const seen = browser();
  assert.equal(await reloadOnChunkError(new TypeError(MISSING)), true);
  assert.equal(seen.reloads, 1);
  assert.equal(await reloadOnChunkError(new TypeError(MISSING)), false);
  assert.equal(seen.reloads, 1);
});

test('the reload brings the boot file past the cache too, because it names the parts', async () => {
  const seen = browser();
  const scripts = ['/assets/boot-1d2e5de6bd.js', '/assets/index-Dm1_yGcZ.js', 'https://challenges.cloudflare.com/turnstile/v0/api.js'].map((src) => ({ src }));
  Object.assign(globalThis.document, { querySelectorAll: (wanted: string) => (wanted === 'script[src]' ? scripts : []) });
  assert.equal(await reloadOnChunkError(new TypeError(MISSING)), true);
  assert.deepEqual(seen.asked.slice(1), ['http://site.test/assets/boot-1d2e5de6bd.js', 'http://site.test/assets/index-Dm1_yGcZ.js']);
});

test('a failed preload reloads unless a part on screen is handling it', async () => {
  const seen = browser();
  const target = new EventTarget();
  installChunkReload(target as unknown as Window);
  const fail = async (err: Error, own: boolean) => {
    target.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: err }));
    if (own) ownChunkError(err);
    await new Promise((done) => setTimeout(done, 30));
  };
  await fail(new TypeError(MISSING), true);
  assert.equal(seen.reloads, 0);
  await fail(new TypeError(MISSING), false);
  assert.equal(seen.reloads, 1);
});

const NEWS = ['assets/News-1.js', 'assets/Panel-2.js', 'assets/News-3.css'];

async function neededFileFailed(files: string[]) {
  const err = new TypeError('Importing a module script failed.');
  const target = new EventTarget();
  installChunkReload(target as unknown as Window);
  target.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: err, files }));
  ownChunkError(err);
  await new Promise((done) => setTimeout(done, 30));
  return err;
}
const mended = () => (globalThis as { __mended?: Record<string, Promise<unknown>> }).__mended;

test('a part whose needed file failed is brought back through a new door, without a reload', async () => {
  const seen = browser({ answer: () => new Response('export {}') });
  Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true });
  const err = await neededFileFailed(NEWS);
  const asked: string[] = [];
  const news = { News: () => null };
  const bring = async (url: string) => {
    asked.push(url);
    if (url === '/assets/News-1.js') throw err;
    return news;
  };
  const doors = () => asked.filter((url) => url.includes('.again.js'));
  assert.equal(await mendPart(err, bring), true);
  assert.deepEqual(asked.slice(0, 3), ['/assets/News-1.js', '/assets/Panel-2.js', '/assets/News-1.js']);
  assert.match(doors()[0]!, /^\/assets\/News-1\.again\.js\?\d+$/);
  assert.equal(await mended()?.['./News-1.js'], news);
  assert.equal(await mendPart(err, bring), true);
  assert.equal(new Set(doors()).size, 2);
  assert.equal(seen.reloads, 0);
});

test('a file the browser keeps as failed is fetched past its cache and asked for again', async () => {
  const seen = browser({ answer: () => new Response('export {}') });
  Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true });
  const err = await neededFileFailed(NEWS);
  const stuck = new Set(['/assets/Panel-2.js']);
  const bring = async (url: string) => {
    if (seen.asked.includes(url)) stuck.delete(url);
    if (stuck.has(url) || (stuck.size && url.includes('.again.js'))) throw err;
    return {};
  };
  assert.equal(await mendPart(err, bring), true);
  assert.deepEqual(seen.asked, ['/assets/Panel-2.js']);
  assert.equal(seen.reloads, 0);
});

test('a part whose files are still gone is not brought back, and a failure with no files is left alone', async () => {
  browser();
  Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true });
  const gone = await neededFileFailed(['assets/Gone-1.js', 'assets/Panel-2.js']);
  assert.equal(await mendPart(gone, async () => Promise.reject(gone)), false);
  assert.equal(mended()?.['./Gone-1.js'], undefined);
  const bare = await neededFileFailed([]);
  assert.equal(await mendPart(bare, async () => assert.fail('nothing to ask for')), false);
  assert.equal(await mendPart(new TypeError(MISSING), async () => assert.fail('nothing to ask for')), false);
});

test('a preload whose files are gone after a deploy still reloads the page once', async () => {
  const seen = browser();
  const target = new EventTarget();
  installChunkReload(target as unknown as Window);
  target.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: new TypeError(MISSING), files: NEWS }));
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(seen.reloads, 1);
});
