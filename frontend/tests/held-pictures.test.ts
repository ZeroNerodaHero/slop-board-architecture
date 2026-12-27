import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test, type TestContext } from 'node:test';

import { holdPictures } from '../src/infra/held-pictures.ts';
import { movesAt, movesInCache } from '../src/infra/moving-pictures.ts';
import { backgroundOf, type Hold, holdCopy, isPlain } from '../src/infra/still-frame.ts';

const real = globalThis.fetch;
const moves = (src: string) => movesAt(src, () => movesInCache(src));
afterEach(() => {
  globalThis.fetch = real;
});

const webp = (flags: number) => Uint8Array.from([...Buffer.from('RIFF'), 90, 0, 0, 0, ...Buffer.from('WEBPVP8X'), 10, 0, 0, 0, flags, ...Array.from({ length: 77 }, () => 0)]);
const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0];
const gif = (frames: number) => Uint8Array.from([...Buffer.from('GIF89a'), 1, 0, 1, 0, 0x80, 0, 0, ...Array.from({ length: 6 }, () => 0), ...Array.from({ length: frames }, () => frame).flat(), 0x3b]);

function serves(bytes: Uint8Array, step = bytes.length) {
  const seen = { asked: [] as unknown[][], read: 0 };
  globalThis.fetch = ((...ask: unknown[]) => {
    seen.asked.push(ask);
    const body = new ReadableStream<Uint8Array>(
      {
        pull(out) {
          if (seen.read >= bytes.length) return out.close();
          out.enqueue(bytes.slice(seen.read, seen.read + step));
          seen.read += step;
        }
      },
      { highWaterMark: 0 }
    );
    return Promise.resolve(new Response(body));
  }) as typeof fetch;
  return seen;
}

test('a moving webp is known by its first bytes, from the cache only, and asked once', async () => {
  const seen = serves(webp(2), 16);
  assert.equal(await moves('/api/one'), true);
  assert.equal(await moves('/api/one'), true);
  assert.deepEqual(seen.asked, [['/api/one', { cache: 'only-if-cached', mode: 'same-origin' }]]);
  assert.equal(seen.read, 64);
});

test('a still webp and a gif of one frame do not move, a gif of two does', async () => {
  serves(webp(0));
  assert.equal(await moves('/api/still'), false);
  serves(gif(1), 10);
  assert.equal(await moves('/api/gif1'), false);
  serves(gif(2), 10);
  assert.equal(await moves('/api/gif2'), true);
});

test('a picture on this device is read without a word about the cache', async () => {
  const seen = serves(gif(2));
  assert.equal(await moves('blob:here'), true);
  assert.deepEqual(seen.asked, [['blob:here', {}]]);
});

test('a picture that is not in the cache may move, and nobody downloads it to find out', async () => {
  globalThis.fetch = () => Promise.reject(new TypeError('not cached'));
  assert.equal(await moves('/api/away'), true);
});

test('the picture of a background is the last layer, what lies over it stays', () => {
  assert.deepEqual(backgroundOf('url("https://x/a?type=image")'), { src: 'https://x/a?type=image', over: 'none' });
  assert.deepEqual(backgroundOf('linear-gradient(rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0.55)), url("https://x/a")'), { src: 'https://x/a', over: 'linear-gradient(rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0.55))' });
  assert.equal(backgroundOf('linear-gradient(rgb(0, 0, 0), rgb(1, 1, 1))'), null);
  assert.equal(backgroundOf('none'), null);
});

test('a look that was cut short is not remembered', async () => {
  assert.equal(await movesAt('/api/cut', () => Promise.resolve(null)), false);
  assert.equal(await movesAt('/api/cut', () => Promise.resolve(true)), true);
  assert.equal(await movesAt('/api/cut', () => Promise.resolve(false)), true);
});

test('a look cut short leaves the others who wait to look again, one at a time', async () => {
  let looks = 0;
  let most = 0;
  let asked = 0;
  const look = (says: boolean | null) => async () => {
    asked += 1;
    looks += 1;
    most = Math.max(most, looks);
    await new Promise((done) => setImmediate(done));
    looks -= 1;
    return says;
  };
  const says = [null, null, true, true];
  assert.deepEqual(await Promise.all(says.map((one) => movesAt('/api/shared', look(one)))), [false, false, true, true]);
  assert.equal(asked, 3);
  assert.equal(most, 1);
  assert.equal(await movesAt('/api/shared', look(false)), true);
  assert.equal(asked, 3);
});

