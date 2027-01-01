const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const BOARDS = ['tech', 'games'].map((slug, i) => ({ slug, title: slug, hue: 205 + i * 60, slots: 100, threads: 9, posts: 50, images: 9, archived: 0, category: i ? 'culture' : 'interests', postMax: 2000 }));
const picture = (n) => `/api/chat-images/pic${n}`;
const GONE = [1, 3, 5, 7];
const TAPE = '/api/chat-videos/tape';
const THREAD = { board: 'tech', slug: 'one' };

const marked = (n, state) => state.marked && GONE.includes(n);
const image = (n, state) => ({ id: `pic${n}`, src: picture(n), aspect: n % 2 ? 1.5 : 0.75, ...(marked(n, state) && { removed: true }) });
const tape = (state) => ({ id: 'f1', kind: 'video', name: state.bare ? '' : 'waves.mp4', size: 9000, src: TAPE, videoId: 'tape', posterId: 'pic7', poster: picture(7), w: 900, h: 600, durationMs: 4000, ...(state.marked && { removed: true }) });
const WORDS = ['look at the harbour from up here', 'the same place a year ago', 'three more from the walk', 'and a short film of the waves', 'this one is mine', 'nice light'];
const SHOWN = { 1: [1], 2: [3], 3: [4, 5, 6], 5: [8] };
const post = (id, state) => ({
  id, text: WORDS[id - 1] ?? `comment ${id} with a few words`, at: NOW - 9e6 + id * 60000, op: id === 1,
  images: (SHOWN[id] ?? []).map((n) => image(n, state)), audio: null, file: id === 4 ? tape(state) : null, ...(id === 4 && { fileAt: 0 }), reply: null
});
const SUBJECTS = ['the harbour this morning', 'night trains', 'rate my desk', 'old cameras', 'paper boats', 'cat thread'];
const card = (board, i, state) => {
  const thumb = [1, 20, 21, 7, 22, null][i % 6];
  return {
    slug: i ? `t${i}` : 'one', board, subject: SUBJECTS[i % 6], opNum: 1, opName: null, createdAt: NOW - i * 36e5, bumpedAt: NOW - i * 6e5, lastPostAt: NOW - i * 6e5, replies: 4, images: thumb ? 1 : 0, views: 9, sticky: false, sunk: false,
    excerpt: 'a few words', opText: 'a few words', thumb: thumb && picture(thumb), ...(marked(thumb, state) && { thumbRemoved: true }), video: thumb === 7,
    last: i ? [] : [{ no: 2, name: null, at: NOW - 5000, text: WORDS[1], thumb: picture(3), ...(state.marked && { thumbRemoved: true }) }]
  };
};
const recent = (i, state) => ({ ...card('tech', i, state), hue: 205, archived: false, text: 'first words of it', no: 1, at: NOW - i * 60000 });
const feed = (state) => many(6, (i) => ({ postId: 500 - i, board: 'tech', slug: i ? `t${i}` : 'one', subject: SUBJECTS[i], text: WORDS[i], kind: 'thread', at: NOW - i * 6e4, images: [[1], [20], [], [3, 23], [24], []][i].map((n) => image(n, state)), ...(i === 2 && { file: tape(state), fileAt: 0 }), reply: null, closed: false, sunk: false }));
const drawing = (n) => {
  const [w, h] = n % 2 ? [900, 600] : [600, 800];
  const hue = (n * 47) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="hsl(${hue} 45% 45%)"/><circle cx="${w * 0.7}" cy="${h * 0.3}" r="90" fill="hsl(${hue + 40} 70% 65%)"/><path d="M0 ${h} L${w * 0.35} ${h * 0.45} L${w * 0.6} ${h * 0.8} L${w * 0.75} ${h * 0.6} L${w} ${h}Z" fill="hsl(${hue + 160} 35% 25%)"/></svg>`;
};

function answer(url, state) {
  const p = url.pathname;
  const totals = { threads: 18, posts: 100, images: 18, archived: 0 };
  if (p === '/api/me') return { id: 'id-ann', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/boards') return { boards: BOARDS, totals, at: NOW };
  if (p === '/api/board-threads') return { boards: BOARDS.map(({ slug }) => ({ slug, threads: many(6, (i) => card(slug, i, state)), next: null })) };
  if (p === '/api/boards/tech/threads') return { board: BOARDS[0], threads: many(6, (i) => card('tech', i, state)), next: null };
  if (p === '/api/boards/tech/threads/one') return { board: BOARDS[0], thread: { subject: SUBJECTS[0], archived: false, closed: false, replies: 5, images: 7, views: 9, posts: many(6, (i) => post(i + 1, state)).filter((one) => one.id !== state.deleted), hasMoreAfter: false } };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/me/threads') return { posted: [], opened: many(5, (i) => recent(i, state)) };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/feed' && url.searchParams.get('with') === 'pictures') {
    const posts = feed(state).map((one) => ({ ...one, images: one.images.filter((image) => !image.removed), file: one.file?.removed ? null : one.file }));
    return { posts: posts.filter((one) => one.images.length || one.file), media: { images: 9, videos: 1, bytes: 9e6, upTo: 500 } };
  }
  if (p === '/api/feed') return { posts: feed(state) };
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/groups/trending') return { updated_at: 1765000000, groups: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { width = 1440, theme = 'dark', path = '/board/tech/one', state = {}, known = false, first = false } = {}) {
  const phone = width < 768;
  state.marked ??= true;
  state.asked = [];
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: theme === 'light' ? 'light' : 'dark', hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    ([theme, opened, first]) => {
      if (window !== top) return;
      let seed = 7;
      Math.random = () => (first ? 0 : (seed = (seed * 16807) % 2147483647) / 2147483647);
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      if (theme !== 'dark') localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: theme }));
      localStorage.setItem('threads:mine:id-ann', JSON.stringify({ opened, posted: [] }));
    },
    [theme, many(5, (i) => recent(i, { marked: known })), first]
  );
  await context.routeWebSocket(/.*/, () => {});
  await context.routeWebSocket(/\/rt$/, (ws) => {
    state.push = (frame) => ws.send(JSON.stringify(frame));
    ws.onMessage((raw) => {
      const said = JSON.parse(String(raw));
      if (said.type === 'hello') state.push({ type: 'ready' });
      if (said.type === 'sub') state.push({ type: 'subbed', rev: said.rev, topics: said.topics, refused: [], evicted: [] });
      state.live ||= said.type === 'sub' && said.topics.some((topic) => topic.startsWith('board:'));
    });
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const url = new URL(route.request().url());
    const n = Number(url.pathname.match(/^\/api\/chat-images\/pic(\d+)$/)?.[1]);
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (n || url.pathname === TAPE) {
      state.asked.push(n || 'tape');
      (state.urls ??= []).push(`${route.request().resourceType()} ${route.request().method()} ${url.pathname}${url.search}`);
      if (state.closed && (GONE.includes(n) || !n)) return json(410, { error: 'removed' });
      if (state.down?.includes(n)) return json(503, { error: 'down' });
      if (!n) return json(404, { error: 'none' });
      return route.fulfill({ contentType: 'image/svg+xml', body: drawing(n) }).catch(() => undefined);
    }
    const body = answer(url, state);
    return json(body === undefined ? 404 : 200, body ?? { error: 'none' });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator(path.startsWith('/board/tech/') ? '[data-post]' : 'a[href*="/board/"]').first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (width >= 768) await page.mouse.move(width * 0.7, 6);
  await wait(400);
  return page;
}

const tiles = (page, inside = 'body') =>
  page.evaluate((inside) => {
    const root = document.querySelector(inside);
    return [...(root?.querySelectorAll('[data-removed-tile]') ?? [])].map((tile) => {
      const at = tile.getBoundingClientRect();
      const face = tile.querySelector('img');
      const word = tile.querySelector('[aria-hidden]');
      return { width: at.width, height: at.height, label: tile.getAttribute('aria-label'), word: getComputedStyle(word).display !== 'none', face: face.complete && face.naturalWidth > 0 && face.getBoundingClientRect().height > 5 };
    });
  }, inside);
const until = async (read, good, what) => {
  let now;
  for (const end = Date.now() + 8000; Date.now() < end; await wait(50)) {
    now = await read();
    if (good(now)) return now;
  }
  throw new Error(`${what}: ${JSON.stringify(now)}`);
};
const counted = async (page, inside, count, what = inside) => {
  const seen = await until(() => tiles(page, inside), (now) => now.length === count && now.every((one) => one.face), `${count} tiles in ${what}`);
  expect(seen.every((one) => one.label === 'removed' && one.width > 5 && one.height > 5), `${what}: ${JSON.stringify(seen)}`);
  return seen;
};
const room = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const at = el.getBoundingClientRect();
      return [at.x, at.y, at.width, at.height].map((v) => Math.round(v * 10) / 10).join(' ');
    };
    return [...document.querySelectorAll('[data-post], [data-post] button, #thread-sidebar a, #board-catalog a, #phone-board-list a, #home-top a, #home-recent-list a, #home-feed a, #front-page a')].filter((el) => !el.closest('#home-gallery')).map((el) => `${el.id || el.tagName} ${box(el)}`);
  });
const drawnAll = (page) => page.waitForFunction(() => [...document.querySelectorAll('img[src*="/api/chat-images/"]')].every((img) => img.complete)).catch(() => undefined);
const never = (state, what) => {
  const asked = [...new Set(state.asked)].filter((one) => one === 'tape' || GONE.includes(one));
  expect(asked.length === 0, `${what} asked for removed pictures: ${state.urls.filter((one) => asked.some((n) => one.includes(n === 'tape' ? n : `pic${n}`)))}`);
};
const shoot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const view = (page) =>
  page.evaluate(() => {
    const open = document.querySelector('#chat-picture-view [data-media-slide="open"]');
    return {
      open: !!document.querySelector('#chat-picture-view'),
      count: document.querySelector('#chat-picture-count')?.textContent ?? null,
      removed: !!open?.querySelector('[data-media-removed] [data-removed-tile]'),
      picture: open?.querySelector('[data-media-picture]')?.getAttribute('src')?.split('/').pop().split('?')[0] ?? null,
      strip: document.querySelectorAll('#chat-picture-view [data-strip-look="removed"] [data-removed-tile]').length,
      save: !!document.querySelector('#chat-picture-view a[download], #chat-picture-view [aria-label^="download"]')
    };
  });
const frame = (srcs) => ({ type: 'board_picture_removed', board: 'tech', slug: 'one', postId: 1, srcs });

const TESTS = {
  'a thread shows the tile in the first post, in comments and for a video': async (open) => {
    for (const width of [1440, 390]) {
      const state = { closed: true };
      const page = await open({ width, state });
      for (const id of ['#p1-media', '#p2-media', '#p3-media', '#p4-media']) await counted(page, id, 1, `${id} at ${width}`);
      expect((await tiles(page, '#p1-media'))[0].word, `no word under the face at ${width}`);
      expect((await page.locator('#p3-media img[src*="/api/chat-images/"]').count()) === 2, `the other pictures of the comment are gone at ${width}`);
      expect((await page.locator('#p4-media [data-play-mark]').count()) === 0, `a removed video can be played at ${width}`);
      await shoot(page, `thread-${width}`);
    }
  },
  'cards, the side list, the board list and home show the tile, and ask for no removed picture': async (open) => {
    for (const [name, width, path, inside, count] of [
      ['side', 1440, '/board/tech/one', '#thread-sidebar', 2],
      ['cards', 1440, '/board/tech', '#board-catalog', 2],
      ['cards', 390, '/board/tech', '#phone-board-list', 2],
      ['boards', 1440, '/board', '#page', 4],
      ['recent', 1440, '/', '#home-recent-list', 2],
      ['posts', 1440, '/', '#home-feed', 3],
      ['home', 390, '/', '#front-page', 4]
    ]) {
      const state = { closed: true };
      const page = await open({ width, path, state, known: true });
      await counted(page, inside, count, `${name} at ${width}`);
      if (path === '/' && width >= 768) {
        const big = (await tiles(page, '#home-top')).filter((one) => one.width > 120);
        expect(big.length > 0 && big.every((one) => one.word), `bulletin: ${JSON.stringify(big)}`);
      }
      never(state, `${name} at ${width}`);
      await shoot(page, `${name}-${width}`);
    }
  },
  'the tile takes the room the picture had': async (open) => {
    for (const [width, path] of [[1440, '/board/tech/one'], [390, '/board/tech/one'], [1440, '/board/tech'], [390, '/board/tech'], [1440, '/'], [390, '/']]) {
      const [before, after] = await Promise.all([false, true].map((marked) => open({ width, path, state: { marked } })));
      await Promise.all([drawnAll(before), drawnAll(after)]);
      const [was, now] = [await room(before), await room(after)];
      expect(was.length > 5, `only ${was.length} boxes at ${width} ${path}`);
      const moved = was.map((one, i) => [one, now[i]]).filter(([a, b]) => a !== b);
      expect(moved.length === 0 && now.length === was.length, `${path} at ${width}: ${JSON.stringify(moved.slice(0, 3))}`);
    }
  },
  'the wide picture over a board is one that is still there': async (open) => {
    const state = { closed: true };
    const page = await open({ path: '/board/tech', state, known: true, first: true });
    const banner = () => page.evaluate(() => [document.querySelector('#page section img[fetchpriority]')?.getAttribute('src') ?? null, document.querySelectorAll('#page section [data-removed-tile]').length].join());
    await until(banner, (now) => now === `${picture(20)},0`, 'the first picture that is there');
    never(state, 'the board');
    await until(async () => !!state.live, (live) => live, 'no live news');
    state.push(frame([picture(20)]));
    await until(banner, (now) => now === `${picture(21)},0`, 'the next picture');
    state.push(frame([picture(21), picture(22)]));
    await until(banner, (now) => now === ',1', 'the tile once none is left');
  },
  'the viewer shows the tile in its place, next and back still work': async (open) => {
    for (const width of [1440, 390]) {
      const state = { closed: true };
      const page = await open({ width, state });
      await page.locator('#p3-media button').first().click();
      await until(() => view(page), (now) => now.picture === 'pic4', `the first picture at ${width}`);
      await until(() => view(page), (now) => now.strip === 1, `one tile in the strip at ${width}`);
      await page.keyboard.press('ArrowRight');
      const now = await until(() => view(page), (one) => one.removed, `the tile in the viewer at ${width}`);
      expect(now.picture === null && !now.save, `a removed picture can be saved at ${width}: ${JSON.stringify(now)}`);
      await wait(300);
      await shoot(page, `viewer-${width}`);
      await page.locator('#chat-picture-view [data-media-slide="open"] [data-removed-tile]').click();
      await wait(600);
      expect((await view(page)).open, `a press on the tile closes the viewer at ${width}`);
      await page.keyboard.press('ArrowRight');
      await until(() => view(page), (one) => one.picture === 'pic6', `the third picture at ${width}`);
      await page.keyboard.press('ArrowLeft');
      await until(() => view(page), (one) => one.removed, `back on the tile at ${width}`);
      await page.keyboard.press('ArrowLeft');
      await until(() => view(page), (one) => one.picture === 'pic4', `back on the first at ${width}`);
      expect(!state.asked.includes(5), `the viewer asked for the removed picture at ${width}`);
      await page.keyboard.press('Escape');
      await until(() => view(page), (one) => !one.open, `closed at ${width}`);
    }
  },
  'a hovered row of recent and of new posts shows the tile in its card': async (open) => {
    const page = await open({ path: '/', state: { closed: true } });
    for (const row of ['#home-recent-list a', '#home-feed a']) {
      await page.locator(row).first().hover();
      const read = () =>
        page.evaluate(() => [...document.querySelectorAll('[data-preview] [data-removed-tile]')].filter((one) => one.checkVisibility?.({ visibilityProperty: true }) ?? true).map((one) => one.getBoundingClientRect().width));
      const seen = await until(read, (now) => now.length > 0 && now.every((one) => one > 60), `the tile in the card of ${row}`);
      expect(seen.length === 1, `${row}: ${seen}`);
      await shoot(page, `hover-${row.slice(1, 9)}`);
      await page.mouse.move(1008, 6);
      await wait(400);
    }
  },
  'an open page takes the tile from the live news, without a reload and without a move': async (open) => {
    for (const [width, path, inside] of [[1440, '/board/tech/one', '#p1-media'], [390, '/board/tech/one', '#p1-media'], [1440, '/', '#home-recent-list'], [1440, '/board/tech', '#board-catalog']]) {
      const state = { marked: false };
      const page = await open({ width, path, state });
      await until(async () => !!state.live, (live) => live, `no live news at ${width} ${path}`);
      await drawnAll(page);
      expect((await tiles(page)).length === 0, `a tile before anything was removed at ${width} ${path}`);
      const was = await room(page);
      await page.evaluate(() => (window.sameLoad = true));
      state.closed = true;
      state.push(frame([picture(1)]));
      await counted(page, inside, 1, `${inside} at ${width}`);
      await until(() => page.evaluate(() => [...document.querySelectorAll('img')].map((img) => img.getAttribute('src')).filter((src) => /\/pic1(\?|$)/.test(src))), (left) => left.length === 0, `the picture is still on the page at ${width} ${path}`);
      const moved = (await room(page)).filter((one, i) => one !== was[i]);
      expect(moved.length === 0 && (await page.evaluate(() => window.sameLoad)), `moved at ${width} ${path}: ${moved.slice(0, 3)}`);
    }
  },
  'a taken down video has no file name on a phone, and its line keeps its room': async (open) => {
    const figure = (page) =>
      page.evaluate(() => {
        const button = document.querySelector('#p4-media');
        const box = (el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [x, y, width, height].join(' ');
        };
        return [button.parentElement, button, button.nextElementSibling].map(box).join(' | ');
      });
    const named = (page) => page.evaluate(() => document.documentElement.outerHTML.includes('waves.mp4'));
    const unnamed = (page, what) => until(() => named(page), (now) => !now, `the name ${what}`);
    const state = { marked: false };
    const page = await open({ width: 390, state });
    await until(async () => !!state.live, (live) => live, 'no live news');
    await drawnAll(page);
    const [was, rooms] = [await figure(page), (await room(page)).join()];
    expect((await page.locator('#p4').innerText()).includes('waves.mp4'), 'a video that is there has no name');
    state.push(frame([picture(1)]));
    await counted(page, '#p1-media', 1);
    expect(await named(page), 'the name went with another picture');
    await page.evaluate(() => (window.sameLoad = true));
    state.closed = true;
    state.push(frame([picture(7), TAPE]));
    await counted(page, '#p4-media', 1);
    await unnamed(page, 'after the live news');
    expect((await figure(page)) === was && (await room(page)).join() === rooms && (await page.evaluate(() => window.sameLoad)), `moved: ${was} became ${await figure(page)}`);
    for (const bare of [false, true]) {
      const fresh = await open({ width: 390, state: { closed: true, bare } });
      await counted(fresh, '#p4-media', 1);
      await unnamed(fresh, bare ? 'in an answer without it' : 'in an older answer');
      expect((await figure(fresh)) === was && (await room(fresh)).join() === rooms, `another place in an answer ${bare ? 'without' : 'with'} the name: ${await figure(fresh)}`);
    }
  },
  'the media tab of home turns one into the tile, in its place': async (open) => {
    const state = { marked: false };
    const page = await open({ path: '/', state });
    await until(async () => !!state.live, (live) => live, 'no live news');
    await page.locator('#home-media-title').click();
    const strip = () => page.evaluate(() => [...document.querySelectorAll('#home-gallery li')].map((one) => `${Math.round(one.getBoundingClientRect().x)} ${Math.round(one.getBoundingClientRect().y)}${one.querySelector('[data-removed-tile]') ? ' removed' : ''}`));
    const was = await until(strip, (now) => now.length > 3, 'the gallery');
    state.closed = true;
    state.push(frame([picture(20)]));
    const now = await until(strip, (one) => one.some((place) => place.endsWith('removed')), 'the tile in the gallery');
    expect(now.map((one) => one.replace(' removed', '')).join() === was.join() && now[1].endsWith('removed'), `${was} became ${now}`);
  },
  'an open viewer turns to the tile when its picture is taken down': async (open) => {
    const state = { marked: false };
    const page = await open({ state });
    await until(async () => !!state.live, (live) => live, 'no live news');
    await page.locator('#p3-media button').nth(1).click();
    await until(() => view(page), (now) => now.picture === 'pic5', 'the picture');
    state.closed = true;
    state.push(frame([picture(5)]));
    const now = await until(() => view(page), (one) => one.removed, 'the tile');
    expect(now.count === '2 / 3', `the viewer moved on to ${now.count}`);
  },
  'a picture that fails on the network gets no tile': async (open) => {
    for (const width of [1440, 390]) {
      const state = { marked: false, down: [1, 3, 8] };
      const page = await open({ width, state });
      await until(async () => state.asked.includes(8) || state.asked.includes(1), (asked) => asked, 'nothing was asked for');
      await wait(800);
      expect((await tiles(page)).length === 0, `a tile for a failed load at ${width}`);
    }
  },
  'an answer of the older version, without the mark, gets no tile': async (open) => {
    const page = await open({ state: { marked: false, closed: true } });
    await wait(800);
    expect((await tiles(page)).length === 0, 'the page guessed from the refusal');
  },
  'a deleted comment leaves no tile': async (open) => {
    const page = await open({ state: { closed: true, deleted: 2 } });
    await counted(page, '#p1-media', 1);
    expect((await page.locator('#p2, #p2-media').count()) === 0, 'the deleted comment is there');
  },
  'the tile reads in the light theme': async (open) => {
    const page = await open({ theme: 'light', state: { closed: true } });
    await counted(page, '#p1-media', 1);
    const [tile, wall] = await page.evaluate(() => [getComputedStyle(document.querySelector('#p1-media [data-removed-tile]')).backgroundColor, getComputedStyle(document.body).backgroundColor]);
    const light = (colour) => colour.match(/\d+/g).slice(0, 3).every((one) => Number(one) > 200);
    expect(light(tile) && light(wall), `tile ${tile} on ${wall}`);
    await shoot(page, 'light-1440');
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
          const start = Date.now();
          try {
            await run(async (options) => {
              const page = await open(browser, options);
              pages.push(page);
              return page;
            });
            const errors = pages.flatMap((page) => page.errors);
            expect(errors.length === 0, `page errors: ${errors}`);
            console.log(`PASS  ${engine}: ${name}  ${Date.now() - start} ms`);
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
