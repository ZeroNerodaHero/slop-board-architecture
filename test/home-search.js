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
const LONG = 'averyveryverylongboardslugthatis';
const board = (slug, i = 0) => ({ slug, title: slug, hue: 120 + i * 90, slots: 100, threads: 30, posts: 50, images: 0, archived: 3, category: 'main' });
const boards = ['tech', LONG].map(board);
const post = (i) => ({ id: i + 1, text: `post ${i} with a few words`, at: NOW - 9e6 + i * 60000, op: i === 0, images: [], audio: null, file: null, reply: null });
const thread = (i) => ({ board: i % 2 ? LONG : 'tech', hue: 120 + (i % 2) * 90, slug: i ? `t${i}` : 'one', subject: i % 2 ? 'an apple title that goes on and on until it does not fit on any phone' : 'apple pie', archived: i === 2, at: NOW - i * 9e7, line: i === 3 ? 'words before the apple in the text' : null, text: 'words before the apple in the text', thumb: i % 2 ? null : `/api/chat-images/${i}`, video: i === 4, no: i + 1 });
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const kind = (items, more = false, total) => ({ items, more, ...(total && { total }) });
const none = { boards: kind([]), threads: kind([]), replies: kind([]), groups: kind([]), people: kind([]) };
const everything = {
  boards: kind([{ slug: 'apples', title: 'all about apples', hue: 10 }, { slug: 'tech', title: 'tech', hue: 120 }]),
  threads: kind(many(5, thread), true),
  replies: kind(many(5, (i) => ({ ...thread(i), id: 30 + i, line: `reply ${i} says **apple** is good` })), true),
  groups: kind(many(3, (i) => ({ name: `orchard${i}`, slug: `orchard${i}-0042`, title: i ? 'the apple orchard with a long name' : 'apples', tag: 42, color: '#5865f2', icon: null, mine: i === 1, members: i + 1, line: 'we grow an apple and talk about it all day long' }))),
  people: kind(many(5, (i) => ({ name: `apple${i}`, verified: true, oauth_verified: i === 0, avatar: null, following: i < 2, added_you: i === 0 || i === 2 })), true, 8)
};

function answer(p, me, friends) {
  if (p === '/api/me') return me ? { id: `00000000-0000-0000-0000-00000000000${me.startsWith('ann') ? 1 : 2}`, name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : null;
  if (p === '/api/boards') return { boards, totals: { threads: 60, posts: 50, images: 0, archived: 6 }, at: NOW };
  if (p === '/api/board-threads') return { boards: boards.map(({ slug }) => ({ slug, threads: [], next: null })) };
  if (p === '/api/boards/tech/threads/one') return { board: boards[0], thread: { subject: 'apple pie', archived: false, closed: false, replies: 39, views: 9, posts: many(40, post), hasMoreAfter: false } };
  if (/^\/api\/boards\/tech\/threads\/(t\d|own\d)$/.test(p)) return { board: boards[0], thread: { subject: `subject of ${p.split('/').at(-1)}`, archived: false, closed: false, replies: 1, views: 9, posts: many(2, post), hasMoreAfter: false } };
  if (p === '/api/boards/tech/threads') return { board: boards[0], threads: [], next: null };
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/feed') return { posts: [] };
  if (p === '/api/trending') return { updated_at: NOW / 1000, groups: [] };
  if (p === '/api/explore') return { yours: [], discover: [], groups_per_owner: 2 };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: ['rotten'], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p.startsWith('/api/users/')) return { name: p.split('/')[3], bio: '', verified: true, avatar: null, presence: 'online', followers: 0, joined_at: '2026-01-01T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (p === '/api/following') return friends.map((name) => ({ name, mutual: name === 'apple0', verified: true, oauth_verified: false, avatar: null, bio: '', presence: 'offline', followed_at: '2026-01-01T00:00:00Z', has_page: false }));
  if (['/api/groups', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

const own = (i, more) => ({ board: 'tech', hue: 120, slug: `own${i}`, subject: `own thread ${i}`, archived: false, excerpt: 'a good text', at: NOW - i * 6e4, ...more });
const listed = (asked) => asked.map((place) => place.split('/')).map(([board, slug]) => ({ board, hue: 120, slug, subject: `subject of ${slug}`, archived: false, excerpt: 'a good text', at: null }));

async function open(browser, me, { width = 390, height = 760, scheme = 'dark', motion = 'reduce', found = () => everything, yours = (asked) => ({ posted: [], opened: listed(asked) }) } = {}) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...phone, viewport: { width, height }, serviceWorkers: 'block', reducedMotion: motion, colorScheme: scheme });
  await context.addInitScript((theme) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    if (theme !== 'dark') localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: theme }));
  }, scheme);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const asked = [];
  const server = { me, friends: ['apple0', 'apple1'], refuses: '', posts: [], meDown: false, yours, yoursAsked: [] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    let body;
    if (p === '/api/search/all') {
      const q = url.searchParams.get('q');
      const board = url.searchParams.get('board');
      asked.push(board === null ? q : `/${board}/ ${q}`);
      body = await found(q, asked.length, board);
      if (body === 'offline') return route.abort('internetdisconnected').catch(() => undefined);
    } else if (p === '/api/me/threads') {
      const places = url.searchParams.get('opened').split(',').filter(Boolean);
      server.yoursAsked.push(places);
      body = await server.yours(places, server.me);
      if (body === 'offline') return route.abort('internetdisconnected').catch(() => undefined);
    } else if (p === '/api/logout') body = { ok: !(server.me = null) };
    else if (p === '/api/login') body = { name: (server.me = route.request().postDataJSON().name) };
    else if (p === '/api/me' && server.meDown) return route.abort('internetdisconnected').catch(() => undefined);
    else if (/\/(follow|unfollow|join)$/.test(p)) {
      server.posts.push(p);
      if (server.refuses) return route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: server.refuses }) }).catch(() => undefined);
      const name = p.split('/')[3];
      if (p.endsWith('/unfollow')) server.friends = server.friends.filter((one) => one !== name);
      else if (p.endsWith('/follow')) server.friends = [...server.friends, name];
      return route.fulfill({ status: 204, body: '' }).catch(() => undefined);
    } else body = answer(p, server.me, server.friends);
    const status = p === '/api/me' && !server.me ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.asked = asked;
  page.server = server;
  return page;
}

