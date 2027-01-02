const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const SHAPES = ['block', 'soft', 'bubble'];
const WIDTHS = [768, 900, 1024, 1280, 1440, 1920];
const LONG = 'a-board-with-a-very-long-name-that-never-fits-in-any-header-there-is';
const GAP = 8;
const UNDER = 24;
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const boards = ['tech', LONG].map((slug) => ({ slug, title: slug, hue: 120, slots: 100, threads: 12, posts: 50, images: 0, archived: 3, category: 'main' }));
const cards = (board, n) =>
  Array.from({ length: n }, (_, i) => ({
    slug: `t${i}`, board, subject: `thread ${i}`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 0, views: 9, sticky: false, sunk: false,
    excerpt: 'a few words', opText: 'a few words', thumb: null, last: []
  }));

function answer(p, count) {
  const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
  const board = boards.find((one) => one.slug === slug);
  if (p === '/api/boards') return { boards, totals: { threads: 12, posts: 50, images: 0, archived: 3 }, at: NOW };
  if (board && rest === 'threads') return { board, threads: cards(slug, count), next: null };
  if (board && rest === 'archive') return { board, threads: cards(slug, 3), next: null };
  if (board && /^threads\/t\d+$/.test(rest)) return { board, thread: { subject: 'a thread', archived: false, closed: false, replies: 0, views: 9, posts: [{ id: 1, text: 'a post', at: NOW, op: true, images: [], audio: null, file: null, reply: null }], hasMoreAfter: false } };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { path = '/board/tech', count = 12, width = 1280, height = 800, shape, list = false, held, me, touch = false } = {}) {
  const wide = width === 768 && browser.browserType().name() === 'webkit' ? 784 : width;
  const context = await browser.newContext({ viewport: { width: wide, height }, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: touch, isMobile: touch });
  await context.addInitScript(
    ([look, rows]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      if (look) localStorage.setItem('settings.shape', JSON.stringify(look));
      if (rows) localStorage.setItem('boards:view', 'list');
    },
    [shape, list]
  );
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (held && p.startsWith('/api/boards')) await held(p);
    const body = p === '/api/me' && me ? me : answer(p, count);
    const status = p === '/api/me' && !me ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(BASE + path);
  await page.locator(held ? '#board-tools #board-new-thread' : path.includes('/t0') ? '#reply-as' : '#board-threads').waitFor();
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
    const box = (id) => at(document.getElementById(id));
    const css = (id) => getComputedStyle(document.getElementById(id));
    const plus = document.getElementById('board-new-thread');
    const scroller = document.querySelector('[data-desk-scroll]');
    const name = document.querySelector('#board-title span span');
    return {
      view: box('board-view'),
      plus: box('board-new-thread'),
      field: box('desk-search-box'),
      bell: box('notifications'),
      header: at(document.querySelector('main header')),
      name: at(document.getElementById('board-title')),
      cut: !!name && name.scrollWidth > name.clientWidth,
      chip: box('desk-search-chip'),
      threads: box('board-threads'),
      top: scroller?.scrollTop,
      radius: [css('board-new-thread').borderTopLeftRadius, css('board-view').borderTopLeftRadius],
      fill: css('board-new-thread').backgroundColor,
      edge: css('board-new-thread').borderTopColor,
      label: plus.getAttribute('aria-label'),
      words: plus.textContent,
      wide: document.documentElement.scrollWidth > innerWidth
    };
  });
const ROW = ['view', 'plus', 'field', 'bell'];
const spots = (now) => JSON.stringify(ROW.map((key) => now[key]));
const lined = (now, where) => {
  for (const [i, key] of ROW.entries()) {
    expect(now[key].top === now.bell.top && now[key].height === now.bell.height, `${where}: the ${key} is not in line with the bell: ${spots(now)}`);
    if (key !== 'field') expect(now[key].width === now.bell.width, `${where}: the ${key} is ${now[key].width}px wide`);
    if (i > 0) expect(Math.abs(now[key].left - now[ROW[i - 1]].right - GAP) < 0.01, `${where}: ${now[key].left - now[ROW[i - 1]].right}px before the ${key}`);
  }
  expect(now.name.right <= now.view.left && !now.wide, `${where}: the name ends at ${now.name.right}, the filter button starts at ${now.view.left}`);
};
const starts = (now, where) => expect(Math.abs(now.threads.top - now.header.bottom - UNDER) < 1, `${where}: the threads start ${now.threads.top - now.header.bottom}px under the header`);

