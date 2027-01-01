const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { chromium, webkit } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const NARROW = { chromium: 768, webkit: process.platform === 'darwin' ? 768 : 774 };
const NOW = Date.now();
const HOUR = 3600e3;
const SUBJECTS = ['a fan that is quiet', 'what did you eat', 'pictures of your desk', 'old laptop thread', 'prompts that work'];
const WORDS = ['the one i have hums at night', 'rice and eggs again', 'here is mine', 'post a link', 'short ones are better', 'still runs after ten years', 'try a bigger one', 'it drew this for me'];
const SLUGS = ['tech', 'random', 'ai'];
const BOARDS = SLUGS.map((slug, i) => ({ slug, title: slug, hue: 40 + i * 110, slots: 100, threads: 1, posts: 40, images: 9, archived: 0, postMax: 2000, category: 'other' }));
const image = (id) => ({ id, src: `/api/chat-images/${id}` });
const film = { kind: 'video', name: 'clip.mp4', size: 5e6, src: '/api/chat-videos/film', poster: '/api/chat-images/still' };
const postOf = (id, more = {}) => ({ postId: id, board: SLUGS[id % 3], slug: `t${id % 5}`, subject: SUBJECTS[id % 5], kind: 'reply', text: WORDS[id % 8], images: [], audio: null, file: null, reply: null, at: NOW - (41 - id) * HOUR, closed: false, sunk: false, ...more });
const SEEN = [[40, { images: [image('a')] }], [38, { images: [image('b')] }], [37, { file: film }], [33, { images: [image('c'), image('d')] }], [30, { images: [image('e')] }], [22, { images: [image('f')] }], [21, { images: [image('g')] }]];
const LISTED = SEEN.map(([id, more]) => postOf(id, more));
const FEED = Array.from({ length: 40 }, (_, i) => LISTED.find((post) => post.postId === 40 - i) || postOf(40 - i));
const TOTALS = { images: 412, videos: 23, bytes: 1288490189, upTo: 40 };
const NEWS = [['phone home redesign', 'bulletin first on phones', 2], ['hello ppl', 'the site is open', 9]].map(([title, body, days], i) => ({ id: `n${i}`, slug: `n${i}`, title, body, href: null, publishedAt: NOW - days * 24 * HOUR }));
const drawing = (name) => {
  const hue = (name.charCodeAt(name.lastIndexOf('/') + 1) * 67) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="100%" height="100%" fill="hsl(${hue} 45% 35%)"/><circle cx="35%" cy="30%" r="10%" fill="hsl(${(hue + 90) % 360} 75% 65%)"/><path d="M0 160 90 70l50 45 35-30 65 75z" fill="hsl(${hue} 50% 20%)"/></svg>`;
};
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`);
};
async function open(browser, { width = 1440, height = 900, theme = 'yotsuba', shape = 'block', gallery = { posts: LISTED, media: TOTALS }, before, still = true, ...extra } = {}) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce', ...extra });
  await context.addInitScript(
    ({ theme, shape, now, before, still }) => {
      delete window.SharedWorker;
      if (still) {
        const real = Date;
        window.Date = class extends real {
          constructor(...args) {
            super(...(args.length ? args : [now]));
          }
          static now() {
            return now;
          }
        };
        let seed = 7;
        Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      }
      localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: theme }));
      localStorage.setItem('settings.shape', JSON.stringify(shape));
      for (const [key, value] of Object.entries(before || {})) localStorage.setItem(key, value);
    },
    { theme, shape, now: NOW, before, still }
  );
  const sockets = [];
  await context.routeWebSocket(/.*/, (ws) => {
    sockets.push(ws);
    ws.onMessage((data) => {
      const frame = JSON.parse(data);
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
    ws.send(JSON.stringify({ type: 'ready' }));
  });
  let answer = () => {};
  const asked = [];
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    asked.push(p + search);
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (p === '/api/feed' && search.includes('with=pictures')) {
      if (gallery === 'late') {
        await new Promise((go) => (answer = go));
        return json({ posts: LISTED, media: TOTALS });
      }
      return gallery === 'broken' ? json({ error: 'down' }, 503) : json(gallery);
    }
    if (p === '/api/feed') return json({ posts: gallery.posts?.length === 0 ? [] : FEED });
    if (p === '/api/boards') return json({ boards: BOARDS, totals: BOARDS[0], at: 1 });
    if (p === '/api/board-threads') return json({ boards: SLUGS.map((slug) => ({ slug, threads: [], next: null })) });
    if (p.startsWith('/api/chat-images/')) {
      if (p.includes('held')) return json({ error: 'sensitive' }, 409);
      return route.fulfill({ contentType: 'image/svg+xml', body: drawing(p) }).catch(() => {});
    }
    if (p === '/api/news') return json({ posts: NEWS });
    if (p === '/api/groups/trending') return json({ updated_at: 1, groups: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/me') return json({ error: 'not logged in' }, 401);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector(width < 768 ? 'main' : gallery.posts?.length === 0 ? '#home-feed li' : '#home-feed a');
  const live = (id, more) => sockets.at(-1).send(JSON.stringify({ type: 'board_feed', ...postOf(id, more) }));
  const gone = (id) => sockets.at(-1).send(JSON.stringify({ type: 'board_post_removed', board: postOf(id).board, slug: postOf(id).slug, postId: id }));
  return { context, page, asked, live, gone, answer: () => answer() };
}
const look = (page) =>
  page.evaluate(() => {
    const box = (el) => el && (({ left, top, right, bottom }) => ({ left, top, right, bottom }))(el.getBoundingClientRect());
    const gallery = document.querySelector('#home-gallery');
    const words = document.querySelector('#home-gallery-totals');
    const line = words && words.getBoundingClientRect();
    const parts = line ? [...words.children].filter((part) => part.textContent && part.getBoundingClientRect().top < line.bottom - 1) : [];
    return {
      tiles: gallery ? [...gallery.querySelectorAll('a')].map((a) => ({ ...box(a), post: Number(a.hash.slice(2)), play: !!a.querySelector('[data-play-mark]') })) : [],
      bones: gallery ? gallery.querySelectorAll('[aria-busy] > *').length : 0,
      words: parts.map((part) => part.textContent).join(''),
      wordsBox: parts.length > 0 ? { left: parts[0].getBoundingClientRect().left, right: parts.at(-1).getBoundingClientRect().right } : null,
      title: box(document.querySelector('#new-title')),
      feed: box(document.querySelector('#home-feed')),
      news: box(document.querySelector('#home-news')),
      newsTitle: box(document.querySelector('#home-news-title')),
      wide: document.documentElement.scrollWidth <= document.documentElement.clientWidth
    };
  });
const tiles = (page, count) => page.waitForFunction((count) => document.querySelectorAll('#home-gallery a').length === count, count);
const drawn = (page) => page.waitForFunction(() => [...document.querySelectorAll('#home-gallery img, #home-feed img')].every((img) => img.complete && img.naturalWidth > 0));
const shot = async (page, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const places = ({ title, feed, news, newsTitle }) => JSON.stringify([title, feed, news, newsTitle]);
async function states(browser, engine) {
  const seen = {};
  for (const [name, gallery] of Object.entries({ loading: 'late', failed: 'broken', empty: { posts: [], media: { images: 0, videos: 0, bytes: 0, upTo: 40 } }, loaded: undefined })) {
    const { context, page, answer } = await open(browser, { gallery });
    if (name === 'loading') await page.waitForSelector('#home-gallery [aria-busy]');
    else if (name === 'loaded') await tiles(page, 6);
    else await page.waitForFunction(() => !document.querySelector('#home-gallery [aria-busy]') && !document.querySelector('#home-gallery-totals')?.textContent);
    seen[name] = await look(page);
    await shot(page, `${engine}-${name}`);
    if (name === 'loading') {
      answer();
      await tiles(page, 6);
      seen.landed = await look(page);
    }
    await context.close();
  }
  const { loading, failed: broken, empty, loaded, landed } = seen;
  check(`${engine}: nothing moves with the gallery loading, failed, empty or there`, [loading, broken, empty, landed].every((one) => places(one) === places(loaded)), Object.entries(seen).map(([name, one]) => `${name} ${one.feed.top}`).join(', '));
  check(`${engine}: quiet places while it loads`, loading.bones === 6 && loading.tiles.length === 0, `${loading.bones}`);
  check(`${engine}: nothing there when it failed or is empty`, [broken, empty].every((one) => one.tiles.length === 0 && one.bones === 0 && one.words === ''), `${broken.words}|${empty.words}`);
  check(`${engine}: the totals`, loaded.words === '412 images · 23 videos · 1.2 GB', loaded.words);
  check(`${engine}: the six newest, a video with its mark`, loaded.tiles.map(({ post, play }) => `${post}${play ? 'v' : ''}`).join() === '40,38,37v,33,33,30', loaded.tiles.map(({ post }) => post).join());
  check(`${engine}: the last picture ends at the edge of the list`, Math.abs(loaded.tiles.at(-1).right - loaded.feed.right) < 0.02, `${loaded.tiles.at(-1).right} and ${loaded.feed.right}`);
}
async function widths(browser, engine) {
  const { context, page } = await open(browser);
  await tiles(page, 6);
  const rows = [];
  for (const width of [NARROW[engine], 800, 860, 920, 980, 1040, 1100, 1160, 1280, 1600, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    rows.push({ width, ...(await look(page)) });
    if (width <= 1040) await shot(page, `${engine}-narrow-${width}`);
  }
  const cut = rows.filter(({ tiles, words, wordsBox, title, feed, wide }) => !wide || !words || wordsBox.left < title.right || wordsBox.right > feed.right + 0.02 || (tiles.length > 0 && (tiles[0].left < wordsBox.right || Math.abs(tiles.at(-1).right - feed.right) > 0.02)));
  const counts = rows.map(({ tiles }) => tiles.length);
  check(`${engine}: a narrow line has fewer pictures and never cuts a word`, cut.length === 0 && counts.every((n, i) => i === 0 || n >= counts[i - 1]), rows.map(({ width, tiles, words }) => `${width}: ${tiles.length} ${words}`).join(', '));
  await context.close();
}
async function living(browser, engine) {
  const { context, page, asked, live, gone } = await open(browser, { gallery: { posts: [postOf(41, { images: [image('held')] }), ...LISTED], media: { ...TOTALS, upTo: 41 } } });
  await page.waitForFunction(() => document.querySelector('#home-gallery a')?.hash === '#p40');
  check(`${engine}: a picture held back leaves its place to the next`, (await look(page)).tiles.length === 6);
  const first = (id) => page.waitForFunction((id) => document.querySelector('#home-gallery a')?.hash === `#p${id}`, id);
  live(42, { images: [image('new')] });
  await first(42);
  const after = await look(page);
  check(`${engine}: a new picture comes in by itself and is counted`, after.tiles.length === 6 && after.words.startsWith('413 images'), after.words);
  gone(42);
  await first(40);
  check(`${engine}: a removed post takes its picture along`, (await look(page)).words.startsWith('412 images'));
  await page.locator('#home-gallery a').nth(2).hover();
  await page.waitForSelector('[data-preview]');
  live(43, { images: [image('later')] });
  await page.waitForTimeout(300);
  check(`${engine}: nothing slides under the mouse`, (await look(page)).tiles[0].post === 40);
  const card = await page.evaluate(() => {
    const el = document.querySelector('[data-preview]');
    return { words: el.textContent, pictures: el.querySelectorAll('[data-picture]').length, bottom: el.getBoundingClientRect().bottom, line: document.querySelector('#home-gallery a').getBoundingClientRect().top };
  });
  check(`${engine}: the preview of the post stands over the pictures`, card.words.includes(postOf(37).subject) && card.pictures > 0 && card.bottom <= card.line, JSON.stringify(card));
  await page.mouse.move(700, 300);
  await first(43);
  const big = asked.filter((url) => /chat-images\/(a|b|c|d|e|f|g|new|later)$/.test(url));
  check(`${engine}: only small copies, and one ask for the list`, big.length === 0 && asked.filter((url) => url.includes('with=pictures')).length === 1, big.join());
  await page.locator('#home-gallery a').first().click();
  await page.waitForURL(/\/board\/random\/t3#p43$/);
  check(`${engine}: a press opens the post`, true);
  await context.close();
}
async function words(browser, engine) {
  const { context, page } = await open(browser, { before: { 'boards:filters': JSON.stringify({ words: ['laptop'] }) } });
  await page.waitForSelector('#home-gallery a');
  const { tiles: shown } = await look(page);
  check(`${engine}: a hidden word hides the picture`, shown.length > 0 && shown.every(({ post }) => postOf(post).subject !== 'old laptop thread'), shown.map(({ post }) => post).join());
  await context.close();
}
async function phone(browser, engine) {
  const { context, page, asked } = await open(browser, { width: 390, height: 844, hasTouch: true });
  await page.waitForTimeout(1500);
  check(`${engine}: a phone asks for none of it`, !asked.some((url) => url.includes('with=pictures')) && (await page.locator('#home-gallery').count()) === 0);
  await context.close();
}
(async () => {
  await Promise.all(
    [chromium, webkit].filter((type) => !process.env.ENGINE || process.env.ENGINE === type.name()).map(async (type) => {
      const browser = await type.launch();
      for (const part of [states, widths, living, words, phone]) {
        try {
          await part(browser, type.name());
        } catch (e) {
          check(`${type.name()}: ${part.name} ran to the end`, false, e.message);
        }
      }
      await browser.close();
    })
  );
  process.exit(failed ? 1 : 0);
})();
