const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS || '';
const ID = '00000000-0000-0000-0000-000000000001';
const NOW = Date.now();
const SIZES = [
  { width: 1280, height: 800 },
  { width: 390, height: 844, phone: true },
  { width: 390, height: 400, phone: true }
];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const WEBM = Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAIhEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggElTbuMU6uEHFO7a1OsggIL7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjIuMTIuMTAyV0GNTGF2ZjYyLjEyLjEwMkSJiEB5AAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYhvh1TmET/ISJyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAvrwgDgkLCBQLqBQJqBAlWwhFW5gQESVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjIuMTIuMTAyc3PWY8CLY8WIb4dU5hE/yEhnyKFFo4dFTkNPREVSRIeUTGF2YzYyLjI4LjEwMiBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjQwMDAwMDAwMAAfQ7Z14OeBAKPDgQAAgJADAJ0BKkAAQAAARwiFhYiFhIgCAgJ1qgP4AgboQVwx0hMAVVgA/vtfV/+FNfCmvhTX/Cmv/TSPGkeNI+U0AKOWgQDIANEBAAEQEAAYABhYL/QACI6AABxTu2uRu4+zgQC3iveBAfGCAabwgQM=', 'base64');
const many = (length, of) => Array.from({ length }, (_, n) => of(n));
const pictures = (count) => many(count, (n) => ({ name: `p${n}.png`, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from([n])]) }));
const VIDEO = { name: 'clip.webm', mimeType: 'video/webm', buffer: WEBM };
const NOTES = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('some words') };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const near = (a, b, by = 1) => Math.abs(a - b) <= by;