test('when all who wait for a look have left it ends, and nothing is remembered', async () => {
  let asked = 0;
  const cut = async () => {
    asked += 1;
    await new Promise((done) => setImmediate(done));
    return null;
  };
  assert.deepEqual(await Promise.all([1, 2, 3].map(() => movesAt('/api/all-left', cut))), [false, false, false]);
  assert.equal(asked, 3);
  assert.equal(await movesAt('/api/all-left', () => Promise.resolve(true)), true);
});

test('a first frame of one colour or without any is told from a picture', () => {
  assert.equal(isPlain('0,0,0,0,0,0,0,0,0,0,0,0'), true);
  assert.equal(isPlain('12,0,7,255,12,0,7,255'), true);
  assert.equal(isPlain('12,0,7,255,12,0,9,255'), true);
  assert.equal(isPlain('12,0,7,255,12,0,40,255'), false);
  assert.equal(isPlain('1,1,1,255,1,1,1,25'), false);
});

test('the page says when a window covers it', () => {
  const css = readFileSync(join(import.meta.dirname, '../src/app/globals.css'), 'utf8');
  assert.match(css, /\nhtml:has\(dialog:modal, \[data-drawer-open\], \[data-sheet-open\]\) \{[^}]*animation: page-covered 1s paused;/);
  assert.match(css, /@keyframes page-covered \{\s*\}/);
  assert.match(readFileSync(join(import.meta.dirname, '../src/main.tsx'), 'utf8'), /\nholdPictures\(\);\n/);
});

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((done) => setImmediate(done));
};

