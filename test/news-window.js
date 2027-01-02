const { chromium, webkit, devices } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ONLY = new RegExp(process.env.ONLY || '.');
const NOW = Date.now();
const DAY = 86_400_000;
const WIDE = { id: '00000000-0000-4000-8000-000000000001', src: '/api/chat-images/00000000-0000-4000-8000-000000000001', width: 1600, height: 900 };
const words = (i) => Array.from({ length: 1 + ((i * 5) % 7) }, (_, n) => `news ${i} has a line ${n + 1} with a few words in it`).join('\n\n');
const make = (count) =>
  Array.from({ length: count }, (_, i) => ({
    id: `id-${i}`,
    slug: `news-${i}`,
    title: `news number ${i}`,
    body: i === 1 ? 'see [the last one](/news/news-40) or [the board](/board/tech) or [all news](/news)' : words(i),
    publishedAt: NOW - (i * 3 + 1) * DAY,
    ...(i === 2 ? { images: [WIDE] } : {})
  }));
const LONG = [{ ...make(1)[0], body: Array.from({ length: 300 }, (_, i) => `line ${i + 1} of a very long news`).join('\n\n') }];
const BOARD = { slug: 'tech', title: 'tech', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#357"/></svg>';
const { defaultBrowserType, ...IPHONE } = devices['iPhone 13'];
const NARROW = { chromium: 768, webkit: process.platform === 'darwin' ? 768 : 774 };
const screensOf = (engine) => [
  ['1440', { viewport: { width: 1440, height: 900 } }, [720, 832]],
  ['1024', { viewport: { width: 1024, height: 700 } }, [720, 652]],
  ['768', { viewport: { width: NARROW[engine], height: 900 } }, [720, 832]],
  ['390', { ...IPHONE, viewport: { width: 390, height: 844 } }, [390, 844]]
];
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok && !process.env.VERBOSE ? '' : info}`);
};

const watchBox = () => {
  window.__boxes = new Set();
  const look = () => {
    const at = document.querySelector('#news-window')?.getBoundingClientRect();
    if (at) window.__boxes.add([at.x, at.y, at.width, at.height].map(Math.round).join());
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};

const ownClock = () => {
  const [set, clear] = [window.setTimeout.bind(window), window.clearTimeout.bind(window)];
  const waits = new Map();
  let now = 0;
  let last = 1_000_000_000;
  window.setTimeout = (run, ms = 0, ...rest) => {
    if (!(ms >= 15_000)) return set(run, ms, ...rest);
    last += 1;
    waits.set(last, { at: now + ms, run: () => run(...rest) });
    return last;
  };
  window.clearTimeout = (id) => void (waits.delete(id) || clear(id));
  window.__pass = async (ms) => {
    const end = now + ms;
    for (;;) {
      const [next] = [...waits].filter(([, wait]) => wait.at <= end).sort(([, a], [, b]) => a.at - b.at);
      if (!next) break;
      waits.delete(next[0]);
      now = next[1].at;
      next[1].run();
      await new Promise((done) => set(done, 50));
    }
    now = end;
  };
};

function answer(posts, search) {
  const row = ({ id, slug, title, publishedAt }) => ({ id, slug, title, publishedAt });
  if (search.has('titles')) return { titles: posts.map(row) };
  const from = search.has('before') ? Number(search.get('before').slice(1)) : 0;
  const name = search.get('at');
  const at = name ? posts.findIndex((post) => post.slug === name || post.id === name) : -1;
  const end = Math.max(from, at) + Number(search.get('limit'));
  return { posts: posts.slice(from, end), next: end < posts.length ? `c${end}` : null, ...(name ? { at: posts[at]?.id ?? null } : {}) };
}

async function open(browser, look, path, news) {
  const context = await browser.newContext({ ...look, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => delete window.SharedWorker);
  await context.addInitScript(watchBox);
  if (news.silent) await context.addInitScript(ownClock);
  await context.routeWebSocket(/.*/, (ws) => ws.send(JSON.stringify({ type: 'ready' })));
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const asked = [];
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p.startsWith('/api/chat-images/')) return route.fulfill({ contentType: 'image/svg+xml', body: SVG });
    if (p.startsWith('/api/news')) {
      asked.push(p.slice(9) + url.search);
      const older = url.searchParams.has('before');
      if (older) await news.wait;
      if (older && news.silent) return undefined;
      if (older && news.none) return json({ posts: [], next: null });
      if (older && news.broken) return json({ error: 'no' }, 403);
      return json(answer(news.posts, url.searchParams));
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
  page.asked = asked;
  page.faults = [];
  page.on('pageerror', (e) => page.faults.push(e.message));
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  return page;
}

const gate = () => {
  let release;
  const wait = new Promise((done) => (release = done));
  return { wait, release };
};
const shut = (page) => page.waitForFunction(() => location.pathname === '/' && !document.querySelector('#news-window'));
const shown = (page) => page.waitForSelector('#news-list');
const state = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector('#news-pane');
    const first = [...document.querySelectorAll('#news-list > [data-entry]')].find((el) => el.getBoundingClientRect().bottom > pane.getBoundingClientRect().top + 24);
    return {
      n: document.querySelectorAll('#news-list > [data-entry]').length,
      first: first?.dataset.entry,
      more: Boolean(document.querySelector('#news-more')),
      on: document.querySelector('#news-rail [aria-current]')?.getAttribute('href'),
      rail: document.querySelectorAll('#news-rail a').length,
      at: location.pathname + location.hash,
      top: Math.round(pane.scrollTop),
      high: pane.scrollHeight,
      steps: history.length
    };
  });
async function settled(page, good) {
  let now;
  let same = 0;
  for (const stop = Date.now() + 6_000; Date.now() < stop && same < 3; await page.waitForTimeout(60)) {
    now = await state(page);
    same = good(now) ? same + 1 : 0;
  }
  return { ...now, ok: same >= 3 };
}
const toEnd = (page) => page.$eval('#news-pane', (el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
const focused = (page) => page.evaluate(() => document.activeElement?.id ?? '');

async function loading(browser, at, look, size) {
  for (const [what, posts] of [['no news', []], ['one news', make(1)], ['two news', make(2)], ['eight news', make(8)], ['one very long news', LONG]]) {
    const page = await open(browser, look, '/news', { posts });
    await page.waitForSelector(posts.length ? '#news-list' : '#news-empty');
    await toEnd(page);
    await page.waitForTimeout(400);
    const now = await state(page);
    check(`${at}: ${what}: one request and no sign of more`, page.asked.join() === '?limit=8' && !now.more && now.n === posts.length && page.faults.length === 0, `${page.asked.join(' ')} ${JSON.stringify(now)} ${page.faults.join()}`);
    const boxes = await page.evaluate(() => [...window.__boxes]);
    check(`${at}: ${what}: the window has its size`, boxes.length === 1 && boxes[0].endsWith(`,${size.join()}`), boxes.join(' '));
    await page.context().close();
  }

  const nine = await open(browser, look, '/news', { posts: make(9) });
  await shown(nine);
  await toEnd(nine);
  const all = await settled(nine, (now) => now.n === 9 && !now.more);
  check(`${at}: nine news: the ninth comes, then no sign of more`, all.ok && nine.asked.filter((one) => one.includes('before')).length === 1, `${nine.asked.join(' ')} ${JSON.stringify(all)}`);
  await nine.context().close();

  const page = await open(browser, look, '/news', { posts: make(60) });
  await shown(page);
  const start = await settled(page, (now) => now.n >= 8);
  check(`${at}: sixty news: only the first ones come`, start.ok && start.n <= 24 && (look.isMobile ? !page.asked.some((one) => one.includes('titles')) : (await page.locator('#news-rail a').count()) === 60), JSON.stringify(start));
  for (let i = 0; i < 40 && (await state(page)).more; i += 1) {
    await toEnd(page);
    await page.waitForTimeout(80);
  }
  const end = await state(page);
  const asked = page.asked.length;
  await toEnd(page);
  await page.waitForTimeout(400);
  const boxes = await page.evaluate(() => [...window.__boxes]);
  check(`${at}: sixty news: all come once, then nothing is asked`, end.n === 60 && !end.more && page.asked.length === asked && new Set(page.asked).size === asked, page.asked.join(' '));
  check(`${at}: sixty news: the window keeps its size`, boxes.length === 1, boxes.join(' '));
  await page.context().close();
}

async function seeking(browser, at, look, phone) {
  for (const path of ['/news#news-40', '/news/news-40', '/news/id-40']) {
    const page = await open(browser, look, path, { posts: make(60) });
    await shown(page);
    const now = await settled(page, (now) => now.first === 'id-40' && now.at === '/news#news-40' && (phone || now.on === '/news#news-40'));
    check(`${at}: ${path} opens at a news far down`, now.ok && page.asked.filter((one) => one.includes('before')).length <= 2, `${JSON.stringify(now)} ${page.asked.join(' ')}`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await shown(page);
    check(`${at}: ${path} stays over a reload`, (await settled(page, (now) => now.first === 'id-40')).ok, JSON.stringify(await state(page)));
    await page.context().close();
  }
  const page = await open(browser, look, '/news', { posts: make(60) });
  await shown(page);
  const before = await state(page);
  await (phone ? page.locator('#news-list a[href="/news/news-40"]').tap() : page.locator('#news-rail a[href="/news#news-40"]').click());
  let now = await settled(page, (now) => now.first === 'id-40' && now.at === '/news#news-40');
  check(`${at}: ${phone ? 'a link' : 'the list'} brings a news that was not loaded`, now.ok && now.steps === before.steps, JSON.stringify(now));
  await page.context().close();

  const lost = { posts: make(60) };
  const other = await open(browser, look, '/news/nothing', lost);
  await shown(other);
  now = await settled(other, (now) => now.top === 0);
  check(`${at}: a link to a news that is gone opens at the newest`, now.ok && now.first === 'id-0', JSON.stringify(now));
  await other.context().close();
}

async function missing(browser, at, look, phone) {
  const held = gate();
  const news = { posts: make(60), broken: true, wait: held.wait };
  const page = await open(browser, look, '/news', news);
  await shown(page);
  await toEnd(page);
  await page.waitForTimeout(200);
  const before = await state(page);
  held.release();
  await page.waitForSelector('#news-more-retry');
  const after = await state(page);
  check(`${at}: a failed load moves nothing`, before.high === after.high && before.top === after.top, `${JSON.stringify(before)} ${JSON.stringify(after)}`);
  const asked = page.asked.length;
  await page.waitForTimeout(400);
  check(`${at}: a failed load is not asked again by itself`, page.asked.length === asked, page.asked.join(' '));
  const retry = await page.locator('#news-more-retry').evaluate((el) => {
    const [a, b] = [el, document.querySelector('#news-pane')].map((one) => one.getBoundingClientRect());
    return a.top >= b.top && a.bottom <= b.bottom;
  });
  check(`${at}: try again is in sight at the end`, retry);
  news.broken = false;
  await (phone ? page.locator('#news-more-retry').tap() : page.locator('#news-more-retry').click());
  const now = await settled(page, (now) => now.n >= 16);
  check(`${at}: try again brings them and keeps the place`, now.ok && Math.abs(now.top - after.top) <= 1, JSON.stringify(now));
  await page.context().close();
}

async function nothing(browser, at, look) {
  const page = await open(browser, look, '/news', { posts: make(12), none: true });
  await shown(page);
  await toEnd(page);
  const now = await settled(page, (now) => now.n === 8 && !now.more);
  await page.waitForTimeout(600);
  const asked = page.asked.filter((one) => one.includes('before')).length;
  check(`${at}: an older page with no news is asked for once and the end row goes`, now.ok && asked === 1 && page.faults.length === 0, `asked ${asked} ${JSON.stringify(now)} ${page.faults.join()}`);
  await page.context().close();
}

async function silent(browser, at, look, phone) {
  for (const [what, path] of [['an older page', '/news'], ['a news named by a link', '/news#news-40']]) {
    const news = { posts: make(60), silent: true };
    const page = await open(browser, look, path, news);
    await (path === '/news' ? shown(page).then(() => toEnd(page)) : page.waitForSelector('#news-loading'));
    const older = () => page.asked.filter((one) => one.includes('before')).length;
    for (const stop = Date.now() + 5_000; Date.now() < stop && older() === 0; await page.waitForTimeout(50));
    const retry = page.locator('#news-more-retry');
    await page.evaluate(() => window.__pass(45_000));
    await page.waitForTimeout(200);
    check(`${at}: ${what} that is slow is waited for`, older() === 2 && (await retry.count()) === 0, page.asked.join(' '));
    await page.evaluate(() => window.__pass(35_000));
    const told = await retry.waitFor({ timeout: 3_000 }).then(() => true, () => false);
    const now = await state(page);
    check(`${at}: ${what} that never answers says so beside the newest`, told && now.n === 8 && older() === 2 && page.faults.length === 0, `${JSON.stringify(now)} ${page.asked.join(' ')} ${page.faults.join()}`);
    news.silent = false;
    if (told) await (phone ? retry.tap() : retry.click());
    const after = await settled(page, (now) => (path === '/news' ? now.n >= 16 : now.first === 'id-40'));
    check(`${at}: try again brings ${what}`, after.ok, JSON.stringify(after));
    await page.context().close();
  }
}

async function closing(browser, at, look, phone) {
  const outside = (page) => page.mouse.click(8, look.viewport.height - 8);
  const ways = phone
    ? [['back', (page) => page.goBack()], ['x', (page) => page.locator('#news-window button[aria-label="close"]').tap()]]
    : [['back', (page) => page.goBack()], ['Escape', (page) => page.keyboard.press('Escape')], ['x', (page) => page.locator('#news-close').click()], ['outside', outside]];
  const posts = make(60);
  for (const [way, close] of ways) {
    for (const from of phone ? ['link'] : ['row', 'heading']) {
      const page = await open(browser, look, '/', { posts });
      let scrolled = 0;
      let opener = '';
      if (from === 'link') {
        await page.waitForSelector('#page > *');
        await page.evaluate(() => {
          history.pushState({ usr: null, key: 'pressed', idx: 1 }, '', '/news#news-3');
          dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
        });
      } else {
        opener = from === 'row' ? 'home-news-id-3' : 'home-news-title';
        await page.waitForSelector('#home-news-id-3');
        await page.evaluate(() => document.body.append(Object.assign(document.createElement('div'), { style: 'height:600px' })));
        await page.locator(`#${opener}`).scrollIntoViewIfNeeded();
        await page.evaluate(() => scrollBy(0, 40));
        await page.waitForTimeout(150);
        scrolled = await page.evaluate(() => Math.round(scrollY));
        await page.locator(`#${opener}`).click();
      }
      await shown(page);
      const wanted = from === 'heading' ? 'id-0' : 'id-3';
      let now = await settled(page, (now) => now.first === wanted);
      check(`${at}: the ${from} opens at ${wanted} (${way})`, now.ok && now.at === (from === 'heading' ? '/news' : '/news#news-3'), JSON.stringify(now));
      if (!phone) {
        await page.locator('#news-rail a[href="/news#news-6"]').click();
        await page.locator('#news-rail a[href="/news#news-1"]').click();
        now = await settled(page, (now) => now.at === '/news#news-1');
        check(`${at}: moving between news adds no step (${from}, ${way})`, now.ok, JSON.stringify(now));
      }
      await close(page);
      await shut(page);
      await page.waitForTimeout(500);
      const left = await page.evaluate(() => ({ y: Math.round(scrollY), focus: document.activeElement?.id, tip: Boolean(document.querySelector('[role=tooltip] [data-preview]')), held: getComputedStyle(document.documentElement).overflow }));
      check(`${at}: ${way} closes the window opened by the ${from}`, left.y === scrolled && (phone || left.focus === opener) && !left.tip && page.faults.length === 0, `${JSON.stringify(left)} wanted ${scrolled} ${opener} ${page.faults.join()}`);
      await page.context().close();
    }
    if (way === 'back') continue;
    const page = await open(browser, look, '/news/news-5', { posts });
    await shown(page);
    await settled(page, (now) => now.first === 'id-5' && now.at === '/news#news-5');
    await close(page);
    await shut(page);
    check(`${at}: ${way} leads from a direct link to home`, (await page.evaluate(() => document.querySelector('#page')?.childElementCount)) > 0);
    await page.context().close();
  }
}

