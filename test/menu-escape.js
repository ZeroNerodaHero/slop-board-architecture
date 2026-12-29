const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const ID = '00000000-0000-0000-0000-000000000001';
const NOW = Date.now();
const LOW = 420;
const LINE_PX = 1;
const SIZES = [
  { width: 1280, height: 800 },
  { width: 800, height: 900 },
  { width: 390, height: 844, phone: true }
];
const MORE = '[data-line-action=more]';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (length, of) => Array.from({ length }, (_, n) => of(n));
const block = (n) => ({
  id: `ttttttttt${String(n).padStart(2, '0')}`, kind: 'text', col: 1, row: 1 + n * 4, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: `words ${n}`, file: 0, bg: 0
});
const about = { blocks: many(60, block), cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
const board = { slug: 'g', title: 'technology', hue: 60, slots: 100, threads: 1, posts: 40, images: 0, archived: 0, category: 'main' };
const card = { slug: 't1-g', board: 'g', subject: 'a thread', opNum: 1, createdAt: NOW - 1500000, bumpedAt: NOW - 900000, replies: 39, images: 0, views: 3, sticky: false, sunk: false, excerpt: 'post 0', thumb: null };
const posts = many(40, (n) => ({ id: n + 1, text: `post ${n}`, at: NOW - (50 - n) * 300000, op: n === 0, images: [], audio: null, file: null, reply: null, author: { name: 'ann', avatar: null, verified: true, oauth_verified: false, groups: [] } }));
const lines = many(120, (n) => ({ id: `${NOW - 600000 + n * 1000}-0`, from: 'ann', text: `line ${n}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW - 600000 + n * 1000, images: [], channel: 'general', reactions: [] }));
const group = {
  name: 'slop', slug: 'slop', title: 'slop', tag: 100, badge: 'slop', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1,
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false }], muted: []
};
const members = ['ann', 'billy'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1, roles: [], timeout: null }));
const ann = { name: 'ann', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3, following: true };
const dms = many(80, (n) => ({ id: 100 + n, from: n % 2 ? 'billy' : 'ann', to: n % 2 ? 'ann' : 'billy', text: `chat words ${n}`, at: NOW - 9000000 + n * 60000, images: [] }));
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="#557"/></svg>';
const withPicture = { ...lines[0], images: ['pinned'], sizes: { pinned: [320, 240] } };
const EMOTE = '00000000-0000-0000-0000-0000000000e1';
const withEmote = { ...lines.at(-1), text: `look <:live:${EMOTE}> here` };
const pinned = { pins: [{ ...withPicture, pinned_by: 'ann' }] };
const room = { ...group, owner: false, owner_role: 'owner', perms: {}, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };

const CALL_ROOM = { peer: 'ann', server: `dm--${'0a'.repeat(14)}`, channel: 'call', state: 'ringing' };
const roles = ['helpers', 'keepers'].map((name, n) => ({ id: `r${n}`, name, color: '#58a6ff', perms: {}, channels: [], cooldown: 0, position: n + 1 }));
const kept = { ...group, name: 'kept', slug: 'kept', title: 'kept', roles, roster: [...members, { ...members[1], name: 'cleo' }] };

function answer(path, req) {
  const p = path.replace('/api/groups/kept', '/api/groups/slop');
  if (path === '/api/groups/kept/messages') return { general: lines.map((line, n) => ({ ...line, from: n % 2 ? 'billy' : 'ann' })) };
  if (path === '/api/groups/kept') return { ...room, ...kept, perms: { channels: true, roles: true, kick: true } };
  if (p === '/api/me') return { id: ID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/users/billy') return { name: 'billy', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 };
  if (p === '/api/users/billy/about-blocks') return req.method() === 'PUT' ? { ...about, ...req.postDataJSON(), changed: true } : about;
  if (p === '/api/users/billy/about-blocks/draft') return { ...about, changed: true };
  if (p === '/api/users/billy/about-blocks/presets') return [null, null, null];
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/boards') return { boards: [board], totals: { threads: 1, posts: 40, images: 0, archived: 0 }, at: NOW };
  if (p === '/api/boards/g/threads') return { board, threads: [card], next: null };
  if (p === '/api/me/board-filters') return { words: [] };
  if (p === '/api/boards/g/threads/t1-g') return { board, thread: { subject: 'a thread', archived: false, closed: false, posts, hasMoreAfter: false } };
  if (p === '/api/groups') return [group, kept];
  if (p === '/api/groups/slop') return room;
  if (p === '/api/groups/slop/messages') return { general: [withPicture, ...lines.slice(1, -1), withEmote] };
  if (p === '/api/groups/slop/members') return members;
  if (p === '/api/groups/slop/channels/general/pins') return pinned;
  if (p === '/api/groups/slop/emotes') return { emotes: [], max: 50, manage: false };
  if (p === '/api/users/ann') return ann;
  if (p === '/api/users/ann/about-blocks') return about;
  if (p === '/api/following') return [{ ...ann, followed_at: '2026-12-02T00:00:00Z', mutual: true }];
  if (p === '/api/dms') return [{ id: 'd1', name: 'ann', verified: true, avatar: null, bio: '', presence: 'online', last: dms.at(-1), unread: 0 }];
  if (p === '/api/dm/ann') return { name: 'ann', friends: true, lines: dms };
  if (p === '/api/emotes') return { emotes: [{ id: EMOTE, name: 'live', group: 'slop', by: 'ann', badge: null }] };
  if (p === '/api/news') return { posts: [] };
  return null;
}

async function open(browser, engine, { width, height, phone }, path) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(phone ? device : {}), viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  const live = { sockets: [], said: 0, calls: 0 };
  await context.routeWebSocket(/.*/, (socket) => {
    live.sockets.push(socket);
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const say = (to) => {
    live.said += 1;
    const text = `news ${live.said}`;
    if (to === 'hang up') live.sockets.at(-1).send(JSON.stringify({ type: 'call', what: 'ended', ...CALL_ROOM, id: `c${live.calls}`, caller: 'billy', callee: 'ann', secs: null }));
    else if (to === 'dm' || to === 'picture') live.sockets.at(-1).send(JSON.stringify({ type: 'dm', id: 1000 + live.said, from: 'ann', to: 'billy', text, at: Date.now(), images: to === 'picture' ? ['pinned'] : [] }));
    else live.sockets.at(-1).send(JSON.stringify({ ...lines[0], type: 'message', topic: 'chat:slop/general', id: `${Date.now()}-${live.said}`, at: Date.now(), text }));
    return text;
  };
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    if (pathname.endsWith('/join')) return;
    if (pathname.endsWith('/pinned') || pathname.endsWith(EMOTE)) return route.fulfill({ contentType: 'image/svg+xml', body: PICTURE }).catch(() => undefined);
    if (pathname.endsWith('/ann/call')) live.calls += 1;
    const body = pathname.endsWith('/ann/call') ? { ...CALL_ROOM, id: `c${live.calls}` } : answer(pathname, req);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
  return { context, page, say };
}

const look = (page) =>
  page.evaluate(() => {
    const t = window.target;
    const r = t.getBoundingClientRect();
    const inside = (b) => r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && r.left >= b.left - 1 && r.right <= b.right + 1;
    let seen = inside({ top: 0, left: 0, bottom: document.documentElement.clientHeight, right: document.documentElement.clientWidth });
    const places = [Math.round(scrollY)];
    for (let at = t.parentElement; at && at !== document.body; at = at.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(at).overflowY)) continue;
      seen = seen && inside(at.getBoundingClientRect());
      places.push(Math.round(at.scrollTop));
    }
    const menu = document.querySelector('[role=menu]')?.getBoundingClientRect();
    const tips = [...document.querySelectorAll('[role=tooltip]')].filter((tip) => tip.textContent === t.ariaLabel).map((tip) => tip.getBoundingClientRect());
    return {
      top: Math.round(r.top),
      seen,
      ring: document.activeElement === t && t.matches(':focus-visible'),
      places: places.join(),
      menu: !!menu && menu.top >= 0 && menu.bottom <= innerHeight && (Math.abs(menu.top - r.bottom) < 10 || Math.abs(r.top - menu.bottom) < 10),
      loose: tips.some((tip) => tip.top - r.bottom > 20 || r.top - tip.bottom > 20)
    };
  });

async function choose(page, selector, spot, pick) {
  await page.waitForFunction((s) => document.querySelector(s), selector);
  await wait(900);
  await page.evaluate(
    ([s, where]) => {
      const all = [...document.querySelectorAll(s)];
      const list = (at) => {
        for (; at && at !== document.body; at = at.parentElement) if (at.scrollHeight > at.clientHeight + 60 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
        return document.scrollingElement;
      };
      window.list = list(all[0].parentElement);
      if (where === 'middle') window.list.scrollTo({ top: window.list.scrollHeight / 2, behavior: 'instant' });
    },
    [selector, spot]
  );
  await wait(400);
  await page.evaluate(([s, pick]) => {
    const shown = [...document.querySelectorAll(s)].filter((b) => b.getBoundingClientRect().top > 180 && b.getBoundingClientRect().bottom < innerHeight - 200);
    window.target = shown[pick === 'low' ? shown.length - 1 : Math.floor(shown.length / 3)] ?? document.querySelector(s);
  }, [selector, pick]);
  await page.keyboard.press('Shift');
  await page.evaluate(() => window.target.focus({ preventScroll: true }));
  await page.keyboard.press('Enter');
  await page.locator('[role=menu]').waitFor();
  await wait(200);
}

async function wheelUp(page) {
  await page.evaluate(async () => {
    for (let i = 0; i < 10; i += 1) {
      window.list.dispatchEvent(new WheelEvent('wheel', { deltaY: -90, bubbles: true }));
      window.list.scrollTop -= 90;
      await new Promise((done) => setTimeout(done, 25));
    }
  });
  await wait(500);
}

async function escaped(page) {
  await page.keyboard.press('Escape');
  await wait(800);
  const now = await look(page);
  expect(now.seen, `the button is out of view at ${now.top}`);
  expect(now.ring, 'the button has no ring');
  expect(!now.loose, 'a label is loose');
  await page.keyboard.press('Enter');
  await wait(300);
  expect((await look(page)).menu, 'the next menu is not at its button');
  return now;
}

async function away(page, move) {
  await move();
  expect(!(await look(page)).seen, 'the button never left the view');
  await escaped(page);
}

async function still(page) {
  const before = await look(page);
  expect(before.seen, 'the button is not in view to begin with');
  const now = await escaped(page);
  expect(now.places === before.places, `scrolled from ${before.places} to ${now.places}`);
}

const rest = (page) =>
  page.evaluate(() => ({
    gap: Math.round(window.list.scrollHeight - window.list.scrollTop - window.list.clientHeight),
    bar: !!document.querySelector('#chat-latest, #friend-chat-latest'),
    paused: !!document.querySelector('#chat-latest[data-paused], #friend-chat-latest[data-paused]'),
    count: document.querySelector('#chat-latest, #friend-chat-latest')?.dataset.count
  }));

async function follows(page, when) {
  const { gap, bar, paused } = await rest(page);
  expect(gap <= 1, `the list is ${gap} from its end ${when}`);
  expect(bar, `the chat has no paused bar to check ${when}`);
  expect(!paused, `the chat is paused ${when}`);
}

const newest = (page) =>
  page.evaluate(() => {
    const line = [...window.list.querySelectorAll('[data-id]')].at(-1);
    const around = [scrollY];
    for (let at = window.list.parentElement; at && at !== document.body; at = at.parentElement) around.push(at.scrollTop);
    return { id: line.dataset.id, below: line.getBoundingClientRect().bottom - window.list.getBoundingClientRect().bottom, around: around.map(Math.round).join() };
  });

async function stands(page, was, when) {
  const now = await newest(page);
  expect(now.id === was.id, `the newest line was ${was.id} and is ${now.id} ${when}`);
  expect(Math.abs(now.below - was.below) <= LINE_PX, `the newest line moved from ${was.below} to ${now.below} ${when}`);
  expect(now.around === was.around, `the page around the chat went from ${was.around} to ${now.around} ${when}`);
}

async function stays(page, move) {
  await follows(page, 'to begin with');
  const was = await newest(page);
  await move();
  expect(!(await look(page)).seen, 'the button never left the view');
  await follows(page, 'in the lower window');
  await stands(page, was, 'in the lower window');
  await page.keyboard.press('Escape');
  await wait(800);
  await stands(page, was, 'after escape');
  await follows(page, 'after escape');
}

async function lands(page, say, times, more = MORE) {
  await choose(page, more, 'end');
  await page.keyboard.press('Escape');
  for (const after of times) {
    await page.evaluate((s) => {
      const edge = window.list.getBoundingClientRect().top;
      window.target = [...window.list.querySelectorAll(s)].find((b) => b.getBoundingClientRect().top > edge + 1);
      window.target.focus({ preventScroll: true });
    }, more);
    await page.keyboard.press('Enter');
    await page.locator('[role=menu]').waitFor();
    for (let n = 0; n < 8 && (await look(page)).seen; n += 1) {
      say();
      await wait(350);
    }
    await wait(700);
    expect(!(await look(page)).seen, 'the button never left the view');
    await follows(page, 'before escape');
    const at = await page.evaluate(() => Math.round(scrollY));
    if (after < 0) {
      say();
      await wait(-after);
    }
    await page.keyboard.press('Escape');
    if (after >= 0) {
      await wait(after);
      say();
    }
    await wait(900);
    await follows(page, `after escape with a message at ${after} ms`);
    const now = await page.evaluate(() => Math.round(scrollY));
    expect(now === at, `the page went from ${at} to ${now}`);
    const text = say();
    await wait(500);
    await follows(page, `one message after escape with a message at ${after} ms`);
    expect(await page.evaluate((t) => window.list.innerText.includes(t), text), 'the next message is not shown');
  }
}

const shown = (page) =>
  page.evaluate(() => {
    const t = window.target;
    const r = t.getBoundingClientRect();
    const hits = Array.from({ length: 14 }, (_, n) => document.elementFromPoint(r.left + r.width / 2, r.top + 1 + (n * (r.height - 2)) / 13));
    const over = hits.find((hit) => !hit || !t.contains(hit));
    return { whole: hits.filter((hit) => hit && t.contains(hit)).length, over: over?.closest('[id]')?.id, top: Math.round(r.top) };
  });

const pageAt = (page, top) => page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), top);

async function clear(page, move) {
  await move();
  await wait(500);
  const from = await page.evaluate(() => [Math.round(scrollY), window.target.getBoundingClientRect().top]);
  await page.keyboard.press('Escape');
  await wait(800);
  const mine = await shown(page);
  expect(mine.whole === 14, `${mine.whole} of 14 points of the button show at ${mine.top}, under ${mine.over}`);
  const { ring, places } = await look(page);
  expect(ring, 'the button has no ring');
  await page.evaluate(([y, top]) => {
    window.target.blur();
    scrollTo({ top: y, behavior: 'instant' });
    window.list.scrollTop += window.target.getBoundingClientRect().top - top;
  }, from);
  await wait(300);
  const again = await page.evaluate(() => [Math.round(scrollY), window.target.getBoundingClientRect().top]);
  expect(again[0] === from[0] && Math.abs(again[1] - from[1]) <= LINE_PX, `the button was put back at ${again}, not at ${from}`);
  await page.evaluate(() => window.target.focus());
  await wait(800);
  if ((await shown(page)).whole < 14) return;
  const own = (await look(page)).places;
  const far = places.split(',').some((place, n) => Math.abs(place - own.split(',')[n]) > 2);
  expect(!far, `rests at ${places}, and the browser's own focus at ${own}`);
}

async function put(page, top) {
  for (let n = 0; n < 6; n += 1) {
    const off = await page.evaluate((y) => {
      const by = window.target.getBoundingClientRect().top - y;
      window.list.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
      window.list.scrollTop += by;
      return Math.abs(by);
    }, top);
    if (off < 1) return;
    await wait(150);
  }
  throw new Error(`the button never got to ${top}`);
}

async function rests(page) {
  return page.evaluate(() => {
    const found = new Set();
    for (let top = 0; top <= document.documentElement.scrollHeight - innerHeight; top += 20) {
      scrollTo({ top, behavior: 'instant' });
      found.add(Math.round(scrollY));
    }
    return [...found];
  });
}

async function pageMoves(page, plan) {
  await choose(page, MORE, 'end');
  await wheelUp(page);
  await choose(page, MORE, 'here');
  const { from, to, top } = plan(await rests(page), await page.evaluate(() => innerHeight));
  await pageAt(page, from);
  await put(page, top + to - from);
  await clear(page, () => pageAt(page, to));
  return page.evaluate(() => Math.round(scrollY));
}

const cutByList = (page) =>
  page.evaluate(() => {
    const r = window.target.getBoundingClientRect();
    window.list.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
    window.list.scrollTop += r.top + r.height / 2 - window.list.getBoundingClientRect().bottom;
  });

async function friend(page, phone) {
  if (phone) await page.locator('#profile-message').evaluate((button) => button.click());
  else {
    await page.locator('#user-panel').waitFor();
    await page.hover('#user-panel', { position: { x: 20, y: 300 } });
    await page.locator('#friend-chat-ann').waitFor({ state: 'attached' });
    await wait(300);
    await page.evaluate(() => document.querySelector('#friend-chat-ann').click());
    await page.mouse.move(700, 100);
  }
  await page.locator('#friend-chat-log').waitFor();
}

const PINS = '#group-pins';
const CHAT = '#friend-chat';
const VIEWER = 'dialog:modal';
const VIEW_MENU = '#board-view-menu';
const MENU = '[role=menu]';
const CALL = '#voice-sheet';
const BELL = '#notifications-panel';
const DRAWER = '[data-drawer-open]';
const PIN_SHEET = '[data-sheet-open] #pin-sheet';
const EMOTE_CARD = '[data-emote-sheet]';
const openNow = (page) => page.evaluate((all) => all.filter((one) => document.querySelector(one)).join(), [CALL, VIEWER, BELL, MENU, VIEW_MENU, EMOTE_CARD, PIN_SHEET, PINS, CHAT, DRAWER]);

async function closes(page, steps, pause = 400) {
  for (const [n, step] of steps.entries()) {
    await page.keyboard.press('Escape');
    await wait(pause);
    const now = await openNow(page);
    expect(now === step.join(), `escape ${n + 1} leaves "${now}", not "${step.join()}"`);
  }
}

const withChat = (path, ready, ...steps) => [
  path,
  async (page) => {
    await friend(page);
    await page.locator('#friend-chat-text').click();
    await page.keyboard.type('hey');
    await ready(page);
    await wait(300);
    await closes(page, steps);
  },
  1280
];

const pins = (ready, ...steps) => withChat('/groups/slop', ready, ...steps);

async function pinsByMouse(page) {
  await page.locator('#group-pins-open').click();
  await page.locator(`${PINS} [data-pin-pictures] button`).waitFor();
}

async function pinsByKey(page) {
  await page.locator('#group-pins-open').focus();
  await page.keyboard.press('Enter');
  await page.locator(`${PINS} [data-pin-pictures] button`).focus();
}

const HIGHEST = 330;

async function inView(page, list, what) {
  const id = await page.evaluate(
    ([from, inside, low]) => {
      const edge = Math.max(60, document.querySelector(from).getBoundingClientRect().top);
      const fits = (el) => el.getBoundingClientRect().top > edge + 8 && el.getBoundingClientRect().bottom < low;
      return [...document.querySelectorAll(`${from} [data-id]`)].find((line) => fits(line) && line.querySelector(inside))?.dataset.id;
    },
    [list, what, list === '#chat-lines' ? HIGHEST : 800]
  );
  expect(id, `no line of ${list} with ${what} is in view`);
  return page.locator(`${list} [data-id="${id}"]`);
}

async function moreOf(page, list) {
  const line = await inView(page, list, MORE);
  await line.hover();
  await line.locator(MORE).click();
}

const NAME = '[data-from=ann][role=button]';
const nameOf = async (page) => (await inView(page, '#chat-lines', NAME)).locator(NAME).last().click();

const OPENS = {
  'pinned messages': [PINS, '/groups/slop', (page) => page.locator('#group-pins-open').click()],
  manage: [VIEWER, '/groups/kept', (page) => page.locator('#group-manage-open').click()],
  'leave group': [VIEWER, '/groups/slop', (page) => page.locator('#room-leave').click()],
  'the menu of a message': [MENU, '/groups/slop', (page) => moreOf(page, '#chat-lines')],
  'the menu of a message in the chat': [MENU, '/groups/slop', (page) => moreOf(page, '#friend-chat-log')],
  'a person': [VIEWER, '/groups/kept', nameOf],
  'the bell': [BELL, '/groups/slop', (page) => page.locator('#notifications').first().click()]
};
const LABELS_COME = 900;

async function callAnn(page) {
  await page.locator('#friend-chat-call').click();
  await page.locator('#voice-bar, #voice-pip').first().waitFor();
}

const inCall = (page) => page.locator('#voice-bar, #voice-pip').count();

const overChat = (name, rests, call) => {
  const [box, path, press] = OPENS[name];
  return [
    path,
    async (page) => {
      await friend(page);
      if (call) await callAnn(page);
      await page.locator('#chat-lines [data-id]').last().waitFor();
      await wait(600);
      await press(page);
      await page.locator(box).waitFor();
      if (!rests) await page.mouse.move(640, 5);
      await wait(LABELS_COME);
      expect((await openNow(page)) === [box, CHAT].join(), `"${await openNow(page)}" is open to begin with`);
      await closes(page, [[CHAT], []], LABELS_COME);
      expect(!call || (await inCall(page)), 'the call has ended');
    },
    1280
  ];
};

const opened = Object.fromEntries(
  Object.keys(OPENS).flatMap((name) => [
    [`${name} over a friend chat, the mouse rests`, overChat(name, true)],
    [`${name} over a friend chat, the mouse is away`, overChat(name, false)],
    [`${name} over a friend chat in a call`, overChat(name, false, true)]
  ])
);

const byKey = async (page, button) => {
  await page.keyboard.press('Shift');
  await page.locator(button).focus();
  await page.keyboard.press('Enter');
};

async function showCall(page) {
  await byKey(page, '#voice-bar-grab');
  await page.locator(`${CALL} button`).first().focus();
  await wait(LABELS_COME);
}

const onPhone = (path, ready, ...steps) => [
  path,
  async (page, size, say) => {
    await ready(page, say);
    for (const pause of [300, LABELS_COME]) {
      if (pause > 300) await ready(page, say);
      await closes(page, steps, pause);
    }
  },
  390
];

const phoneChat = async (page) => {
  await friend(page, true);
  await wait(400);
};

const callOverChat = async (page) => {
  await phoneChat(page);
  if (!(await inCall(page))) await callAnn(page);
  await showCall(page);
};

const callOver = (press, what) => async (page) => {
  if (!(await inCall(page))) {
    await page.locator('#user-drawer-open').click();
    await page.locator('#dms-open').click();
    await page.locator(CHAT).getByText('ann').first().click();
    await callAnn(page);
    await wait(400);
    await closes(page, [[DRAWER], []], LABELS_COME);
  }
  await press(page);
  await page.locator(what).waitFor();
  await wait(400);
  if (what === DRAWER) await page.evaluate(() => document.querySelector('#voice-bar-grab').click());
  await (what === DRAWER ? page.locator(`${CALL} button`).first().focus() : showCall(page));
  await wait(LABELS_COME);
  expect((await openNow(page)) === [CALL, what].join(), `"${await openNow(page)}" is open to begin with`);
};

const overDrawerChat = (button, what) => async (page) => {
  await page.locator('#user-drawer-open').click();
  await page.locator('#dms-open').click();
  await page.locator(CHAT).getByText('ann').first().click();
  await page.locator('#friend-chat-log').waitFor();
  await page.evaluate((s) => document.querySelector(s).click(), button);
  await page.locator(what).waitFor();
  await wait(400);
};

const COMPOSING = { key: 'Escape', isComposing: true, bubbles: true, cancelable: true };

const viewed = (page) => page.locator(VIEWER).waitFor();

async function left(page, say) {
  await choose(page, MORE, 'end');
  await wheelUp(page);
  await page.keyboard.press('Escape');
  await wait(800);
  const now = await look(page);
  expect(now.seen && now.ring, `the button is not back at ${now.top}`);
  const before = await rest(page);
  expect(before.gap > 48, `the chat is only ${before.gap} from its end`);
  say();
  say();
  await wait(700);
  const after = await look(page);
  expect(after.top === now.top, `new messages moved the button from ${now.top} to ${after.top}`);
  const { paused, count } = await rest(page);
  expect(paused && count === '2', `the bar counts ${count}, paused ${paused}`);
}

const nextFrames = (page, run) =>
  page.evaluate((body) => {
    window.addEventListener(
      'keydown',
      () => {
        let n = 0;
        const step = new Function('n', body);
        const tick = () => {
          n += 1;
          step(n);
          if (n < 10) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      },
      { capture: true, once: true }
    );
  }, run);

async function atOnce(page) {
  await choose(page, MORE, 'middle');
  await wheelUp(page);
  await nextFrames(page, 'if (n === 2) window.early = window.target.getBoundingClientRect().top');
  await page.keyboard.press('Escape');
  await wait(800);
  const now = await look(page);
  const early = Math.round(await page.evaluate(() => window.early));
  expect(now.seen, `the button is out of view at ${now.top}`);
  expect(early === now.top, `two frames after escape the button was at ${early}, and rests at ${now.top}`);
}

async function lateRows(page) {
  await choose(page, MORE, 'middle');
  await wheelUp(page);
  await nextFrames(page, "if (n === 4) { window.list.style.overflowAnchor = 'none'; window.list.querySelector('[data-line-actions]').parentElement.style.paddingTop = '900px'; }");
  await page.keyboard.press('Escape');
  await wait(800);
  const now = await look(page);
  expect(now.seen, `a row that grew late left the button at ${now.top}`);
}

async function movedOn(page) {
  await choose(page, MORE, 'middle');
  await wheelUp(page);
  await nextFrames(page, 'if (n === 1) { document.activeElement.blur(); window.list.scrollTop = 40; }');
  await page.keyboard.press('Escape');
  await wait(800);
  const top = await page.evaluate(() => Math.round(window.list.scrollTop));
  expect(top === 40, `the list went to ${top} after the focus had moved on`);
}

const scrollBarsOfAnIphone = (page) =>
  page.evaluate(() => {
    const clean = (sheet) => {
      for (let n = sheet.cssRules.length - 1; n >= 0; n -= 1) {
        const rule = sheet.cssRules[n];
        if (rule.selectorText?.includes('::-webkit-scrollbar')) sheet.deleteRule(n);
        else if (rule.cssRules) clean(rule);
      }
    };
    for (const sheet of document.styleSheets) clean(sheet);
  });

const TAP_AGAIN = 550;

async function lineMore(page, { phone }) {
  await page.locator(`#chat-lines ${MORE}`).last().waitFor({ state: 'attached' });
  await wait(600);
  await page.evaluate(() => {
    const above = [...document.querySelectorAll('#chat-lines [data-id]')].filter((el) => el.getBoundingClientRect().bottom < innerHeight / 2);
    above.at(-1).setAttribute('data-try', '');
  });
  const line = page.locator('[data-try]');
  if (!phone) await line.hover();
  else
    await line.evaluate(async (el) => {
      const words = [...el.querySelectorAll('*')].find((one) => !one.children.length && /^line \d+$/.test(one.textContent));
      const r = words.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 5, isPrimary: true, clientX: r.left + 10, clientY: r.top + r.height / 2 };
      words.dispatchEvent(new PointerEvent('pointerover', at));
      words.dispatchEvent(new PointerEvent('pointerdown', at));
      await new Promise((done) => setTimeout(done, 700));
      words.dispatchEvent(new PointerEvent('pointerup', at));
      await new Promise((done) => setTimeout(done, 500));
    });
  return `[data-try] ${MORE}`;
}

async function memberRole(page, { phone }) {
  if (phone) {
    await page.locator('#group-drawer-open').tap();
    await page.waitForFunction((drawer) => document.activeElement.closest(drawer), DRAWER);
    await wait(600);
  }
  await page.locator('#group-roster [data-member=cleo]').evaluate((row) => row.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })));
  await page.locator('#roster-peek-cleo-mod [data-card-action=info]').evaluate((info) => info.click());
  return '#member-info-add-role';
}

