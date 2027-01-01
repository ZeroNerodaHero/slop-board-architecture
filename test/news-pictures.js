const { chromium, webkit, devices } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const DAY = 86_400_000;
const GAP = 6;
const WIDE = [1600, 900];
const LOW = [1500, 1000];
const SQUARE = [900, 900];
const PHONE = [1179, 2556];
const THIN = [300, 2400];
const LONG = [3600, 400];
const HUES = [18, 150, 205, 265, 330, 45, 180, 95, 300, 0];
let made = 0;
const SIZES = new Map();
const picture = ([width, height]) => {
  const id = `00000000-0000-4000-8000-${String(++made).padStart(12, '0')}`;
  SIZES.set(id, [width, height, made]);
  return { id, src: `/api/chat-images/${id}`, width, height };
};
const make = (slug, days, body, shapes) => ({ id: slug, slug, title: slug.replaceAll('-', ' '), body, publishedAt: NOW - days * DAY - 7_200_000, ...(shapes ? { images: shapes.map(picture) } : {}) });
const POSTS = [
  make('three-pictures', 0, 'the gallery stands under the words.\n\n- two beside each other\n- one below', [WIDE, SQUARE, LOW]),
  make('only-words', 1, 'hi this is test'),
  make('one-picture', 2, 'one wide picture', [WIDE]),
  make('two-pictures', 3, 'a row of two', [LOW, PHONE]),
  make('four-pictures', 4, 'two rows', [SQUARE, WIDE, PHONE, PHONE]),
  make('five-pictures', 5, '', [WIDE, WIDE, LOW, SQUARE, PHONE]),
  make('thin-beside-long', 6, 'a very tall one beside a very wide one', [THIN, LONG]),
  make('last-words', 7, Array.from({ length: 160 }, (_, i) => `line ${i + 1}`).join('\n')),
  make('far-pictures', 8, 'far below', [WIDE, WIDE])
];
const svg = (id) => {
  const [w, h, n] = SIZES.get(id);
  const hue = HUES[n % HUES.length];
  const side = Math.min(w, h);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="hsl(${hue} 45% 32%)"/><circle cx="${w * 0.72}" cy="${h * 0.3}" r="${side * 0.16}" fill="hsl(${hue} 80% 74%)"/><path d="M0 ${h}V${h * 0.72}L${w * 0.3} ${h * 0.45}L${w * 0.55} ${h * 0.74}L${w * 0.75} ${h * 0.58}L${w} ${h * 0.8}V${h}Z" fill="hsl(${hue} 50% 18%)"/><text x="${w * 0.08}" y="${side * 0.2}" font-family="sans-serif" font-size="${side * 0.14}" fill="#fff">${n}</text></svg>`;
};
const SCREENS = [
  ['1440', { viewport: { width: 1440, height: 900 } }],
  ['390', { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } }]
];
const BOARD = { slug: 'tech', title: 'tech', about: '', tint: 210, threads: 1, postsToday: 1, online: 1, last: null, posts: 1 };
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok && !process.env.VERBOSE ? '' : info}`);
};

