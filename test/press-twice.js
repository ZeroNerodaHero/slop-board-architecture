const playwright = require('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = 1765000000000;
const THREAD = '/board/random/one';
const OTHER = '/board/random/two';
const CODE = /\/stage[-.][^/]*(js|tsx)$/;
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 2, posts: 4, images: 0, archived: 0, postMax: 2000, category: 'talk' };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const cardOf = (slug, i) => ({ slug, board: 'random', subject: `thread ${slug}`, opNum: i + 1, createdAt: NOW, bumpedAt: NOW - i, replies: 1, images: 0, views: 3, sticky: false, sunk: false, closed: false, excerpt: 'words', thumb: null, opText: 'words', opName: null, last: [], at: NOW });
const postOf = (id) => ({ id, text: `line ${id}`, at: NOW + id, op: id === 1, images: [], audio: null, file: null, reply: null });
const cards = ['one', 'two'].map(cardOf);

function answer(path) {
  if (path === '/api/me') return { id: null, name: null, renamed_at: null };
  if (path === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (path === '/api/boards') return { boards: [BOARD], totals: BOARD, at: NOW };
  if (path === '/api/board-threads') return { boards: [{ slug: 'random', threads: cards, next: null }] };
  if (path === '/api/news') return { posts: [] };
  if (path.endsWith('/mine')) return { postIds: [] };
  if (path.endsWith('/threads')) return { board: BOARD, threads: cards, next: null };
  if (/\/threads\/[^/]+$/.test(path)) return { board: BOARD, thread: { id: 1, slug: path.split('/').pop(), subject: `thread ${path.split('/').pop()}`, archived: false, closed: false, replies: 1, views: 3, posts: [1, 2].map(postOf), hasMoreAfter: false } };
  if (path === '/api/groups') return [];
  return null;
}

async function open(browser, engine, wide) {
  const { defaultBrowserType, ...phone } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(wide ? { viewport: { width: 1280, height: 800 } } : { ...phone, viewport: { width: 390, height: 844 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
  });
  await context.routeWebSocket(/.*/, () => {});
  const net = { waiting: [], cut: false };
  await context.route((url) => url.host !== new URL(BASE).host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  await context.route((url) => CODE.test(url.pathname), async (route) => {
    if (net.cut) return route.abort('internetdisconnected').catch(() => undefined);
    if (net.waiting) await new Promise((go) => net.waiting.push(go));
    return route.continue().catch(() => undefined);
  });
  net.arrive = () => {
    const { waiting } = net;
    net.waiting = null;
    for (const go of waiting ?? []) go();
  };
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const first = `#page a[href="${THREAD}"]`;
  await page.locator(first).first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(500);
  const start = await page.evaluate(() => history.length);
  const at = { context, page, net };
  at.press = async (href, how = {}) => {
    const link = page.locator(`#page a[href="${href}"]:visible`).first();
    if (how.key) await link.press(how.key);
    else if (wide) await link.click(how);
    else {
      const box = await link.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + Math.min(box.height / 2, 40));
    }
    await wait(300);
  };
  at.now = () => page.evaluate((from) => [location.pathname, history.length - from], start);
  at.kept = () => page.locator(first).first().isVisible();
  at.gone = () => page.locator('#home-tab-0, #home-boards-title').first().waitFor({ state: 'detached' });
  at.back = async () => {
    await page.evaluate(() => history.back());
    await wait(500);
  };
  return at;
}

const twice = (how) => async (at) => {
  for (let i = 0; i < 3; i += 1) {
    await at.press(THREAD, how);
    same([await at.now(), await at.kept()], [[THREAD, 1], true], `press ${i + 1}`);
  }
  at.net.arrive();
  await at.gone();
  same(await at.now(), [THREAD, 1], 'the page opened');
  await at.back();
  same((await at.now())[0], '/', 'one back');
  await at.page.locator(`#page a[href="${THREAD}"]`).first().waitFor();
};

const CASES = {
  'a thread tapped again on a phone': { run: twice() },
  'a thread clicked again': { wide: true, run: twice() },
  'a thread double clicked': { wide: true, run: twice({ clickCount: 2, delay: 20 }) },
  'a thread opened again with Enter': { wide: true, run: twice({ key: 'Enter' }) },
  'another thread while the first loads': {
    wide: true,
    run: async (at) => {
      await at.press(THREAD);
      await at.press(OTHER);
      same(await at.now(), [OTHER, 2], 'the other thread');
      await at.press(THREAD);
      same(await at.now(), [THREAD, 3], 'the first thread again');
    }
  },
  'a press after going back from a page that still loads': {
    wide: true,
    run: async (at) => {
      await at.press(THREAD);
      await at.back();
      same(await at.now(), ['/', 1], 'back');
      await at.press(THREAD);
      same(await at.now(), [THREAD, 1], 'pressed again');
      at.net.arrive();
      await at.gone();
      same(await at.now(), [THREAD, 1], 'the page opened');
    }
  },
  'a middle click and a press with a key held are left to the browser': {
    wide: true,
    run: async (at) => {
      await at.press(THREAD);
      await at.page.evaluate(() => {
        window.taken = [];
        for (const type of ['click', 'auxclick'])
          window.addEventListener(type, (e) => {
            window.taken.push(e.defaultPrevented);
            e.preventDefault();
          });
      });
      for (const how of [{ button: 'middle' }, { modifiers: ['ControlOrMeta'] }, { modifiers: ['Shift'] }, { modifiers: ['Alt'] }]) await at.press(THREAD, how);
      same(await at.page.evaluate(() => window.taken), [false, false, false, false], 'taken from the browser');
      same(await at.now(), [THREAD, 1], 'the page pressed on');
    }
  },
  'offline: the notice closes back to the page, and the thread opens later': {
    run: async (at) => {
      at.net.cut = true;
      await at.context.setOffline(true);
      await at.press(THREAD);
      await at.page.locator('#offline').waitFor();
      same(await at.kept(), true, 'the page is kept');
      await at.page.locator('#offline').press('Escape');
      await at.page.locator('#offline').waitFor({ state: 'detached' });
      await wait(500);
      same((await at.now())[0], '/', 'the notice closed');
      at.net.cut = false;
      await at.context.setOffline(false);
      await at.press(THREAD);
      await at.press(THREAD);
      same(await at.now(), [THREAD, 1], 'pressed again');
      at.net.arrive();
      await at.gone();
      same(await at.now(), [THREAD, 1], 'the page opened');
    }
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, { wide = false, run }] = job;
          let at;
          try {
            at = await open(browser, engine, wide);
            await run(at);
            console.log(`PASS  ${engine}: ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${name}: ${e.message.split('\n')[0]}`);
          } finally {
            await at?.context.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
