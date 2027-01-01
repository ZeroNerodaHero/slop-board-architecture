const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const NOW = Date.now();
const LAST = [1, 0, 2, 0, 1];
const LINES = [2, 1, 2, 1, 2];
const TWO_LINE_TITLES = [1, 4];
const LONG = 'a made up title that goes on for so long that it needs a second line in a list of any width, whatever its shape is';
const ONE = 'some made up words';
const TWO = { phone: 'some made up words that go on for a while so that they need a second line here', desk: 'some made up words that go on for a while so that they need a second line on a computer, and a few more words after that' };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

const SIDE = {
  bones: { items: '[data-side-bones] > li', parts: '[data-side-bones] > li > * > :first-child' },
  real: { items: '#thread-sidebar ul:not([data-side-bones]) > li', parts: '#thread-sidebar ul:not([data-side-bones]) > li > a > :first-child' }
};
const TILES = { bones: { items: '#board-skeleton-grid > li', parts: '#board-skeleton-grid > li > :first-child' }, real: { items: '#board-catalog > li', parts: '#board-catalog > li > a > :first-child' } };
const ROWS = { bones: { items: '#board-skeleton-grid > li' }, real: { items: '#board-list > li' } };
const POSTS = { bones: { items: '#thread-skeleton [data-bone-room] > div', parts: '#thread-skeleton > :last-child' }, real: { items: '#thread article', parts: '[data-dock]' } };
const PHONE_POSTS = { bones: { items: '#thread-skeleton [data-bone-room] > div > div', parts: '#thread-skeleton [data-bone-room] > span, #thread-skeleton > :last-child' }, real: { items: '#thread article', parts: '#thread-title, [data-dock]' } };
const PHONE = { bones: { items: '#board-skeleton-grid > div > *' }, real: { items: '#phone-board-list > li' } };
const THREAD = '/board/tech/t0';
const BOARD = '/board/tech';

const side = (width, more = {}) => ({ path: THREAD, ends: SIDE, store: { 'board.threadListWidth': String(width) }, ...more });
const CASES = {
  'side list at its default width': side(0, { shape: 'e' }),
  'side list as rows': side(200, { shape: 'a' }),
  'side list in two columns': side(360, { shape: 'f' }),
  'side list in three columns': side(470, { shape: 'f' }),
  'side list asked for by the address': side(290, { path: `${THREAD}?list=c`, shape: 'c' }),
  'side list of a small board': side(290, { shape: 'e', threads: 3 }),
  'side list whose edge is dragged': side(290, { shape: 'e', drag: 90 }),
  'catalog': { path: BOARD, ends: TILES, plain: true },
  'catalog of a small board': { path: BOARD, ends: TILES, plain: true, threads: 4 },
  'archive': { path: `${BOARD}/archive`, ends: TILES, plain: true },
  'board as rows': { path: BOARD, ends: ROWS, store: { 'boards:view': 'list' }, last: true },
  'thread': { path: THREAD, ends: POSTS },
  'phone rows': { path: BOARD, ends: PHONE, phone: true, plain: true, store: { 'boards:phone-view': 'rows' } },
  'phone cards': { path: BOARD, ends: PHONE, phone: true, plain: true, store: { 'boards:phone-view': 'cards' } },
  'phone columns': { path: BOARD, ends: PHONE, phone: true, plain: true, even: true, store: { 'boards:phone-view': 'columns' } },
  'phone thread': { path: THREAD, ends: PHONE_POSTS, phone: true }
};

const boardOf = (threads) => ({ slug: 'tech', title: 'tech', hue: 120, slots: 100, threads, posts: 500, images: 40, archived: threads, category: 'main', postMax: 2000 });
const cardOf = (i, { plain, even, last, path }) => {
  const text = last || even || path.includes('archive') || LINES[i % 5] === 2 || !plain ? `${ONE}\n${ONE}` : ONE;
  const deskTile = plain && !path.includes('?') && even !== false;
  return {
    slug: `t${i}`, board: 'tech', subject: !plain && !last && TWO_LINE_TITLES.includes(i % 6) ? LONG : 'short title', opNum: i + 1, opName: null, createdAt: NOW - 9e6, bumpedAt: NOW - i * 6e4, lastPostAt: NOW - i * 6e4,
    replies: last ? LAST[i % 5] : 12, images: 2, views: 90, sticky: false, closed: false, sunk: false, video: false, excerpt: deskTile ? `${ONE}\n${ONE}` : text, opText: text, thumb: `/api/chat-images/p${i}`,
    last: last ? many(LAST[i % 5], (n) => ({ no: 1000 + i * 10 + n, name: null, at: NOW, text: ONE, thumb: null, video: false })) : []
  };
};
const postOf = (i, phone) => ({ id: i + 1, text: LINES[i % 5] === 2 ? TWO[phone ? 'phone' : 'desk'] : ONE, at: NOW - 9e6 + i * 6e4, op: i === 0, images: [], audio: null, file: null, reply: null });

function gate() {
  let open;
  const opened = new Promise((done) => (open = done));
  return { opened, open };
}

