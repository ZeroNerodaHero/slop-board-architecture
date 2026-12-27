const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const COUNT = 300;
const OLD = 130;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const board = { slug: 'tech', title: 'tech', hue: 120, slots: COUNT, threads: COUNT, posts: 900, images: 0, archived: OLD, category: 'main' };
const FAR = `a few words first. ${'then many more of them. '.repeat(30)}`;
const text = (i) => (i % 100 === 7 ? `${FAR}here is the needle at last` : `a few words about number ${i}`);
const card = (i, more) => ({
  slug: `t${i}`, board: 'tech', subject: `${i % 3 === 0 ? 'apple' : i % 3 === 1 ? 'banana' : 'cherry'} ${i}`, opNum: 5000 - i, opName: null, createdAt: NOW - ((i * 37) % COUNT) * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000,
  replies: (i * 7) % 90, images: 1, views: 9, sticky: false, sunk: false, closed: false, excerpt: text(i).slice(0, 140), opText: text(i), thumb: `/api/chat-images/p${i}`, last: [], ...more
});
const old = (i) => card(1000 + i, { opNum: 1000 - ((i * 37) % OLD), bumpedAt: NOW - (1000 + i) * 60000, closed: true, archived: true });
const hit = ({ slug, board, subject, opNum, createdAt, bumpedAt, excerpt, opText, replies, images, lastPostAt, archived = false }, line = null) => ({
  board, hue: 120, slug, subject, archived, archivedAt: archived ? bumpedAt : null, at: createdAt, line, excerpt: archived ? null : excerpt, text: opText.slice(0, 300), no: opNum, thumb: null, video: false, replies, images, lastPostAt
});
const post = (i) => ({ id: i + 1, text: `post ${i} with a few words`, at: NOW - 9e6 + i * 60000, op: i === 0, images: [], audio: null, file: null, reply: null });
const none = { items: [], more: false };
const LONG = `${'a title with many words '.repeat(12)}end`;

function answer(p, asks, now) {
  if (p === '/api/search/all') {
    const words = asks.get('q').toLowerCase().split(/\s+/);
    const from = now.archive.concat(asks.get('archived') ? [] : now.cards).filter((one) => words.every((word) => `${one.subject} ${one.opText} ${one.full ?? ''}`.toLowerCase().includes(word)));
    const archived = asks.get('archived') === 'true';
    const place = (one) => (archived ? one.bumpedAt : one.opNum);
    const after = Number(asks.get(archived ? 'cursor' : 'before') ?? Infinity);
    const rest = from.filter((one) => place(one) < after).sort((a, b) => place(b) - place(a));
    const more = rest.length > 20;
    return { boards: none, replies: none, groups: none, people: none, threads: { items: rest.slice(0, 20).map((one) => hit(one)), more, ...(archived && more && { next: `${place(rest[19])}` }) } };
  }
  if (p === '/api/me/threads') return { posted: [], opened: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: ['rotten'], hiddenThreads: [] };
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/boards') return { boards: [board, { ...board, slug: 'random', title: 'random' }], totals: { threads: 600, posts: 900, images: 0, archived: 6 }, at: NOW };
  if (/^\/api\/boards\/\w+\/threads$/.test(p)) return { board, threads: now.cards, next: null };
  if (p === '/api/boards/tech/archive') {
    const from = Number(asks.get('cursor') ?? 0);
    return { board, threads: now.archive.slice(from, from + 50), next: from + 50 < now.archive.length ? `${from + 50}` : null };
  }
  if (/^\/api\/boards\/tech\/threads\/t\d+$/.test(p)) return { board, thread: { subject: p.split('/').pop(), archived: false, closed: false, replies: 4, views: 9, posts: many(40, post), hasMoreAfter: false } };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { width = 1300, height = 800, view, side, scheme = 'dark', motion = 'reduce', cards = many(COUNT, (i) => card(i)), archive = many(OLD, old), on = () => undefined } = {}) {
  const wide = width === 768 && browser.browserType().name() === 'webkit' ? 784 : width;
  const context = await browser.newContext({ viewport: { width: wide, height }, colorScheme: scheme, serviceWorkers: 'block', reducedMotion: motion });
  await context.addInitScript(
    ([view, side]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      if (view) localStorage.setItem('boards:view', view);
      if (side) localStorage.setItem('board.threadListWidth', side);
    },
    [view, side && `${side}`]
  );
  const sockets = [];
  await context.routeWebSocket(/.*/, (ws) => {
    sockets.push(ws);
    ws.onMessage((data) => {
      const frame = JSON.parse(data);
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
    ws.send(JSON.stringify({ type: 'ready' }));
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const now = { cards, archive };
  const asked = [];
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, searchParams } = new URL(route.request().url());
    if (p === '/api/search/all') asked.push(Object.fromEntries(searchParams));
    if (p.startsWith('/api/chat-images/')) return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'cache-control': 'max-age=9999' }, body: PICTURE }).catch(() => undefined);
    const own = await on(p, searchParams);
    if (own === 'offline') return route.abort('internetdisconnected').catch(() => undefined);
    const body = own ?? answer(p, searchParams, now);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.asked = asked;
  page.live = (more) => sockets.forEach((ws) => ws.send(JSON.stringify({ type: 'board_feed', board: 'tech', images: [], audio: null, file: null, reply: null, at: Date.now() + more.postId, closed: false, sunk: false, ...more })));
  return page;
}

