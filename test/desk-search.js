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
const hit = (board, i, more) => ({ board, hue: 120, slug: `t${i}`, subject: `Apple ${i}`, archived: i % 4 === 3, at: NOW - i * 60000, line: null, excerpt: null, no: 1000 - i, ...more });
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
const PAGES = { boards: '/board', board: '/board/tech', archive: '/board/tech/archive', thread: '/board/tech/t0' };
const READY = { [PAGES.boards]: 'main li a', [PAGES.board]: '#board-catalog a', [PAGES.archive]: '#board-catalog a' };
const visit = async (page, path = PAGES.board) => {
  await page.goto(BASE + path);
  await page.locator(READY[path] ?? (/\/t\d+$/.test(path) ? '[data-post]' : '#board-catalog a')).first().waitFor();
  await page.locator(FIELD).waitFor();
  await page.evaluate(() => document.fonts.ready);
};
const seen = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const at = document.querySelector(selector)?.getBoundingClientRect();
      return at && at.width > 0 ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom, width: at.width, height: at.height } : null;
    };
    const panel = box('#desk-search-panel') && document.querySelector('#desk-search-panel');
    const list = panel?.firstElementChild;
    const title = document.querySelector('main h1');
    return {
      field: box('#desk-search-box'),
      bell: box('#notifications'),
      title: title?.getBoundingClientRect().right,
      panel: box('#desk-search-panel'),
      words: document.querySelector('#desk-search')?.value.replace('\u200b', ''),
      chip: document.querySelector('#desk-search-chip')?.textContent ?? null,
      on: document.activeElement?.id || document.activeElement?.getAttribute('href') || document.activeElement?.tagName,
      label: panel?.getAttribute('aria-label'),
      kinds: panel && [...panel.querySelectorAll('section')].map((at) => at.getAttribute('aria-label')).join(),
      rows: panel ? [...panel.querySelectorAll('a')].map((at) => at.getAttribute('href')) : [],
      text: panel?.textContent,
      scrolls: !!list && list.scrollHeight > list.clientHeight,
      front: panel && [0.1, 0.5, 0.9].every((y) => {
        const at = panel.getBoundingClientRect();
        return panel.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height * y));
      }),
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
const type = async (page, words) => {
  await page.locator(FIELD).click();
  await page.keyboard.type(words);
};
const shoot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

