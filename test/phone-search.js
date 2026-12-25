const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const LONG = 'a-board-with-a-very-long-name-that-never-fits';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const boards = ['tech', LONG].map((slug, i) => ({ slug, title: slug, hue: 120 + i * 90, slots: 100, threads: 30, posts: 50, images: 0, archived: 3, category: 'main' }));
const card = (board, i) => ({
  slug: i ? `t${i}` : 'one', board, subject: i % 3 ? `thread ${i}` : `apple ${i}`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 0, views: 9, sticky: false, sunk: false,
  excerpt: 'a few words', opText: 'a few words', thumb: null, last: []
});
const post = (i) => ({ id: i + 1, text: `post ${i} with a few words`, at: NOW - 9e6 + i * 60000, op: i === 0, images: [], audio: null, file: null, reply: null });
const news = [{ id: 'hello', slug: 'hello', title: 'hello', body: 'words', publishedAt: NOW - 9e6 }];

function answer(p, me, search) {
  if (p === '/api/me') return me ? { id: '00000000-0000-0000-0000-000000000001', name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : null;
  if (p === '/api/boards') return { boards, totals: { threads: 60, posts: 50, images: 0, archived: 6 }, at: NOW };
  const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
  const board = boards.find((one) => one.slug === slug);
  if (board && rest === 'threads') return { board, threads: many(60, (i) => card(slug, i)), next: null };
  if (board && rest === 'archive') return { board, threads: many(20, (i) => ({ ...card(slug, i + (search ? 120 : 100)), subject: search && i === 19 ? 'pear' : 'old thread' })), next: search ? null : 'more' };
  if (board && rest === 'threads/one') return { board, thread: { subject: 'apple 0', archived: false, closed: false, replies: 4, views: 9, posts: many(40, post), hasMoreAfter: false } };
  if (p === '/api/news') return { posts: news };
  if (p === '/api/news/hello') return { post: news[0] };
  if (p === '/api/feed') return { posts: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p.startsWith('/api/users/')) return { name: me, bio: '', verified: true, avatar: me === 'mia' ? 7 : null, presence: 'online', followers: 0, joined_at: '2026-01-01T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, me, width = 390) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...phone, viewport: { width, height: 760 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    const body = answer(p, me, search);
    const status = p === '/api/me' && !me ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return page;
}

const OPENER = '#board-search-open';
const FIELD = '#phone-board-search';
const visit = async (page, path = '/board/tech') => {
  await page.goto(`${BASE}/`);
  await page.locator('#home-tab-1').waitFor();
  await page.goto(BASE + path);
  await page.locator('#phone-board-list a').first().waitFor();
  await page.locator('#user-drawer-open').waitFor();
  await page.evaluate(() => document.fonts.ready);
};
const seen = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const at = document.querySelector(selector)?.getBoundingClientRect();
      return at ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom, middle: (at.top + at.bottom) / 2 } : null;
    };
    const reach = (selector) => {
      const el = document.querySelector(selector);
      const at = el?.getBoundingClientRect();
      const [x, y] = at ? [(at.left + at.right) / 2, (at.top + at.bottom) / 2] : [];
      return !!at && [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => el.contains(document.elementFromPoint(x + dx, y + dy)));
    };
    const list = document.querySelector('#phone-board');
    return {
      face: box('#user-drawer-open canvas') ?? box('#user-drawer-open'),
      you: box('#phone-you'),
      search: box('#board-search-open'),
      plus: box('#board-new-thread'),
      reach: ['#board-search-open', '#board-new-thread', '#board-search-close'].filter(reach).join(' '),
      name: box('#phone-back h1'),
      close: box('#board-search-close'),
      field: box('#phone-board-search'),
      font: document.querySelector('#phone-board-search') && parseFloat(getComputedStyle(document.querySelector('#phone-board-search')).fontSize),
      words: document.querySelector('#phone-board-search')?.value,
      on: document.activeElement?.id,
      header: box('header'),
      list: list && [list.getBoundingClientRect().top, list.scrollTop].join(' '),
      top: list?.scrollTop,
      rows: [...document.querySelectorAll('#phone-board-list li')].map((row) => row.querySelector('a span span').textContent),
      empty: document.querySelector('#phone-board-empty')?.textContent,
      wide: document.documentElement.scrollWidth - innerWidth,
      path: location.pathname
    };
  });
