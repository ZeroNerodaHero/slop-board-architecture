const playwright = require('./browser');
const CLIP = require('./clip');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.parse('2026-12-20T12:00:00Z');
const VIEW = '#chat-picture-view';
const LOCK = 10;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const near = (a, b, by = 1.01) => Math.abs(a - b) <= by;

const sizeOf = (n) => (n % 3 === 0 ? [600, 900] : n % 2 ? [900, 600] : [800, 800]);
const drawing = (n) => {
  const [w, h] = sizeOf(n);
  const hue = (n * 47) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="hsl(${hue} 45% 35%)"/><circle cx="${w * 0.7}" cy="${h * 0.3}" r="90" fill="hsl(${hue + 40} 70% 65%)"/><path d="M0 ${h} L${w * 0.35} ${h * 0.45} L${w * 0.6} ${h * 0.8} L${w * 0.75} ${h * 0.6} L${w} ${h}Z" fill="hsl(${hue + 160} 35% 25%)"/><text x="50%" y="55%" font-family="sans-serif" font-size="120" fill="white" text-anchor="middle">${n}</text></svg>`;
};
const still = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#286"/><circle cx="320" cy="180" r="120" fill="#fc6"/></svg>';

const board = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 1, posts: 12, images: 1, archived: 0, category: 'main', postMax: 2000 };
const image = (n) => ({ id: `pic${n}`, src: `/api/chat-images/pic${n}`, aspect: sizeOf(n)[0] / sizeOf(n)[1] });
const clip = (name) => ({ id: `f-${name}`, kind: 'video', name: `${name}.webm`, size: CLIP.length, src: `/${name}`, videoId: name, posterId: 'still', poster: '/api/chat-images/still', w: 640, h: 360, durationMs: 6000 });
const post = (id, over = {}) => ({ id, text: `post ${id}`, at: NOW + id * 1000, op: id === 1, images: [], audio: null, file: null, reply: null, ...over });
const THREADS = {
  plain: { posts: many(4, (i) => post(i + 1, { images: many(4, (j) => image(i * 4 + j + 1)) })) },
  clips: { posts: [post(1, { images: [image(1)] }), post(2, { file: clip('one') }), post(3, { images: [image(2)] }), post(4, { file: clip('two') }), post(5, { file: clip('three') })] },
  hard: { posts: [post(1, { images: [image(1)] }), post(2, { images: [{ id: 'covered', src: '/api/chat-images/covered', aspect: 1 }] }), post(3, { images: [image(3)] }), post(4, { images: [{ id: 'lost', src: '/api/chat-images/lost', aspect: 1 }] }), post(5, { images: [image(5)] }), post(6, { images: [{ id: 'slow', src: '/api/chat-images/slow', aspect: 1.5 }] })] },
  gone: { posts: many(4, (i) => post(i + 1, { images: [image(i + 1)] })) },
  late: { posts: [post(1, { images: [image(1)] }), post(2, { file: { ...clip('late'), posterId: 'slow', poster: '/api/chat-images/slow' } }), post(3, { images: [image(2)] }), post(4, { images: [image(3)] })] },
  more: { posts: [post(1, { images: [image(1), image(2)] })], hasMoreAfter: true },
  two: { posts: [post(1, { images: [image(1), image(2)] })] }
};
const media = { images: ['pic1', 'pic2', 'pic4'], sizes: { pic1: sizeOf(1), pic2: sizeOf(2), pic4: sizeOf(4) }, video: { id: 'one', poster: 'still', duration_ms: 6000, width: 640, height: 360, bytes: CLIP.length } };
const roomLine = { id: '1000-0', channel: 'general', from: 'fo3', text: 'look', at: NOW, verified: true, oauth_verified: false, groups: [], avatar: null, reactions: [], ...media };
const dmLine = { id: 1000, from: 'fo3', to: 'ann', text: 'look', at: NOW, reply: null, ...media };
const person = { name: 'fo3', bio: '', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true, followed_at: '2026-12-01T00:00:00Z', mutual: true };
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'fo3'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms: { kick: true, ban: true, channels: true }, roles: [], favorite: false, tab_title: null, pins: { general: [] }, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };

const pinned = many(3, (i) => ({ ...roomLine, id: `${1000 + i}-0`, text: `pinned ${i}`, images: [], sizes: {}, video: null }));

function answer(p, after, { gone, pins }) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  const thread = p.match(/\/threads\/(\w+)$/)?.[1];
  if (thread === 'more' && after) return { board, thread: { subject: thread, archived: false, closed: false, posts: [post(2, { images: [image(3)] })], hasMoreAfter: false } };
  if (THREADS[thread]) {
    const { posts, ...rest } = THREADS[thread];
    return { board, thread: { subject: thread, archived: false, closed: false, hasMoreAfter: false, ...rest, posts: posts.filter(({ id }) => !gone.has(id)) } };
  }
  if (p === '/api/boards') return { boards: [board], totals: board, at: NOW };
  if (p === '/api/board-threads') return { boards: [{ slug: 'tech', threads: [], next: null }] };
  if (p.endsWith('/threads')) return { board, threads: [], next: null };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/groups') return [group];
  if (p === '/api/groups/club') return { ...room, pins: { general: pins.filter(({ id }) => !gone.has(id)).map(({ id }) => id) }, roster: members.filter(({ name }) => !gone.has(name)) };
  if (p === '/api/groups/club/messages') return { general: [roomLine] };
  if (p === '/api/groups/club/members') return { members: members.filter(({ name }) => !gone.has(name)), next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: pins.filter(({ id }) => !gone.has(id)) };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/following') return [person];
  if (p === '/api/dms') return [{ ...person, id: 'd1', last: dmLine, unread: 0 }];
  if (p === '/api/dm/fo3') return { name: 'fo3', friends: true, lines: [dmLine] };
  if (p === '/api/explore') return { yours: [group], discover: [], groups_per_owner: 3 };
  if (p === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p.endsWith('/rt/ticket')) return { ticket: 'a'.repeat(32), ttl: 30 };
  if (p === '/api/people') return [];
  return undefined;
}

async function open(browser, { width = 390, height = 844, touch = true, motion = 'no-preference', pins = [] } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1, serviceWorkers: 'block', reducedMotion: motion });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: 'dark' }));
  });
  const net = { clips: 0, later: false, slow: () => undefined, gone: new Set(), pins, live: new Set() };
  net.tell = (id, frame) => {
    net.gone.add(id);
    for (const ws of net.live) ws.send(JSON.stringify(frame));
  };
  await context.routeWebSocket(/.*/, (ws) => {
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (frame.type === 'sub') net.live.add(ws);
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
  });
  const slow = new Promise((done) => (net.slow = done));
  const later = new Promise((done) => (net.later = done));
  await context.route((url) => url.origin !== new URL(BASE).origin, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const ask = route.request();
    const url = new URL(ask.url());
    const p = url.pathname;
    const say = (options) => route.fulfill(options).catch(() => undefined);
    if (p.startsWith('/api/chat-videos/')) {
      net.clips += 1;
      const [, from = 0, to = CLIP.length - 1] = /bytes=(\d+)-(\d+)?/.exec(ask.headers().range || '') ?? [];
      const part = CLIP.subarray(Number(from), Number(to || CLIP.length - 1) + 1);
      return say({ status: 206, headers: { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${Number(from) + part.length - 1}/${CLIP.length}` }, body: part });
    }
    const name = p.match(/^\/api\/chat-images\/(\w+)$/)?.[1];
    if (name === 'covered' && !url.searchParams.has('show')) return say({ status: 409, contentType: 'application/json', body: '{"error":"sensitive"}' });
    if (name === 'lost') return say({ status: 404, contentType: 'application/json', body: '{"error":"none"}' });
    if (name === 'slow' && !url.searchParams.has('thumb')) await slow;
    if (name) return say({ status: 200, contentType: 'image/svg+xml', headers: { 'cache-control': 'public, max-age=600' }, body: name === 'still' ? still : drawing(Number(name.match(/\d+/)?.[0] ?? 7)) });
    const after = Number(url.searchParams.get('after') || 0);
    if (after) await later;
    const body = answer(p, after, net);
    return say({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.net = net;
  page.finger = await fingerOf(page, browser.browserType().name() === 'chromium' && touch);
  return page;
}

async function fingerOf(page, real) {
  let at = null;
  if (real) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    const timed = (type, timestamp, ...points) => cdp.send('Input.dispatchTouchEvent', { type, timestamp, touchPoints: points.map((x) => ({ x, y: 400, id: 0 })) });
    return {
      down: (x, y = 400) => send('touchStart', (at = [x, y])),
      move: (x, y = at[1]) => send('touchMove', (at = [x, y])),
      up: () => send('touchEnd'),
      flick: async (from, to) => {
        const now = Date.now() / 1000;
        await timed('touchStart', now, from);
        await timed('touchMove', now + 0.03, to);
        await timed('touchEnd', now + 0.04);
      },
      second: async (x, y) => {
        await send('touchStart', at, [x, y]);
        await send('touchMove', [at[0] - 60, at[1]], [x + 60, y]);
        await send('touchEnd');
      }
    };
  }
  const send = (type, x, y, more = [], time = 0) =>
    page.evaluate(
      ([type, x, y, more, time]) => {
        if (type === 'touchstart' && !more.length) window.touched = document.elementFromPoint(x, y);
        const touches = [[x, y], ...more].map(([clientX, clientY], identifier) => ({ identifier, target: window.touched, clientX, clientY }));
        if (type === 'touchstart' && !more.length && !window.touched.closest('[data-media-controls]')) window.touched.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: x, clientY: y }));
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : touches });
        Object.defineProperty(event, 'changedTouches', { value: touches });
        if (time) Object.defineProperty(event, 'timeStamp', { value: time });
        window.touched.dispatchEvent(event);
      },
      [type, x, y, more, time]
    );
  return {
    down: (x, y = 400) => send('touchstart', ...(at = [x, y])),
    move: (x, y = at[1]) => send('touchmove', ...(at = [x, y])),
    up: () => send('touchend', ...at),
    flick: async (from, to) => {
      await send('touchstart', from, 400, [], 1000);
      await send('touchmove', to, 400, [], 1030);
      await send('touchend', to, 400, [], 1040);
    },
    second: async (x, y) => {
      await send('touchstart', ...at, [[x, y]]);
      await send('touchmove', at[0] - 60, at[1], [[x + 60, y]]);
      await send('touchend', ...at);
    }
  };
}

