const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const LONG = 'a-board-with-a-very-long-name-that-never-fits';
const WIDE_GAP = 4;
const TIGHT_GAP = 1.8;
const FACE = 14;
const NEAR = 0.3;
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const near = (a, b) => Math.abs(a - b) <= NEAR;
const boards = ['tech', 'random', 'b', LONG].map((slug, i) => ({ slug, title: slug, hue: 120 + i * 90, slots: 100, threads: 30, posts: 50, images: 0, archived: 3, category: 'main' }));
const STORIES = [
  ['tech', 18, null, 6 * DAY],
  [LONG, 4812, null, 23 * HOUR],
  ['random', 4812, 'a_very_long_writer_name_here', 23 * HOUR],
  ['tech', 4812, null, 23 * HOUR],
  ['random', 18, null, 23 * HOUR],
  ['random', 4812, null, 23 * HOUR],
  ['tech', 3, null, 6 * DAY],
  ['b', 7, 'mia', 3 * MIN],
  ['random', 28, null, 0],
  ['tech', 18, null, 23 * HOUR],
  ['b', 4812, null, 6 * DAY],
  [LONG, 5, 'mia', 6 * DAY],
  [LONG, 4812, null, 23 * HOUR]
];
const cards = STORIES.map(([board, opNum, opName, age], i) => ({
  slug: `t${i}`, board, subject: `story ${i}`, opNum, opName, createdAt: NOW - age, bumpedAt: NOW - age, lastPostAt: NOW - age, replies: 40 - i, images: 0, views: 9, sticky: false, sunk: false,
  excerpt: 'a few words', opText: 'a few words', thumb: null, last: []
}));

function answer(p) {
  if (p === '/api/boards') return { boards, totals: { threads: 60, posts: 50, images: 0, archived: 6 }, at: NOW };
  const [, slug] = p.match(/^\/api\/boards\/([^/]+)\/threads$/) || [];
  const board = boards.find((one) => one.slug === slug);
  if (board) return { board, threads: cards.filter((card) => card.board === slug), next: null };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, width) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...phone, viewport: { width, height: 1300 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    const body = answer(p);
    const status = p === '/api/me' ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(`${BASE}/`);
  await page.locator('#front-page [data-story="ad"]').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

const read = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#front-page [data-story]')].map((story) => {
      const line = story.querySelector('[data-kick]');
      const at = line.getBoundingClientRect();
      const drawn = (el) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.top < at.top + at.height / 2 && box.right <= at.right + 0.1;
      };
      const spans = [...line.querySelectorAll('span')].filter((el) => !el.children.length);
      const board = spans.find((el) => el.textContent.startsWith('/'));
      const number = spans.find((el) => el.textContent.startsWith('no.'));
      const words = document.createRange();
      words.selectNodeContents(number);
      const face = line.querySelector('canvas');
      const age = line.querySelector('time');
      const from = board.getBoundingClientRect();
      const no = number.getBoundingClientRect();
      const text = words.getBoundingClientRect();
      return {
        place: story.dataset.story,
        name: `${board.textContent} ${number.textContent} ${age.textContent}`,
        room: at.width,
        height: at.height,
        board: from.width,
        boardCut: board.scrollWidth > board.clientWidth + 1,
        number: text.width,
        shown: drawn(number),
        whole: text.right <= Math.min(no.right, number.parentElement.getBoundingClientRect().right) + 0.1,
        gap: text.left - from.right,
        after: age.getBoundingClientRect().left - text.right,
        anon: !!face,
        face: !!face && drawn(face),
        age: age.getBoundingClientRect().width,
        ageWhole: drawn(age) && age.scrollWidth <= age.clientWidth + 1
      };
    })
  );

const TESTS = {
  'at 390 a number keeps the wide gap, takes the tight one, or is left out': async (page) => {
    const page390 = await page(390);
    const ads = (await read(page390)).filter((one) => one.place === 'ad');
    const by = (name) => ads.find((one) => one.name === name);
    for (const name of ['/tech/ no.4812 23h', '/random/ no.18 23h']) {
      const one = by(name);
      expect(one.shown && one.whole, `${name} is not whole`);
      expect(near(one.gap, TIGHT_GAP), `${name} has a gap of ${one.gap}`);
      expect(!one.face, `${name} has a face before its number has the wide gap`);
    }
    expect(!by('/random/ no.4812 23h').shown, '/random/ no.4812 23h shows a number it has no room for');
    expect(near(by('/tech/ no.3 6d').gap, WIDE_GAP) && by('/tech/ no.3 6d').face, '/tech/ no.3 6d lost its wide gap or its face');
    if (SHOTS) for (const width of [390, 360]) await (width === 390 ? page390 : await page(width)).locator('#front-page').screenshot({ path: `${SHOTS}/header-${width}.png` });
  },
  'at every width a number is whole or left out, and only when it must be': async (page) => {
    for (const width of [320, 360, 390, 430]) {
      for (const one of await read(await page(width))) {
        const at = `${width} ${one.place} ${one.name}`;
        const tight = one.place === 'ad' ? TIGHT_GAP : WIDE_GAP;
        const left = one.room - one.board - one.number - WIDE_GAP - one.age;
        expect(one.height === 14 && one.ageWhole, `${at}: the age is cut or the line wraps`);
        if (one.place === 'lead') {
          expect(!one.shown || (one.whole && near(one.gap, WIDE_GAP)), `${at}: the number is cut or moved`);
          continue;
        }
        if (one.shown) {
          expect(one.whole, `${at}: the number is cut`);
          expect(near(one.gap, Math.max(tight, Math.min(WIDE_GAP, left))), `${at}: a gap of ${one.gap} with ${left} left`);
          expect(one.after >= WIDE_GAP - NEAR, `${at}: the number touches the age`);
        } else expect(left < tight + NEAR, `${at}: the number is left out with ${left} left`);
        if (one.anon && !near(left, WIDE_GAP * 2 + FACE)) expect(one.face === (one.shown && left > WIDE_GAP * 2 + FACE), `${at}: the face is ${one.face ? 'there' : 'gone'} with ${left} left`);
      }
    }
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    for (const [name, run] of Object.entries(TESTS).filter(([one]) => ONLY.test(one))) {
      const pages = [];
      try {
        await run(async (width) => {
          const page = await open(browser, width);
          pages.push(page);
          return page;
        });
        console.log(`PASS  ${engine}: ${name}`);
      } catch (e) {
        failed += 1;
        console.log(`FAIL  ${engine}: ${name}  ${e.message}`);
      }
      await Promise.all(pages.map((page) => page.context().close()));
    }
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
