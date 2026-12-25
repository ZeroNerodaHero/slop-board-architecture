const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const LONG = 'a-board-with-a-very-long-name-that-never-fits';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const boards = ['tech', LONG].map((slug, i) => ({ slug, title: slug, hue: 120 + i * 90, slots: 100, threads: 4, posts: 50, images: 9, archived: 0, category: 'main' }));
const ann = { name: 'ann', verified: true, oauth_verified: false, avatar: null, groups: [], has_page: false };
const SAID = {
  1: 'which small keyboard should i buy',
  5: 'any **Keyboard** with quiet keys is fine',
  9: 'my keyboard has a secretword in it',
  22: `${'a long story about desks and chairs. '.repeat(9)}then the keyboard broke`,
  33: '>>5 that keyboard is loud',
  47: 'late to this, but a second hand keyboard works too',
  70: 'the last keyboard of the thread'
};
const post = (id, over = {}) => ({ id, text: SAID[id] ?? `post ${id} about desks`, at: NOW - 9e6 + id * 60000, op: id === 1, author: id % 4 === 1 ? ann : undefined, images: [], audio: null, file: null, reply: null, ...over });
const picture = { id: 'pic1', src: '/api/chat-images/pic1', aspect: 1.5 };
const THREADS = {
  many: (after) => ({ posts: many(after ? 30 : 40, (i) => post(i + 1 + (after ? 40 : 0))), hasMoreAfter: !after }),
  one: () => ({ posts: many(40, (i) => post(i + 1, i === 1 ? { images: [picture] } : {})), hasMoreAfter: false }),
  other: () => ({ posts: many(5, (i) => post(i + 201)), hasMoreAfter: false })
};
const card = (board, slug, i) => ({
  slug, board, subject: `${slug} desks`, opNum: 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 0, views: 9, sticky: false, sunk: false,
  excerpt: 'a few words', opText: 'a few words', thumb: null, last: []
});

function answer(url, me, state) {
  const p = url.pathname;
  if (p === '/api/me') return me ? { id: '00000000-0000-0000-0000-000000000001', name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : null;
  if (p === '/api/boards') return { boards, totals: { threads: 8, posts: 50, images: 9, archived: 0 }, at: NOW };
  const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
  const board = boards.find((one) => one.slug === slug);
  if (board && rest === 'threads') return { board, threads: Object.keys(THREADS).map((name, i) => card(slug, name, i)), next: null };
  const name = rest?.match(/^threads\/(\w+)$/)?.[1];
  const after = Number(url.searchParams.get('after') || 0);
  if (board && name) (state.asked ??= []).push(after);
  if (board && THREADS[name]) return { board, thread: { subject: `${name} desks`, archived: false, closed: false, replies: 4, views: 9, ...THREADS[name](after) } };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/me/board-filters') return { words: ['secretword'] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { width = 390, me = 'ann', state = {} } = {}) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...(width < 768 ? phone : {}), viewport: { width, height: 760 }, serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'dark' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    const view = new EventTarget();
    let height = null;
    Object.defineProperties(view, {
      height: { get: () => height ?? innerHeight },
      width: { get: () => innerWidth },
      offsetTop: { value: 0 },
      offsetLeft: { value: 0 },
      pageTop: { value: 0 },
      pageLeft: { value: 0 },
      scale: { value: 1 }
    });
    Object.defineProperty(window, 'visualViewport', { get: () => view });
    window.keyboardAt = (to) => {
      height = to;
      view.dispatchEvent(new Event('resize'));
    };
  });
  await context.routeWebSocket(/.*/, () => {});
  await context.routeWebSocket(/\/rt$/, (ws) => {
    state.push = (frame) => ws.send(JSON.stringify(frame));
    ws.onMessage((raw) => {
      const said = JSON.parse(String(raw));
      if (said.type === 'hello') state.push({ type: 'ready' });
      if (said.type === 'sub') state.push({ type: 'subbed', rev: said.rev, topics: said.topics, refused: [], evicted: [] });
      state.live ||= said.type === 'sub' && said.topics.some((topic) => topic.startsWith('board:tech'));
    });
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/chat-images/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="100%" height="100%" fill="#456"/></svg>' });
    if (route.request().method() === 'POST' && url.pathname === '/api/board-images') return route.fulfill({ status: 201, contentType: 'application/json', body: '{"id":"upload-1"}' });
    const later = Number(url.searchParams.get('after') || 0) > 0;
    const body = answer(url, state.me === undefined ? me : state.me, state);
    if (later && state.hold) await state.hold;
    if (later && state.broken) return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }).catch(() => undefined);
    const status = body === undefined ? 404 : body === null ? 401 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return page;
}