const go = async (page, path) => {
  await page.goto(`${BASE}${path}`);
  await page.waitForFunction(() => document.querySelector('main, #page'));
};
const seen = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const at = el?.getBoundingClientRect();
      return at && { left: at.left, right: at.right, top: at.top, width: at.width, height: at.height };
    };
    const slide = (el) => {
      const what = el.querySelector('[data-sensitive]') ? 'sensitive' : el.querySelector('[data-media-gone]') ? 'gone' : el.querySelector('[data-media-play], video') ? 'video' : 'picture';
      const inner = [...el.children].find((one) => !one.matches('[data-window-shade], .h-\\[var\\(--strip\\)\\]'));
      const img = el.querySelector('img:not([data-media-waits] img)');
      return { what, open: el.dataset.mediaSlide === 'open', waits: !!el.querySelector('[data-media-waits]') || (!!inner && getComputedStyle(inner).visibility === 'hidden'), play: !!el.querySelector('[data-media-play]'), src: img?.getAttribute('src')?.split('/').pop().split('?')[0] ?? null, frame: box(el), ...box(inner) };
    };
    const track = document.querySelector('[data-media-track]');
    const video = document.querySelector('#chat-picture-view video');
    const cover = document.querySelector('[data-media-slide="open"] [data-media-cover]');
    return {
      up: !!document.querySelector('#chat-picture-view'),
      count: document.querySelector('#chat-picture-count')?.textContent ?? null,
      slides: [...document.querySelectorAll('[data-media-slide]')].map(slide),
      videos: document.querySelectorAll('#chat-picture-view video').length,
      paused: video?.paused ?? null,
      covered: !!cover && getComputedStyle(cover).visibility === 'visible',
      moved: track?.style.transform ?? null,
      hint: track?.style.willChange ?? null,
      runs: track?.getAnimations().length ?? 0,
      sheet: !!document.querySelector('[data-drawer-open]'),
      path: location.pathname
    };
  });
