const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const LONG = 'a-board-with-a-very-long-name-that-never-fits';
const APPLES = 45;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const tab = (page, back = '') => page.keyboard.press(`${process.platform === 'darwin' && page.context().browser().browserType().name() === 'webkit' ? 'Alt+' : ''}${back}Tab`);
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const boards = ['tech', LONG, 'random'].map((slug, i) => ({ slug, title: slug, hue: 120 + i * 90, slots: 100, threads: 30, posts: 50, images: 0, archived: 3, category: 'main' }));
const SUBJECT = 'a thread with a subject that is long enough to be cut in every window there is, however wide somebody makes it, so it goes on and on and on for a while';
const post = (i, more) => ({ id: i + 1, text: `post ${i} with a few words`, at: NOW - 9e6 + i * 60000, op: i === 0, images: [], audio: null, file: null, reply: null, ...more });
const card = (board, i) => ({
  slug: `t${i}`, board, subject: `thread ${i} about something`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 0, views: 9, sticky: false, sunk: false,
  excerpt: 'a few words', opText: 'a few words', thumb: null, last: []
});
const kind = (items, more = false) => ({ items, more });
const hit = (board, i, more) => ({ board, hue: 120, slug: `t${i}`, subject: `Apple ${i}`, archived: i % 4 === 3, at: NOW - i * 60000, line: null, excerpt: null, no: 1000 - i, replies: 3, images: 1, lastPostAt: NOW - i * 60000, ...more });
const nothing = { boards: kind([]), threads: kind([]), replies: kind([]), groups: kind([]), people: kind([]) };
const everywhere = {
  ...nothing,
  boards: kind([{ slug: 'apples', title: 'all about apples', hue: 10 }]),
  threads: kind([...many(4, (i) => hit(i % 2 ? 'random' : 'tech', i)), hit('tech', 4, { excerpt: 'a rotten text' })], true),
  people: kind([{ name: 'apple1', verified: true, oauth_verified: false, avatar: null, following: false }])
};
const found = (q, board, before) => {
  if (board === null) return q.toLowerCase() === 'apple' ? everywhere : nothing;
  const from = before === null ? 0 : 1001 - before;
  return q.toLowerCase() === 'apple' ? { ...nothing, threads: kind(many(Math.min(20, APPLES - from), (i) => hit(board, from + i)), from + 20 < APPLES) } : nothing;
};
const mine = [hit('random', 5, { subject: 'my random thread' }), hit('tech', 6, { subject: 'my tech thread' })];

function answer(p, me, search) {
  const asks = new URLSearchParams(search);
  if (p === '/api/search/all') return found(asks.get('q'), asks.get('board'), asks.get('before'));
  if (p === '/api/me/threads') return { posted: me ? mine : [], opened: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: ['rotten'], hiddenThreads: [] };
  if (p === '/api/me') return me ? { id: '00000000-0000-0000-0000-000000000001', name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : null;
  if (p === '/api/boards') return { boards, totals: { threads: 60, posts: 50, images: 0, archived: 6 }, at: NOW };
  const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
  const board = boards.find((one) => one.slug === slug);
  if (board && rest === 'threads') return { board, threads: many(30, (i) => card(slug, i)), next: null };
  if (board && rest === 'archive') return { board, threads: many(20, (i) => card(slug, i + 100)), next: null };
  if (board && /^threads\/t\d+$/.test(rest))
    return { board, thread: { subject: rest.endsWith('t2') ? SUBJECT : 'apple 0', archived: false, closed: false, replies: 4, views: 9, posts: many(40, (i) => post(i, i === 1 && rest.endsWith('t2') ? { images: [{ id: 'pic1', width: 40, height: 40 }] } : {})), hasMoreAfter: false } };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p.startsWith('/api/users/')) return { name: me, bio: '', verified: true, avatar: null, presence: 'online', followers: 0, joined_at: '2026-01-01T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { me = 'ann', width = 1280, height = 800, shape, scheme = 'dark', on = () => undefined } = {}) {
  const wide = width === 768 && browser.browserType().name() === 'webkit' ? 784 : width;
  const context = await browser.newContext({ viewport: { width: wide, height }, colorScheme: scheme, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    ([theme, look]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      if (theme !== 'dark') localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: theme }));
      if (look) localStorage.setItem('settings.shape', JSON.stringify(look));
    },
    [scheme, shape]
  );
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const asked = [];
  const reads = [];
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    reads.push(p);
    if (p === '/api/search/all') asked.push(decodeURIComponent(search));
    const own = await on(p, search);
    if (own === 'offline') return route.abort('internetdisconnected').catch(() => undefined);
    const body = own ?? answer(p, me, search);
    const status = p === '/api/me' && !me ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.asked = asked;
  page.reads = reads;
  page.files = [];
  page.on('request', (request) => page.files.push(request.url()));
  return page;
}