const OPENER = '#thread-search-open';
const FIELD = '#phone-thread-search';
const visit = async (page, name = 'one', board = 'tech') => {
  await page.goto(`${BASE}/board/${board}`);
  await page.locator('#phone-board-list a').first().waitFor();
  await page.locator(`#phone-board-list a[href$="/${name}"]`).tap();
  await page.locator('[data-post]').first().waitFor();
  await page.locator('#user-drawer-open').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await wait(200);
};
const seen = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const at = document.querySelector(selector)?.getBoundingClientRect();
      return at ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom, width: at.width, height: at.height, middle: (at.top + at.bottom) / 2 } : null;
    };
    const reach = (selector) => {
      const el = document.querySelector(selector);
      const at = el?.getBoundingClientRect();
      const [x, y] = at ? [(at.left + at.right) / 2, (at.top + at.bottom) / 2] : [];
      return !!at && [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => el.contains(document.elementFromPoint(x + dx, y + dy)));
    };
    const thread = document.querySelector('#thread');
    const found = document.querySelector('#thread-found');
    const lit = document.querySelector('[data-lit]')?.getBoundingClientRect();
    const pane = thread?.getBoundingClientRect();
    return {
      face: box('#user-drawer-open canvas') ?? box('#user-drawer-open'),
      you: box('#phone-you'),
      search: box('#thread-search-open'),
      pictures: box('#thread-pictures'),
      name: box('#phone-back'),
      close: box('#thread-search-close'),
      field: box('#phone-thread-search'),
      header: box('header'),
      reach: reach('#thread-search-open') || reach('#thread-search-close'),
      words: document.querySelector('#phone-thread-search')?.value ?? null,
      on: document.activeElement?.id,
      found: found && [...found.querySelectorAll('[data-found-post]')].map((row) => Number(row.dataset.foundPost)),
      marks: found && [...new Set([...found.querySelectorAll('mark')].map((mark) => mark.textContent))],
      foundTop: found?.scrollTop,
      busy: found?.getAttribute('aria-busy'),
      none: document.querySelector('#thread-found-none')?.textContent ?? null,
      top: thread?.scrollTop,
      hidden: thread ? getComputedStyle(thread).visibility : null,
      pane: pane?.height,
      picked: document.querySelectorAll('#reply-tray [data-attach-tile]').length,
      replying: !!document.querySelector('#chat-replying'),
      posts: document.querySelectorAll('[data-post]').length,
      lit: document.querySelector('[data-lit]')?.dataset.post ?? null,
      litShown: !!lit && lit.top >= pane.top - 1 && lit.bottom <= pane.bottom + 1,
      reply: document.querySelector('#reply-text')?.innerText ?? document.querySelector('#reply-text')?.value,
      wide: document.documentElement.scrollWidth - innerWidth,
      path: location.pathname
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
const start = async (page, words) => {
  await page.locator(OPENER).tap();
  await until(page, (now) => now.on === 'phone-thread-search', 'the field has no focus');
  if (words) await page.keyboard.type(words);
};
const finds = (page, ids, what = 'the found posts') => until(page, (now) => now.found?.join() === ids.join() && now.busy === 'false', what);
const scrollTo = async (page, selector, top) => {
  await page.evaluate(([to, at]) => (document.querySelector(to).scrollTop = at), [selector, top]);
  await wait(200);
};
const shoot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const IN_ONE = [1, 5, 22, 33];
const closed = (top) => (now) => now.words === null && !now.found && now.hidden === 'visible' && now.top === top && now.path === '/board/tech/one';

const WAYS = {
  'the arrow': (page) => page.locator('#thread-search-close').tap(),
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
          const page = await open({ width, me });
          for (const [name, board] of [['one', 'tech'], ['one', LONG], ['other', LONG]]) {
            await visit(page, name, board);
            const before = await until(page, (now) => !!now.pictures === (name === 'one') && now.search, 'the buttons');
            expect(before.search.width === 36 && before.search.height === 36 && before.you.left - before.search.right === 4, `the button is at ${JSON.stringify(before.search)}`);
            expect(!before.pictures || before.search.left - before.pictures.right === 8, 'the pictures button is not left of it');
            expect(Math.abs(before.search.middle - before.face.middle) < 0.3 && before.reach, 'not on the line of the picture, or less than 44 to press');
            expect(before.name.right <= (before.pictures ?? before.search).left && before.wide <= 0, 'the name runs into the buttons');
            await start(page);
            const now = await seen(page);
            expect(JSON.stringify([now.you, now.face, now.header, now.top]) === JSON.stringify([before.you, before.face, before.header, before.top]), 'the page moved');
            expect(now.close.left === 0 && now.reach && now.field.left === 44 && now.field.right === now.you.left - 4, `the field is at ${JSON.stringify(now.field)}`);
            expect(!now.search && !now.pictures && !now.name && !now.found && now.hidden === 'visible' && now.wide <= 0, 'an empty search changed the thread');
          }
        }
      ])
    )
  ),
  ...Object.fromEntries(
    Object.entries(WAYS).map(([name, close]) => [
      `${name} closes the search, the thread in its place and the reply still there`,
      async (open) => {
        const page = await open();
        await visit(page);
        await page.locator('#reply-text').tap();
        await page.keyboard.type('half a reply');
        await scrollTo(page, '#thread', 700);
        const top = (await seen(page)).top;
        const steps = await page.evaluate(() => history.length);
        for (const words of ['KEYBOARD', 'zzz', '']) {
          await start(page, words);
          if (words === 'KEYBOARD') await finds(page, IN_ONE);
          if (words === 'zzz') await until(page, (now) => now.none === 'no posts match', 'no match');
          await close(page);
          const now = await until(page, closed(top), `closed after "${words}"`);
          expect(now.on === 'thread-search-open' && now.reply.trim() === 'half a reply', `focus on ${now.on}, reply ${now.reply}`);
          await page.waitForFunction(() => !history.state?.mobileSheet);
          await wait(100);
        }
        expect((await page.evaluate(() => history.length)) === steps + 1, 'steps are left in the history');
        await page.evaluate(() => history.back());
        await page.locator('#phone-board-list').waitFor();
      }
    ])
  ),
  'every word counts, in any order, and a hidden word stays hidden': async (open) => {
    const page = await open();
    await visit(page);
    await start(page, 'k');
    expect(!(await seen(page)).found, 'one letter searches');
    await page.keyboard.type('eyboard');
    await until(page, (now) => now.found?.join() === IN_ONE.join() && now.marks.join() === 'keyboard,Keyboard', 'the marked words');
    await shoot(page, 'found');
    await page.keyboard.type(' quiet');
    await finds(page, [5]);
    await page.locator(FIELD).fill('one des');
    await finds(page, [1], 'the first post by its title');
    await page.locator(FIELD).fill('secretword');
    await until(page, (one) => one.none === 'no posts match', 'the hidden word');
    await page.locator(`${FIELD}-clear`).tap();
    await until(page, (one) => !one.found && one.words === '' && one.hidden === 'visible' && one.on === 'phone-thread-search', 'after the x');
  },
  'a found post closes the search and is lit in the thread, then back leaves': async (open) => {
    const page = await open();
    await visit(page);
    for (const id of [33, 5]) {
      await start(page, 'keyboard');
      await finds(page, IN_ONE);
      await page.locator(`[data-found-post="${id}"]`).tap();
      await until(page, (now) => now.words === null && !now.found && now.lit === String(id) && now.litShown, `not at ${id}`);
      await page.waitForFunction(() => !history.state?.mobileSheet);
      await wait(300);
      await until(page, (now) => now.lit === String(id) && now.litShown, `moved on from ${id}`);
    }
    await page.evaluate(() => history.back());
    await page.locator('#phone-board-list').waitFor();
  },
  'with the keyboard up: the thread at its end, a picked file and the post it answers stay, and a found post is on screen': async (open) => {
    const page = await open();
    await visit(page);
    await page.setInputFiles('#reply-image-file', { name: 'p.png', mimeType: 'image/png', buffer: PIXEL });
    await page.evaluate(() => document.querySelector('#p38 [data-line-actions] button[aria-label="reply"]').click());
    await until(page, (now) => now.picked === 1 && now.replying, 'the picked file and the reply');
    await wait(800);
    await scrollTo(page, '#thread', 99999);
    const before = await seen(page);
    const keyboard = (to) => page.evaluate((height) => window.keyboardAt(height), to);
    for (const pick of [false, true]) {
      await start(page);
      await keyboard(420);
      await until(page, (now) => now.pane < before.pane - 200, 'the keyboard is not up');
      await page.keyboard.type('keyboard');
      await finds(page, IN_ONE);
      if (pick) await page.locator('[data-found-post="22"]').tap();
      else await page.locator('#thread-search-close').tap();
      await keyboard(null);
      const now = await until(page, (one) => one.words === null && one.pane === before.pane && (!pick || (one.lit === '22' && one.litShown)), 'closed');
      expect(now.picked === 1 && now.replying, 'the picked file or the reply is gone');
      await wait(200);
      const top = (await seen(page)).top;
      expect(pick || Math.abs(top - before.top) < 1, `the thread went from ${before.top} to ${top}`);
    }
  },
  'posts that are not loaded yet are searched too, and only once it is needed': async (open) => {
    let go;
    const state = { hold: new Promise((done) => (go = done)) };
    const page = await open({ state });
    await visit(page, 'many');
    await start(page);
    await wait(200);
    expect(state.asked.every((after) => after === 0), `asked for ${state.asked} before a word`);
    await page.keyboard.type('keyboard');
    await until(page, (now) => now.found?.join() === IN_ONE.join() && now.busy === 'true' && now.none === null, 'the loaded ones first');
    go();
    await finds(page, [...IN_ONE, 47, 70]);
    expect(state.asked.filter((after) => after > 0).length === 1, `asked for ${state.asked}`);
    await page.locator('[data-found-post="70"]').tap();
    await until(page, (now) => now.lit === '70' && now.litShown, 'not at 70');
  },
  'a part that does not load says so, and try again goes on': async (open) => {
    const state = { broken: true };
    const page = await open({ state });
    await visit(page, 'many');
    await start(page, 'second hand');
    await page.locator('#more-failed').waitFor();
    expect((await seen(page)).none === null, 'it says nothing was found');
    state.broken = false;
    await page.locator('#more-failed button', { hasText: 'try again' }).tap();
    await finds(page, [47]);
  },
  'a live post joins at the end and moves nothing': async (open) => {
    const state = {};
    const page = await open({ state });
    await visit(page);
    for (const end = Date.now() + 8000; !state.live && Date.now() < end; ) await wait(50);
    await start(page, 'desks');
    await until(page, (now) => now.found?.length > 30, 'the found posts');
    await scrollTo(page, '#thread-found', 900);
    const before = await seen(page);
    const on = { board: 'tech', slug: 'one' };
    state.push({ type: 'board_post', ...on, post: post(80, { text: 'one more about desks' }), closed: false });
    state.push({ type: 'board_post', ...on, post: post(81, { text: 'not this one' }), closed: false });
    const now = await until(page, (one) => one.found?.at(-1) === 80 && one.posts === before.posts + 2, 'the live post');
    expect(now.foundTop === before.foundTop && now.found.length === before.found.length + 1, 'the list moved');
    state.push({ type: 'board_post_removed', ...on, postId: 80, images: 0 });
    await until(page, (one) => one.found?.length === before.found.length, 'the removed post');
  },
  'another thread and a turned phone': async (open) => {
    const page = await open();
    await visit(page);
    await start(page, 'keyboard');
    await finds(page, IN_ONE);
    await page.setViewportSize({ width: 844, height: 390 });
    await until(page, (now) => !now.found && !now.words && now.hidden === 'visible' && !now.search, 'the computer layout');
    await page.setViewportSize({ width: 390, height: 760 });
    await finds(page, IN_ONE, 'turned back');
    await page.evaluate(() => history.back());
    await until(page, (now) => now.words === null, 'closed');
    await start(page, 'keyboard');
    await finds(page, IN_ONE);
    await page.evaluate(() => history.go(-2));
    await page.locator('#phone-board-list a[href$="/other"]').tap();
    await until(page, (now) => now.path.endsWith('/other') && now.posts === 5 && now.search && now.words === null, 'the other thread');
    await page.evaluate(() => history.back());
    await page.locator('#phone-board-list a[href$="/one"]').tap();
    await until(page, (now) => now.path.endsWith('/one') && now.posts === 40 && now.search && now.words === null, 'the first thread again');
  },
  'the account sheet over the search closes first': async (open) => {
    const page = await open();
    await visit(page);
    await start(page, 'keyboard');
    await finds(page, IN_ONE);
    await page.locator('#user-drawer-open').tap();
    await page.locator('[data-drawer-open]').waitFor();
    await wait(300);
    await page.evaluate(() => history.back());
    await page.locator('[data-drawer-open]').waitFor({ state: 'detached' });
    await wait(300);
    await finds(page, IN_ONE, 'the results under the sheet');
    await page.evaluate(() => history.back());
    await until(page, closed(0), 'closed');
  },
  'logging out empties the search': async (open) => {
    const state = {};
    const page = await open({ state });
    await visit(page);
    await start(page, 'keyboard');
    await finds(page, IN_ONE);
    await page.locator('#user-drawer-open').tap();
    await page.locator('[data-drawer-open]').waitFor();
    state.me = null;
    await page.locator('[data-drawer-open] >> text=log out').first().tap();
    await until(page, (now) => now.words === null && !now.found && now.path === '/board/tech/one', 'the words are still there');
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
            await run(async (options) => {
              const page = await open(browser, options);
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