async function start(browser, test) {
  const { path, phone, store = {}, threads = 40 } = test;
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: !!phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((kept) => {
    delete window.SharedWorker;
    for (const key in kept) if (kept[key] !== '0') localStorage.setItem(key, kept[key]);
    window.shapes = new Set();
    const look = () => {
      const list = document.querySelector('[data-side-bones]');
      if (list) window.shapes.add(`${list.dataset.sideBones} in ${getComputedStyle(list).gridTemplateColumns.split(' ').length}`);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, store);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const boards = gate();
  const lists = gate();
  const board = boardOf(threads);
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, async (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p.startsWith('/api/chat-images/')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#456"/></svg>' }).catch(() => undefined);
    if (p === '/api/boards') {
      await boards.opened;
      return json({ boards: [board], totals: { threads, posts: 50, images: 0, archived: threads }, at: NOW });
    }
    if (p === '/api/board-threads') {
      await lists.opened;
      return json({ boards: [{ slug: 'tech', threads: many(threads, (i) => cardOf(i, test)), next: null }] });
    }
    if (p.startsWith('/api/boards/') && !p.endsWith('/mine')) {
      await lists.opened;
      if (/\/t\d+$/.test(p)) return json({ board, thread: { subject: 'short title', archived: false, closed: false, replies: 29, views: 9, posts: many(30, (i) => postOf(i, phone)), hasMoreAfter: false } });
      if (/\/(threads|archive)$/.test(p)) return json({ board, threads: many(threads, (i) => cardOf(i, test)), next: null });
    }
    if (p.endsWith('/mine')) return json({ postIds: [] });
    if (p === '/api/me') return json({ error: 'none' }, 401);
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/feed' || p === '/api/news') return json({ posts: [] });
    if (['/api/following', '/api/groups', '/api/people', '/api/dms'].includes(p)) return json([]);
    return json({ error: 'none' }, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  return { context, page, boards, lists };
}

const read = (page, { items, parts }) =>
  page.evaluate(([items, parts]) => {
    const boxes = (selector) => (selector ? [...document.querySelectorAll(selector)] : []).map((el) => el.getBoundingClientRect()).map(({ left, top, width, height }) => [left, top, width, height]);
    const pane = document.querySelector(items)?.closest('[data-bone-room]')?.getBoundingClientRect();
    return { items: boxes(items), parts: boxes(parts), end: pane?.bottom ?? null };
  }, [items, parts]);

const near = (was, now, what, least, drift = 0) => {
  for (const kind of ['items', 'parts']) {
    const count = Math.min(was[kind].length, now[kind].length);
    expect(kind === 'parts' || count >= least, `${what}: only ${was[kind].length} and ${now[kind].length} boxes`);
    for (let i = 0; i < count; i++)
      expect(
        was[kind][i].every((n, at) => Math.abs(n - now[kind][i][at]) <= (at === 1 ? 1 + drift * i : 1)),
        `${what}: ${kind} ${i} at ${was[kind][i].map((n) => n.toFixed(1))} and then at ${now[kind][i].map((n) => n.toFixed(1))}`
      );
  }
};

const fills = ({ items, end }, threads, what) => {
  expect(items.length > 0, `${what}: nothing drawn`);
  expect(items.length <= threads, `${what}: ${items.length} placeholders for ${threads} threads`);
  const [, top, , height] = items.at(-1);
  expect(items.length === threads || top + height >= end - 20, `${what}: ends at ${top + height} of ${end}`);
  expect(top < end, `${what}: ${items.length} placeholders, the last one out of sight`);
};

async function run(browser, name) {
  const test = CASES[name];
  const { ends, threads = 40, shape, drag, plain } = test;
  const { context, page, boards, lists } = await start(browser, test);
  try {
    const least = Math.min(threads, test.phone ? 2 : 4);
    await page.locator(ends.bones.items).first().waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await wait(200);
    const early = await read(page, ends.bones);
    fills(early, threads < 10 ? Infinity : threads, 'before the boards are known');
    boards.open();
    await page.waitForFunction(() => /tech/.test(document.querySelector('header, main, #root')?.textContent ?? ''));
    await wait(300);
    let own = await read(page, ends.bones);
    fills(own, ends === POSTS || ends === PHONE_POSTS ? Infinity : threads, 'while the list loads');
    if (!(threads < 10 && plain)) near(early, own, 'from one placeholder to the other', least);
    if (shape) {
      const seen = await page.evaluate(() => [...window.shapes]);
      expect(seen.length === 1 && seen[0].startsWith(shape), `placeholders drawn as ${seen}`);
    }
    if (drag) {
      const edge = await page.locator('#thread-sidebar [role=separator]').boundingBox();
      await page.mouse.move(edge.x + 1, 400);
      await page.mouse.down();
      await page.mouse.move(edge.x + 1 + drag, 400, { steps: 6 });
      await wait(100);
      own = await read(page, ends.bones);
      expect(new Set(own.items.map(([left]) => left)).size === 2, `the dragged placeholders stand at ${own.items.map(([left]) => left)}, the edge was at ${JSON.stringify(edge)}`);
      fills(own, threads, 'after the drag');
      await page.mouse.up();
    }
    lists.open();
    await page.locator(ends.real.items).first().waitFor();
    await wait(400);
    const real = await read(page, ends.real);
    if (threads < 10) expect(real.items.length === threads && own.items.length === threads, `${own.items.length} placeholders and ${real.items.length} entries for ${threads} threads`);
    near(own, real, 'from the placeholder to the list', least, browser.browserType().name() === 'webkit' ? 0.25 : 0);
  } finally {
    boards.open();
    lists.open();
    await context.close();
  }
}

(async () => {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch(engine === 'chromium' ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {});
    const names = Object.keys(CASES).filter((name) => ONLY.test(name));
    const lane = async () => {
      for (let name = names.shift(); name; name = names.shift()) {
        ran += 1;
        try {
          await run(browser, name);
          console.log(`ok   ${engine} ${name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL ${engine} ${name}: ${e.message}`);
        }
      }
    };
    await Promise.all(many(LANES, lane));
    await browser.close();
  }
  console.log(`${ran - failed} of ${ran} passed`);
  process.exitCode = failed || !ran ? 1 : 0;
})();