async function inside(browser, at, look, phone) {
  const page = await open(browser, look, '/news', { posts: make(60) });
  await shown(page);
  const press = (what) => (phone ? page.locator(what).first().tap() : page.locator(what).first().click());
  if (!phone) check(`${at}: the keys scroll the news`, (await focused(page)) === 'news-pane', await focused(page));
  await press('[data-entry="id-2"] [data-news-pictures] button');
  await page.waitForSelector('#chat-picture-view');
  await (phone ? page.goBack() : page.keyboard.press('Escape'));
  await page.waitForSelector('#chat-picture-view', { state: 'detached' });
  check(`${at}: a big picture closes before the window`, (await page.locator('#news-window[open]').count()) === 1);
  await press('#news-list a[href="/board/tech"]');
  await page.waitForURL(/\/board\/tech$/);
  const left = await page.waitForSelector('#news-window', { state: 'detached', timeout: 5_000 }).then(() => true, () => false);
  check(`${at}: a link out of a news leaves the window`, left);
  await page.goBack();
  await shown(page);
  check(`${at}: back from it opens the window again`, new URL(page.url()).pathname === '/news' && page.faults.length === 0, `${page.url()} ${page.faults.join()}`);
  if (!phone) {
    for (let i = 0; i < 30; i += 1) await page.keyboard.press('Tab');
    check(`${at}: tab stays in the window`, await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement.closest('#news-window'))), await focused(page));
  }
  await page.context().close();
}