const TESTS = {
  ...Object.fromEntries(
    [768, 1024, 1280, 1600].map((width) => [
      `${width} wide: the same field left of the bell on every page, as high as the bell`,
      async (open) => {
        const page = await open({ width });
        const spots = [];
        for (const path of [...Object.values(PAGES), `/board/${LONG}`, '/board/tech/t2']) {
          await visit(page, path);
          const now = await until(page, (at) => at.field && at.bell, 'no field');
          expect(now.field.top === now.bell.top && now.field.height === now.bell.height, `${path}: ${JSON.stringify([now.field, now.bell])}`);
          expect(now.bell.left - now.field.right === 8, `${path}: ${now.bell.left - now.field.right}px to the bell`);
          expect(now.title <= now.field.left && !now.wide && !now.panel, `${path}: the title ends at ${now.title}, the field starts at ${now.field.left}`);
          if (width >= 1280) expect(now.field.width >= 280 && now.field.width <= 320, `${path}: ${now.field.width}px wide`);
          spots.push(now.field.right);
          await shoot(page, `rest-${width}-${path.split('/').slice(2).join('-').slice(0, 20) || 'boards'}`);
        }
        expect(new Set(spots).size === 1, `it moves between pages: ${spots}`);
      }
    ])
  ),
  'the boards page: no chip, only threads of all boards, and hidden words stay out': async (open) => {
    const page = await open();
    await visit(page, PAGES.boards);
    expect((await seen(page)).chip === null, 'a chip on the boards page');
    expect(!page.files.some((url) => url.includes('desk-search-panel')), 'the panel was loaded before anybody used it');
    expect(!page.reads.some((p) => p === '/api/me/board-filters' || p === '/api/me/threads'), `asked before anybody used it: ${page.reads}`);
    await type(page, 'APPLE');
    const now = await until(page, (at) => at.rows.length === 4, 'the results');
    expect(now.kinds === 'threads' && !now.text.includes('Apple 4') && !page.asked.some((ask) => ask.includes('board=')), `${now.kinds} ${now.text} ${page.asked}`);
    expect(now.panel.right === now.field.right && now.panel.top >= now.field.bottom && now.panel.bottom <= 800 && now.front, `the panel: ${JSON.stringify(now)}`);
    await shoot(page, 'boards-results');
    await page.locator('#desk-search-panel a').nth(1).click();
    await until(page, (at) => at.path === '/board/random/t1' && !at.panel && at.words === '' && at.chip === '/random/', 'the thread');
    await page.goBack();
    await until(page, (at) => at.path === '/board' && at.words === 'APPLE' && !at.panel, 'the words are there again');
    await page.locator(FIELD).click();
    await until(page, (at) => at.rows.length === 4, 'the results again');
  },
  ...Object.fromEntries(
    ['board', 'archive', 'thread'].map((name) => [
      `the ${name}: its board is the chip, more rows on scrolling, the x and backspace search everywhere`,
      async (open) => {
        const page = await open();
        await visit(page, PAGES[name]);
        await until(page, (at) => at.chip === '/tech/', 'the chip');
        await type(page, 'apple');
        const now = await until(page, (at) => at.rows.length === 19 && at.scrolls, 'the results');
        expect(now.panel.bottom <= 800 && now.panel.right === now.field.right && now.front, `the panel: ${JSON.stringify(now.panel)}`);
        await shoot(page, `${name}-results`);
        for (const more of [39, APPLES]) {
          await page.evaluate(() => document.querySelector('[data-search-found]').scrollBy(0, 1e5));
          await until(page, (at) => at.rows.length === more, `${more} rows`);
        }
        await page.locator('#desk-search-chip-drop').click();
        await until(page, (at) => at.chip === null && at.words === 'apple' && at.rows.length === 4 && at.on === 'desk-search', 'all boards');
        for (const _ of 'apple') await page.keyboard.press('Backspace');
        await page.keyboard.type('/tech/ apple');
        await until(page, (at) => at.chip === '/tech/' && at.words === 'apple' && at.rows.length === APPLES, 'a typed chip');
        await page.evaluate(() => document.querySelector('#desk-search').setSelectionRange(0, 0));
        await page.waitForFunction(() => document.querySelector('#desk-search').selectionStart === 1);
        await page.keyboard.press('Backspace');
        await until(page, (at) => at.chip === null && at.words === 'apple' && at.rows.length === 4, 'backspace');
      }
    ])
  ),
  'a board named on the boards page becomes the chip': async (open) => {
    const page = await open();
    await visit(page, PAGES.boards);
    await type(page, '/random/ apple');
    await until(page, (at) => at.chip === '/random/' && at.words === 'apple' && at.rows.length === 19, 'the chip');
  },
  'nothing typed: your threads of all boards, also with a chip, each with its board, and no empty box for a visitor': async (open) => {
    const page = await open();
    await visit(page, PAGES.boards);
    await page.locator(FIELD).click();
    await until(page, (at) => at.kinds === 'your threads' && at.label === 'your threads' && at.rows.length === 2, 'both threads');
    await shoot(page, 'your-threads');
    await visit(page);
    await page.locator(FIELD).click();
    await until(page, (at) => at.chip === '/tech/' && at.rows.length === 2 && at.text.includes('/random/') && at.text.includes('/tech/'), 'both with the chip');
    await page.locator('#desk-search-chip-drop').click();
    await until(page, (at) => at.rows.length === 2 && at.chip === null, 'both without the chip');
    await page.keyboard.press('Escape');
    await until(page, (at) => !at.panel && at.chip === '/tech/', 'closed, with the chip again');
    const guest = await open({ me: null });
    await visit(guest, PAGES.boards);
    await guest.locator(FIELD).click();
    await wait(600);
    expect(!(await seen(guest)).panel, 'an empty box');
  },
  'escape clears the words and then closes, a click beside it closes and keeps them': async (open) => {
    const page = await open();
    await visit(page);
    await type(page, 'apple');
    await until(page, (at) => at.rows.length === 19, 'the results');
    await page.mouse.click(400, 600);
    await until(page, (at) => !at.panel && at.words === 'apple', 'a click beside it');
    if (new URL(page.url()).pathname !== PAGES.board) await visit(page);
    await page.locator(FIELD).click();
    if ((await seen(page)).words === '') await page.keyboard.type('apple');
    await until(page, (at) => at.rows.length === 19, 'open again');
    await page.keyboard.press('Escape');
    await until(page, (at) => at.words === '' && at.label === 'your threads' && at.on === 'desk-search', 'the words are gone');
    await page.keyboard.press('Escape');
    await until(page, (at) => !at.panel && at.on === 'desk-search', 'closed');
  },
  'arrows, tab and enter': async (open) => {
    const page = await open();
    await visit(page);
    await type(page, 'apple');
    await until(page, (at) => at.rows.length === 19, 'the results');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await until(page, (at) => at.on === '/board/tech/t1', 'the second row');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await until(page, (at) => at.on === 'desk-search', 'the field');
    for (const _ of 'xxx') await tab(page);
    await until(page, (at) => at.on === '/board/tech/t0', 'tab reaches the rows');
    await tab(page, 'Shift+');
    await until(page, (at) => at.on === 'desk-search-clear', 'and goes back');
    await tab(page);
    await page.keyboard.press('Escape');
    await until(page, (at) => at.words === '' && at.on === 'desk-search', 'escape in a row');
    await page.keyboard.type('nowhere');
    await until(page, (at) => at.text === 'nothing found', 'nothing found');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('apple');
    await until(page, (at) => at.rows.length === 19, 'the results again');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await until(page, (at) => at.path === '/board/tech/t0' && !at.panel, 'enter opens the row');
  },
  'tab after the last row goes on to the bell and closes': async (open) => {
    const page = await open();
    await visit(page, PAGES.boards);
    await page.locator(FIELD).click();
    await until(page, (at) => at.rows.length === 2, 'your threads');
    for (const _ of 'xxx') await tab(page);
    await until(page, (at) => at.on === 'notifications' && !at.panel, 'the bell');
  },
  'no connection says so, and try again asks again': async (open) => {
    let down = true;
    const page = await open({ on: (p) => (p === '/api/search/all' && down ? 'offline' : undefined) });
    await visit(page);
    await type(page, 'apple');
    await page.locator('#search-failed button').waitFor();
    await shoot(page, 'failed');
    down = false;
    await page.locator('#search-failed button').click();
    await until(page, (at) => at.rows.length === 19, 'the results');
  },
  'the board below keeps its place and its size while the search is used': async (open) => {
    const page = await open();
    await visit(page);
    const spots = () => page.evaluate(() => JSON.stringify(['#board-toolbar', '#board-new-thread', '#board-view', '#board-catalog', '#notifications', 'main h1'].map((at) => document.querySelector(at).getBoundingClientRect())));
    const before = await spots();
    await type(page, 'apple');
    await until(page, (at) => at.rows.length === 19, 'the results');
    expect((await spots()) === before, 'something moved');
    expect((await page.locator('#board-catalog a').count()) === 30, 'the board was filtered');
  },
  'a low window: the panel ends inside it': async (open) => {
    const page = await open({ width: 800, height: 420 });
    await visit(page);
    await type(page, 'apple');
    const now = await until(page, (at) => at.rows.length === 19, 'the results');
    expect(now.panel.bottom <= 412 && now.panel.left >= 0 && now.scrolls, `the panel: ${JSON.stringify(now.panel)}`);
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