async function viewer(page, { phone }, say) {
  await friend(page, phone);
  await wait(400);
  say('picture');
  await page.locator('#friend-chat-log img[src*=pinned]').last().click();
  await viewed(page);
  await wait(400);
  return '#chat-media-download';
}

const pressedAgain = (find) => async (page, size, say) => {
  await wait(900);
  const button = page.locator(await find(page, size, say));
  const press = async () => {
    await wait(TAP_AGAIN);
    await (size.phone ? button.tap() : button.click());
    await wait(400);
    return page.locator(MENU).count();
  };
  for (const round of [1, 2]) {
    expect((await press()) === 1, `press ${round * 2 - 1} does not open the menu`);
    expect((await press()) === 0, `press ${round * 2} leaves the menu open`);
    expect(await button.evaluate((el) => el === document.activeElement), `press ${round * 2} does not leave the focus on the button`);
  }
  expect((await press()) === 1, 'the last press does not open the menu');
  await wait(TAP_AGAIN);
  await (size.phone ? page.touchscreen.tap(12, 300) : page.mouse.click(700, 12));
  await wait(400);
  expect((await page.locator(MENU).count()) === 0, 'a press beside the menu leaves it open');
};

const AGAIN = Object.fromEntries(
  [
    ['a message', '/groups/slop', lineMore],
    ['a member', '/groups/kept', memberRole],
    ['a picture', '/profile/ann', viewer],
    ['the own picture', '/profile/billy', async () => '#profile-picture']
  ].flatMap(([name, path, find]) => [1280, 390].map((width) => [`the button of the open menu of ${name} pressed again at ${width}`, [path, pressedAgain(find), width]]))
);

