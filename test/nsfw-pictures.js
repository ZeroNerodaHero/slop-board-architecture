const { crc32, deflateSync } = require('node:zlib');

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
const NSFW = [1, 3, 5, 7];
const chunk = (kind, body) => {
  const named = Buffer.concat([Buffer.from(kind), body]);
  const size = Buffer.alloc(4);
  const sum = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  sum.writeUInt32BE(crc32(named));
  return Buffer.concat([size, named, sum]);
};
const COVER_PNG = (() => {
  const [w, h] = [32, 21];
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2], 8);
  const rows = many(h, (y) => Buffer.from([0, ...many(w, (x) => [70 + x * 4, 90 + y * 4, 190 - x * 2 - y * 2]).flat()]));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
})();
const COVER = `data:image/png;base64,${COVER_PNG.toString('base64')}`;
const TAPE = '/api/chat-videos/tape';
const THREAD = { board: 'tech', slug: 'one' };

const marked = (n, state) => state.marked && NSFW.includes(n);
const image = (n, state) => ({ id: `pic${n}`, src: picture(n), aspect: n % 2 ? 1.5 : 0.75, ...(marked(n, state) && { cover: COVER }) });
const tape = (state) => ({ id: 'f1', kind: 'video', name: 'waves.mp4', size: 9000, src: TAPE, videoId: 'tape', posterId: 'pic7', poster: picture(7), w: 900, h: 600, durationMs: 4000, ...(state.marked && { cover: COVER }) });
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
    excerpt: 'a few words', opText: 'a few words', thumb: thumb && picture(thumb), ...(marked(thumb, state) && { thumbCover: COVER }), video: thumb === 7,
    last: i ? [] : [{ no: 2, name: null, at: NOW - 5000, text: WORDS[1], thumb: picture(3), ...(state.marked && { thumbCover: COVER }) }]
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
  if (p === '/api/boards/tech/threads/one') return { board: BOARDS[0], thread: { subject: SUBJECTS[0], archived: false, closed: false, replies: 5, images: 7, views: 9, posts: many(6, (i) => post(i + 1, state)), hasMoreAfter: false } };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/me/threads') return { posted: [], opened: many(5, (i) => recent(i, state)) };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/feed' && url.searchParams.get('with') === 'pictures') {
    const posts = feed(state).map((one) => ({ ...one, images: one.images.filter((image) => !image.cover), file: one.file?.cover ? null : one.file }));
    return { posts: posts.filter((one) => one.images.length || one.file), media: { images: 9, videos: 1, bytes: 9e6, upTo: 500 } };
  }
  if (p === '/api/feed') return { posts: feed(state) };
  if (p === '/api/search/all') {
    state.searched = true;
    const none = { items: [], more: false };
    return { boards: none, threads: { items: [{ ...recent(0, state), slug: 'found', line: 'the **harbour** from up here' }], more: false }, replies: none, groups: none, people: none };
  }
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/groups/trending') return { updated_at: 1765000000, groups: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { width = 1440, theme = 'dark', path = '/board/tech/one', state = {}, known = false, first = false, view = null } = {}) {
  const phone = width < 768;
  state.marked ??= true;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: theme === 'light' ? 'light' : 'dark', hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    ([theme, opened, first, view]) => {
      if (window !== top) return;
      let seed = 7;
      Math.random = () => (first ? 0 : (seed = (seed * 16807) % 2147483647) / 2147483647);
      if (view) localStorage.setItem('boards:view', view);
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      if (theme !== 'dark') localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: theme }));
      localStorage.setItem('threads:mine:id-ann', JSON.stringify({ opened, posted: [] }));
    },
    [theme, many(5, (i) => recent(i, { marked: known })), first, view]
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
      (state.urls ??= []).push(`${route.request().method()} ${url.pathname}${url.search}`);
      if (state.marked && (NSFW.includes(n) || !n) && !url.searchParams.has('show')) return json(409, { error: 'sensitive' });
      if (!n) return json(404, { error: 'none' });
      return route.fulfill({ contentType: 'image/svg+xml', body: drawing(n) }).catch(() => undefined);
    }
    if (url.pathname === '/api/board-images') {
      (state.uploads ??= []).push(url.searchParams.get('board'));
      return state.takes ? json(201, { id: 'made', aspect: 1.5, cover: COVER }) : json(422, { error: 'no nsfw on this board', code: 'no_nsfw' });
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

const covers = (page, inside = 'body') =>
  page.evaluate((inside) => {
    const root = document.querySelector(inside);
    return [...(root?.querySelectorAll('[data-nsfw-cover]') ?? [])].map((cover) => {
      const at = cover.getBoundingClientRect();
      const blur = cover.querySelector('img');
      return { width: at.width, height: at.height, word: getComputedStyle(cover.querySelector('[data-nsfw-word]')).display !== 'none', blur: blur.complete && blur.naturalWidth > 0 && blur.src.startsWith('data:') };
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
  const seen = await until(() => covers(page, inside), (now) => now.length === count && now.every((one) => one.blur), `${count} covers in ${what}`);
  expect(seen.every((one) => one.width > 5 && one.height > 5), `${what}: ${JSON.stringify(seen)}`);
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
const shoot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const view = (page) =>
  page.evaluate(() => {
    const open = document.querySelector('#chat-picture-view [data-media-slide="open"]');
    return {
      open: !!document.querySelector('#chat-picture-view'),
      count: document.querySelector('#chat-picture-count')?.textContent ?? null,
      covered: !!open?.querySelector('[data-media-covered] [data-nsfw-cover]'),
      picture: open?.querySelector('[data-media-picture]')?.getAttribute('src')?.split('/').pop().split('?')[0] ?? null,
      strip: document.querySelectorAll('#chat-picture-view [data-strip-look="covered"] [data-nsfw-cover]').length,
      save: !!document.querySelector('#chat-picture-view a[download], #chat-picture-view [aria-label^="download"]')
    };
  });

const SHOW = /[?&]show=1/;
const early = (state) => state.urls?.filter((one) => NSFW.some((n) => new RegExp(`/pic${n}(\\?|$)`).test(one)) || one.includes('/tape')) ?? [];
const never = (state, what) => expect(early(state).length === 0, `${what} asked for covered pictures: ${early(state)}`);

const TESTS = {
  'a thread covers the first post, comments and a video, and asks for none of them': async (open) => {
    for (const width of [1440, 390]) {
      const state = {};
      const page = await open({ width, state });
      for (const id of ['#p1-media', '#p2-media', '#p3-media', '#p4-media']) await counted(page, id, 1, `${id} at ${width}`);
      expect((await covers(page, '#p1-media'))[0].word, `no word on the cover at ${width}`);
      expect((await page.locator('#p3-media img[src*="/api/chat-images/"]').count()) === 2, `the clean pictures of the comment are gone at ${width}`);
      expect((await page.locator('#p4-media [data-play-mark]').count()) === 0, `a covered video can be played at ${width}`);
      await wait(600);
      never(state, `the thread at ${width}`);
      await shoot(page, `thread-${width}`);
    }
  },
  'cards, the side list, the lists and home are covered': async (open) => {
    for (const [name, width, path, inside, count, more] of [
      ['side', 1440, '/board/tech/one', '#thread-sidebar', 2],
      ['cards', 1440, '/board/tech', '#board-catalog', 2],
      ['rows', 1440, '/board/tech', '#page', 3, { view: 'list' }],
      ['cards', 390, '/board/tech', '#phone-board-list', 2],
      ['boards', 1440, '/board', '#page', 4],
      ['recent', 1440, '/', '#home-recent-list', 2],
      ['posts', 1440, '/', '#home-feed', 3],
      ['home', 390, '/', '#front-page', 4]
    ]) {
      const state = {};
      const page = await open({ width, path, state, known: true, ...more });
      await counted(page, inside, count, `${name} at ${width}`);
      if (path === '/' && width >= 768) {
        const big = (await covers(page, '#home-top')).filter((one) => one.width > 120);
        expect(big.length > 0 && big.every((one) => one.word), `bulletin: ${JSON.stringify(big)}`);
      }
      await wait(600);
      never(state, `${name} at ${width}`);
      await shoot(page, `${name}-${width}`);
    }
  },
  'the cover takes the room the picture had': async (open) => {
    for (const [width, path] of [[1440, '/board/tech/one'], [390, '/board/tech/one'], [1440, '/board/tech'], [390, '/board/tech'], [1440, '/'], [390, '/']]) {
      const [before, after] = await Promise.all([false, true].map((marked) => open({ width, path, state: { marked } })));
      await Promise.all([drawnAll(before), drawnAll(after)]);
      const [was, now] = [await room(before), await room(after)];
      expect(was.length > 5, `only ${was.length} boxes at ${width} ${path}`);
      const moved = was.map((one, i) => [one, now[i]]).filter(([a, b]) => a !== b);
      expect(moved.length === 0 && now.length === was.length, `${path} at ${width}: ${JSON.stringify(moved.slice(0, 3))}`);
    }
  },
  'the first press shows the picture in its place, the next one opens it': async (open) => {
    for (const width of [1440, 390]) {
      const state = {};
      const page = await open({ width, state });
      await drawnAll(page);
      const was = await room(page);
      const button = page.locator('#p1-media [aria-label="show nsfw picture"], #p1-media[aria-label="show nsfw picture"]');
      await button.click();
      await until(() => page.evaluate(() => [...document.querySelectorAll('#p1-media img')].map((img) => `${img.getAttribute('src')} ${img.complete && img.naturalWidth > 0}`).join()), (now) => now === `${picture(1)}?show=1 true`, `the picture at ${width}`);
      expect((await covers(page, '#p1-media')).length === 0, `the cover is still there at ${width}`);
      expect(early(state).every((one) => one.includes('/pic1') && SHOW.test(one)), `more than the pressed one at ${width}: ${early(state)}`);
      expect((await room(page)).join() === was.join(), `a press moved the page at ${width}`);
      expect(!(await view(page)).open, `the first press opened the viewer at ${width}`);
      await shoot(page, `thread-shown-${width}`);
      await page.locator('#p1-media').locator('button').or(page.locator('button#p1-media')).first().click();
      const seen = await until(() => view(page), (now) => now.open && now.picture === 'pic1', `the viewer at ${width}`);
      expect(seen.save && !seen.covered, `a shown picture is covered in the viewer at ${width}`);
    }
  },
  'enter and space press the cover': async (open) => {
    for (const key of ['Enter', ' ']) {
      const state = {};
      const page = await open({ state });
      await page.locator('#p1-media button').focus();
      await page.keyboard.press(key);
      await until(async () => (await covers(page, '#p1-media')).length, (left) => left === 0, `the cover after ${key}`);
      expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'open image'), `the focus left the picture after ${key}`);
    }
  },
  'a video shows its still on one press and plays on the next': async (open) => {
    for (const width of [1440, 390]) {
      const state = {};
      const page = await open({ width, state });
      const button = page.locator('#p4-media').locator('button').or(page.locator('button#p4-media')).first();
      await button.click();
      await until(() => page.locator('#p4-media [data-play-mark]').count(), (now) => now === 1, `the play mark at ${width}`);
      await wait(400);
      expect(!early(state).some((one) => one.includes('/tape')), `the video was asked for before it was played at ${width}`);
      expect(early(state).length > 0 && early(state).every((one) => SHOW.test(one) && one.includes('/pic7')), `the still at ${width}: ${early(state)}`);
      await button.click();
      await until(async () => early(state).filter((one) => one.includes('/tape')), (now) => now.length > 0 && now.every((one) => SHOW.test(one)), `the video at ${width}`);
    }
  },
  'the viewer covers it in its place, and one press shows it': async (open) => {
    for (const width of [1440, 390]) {
      const state = {};
      const page = await open({ width, state });
      await page.locator('#p3-media button').first().click();
      await until(() => view(page), (now) => now.picture === 'pic4' && now.strip === 1, `the first picture at ${width}`);
      await page.keyboard.press('ArrowRight');
      const now = await until(() => view(page), (one) => one.covered, `the cover in the viewer at ${width}`);
      expect(now.picture === null && !now.save && now.count === '2 / 3', `a covered picture can be saved at ${width}: ${JSON.stringify(now)}`);
      await wait(600);
      never(state, `the viewer at ${width}`);
      const size = () => page.evaluate(() => {
        const at = document.querySelector('#chat-picture-view [data-media-slide="open"] :is([data-media-covered], [data-media-picture])').getBoundingClientRect();
        return [at.x, at.y, at.width, at.height].map(Math.round);
      });
      const was = await size();
      await shoot(page, `viewer-${width}`);
      await page.locator('#chat-picture-view [data-media-covered]').click();
      const shown = await until(() => view(page), (one) => one.picture === 'pic5' && !one.covered, `the picture in the viewer at ${width}`);
      expect(shown.save, `no download of a shown picture at ${width}`);
      await until(size, (is) => is.every((one, i) => Math.abs(one - was[i]) <= 1), `the place at ${width}, was ${was}`);
      expect(early(state).every((one) => SHOW.test(one) && one.includes('/pic5')), `the press at ${width}: ${early(state)}`);
      await page.keyboard.press('Escape');
      await until(() => view(page), (one) => !one.open, `closed at ${width}`);
      expect((await covers(page, '#p3-media')).length === 0, `the post covers it again at ${width}`);
      expect((await covers(page, '#p1-media')).length === 1, `another picture lost its cover at ${width}`);
    }
  },
  'the gallery of a thread covers a video, and a press leaves it paused': async (open) => {
    const state = {};
    const page = await open({ state });
    await page.locator('#thread-pictures').click();
    await until(() => view(page), (now) => now.covered, 'the first one in the gallery');
    await wait(400);
    for (let i = 0; i < 9 && (await page.locator('#chat-picture-view [data-media-covered][aria-label="show nsfw video"]').count()) === 0; i++) {
      await page.keyboard.press('ArrowRight');
      await wait(150);
    }
    await wait(500);
    never(state, 'the gallery');
    await page.locator('#chat-picture-view [aria-label="show nsfw video"]').click();
    await page.locator('#chat-video-view').waitFor();
    await wait(500);
    expect(await page.evaluate(() => document.querySelector('#chat-video-view').paused && !document.querySelector('#chat-video-play[aria-label="pause"]')), 'the video plays by itself');
    expect(early(state).every((one) => SHOW.test(one)), `without show: ${early(state)}`);
  },
  'a swipe onto a covered picture shows the cover': async (open) => {
    const state = {};
    const page = await open({ width: 390, state });
    await page.locator('#p3-media button').first().click();
    await until(() => view(page), (now) => now.picture === 'pic4', 'the first picture');
    const swipe = () => page.evaluate(async () => {
      const from = document.elementFromPoint(300, 400);
      const fire = (type, x) => {
        const touch = { identifier: 1, target: from, clientX: x, clientY: 400, pageX: x, pageY: 400, screenX: x, screenY: 400 };
        const list = type === 'touchend' ? [] : [touch];
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, { touches: list, targetTouches: list, changedTouches: [touch] });
        from.dispatchEvent(event);
      };
      fire('touchstart', 300);
      for (let x = 290; x >= 80; x -= 30) {
        fire('touchmove', x);
        await new Promise((done) => setTimeout(done, 16));
      }
      fire('touchend', 80);
    });
    await swipe();
    await until(() => view(page), (now) => now.covered && now.count === '2 / 3', 'the cover after a swipe');
    await wait(600);
    never(state, 'the swipe');
    await swipe();
    await until(() => view(page), (now) => now.picture === 'pic6', 'a swipe that starts on the cover');
    never(state, 'the second swipe');
  },
  'a shown picture is covered again after leaving the thread': async (open) => {
    const state = {};
    const page = await open({ state });
    await page.locator('#p1-media button').click();
    await until(async () => (await covers(page, '#p1-media')).length, (left) => left === 0, 'the press');
    await page.locator('#thread-sidebar a[href="/board/tech/t1"]').first().click();
    await until(() => page.evaluate(() => location.pathname), (now) => now === '/board/tech/t1', 'the other thread');
    await counted(page, '#thread-sidebar', 2, 'the side list after leaving');
    await page.goBack();
    await counted(page, '#p1-media', 1, 'the thread again');
  },
  'a hovered row shows the cover in its card': async (open) => {
    const state = {};
    const page = await open({ path: '/', state, known: true });
    for (const row of ['#home-recent-list a', '#home-feed a']) {
      await page.locator(row).first().hover();
      const read = () => page.evaluate(() => [...document.querySelectorAll('[data-preview] [data-nsfw-cover]')].map((one) => one.getBoundingClientRect().width));
      await until(read, (now) => now.length === 1 && now[0] > 60, `the cover in the card of ${row}`);
      await wait(600);
      never(state, row);
      await shoot(page, `hover-${row.slice(1, 9)}`);
      await page.mouse.move(1008, 6);
      await wait(400);
    }
  },
  'a picture of a list row shows on one press and opens on the next': async (open) => {
    const state = {};
    const page = await open({ path: '/board/tech', state, view: 'list' });
    const button = page.locator('button[aria-label="show nsfw picture"]').first();
    await button.click();
    await until(async () => early(state).length, (now) => now > 0, 'the picture');
    expect(early(state).every((one) => SHOW.test(one)), `without show: ${early(state)}`);
    await page.locator('button[aria-label="open picture"]').first().click();
    await until(() => view(page), (now) => now.open && !now.covered, 'the viewer');
  },
  'search results are covered': async (open) => {
    for (const width of [1440, 390]) {
      const state = {};
      const page = await open({ width, path: width < 768 ? '/' : '/board', state, known: true });
      if (width < 768) await page.locator('#home-search-open').click();
      await page.locator(width < 768 ? '#home-search' : '#desk-search').fill('harbour');
      await until(async () => (await covers(page)).length && state.searched, (now) => now, `the results at ${width}`);
      await until(() => page.evaluate(() => [...document.querySelectorAll('a[href="/board/tech/found"] [data-nsfw-cover]')].length), (now) => now === 1, `the found thread at ${width}`);
      await wait(500);
      never(state, `the search at ${width}`);
      await shoot(page, `search-${width}`);
    }
  },
  'the media tab and the picture over a board leave them out': async (open) => {
    const state = { listed: true };
    const page = await open({ path: '/', state });
    await page.locator('#home-media-title').click();
    await until(() => page.locator('#home-gallery li').count(), (now) => now > 0, 'the gallery');
    await wait(500);
    expect((await covers(page, '#home-gallery')).length === 0, 'a cover in the media tab');
    never(state, 'the media tab');
    const board = {};
    const top = await open({ path: '/board/tech', state: board, first: true });
    await until(() => top.evaluate(() => document.querySelector('#page section img[fetchpriority]')?.getAttribute('src')), (now) => now === picture(20), 'the first clean picture');
    never(board, 'the board');
  },
  'a new post that comes in live is covered at once': async (open) => {
    const state = {};
    const page = await open({ state });
    await until(async () => !!state.live, (live) => live, 'no live news');
    state.push({ type: 'board_post', board: 'tech', slug: 'one', post: { ...post(6, state), id: 7, op: false, text: 'just now', images: [image(3, state)] }, closed: false });
    await counted(page, '#p7-media', 1);
    await wait(400);
    never(state, 'the live post');
  },
  'an answer without covers draws pictures as before': async (open) => {
    const page = await open({ state: { marked: false } });
    await drawnAll(page);
    expect((await covers(page)).length === 0, 'a cover without a mark');
  },
  'the composer names the board, tells why it refuses and marks what it takes': async (open) => {
    for (const width of [1440, 390]) {
      for (const takes of [false, true]) {
        const state = { takes };
        const page = await open({ width, path: '/board/tech', state });
        await page.locator('#board-new-thread').click();
        await page.locator('#thread-subject').fill('shapes');
        await page.setInputFiles('#thread-image-file', [{ name: 'shapes.png', mimeType: 'image/png', buffer: COVER_PNG }]);
        if (takes) await page.locator('[data-nsfw-mark]').first().waitFor({ timeout: 8000 });
        else {
          await wait(900);
          await page.locator('#thread-send').click();
          await until(() => page.evaluate(() => document.body.innerText.includes('no nsfw on this board')), (now) => now, `the words at ${width}`);
        }
        expect(state.uploads.length > 0 && state.uploads.every((one) => one === 'tech'), `boards named: ${state.uploads}`);
        await shoot(page, `composer-${takes ? 'on' : 'off'}-${width}`);
      }
    }
  },
  'the cover reads in the light theme': async (open) => {
    const page = await open({ theme: 'light', state: {} });
    await counted(page, '#p1-media', 1);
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