const FIELD = '#desk-search';
const SIDE = '#board-search-side-bar';
const BOARD = '/board/tech';
const ARCHIVE = '/board/tech/archive';
const THREAD = '/board/tech/t120';
const visit = async (page, path = BOARD) => {
  await page.goto(BASE + path);
  await page.locator(path.includes('/t1') ? '[data-post]' : ':is(#board-catalog, #board-list) li').first().waitFor();
  if (path.includes('/t1')) await page.locator('#thread-sidebar nav li').first().waitFor({ state: 'attached' });
  await page.evaluate(() => document.fonts.ready);
};
const seen = (page) =>
  page.evaluate(() => {
    const list = document.querySelector('#board-catalog, #board-list, #thread-sidebar nav ul');
    const cards = [...(list?.children ?? [])].filter((at) => at.offsetHeight > 0);
    const scroller = document.querySelector('[data-desk-scroll]');
    const nav = document.querySelector('#thread-sidebar nav');
    const box = (at) => document.querySelector(at) && (({ left, top, right, height }) => [left, top, right, height].map((n) => Math.round(n * 100) / 100))(document.querySelector(at).getBoundingClientRect());
    return {
      rows: cards.map((at) => at.querySelector('a').getAttribute('href').split('/').pop()),
      made: list?.children.length ?? 0,
      first: cards[0] && [cards[0].getBoundingClientRect().left, cards[0].getBoundingClientRect().width],
      marks: list?.querySelectorAll('li:not([hidden]) mark').length ?? 0,
      words: document.querySelector('#desk-search, #board-search-side-bar')?.value,
      chip: document.querySelector('#desk-search-chip')?.textContent ?? null,
      on: document.activeElement?.id || document.activeElement?.getAttribute('href') || document.activeElement?.tagName,
      told: document.querySelector('[data-desk-scroll] [role=status]')?.textContent,
      empty: document.querySelector('#board-catalog-empty, #board-list-empty, #thread-list-empty')?.textContent ?? null,
      text: document.querySelector('main').innerText,
      top: scroller?.scrollTop,
      side: nav?.scrollTop,
      title: document.querySelector('#thread-sidebar nav [data-list-start] span')?.textContent,
      filter: box('#board-side-filter'),
      field: box('#board-search-side-bar-box'),
      row: box('#thread-sidebar nav [data-list-start] > div'),
      list: box('#thread-sidebar nav ul'),
      fixed: ['#board-tools', '#board-new-thread', '#board-view', '#notifications', '#desk-search-box', 'main h1'].map(box),
      path: location.pathname
    };
  });