const FIELD = '#desk-search';
const PAGES = { boards: '/board', board: '/board/tech', archive: '/board/tech/archive' };
const READY = { [PAGES.boards]: 'main li a', [PAGES.board]: '#board-catalog a', [PAGES.archive]: '#board-catalog a' };
const visit = async (page, path = PAGES.board) => {
  await page.goto(BASE + path);
  await page.locator(READY[path] ?? (/\/t\d+$/.test(path) ? '[data-post]' : '#board-catalog a')).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
};
const seen = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const at = document.querySelector(selector)?.getBoundingClientRect();
      return at && at.width > 0 ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom, width: at.width, height: at.height } : null;
    };
    const area = document.querySelector('#desk-results');
    const cards = area ? [...area.querySelectorAll('a')].filter((at) => at.getBoundingClientRect().width > 0) : [];
    const scroller = document.documentElement;
    const title = document.querySelector('main h1');
    const text = area?.innerText ?? '';
    const own = [...document.querySelectorAll('#board-catalog, #board-list, #board-index-title ~ *, main li a[href^="/board/"]')].filter((at) => !area?.contains(at) && at.getBoundingClientRect().width > 0);
    return {
      field: box('#desk-search-box'),
      bell: box('#notifications'),
      plus: box('#board-new-thread'),
      sort: box('#board-view'),
      title: title?.getBoundingClientRect().right,
      head: [...document.querySelectorAll('main h2')].filter((at) => at.getBoundingClientRect().width > 0 && !at.style.color).map((at) => at.textContent).join(),
      shows: cards.length > 0 || ['nothing found', 'try again'].some((words) => text.includes(words)),
      words: document.querySelector('#desk-search')?.value.replace('\u200b', ''),
      chip: document.querySelector('#desk-search-chip')?.textContent ?? null,
      on: document.activeElement?.id || document.activeElement?.getAttribute('href') || document.activeElement?.tagName,
      label: area?.getAttribute('aria-label'),
      told: area?.querySelector('[role=status]')?.textContent,
      rows: cards.map((at) => at.getAttribute('href')),
      card: cards[0] && (({ left, top, width }) => ({ left, top, width, picture: cards[0].firstElementChild.getBoundingClientRect().height }))(cards[0].getBoundingClientRect()),
      text,
      top: scroller.scrollTop,
      own: own.length,
      path: location.pathname,
      wide: document.documentElement.scrollWidth > innerWidth
    };
  });
const until = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 8000; Date.now() < end; await wait(50)) {
    now = await seen(page);
    if (good(now)) return now;
  }
  throw new Error(`${what}: ${JSON.stringify(now)}`);
};
const full = (at) => at.rows.length >= 20;
const toEnd = async (page) => {
  for (const end = Date.now() + 8000; Date.now() < end && (await seen(page)).rows.length < APPLES; await wait(100)) await page.evaluate(() => document.documentElement.scrollBy(0, 1e5));
  await until(page, (at) => at.rows.length === APPLES, 'all rows');
};
const type = async (page, words) => {
  await page.locator(FIELD).click();
  await page.keyboard.type(words);
};
const press = async (page, selector) => {
  const { x, y, width, height } = await page.locator(selector).boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
};
const shoot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