const board = { slug: 'g', title: 'technology', hue: 60, slots: 100, threads: 1, posts: 40, images: 0, archived: 0, category: 'main' };
const posts = many(40, (n) => ({ id: n + 1, text: `post ${n}`, at: NOW - (50 - n) * 300000, op: n === 0, images: [], audio: null, file: null, reply: null, author: { name: 'mira', avatar: null, verified: true, oauth_verified: false, groups: [] } }));
const lines = many(120, (n) => ({ id: `k${100 + n}`, from: n % 3 ? 'mira' : 'otto', text: `line ${n}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW - 600000 + n * 1000, images: [], channel: 'general', reactions: [] }));
const group = {
  name: 'slop', slug: 'slop', title: 'slop', tag: 100, badge: 'slop', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'mira', created_at: 1, score: 1,
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false }], muted: []
};
const members = ['mira', 'otto'].map((name) => ({ name, owner: name === 'mira', avatar: null, joined: 1, roles: [], timeout: null }));
const mira = { name: 'mira', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3, following: true };
const dms = many(80, (n) => ({ id: 100 + n, from: n % 2 ? 'otto' : 'mira', to: n % 2 ? 'mira' : 'otto', text: `chat words ${n}`, at: NOW - 9000000 + n * 60000, images: [] }));
const room = { ...group, owner: false, owner_role: 'owner', perms: {}, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };

function answer(p) {
  if (p === '/api/me') return { id: ID, name: 'otto', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/boards') return { boards: [board], totals: { threads: 1, posts: 40, images: 0, archived: 0 }, at: NOW };
  if (p === '/api/boards/g/threads') return { board, threads: [], next: null };
  if (p === '/api/boards/g/threads/t1-g') return { board, thread: { subject: 'a thread', archived: false, closed: false, posts, hasMoreAfter: false } };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/groups') return [group];
  if (p === '/api/groups/slop') return room;
  if (p === '/api/groups/slop/messages') return { general: lines };
  if (p === '/api/groups/slop/members') return members;
  if (p === '/api/groups/slop/emotes') return { emotes: [], max: 50, manage: false };
  if (p === '/api/users/mira') return mira;
  if (p === '/api/users/mira/about-blocks') return { blocks: [], cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (p === '/api/following') return [{ ...mira, followed_at: '2026-12-02T00:00:00Z', mutual: true }];
  if (p === '/api/dms') return [{ id: 'd1', name: 'mira', verified: true, avatar: null, bio: '', presence: 'online', last: dms.at(-1), unread: 0 }];
  if (p === '/api/dm/mira') return { name: 'mira', friends: true, lines: dms };
  return null;
}

async function open(browser, engine, { width, height, phone }, path) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(phone ? device : {}), viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) } });
    window.MediaRecorder = class {
      static isTypeSupported = () => true;
      state = 'inactive';
      mimeType = 'audio/webm';
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['sound'], { type: this.mimeType }) });
        this.onstop?.();
      }
    };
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
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  let made = 0;
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const say = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (req.method() === 'POST' && /^\/api\/(chat-images|chat-videos|chat-audio|board-images|board-files|board-audio)$/.test(p)) {
      made += 1;
      const id = `${String(made).padStart(8, '0')}-0000-4000-8000-000000000000`;
      return say({ id, poster: id, duration_ms: 1000 }, 201);
    }
    if (req.method() === 'POST' && p.endsWith('/posts')) {
      sent.push(req.postDataJSON());
      return say({ post: { ...posts[1], id: 41, text: 'sent' } }, 201);
    }
    const body = answer(p);
    return say(body, body ? 200 : 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
  return { context, page, sent };
}

async function friend(page, phone) {
  if (phone) await page.locator('#profile-message').evaluate((button) => button.click());
  else {
    await page.locator('#user-panel').waitFor();
    await page.hover('#user-panel', { position: { x: 20, y: 300 } });
    await page.locator('#friend-chat-mira').waitFor({ state: 'attached' });
    await wait(300);
    await page.evaluate(() => document.querySelector('#friend-chat-mira').click());
    await page.mouse.move(700, 100);
  }
  await page.locator('#friend-chat-log').waitFor();
  await page.waitForFunction(() => document.querySelector('#friend-chat-send')?.getBoundingClientRect().bottom <= innerHeight);
}

const PLACES = {
  'group chat': { path: '/groups/slop', plus: '#chat-picture', file: '#chat-picture-file', text: '#chat-text', send: '#chat-send', log: '#chat-lines [data-virtuoso-scroller]', last: 'line 119' },
  'friend chat': { path: '/profile/mira', plus: '#friend-chat-picture', file: '#friend-chat-picture-file', text: '#friend-chat-text', send: '#friend-chat-send', log: '#friend-chat-log', last: 'chat words 79', ready: friend }
};

const look = (page, { ready, ...at }) =>
  page.evaluate(({ plus, text, send, log, last }) => {
    const boxOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const panel = document.querySelector(`${plus}-panel`);
    const scroller = document.querySelector(log);
    const seen = document.createTreeWalker(scroller, NodeFilter.SHOW_TEXT);
    let end = null;
    for (let node = seen.nextNode(); node; node = seen.nextNode()) if (node.textContent.trim() === last) end = node.parentElement;
    const bottom = scroller.getBoundingClientRect().top + scroller.clientHeight;
    const hit = (el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2));
    };
    return {
      panel: boxOf(panel),
      row: boxOf(document.querySelector(send).closest('[data-state]')),
      plus: boxOf(document.querySelector(plus)),
      send: boxOf(document.querySelector(send)),
      reach: hit(document.querySelector(send)) || document.querySelector(send).disabled,
      scroll: scroller.scrollTop,
      logTop: scroller.getBoundingClientRect().top,
      logBottom: bottom,
      last: boxOf(end),
      sideways: panel ? panel.scrollWidth - panel.clientWidth : 0,
      hidden: panel ? panel.scrollHeight - panel.clientHeight : 0,
      tiles: panel ? [...panel.querySelectorAll('[data-attach-tile]')].map(boxOf) : [],
      back: panel ? panel.querySelectorAll('[data-attach-back]').length : 0,
      title: /^(image|voice message)$/m.test(panel?.innerText ?? ''),
      label: panel?.getAttribute('aria-label'),
      pane: document.querySelector(plus).closest('[data-attach-dock]').parentElement.clientHeight,
      window: { width: innerWidth, height: innerHeight }
    };
  }, at);

const count = (page, at, n) => page.waitForFunction(([s, n]) => document.querySelectorAll(`${s}-panel [data-attach-tile]`).length === n, [at.plus, n]);
const calm = async (page) => {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 80)))));
};
const add = async (page, at, files, total = files.length) => {
  await page.setInputFiles(at.file, files);
  await count(page, at, total);
  await calm(page);
};
const strip = async (page, at) => {
  const first = page.locator(`${at.plus}-panel [data-attach-remove]`).first();
  while (await first.count()) await first.evaluate((el) => el.click());
  await page.locator(`${at.plus}-panel`).waitFor({ state: 'detached' });
  await calm(page);
};
const rests = (page, at, id) =>
  page.evaluate(
    ([log, id]) =>
      new Promise((done, fail) => {
        const el = document.querySelector(log);
        const from = performance.now();
        let was = null;
        let since = from;
        const tick = () => {
          const top = el.getBoundingClientRect().top;
          const rows = [...el.querySelectorAll('[data-id]')].map((row) => ({ id: row.dataset.id, top: Math.round((row.getBoundingClientRect().top - top) * 10) / 10 }));
          const row = id ? rows.find((one) => one.id === id) : rows.find((one) => one.top >= 100);
          const now = performance.now();
          const key = JSON.stringify([row, el.scrollTop, el.scrollHeight]);
          if (key !== was) [was, since] = [key, now];
          if (row && now - since >= 300) return done(row);
          if (now - from > 8000) return fail(new Error(row ? `line ${row.id} never rests` : `line ${id} is not drawn any more`));
          requestAnimationFrame(tick);
        };
        tick();
      }),
    [at.log, id]
  );
const oneSquare = async (page, panel, plus) => {
  const got = await page.evaluate(([panel, plus]) => {
    const add = document.querySelector(`${plus}-add`);
    const tile = [...document.querySelectorAll(`${panel} [data-attach-tile]`)].at(-1);
    const { width, height } = add.getBoundingClientRect();
    const buttons = [...document.querySelectorAll(`${panel} button`)].filter((el) => !el.closest('[data-attach-tile]'));
    return { width, height, tile: tile.getBoundingClientRect().height, after: buttons.length, label: add.getAttribute('aria-label'), corner: getComputedStyle(add).borderRadius === getComputedStyle(tile).borderRadius };
  }, [panel, plus]);
  expect(got.after === 1, `${got.after} buttons after the picked things, not one`);
  expect(near(got.width, got.height) && near(got.height, got.tile) && got.width >= 44, `the + is ${got.width} by ${got.height} beside a tile ${got.tile} tall`);
  expect(got.label === 'add file' && got.corner, `the + says ${got.label}, same corner ${got.corner}`);
};
const picks = async (page, press) => {
  const [asked] = await Promise.all([page.waitForEvent('filechooser'), press()]);
  return asked;
};
const fits = (now, was, what) => {
  expect(now.panel, `${what}: no panel`);
  expect(now.back === 0 && !now.title, `${what}: the panel has a top row`);
  expect(now.label === 'attached', `${what}: the panel has no hidden label`);
  expect(near(now.panel.left, now.row.left) && near(now.panel.right, now.row.right), `${what}: the panel is ${now.panel.left}-${now.panel.right}, the send row ${now.row.left}-${now.row.right}`);
  expect(now.panel.bottom <= now.row.top, `${what}: the panel covers the send row`);
  expect(now.sideways <= 0, `${what}: the panel scrolls ${now.sideways}px sideways`);
  expect(now.hidden <= 0 || now.panel.bottom - now.panel.top >= now.pane * 0.49, `${what}: ${now.hidden}px of the panel are out of sight`);
  expect(near(now.row.bottom, was.row.bottom) && now.row.bottom <= now.window.height && now.reach, `${what}: the send row moved from ${was.row.bottom} to ${now.row.bottom}`);
  expect(now.logBottom <= now.panel.top + 1, `${what}: the panel covers the log`);
  for (const tile of now.tiles) expect(tile.left >= now.panel.left && tile.right <= now.panel.right + 0.5, `${what}: a tile sticks out`);
};
const endSeen = (now, what) => expect(now.last && now.last.bottom <= now.logBottom + 1, `${what}: the last message ends at ${now.last?.bottom}, the log at ${now.logBottom}`);

const inChat = {
  'an image fills the row, stays through a press outside and escape': async (page, at, size) => {
    const was = await look(page, at);
    endSeen(was, 'before');
    await add(page, at, pictures(1));
    let now = await look(page, at);
    fits(now, was, 'one image');
    endSeen(now, 'one image');
    expect((await page.locator(at.plus).innerText()).trim() === '', 'the + still has a number');
    await page.mouse.click(size.width / 2, (await look(page, at)).logBottom - 60);
    expect(await page.locator(`${at.plus}-panel`).isVisible(), 'a press outside hid the panel');
    await page.locator(`${at.plus}-add`).focus();
    await page.keyboard.press('Escape');
    await calm(page);
    expect(await page.locator(`${at.plus}-panel`).isVisible(), 'escape hid the panel');
    await page.locator(at.text).focus();
    await page.keyboard.type('hi');
    await page.keyboard.press('Escape');
    expect(await page.locator(`${at.plus}-panel`).isVisible(), 'typing or escape hid the panel');
    const asked = await picks(page, () => page.locator(`${at.plus}-add`).click());
    expect(asked.isMultiple(), 'the + tile takes one file only');
    expect(await page.locator(`${at.plus}-panel`).isVisible(), 'the + tile hid the panel');
    await oneSquare(page, `${at.plus}-panel`, at.plus);
    await page.locator(at.plus).click();
    await page.locator(`${at.plus}-emotes`).click();
    await page.locator(`${at.plus}-emotes-view`).waitFor();
    const above = await page.locator(`${at.plus}-menu`).boundingBox();
    now = await look(page, at);
    expect(above.y + above.height <= now.panel.top + 1, 'the emotes cover the panel');
    await page.keyboard.press('Escape');
    await page.locator(`${at.plus}-menu [role=menuitem]`).first().waitFor();
    await page.keyboard.press('Escape');
    await page.locator(`${at.plus}-menu`).waitFor({ state: 'detached' });
    await strip(page, at);
    const after = await look(page, at);
    expect(near(after.row.bottom, was.row.bottom) && near(after.logBottom, was.logBottom), 'the log is not back in its place');
    endSeen(after, 'after');
    await page.locator(at.plus).click();
    await page.locator(`${at.plus}-menu [role=menuitem]`).first().waitFor();
    expect((await page.locator(`${at.plus}-menu`).innerText()).includes('voice message'), 'the + does not open the menu again');
    await page.mouse.click(size.width / 2, after.logTop + 12);
    await page.locator(`${at.plus}-menu`).waitFor({ state: 'detached' });
  },
  'the last image taken away with the keyboard leaves the focus on the +': async (page, at) => {
    await add(page, at, pictures(2));
    await page.locator(`${at.plus}-panel [data-attach-remove]`).first().focus();
    await page.keyboard.press('Enter');
    await count(page, at, 1);
    expect(await page.evaluate(() => document.activeElement.matches('[data-attach-remove]')), 'the focus is not on the next one');
    await page.keyboard.press('Enter');
    await page.locator(`${at.plus}-panel`).waitFor({ state: 'detached' });
    expect(await page.evaluate((s) => document.activeElement === document.querySelector(s), at.plus), 'the focus is not on the +');
  },
  'images, a video and a voice note sit in one panel, ten wrap and fit': async (page, at) => {
    const was = await look(page, at);
    await add(page, at, pictures(2));
    await add(page, at, [VIDEO], 3);
    await page.waitForFunction((s) => !document.querySelector(`${s}-video-preview[data-status="uploading"]`), at.plus);
    if (await page.locator(`${at.plus}-error`).count()) await page.locator(`${at.plus}-error button`).last().click();
    await page.locator(at.plus).click();
    await page.locator(`${at.plus}-voice`).click();
    await page.locator(`${at.plus}-voice-stop`).waitFor();
    await calm(page);
    fits(await look(page, at), was, 'recording');
    await wait(300);
    await page.locator(`${at.plus}-voice-stop`).click();
    await page.locator(`${at.plus}-voice-clip`).waitFor();
    await calm(page);
    let now = await look(page, at);
    fits(now, was, 'three kinds');
    endSeen(now, 'three kinds');
    expect(now.tiles.length === 4, `${now.tiles.length} tiles, not 4`);
    await page.locator(at.plus).click();
    await page.locator(`${at.plus}-image`).waitFor();
    expect(!(await page.locator(`${at.plus}-voice`).count()), 'a second voice note can be added');
    await page.keyboard.press('Escape');
    await page.locator(`${at.plus}-menu`).waitFor({ state: 'detached' });
    expect(await page.locator(at.send).isEnabled(), 'send is off');
    await page.setInputFiles(at.file, pictures(8));
    await count(page, at, 12);
    await calm(page);
    now = await look(page, at);
    fits(now, was, 'all full');
    endSeen(now, 'all full');
    await strip(page, at);
  },
  'a reader further up keeps their place': async (page, at) => {
    await page.evaluate((s) => {
      const el = document.querySelector(s);
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -900, bubbles: true }));
      el.scrollTop -= 900;
    }, at.log);
    await wait(500);
    const line = await rests(page, at);
    const was = await look(page, at);
    expect(was.last === null || was.last.top > was.logBottom, 'the reader is still at the end');
    await add(page, at, pictures(6));
    const now = await look(page, at);
    fits(now, was, 'six images');
    const open = await rests(page, at, line.id);
    expect(near(open.top, line.top, 2), `line ${line.id} went from ${line.top} to ${open.top}`);
    await strip(page, at);
    const shut = await rests(page, at, line.id);
    expect(near(shut.top, line.top, 2), `line ${line.id} went from ${line.top} to ${shut.top} when the panel closed`);
  }
};

const TRAYS = {
  'group chat': { path: '/groups/slop', file: '#chat-picture-file', tray: '#chat-picture-panel', text: '#chat-text', ready: (page) => page.getByText('line 119', { exact: true }).last().waitFor() },
  'friend chat': { path: '/profile/mira', file: '#friend-chat-picture-file', tray: '#friend-chat-picture-panel', text: '#friend-chat-text', ready: friend },
  reply: { path: '/board/g/t1-g', file: '#reply-image-file', tray: '#reply-tray', text: '#reply-text', ready: (page) => page.locator('#reply-attach').waitFor() },
  'new thread': { path: '/board/g', file: '#thread-image-file', tray: '#thread-tray', text: '#thread-text', ready: (page) => page.locator('#board-new-thread').click() }
};
const middle = async (cross) => {
  await cross.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await cross.boundingBox();
  return [x + width / 2, y + height / 2];
};
const twice = async (page, { file, tray, text }, size) => {
  const shown = () => page.locator(`${tray} img`).evaluateAll((all) => all.map((one) => one.src));
  const crosses = page.locator(`${tray} button[aria-label^="remove"]`);
  const press = (at) => (size.phone ? page.touchscreen.tap(...at) : page.mouse.click(...at));
  const heard = () => page.evaluate(() => window.heard.splice(0).length);
  await page.evaluate(() => {
    window.heard = [];
    window.state = () => [`${document.querySelectorAll('dialog[open], [role=dialog]').length} windows`, location.pathname, document.activeElement.id || document.activeElement.tagName].join(' ');
    window.addEventListener('pointerdown', () => (window.before = window.state()), true);
    document.addEventListener('click', (e) => window.heard.push(e.target), true);
  });
  await page.setInputFiles(file, pictures(4));
  await page.waitForFunction((s) => document.querySelectorAll(`${s} img`).length === 4, tray);
  await calm(page);
  await page.locator(text).focus();
  for (const left of [3, 1, 0]) {
    const was = await shown();
    const first = await middle(crosses.first());
    await heard();
    await press(first);
    await press(first);
    await wait(600);
    const now = await shown();
    const [before, after] = await page.evaluate(() => [window.before, window.state()]);
    expect(now.join() === was.slice(1).join(), `a double click on the first × left ${now.length} of ${was.length} images`);
    expect(after === before, `the second click on the × with ${was.length} images went from ${before} to ${after}`);
    expect((await heard()) === 1, `the second click on the × with ${was.length} images was heard`);
    if (left === 1) continue;
    await press(left ? await middle(crosses.first()) : first);
    if (left) await page.waitForFunction((s) => document.querySelectorAll(`${s} img`).length === 2, tray);
    expect((await heard()) === 1, 'the next click was not heard');
    await wait(600);
  }
};

const inThread = {
  'an image and a file sit together, stay, and go in one comment': async (page, sent, size) => {
    await page.setInputFiles('#reply-image-file', [pictures(1)[0], NOTES]);
    await page.waitForFunction(() => document.querySelectorAll('#reply-tray [data-attach-tile]').length === 2);
    await page.mouse.click(size.width / 2, 120);
    await page.locator('#reply-attach-add').focus();
    await page.keyboard.press('Escape');
    expect(await page.locator('#reply-tray').isVisible(), 'the picked things are hidden');
    expect((await page.locator('#reply-attach').innerText()).trim() === '', 'the + still has a number');
    await picks(page, () => page.locator('#reply-attach-add').click());
    await oneSquare(page, '#reply-tray', '#reply-attach');
    await page.locator('#reply-attach').click();
    const rows = (await page.locator('#reply-attach-menu [role=menuitem]').allInnerTexts()).map((row) => row.trim());
    expect(rows.join() === 'file,voice message', `the + menu has ${rows}`);
    await picks(page, () => page.locator('#reply-attach-image').click());
    await page.locator('#reply-send').click();
    await page.locator('#reply-tray').waitFor({ state: 'detached' });
    expect(sent.length === 1, `${sent.length} comments went out`);
    const ids = JSON.stringify(sent[0]).match(/0{7}\d-0000-4000-8000-0{12}/g) ?? [];
    expect(new Set(ids).size === 2, `the comment carries ${JSON.stringify(sent[0])}`);
  },
  'a recording started beside an image leaves the text field in its place': async (page) => {
    const top = () => page.locator('#reply-text').evaluate((el) => el.getBoundingClientRect().top);
    await page.setInputFiles('#reply-image-file', pictures(1));
    await page.locator('#reply-tray [data-attach-tile]').waitFor();
    await calm(page);
    const was = await top();
    await page.setInputFiles('#reply-image-file', pictures(2).slice(1));
    await page.waitForFunction(() => document.querySelectorAll('#reply-tray [data-attach-tile]').length === 2);
    await calm(page);
    expect(near(await top(), was), `a second image moved the field from ${was} to ${await top()}`);
    await page.locator('#reply-attach').click();
    await page.locator('#reply-attach-voice').click();
    await page.locator('#reply-attach-voice-stop').waitFor();
    await calm(page);
    expect(near(await top(), was), `a recording moved the field from ${was} to ${await top()}`);
    await page.locator('#reply-attach-voice-stop').click();
    await page.locator('#reply-attach-voice-clip').waitFor();
    await page.locator('#reply-tray button[aria-label="remove"]').first().click();
    await calm(page);
    expect(near(await top(), was), `taking one away moved the field from ${was} to ${await top()}`);
    await page.locator('#reply-attach').click();
    await page.locator('#reply-attach-image').waitFor();
    expect(!(await page.locator('#reply-attach-voice').count()), 'a second voice note can be added');
  },
  'a voice note is picked beside an image': async (page) => {
    await page.locator('#reply-attach').click();
    await page.locator('#reply-attach-voice').click();
    await page.locator('#reply-attach-voice-stop').waitFor();
    await wait(300);
    await page.locator('#reply-attach-voice-stop').click();
    await page.locator('#reply-attach-voice-clip').waitFor();
    await page.setInputFiles('#reply-image-file', pictures(1));
    await page.waitForFunction(() => document.querySelectorAll('#reply-tray [data-attach-tile]').length === 2);
    expect(await page.locator('#reply-send').isEnabled(), 'send is off');
    await page.locator('#reply-attach-voice-discard').click();
    await page.locator('#reply-tray button[aria-label="remove"]').click();
    await page.locator('#reply-tray').waitFor({ state: 'detached' });
    await page.locator('#reply-attach').click();
    await page.locator('#reply-attach-menu [role=menuitem]').first().waitFor();
  }
};

const JOBS = [
  ...Object.entries(PLACES).flatMap(([place, at]) =>
    Object.entries(inChat).map(([name, run]) => ({
      name: `${place}: ${name}`,
      path: at.path,
      run: async (page, size) => {
        await at.ready?.(page, size.phone);
        await page.locator(at.plus).waitFor();
        await page.getByText(at.last, { exact: true }).last().waitFor();
        await wait(700);
        await run(page, at, size);
      }
    }))
  ),
  ...Object.entries(inThread).map(([name, run]) => ({
    name: `thread: ${name}`,
    path: '/board/g/t1-g',
    run: async (page, size, sent) => {
      await page.locator('#reply-attach').waitFor();
      await wait(400);
      await run(page, sent, size);
    }
  })),
  ...Object.entries(TRAYS).map(([place, at]) => ({
    name: `${place}: a double click on the × takes one image away and does nothing else`,
    path: at.path,
    run: async (page, size) => {
      await at.ready(page, size.phone);
      await page.locator(at.file).waitFor({ state: 'attached' });
      await wait(700);
      await twice(page, at, size);
    }
  }))
];

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = SIZES.flatMap((size) => JOBS.map((job) => ({ ...job, size, name: `${engine} ${size.width}x${size.height} ${job.name}` }))).filter((job) => ONLY.test(job.name));
    await Promise.all(
      many(LANES, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const { context, page, sent } = await open(browser, engine, job.size, job.path);
          try {
            await job.run(page, job.size, sent);
            console.log(`PASS  ${job.name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${job.name}: ${e.message.split('\n')[0]}`);
            if (SHOTS) await page.screenshot({ path: `${SHOTS}/${job.name.replace(/[^a-z0-9]+/gi, '-')}.png` }).catch(() => undefined);
          } finally {
            await context.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
