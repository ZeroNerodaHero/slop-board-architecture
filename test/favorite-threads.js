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
const LISTED = [['anime', 330], ['games', 265], ['tech', 205], ['auto', 20], ['music', 290], ['soc', 160], ['random', 100], ['meta', 0], ['ai', 45]];
const boards = LISTED.map(([slug, hue]) => ({ slug, title: slug, hue, slots: 100, threads: 30, posts: 270, images: 30, archived: 1, category: 'main', postMax: 2000 }));
const SUBJECTS = ['a quiet harbour before the storm', 'what are you building this winter', 'rate my desk', 'night trains', 'the best noodles in town', 'old cameras and where to find film', 'cat thread', 'learning to draw every day', 'maps of places that are gone', 'post your view'];
const thread = (i, more = {}) => {
  const [board, hue] = LISTED[(i * 4 + 2) % LISTED.length];
  return { board, hue, slug: `t${i}`, subject: SUBJECTS[i % 10], archived: false, excerpt: 'the first words of it', text: 'the first words of it', thumb: `/api/chat-images/pic${i}`, video: false, no: 100 + i, ...more };
};
const placeOf = ({ board, slug }) => `${board}/${slug}`;
const opened = (count) => many(count, (i) => ({ ...thread(i), at: NOW - i * 60000 }));
const starred = (from, count, unread = () => 0) => many(count, (i) => ({ ...thread(from + i), at: NOW - i * 60000, unread: unread(i) }));
const scene = (name, thumb) => {
  const seed = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 7);
  const at = (i, most) => (seed * (i + 3) * 37) % most;
  const sky = at(1, 360);
  const light = [92, 55, 14][seed % 3];
  const tall = seed % 2 ? 0.6875 : 1.25;
  const scale = thumb ? thumb / Math.min(1200, 1200 * tall) : 1;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(1200 * scale)}" height="${Math.round(1200 * tall * scale)}" viewBox="0 0 320 220" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${sky} 60% ${light}%)"/><stop offset="1" stop-color="hsl(${(sky + 50) % 360} 70% ${Math.min(95, light + 20)}%)"/></linearGradient></defs><rect width="320" height="220" fill="url(#s)"/><circle cx="${60 + at(2, 200)}" cy="${40 + at(3, 50)}" r="${18 + at(4, 20)}" fill="hsl(45 90% 75%)"/>${many(6, (i) => `<path d="M${i * 60 - 40} 220 L${i * 60 + 20} ${90 + at(i + 5, 70)} L${i * 60 + 90} 220Z" fill="hsl(${(sky + 120 + i * 9) % 360} 35% ${20 + ((i * 11 + seed) % 45)}%)"/>`).join('')}</svg>`;
};
const card = (board, i) => ({ slug: `t${i}`, board, subject: SUBJECTS[i % 10], opNum: i + 1, opName: null, createdAt: NOW - i * 36e5, bumpedAt: NOW - i * 6e5, lastPostAt: NOW - i * 6e5, replies: 4 + i, images: 1, views: 9, sticky: false, sunk: false, archived: false, closed: false, excerpt: 'a few words', opText: 'a few words', thumb: `/api/chat-images/${board}${i}`, video: false, last: [] });
const post = (id, pictured) => ({ id, text: `post ${id} with a few words`, at: NOW - 9e6 + id * 60000, op: id === 1, images: pictured ? [{ id: `pic${id}`, src: `/api/chat-images/pic${id}`, aspect: 1.45 }] : [], audio: null, file: null, reply: null });
const group = (i) => ({ name: `g${i}`, slug: `g${i}`, title: ['late_night_radio', 'paper_boats', 'tea', 'map_makers', 'quiet_club'][i % 5], tag: 2000 + i, badge: 'club', color: ['#2f6b4f', '#35508f', '#7a3b3b', '#5a4a7a'][i % 4], text_color: null, about: '', icon: null, banner: null, public: true, members: 90 - i, mine: i === 1, created_at: 1765000000, score: 1 });

const world = (more = {}) => ({ me: 'ann', kept: [], watches: [], away: [], asked: [], pictured: (slug) => slug !== 'bare', on: () => undefined, ...more });

async function start(browser, state, { width = 1440, height = 900, shape = 'block', scheme = 'dark', scale = 1, tab } = {}) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...(width < 768 ? phone : { deviceScaleFactor: scale }), viewport: { width, height }, colorScheme: scheme, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    (looks) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      if (localStorage.getItem('filled')) return;
      localStorage.setItem('filled', '1');
      for (const [key, value] of Object.entries(looks)) if (value) localStorage.setItem(key, JSON.stringify(value));
    },
    {
      'settings.shape': shape,
      'settings.theme': scheme === 'dark' ? null : { kind: 'preset', name: scheme },
      'home.threads': tab,
      'threads:mine:id-ann': state.kept.length && { opened: state.kept, posted: [] },
      'boards:filters:seen': { me: state.me, words: [] }
    }
  );
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, searchParams } = new URL(route.request().url());
    const method = route.request().method();
    state.asked.push(`${method} ${p}${p.startsWith('/api/chat-images/') ? `?${searchParams}` : ''}`);
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const own = await state.on(p, method);
    if (own === 'offline') return route.abort('internetdisconnected').catch(() => undefined);
    if (own) return json(own.body, own.status);
    if (p.startsWith('/api/chat-images/')) return route.fulfill({ contentType: 'image/svg+xml', body: scene(p, Number(searchParams.get('thumb'))) }).catch(() => undefined);
    if (p === '/api/login') {
      state.me = JSON.parse(route.request().postData()).name;
      return json({ id: `id-${state.me}`, name: state.me });
    }
    if (p === '/api/me') return state.me ? json({ id: `id-${state.me}`, name: state.me, renamed_at: null, has_password: true, held: [], oauth_verified: true }) : json({ error: 'not logged in' }, 401);
    if (p === '/api/me/watches') return state.me ? json({ watches: state.watches, away: state.away }) : json({ error: 'not logged in' }, 401);
    const place = p.match(/^\/api\/me\/watches\/([^/]+\/[^/]+?)(\/seen)?$/);
    if (place) {
      const rest = state.watches.filter((one) => placeOf(one) !== place[1]);
      const now = state.watches.find((one) => placeOf(one) === place[1]);
      if (method === 'DELETE') state.watches = rest;
      if (method === 'PUT' && !now) {
        const [board, slug] = place[1].split('/');
        const i = Number(slug.slice(1));
        const known = state.kept.find((one) => placeOf(one) === place[1]) ?? { ...thread(Number.isNaN(i) ? 1 : i), board, slug };
        state.watches = [{ ...known, at: Date.now(), unread: 0 }, ...rest];
      }
      if (method === 'POST' && now) state.watches = state.watches.map((one) => (one === now ? { ...one, unread: 0 } : one));
      return route.fulfill({ status: 204 }).catch(() => undefined);
    }
    if (p === '/api/me/threads') return json({ posted: [], opened: (searchParams.get('opened') ?? '').split(',').flatMap((at) => state.kept.filter((one) => placeOf(one) === at).map((one) => ({ ...one, at: null }))) });
    if (p === '/api/me/board-filters') return json({ hiddenBoards: [], words: [], hiddenThreads: [] });
    if (p === '/api/boards') return json({ boards, totals: { threads: 285, posts: 3701, images: 260, archived: 9 }, at: NOW });
    if (p === '/api/board-threads') return json({ boards: boards.map(({ slug }) => ({ slug, threads: many(5, (i) => card(slug, i)), next: null })) });
    const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
    const board = boards.find((one) => one.slug === slug);
    if (board && rest === 'threads') return json({ board, threads: many(20, (i) => card(slug, i)), next: null });
    if (rest?.endsWith('/mine')) return json({ postIds: [] });
    const name = rest?.match(/^threads\/(\w+)$/)?.[1];
    if (board && name) return json({ board, thread: { subject: SUBJECTS[Number(name.slice(1)) % 10] ?? 'no pictures', archived: false, closed: false, replies: 11, images: state.pictured(name) ? 3 : 0, views: 9, posts: many(12, (i) => post(i + 1, state.pictured(name) && i % 4 === 0)), hasMoreAfter: false } });
    if (p === '/api/groups/trending') return json({ updated_at: 1765000000, groups: many(12, group) });
    if (p === '/api/news') return json({ posts: many(8, (i) => ({ id: `news-${i}`, slug: `news-${i}`, title: `news ${i}`, body: 'a few words of news', publishedAt: NOW - i * 9e7 })) });
    if (p === '/api/feed') return json({ posts: many(8, (i) => ({ postId: 500 - i, board: LISTED[i][0], slug: `t${i}`, subject: SUBJECTS[i], text: 'a few words that somebody just wrote', kind: 'thread', at: NOW - i * 6e4, images: [], reply: null })) });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/oauth/providers') return json({ providers: [] });
    if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return json([]);
    return json({ error: 'none' }, 404);
  });
  return context;
}

const park = async (page) => {
  await page.mouse.move(1000, 6);
  await page.waitForFunction(() => document.querySelector('#user-panel')?.dataset.open === 'false');
};

async function visit(context, path = '/') {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  if (path !== '/') await page.locator('[data-post], [data-line], #phone-board-list a').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  if (page.viewportSize().width >= 768) await park(page);
  return page;
}

const look = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const at = el?.getBoundingClientRect();
      return at && at.width > 0 ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom, width: at.width, height: at.height } : null;
    };
    const get = (selector) => document.querySelector(selector);
    const list = get('#home-recent-list, #home-favorites-list');
    const star = get('#thread-star');
    return {
      tab: get('#home-threads')?.getAttribute('aria-labelledby') ?? null,
      part: box(get('#home-threads')),
      recent: box(get('#home-recent-title')),
      favorites: box(get('#home-favorites-title')),
      titles: Object.fromEntries(
        ['#home-boards-title', '#home-recent-title', '#home-favorites-title', '#home-groups-more', '#home-news-title', '#home-bulletin-title', '#new-title'].map((id) => {
          const el = get(id);
          if (!el) return [id, null];
          const own = getComputedStyle(el);
          const dot = getComputedStyle(el, '::before');
          const dotted = dot.content !== 'none' && dot.display !== 'none';
          return [id, { mark: dotted ? dot.backgroundColor : own.borderBottomColor, dotted, fill: own.backgroundColor, ink: own.color }];
        })
      ),
      picked: [...document.querySelectorAll('[role=tab][aria-selected=true]')].map((one) => one.id).join(' '),
      groups: box(get('#home-groups')),
      none: get('#home-favorites-none, #home-recent-none')?.textContent ?? null,
      empty: list?.querySelectorAll('[data-empty]').length ?? 0,
      roll: list && [list.parentElement.scrollHeight - list.parentElement.clientHeight, list.parentElement.offsetWidth - list.parentElement.clientWidth, list.parentElement.scrollTop],
      tiles: [...(list?.querySelectorAll(':scope > li:not([data-empty])') ?? [])].map((tile) => {
        const own = tile.querySelector('[data-star]');
        return { slug: tile.querySelector('a').getAttribute('href').split('/').at(-1), box: box(tile.querySelector('a')), star: box(own), on: own.getAttribute('aria-pressed') === 'true', seen: Number(getComputedStyle(own).opacity), unread: tile.querySelector('[data-unread]')?.dataset.unread ?? null, badge: box(tile.querySelector('[data-unread]')) };
      }),
      star: box(star),
      ring: star && getComputedStyle(star).outlineStyle !== 'none',
      on: star?.getAttribute('aria-pressed') ?? null,
      pictures: box(get('#thread-pictures')),
      counts: box(get('#thread-counts')),
      search: box(get('#thread-search-open')) ?? box(get('header [role=search], #desk-search, header input')?.closest('form, [role=search], div')),
      bell: box(get('#notifications')),
      name: [...document.querySelectorAll('#phone-back h1, #phone-back span')].map((el) => [el.textContent, el.scrollWidth - el.clientWidth]).find(([words]) => words.startsWith('/')) ?? null,
      failed: get('#favorite-failed')?.textContent ?? null,
      login: !!get('dialog[open] input[type=password], [role=dialog] input[type=password]'),
      wide: document.documentElement.scrollWidth - innerWidth,
      focus: document.activeElement?.id || document.activeElement?.closest('li')?.querySelector('a')?.getAttribute('href').split('/').at(-1)
    };
  });
const until = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 8000; Date.now() < end; await wait(50)) {
    now = await look(page);
    if (good(now)) return now;
  }
  throw new Error(`${what}: ${JSON.stringify(now)}`);
};
const slugs = ({ tiles }) => tiles.map(({ slug }) => slug).join(' ');
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
const shoot = async (page, name) => {
  if (!SHOTS) return;
  await wait(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const writes = ({ asked }) => asked.filter((ask) => /^(PUT|POST|DELETE) \/api\/me\/watches/.test(ask)).map((ask) => ask.replace('/api/me/watches/', '')).join(', ');

const TESTS = {
  async titleRow(browser, engine) {
    for (const [shape, width, height] of [['block', 1440, 900], ['bubble', 1280, 720], ['soft', 1024, 768]]) {
      const state = world({ kept: opened(8), watches: starred(20, 12, (i) => (i === 1 ? 3 : 0)) });
      const page = await visit(await start(browser, state, { shape, width, height, scale: SHOTS ? 2 : 1 }));
      await until(page, ({ tiles }) => tiles.length === 8, 'the recent threads');
      await page.waitForFunction(() => document.fonts.status === 'loaded' && [...document.fonts].some((font) => font.status === 'loaded'));
      const before = await look(page);
      expect(before.picked === 'home-recent-title', `open first: ${before.picked}`);
      expect(near(before.recent.left, before.part.left) && near(before.favorites.right, before.part.right) && near(before.recent.top, before.favorites.top), `${shape}: at both ends of the row: ${JSON.stringify([before.recent, before.favorites, before.part])}`);
      const { '#home-boards-title': boardsTitle, '#home-groups-more': groupsTitle, '#home-recent-title': on, '#home-favorites-title': off, '#home-news-title': news } = before.titles;
      const green = before.titles['#new-title'].mark;
      expect(boardsTitle.dotted === (shape === 'bubble') && on.dotted === boardsTitle.dotted && off.dotted === boardsTitle.dotted, `${shape}: a dot, or a line: ${JSON.stringify(before.titles)}`);
      expect([boardsTitle, groupsTitle, on].every(({ mark }) => mark === green) && off.mark === news.mark && news.mark !== green, `${shape}: green for the boards, the groups and the open tab: ${JSON.stringify(before.titles)}`);
      expect([on, off].every(({ fill }) => fill === boardsTitle.fill) && on.ink !== off.ink, `${shape}: one background, two inks: ${JSON.stringify([on, off])}`);
      await shoot(page, `${engine}-home-recent-${shape}`);
      await page.locator('#home-favorites-title').click();
      const after = await until(page, ({ tiles }) => tiles.length === 12, 'the favorites');
      expect(after.picked === 'home-favorites-title', after.picked);
      await page.mouse.move(1000, 6);
      await page.waitForTimeout(250);
      const { titles } = await look(page);
      expect(JSON.stringify([titles['#home-favorites-title'], titles['#home-recent-title']]) === JSON.stringify([on, off]), `${shape}: the tabs did not swap their looks: ${JSON.stringify(titles)}`);
      for (const what of ['recent', 'favorites', 'part', 'groups']) expect(JSON.stringify(before[what]) === JSON.stringify(after[what]), `${shape}: ${what} moved: ${JSON.stringify([before[what], after[what]])}`);
      expect(before.tiles.every(({ box }, i) => near(box.left, after.tiles[i].box.left, 0.5) && near(box.top, after.tiles[i].box.top, 0.5) && near(box.width, after.tiles[i].box.width, 0.5)), `${shape}: the tiles have other places`);
      expect(slugs(after) === many(12, (i) => `t${20 + i}`).join(' '), `last starred first: ${slugs(after)}`);
      expect(after.tiles[1].unread === '3' && after.tiles.filter(({ unread }) => unread).length === 1, 'new posts are counted on one tile');
      const { star, badge } = after.tiles[1];
      expect(badge.top >= star.bottom - 0.5 || badge.right <= star.left, `${shape}: the count is under the star`);
      expect(after.roll[0] > 20 && after.roll[1] === 0, `${shape}: scrolls without a bar: ${after.roll}`);
      await shoot(page, `${engine}-home-favorites-${shape}`);
      await page.reload();
      await until(page, ({ picked, tiles }) => picked === 'home-favorites-title' && tiles.length === 12, 'the browser remembers the open one');
      await page.locator('#home-favorites-title').focus();
      await page.keyboard.press('ArrowLeft');
      await until(page, ({ picked, focus }) => picked === 'home-recent-title' && focus === 'home-recent-title', 'the arrow keys');
      await page.context().close();
    }
  },
  async tooltipLeaves(browser) {
    const page = await visit(await start(browser, world({ kept: opened(10) })));
    const now = await until(page, ({ tiles }) => tiles.length === 10, 'tiles');
    await page.locator('#home-recent-list a').nth(4).hover();
    const tip = page.getByRole('tooltip');
    await tip.waitFor();
    await page.mouse.move((now.favorites.left + now.favorites.right) / 2, (now.favorites.top + now.favorites.bottom) / 2);
    await tip.waitFor({ state: 'detached', timeout: 1000 });
    await page.mouse.down();
    await page.mouse.up();
    await until(page, ({ picked }) => picked === 'home-favorites-title', 'the switch under the tooltip');
  },
  async preview(browser, engine) {
    const words = `the first words ${'and then some more of them '.repeat(12)}`.slice(0, 300);
    const state = world({ kept: opened(3), watches: many(14, (i) => ({ ...thread(20 + i, i === 1 ? { subject: '', excerpt: null, archived: true, text: 'no title here' } : { text: words }), at: NOW - i * 60000, unread: 0 })) });
    const page = await visit(await start(browser, state, { tab: 'favorites', shape: 'bubble' }));
    const now = await until(page, ({ tiles }) => tiles.length === 14, 'the favorites');
    await wait(500);
    const before = state.asked.length;
    const tips = () => page.evaluate(() => [...document.querySelectorAll('[role=tooltip]')].filter((tip) => getComputedStyle(tip).visibility === 'visible').map((tip) => ({ words: tip.querySelector('[data-preview]') ? [...tip.querySelectorAll('[data-part]')].map((part) => part.textContent).join('') : tip.textContent, pictures: tip.querySelectorAll('[data-picture]').length, box: tip.getBoundingClientRect().toJSON() })));
    const one = async (good, what) => {
      let seen;
      for (const end = Date.now() + 6000; Date.now() < end; await wait(40)) {
        seen = await tips();
        if (good(seen)) return seen[0];
      }
      throw new Error(`${what}: ${JSON.stringify(seen)}`);
    };
    const apart = (a, b) => a.left >= b.right - 0.5 || a.right <= b.left + 0.5 || a.top >= b.bottom - 0.5 || a.bottom <= b.top + 0.5;
    for (const i of [0, 1, 4, 5, 9]) {
      const { box } = now.tiles[i];
      await page.mouse.move(box.left + 10, box.bottom - 8);
      const text = i === 1 ? 'no title here' : `${state.watches[i].subject}${words.trim()}`;
      const card = await one((seen) => seen.length === 1 && seen[0].words === text, `the card of favorite ${i}`);
      expect(card.pictures === 1, `the picture of favorite ${i}`);
      expect([box, now.recent, now.favorites].every((other) => apart(card.box, other)), `card ${i} covers its tile or a tab: ${JSON.stringify([card.box, box])}`);
      if (i === 0) await shoot(page, `${engine}-home-favorites-preview`);
    }
    const { star } = now.tiles[9];
    await page.mouse.move((star.left + star.right) / 2, (star.top + star.bottom) / 2);
    await one((seen) => seen.length === 1 && seen[0].words === 'unfavorite', 'only the word of the star');
    const asked = state.asked.slice(before).filter((ask) => !/ \/api\/(groups\/trending|anon-requests)$/.test(ask));
    expect(asked.every((ask) => /^GET \/api\/chat-images\/pic\d+\?thumb=320$/.test(ask)) && new Set(asked).size === asked.length, `a hover asked for ${asked}`);
    await page.mouse.move(now.tiles[0].box.left + 10, now.tiles[0].box.bottom - 8);
    await one((seen) => seen.length === 1 && seen[0].words.startsWith(state.watches[0].subject), 'the first card again');
    await page.mouse.wheel(0, 400);
    await one((seen) => seen.every(({ words }) => !words.startsWith(state.watches[0].subject)), 'the card of a tile that scrolled away');
    await page.mouse.move(1000, 6);
    await page.locator('#home-recent-title').click();
    await until(page, ({ tiles }) => tiles.length === 3, 'recent');
    await page.locator('#home-threads [data-star]').nth(1).click();
    await page.locator('#home-favorites-title').click();
    await until(page, ({ tiles }) => tiles.length === 15, 'one more favorite');
    await page.mouse.move(now.tiles[0].box.left + 10, now.tiles[0].box.bottom - 8);
    await one((seen) => seen.length === 1 && seen[0].words === `${state.kept[1].subject}${state.kept[1].text}`, 'the card of a thread starred just now');
    state.on = (p) => (p.startsWith('/api/me/') ? 'offline' : undefined);
    await page.mouse.move(1000, 6);
    await page.reload();
    await until(page, ({ tiles }) => tiles.length === 15, 'the favorites when their list cannot be read');
    await page.mouse.move(now.tiles[0].box.left + 10, now.tiles[0].box.bottom - 8);
    await one((seen) => seen.length === 1 && seen[0].words === `${state.kept[1].subject}${state.kept[1].text}`, 'the card when the list cannot be read');
  },
  async starOnTiles(browser, engine) {
    const state = world({ kept: opened(8) });
    const page = await visit(await start(browser, state));
    await page.mouse.move(1000, 6);
    const rest = await until(page, ({ tiles }) => tiles.length === 8, 'tiles');
    expect(rest.tiles.every(({ seen, on }) => seen === 0 && !on), 'no star without the pointer');
    const star = (i) => page.locator('#home-threads [data-star]').nth(i);
    await page.locator('#home-recent-list a').nth(2).hover();
    await until(page, ({ tiles }) => tiles[2].seen === 1 && tiles[3].seen === 0, 'a star under the pointer');
    await star(2).click();
    await until(page, ({ tiles }) => tiles[2].on, 'it is a favorite');
    await page.mouse.move(1000, 6);
    await wait(200);
    const stays = await look(page);
    expect(stays.tiles[2].seen === 1 && stays.tiles[0].seen === 0 && page.url() === `${BASE}/`, 'the star of a favorite stays, and no thread opened');
    const tab = engine === 'webkit' ? 'Alt+Tab' : 'Tab';
    await star(4).focus();
    await page.keyboard.press(tab);
    const reached = await until(page, ({ tiles }) => tiles[5].seen === 1, 'a star at keyboard focus');
    expect(reached.focus === 't5' && (await page.evaluate(() => document.activeElement.tagName)) === 'A', `tab goes to the picture: ${reached.focus}`);
    await page.keyboard.press(tab);
    await page.keyboard.press('Enter');
    await until(page, ({ tiles }) => tiles[5].on, 'the keyboard stars');
    expect(writes(state) === `PUT ${placeOf(state.kept[2])}, PUT ${placeOf(state.kept[5])}`, writes(state));
    await page.locator('#home-favorites-title').click();
    await page.mouse.move(1000, 6);
    const kept = await until(page, ({ tiles }) => tiles.length === 2 && tiles.every(({ seen }) => seen === 0), 'both are favorites, with no star at rest');
    await page.locator('#home-favorites-list a').nth(1).hover();
    await until(page, ({ tiles }) => tiles[1].seen === 1 && tiles[0].seen === 0, 'a star under the pointer in the favorites');
    await shoot(page, `${engine}-favorites-hover`);
    await page.mouse.move(1000, 6);
    expect(slugs(kept) === 't5 t2' && kept.empty === 8, `${slugs(kept)} and ${kept.empty} empty tiles`);
    await star(0).focus();
    await page.keyboard.press('Enter');
    await until(page, (now) => slugs(now) === 't2' && now.focus === 't2', 'the focus goes to the next star');
    await page.keyboard.press('Enter');
    await until(page, ({ none, focus }) => none === 'star a thread to keep it here' && focus === 'home-favorites-title', 'none is left');
  },
  async onlyTheStar(browser, engine) {
    for (const [shape, scheme, height] of [['block', 'dark', 900], ['bubble', 'light', 900], ['soft', 'dark', 640]]) {
      const state = world({ kept: opened(8) });
      state.watches = [{ ...state.kept[1], at: NOW, unread: 0 }];
      const page = await visit(await start(browser, state, { shape, scheme, height, scale: SHOTS ? 2 : 1 }));
      await until(page, ({ tiles }) => tiles.length === 8 && tiles[1].on, 'one favorite among the recent threads');
      const star = (i) => page.locator('#home-threads [data-star]').nth(i);
      const drawn = async (i) => {
        await wait(250);
        return star(i).evaluate((el) => {
          const clear = (color) => color === 'transparent' || /[,/] ?0\)$/.test(color);
          const own = getComputedStyle(el);
          const icon = getComputedStyle(el.querySelector('svg'));
          const at = el.getBoundingClientRect();
          return {
            around: !clear(own.backgroundColor) || !clear(own.borderTopColor) || (own.outlineStyle !== 'none' && !clear(own.outlineColor)) || own.boxShadow !== 'none',
            look: `${own.color} ${own.filter}`,
            edge: icon.stroke !== 'none' && !clear(icon.stroke),
            seen: own.opacity === '1',
            at: [at.left, at.top, at.width, at.height].join()
          };
        });
      };
      for (const i of [1, 2]) {
        const rest = await drawn(i);
        expect(rest.seen === (i === 1) && !rest.around && rest.edge, `${shape}: star ${i} at rest: ${JSON.stringify(rest)}`);
        const { box } = (await look(page)).tiles[i];
        await page.mouse.move(box.left + 10, box.bottom - 8);
        const tile = await drawn(i);
        expect(tile.seen && !tile.around && tile.at === rest.at, `${shape}: star ${i} with the mouse on the tile: ${JSON.stringify([rest, tile])}`);
        await star(i).hover();
        const own = await drawn(i);
        expect(own.seen && !own.around && own.at === rest.at && own.look !== tile.look, `${shape}: star ${i} with the mouse on it: ${JSON.stringify([tile, own])}`);
        await shoot(page, `${engine}-star-${i}-${shape}`);
        await park(page);
      }
      await star(1).focus();
      await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab');
      await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab');
      const reached = await drawn(2);
      expect(reached.seen && reached.around && (await star(2).evaluate((el) => el === document.activeElement)), `${shape}: a ring for the keyboard: ${JSON.stringify(reached)}`);
      await page.context().close();
    }
  },
  async noStarLeft(browser, engine) {
    const state = world({ kept: opened(6), watches: starred(20, 4) });
    const page = await visit(await start(browser, state));
    await until(page, ({ tiles }) => tiles.length === 6, 'tiles');
    const star = (i) => page.locator('#home-threads [data-star]').nth(i);
    const away = async (what) => {
      await page.mouse.move(1000, 6);
      await wait(250);
      const now = await look(page);
      expect(now.tiles.every(({ seen }) => seen === 0), `${what}: a star stays on ${now.tiles.filter(({ seen }) => seen).map(({ slug }) => slug)}`);
      expect(!now.tiles.some(({ slug }) => slug === now.focus), `${what}: the focus is on ${now.focus}`);
    };
    await page.locator('#home-recent-list a').nth(1).hover();
    await star(1).click();
    await until(page, ({ tiles }) => tiles[1].on, 'on with the mouse');
    await star(1).click();
    await until(page, ({ tiles }) => !tiles[1].on, 'off with the mouse');
    await away('recent, on and off');
    await page.locator('#home-favorites-title').click();
    await until(page, ({ tiles }) => tiles.length === 4, 'the favorites');
    await page.locator('#home-favorites-list a').nth(1).hover();
    await star(1).click();
    await until(page, (now) => slugs(now) === 't20 t22 t23', 'one taken off with the mouse');
    await away('favorites, one taken off');
    await page.locator('#home-favorites-list a').nth(0).hover();
    await star(0).hover();
    await page.mouse.down();
    await page.mouse.move(1000, 6);
    await page.mouse.up();
    await wait(250);
    const dropped = await look(page);
    expect(slugs(dropped) === 't20 t22 t23' && dropped.tiles.every(({ seen }) => seen === 0), `a press let go elsewhere: ${JSON.stringify(dropped.tiles)}`);
    await star(0).focus();
    await page.keyboard.press('Space');
    await until(page, (now) => slugs(now) === 't22 t23' && now.focus === 't22' && now.tiles[0].seen === 1, 'the keyboard goes on to the next star');
    await star(0).evaluate((el) => el.click());
    await until(page, (now) => slugs(now) === 't23' && now.focus === 't23' && now.tiles[0].seen === 1, 'a screen reader too');
    await page.keyboard.press('Enter');
    await until(page, ({ none, focus }) => none !== null && focus === 'home-favorites-title', 'none is left');
    await page.context().close();
    const { defaultBrowserType, ...tablet } = playwright.devices['iPad Pro 11 landscape'];
    const touched = world({ kept: opened(3) });
    const context = await start({ newContext: (options) => browser.newContext({ ...options, ...tablet }) }, touched);
    const touch = await visit(context);
    await until(touch, ({ tiles }) => tiles.length === 3, 'tiles on a touch screen');
    await touch.locator('#home-threads [data-star]').nth(0).tap();
    const tapped = await until(touch, ({ tiles }) => tiles[0].on, 'on with a finger');
    expect(!tapped.tiles.some(({ slug }) => slug === tapped.focus), `the focus after a finger is on ${tapped.focus}`);
  },
  async emptyAndFailed(browser, engine) {
    const state = world({ kept: opened(3) });
    const page = await visit(await start(browser, state, { tab: 'favorites' }));
    const now = await until(page, ({ none }) => none !== null, 'the line');
    expect(now.none === 'star a thread to keep it here' && now.empty === 10, `${now.none} ${now.empty}`);
    await shoot(page, `${engine}-home-none`);
    await page.context().close();
    const guest = await visit(await start(browser, world({ me: null }), { tab: 'favorites' }));
    await until(guest, ({ none }) => none === 'star a thread to keep it here', 'the line for a visitor');
    await guest.context().close();
    let broken = true;
    const failing = world({ watches: starred(1, 2), on: (p) => (broken && p === '/api/me/watches' ? { status: 400, body: { error: 'no' } } : undefined) });
    const lost = await visit(await start(browser, failing, { tab: 'favorites' }));
    const again = lost.getByRole('button', { name: 'try again' });
    await again.waitFor();
    const { groups } = await look(lost);
    broken = false;
    await again.click();
    const back = await until(lost, ({ tiles }) => tiles.length === 2, 'the second try');
    expect(groups.top === back.groups.top, 'the groups moved');
  },
  async starInTheThread(browser, engine) {
    const state = world({ watches: starred(3, 2, () => 4) });
    const context = await start(browser, state, { scale: SHOTS ? 2 : 1 });
    const page = await visit(context, '/board/random/t2');
    const now = await until(page, ({ star, pictures }) => star && pictures, 'the star');
    expect(now.on === 'false', 'not a favorite yet');
    expect(now.counts.right < now.star.left && now.star.right < now.pictures.left && near(now.star.top, now.pictures.top) && near(now.star.width, now.pictures.width) && near(now.star.height, now.pictures.height) && now.pictures.right < now.bell.left, `counts, star, pictures, bell: ${JSON.stringify([now.counts, now.star, now.pictures, now.bell])}`);
    await page.locator('#thread-star').click();
    const lit = await until(page, ({ on }) => on === 'true', 'it is a favorite');
    expect(JSON.stringify(lit.star) === JSON.stringify(now.star), 'the star moved');
    await page.mouse.move(1000, 500);
    await shoot(page, `${engine}-thread-star`);
    await page.locator('#thread-star').hover();
    const tip = page.getByRole('tooltip');
    await tip.waitFor();
    expect((await tip.textContent()) === 'unfavorite', await tip.textContent());
    await page.goto(`${BASE}/board/random/bare`);
    const bare = await until(page, ({ star }) => star, 'a thread without pictures');
    expect(!bare.pictures && near(bare.star.right, now.pictures.right) && near(bare.star.left - bare.counts.right, now.star.left - now.counts.right), `the counts and the star are beside the bell: ${JSON.stringify([bare.counts, bare.star, now.pictures])}`);
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto(`${BASE}/board/random/t2`);
    const narrow = await until(page, ({ star, pictures }) => star && pictures, 'a narrow window');
    expect(narrow.counts.right < narrow.star.left && narrow.star.right < narrow.pictures.left && narrow.pictures.right < narrow.bell.left, `counts, star, pictures, bell in a narrow window: ${JSON.stringify([narrow.counts, narrow.star, narrow.pictures])}`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/board/${placeOf(state.watches.find(({ slug }) => slug === 't3'))}`);
    await until(page, ({ on }) => on === 'true', 'a favorite from the account');
    for (const end = Date.now() + 5000; Date.now() < end && !writes(state).endsWith('t3/seen'); ) await wait(50);
    expect(writes(state).endsWith('t3/seen'), `the api is told it was opened: ${writes(state)}`);
  },
  async starNeverJumps(browser) {
    for (const width of [1440, 390]) {
      const context = await start(browser, world(), { width });
      await context.addInitScript(() => {
        window.__stars = [];
        const watch = () => {
          const star = document.querySelector('#thread-star')?.getBoundingClientRect();
          if (star) window.__stars.push([Math.round(star.left), !!document.querySelector('#thread-pictures')].join());
          requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
      });
      let late = 0;
      await context.route(/geist-mono.*\.woff2/, async (route) => {
        late += 1;
        await wait(1200);
        await route.continue().catch(() => undefined);
      });
      const page = await visit(context, '/board/random/t2');
      await until(page, ({ star, pictures }) => star && pictures, 'the star');
      await page.waitForFunction(() => [...document.fonts].some((font) => font.family.includes('Geist Mono') && font.status === 'loaded'));
      await wait(400);
      expect(late > 0, `${width}: the font of the counts was not held back`);
      const places = await page.evaluate(() => [...new Set(window.__stars)]);
      expect(places.length === 1 && places[0].endsWith('true'), `${width}: the star was at ${places.join(' | ')}`);
      await context.close();
    }
  },
  async ringForKeyboard(browser, engine) {
    const page = await visit(await start(browser, world(), { scale: SHOTS ? 2 : 1 }), '/board/random/t2');
    await until(page, ({ star }) => star, 'the star');
    await page.locator('#thread-star').click();
    await page.mouse.move(1000, 500);
    const pressed = await until(page, ({ on }) => on === 'true', 'it is a favorite');
    expect(!pressed.ring, 'a ring after a press with the mouse');
    await page.keyboard.press('Shift');
    await wait(200);
    await shoot(page, `${engine}-ring`);
    expect(!(await look(page)).ring, 'a ring when a key is pressed after the mouse');
    await page.locator('#thread-pictures').focus();
    await page.keyboard.press(engine === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
    const reached = await look(page);
    expect(reached.focus === 'thread-star' && reached.ring, `the keyboard reaches it with a ring: ${reached.focus} ${reached.ring}`);
    await page.keyboard.press('Enter');
    const after = await until(page, ({ on }) => on === 'false', 'the keyboard takes it off');
    expect(after.focus === 'thread-star' && after.ring, `the focus stays: ${after.focus} ${after.ring}`);
  },
  async picturesRingForKeyboard(browser, engine) {
    const page = await visit(await start(browser, world(), { scale: SHOTS ? 2 : 1 }), '/board/random/t2');
    await until(page, ({ pictures }) => pictures, 'the pictures button');
    const viewer = page.locator('#chat-picture-view');
    const button = () =>
      page.evaluate(() => {
        const el = document.querySelector('#thread-pictures');
        return { on: document.activeElement === el, ring: getComputedStyle(el).outlineStyle !== 'none' };
      });
    for (const close of [() => page.locator('#chat-picture-close').click(), () => page.keyboard.press('Escape')]) {
      await page.locator('#thread-pictures').click();
      await viewer.waitFor();
      await close();
      await viewer.waitFor({ state: 'detached' });
      await page.mouse.move(1000, 500);
      await page.keyboard.press('Shift');
      await wait(200);
      await shoot(page, `${engine}-pictures-ring`);
      const pressed = await button();
      expect(!pressed.on && !pressed.ring, `after the mouse: focus ${pressed.on}, ring ${pressed.ring}`);
    }
    await page.locator('#thread-star').focus();
    for (const key of ['Enter', 'Space']) {
      if (key === 'Enter') await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab');
      const reached = await button();
      expect(reached.on && reached.ring, `before ${key}: focus ${reached.on}, ring ${reached.ring}`);
      await page.keyboard.press(key);
      await viewer.waitFor();
      await page.keyboard.press('Escape');
      await viewer.waitFor({ state: 'detached' });
      const back = await button();
      expect(back.on && back.ring, `closed after ${key}: focus ${back.on}, ring ${back.ring}`);
    }
  },
  async headerHolds(browser) {
    let open;
    const held = new Promise((done) => (open = done));
    const state = world({ on: async (p) => (p === '/api/boards/random/threads/t4' ? (await held, undefined) : undefined) });
    const page = await visit(await start(browser, state), '/board/random/t2');
    await until(page, ({ star, pictures }) => star && pictures, 'the first thread');
    await page.locator('a[href="/board/random/t4"]').first().click();
    const waits = await until(page, ({ star, counts }) => !star && counts, 'the counts of a thread that loads');
    open();
    const there = await until(page, ({ star, pictures }) => star && pictures, 'the thread');
    expect(near(waits.counts.right, there.counts.right, 0.5) && there.counts.right < there.star.left && there.star.right < there.pictures.left, `the counts moved: ${JSON.stringify([waits.counts, there.counts, there.star, there.pictures])}`);
  },
  async firstPictureLate(browser) {
    let pictured = false;
    const page = await visit(await start(browser, world({ pictured: () => pictured })), '/board/random/t2');
    const bare = await until(page, ({ star, pictures }) => star && !pictures, 'no pictures yet');
    await page.locator('a[href="/board/random/t4"]').first().click();
    await page.waitForURL('**/t4');
    pictured = true;
    await page.locator('a[href="/board/random/t2"]').first().click();
    await page.waitForURL('**/t2');
    const now = await until(page, ({ star, pictures }) => star && pictures, 'the first picture');
    expect(now.counts.right < now.star.left && now.star.right < now.pictures.left && near(now.pictures.right, bare.star.right), `counts, star, pictures: ${JSON.stringify([now.counts, now.star, now.pictures])}`);
  },
  async onThePhone(browser, engine) {
    for (const [width, board] of [[360, 'random'], [390, 'tech'], [320, 'ai']]) {
      const page = await visit(await start(browser, world(), { width, height: 780 }), `/board/${board}/t2`);
      const now = await until(page, ({ star, pictures }) => star && pictures, 'the star');
      expect(now.star.right <= now.pictures.left + 0.5 && now.pictures.right <= now.search.left + 0.5 && near(now.star.width, now.pictures.width) && near(now.star.top, now.pictures.top), `${width}: star, pictures, search: ${JSON.stringify([now.star, now.pictures, now.search])}`);
      expect(now.name && now.name[1] <= 0 && now.wide <= 0, `${width}: the name is cut: ${now.name}`);
      await page.locator('#thread-star').tap();
      await until(page, ({ on }) => on === 'true', 'it is a favorite');
      await shoot(page, `${engine}-phone-thread-${width}`);
      await page.context().close();
    }
  },
  async notSaved(browser, engine) {
    const state = world({ kept: opened(2), on: (p, method) => (method === 'PUT' ? { status: 409, body: { error: '100 favorites at most', code: 'watch_limit' } } : undefined) });
    const page = await visit(await start(browser, state), '/board/random/t2');
    await page.locator('#thread-star').click();
    const now = await until(page, ({ failed }) => failed, 'the error');
    expect(now.failed.includes('100 favorites at most') && now.on === 'false', `${now.failed} ${now.on}`);
    await shoot(page, `${engine}-full`);
    await page.keyboard.press('Escape');
    await until(page, ({ failed }) => !failed, 'it closes');
    state.on = (p, method) => (method === 'PUT' ? 'offline' : undefined);
    await page.locator('#thread-star').click();
    expect((await until(page, ({ failed }) => failed, 'the error')).failed.includes('could not reach the server'), 'the words without a connection');
  },
  async lostAnswer(browser) {
    const state = world({ watches: starred(3, 1) });
    let line = true;
    state.on = (p, method) => {
      const place = p.split('/api/me/watches/')[1];
      if (!line && p === '/api/me/watches') return 'offline';
      if (!place || !['PUT', 'DELETE'].includes(method)) return undefined;
      line = false;
      const [board, slug] = place.split('/');
      const rest = state.watches.filter((one) => placeOf(one) !== place);
      state.watches = method === 'PUT' ? [{ ...thread(2), board, slug, at: Date.now(), unread: 0 }, ...rest] : rest;
      return 'offline';
    };
    const page = await visit(await start(browser, state), '/board/random/t2');
    for (const [was, then] of [['false', 'true'], ['true', 'false']]) {
      line = true;
      await until(page, ({ on }) => on === was, `the star before: ${was}`);
      await page.locator('#thread-star').click();
      const now = await until(page, ({ failed }) => failed, 'the words without an answer');
      expect(now.failed.includes('could not reach the server') && now.on === was, `${now.failed} ${now.on}`);
      await page.keyboard.press('Escape');
      await wait(1500);
      line = true;
      await until(page, ({ on }) => on === then, 'the star as the server has it, once the line is back');
    }
  },
  async otherTab(browser) {
    const state = world({ kept: opened(3), watches: starred(30, 1) });
    const context = await start(browser, state, { tab: 'favorites' });
    const home = await visit(context);
    await until(home, ({ tiles }) => tiles.length === 1, 'one favorite');
    const other = await visit(context, '/board/random/t2');
    await other.locator('#thread-star').click();
    await until(other, ({ on }) => on === 'true', 'starred in the other tab');
    await wait(200);
    await home.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      window.dispatchEvent(new Event('focus'));
    });
    await until(home, (now) => slugs(now) === 't2 t30', 'the first tab after coming back');
  },
  async visitor(browser) {
    const state = world({ me: null });
    const page = await visit(await start(browser, state), '/board/random/t2');
    await page.locator('#thread-star').click();
    await until(page, ({ login }) => login, 'the sign in window');
    expect(writes(state) === '', writes(state));
    await page.locator('dialog input[autocomplete=username], [role=dialog] input[autocomplete=username]').first().fill('ann');
    await page.locator('dialog input[type=password], [role=dialog] input[type=password]').first().fill('test-pass-1!');
    await page.keyboard.press('Enter');
    await until(page, ({ on, login }) => on === 'true' && !login, 'starred after signing in');
    expect(writes(state).startsWith('PUT random/t2'), writes(state));
  },
  async phoneSearch(browser, engine) {
    const found = (page) =>
      page.evaluate(() => {
        const parts = [...document.querySelectorAll('[data-search-yours] h2')].filter((one) => one.getClientRects().length > 0);
        const box = document.querySelector('[data-search-yours]');
        return { heads: parts.map((one) => one.textContent).join(' '), places: [...(box?.querySelectorAll('li a') ?? [])].map((one) => one.getAttribute('href').split('/').at(-1)), wide: document.documentElement.scrollWidth - innerWidth };
      });
    for (const [width, count] of [[390, 6], [360, 3], [390, 0]]) {
      const page = await visit(await start(browser, world({ kept: opened(6), watches: starred(20, count, (i) => (i === 0 ? 2 : 0)) }), { width, height: 844 }));
      await page.locator('#home-search-open').click();
      let now;
      for (const end = Date.now() + 6000; Date.now() < end; await wait(60)) {
        now = await found(page);
        if (now.places.length >= 6 && (count === 0 || now.heads)) break;
      }
      const top = Math.min(4, count);
      expect(now.heads === (count ? 'favorites recent' : ''), `${width}: the headings are "${now.heads}"`);
      expect(now.places.slice(0, top).join() === many(top, (i) => `t${20 + i}`).join() && now.places[top] === 't0', `${width}: ${now.places}`);
      expect(now.wide <= 0, `${width}: the page is ${now.wide} too wide`);
      await shoot(page, `${engine}-phone-search-${width}-${count}`);
      await page.context().close();
    }
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const names = Object.keys(TESTS).filter((name) => ONLY.test(name));
    await Promise.all(
      many(LANES, async () => {
        for (let name; (name = names.shift()); ) {
          const contexts = [];
          const own = { ...browser, newContext: async (options) => contexts[contexts.push(await browser.newContext(options)) - 1] };
          try {
            await TESTS[name](own, engine);
            console.log(`PASS  ${engine} ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine} ${name}: ${e.message}`);
          }
          await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
        }
      })
    );
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})();