const until = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 8000; Date.now() < end; await wait(60)) {
    now = await seen(page);
    if (good(now)) return now;
  }
  throw new Error(`${what}: ${JSON.stringify({ ...now, rows: now.rows.slice(0, 3) })}`);
};
const scrollTo = async (page, top) => {
  await page.evaluate((to) => (document.querySelector('#phone-board').scrollTop = to), top);
  await wait(200);
};
const start = async (page, words) => {
  await page.locator(OPENER).tap();
  await until(page, (now) => now.on === 'phone-board-search', 'the field has no focus');
  if (words) await page.keyboard.type(words);
};
const apples = (now) => now.words === 'APPLE' && now.rows.length === 20 && now.rows.every((row) => row.startsWith('apple'));
const plain = (now, top) => !now.field && now.rows.length === 60 && now.top === top && now.path === '/board/tech';

const WAYS = {
  'the arrow': (page) => page.locator('#board-search-close').tap(),
  escape: async (page) => {
    await page.locator(FIELD).focus();
    await page.keyboard.press('Escape');
  },
  'phone back': (page) => page.evaluate(() => history.back())
};

const TESTS = {
  ...Object.fromEntries(
    [320, 390, 430].flatMap((width) =>
      ['ann', null].map((me) => [
        `${width} wide, signed ${me ? 'in' : 'out'}: the button, then the field in the same row`,
        async (open) => {
          const page = await open(me, width);
          for (const path of ['/board/tech', `/board/${LONG}`]) {
            await visit(page, path);
            await scrollTo(page, 420);
            const before = await seen(page);
            const line = [before.search, before.plus, before.name].map((box) => box.middle);
            expect(line.every((at) => Math.abs(at - before.face.middle) < 0.3), `not on one line: ${line}, picture ${before.face.middle}`);
            expect(before.search.right - before.search.left === 36 && before.search.left - before.plus.right === 8 && before.you.left - before.search.right === 4, `the button is at ${JSON.stringify(before.search)}`);
            expect(before.reach === '#board-search-open #board-new-thread', `44px to press: ${before.reach}`);
            expect(before.name.right <= before.plus.left && before.wide <= 0, 'the name runs into the button');
            await start(page);
            const now = await seen(page);
            expect(JSON.stringify([now.you, now.face, now.header, now.list]) === JSON.stringify([before.you, before.face, before.header, before.list]), `the page moved: ${JSON.stringify([now.header, now.list])}`);
            expect(now.close.left === 0 && now.reach === '#board-search-close', `the arrow: ${JSON.stringify(now.close)} ${now.reach}`);
            expect(now.field.left === 44 && now.field.right === now.you.left - 4 && Math.abs(now.field.middle - now.face.middle) < 0.3, `the field is at ${JSON.stringify(now.field)}`);
            expect(now.font >= 16 && !now.search && !now.plus && !now.name && now.wide <= 0, `${now.font}px, ${JSON.stringify([now.search, now.plus, now.name])}`);
          }
        }
      ])
    )
  ),
  ...Object.fromEntries(
    Object.entries(WAYS).map(([name, close]) => [
      `${name} closes the search and gives the list its place back`,
      async (open) => {
        const page = await open('ann');
        await visit(page);
        await scrollTo(page, 840);
        const steps = await page.evaluate(() => history.length);
        for (const words of ['APPLE', 'zzz', '']) {
          await start(page, words);
          if (words === 'APPLE') await until(page, (now) => apples(now) && now.top === 0, 'the results');
          if (words === 'zzz') await until(page, (now) => now.empty === 'no threads match' && !now.rows.length, 'no match');
          await close(page);
          await until(page, (now) => plain(now, 840) && now.on === 'board-search-open', `closed after "${words}"`);
          await page.waitForFunction(() => !history.state?.mobileSheet);
          await wait(100);
        }
        expect((await page.evaluate(() => history.length)) === steps + 1, 'steps are left in the history');
        await page.evaluate(() => history.back());
        await page.locator('#home-tab-1').waitFor();
      }
    ])
  ),
  'the x takes the words out and keeps the field': async (open) => {
    const page = await open('ann');
    await visit(page);
    await scrollTo(page, 420);
    await start(page, 'APPLE');
    await until(page, apples, 'the results');
    await page.locator(`${FIELD}-clear`).tap();
    await until(page, (now) => now.words === '' && now.rows.length === 60 && now.top === 420 && now.on === 'phone-board-search', 'after the x');
  },
  ...Object.fromEntries(
    ['the arrow', 'phone back'].map((name) => [
      `a thread from the results, back with ${name}: the results again, then back closes the search`,
      async (open) => {
        const page = await open('ann');
        await visit(page);
        await scrollTo(page, 840);
        await start(page, 'APPLE');
        await until(page, apples, 'the results');
        for (let time = 0; time < 2; time += 1) {
          await scrollTo(page, 200);
          await page.locator('#phone-board-list a[href$="/one"]').evaluate((link) => link.click());
          await page.locator('[data-post]').first().waitFor();
          await wait(200);
          if (name === 'the arrow') await page.locator('#phone-back').tap();
          else await page.evaluate(() => history.back());
          await until(page, (now) => apples(now) && now.top === 200, 'the results again');
          await wait(500);
          await until(page, (now) => apples(now) && now.on !== 'phone-board-search', 'the results a moment later');
          await page.waitForFunction(() => history.state?.mobileSheet);
        }
        await page.evaluate(() => history.back());
        await until(page, (now) => plain(now, 840), 'the whole list');
        await wait(200);
        await page.evaluate(() => history.back());
        await page.locator('#home-tab-1').waitFor();
      }
    ])
  ),
  'a reload on the thread: back shows the whole list and the next back leaves': async (open) => {
    const page = await open('ann');
    await visit(page);
    await start(page, 'APPLE');
    await until(page, apples, 'the results');
    await page.locator('#phone-board-list a[href$="/one"]').tap();
    await page.locator('[data-post]').first().waitFor();
    await page.reload();
    await page.locator('[data-post]').first().waitFor();
    await page.evaluate(() => history.back());
    await until(page, (now) => plain(now, 0), 'the whole list');
    await wait(400);
    await page.evaluate(() => history.back());
    await page.locator('#home-tab-1').waitFor();
  },
  'the account sheet over the search closes first': async (open) => {
    const page = await open('ann');
    await visit(page);
    await start(page, 'APPLE');
    await until(page, apples, 'the results');
    await page.locator('#user-drawer-open').tap();
    await page.locator('[data-drawer-open]').waitFor();
    await wait(300);
    await page.evaluate(() => history.back());
    await page.locator('[data-drawer-open]').waitFor({ state: 'detached' });
    await wait(300);
    await until(page, apples, 'the results under the sheet');
    await page.evaluate(() => history.back());
    await until(page, (now) => plain(now, 0), 'the whole list');
  },
  'the button grows into the bar from where it stands, and back': async (open) => {
    const page = await open('ann');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await visit(page);
    const before = await seen(page);
    const watch = (selector) =>
      page.evaluate(async (press) => {
        document.querySelector(press).click();
        const out = [];
        for (const start = performance.now(); performance.now() - start < 400; ) {
          await new Promise(requestAnimationFrame);
          const ring = document.querySelector('[data-search-ring]');
          if (!ring) continue;
          const cut = getComputedStyle(ring).clipPath.match(/inset\(([^)]*?) round/)[1].split(' ').map(parseFloat);
          const box = ring.getBoundingClientRect();
          out.push({ left: box.left + (cut[3] ?? cut[1] ?? cut[0]), right: box.right - (cut[1] ?? cut[0]), on: document.activeElement?.id });
        }
        return out;
      }, selector);
    const inside = ({ left, right }) => left <= before.search.left + 1 && right >= before.search.right - 1;
    let most = 0;
    for (let time = 0; time < 6 && most < 3; time += 1) {
      const grows = await watch(OPENER);
      expect(grows.every((at, i) => inside(at) && at.on === 'phone-board-search' && (!i || at.left <= grows[i - 1].left)), `it grows ${JSON.stringify(grows)}`);
      const now = await until(page, (at) => at.field && !at.name && !at.plus && !at.search, 'open and still');
      expect(now.field.left === 44 && now.field.right === now.you.left - 4, `the field is at ${JSON.stringify(now.field)}`);
      const shrinks = await watch('#board-search-close');
      expect(shrinks.every((at, i) => inside(at) && (!i || at.left >= shrinks[i - 1].left)), `it shrinks ${JSON.stringify(shrinks)}`);
      const after = await until(page, (at) => !at.field && at.on === 'board-search-open', 'closed and still');
      expect(JSON.stringify([after.search, after.plus, after.name, after.list]) === JSON.stringify([before.search, before.plus, before.name, before.list]), 'the header is not as it was');
      await page.waitForFunction(() => !history.state?.mobileSheet);
      most = Math.max(most, Math.min(grows.length, shrinks.length + 1));
    }
    expect(most >= 3, 'no frame between the button and the bar');
  },
  'the archive finds a thread on a page that is not loaded yet': async (open) => {
    const page = await open('ann');
    await visit(page, '/board/tech/archive');
    expect(!(await seen(page)).rows.includes('pear'), 'the second page is there already');
    await start(page, 'pear');
    await until(page, (now) => now.rows.join() === 'pear', 'the archived thread');
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(TESTS).filter(([name]) => ONLY.test(name));
    await Promise.all(
      many(LANES, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, run] = job;
          const pages = [];
          try {
            await run(async (me, width) => {
              const page = await open(browser, me, width);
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
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
