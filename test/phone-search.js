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
const boards = ['tech', LONG, 'random'].map((slug, i) => ({ slug, title: slug, hue: 120 + i * 90, slots: 100, threads: 30, posts: 50, images: 0, archived: 3, category: 'main' }));
const card = (board, i) => ({
  slug: i ? `t${i}` : 'one', board, subject: i % 3 ? `thread ${i}` : `apple ${i}`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 0, views: 9, sticky: false, sunk: false,
  excerpt: 'a few words', opText: 'a few words', thumb: null, last: []
});
const post = (i) => ({ id: i + 1, text: `post ${i} with a few words`, at: NOW - 9e6 + i * 60000, op: i === 0, images: [], audio: null, file: null, reply: null });
const kind = (items, more = false) => ({ items, more });
const hit = (board, i, more) => ({ board, hue: 120, slug: i ? `t${i}` : 'one', subject: `Apple ${i}`, archived: i % 4 === 3, at: NOW - i * 60000, line: null, excerpt: null, text: 'the first words', thumb: null, video: false, no: 1000 - i, ...more });
const nothing = { boards: kind([]), threads: kind([]), replies: kind([]), groups: kind([]), people: kind([]) };
const everywhere = { ...nothing, boards: kind([{ slug: 'apples', title: 'all about apples', hue: 10 }]), threads: kind(many(5, (i) => hit(i % 2 ? 'random' : 'tech', i)), true), replies: kind([hit('tech', 7, { id: 9, line: 'an apple reply' })]), people: kind([{ name: 'apple1', verified: true, oauth_verified: false, avatar: null, following: false }]) };
const APPLES = 45;
const found = (q, board, before) => {
  if (board === null) return q.toLowerCase() === 'apple' ? everywhere : nothing;
  const from = before === null ? 0 : 1001 - before;
  if (q.toLowerCase() === 'apple') return { ...nothing, threads: kind(many(Math.min(20, APPLES - from), (i) => hit(board, from + i)), from + 20 < APPLES) };
  return q === 'pear' ? { ...nothing, threads: kind([hit(board, 3, { subject: 'pear' })]) } : nothing;
};
const news = [{ id: 'hello', slug: 'hello', title: 'hello', body: 'words', publishedAt: NOW - 9e6 }];

