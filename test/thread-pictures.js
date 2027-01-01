const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const LONG = 'a-board-with-a-very-long-name-that-never-fits';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const boards = ['tech', LONG].map((slug, i) => ({ slug, title: slug, hue: 120 + i * 90, slots: 100, threads: 4, posts: 50, images: 9, archived: 0, category: 'main' }));
const image = (n) => ({ id: `pic${n}`, src: `/api/chat-images/pic${n}`, aspect: n % 2 ? 1.5 : 0.75 });
const clip = { id: 'f1', kind: 'video', name: 'clip.mp4', size: 9, src: '/f1', videoId: 'clip', posterId: 'pic4', poster: '/api/chat-images/pic4', w: 600, h: 400, durationMs: 4000 };
const post = (id, pictures = [], over = {}) => ({ id, text: `post ${id} with a few words`, at: NOW - 9e6 + id * 60000, op: id === 1, images: pictures.map(image), audio: null, file: null, reply: null, ...over });
const page1 = many(40, (i) => post(i + 1, { 1: [1], 6: [2, 3], 20: [5], 30: [6, 7] }[i + 1], i + 1 === 12 ? { file: clip, fileAt: 0 } : {}));
const page2 = many(30, (i) => post(i + 41, { 45: [8], 60: [9, 10], 70: [11] }[i + 41]));
const THREADS = {
  many: (after) => (after ? { posts: page2, hasMoreAfter: false } : { posts: page1, hasMoreAfter: true }),
  fifty: () => ({ posts: many(10, (i) => post(i + 1, many(5, (j) => i * 5 + j + 1))), hasMoreAfter: false }),
  one: () => ({ posts: many(5, (i) => post(i + 1, i === 1 ? [1] : [])), hasMoreAfter: false }),
  none: () => ({ posts: many(5, (i) => post(i + 1)), hasMoreAfter: false })
};
const FRIEND = { name: 'pal', bio: '', verified: true, oauth_verified: false, avatar: null, presence: 'online' };
const HELLO = { id: 1, from: 'pal', to: 'ann', text: 'hello', at: NOW - 60000, images: ['pic9'], sizes: { pic9: [320, 240] }, reply: null };
const card = (board, slug, i) => ({
  slug, board, subject: `${slug} pictures`, opNum: 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 0, views: 9, sticky: false, sunk: false,
  excerpt: 'a few words', opText: 'a few words', thumb: null, last: []
});
const drawing = (id) => {
  const n = Number(id.replace('pic', ''));
  const [w, h] = n % 2 ? [900, 600] : [600, 800];
  const hue = (n * 47) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="hsl(${hue} 45% 35%)"/><circle cx="${w * 0.7}" cy="${h * 0.3}" r="90" fill="hsl(${hue + 40} 70% 65%)"/><path d="M0 ${h} L${w * 0.35} ${h * 0.45} L${w * 0.6} ${h * 0.8} L${w * 0.75} ${h * 0.6} L${w} ${h}Z" fill="hsl(${hue + 160} 35% 25%)"/><text x="50%" y="55%" font-family="sans-serif" font-size="120" fill="white" text-anchor="middle">${n}</text></svg>`;
};

function answer(url, me, state) {
  const p = url.pathname;
  if (p === '/api/me') return me ? { id: `00000000-0000-0000-0000-00000000000${me === 'ann' ? 1 : 2}`, name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : null;
  if (p === '/api/login') return { name: me };
  if (p === '/api/boards') return { boards, totals: { threads: 8, posts: 50, images: 9, archived: 0 }, at: NOW };
  const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
  const board = boards.find((one) => one.slug === slug);
  if (board && rest === 'threads') return { board, threads: Object.keys(THREADS).map((name, i) => ({ ...card(slug, name, i), ...(name === state.row && { thumb: image(2).src, images: 1 }) })), next: null };
  const name = rest?.match(/^threads\/(\w+)$/)?.[1];
  const after = Number(url.searchParams.get('after') || 0);
  if (board && after) state.pages = (state.pages ?? 0) + 1;
  if (board && THREADS[name]) return { board, thread: { subject: `${name} pictures`, archived: false, closed: false, replies: 4, views: 9, ...THREADS[name](after) } };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/feed') return { posts: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications/read') {
    state.reads = (state.reads ?? 0) + 1;
    return {};
  }
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (state.friend && p === '/api/following') return [{ ...FRIEND, following: true, followed_at: '2026-12-02T00:00:00Z', mutual: true }];
  if (state.friend && p === '/api/dms') return [{ ...FRIEND, id: 'd1', last: HELLO, unread: 0 }];
  if (state.friend && p === '/api/dm/pal') return { name: 'pal', friends: true, lines: [HELLO] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { width = 390, me = 'ann', settings = {}, state = {}, late = 0 } = {}) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const size = { viewport: { width, height: width < 768 ? 760 : 800 } };
  const context = await browser.newContext({ ...(width < 768 ? phone : {}), ...size, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((name) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    for (const [key, value] of Object.entries(name)) localStorage.setItem(`settings.${key}`, JSON.stringify(value));
  }, settings);
  await context.routeWebSocket(/.*/, () => {});
  await context.routeWebSocket(/\/rt$/, (ws) => {
    state.push = (frame) => ws.send(JSON.stringify(frame));
    ws.onMessage((raw) => {
      const said = JSON.parse(String(raw));
      if (said.type === 'hello') state.push({ type: 'ready' });
      if (said.type === 'sub') state.push({ type: 'subbed', rev: said.rev, topics: said.topics, refused: [], evicted: [] });
      state.live ||= said.type === 'sub' && said.topics.some((topic) => topic.startsWith('board:tech'));
    });
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const url = new URL(route.request().url());
    const now = 'me' in state ? state.me : me;
    if (url.pathname === '/api/me') state.told = (state.told ?? 0) + 1;
    const picture = url.pathname.match(/^\/api\/chat-images\/(pic\d+)$/)?.[1];
    if (picture) {
      if (picture === state.covered && !url.searchParams.has('show')) return route.fulfill({ status: 409, contentType: 'application/json', body: '{"error":"sensitive"}' }).catch(() => undefined);
      (state.asked ??= []).push(`${picture}${url.search}`);
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', headers: { 'cache-control': 'public, max-age=600' }, body: drawing(picture) }).catch(() => undefined);
    }
    const body = answer(url, now, state);
    if (state.broken && url.searchParams.has('after') && url.searchParams.get('after') !== '0') return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }).catch(() => undefined);
    const status = url.pathname === '/api/me' && !now ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  await context.route(`${BASE}/other-tab`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>other</title>' }));
  if (late)
    await context.route(/\/Notifications[-.]/, async (route) => {
      await wait(late);
      await route.fallback();
    });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return page;
}

const BUTTON = '#thread-pictures';
const VIEW = '#chat-picture-view';
const visit = async (page, name = 'many', board = 'tech') => {
  await page.goto(`${BASE}/board/${board}/${name}`);
  await page.locator('[data-post]').first().waitFor();
  await page.locator('#user-drawer-open, #notifications').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await wait(150);
};
const seen = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const at = document.querySelector(selector)?.getBoundingClientRect();
      return at ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom, width: at.width, height: at.height, middle: (at.top + at.bottom) / 2 } : null;
    };
    const el = document.querySelector('#thread-pictures');
    const at = el?.getBoundingClientRect();
    const [x, y] = at ? [(at.left + at.right) / 2, (at.top + at.bottom) / 2] : [];
    const style = (selector) => {
      const one = document.querySelector(selector);
      const css = one && getComputedStyle(one);
      return css && [css.borderRadius, css.borderColor, css.backgroundColor, css.width, css.height].join();
    };
    return {
      count: document.querySelector('#chat-picture-count')?.textContent ?? null,
      picture: document.querySelector('#chat-picture-view [data-media-picture]')?.getAttribute('src')?.split('/').pop() ?? null,
      video: !!document.querySelector('#chat-video-view'),
      open: !!document.querySelector('#chat-picture-view'),
      sheet: !!document.querySelector('[data-drawer-open]'),
      on: document.activeElement?.id,
      button: box('#thread-pictures'),
      bell: box('#notifications'),
      you: box('#user-drawer-open canvas') ?? box('#user-drawer-open'),
      cell: box('#phone-you'),
      name: box('#phone-back'),
      looks: [style('#thread-pictures'), style('#notifications')],
      reach: !!at && [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => el.contains(document.elementFromPoint(x + dx, y + dy))),
      top: document.querySelector('#thread')?.scrollTop,
      wide: document.documentElement.scrollWidth - innerWidth,
      path: location.pathname
    };
  });
const until = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 8000; Date.now() < end; await wait(50)) {
    now = await seen(page);
    if (good(now)) return now;
  }
  throw new Error(`${what}: ${JSON.stringify(now)}`);
};
const at = (page, count) => until(page, (now) => (count.endsWith('/') ? now.count?.startsWith(count) : now.count === count), `not at ${count}`);
const steady = async (page, count) => {
  await wait(350);
  const now = await seen(page);
  expect(count.endsWith('/') ? now.count?.startsWith(count) : now.count === count, `moved on from ${count} to ${now.count}`);
};
const start = async (page, count) => {
  await page.locator(BUTTON).click();
  await (count === null ? until(page, (now) => now.picture, 'not open') : at(page, count));
};
const shut = async (page) => {
  await until(page, (now) => !now.open, 'still open');
  await wait(600);
};
const openThread = async (page, name) => {
  await page.locator(`a[href$="/${name}"]:visible`).first().click();
  await page.locator(BUTTON).waitFor();
};
const swipe = (page, from, to, y = 380) =>
  page.evaluate(
    async ([from, to, y]) => {
      const target = document.elementFromPoint(from, y);
      const send = (type, x) => {
        const touch = { identifier: 1, target, clientX: x, clientY: y };
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [touch] });
        Object.defineProperty(event, 'changedTouches', { value: [touch] });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      };
      const held = [send('touchstart', from)];
      for (let i = 1; i <= 6; i += 1) {
        await new Promise((next) => setTimeout(next, 12));
        held.push(send('touchmove', from + ((to - from) * i) / 6));
      }
      send('touchend', to);
      return held;
    },
    [from, to, y]
  );
const flick = (page, sign, axis = 'deltaY') =>
  page.evaluate(
    async ([sign, axis]) => {
      const target = document.querySelector('#chat-picture-view');
      let kept = true;
      for (const delta of [2, 9, 30, 70, 90, 80, 66, 54, 44, 35, 28, 22, 17, 13, 10, 7, 5, 3, 2, 1, 1]) {
        const event = new WheelEvent('wheel', { [axis]: sign * delta, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        kept &&= event.defaultPrevented;
        await new Promise((next) => setTimeout(next, 12));
      }
      return kept;
    },
    [sign, axis]
  );
const standsStill = (busy) =>
  new MutationObserver(() => {
    for (const end = performance.now() + busy; performance.now() < end; );
  }).observe(document.querySelector('#chat-picture-count'), { characterData: true, childList: true, subtree: true });
const shoot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const scrollTo = async (page, id) => {
  await page.evaluate((to) => document.querySelector(to).scrollIntoView({ block: 'start' }), id);
  await wait(200);
};

const elsewhere = async (page, state, name, out = name === null) => {
  const told = state.told ?? 0;
  const other = await page.context().newPage();
  await other.goto(`${BASE}/other-tab`);
  state.me = name;
  await other.evaluate((left) => {
    const [came, gone] = (localStorage.getItem('login-mark') ?? '0 0').split(' ');
    const now = `${Date.now()}.other`;
    localStorage.setItem('login-mark', left ? `${came} ${now}` : `${now} ${gone}`);
  }, out);
  await other.close();
  for (const end = Date.now() + 8000; Date.now() < end && (state.told ?? 0) === told; ) await wait(40);
  expect(state.told > told, 'the page never asked who is logged in');
  await wait(700);
};
const loggedIn = (page) => page.evaluate(() => !document.querySelector('#login-link') && document.querySelector('#user-drawer-open')?.textContent.trim() !== 'log in');
const logIn = async (page, state, name) => {
  if (page.viewportSize().width < 768) await page.locator('#user-drawer-open').click();
  await page.locator('#login-link, #account-login').first().waitFor({ state: 'attached' });
  await page.evaluate(() => document.querySelector('#login-link, #account-login').click());
  await page.locator('#auth-name').fill(name);
  await page.locator('#auth-password').fill('correct horse battery 9!');
  state.me = name;
  await page.locator('#auth-submit').click();
  await page.locator('#auth-dialog').waitFor({ state: 'detached' });
  await wait(700);
  if (page.viewportSize().width >= 768) return;
  await page.locator('#user-drawer-back').click();
  await page.locator('[data-drawer-open]').waitFor({ state: 'detached' });
  await wait(700);
};
const uncover = async (page) => {
  await page.locator(`${VIEW} [data-media-slide="open"]`).getByRole('button', { name: 'show sensitive picture' }).click();
  await until(page, (now) => now.picture?.startsWith('pic2?'), 'not shown');
};
const ROW = '#board-list button[aria-label="open picture"]';
const turnTo = async (page, width, height) => {
  await page.setViewportSize({ width, height });
  await wait(400);
};
const openRow = async (page, width) => {
  if (width < 768) await turnTo(page, 844, 390);
  await page.locator(ROW).click();
  await page.locator(`${VIEW} [data-media-slide="open"] [data-sensitive]`).waitFor();
};

const CLOSES = {
  escape: (page) => page.keyboard.press('Escape'),
  'the x': (page) => page.locator('#chat-picture-close').click(),
  'a press beside': (page) => page.mouse.click(20, 75)
};

const TESTS = {
  ...Object.fromEntries(
    [320, 390].flatMap((width) =>
      ['ann', null].map((me) => [
        `${width} wide, signed ${me ? 'in' : 'out'}: the button is left of the picture, whole, beside a long name`,
        async (open) => {
          const page = await open({ width, me });
          await visit(page, 'none', LONG);
          const without = await seen(page);
          expect(!without.button, 'a button with no pictures');
          await visit(page, 'many', LONG);
          const now = await until(page, (one) => one.button, 'no button');
          expect(now.button.width === 36 && now.button.height === 36, `the button is ${now.button.width} by ${now.button.height}`);
          expect(now.reach, 'less than 44 to press');
          expect(Math.abs(now.button.middle - now.you.middle) < 1, 'not on the line of the picture');
          expect(now.button.right <= now.cell.left && now.name.right <= now.button.left, 'over its neighbours');
          expect(now.wide <= 0, 'wider than the page');
          expect(JSON.stringify(now.cell) === JSON.stringify(without.cell), 'the picture moved');
          expect(now.name.left === without.name.left, 'the name moved');
          await shoot(page, `long-name-${width}-${me ? 'in' : 'out'}`);
        }
      ])
    )
  ),
  'a computer: the button is left of the bell and looks like it': async (open) => {
    const page = await open({ width: 1280 });
    await visit(page, 'none');
    const without = await seen(page);
    expect(!without.button, 'a button with no pictures');
    await visit(page);
    const now = await until(page, (one) => one.button, 'no button');
    expect(now.looks[0] === now.looks[1], `looks differ: ${now.looks.join(' and ')}`);
    expect(now.button.right < now.bell.left && now.button.top === now.bell.top, 'not left of the bell');
    expect(JSON.stringify(now.bell) === JSON.stringify(without.bell), 'the bell moved');
  },
  'one picture: no count, no arrows': async (open) => {
    const page = await open();
    await visit(page, 'one');
    await page.locator(BUTTON).click();
    const now = await until(page, (one) => one.picture === 'pic1', 'the picture is not open');
    expect(now.count === null, 'a count for one picture');
    expect((await page.locator('#chat-picture-next').count()) === 0, 'arrows for one picture');
  },
  'every picture, over both pages of posts, by key': async (open) => {
    const state = {};
    const page = await open({ width: 1280, state });
    await visit(page);
    await start(page, '1 /');
    expect((await page.locator('#chat-picture-prev').getAttribute('aria-disabled')) === 'true', 'previous is on at the first');
    await page.keyboard.press('ArrowLeft');
    await steady(page, '1 /');
    const order = [];
    for (let i = 1; i <= 11; i += 1) {
      const now = await until(page, (one) => one.count?.startsWith(`${i} /`) && (one.video || one.picture), `not at ${i}`);
      order.push(now.video ? 'clip' : now.picture);
      await page.keyboard.press('ArrowRight');
    }
    expect(order.join() === 'pic1,pic2,pic3,clip,pic5,pic6,pic7,pic8,pic9,pic10,pic11', `order: ${order}`);
    await steady(page, '11 / 11');
  },
  ...Object.fromEntries(
    [390, 1280].map((width) => [
      `${width} wide: a picture of a post opens and steps at the address the page has, at every opening`,
      async (open) => {
        const state = {};
        const page = await open({ width, state });
        await visit(page);
        await scrollTo(page, '#p6');
        await page.waitForFunction(() => {
          const drawn = [...document.querySelectorAll('#p6-media img')];
          return drawn.length > 1 && drawn.every((img) => img.complete && img.naturalWidth);
        });
        await wait(300);
        const had = state.asked.length;
        for (let turn = 1; turn <= 2; turn += 1) {
          await page.locator('#p6-media button').first().click();
          await until(page, (now) => now.picture?.startsWith('pic2'), 'not open');
          await page.keyboard.press('ArrowRight');
          await until(page, (now) => now.picture?.startsWith('pic3'), 'not at the next');
          await wait(400);
          const again = state.asked.slice(had).filter((one) => !one.includes('thumb'));
          expect(!again.some((one) => one.includes('show=1')) && new Set(again).size === again.length, `opening ${turn} asked for ${again}`);
          await page.keyboard.press('Escape');
          await shut(page);
        }
      }
    ])
  ),
  ...Object.fromEntries(
    [[390, 760, 9], [844, 390, 21], [1280, 800, 21]].map(([width, height, places]) => [
      `${width} wide: the row holds ${places} of 50, the ring walks to the middle and to the end, and a press opens that one`,
      async (open) => {
        const page = await open({ width });
        await page.setViewportSize({ width, height });
        await visit(page, 'fifty');
        await start(page, '1 / 50');
        const row = () =>
          page.evaluate(() => {
            const box = (el) => el?.getBoundingClientRect();
            const all = [...document.querySelectorAll('[data-strip-seen]')];
            const ring = box(document.querySelector('[data-strip-ring]'));
            if (!ring) return null;
            const ends = ['prev', 'next'].map((end) => box(document.querySelector(`#chat-picture-${end}`)));
            const big = box(document.querySelector('[data-media-picture]'));
            const tiles = all.map((el) => box(el.firstElementChild));
            return {
              ids: all.map((el) => Number(el.querySelector('img')?.getAttribute('src').match(/pic(\d+)\?thumb=160$/)?.[1])),
              open: all.findIndex((el) => el.dataset.stripTile === '0'),
              ring: (ring.left + ring.right) / 2,
              on: all.some((el, i) => el.dataset.stripTile === '0' && Math.abs(tiles[i].left - ring.left) < 1 && Math.abs(tiles[i].width - ring.width) < 1),
              under: big ? big.bottom - Math.min(ring.top, ends[0].top) : null,
              press: Math.min(...ends.flatMap((end) => [end.width, end.height])),
              inside: ends[0].left >= 0 && ends[1].right <= innerWidth && ends[0].right < tiles[0].left && ends[1].left > tiles.at(-1).right,
              apart: Math.min(...tiles.slice(1).map((tile, i) => tile.left - tiles[i].right)),
              named: document.querySelectorAll('#chat-picture-view [aria-label="previous"], #chat-picture-view [aria-label="next"]').length,
              hidden: all.every((el) => el.closest('[aria-hidden="true"]') && el.tabIndex === -1)
            };
          });
        const shows = async (first, at) => {
          const want = many(places, (i) => first + i).join();
          let now;
          for (const end = Date.now() + 5000; Date.now() < end; await wait(50)) if ((now = await row())?.ids.join() === want && now.on && now.under < 0) break;
          expect(now, 'the row never came');
          expect(now.ids.join() === want, `the row shows ${now.ids}, not ${want}`);
          expect(now.ids[now.open] === at && now.on, `the ring is on ${now.ids[now.open]}, not ${at}`);
          expect(now.under < 0, `the big one lies ${now.under} px under the row`);
          expect(now.press >= 44 && now.inside && now.apart >= 2, `arrows or tiles: ${JSON.stringify(now)}`);
          expect(now.named === 2 && now.hidden, `names: ${JSON.stringify(now)}`);
          return now.ring;
        };
        const middle = (places + 1) / 2;
        await shows(1, 1);
        expect((await page.locator('#chat-picture-prev').getAttribute('aria-disabled')) === 'true', 'previous is on at the first');
        for (let i = 1; i < middle; i += 1) await page.locator('#chat-picture-next').click();
        const still = await shows(1, middle);
        expect(Math.abs(still - width / 2) < 1, `the ring rests at ${still}`);
        await page.keyboard.press('ArrowRight');
        expect((await shows(2, middle + 1)) === still, 'the ring left the middle');
        await page.locator('[data-strip-tile="3"]').click();
        expect((await shows(5, middle + 4)) === still, 'the ring left the middle after a press');
        await page.locator('[data-strip-tile="0"]').click();
        await steady(page, `${middle + 4} / 50`);
        await shoot(page, `row-${width}`);
        for (let i = middle + 4; i < 50; i += 1) await page.keyboard.press('ArrowRight');
        await at(page, '50 / 50');
        await shows(51 - places, 50);
        expect((await page.locator('#chat-picture-next').getAttribute('aria-disabled')) === 'true', 'next is on at the last');
        await page.locator('#chat-picture-next').click({ force: true });
        await steady(page, '50 / 50');
      }
    ])
  ),
  'the row asks for small versions only, of those on screen and one more, after the open one': async (open) => {
    const state = {};
    const page = await open({ state });
    await visit(page, 'many');
    await scrollTo(page, '#p1');
    await wait(400);
    state.asked = [];
    await page.goto(`${BASE}/board/tech/fifty`);
    await page.locator('#thread-pictures').waitFor();
    await wait(400);
    state.asked = [];
    await start(page, '1 / 50');
    const smallOnes = () => state.asked.filter((id) => id.endsWith('?thumb=160'));
    for (const end = Date.now() + 8000; smallOnes().length < 10 && Date.now() < end; ) await wait(50);
    await wait(500);
    const small = smallOnes();
    expect(small.length === new Set(small).size && small.length === 10, `small ones: ${small}`);
    expect(small.every((id) => Number(id.match(/\d+/)[0]) <= 10), `too far away: ${small}`);
    expect(state.asked.filter((id) => !id.includes('?')).every((id) => ['pic1', 'pic2'].includes(id)), `whole ones: ${state.asked}`);
  },
  'it opens at the picture on screen, else the next one below': async (open) => {
    const page = await open();
    await visit(page);
    await scrollTo(page, '#p20');
    await start(page, '5 /');
    await page.keyboard.press('Escape');
    await until(page, (now) => !now.open, 'still open');
    await visit(page);
    await scrollTo(page, '#p8');
    await start(page, '4 /');
  },
  'a page that fails is asked for again by next at the last one': async (open) => {
    const state = { broken: true };
    const page = await open({ width: 1280, state });
    await visit(page);
    await scrollTo(page, '#p20');
    await page.locator(BUTTON).click();
    await until(page, (now) => now.count?.endsWith('/ 7+'), 'not open');
    for (let i = 0; i < 2; i += 1) await page.keyboard.press('ArrowRight');
    await at(page, '7 / 7+');
    for (const end = Date.now() + 15000; state.pages < 4 && Date.now() < end; ) await wait(50);
    await wait(300);
    state.broken = false;
    await page.keyboard.press('ArrowRight');
    await at(page, '8 / 11');
  },
  'a live picture joins at the end, a removed one goes and the next takes its place': async (open) => {
    const state = {};
    const page = await open({ width: 1280, state });
    await visit(page, 'one');
    for (const end = Date.now() + 8000; !state.live && Date.now() < end; ) await wait(50);
    await page.locator(BUTTON).click();
    await until(page, (now) => now.picture === 'pic1', 'the picture is not open');
    const on = { board: 'tech', slug: 'one' };
    state.push({ type: 'board_post', ...on, post: post(6, [8, 9]), closed: false });
    const now = await at(page, '1 / 3');
    expect(now.picture === 'pic1', `the open picture went to ${now.picture}`);
    await page.keyboard.press('ArrowRight');
    await at(page, '2 / 3');
    state.push({ type: 'board_post_removed', ...on, postId: 2, images: 1 });
    expect((await at(page, '1 / 2')).picture === 'pic8', 'the open picture moved');
    state.push({ type: 'board_post_removed', ...on, postId: 6, images: 2 });
    await until(page, (one) => !one.open && !one.button, 'the viewer or the button is still there');
  },
  'a swipe is one step and keeps to the viewer, at the edge of the screen too': async (open) => {
    const page = await open();
    await visit(page);
    await start(page, '1 /');
    expect((await swipe(page, 300, 120)).slice(2).every(Boolean), 'the page got the swipe');
    await at(page, '2 /');
    await steady(page, '2 /');
    expect((await swipe(page, 4, 200, 700)).every(Boolean), 'the page got the edge swipe');
    await at(page, '1 /');
    await swipe(page, 4, 200, 700);
    await steady(page, '1 /');
    const now = await seen(page);
    expect(now.open && !now.sheet && now.path === '/board/tech/many', 'the swipe went to the page');
  },
  ...Object.fromEntries(
    [0, 200, 400].map((busy) => [
      `a flick of the wheel is one step${busy ? `, also when the page stands still for ${busy} ms after it` : ''}`,
      async (open) => {
        const page = await open({ width: 1280 });
        await visit(page);
        await start(page, '1 /');
        if (busy) await page.evaluate(standsStill, busy);
        expect(await flick(page, 1), 'the page got the wheel');
        await at(page, '2 /');
        await steady(page, '2 /');
        await flick(page, 1, 'deltaX');
        await at(page, '3 /');
        await steady(page, '3 /');
        await flick(page, -1);
        await at(page, '2 /');
        await steady(page, '2 /');
      }
    ])
  ),
  ...Object.fromEntries(
    [390, 1280].flatMap((width) =>
      Object.entries(CLOSES).map(([name, close]) => [
        `${width} wide: ${name} closes it, no focus left on the button, the thread in its place`,
        async (open) => {
          const page = await open({ width });
          await visit(page);
          await scrollTo(page, '#p20');
          const before = await seen(page);
          await page.locator(BUTTON).click();
          await at(page, '5 /');
          await page.keyboard.press('ArrowRight');
          await until(page, (now) => now.count?.startsWith('6 /'), 'not at 6');
          await close(page);
          const now = await until(page, (one) => !one.open, 'still open');
          expect(now.on !== 'thread-pictures', `focus is on ${now.on}`);
          expect(now.top === before.top, `the thread went from ${before.top} to ${now.top}`);
        }
      ])
    )
  ),
  ...Object.fromEntries(
    [
      ['a picture', 60, 0],
      ['a picture', 300, 1500],
      ['settings', 300, 1500]
    ].map(([what, gap, late]) => [
      `the bell, ${what} ${gap} ms later, its panel ${late ? 'late' : 'at once'}: escape closes the window`,
      async (open) => {
        const page = await open({ width: 1280, late });
        await visit(page, 'one');
        const middle = async (selector) => {
          const { x, y, width, height } = await page.locator(selector).first().boundingBox();
          return [x + width / 2, y + height / 2];
        };
        const [bell, picture] = [await middle('#notifications'), await middle('#p2-media button')];
        const up = () => page.evaluate(() => ['#chat-picture-view', '#user-modal', '#notifications-panel'].filter((one) => document.querySelector(one)?.open).join());
        await page.mouse.click(...bell);
        await wait(gap);
        if (what === 'settings') await page.locator('#settings').first().dispatchEvent('click');
        else await page.mouse.click(...picture);
        const window = what === 'settings' ? '#user-modal' : '#chat-picture-view';
        await page.locator(window).waitFor();
        await wait(late + 700);
        expect((await up()).startsWith(window), `open before escape: ${await up()}`);
        await page.keyboard.press('Escape');
        await wait(400);
        expect(!(await up()), `open after escape: ${await up()}`);
      }
    ])
  ),
  ...Object.fromEntries(
    ['a picture', 'the bell again'].map((what) => [
      `the bell, a notification, ${what}, its panel late: the notification stays new`,
      async (open) => {
        const state = {};
        const page = await open({ width: 1280, late: 1500, state });
        await visit(page, 'one');
        const middle = async (selector) => {
          const { x, y, width, height } = await page.locator(selector).first().boundingBox();
          return [x + width / 2, y + height / 2];
        };
        const [bell, picture] = [await middle('#notifications'), await middle('#p2-media button')];
        await page.mouse.click(...bell);
        await wait(300);
        if (what === 'a picture') await page.mouse.click(...picture);
        state.push({ type: 'notification', to: 'ann', id: 1, kind: 'follow', name: 'bob', actor: 'id-bob', verified: true, avatar: null, at: NOW, read: false, text: '', session: null, channel: null });
        await wait(300);
        if (what !== 'a picture') await page.mouse.click(...bell);
        await wait(2200);
        const now = await page.evaluate(() => [document.querySelector('#notifications-unread')?.textContent, !!document.querySelector('#notifications-panel')?.open]);
        expect(now.join() === '1,false' && !state.reads, `the number, the panel, reads: ${now}, ${state.reads ?? 0}`);
      }
    ])
  ),
  ...Object.fromEntries(
    [
      ['a picture of the thread by mouse', '#p2-media button', 'text'],
      ['a picture of the thread by mouse', '#p2-media button', 'log'],
      ['a picture of the thread by key', '#p2-media button', 'text'],
      ['a picture of the chat by mouse', '#friend-chat-log button:has(img)', 'text']
    ].map(([what, opener, from]) => [
      `${what} over a private chat, last pressed in its ${from}: one escape closes the picture, the next the chat`,
      async (open) => {
        const page = await open({ width: 1280, state: { friend: true } });
        await visit(page, 'one');
        await page.keyboard.press('Tab');
        await page.locator('#you').focus();
        await page.locator('#user-panel[data-open=true]').waitFor();
        await page.locator('#friend-chat-pal').focus();
        await page.keyboard.press('Enter');
        await page.locator('#friend-chat-log [data-id]').first().waitFor();
        await page.waitForFunction(() => document.activeElement?.id === 'friend-chat-text');
        await page.keyboard.type('hey');
        if (from === 'log') await page.locator('#friend-chat-log').click({ position: { x: 320, y: 8 } });
        if (what.endsWith('key')) {
          await page.locator(opener).first().focus();
          await page.keyboard.press('Enter');
        } else await page.locator(opener).first().click();
        await page.locator(VIEW).waitFor();
        await wait(300);
        await page.keyboard.press('Escape');
        await page.locator(VIEW).waitFor({ state: 'detached' });
        await wait(300);
        expect(await page.locator('#friend-chat').isVisible(), 'one escape closed the picture and the chat');
        const words = await page.evaluate(() => document.querySelector('#friend-chat-text').value ?? document.querySelector('#friend-chat-text').textContent);
        expect(words === 'hey', `the chat holds "${words}"`);
        await page.keyboard.press('Escape');
        await wait(400);
        expect(!(await page.locator('#friend-chat').count()), 'the next escape leaves the chat open');
      }
    ])
  ),
  ...Object.fromEntries(
    [390, 1280].flatMap((width) =>
      Object.entries({ ...CLOSES, ...(width === 390 && { back: (page) => page.evaluate(() => history.back()) }) }).map(([name, close]) => [
        `${width} wide: closed by ${name}, it opens again at the same picture`,
        async (open) => {
          const page = await open({ width });
          await visit(page);
          await start(page, '1 /');
          for (let i = 2; i <= 6; i += 1) {
            await page.keyboard.press('ArrowRight');
            await at(page, `${i} /`);
          }
          await until(page, (now) => now.picture === 'pic6', 'pic6 is not open');
          await wait(400);
          await shoot(page, `${width}-closed-by-${name.replaceAll(' ', '-')}`);
          await close(page);
          await shut(page);
          await scrollTo(page, '#p35');
          await page.locator(BUTTON).click();
          expect((await until(page, (now) => now.picture, 'no picture')).picture === 'pic6', 'another picture came first');
          await at(page, '6 /');
          await wait(400);
          await shoot(page, `${width}-again-after-${name.replaceAll(' ', '-')}`);
          await page.keyboard.press('ArrowLeft');
          await at(page, '5 /');
          await close(page);
          await shut(page);
          await start(page, '5 /');
        }
      ])
    )
  ),
  ...Object.fromEntries(
    [390, 1280].flatMap((width) => [
      [
        `${width} wide: posts that come and go in between do not move it, a removed one gives its place to the next`,
        async (open) => {
          const state = {};
          const page = await open({ width, state });
          await visit(page, 'fifty');
          for (const end = Date.now() + 8000; !state.live && Date.now() < end; ) await wait(50);
          const on = { board: 'tech', slug: 'fifty' };
          const again = async (picture, count) => {
            await page.locator(BUTTON).click();
            expect((await until(page, (now) => now.picture, 'no picture')).picture === picture, `not ${picture}`);
            await at(page, count);
            await page.keyboard.press('Escape');
            await shut(page);
          };
          await start(page, '1 / 50');
          for (let i = 2; i <= 18; i += 1) await page.keyboard.press('ArrowRight');
          await at(page, '18 / 50');
          await page.keyboard.press('Escape');
          await shut(page);
          state.push({ type: 'board_post', ...on, post: post(11, [51, 52]), closed: false });
          await page.locator('#p11-media').waitFor({ state: 'attached' });
          await again('pic18', '18 / 52');
          state.push({ type: 'board_post_removed', ...on, postId: 2, images: 5 });
          await page.locator('#p2-media').waitFor({ state: 'detached' });
          await again('pic18', '13 / 47');
          state.push({ type: 'board_post_removed', ...on, postId: 1, images: 5 });
          state.push({ type: 'board_post_removed', ...on, postId: 4, images: 5 });
          await page.locator('#p4-media').waitFor({ state: 'detached' });
          await again('pic21', '6 / 37');
          for (const id of [5, 6, 7, 8, 9, 10, 11]) state.push({ type: 'board_post_removed', ...on, postId: id, images: 5 });
          await page.locator('#p11-media').waitFor({ state: 'detached' });
          await again('pic15', '5 / 5');
        }
      ],
      [
        `${width} wide: a picture pressed in a post in between is not remembered`,
        async (open) => {
          const page = await open({ width });
          await visit(page);
          await start(page, '1 /');
          for (let i = 2; i <= 5; i += 1) await page.keyboard.press('ArrowRight');
          await at(page, '5 /');
          await page.keyboard.press('Escape');
          await shut(page);
          await scrollTo(page, '#p6');
          await page.locator('#p6-media button').first().click();
          expect((await at(page, '1 / 2')).picture?.split('?')[0] === 'pic2', 'not the pressed picture');
          await page.keyboard.press('ArrowRight');
          await at(page, '2 / 2');
          await page.keyboard.press('Escape');
          await shut(page);
          await start(page, '5 /');
        }
      ],
      ...Object.entries({
        'the board': async (page) => {
          await page.evaluate(() => history.back());
          await until(page, (now) => now.path === '/board/tech', 'not on the board');
          await openThread(page, 'fifty');
        },
        'another thread': async (page) => {
          await page.evaluate(() => {
            history.pushState({}, '', '/board/tech/one');
            dispatchEvent(new PopStateEvent('popstate'));
          });
          await page.locator('#p10').waitFor({ state: 'detached' });
          await start(page, null);
          await page.keyboard.press('Escape');
          await shut(page);
          await page.evaluate(() => history.back());
        },
        'another page': async (page) => {
          await page.evaluate(() => {
            history.pushState({}, '', '/people');
            dispatchEvent(new PopStateEvent('popstate'));
          });
          await page.locator(BUTTON).waitFor({ state: 'detached' });
          await page.evaluate(() => history.back());
        },
        'a reload': (page) => page.reload()
      }).map(([name, leave]) => [
        `${width} wide: ${name} and back, it opens at the picture on screen`,
        async (open) => {
          const page = await open({ width });
          await page.goto(`${BASE}/board/tech`);
          await openThread(page, 'fifty');
          await page.locator('#p10').waitFor();
          await start(page, '1 / 50');
          for (let i = 2; i <= 7; i += 1) await page.keyboard.press('ArrowRight');
          await at(page, '7 / 50');
          await page.keyboard.press('Escape');
          await shut(page);
          await start(page, '7 / 50');
          await page.keyboard.press('Escape');
          await shut(page);
          await leave(page);
          await page.locator('#p10').waitFor();
          await scrollTo(page, '#p1');
          await start(page, '1 / 50');
          const kept = await page.evaluate(() => [location.pathname + location.search + location.hash, JSON.stringify({ ...localStorage, ...sessionStorage }).includes('pic7')].join());
          expect(kept === '/board/tech/fifty,false', `kept outside the page: ${kept}`);
        }
      ]),
      [
        `${width} wide: a sensitive picture that was shown is covered again`,
        async (open) => {
          const page = await open({ width, state: { covered: 'pic2' } });
          await visit(page);
          await start(page, '1 /');
          await page.keyboard.press('ArrowRight');
          await at(page, '2 /');
          await page.getByRole('button', { name: 'show sensitive picture' }).click();
          await until(page, (now) => now.picture === 'pic2?show=1' || now.picture?.startsWith('pic2?'), 'not shown');
          await page.keyboard.press('Escape');
          await shut(page);
          await page.evaluate(() => {
            window.bare = 0;
            const look = () => {
              const img = document.querySelector('#chat-picture-view [data-media-picture]');
              if (img?.getAttribute('src')?.includes('show')) window.bare += 1;
              requestAnimationFrame(look);
            };
            look();
          });
          await start(page, '2 /');
          await page.locator(`${VIEW} [data-media-slide="open"] [data-sensitive]`).waitFor();
          await wait(300);
          expect((await page.evaluate(() => window.bare)) === 0, 'the picture was drawn without its cover');
        }
      ]
    ])
  ),
  ...Object.fromEntries(
    [390, 1280].flatMap((width) => [
      ...[
        ['another account', 'bob', false],
        ['a log out', null, false],
        ['the same account again', 'ann', true]
      ].flatMap(([who, next, stays]) => [
        [
          `${width} wide: closed, then ${who}: it opens ${stays ? 'where it was' : 'at the picture on screen'}`,
          async (open) => {
            const state = {};
            const page = await open({ width, state });
            await visit(page, 'fifty');
            await start(page, '1 / 50');
            for (let i = 2; i <= 7; i += 1) await page.keyboard.press('ArrowRight');
            await at(page, '7 / 50');
            await page.keyboard.press('Escape');
            await shut(page);
            await elsewhere(page, state, next);
            await start(page, stays ? '7 / 50' : '1 / 50');
          }
        ],
        [
          `${width} wide: open on a shown sensitive picture, then ${who}: it ${stays ? 'stays' : 'closes and keeps no place'}`,
          async (open) => {
            const state = { covered: 'pic2' };
            const page = await open({ width, state });
            await page.goto(`${BASE}/board/tech`);
            await openThread(page, 'many');
            await page.locator('#p6').waitFor();
            await start(page, '1 /');
            await page.keyboard.press('ArrowRight');
            await at(page, '2 /');
            await uncover(page);
            await elsewhere(page, state, next);
            if (stays) {
              const now = await seen(page);
              expect(now.count?.startsWith('2 /') && now.picture?.startsWith('pic2?'), `it went: ${JSON.stringify(now)}`);
              return;
            }
            await shut(page);
            expect((await seen(page)).path === '/board/tech/many', 'the thread closed too');
            await scrollTo(page, '#p1');
            await start(page, '1 /');
            await page.keyboard.press('ArrowRight');
            await at(page, '2 /');
            await page.locator(`${VIEW} [data-media-slide="open"] [data-sensitive]`).waitFor();
            await page.keyboard.press('Escape');
            await shut(page);
            await page.evaluate(() => history.back());
            await until(page, (now) => now.path === '/board/tech', 'back did not leave the thread');
          }
        ],
        [
          `${width} wide: a shown sensitive picture of a post is open, then ${who}: it ${stays ? 'stays' : 'closes'}`,
          async (open) => {
            const state = { covered: 'pic2' };
            const page = await open({ width, state });
            await visit(page);
            await scrollTo(page, '#p6');
            await page.locator('#p6-media button').first().click();
            await page.locator(`${VIEW} [data-media-slide="open"] [data-sensitive]`).waitFor();
            await wait(300);
            expect(!state.asked?.includes('pic2?show=1') && !(await seen(page)).picture, 'shown before the press');
            await uncover(page);
            await elsewhere(page, state, next);
            if (stays) expect((await seen(page)).picture === 'pic2?show=1', 'it went');
            else await shut(page);
          }
        ]
      ]),
      [
        `${width} wide: closed, then a visitor logs in: it opens where it was`,
        async (open) => {
          const state = {};
          const page = await open({ width, me: null, state });
          await visit(page, 'fifty');
          await start(page, '1 / 50');
          for (let i = 2; i <= 7; i += 1) await page.keyboard.press('ArrowRight');
          await at(page, '7 / 50');
          await page.keyboard.press('Escape');
          await shut(page);
          await logIn(page, state, 'ann');
          await start(page, '7 / 50');
        }
      ]
    ])
  ),
  ...Object.fromEntries(
    [390, 1280].flatMap((width) =>
      [
        ['another account', 'ann', 'bob', false],
        ['a log out', 'ann', null, false],
        ['the same account again', 'ann', 'ann', true],
        ['a visitor is logged in elsewhere', null, 'ann', true]
      ].map(([who, me, next, stays]) => [
        `${width} wide${width < 768 ? ', turned upright' : ''}: a shown sensitive picture of a board row is open, then ${who}: it ${stays ? 'stays' : 'closes and is covered again'}`,
        async (open) => {
          const state = { covered: 'pic2', row: 'many' };
          const page = await open({ width, me, state });
          await page.addInitScript(() => localStorage.setItem('boards:view', 'list'));
          await page.goto(`${BASE}/board`);
          await page.locator('a[href="/board/tech"]:visible').first().click();
          await until(page, (now) => now.path === '/board/tech', 'not on the board');
          await openRow(page, width);
          await uncover(page);
          if (width < 768) await turnTo(page, width, 760);
          expect((await seen(page)).picture === 'pic2?show=1', 'not open before the account changes');
          await elsewhere(page, state, next, me === null || next === null);
          expect((await loggedIn(page)) === (next !== null), 'the page shows another login');
          if (stays) {
            expect((await seen(page)).picture === 'pic2?show=1', 'it went');
            return;
          }
          await shut(page);
          expect((await seen(page)).path === '/board/tech', 'the board closed too');
          await openRow(page, width);
          expect(!(await seen(page)).picture, 'the picture has no cover');
          await page.keyboard.press('Escape');
          await shut(page);
          await page.evaluate(() => history.back());
          await until(page, (now) => now.path === '/board', 'back did not leave the board');
        }
      ])
    )
  ),
  'phone back closes only the viewer, then leaves the thread': async (open) => {
    const page = await open();
    await page.goto(`${BASE}/board/tech`);
    await page.locator('#phone-board-list a[href$="/many"]').click();
    await page.locator(BUTTON).waitFor();
    await start(page, '1 /');
    await page.evaluate(() => history.back());
    const now = await until(page, (one) => !one.open, 'still open');
    expect(now.path === '/board/tech/many' && now.on !== 'thread-pictures', `at ${now.path}, focus on ${now.on}`);
    await wait(300);
    await page.evaluate(() => history.back());
    await until(page, (one) => one.path === '/board/tech', 'still in the thread');
  },
  'a picture in a post opens only that post, a turned phone keeps the open one': async (open) => {
    const page = await open();
    await visit(page);
    await page.locator('#p6-media button').first().click();
    await at(page, '1 / 2');
    await swipe(page, 300, 120);
    await at(page, '2 / 2');
    await page.keyboard.press('Escape');
    await until(page, (now) => !now.open, 'still open');
    await scrollTo(page, '#p1');
    await start(page, '1 /');
    await page.keyboard.press('ArrowRight');
    await at(page, '2 /');
    await page.setViewportSize({ width: 844, height: 390 });
    await wait(300);
    const now = await seen(page);
    expect(now.open && now.count?.startsWith('2 /'), `after the turn: ${now.count}`);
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
            await run(async (options) => {
              const page = await open(browser, options);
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
