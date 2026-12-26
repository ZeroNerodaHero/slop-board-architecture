const { chromium, webkit, devices } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const NOW = Date.now();
const DAY = 86_400_000;
const PROFILE =
  '## what changed\nyour **pfp, status and edit about** now sit in one header row\n- status shows as a square on your face\n- edit about moved up top\n- drafts keep the amber dot\n\nsee it on [your profile](/u/beta-user)';
const LONG = Array.from({ length: 40 }, (_, i) => `line ${i + 1} of a long post with a verylongword${'x'.repeat(90)} in it\n- and a point`).join('\n\n');
const make = (slug, title, days, body) => ({ id: slug, slug, title, body, publishedAt: NOW - days * DAY - 7_200_000 });
const POSTS = [
  make('new-profile-header', 'new: profile header', 0, PROFILE),
  make('phone-home-redesign', 'phone home redesign', 1, 'bulletin first on phones.\n1. bulletin at the top\n2. boards under it\n3. **site news** in the drawer'),
  make('board-changes', 'board changes', 3, '# boards\n**/g/** and **/b/** get catalog view\n- threads bump on reply again\n- [rules](/rules) updated for /b/'),
  make('link-previews-in-threads', 'link previews in threads', 5, 'thread and board links now unfurl into cards. *try pasting one into /g/.*'),
  make('hello-ppl', 'hello ppl', 6, 'hi this is test'),
  make('long-post', `a long post ${'with a long title '.repeat(12)}`, 8, LONG),
  ...Array.from({ length: 24 }, (_, i) => make(`older-${i}`, `older post ${i}`, 10 + i * 4, `one line for post ${i}`))
];
const SHORT = [make('hello-ppl', 'hello ppl', 6, 'hi this is test'), make('hello-again', 'hello again', 7, 'hi this is one more'), make('hello-first', 'hello first', 8, 'hi')];
const SCREENS = [
  ['1280', { viewport: { width: 1280, height: 800 } }],
  ['390 phone', { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } }]
];
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`);
};

async function open(browser, screen, path, news) {
  const { defaultBrowserType, ...look } = screen;
  const context = await browser.newContext({ ...look, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => delete window.SharedWorker);
  await context.routeWebSocket(/.*/, (ws) => ws.send(JSON.stringify({ type: 'ready' })));
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p.startsWith('/api/news')) {
      await news.gate;
      if (news.status) return json({ error: 'no' }, news.status);
      return p === '/api/news' ? json({ posts: news.posts }) : json({ post: news.posts.find((post) => p.endsWith(`/${post.slug}`)) });
    }
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/me') return json({ error: 'not logged in' }, 401);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  return page;
}

const gate = () => {
  let release;
  const wait = new Promise((done) => (release = done));
  return { wait, release };
};
const boxes = (page, root) =>
  page.evaluate((selector) => {
    const list = document.querySelector(selector);
    const log = list.matches('ol') ? list : list.querySelector('ol');
    const top = (el) => Math.round(el.getBoundingClientRect().top * 10) / 10;
    return [...log.children].slice(0, 2).map((row) => ({
      top: top(row),
      height: row.getBoundingClientRect().height,
      gutter: top(row.querySelector('[data-gutter]')),
      dates: row.querySelector('[data-gutter]').getBoundingClientRect().height,
      words: top(row.children[1]),
      left: row.children[1].getBoundingClientRect().left
    }));
  }, root);
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const small = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main a, main button')]
      .filter((el) => el.getClientRects().length && !el.closest('.about-md'))
      .map((el) => {
        const box = el.getBoundingClientRect();
        const over = getComputedStyle(el, '::after');
        const press = over.position === 'absolute' ? [parseFloat(over.height), parseFloat(over.width)] : [0, 0];
        return [el.id || el.textContent.trim().slice(0, 20), Math.max(box.height, press[0]), Math.max(box.width, press[1])];
      })
      .filter(([, height, width]) => height < 44 || width < 44)
  );

async function run(engine, type) {
  const browser = await type.launch();
  try {
    await Promise.all(SCREENS.map(async ([name, screen]) => {
      const at = `${engine} ${name}`;
      const phone = Boolean(screen.isMobile);

      const held = gate();
      let page = await open(browser, screen, '/news', { posts: SHORT, gate: held.wait });
      await page.waitForSelector('#news-loading');
      await page.evaluate(() => document.fonts.ready);
      const before = await boxes(page, '#news-loading');
      check(`${at}: loading fits`, await fits(page));
      held.release();
      await page.waitForSelector('#news-list');
      const after = await boxes(page, '#news-list');
      check(`${at}: loading rows sit where the real rows land`, before.length === 2 && JSON.stringify(before) === JSON.stringify(after), `${JSON.stringify(before)} ${JSON.stringify(after)}`);
      await page.context().close();

      for (const [state, news, mark] of [
        ['empty', { posts: [] }, '#news-empty'],
        ['failed', { status: 403 }, '#news-failed']
      ]) {
        page = await open(browser, screen, '/news', news);
        await page.waitForSelector(mark);
        const place = await page.$eval(`${mark} [data-gutter]`, (el) => Math.round(el.getBoundingClientRect().top * 10) / 10);
        check(`${at}: ${state} sits in the slot of the list`, place === after[0].gutter, `${place} ${after[0].gutter}`);
        check(`${at}: ${state} fits`, await fits(page));
        if (phone) check(`${at}: ${state} has 44 px controls`, (await small(page)).length === 0, JSON.stringify(await small(page)));
        await page.context().close();
      }

      page = await open(browser, screen, '/news', { posts: POSTS });
      await page.waitForSelector('#news-list');
      check(`${at}: 30 posts and a long word fit`, (await page.locator('#news-list > li').count()) === 30 && (await fits(page)));
      const row = await page.evaluate(() => {
        const [first] = document.querySelectorAll('#news-list > li');
        const [day, age] = first.querySelector('[data-gutter]').children;
        const [a, b, t] = [day, age, first.querySelector('h2')].map((el) => el.getBoundingClientRect());
        return { beside: t.left > b.right && Math.abs(a.top - t.top) < 2, inline: Math.abs(a.top - b.top) < 2 && t.top >= b.bottom, mono: getComputedStyle(day).fontFamily.includes('Mono') };
      });
      check(`${at}: the date is ${phone ? 'a line above' : 'beside'} the title`, row.mono && (phone ? row.inline && !row.beside : row.beside && !row.inline), JSON.stringify(row));
      if (phone) {
        check(`${at}: the list has 44 px controls`, (await small(page)).length === 0, JSON.stringify(await small(page)));
        check(`${at}: no rail`, !(await page.locator('#news-rail').isVisible()));
      } else {
        const rail = page.locator('#news-rail');
        for (const id of ['long-post', 'older-23', 'board-changes']) {
          await rail.locator(`a[href="/news/${id}"]`).click();
          await page.waitForTimeout(300);
          const spot = await page.evaluate((slug) => {
            const box = document.querySelector(`[data-entry="${slug}"]`).getBoundingClientRect();
            const bar = document.querySelector('main header').getBoundingClientRect().bottom;
            const end = Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 1;
            return { gap: Math.round(box.top - bar), seen: box.top >= bar && box.top < innerHeight, end, on: document.querySelector('#news-rail [aria-current]').getAttribute('href') };
          }, id);
          check(`${at}: the rail jumps to ${id}`, new URL(page.url()).pathname === '/news' && spot.seen && (spot.end || spot.gap === 32) && spot.on === `/news/${id}`, JSON.stringify(spot));
        }
        await page.mouse.move(500, 400);
        let top = await page.evaluate(() => scrollY);
        for (const end = Date.now() + 10_000; top > 0 && Date.now() < end; top = await page.evaluate(() => scrollY)) {
          await page.mouse.wheel(0, -20_000);
          await page.waitForTimeout(200);
        }
        check(`${at}: the wheel goes to the top`, top === 0, `at ${top}`);
        await page.waitForFunction(() => document.querySelector('#news-rail [aria-current]').getAttribute('href') === '/news/new-profile-header');
        check(`${at}: the rail follows the page`, true);
      }
      await page.locator('#news-list a[href="/news/board-changes"]').first().click();
      await page.waitForSelector('#news-post');
      check(`${at}: a title opens its post`, page.url().endsWith('/news/board-changes'));
      await page.click('#news-post-older');
      await page.waitForFunction(() => document.querySelector('#news-post-title')?.textContent === 'link previews in threads');
      await page.click('#news-post-newer');
      await page.waitForFunction(() => document.querySelector('#news-post-title')?.textContent === 'board changes');
      check(`${at}: older and newer step through posts`, true);
      await page.context().close();

      page = await open(browser, screen, '/news/long-post', { posts: POSTS });
      await page.waitForSelector('#news-post');
      check(`${at}: a long post fits`, await fits(page));
      if (phone) check(`${at}: a post has 44 px controls`, (await small(page)).length === 0, JSON.stringify(await small(page)));
      await page.context().close();

      if (phone) return;
      page = await open(browser, screen, '/news', { posts: POSTS });
      await page.waitForSelector('#news-list');
      for (const width of [1024, 768, 767, 600, 320]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(150);
        const narrow = await page.evaluate(() => ({ mark: getComputedStyle(document.querySelector('#news-list > li'), '::before').display !== 'none', rail: document.querySelector('#news-rail').getClientRects().length > 0 }));
        check(`${engine} ${width}: the pick, and nothing sideways`, (await fits(page)) && narrow.mark === width >= 768 && narrow.rail === width >= 768, JSON.stringify(narrow));
      }
      await page.context().close();
    }));
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) if (!process.env.ENGINE || process.env.ENGINE === engine) await run(engine, type);
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
