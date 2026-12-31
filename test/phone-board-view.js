const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const SHOTS = process.env.SHOTS;
const CUT_OFF = /(due to access control checks|Importing a module script failed)\.$/;
const NOW = Date.now();
const VIEWS = ['rows', 'cards', 'columns'];
const KEY = 'boards:phone-view';
const COUNT = 60;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const boards = ['random', 'tech'].map((slug) => ({ slug, title: slug, hue: 120, slots: 100, threads: COUNT, posts: 500, images: 40, archived: 120, category: 'main' }));
const REPLIES = (i) => (i * 37) % 101;
const AGE = (i) => (i * 53) % 211;
const card = (board, i) => ({
  slug: `t${i}`, board, subject: i % 5 ? `thread number ${i}` : `rotten thread number ${i} with a longer title that needs two lines`, opNum: i + 1, opName: null,
  createdAt: NOW - AGE(i) * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: REPLIES(i), images: 1, views: 9, sticky: i === 0, closed: i === 1, sunk: false, video: i === 2,
  excerpt: 'some words of the first post\nand one more line', opText: many(1 + (i % 4), (n) => `line ${n} of the first post, long enough to be cut on a small phone in one of the displays`).join('\n'), thumb: i % 4 === 3 ? null : `/api/chat-images/p${i}`, last: []
});
const picture = (path) => `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="hsl(${(Number(path.match(/\d+/)) * 47) % 360} 50% 45%)"/></svg>`;

function answer(p, search, count, words) {
  const at = new URLSearchParams(search).get('cursor');
  const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
  const board = boards.find((one) => one.slug === slug);
  const page = (from, size, all, first) => ({ board, threads: many(Math.min(size, all - from), (i) => card(slug, first + from + i)), next: from + size < all ? String(from + size) : null });
  if (p === '/api/boards') return { boards, totals: { threads: 120, posts: 50, images: 0, archived: 120 }, at: NOW };
  if (board && rest === 'threads') return page(Number(at ?? 0), 25, count, 0);
  if (board && rest === 'archive') return page(Number(at ?? 0), 50, 120, 200);
  if (board && /^threads\/t\d+$/.test(rest)) return { board, thread: { subject: 'a thread', archived: false, closed: false, replies: 0, views: 9, posts: [{ id: 1, text: 'a post', at: NOW, op: true, images: [], audio: null, file: null, reply: null }], hasMoreAfter: false } };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/me/threads') return { posted: [], opened: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words, hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { path = '/board/random', width = 390, height = 760, view, shape, text, held, count = COUNT, computer = false, scale = 3, old = false } = {}) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...(computer ? {} : phone), viewport: { width, height }, deviceScaleFactor: computer ? 1 : scale, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    ([key, look, round, size]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      if (sessionStorage.getItem('zz-set')) return;
      sessionStorage.setItem('zz-set', '1');
      if (look) localStorage.setItem(key, look);
      if (round) localStorage.setItem('settings.shape', JSON.stringify(round));
      if (size) localStorage.setItem('settings.textSize', JSON.stringify(size));
    },
    [KEY, view, shape, text]
  );
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const pictures = [];
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    if (p.startsWith('/api/chat-images/')) {
      pictures.push(p + search);
      if (old && search === '?thumb=816') return route.fulfill({ status: 400, body: '' }).catch(() => undefined);
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: picture(p) }).catch(() => undefined);
    }
    if (held && p.startsWith('/api/boards')) await held(p);
    const body = answer(p, search, count, []);
    const status = p === '/api/me' ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.pictures = pictures;
  page.engine = browser.browserType().name();
  page.faults = [];
  let leaving = false;
  page.on('framenavigated', () => (leaving = false));
  page.on('pageerror', (e) => (leaving && CUT_OFF.test(e.message)) || page.faults.push(e.message));
  page.again = async () => {
    leaving = true;
    await page.reload();
  };
  await page.goto(BASE + path);
  if (computer) await page.locator('#board-threads a').first().waitFor();
  else if (!held) await page.locator('#phone-board-list a').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