const OPENER = '#home-search-open';
const FIELD = '#home-search';
const REFUSED = '#friends-note';
const visit = async (page, path = '/') => {
  await page.goto(BASE + path);
  await page.locator('#home-tab-1').waitFor();
  await page.locator('#user-drawer-open').waitFor();
  await page.evaluate(() => document.fonts.ready);
};
const seen = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const at = document.querySelector(selector)?.getBoundingClientRect();
      return at ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom, middle: (at.top + at.bottom) / 2 } : null;
    };
    const reach = (selector) => {
      const el = document.querySelector(selector);
      const at = el?.getBoundingClientRect();
      const [x, y] = at ? [(at.left + at.right) / 2, (at.top + at.bottom) / 2] : [];
      return !!at && [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => el.contains(document.elementFromPoint(x + dx, y + dy)));
    };
    const field = document.querySelector('#home-search');
    const list = document.querySelector('[data-search-found]');
    return {
      face: box('#user-drawer-open canvas') ?? box('#user-drawer-open'),
      you: box('#phone-you'),
      header: box('header'),
      pages: box('#home-pages'),
      opener: box('#home-search-open'),
      tabs: [...document.querySelectorAll('[data-word]')].map((word) => word.getBoundingClientRect().right),
      close: box('#home-search-close'),
      field: field && box('#home-search'),
      font: field && parseFloat(getComputedStyle(field).fontSize),
      reach: ['#home-search-open', '#home-search-close'].filter(reach).join(' '),
      words: field?.value.replace('\u200b', ''),
      chip: document.querySelector('#home-search-chip')?.textContent,
      names: [...document.querySelectorAll('[data-found=threads] [data-line]')].filter((line) => /^\/\w+\//.test(line.textContent)).length,
      cards: [...document.querySelectorAll('[data-card]')].map((card) => card.dataset.card).join(' '),
      boxes: [...document.querySelectorAll('[data-card]')].map((card) => Math.round(card.getBoundingClientRect().height)).join(' '),
      on: document.activeElement?.id,
      top: list?.scrollTop,
      kinds: [...document.querySelectorAll('[data-found]')].map((part) => part.dataset.found).join(' '),
      heads: [...document.querySelectorAll('[data-found] h2')].map((head) => head.textContent).join(' '),
      marks: document.querySelectorAll('#search-results mark').length,
      rows: [...document.querySelectorAll('#search-results li a')].map((row) => row.getAttribute('href')),
      low: Math.min(...[...document.querySelectorAll('#search-results li :is(a, button):not([data-card])')].map((row) => row.getBoundingClientRect().height)),
      nested: document.querySelectorAll('#search-results a button, #search-results button a').length,
      order: [...document.querySelectorAll('#search-results :is([data-card], [data-found]:not([data-found=threads]))')].map((part) => part.dataset.card ?? part.dataset.found).join(' '),
      states: [...document.querySelectorAll('[data-friend]')].map((act) => act.dataset.friend).join(' '),
      text: list?.textContent,
      wide: Math.max(document.documentElement.scrollWidth - innerWidth, list ? list.scrollWidth - list.clientWidth : 0),
      path: location.pathname + location.hash,
      yours: [...document.querySelectorAll('[data-search-yours] li a')].map((row) => row.getAttribute('href').split('/').at(-1)).join(' '),
      yoursTop: document.querySelector('[data-search-yours]')?.scrollTop,
      moving: document.getAnimations().filter((one) => [...(one.effect?.target?.attributes ?? [])].some(({ name }) => name.startsWith('data-search'))).length
    };
  });
const until = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 8000; Date.now() < end; await wait(60)) {
    now = await seen(page);
    if (good(now)) return now;
  }
  throw new Error(`${what}: ${JSON.stringify(now)}`);
};
const start = async (page, words) => {
  await page.locator(OPENER).tap();
  await until(page, (now) => now.on === 'home-search', 'the field has no focus');
  if (words) await page.keyboard.insertText(words);
};
const ALL = 'threads people groups boards';
const results = (now) => now.words === 'apple' && now.kinds === ALL;
const plain = (now) => !now.field && now.on === 'home-search-open' && now.path === '/';
const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const YOU = '#user-drawer-open';
const you = async (page) => {
  await page.locator(YOU).tap();
  await page.locator('#user-drawer').waitFor();
};
const logOut = async (page) => {
  await you(page);
  await page.locator('#logout').tap();
  await page.locator('#account-login').waitFor();
};
const logIn = async (page, name) => {
  if (!(await page.locator('#account-login').isVisible())) await you(page);
  await page.locator('#account-login').tap();
  await page.locator('#auth-name').fill(name);
  await page.locator('#auth-password').fill('correct horse battery 9!');
  await page.locator('#auth-submit').tap();
  await page.locator('#auth-dialog').waitFor({ state: 'detached' });
};
const elsewhere = async (page, name, change) => {
  const other = await page.context().newPage();
  await other.route('**/other-tab', (route) => route.fulfill({ contentType: 'text/html', body: '<title>other</title>' }));
  await other.goto(`${BASE}/other-tab`);
  page.server.me = name;
  await other.evaluate((what) => {
    const [came, left] = (localStorage.getItem('login-mark') ?? '0 0').split(' ');
    const now = `${Date.now()}.other`;
    localStorage.setItem('login-mark', what === 'in' ? `${now} ${left}` : `${came} ${now}`);
  }, change);
  await other.close();
};
const closeSheets = async (page) => {
  await wait(300);
  if ((await page.locator(YOU).getAttribute('aria-expanded')) === 'true') await page.evaluate(() => history.back());
  await page.waitForFunction(() => !history.state?.mobileSheet);
};
const emptied = async (page, what) => {
  const now = await until(page, (at) => !at.field, what);
  expect(now.text === undefined, `${what}: results are left: ${now.text}`);
};
const fresh = async (page, before, what) => {
  await closeSheets(page);
  await emptied(page, what);
  expect((await page.evaluate(() => location.pathname)) === '/', `${what}: back left the page`);
  await page.locator(OPENER).tap();
  const now = await until(page, (at) => at.on === 'home-search', `${what}: the field`);
  expect(now.words === '' && now.text === undefined, `${what}: "${now.words}" is in the field, ${now.text}`);
  await page.keyboard.insertText('apple');
  const next = await until(page, (at) => at.words === 'apple' && !!at.text, `${what}: the next results`);
  expect(next.top === 0, `${what}: the list starts at ${next.top}`);
  expect(page.asked.length > before, `${what}: an old answer was shown again`);
};

