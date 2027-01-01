const zlib = require('node:zlib');
const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const NOW = Date.now();
const GRAPHICS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));

const crcs = many(256, (n) => many(8, () => 0).reduce((c) => (c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1), n) >>> 0);
const crc = (bytes) => (bytes.reduce((c, byte) => crcs[(c ^ byte) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4);
  const sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([size, body, sum]);
};
const picture = (width, height, colour) => {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(many(width, () => Buffer.from(colour)))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(many(height, () => row)))), chunk('IEND', Buffer.alloc(0))]);
};
const colourOf = (n) => [40 + ((n * 53) % 200), 40 + ((n * 97) % 200), 40 + ((n * 31) % 200)];

const board = { slug: 'tech', title: 'tech', hue: 200, slots: 100, threads: 24, posts: 90, images: 24, archived: 0, category: 'interests', postMax: 2000 };
const thumbOf = (n) => `/api/chat-images/pic${n}`;
const card = (n) => ({ slug: `t${n}`, board: 'tech', subject: `thread ${n}`, opNum: 100 + n, opName: null, createdAt: NOW - n * 6e4, bumpedAt: NOW - n * 6e4, lastPostAt: NOW - n * 6e4, replies: 2, images: 1, views: 3, sticky: false, sunk: false, archived: false, closed: false, excerpt: `words ${n}`, opText: `words ${n}`, thumb: thumbOf(n), video: false, last: [] });
const cards = many(24, card);
const been = (n, at = null) => ({ board: 'tech', hue: 200, slug: `t${n}`, subject: `thread ${n}`, archived: false, excerpt: `words ${n}`, text: `words ${n}`, thumb: thumbOf(n), video: false, no: 100 + n, at });

const watching = () => {
  const inked = (canvas) => {
    if (!canvas?.width || !canvas.height) return null;
    const [r, g, b, a] = canvas.getContext('2d').getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
    return a ? [r, g, b] : null;
  };
  const look = () => ({
    tiles: [...document.querySelectorAll('#home-recent-list > li')].filter((tile) => tile.querySelector('a[href^="/board/"]')).map((tile) => ({ slug: tile.querySelector('a[href^="/board/"]').getAttribute('href').split('/').at(-1), ink: inked(tile.querySelector('canvas')), covered: !!tile.querySelector('[data-sensitive]') })),
    bones: document.querySelectorAll('#home-recent-loading').length,
    bulletin: [...document.querySelectorAll('section[data-title="bulletin"] img')].map((img) => ({ src: img.getAttribute('src'), ink: inked(img.parentElement.querySelector('canvas')), whole: img.complete && img.naturalWidth > 0 })),
    feed: [...document.querySelectorAll('#home-feed li img')].slice(0, 8).map((img) => ({ src: img.getAttribute('src'), ink: inked(img.parentElement.querySelector('canvas')), whole: img.complete && img.naturalWidth > 0 }))
  });
  window.__look = look;
  window.__keptDrawn = 0;
  window.__keptBefore = 0;
  window.__accountLeft = 0;
  const taken = new WeakMap();
  const draw = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (from, ...rest) {
    if (this.canvas.matches('[data-kept], [data-still]') && !(from instanceof HTMLImageElement)) {
      window.__keptDrawn += 1;
      if (!(taken.get(from) > window.__accountLeft)) window.__keptBefore += 1;
    }
    taken.set(this.canvas, performance.now());
    return draw.call(this, from, ...rest);
  };
  window.__firstFrame = (part) =>
    new Promise((done, fail) => {
      const from = performance.now();
      const watch = () => {
        try {
          if (document.querySelector(part)) return done(look());
        } catch (e) {
          return fail(e);
        }
        if (performance.now() - from > 10000) return fail(new Error(`no ${part} on ${location.pathname}: ${document.body.innerText.slice(0, 200)}`));
        requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
};

async function jpegs(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const made = await page.evaluate((colours) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 213, height: 160 });
    const pen = canvas.getContext('2d');
    return colours.map((colour) => {
      pen.fillStyle = `rgb(${colour})`;
      pen.fillRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < 1500; i++) {
        pen.fillStyle = `hsl(${(i * 47) % 360} 70% 50%)`;
        pen.fillRect((i * 89) % canvas.width, (i * 61) % canvas.height, 7, 5);
      }
      return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
    });
  }, many(24, colourOf));
  await context.close();
  return made.map((one) => Buffer.from(one, 'base64'));
}