const read = (page) =>
  page.evaluate(() => {
    const at = (el) => {
      if (!el) return null;
      const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
      return { left, top, right, bottom, width, height };
    };
    const box = (selector) => at(document.querySelector(selector));
    const reach = (selector) => {
      const el = document.querySelector(selector);
      const one = at(el);
      return !!one && [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => el.contains(document.elementFromPoint((one.left + one.right) / 2 + dx, (one.top + one.bottom) / 2 + dy)));
    };
    const list = document.querySelector('#phone-board-list');
    const pane = document.querySelector('#phone-board');
    const edge = pane?.getBoundingClientRect().top;
    const rows = [...(list?.children ?? [])];
    const slug = (row) => row?.querySelector('a').getAttribute('href').split('/').pop();
    const name = document.querySelector('#board-title');
    return {
      plus: box('#board-new-thread'),
      view: box('#board-view'),
      search: box('#board-search-open'),
      you: box('#phone-you'),
      name: at(name),
      cut: !!name && name.scrollWidth > name.clientWidth,
      reach: ['#board-new-thread', '#board-view', '#board-search-open'].filter(reach).length,
      on: !!document.querySelector('#board-view-on'),
      off: document.querySelector('#board-view')?.disabled,
      menu: box('#board-view-menu'),
      shows: list?.dataset.view,
      slugs: rows.map(slug),
      first: slug(rows.find((row) => row.getBoundingClientRect().bottom > edge + 1)),
      start: at(rows[0]),
      across: new Set(rows.slice(0, 4).map((row) => row.getBoundingClientRect().left)).size,
      top: pane?.scrollTop,
      pane: at(pane),
      kept: localStorage.getItem('boards:phone-view'),
      desk: localStorage.getItem('boards:view'),
      tiles: [...document.querySelectorAll('#board-view-menu [aria-label=display] [role=radio]')].map((el) => ({ ...at(el), word: el.textContent, picked: el.getAttribute('aria-checked') === 'true', edge: getComputedStyle(el).borderTopColor, select: getComputedStyle(el).webkitUserSelect, cut: [...el.children].some((part) => part.scrollWidth > el.clientWidth) })),
      count: document.querySelector('#board-view-count')?.textContent,
      wide: document.documentElement.scrollWidth - innerWidth,
      path: location.pathname
    };
  });