const readThread = async (page, slug) => {
  await page.goto(`${BASE}/board/tech/${slug}`);
  await page.locator('#p1').waitFor();
  await page.waitForFunction((want) => Object.keys(localStorage).some((key) => key.startsWith('threads:mine:') && localStorage.getItem(key).includes(`"slug":"${want}"`)), slug);
};
const yours = (page, want, what) => until(page, (now) => now.yours === want, what);
const closed = async (page) => {
  await page.locator('#home-search-close').tap();
  await until(page, (now) => !now.field, 'closed');
  await page.waitForFunction(() => !history.state?.mobileSheet);
  await wait(100);
};
const frames = (page, press, ms) =>
  page.evaluate(
    async ([selector, long]) => {
      const button = document.querySelector('#home-search-open');
      const at = (el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return [left, top, right, bottom].join();
      };
      const rest = at(document.querySelector('#phone-you'));
      const out = [];
      const note = () => {
        const ring = document.querySelector('[data-search-ring]');
        const cut = ring && getComputedStyle(ring).clipPath.match(/inset\(([^)]*?) round/)?.[1].split(' ').map(parseFloat);
        const box = ring?.getBoundingClientRect();
        const field = document.querySelector('#home-search');
        out.push({ left: box ? box.left + (cut[3] ?? cut[1] ?? cut[0]) : null, right: box ? box.right - (cut[1] ?? cut[0]) : null, fieldAt: field && at(field), you: at(document.querySelector('#phone-you')) === rest, on: document.activeElement?.id, shown: getComputedStyle(button).visibility });
      };
      const starts = new MutationObserver(() => {
        const moves = document.querySelector('[data-search-ring]') ? document.getAnimations().filter((move) => move.effect.target.closest('[data-search-ring], [data-search-field], [data-search-fill]')) : [];
        if (moves.length === 0) return;
        starts.disconnect();
        for (const part of [0, 0.1, 0.25, 0.5]) {
          for (const move of moves) move.currentTime = move.effect.getComputedTiming().duration * part;
          note();
        }
      });
      starts.observe(document.body, { childList: true, subtree: true });
      document.querySelector(selector).click();
      for (const start = performance.now(); performance.now() - start < long; ) {
        await new Promise(requestAnimationFrame);
        note();
      }
      starts.disconnect();
      return out;
    },
    [press, ms]
  );

const WAYS = {
  'the arrow': (page) => page.locator('#home-search-close').tap(),
  escape: async (page) => {
    await page.locator(FIELD).focus();
    await page.keyboard.press('Escape');
    if ((await seen(page)).field) await page.keyboard.press('Escape');
  },
  'phone back': (page) => page.evaluate(() => history.back())
};