function answer(p, me, search) {
  const asks = new URLSearchParams(search);
  if (p === '/api/search/all') return found(asks.get('q'), asks.get('board'), asks.get('before'));
  if (p === '/api/me/threads') return { posted: [], opened: [] };
  if (p === '/api/me') return me ? { id: '00000000-0000-0000-0000-000000000001', name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : null;
  if (p === '/api/boards') return { boards, totals: { threads: 60, posts: 50, images: 0, archived: 6 }, at: NOW };
  const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
  const board = boards.find((one) => one.slug === slug);
  if (board && rest === 'threads') return { board, threads: many(60, (i) => card(slug, i)), next: null };
  if (board && rest === 'archive') return { board, threads: many(20, (i) => ({ ...card(slug, i + (search ? 120 : 100)), subject: search && i === 19 ? 'pear' : 'old thread' })), next: search ? null : 'more' };
  if (board && /^threads\/(one|t\d+)$/.test(rest)) return { board, thread: { subject: 'apple 0', archived: false, closed: false, replies: 4, views: 9, posts: many(40, post), hasMoreAfter: false } };
  if (p === '/api/news') return { posts: news };
  if (p === '/api/news/hello') return { post: news[0] };
  if (p === '/api/feed') return { posts: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p.startsWith('/api/users/')) return { name: me, bio: '', verified: true, avatar: me === 'mia' ? 7 : null, presence: 'online', followers: 0, joined_at: '2026-01-01T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, me, width = 390, { height = 760, hides = [], scheme = 'dark', on = () => undefined } = {}) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...phone, viewport: { width, height }, colorScheme: scheme, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((theme) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    if (theme !== 'dark') localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: theme }));
  }, scheme);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const asked = [];
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    if (p === '/api/search/all') asked.push(decodeURIComponent(search));
    const own = await on(p, search);
    if (own === 'offline') return route.abort('internetdisconnected').catch(() => undefined);
    const body = p === '/api/me/board-filters' ? { hiddenBoards: hides, words: ['rotten'], hiddenThreads: [] } : (own ?? answer(p, me, search));
    const status = p === '/api/me' && !me ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.asked = asked;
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
      words: document.querySelector('#phone-board-search')?.value.replace('\u200b', ''),
      chip: document.querySelector('#phone-board-search-chip')?.textContent,
      drop: box('#phone-board-search-chip-drop'),
      inside: box('#phone-board-search-chip > span'),
      caret: document.querySelector('#phone-board-search')?.selectionStart,
      shows: document.querySelector('[data-search-found], [data-search-yours]')?.getClientRects().length > 0,
      kinds: [...document.querySelectorAll('[data-found]')].map((part) => part.dataset.found).join(' '),
      hits: [...document.querySelectorAll('[data-found=threads] [data-card]')].map((row) => [...row.lastElementChild.children].map((part) => part.textContent).join('|')),
      yours: document.querySelectorAll('[data-search-yours] li a').length,
      named: [...document.querySelectorAll('[data-search-yours] [data-line]')].filter((line) => /^\/[\w-]+\//.test(line.textContent)).length,
      nothing: document.querySelector('#search-nothing')?.textContent,
      place: document.querySelector('[data-search-found], [data-search-yours]')?.scrollTop,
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
const scrollFound = async (page, top) => {
  await page.evaluate((to) => (document.querySelector('[data-search-found]').scrollTop = to), top);
  await wait(200);
};
const drops = (page) =>
  page.evaluate(() => {
    const x = document.querySelector('#phone-board-search-chip-drop');
    const at = x.getBoundingClientRect();
    return [-21, 0, 21].every((dy) => x.contains(document.elementFromPoint((at.left + at.right) / 2, (at.top + at.bottom) / 2 + dy)));
  });
const own = { posted: [hit('random', 5, { subject: 'my own thread', at: NOW })], opened: [] };
const posts = { on: (p) => (p === '/api/me/threads' ? own : undefined) };
const still = (search, gone = []) => new URLSearchParams(search).get('opened').split(',').filter((place) => place && !gone.includes(place)).map((place) => place.split('/')).map(([board, slug]) => hit(board, 0, { slug, subject: `subject of ${slug}`, at: null }));
const been = (gone) => ({ on: (p, search) => (p === '/api/me/threads' ? { posted: [], opened: still(search, gone) } : undefined) });
const readThread = async (page, place) => {
  await page.goto(`${BASE}/board/${place}`);
  await page.locator('[data-post]').first().waitFor();
  await page.waitForFunction((slug) => Object.keys(localStorage).some((key) => key.startsWith('threads:mine:') && localStorage.getItem(key).includes(`"slug":"${slug}"`)), place.split('/')[1]);
};
const recent = (page) => page.evaluate(() => [...document.querySelectorAll('[data-search-yours] li a')].map((row) => row.getAttribute('href').replace('/board/', '')).join(' '));
const start = async (page, words) => {
  await page.locator(OPENER).tap();
  await until(page, (now) => now.on === 'phone-board-search', 'the field has no focus');
  if (words) await page.keyboard.type(words);
};
const apples = (now) => now.words === 'APPLE' && now.chip === '/tech/' && now.hits.length >= 19 && now.hits.every((row) => row.startsWith('Apple'));
const site = (now) => now.chip === undefined && now.kinds === 'threads people boards';
const back = (page) => page.evaluate(() => history.back());
const plain = (now, top) => !now.field && !now.shows && now.rows.length === 60 && now.top === top && now.path === '/board/tech';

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
            expect(before.search.right - before.search.left === 36 && before.search.left - before.plus.right === 52 && before.you.left - before.search.right === 4, `the button is at ${JSON.stringify(before.search)}`);
            expect(before.reach === '#board-search-open #board-new-thread', `44px to press: ${before.reach}`);
            expect(before.name.right <= before.plus.left && before.wide <= 0, 'the name runs into the button');
            await start(page);
            const now = await seen(page);
            expect(JSON.stringify([now.you, now.face, now.header, now.list]) === JSON.stringify([before.you, before.face, before.header, before.list]), `the page moved: ${JSON.stringify([now.header, now.list])}`);
            expect(now.close.left === 0 && now.reach === '#board-search-close', `the arrow: ${JSON.stringify(now.close)} ${now.reach}`);
            expect(now.field.left === 44 && now.field.right === now.you.left - 4 && Math.abs(now.field.middle - now.face.middle) < 0.3, `the field is at ${JSON.stringify(now.field)}`);
            const slug = path.split('/').at(-1);
            expect(now.chip === `/${slug}/` && now.inside.left >= now.field.left + 30 && now.inside.right <= now.field.right - 80, `the chip: ${now.chip} ${JSON.stringify(now.inside)}`);
            expect(await drops(page), 'the x of the chip is not 44px high to press');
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
          if (words === 'APPLE') await until(page, (now) => apples(now) && now.place === 0, 'the results');
          if (words === 'zzz') await until(page, (now) => now.nothing === 'nothing found', 'nothing found');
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
    await until(page, (now) => now.words === '' && now.chip === '/tech/' && !now.shows && now.rows.length === 60 && now.top === 420 && now.on === 'phone-board-search', 'after the x');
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
          await scrollFound(page, 200);
          await page.locator('#search-results a[href$="/one"]').evaluate((link) => link.click());
          await page.locator('[data-post]').first().waitFor();
          await wait(200);
          if (name === 'the arrow') await page.locator('#phone-back').tap();
          else await page.evaluate(() => history.back());
          await until(page, (now) => apples(now) && now.place === 200, 'the results again');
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
    await page.locator('#search-results a[href$="/one"]').tap();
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
  'the archive searches the whole board and says what is archived': async (open) => {
    const page = await open('ann');
    await visit(page, '/board/tech/archive');
    await start(page, 'pear');
    const now = await until(page, (at) => at.hits.length === 1, 'the archived thread');
    expect(now.chip === '/tech/' && /^pear\|.*archive$/.test(now.hits[0]), `the row is ${now.hits}`);
    expect(page.asked.every((search) => search.includes('board=tech')), `asked ${page.asked}`);
  },
  'with the chip only threads of the board are found, without its name, and more on scrolling': async (open) => {
    const page = await open('ann');
    await visit(page);
    await start(page);
    const before = await seen(page);
    expect(before.chip === '/tech/' && !before.shows && before.rows.length === 60, 'the list of the board is gone before a letter');
    await page.keyboard.type('APPLE');
    const first = await until(page, apples, 'the results');
    expect(first.kinds === 'threads' && first.hits.length === 19 && !first.hits.some((row) => row.includes('/tech/')) && first.wide <= 0, `${first.kinds} ${first.hits[0]}`);
    for (const want of [39, 45]) {
      await scrollFound(page, 1e6);
      await until(page, (now) => now.hits.length === want, `${want} rows`);
    }
    expect(new Set((await seen(page)).hits).size === 45, 'a thread is there twice');
    expect(page.asked.filter((search) => search.includes('before=')).length === 2, `asked ${page.asked}`);
    await scrollFound(page, 900);
    await page.locator('#search-results a[href$="/t38"]').evaluate((link) => link.click());
    await page.waitForFunction(() => location.pathname.endsWith('/t38'));
    await wait(200);
    await back(page);
    await until(page, (now) => apples(now) && now.hits.length === 45 && now.place === 900, 'all rows at the same place');
  },
  'more threads that did not load can be asked for again': async (open) => {
    let down = true;
    const page = await open('ann', 390, { on: (p, search) => (down && search.includes('before=') ? 'offline' : undefined) });
    await visit(page);
    await start(page, 'APPLE');
    await until(page, apples, 'the results');
    await scrollFound(page, 1e6);
    await page.locator('#search-more').waitFor();
    const asked = page.asked.length;
    await wait(1500);
    expect(page.asked.length === asked, 'it asks on and on by itself');
    down = false;
    await page.locator('#search-more').tap();
    await until(page, (now) => now.hits.length === 39, 'the next rows');
  },
  'the x of the chip widens the search to the whole site and the keyboard stays': async (open) => {
    const page = await open('ann', 390, posts);
    await visit(page);
    await start(page, 'APPLE');
    await until(page, apples, 'the results');
    await page.evaluate(() => {
      window.left = 0;
      document.querySelector('#phone-board-search').addEventListener('blur', () => (window.left += 1));
    });
    await page.locator(`${FIELD}-chip-drop`).tap();
    const now = await until(page, (at) => site(at) && at.words === 'APPLE' && at.on === 'phone-board-search', 'the whole site');
    expect(now.hits.every((row) => /\|\/(tech|random)\/\|/.test(row)) && (await page.evaluate(() => window.left)) === 0, `the rows are ${now.hits}`);
    await page.locator('#search-results a[href="/board/random/t1"]').tap();
    await page.waitForFunction(() => location.pathname === '/board/random/t1');
    await wait(200);
    await back(page);
    await until(page, (at) => site(at) && at.words === 'APPLE', 'the whole site again after back');
    await page.locator(`${FIELD}-clear`).tap();
    await until(page, (at) => at.kinds === 'yours' && at.yours === 1, 'your threads');
    await page.locator('#board-search-close').tap();
    await until(page, (at) => plain(at, 0), 'closed');
    await page.waitForFunction(() => !history.state?.mobileSheet);
    await start(page);
    expect((await seen(page)).chip === '/tech/', 'the chip is not back');
  },
  'backspace takes the chip only before the first letter, and the words stay': async (open) => {
    const page = await open('ann', 390, posts);
    await visit(page);
    await start(page, 'APPLES');
    await page.keyboard.press('Backspace');
    await until(page, apples, 'the last letter goes first');
    await page.evaluate(() => document.querySelector('#phone-board-search').setSelectionRange(0, 0));
    await until(page, (at) => at.caret === 1, 'the caret stands behind the chip');
    await page.keyboard.press('Backspace');
    const now = await until(page, (at) => site(at) && at.words === 'APPLE', 'the whole site');
    expect(now.on === 'phone-board-search' && now.caret === 0, `the caret is at ${now.caret}`);
    await page.locator('#board-search-close').tap();
    await until(page, (at) => plain(at, 0), 'closed');
    await page.waitForFunction(() => !history.state?.mobileSheet);
    await start(page);
    await page.keyboard.press('Backspace');
    await until(page, (at) => at.chip === undefined && at.words === '' && at.kinds === 'yours' && at.yours === 1 && at.on === 'phone-board-search', 'an empty field');
  },
  'all words picked and deleted, or typed over, keep the chip': async (open) => {
    const page = await open('ann');
    await visit(page);
    await start(page, 'zzz');
    const all = () => page.evaluate(() => document.querySelector('#phone-board-search').select());
    await all();
    await wait(50);
    await page.keyboard.type('APPLE');
    await until(page, apples, 'typed over');
    await all();
    await wait(50);
    await page.keyboard.press('Backspace');
    await until(page, (now) => now.words === '' && now.chip === '/tech/' && !now.shows, 'deleted');
    await page.keyboard.press('Backspace');
    await until(page, (now) => now.chip === undefined, 'the next backspace');
  },
  'a phone keyboard that deletes without a key takes the chip too': async (open) => {
    const page = await open('ann');
    await visit(page);
    await start(page);
    await page.evaluate(() => {
      window.keys = 0;
      window.addEventListener('keydown', () => (window.keys += 1), true);
      document.execCommand('delete');
    });
    await until(page, (now) => now.chip === undefined && now.on === 'phone-board-search', 'the chip');
    expect((await page.evaluate(() => window.keys)) === 0, 'a key was pressed');
  },
  'a thread of the list under the chip, and back: the search as it was': async (open) => {
    const page = await open('ann');
    await visit(page);
    await start(page);
    await page.locator('#phone-board-list a[href$="/one"]').tap();
    await page.locator('[data-post]').first().waitFor();
    await wait(200);
    await back(page);
    await until(page, (now) => now.chip === '/tech/' && now.words === '' && now.rows.length === 60 && now.on !== 'phone-board-search', 'the chip over the list');
    await page.waitForFunction(() => history.state?.mobileSheet);
    await back(page);
    await until(page, (now) => plain(now, 0), 'one back closes it');
  },
  ...Object.fromEntries(
    ['/board/tech', '/board/tech/archive'].map((path) => [
      `${path}: the last threads of all boards are there with the press, and the list comes back where it was`,
      async (open) => {
        const page = await open('ann', 390, been());
        for (const place of ['tech/t3', 'random/t2', 'tech/t1']) await readThread(page, place);
        await visit(page, path);
        await scrollTo(page, 420);
        await page.evaluate((opener) => {
          window.shows = null;
          new MutationObserver(() => (window.shows ??= document.querySelectorAll('[data-search-yours] li a').length)).observe(document.body, { childList: true, subtree: true });
          document.querySelector(opener).click();
        }, OPENER);
        const now = await until(page, (at) => at.yours === 3 && at.on === 'phone-board-search', 'the last threads');
        expect((await page.evaluate(() => window.shows)) === 3, 'they are not there with the press');
        expect((await recent(page)) === 'tech/t1 random/t2 tech/t3' && now.named === 3 && now.chip === '/tech/' && now.wide <= 0, `${await recent(page)}, ${now.named} named, ${now.chip}`);
        expect(await page.locator('#phone-board').evaluate((list) => !!list.closest('[inert]')), 'the list under it can be pressed');
        await page.keyboard.type('APPLE');
        const found = await until(page, apples, 'the results');
        expect(found.yours === 0 && page.asked.every((search) => search.includes('board=tech')), `asked ${page.asked}`);
        await page.locator(`${FIELD}-clear`).tap();
        await until(page, (at) => at.yours === 3 && at.chip === '/tech/', 'the last threads after the x');
        await page.locator('[data-search-yours] a[href$="/random/t2"]').tap();
        await page.waitForFunction(() => location.pathname === '/board/random/t2');
        await wait(300);
        await back(page);
        await until(page, (at) => at.yours === 3 && at.chip === '/tech/' && at.on !== 'phone-board-search', 'the last threads after back');
        expect((await recent(page)) === 'tech/t1 random/t2 tech/t3', `moved: ${await recent(page)}`);
        await page.waitForFunction(() => history.state?.mobileSheet);
        await back(page);
        await until(page, (at) => !at.field && !at.shows && at.top === 420 && at.path === path, 'the list where it was');
        await page.waitForFunction(() => !history.state?.mobileSheet);
        await start(page);
        await until(page, (at) => at.yours === 3, 'the last threads again');
        expect((await recent(page)) === 'random/t2 tech/t1 tech/t3', `the opened thread is not first: ${await recent(page)}`);
      }
    ])
  ),
  'nothing kept yet and a slow answer: the list stays under the finger, the next press shows the threads': async (open) => {
    let letGo;
    const held = new Promise((done) => (letGo = done));
    const page = await open('ann', 390, { on: (p) => (p === '/api/me/threads' ? held.then(() => own) : undefined) });
    await visit(page);
    await scrollTo(page, 420);
    await start(page);
    await wait(500);
    letGo();
    await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.startsWith('threads:mine:') && localStorage.getItem(key).includes('my own thread')));
    await wait(300);
    const now = await seen(page);
    expect(!now.shows && now.top === 420, 'the list went away by itself');
    await page.keyboard.type('zzz');
    await until(page, (at) => at.nothing === 'nothing found', 'nothing found');
    await page.locator(`${FIELD}-clear`).tap();
    await until(page, (at) => at.yours === 1 && at.chip === '/tech/', 'the thread after the x');
    await page.locator('#board-search-close').tap();
    await until(page, (at) => plain(at, 420), 'closed');
    await page.waitForFunction(() => !history.state?.mobileSheet);
    await start(page);
    await until(page, (at) => at.yours === 1, 'the thread with the next press');
  },
  'the only thread is gone: the list of the board is there again': async (open) => {
    const page = await open('ann', 390, been(['tech/t1']));
    await readThread(page, 'tech/t1');
    await visit(page);
    await start(page);
    await until(page, (now) => !now.shows && now.chip === '/tech/' && now.rows.length === 60, 'the list');
    expect(await page.locator('#phone-board').evaluate((list) => !list.closest('[inert]')), 'the list can not be pressed');
  },
  'no chip for a board this account hides': async (open) => {
    const page = await open('ann', 390, { hides: ['tech'] });
    await visit(page);
    await start(page, 'APPLE');
    await until(page, site, 'the whole site');
    expect(page.asked.every((search) => !search.includes('board=')), `asked ${page.asked}`);
  },
  'hidden words stay out, and the next threads are loaded when a page is all hidden': async (open) => {
    const page = await open('ann', 390, {
      on: (p, search) => (p === '/api/search/all' && !search.includes('before=') ? { ...nothing, threads: kind(many(20, (i) => hit('tech', i, { excerpt: 'a rotten text' })), true) } : undefined)
    });
    await visit(page);
    await start(page, 'APPLE');
    const now = await until(page, (at) => at.hits.length === 19 || at.hits.length === 25, 'the next page');
    expect(now.hits.every((row) => Number(/^Apple (\d\d)/.exec(row)?.[1]) >= 20), `hidden rows ${now.hits}`);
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
            await run(async (me, width, how) => {
              const page = await open(browser, me, width, how);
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