const until = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 8000; Date.now() < end; await wait(50)) {
    now = await read(page);
    if (good(now)) return now;
  }
  throw new Error(`${what}: ${JSON.stringify({ ...now, slugs: now.slugs.slice(0, 5) })}`);
};
const menu = async (page) => {
  await page.locator('#board-view').tap();
  return until(page, (now) => now.menu, 'the menu does not open');
};
const pick = async (page, view) => {
  await page.locator(`#board-view-${view}`).tap();
  return until(page, (now) => now.shows === view && now.menu, `${view} is not shown with the menu open`);
};
const shut = async (page) => {
  await page.keyboard.press('Escape');
  await until(page, (now) => !now.menu, 'escape does not close the menu');
  await wait(550);
};
const scrollTo = async (page, top) => {
  await page.evaluate((to) => (document.querySelector('#phone-board').scrollTop = to), top);
  await wait(200);
};
const shot = async (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${page.engine}-${name}.png` });
const near = (a, b, by = 0.6) => Math.abs(a - b) <= by;

const TESTS = {
  ...Object.fromEntries(
    [
      [320, 640],
      [375, 667],
      [390, 760],
      [430, 850],
      [667, 375]
    ].flatMap(([width, height]) =>
      ['block', 'bubble'].flatMap((shape) =>
        [100, 125].map((text) => [
          `${width} wide, ${shape}, text ${text}: the button is one of the row, and the menu fits`,
          async (start) => {
            for (const archive of [false, true]) {
              const page = await start({ width, height, shape, text, path: `/board/random${archive ? '/archive' : ''}` });
              const now = await read(page);
              const row = [...(archive ? [] : [now.plus]), now.view, now.search];
              const gap = Math.min((8 * text) / 100, width / 40);
              expect(!!now.plus !== archive, 'the + is on the wrong page');
              for (const [i, one] of row.entries()) {
                expect(near(one.top, now.search.top) && near(one.width, now.search.width) && near(one.height, now.search.height), `another size or line: ${JSON.stringify(row)}`);
                if (i) expect(near(one.left - row[i - 1].right, gap), `${one.left - row[i - 1].right}px apart`);
              }
              expect(now.reach === row.length, `${now.reach} of ${row.length} buttons can be hit`);
              expect(now.name.right <= row[0].left && now.wide <= 0, `the name ends at ${now.name.right}`);
              if (text === 100 && !archive) expect(!now.cut, `/random/ is cut to ${now.name.width}px`);
              if (!archive) expect(now.name.width >= 55, `only ${now.name.width}px for the name`);
              const opened = await menu(page);
              const { tiles } = opened;
              expect(opened.menu.top >= now.view.bottom && opened.menu.bottom <= height && opened.menu.left >= 0 && opened.menu.right <= width, `the menu is out of the page: ${JSON.stringify(opened.menu)}`);
              expect(tiles.map((one) => one.word).join() === 'rows,cards,two columns', `the names are ${tiles.map((one) => one.word)}`);
              for (const one of tiles) expect(one.width >= 44 && one.height >= 44 && near(one.top, tiles[0].top) && near(one.height, tiles[0].height) && one.select === 'none' && !one.cut, `a tile: ${JSON.stringify(one)}`);
              expect(tiles.map((one) => one.picked).join() === 'true,false,false' && tiles[0].edge !== tiles[1].edge && tiles[1].edge === tiles[2].edge, 'rows is not the picked one');
              await shot(page, `menu-${width}-${shape}-${text}${archive ? '-archive' : ''}`);
            }
          }
        ])
      )
    )
  ),
  'the menu stays above the keyboard while a word is typed': async (start) => {
    for (const [width, height, keyboard] of [[320, 568, 260], [390, 760, 330], [667, 375, 180]]) {
      const page = await start({ width, height, text: 125 });
      await menu(page);
      await page.locator('#board-view-word').tap();
      await page.setViewportSize({ width, height: height - keyboard });
      await wait(400);
      await page.keyboard.type('rot');
      const now = await read(page);
      const field = await page.locator('#board-view-word').boundingBox();
      expect(now.menu.top >= 0 && now.menu.bottom <= height - keyboard, `${width}: the menu ends at ${now.menu.bottom} of ${height - keyboard}`);
      expect(field.y >= now.menu.top && field.y + field.height <= now.menu.bottom, `${width}: the field is at ${field.y}, the menu at ${JSON.stringify(now.menu)}`);
      await shot(page, `keyboard-${width}`);
    }
  },
  'the button is off until the board is there, and nothing in the header moves': async (start) => {
    const doors = {};
    const opened = { list: new Promise((done) => (doors.list = done)), threads: new Promise((done) => (doors.threads = done)) };
    const page = await start({ held: (p) => opened[p === '/api/boards' ? 'list' : 'threads'] });
    await page.locator('#board-view').waitFor();
    const before = await read(page);
    expect(before.off, 'the button is on');
    doors.list();
    const named = await until(page, (now) => now.name, 'no name');
    expect(!named.off && named.view.left === before.view.left && named.search.left === before.search.left, 'the header moved');
    await menu(page);
    doors.threads();
    await until(page, (now) => now.count === `${COUNT} of ${COUNT} threads`, 'no count');
  },
  'a display is changed behind the open menu and remembered for phones only': async (start) => {
    const page = await start();
    await menu(page);
    for (const view of ['cards', 'columns', 'rows', 'columns']) {
      const now = await pick(page, view);
      expect(now.kept === (view === 'rows' ? null : view) && now.desk === null, `kept: ${now.kept}, for the computer ${now.desk}`);
      expect(now.across === (view === 'columns' ? 2 : 1) && now.wide <= 0, `${view}: ${now.across} next to each other`);
      expect(now.tiles.filter((one) => one.picked).length === 1 && now.tiles[VIEWS.indexOf(view)].picked, `${view} is not the picked one`);
    }
    await page.again();
    await until(page, (now) => now.shows === 'columns' && !now.menu, 'the display is forgotten');
    const wide = await start({ width: 1280, height: 800, view: 'cards', computer: true });
    expect((await wide.locator('#board-catalog').count()) === 1, 'the computer shows no catalog');
    await wide.evaluate(() => localStorage.setItem('boards:view', 'list'));
    await wide.setViewportSize({ width: 390, height: 760 });
    await until(wide, (now) => now.shows === 'cards', 'the choice of the computer changed the phone');
  },
  'the keys 1, 2 and 3 and the arrows work in the menu': async (start) => {
    const page = await start();
    await menu(page);
    for (const [i, view] of VIEWS.entries()) {
      await page.keyboard.press(String(i + 1));
      await until(page, (now) => now.shows === view && now.menu, `${i + 1} is not ${view}`);
    }
    await page.locator('#board-view-rows').focus();
    await page.keyboard.press('ArrowLeft');
    expect((await page.evaluate(() => document.activeElement.id)) === 'board-view-columns', 'left of the first is not the last');
    await page.keyboard.press('Enter');
    await until(page, (now) => now.shows === 'columns', 'enter picks nothing');
  },
  ...Object.fromEntries(
    VIEWS.map((view) => [
      `${view}: marks, small pictures near the screen only, and no empty picture on a card`,
      async (start) => {
        const page = await start({ view });
        await wait(500);
        const side = { rows: 160, cards: 816, columns: 320 }[view];
        expect(page.pictures.length > 0 && page.pictures.every((src) => src.endsWith(`?thumb=${side}`)), `asked for ${page.pictures.filter((src) => !src.endsWith(`?thumb=${side}`))}`);
        if (view !== 'rows') expect(page.pictures.length < 40, `${page.pictures.length} pictures were asked for at the top`);
        const marks = await page.evaluate(() => {
          const rows = [...document.querySelector('#phone-board-list').children];
          return { pin: !!rows[0].querySelector('[aria-label=pinned]'), lock: !!rows[1].querySelector('[aria-label=locked]'), play: !!rows[2].querySelector('[data-play-mark]'), bare: rows[3].getBoundingClientRect().height, full: rows[2].getBoundingClientRect().height, moves: document.getAnimations().length };
        });
        expect(marks.pin && marks.lock && marks.play, `marks: ${JSON.stringify(marks)}`);
        if (view === 'cards') expect(marks.full - marks.bare > 150, `a card without a picture is ${marks.bare}px, one with is ${marks.full}px`);
        expect(marks.moves === 0, `${marks.moves} things move`);
        await shot(page, `board-${view}`);
      }
    ])
  ),
  'a card loads the small picture on a coarser screen and where the large one is refused': async (start) => {
    for (const scale of [1, 2]) {
      const page = await start({ view: 'cards', scale });
      await wait(500);
      expect(page.pictures.length > 0 && page.pictures.every((src) => src.endsWith('?thumb=320')), `at ${scale}: ${page.pictures}`);
    }
    const page = await start({ view: 'cards', old: true });
    await page.waitForFunction(() => {
      const img = document.querySelector('#phone-board-list img');
      return img?.complete && img.naturalWidth > 0 && img.src.endsWith('?thumb=320');
    });
    const first = page.pictures.filter((src) => src.includes('/p0?'));
    expect(first.join() === '/api/chat-images/p0?thumb=816,/api/chat-images/p0?thumb=320', `the first card asked for ${first}`);
  },
  'a change of display stays at the thread at the top': async (start) => {
    const page = await start({ view: 'rows' });
    await menu(page);
    for (const view of ['cards', 'columns', 'rows']) expect((await pick(page, view)).top === 0, `${view}: the top is left`);
    await scrollTo(page, 88 * 21 + 30);
    const { first } = await read(page);
    for (const view of ['cards', 'columns', 'cards', 'rows', 'columns', 'rows']) {
      const now = await pick(page, view);
      const pair = view === 'columns' ? now.slugs[now.slugs.indexOf(now.first) + 1] : null;
      expect(now.first === first || pair === first, `${view}: ${now.first} is at the top, not ${first}`);
    }
    await wait(300);
    expect((await read(page)).first === first, 'the place moved on by itself');
  },
  ...Object.fromEntries(
    VIEWS.map((view) => [
      `${view}: a thread and back, and a reload, keep the place`,
      async (start) => {
        const page = await start({ view });
        await scrollTo(page, 1777);
        const before = await read(page);
        await page.evaluate((slug) => document.querySelector(`#phone-board-list a[href$="/${slug}"]`).click(), before.first);
        await page.locator('[data-post]').first().waitFor();
        await page.goBack();
        await until(page, (now) => now.top === before.top && now.first === before.first, `not back at ${before.top}`);
        await page.again();
        await until(page, (now) => now.top === before.top && now.first === before.first, `after a reload not at ${before.top}`);
        expect(page.faults.length === 0, page.faults.join());
      }
    ])
  ),
  'a phone turned on its side stays at its thread': async (start) => {
    for (const view of ['cards', 'columns']) {
      const page = await start({ view, width: 375, height: 667 });
      await scrollTo(page, 2600);
      const { first } = await read(page);
      const beside = (now) => now.first === first || (view === 'columns' && now.slugs[now.slugs.indexOf(now.first) + 1] === first);
      for (const [width, height] of [[667, 375], [375, 667]]) {
        await page.setViewportSize({ width, height });
        await wait(400);
        const now = await read(page);
        expect(beside(now), `${view} ${width}: ${now.first} is at the top, not ${first}`);
      }
    }
  },
  'a sort is right for the whole board and starts at the top': async (start) => {
    const page = await start({ view: 'cards' });
    await scrollTo(page, 3000);
    await menu(page);
    for (const [sort, by] of [['new', (i) => -AGE(i)], ['replies', REPLIES]]) {
      await page.locator(`#board-view-sort-${sort}`).tap();
      const want = [0, ...many(COUNT - 1, (i) => i + 1).sort((a, b) => by(b) - by(a))].map((i) => `t${i}`).join();
      const now = await until(page, (now) => now.slugs.join() === want, `${sort} is in another order`);
      expect(now.top === 0 && now.on, `${sort}: at ${now.top}, the dot is ${now.on}`);
    }
    await page.locator('#board-view-reset').tap();
    const back = await until(page, (now) => now.slugs.join() === many(COUNT, (i) => `t${i}`).join(), 'reset does not bring the order back');
    expect(!back.on && back.shows === 'cards', 'the dot stays, or the display went too');
  },
  'the archive is sorted as a whole': async (start) => {
    const page = await start({ path: '/board/random/archive', view: 'columns' });
    expect((await read(page)).slugs.length === 50, 'the archive is there at once');
    await menu(page);
    await page.locator('#board-view-sort-replies').tap();
    const want = many(120, (i) => 200 + i).sort((a, b) => REPLIES(b) - REPLIES(a)).map(REPLIES).join();
    const now = await until(page, (now) => now.slugs.length === 120, 'not all of the archive came');
    expect(now.slugs.map((slug) => REPLIES(Number(slug.slice(1)))).join() === want && now.count === '120 of 120 threads', `another order, ${now.count}`);
  },
  ...Object.fromEntries(
    VIEWS.map((view) => [
      `${view}: the archive loads more on scrolling`,
      async (start) => {
        const page = await start({ path: '/board/random/archive', view });
        for (const count of [100, 120]) {
          await page.evaluate(() => (document.querySelector('#phone-board').scrollTop = 1e6));
          await until(page, (now) => now.slugs.length === count, `not ${count} threads`);
        }
      }
    ])
  ),
  'a hidden word takes its threads out, and a remove brings them back': async (start) => {
    for (const view of VIEWS) {
      const page = await start({ view });
      await scrollTo(page, 88 * 20 + 40);
      await menu(page);
      await page.locator('#board-view-word').fill('rotten');
      await page.keyboard.press('Enter');
      const now = await until(page, (now) => now.slugs.length === (COUNT * 4) / 5, `${view}: rotten threads are still there`);
      expect(now.slugs.every((slug) => Number(slug.slice(1)) % 5) && now.on && now.count === '48 of 60 threads', `${view}: ${now.count}`);
      await page.locator('[aria-label="remove rotten"]').tap();
      await until(page, (now) => now.slugs.length === COUNT && !now.on, `${view}: the threads do not come back`);
    }
  },
  'the bones have the shape of the display, and the threads take their place': async (start) => {
    for (const view of VIEWS) {
      const doors = {};
      const opened = { list: new Promise((done) => (doors.list = done)), threads: new Promise((done) => (doors.threads = done)) };
      const page = await start({ view, held: (p) => opened[p === '/api/boards' ? 'list' : 'threads'] });
      const bones = () =>
        page.evaluate((columns) => {
          const grid = document.querySelector('#board-skeleton-grid');
          const all = [...(grid.children.length === 1 ? grid.firstElementChild : grid).children].slice(0, 2).map((el) => el.getBoundingClientRect());
          const bone = grid.querySelector('.animate-pulse, [aria-hidden]').getBoundingClientRect();
          return { left: all[0].left, top: all[0].top, width: all[0].width, beside: all[1].top === all[0].top, picture: [bone.width, bone.height].map(Math.round).join() };
        });
      await page.locator('#board-skeleton-grid').waitFor();
      const early = await bones();
      await shot(page, `bones-${view}`);
      doors.list();
      await until(page, (now) => now.name && !now.off, 'no board');
      const late = await bones();
      doors.threads();
      const now = await until(page, (now) => now.start, 'no threads');
      const real = await page.evaluate(() => {
        const { width, height } = document.querySelector('#phone-board-list img').parentElement.parentElement.getBoundingClientRect();
        return [width, height].map(Math.round).join();
      });
      expect(JSON.stringify(early) === JSON.stringify(late), `${view}: the bones moved: ${JSON.stringify(early)} ${JSON.stringify(late)}`);
      expect(now.start.left === early.left && now.start.top === early.top && near(now.start.width, early.width) && early.beside === (view === 'columns'), `${view}: bones ${JSON.stringify(early)}, threads ${JSON.stringify(now.start)}`);
      const [w, h, W, H] = `${early.picture},${real}`.split(',').map(Number);
      expect(Math.abs(w - W) <= 2 && Math.abs(h - H) <= 2, `${view}: a picture bone is ${early.picture}, a picture ${real}`);
    }
  },
  'a tap beside the menu only closes it, and phone back closes it first': async (start) => {
    const page = await start({ view: 'cards' });
    const { menu: box } = await menu(page);
    await page.touchscreen.tap(195, box.bottom + 60);
    await until(page, (now) => !now.menu, 'the tap does not close the menu');
    await wait(550);
    expect((await read(page)).path === '/board/random', 'the tap opened a thread');
    await page.touchscreen.tap(195, box.bottom + 60);
    await page.locator('[data-post]').first().waitFor();
    await page.goBack();
    await until(page, (now) => now.shows === 'cards', 'the board is not back');
    await wait(550);
    await menu(page);
    await page.evaluate(() => history.back());
    const now = await until(page, (now) => !now.menu, 'back does not close the menu');
    expect(now.path === '/board/random' && now.shows === 'cards', 'back left the board');
  },
  'the search opens over every display and gives the place back': async (start) => {
    for (const view of VIEWS) {
      const page = await start({ view });
      await scrollTo(page, 1500);
      const { top } = await read(page);
      await menu(page);
      await shut(page);
      await page.locator('#board-search-open').tap();
      await page.locator('#phone-board-search').waitFor();
      await page.locator('#board-search-close').tap();
      await until(page, (now) => now.top === top && now.view && now.shows === view, `${view}: not at ${top}`);
    }
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const left = Object.entries(TESTS).filter(([name]) => ONLY.test(name));
    const lane = async () => {
      for (let next = left.shift(); next; next = left.shift()) {
        const [name, run] = next;
        const pages = [];
        try {
          await run(async (where) => {
            const page = await open(browser, where);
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
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
