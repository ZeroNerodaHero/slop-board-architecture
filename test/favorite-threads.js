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
      picked: [...document.querySelectorAll('[aria-label=threads] [role=tab][aria-selected=true]')].map((one) => one.id).join(' '),
      groups: box(get('#home-groups')),
      none: get('#home-favorites-none, #home-recent-none')?.textContent ?? null,
      empty: list?.querySelectorAll('[data-empty]').length ?? 0,
      roll: list && [list.parentElement.scrollHeight - list.parentElement.clientHeight, list.parentElement.offsetWidth - list.parentElement.clientWidth, list.parentElement.scrollTop],
      tiles: [...(list?.querySelectorAll(':scope > li:not([data-empty])') ?? [])].map((tile) => {
        return { slug: tile.querySelector('a').getAttribute('href').split('/').at(-1), box: box(tile.querySelector('a')), buttons: tile.querySelectorAll('button').length, edge: tile.querySelector('[data-edge]')?.dataset.edge === 'on', gone: !!tile.querySelector('[data-drain]'), unread: tile.querySelector('[data-unread]')?.dataset.unread ?? null, badge: box(tile.querySelector('[data-unread]')) };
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
const apart = (a, b) => a.left >= b.right - 0.5 || a.right <= b.left + 0.5 || a.top >= b.bottom - 0.5 || a.bottom <= b.top + 0.5;
const same = (a, b) => ['left', 'top', 'right', 'bottom'].every((side) => near(a[side], b[side], 0.5));
const over = (page, { box }) => page.mouse.move(box.left + 12, box.bottom - 9);
const slide = async (page, from, to) => {
  const [x, y] = [from.left + 12, from.bottom - 9];
  const [dx, dy] = [(to.left + to.right) / 2 - x, (to.top + to.bottom) / 2 - y];
  for (let i = 1; i <= 24; i++) {
    await page.mouse.move(x + (dx * i) / 24, y + (dy * i) / 24);
    await wait(12);
  }
};
const rowOf = (page) =>
  page.evaluate(() => {
    const row = document.querySelector('[data-reach] [data-favorite-row]');
    const card = row?.closest('[data-reach]');
    if (!row || getComputedStyle(card).visibility !== 'visible') return null;
    return { words: row.textContent, name: row.getAttribute('aria-label'), hovered: row.matches(':hover'), box: row.getBoundingClientRect().toJSON(), card: card.getBoundingClientRect().toJSON() };
  });
const rowWhen = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 6000; Date.now() < end; await wait(40)) {
    now = await rowOf(page);
    try {
      if (good(now)) return now;
    } catch {}
  }
  throw new Error(`${what}: ${JSON.stringify(now)}`);
};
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
    const tip = page.locator('[data-reach]');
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
    const tips = () => page.evaluate(() => [...document.querySelectorAll('[role=tooltip], [data-reach]')].filter((tip) => getComputedStyle(tip).visibility === 'visible').map((tip) => ({ words: tip.querySelector('[data-preview]') ? [...tip.querySelectorAll('[data-part]:not([data-part=action])')].map((part) => part.textContent).join('') : tip.textContent, pictures: tip.querySelectorAll('[data-picture]').length, box: tip.getBoundingClientRect().toJSON() })));
    const one = async (good, what) => {
      let seen;
      for (const end = Date.now() + 6000; Date.now() < end; await wait(40)) {
        seen = await tips();
        if (good(seen)) return seen[0];
      }
      throw new Error(`${what}: ${JSON.stringify(seen)}`);
    };
    for (const i of [0, 1, 4, 5, 9]) {
      const { box } = now.tiles[i];
      await page.mouse.move(1000, 6);
      await one((seen) => seen.length === 0, 'no card with the mouse away');
      await page.mouse.move(box.left + 10, box.bottom - 8);
      const text = i === 1 ? 'no title here' : `${state.watches[i].subject}${words.trim()}`;
      const card = await one((seen) => seen.length === 1 && seen[0].words === text, `the card of favorite ${i}`);
      expect(card.pictures === 1, `the picture of favorite ${i}`);
      expect([box, now.recent, now.favorites].every((other) => apart(card.box, other)), `card ${i} covers its tile or a tab: ${JSON.stringify([card.box, box])}`);
      if (i === 0) await shoot(page, `${engine}-home-favorites-preview`);
    }
    const asked = state.asked.slice(before).filter((ask) => !/ \/api\/(groups\/trending|anon-requests)$/.test(ask));
    expect(asked.every((ask) => /^GET \/api\/chat-images\/pic\d+\?thumb=320$/.test(ask)) && new Set(asked).size === asked.length, `a hover asked for ${asked}`);
    await page.mouse.move(now.tiles[0].box.left + 10, now.tiles[0].box.bottom - 8);
    await one((seen) => seen.length === 1 && seen[0].words.startsWith(state.watches[0].subject), 'the first card again');
    await page.mouse.wheel(0, 400);
    await one((seen) => seen.every(({ words }) => !words.startsWith(state.watches[0].subject)), 'the card of a tile that scrolled away');
    await page.mouse.move(1000, 6);
    await page.locator('#home-recent-title').click();
    await until(page, ({ tiles }) => tiles.length === 3, 'recent');
    await page.locator('#home-recent-list a').nth(1).hover();
    await page.locator('[data-favorite-row]').click();
    await park(page);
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
  async rowInTheCard(browser, engine) {
    const state = world({ kept: opened(8) });
    const page = await visit(await start(browser, state, { shape: 'bubble', scale: SHOTS ? 2 : 1 }));
    const rest = await until(page, ({ tiles }) => tiles.length === 8, 'tiles');
    expect(rest.tiles.every(({ buttons, edge }) => buttons === 0 && !edge), 'nothing to press on a tile');
    await over(page, rest.tiles[2]);
    const first = await rowWhen(page, ({ words }) => words === 'add to favorites', 'the row of a thread that is no favorite');
    expect([rest.recent, rest.favorites, rest.tiles[2].box].every((other) => apart(first.card, other)), 'the card covers a tab or its tile');
    await slide(page, rest.tiles[2].box, first.box);
    expect((await rowOf(page))?.name === 'add to favorites', 'the card closed on the way to the row');
    await page.mouse.down();
    await page.mouse.up();
    const added = await rowWhen(page, ({ words }) => words === 'added· undo', 'it says so in place');
    expect(same(added.box, first.box) && same(added.card, first.card) && added.name === 'undo', `the row moved: ${JSON.stringify([first, added])}`);
    expect((await until(page, ({ tiles }) => tiles[2].edge, 'the edge of a favorite')).tiles.filter(({ edge }) => edge).length === 1 && page.url() === `${BASE}/`, 'one edge, and no thread opened');
    await shoot(page, `${engine}-added`);
    await page.mouse.down();
    await page.mouse.up();
    await rowWhen(page, ({ words }) => words === 'add to favorites', 'undo');
    await until(page, ({ tiles }) => !tiles[2].edge, 'no edge');
    await page.mouse.down();
    await page.mouse.up();
    await rowWhen(page, ({ words }) => words === 'added· undo', 'added again');
    await park(page);
    await rowWhen(page, (row) => !row, 'the card closes when the mouse leaves');
    await wait(3300);
    const after = await until(page, ({ tiles }) => tiles[2].edge, 'the edge stays');
    expect(after.tiles.every(({ box }, i) => same(box, rest.tiles[i].box)), 'a tile moved');
    await over(page, after.tiles[2]);
    await rowWhen(page, ({ words, name }) => words === 'in favorites· remove' && name === 'remove from favorites', 'the row of a favorite');
    const place = placeOf(state.kept[2]);
    expect(writes(state) === `PUT ${place}, DELETE ${place}, PUT ${place}`, writes(state));
  },
  async takenOff(browser, engine) {
    const state = world({ watches: starred(20, 12, (i) => [3, 0, 120][i] ?? 0) });
    const page = await visit(await start(browser, state, { tab: 'favorites', shape: 'bubble', scale: SHOTS ? 2 : 1 }));
    const rest = await until(page, ({ tiles }) => tiles.length === 12, 'the favorites');
    const stand = (now) => now.tiles.every(({ slug, box }) => same(box, rest.tiles.find((one) => one.slug === slug).box));
    await over(page, rest.tiles[2]);
    const row = await rowWhen(page, ({ words }) => words === 'in favorites· remove', 'the row of a favorite');
    await slide(page, rest.tiles[2].box, row.box);
    const press = async () => {
      await page.mouse.down();
      await page.mouse.up();
    };
    await press();
    const removed = await rowWhen(page, ({ words }) => words === 'removed· undo', 'it says so in place');
    expect(same(removed.box, row.box), 'the row moved');
    const gone = await until(page, ({ tiles }) => tiles[2].gone, 'the tile waits');
    expect(gone.tiles.length === 12 && stand(gone) && gone.tiles[2].unread === '120', 'the tile keeps its place and its number');
    await shoot(page, `${engine}-removed`);
    await wait(5600);
    expect((await rowOf(page))?.words === 'removed· undo' && (await look(page)).tiles.length === 12, 'the time stands still under the mouse');
    await press();
    await rowWhen(page, ({ words }) => words === 'in favorites· remove', 'undo');
    const back = await look(page);
    expect(slugs(back) === slugs(rest) && back.tiles[2].unread === '120' && !back.tiles[2].gone && stand(back), 'as before');
    await press();
    await rowWhen(page, ({ words }) => words === 'removed· undo', 'off again');
    await park(page);
    await wait(3000);
    expect((await look(page)).tiles[2].gone, 'it waits five seconds');
    const left = await until(page, ({ tiles }) => tiles.length === 11, 'it leaves');
    expect(stand(left) && left.empty === rest.empty + 1, 'the others stay where they are');
    await page.locator('#home-recent-title').click();
    await page.locator('#home-favorites-title').click();
    const closed = await until(page, ({ tiles }) => tiles.length === 11, 'the favorites again');
    expect(same(closed.tiles[2].box, rest.tiles[2].box), 'the row of tiles closes when the tab is shown again');
  },
  async withTheKeyboard(browser, engine) {
    const state = world({ watches: starred(20, 4, () => 2) });
    const page = await visit(await start(browser, state, { tab: 'favorites', shape: 'bubble', scale: SHOTS ? 2 : 1 }));
    await until(page, ({ tiles }) => tiles.length === 4, 'the favorites');
    const at = () => page.evaluate(() => (document.activeElement.matches('[data-favorite-row]') ? `row ${document.activeElement.getAttribute('aria-label')}` : (document.activeElement.getAttribute('href')?.split('/').at(-1) ?? document.activeElement.id)));
    const is = async (what) => {
      const now = await at();
      expect(now === what, `the focus is on "${now}", not on "${what}"`);
    };
    await page.locator('#home-favorites-title').focus();
    await page.keyboard.press('Tab');
    await is('t20');
    await rowWhen(page, ({ words }) => words === 'in favorites· remove↓', 'the card at keyboard focus');
    await page.keyboard.press('ArrowDown');
    await is('row remove from favorites');
    await wait(300);
    await shoot(page, `${engine}-row-focus`);
    await page.keyboard.press('Escape');
    await is('t20');
    await wait(700);
    expect(!(await rowOf(page)), 'escape closes the card, and it stays closed');
    await page.keyboard.press('Tab');
    await is('row remove from favorites');
    await page.keyboard.press('Shift+Tab');
    await is('t20');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await is('t21');
    await page.keyboard.press('Tab');
    await is('row remove from favorites');
    await page.keyboard.press('Enter');
    await rowWhen(page, ({ words }) => words === 'removed· undo', 'the keyboard takes it off');
    await is('row undo');
    await wait(5400);
    await is('row undo');
    await page.keyboard.press('Space');
    await is('row remove from favorites');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await is('t22');
    const left = await until(page, ({ tiles }) => tiles.length === 3, 'it leaves');
    expect(left.focus === 't22' && slugs(left) === 't20 t22 t23', `${left.focus} ${slugs(left)}`);
    await page.keyboard.press('Enter');
    await page.waitForURL('**/t22');
  },
  async onTheWayToTheRow(browser) {
    for (const [width, height, count] of [[1440, 900, 10], [1280, 720, 10], [1280, 620, 10], [800, 560, 6]]) {
      const page = await visit(await start(browser, world({ watches: starred(20, count) }), { tab: 'favorites', width, height }));
      const now = await until(page, ({ tiles }) => tiles.length === count, 'the favorites');
      for (const [i, one] of now.tiles.entries()) {
        await page.mouse.move(width * 0.7, 6);
        await rowWhen(page, (row) => !row, `${width}x${height}: no card with the mouse away`);
        await over(page, one);
        const row = await rowWhen(page, (seen) => seen, `${width}x${height}: the card of ${one.slug}`);
        expect(row.box.bottom <= height && [now.recent, now.favorites, one.box].every((other) => apart(row.card, other)), `${width}x${height}: card ${i} is cut or covers something: ${JSON.stringify(row)}`);
        const shown = await page.locator('[data-reach]').textContent();
        await slide(page, one.box, row.box);
        await wait(200);
        const there = await page.locator('[data-reach]').textContent({ timeout: 200 }).catch(() => null);
        expect(there === shown && (await rowOf(page)).hovered, `${width}x${height}: on the way from tile ${i} the card became ${there}`);
      }
      await page.context().close();
    }
  },
  async withAFinger(browser, engine) {
    const { defaultBrowserType, ...tablet } = playwright.devices['iPad Pro 11 landscape'];
    const state = world({ kept: opened(5) });
    const context = await start({ newContext: (options) => browser.newContext({ ...options, ...tablet }) }, state, { shape: 'bubble' });
    const page = await visit(context);
    await until(page, ({ tiles }) => tiles.length === 5, 'tiles on a touch screen');
    const link = page.locator('#home-recent-list a').nth(1);
    const send = (type, dx = 0) =>
      link.evaluate((el, [name, by]) => {
        const at = el.getBoundingClientRect();
        const init = { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 5, isPrimary: true, clientX: at.left + 20 + by, clientY: at.top + 20 };
        return el.dispatchEvent(name === 'click' ? new MouseEvent('click', { ...init, detail: 1 }) : new PointerEvent(name, init));
      }, [type, dx]);
    await send('pointerdown');
    await send('pointermove', 14);
    await wait(700);
    expect(!(await rowOf(page)), 'a finger that moves opens nothing');
    await send('pointerup');
    await send('pointerdown');
    await wait(200);
    await send('pointerup');
    await wait(500);
    expect(!(await rowOf(page)), 'a short press opens no card');
    await send('pointerdown');
    const row = await rowWhen(page, (seen) => seen, 'a long press opens the card');
    expect(row.box.bottom - row.box.top >= 44, `the row is ${row.box.bottom - row.box.top} high`);
    await wait(900);
    await send('pointerup');
    await send('click');
    await wait(100);
    expect(page.url() === `${BASE}/` && (await rowOf(page)), 'the finger that let go opened the thread');
    await page.locator('[data-favorite-row]').tap();
    await rowWhen(page, ({ words }) => words === 'added· undo', 'a tap adds it');
    await shoot(page, `${engine}-finger`);
    await rowWhen(page, ({ words }) => words === 'in favorites· remove', 'then it is a favorite');
    await page.touchscreen.tap(900, 8);
    await rowWhen(page, (seen) => !seen, 'a tap beside it closes the card');
    expect(writes(state) === `PUT ${placeOf(state.kept[1])}`, writes(state));
  },
  async rowNotSaved(browser) {
    const state = world({ watches: starred(20, 3), on: (p, method) => (method === 'DELETE' ? { status: 409, body: { error: 'not now' } } : undefined) });
    const page = await visit(await start(browser, state, { tab: 'favorites' }));
    const rest = await until(page, ({ tiles }) => tiles.length === 3, 'the favorites');
    await page.locator('#home-favorites-list a').nth(1).focus();
    await page.keyboard.press('Shift');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await until(page, ({ failed }) => failed?.includes('not now'), 'the words of the api');
    await page.keyboard.press('Escape');
    const back = await until(page, ({ failed }) => !failed, 'it closes');
    expect(slugs(back) === slugs(rest) && !back.tiles.some(({ gone }) => gone), 'the tile is a favorite again');
    expect(await page.evaluate(() => document.activeElement.matches('[data-favorite-row]')), 'the focus is on the row again');
    await wait(5500);
    expect((await look(page)).tiles.length === 3, 'it stays');
    await page.context().close();
    const guest = world({ me: null, kept: opened(3) });
    const context = await start(browser, guest);
    await context.addInitScript((kept) => localStorage.setItem('threads:mine:guest', JSON.stringify({ opened: kept, posted: [] })), guest.kept);
    const visitor = await visit(context);
    const now = await until(visitor, ({ tiles }) => tiles.length > 0, 'the threads of a visitor');
    await over(visitor, now.tiles[0]);
    await rowWhen(visitor, ({ words }) => words === 'add to favorites', 'the row for a visitor');
    await visitor.locator('[data-favorite-row]').click();
    await until(visitor, ({ login }) => login, 'the sign in window');
    expect(writes(guest) === '', writes(guest));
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
    expect(near(waits.counts.left, there.counts.left, 0.5) && near(waits.counts.right, there.counts.right, 0.5) && there.counts.right < there.star.left && there.star.right < there.pictures.left, `the counts moved: ${JSON.stringify([waits.counts, there.counts, there.star, there.pictures])}`);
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
