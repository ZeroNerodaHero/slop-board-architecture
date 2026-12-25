const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const ID = '00000000-0000-0000-0000-000000000001';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const WEBM = Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAIhEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggElTbuMU6uEHFO7a1OsggIL7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjIuMTIuMTAyV0GNTGF2ZjYyLjEyLjEwMkSJiEB5AAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYhvh1TmET/ISJyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAvrwgDgkLCBQLqBQJqBAlWwhFW5gQESVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjIuMTIuMTAyc3PWY8CLY8WIb4dU5hE/yEhnyKFFo4dFTkNPREVSRIeUTGF2YzYyLjI4LjEwMiBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjQwMDAwMDAwMAAfQ7Z14OeBAKPDgQAAgJADAJ0BKkAAQAAARwiFhYiFhIgCAgJ1qgP4AgboQVwx0hMAVVgA/vtfV/+FNfCmvhTX/Cmv/TSPGkeNI+U0AKOWgQDIANEBAAEQEAAYABhYL/QACI6AABxTu2uRu4+zgQC3iveBAfGCAabwgQM=', 'base64');
const image = (name) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from(name)]) });
const VIDEO = { name: 'clip.webm', mimeType: 'video/webm', buffer: WEBM };
const PDF = { name: 'paper.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') };
const DESK = { viewport: { width: 1280, height: 800 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const post = (id, over) => ({ id, text: `line ${id}`, at: 1765000000000 + id * 60000, op: id === 1, images: [], audio: null, file: null, reply: null, ...over });
const GROUP = { name: 'slop', slug: 'slop', title: 'slop', tag: 100, badge: 'slop', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 1, mine: true, made_by: 'otto', created_at: 1, score: 1, channels: [{ name: 'general', about: '', home: true, can_delete: false }], muted: [] };
const MEMBERS = [{ name: 'otto', owner: true, avatar: null, joined: 1, roles: [], timeout: null }];
const ROOM = { ...GROUP, owner: true, owner_role: 'owner', perms: {}, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: MEMBERS, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const ANSWERS = {
  '/api/me': { id: ID, name: 'otto', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/config/turnstile': { enabled: false, siteKey: null },
  '/api/notifications': { settings: {}, items: [] },
  '/api/explore': { yours: [], discover: [], groups_per_owner: 3 },
  '/api/boards': { boards: [BOARD], totals: BOARD, at: 1 },
  '/api/board-threads': { boards: [{ slug: 'random', threads: [], next: null }] },
  '/api/me/board-filters': { words: [] },
  '/api/feed': { posts: [] },
  '/api/boards/random/threads': { board: BOARD, threads: [], next: null },
  '/api/boards/random/threads/hello': { board: BOARD, thread: { subject: 'hello', archived: false, closed: false, posts: [post(1), post(2)], hasMoreAfter: false } },
  '/api/groups': [GROUP],
  '/api/groups/slop': ROOM,
  '/api/groups/slop/messages': { general: [] },
  '/api/groups/slop/members': MEMBERS,
  '/api/groups/slop/emotes': { emotes: [], max: 50, manage: false },
  '/api/following': [],
  '/api/search': [],
  '/api/dms': []
};
const PLACES = {
  reply: { path: '/board/random/hello', row: '#reply-tray', ready: '#reply-text', file: '#reply-image-file' },
  thread: { path: '/board/random', row: '#thread-tray', ready: '#board-new-thread', file: '#thread-image-file', clip: '#thread-video-file', doc: '#thread-doc-file' },
  chat: { path: '/groups/slop', row: '#chat-picture-panel', ready: '#chat-text', file: '#chat-picture-file' }
};
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const same = (got, want, what) => expect(got.join() === want.join(), `${what}: ${got.join(' ')}, not ${want.join(' ')}`);

async function open(browser, view, place) {
  const context = await browser.newContext({ ...view, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    localStorage.setItem('nick', JSON.stringify('otto'));
  });
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const sent = [];
  const host = new URL(BASE).host;
  let made = 0;
  await context.route((url) => /^http/.test(url.protocol) && url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const say = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (req.method() === 'POST' && /^\/api\/(chat-images|board-images|board-files)$/.test(p)) return say({ id: `${String((made += 1)).padStart(8, '0')}-0000-4000-8000-000000000000` }, 201);
    if (/^\/api\/board-(images|files)\//.test(p)) return route.fulfill({ contentType: 'image/png', body: PNG });
    if (req.method() === 'POST' && /\/(posts|threads)$/.test(p)) {
      sent.push(req.postDataJSON());
      return p.endsWith('/posts') ? say({ post: post(3, { text: 'sent' }) }, 201) : say({ error: 'no' }, 500);
    }
    if (p.endsWith('/mine')) return say({ postIds: [] });
    return p in ANSWERS ? say(ANSWERS[p]) : say(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(Number(process.env.WAIT || 20000));
  await page.goto(`${BASE}${place.path}`, { waitUntil: 'domcontentloaded' });
  await page.locator(place.ready).waitFor();
  if (place === PLACES.thread) {
    await page.click('#board-new-thread');
    await page.locator('#thread-subject').waitFor();
  }
  return { context, page, sent };
}

const tiles = (page, { row }) => page.locator(`${row} [data-reorder-item]`);
const keys = (page, { row }) => page.evaluate((row) => [...document.querySelectorAll(`${row} [data-reorder-item]`)].map((el) => el.dataset.reorderItem), row);
const primary = (page, { row }) => page.evaluate((row) => [...document.querySelectorAll(`${row} [data-reorder-item]`)].findIndex((el) => el.dataset.primary), row);
const count = (page, place, n) => page.waitForFunction(([row, n]) => document.querySelectorAll(`${row} [data-reorder-item], ${row} [data-attach-tile]`).length === n, [place.row, n]);

async function pick(page, place, files) {
  let n = 0;
  for (const file of files) {
    await page.setInputFiles(file === VIDEO ? place.clip || place.file : file === PDF ? place.doc || place.file : place.file, file);
    await count(page, place, (n += 1));
  }
  await page.waitForTimeout(300);
}

const spotOf = async (page, place, at, part) => {
  const tile = tiles(page, place).nth(at);
  const box = await (part === 'handle' ? tile.locator('[aria-roledescription="drag handle"]') : tile).boundingBox();
  return part === 'handle' ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: box.x + box.width * 0.3, y: box.y + box.height * (place === PLACES.chat ? 0.8 : 0.35) };
};

const HANDS = {
  mouse: async (page) => ({ down: async (p) => (await page.mouse.move(p.x, p.y), await page.mouse.down()), move: (p) => page.mouse.move(p.x, p.y), up: () => page.mouse.up(), hold: 0 }),
  finger: async (page) => {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    return { down: (p) => send('touchStart', [p]), move: (p) => send('touchMove', [p]), up: () => send('touchEnd', []), hold: 450 };
  }
};

async function drag(page, place, hand, from, to, { part = 'tile', cancel = false } = {}) {
  await tiles(page, place).nth(from).evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }));
  await page.waitForTimeout(80);
  const was = await keys(page, place);
  const { down, move, up, hold } = await HANDS[hand](page);
  const end = await spotOf(page, place, to, 'tile');
  const start = await spotOf(page, place, from, part);
  const x = Math.max(8, Math.min(page.viewportSize().width - 8, end.x + Math.sign(to - from) * 12));
  await down(start);
  await page.waitForTimeout(hold);
  for (let i = 1; i <= 8; i += 1) await move({ x: start.x + ((x - start.x) * i) / 8, y: start.y + ((end.y - start.y) * i) / 8 });
  const want = was.filter((_, i) => i !== from);
  want.splice(to, 0, was[from]);
  await page.waitForFunction(([row, want]) => [...document.querySelectorAll(`${row} [data-reorder-item]`)].map((el) => el.dataset.reorderItem).join() === want, [place.row, want.join()]);
  if (cancel) await page.keyboard.press('Escape');
  await up();
  const kept = cancel ? was : want;
  same(await keys(page, place), kept, 'right after release');
  await page.waitForTimeout(350);
  same(await keys(page, place), kept, 'later');
  return kept;
}

async function everywhere(page, place, hand, n) {
  for (const part of ['tile', 'handle'])
    for (const [from, to] of [[n - 1, 0], [0, n - 1], [n - 1, Math.floor((n - 1) / 2)]]) await drag(page, place, hand, from, to, { part });
}

const SETS = [
  [image('a.png'), VIDEO],
  [image('a.png'), image('b.png'), image('c.png'), VIDEO],
  [image('a.png'), PDF]
];

const STEPS = {
  'a mouse drops every tile where it is let go, in both boxes': async (browser) => {
    for (const place of [PLACES.reply, PLACES.thread])
      for (const files of SETS) {
        const { context, page } = await open(browser, DESK, place);
        await pick(page, place, files);
        expect((await page.locator(`${place.row} [aria-roledescription="drag handle"]`).count()) === files.length, 'a tile has no handle');
        await everywhere(page, place, 'mouse', files.length);
        await context.close();
      }
  },
  'a video put first is the primary, is sent first and is first after a reload': async (browser) => {
    const place = PLACES.reply;
    const { context, page, sent } = await open(browser, DESK, place);
    await pick(page, place, SETS[0]);
    expect((await primary(page, place)) === 0, 'the first is not the primary');
    await drag(page, place, 'mouse', 1, 0);
    expect((await tiles(page, place).first().getAttribute('data-media')) === 'video' && (await primary(page, place)) === 0, 'the video is not the primary');
    await page.waitForFunction(() => Object.keys(localStorage).some((key) => /"id":"0{7}2-/.test(localStorage.getItem(key))));
    await page.waitForTimeout(800);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await count(page, place, 2);
    expect((await tiles(page, place).first().getAttribute('data-media')) === 'video', 'the draft came back in another order');
    await page.click('#reply-send');
    for (let i = 0; i < 100 && !sent.length; i += 1) await page.waitForTimeout(50);
    const [body] = sent;
    same(body.order, [body.fileId, ...body.imageIds], 'the order sent');
    await context.close();
  },
  'escape puts it back, and the keys move it': async (browser) => {
    const place = PLACES.reply;
    const { context, page } = await open(browser, DESK, place);
    await pick(page, place, SETS[1]);
    await drag(page, place, 'mouse', 3, 0, { cancel: true });
    const [a, b, c, v] = await keys(page, place);
    await tiles(page, place).nth(3).locator('[aria-roledescription="drag handle"]').focus();
    for (const key of ['Space', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Space']) await page.keyboard.press(key);
    same(await keys(page, place), [v, a, b, c], 'after the keys');
    await context.close();
  },
  'a plain press picks the primary, plays and removes': async (browser, engine) => {
    const place = PLACES.reply;
    const { context, page } = await open(browser, DESK, place);
    await pick(page, place, SETS[1]);
    const [a, b, c, v] = await keys(page, place);
    const press = async (at) => {
      const p = await spotOf(page, place, at, 'tile');
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(100);
    };
    await press(2);
    same(await keys(page, place), [c, a, b, v], 'after a press on a picture');
    await press(3);
    same(await keys(page, place), [v, c, a, b], 'after a press on the video beside its play mark');
    await drag(page, place, 'mouse', 1, 2);
    if (engine === 'chromium') {
      await page.click(`${place.row} button[aria-label="play video"]`);
      await page.locator('#chat-picture-view').waitFor();
      await page.click('#chat-picture-close');
    }
    await tiles(page, place).nth(1).locator('button[aria-label="remove"]').click();
    same(await keys(page, place), [v, c, b], 'after the x');
    await context.close();
  },
  'a held finger drags a tile, a quick swipe does not': async (browser, engine) => {
    if (engine !== 'chromium') return;
    for (const place of [PLACES.reply, PLACES.thread, PLACES.chat]) {
      const { context, page } = await open(browser, PHONE, place);
      const files = place === PLACES.chat ? SETS[1].slice(0, 3) : SETS[1];
      await pick(page, place, files);
      const was = await keys(page, place);
      const { down, move, up } = await HANDS.finger(page);
      const start = await spotOf(page, place, 1, 'tile');
      await down(start);
      for (let i = 1; i <= 6; i += 1) await move({ x: start.x - i * 12, y: start.y });
      await up();
      await page.waitForTimeout(400);
      same(await keys(page, place), was, 'after a swipe');
      await drag(page, place, 'finger', files.length - 1, 0);
      await drag(page, place, 'finger', 0, 1);
      await context.close();
    }
  },
  'pictures in a group chat stay where they are dropped': async (browser) => {
    const place = PLACES.chat;
    const { context, page } = await open(browser, DESK, place);
    await pick(page, place, SETS[1].slice(0, 3));
    await everywhere(page, place, 'mouse', 3);
    await context.close();
  }
};

(async () => {
  let bad = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    for (const [name, run] of Object.entries(STEPS)) {
      if (!ONLY.test(name)) continue;
      try {
        await run(browser, engine);
        console.log(`PASS  ${engine}  ${name}`);
      } catch (e) {
        bad += 1;
        console.log(`FAIL  ${engine}  ${name}  ${e.message.split('\n')[0]}`);
      }
    }
    await browser.close();
  }
  process.exit(bad ? 1 : 0);
})();
