const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const TUBE = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const SHORT = 'https://www.youtube.com/shorts/aaaaaaaaaaa';
const VIMEO = 'https://vimeo.com/22439234';
const CLIP = 'https://videos.example.com/clip.mp4';
const PAGE = 'https://news.example.com/story';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const BOARD = { slug: 'tech', title: 'tech', hue: 210, slots: 100, threads: 1, posts: 9, images: 2, archived: 0, category: 'main', postMax: 2000 };
const image = (n) => ({ id: `pic${n}`, src: `/api/chat-images/pic${n}`, aspect: n % 2 ? 1.5 : 0.75 });
const post = (id, text, pictures = [], over = {}) => ({ id, text, at: NOW - 9e6 + id * 60000, op: id === 1, images: pictures.map(image), audio: null, file: null, reply: null, ...over });
const drawing = (n) => `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="100%" height="100%" fill="hsl(${(n * 47) % 360} 45% 35%)"/><circle cx="600" cy="200" r="90" fill="hsl(${(n * 47 + 40) % 360} 70% 65%)"/></svg>`;
const THREAD = [
  post(1, `the first post, with words above its video ${TUBE}`, [1, 2]),
  post(2, `one picture and [a short](${SHORT})`, [3]),
  post(3, `two of three: ${VIMEO} ${CLIP} ${TUBE}`),
  post(4, `no video here ${PAGE}`),
  post(5, `the same twice ${TUBE} ${TUBE}`),
  ...Array.from({ length: 10 }, (_, i) => post(i + 6, `comment ${i + 6} with a few words`))
];

function answer(url) {
  const p = url.pathname;
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/boards') return { boards: [BOARD], totals: BOARD, at: NOW };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/boards/tech/threads/one') return { board: BOARD, thread: { subject: 'videos and links', archived: false, closed: false, replies: THREAD.length - 1, views: 9, posts: THREAD, hasMoreAfter: false } };
  if (p === '/api/boards/tech/threads') return { board: BOARD, threads: [], next: null };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { width, settings = {} }) {
  const phone = width < 768;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((kept) => {
    if (window !== top) return;
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(`settings.${key}`, JSON.stringify(value));
  }, settings);
  await context.routeWebSocket(/.*/, () => {});
  const { host } = new URL(BASE);
  const asked = [];
  await context.route((url) => url.host !== host, (route) => {
    const url = new URL(route.request().url());
    if (!/^https?:$/.test(url.protocol)) return route.fallback();
    asked.push(url.host);
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><body style="background:#123;color:#fff">player ${url.host}` });
  });
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const url = new URL(route.request().url());
    const picture = url.pathname.match(/^\/api\/chat-images\/pic(\d+)$/)?.[1];
    if (picture) return route.fulfill({ contentType: 'image/svg+xml', body: drawing(Number(picture)) }).catch(() => undefined);
    const body = answer(url);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/board/tech/one`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#p1').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(200);
  return { page, asked };
}

const look = (page, id) =>
  page.evaluate((id) => {
    const row = document.getElementById(id);
    const edges = (el) => {
      const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
      return { left, top, right, bottom, width, height };
    };
    const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let text = null;
    for (let node = words.nextNode(); node; node = words.nextNode()) {
      if (!node.parentElement.closest('p')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      text = { top: Math.min(text?.top ?? Infinity, box.top), bottom: Math.max(text?.bottom ?? 0, box.bottom) };
    }
    return {
      row: edges(row),
      text,
      pictures: [...row.querySelectorAll('[id$="-media"], [data-media-box]')].filter((el) => !el.closest('[data-embeds]')).map(edges),
      players: [...row.querySelectorAll('[data-embed]')].map((el) => ({ kind: el.dataset.embed, ...edges(el) }))
    };
  }, id);

const TESTS = {};
for (const width of [1440, 390]) {
  TESTS[`${width} wide: pictures, then the text, then the players, all inside the post`] = async (start) => {
    const { page, asked } = await start({ width });
    for (const [id, kinds] of Object.entries({ p1: ['youtube'], p2: ['youtube'], p3: ['vimeo', 'file'], p4: [], p5: ['youtube'], p6: [] })) {
      const { row, text, pictures, players } = await look(page, id);
      expect(players.map((one) => one.kind).join() === kinds.join(), `${id} has the players ${players.map((one) => one.kind)}`);
      let foot = text.bottom;
      for (const one of pictures) {
        foot = Math.max(foot, one.bottom);
        expect(one.top < text.bottom, `${id}: a picture stands under the text`);
      }
      for (const one of players) {
        expect(one.top >= foot - 0.5, `${id}: the ${one.kind} player starts at ${one.top}, above ${foot}`);
        expect(one.left >= row.left && one.right <= row.right + 0.5 && one.bottom <= row.bottom + 0.5, `${id}: the ${one.kind} player leaves the post: ${JSON.stringify({ one, row })}`);
        expect(one.width <= 448.5 && one.width >= Math.min(192, row.width), `${id}: the ${one.kind} player is ${one.width} wide`);
        foot = one.bottom;
      }
    }
    expect(asked.length === 0, `asked before a press: ${asked}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/players-${width}.png` });
  };
  TESTS[`${width} wide: a player opens only after a press, in the room its tile had`] = async (start) => {
    const { page, asked } = await start({ width });
    const tile = page.locator('#p1 [data-embed]');
    await tile.scrollIntoViewIfNeeded();
    const was = await tile.boundingBox();
    expect((await page.locator('iframe').count()) === 0 && asked.length === 0, `asked before a press: ${asked}`);
    await tile.locator('[data-embed-play]').click();
    await tile.locator('iframe').waitFor();
    for (let tries = 0; !asked.length && tries < 100; tries += 1) await wait(50);
    expect(asked.length > 0 && asked.every((one) => one === 'www.youtube-nocookie.com'), `asked ${asked}`);
    const now = await tile.boundingBox();
    expect(['x', 'y', 'width', 'height'].every((side) => Math.abs(now[side] - was[side]) < 0.5), `the tile went from ${JSON.stringify(was)} to ${JSON.stringify(now)}`);
    expect((await page.locator('iframe').count()) === 1, 'more than one player opened');
  };
  TESTS[`${width} wide: show embeds turned off leaves the words only`] = async (start) => {
    const { page } = await start({ width, settings: { showEmbeds: false } });
    expect((await page.locator('[data-embeds]').count()) === 0, 'a player shows');
    expect((await page.locator('#p1').textContent()).includes('with words above its video'), 'the words are gone');
  };
}

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(TESTS).filter(([name]) => ONLY.test(`${engine}: ${name}`));
    const lane = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [name, run] = job;
        const pages = [];
        try {
          await run(async (options) => {
            const opened = await open(browser, options);
            pages.push(opened.page);
            return opened;
          });
          console.log(`PASS  ${engine}: ${name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${engine}: ${name}  ${e.message.split('\n')[0]}`);
        }
        await Promise.all(pages.map((page) => page.context().close()));
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