function pageWithBackground(t: TestContext, address: string, holds: Hold = holdCopy) {
  const cacheOnly = { cache: 'only-if-cached', mode: 'same-origin' };
  const seen = { files: new Map<string, Uint8Array>(), asked: [] as unknown[][], images: [] as string[], watched: 0, blobs: new Set<string>(), shown: new Set<string>(), eager: 0, leaves: false, colour: 0, step: 0, worn: [] as string[], side: 64, takes: 0, atOnce: 0, mostAtOnce: 0, bitmaps: 0, canvases: [] as { width: number; height: number }[] };
  const events = new Map<string, (e: unknown) => void>();
  const style = new Map([['background-image', `url("${address}")`]]);
  const el = {
    isConnected: true,
    style: { getPropertyValue: (name: string) => style.get(name) ?? '', setProperty: (name: string, value: string) => {
        if (value.startsWith('url("blob:')) seen.worn.push(value);
        style.set(name, value);
      } },
    closest: () => null
  };
  const windowOpen = { contains: () => false };
  const put = (name: string, value: unknown) => {
    const was = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => (was ? Object.defineProperty(globalThis, name, was) : Reflect.deleteProperty(globalThis, name)));
  };
  class FakeImage {
    src = '';
    loading = 'eager';
    get complete() {
      if (this.loading !== 'lazy') seen.eager += 1;
      return seen.shown.has(this.src);
    }
    get naturalWidth() {
      return this.complete ? seen.side : 0;
    }
    get naturalHeight() {
      return this.naturalWidth;
    }
    removeAttribute() {
      this.src = '';
    }
    decode() {
      seen.images.push(this.src);
      return Promise.resolve();
    }
  }
  const waits = new Map<unknown, () => void>();
  class FakeWatch {
    tell: (entries: unknown[]) => void;
    constructor(tell: (entries: unknown[]) => void) {
      this.tell = tell;
    }
    observe(target: unknown) {
      seen.watched += 1;
      const tells = () => {
        const isIntersecting = el.isConnected;
        if (seen.leaves) el.isConnected = false;
        this.tell([{ target, isIntersecting }]);
      };
      if (!el.isConnected) waits.set(target, tells);
      tells();
    }
    unobserve(target: unknown) {
      waits.delete(target);
    }
    disconnect() {
      waits.clear();
    }
  }
  const doc = {
    images: [],
    querySelectorAll: (what: string) => (what.includes('style') ? [el] : [windowOpen]),
    elementFromPoint: () => null,
    addEventListener: (name: string, run: (e: unknown) => void) => events.set(name, run),
    removeEventListener: () => undefined,
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: () => undefined, getImageData: () => ({ data: [seen.colour, 0, 0, 255, 200, 90, 10, 255] }) }),
        toBlob: (done: (blob: Blob) => void) => {
          seen.canvases.push(canvas);
          assert.ok(canvas.width * canvas.height <= 1_501_000);
          done(new Blob(['still']));
        }
      };
      return canvas;
    }
  };
  put('document', doc);
  put('HTMLImageElement', class {});
  put('Image', FakeImage);
  put('IntersectionObserver', FakeWatch);
  let changed = () => undefined as void;
  put(
    'MutationObserver',
    class extends FakeWatch {
      constructor(look: () => void) {
        super(look);
        changed = look;
      }
    }
  );
  put('innerWidth', 1280);
  put('innerHeight', 800);
  put('addEventListener', () => undefined);
  put('removeEventListener', () => undefined);
  put('getComputedStyle', () => ({ backgroundImage: style.get('background-image'), width: '10px', height: '10px' }));
  put('createImageBitmap', () => {
    seen.bitmaps += 1;
    seen.takes += 1;
    seen.atOnce += 1;
    seen.mostAtOnce = Math.max(seen.mostAtOnce, seen.atOnce);
    setTimeout(() => (seen.atOnce = 0), 1);
    seen.colour += seen.step;
    return Promise.resolve({ width: 4000, height: 3000, close: () => (seen.bitmaps -= 1) });
  });
  let made = 0;
  t.mock.method(URL, 'createObjectURL', () => {
    const url = `blob:made-${(made += 1)}`;
    seen.blobs.add(url);
    return url;
  });
  t.mock.method(URL, 'revokeObjectURL', (url: string) => seen.blobs.delete(url));
  put('fetch', (...ask: unknown[]) => {
    seen.asked.push(ask);
    const file = seen.files.get(String(ask[0]));
    return file ? Promise.resolve(new Response(file)) : Promise.reject(new TypeError('not cached'));
  });
  holdPictures(doc as unknown as Document, holds);
  const animation = async (name: string) => {
    events.get(name)?.({ animationName: 'page-covered' });
    await settle();
  };
  const turn = async (...steps: boolean[]) => {
    for (const on of steps) el.isConnected = on;
    changed();
    for (const tells of waits.values()) tells();
    await settle();
  };
  return { seen, cacheOnly, turn, background: () => style.get('background-image'), open: () => animation('animationstart'), close: () => animation('animationcancel') };
}

