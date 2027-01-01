const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const FEED = 72;
const ROW = 52;
const LEAST = 129;
const PHONES = [[320, 568], [360, 640], [375, 667], [390, 844], [430, 932]];
const LOWER = [[360, 560], [375, 553], [390, 664], [430, 740]];
const TURNED = [[568, 320], [640, 360], [667, 375], [667, 331]];
const LISTED = [
  ['random', 7, 28, 'misc'], ['tech', 5, 120, 'interests'], ['ai', 2, 90, ''], ['meta', 0, 220, 'misc'], ['auto', 0, 45, 'interests'],
  ['music', 0, 200, 'interests'], ['games', 0, 265, 'video games'], ['anime', 0, 330, 'japanese culture'], ['soc', 0, 150, ''], ['pol', 9, 0, 'misc'],
  ['diy', 3, 60, 'interests'], ['fit', 4, 170, 'interests'], ['lit', 1, 240, 'interests'], ['photo', 0, 300, 'misc'], ['x', 0, 10, '']
];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
const boardOf = ([slug, threads, hue, category]) => ({ slug, title: slug, hue, slots: 100, threads, posts: threads * 9, images: threads, archived: 0, category, postMax: 2000 });
const postOf = (id, boards) => {
  const thread = id % 3 === 0;
  return { postId: id, board: boards[id % boards.length][0], slug: `t${id}`, subject: `thread ${id}`, kind: thread ? 'thread' : 'reply', text: `post ${id} with a few words`, images: [], audio: null, file: null, reply: null, at: NOW - (500 - id) * 6e5, closed: false, sunk: false };
};
const cardOf = ([slug], i) => ({ slug: `c${i}`, board: slug, subject: `the talk of /${slug}/`, opNum: i + 1, opName: null, createdAt: NOW - i * 36e5, bumpedAt: NOW - i * 6e5, lastPostAt: NOW - i * 6e5, replies: 4, images: 1, views: 9, sticky: false, sunk: false, archived: false, closed: false, excerpt: 'words', opText: 'words', thumb: `/api/chat-images/${slug}${i}`, video: false, last: [] });
const scene = (name) => {
  const hue = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 360, 7);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><rect width="320" height="320" fill="hsl(${hue} 45% 55%)"/><circle cx="160" cy="150" r="80" fill="hsl(${(hue + 60) % 360} 60% 75%)"/><path d="M0 320 L120 190 L220 320Z" fill="hsl(${(hue + 200) % 360} 30% 30%)"/></svg>`;
};

async function open(browser, { size: [width, height], count = 9, feed = FEED, shape = 'bubble', textSize, slow = {}, path = '/?view=boards', scale = 1, hold, visited = false, fail = [] }) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...phone, deviceScaleFactor: scale, viewport: { width, height }, colorScheme: 'dark', serviceWorkers: 'block' });
  await context.addInitScript(
    ([look, size]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      localStorage.setItem('settings.shape', JSON.stringify(look));
      if (size) localStorage.setItem('settings.textSize', JSON.stringify(size));
    },
    [shape, textSize]
  );
  const sockets = [];
  await context.routeWebSocket(/.*/, (socket) => void sockets.push(socket));
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const boards = LISTED.slice(0, count);
  const posts = many(feed, (i) => postOf(500 - i, boards));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (hold && page.holds && ['/api/feed', '/api/boards', '/api/board-threads'].includes(p)) await hold;
    if (slow[p]) await wait(slow[p]);
    if (fail.includes(p)) return json({ error: 'none' }, 500);
    if (p.startsWith('/api/chat-images/')) return route.fulfill({ contentType: 'image/svg+xml', body: scene(p) }).catch(() => undefined);
    if (p === '/api/me') return json({ id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/boards') return json({ boards: boards.map(boardOf), totals: { threads: 20, posts: 200, images: 20, archived: 0 }, at: NOW });
    if (p === '/api/board-threads') return json({ boards: boards.map((one) => ({ slug: one[0], threads: many(Math.min(3, one[1]), (i) => cardOf(one, i)), next: null })) });
    if (p === '/api/feed') return json({ posts });
    if (p === '/api/news') return json({ posts: [] });
    if (p === '/api/trending') return json({ updated_at: NOW / 1000, groups: [] });
    if (p === '/api/explore') return json({ yours: [], discover: [], groups_per_owner: 2 });
    if (p === '/api/me/board-filters') return json({ hiddenBoards: [], words: [], hiddenThreads: [] });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/oauth/providers') return json({ providers: [] });
    if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return json([]);
    return json({ error: 'none' }, 404);
  });
  const page = await context.newPage();
  page.holds = !visited;
  page.setDefaultTimeout(30000);
  page.live = (id) => sockets.forEach((socket) => socket.send(JSON.stringify({ type: 'board_feed', ...postOf(id, boards) })));
  await page.goto(BASE + path);
  await page.locator('#home-tab-1').waitFor();
  if ((hold && !visited) || fail.length) return page;
  await page.locator('#home-boards-map').waitFor();
  await page.locator('[data-post], #home-boards-new-list').first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(200);
  return page;
}

const look = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const at = el?.getBoundingClientRect();
      return at ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom, height: at.height } : null;
    };
    const tab = document.querySelector('#home-page-1');
    const list = document.querySelector('#home-boards-new-list');
    const map = document.querySelector('#home-boards-map');
    const rows = [...(tab?.querySelectorAll('[data-post]') ?? [])];
    const rest = scrollY;
    scrollTo(0, 1e6);
    const lowest = scrollY;
    scrollTo(0, rest);
    return {
      high: innerHeight,
      map: box(map),
      word: box(document.querySelector('#home-boards-newest')),
      list: box(list),
      top: list?.scrollTop,
      over: list && list.scrollHeight - list.clientHeight,
      bar: list && list.offsetWidth - list.clientWidth,
      page: { top: tab?.scrollTop, over: tab && tab.scrollHeight - tab.clientHeight },
      root: { top: rest, over: lowest },
      tab: (document.querySelector('#home-pages')?.scrollLeft ?? 0) / innerWidth,
      rows: rows.map((row) => ({ id: Number(row.dataset.post), ...box(row) })),
      tiles: [...(map?.querySelectorAll('[data-board]') ?? [])].map((tile) => ({ slug: tile.dataset.board, picture: !!tile.querySelector('img'), ...box(tile), cut: [...tile.querySelectorAll('span.truncate')].some((word) => !word.classList.contains('font-sans') && word.scrollWidth > word.clientWidth + 1) }))
    };
  });
const until = async (page, ok, what) => {
  let now;
  for (const end = Date.now() + 8000; Date.now() < end; await wait(50)) if (ok((now = await look(page)))) return now;
  throw new Error(`${what}: ${JSON.stringify({ ...now, rows: now.rows.slice(0, 2), tiles: undefined })}`);
};
const drag = async (page, from, by) => {
  page.cdp ??= await page.context().newCDPSession(page);
  const at = (part) => [{ x: Math.round(from[0] + by[0] * part), y: Math.round(from[1] + by[1] * part) }];
  const touch = (type, touchPoints) => page.cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', at(0));
  for (let step = 1; step <= 12; step += 1) {
    await touch('touchMove', at(step / 12));
    await wait(16);
  }
  await wait(120);
  await touch('touchMove', at(1));
  await touch('touchEnd', []);
  await wait(250);
};
const scrollTo = (page, top) => page.evaluate((to) => (document.querySelector('#home-boards-new-list').scrollTop = to), top);
const middle = (box) => [(box.left + box.right) / 2, (box.top + Math.min(box.bottom, box.top + 100)) / 2];
const shot = async (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

const stands = (now, what) => {
  expect(now.list, `${what}: the list has no scroll of its own`);
  expect(now.page.over === 0 && now.page.top === 0 && now.root.over <= 0, `${what}: the page can scroll ${JSON.stringify([now.page, now.root])}`);
  expect(near(now.list.bottom, now.high), `${what}: the list ends at ${now.list.bottom} of ${now.high}`);
  expect(near(now.word.top, now.map.bottom) && near(now.list.top, now.word.bottom), `${what}: a gap by the word`);
  expect(now.list.height >= LEAST - 1, `${what}: the list has ${now.list.height}px`);
  expect(now.bar === 0, `${what}: a scroll bar`);
  tilesFit(now, what);
};
const tilesFit = (now, what) => {
  for (const tile of now.tiles) {
    expect(tile.bottom - tile.top >= 43.5 && tile.right - tile.left >= 43.5, `${what}: /${tile.slug}/ is too small`);
    expect(tile.bottom <= now.map.bottom + 0.5 && tile.right <= now.map.right + 0.5, `${what}: /${tile.slug}/ hangs out of the map`);
    expect(!tile.cut, `${what}: words of /${tile.slug}/ are cut`);
  }
};

const CASES = {};
for (const size of [...PHONES, ...LOWER]) {
  for (const count of [3, 8, 9, 15]) {
    CASES[`${size.join('x')}: ${count} boards stand and the list scrolls to its end`] = async (browser) => {
      const page = await open(browser, { size, count, shape: count === 8 ? 'block' : 'bubble', scale: SHOTS ? 2 : 1 });
      const what = `${count} boards`;
      const at = await look(page);
      await shot(page, `${size.join('x')}-${count}`);
      expect(at.tiles.length === count, `${at.tiles.length} tiles`);
      if (!at.list) {
        expect(size[0] === 320 && count === 15, 'the whole tab scrolls');
        tilesFit(at, what);
        return page.context().close();
      }
      stands(at, what);
      const pictured = await until(page, (now) => now.tiles.some((tile) => tile.picture), 'no board has a picture');
      stands(pictured, `${what} with pictures`);
      expect(near(pictured.map.top, at.map.top, 0) && near(pictured.word.top, at.word.top, 0), 'the pictures moved the map');
      expect(at.rows.length === FEED && near(at.rows[0].top, at.list.top), `${at.rows.length} posts`);
      await scrollTo(page, 1e6);
      const end = await until(page, (now) => now.top > 0, 'the list does not scroll');
      if (SHOTS && count === 9) {
        await scrollTo(page, ROW * 6 + 24);
        await shot(page, `${size.join('x')}-${count}-scrolled`);
        await scrollTo(page, 1e6);
      }
      expect(end.rows.at(-1).bottom <= end.high - 9, 'the last row is not clear of the edge');
      expect(near(end.map.top, at.map.top, 0) && near(end.word.top, at.word.top, 0), 'the map moved');
      await page.context().close();
    };
  }
}
for (const size of TURNED) {
  CASES[`${size.join('x')}: turned, one of the two scrolls`] = async (browser) => {
    const page = await open(browser, { size, scale: SHOTS ? 2 : 1 });
    const at = await look(page);
    await shot(page, `${size.join('x')}-9`);
    if (at.list) stands(at, 'turned');
    else {
      expect(at.page.over > 100 && at.rows.length === 6, `the tab does not scroll ${JSON.stringify(at.page)}`);
      await page.evaluate(() => (document.querySelector('#home-page-1').scrollTop = 1e6));
      const end = await until(page, (now) => now.page.top > 0, 'the tab does not scroll');
      expect(end.rows.at(-1).bottom <= end.high - 9, 'the last row stays hidden');
      tilesFit(at, 'turned');
    }
    await page.context().close();
  };
}
CASES['turning keeps the place of the list'] = async (browser) => {
  const page = await open(browser, { size: [331, 667] });
  await scrollTo(page, ROW * 9);
  await until(page, (now) => now.top === ROW * 9, 'no scroll');
  await wait(200);
  await page.setViewportSize({ width: 667, height: 331 });
  await until(page, (now) => !now.list && now.page.over > 0, 'the turned tab does not scroll');
  await page.setViewportSize({ width: 331, height: 667 });
  const back = await until(page, (now) => now.list && now.top > 0, 'the list starts over');
  expect(back.top === ROW * 9, `the list is at ${back.top}`);
  stands(back, 'back');
  await page.context().close();
};
CASES['large text keeps two and a half rows'] = async (browser) => {
  for (const size of [[320, 568], [375, 667], [390, 844]]) {
    const page = await open(browser, { size, textSize: 125 });
    stands(await look(page), size.join('x'));
    await shot(page, `${size.join('x')}-large-text`);
    await page.context().close();
  }
};
CASES['chromium fingers: the map stands, the list scrolls, sideways turns the page'] = async (browser) => {
  const page = await open(browser, { size: [390, 844] });
  const at = await look(page);
  for (const by of [-200, 200]) await drag(page, middle(at.map), [0, by]);
  await drag(page, middle(at.word), [0, -200]);
  let now = await look(page);
  expect(now.top === 0 && now.page.top === 0 && now.root.top === 0 && now.map.top === at.map.top && now.tab === 1, 'a finger on the map moved something');
  await drag(page, [200, at.list.top + 200], [0, -180]);
  now = await look(page);
  expect(now.top > 100 && now.map.top === at.map.top, `a finger on the list scrolled ${now.top}`);
  await scrollTo(page, 1e6);
  await wait(200);
  await drag(page, [200, at.list.top + 200], [0, -180]);
  now = await look(page);
  expect(now.page.top === 0 && now.root.top === 0 && now.map.top === at.map.top && near(now.top, now.over), 'something else scrolls at the end of the list');
  await drag(page, [340, at.list.top + 100], [-300, 0]);
  await until(page, (one) => one.tab === 2, 'a swipe from the list does not turn the page');
  await page.locator('#home-tab-1').tap();
  now = await until(page, (one) => one.tab === 1, 'no way back');
  expect(near(now.top, now.over), 'the list lost its place on another tab');
  await drag(page, [40, at.map.top + 60], [300, 0]);
  await until(page, (one) => one.tab === 0, 'a swipe from the map does not turn the page');
  await page.context().close();
};
CASES['a new post leaves the rows you read, and comes in at the top'] = async (browser) => {
  const page = await open(browser, { size: [390, 844] });
  const seen = (now) => now.rows.filter((row) => row.bottom > now.list.top && row.top < now.high).map((row) => `${row.id} ${Math.round(row.top)}`).join();
  await scrollTo(page, ROW * 10 + 20);
  await wait(300);
  const before = await look(page);
  for (const id of [501, 502, 503]) page.live(id);
  await wait(700);
  expect(seen(await look(page)) === seen(before), 'the rows moved');
  await scrollTo(page, 1e6);
  await wait(200);
  const end = await look(page);
  page.live(504);
  await wait(500);
  expect(seen(await look(page)) === seen(end), 'the last rows moved');
  await scrollTo(page, 0);
  await until(page, (now) => now.top === 0 && now.rows[0].id === 504 && now.rows[3].id === 501, 'the new posts do not come at the top');
  await wait(1000);
  page.live(505);
  const after = await until(page, (now) => now.rows[0].id === 505, 'no new post at the top');
  expect(after.top === 0 && after.rows.length === FEED, `${after.rows.length} rows at ${after.top}`);
  const slides = await page.evaluate(() => getComputedStyle(document.querySelector('[data-post]').closest('li')).animationName);
  expect(slides === 'feed-in', `the new row does not slide in: ${slides}`);
  await page.context().close();
};
CASES['coming back finds the list where it was'] = async (browser) => {
  const page = await open(browser, { size: [390, 844] });
  await scrollTo(page, ROW * 20 + 7);
  await wait(300);
  const at = await look(page);
  const id = at.rows.find((row) => row.top > at.list.top + 10).id;
  await page.locator(`[data-post="${id}"]`).tap();
  await page.waitForURL(/\/board\//);
  await page.goBack();
  const back = await until(page, (now) => now.list && now.top > 0, 'the list starts over');
  expect(back.top === at.top && back.map.top === at.map.top, `the list is at ${back.top} instead of ${at.top}`);
  await page.reload();
  const again = await until(page, (now) => now.list && now.top > 0, 'the list starts over after a reload');
  expect(again.top === at.top, `after a reload the list is at ${again.top}`);
  await page.context().close();
};
for (const [name, size, count, feed] of [['nine boards', [390, 844], 9, FEED], ['a small phone', [320, 568], 9, FEED], ['fifteen boards', [375, 667], 15, FEED], ['no new posts', [390, 844], 9, 0], ['two new posts', [375, 553], 9, 2]]) {
  CASES[`no jump when the answers come: ${name}`] = async (browser) => {
    let go;
    const page = await open(browser, { size, count, feed, scale: SHOTS ? 2 : 1, visited: count > 9, hold: new Promise((done) => (go = done)) });
    if (!page.holds) {
      page.holds = true;
      await page.addInitScript(() => Object.keys(localStorage).filter((key) => key.startsWith('last:')).forEach((key) => localStorage.removeItem(key)));
      await page.reload();
    }
    await page.locator('#home-boards-loading').waitFor();
    const places = () =>
      page.evaluate(() => {
        const spots = [document.querySelector('#home-boards-loading, #home-boards-map'), document.querySelector('#home-boards-newest'), document.querySelector('#home-boards-new-panel > div'), document.querySelector('#home-boards-new-panel [class*="h-[50px]"], #home-boards-new-panel li')];
        return spots.map((el) => {
          const at = el.getBoundingClientRect();
          return [at.left, at.top, at.width, at.height].map(Math.round).join();
        }).join(' | ');
      });
    const waiting = await places();
    await shot(page, `loading-${name.replace(/ /g, '-')}`);
    go();
    await page.locator('#home-boards-new-list').waitFor();
    await wait(300);
    const loaded = await places();
    expect(waiting === loaded, `${waiting} became ${loaded}`);
    const now = await look(page);
    stands(now, name);
    if (feed < 3) expect(now.over === 0, `an empty list scrolls ${now.over}`);
    await shot(page, `loaded-${name.replace(/ /g, '-')}`);
    await page.context().close();
  };
}
CASES['posts that did not load stand in the same place'] = async (browser) => {
  const page = await open(browser, { size: [375, 667], fail: ['/api/feed'], scale: SHOTS ? 2 : 1 });
  await page.locator('#home-boards-new-failed').waitFor();
  const at = await page.evaluate(() => [document.querySelector('#home-boards-new-failed').getBoundingClientRect().bottom, document.querySelector('#home-page-1').scrollHeight - document.querySelector('#home-page-1').clientHeight]);
  expect(near(at[0], 657) && at[1] === 0, `${at}`);
  await shot(page, 'failed');
  await page.context().close();
};
CASES["chromium bars: the browser's bar moves only the end of the list"] = async (browser) => {
  for (const [width, low, high] of [[390, 664, 750], [375, 553, 628], [360, 560, 616]]) {
    const page = await open(browser, { size: [width, low] });
    const cdp = await page.context().newCDPSession(page);
    const shown = await look(page);
    stands(shown, `${width}, bar shown`);
    await scrollTo(page, ROW * 12);
    await cdp.send('Emulation.setSmallViewportHeightDifferenceOverride', { difference: high - low });
    await page.setViewportSize({ width, height: high });
    await wait(400);
    const hidden = await look(page);
    stands(hidden, `${width}, bar hidden`);
    expect(hidden.top === ROW * 12, `the list went to ${hidden.top}`);
    expect(JSON.stringify([shown.map, shown.word, shown.tiles]) === JSON.stringify([hidden.map, hidden.word, hidden.tiles]), `${width}: the boards moved with the bar, ${shown.map.height} to ${hidden.map.height}`);
    await page.context().close();
  }
};

(async () => {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name) && (engine === 'chromium' || !name.startsWith('chromium')));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          ran += 1;
          try {
            await job[1](browser);
            console.log(`ok   ${engine} ${job[0]}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL ${engine} ${job[0]}: ${String(e.message).split('\n').slice(0, 3).join(' ')}`);
          }
        }
      })
    );
    await browser.close();
  }
  console.log(`${ran - failed} of ${ran} passed`);
  process.exit(failed || !ran ? 1 : 0);
})();
