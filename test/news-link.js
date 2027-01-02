const { chromium, webkit, devices } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const DAY = 86_400_000;
const words = (n, what) => Array.from({ length: n }, (_, i) => `${what} has a line ${i + 1} with a few words in it`).join('\n\n');
const LINES = [3, 9, 6, 1, 14, 2, 7, 1, 11, 4, 1, 1];
const POSTS = [
  ...LINES.map((n, i) => ({ id: `id-${i}`, slug: `news-${i}`, title: `news number ${i}`, body: words(n, `news ${i}`), publishedAt: NOW - (i * 4 + 1) * DAY })),
  { id: 'id-home', slug: 'home', title: 'home', body: 'a short one', publishedAt: NOW - 60 * DAY },
  { id: 'id-last', slug: 'the last', title: 'the last', body: 'see [number 2](/news/news-2)', publishedAt: NOW - 64 * DAY }
];
const BOARD = { slug: 'tech', title: 'tech', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const { defaultBrowserType, ...IPHONE } = devices['iPhone 13'];
const SCREENS = [
  ['1440', { viewport: { width: 1440, height: 900 } }],
  ['390 phone', { ...IPHONE, viewport: { width: 390, height: 844 } }]
];
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`);
};

const CUT_OFF = /Importing a module script failed|due to access control checks/;

const watchFrames = () => {
  window.__tops = [];
  const painted = new MessageChannel();
  painted.port1.onmessage = () => {
    if (!document.querySelector('#news-list')) return;
    const at = Math.round(document.querySelector('#news-pane').scrollTop);
    if (window.__tops.at(-1) !== at) window.__tops.push(at);
  };
  const look = () => {
    painted.port2.postMessage('');
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};

const barsOfAnIphone = () =>
  document.addEventListener('DOMContentLoaded', () => {
    for (const sheet of document.styleSheets) for (let n = sheet.cssRules.length - 1; n >= 0; n -= 1) if (sheet.cssRules[n].cssText.includes('::-webkit-scrollbar')) sheet.deleteRule(n);
  });

async function open(browser, look, path, { still = false, posts = POSTS, gate } = {}) {
  const context = await browser.newContext({ ...look, serviceWorkers: 'block', reducedMotion: still ? 'reduce' : 'no-preference' });
  await context.addInitScript(() => delete window.SharedWorker);
  await context.addInitScript(watchFrames);
  if (look.isMobile) await context.addInitScript(barsOfAnIphone);
  await context.routeWebSocket(/.*/, (ws) => ws.send(JSON.stringify({ type: 'ready' })));
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const asked = [];
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p.startsWith('/api/news')) {
      asked.push(p);
      await gate;
      return p === '/api/news' ? json({ posts }) : json({ error: 'no' }, 404);
    }
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p === '/api/feed') return json({ posts: [] });
    if (p === '/api/board-threads') return json({ boards: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/me') return json({ error: 'not logged in' }, 401);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const crashes = [];
  page.on('pageerror', (e) => CUT_OFF.test(String(e)) || crashes.push(String(e)));
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  return { page, asked, crashes };
}

const gate = () => {
  let release;
  const wait = new Promise((done) => (release = done));
  return { wait, release };
};
const spot = (page, id) =>
  page.evaluate((id) => {
    const entry = document.querySelector(`[data-entry="${id}"]`);
    const pane = document.querySelector('#news-pane');
    const bar = pane.getBoundingClientRect().top;
    const box = entry.getBoundingClientRect();
    const [date, title] = [entry.querySelector('[data-gutter]'), entry.querySelector('h2')].map((el) => el.getBoundingClientRect());
    return {
      gap: Math.round(box.top - bar),
      seen: date.top >= bar && title.top >= bar && title.bottom <= pane.getBoundingClientRect().bottom,
      end: Math.ceil(pane.scrollTop + pane.clientHeight) >= pane.scrollHeight - 1,
      on: document.querySelector('#news-rail [aria-current]')?.lastElementChild.textContent,
      at: location.pathname + location.hash,
      steps: history.length,
      y: Math.round(pane.scrollTop)
    };
  }, id);
async function lands(page, id) {
  const good = (s) => s.seen && (s.end || Math.abs(s.gap - (page.viewportSize().width < 768 ? 0 : 20)) <= 1);
  let last;
  let same = 0;
  for (const stop = Date.now() + 5_000; Date.now() < stop && same < 4; await page.waitForTimeout(60)) {
    const now = await spot(page, id);
    same = good(now) && now.y === last?.y ? same + 1 : 0;
    last = now;
  }
  return { ...last, ok: same >= 4 };
}
const inView = (page, id) => page.evaluate((id) => document.querySelector(`[data-entry="${id}"]`).getBoundingClientRect().top, id);
const tops = (page) => page.evaluate(() => window.__tops.splice(0));
const place = (page) => page.evaluate(() => document.querySelector('#news-pane').scrollTop);
const moved = async (page, by) => {
  const from = await place(page);
  if (page.viewportSize().width < 768) await page.evaluate((by) => document.querySelector('#news-pane').scrollBy({ top: by, behavior: 'instant' }), by);
  else {
    await page.mouse.move(800, 400);
    await page.mouse.wheel(0, by);
  }
  await page.evaluate(
    ([from, by]) =>
      new Promise((done, fail) => {
        const pane = document.querySelector('#news-pane');
        const end = performance.now() + 5_000;
        let last = from;
        let same = 0;
        const look = () => {
          const now = pane.scrollTop;
          same = now !== from && now === last ? same + 1 : 0;
          last = now;
          if (same >= 15) done();
          else if (performance.now() > end) fail(new Error(`a scroll by ${by} from ${from} does not come to rest, it is at ${now}`));
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
    [from, by]
  );
};
const press = (page, what) => (page.viewportSize().width < 768 ? page.locator(what).tap() : page.locator(what).click());
const home = (page) => page.waitForFunction(() => location.pathname === '/' && !document.querySelector('#news-window') && document.querySelector('#page')?.firstElementChild);
const title = (i) => `[data-entry="${POSTS[i].id}"] h2 a`;
const line = (i) => `#news-rail a:has-text("${POSTS[i].title}") >> nth=0`;

async function run(engine, type) {
  const browser = await type.launch();
  try {
    await Promise.all(
      SCREENS.map(async ([name, look]) => {
        const at = `${engine} ${name}`;
        const phone = Boolean(look.isMobile);
        const wait = gate();
        let { page, asked, crashes } = await open(browser, look, '/', { gate: wait.wait });
        wait.release();
        await home(page);
        await page.goto(`${BASE}/news/news-5`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#news-list');
        let got = await lands(page, 'id-5');
        check(`${at}: an old link opens all news at its news`, got.ok && got.at === '/news#news-5' && (phone || got.on === POSTS[5].title), JSON.stringify(got));
        const seen = await tops(page);
        check(`${at}: with no run down the page`, seen.length === 1, seen.join());
        check(`${at}: it asks for the list alone`, asked.at(-1) === '/api/news' && !asked.some((p) => p !== '/api/news'), asked.join());
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/after-${engine}-${name.split(' ')[0]}.png` });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#news-list');
        check(`${at}: a reload stays there`, (await lands(page, 'id-5')).ok);
        await page.goBack({ waitUntil: 'domcontentloaded' });
        await home(page);
        check(`${at}: back never lands on the old address`, new URL(page.url()).pathname === '/', page.url());

        await tops(page);
        if (phone) await page.goto(`${BASE}/news#news-2`, { waitUntil: 'domcontentloaded' });
        else await press(page, '#home-news li:nth-child(3) a');
        await page.waitForSelector('#news-list');
        got = await lands(page, 'id-2');
        const run = await tops(page);
        check(`${at}: ${phone ? 'a pasted link' : 'a press on home'} opens all news at its news, at once`, got.ok && got.at === '/news#news-2' && run.length === 1, `${JSON.stringify(got)} ${run.join()}`);
        const steps = got.steps;

        await press(page, title(3));
        got = await lands(page, 'id-3');
        let glide = await tops(page);
        check(`${at}: a press on a title glides to it and adds no step`, got.ok && got.at === '/news#news-3' && got.steps === steps && glide.length >= 3 && (phone || got.on === POSTS[3].title), `${JSON.stringify(got)} ${glide.length} places`);
        await moved(page, -500);
        await press(page, title(3));
        got = await lands(page, 'id-3');
        check(`${at}: the news in the address is jumped to again`, got.ok && got.steps === steps, JSON.stringify(got));
        if (!phone)
          for (const i of [8, 12, 13, 1]) {
            await press(page, line(i));
            got = await lands(page, POSTS[i].id);
            const right = `/news#${POSTS[i].slug.replace(' ', '-')}`;
            check(`${at}: the rail glides to ${POSTS[i].slug} and marks it`, got.ok && got.at === right && got.steps === steps && got.on === POSTS[i].title, JSON.stringify(got));
          }
        await page.goBack();
        await home(page);
        check(`${at}: back closes the window`, new URL(page.url()).pathname === '/', page.url());
        await page.goForward();
        await page.waitForSelector('#news-list');
        await page.waitForTimeout(300);
        await moved(page, 700);
        const left = (await spot(page, 'id-5')).y;
        await page.goBack();
        await home(page);
        await page.goForward();
        await page.waitForSelector('#news-list');
        await page.waitForTimeout(400);
        const back = (await spot(page, 'id-5')).y;
        check(`${at}: back to the news keeps the place`, left > 0 && Math.abs(back - left) <= 1, `${left} ${back}`);
        check(`${at}: nothing broke`, crashes.length === 0, crashes.join());
        await page.context().close();

        const held = gate();
        ({ page, crashes } = await open(browser, look, '/news#news-4', { gate: held.wait }));
        await page.waitForSelector('#news-loading');
        const picture = gate();
        let shown = 0;
        await page.route('**/late-*.png', async (route) => {
          if (route.request().url().includes('late-1')) await picture.wait;
          shown += 1;
          await route.fulfill({ contentType: 'image/png', body: PNG });
        });
        const hang = (id, n) =>
          page.evaluate(
            ([id, n]) => {
              const img = new Image();
              img.src = `/late-${n}.png`;
              img.style.width = '300px';
              document.querySelector(`[data-entry="${id}"] .about-md`).append(img);
            },
            [id, n]
          );
        held.release();
        await page.waitForSelector('#news-list');
        check(`${at}: a link waits for the list`, (await lands(page, 'id-4')).ok);
        await hang('id-0', 1);
        await hang('id-2', 1);
        await page.evaluate((id) => {
          window.__gaps = new Set();
          const log = document.querySelector('#news-list');
          let high = log.offsetHeight;
          const note = () => window.__gaps.add(Math.round(document.querySelector(`[data-entry="${id}"]`).getBoundingClientRect().top));
          new ResizeObserver(() => {
            high = log.offsetHeight;
            note();
          }).observe(log);
          const look = () => {
            if (high === log.offsetHeight) note();
            requestAnimationFrame(look);
          };
          look();
        }, 'id-4');
        const before = (await spot(page, 'id-4')).y;
        picture.release();
        await page.waitForFunction(() => [...document.querySelectorAll('#news-list img')].every((img) => img.naturalWidth && img.offsetHeight > 200));
        await page.waitForTimeout(300);
        got = await spot(page, 'id-4');
        const gaps = await page.evaluate(() => [...window.__gaps]);
        check(`${at}: pictures that load above it do not push it away`, got.y > before + 400 && gaps.length === 1, `${before} ${got.y} ${gaps.join()}`);
        await moved(page, 300);
        const mine = await inView(page, 'id-4');
        await hang('id-5', 2);
        await page.waitForFunction(() => document.querySelector('[data-entry="id-5"] img').offsetHeight > 200);
        await page.waitForTimeout(300);
        const kept = await inView(page, 'id-4');
        check(`${at}: after a scroll by hand nothing pulls the page back`, Math.abs(kept - mine) <= 1 && shown > 0, `${mine} ${kept}`);
        await page.context().close();

        for (const gone of ['/news#gone', '/news/gone']) {
          ({ page, crashes } = await open(browser, look, gone));
          await page.waitForSelector('#news-list');
          await page.waitForTimeout(300);
          got = await spot(page, 'id-0');
          check(`${at}: ${gone} opens all news at the top`, got.y === 0 && got.seen && got.at === '/news#gone' && crashes.length === 0 && (phone || got.on === POSTS[0].title), JSON.stringify(got));
          await page.context().close();
        }

        ({ page } = await open(browser, look, '/news#home', { still: true }));
        await page.waitForSelector('#news-list');
        got = await lands(page, 'id-home');
        check(`${at}: a news named like a part of the page is found too`, got.ok && (phone || got.on === 'home'), JSON.stringify(got));
        await tops(page);
        await press(page, '#news-list a[href="/news/news-2"]');
        got = await lands(page, 'id-2');
        glide = await tops(page);
        check(`${at}: reduced motion does not glide, and a link in a news jumps too`, got.ok && got.at === '/news#news-2' && glide.length <= 2, `${JSON.stringify(got)} ${glide.join()}`);
        await page.context().close();
      })
    );
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) if (!process.env.ENGINE || process.env.ENGINE === engine) await run(engine, type);
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
