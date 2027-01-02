const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const AFTER = 6;
const LONG = 'a-board-with-a-very-long-name-that-never-fits';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const listed = [['anime', 72, 330, 'culture'], ['games', 48, 265, 'culture'], ['tech', 41, 205, 'interests'], ['auto', 14, 20, 'interests'], ['music', 26, 290, 'interests'], ['cooking', 6, 45, 'interests'], ['soc', 6, 160, 'other'], ['random', 68, 100, 'other'], ['meta', 4, 0, 'other']];
const boardsOf = (names) => names.map(([slug, threads, hue, category]) => ({ slug, title: slug, hue, slots: 100, threads, posts: threads * 9, images: threads, archived: 1, category, postMax: 2000 }));
const SUBJECTS = ['a quiet harbour before the storm', 'what are you building this winter', 'rate my desk', 'night trains', 'the best noodles in town', 'old cameras and where to find film', 'cat thread', 'learning to draw every day', 'a very long subject that goes on and on until no tile on any screen could ever hold all of it', 'post your view'];
const been = (i, more = {}) => {
  const [board, , hue] = listed[(i * 4) % listed.length];
  return { board, hue, slug: `t${i}`, subject: SUBJECTS[i % 10], archived: false, excerpt: 'first words of it', text: 'first words of it', thumb: `/api/chat-images/pic${i}`, video: false, no: 100 + i, at: NOW - i * 60000, ...more };
};
const WORDS = 'has anybody here kept a garden through a whole winter? i have three pots and no idea what to do with them';
const mixed = (count) => many(count, (i) => been(i, i === 2 ? { thumb: null, text: WORDS, excerpt: WORDS } : i === 4 ? { video: true } : i === 6 ? { board: LONG, hue: 45 } : {}));
const SHAPES = { land: [1200, 800], tall: [900, 1600], pano: [2400, 500], tiny: [90, 60] };
const scene = (name, thumb) => {
  const seed = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 7);
  const at = (i, most) => (seed * (i + 3) * 37) % most;
  const sky = at(1, 360);
  const light = seed % 3 === 0 ? 92 : seed % 3 === 1 ? 55 : 14;
  const [w, h] = SHAPES[Object.keys(SHAPES).find((shape) => name.includes(shape))] ?? [1200, seed % 2 ? 825 : 1500];
  const scale = thumb ? Math.min(1, thumb / Math.min(w, h)) : 1;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}" viewBox="0 0 320 220" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${sky} 60% ${light}%)"/><stop offset="1" stop-color="hsl(${(sky + 50) % 360} 70% ${Math.min(95, light + 20)}%)"/></linearGradient></defs><rect width="320" height="220" fill="url(#s)"/><circle cx="${60 + at(2, 200)}" cy="${40 + at(3, 50)}" r="${18 + at(4, 20)}" fill="hsl(45 90% 75%)"/>${many(6, (i) => `<path d="M${i * 60 - 40} 220 L${i * 60 + 20} ${90 + at(i + 5, 70)} L${i * 60 + 90} 220Z" fill="hsl(${(sky + 120 + i * 9) % 360} 35% ${20 + ((i * 11 + seed) % 45)}%)"/>`).join('')}</svg>`;
};
const card = ([slug], i) => ({ slug: `c${i}`, board: slug, subject: SUBJECTS[(i + slug.length) % 10], opNum: i + 1, opName: null, createdAt: NOW - i * 36e5, bumpedAt: NOW - i * 6e5, lastPostAt: NOW - i * 6e5, replies: 4 + i, images: 1, views: 9, sticky: false, sunk: false, archived: false, closed: false, excerpt: WORDS, opText: WORDS, thumb: i % 3 ? `/api/chat-images/${slug}${i}` : null, video: false, last: [] });
const group = (i) => ({ name: `g${i}`, slug: `g${i}`, title: ['late_night_radio', 'paper_boats', 'tea', 'map_makers', 'quiet_club'][i % 5], tag: 2000 + i, badge: 'club', color: ['#2f6b4f', '#35508f', '#7a3b3b', '#5a4a7a'][i % 4], text_color: null, about: '', icon: null, banner: null, public: true, members: 90 - i, mine: i === 1, created_at: 1765000000, score: 1 });

async function open(browser, { me = 'ann', kept = [], guest = [], width = 1440, height = 900, shape = 'bubble', scheme = 'dark', textSize, seen = { me: 'ann', words: [] }, local, boards = listed, on = () => undefined, before, base = BASE, scale = 1, go = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme: scheme, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    ([looks, lists]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      if (sessionStorage.getItem('filled')) return;
      sessionStorage.setItem('filled', '1');
      for (const [key, value] of Object.entries({ ...looks, ...lists })) if (value) localStorage.setItem(key, JSON.stringify(value));
    },
    [
      { 'settings.shape': shape, 'settings.theme': scheme === 'dark' ? null : { kind: 'preset', name: scheme }, 'settings.textSize': textSize, 'boards:filters:seen': seen, 'boards:filters': local },
      { 'threads:mine:id-ann': kept.length && { opened: kept, posted: [] }, 'threads:mine:guest': guest.length && { opened: guest, posted: [] } }
    ]
  );
  if (before) await context.addInitScript(before);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(base).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.asked = [];
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    page.asked.push(p + search);
    const own = await on(p, search, route.request().method());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (typeof own === 'number') return json({ error: own === 409 ? 'sensitive' : 'none' }, own);
    if (own) return json(own);
    if (p.startsWith('/api/chat-images/')) return route.fulfill({ contentType: 'image/svg+xml', body: scene(p, Number(search.split('thumb=')[1])) }).catch(() => undefined);
    if (p === '/api/me') return me ? json({ id: `id-${me}`, name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true }) : json({ error: 'not logged in' }, 401);
    if (p === '/api/me/threads') return json({ posted: [], opened: decodeURIComponent(new URLSearchParams(search).get('opened')).split(',').flatMap((place) => [...kept, ...guest].filter((one) => `${one.board}/${one.slug}` === place).map((one) => ({ ...one, at: null }))) });
    if (p === '/api/me/board-filters') return json({ hiddenBoards: [], words: seen.words, hiddenThreads: [] });
    if (p === '/api/boards') return json({ boards: boardsOf(boards), totals: { threads: 285, posts: 3701, images: 260, archived: 9 }, at: NOW });
    if (p === '/api/board-threads') return json({ boards: boards.map((one) => ({ slug: one[0], threads: many(5, (i) => card(one, i)), next: null })) });
    if (p === '/api/groups/trending') return json({ updated_at: 1765000000, groups: many(12, group) });
    if (p === '/api/news') return json({ posts: many(8, (i) => ({ id: `news-${i}`, slug: `news-${i}`, title: `news ${i}`, body: 'a few words of news', publishedAt: NOW - i * 9e7 })) });
    if (p === '/api/feed') return json({ posts: many(8, (i) => ({ postId: 500 - i, board: listed[i][0], slug: `c${i}`, subject: SUBJECTS[i], text: WORDS, kind: 'thread', at: NOW - i * 6e4, images: [], reply: null })) });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/oauth/providers') return json({ providers: [] });
    if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return json([]);
    return json({ error: 'none' }, 404);
  });
  if (!go) return page;
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  if (width < 768) return page;
  await page.locator('#home-boards a[href^="/board/"]').first().waitFor();
  await page.locator('#home-groups-list').waitFor({ state: 'attached' });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

const park = async (page) => {
  await page.mouse.move(page.viewportSize().width * 0.7, 6);
  await page.waitForFunction(() => document.querySelector('#user-panel')?.dataset.open === 'false');
};

const look = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const at = el?.getBoundingClientRect();
      return at ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom, width: at.width, height: at.height } : null;
    };
    const list = document.querySelector('#home-recent-list');
    const groups = document.querySelector('#home-groups');
    const floor = groups?.parentElement.getBoundingClientRect().bottom;
    return {
      title: document.querySelector('#home-recent-title')?.textContent ?? null,
      titleTop: document.querySelector('#home-recent-title')?.getBoundingClientRect().top,
      list: box(list),
      boards: box(document.querySelector('#home-boards')),
      groups: box(groups),
      groupRows: [...document.querySelectorAll('#home-groups-list > li')].filter((row) => row.getBoundingClientRect().height > 40 && row.getBoundingClientRect().bottom <= floor + 1).length,
      stats: !!document.querySelector('#home-stats'),
      scrolls: document.documentElement.scrollHeight > document.documentElement.clientHeight || document.documentElement.scrollWidth > innerWidth,
      column: box(document.querySelector('#home-top')?.firstElementChild),
      rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
      none: document.querySelector('#home-recent-none')?.textContent ?? null,
      bones: document.querySelectorAll('#home-recent-loading > *').length,
      empty: [...document.querySelectorAll('#home-recent-list > [data-empty]')].map((tile) => ({ box: box(tile), quiet: tile.getAttribute('aria-hidden') === 'true' && !tile.textContent && !tile.querySelector('a, button, [tabindex]') })),
      tiles: [...document.querySelectorAll('#home-recent-list > li:not([data-empty])')].map((tile) => {
        const link = tile.querySelector('a');
        const tag = tile.querySelector('[data-tag]');
        return {
          href: link.getAttribute('href'),
          label: link.getAttribute('aria-label'),
          box: box(link),
          tag: box(tag),
          tagText: tag.textContent,
          quote: tile.querySelector('[data-quote]')?.textContent ?? null,
          quoteBox: box(tile.querySelector('[data-quote]')),
          sensitive: !!tile.querySelector('[data-sensitive]'),
          play: !!tile.querySelector('[data-play-mark]'),
          src: tile.querySelector('img')?.getAttribute('src') ?? null,
          drawn: (tile.querySelector('img')?.naturalWidth ?? 0) > 0
        };
      })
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
const hrefs = (now) => now.tiles.map(({ href }) => href.split('/').at(-1)).join(' ');
const shoot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const frames = () => {
  window.__frames = [];
  const watch = () => {
    const groups = document.querySelector('#home-groups');
    const tiles = document.querySelectorAll('#home-recent-list > li:not([data-empty])').length;
    if (groups && document.querySelector('#home-boards a[href^="/board/"]')) window.__frames.push([Math.round(groups.getBoundingClientRect().top), tiles, document.querySelectorAll('#home-recent-loading > *').length]);
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
};
const still = async (page, what) => {
  await page.waitForFunction((least) => window.__frames.length >= least, (await page.evaluate(() => window.__frames.length)) + AFTER).catch(() => undefined);
  const seen = await page.evaluate(() => window.__frames);
  const tops = [...new Set(seen.map(([top]) => top))];
  expect(seen.length > 5, `${what}: only ${seen.length} frames were drawn`);
  expect(tops.length === 1, `${what}: the groups were at ${tops} in ${seen.length} frames`);
  return seen;
};
const within = (box, outer) => box.left >= outer.left - 0.5 && box.right <= outer.right + 0.5 && box.top >= outer.top - 0.5 && box.bottom <= outer.bottom + 0.5;

const OWN_TIME = /^\/api\/(groups\/trending|anon-requests)/;
const COMMENT = `>be me\nthis is the start of a long comment ${'with many words in it '.repeat(20)}`.slice(0, 300);
const cardOf = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const at = el?.getBoundingClientRect();
      return at ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom } : null;
    };
    const tips = [...document.querySelectorAll('[role=tooltip], [data-reach]')].filter((tip) => getComputedStyle(tip).visibility === 'visible');
    const card = tips[0]?.querySelector('[data-preview]');
    const part = (name) => card?.querySelector(`[data-part="${name}"]`) ?? null;
    const lines = part('words');
    const text = (el) => [...(el?.querySelectorAll(':scope > span') ?? [])].map((line) => line.textContent).join('\n');
    return {
      count: tips.length,
      box: box(tips[0]),
      title: part('title')?.textContent ?? '',
      text: text(lines),
      words: card ? [part('title')?.textContent, text(lines)].filter(Boolean).join('\n') : (tips[0]?.innerText ?? null),
      head: card?.firstElementChild.textContent ?? '',
      green: [...(card?.querySelectorAll('.text-increase') ?? [])].map((line) => line.textContent),
      cut: !!lines && lines.scrollHeight > lines.clientHeight + 2,
      rows: lines ? Math.round(lines.clientHeight / parseFloat(getComputedStyle(lines).lineHeight)) : 0,
      wordsBox: box(lines),
      html: card?.querySelectorAll('img, a, button:not([data-favorite-row]), script').length ?? 0,
      row: part('action')?.textContent ?? null,
      play: !!card?.querySelector('[data-play-mark]'),
      pictures: [...(card?.querySelectorAll('[data-picture]') ?? [])].map((canvas) => {
        const dot = canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
        return { src: canvas.dataset.picture, box: box(canvas.parentElement), side: Math.min(canvas.width, canvas.height), drawn: dot[3] === 255 };
      }),
      window: { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    };
  });
const cardWhen = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 6000; Date.now() < end; await wait(40)) {
    now = await cardOf(page);
    if (good(now)) return now;
  }
  throw new Error(`${what}: ${JSON.stringify(now)}`);
};
const near = (a, b) => Math.abs(a - b) < 1;
const apart = (a, b) => a.left >= b.right - 0.5 || a.right <= b.left + 0.5 || a.top >= b.bottom - 0.5 || a.bottom <= b.top + 0.5;

const TESTS = {
  async tenInTwoRows(browser, engine) {
    const kept = mixed(10);
    const page = await open(browser, { kept, scale: SHOTS ? 2 : 1 });
    const now = await until(page, ({ tiles }) => tiles.length === 10 && tiles.every(({ src, drawn }) => !src || drawn), 'ten tiles with their pictures');
    expect(now.title === 'recent' && !now.stats, `the title is ${now.title}, the old table is ${now.stats ? 'there' : 'gone'}`);
    expect(hrefs(now) === 't0 t1 t2 t3 t4 t5 t6 t7 t8 t9', `newest first: ${hrefs(now)}`);
    const tops = [...new Set(now.tiles.map(({ box }) => Math.round(box.top)))];
    expect(tops.length === 2 && now.tiles.filter(({ box }) => Math.round(box.top) === tops[0]).length === 5, `two rows of five: ${tops}`);
    expect(now.list.height <= 152, `both rows are ${now.list.height} high`);
    expect(now.list.top >= now.boards.bottom - 0.5 && now.groups.top >= now.list.bottom, 'between the boards and the groups');
    expect(now.groupRows >= 3, `${now.groupRows} rows of groups`);
    expect(!now.scrolls, 'the page scrolls');
    expect(now.tiles.every(({ src }) => !src || src.endsWith('?thumb=160')), `small pictures: ${now.tiles.map(({ src }) => src)}`);
    expect(now.tiles[2].quote?.startsWith('has anybody') && !now.tiles[2].src, 'a thread without a picture shows its text');
    expect(now.tiles[4].play && !now.tiles[3].play, 'only a video has the play mark');
    expect(now.tiles.every(({ box, tag }) => within(tag, box)), 'every tag is inside its tile');
    expect(now.tiles[2].quoteBox.bottom <= now.tiles[2].tag.top, 'the text ends above the tag');
    expect(now.tiles[6].tagText === `/${LONG}/` && now.tiles[0].label === `/${kept[0].board}/ ${kept[0].subject}`, `${now.tiles[6].tagText} ${now.tiles[0].label}`);
    await shoot(page, `${engine}-ten`);
  },
  async fewAndNone(browser, engine) {
    const tops = new Set();
    for (const count of [1, 3, 5, 6]) {
      const page = await open(browser, { kept: mixed(count) });
      const now = await until(page, ({ tiles }) => tiles.length === count, `${count} tiles`);
      const all = [...now.tiles, ...now.empty];
      expect(now.empty.length === 10 - count && now.empty.every(({ quiet }) => quiet) && now.none === null, `${count} threads: ${now.empty.length} empty tiles, ${now.none}`);
      expect(all.every(({ box }) => Math.abs(box.width - all[0].box.width) < 1 && Math.abs(box.height - all[0].box.height) < 0.5), `${count} threads: tiles of one size`);
      expect(new Set(all.map(({ box }) => Math.round(box.top))).size === 2 && Math.abs(now.list.height - 150) < 1, `${count} threads take ${now.list.height}`);
      tops.add(Math.round(now.groups.top));
      if (count === 3 || count === 5) await shoot(page, `${engine}-${count}`);
      await page.context().close();
    }
    for (const me of ['ann', null]) {
      const page = await open(browser, { me, seen: { me, words: [] } });
      const now = await until(page, ({ none }) => none !== null, 'the line for somebody who has been nowhere');
      expect(now.none === 'threads you open show here' && now.title === 'recent' && now.empty.length === 10 && now.tiles.length === 0, JSON.stringify(now.none));
      tops.add(Math.round(now.groups.top));
      if (me) await shoot(page, `${engine}-none`);
      await page.context().close();
    }
    expect(tops.size === 1, `the groups start at ${[...tops]}`);
  },
  async everySize(browser, engine) {
    const sizes = [[880, 790, 100], [900, 700, 100], [1024, 768, 100], [1280, 720, 100], [1280, 720, 100, 'block'], [1280, 800, 125, 'bubble'], [1280, 800, 125], [1440, 900, 125], [1920, 1080, 100]];
    for (const [width, height, textSize, shape = textSize === 125 ? 'block' : 'bubble'] of sizes) {
      const page = await open(browser, { kept: mixed(10), width, height, textSize, shape });
      const now = await until(page, ({ tiles }) => tiles.length > 0, 'tiles');
      const at = `${width}x${height} at ${textSize}, ${shape}`;
      expect(!now.scrolls, `${at}: the page scrolls`);
      expect(now.tiles.every(({ box, tag }) => box.width >= 60 && within(box, now.column) && within(tag, box)), `${at}: ${JSON.stringify(now.tiles.map(({ box }) => box.width))}`);
      expect(now.groupRows >= 2, `${at}: ${now.groupRows} whole groups`);
      expect(new Set(now.tiles.map(({ box }) => Math.round(box.top))).size === 2, `${at}: not two rows`);
      expect(now.tiles.every(({ quoteBox, tag }) => !quoteBox || quoteBox.bottom <= tag.top + 0.5), `${at}: words under a tag`);
      if (height === 720) expect(now.groupRows >= 2 && now.tiles.length === 10 && now.list.height < 150, `${at}: ${now.groupRows} groups under ${now.list.height}`);
      if (height === 1080) expect(now.list.height === 150, `${at}: ${now.list.height}`);
      await shoot(page, `${engine}-${width}x${height}-${textSize}-${shape}`);
      await page.context().close();
    }
  },
  async lightAndSharp(browser, engine) {
    for (const [scheme, shape] of [['light', 'block'], ['light', 'bubble'], ['dark', 'block'], ['dark', 'soft']]) {
      const page = await open(browser, { kept: mixed(10), scheme, shape });
      const now = await until(page, ({ tiles }) => tiles.length === 10 && tiles.every(({ src, drawn }) => !src || drawn), 'tiles');
      expect(!now.scrolls && now.groupRows >= 3, `${scheme} ${shape}: ${now.groupRows} rows of groups`);
      await shoot(page, `${engine}-${scheme}-${shape}`);
      await page.context().close();
    }
  },
  async nothingJumps(browser) {
    const slow = (part, ms, answer) => async (p) => {
      if (p !== part) return undefined;
      await wait(ms);
      return answer;
    };
    const kept = mixed(6);
    const less = { posted: [], opened: kept.slice(1).map((one) => ({ ...one, at: null })) };
    const dropped = await open(browser, { kept, before: frames, on: slow('/api/me/threads', 500, less) });
    await until(dropped, ({ tiles }) => tiles.length === 5, 'the thread that is gone leaves');
    const seen = await still(dropped, 'a dropped thread');
    expect(seen[0][1] === 6, `the tiles come with the boards: ${seen[0]}`);
    await dropped.context().close();
    const low = await open(browser, { kept: mixed(10), width: 1280, height: 720, before: frames, on: slow('/api/me/threads', 300, { posted: [], opened: mixed(10) }) });
    await wait(800);
    await still(low, 'a low window');
    await low.context().close();
    const posted = { opened: [], posted: many(9, (i) => been(i)) };
    const fresh = await open(browser, { before: frames, on: slow('/api/me/threads', 600, posted) });
    const waiting = await look(fresh);
    expect(waiting.bones === 10 && waiting.none === null, `grey tiles until the api answers: ${waiting.bones} ${waiting.none}`);
    const filled = await until(fresh, ({ tiles }) => tiles.length === 9, 'a new browser fills when the api answers');
    expect(filled.empty.length === 1, `${filled.empty.length} empty tiles`);
    await still(fresh, 'threads of an account in a new browser');
    await fresh.context().close();
    const nowhere = await open(browser, { before: frames, on: slow('/api/me/threads', 300, { opened: [], posted: [] }) });
    await until(nowhere, ({ none }) => none !== null, 'the line');
    await still(nowhere, 'nothing to show');
    await nowhere.context().close();
    const broken = await open(browser, { before: frames, on: (p) => (p === '/api/me/threads' ? 400 : undefined) });
    await wait(500);
    await still(broken, 'an api that fails');
    await broken.context().close();
    let login;
    const held = new Promise((done) => (login = done));
    const late = await open(browser, { kept, before: frames, on: (p) => (p === '/api/me' ? held : undefined) });
    await late.waitForFunction(() => window.__frames.some(([, tiles, bones]) => tiles === 0 && bones === 10), undefined, { timeout: 8000 }).catch(() => undefined);
    login();
    await until(late, ({ tiles }) => tiles.length === 6, 'the tiles after a late login');
    expect((await still(late, 'a late login')).some(([, tiles, bones]) => tiles === 0 && bones === 10), 'the room was kept before the login was known');
  },
  async comesBackAfterAnOutage(browser) {
    for (const misses of [1, 4]) {
      let asked = 0;
      const page = await open(browser, { on: (p) => (p !== '/api/me/threads' ? undefined : (asked += 1) <= misses ? 502 : { opened: [], posted: many(3, (i) => been(i)) }) });
      const now = await until(page, ({ tiles }) => tiles.length === 3, `the threads after ${misses} failed answers, without a return to the tab`);
      expect(now.none === null && asked === misses + 1, `${now.none}, asked ${asked} times after ${misses} failed`);
      await page.context().close();
    }
  },
  async signedInOnHome(browser) {
    let name = null;
    const answers = (p) => {
      if (p.endsWith('/free')) return { free: false };
      if (p === '/api/logout') return { ok: !(name = null) };
      if (p === '/api/me') return name ? { id: `id-${name}`, name, renamed_at: null, has_password: true, held: [], oauth_verified: true } : undefined;
      if (p === '/api/me/threads') return { opened: [], posted: name ? [been(0, { slug: `of-${name}` })] : [] };
      return p === '/api/login' ? { name } : undefined;
    };
    const page = await open(browser, { me: null, seen: { me: null, words: [] }, on: answers });
    const panel = async () => {
      await page.mouse.move(30, 300);
      await page.waitForFunction(() => document.querySelector('#user-panel')?.dataset.open === 'true');
    };
    for (const who of ['ann', 'bob']) {
      await panel();
      await page.locator('#login-link').click();
      await page.locator('#auth-name').fill(who);
      await page.locator('#auth-password').fill('a-password-1!');
      name = who;
      await page.locator('#auth-submit').click();
      await page.locator('#auth-dialog').waitFor({ state: 'detached' });
      await park(page);
      expect(hrefs(await until(page, ({ tiles }) => tiles.length > 0, `the threads of ${who} after the login, without a reload`)) === `of-${who}`, `${who} sees the threads of another`);
      await panel();
      await page.locator('#logout').click();
      await page.locator('#login-link').waitFor();
      await park(page);
      await until(page, ({ tiles, none }) => tiles.length === 0 && none !== null, `nothing of ${who} after the logout`);
    }
  },
  async asksAfterTheBoards(browser) {
    let answer;
    const held = new Promise((done) => (answer = done));
    const page = await open(browser, { kept: mixed(3), go: false, on: (p) => (p === '/api/boards' ? held : undefined) });
    await page.goto(`${BASE}/`);
    await until(page, ({ tiles }) => tiles.length === 3, 'the tiles are there without any answer');
    expect(!page.asked.some((p) => p.startsWith('/api/me/threads')), 'it asked before the boards were there');
    answer();
    for (const end = Date.now() + 5000; Date.now() < end && !page.asked.some((p) => p.startsWith('/api/me/threads')); ) await wait(50);
    expect(page.asked.filter((p) => p.startsWith('/api/me/threads')).length === 1, 'it asks once after them');
  },
  async hiddenAndOthers(browser) {
    const kept = [been(0), been(1, { subject: 'a Rotten apple' }), been(2, { text: 'rotten words', excerpt: 'rotten words' }), been(3)];
    const words = await open(browser, { kept, seen: { me: 'ann', words: ['rotten'] } });
    expect(hrefs(await until(words, ({ tiles }) => tiles.length > 0, 'tiles')) === 't0 t3', 'hidden words count');
    await words.context().close();
    const boards = await open(browser, { kept, on: (p) => (p === '/api/me/board-filters' ? { hiddenBoards: [kept[0].board], words: [], hiddenThreads: [] } : undefined) });
    await until(boards, (now) => hrefs(now) === 't1 t2 t3', 'a hidden board counts');
    await boards.context().close();
    const other = await open(browser, { me: 'bob', kept });
    await wait(400);
    expect((await until(other, ({ none }) => none !== null, 'an empty part')).tiles.length === 0, 'another account sees them');
    await other.context().close();
    const guest = await open(browser, { me: null, guest: kept, local: { words: ['rotten'] }, seen: { me: null, words: [] } });
    expect(hrefs(await until(guest, ({ tiles }) => tiles.length > 0, 'tiles')) === 't0 t3', 'a visitor sees their own');
  },
  async closedStorage(browser) {
    const page = await open(browser, {
      go: false,
      before: () => {
        const closed = () => {
          throw new DOMException('closed', 'SecurityError');
        };
        Storage.prototype.getItem = closed;
        Storage.prototype.setItem = closed;
      }
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${BASE}/`);
    await page.locator('#home-groups-list').waitFor({ state: 'attached' });
    expect((await look(page)).tiles.length === 0 && errors.length === 0, `errors: ${errors}`);
  },
  async coveredAndLost(browser, engine) {
    const kept = [been(0), been(1), been(2, { video: true }), been(3)];
    const page = await open(browser, { kept, on: (p) => (/pic[02]$/.test(p) ? 409 : p.endsWith('pic1') ? 404 : undefined) });
    const now = await until(page, ({ tiles }) => tiles[0]?.sensitive && tiles[2]?.sensitive && tiles[1]?.quote && tiles[3]?.drawn, 'covers');
    expect(!now.tiles[0].drawn && !now.tiles[1].sensitive && !now.tiles[2].play, JSON.stringify(now.tiles));
    expect(!page.asked.some((p) => p.includes('show=1')), 'it asked for a covered picture');
    await shoot(page, `${engine}-covered`);
  },
  async hoverFocusPress(browser) {
    const kept = mixed(10);
    const page = await open(browser, { kept });
    const link = page.locator('#home-recent-list a').nth(8);
    await link.waitFor();
    const edge = () => link.evaluate((el) => getComputedStyle(el).borderColor);
    const rest = await edge();
    await link.hover();
    const tip = page.locator('[data-reach]');
    await tip.waitFor();
    const card = await cardOf(page);
    expect(card.words === `${kept[8].subject}\n${kept[8].text}` && within(card.box, card.window) && near(card.box.right - card.box.left, 300), JSON.stringify(card));
    expect((await edge()) !== rest, 'the border on hover');
    await page.mouse.move(2, 2);
    await tip.waitFor({ state: 'detached' });
    await page.locator('#home-recent-list a').nth(0).focus();
    await page.keyboard.press('Shift');
    await page.locator('#home-recent-list a').nth(1).focus();
    await tip.waitFor();
    expect((await cardOf(page)).title === kept[1].subject, 'the subject on focus');
    await page.keyboard.press('Escape');
    await tip.waitFor({ state: 'detached' });
    expect(page.url() === `${BASE}/`, 'escape only closes the card');
    await page.keyboard.press('Enter');
    await page.waitForURL(`${BASE}/board/${kept[1].board}/t1`);
  },
  async preview(browser, engine) {
    const odd = { 0: { text: COMMENT, excerpt: COMMENT.slice(0, 140) }, 1: { subject: '', text: 'only a comment', excerpt: null, archived: true }, 2: { text: '', excerpt: '' }, 3: { subject: '', text: '', thumb: null }, 6: { text: '<img src=x onerror=alert(1)> **bold** https://a.example/x' } };
    const kept = many(10, (i) => been(i, odd[i]));
    for (const [width, height, textSize, shape] of [[1440, 900, 100, 'bubble'], [1280, 620, 125, 'block'], [800, 560, 100, 'soft']]) {
      const at = `${width}x${height}`;
      const page = await open(browser, { kept, width, height, textSize, shape, on: (p) => (p === '/api/me/watches' ? { watches: [], away: [] } : undefined) });
      const { tiles } = await until(page, ({ tiles }) => tiles.length >= 6 && tiles.every(({ src, drawn }) => !src || drawn), 'tiles');
      const tabs = await page.evaluate(() => ['recent', 'favorites'].map((tab) => document.querySelector(`#home-${tab}-title`).getBoundingClientRect().toJSON()));
      await wait(500);
      const before = page.asked.length;
      await park(page);
      for (const [i, { box }] of tiles.entries()) {
        await page.mouse.move(width * 0.7, 6);
        await cardWhen(page, ({ count }) => count === 0, `${at}: no card with the mouse away`);
        await page.mouse.move((box.left + box.right) / 2, box.top + box.height * 0.6);
        if (i === 3) {
          const bare = await cardWhen(page, ({ count }) => count === 1, `${at}: the card of a thread without a word`);
          expect(bare.words === '' && bare.row === 'add to favorites', `${at}: ${JSON.stringify(bare)}`);
          continue;
        }
        const words = kept[i].subject || kept[i].text;
        const card = await cardWhen(page, ({ count, words: seen }) => count === 1 && seen.startsWith(words), `${at}: the card of tile ${i}`);
        expect(within(card.box, card.window), `${at}: card ${i} leaves the window: ${JSON.stringify(card.box)}`);
        expect([box, ...tabs].every((other) => apart(card.box, other)), `${at}: card ${i} covers its tile or a tab: ${JSON.stringify([card.box, box, tabs])}`);
        if (i === 0) {
          expect(card.title === kept[0].subject && card.text.startsWith('>be me\nthis is the start') && card.green.join() === '>be me', `${at}: ${JSON.stringify(card)}`);
          expect(card.cut && card.rows === 5 && within(card.wordsBox, card.box), `${at}: five whole lines and cut: ${card.rows} ${JSON.stringify([card.wordsBox, card.box])}`);
          await shoot(page, `${engine}-preview-${at}`);
        }
        if (i === 1) expect(card.words === 'only a comment' && !card.title, `${at}: only the comment: ${card.words}`);
        if (i === 2) expect(card.words === kept[2].subject, `${at}: only the title: ${card.words}`);
        if (i === 6) expect(card.html === 0 && card.text === '<img src=x onerror=alert(1)> bold', `${at}: plain words: ${card.text}`);
      }
      const { box: first } = tiles[0];
      const { box: next } = tiles[1];
      await page.mouse.move(first.left + 20, first.bottom - 10);
      await cardWhen(page, ({ count, words }) => count === 1 && words.startsWith(kept[0].subject), `${at}: the first card`);
      await page.mouse.move(next.left + 20, next.bottom - 10);
      const passed = await cardWhen(page, ({ count, words }) => count === 1 && words === 'only a comment', `${at}: on to the next tile`);
      expect(passed.count === 1, `${at}: ${passed.count} cards`);
      await page.keyboard.press('Escape');
      await cardWhen(page, ({ count }) => count === 0, `${at}: escape closes the card under the mouse`);
      const asked = page.asked.slice(before).filter((p) => !OWN_TIME.test(p));
      expect(asked.every((p) => /^\/api\/chat-images\/pic\d\?thumb=320$/.test(p)) && new Set(asked).size === asked.length, `${at}: a hover asked for ${asked}`);
      await page.context().close();
    }
  },
  async pictures(browser, engine) {
    const shapes = ['land', 'tall', 'pano', 'tiny'];
    const kept = many(10, (i) => been(i, { text: COMMENT, thumb: `/api/chat-images/pic${i}${shapes[i] ?? ''}`, ...{ 4: { video: true }, 5: { thumb: null }, 6: { video: true }, 7: {}, 8: { subject: '', text: '' }, 9: { thumb: null, video: true } }[i] }));
    const heights = {};
    const TALLER = '[data-preview] * { font-family: Courier, monospace !important; line-height: 21px !important; }';
    for (const [width, height, shape, scheme, css] of [[1440, 900, 'bubble', 'dark'], [1280, 620, 'bubble', 'light'], [1280, 620, 'bubble', 'dark', TALLER], [1280, 700, 'bubble', 'dark'], [1280, 700, 'bubble', 'dark', TALLER]]) {
      const at = `${width}x${height}${css ? ' with taller lines' : ''}`;
      let answer;
      let held = new Promise((done) => (answer = done));
      const page = await open(browser, {
        kept,
        width,
        height,
        shape,
        scheme,
        on: async (p, search) => {
          if (p === '/api/me/watches') return { watches: [], away: [] };
          if (p.endsWith('pic6')) return 409;
          if (p.endsWith('pic7')) return 404;
          if (search === '?thumb=320') await held;
        }
      });
      if (css) await page.addStyleTag({ content: css });
      const { tiles } = await until(page, ({ tiles }) => tiles.length === 10 && tiles[6].sensitive && [0, 1, 2, 3, 4, 8].every((i) => tiles[i].drawn), `${at}: tiles`);
      const tabs = await page.evaluate(() => ['recent', 'favorites'].map((tab) => document.querySelector(`#home-${tab}-title`).getBoundingClientRect().toJSON()));
      await park(page);
      const sharp = () => page.asked.filter((p) => /\/pic\d\w*\?thumb=320$/.test(p));
      const over = (i) => page.mouse.move((tiles[i].box.left + tiles[i].box.right) / 2, tiles[i].box.top + tiles[i].box.height * 0.6);
      const sweep = (from, to) =>
        page.evaluate(
          ([from, to]) => {
            const links = [...document.querySelectorAll('#home-recent-list a')];
            const go = (a, b) => {
              a.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: b, pointerType: 'mouse' }));
              b.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: a, pointerType: 'mouse' }));
            };
            let was = from === null ? document.body : links[from];
            for (const link of links) {
              go(was, link);
              was = link;
            }
            go(was, to === null ? document.body : links[to]);
          },
          [from, to]
        );
      await sweep(null, null);
      await wait(700);
      expect(sharp().length === 0 && (await cardOf(page)).count === 0, `${at}: a mouse that runs over the tiles asked for ${sharp()}`);
      await page.evaluate(() => {
        window.__sizes = [];
        const watch = () => {
          const card = document.querySelector('[data-preview]');
          const at = card?.getBoundingClientRect();
          if (at) window.__sizes.push([card.querySelector('[data-part="title"]')?.textContent, at.left, at.top, at.width, at.height, card.querySelector('[data-part="pictures"]')?.getBoundingClientRect().height ?? 0].join());
          requestAnimationFrame(watch);
        };
        watch();
      });
      await over(0);
      const small = await cardWhen(page, ({ pictures }) => pictures.length === 1, `${at}: the picture of the tile`);
      expect(small.pictures[0].drawn && small.pictures[0].side === 160, `${at}: the small picture is there at once: ${JSON.stringify(small.pictures)}`);
      for (const end = Date.now() + 6000; Date.now() < end && sharp().length === 0; ) await wait(30);
      expect(sharp().join() === '/api/chat-images/pic0land?thumb=320', `${at}: one sharper picture: ${sharp()}`);
      answer();
      await cardWhen(page, ({ pictures }) => pictures[0]?.side === 320 && pictures[0].drawn, `${at}: the sharper picture`);
      const sizes = await page.evaluate(() => [...new Set(window.__sizes)]);
      expect(sizes.length === 1, `${at}: the card changed its size or place: ${sizes.join(' | ')}`);
      await shoot(page, `${engine}-card-${at}`);
      for (const [i, count] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 0], [6, 0], [7, 0], [8, 1], [9, 0]]) {
        await park(page);
        await cardWhen(page, ({ count: up }) => up === 0, `${at}: no card with the mouse away`);
        await over(i);
        const card = await cardWhen(page, ({ count: up, title, pictures }) => up === 1 && title === kept[i].subject && pictures.length === count, `${at}: the card of tile ${i} with ${count} pictures`);
        expect(within(card.box, card.window) && [tiles[i].box, ...tabs].every((other) => apart(card.box, other)), `${at}: card ${i} is outside or covers its tile or a tab: ${JSON.stringify([card.box, tiles[i].box, tabs])}`);
        expect(card.pictures.every(({ drawn, box }) => drawn && within(box, card.box) && box.bottom - box.top <= 200.5), `${at}: picture ${i}: ${JSON.stringify([card.pictures, card.box])}`);
        expect(card.play === (i === 4), `${at}: the play mark of ${i}`);
        expect(i === 8 || (card.rows >= (height === 900 || !count ? 5 : 1) && within(card.wordsBox, card.box)), `${at}: the words of ${i} are whole: ${card.rows} ${JSON.stringify([card.wordsBox, card.box])}`);
        const tall = count && card.pictures[0].box.bottom - card.pictures[0].box.top;
        if (count && height === 900) heights[i] = tall;
        if (count) expect(tall >= Math.min(heights[i], 110) - 1, `${at}: the picture of ${i} is ${tall}px high, ${heights[i]}px with room`);
        if (SHOTS && count) console.log(`NOTE  ${engine} ${at}: tile ${i} ${tall}px, ${card.rows} lines, at ${Math.round(card.box.left)} ${Math.round(card.box.top)}`);
        if (i === 1) {
          await wait(500);
          await shoot(page, `${engine}-card-tall-${at}`);
        }
      }
      const before = sharp().length;
      await park(page);
      await cardWhen(page, ({ count }) => count === 0, `${at}: no card at the end`);
      await over(0);
      const again = await cardWhen(page, ({ title }) => title === kept[0].subject, `${at}: the first card again`);
      expect(again.pictures[0].side === 320, `${at}: the sharper picture is kept: ${again.pictures[0].side}`);
      await wait(400);
      expect(sharp().length === before, `${at}: it asked for a picture again`);
      await sweep(0, 1);
      await wait(400);
      const asked = page.asked.filter((p) => p.startsWith('/api/chat-images/') && /pic\d/.test(p));
      expect(new Set(sharp()).size === sharp().length && !sharp().some((p) => /pano|tiny|pic[5679]/.test(p)), `${at}: sharper pictures: ${sharp()}`);
      expect(asked.every((p) => p.includes('?thumb=') || /pic[67]$/.test(p)), `${at}: it asked for an original: ${asked}`);
      const [card, tile] = await page.evaluate(() =>
        [document.querySelector('[data-preview]'), document.querySelector('[data-title="bulletin"] a[data-size]')].map((el) => {
          const { backgroundColor, borderColor, borderWidth, borderRadius, padding, fontFamily } = getComputedStyle(el);
          return JSON.stringify([backgroundColor, borderColor, borderWidth, borderRadius, padding, fontFamily]);
        })
      );
      expect(card === tile, `${at}: the card looks unlike a bulletin post: ${card} ${tile}`);
      await page.context().close();
    }
    expect(heights[1] === 200 && heights[2] < 70, `the heights of the pictures: ${JSON.stringify(heights)}`);
  },
  async previewFollowsTheServer(browser) {
    const kept = [been(0, { text: 'words that were removed' }), been(1)];
    let answer;
    const held = new Promise((done) => (answer = done));
    const page = await open(browser, { kept, on: (p) => (p === '/api/me/threads' ? held : undefined) });
    await page.locator('#home-recent-list a').first().hover();
    await cardWhen(page, ({ words }) => words?.includes('words that were removed'), 'the kept words before any answer');
    answer({ posted: [{ ...been(2, { text: 'I only wrote in this one' }), at: NOW - 9e6 }], opened: kept.map((one, i) => ({ ...one, at: null, text: i ? one.text : null })) });
    await cardWhen(page, ({ words }) => words === kept[0].subject, 'the removed words go');
    expect(!(await page.evaluate(() => localStorage.getItem('threads:mine:id-ann'))).includes('removed'), 'the browser still keeps them');
    await page.locator('#home-recent-list a').nth(2).hover();
    await cardWhen(page, ({ words }) => words?.includes('I only wrote in this one'), 'a thread that was only posted in');
  },
  async removedPicture(browser) {
    for (const [width, height, text] of [[1440, 900, 'new words'], [1280, 620, COMMENT]]) {
      const at = `${width}x${height}`;
      const kept = [been(0, { text: COMMENT }), been(1)];
      let answer;
      const held = new Promise((done) => (answer = done));
      const page = await open(browser, { kept, width, height, on: (p) => (p === '/api/me/threads' ? held : undefined) });
      const over = (i) => page.locator('#home-recent-list a').nth(i).hover();
      await until(page, ({ tiles }) => tiles.length === 2 && tiles.every(({ drawn }) => drawn), `${at}: tiles`);
      await over(0);
      const full = await cardWhen(page, ({ pictures }) => pictures.length === 1 && pictures[0].drawn, `${at}: the kept picture`);
      answer({ posted: [], opened: kept.map((one, i) => ({ ...one, at: null, replies: 7, text: i ? one.text : text, thumb: i ? one.thumb : null })) });
      await until(page, ({ tiles }) => !tiles[0].src && tiles[1].src, `${at}: the tile without its picture`);
      const left = await cardWhen(page, ({ pictures }) => pictures.length === 0, `${at}: the removed picture leaves the open card`);
      expect(left.count === 1 && left.title === kept[0].subject && left.text.startsWith(text.slice(0, 20)), `${at}: the words stay: ${JSON.stringify(left)}`);
      expect(left.box.bottom - left.box.top < full.box.bottom - full.box.top && within(left.box, left.window), `${at}: no empty place is left: ${JSON.stringify([full.box, left.box])}`);
      await wait(100);
      const now = await cardOf(page);
      await park(page);
      await cardWhen(page, ({ count }) => count === 0, `${at}: no card with the mouse away`);
      await over(0);
      await cardWhen(page, ({ count }) => count === 1, `${at}: the card again`);
      await wait(100);
      const again = await cardOf(page);
      const looks = ({ box, rows, wordsBox, pictures }) => JSON.stringify([box, rows, wordsBox, pictures]);
      expect(looks(now) === looks(again), `${at}: it looks unlike the card opened again: ${looks(now)} ${looks(again)}`);
      await over(1);
      await cardWhen(page, ({ title, pictures }) => title === kept[1].subject && pictures.length === 1 && pictures[0].drawn, `${at}: the other thread keeps its picture`);
    }
  },
  async removedOfSeveral(browser) {
    const src = (i) => `/api/chat-images/many${i}land`;
    const post = (images) => ({ postId: 900, board: 'anime', slug: 'c900', subject: 'three pictures', text: COMMENT, kind: 'thread', at: NOW - 6e4, images: images.map((i) => ({ id: `many${i}`, src: src(i), aspect: 1.5 })), audio: null, file: null, reply: null });
    const last = `1 ${NOW} ${JSON.stringify({ posts: [post([0, 1, 2])] })}`;
    for (const [gone, rest] of [['the first', [1, 2]], ['the last', [0, 1]], ['none', [0, 1, 2]], ['all', []]]) {
      let answer;
      const feed = new Promise((done) => (answer = done));
      const page = await open(browser, { on: (p) => (p === '/api/feed' ? feed : undefined), before: { content: `localStorage.setItem('last:feed', ${JSON.stringify(last)})` } });
      const row = page.locator('a[href="/board/anime/c900#p900"]');
      await page.waitForFunction(() => document.querySelector('a[href="/board/anime/c900#p900"] img')?.naturalWidth > 0);
      await row.hover({ position: { x: 200, y: 10 } });
      const was = await cardWhen(page, ({ pictures }) => pictures.length === 3 && pictures.every(({ drawn }) => drawn), `${gone}: three pictures`);
      answer({ posts: [{ ...post(rest), text: 'new words' }] });
      const now = await cardWhen(page, ({ text }) => text === 'new words', `${gone}: the new words`);
      expect(now.pictures.map((one) => one.src).join() === rest.map(src).join(), `${gone}: the card shows ${now.pictures.map((one) => one.src)}`);
      expect(now.pictures.every(({ drawn, box }) => drawn && near(box.bottom - box.top, was.pictures[0].box.bottom - was.pictures[0].box.top)), `${gone}: the others stay drawn and as high: ${JSON.stringify([was.pictures, now.pictures])}`);
    }
  },
  async steady(browser) {
    const kept = mixed(10);
    const page = await open(browser, { kept });
    await until(page, ({ tiles }) => tiles.length === 10 && tiles.every(({ src, drawn }) => !src || drawn), 'tiles');
    await wait(300);
    await page.evaluate(() => {
      window.__changed = 0;
      new MutationObserver((seen) => (window.__changed += seen.length)).observe(document.querySelector('#home-recent-list'), { subtree: true, childList: true, attributes: true });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await wait(1500);
    expect((await page.evaluate(() => window.__changed)) === 0, 'the tiles were drawn again');
  },
  async notOnPhones(browser) {
    const page = await open(browser, { kept: mixed(10), width: 390, height: 800 });
    await page.locator('#home-pages').waitFor();
    await wait(300);
    expect((await look(page)).title === null, 'the phone home has it');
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