async function steps(browser, at, look, phone) {
  const page = await open(browser, look, '/', { posts: make(60) });
  const press = (what) => (phone ? page.locator(what).first().tap() : page.locator(what).first().click());
  const idx = () => page.evaluate(() => history.state?.idx ?? 0);
  const topNow = () => page.evaluate(() => Math.round(document.querySelector('#news-pane')?.scrollTop ?? -1));
  const begin = async () => {
    await page.waitForSelector('#page > *');
    if (phone) {
      await page.evaluate(() => {
        history.pushState({ usr: null, key: 'pressed', idx: history.state.idx + 1 }, '', '/news');
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      });
    } else await press('#home-news-title');
    await shown(page);
  };
  const ended = async (name) => {
    const gone = await shut(page).then(() => true, () => false);
    await page.waitForTimeout(400);
    const now = { gone, path: new URL(page.url()).pathname, idx: await idx(), faults: page.faults };
    check(`${at}: ${name}`, gone && now.path === '/' && now.idx === home && page.faults.length === 0, JSON.stringify(now));
  };
  await page.waitForSelector('#page > *');
  const home = await idx();
  const ways = { back: () => page.goBack(), x: () => press('#chat-picture-close'), ...(phone ? {} : { Escape: () => page.keyboard.press('Escape') }) };
  for (const [way, close] of Object.entries(ways)) {
    await begin();
    await press('[data-entry="id-2"] [data-news-pictures] button');
    await page.waitForSelector('#chat-picture-view[open]');
    await page.waitForTimeout(200);
    const read = await topNow();
    await close();
    await page.waitForSelector('#chat-picture-view', { state: 'detached' });
    await page.waitForTimeout(400);
    const now = { open: await page.locator('#news-window[open]').count(), marked: await page.evaluate(() => Boolean(history.state?.mobileSheet)), top: await topNow(), path: new URL(page.url()).pathname };
    check(`${at}: ${way} closes only the big picture`, now.open === 1 && !now.marked && now.top === read && now.path === '/news', `${JSON.stringify(now)} wanted ${read}`);
    if (now.open) await page.goBack();
    await ended(`one back closes the window after the picture went by ${way}`);
  }
  if (!phone) {
    await begin();
    await press('[data-entry="id-2"] [data-news-pictures] button');
    await page.waitForSelector('#chat-picture-view[open]');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#chat-picture-view', { state: 'detached' });
    await page.keyboard.press('Escape');
    await ended('Escape twice closes the picture and the window');
  }
  await begin();
  await press('[data-entry="id-1"] a[href="/news/news-40"]');
  await settled(page, (now) => now.at === '/news#news-40');
  await page.$eval('#news-pane', (el) => el.scrollTo({ top: 0, behavior: 'instant' }));
  const before = (await state(page)).steps;
  await press('[data-entry="id-1"] a[href="/news"]');
  const now = await settled(page, (now) => now.at === '/news');
  check(`${at}: a link to all news adds no step`, now.ok && now.steps === before, `${JSON.stringify(now)} wanted ${before}`);
  await page.goBack();
  await ended('one back closes the window after a link to all news');
  await page.context().close();
}

const PARTS = { loading, seeking, missing, nothing, silent, closing, inside, steps };

async function run(engine, type) {
  const browser = await type.launch();
  try {
    for (const [name, look, size] of screensOf(engine)) {
      const phone = Boolean(look.isMobile);
      await Promise.all(Object.entries(PARTS).filter(([part]) => ONLY.test(`${name} ${part}`)).map(([, part]) => (part === loading ? part(browser, `${engine} ${name}`, look, size) : part(browser, `${engine} ${name}`, look, phone))));
    }
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) if (!process.env.ENGINE || process.env.ENGINE === engine) await run(engine, type);
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