const drag = (page, type, on = 'board-threads') =>
  page.evaluate(
    ([kind, id]) => {
      const data = new DataTransfer();
      data.items.add(new File(['words'], 'a.txt', { type: 'text/plain' }));
      document.getElementById(id).dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data }));
    },
    [type, on]
  );
const tab = (page, back = '') => page.keyboard.press(`${back}${process.platform === 'darwin' && page.context().browser().browserType().name() === 'webkit' ? 'Alt+' : ''}Tab`);

const MAYA = { id: '00000000-0000-0000-0000-000000000001', name: 'maya', renamed_at: null, has_password: true, held: [], oauth_verified: true };
const AS = '[role="tooltip"]';
const readAs = (page) =>
  page.evaluate(() => {
    const at = (el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const chip = document.getElementById('reply-as');
    const tip = document.querySelector('[role="tooltip"]');
    return {
      row: JSON.stringify(['reply-as', 'reply-attach', 'reply-text'].map((id) => at(document.getElementById(id)))),
      chip: at(chip),
      state: [chip.dataset.postAs, chip.disabled, chip.getAttribute('aria-label')].join(),
      tip: tip && { ...at(tip), words: tip.textContent, hidden: tip.getAttribute('aria-hidden') }
    };
  });
const saysPostAs = async (page, before, where) => {
  await page.locator(AS).waitFor();
  const now = await readAs(page);
  expect(now.tip.words === 'post as' && now.tip.hidden === 'true', `${where}: it says ${JSON.stringify(now.tip)}`);
  expect(now.tip.left >= 0 && now.tip.bottom <= now.chip.top, `${where}: it is at ${JSON.stringify(now)}`);
  expect(now.row === before.row && now.state === before.state, `${where}: the box changed: ${before.row} ${before.state} ${now.row} ${now.state}`);
};

const PLACES = { 'a board': {}, 'an empty board': { count: 0 }, 'three threads': { count: 3 }, 'the archive': { path: '/board/tech/archive' }, 'a list': { list: true }, 'a long name': { path: `/board/${LONG}` }, 'a long name in the archive': { path: `/board/${LONG}/archive` } };

const TESTS = {
  ...Object.fromEntries(
    Object.entries(PLACES).map(([name, where]) => [
      `${name}: filter, new thread, search and bell in one line at every width, and the threads right under the header`,
      async (start) => {
        const page = await start({ ...where, width: 1280 });
        for (const shape of ['block', 'bubble']) {
          await page.evaluate((next) => (next === 'block' ? delete document.documentElement.dataset.shape : (document.documentElement.dataset.shape = next)), shape);
          for (const width of WIDTHS) {
            const wide = width === 768 && page.context().browser().browserType().name() === 'webkit' ? 784 : width;
            await page.setViewportSize({ width: wide, height: 800 });
            await page.waitForTimeout(150);
            const now = await read(page);
            const at = `${shape} ${width}`;
            expect(now.label === 'new thread' && !now.words, `${at}: it says ${now.label} ${now.words}`);
            lined(now, at);
            const room = now.field.right - now.chip.right;
            expect(room >= 80, `${at}: ${room}px for the word search`);
            if (where.path?.includes(LONG) && width === 768) expect(now.cut, `${at}: the long name is not cut`);
            if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name.replaceAll(' ', '-')}-${shape}-${width}.png` });
          }
        }
      }
    ])
  ),
  ...Object.fromEntries(
    Object.entries(PLACES).map(([name, where]) => [
      `${name}: opens with the threads right under the header and the banner a scroll up`,
      async (start) => {
        for (const width of [768, 1440]) {
          const page = await start({ ...where, width });
          const now = await read(page);
          starts(now, `${width}`);
          expect(now.top > 150, `${width}: the banner is not above: ${now.top}`);
          await page.evaluate(() => (document.querySelector('[data-desk-scroll]').scrollTop = 0));
          await page.locator('[data-desk-scroll] section h2').first().waitFor();
          lined(await read(page), `${width} at the banner`);
        }
      }
    ])
  ),
  'a slow board: nothing in the header moves when it arrives': async (start) => {
    for (const path of ['/board/tech', '/board/tech/archive']) {
      const doors = {};
      const opened = { list: new Promise((done) => (doors.list = done)), threads: new Promise((done) => (doors.threads = done)) };
      const page = await start({ path, held: (p) => opened[p === '/api/boards' ? 'list' : 'threads'] });
      const first = await read(page);
      expect(!first.threads, `${path}: the threads are there already`);
      for (const key of ROW.slice(0, 2)) expect(first[key].height === first.bell.height, `${path}: the ${key} is another size while it loads`);
      doors.list();
      await page.locator('#desk-search-chip').waitFor();
      expect(spots(await read(page)) === spots(first), `${path}: the header moved with the name of the board`);
      doors.threads();
      await page.locator('#board-threads a').first().waitFor();
      const last = await read(page);
      expect(spots(last) === spots(first), `${path}: the header moved with the threads: ${spots(first)} ${spots(last)}`);
      starts(last, path);
    }
  },
  'a thread and back: the header of the thread has neither, and the board is at its place': async (start) => {
    for (const where of [{ count: 60, height: 500 }, { count: 60, height: 500, list: true }, { count: 2 }]) {
      const page = await start({ ...where, width: 1440 });
      const scroller = () => page.evaluate(() => document.querySelector('[data-desk-scroll]').scrollTop);
      if (where.count === 60) await page.evaluate(() => document.querySelector('[data-desk-scroll]').scrollBy(0, 333));
      await page.waitForTimeout(200);
      const place = await scroller();
      const before = spots(await read(page));
      await page.locator('#board-threads a[href$="/t1"]').first().evaluate((at) => at.click());
      await page.locator('[data-post]').first().waitFor();
      expect((await page.locator('#board-view, #board-new-thread').count()) === 0, 'the thread has the buttons of the board');
      await page.goBack();
      await page.locator('#board-threads a[href$="/t1"]').first().waitFor();
      await page.waitForTimeout(200);
      expect((await scroller()) === place, `the board is at ${await scroller()}, not ${place}`);
      expect(spots(await read(page)) === before, 'the header is not as it was');
    }
  },
  'the filter menu opens under its button and inside the window, at every width': async (start) => {
    const page = await start({ count: 60 });
    for (const width of WIDTHS.slice(1)) {
      await page.setViewportSize({ width, height: 800 });
      await page.locator('#board-view').click();
      const menu = await page.locator('#board-view-menu').boundingBox();
      const { view } = await read(page);
      expect(menu.y >= view.bottom && menu.y - view.bottom < 12, `${width}: the menu is at ${menu.y}, the button ends at ${view.bottom}`);
      expect(menu.x >= 0 && menu.x + menu.width <= width && menu.y + menu.height <= 800, `${width}: ${JSON.stringify(menu)}`);
      expect(menu.x <= view.left + 0.5 && menu.x + menu.width >= view.right - 0.5, `${width}: the menu is not under its button`);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/menu-${width}.png` });
      await page.keyboard.press('Escape');
      await page.locator('#board-view-menu').waitFor({ state: 'detached' });
    }
    await page.locator('#board-view').click();
    await page.keyboard.press('2');
    await page.locator('#board-list').waitFor();
    starts(await read(page), 'the list');
    await page.keyboard.press('1');
    await page.locator('#board-catalog').waitFor();
    starts(await read(page), 'the cards');
  },
  'tab goes through the header as it is seen, also during a search': async (start) => {
    const page = await start();
    const on = () => page.evaluate(() => document.activeElement.id);
    await page.locator('#home').focus();
    for (const id of ['board-view', 'board-new-thread', 'desk-search', 'notifications']) {
      await tab(page);
      expect((await on()) === id, `tab goes to ${await on()}, not to ${id}`);
    }
    await page.locator('#desk-search').click();
    await page.keyboard.type('thread');
    await page.locator('#board-view').click();
    await page.locator('#board-view-menu').waitFor();
  },
  'the + has the shape of the view button in every shape': async (start) => {
    const page = await start();
    const seen = [];
    for (const shape of SHAPES) {
      await page.evaluate((next) => (next === 'block' ? delete document.documentElement.dataset.shape : (document.documentElement.dataset.shape = next)), shape);
      await page.waitForTimeout(200);
      const { radius } = await read(page);
      expect(radius[0] === radius[1], `${shape}: ${radius}`);
      seen.push(radius[0]);
    }
    expect(new Set(seen).size === 3, `the shapes look the same: ${seen}`);
  },
  'hover and keyboard focus say new thread': async (start) => {
    const page = await start();
    const tip = page.locator('[role="tooltip"]', { hasText: 'new thread' });
    await page.locator('#board-new-thread').hover();
    await tip.waitFor();
    await page.mouse.move(5, 5);
    await tip.waitFor({ state: 'detached' });
    await page.locator('#board-view').focus();
    await page.keyboard.press('Shift');
    await page.locator('#board-new-thread').focus();
    await tip.waitFor();
  },
  'the comment box says post as on hover, signed in and out, and the new thread window does not': async (start) => {
    for (const me of [undefined, MAYA]) {
      const where = me ? 'signed in' : 'signed out';
      const page = await start({ path: '/board/tech/t0', me });
      const chip = page.locator('#reply-as');
      const tip = page.locator(AS);
      await page.locator(`#reply-as:${me ? 'enabled' : 'disabled'}`).waitFor();
      const before = await readAs(page);
      const spot = await chip.boundingBox();
      const over = () => page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
      await over();
      await saysPostAs(page, before, where);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/post-as-${me ? 'in' : 'out'}.png`, clip: { x: Math.max(0, spot.x - 24), y: spot.y - 60, width: 420, height: 110 } });
      await page.mouse.down();
      await tip.waitFor({ state: 'detached' });
      await page.mouse.up();
      await page.waitForTimeout(600);
      expect(!(await tip.count()), `${where}: it is back after the press`);
      expect((await chip.getAttribute('data-post-as')) === (me ? 'account' : 'anon'), `${where}: the press did the wrong thing`);
      await page.mouse.move(700, 300);
      if (me) {
        const named = await readAs(page);
        await over();
        await saysPostAs(page, named, 'with the account');
        await page.mouse.move(700, 300);
        await tip.waitFor({ state: 'detached' });
        await page.locator('#reply-attach').focus();
        await tab(page, 'Shift+');
        expect(await chip.evaluate((el) => el === document.activeElement), 'shift and tab do not reach the button');
        await saysPostAs(page, named, 'keyboard');
      } else {
        await chip.evaluate((el) => el.focus());
        expect(!(await chip.evaluate((el) => el === document.activeElement || el.parentElement.tabIndex >= 0)), 'signed out it takes the focus');
      }
      const board = await start({ me });
      await board.locator('#board-new-thread').click();
      const other = board.locator('#thread-as');
      await other.waitFor();
      await board.waitForTimeout(600);
      const at = await other.boundingBox();
      await board.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await board.waitForTimeout(900);
      expect(!(await board.locator(AS).count()), `${where}: the new thread window has a tooltip`);
    }
  },
  'a finger on the button of the comment box shows no tooltip': async (start) => {
    for (const me of [undefined, MAYA]) {
      const page = await start({ path: '/board/tech/t0', me, width: 390, height: 844, touch: true });
      await page.locator(`#reply-as:${me ? 'enabled' : 'disabled'}`).waitFor();
      const spot = await page.locator('#reply-as').boundingBox();
      await page.touchscreen.tap(spot.x + spot.width / 2, spot.y + spot.height / 2);
      await page.waitForTimeout(900);
      expect(!(await page.locator(AS).count()), `${me ? 'signed in' : 'signed out'}: a tap shows a tooltip`);
      if (me) expect((await page.locator('#reply-as').getAttribute('data-post-as')) === 'account', 'the tap did not switch');
    }
  },
  'a press opens the form': async (start) => {
    const page = await start();
    await page.locator('#board-new-thread').click();
    await page.locator('#new-thread-dialog').waitFor();
  },
  'enter opens the form': async (start) => {
    const page = await start();
    await page.locator('#board-new-thread').focus();
    await page.keyboard.press('Enter');
    await page.locator('#new-thread-dialog').waitFor();
  },
  'a dragged file lights the + and shows drop file, and nothing moves': async (start) => {
    const page = await start();
    const before = await read(page);
    const tip = page.locator('[role="tooltip"]', { hasText: 'drop file' });
    await drag(page, 'dragenter');
    await tip.waitFor();
    await page.waitForTimeout(200);
    const during = await read(page);
    expect(spots(before) === spots(during), `the header moved: ${spots(before)} ${spots(during)}`);
    expect(during.fill !== before.fill && during.edge !== before.edge, `the + does not light up: ${during.fill} ${during.edge}`);
    const spot = await tip.boundingBox();
    expect(spot.x >= 0 && spot.x + spot.width <= 1280 && spot.y >= 0, `drop file is cut: ${JSON.stringify(spot)}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/drag.png` });
    await drag(page, 'dragleave');
    await tip.waitFor({ state: 'detached' });
    await page.waitForTimeout(200);
    const after = await read(page);
    expect(spots(before) === spots(after) && after.fill === before.fill && after.edge === before.edge, 'the + stays lit');
  },
  ...Object.fromEntries(
    Object.entries({ 'the threads': 'board-threads', 'the + itself': 'board-new-thread' }).map(([name, on]) => [
      `a file dropped on ${name} opens the form`,
      async (start) => {
        const page = await start();
        await drag(page, 'dragenter', on);
        await drag(page, 'drop', on);
        await page.locator('#new-thread-dialog').waitFor();
        expect(!(await page.locator('[role="tooltip"]', { hasText: 'drop file' }).count()), 'drop file is still there');
      }
    ])
  )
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