const until = async (page, good, what, ms = 8000) => {
  let now;
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) {
    now = await seen(page);
    if (good(now)) return now;
  }
  throw new Error(`never ${what}: ${JSON.stringify(now)}`);
};
const openOf = (now) => now.slides.find((slide) => slide.open);
const sides = (now) => {
  const at = now.slides.findIndex((slide) => slide.open);
  return [now.slides[at - 1], now.slides[at], now.slides[at + 1]];
};
const isStill = (now) => now.moved === '' && now.runs === 0 && now.hint === '';
const at = (page, count) => until(page, (now) => now.count === count && isStill(now) && !openOf(now)?.waits, `at rest at ${count}`);
const ready = (page) => until(page, (now) => now.slides.length > 1 && now.slides.every((slide) => !slide.waits && slide.width > 0), 'ready');
const pictures = async (page, name, count) => {
  await go(page, `/board/tech/${name}`);
  await page.locator('#thread-pictures').click();
  await at(page, count);
};
const drag = async (page, from, to, { steps = 6, every = 12, y } = {}) => {
  await page.finger.down(from, y);
  for (let i = 1; i <= steps; i += 1) {
    await wait(every);
    await page.finger.move(from + ((to - from) * i) / steps);
  }
};
const swipe = async (page, from, to, how) => {
  await drag(page, from, to, how);
  await page.finger.up();
};
const shoot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name.replace(/\W+/g, '-')}.png` });
};
const settled = async (page) => {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  return seen(page);
};

const halfway = async (page, name) => {
  const before = await ready(page);
  const { width } = page.viewportSize();
  const still = openOf(before);
  await shoot(page, `${name}-before`);
  for (const sign of [-1, 1]) {
    const [from, by] = [sign < 0 ? width * 0.8 : width * 0.2, sign * Math.round(width / 2)];
    await drag(page, from, from + by, { y: page.viewportSize().height * 0.45 });
    const now = await settled(page);
    const [prev, one, next] = sides(now);
    const beside = sign < 0 ? next : prev;
    expect(near(one.left - still.left, by - sign * LOCK), `the picture went ${one.left - still.left} for a finger that went ${by}`);
    expect(beside && beside.left < width && beside.right > 0, `nothing of the ${sign < 0 ? 'next' : 'previous'} one is seen: ${JSON.stringify(now.slides)}`);
    expect(near(beside.frame.left - one.frame.left, -sign * (Math.round(width * 0.97) + 2)), 'the gap');
    expect(now.hint === 'transform' && now.slides.length <= 3, 'hint or number of slides');
    expect(now.count === before.count, 'the count changed before the finger was lifted');
    await shoot(page, `${name}-${sign < 0 ? 'next' : 'previous'}`);
    await page.finger.move(from + sign * 20);
    await page.finger.move(from + sign * 12);
    await wait(150);
    await page.finger.up();
    const back = await at(page, before.count);
    expect(near(openOf(back).left, still.left, 0.1), 'not back in its place');
  }
  return before;
};
const steps = async (page) => {
  const before = await ready(page);
  const { width, height } = page.viewportSize();
  const [, , next] = sides(before);
  await page.evaluate(() => (document.querySelector('[data-media-slide="open"]').nextElementSibling.mine = true));
  await swipe(page, width * 0.8, width * 0.3, { y: height * 0.45 });
  const landed = await until(page, (now) => now.count !== before.count && isStill(now), 'on the next one');
  const one = openOf(landed);
  expect(one.what === next.what && one.src === next.src, `${JSON.stringify(one)} is not ${JSON.stringify(next)}`);
  expect(near(one.width, next.width, 0.1) && near(one.top, next.top, 0.1), `it changed its size or place: ${JSON.stringify([next, one])}`);
  expect(await page.evaluate(() => document.querySelector('[data-media-slide="open"]').mine === true), 'the neighbour was drawn anew');
  await swipe(page, width * 0.3, width * 0.8, { y: height * 0.45 });
  await at(page, before.count);
};
const pulledAway = async (page, count, away) => {
  await page.locator(VIEW).press('ArrowRight');
  const rest = openOf(await at(page, '2 / 4'));
  for (const [to, lands] of [
    [285, count],
    [120, `3 / ${count.split('/ ')[1]}`]
  ]) {
    await page.finger.down(300);
    for (const x of [280, 250, 230]) await page.finger.move(x);
    if (to === 285) await away();
    expect((await settled(page)).moved !== '', 'the pull ended before the finger left');
    await page.finger.move(to);
    await wait(150);
    await page.finger.up();
    const now = await at(page, lands);
    expect(near(openOf(now).frame.left, rest.frame.left, 0.1), `it rests ${openOf(now).frame.left - rest.frame.left} px off`);
  }
  await swipe(page, 130, 320);
  await until(page, (now) => now.count === count && isStill(now), 'back again');
};
const leftOf = (page, id) => page.evaluate((id) => document.querySelector(id).getBoundingClientRect().left, id);
const topOf = (page, id) => page.evaluate((id) => document.querySelector(id).getBoundingClientRect().top, id);
const reaches = async (read, good, what) => {
  let now;
  for (const end = Date.now() + 5000; Date.now() < end; await wait(20)) if (good((now = await read()))) return;
  throw new Error(`never ${what}: ${now}`);
};
const middle = async (page, what) => {
  const box = await page.locator(what).first().boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
};

const SIZES = { '320 wide': [320, 640], '390 wide': [390, 844], '430 wide': [430, 932], 'on its side': [844, 390], 'a tablet': [820, 1180] };
const CHATS = {
  'a post of a thread': async (page) => {
    await go(page, '/board/tech/plain');
    await page.locator('#p1-media button').first().click();
  },
  'the pictures button': async (page) => {
    await go(page, '/board/tech/plain');
    await page.locator('#thread-pictures').click();
  },
  'a group': async (page) => {
    await go(page, '/groups/club');
    await page.locator('button[aria-label^="open image"]').first().click();
  },
  'a private chat': async (page) => {
    await go(page, '/boards');
    await page.locator('#user-drawer-open').click();
    await page.locator('#friend-fo3').click();
    await page.locator('#friend-chat-log button[aria-label^="open image"]').first().click();
  }
};

const TESTS = {
  ...Object.fromEntries(
    Object.entries(SIZES).map(([name, [width, height]]) => [
      `${name}: halfway both are seen, both ways, and a step keeps the size`,
      async (open) => {
        const page = await open({ width, height });
        await go(page, '/board/tech/plain');
        await page.locator('#p1-media button').nth(1).click();
        await at(page, '2 / 4');
        await halfway(page, name);
        await steps(page);
      }
    ])
  ),
  ...Object.fromEntries(
    Object.entries(CHATS).map(([name, start]) => [
      `${name}: follows and steps`,
      async (open) => {
        const page = await open();
        await start(page);
        const first = await until(page, (now) => now.count?.startsWith('1 /'), 'open');
        await ready(page);
        if (sides(first)[0]) await halfway(page, name);
        await steps(page);
      }
    ])
  ),
  'a swipe too short comes back, a slow long one and a quick short one go on': async (open) => {
    const page = await open();
    await pictures(page, 'plain', '1 / 16');
    await ready(page);
    await swipe(page, 300, 262, { every: 60 });
    await wait(600);
    await at(page, '1 / 16');
    await swipe(page, 300, 240, { every: 80 });
    await at(page, '2 / 16');
    await page.finger.flick(300, 266);
    await at(page, '3 / 16');
  },
  'ten quick swipes are ten steps, never more than three pictures': async (open) => {
    const page = await open();
    await pictures(page, 'plain', '1 / 16');
    await ready(page);
    await page.evaluate(() => {
      window.most = 0;
      new MutationObserver(() => (window.most = Math.max(window.most, document.querySelectorAll('[data-media-slide]').length))).observe(document.querySelector('[data-media-track]'), { childList: true, subtree: true });
    });
    for (let i = 0; i < 10; i += 1) {
      await swipe(page, 320, 180, { steps: 3, every: 8 });
      expect((await seen(page)).count === `${i + 2} / 16`, `swipe ${i + 1} is at ${(await seen(page)).count}`);
    }
    await at(page, '11 / 16');
    for (let i = 0; i < 4; i += 1) await swipe(page, 80, 220, { steps: 3, every: 8 });
    await at(page, '7 / 16');
    expect((await page.evaluate(() => window.most)) <= 3, 'more than three');
  },
  'a finger catches the glide, holds it and lets it go on': async (open) => {
    const page = await open();
    await pictures(page, 'plain', '1 / 16');
    await ready(page);
    await swipe(page, 320, 200, { steps: 3, every: 10 });
    await page.finger.down(200);
    await page.evaluate(() => (window.pressed = 0) || document.addEventListener('click', () => (window.pressed += 1), true));
    const caught = await settled(page);
    const later = await settled(page);
    expect(caught.runs === 0 && openOf(caught).frame.left === openOf(later).frame.left, 'it moved under a still finger');
    expect(caught.count === '2 / 16', `at ${caught.count}`);
    await page.finger.up();
    await at(page, '2 / 16');
    expect((await page.evaluate(() => window.pressed)) === 0, 'the tap pressed what was under it');
  },
  'only the transform of one element changes while the finger moves': async (open) => {
    const page = await open();
    await pictures(page, 'plain', '1 / 16');
    await ready(page);
    await drag(page, 320, 280);
    await page.evaluate(() => {
      window.changes = [];
      new MutationObserver((all) => window.changes.push(...all.map((one) => `${one.type} ${one.attributeName} ${one.target.dataset?.mediaTrack === ''}`))).observe(document.querySelector('#chat-picture-view'), { attributes: true, childList: true, subtree: true, characterData: true });
    });
    for (let x = 270; x > 100; x -= 10) await page.finger.move(x);
    await settled(page);
    const changes = await page.evaluate(() => window.changes);
    expect(changes.length > 0 && changes.every((one) => one === 'attributes style true'), `changed: ${[...new Set(changes)]}`);
    await page.finger.up();
    await at(page, '2 / 16');
  },
  'a video beside is its thumbnail: no video element, no file asked for': async (open) => {
    const page = await open();
    await pictures(page, 'clips', '1 / 5');
    const before = await until(page, (now) => sides(now)[2]?.src === 'still', 'a thumbnail');
    expect(sides(before)[2].play && !before.videos, 'no play mark, or a video');
    await drag(page, 320, 130);
    const half = await settled(page);
    expect(sides(half)[2].left < 390 && !half.videos && page.net.clips === 0, `a video for a neighbour: ${half.videos}, ${page.net.clips} asked`);
    await shoot(page, 'video neighbour');
    await page.evaluate(() => {
      window.bare = 0;
      const look = () => {
        const video = document.querySelector('#chat-video-view');
        const cover = document.querySelector('[data-media-slide="open"] [data-media-cover]');
        if (video && video.currentTime === 0 && (!cover || getComputedStyle(cover).visibility !== 'visible') && !window.shown) window.bare += 1;
        if (video?.currentTime > 0) window.shown = true;
        requestAnimationFrame(look);
      };
      look();
    });
    await page.finger.up();
    const plays = await until(page, (now) => now.count === '2 / 5' && now.videos === 1 && now.paused === false && !now.covered, 'playing');
    const [slide] = [openOf(plays)];
    expect(near(slide.width, sides(before)[2].width, 0.1) && near(slide.top, sides(before)[2].top, 0.1), 'the video is not where its thumbnail was');
    expect((await page.evaluate(() => window.bare)) <= 1, 'the thumbnail left before the first frame');
  },
  'an open video rests while the finger pulls it, goes on when it comes back, and is gone after a step': async (open) => {
    const page = await open();
    await pictures(page, 'clips', '1 / 5');
    await ready(page);
    await swipe(page, 320, 130);
    await until(page, (now) => now.count === '2 / 5' && now.paused === false, 'playing');
    await drag(page, 320, 250, { y: 300 });
    await until(page, (now) => now.paused === true, 'paused');
    await page.finger.move(300);
    await wait(120);
    await page.finger.up();
    await until(page, (now) => now.count === '2 / 5' && now.paused === false && isStill(now), 'playing again');
    await swipe(page, 320, 130, { y: 300 });
    const gone = await at(page, '3 / 5');
    expect(gone.videos === 0 && sides(gone)[0].play, 'the video is still there');
    await swipe(page, 320, 130);
    await until(page, (now) => now.count === '4 / 5' && now.videos === 1 && now.paused === false, 'the second video');
    await swipe(page, 320, 130, { y: 300 });
    const third = await until(page, (now) => now.count === '5 / 5' && isStill(now) && now.paused === false, 'the third video');
    expect(third.videos === 1, 'two videos');
  },
  'the controls of a video do not swipe': async (open) => {
    const page = await open();
    await pictures(page, 'clips', '1 / 5');
    await ready(page);
    await swipe(page, 320, 130);
    await until(page, (now) => now.videos === 1 && isStill(now), 'the video');
    const bar = await page.locator('[data-media-controls]').boundingBox();
    await drag(page, bar.x + bar.width * 0.7, bar.x + bar.width * 0.3, { y: bar.y + bar.height / 2 });
    const now = await settled(page);
    expect(now.moved === '' && now.count === '2 / 5', 'the picture moved with the slider');
    await page.finger.up();
    await at(page, '2 / 5');
  },
  'a sensitive neighbour is covered in every frame, one that is gone says so, one on its way has its size': async (open) => {
    const page = await open();
    await pictures(page, 'hard', '1 / 6');
    const first = await until(page, (now) => sides(now)[2]?.what === 'sensitive', 'covered');
    expect(first.slides.length === 2, 'three at the first');
    await page.evaluate(() => {
      window.leaked = 0;
      const look = () => {
        for (const img of document.querySelectorAll('#chat-picture-view [data-media-slide] img')) if (/covered/.test(img.src) && img.naturalWidth > 0) window.leaked += 1;
        requestAnimationFrame(look);
      };
      look();
    });
    await drag(page, 380, 60);
    const half = await settled(page);
    expect(sides(half)[2].left < 390, 'the cover is not seen');
    await shoot(page, 'sensitive neighbour');
    await page.finger.up();
    const cover = await at(page, '2 / 6');
    expect(openOf(cover).what === 'sensitive', 'no cover');
    await swipe(page, 320, 130);
    await at(page, '3 / 6');
    await until(page, (now) => sides(now)[2]?.what === 'gone' && sides(now)[0]?.what === 'sensitive', 'gone');
    expect((await page.evaluate(() => window.leaked)) === 0, 'the picture under the cover was there');
    await swipe(page, 320, 130);
    await at(page, '4 / 6');
    await swipe(page, 320, 130);
    const five = await at(page, '5 / 6');
    const [, , late] = sides(five);
    expect(late.waits && near(late.width / late.height, 1.5, 0.01), `the one on its way: ${JSON.stringify(late)}`);
    await swipe(page, 320, 130);
    await until(page, (now) => now.count === '6 / 6' && isStill(now), 'on the one on its way');
    page.net.slow();
    const there = await until(page, (now) => !openOf(now).waits, 'loaded');
    expect(near(openOf(there).width, late.width, 0.1) && near(openOf(there).height, late.height, 0.6), 'it changed its size');
    await swipe(page, 130, 320);
    await swipe(page, 130, 320);
    await swipe(page, 130, 320);
    await swipe(page, 130, 320);
    await at(page, '2 / 6');
    await page.getByRole('button', { name: 'show sensitive picture' }).click();
    await until(page, (now) => openOf(now).src === 'covered' && openOf(now).width > 0, 'shown');
  },
  'the first and the last give way a little and come back': async (open) => {
    const page = await open();
    await pictures(page, 'plain', '1 / 16');
    const still = openOf(await ready(page));
    await drag(page, 100, 340);
    const pulled = openOf(await settled(page)).left - still.left;
    expect(pulled > 20 && pulled < 110, `the first one went ${pulled}`);
    await page.finger.up();
    await wait(100);
    expect(near(openOf(await at(page, '1 / 16')).left, still.left, 0.1), 'not back');
    await page.locator('#chat-picture-view').press('ArrowRight');
    await at(page, '2 / 16');
    await swipe(page, 130, 320);
    await at(page, '1 / 16');
  },
  'more pictures come when the last one is pulled': async (open) => {
    const page = await open();
    await pictures(page, 'more', '1 / 2+');
    await ready(page);
    await swipe(page, 320, 130);
    await until(page, (now) => now.count === '2 / 2+' && isStill(now), 'at the last');
    await swipe(page, 320, 130);
    await until(page, (now) => now.count === '2 / 2+' && isStill(now), 'back at the last');
    page.net.later();
    await until(page, (now) => now.count === '3 / 3' && isStill(now), 'on the new one');
  },
  'a picture whose post is deleted under the finger rests in its place, and the swipes go on': async (open) => {
    const page = await open();
    await pictures(page, 'gone', '1 / 4');
    await ready(page);
    await pulledAway(page, '2 / 3', async () => {
      page.net.tell(2, { type: 'board_post_removed', board: 'tech', slug: 'gone', postId: 2, images: 1 });
      await until(page, (now) => now.count === '2 / 3', 'one less');
    });
  },
  'a video whose still comes under the finger rests in its place, and the swipes go on': async (open) => {
    const page = await open();
    await pictures(page, 'late', '1 / 4');
    await pulledAway(page, '2 / 4', async () => {
      expect((await seen(page)).videos === 0, 'the video is there before its still');
      page.net.slow();
      await until(page, (now) => now.videos === 1, 'the video');
    });
  },
  'the channels and members of a group follow the finger on when the row under the finger goes': async (open) => {
    const page = await open({ pins: pinned });
    await go(page, '/groups/club');
    const left = () => leftOf(page, '#group-drawer');
    await page.locator('#group-drawer-open').click();
    await reaches(left, (x) => x === 0, 'open');
    const [x, y] = await middle(page, '#group-drawer [data-member="fo3"]');
    await page.finger.down(x, y);
    for (const by of [20, 40, 60]) await page.finger.move(x - by, y);
    page.net.tell('fo3', { type: 'group', group: 'club', what: 'left', who: 'fo3', by: 'leave', members: 1 });
    await page.locator('#group-drawer [data-member="fo3"]').waitFor({ state: 'detached' });
    expect(near(await left(), -60), `the drawer is at ${await left()} for a finger that went 60`);
    await page.finger.move(x - 40, y);
    await reaches(left, (now) => near(now, -40), 'under the finger');
    await page.finger.move(x - 30, y);
    await wait(150);
    await page.finger.up();
    await reaches(left, (now) => now === 0, 'open again');
    await page.finger.down(300, 700);
    for (const to of [250, 150, 60, 20]) await page.finger.move(to, 700);
    await page.finger.up();
    await reaches(() => seen(page), (now) => !now.sheet, 'closed');
  },
  'the pinned messages follow the finger on when the one under the finger is unpinned': async (open) => {
    const page = await open({ pins: pinned });
    await go(page, '/groups/club');
    const top = () => topOf(page, '#pin-sheet');
    await page.locator('#pin-sheet-open').click();
    await page.locator('#pin-sheet-list li').nth(2).waitFor();
    const rest = await page.evaluate(() => document.querySelector('#pin-sheet').parentElement.getBoundingClientRect().top);
    await reaches(top, (now) => now === rest, 'down');
    const [px, py] = await middle(page, '#pin-sheet-list li:nth-child(2)');
    await page.finger.down(px, py);
    for (const by of [20, 30, 40]) await page.finger.move(px, py - by);
    page.net.tell('1001-0', { type: 'group', group: 'club', what: 'unpin', channel: 'general', id: '1001-0' });
    await page.locator('#pin-sheet-list [data-id="1001-0"]').waitFor({ state: 'detached' });
    await page.finger.move(px, py - 20);
    await reaches(top, (now) => near(now - rest, -20), 'under the finger again');
    await wait(150);
    await page.finger.up();
    await reaches(top, (now) => now === rest, 'back in its place');
  },
  'the channels and members of a group go back to their place when a second finger comes down': async (open) => {
    const page = await open();
    await go(page, '/groups/club');
    const left = () => leftOf(page, '#group-drawer');
    await page.locator('#group-drawer-open').click();
    await reaches(left, (x) => x === 0, 'open');
    await page.finger.down(300, 700);
    for (const to of [280, 260, 220]) await page.finger.move(to, 700);
    await reaches(left, (x) => near(x, -80), 'under the finger');
    await page.finger.second(220, 500);
    await reaches(left, (x) => x === 0, 'back in its place');
    expect((await seen(page)).sheet, 'two fingers closed it');
  },
  'the pinned messages go back to their place when a second finger comes down': async (open) => {
    const page = await open({ pins: pinned });
    await go(page, '/groups/club');
    const top = () => topOf(page, '#pin-sheet');
    await page.locator('#pin-sheet-open').click();
    await page.locator('#pin-sheet-list li').nth(2).waitFor();
    const rest = await page.evaluate(() => document.querySelector('#pin-sheet').parentElement.getBoundingClientRect().top);
    await reaches(top, (now) => now === rest, 'down');
    const [x, y] = await middle(page, '#pin-sheet-handle');
    await page.finger.down(x, y);
    for (const by of [20, 30, 40]) await page.finger.move(x, y - by);
    await reaches(top, (now) => near(now - rest, -40), 'under the finger');
    await page.finger.second(x, y - 80);
    await reaches(top, (now) => now === rest, 'back in its place');
  },
  'two in a round show each other on both sides': async (open) => {
    const page = await open();
    await go(page, '/board/tech/two');
    await page.locator('#p1-media button').first().click();
    await at(page, '1 / 2');
    const now = await ready(page);
    expect(now.slides.map((slide) => slide.src).join() === 'pic2,pic1,pic2', now.slides.map((slide) => slide.src).join());
    await halfway(page, 'two');
    await swipe(page, 130, 320);
    await at(page, '2 / 2');
    await swipe(page, 130, 320);
    await at(page, '1 / 2');
  },
  'from the edge it is a swipe and not back, a tap beside closes, up and down and two fingers do nothing': async (open) => {
    const page = await open();
    await pictures(page, 'plain', '1 / 16');
    await ready(page);
    await page.locator('#chat-picture-view').press('ArrowRight');
    await at(page, '2 / 16');
    await swipe(page, 4, 200);
    const now = await at(page, '1 / 16');
    expect(now.path === '/board/tech/plain' && !now.sheet, `the page got it: ${now.path}`);
    await page.finger.down(200, 300);
    for (let y = 310; y < 480; y += 20) await page.finger.move(202, y);
    expect((await settled(page)).moved === '', 'it moved for a finger that goes down');
    await page.finger.up();
    await page.finger.down(200, 300);
    await page.finger.second(250, 500);
    await wait(100);
    expect((await seen(page)).count === '1 / 16', 'two fingers made a step');
    await page.evaluate(() => (window.scrollTo(0, 0), undefined));
    await page.finger.down(8, 700);
    await page.finger.up();
    await until(page, (one) => !one.up, 'closed');
  },
  'reduced motion: it follows and lands with no glide': async (open) => {
    const page = await open({ motion: 'reduce' });
    await pictures(page, 'plain', '1 / 16');
    const still = openOf(await ready(page));
    await page.evaluate(() => {
      const play = Element.prototype.animate;
      Element.prototype.animate = function (...how) {
        window.glides = (window.glides ?? 0) + (this.dataset.mediaTrack === '' ? 1 : 0);
        return play.apply(this, how);
      };
    });
    await drag(page, 320, 130);
    expect(near(openOf(await settled(page)).left - still.left, -190 + LOCK), 'it does not follow');
    await page.finger.up();
    const now = await settled(page);
    expect(now.count === '2 / 16' && isStill(now) && !(await page.evaluate(() => window.glides)), 'a glide');
  },
  'a turned phone in the middle of a swipe rests on one picture': async (open) => {
    const page = await open();
    await pictures(page, 'plain', '1 / 16');
    await ready(page);
    await drag(page, 320, 200);
    await page.setViewportSize({ width: 844, height: 390 });
    const now = await until(page, (one) => isStill(one) && near(openOf(one).frame.left, 0, 0.1), 'at rest');
    await page.finger.up();
    expect(now.count === '1 / 16', now.count);
    await swipe(page, 600, 300, { y: 180 });
    await at(page, '2 / 16');
  },
  'the first touch of a computer already pulls the picture, and nothing is laid out around it before': async (open) => {
    const page = await open({ width: 1280, height: 800, touch: false });
    await pictures(page, 'plain', '1 / 16');
    const boxes = () => page.evaluate(() => ['track', 'slide'].map((name) => getComputedStyle(document.querySelector(`[data-media-${name}]`)).display).join());
    expect((await boxes()) === 'contents,contents', await boxes());
    const still = openOf(await seen(page));
    await drag(page, 900, 400);
    const now = await settled(page);
    const [, one, next] = sides(now);
    expect(near(one.top, still.top) && near(one.width, still.width) && near(one.left - still.left, -500 + LOCK), `it was at ${still.left}, ${still.width} wide, and is at ${one.left}, ${one.width} wide`);
    expect(next.left - still.left > 700 && next.left < 1280, `the next one is at ${next.left}`);
    await page.finger.up();
    await at(page, '2 / 16');
  },
  'a computer has no neighbours and steps at once': async (open) => {
    const page = await open({ width: 1280, height: 800, touch: false });
    await pictures(page, 'plain', '1 / 16');
    for (const [press, count] of [['ArrowRight', '2 / 16'], ['ArrowRight', '3 / 16'], ['ArrowLeft', '2 / 16']]) {
      await page.keyboard.press(press);
      const now = await settled(page);
      expect(now.count === count && isStill(now) && now.slides.length === 1, `${now.count}, ${now.slides.length} slides, ${now.moved}`);
    }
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
          const errors = [];
          try {
            await run(async (options) => {
              const page = await open(browser, options);
              page.on('pageerror', (e) => e.message.includes('access control checks') || errors.push(e.message));
              pages.push(page);
              return page;
            });
            expect(!errors.length, `errors on the page: ${errors}`);
            console.log(`PASS  ${engine}: ${name}`);
          } catch (e) {
            failed += 1;
            if (SHOTS) await pages[0]?.screenshot({ path: `${SHOTS}/red-${engine}-${name.replace(/\W+/g, '-').slice(0, 40)}.png` }).catch(() => undefined);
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