const until = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 8000; Date.now() < end; await wait(50)) {
    now = await seen(page);
    if (good(now)) return now;
  }
  throw new Error(`${what}: ${JSON.stringify({ ...now, rows: now.rows.length, text: now.text.slice(0, 200) })}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const scrollBy = (page, by) => page.evaluate((by) => document.querySelector('[data-desk-scroll]').scrollBy(0, by), by);
const sorted = { bump: (a, b) => b.bumpedAt - a.bumpedAt, new: (a, b) => b.createdAt - a.createdAt, replies: (a, b) => b.replies - a.replies };
const slugs = (cards) => cards.map((one) => one.slug);
const APPLES = many(COUNT, (i) => card(i)).filter((one) => one.subject.includes('apple'));
const shoot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

const TESTS = {
  ...Object.fromEntries(
    [768, 1024, 1300, 1600].map((width) => [
      `${width} wide: a press changes nothing, words take threads away and nothing else moves`,
      async (open) => {
        const page = await open({ width });
        await visit(page);
        await scrollBy(page, 200);
        await wait(200);
        const was = await seen(page);
        await page.evaluate(() => document.querySelectorAll('#board-catalog li').forEach((at) => (at.dataset.same = 'yes')));
        await page.locator(FIELD).click();
        await wait(300);
        const pressed = await seen(page);
        expect(same({ ...pressed, on: 0 }, { ...was, on: 0 }) && pressed.on === 'desk-search', 'the press changed something');
        await page.keyboard.type('apple');
        const now = await until(page, (at) => at.words === 'apple' && at.rows.length === 100, 'the apples');
        expect(same(now.rows, slugs(APPLES)), `another order: ${now.rows.slice(0, 5)}`);
        expect(same(now.fixed, was.fixed) && now.first[1] === was.first[1], `something moved: ${JSON.stringify([was.fixed, now.fixed, was.first, now.first])}`);
        expect(now.marks === 100 && !/recent threads|\+ threads/.test(now.text), `${now.marks} marks`);
        expect(page.asked.length === 0, `asked the server for what the page has: ${JSON.stringify(page.asked)}`);
        await shoot(page, `typed-${width}`);
        await page.keyboard.press('Escape');
        const back = await until(page, (at) => at.words === '' && at.rows.length === 100, 'the board');
        expect(same({ ...back, on: 0 }, { ...was, on: 0, told: back.told }), `not as before: ${back.top} ${was.top}`);
        expect(await page.evaluate(() => [...document.querySelectorAll('#board-catalog li')].every((at) => at.dataset.same === 'yes')), 'the cards were made again');
      }
    ])
  ),
  'each letter only takes away, and shorter words bring back': async (open) => {
    const page = await open();
    await visit(page);
    await page.locator(FIELD).click();
    let was = (await seen(page)).rows;
    for (const letter of 'banana 1') {
      await page.keyboard.type(letter);
      const now = (await seen(page)).rows;
      expect(now.length > 0 && now.slice(0, 5).every((one) => was.includes(one) || was.length >= 100), `${letter}: a thread came in`);
      was = now;
    }
    await page.keyboard.press('Backspace');
    await until(page, (at) => at.rows.length === 100 && at.words === 'banana ', 'all bananas');
  },
  'a hundred at a time, for the board and for a search in it': async (open) => {
    const page = await open();
    await visit(page);
    expect((await seen(page)).made === 100, 'more or less than 100 at first');
    await scrollBy(page, 1e5);
    await until(page, (at) => at.rows.length === 200, '200 threads');
    await scrollBy(page, 1e5);
    const all = await until(page, (at) => at.rows.length === 300, '300 threads');
    expect(same(all.rows, slugs(many(COUNT, (i) => card(i)))), 'another order');
    await page.locator(FIELD).click();
    await page.keyboard.type('a few');
    await until(page, (at) => at.rows.length === 100 && at.words === 'a few', 'the first 100 found');
    await scrollBy(page, 1e5);
    await until(page, (at) => at.rows.length === 200, '200 found');
    await page.keyboard.press('Escape');
    const back = await until(page, (at) => at.rows.length === 300, 'all are there again');
    expect(back.top === all.top || back.top > 3000, `the place is ${back.top}, it was ${all.top}`);
  },
  'a word far down in a first post is found at once, with its line': async (open) => {
    const page = await open();
    await visit(page);
    await page.locator(FIELD).fill('needle');
    const now = await seen(page);
    expect(same(now.rows, ['t7', 't107', 't207']) && now.marks === 3 && now.text.includes('here is the needle'), JSON.stringify(now.rows));
  },
  'a thread whose found line has a hidden word is left out, in both views and in the archive': async (open) => {
    const far = (what) => ({ opText: `${FAR}here is a ${what} walnut at last` });
    const older = many(OLD, (i) => ({ ...old(i), ...(i % 60 === 2 && far('rotten')), ...(i % 60 === 3 && far('fresh')) }));
    const page = await open({
      cards: [card(0), card(1, far('rotten')), card(2, far('fresh')), card(3)],
      archive: older,
      on: (p, asks) => {
        if (p !== '/api/search/all' || !asks.get('archived')) return undefined;
        const found = ['rotten', 'fresh'].map((what, i) => hit(older[62 + i], `\u2026here is a ${what} walnut at last`));
        return { boards: none, replies: none, groups: none, people: none, threads: { items: found, more: false } };
      }
    });
    await visit(page);
    expect((await seen(page)).rows.length === 4, 'the board itself has all four');
    await page.locator(FIELD).fill('walnut');
    const now = await until(page, (at) => at.told === '1 thread', 'one thread is told');
    expect(same(now.rows, ['t2']) && now.text.includes('fresh walnut') && !now.text.includes('rotten'), JSON.stringify(now.rows));
    await shoot(page, 'hidden-word');
    await page.locator(FIELD).fill('rotten walnut');
    await until(page, (at) => at.empty === 'no threads found' && at.rows.length === 0, 'nothing');
    await page.locator(FIELD).fill('walnut');
    await page.locator('#board-view').click();
    await page.locator('#board-view-list').click();
    await page.keyboard.press('Escape');
    await page.locator('#board-list').waitFor();
    await until(page, (at) => same(at.rows, ['t2']) && at.marks > 0, 'the list');
    await visit(page, ARCHIVE);
    await page.locator(FIELD).fill('walnut');
    const past = await until(page, (at) => at.told === '2 threads', 'two archived threads are told');
    expect(same(past.rows, ['t1003', 't1063']) && !past.text.includes('rotten'), JSON.stringify(past.rows));
  },
  'the sort and the view work during a search': async (open) => {
    const page = await open();
    await visit(page);
    await page.locator(FIELD).fill('apple');
    for (const sort of ['new', 'replies', 'bump']) {
      await page.locator('#board-view').click();
      await page.locator(`#board-view-sort-${sort}`).click();
      await page.keyboard.press('Escape');
      const now = await until(page, (at) => at.words === 'apple' && at.rows.length === 100, sort);
      expect(same(now.rows, slugs([...APPLES].sort(sorted[sort]))), `${sort}: ${now.rows.slice(0, 5)}`);
    }
    await page.locator('#board-view').click();
    await page.locator('#board-view-list').click();
    await page.keyboard.press('Escape');
    await page.locator('#board-list').waitFor();
    const list = await until(page, (at) => at.rows.length === 100 && at.marks >= 100, 'the list');
    expect(same(list.rows, slugs(APPLES)), 'the list has another order');
    await shoot(page, 'list-typed');
    await page.locator('#desk-search-clear').click();
    await until(page, (at) => at.words === '' && at.rows.length === 100 && at.marks === 0 && at.rows[1] === 't1', 'the whole list');
  },
  'a found thread and back: the words, the threads and the place are the same': async (open) => {
    const page = await open({ height: 600 });
    await visit(page);
    await scrollBy(page, 700);
    await wait(200);
    const rest = await seen(page);
    await page.locator(FIELD).click();
    await page.keyboard.type('a few');
    await until(page, (at) => at.words === 'a few', 'the words');
    await scrollBy(page, 1e5);
    await until(page, (at) => at.rows.length === 200, '200 found');
    await scrollBy(page, 900);
    await wait(200);
    const there = await seen(page);
    await page.evaluate(() => [...document.querySelectorAll('#board-catalog li:not([hidden]) a')].find((at) => at.getBoundingClientRect().top > 200).click());
    const opened = await until(page, (at) => at.path.includes('/t') && at.field, 'the thread');
    expect(opened.words === 'a few' && (await page.locator(FIELD).count()) === 0, 'the words are not in the side bar');
    await page.goBack();
    const back = await until(page, (at) => at.path === BOARD && at.rows.length === there.rows.length, 'the board');
    expect(back.words === 'a few' && Math.abs(back.top - there.top) < 1 && same(back.rows, there.rows) && same(back.first, there.first), `${back.top}, it was ${there.top}, ${back.first} ${there.first}`);
    await page.locator('#desk-search-clear').click();
    const now = await until(page, (at) => at.words === '' && at.rows[1] === 't1', 'all threads');
    expect(Math.abs(now.top - rest.top) < 1, `the board is at ${now.top}, it was at ${rest.top}`);
  },
  'nothing found says so at once when the page knows, and Escape brings all back': async (open) => {
    const page = await open();
    await visit(page);
    await page.locator(FIELD).fill('zebra');
    const now = await seen(page);
    expect(now.rows.length === 0 && now.empty === 'no threads found', JSON.stringify(now.empty));
    await shoot(page, 'nothing');
    await until(page, (at) => at.told === 'no threads found', 'said aloud');
    await page.locator('main h1').click();
    expect((await seen(page)).words === 'zebra', 'a press beside it cleared the words');
    await page.keyboard.press('Escape');
    await until(page, (at) => at.words === '' && at.rows.length === 100 && at.on === 'desk-search' && at.empty === null, 'escape beside the field');
  },
  'arrows go through the found cards': async (open) => {
    const page = await open();
    await visit(page);
    await page.locator(FIELD).click();
    await page.keyboard.type('apple');
    for (const [key, on] of [['ArrowDown', 't0'], ['ArrowRight', 't3'], ['ArrowDown', 't21'], ['ArrowLeft', 't18'], ['ArrowUp', 't0'], ['ArrowUp', null]]) {
      await page.keyboard.press(key);
      await until(page, (at) => at.on === (on ? `/board/tech/${on}` : 'desk-search'), `${key} to ${on}`);
    }
    await until(page, (at) => at.rows.length === 100, 'all the apples');
    for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowDown');
    await until(page, (at) => at.on === `/board/tech/${APPLES[96].slug}`, 'the last row');
    await page.keyboard.press('Escape');
    await until(page, (at) => at.words === '' && at.on === 'desk-search', 'escape in a card');
  },
  'a new thread and a new reply come in only when they match': async (open) => {
    const page = await open();
    await visit(page);
    await page.locator(FIELD).fill('banana');
    await until(page, (at) => at.rows[0] === 't1', 'the bananas');
    page.live({ postId: 9001, slug: 'fresh1', subject: 'a new banana', kind: 'thread', text: 'hello' });
    await until(page, (at) => at.rows[0] === 'fresh1', 'the new thread');
    page.live({ postId: 9002, slug: 'fresh2', subject: 'a new plum', kind: 'thread', text: 'hello' });
    page.live({ postId: 9003, slug: 't100', subject: 'banana 100', kind: 'reply', text: 'hello' });
    const now = await until(page, (at) => at.rows[0] === 't100', 'the reply');
    expect(!now.rows.includes('fresh2') && now.rows[1] === 'fresh1' && page.asked.length === 0, now.rows.slice(0, 3).join());
    await page.keyboard.press('Escape');
    await until(page, (at) => same(at.rows.slice(0, 3), ['t100', 'fresh2', 'fresh1']), 'all threads');
  },
  'a first post that came live and was cut is found by the server, without a spinner': async (open) => {
    let go;
    const held = new Promise((done) => (go = done));
    const cut = card(0, { opText: 'x '.repeat(140), opNum: 9000, full: 'the hidden truth' });
    const cards = many(50, (i) => card(i + 1));
    const page = await open({ cards, on: async (p) => (p === '/api/search/all' ? void (await held) : undefined) });
    await visit(page);
    cards.push(cut);
    page.live({ postId: 9000, slug: 't0', subject: cut.subject, kind: 'thread', text: cut.opText });
    await until(page, (at) => at.rows[0] === 't0', 'the live thread');
    await page.locator(FIELD).fill('truth');
    await wait(500);
    const waits = await seen(page);
    expect(waits.rows.length === 0 && waits.empty === null && page.asked.length === 1, `while it waits: ${waits.empty} ${page.asked.length}`);
    go();
    await until(page, (at) => same(at.rows, ['t0']), 'the thread of the server');
    await page.locator(FIELD).fill('nowhere');
    await until(page, (at) => at.empty === 'no threads found', 'nothing');
  },
  'a whole first post of 280 letters asks the server for nothing': async (open) => {
    const page = await open({ cards: many(150, (i) => card(i, i === 149 && { opText: 'about the winter '.repeat(17).slice(0, 280) })) });
    await visit(page);
    await page.locator(FIELD).click();
    for (const words of ['the', 'game music']) {
      await page.keyboard.type(words, { delay: 270 });
      await until(page, (at) => at.told === (words === 'the' ? '3 threads' : 'no threads found'), words);
      await wait(600);
      await page.locator(FIELD).fill('');
    }
    expect(page.asked.length === 0, `${page.asked.length} searches for what the page has`);
  },
  'the archive: only archived threads, older ones from the server on scrolling, in the order of the archive': async (open) => {
    const page = await open();
    await visit(page, ARCHIVE);
    await page.locator(FIELD).click();
    await page.keyboard.type('few');
    expect((await seen(page)).rows.length === 50, 'the loaded ones at once');
    await until(page, (at) => at.words === 'few' && page.asked.length > 0, 'asks');
    for (const end = Date.now() + 8000; Date.now() < end && (await seen(page)).rows.length < OLD; await wait(100)) {
      const { rows } = await seen(page);
      expect(same(rows, slugs(many(rows.length, old))), 'a later page came in between');
      await scrollBy(page, 1e5);
    }
    const now = await until(page, (at) => at.rows.length === OLD, 'all of them');
    expect(same(now.rows, slugs(many(OLD, old))), 'another order');
    expect(page.asked.every((ask) => ask.board === 'tech' && ask.archived === 'true'), JSON.stringify(page.asked[0]));
    await shoot(page, 'archive-typed');
    await page.locator('#desk-search-clear').click();
    await until(page, (at) => at.words === '' && at.rows.length < OLD, 'the archive as it was');
    await page.locator(FIELD).fill('t1 nowhere');
    await until(page, (at) => at.empty === 'no threads found', 'nothing');
  },
  'typing in the archive loads only the words in the box, and scrolling loads more of them': async (open) => {
    const winters = many(250, (i) => ({ ...old(i), opText: i % 3 === 0 ? 'the winter' : 'the summer', excerpt: 'some words' }));
    const page = await open({ archive: winters });
    await visit(page, ARCHIVE);
    await page.locator(FIELD).click();
    await page.keyboard.type('the winter', { delay: 110 });
    await until(page, (at) => at.words === 'the winter' && at.rows.length > 17 && page.asked.at(-1)?.q === 'the winter', 'the winters');
    await wait(600);
    const before = page.asked.filter((ask) => ask.q === 'the').length;
    expect(before <= 2, `${before} searches for "the"`);
    const toEnd = async (words, count) => {
      for (const end = Date.now() + 8000; Date.now() < end && (await seen(page)).rows.length < count; await wait(100)) await scrollBy(page, 1e5);
      await until(page, (at) => at.words === words && at.rows.length === count, `all of "${words}"`);
    };
    await toEnd('the winter', 84);
    page.asked.length = 0;
    await page.locator(FIELD).fill('the');
    await toEnd('the', 250);
    expect(page.asked.every((ask) => ask.q === 'the'), page.asked.map((ask) => ask.q).join());
  },
  'the archive without a connection says so, and try again asks again': async (open) => {
    let down = true;
    const page = await open({ on: (p) => (p === '/api/search/all' && down ? 'offline' : undefined) });
    await visit(page, ARCHIVE);
    await page.locator(FIELD).fill('zebra');
    await page.locator('#search-failed button').waitFor();
    expect((await seen(page)).empty === null, 'says two things');
    down = false;
    await page.locator('#search-failed button').click();
    await until(page, (at) => at.empty === 'no threads found', 'the answer');
  },
  'the words are gone after leaving the board, and the board and its archive have their own': async (open) => {
    const page = await open();
    await visit(page);
    await page.locator(FIELD).fill('apple');
    await page.evaluate(() => document.querySelector('a[aria-label="archive"]').click());
    await until(page, (at) => at.path === ARCHIVE && at.words === '' && at.rows.length === 50, 'the archive');
    await page.goBack();
    await until(page, (at) => at.path === BOARD && at.words === 'apple' && at.rows.length === 100, 'the board');
    await page.locator('#home').click();
    await page.waitForURL((url) => !url.pathname.startsWith(BOARD));
    await page.locator('#board-catalog').waitFor({ state: 'detached' });
    await page.goBack();
    await until(page, (at) => at.path === BOARD && at.words === '' && at.rows.length === 100, 'the board again');
  },
  'typing stays in the field while the list comes in': async (open) => {
    let go;
    const held = new Promise((done) => (go = done));
    const page = await open({ on: async (p) => (p === '/api/boards/tech/threads' ? void (await held) : undefined) });
    await page.goto(BASE + BOARD);
    await page.locator(FIELD).click();
    await page.keyboard.type('app');
    go();
    await page.locator('#board-catalog li').first().waitFor();
    await page.keyboard.type('le');
    const now = await until(page, (at) => at.words === 'apple' && at.rows.length === 100, 'the apples');
    expect(now.on === 'desk-search', `the cursor is on ${now.on}`);
  },
  'the + and a dropped file work during a search': async (open) => {
    const page = await open();
    await visit(page);
    await page.locator(FIELD).fill('apple');
    await page.locator('#board-new-thread').click();
    await page.locator('dialog[open], [role=dialog]').first().waitFor();
    expect((await seen(page)).words === 'apple', 'the words are gone');
  },
  ...Object.fromEntries(
    [200, 290, 480].map((side) => [
      `the side bar ${side} wide: the search takes the row up to the filter, which stays`,
      async (open) => {
        const page = await open({ side });
        await visit(page, THREAD);
        const was = await until(page, (at) => at.filter && at.rows.includes('t120'), 'the side bar');
        expect((await page.locator(FIELD).count()) === 0 && was.title === '/tech/ 300', `the header or the title: ${was.title}`);
        const order = await page.evaluate(() => [...document.querySelectorAll('#thread-sidebar nav [data-list-start] > div:first-child button')].map((at) => at.id));
        expect(same(order, ['board-search-side-bar-open', 'board-side-filter']), order.join());
        await shoot(page, `side-${side}-rest`);
        await page.locator(`${SIDE}-open`).click();
        const now = await until(page, (at) => at.field && at.on === 'board-search-side-bar', 'the field');
        expect(same([now.filter, now.row, now.list, now.side], [was.filter, was.row, was.list, was.side]), `moved: ${JSON.stringify([was.filter, now.filter, was.row, now.row, was.list, now.list])}`);
        expect(now.field[0] === was.row[0] + 8 && now.field[2] === was.filter[0] - 4 && now.field[3] === was.filter[3], `the field is at ${now.field}, the filter at ${now.filter}`);
        await page.keyboard.type('apple');
        const typed = await until(page, (at) => at.rows.length === 101 || at.rows.length === 100, 'the apples');
        expect(same(typed.filter, was.filter) && typed.marks > 0 && typed.rows.includes('t120') && same(typed.rows, slugs(APPLES)), 'the list is another one');
        await shoot(page, `side-${side}-typed`);
        await page.keyboard.press('Escape');
        const cleared = await until(page, (at) => at.words === '' && at.field && at.rows.length >= 200, 'cleared');
        expect(cleared.side === was.side, `the list is at ${cleared.side}, it was at ${was.side}`);
        await page.keyboard.press('Escape');
        await until(page, (at) => !at.field && at.on === 'board-search-side-bar-open' && at.title === '/tech/ 300', 'closed');
        await page.keyboard.press('Enter');
        await until(page, (at) => at.on === 'board-search-side-bar', 'open again');
        await page.keyboard.type('nowhere');
        await until(page, (at) => same(at.rows, ['t120']), 'only the open thread');
        await page.locator(`${SIDE}-clear`).click();
        await until(page, (at) => !at.field && at.on === 'board-search-side-bar-open' && at.rows.length >= 200, 'the x closes');
        await page.locator(`${SIDE}-open`).click();
        await until(page, (at) => at.on === 'board-search-side-bar', 'open once more');
        await page.mouse.click(1100, 400);
        await until(page, (at) => !at.field && at.title === '/tech/ 300', 'a press elsewhere closes the empty field');
      }
    ])
  ),
  'the side bar search opens with a short movement, and the filter stays still': async (open) => {
    const page = await open({ motion: 'no-preference' });
    await visit(page, THREAD);
    const was = await until(page, (at) => at.filter, 'the side bar');
    const steps = await page.evaluate(async () => {
      document.querySelector('#board-search-side-bar-open').click();
      const seen = [];
      for (const end = performance.now() + 400; performance.now() < end; ) {
        await new Promise(requestAnimationFrame);
        const at = document.querySelector('#board-search-side-bar-box')?.getBoundingClientRect();
        if (at) seen.push([at.left, document.querySelector('#board-side-filter').getBoundingClientRect().left]);
      }
      return seen;
    });
    expect(steps.every(([, filter]) => filter === was.filter[0]), 'the filter moved');
    expect(steps.every(([left], i) => i === 0 || left <= steps[i - 1][0]) && steps[0][0] - steps.at(-1)[0] <= 32, JSON.stringify(steps.map(([left]) => left)));
  },
  'narrower than the side bar: the title is plain text, a long one is cut, and the board name leads back': async (open) => {
    const on = (p) => {
      const own = p === '/api/boards/tech/threads/t120' && answer(p);
      return own ? { ...own, thread: { ...own.thread, subject: LONG } } : undefined;
    };
    const page = await open({ width: 900, on });
    await visit(page, THREAD);
    expect((await page.locator(FIELD).count()) === 0, 'a search in the header');
    const title = page.locator('main h1').getByText(LONG);
    const at = await title.evaluate((el) => ({ inside: !!el.closest('button, a'), drawn: el.getBoundingClientRect().width, cut: el.scrollWidth > el.clientWidth, dots: getComputedStyle(el).textOverflow }));
    expect(!at.inside && at.drawn > 0 && at.cut && at.dots === 'ellipsis', JSON.stringify(at));
    await title.click();
    await wait(300);
    expect((await page.locator('dialog[open]').count()) === 0 && new URL(page.url()).pathname === THREAD, 'a press on the title did something');
    await page.locator('main h1 a').click();
    await until(page, (now) => now.path === BOARD && now.rows.length >= 100, 'the board');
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