async function open(browser, screen, path, { gate, posts = POSTS } = {}) {
  const { defaultBrowserType, ...look } = screen;
  const context = await browser.newContext({ ...look, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => delete window.SharedWorker);
  await context.routeWebSocket(/.*/, (ws) => ws.send(JSON.stringify({ type: 'ready' })));
  const host = new URL(BASE).host;
  const asked = [];
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const id = /^\/api\/chat-images\/([^/]+)$/.exec(url.pathname)?.[1];
    if (id && SIZES.has(id)) {
      asked.push(`${SIZES.get(id)[2]}${url.search}`);
      await gate;
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg(id) }).catch(() => undefined);
    }
    if (url.pathname === '/api/news') return json({ posts });
    if (url.pathname === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (url.pathname === '/api/feed') return json({ posts: [] });
    if (url.pathname === '/api/board-threads') return json({ boards: [] });
    if (url.pathname === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (url.pathname === '/api/me') return json({ error: 'not logged in' }, 401);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.asked = asked;
  page.faults = [];
  page.on('pageerror', (e) => page.faults.push(e.message));
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  return page;
}

const gallery = (page, slug) =>
  page.evaluate((id) => {
    const entry = document.querySelector(`[data-entry="${id}"]`);
    const room = entry.children[1].getBoundingClientRect();
    return [...entry.querySelectorAll('[data-news-pictures] > *')].map((el) => {
      const box = el.getBoundingClientRect();
      const img = el.querySelector('img');
      return { x: box.left - room.left, y: box.top, w: box.width, h: box.height, room: room.width, fit: img && getComputedStyle(img).objectFit };
    });
  }, slug);
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
const sizesOf = (slug) => POSTS.find((post) => post.slug === slug).images;

function arranged(boxes, pictures, tall) {
  const wrong = [];
  let under = null;
  for (let i = 0; i < pictures.length; i += 2) {
    const [a, b] = boxes.slice(i, i + 2);
    if (!near(a.x, 0)) wrong.push(`${i + 1} starts at ${a.x}`);
    if (under !== null && !near(a.y - under, GAP)) wrong.push(`${a.y - under} px above ${i + 1}`);
    if (b) {
      if (!near(a.y, b.y) || !near(a.h, b.h)) wrong.push(`${i + 1} and ${i + 2} are not one row`);
      if (!near(b.x - a.x - a.w, GAP)) wrong.push(`${b.x - a.x - a.w} px between ${i + 1} and ${i + 2}`);
    }
    const right = b ? b.x + b.w : a.w;
    if (!near(right, a.room, 1.5) && !near(a.h, tall, 1.5)) wrong.push(`row of ${i + 1} ends at ${right} of ${a.room}, ${a.h} high`);
    under = Math.max(a.y + a.h, b ? b.y + b.h : 0);
  }
  boxes.forEach((box, i) => {
    const shape = pictures[i].width / pictures[i].height;
    if (!near(box.w / box.h / shape, 1, 0.02)) wrong.push(`${i + 1} is ${box.w}x${box.h}, its picture ${shape}`);
    if (box.h > tall + 1.5) wrong.push(`${i + 1} is ${box.h} high`);
    if (box.fit !== 'contain') wrong.push(`${i + 1} is ${box.fit}`);
  });
  if (boxes.length !== pictures.length) wrong.push(`${boxes.length} of ${pictures.length}`);
  return wrong;
}

async function arrangement(browser, at, screen, tall) {
  let release;
  const gate = new Promise((done) => (release = done));
  const page = await open(browser, screen, '/news', { gate });
  await page.waitForSelector('#news-list li');
  const tops = () => page.$$eval('#news-list > li', (all) => all.map((one) => Math.round(one.getBoundingClientRect().top * 10) / 10));
  const before = await tops();
  await page.waitForTimeout(300);
  const early = page.asked.length;
  check(`${at}: only pictures near the screen are loaded`, early > 0 && !page.asked.some((one) => Number(one.split('?')[0]) > made - 2), page.asked.join());
  check(`${at}: the page asks for small copies`, page.asked.every((one) => one.endsWith('?thumb=816')), page.asked.join());
  release();
  await page.waitForSelector('[data-entry="three-pictures"] [data-media-box="ok"]');
  await page.waitForTimeout(300);
  check(`${at}: nothing moves when they arrive`, JSON.stringify(await tops()) === JSON.stringify(before), JSON.stringify([before, await tops()]));
  for (const slug of ['one-picture', 'two-pictures', 'three-pictures', 'four-pictures', 'five-pictures']) {
    const wrong = arranged(await gallery(page, slug), sizesOf(slug), tall);
    check(`${at}: ${slug.replace('-', ' ')}`, wrong.length === 0, wrong.join('; '));
  }
  const [thin, long] = await gallery(page, 'thin-beside-long');
  check(`${at}: a thin one beside a long one is seen`, near(thin.h, long.h) && near(long.x - thin.w, GAP) && thin.w >= 50 && thin.h >= 90, JSON.stringify([thin, long]));
  check(`${at}: words alone have no gallery`, (await page.locator('[data-entry="only-words"] [data-news-pictures], [data-entry="only-words"] img').count()) === 0);
  check(`${at}: nothing is wider than the window`, await page.evaluate(() => [document.documentElement, document.querySelector('#news-pane')].every((el) => el.scrollWidth <= el.clientWidth)));
  if (SHOTS) {
    await page.$eval('#news-pane', (el) => el.scrollTo(0, 0));
    await page.screenshot({ path: `${SHOTS}/news-${at.replace(' ', '-')}.png` });
    for (const slug of ['four-pictures', 'five-pictures', 'thin-beside-long']) {
      await page.locator(`[data-entry="${slug}"]`).scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      await page.locator(`[data-entry="${slug}"]`).screenshot({ path: `${SHOTS}/${slug}-${at.replace(' ', '-')}.png` });
    }
  }
  check(`${at}: no fault on the list`, page.faults.length === 0, page.faults.join());
  await page.context().close();
}

async function jump(browser, at, screen) {
  let release;
  const gate = new Promise((done) => (release = done));
  const page = await open(browser, screen, '/news#four-pictures', { gate });
  await page.waitForSelector('[data-entry="four-pictures"]');
  await page.waitForTimeout(400);
  const top = () => page.$eval('[data-entry="four-pictures"]', (el) => Math.round(el.getBoundingClientRect().top));
  const landed = await top();
  release();
  await page.waitForSelector('[data-entry="four-pictures"] [data-media-box="ok"]');
  await page.waitForTimeout(300);
  check(`${at}: a jump lands on its news and stays`, landed >= 0 && landed < 180 && (await top()) === landed, `${landed} then ${await top()}`);
  await page.context().close();
}

async function viewer(browser, at, screen, phone) {
  const page = await open(browser, screen, '/news');
  const tiles = page.locator('[data-entry="three-pictures"] [data-news-pictures] button');
  await tiles.first().waitFor();
  const press = (one) => (phone ? one.tap() : one.click());
  const label = () => page.locator('#chat-picture-view').getAttribute('aria-label');
  const until = async (want) => {
    for (let i = 0; i < 60 && (await label().catch(() => null)) !== want; i++) await page.waitForTimeout(50);
    return label().catch(() => null);
  };
  check(`${at}: each picture says what a press does`, (await tiles.evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')).join())) === 'open image 1 of 3,open image 2 of 3,open image 3 of 3');
  await page.$eval('#news-pane', (el) => el.scrollTo(0, 60));
  const from = await page.$eval('#news-pane', (el) => el.scrollTop);
  const first = page.asked.length;
  await press(tiles.nth(1));
  await page.locator('#chat-picture-view').waitFor();
  check(`${at}: a press opens that picture`, (await until('picture 2 of 3')) === 'picture 2 of 3', await label());
  await page.waitForFunction(() => document.querySelector('[data-media-picture]'));
  const full = page.asked.slice(first);
  check(`${at}: the viewer loads the full picture`, full.some((one) => !one.includes('thumb')), full.join());
  if (phone) {
    const box = { x: 195, y: 420 };
    if (at.startsWith('chromium')) {
      const finger = await page.context().newCDPSession(page);
      const touch = (type, x) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: box.y }] });
      await page.waitForTimeout(400);
      await touch('touchStart', 320);
      for (let x = 300; x >= 60; x -= 30) {
        await touch('touchMove', x);
        await page.waitForTimeout(16);
      }
      await touch('touchEnd');
      check(`${at}: a swipe brings the next`, (await until('picture 3 of 3')) === 'picture 3 of 3', await label());
    }
    await page.goBack();
  } else {
    await page.keyboard.press('ArrowRight');
    check(`${at}: an arrow brings the next`, (await until('picture 3 of 3')) === 'picture 3 of 3', await label());
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(200);
    check(`${at}: the last one is the end`, (await label()) === 'picture 3 of 3', await label());
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/viewer-${at.replace(' ', '-')}.png` });
    await page.keyboard.press('Escape');
  }
  await page.locator('#chat-picture-view').waitFor({ state: 'detached' });
  check(`${at}: closed, the window is open where it was`, new URL(page.url()).pathname === '/news' && Math.abs((await page.$eval('#news-pane', (el) => el.scrollTop)) - from) <= 1, `${page.url()} ${await page.$eval('#news-pane', (el) => el.scrollTop)} of ${from}`);
  check(`${at}: no fault in the viewer`, page.faults.length === 0, page.faults.join());
  await page.context().close();
}

async function preview(browser, at, screen) {
  const page = await open(browser, screen, '/');
  await page.waitForSelector('#home-news a');
  await page.waitForTimeout(800);
  const card = () =>
    page.evaluate(() => {
      const tip = document.querySelector('[role=tooltip] [data-preview]');
      const words = tip?.querySelector('[data-part="words"]');
      const style = words && getComputedStyle(words);
      return {
        title: tip?.querySelector('[data-part="title"]')?.innerText,
        high: words?.clientHeight ?? 0,
        whole: words?.scrollHeight ?? 0,
        soft: (style?.maskImage || style?.webkitMaskImage || 'none') !== 'none',
        boxes: [...(tip?.querySelectorAll('[data-news-pictures] > *') ?? [])].map((el) => {
          const { left, top, width, height } = el.getBoundingClientRect();
          return { x: left, y: top, w: width, h: height };
        }),
        drawn: tip?.querySelectorAll('[data-media-box="ok"]').length,
        presses: tip?.querySelectorAll('a, button').length,
        box: tip?.getBoundingClientRect().toJSON()
      };
    });
  const over = async (title, count) => {
    const box = await page.locator('#home-news a', { hasText: title }).first().boundingBox();
    await page.mouse.move(box.x + 60, box.y + box.height / 2);
    let now;
    for (let i = 0; i < 100; i++) {
      now = await card();
      if (now.title === title && now.drawn === count) break;
      await page.waitForTimeout(40);
    }
    return now;
  };
  const three = await over('three pictures', 3);
  const [a, b, c] = three.boxes;
  check(`${at}: the preview has the same rows, smaller`, three.boxes.length === 3 && near(a.y, b.y) && near(a.h, b.h) && near(b.x - a.x - a.w, 4) && near(c.y - a.y - a.h, 4) && near(c.x, a.x) && c.h <= 209, JSON.stringify(three));
  check(`${at}: nothing in it can be pressed`, three.presses === 0);
  check(`${at}: it asks for the smallest copies`, page.asked.length === 3 && page.asked.every((one) => one.endsWith('?thumb=320')), page.asked.join());
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/preview-${at.replace(' ', '-')}.png` });
  const five = await over('five pictures', 5);
  check(`${at}: pictures without words have a card, cut softly`, five.boxes.length === 5 && five.soft && five.whole > five.high && five.high <= 320 && five.box.bottom <= 900, JSON.stringify(five));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/preview-five-${at.replace(' ', '-')}.png` });
  const words = await over('last words', 0);
  check(`${at}: words alone are cut where they were`, words.high === 192 && words.soft && words.boxes.length === 0, JSON.stringify(words));
  check(`${at}: no fault on home`, page.faults.length === 0, page.faults.join());
  await page.context().close();
}

async function run(engine, type) {
  const browser = await type.launch();
  for (const [width, screen] of SCREENS) {
    const at = `${engine} ${width}`;
    const phone = width === '390';
    await arrangement(browser, at, screen, phone ? 480 : 640);
    await jump(browser, at, screen);
    await viewer(browser, at, screen, phone);
    if (!phone) await preview(browser, at, screen);
  }
  await browser.close();
}

(async () => {
  for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) if (!process.env.ENGINE || process.env.ENGINE === engine) await run(engine, type);
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