test('a background that is not in the cache is only looked for there, and again under the next window', async (t) => {
  const address = 'https://x/bg-away';
  const page = pageWithBackground(t, address);
  for (const times of [1, 2]) {
    await page.open();
    assert.equal(page.background(), `url("${address}")`);
    await page.close();
    assert.deepEqual(page.seen.asked, Array(times).fill([address, page.cacheOnly]));
  }
  assert.deepEqual(page.seen.images, []);
  page.seen.files.set(address, gif(2));
  await page.open();
  assert.match(page.background() ?? '', /^url\("blob:/);
  await page.close();
  assert.equal(page.background(), `url("${address}")`);
});

test('a still background is read once, wears nothing, and is not watched again', async (t) => {
  const address = 'https://x/bg-still';
  const page = pageWithBackground(t, address);
  page.seen.files.set(address, gif(1));
  await page.open();
  assert.equal(page.background(), `url("${address}")`);
  await page.close();
  const { watched } = page.seen;
  await page.open();
  await page.close();
  assert.deepEqual(page.seen.asked, [[address, page.cacheOnly]]);
  assert.deepEqual(page.seen.images, []);
  assert.equal(page.seen.watched, watched + 1);
});

test('a moving background stands on a copy made from the cached file, and nothing is left after', async (t) => {
  const address = 'https://x/bg-moves';
  const page = pageWithBackground(t, address);
  page.seen.files.set(address, gif(2));
  await page.open();
  const [still] = page.seen.blobs;
  assert.equal(page.seen.blobs.size, 1);
  assert.equal(page.background(), `url("${still}")`);
  assert.deepEqual(page.seen.asked, Array(page.seen.asked.length).fill([address, page.cacheOnly]));
  assert.ok(page.seen.images.length > 0 && page.seen.images.every((src) => src.startsWith('blob:')));
  assert.equal(page.seen.bitmaps, 0);
  assert.ok(page.seen.canvases.length > 0 && page.seen.canvases.every(({ width }) => width === 0));
  await page.close();
  assert.equal(page.background(), `url("${address}")`);
  assert.equal(page.seen.blobs.size, 0);
});

test('a picture that leaves the page behind a window gives its still copy back at once', async (t) => {
  const address = 'https://x/bg-leaves';
  let undone = 0;
  const page = pageWithBackground(t, address, () => Promise.resolve(() => void (undone += 1)));
  await page.open();
  await page.turn();
  assert.equal(undone, 0);
  await page.turn(false);
  assert.equal(undone, 1);
  await page.turn();
  await page.close();
  assert.equal(undone, 1);
});

test('a picture taken off the page and put back in one turn keeps its still copy', async (t) => {
  const address = 'https://x/bg-moved';
  const page = pageWithBackground(t, address);
  page.seen.files.set(address, gif(2));
  await page.open();
  const still = page.background();
  const { watched, asked } = page.seen;
  const times = asked.length;
  assert.match(still ?? '', /^url\("blob:/);
  await page.turn(false, true);
  assert.equal(page.background(), still);
  assert.equal(page.seen.worn.length, 1);
  assert.equal(page.seen.blobs.size, 1);
  assert.equal(page.seen.watched, watched);
  assert.equal(asked.length, times);
  await page.close();
  assert.equal(page.background(), `url("${address}")`);
  assert.equal(page.seen.blobs.size, 0);
});

test('a picture put back on the page a turn later is held again', async (t) => {
  const address = 'https://x/bg-returns';
  const page = pageWithBackground(t, address);
  page.seen.files.set(address, gif(2));
  await page.open();
  await page.turn(false);
  assert.equal(page.background(), `url("${address}")`);
  assert.equal(page.seen.blobs.size, 0);
  await page.turn(true);
  assert.match(page.background() ?? '', /^url\("blob:/);
  assert.equal(page.seen.blobs.size, 1);
  await page.close();
  assert.equal(page.background(), `url("${address}")`);
  assert.equal(page.seen.blobs.size, 0);
});

test('a picture that leaves just before it is reported in sight is held once it is back', async (t) => {
  const address = 'https://x/bg-unlucky';
  const page = pageWithBackground(t, address);
  page.seen.files.set(address, gif(2));
  page.seen.leaves = true;
  await page.open();
  page.seen.leaves = false;
  await page.turn();
  assert.equal(page.background(), `url("${address}")`);
  assert.deepEqual(page.seen.asked, []);
  await page.turn(true);
  assert.match(page.background() ?? '', /^url\("blob:/);
  assert.equal(page.seen.blobs.size, 1);
  await page.close();
  assert.equal(page.background(), `url("${address}")`);
  assert.equal(page.seen.blobs.size, 0);
});

test('a background on this device is read there', async (t) => {
  for (const address of ['blob:bg', 'data:image/gif;base64,bg']) {
    await t.test(address, async (inner) => {
      const page = pageWithBackground(inner, address);
      page.seen.files.set(address, gif(1));
      await page.open();
      await page.close();
      assert.deepEqual(page.seen.asked, [[address, {}]]);
    });
  }
});

async function holdInWebKit(): Promise<Hold> {
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { supports: () => true } });
  const { holdFrame } = (await import(`../src/infra/still-frame.ts${'?webkit'}`)) as { holdFrame: Hold };
  Reflect.deleteProperty(globalThis, 'CSS');
  return holdFrame;
}

test('webkit holds a background from the page itself and never asks for it', async (t) => {
  const address = 'https://x/bg-webkit';
  const page = pageWithBackground(t, address, await holdInWebKit());
  await page.open();
  assert.equal(page.background(), `url("${address}")`);
  assert.deepEqual(page.seen.images, []);
  await page.close();
  page.seen.shown.add(address);
  await page.open();
  assert.equal(page.background(), `url("${address}")`);
  page.seen.colour = 90;
  await new Promise((done) => setTimeout(done, 200));
  await settle();
  assert.match(page.background() ?? '', /^url\("blob:/);
  await page.close();
  assert.equal(page.background(), `url("${address}")`);
  assert.equal(page.seen.blobs.size, 0);
  assert.equal(page.seen.bitmaps, 0);
  assert.equal(page.seen.eager, 0);
  assert.deepEqual(page.seen.asked, []);
});

test('webkit holds a background that arrives while the window is open', async (t) => {
  const address = 'https://x/bg-late';
  const page = pageWithBackground(t, address, await holdInWebKit());
  await page.open();
  page.seen.shown.add(address);
  await new Promise((done) => setTimeout(done, 350));
  page.seen.colour = 90;
  await new Promise((done) => setTimeout(done, 200));
  await settle();
  assert.match(page.background() ?? '', /^url\("blob:/);
  await page.close();
  assert.deepEqual(page.seen.asked, []);
});

test('webkit changes a copy that came late for the frame the picture rests on', async (t) => {
  const address = 'https://x/bg-moves-on';
  const page = pageWithBackground(t, address, await holdInWebKit());
  page.seen.shown.add(address);
  page.seen.step = 20;
  await page.open();
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(page.seen.worn.length, 2);
  assert.equal(page.background(), page.seen.worn[1]);
  await page.close();
  assert.equal(page.background(), `url("${address}")`);
  assert.equal(page.seen.blobs.size, 0);
  assert.equal(page.seen.bitmaps, 0);
});

test('webkit takes a very large picture as seldom as it can, and never twice without a pause', async (t) => {
  const address = 'https://x/bg-large';
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pass = async (ms: number) => {
    for (let at = 0; at < ms; at += 10) {
      t.mock.timers.tick(10);
      await settle();
    }
  };
  const page = pageWithBackground(t, address, await holdInWebKit());
  page.seen.shown.add(address);
  page.seen.side = 4000;
  page.seen.step = 20;
  await page.open();
  await pass(1000);
  assert.equal(page.seen.worn.length, 2);
  assert.equal(page.background(), page.seen.worn[1]);
  assert.deepEqual({ takes: page.seen.takes, atOnce: page.seen.mostAtOnce, copies: page.seen.canvases.length }, { takes: 3, atOnce: 1, copies: 2 });
  await page.close();
  assert.equal(page.background(), `url("${address}")`);
  assert.equal(page.seen.blobs.size, 0);
  assert.equal(page.seen.bitmaps, 0);
  await pass(1000);
  await page.open();
  await pass(1000);
  assert.deepEqual({ takes: page.seen.takes, atOnce: page.seen.mostAtOnce, copies: page.seen.canvases.length }, { takes: 5, atOnce: 1, copies: 4 });
  await page.close();
  await pass(1000);
});

test('webkit leaves a very large picture that stands still alone after three looks', async (t) => {
  const address = 'https://x/bg-large-still';
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = pageWithBackground(t, address, await holdInWebKit());
  page.seen.shown.add(address);
  page.seen.side = 4000;
  await page.open();
  for (let at = 0; at < 1000; at += 10) {
    t.mock.timers.tick(10);
    await settle();
  }
  assert.deepEqual({ takes: page.seen.takes, atOnce: page.seen.mostAtOnce, copies: page.seen.canvases.length, worn: page.seen.worn }, { takes: 3, atOnce: 1, copies: 0, worn: [] });
  await page.close();
});

test('webkit does not take a very large picture for a still one when the window closes before the last look', async (t) => {
  const address = 'https://x/bg-large-cut';
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pass = async (ms: number) => {
    for (let at = 0; at < ms; at += 10) {
      t.mock.timers.tick(10);
      await settle();
    }
  };
  const page = pageWithBackground(t, address, await holdInWebKit());
  page.seen.shown.add(address);
  page.seen.side = 4000;
  await page.open();
  while (page.seen.takes < 2) await pass(10);
  await pass(450);
  assert.equal(page.seen.takes, 2);
  await page.close();
  await pass(1000);
  page.seen.step = 20;
  await page.open();
  await pass(1000);
  assert.match(page.background() ?? '', /^url\("blob:/);
  await page.close();
  await pass(1000);
});