const TESTS = {
  ...Object.fromEntries(
    [320, 390, 430].flatMap((width) =>
      [['ann', 'dark'], [null, 'light']].map(([me, scheme]) => [
        `${width} wide, ${scheme}, signed ${me ? 'in' : 'out'}: the button, the field in the same row, the results`,
        async (open) => {
          const page = await open(me, { width, scheme, found: (q) => (q === 'apple' ? everything : none) });
          await visit(page);
          const before = await seen(page);
          await shot(page, `${width}-${scheme}-header`);
          expect(before.reach === OPENER, `44px to press: ${before.reach}`);
          expect(before.opener.right <= before.you.left && Math.abs(before.opener.middle - before.face.middle) < 0.3, `the button is at ${JSON.stringify(before.opener)}`);
          expect(before.wide <= 0, 'the page is too wide');
          expect(Math.max(...before.tabs) <= before.opener.left, `a word runs under the button: ${before.tabs} ${before.opener.left}`);
          await start(page);
          const now = await seen(page);
          expect(JSON.stringify([now.you, now.face, now.header, now.pages]) === JSON.stringify([before.you, before.face, before.header, before.pages]), 'the page moved');
          expect(now.close.left === 0 && now.reach === '#home-search-close', `the arrow: ${JSON.stringify(now.close)} ${now.reach}`);
          expect(now.field.left === 44 && now.field.right === now.you.left - 4 && Math.abs(now.field.middle - now.face.middle) < 0.3, `the field is at ${JSON.stringify(now.field)}`);
          expect(now.font >= 16 && now.text === undefined, `${now.font}px, ${now.text}`);
          await page.keyboard.type('apple');
          const full = await until(page, results, 'the results');
          await shot(page, `${width}-${scheme}-results`);
          expect(full.low >= 44 && full.nested === 0 && full.wide <= 0 && full.marks >= 15 && full.heads === '' && full.order === 'wide people half half groups mini mini boards', `${full.heads}, ${full.order}, the lowest is ${full.low}, ${full.nested} nested, ${full.wide} too wide, ${full.marks} marks`);
          expect(full.text.includes('archive') && full.text.includes('before the apple') && !full.text.includes('says'), 'the archive mark or the plain line');
          await page.locator(FIELD).fill('zzz');
          await until(page, (at) => at.text === 'nothing found', 'nothing found');
          await shot(page, `${width}-${scheme}-nothing`);
        }
      ])
    )
  ),
  ...Object.fromEntries(
    Object.entries(WAYS).map(([name, close]) => [
      `${name} closes the search and leaves the page as it was`,
      async (open) => {
        const page = await open('ann');
        await visit(page);
        const steps = await page.evaluate(() => history.length);
        for (const words of ['apple', '']) {
          await start(page, words);
          if (words) await until(page, results, 'the results');
          await close(page);
          await until(page, plain, `closed after "${words}"`);
          await page.waitForFunction(() => !history.state?.mobileSheet);
          await wait(100);
        }
        expect((await page.evaluate(() => history.length)) === steps + 1, 'steps are left in the history');
        await start(page);
        expect((await seen(page)).words === '', 'the words came back');
      }
    ])
  ),
  'a thread opens, and back shows the same words at the same place': async (open) => {
    const page = await open('ann', { height: 560 });
    await visit(page);
    await start(page, 'apple');
    await until(page, results, 'the results');
    for (let time = 0; time < 2; time += 1) {
      await page.evaluate(() => (document.querySelector('[data-search-found]').scrollTop = 240));
      await wait(200);
      await page.locator('#search-results a[href="/board/tech/one"]').evaluate((link) => link.click());
      await page.locator('#p1').waitFor();
      await wait(300);
      if (time) {
        await page.locator('#phone-back').tap();
        await page.waitForFunction(() => location.pathname === '/board/tech');
        await page.locator('#board-search-open').waitFor();
        await page.locator('#phone-back').tap();
      } else await page.evaluate(() => history.back());
      await until(page, (now) => results(now) && now.top === 240 && now.on !== 'home-search', 'the results again');
      await wait(400);
      await until(page, (now) => results(now) && now.top === 240, 'the results a moment later');
    }
    await page.evaluate(() => history.back());
    await until(page, plain, 'one back closes the search');
  },
  'the search starts empty for each account': async (open) => {
    const page = await open('ann', { height: 560 });
    await visit(page);
    const steps = await page.evaluate(() => history.length);
    await start(page, 'apple');
    await until(page, results, 'the results');
    await page.evaluate(() => (document.querySelector('[data-search-found]').scrollTop = 240));
    await wait(200);
    await logOut(page);
    await emptied(page, 'after the log out');
    await logIn(page, 'bob');
    await fresh(page, page.asked.length, 'the next account');
    await page.evaluate(() => history.back());
    await until(page, plain, 'one back closes the search');
    expect((await page.evaluate(() => history.length)) === steps + 1, 'steps are left in the history');
  },
  'the search starts empty for each account, also after back from a thread': async (open) => {
    const page = await open('ann', { height: 560 });
    await visit(page);
    await start(page, 'apple');
    await until(page, results, 'the results');
    await page.evaluate(() => (document.querySelector('[data-search-found]').scrollTop = 240));
    await wait(200);
    await page.locator('#search-results a[href="/board/tech/one"]').evaluate((link) => link.click());
    await page.locator('#p1').waitFor();
    await logOut(page);
    await closeSheets(page);
    await page.locator('#p1').waitFor();
    await page.evaluate(() => history.back());
    await page.locator('#home-tab-1').waitFor();
    await wait(300);
    await emptied(page, 'home after the log out');
    await logIn(page, 'bob');
    await fresh(page, page.asked.length, 'the next account');
  },
  'the search starts empty for each account, also when it changes in another tab': async (open) => {
    for (const [name, change] of [['bob', 'in'], [null, 'out']]) {
      const page = await open('ann');
      await visit(page);
      await start(page, 'apple');
      await until(page, results, 'the results');
      const before = page.asked.length;
      await elsewhere(page, name, change);
      await emptied(page, `${change} elsewhere`);
      await fresh(page, before, `${change} elsewhere`);
    }
  },
  'each account gets its own answer': async (open) => {
    const only = (slug) => ({ ...none, boards: kind([{ slug, title: slug, hue: 10 }]) });
    const page = await open('ann', { found: async (_, time) => (time === 1 ? (await wait(3500), only('late')) : only('own')) });
    await visit(page);
    await start(page, 'apple');
    await until(page, () => page.asked.length === 1, 'the question');
    await logOut(page);
    await logIn(page, 'bob');
    await fresh(page, 1, 'the next account');
    for (const end = Date.now() + 4000; Date.now() < end; await wait(100)) expect(!(await seen(page)).text?.includes('/late/'), 'the late answer is shown');
    expect((await seen(page)).text.includes('/own/'), 'the own answer is gone');
  },
  'the words stay while the account does, and when a visitor logs in': async (open) => {
    const down = await open('ann');
    await visit(down);
    await start(down, 'apple');
    await until(down, results, 'the results');
    down.server.meDown = true;
    await elsewhere(down, 'ann', 'in');
    await wait(1500);
    expect(results(await seen(down)), 'the words went away without an answer');
    down.server.meDown = false;
    await wait(4000);
    expect(results(await seen(down)), 'the words went away for the same account');
    down.server.me = 'bob';
    down.server.meDown = true;
    await elsewhere(down, 'bob', 'in');
    await wait(500);
    down.server.meDown = false;
    await emptied(down, 'another account after a failed ask');
    const guest = await open(null);
    await visit(guest);
    await start(guest, 'apple');
    await until(guest, results, 'the results');
    await logIn(guest, 'ann');
    await wait(500);
    expect((await seen(guest)).words === 'apple', 'the words of a visitor went away with the log in');
  },
  'the threads you opened are there before you type, newest first and each once, then those you posted in': async (open) => {
    const posted = [own(1, { at: Date.now() + 6e4 }), own(2, { slug: 't2', at: 5 }), own(3, { at: 9, archived: true })];
    const page = await open('ann', { yours: (asked) => ({ posted, opened: listed(asked) }) });
    for (const slug of ['t1', 't2', 't4']) await readThread(page, slug);
    await visit(page);
    expect(page.server.yoursAsked.length === 0, 'asked before the search is open');
    await start(page);
    const now = await yours(page, 't4 t2 t1 own1 own3', 'the list');
    expect(page.server.yoursAsked[0].join() === 'tech/t4,tech/t2,tech/t1', `asked ${page.server.yoursAsked}`);
    expect(now.kinds === 'yours' && now.heads === '' && now.cards === 'wide half half mini mini' && now.wide <= 0, `the list is ${now.kinds} ${now.heads} ${now.cards}`);
    await shot(page, 'yours');
    const looks = (selector) =>
      page.locator(selector).first().evaluate((row) => [row, ...row.children].map((el) => [el.tagName, el.className, getComputedStyle(el).font, row === el ? row.getBoundingClientRect().height : 0].join()).join('|'));
    const mine = await looks('[data-search-yours] li a');
    await page.keyboard.insertText('a');
    await yours(page, 't4 t2 t1 own1 own3', 'one letter finds nothing yet');
    await page.keyboard.insertText('pple');
    await until(page, results, 'the results');
    expect((await looks('[data-found=threads] li a')) === mine, 'a row looks different from a row of the results');
    await page.locator(`${FIELD}-clear`).tap();
    await yours(page, 't4 t2 t1 own1 own3', 'the list after the x');
  },
  'back from one of your threads: the search is open with the list where it was': async (open) => {
    const page = await open('ann', { height: 460, yours: (asked) => ({ posted: many(20, (i) => own(i)).map((one) => ({ ...one, slug: `t${one.slug.slice(3)}` })), opened: listed(asked) }) });
    await visit(page);
    await start(page);
    const { yours: before } = await until(page, (now) => now.yours.split(' ').length === 10, 'ten of twenty threads');
    await page.evaluate(() => (document.querySelector('[data-search-yours]').scrollTop = 176));
    await wait(200);
    await page.locator('[data-search-yours] a[href$="/t2"]').tap();
    await page.locator('#p1').waitFor();
    await wait(300);
    await page.evaluate(() => history.back());
    const now = await until(page, (at) => at.yours === before && at.yoursTop === 176, 'the list again');
    expect(now.on !== 'home-search', 'the keyboard comes up by itself');
    await wait(400);
    await until(page, (at) => at.yours === before && at.yoursTop === 176, 'the list a moment later');
    await page.evaluate(() => history.back());
    await until(page, plain, 'one back closes the search');
    await start(page);
    await until(page, (at) => at.yours.startsWith('t2 t0 '), 'the opened thread is first the next time');
  },
  'a late answer never moves the rows on screen, and waits for a finger': async (open) => {
    let letGo;
    const held = new Promise((done) => (letGo = done));
    const page = await open('ann', { yours: async (asked) => (await held, { posted: [own(1, { at: Date.now() + 6e4 }), own(2, { at: 5 })], opened: listed(asked).filter(({ slug }) => slug !== 't2') }) });
    for (const slug of ['t1', 't2', 't4']) await readThread(page, slug);
    await visit(page);
    await start(page);
    await yours(page, 't4 t2 t1', 'the kept rows');
    await wait(400);
    const finger = (kind) => page.locator('[data-search-yours] li a').nth(2).evaluate((row, type) => {
      const touch = { identifier: 1, target: row, clientX: 50, clientY: 200 };
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: type === 'touchstart' ? [touch] : [] });
      row.dispatchEvent(event);
    }, kind);
    await finger('touchstart');
    letGo();
    await wait(600);
    expect((await seen(page)).yours === 't4 t2 t1', 'the list changed under the finger');
    await finger('touchend');
    await yours(page, 't4 t1 own1 own2', 'the answer joins below, without the thread that is gone');
    await closed(page);
    await start(page);
    await yours(page, 't4 t1 own1 own2', 'the same order the next time');
  },
  'your threads work signed out, and without an answer': async (open) => {
    const page = await open(null, { yours: () => 'offline' });
    await visit(page);
    await start(page);
    await wait(500);
    const empty = await seen(page);
    expect(empty.yours === '' && empty.kinds === '' && page.server.yoursAsked.length === 0, `nothing known: ${JSON.stringify(empty)}`);
    expect((await page.locator('[data-search-yours]').textContent()) === '', 'words on the empty page');
    await readThread(page, 't1');
    await visit(page);
    await start(page);
    await yours(page, 't1', 'the kept row');
  },
  'nobody sees the threads of another account': async (open) => {
    const page = await open('ann', { yours: (asked, me) => ({ posted: me === 'ann' ? [own(1)] : [], opened: listed(asked) }) });
    await readThread(page, 't1');
    await visit(page);
    await start(page);
    await yours(page, 't1 own1', 'the list of the first account');
    await page.locator('[data-search-yours] a[href$="/t1"]').tap();
    await page.locator('#p1').waitFor();
    await logOut(page);
    await closeSheets(page);
    await wait(300);
    expect((await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('threads:mine:') && localStorage.getItem(key).includes('slug')).join())) === '', 'threads are left on the device');
    await visit(page);
    await start(page);
    await wait(500);
    expect((await seen(page)).yours === '', 'signed out sees the list');
    await closed(page);
    await readThread(page, 't4');
    await visit(page);
    await logIn(page, 'bob');
    await closeSheets(page);
    await start(page);
    await yours(page, 't4', 'the next account has only what the visitor opened');
  },
  'hidden words and threads that are gone stay out of your threads': async (open) => {
    const posted = [own(1, { subject: 'a rotten title' }), own(2, { excerpt: 'a **rotten** text' }), own(3)];
    const page = await open('ann', { yours: (asked) => ({ posted, opened: listed(asked).filter(({ slug }) => slug !== 't2') }) });
    for (const slug of ['t1', 't2']) await readThread(page, slug);
    await visit(page);
    await start(page);
    await yours(page, 't1 own3', 'the list');
  },
  'the button grows into the bar and back, with the focus in the same tap': async (open) => {
    const page = await open('ann', { motion: 'no-preference' });
    await readThread(page, 't1');
    await visit(page);
    const { opener } = await seen(page);
    let most = 0;
    for (let time = 0; time < 6 && most < 3; time += 1) {
      const opening = await frames(page, OPENER, 500);
      const grows = opening.filter(({ left }) => left !== null);
      expect(opening.every(({ on, you }) => on === 'home-search' && you), 'the focus or the picture');
      expect(new Set(opening.map(({ fieldAt }) => fieldAt)).size === 1, 'the field moves');
      expect(grows.every(({ left, right }, i) => left <= opener.left + 1 && Math.abs(right - opener.right) < 1.5 && (!i || left <= grows[i - 1].left)), `it grows ${JSON.stringify(grows)}`);
      const rest = await until(page, (now) => now.moving === 0 && now.close, 'open and still');
      expect(rest.field.left === 44 && rest.yours === 't1', `at rest ${JSON.stringify(rest)}`);
      const shrinks = (await frames(page, '#home-search-close', 400)).filter(({ left }) => left !== null);
      expect(shrinks.every(({ left }, i) => !i || left >= shrinks[i - 1].left), `it shrinks ${JSON.stringify(shrinks)}`);
      await until(page, (now) => plain(now) && now.moving === 0, 'closed and still');
      await page.waitForFunction(() => !history.state?.mobileSheet);
      most = Math.max(most, Math.min(grows.length, shrinks.length + 1));
    }
    expect(most >= 3, 'no frame between the button and the bar');
  },
  'open, close and open again quickly ends open or closed, never between': async (open) => {
    const page = await open('ann', { motion: 'no-preference' });
    await visit(page);
    const before = await seen(page);
    for (const presses of [2, 3, 4, 5]) {
      await page.evaluate(async (times) => {
        for (let i = 0; i < times; i += 1) {
          document.querySelector(i % 2 ? '#home-search-close' : '#home-search-open').click();
          await new Promise((done) => setTimeout(done, 60));
        }
      }, presses);
      await wait(400);
      const now = await until(page, (at) => at.moving === 0, 'still');
      const left = await page.evaluate(() => document.querySelectorAll('[data-search-ring], [data-search-fill], [data-search-icon-field], [data-search-icon-button]').length);
      expect(left === 0 && !!now.field === (presses % 2 === 1), `${presses} presses: ${JSON.stringify(now)}`);
      if (now.field) {
        expect(now.on === 'home-search' && now.field.left === 44, 'open without the focus');
        await closed(page);
      }
      expect(JSON.stringify((await seen(page)).opener) === JSON.stringify(before.opener), 'the button is not back');
    }
  },
  'a board named between slashes becomes the chip, and only its threads are found': async (open) => {
    const mine = { ...none, threads: kind([thread(0), thread(2)]) };
    const page = await open('ann', { found: (_, time, board) => (board === 'tech' ? mine : everything) });
    await visit(page);
    await start(page);
    expect((await seen(page)).chip === undefined, 'the search of the whole site starts with a chip');
    await page.keyboard.type('/nope/ ');
    await wait(300);
    const no = await seen(page);
    expect(no.chip === undefined && no.words === '/nope/ ', `a chip of a board that is not there: ${JSON.stringify([no.chip, no.words])}`);
    await page.locator(FIELD).fill('');
    await page.keyboard.type('/tech/');
    await wait(100);
    expect((await seen(page)).chip === undefined, 'the chip came before the space');
    await page.keyboard.type(' apple');
    const now = await until(page, (at) => at.chip === '/tech/' && at.words === 'apple' && at.kinds === 'threads' && at.rows.length === 2, 'the threads of the board');
    expect(now.names === 0 && now.on === 'home-search' && page.asked.at(-1) === '/tech/ apple', `${now.names} rows with the name, asked ${page.asked}`);
    await page.locator('#search-results a[href="/board/tech/one"]').tap();
    await page.locator('#p1').waitFor();
    await page.evaluate(() => history.back());
    await until(page, (at) => at.chip === '/tech/' && at.words === 'apple' && at.kinds === 'threads' && at.rows.length === 2, 'the chip and the words again');
    await page.locator('#home-search-chip-drop').tap();
    await until(page, results, 'the results of the whole site');
    await closed(page);
    await start(page);
    expect((await seen(page)).chip === undefined, 'the chip came back on the home page');
  },
  'the pictures come late, or never, and no card moves': async (open) => {
    let letGo;
    const held = new Promise((done) => (letGo = done));
    const page = await open('ann', { found: () => everything });
    await page.route('**/api/chat-images/**', async (route) => {
      await held;
      return route.request().url().includes('/2') ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'image/png', body: PICTURE });
    });
    await visit(page);
    await start(page, 'apple');
    const before = await until(page, results, 'the results');
    const drawn = () => page.evaluate(() => [...document.querySelectorAll('[data-card] img')].filter((img) => img.naturalWidth > 0).length);
    expect((await drawn()) === 0, 'a picture is there too early');
    letGo();
    await page.evaluate(() => (document.querySelector('[data-search-found]').scrollTop = 300));
    for (const end = Date.now() + 8000; (await drawn()) < 2 && Date.now() < end; ) await wait(60);
    await page.locator('[data-card][href$="/t2"] [data-quote]').waitFor();
    const after = await seen(page);
    expect((await drawn()) === 2 && after.boxes === before.boxes, `${before.boxes} became ${after.boxes}`);
    expect((await page.locator('[data-card] [data-play-mark]').count()) === 1, 'the play mark');
  },
  'one, two and three threads fill the width': async (open) => {
    for (const [count, cards] of [[1, 'lone'], [2, 'wide wide'], [3, 'wide half half'], [4, 'wide half half wide'], [6, 'wide half half mini mini wide']]) {
      const page = await open('ann', { found: () => ({ ...none, threads: kind(many(count, thread)) }) });
      await visit(page);
      await start(page, 'apple');
      const now = await until(page, (at) => at.rows.length === count, `${count} threads`);
      expect(now.cards === cards, `${count} threads are ${now.cards}`);
      await page.context().close();
    }
  },
  'people, groups and boards stand after threads 1, 3 and 5, or after the last one': async (open) => {
    const rest = { people: everything.people, groups: everything.groups, boards: everything.boards };
    for (const [count, order] of [[1, 'lone people groups boards'], [2, 'wide people wide groups boards'], [4, 'wide people half half groups wide boards'], [6, 'wide people half half groups mini mini boards wide']]) {
      const page = await open('ann', { found: () => ({ ...none, ...rest, threads: kind(many(count, thread)) }) });
      await visit(page);
      await start(page, 'apple');
      const now = await until(page, (at) => at.order.includes('boards'), `${count} threads`);
      expect(now.order === order, `${count} threads: ${now.order}`);
      await page.context().close();
    }
  },
  'the strips are cut at the edge, swipe inside themselves and leave the left edge to the page': async (open) => {
    const page = await open('ann');
    await visit(page);
    await start(page, 'apple');
    await until(page, results, 'the results');
    const strips = await page.evaluate(() =>
      [...document.querySelectorAll('[data-strip]')].slice(0, 2).map((strip) => {
        strip.scrollLeft = 60;
        const { top, height } = strip.getBoundingClientRect();
        strip.closest('section').scrollIntoView({ block: 'center' });
        const middle = strip.getBoundingClientRect().top + height / 2;
        return {
          cut: [...strip.children].some((item) => item.getBoundingClientRect().left < innerWidth && item.getBoundingClientRect().right > innerWidth),
          moved: strip.scrollLeft,
          over: getComputedStyle(strip).overscrollBehaviorX,
          edge: [2, 15].map((x) => document.elementFromPoint(x, middle)?.hasAttribute('data-strip-edge')).join(),
          inside: strip.contains(document.elementFromPoint(40, middle)),
          top
        };
      })
    );
    for (const { cut, moved, over, edge, inside } of strips) expect(cut && moved === 60 && over === 'contain' && edge === 'true,true' && inside, JSON.stringify(strips));
    expect((await page.locator('[data-found=people]').textContent()).endsWith('+3') && !(await page.locator('[data-found=groups]').textContent()).includes('+'), 'how many more');
  },
  'a friend is added, taken back and accepted in place, and nothing moves': async (open) => {
    const page = await open('ann');
    await visit(page);
    await start(page, 'apple');
    await until(page, (now) => results(now) && now.states === 'friends sent asked none none', 'the four states');
    const boxes = () =>
      page.evaluate(() => [...document.querySelectorAll('[data-found=people] li')].slice(0, 4).map((one) => [one, one.querySelector('a'), one.querySelector('[data-friend]'), one.querySelector('[data-friend] > span')].map((el) => { const { left, top, width, height } = el.getBoundingClientRect(); return [left, top, width, height].join(); }).join('|')).join(' '));
    const before = await boxes();
    const tap = (at) => page.locator('[data-found=people] li').nth(at).locator('button').evaluate((button) => button.click());
    await tap(3);
    await until(page, (now) => now.states === 'friends sent asked sent none', 'the request is sent');
    await tap(1);
    await until(page, (now) => now.states === 'friends none asked sent none', 'the request is taken back');
    await tap(2);
    await until(page, (now) => now.states === 'friends none friends sent none', 'accepted');
    expect((await boxes()) === before, 'a box moved');
    expect(page.server.posts.join(' ') === '/api/users/apple3/follow /api/users/apple1/unfollow /api/users/apple2/follow', `sent ${page.server.posts}`);
    expect(!/follow/i.test((await seen(page)).text), 'the word follow is shown');
    page.server.refuses = 'too many changes. wait an hour';
    const last = page.locator('[data-found=people] li').nth(4).locator('button');
    const ways = {
      'a tap': () => last.tap(),
      'a press that leaves the cursor in the field': async () => {
        await page.locator(FIELD).focus();
        await last.evaluate((button) => button.click());
      }
    };
    for (const [how, press] of Object.entries(ways)) {
      const { length } = page.server.posts;
      await press();
      await page.locator(REFUSED).waitFor();
      await wait(300);
      const told = await page.evaluate((refused) => {
        const inFront = (el) => {
          const { left, top, right, bottom } = el.getBoundingClientRect();
          const corners = [[left + 1, top + 1], [right - 1, top + 1], [left + 1, bottom - 1], [right - 1, bottom - 1], [(left + right) / 2, (top + bottom) / 2]];
          return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight && corners.every(([x, y]) => document.elementFromPoint(x, y)?.closest(refused));
        };
        const open = [...document.querySelectorAll('dialog[open]')];
        return { ids: open.map((one) => `#${one.id}`).join(), words: open[0].querySelector('p').textContent, whole: inFront(open[0].querySelector('p')) && inFront(open[0].querySelector(`${refused}-ok`)) };
      }, REFUSED);
      expect(told.ids === REFUSED && told.words === page.server.refuses && told.whole, `${how}: the refusal is not shown once and whole: ${JSON.stringify(told)}`);
      await page.locator(`${REFUSED}-ok`).tap();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      await wait(600);
      expect((await page.locator('dialog[open]').count()) === 0, `${how}: the refusal came again`);
      expect(page.server.posts.slice(length).join(' ') === '/api/users/apple4/follow', `${how} sent ${page.server.posts.slice(length)}`);
      expect((await seen(page)).states === 'friends none friends sent none', `${how}: a refused press changed the state`);
    }
  },
  'two quick taps on add friend add once, and a later tap takes it back': async (open) => {
    const page = await open('ann');
    await visit(page);
    await start(page, 'apple');
    await until(page, (now) => results(now) && now.states === 'friends sent asked none none', 'the four states');
    const button = page.locator('[data-found=people] li').nth(3).locator('button');
    await button.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await button.boundingBox();
    const tap = () => page.touchscreen.tap(x + width / 2, y + height / 2);
    await tap();
    await wait(150);
    await tap();
    await wait(700);
    expect(page.server.posts.join(' ') === '/api/users/apple3/follow', `two taps sent ${page.server.posts}`);
    expect((await seen(page)).states === 'friends sent asked sent none' && (await button.textContent()) === 'request sent', 'the button does not say sent');
    await tap();
    await until(page, (now) => now.states === 'friends sent asked none none', 'a later tap takes it back');
    await wait(600);
    await button.focus();
    await page.keyboard.press('Enter');
    await until(page, (now) => now.states === 'friends sent asked sent none', 'the enter key adds');
    await wait(600);
    await button.evaluate((el) => el.click());
    await until(page, (now) => now.states === 'friends sent asked none none', 'a press without a pointer takes it back');
    expect(page.server.posts.length === 4, `sent ${page.server.posts}`);
  },
  'a visitor who adds a friend or joins gets the log in': async (open) => {
    for (const [kinds, button] of [[{ people: kind(everything.people.items.slice(3, 4)) }, '[data-friend=none]'], [{ groups: kind(everything.groups.items.slice(0, 1)) }, '[data-join=join]']]) {
      const page = await open(null, { found: () => ({ ...none, ...kinds }) });
      await visit(page);
      await start(page, 'apple');
      await page.locator(button).tap();
      await page.locator('#auth-dialog').waitFor();
      expect(page.server.posts.length === 0, `sent ${page.server.posts}`);
      await page.context().close();
    }
  },
  'without threads one person or group is a wide box, more are rows, and joining keeps the box': async (open) => {
    const wide = (page, kinds) => page.evaluate((name) => [...document.querySelectorAll(`[data-found=${name}] li`)].map((row) => row.getBoundingClientRect().width), kinds);
    const lone = await open('ann', { found: () => ({ ...none, groups: kind(everything.groups.items.slice(0, 1)) }) });
    await visit(lone);
    await start(lone, 'apple');
    await until(lone, (now) => now.order === 'groups', 'the group');
    expect((await wide(lone, 'groups')).join() === '366', 'the group is not as wide as the page');
    const box = () => lone.locator('[data-found=groups] li').evaluate((row) => [row, row.querySelector('a'), row.querySelector('[data-join]')].map((el) => JSON.stringify(el.getBoundingClientRect())).join());
    const before = await box();
    lone.server.refuses = 'you are banned from here';
    await lone.locator('[data-join=join]').tap();
    await lone.locator('dialog:modal').waitFor();
    expect((await lone.locator('dialog:modal').count()) === 1 && (await lone.locator('dialog:modal').textContent()).includes('banned'), 'the refusal is not shown once');
    await lone.locator('dialog:modal button', { hasText: 'ok' }).tap();
    await lone.locator('dialog:modal').waitFor({ state: 'detached' });
    lone.server.refuses = '';
    await lone.locator('[data-join=join]').tap();
    await lone.locator('[data-join=in]').waitFor();
    expect((await box()) === before, 'the box changed');
    expect((await lone.locator('[data-found=groups] [data-in]').count()) === 1, 'no mark of a member');
    const rows = await open('ann', { found: () => ({ ...none, people: everything.people, groups: everything.groups }) });
    await visit(rows);
    await start(rows, 'apple');
    const now = await until(rows, (at) => at.order === 'people groups', 'the rows');
    expect((await wide(rows, 'people')).slice(0, 5).every((width) => width === 366) && now.wide <= 0 && now.low >= 44 && (await rows.locator('[data-strip]').count()) === 0, JSON.stringify(now));
  },
  'every row leads to its page': async (open) => {
    const page = await open(null);
    await visit(page);
    await start(page, 'apple');
    const { rows } = await until(page, results, 'the results');
    for (const to of ['/board/apples', '/board/tech/one', '/groups/orchard0-0042', '/profile/apple0']) expect(rows.includes(to), `no row to ${to}: ${rows}`);
  },
  'a late answer never replaces a newer one, and the last results stay until then': async (open) => {
    const only = (slug) => ({ ...none, boards: kind([{ slug, title: slug, hue: 10 }]) });
    const page = await open('ann', { found: async (q) => (q === 'slow' ? (await wait(1500), only('slow')) : (q === 'slower' && (await wait(500)), only(q))) });
    await visit(page);
    await start(page, 'first');
    await until(page, (now) => now.text?.includes('/first/'), 'the first');
    await page.locator(FIELD).fill('slow');
    await wait(400);
    expect((await seen(page)).text.includes('/first/'), 'the last results went away');
    await page.locator(FIELD).fill('slower');
    await until(page, (now) => now.text?.includes('/slower/'), 'the newer');
    await wait(1500);
    expect((await seen(page)).text.includes('/slower/'), 'the late answer came over the newer one');
    expect(page.asked.filter((q) => q.startsWith('first')).length === 1, `asked ${page.asked}`);
  },
  'no connection says so, and try again asks again': async (open) => {
    let on = false;
    const page = await open('ann', { found: () => (on ? everything : 'offline') });
    await visit(page);
    await start(page, 'apple');
    await until(page, (now) => now.text === 'could not reach the servertry again', 'the failure');
    await shot(page, 'offline');
    on = true;
    await page.locator('#search-failed button').tap();
    await until(page, results, 'the results');
  },
  'a hidden word keeps its threads out': async (open) => {
    const rotten = { ...thread(0), subject: 'rotten apple' };
    const page = await open('ann', { found: () => ({ ...none, threads: kind([rotten, thread(1)]), replies: kind([{ ...thread(0), id: 30, line: 'an apple' }]) }) });
    await visit(page);
    await start(page, 'apple');
    await until(page, (now) => now.kinds === 'threads' && now.rows.length === 1, 'the hidden word');
  },
  'a hidden word in the first text keeps a thread out, found by its title or its text': async (open) => {
    const texts = { t1: 'a **rotten** core', t2: null, t3: 'rotten words, long before the line', t4: 'a good core' };
    const threads = [1, 2, 3, 4].map((i) => ({ ...thread(i), excerpt: texts[`t${i}`] }));
    const page = await open('ann', { found: () => ({ ...none, threads: kind(threads) }) });
    await visit(page);
    await start(page, 'apple');
    const { rows } = await until(page, (now) => now.kinds === 'threads' && now.rows.length === 2, 'the hidden word');
    expect(rows.join(' ') === `/board/tech/t2 /board/tech/t4`, `the rows are ${rows}`);
  },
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
            await run(async (me, how) => {
              const page = await open(browser, me, how);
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