async function open(browser, refused = [], small = null) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await context.addInitScript((kept) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    if (sessionStorage.getItem('filled')) return;
    sessionStorage.setItem('filled', '1');
    localStorage.setItem('settings.shape', JSON.stringify('bubble'));
    localStorage.setItem('boards:filters:seen', JSON.stringify({ me: 'ann', words: [] }));
    localStorage.setItem('threads:mine:id-ann', JSON.stringify({ opened: kept, posted: [] }));
  }, many(10, (n) => been(n, NOW - n * 6e4)));
  await context.addInitScript(watching);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.asked = [];
  page.held = null;
  page.me = 'ann';
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    page.asked.push(p + search);
    if (page.held) await page.held;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const drawn = /^\/api\/chat-images\/pic(\d+)$/.exec(p);
    if (drawn && refused.includes(Number(drawn[1]))) return json({ error: 'sensitive' }, 409);
    if (drawn && small && search) return route.fulfill({ contentType: 'image/jpeg', body: small[Number(drawn[1])] }).catch(() => undefined);
    if (drawn) return route.fulfill({ contentType: 'image/png', body: search ? picture(213, 160, colourOf(Number(drawn[1]))) : picture(800, 600, colourOf(Number(drawn[1]))) }).catch(() => undefined);
    if (p === '/api/me' && !page.me) return json({ id: null, name: null, renamed_at: null, has_password: null, oauth_verified: null, held: [] });
    if (p === '/api/me') return json({ id: 'id-ann', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/me/threads') return json({ posted: [], opened: decodeURIComponent(new URLSearchParams(search).get('opened')).split(',').map((place) => been(Number(place.split('/t')[1]))) });
    if (p === '/api/me/board-filters') return json({ hiddenBoards: [], words: [], hiddenThreads: [] });
    if (p === '/api/boards') return json({ boards: [board], totals: { threads: 24, posts: 90, images: 24, archived: 0 }, at: NOW });
    if (p === '/api/board-threads') return json({ boards: [{ slug: 'tech', threads: cards, next: null }] });
    if (p === '/api/boards/tech/threads') return json({ board, threads: cards, next: null });
    const thread = /^\/api\/boards\/tech\/threads\/t(\d+)$/.exec(p);
    if (thread) return json({ board, thread: { subject: `thread ${thread[1]}`, archived: false, closed: false, hasMoreAfter: false, posts: [{ id: 100 + Number(thread[1]), text: `words ${thread[1]}`, at: NOW, op: true, images: [{ id: `pic${thread[1]}`, src: thumbOf(thread[1]), aspect: 1.33 }], audio: null, file: null, reply: null }] } });
    if (p === '/api/groups/trending') return json({ updated_at: 1765000000, groups: [] });
    if (p === '/api/news') return json({ posts: [] });
    if (p === '/api/feed') return json({ posts: many(12, (n) => ({ postId: 500 - n, board: 'tech', slug: `t${n}`, subject: `thread ${n}`, text: `words ${n}`, kind: 'thread', at: NOW - n * 6e4, images: [{ id: `pic${n}`, src: thumbOf(n) }], audio: null, file: null, reply: null, closed: false, sunk: false })) });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/oauth/providers') return json({ providers: [] });
    if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return json([]);
    return json({ error: 'none' }, 404);
  });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await until(page, ({ tiles, bulletin }) => tiles.length === 10 && tiles.every(({ ink, covered }) => ink || covered) && bulletin.length > 3 && bulletin.every(({ src, whole }) => whole || refused.some((n) => src === thumbOf(n))), 'the home with its pictures');
  await wait(1500);
  return page;
}

const until = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 10000; Date.now() < end; await wait(50)) {
    now = await page.evaluate(() => window.__look());
    if (good(now)) return now;
  }
  throw new Error(`${what}: ${JSON.stringify(now)}`);
};
const hold = (page) => {
  let go;
  page.held = new Promise((done) => (go = done));
  page.asked.length = 0;
  return () => {
    page.held = null;
    go();
  };
};
const visit = async (page, n) => {
  await page.evaluate((slug) => {
    const link = [...document.querySelectorAll('a[href^="/board/tech/t"]')].find((one) => one.getAttribute('href').split('#')[0].endsWith(`/${slug}`));
    if (!link) throw new Error(`no link to ${slug}`);
    link.click();
  }, `t${n}`);
  await page.waitForURL(`**/board/tech/t${n}*`);
  await page.locator(`img[src^="${thumbOf(n)}"]`).first().waitFor({ state: 'attached' });
  await wait(2500);
};
const comeBack = async (page, how, part = '#home-recent') => {
  const first = page.evaluate((css) => window.__firstFrame(css), part);
  if (how === 'link') await page.evaluate(() => document.querySelector('a[href="/"]').click());
  else await page.evaluate(() => history.back());
  return first;
};
const drawnRight = (now, order) => {
  expect(now.tiles.map(({ slug }) => slug.slice(1)).join(' ') === order.join(' '), `the order: ${JSON.stringify(now)}`);
  for (const { slug, ink } of now.tiles) {
    const want = colourOf(Number(slug.slice(1)));
    expect(ink && ink.every((one, i) => Math.abs(one - want[i]) < 8), `the picture of ${slug} is ${ink}, not ${want}`);
  }
};