const TESTS = {
  ...Object.fromEntries(
    [768, 1024, 1280, 1600].map((width) => [
      `${width} wide: the same field left of the bell on every page but a thread, as high as the bell`,
      async (open) => {
        const page = await open({ width });
        const spots = [];
        for (const path of [...Object.values(PAGES), `/board/${LONG}`]) {
          await visit(page, path);
          const now = await until(page, (at) => at.field && at.bell, 'no field');
          expect(now.field.top === now.bell.top && now.field.height === now.bell.height, `${path}: ${JSON.stringify([now.field, now.bell])}`);
          expect(now.bell.left - now.field.right === 8, `${path}: ${now.bell.left - now.field.right}px to the bell`);
          expect(now.title <= (now.sort ?? now.field).left && !now.wide && !now.shows, `${path}: the title ends at ${now.title}, the field starts at ${now.field.left}`);
          if (width >= 1280) expect(now.field.width >= 280 && now.field.width <= 320, `${path}: ${now.field.width}px wide`);
          spots.push(now.field.right);
          await shoot(page, `rest-${width}-${path.split('/').slice(2).join('-').slice(0, 20) || 'boards'}`);
        }
        expect(new Set(spots).size === 1, `it moves between pages: ${spots}`);
        await visit(page, '/board/tech/t2');
        const thread = await until(page, (at) => at.bell, 'the bell');
        expect(!thread.field && !thread.wide && thread.title <= thread.bell.left, 'an open thread has the field');
        await shoot(page, `rest-${width}-thread`);
      }
    ])
  ),
  'the boards page: no chip, only threads of all boards, and hidden words stay out': async (open) => {
    const page = await open();
    await visit(page, PAGES.boards);
    expect((await seen(page)).chip === null, 'a chip on the boards page');
    expect(!page.files.some((url) => url.includes('desk-results')), 'the results were loaded before anybody used it');
    expect(!page.reads.some((p) => p === '/api/me/board-filters' || p === '/api/me/threads'), `asked before anybody used it: ${page.reads}`);
    await type(page, 'APPLE');
    const now = await until(page, (at) => at.rows.length === 4, 'the results');
    expect(now.own === 0 && now.head === '4+ threads' && !now.text.includes('Apple 4') && !page.asked.some((ask) => ask.includes('board=')), `${JSON.stringify(now)} ${page.asked}`);
    expect(now.text.includes('/random/') && now.text.includes('/tech/'), 'a card without its board');
    await shoot(page, 'boards-results');
    await page.locator('#desk-results a').nth(1).click();
    await until(page, (at) => at.path === '/board/random/t1' && !at.shows && !at.field, 'the thread');
    await page.goBack();
    await until(page, (at) => at.path === '/board' && at.words === 'APPLE' && at.rows.length === 4, 'the results are there again');
    await page.locator('#desk-search-clear').click();
    await until(page, (at) => !at.shows && at.words === '' && at.own === boards.length, 'the x brings the boards back');
  },
  'a board named on the boards page becomes the chip with more rows on scrolling, and the x and backspace search everywhere again': async (open) => {
    const page = await open();
    await visit(page, PAGES.boards);
    await type(page, '/random/ apple');
    await until(page, (at) => at.chip === '/random/' && at.words === 'apple' && full(at) && !at.text.includes('/random/'), 'the chip');
    expect((await seen(page)).rows.length < APPLES, 'all rows were loaded before anybody scrolled');
    await toEnd(page);
    await page.locator('#desk-search-chip-drop').click();
    await until(page, (at) => at.chip === null && at.words === 'apple' && at.rows.length === 4 && at.on === 'desk-search', 'all boards');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('/tech/ apple');
    await until(page, (at) => at.chip === '/tech/' && at.words === 'apple' && full(at), 'another chip');
    await page.evaluate(() => document.querySelector('#desk-search').setSelectionRange(0, 0));
    await page.waitForFunction(() => document.querySelector('#desk-search').selectionStart === 1);
    await page.keyboard.press('Backspace');
    await until(page, (at) => at.chip === null && at.words === 'apple' && at.rows.length === 4, 'backspace');
  },
  'nothing typed: your threads of all boards, and with none the page stays': async (open) => {
    const page = await open();
    await visit(page, PAGES.boards);
    await page.locator(FIELD).click();
    await until(page, (at) => at.label === 'recent threads' && at.told === '2 recent threads' && at.rows.length === 2, 'both threads');
    await shoot(page, 'your-threads');
    const guest = await open({ me: null });
    await visit(guest, PAGES.boards);
    await guest.locator(FIELD).click();
    await wait(600);
    const kept = await seen(guest);
    expect(!kept.shows && kept.own === boards.length, 'the boards are gone');
  },
  'escape clears the words and then closes, a press beside the cards closes only without words': async (open) => {
    const page = await open();
    await visit(page, PAGES.boards);
    await page.locator(FIELD).click();
    await until(page, (at) => at.rows.length === 2, 'your threads');
    await page.mouse.click(640, 780);
    await until(page, (at) => !at.shows && at.path === PAGES.boards && at.own > 0, 'a press beside the cards');
    await type(page, 'apple');
    await until(page, (at) => at.rows.length === 4, 'the results');
    await page.mouse.click(640, 780);
    await wait(200);
    expect((await seen(page)).rows.length === 4, 'a press on empty space took the results away');
    await page.keyboard.press('Escape');
    await until(page, (at) => at.words === '' && at.label === 'recent threads' && at.on === FIELD.slice(1), 'the words are gone');
    await page.keyboard.press('Escape');
    await until(page, (at) => !at.shows && at.on === 'desk-search', 'closed');
  },
  'arrows and enter': async (open) => {
    const page = await open();
    await visit(page, PAGES.boards);
    await type(page, '/tech/ apple');
    await until(page, full, 'the results');
    for (const [key, on] of [['ArrowDown', '/board/tech/t0'], ['ArrowRight', '/board/tech/t1'], ['ArrowDown', '/board/tech/t7'], ['ArrowLeft', '/board/tech/t6'], ['ArrowUp', '/board/tech/t0'], ['ArrowUp', 'desk-search']]) {
      await page.keyboard.press(key);
      await until(page, (at) => at.on === on, `${key} to ${on}`);
    }
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await until(page, (at) => at.words === '' && at.on === 'desk-search', 'escape in a card');
    await page.keyboard.type('nowhere');
    await until(page, (at) => at.told === 'nothing found', 'nothing found');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('apple');
    await until(page, full, 'the results again');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await until(page, (at) => at.path === '/board/tech/t0' && !at.shows, 'enter opens the card');
  },
  'the first answer on its way leaves what is on the screen': async (open) => {
    let answered;
    const held = new Promise((done) => (answered = done));
    const page = await open({ on: async (p) => (p === '/api/search/all' ? void (await held) : undefined) });
    await visit(page, PAGES.boards);
    await type(page, 'apple');
    await wait(500);
    const now = await seen(page);
    expect(now.rows.length === 2 && now.head === 'recent threads' && now.words === 'apple', `while it waits: ${JSON.stringify(now)}`);
    answered();
    await until(page, (at) => at.rows.length === 4 && at.told === '4+ threads', 'the results');
  },
  ...Object.fromEntries(
    [false, true].map((leaves) => [
      `the boards page: closing brings the list to its own place${leaves ? ', also after a result and back' : ''}`,
      async (open) => {
        const all = many(30, (i) => ({ ...boards[0], slug: `b${i}`, title: `b${i}` }));
        const list = { boards: [...boards, ...all], totals: { threads: 60, posts: 50, images: 0, archived: 6 }, at: NOW };
        const page = await open({ height: 500, on: (p) => (p === '/api/boards' ? list : /^\/api\/boards\/b\d+\/threads$/.test(p) ? { board: all[0], threads: [], next: null } : undefined) });
        await visit(page, PAGES.boards);
        await until(page, (at) => at.own === list.boards.length, 'all boards');
        await page.evaluate(() => window.scrollTo(0, 700));
        await wait(200);
        const place = (await seen(page)).top;
        expect(place === 700, `the list is at ${place}`);
        await press(page, FIELD);
        await page.keyboard.type('/tech/ apple');
        await until(page, (at) => at.chip === '/tech/' && full(at) && at.own === 0, 'the results');
        await toEnd(page);
        await page.evaluate(() => window.scrollTo(0, 1100));
        await wait(200);
        const there = (await seen(page)).top;
        expect(there !== place, 'the results are at the place of the list');
        if (leaves) {
          await page.locator('#desk-results a[href$="/t13"]').evaluate((at) => at.click());
          await until(page, (at) => at.path === '/board/tech/t13' && !at.shows && at.words === '', 'the thread');
          await page.goBack();
          await until(page, (at) => at.path === PAGES.boards && at.rows.length === APPLES && at.words === 'apple' && at.top === there, `the results at ${there} again`);
        }
        await press(page, '#desk-search-clear');
        const now = await until(page, (at) => !at.shows && at.own === list.boards.length, 'the boards');
        expect(now.top === place, `the list is at ${now.top}, not ${place}`);
        await wait(300);
        expect((await seen(page)).top === place, 'the list moved after closing');
      }
    ])
  ),
  'no connection says so, and try again asks again': async (open) => {
    let down = true;
    const page = await open({ on: (p) => (p === '/api/search/all' && down ? 'offline' : undefined) });
    await visit(page, PAGES.boards);
    await type(page, 'apple');
    await page.locator('#search-failed button').waitFor();
    await shoot(page, 'failed');
    down = false;
    await page.locator('#search-failed button').click();
    await until(page, (at) => at.rows.length === 4, 'the results');
  },
  'a phone has none of it': async (open) => {
    const page = await open({ width: 767 });
    for (const path of [PAGES.boards, PAGES.board]) {
      await page.goto(BASE + path);
      await page.locator('main a').first().waitFor();
      await wait(300);
      expect((await page.locator(FIELD).count()) === 0, `a field on ${path}`);
    }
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
            await run(async (how) => {
              const page = await open(browser, how);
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
