const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const NOW = Date.now();
const SHAPES = ['block', 'soft', 'bubble'];
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const board = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 12, posts: 50, images: 0, archived: 3, category: 'main' };
const cards = (n) =>
  Array.from({ length: n }, (_, i) => ({
    slug: `t${i}`, board: 'tech', subject: `thread ${i}`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 0, views: 9, sticky: false, sunk: false,
    excerpt: 'a few words', opText: 'a few words', thumb: null, last: []
  }));

function answer(p, count) {
  if (p === '/api/boards') return { boards: [board], totals: { threads: 12, posts: 50, images: 0, archived: 3 }, at: NOW };
  if (p === '/api/boards/tech/threads') return { board, threads: cards(count), next: null };
  if (p === '/api/boards/tech/archive') return { board, threads: cards(3), next: null };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { path = '/board/tech', count = 12, width = 1280 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    const body = answer(p, count);
    const status = p === '/api/me' ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(BASE + path);
  await page.locator('#board-toolbar #board-new-thread').waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

const read = (page) =>
  page.evaluate(() => {
    const box = (id) => {
      const { left, top, right, bottom, width, height } = document.getElementById(id).getBoundingClientRect();
      return { left, top, right, bottom, width, height };
    };
    const css = (id) => getComputedStyle(document.getElementById(id));
    const plus = document.getElementById('board-new-thread');
    return {
      plus: box('board-new-thread'),
      view: box('board-view'),
      bar: box('board-toolbar'),
      search: document.querySelector('#board-toolbar > :first-child').getBoundingClientRect().right,
      radius: [css('board-new-thread').borderTopLeftRadius, css('board-view').borderTopLeftRadius],
      fill: css('board-new-thread').backgroundColor,
      edge: css('board-new-thread').borderTopColor,
      label: plus.getAttribute('aria-label'),
      words: plus.textContent
    };
  });
const sameSpot = (a, b) => ['plus', 'view', 'bar', 'search'].every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));

const drag = (page, type) =>
  page.evaluate((kind) => {
    const data = new DataTransfer();
    data.items.add(new File(['words'], 'a.txt', { type: 'text/plain' }));
    document.getElementById('board-toolbar').dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data }));
  }, type);

const PLACES = { 'a board': {}, 'an empty board': { count: 0 }, 'the archive': { path: '/board/tech/archive' }, 'a small window': { width: 800 } };

const TESTS = {
  ...Object.fromEntries(
    Object.entries(PLACES).map(([name, where]) => [
      `${name}: a + the size of the view button at the right edge`,
      async (start) => {
        const now = await read(await start(where));
        expect(now.label === 'new thread' && !now.words, `it says ${now.label} ${now.words}`);
        expect(now.plus.width === now.view.width && now.plus.height === now.view.height && now.plus.width === now.plus.height, `sizes ${JSON.stringify([now.plus, now.view])}`);
        expect(now.plus.top === now.view.top && now.plus.right === now.bar.right, `the + is at ${JSON.stringify(now.plus)}`);
        expect(now.view.left - now.search === 8 && now.plus.left - now.view.right === 8, 'the search box leaves a gap');
      }
    ])
  ),
  'the + has the shape of the view button in every shape': async (start) => {
    const page = await start();
    const seen = [];
    for (const shape of SHAPES) {
      await page.evaluate((next) => (next === 'block' ? delete document.documentElement.dataset.shape : (document.documentElement.dataset.shape = next)), shape);
      await page.waitForTimeout(200);
      const { radius } = await read(page);
      expect(radius[0] === radius[1], `${shape}: ${radius}`);
      seen.push(radius[0]);
    }
    expect(new Set(seen).size === 3, `the shapes look the same: ${seen}`);
  },
  'hover and keyboard focus say new thread': async (start) => {
    const page = await start();
    const tip = page.locator('[role="tooltip"]', { hasText: 'new thread' });
    await page.locator('#board-new-thread').hover();
    await tip.waitFor();
    await page.mouse.move(5, 5);
    await tip.waitFor({ state: 'detached' });
    await page.locator('#board-view').focus();
    await page.keyboard.press('Shift');
    await page.locator('#board-new-thread').focus();
    await tip.waitFor();
  },
  'a press opens the form': async (start) => {
    const page = await start();
    await page.locator('#board-new-thread').click();
    await page.locator('#new-thread-dialog').waitFor();
  },
  'enter opens the form': async (start) => {
    const page = await start();
    await page.locator('#board-new-thread').focus();
    await page.keyboard.press('Enter');
    await page.locator('#new-thread-dialog').waitFor();
  },
  'a dragged file lights the + and shows drop file, and nothing moves': async (start) => {
    const page = await start();
    const before = await read(page);
    const tip = page.locator('[role="tooltip"]', { hasText: 'drop file' });
    await drag(page, 'dragenter');
    await tip.waitFor();
    await page.waitForTimeout(200);
    const during = await read(page);
    expect(sameSpot(before, during), `the toolbar moved: ${JSON.stringify([before, during])}`);
    expect(during.fill !== before.fill && during.edge !== before.edge, `the + does not light up: ${during.fill} ${during.edge}`);
    const spot = await tip.boundingBox();
    expect(spot.x >= 0 && spot.x + spot.width <= 1280 && spot.y >= 0, `drop file is cut: ${JSON.stringify(spot)}`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/drag.png` });
    await drag(page, 'dragleave');
    await tip.waitFor({ state: 'detached' });
    await page.waitForTimeout(200);
    const after = await read(page);
    expect(sameSpot(before, after) && after.fill === before.fill && after.edge === before.edge, 'the + stays lit');
  },
  'a dropped file opens the form': async (start) => {
    const page = await start();
    await drag(page, 'dragenter');
    await drag(page, 'drop');
    await page.locator('#new-thread-dialog').waitFor();
    expect(!(await page.locator('[role="tooltip"]', { hasText: 'drop file' }).count()), 'drop file is still there');
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    await Promise.all(
      Object.entries(TESTS)
        .filter(([name]) => ONLY.test(name))
        .map(async ([name, run]) => {
          const pages = [];
          try {
            await run(async (where) => {
              const page = await open(browser, where);
              pages.push(page);
              return page;
            });
            console.log(`PASS  ${engine}: ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${name}  ${e.message}`);
          }
          await Promise.all(pages.map((page) => page.context().close()));
        })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