const lower = (page, width) => async () => {
  await page.setViewportSize({ width, height: LOW });
  await wait(800);
};

const CASES = {
  'thread, in view': ['/board/g/t1-g', (page) => choose(page, MORE, 'middle').then(() => still(page))],
  'thread, scrolled away': ['/board/g/t1-g', (page) => choose(page, MORE, 'middle').then(() => away(page, () => wheelUp(page)))],
  'thread, the window gets lower': ['/board/g/t1-g', (page, size) => choose(page, MORE, 'middle', 'low').then(() => away(page, lower(page, size.width)))],
  'chat, in view': ['/groups/slop', (page) => choose(page, MORE, 'end').then(() => still(page))],
  'chat, scrolled away': ['/groups/slop', (page) => choose(page, MORE, 'end').then(() => away(page, () => wheelUp(page)))],
  'chat at its end, the window gets lower': ['/groups/slop', (page, size) => choose(page, MORE, 'end').then(() => stays(page, lower(page, size.width)))],
  'chat at its end, a message lands with escape': ['/groups/slop', (page, size, say) => lands(page, say, [-30, 0, 40, 100])],
  'chat, scrolled up by hand, messages land after escape': ['/groups/slop', (page, size, say) => left(page, say)],
  'thread, the button is back at once': ['/board/g/t1-g', atOnce],
  'thread, a row grows late': ['/board/g/t1-g', lateRows],
  'thread, the focus moves on': ['/board/g/t1-g', movedOn],
  'chat, the button is behind the title bar': ['/groups/slop', (page) => pageMoves(page, (at) => ({ from: 0, to: at.at(-1), top: 26 })), 800],
  'chat, the title bar covers half of the button': ['/groups/slop', (page) => pageMoves(page, (at) => ({ from: 0, to: at.at(-1), top: 42 })), 800],
  'chat, the page rests where the browser would leave it': [
    '/groups/slop',
    (page) => pageMoves(page, (at, height) => ({ from: at.at(-1), to: 0, top: Math.ceil((at.at(-1) + at.at(-2)) / 2 + height / 2) })),
    800
  ],
  'chat, the window cuts the button': ['/groups/slop', (page) => pageMoves(page, (at, height) => ({ from: 0, to: 0, top: height - 12 })), 1280],
  'friend chat, the paused bar hides the button': ['/profile/ann', async (page, { phone }) => {
    await friend(page, phone);
    await choose(page, `#friend-chat-log ${MORE}`, 'middle');
    await clear(page, () => cutByList(page));
  }],
  'friend chat at its end, a message lands with escape': ['/profile/ann', async (page, { phone }, say) => {
    await friend(page, phone);
    await lands(page, () => say('dm'), [-30, 0, 40, 100], `#friend-chat-log ${MORE}`);
  }],
  'pinned messages over a friend chat, a picture by mouse': pins(async (page) => {
    await pinsByMouse(page);
    await page.locator(`${PINS} [data-pin-pictures] button`).click();
    await viewed(page);
  }, [PINS, CHAT], [CHAT], []),
  'pinned messages over a friend chat, a picture by key': pins(async (page) => {
    await pinsByKey(page);
    await page.keyboard.press('Enter');
    await viewed(page);
  }, [PINS, CHAT], [CHAT], []),
  'pinned messages over a friend chat, an empty place pressed': pins(async (page) => {
    await pinsByMouse(page);
    await page.locator(`${PINS} .font-semibold`).first().click();
    await page.waitForFunction(() => document.activeElement === document.body);
  }, [CHAT], []),
  'pinned messages under a friend chat, the focus on a button of the chat': pins(async (page) => {
    await pinsByKey(page);
    await page.locator('#friend-chat-picture').focus();
  }, [PINS], []),
  'pinned messages under a friend chat, a label at the button of the chat': pins(async (page) => {
    await pinsByKey(page);
    await page.locator('#friend-chat-close').focus();
    await page.locator('[role=tooltip]').waitFor();
  }, [PINS, CHAT], [PINS], []),
  'pinned messages under a friend chat, the focus in its text': pins(async (page) => {
    await pinsByKey(page);
    await page.locator('#friend-chat-text').focus();
  }, [PINS], []),
  'view options, the focus on a button of a friend chat': withChat('/board/g', async (page) => {
    await page.locator('#board-view').click();
    await page.locator(VIEW_MENU).waitFor();
    await page.locator('#friend-chat-picture').focus();
  }, [VIEW_MENU], []),
  ...opened,
  'pinned messages over a friend chat, closed by their button': pins(async (page) => {
    await pinsByMouse(page);
    await page.locator('#group-pins-open').click();
    await page.locator(PINS).waitFor({ state: 'detached' });
  }, []),
  'a call was begun in a friend chat, the focus is nowhere': [
    '/groups/slop',
    async (page) => {
      await friend(page);
      await callAnn(page);
      await wait(400);
      await page.evaluate(() => document.activeElement.blur());
      await closes(page, [[]]);
      expect(await inCall(page), 'the call has ended');
    },
    1280
  ],
  'phone, the call window over a friend chat': onPhone('/profile/ann', callOverChat, [CHAT], []),
  'phone, the call window over the account page': onPhone('/groups/slop', callOver((page) => byKey(page, '#user-drawer-open'), DRAWER), [DRAWER], []),
  'phone, the call window over the menu of a group': onPhone('/groups/slop', callOver((page) => byKey(page, '#group-drawer-open'), DRAWER), [DRAWER], []),
  'phone, the call window over pinned messages': onPhone('/groups/slop', callOver((page) => byKey(page, '#pin-sheet-open'), PIN_SHEET), [PIN_SHEET], []),
  'phone, the call window over the card of an emote': onPhone('/groups/slop', callOver((page) => page.locator(`#chat-lines [data-emote="${EMOTE}"]`).last().tap(), EMOTE_CARD), [EMOTE_CARD], []),
  'phone, a call ends in its window over a friend chat': [
    '/profile/ann',
    async (page, size, say) => {
      await callOverChat(page);
      say('hang up');
      await page.locator('#voice-bar').waitFor({ state: 'detached' });
      expect((await openNow(page)) === CHAT, `the call left "${await openNow(page)}"`);
      await closes(page, [[]]);
    },
    390
  ],
  'phone, a label in a friend chat': onPhone('/profile/ann', async (page) => {
    await phoneChat(page);
    await page.keyboard.press('Shift');
    await page.locator('#friend-chat-call').focus();
    await page.locator('[role=tooltip]').waitFor();
  }, [CHAT], []),
  'phone, a word being composed in a friend chat': onPhone('/profile/ann', async (page) => {
    await phoneChat(page);
    await page.locator('#friend-chat-text').focus();
    await page.evaluate((key) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', key)), COMPOSING);
    await wait(400);
    expect((await openNow(page)) === CHAT, 'the key of the composed word closed the chat');
  }, []),
  'phone, the bell over a friend chat': onPhone('/groups/slop', overDrawerChat('#drawer-notifications', BELL), [CHAT, DRAWER], [DRAWER], []),
  'phone, the settings over a friend chat': onPhone('/groups/slop', overDrawerChat('#settings', VIEWER), [CHAT, DRAWER], [DRAWER], []),
  'phone, a picture in a friend chat': onPhone('/profile/ann', async (page, say) => {
    await phoneChat(page);
    say('picture');
    await page.locator('#friend-chat-log img[src*=pinned]').last().click();
    await viewed(page);
    await wait(400);
  }, [CHAT], []),
  'phone, the menu of a message in a friend chat': onPhone('/profile/ann', async (page) => {
    await phoneChat(page);
    await byKey(page, `#friend-chat-log [data-id="177"] ${MORE}`);
    await page.locator(MENU).waitFor();
  }, [CHAT], []),
  'a label reached by key beside a friend chat': pins(async (page) => {
    await page.locator('#room-leave').focus();
    await page.locator('[role=tooltip]').waitFor();
  }, [CHAT]),
  'profile picture at 700': [
    '/profile/billy',
    async (page, { phone }, say, engine) => {
      await page.locator('#profile-picture').waitFor();
      if (phone && engine === 'webkit') await scrollBarsOfAnIphone(page);
      await wait(900);
      await page.evaluate(() => scrollTo({ top: 700, behavior: 'instant' }));
      await choose(page, '#profile-picture', 'here');
      expect((await look(page)).places === '700', 'the page is not at 700');
      await still(page);
    }
  ],
  ...AGAIN
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = SIZES.flatMap((size) => Object.entries(CASES).filter(([, [, , width]]) => !width || width === size.width).map(([name, [path, run]]) => ({ name: `${engine} ${size.width}: ${name}`, size, path, run }))).filter((job) => ONLY.test(job.name));
    await Promise.all(
      many(LANES, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const { context, page, say } = await open(browser, engine, job.size, job.path);
          try {
            await job.run(page, job.size, say, engine);
            console.log(`PASS  ${job.name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${job.name}: ${e.message.split('\n')[0]}`);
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
