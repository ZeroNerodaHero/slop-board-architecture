const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const SHOTS = process.env.SHOTS;
const TABLE = !!process.env.TABLE;
const HELD_MS = Number(process.env.HELD_MS || 2000);
const SIZES = [['computer', 1440, 900], ['phone', 390, 844]].filter(([device]) => new RegExp(process.env.DEVICE || '').test(device));
const FIVE_MINUTES = 300_000;
const NOW = Date.now();
const HOUR = 3_600_000;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const LISTED = [['anime', 72, 330, 'culture'], ['games', 48, 265, 'culture'], ['tech', 41, 205, 'interests'], ['music', 26, 290, 'interests'], ['cooking', 6, 45, 'interests'], ['random', 68, 100, 'other'], ['meta', 0, 0, 'other']];
const SUBJECTS = ['a quiet harbour before the storm', 'what are you building this winter', 'rate my desk', 'night trains', 'the best noodles in town', 'old cameras and where to find film', 'cat thread', 'learning to draw every day', 'post your view'];
const WORDS = 'has anybody here kept a garden through a whole winter? i have three pots and no idea what to do with them. the first one froze, the second one is fine, and nobody knows what lives in the third.';
const scene = (name) => {
  const hue = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 360, 7);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="220"><rect width="320" height="220" fill="hsl(${hue} 45% 40%)"/><circle cx="${60 + (hue % 200)}" cy="70" r="34" fill="hsl(45 90% 75%)"/><rect y="150" width="320" height="70" fill="hsl(${(hue + 120) % 360} 35% 25%)"/></svg>`;
};

function world() {
  const cards = LISTED.flatMap(([board, threads], at) =>
    many(threads ? 5 : 0, (i) => ({ slug: `${board}-${i}`, board, subject: SUBJECTS[(i * 2 + at) % 9], opNum: 100 + at * 10 + i, opName: i % 2 ? 'ann' : null, createdAt: NOW - (at + i * 3) * HOUR, bumpedAt: NOW - i * HOUR, lastPostAt: NOW - i * HOUR, replies: 30 - i * 4 - at, images: 1, views: 90, sticky: false, sunk: false, archived: false, closed: false, excerpt: WORDS.slice(0, 140), opText: i % 2 ? WORDS : 'post yours', thumb: i % 3 ? `/api/chat-images/${board}${i}` : null, video: false, last: [] }))
  );
  const posts = many(24, (i) => ({ postId: 900 - i, board: LISTED[i % 6][0], slug: `${LISTED[i % 6][0]}-${i % 5}`, subject: SUBJECTS[i % 9], text: `post ${900 - i} ${WORDS}`, kind: i % 3 ? 'reply' : 'thread', at: NOW - i * 60_000, images: [], audio: null, file: null, reply: null, closed: false, sunk: false }));
  const pictures = many(8, (i) => ({ ...posts[i], postId: 800 - i, text: `picture ${800 - i}`, images: [{ id: `seen${i}`, src: `/api/chat-images/seen${i}` }] }));
  const news = many(8, (i) => ({ id: `news-${i}`, slug: `news-${i}`, title: `news ${i}`, body: 'a few words of news', publishedAt: NOW - i * 24 * HOUR }));
  const groups = many(12, (i) => ({ name: `g${i}`, slug: `g${i}`, title: ['late_night_radio', 'paper_boats', 'tea', 'map_makers', 'quiet_club'][i % 5], tag: 2000 + i, badge: 'club', color: ['#2f6b4f', '#35508f', '#7a3b3b', '#5a4a7a'][i % 4], text_color: null, about: 'a group', icon: null, banner: null, public: true, members: 90 - i, mine: i === 1, created_at: 1765000000, score: 1 }));
  const recent = many(7, (i) => ({ board: 'tech', hue: 205, slug: `tech-${i}`, subject: SUBJECTS[i % 9], archived: false, excerpt: 'first words', text: 'first words', thumb: i % 2 ? `/api/chat-images/tech${i}` : null, video: false, no: 120 + i, at: NOW - i * 60_000 }));
  const watches = many(14, (i) => ({ ...recent[0], board: 'games', hue: 265, slug: `games-${i}`, subject: SUBJECTS[i % 9], no: 300 + i, unread: i % 3, at: NOW - i * 60_000 }));
  return { me: 'ann', words: [], watches, hiddenBoards: [], boards: LISTED.map(([slug, threads, hue, category]) => ({ slug, title: slug, hue, slots: 100, threads, posts: threads * 9, images: threads, archived: 1, category, postMax: 2000 })), cards, posts, pictures, news, groups, recent, held: 0, wordsHeld: 0, down: false, up: '', asked: [], sockets: [], at: NOW };
}

async function visitor(browser, { width = 1440, height = 900, shape = 'bubble', scheme = 'dark', fast = false, before } = {}, given = world()) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: width < 768 });
  await context.addInitScript(
    ([looks, five]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      if (!localStorage.getItem('filled')) for (const [key, value] of Object.entries(looks)) if (value) localStorage.setItem(key, JSON.stringify(value));
      if (five) {
        const later = window.setTimeout;
        window.setTimeout = (run, ms, ...rest) => later(run, ms === five ? 1200 : ms, ...rest);
      }
      const count = (at) => document.querySelectorAll(at).length;
      const part = (shown, waits) => (count(shown) ? 'shown' : count(waits) ? 'bones' : 'empty');
      window.__look = () => {
        const phone = !document.querySelector('#home-top');
        const corner = phone ? part('#phone-you button', '#phone-you [aria-label="loading who you are"]') : part('#you', '[aria-label="loading who you are"]');
        const face = phone ? count('#phone-you button, #phone-you [data-last-face]') > 0 : count('#you, [data-last-face]') > 0;
        const all = { corner: corner === 'bones' && face ? 'shown' : corner, groups: part('#home-groups-list > li', '#home-groups-loading') };
        if (phone)
          return { ...all, bulletin: part('#front-page > li a', '#bulletin-loading'), boards: part('#home-boards-map a', '#home-boards-loading'), 'new posts': part('a[data-post]', '[aria-labelledby="home-boards-new"] .animate-pulse'), profile: part('#home-page-3 [id^="profile"], #home-page-3 a, #home-page-3 button', '#home-page-3 [aria-label="loading profile"]') };
        return { ...all, bulletin: part('[data-title="bulletin"] a', '[data-title="bulletin"] [aria-busy]'), boards: part('#home-boards a[href^="/board/"]', '#none'), recent: part('#home-recent-list > li', '#home-recent-loading'), 'site news': part('#home-news a', '#none'), 'new posts': part('#home-feed a', '#none'), 'new pictures': part('#home-gallery a', '#home-gallery [aria-busy]') };
      };
      window.__frames = [];
      const watch = () => {
        if (document.querySelector('#home-top, #home-pages')) {
          const now = window.__look();
          if (JSON.stringify(now) !== JSON.stringify(window.__frames.at(-1)?.look)) window.__frames.push({ at: Math.round(performance.now()), look: now });
        }
        requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    },
    [{ filled: 1, 'settings.shape': shape, 'settings.theme': scheme === 'dark' ? null : { kind: 'preset', name: scheme }, 'boards:filters:seen': { me: given.me, words: given.words }, [`threads:mine:id-${given.me}`]: { opened: given.recent, posted: [] } }, fast ? FIVE_MINUTES : 0]
  );
  if (before) await context.addInitScript(before);
  await context.routeWebSocket(/.*/, (ws) => {
    given.sockets.push(ws);
    ws.onMessage((data) => {
      const frame = JSON.parse(data);
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
    ws.send(JSON.stringify({ type: 'ready' }));
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p.startsWith('/api/chat-images/')) return route.fulfill({ contentType: 'image/svg+xml', body: scene(p) }).catch(() => undefined);
    given.asked.push(p + search);
    if (given.held) await wait(given.held);
    if (given.down && p !== given.up) return json({ error: 'down' }, 503);
    const { me, boards, cards, posts, pictures, news, groups, recent, at } = given;
    if (p === '/api/me') return me ? json({ id: `id-${me}`, name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true }) : json({ id: null, name: null, renamed_at: null, has_password: null, held: [], oauth_verified: null });
    if (p === '/api/me/threads') return json({ posted: [], opened: decodeURIComponent(new URLSearchParams(search).get('opened')).split(',').flatMap((place) => [...recent, ...cards.map((card) => ({ board: card.board, hue: 205, slug: card.slug, subject: card.slug, archived: false, excerpt: 'hello', text: 'hello', thumb: null, video: false, no: card.opNum }))].filter((one) => `${one.board}/${one.slug}` === place).slice(0, 1)) });
    if (p === '/api/me/watches') return json({ watches: given.watches, away: [] });
    if (p === '/api/me/board-filters') await wait(given.wordsHeld);
    if (p === '/api/me/board-filters') return json({ hiddenBoards: given.hiddenBoards, words: given.words, hiddenThreads: [] });
    if (p === '/api/boards') return json({ boards, totals: { threads: 285, posts: 3701, images: 260, archived: 9 }, at });
    if (p === '/api/board-threads') return json({ boards: boards.map(({ slug }) => ({ slug, threads: cards.filter((one) => one.board === slug), next: null })) });
    const list = /^\/api\/boards\/([^/]+)\/threads$/.exec(p);
    if (list) return json({ board: boards.find((one) => one.slug === list[1]), threads: cards.filter((one) => one.board === list[1]), next: null });
    const thread = /^\/api\/boards\/([^/]+)\/threads\/([^/]+)$/.exec(p);
    if (thread) return json({ board: boards.find((one) => one.slug === thread[1]), thread: { subject: thread[2], archived: false, closed: false, posts: [{ id: 100, text: 'hello', at: NOW - HOUR, op: true, images: [], audio: null, file: null, reply: null }], hasMoreAfter: false } });
    if (p === '/api/groups/trending') return json({ updated_at: 1765000000, groups });
    if (p === '/api/explore') return json({ yours: me ? groups.filter((group) => group.mine) : [], discover: groups.filter((group) => !me || !group.mine), groups_per_owner: 2 });
    if (p === '/api/news') return json({ posts: news });
    if (p === '/api/feed') return json(search.includes('with=pictures') ? { posts: pictures, media: { images: 412, videos: 23, bytes: 1288490189, upTo: 900 } } : { posts });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (/\/about-blocks(\/draft)?$/.test(p)) return json({ blocks: [{ id: 'one', kind: 'heading', row: 1, col: 1, w: 16, h: 4, font: '', title: 'hello from my page', md: '', sub: '', href: '', items: [], pad: 8, align: 'left', fill: 'none', ink: '', tint: '', edge: '', accent: '', from: '', to: '', file: 0, bg: 0 }], cols: 16, pcols: 3, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, followers: 3, joined: null, version: 'v1' });
    if (p.startsWith('/api/users/')) return json({ name: me, bio: '', avatar: null, groups: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/oauth/providers') return json({ providers: [] });
    if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return json([]);
    return json({ error: 'none' }, 404);
  });
  const open = async (path = '/') => {
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
    return page;
  };
  const live = (frame) => given.sockets.at(-1).send(JSON.stringify(frame));
  return { context, open, live, given, width };
}

const loaded = async (page) => {
  await page.waitForFunction(() => Object.entries(window.__look?.() ?? { none: '' }).every(([name, how]) => how === 'shown' || name === 'profile'));
  await page.evaluate(() => document.fonts.ready);
};
const settled = async (page) => {
  await loaded(page);
  await wait(4500);
};
const first = async (page) => {
  await page.waitForFunction(() => window.__frames.length > 0);
  return page.evaluate(() => window.__frames[0]);
};
const away = async (page) => {
  await page.locator('#home-pages a[href^="/board/"], #home-feed a').first().evaluate((link) => link.click());
  await page.waitForURL(/\/board\//);
  await page.waitForFunction(() => !document.querySelector('#home-top, #home-pages'));
  await page.evaluate(() => (window.__frames = []));
};
const GALLERY = '/api/feed?with=pictures';
const named = (path) => (path === GALLERY ? path : path.split('?')[0]);
const shoot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

const WAYS = {
  'back after seconds': async ({ given }, page) => {
    await away(page);
    await wait(2000);
    given.held = HELD_MS;
    await page.goBack();
    return page;
  },
  'back after 5 minutes': async ({ given }, page) => {
    await away(page);
    await wait(3000);
    given.held = HELD_MS;
    await page.goBack();
    return page;
  },
  reload: async ({ given }, page) => {
    given.held = HELD_MS;
    await page.reload({ waitUntil: 'domcontentloaded' });
    return page;
  },
  'new tab': async ({ given, open }) => {
    given.held = HELD_MS;
    return open();
  }
};

async function table(browser, engine) {
  for (const [device, width, height] of SIZES) {
    const rows = {};
    for (const [way, go] of Object.entries(WAYS)) {
      const one = await visitor(browser, { width, height, fast: way === 'back after 5 minutes' });
      const page = await one.open();
      await settled(page);
      one.given.asked.length = 0;
      const now = await go(one, page);
      const { look } = await first(now);
      await now.waitForTimeout(150);
      await shoot(now, `${engine}-${device}-${way.replaceAll(' ', '-')}`);
      await now.waitForTimeout(HELD_MS + 1500);
      const asks = {};
      for (const path of one.given.asked) asks[named(path)] = (asks[named(path)] ?? 0) + 1;
      for (const [name, how] of Object.entries(look)) (rows[name] ??= {})[way] = how;
      (rows['(asked)'] ??= {})[way] = ['/api/boards', '/api/board-threads', '/api/feed', GALLERY, '/api/news', '/api/groups/trending', '/api/me/threads'].map((path) => asks[path] ?? 0).join(' ');
      await one.context.close();
    }
    console.log(`${engine} ${device}`);
    console.table(rows);
  }
}

const shapeOf = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#home-boards a, #home-recent-list > li, #home-groups-list > li, [data-title="bulletin"] a, #home-news > li, #home-feed li, #home-gallery a, #home-boards-map a, #front-page > li, [data-post]')].map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return `${el.getAttribute('href') ?? el.querySelector('a')?.getAttribute('href') ?? ''} ${[x, y, width, height].map(Math.round).join(',')}`;
    })
  );
const stories = (page) => page.evaluate(() => [...document.querySelectorAll('[data-title="bulletin"] a[href^="/board/"], #front-page a')].map((el) => `${el.getAttribute('href')} ${Math.round(el.getBoundingClientRect().x)},${Math.round(el.getBoundingClientRect().y)}`));
const saysOf = (page) => page.evaluate(() => document.querySelector('#home-top, #home-pages')?.textContent ?? '');
const asksOf = (given) => {
  const asks = {};
  for (const path of given.asked) asks[named(path)] = (asks[named(path)] ?? 0) + 1;
  return asks;
};
const PARTS = ['/api/boards', '/api/board-threads', '/api/feed', '/api/groups/trending'];
const back = async ({ given }, page) => {
  given.held = HELD_MS;
  await page.goBack();
  await first(page);
};
const reload = async ({ given }, page) => {
  given.held = HELD_MS;
  given.asked.length = 0;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await first(page);
};
const everyPart = (look, but = []) => {
  const bad = Object.entries(look).filter(([name, how]) => how !== 'shown' && name !== 'profile' && !but.includes(name));
  expect(bad.length === 0, `not shown in the first frame: ${bad.map(([name, how]) => `${name} ${how}`).join(', ')}`);
};

const CHECKS = {
  'every way back shows every part in the first frame, asks once and moves nothing': async (one, page) => {
    for (const go of [reload, async (...all) => (await away(page), (one.given.held = 0), (one.given.asked.length = 0), await back(...all))]) {
      one.given.held = 0;
      await go(one, page);
      everyPart((await first(page)).look);
      const was = await shapeOf(page);
      expect(was.length > 20, `only ${was.length} parts`);
      await wait(HELD_MS + 1200);
      const asks = asksOf(one.given);
      for (const part of [...PARTS, ...(one.width > 768 ? ['/api/news', GALLERY] : [])]) expect(asks[part] === 1, `${part} asked ${asks[part] ?? 0} times`);
      const now = await shapeOf(page);
      const moved = now.findIndex((place, i) => place !== was[i]);
      expect(moved < 0 && now.length === was.length, `the home moved when the answers came: ${was[moved]} became ${now[moved]}`);
    }
  },
  'the bulletin keeps its mix on a return, a gone thread leaves its tile, a new one takes one': async (one, page) => {
    const was = await stories(page);
    const lost = was[2].split(' ')[0].split('/').at(-1);
    await away(page);
    await back(one, page);
    expect(JSON.stringify(await stories(page)) === JSON.stringify(was), 'another mix on a return');
    one.given.cards = one.given.cards.filter((card) => card.slug !== lost);
    one.given.cards.push({ ...one.given.cards[0], slug: 'brand-new', subject: 'a brand new thread', opNum: 1999, createdAt: NOW + 5000, replies: 25 });
    await wait(HELD_MS + 1200);
    one.given.held = 0;
    await away(page);
    await back(one, page);
    await wait(HELD_MS + 1200);
    const now = await stories(page);
    expect(now.length === was.length, `${was.length} tiles became ${now.length}`);
    expect(!now.some((tile) => tile.includes(`/${lost} `)), 'a gone thread is still on a tile');
    expect(now.some((tile) => tile.includes('/brand-new ')), 'the new thread has no tile');
    expect(now.filter((tile, i) => tile !== was[i]).length <= 2, `${now.filter((tile, i) => tile !== was[i]).length} tiles changed`);
    expect(now.every((tile, i) => tile.split(' ')[1] === was[i].split(' ')[1]), 'a tile moved');
  },
  'favorites are in the first frame too, with their marks, and one that is gone leaves': async (one, page) => {
    if (one.width < 768) return;
    const tiles = () => page.locator('#home-favorites-list > li:not([data-empty])').evaluateAll((all) => all.map((el) => `${el.querySelector('a').getAttribute('aria-label')} ${el.querySelectorAll('[data-drain], button').length}`));
    await page.locator('#home-favorites-title').click();
    await page.waitForFunction(() => document.querySelectorAll('#home-favorites-list a').length === 14);
    const was = await tiles();
    await wait(3500);
    await reload(one, page);
    expect(JSON.stringify(await tiles()) === JSON.stringify(was), 'the favorites are not in the first frame');
    one.given.watches = one.given.watches.slice(1);
    await wait(HELD_MS * 2 + 1200);
    expect(JSON.stringify(await tiles()) === JSON.stringify(was.slice(1)), 'a favorite that is gone is still there');
    await away(page);
    await back(one, page);
    expect((await tiles()).length === 13, 'the favorites are not in the first frame of a return');
  },
  'what the live line takes away or brings is so in the next first frame': async (one, page) => {
    const gone = one.given.posts[0];
    const card = one.given.cards.find((item) => item.board === 'tech');
    one.live({ type: 'board_post_removed', board: gone.board, slug: gone.slug, postId: gone.postId, images: 0, last: [] });
    one.live({ type: 'board_thread_state', board: 'tech', slug: card.slug, archived: true, closed: true, sunk: false, sticky: false });
    one.live({ ...one.given.posts[1], type: 'board_feed', postId: 1500, text: 'fresh words', at: Date.now() });
    await page.waitForFunction((text) => document.querySelector('#home-top, #home-pages').textContent.includes('fresh words') && !document.querySelector('#home-top, #home-pages').textContent.includes(text), `post ${gone.postId} `);
    expect(!(await stories(page)).some((tile) => tile.includes(`/${card.slug} `)), 'the removed thread kept its tile');
    await reload(one, page);
    const words = await saysOf(page);
    expect(words.includes('fresh words'), 'the live post is not in the copy');
    expect(!words.includes(`post ${gone.postId} `), 'the removed post is back');
    expect(!(await stories(page)).some((tile) => tile.includes(`/${card.slug} `)), 'the removed thread is back');
  },
  'hidden words and boards never show, also before the account is known': async (one, page) => {
    const { boards, cards, posts } = one.given;
    const [title, body] = (await stories(page)).map((tile) => cards.find((card) => tile.includes(`/${card.board}/${card.slug} `)));
    title.subject = 'a rotten title';
    body.opText = body.excerpt = `rotten ${WORDS}`;
    posts[2].text = 'rotten words here';
    for (const post of posts.slice(3)) if (post.kind === 'reply') post.text = `rotten reply ${post.postId}`;
    one.given.words = ['rotten'];
    one.given.hiddenBoards = ['tech'];
    one.given.recent.push({ ...one.given.recent[0], board: 'games', slug: 'games-1', subject: 'kept board' });
    await one.context.addInitScript(() => {
      window.__rotten = 0;
      const look = () => {
        if (document.querySelector('#home-top, #home-pages')?.textContent.includes('rotten')) window.__rotten++;
        if (document.querySelector('#home-recent-list a[href^="/board/tech/"]')) window.__rotten++;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    one.given.held = 0;
    await page.reload();
    await wait(2500);
    await reload(one, page);
    everyPart((await first(page)).look, ['recent']);
    await wait(HELD_MS * 2 + 800);
    expect((await page.evaluate(() => window.__rotten)) === 0, 'a hidden word or board was on the screen');
    expect(boards.length > 0 && !(await page.evaluate(() => document.querySelector('#home-top, #home-pages').textContent)).includes('rotten'), 'the hidden word shows');
  },
  'with no copy the threads wait for the hidden words, on a first visit and after an outage': async (one, page) => {
    const { given } = one;
    for (const row of [...given.cards.filter((_, i) => i % 2), ...given.posts.filter((_, i) => i % 2)]) row.subject = `rotten ${row.subject}`;
    given.words = ['rotten'];
    given.wordsHeld = 1200;
    given.up = '/api/me';
    given.held = 0;
    await one.context.addInitScript(() => {
      for (const name of Object.keys(localStorage)) if (name.startsWith('last:') || name === 'boards:filters:seen') localStorage.removeItem(name);
      window.__rotten = 0;
      const look = () => {
        if (document.querySelector('#root')?.textContent.includes('rotten')) window.__rotten++;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    for (const path of ['/', '/board/tech'])
      for (const out of [0, 4000]) {
        given.down = out > 0;
        await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
        await wait(out);
        given.down = false;
        await page.waitForFunction((home) => document.querySelector(home ? '#home-feed a, a[data-post]' : '#root a[href^="/board/tech/tech-"]'), path === '/', { timeout: 40_000 });
        await wait(1800);
        const seen = await page.evaluate(() => window.__rotten);
        expect(seen === 0, `${path} ${out ? 'after an outage' : 'first visit'}: a hidden word stood there for ${seen} frames`);
      }
  },
  'a word hidden while the home is open goes at once and changes only its own tiles': async (one, page) => {
    const { cards, posts } = one.given;
    const bulletin = () => page.evaluate(() => [...document.querySelectorAll('[data-title="bulletin"], #front-page')].map((el) => el.textContent).join(' '));
    cards.forEach((card, i) => {
      card.subject += ` title${100 + i}`;
      card.opText = `body${100 + i} ${card.opText}`;
      card.excerpt = card.opText.slice(0, 140);
    });
    for (const post of posts) post.text = `line${post.postId} ${post.text}`;
    one.given.held = 0;
    const at = (tile) => cards.findIndex((card) => tile.includes(`/${card.board}/${card.slug} `));
    const laidOut = async () => {
      await page.reload();
      await settled(page);
      const was = await stories(page);
      const before = await bulletin();
      const title = at(was[1]);
      const body = was.map(at).find((i) => i !== title && before.includes(`body${100 + i}`));
      return { was, before, title, body: body ?? at(was[3]), reply: /line\d+/.exec(before)?.[0], full: body !== undefined && /line\d+/.test(before) };
    };
    let seen = await laidOut();
    for (let tries = 1; tries < 6 && one.width >= 768 && !seen.full; tries++) seen = await laidOut();
    const { was, before, title, body, reply } = seen;
    expect(before.includes(`title${100 + title}`), 'the title never showed');
    expect(one.width < 768 || (reply && before.includes(`body${100 + body}`)), 'no text or no reply line on the bulletin');
    one.given.words = [`title${100 + title}`, `body${100 + body}`, ...(reply ? [reply] : [])];
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    await page.waitForFunction((words) => words.every((word) => !document.querySelector('#home-top, #home-pages').textContent.includes(word)), one.given.words);
    const now = await stories(page);
    expect(now.length === was.length, `${was.length} tiles became ${now.length}`);
    const spot = (tile) => (one.width < 768 ? tile.split(' ')[1].split(',')[0] : tile.split(' ')[1]);
    const moved = now.findIndex((tile, i) => spot(tile) !== spot(was[i]));
    expect(moved < 0, `a tile moved: ${was[moved]} became ${now[moved]}`);
    const changed = now.flatMap((tile, i) => (at(tile) === at(was[i]) ? [] : [at(was[i])]));
    expect(JSON.stringify(changed.sort()) === JSON.stringify([title, body].sort()), `the tiles of ${changed} changed, not of ${title} and ${body}`);
  },
  'after a log out nothing of the account is left, also in another tab': async (one, page) => {
    const kept = () => page.evaluate(() => localStorage.getItem('last:who'));
    expect((await kept())?.includes('"ann"'), 'who was here is not kept');
    one.given.me = null;
    await page.evaluate(() => localStorage.setItem('login-mark', `0 ${Date.now()}.x`));
    await reload(one, page);
    expect(!(await page.evaluate(() => !!document.querySelector('[data-last-face], #phone-you button[aria-label^="you"], [data-mine], [data-joined]'))), 'the old account shows');
    await wait(HELD_MS + 1500);
    expect(!(await kept())?.includes('ann'), 'the old account is still kept');
    await reload(one, page);
    everyPart((await first(page)).look, ['recent']);
  },
  'when nothing answers the copy stays, without a word about it': async (one, page) => {
    one.given.down = true;
    await reload(one, page);
    await wait(HELD_MS + 2500);
    const { corner, recent, ...parts } = await page.evaluate(() => window.__look());
    everyPart(parts);
    expect(!/did not load/.test(await page.evaluate(() => document.body.innerText)), 'a failure is told over a copy');
    one.given.down = false;
    one.given.held = 0;
    one.given.posts = [{ ...one.given.posts[0], postId: 1700, kind: 'reply', text: 'after the outage' }, ...one.given.posts];
    await page.waitForFunction(() => document.querySelector('#home-top, #home-pages').textContent.includes('after the outage'), null, { timeout: 40_000 });
  },
  'the profile tab of the phone is as you left it on a return': async (one, page) => {
    if (one.width > 768) return;
    const words = () => page.evaluate(() => document.querySelector('#home-page-3').textContent.includes('hello from my page'));
    one.given.held = 0;
    await page.goto(`${BASE}/?view=profile`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#home-page-3')?.textContent.includes('hello from my page'));
    await settled(page);
    await away(page);
    await back(one, page);
    expect(await words(), 'the page is not in the first frame');
  },
  'a blocked, full or broken storage loads as ever': async (one) => {
    for (const how of ['blocked', 'full', 'broken']) {
      const context = one.context;
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.addInitScript((how) => {
        const fail = () => {
          throw new DOMException('no', 'QuotaExceededError');
        };
        if (how === 'broken') for (const name of ['boards', 'threads', 'feed', 'news', 'groups', 'who']) localStorage.setItem(`last:${name}`, `1 ${Date.now()} {"boards":[{"slug":1}],"posts":7,"groups":{}`);
        else Object.assign(Storage.prototype, { setItem: fail, ...(how === 'blocked' && { getItem: fail, removeItem: fail }) });
      }, how);
      one.given.held = 0;
      await page.goto(BASE, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction((but) => Object.entries(window.__look()).every(([name, how]) => how === 'shown' || name === 'profile' || (but && name === 'recent')), how === 'blocked');
      expect(errors.length === 0, `${how}: ${errors.join(', ')}`);
      await page.close();
    }
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    if (TABLE) await table(browser, engine);
    else
      for (const [name, check] of Object.entries(CHECKS).filter(([name]) => ONLY.test(name)))
        for (const [device, width, height] of SIZES) {
          const one = await visitor(browser, { width, height });
          try {
            const page = await one.open();
            await settled(page);
            await check(one, page);
            console.log(`ok ${engine} ${device}: ${name}`);
          } catch (err) {
            failed++;
            console.log(`FAILED ${engine} ${device}: ${name}\n  ${err.message.split('\n').slice(0, 4).join('\n  ')}`);
          }
          await one.context.close();
        }
    await browser.close();
  }
  if (failed) process.exit(1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