const TESTS = {
  async firstFrame(browser) {
    const page = await open(browser);
    const unseen = (await page.evaluate(() => window.__look())).bulletin.map(({ src }) => Number(/pic(\d+)/.exec(src)[1])).find((n) => n > 9);
    await visit(page, unseen);
    const go = hold(page);
    drawnRight(await comeBack(page, 'link'), [unseen, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
    go();
    await until(page, ({ tiles }) => tiles.length === 10 && tiles.every(({ ink }) => ink), 'the pictures stay');
    await wait(300);
    expect((await page.locator('[data-kept]').count()) === 0, 'the real pictures took over');
    await visit(page, 4);
    const again = hold(page);
    const now = await comeBack(page, 'back');
    drawnRight(now, [4, unseen, 0, 1, 2, 3, 5, 6, 7, 8]);
    expect(now.bones === 0, 'grey tiles');
    expect(now.feed.length === 8 && now.feed.every(({ ink, whole }) => ink || whole), `new posts: ${JSON.stringify(now.feed)}`);
    again();
  },
  async coveredStays(browser) {
    const page = await open(browser, [3]);
    await visit(page, 1);
    const go = hold(page);
    const now = await comeBack(page, 'link');
    const tile = now.tiles.find(({ slug }) => slug === 't3');
    expect(tile.covered && !tile.ink, `the cover is not there at once: ${JSON.stringify(tile)}`);
    expect(now.tiles.filter(({ slug }) => slug !== 't3').every(({ ink }) => ink), `the others: ${JSON.stringify(now.tiles)}`);
    go();
  },
  async accountLeft(browser) {
    const page = await open(browser);
    await visit(page, 1);
    page.me = null;
    page.asked.length = 0;
    await page.evaluate(() => {
      window.__accountLeft = performance.now();
      const now = `${Date.now()}.other`;
      localStorage.setItem('login-mark', `${now.replace('other', 'before')} ${now}`);
      window.dispatchEvent(new StorageEvent('storage', { key: 'login-mark' }));
    });
    for (const end = Date.now() + 5000; Date.now() < end && !page.asked.includes('/api/me'); ) await wait(50);
    expect(page.asked.includes('/api/me'), 'the page asks who is there after a log out in another tab');
    await wait(500);
    const lists = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('threads:mine:')));
    expect(!lists.includes('threads:mine:id-ann'), `the saved list stays: ${lists}`);
    const go = hold(page);
    await page.evaluate(() => (window.__keptBefore = 0));
    const now = await comeBack(page, 'link', '#home-feed li img');
    const drawn = await page.evaluate(() => window.__keptBefore);
    if (process.env.SHOW) console.log('drawn from memory', await page.evaluate(() => window.__keptDrawn), 'of them from before the log out', drawn);
    expect(now.feed.length > 0 && drawn === 0, `${drawn} kept pictures of the last account are drawn`);
    expect(now.tiles.length === 0, `its threads: ${JSON.stringify(now.tiles)}`);
    go();
  },
  async memoryShort(_, engine) {
    if (engine !== 'chromium') return;
    const browser = await playwright.chromium.launch({ args: GRAPHICS });
    try {
      const page = await open(browser, [], await jpegs(browser));
      const crashed = new Promise((_, fail) => page.on('crash', () => fail(new Error('the tab crashed'))));
      crashed.catch(() => undefined);
      const memory = await page.context().newCDPSession(page);
      for (const n of [4, 5, 6]) {
        await visit(page, n);
        await memory.send('Memory.simulatePressureNotification', { level: 'critical' });
        await wait(700);
        const back = async () => {
          const now = await comeBack(page, 'link');
          expect(now.tiles.length === 10 && now.tiles.every(({ ink }) => ink), `the pictures: ${JSON.stringify(now.tiles)}`);
          await wait(1000);
          await page.evaluate(() => document.title);
        };
        await Promise.race([back(), crashed]);
      }
    } finally {
      await browser.close();
    }
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    for (const name of Object.keys(TESTS).filter((one) => ONLY.test(one))) {
      try {
        await TESTS[name](browser, engine);
        console.log(`PASS  ${engine} ${name}`);
      } catch (e) {
        failed += 1;
        console.log(`FAIL  ${engine} ${name}: ${e.message}`);
      }
    }
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})();
