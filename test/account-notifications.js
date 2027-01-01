const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 2);
const TIMES = Number(process.env.TIMES || 20);
const SHOTS = process.env.SHOTS || '';
const BEFORE = '/before';
const NOW = Date.now();
const SIZES = [
  [320, 568],
  [360, 740],
  [390, 844],
  [430, 932],
  [740, 360]
];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const lands = (page, what, there, arg) =>
  page.waitForFunction(there, arg, { timeout: 8000 }).catch(async (e) => {
    if (e.name !== 'TimeoutError') throw e;
    const now = await page.evaluate(() => ({ steps: history.length, onSheetStep: !!history.state?.mobileSheet, path: location.pathname }));
    throw new Error(`${what} did not come in 8 seconds, open: ${(await layers(page)) || 'nothing'}, ${JSON.stringify(now)}`);
  });
const same = (now, want, what) => expect(JSON.stringify(now) === JSON.stringify(want), `${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
const person = (name) => ({ name, bio: '', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true });
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const news = (id, kind, name, more) => ({ id, kind, name, actor: name, verified: true, avatar: null, at: NOW - (100 - id) * 60000, read: false, text: '', session: null, ...more });
const NEWS = [
  news(16, 'follow', 'pal2'),
  news(15, 'dm', 'pal1', { text: 'hello there' }),
  news(14, 'chat', 'pal1', { text: 'words', channel: 'club/general' }),
  news(13, 'mention', 'fo3', { text: 'words for ann', channel: 'club/general' }),
  news(12, 'shield', 'fo3', { text: 'a new phone' }),
  news(11, 'friend_ask', 'pal3', { text: 'ask1' })
];

function answer(p) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/following') return ['fo3', ...Array.from({ length: 30 }, (_, i) => `pal${i}`)].map(person);
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: [] };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: [] };
  if (p === '/api/groups') return [group];
  if (p === '/api/explore') return { yours: [group], discover: [] };
  if (p === '/api/anon-requests') return { requests: [{ id: 'ask1', board: 'random', slug: 'hello', postId: 7, status: 'pending', incoming: true, from: { name: 'pal3', avatar: null, verified: true } }] };
  if (p === '/api/anon-requests/ask1/accept') return { name: 'pal3' };
  if (p === '/api/notifications/read' || /^\/api\/groups\/\w+\/channels\/\w+\/read$/.test(p)) return { ok: true };
  if (p === '/api/notifications') return { settings: {}, items: NEWS };
  if (p === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/people') return [];
  if (p === '/api/dms') return [];
  const dm = p.match(/^\/api\/dm\/(\w+)$/);
  if (dm) return { name: dm[1], friends: true, lines: [] };
  const user = p.match(/^\/api\/users\/(\w+)$/);
  if (user) return { ...person(user[1]), followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (p.endsWith('/about-blocks')) return { cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, blocks: [] };
  return null;
}

async function open(browser, engine, path, none = [], ready = 'button#user-drawer-open', slow = false, own = {}, { wide = false, linked = null } = {}) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(wide ? { viewport: { width: 1280, height: 850 } } : { ...device, viewport: { width: 390, height: 844 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  const net = { sockets: new Set(), wait: null, off: false };
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage(async (data) => {
      let type = '';
      try {
        type = JSON.parse(data).type;
      } catch {
        return;
      }
      if (type !== 'hello') return;
      await linked;
      socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      net.sockets.add(socket);
    });
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const at = new URL(route.request().url()).pathname;
    if (at === '/api/following') await net.wait;
    const body = own[at] ?? (none.includes(at) ? [] : answer(at));
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const files = Object.fromEntries(
    Object.keys(FILES).map((name) => {
      const file = { asked: false };
      file.held = new Promise((done) => (file.come = done));
      return [name, file];
    })
  );
  for (const [name, match] of slow ? Object.entries(FILES) : []) {
    await context.route(match, async (route) => {
      files[name].asked = true;
      await files[name].held;
      if (net.off) return route.abort('internetdisconnected').catch(() => undefined);
      await route.continue().catch(() => undefined);
    });
  }
  await context.route(
    (url) => url.href === `${BASE}/`,
    (route) => (net.off ? route.abort('internetdisconnected') : route.fallback())
  );
  await context.route(`${BASE}${BEFORE}`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>before</title>' }));
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${BASE}${BEFORE}`);
  await page.goto(`${BASE}${path}`);
  await page.waitForFunction((sel) => !!document.querySelector(sel) && !!document.querySelector('#user-drawer, #user-panel'), wide ? '#user-panel' : ready);
  await wait(500);
  return { context, page, net, files };
}

const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const look = (page) =>
  page.evaluate(() => {
    const drawer = document.querySelector('#user-drawer');
    const list = document.querySelector('#account-page');
    const rows = list?.lastElementChild;
    return {
      open: !!document.querySelector('[data-drawer-open]') && getComputedStyle(drawer).visibility === 'visible',
      left: drawer?.getBoundingClientRect().left,
      scroll: list?.scrollTop,
      tall: list?.scrollHeight,
      held: rows?.style.minHeight,
      folds: [...document.querySelectorAll('#friends [aria-expanded]')].map((b) => `${b.id}:${b.ariaExpanded}`).join(' ')
    };
  });
const FILES = { chat: /\/FriendChat[-.][^/]*(js|tsx)(\?.*)?$/, news: /\/Notifications[-.][^/]*(js|tsx)(\?.*)?$/, settings: /\/UserModal[-.][^/]*(js|tsx)(\?.*)?$/ };
const LAYERS = { news: '#notifications-panel', settings: '#user-modal', chat: '#friend-chat', account: '[data-drawer-open]', notice: '#offline' };
const layers = (page) => page.evaluate((all) => Object.keys(all).filter((name) => document.querySelector(all[name])).join(' '), LAYERS);
async function shows(page, want, when) {
  await page.waitForFunction(([all, names]) => Object.keys(all).filter((name) => document.querySelector(all[name])).join(' ') === names, [LAYERS, want], { timeout: 8000 }).catch(() => undefined);
  await wait(150);
  same(await layers(page), want, when);
}

async function sideways(page) {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('#user-panel').waitFor();
  await wait(400);
}

async function upright(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => !!document.querySelector('#user-drawer'));
  await wait(400);
}

async function account(page) {
  await page.locator('#user-drawer-open').tap();
  await page.waitForFunction(() => document.querySelector('[data-drawer-open]') && document.querySelector('#user-drawer').getBoundingClientRect().right <= innerWidth + 0.5);
  await page.locator('#groups-list-fold').waitFor();
}

async function scrolledAndFolded(page) {
  await account(page);
  await page.evaluate(() => {
    const at = document.querySelector('#account-page');
    at.scrollTop += document.querySelector('#groups-list-fold').getBoundingClientRect().top - at.getBoundingClientRect().top - 150;
  });
  await wait(100);
  await page.locator('#groups-list-fold').tap();
  await wait(900);
  const was = await look(page);
  expect(was.scroll > 100 && /groups-list-fold:false/.test(was.folds) && was.held, `nothing to keep: ${JSON.stringify(was)}`);
  return was;
}

const tell = (net, frame) => [...net.sockets].at(-1).send(JSON.stringify(frame));
const back = (page) => page.evaluate(() => history.back());
const WAYS = {
  back,
  'the close button': (page) => page.locator('#notifications-close').tap(),
  'a tap outside': (page) => page.touchscreen.tap(200, 60),
  'a tap on the strip': (page) => page.touchscreen.tap(8, 60),
  'a drag': async (page, engine) => {
    const box = await page.locator('#notifications-panel [data-sheet-grab]').boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + 10;
    if (engine === 'chromium') {
      const cdp = await page.context().newCDPSession(page);
      const touch = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at === undefined ? [] : [{ x, y: at }] });
      await touch('touchStart', y);
      for (let by = 40; by <= 320; by += 40) {
        await touch('touchMove', y + by);
        await wait(20);
      }
      await wait(100);
      await touch('touchMove', y + 321);
      await touch('touchEnd');
      return cdp.detach();
    }
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 320, { steps: 8 });
    await page.mouse.up();
  },
  escape: (page) => page.keyboard.press('Escape')
};
const lostUnder = (page) =>
  page
    .waitForFunction(() => (document.querySelector('[data-drawer-open]') ? !!history.state?.mobileSheet && 'nothing' : 'the account sheet'), null, { timeout: 3000 })
    .then((lost) => lost.jsonValue())
    .catch((e) => (e.name === 'TimeoutError' ? 'the step back of the account sheet' : Promise.reject(e)));
const BUTTONS = ['drawer-notifications', 'notifications-new'];
const leaves = async (page, path = '/people') => {
  const now = await page.evaluate(() => ({ path: location.pathname, held: !!history.state?.mobileSheet }));
  same(now, { path, held: false }, 'the page after the last sheet');
  await back(page);
  await page.waitForURL(`**${BEFORE}`);
};
const SHEET_OF = { 'drawer-notifications': 'news', 'notifications-new': 'news', settings: 'settings', 'dms-open': 'chat', 'friends-manage': 'chat', 'friend-pal1': 'chat' };
async function slowly(start, presses, order, turn) {
  const { page, files } = await start('/people', [], undefined, true);
  await account(page);
  const steps = await page.evaluate(() => history.length);
  for (const id of presses) {
    await page.locator(`#${id}`).tap();
    await wait(100);
    same(await layers(page), 'account', `after pressing ${id} with its file on the way`);
  }
  for (const id of presses) expect(files[SHEET_OF[id]].asked, `the file behind ${id} was not asked for`);
  for (const name of order) {
    files[name].come();
    await wait(400);
  }
  for (const file of Object.values(files)) file.come();
  const top = SHEET_OF[presses.at(-1)];
  await shows(page, `${top} account`, 'once the files came');
  if (turn) {
    await sideways(page);
    await upright(page);
    await shows(page, `${top} account`, 'after a turn');
  }
  same(await page.evaluate(() => history.length), steps, 'the steps with both open');
  await back(page);
  await shows(page, 'account', 'the first back');
  await back(page);
  await shows(page, '', 'the second back');
  same(await page.evaluate(() => history.length), steps, 'the steps at the end');
  await leaves(page);
}
async function offline(start, presses) {
  const got = await start('/people', [], undefined, true);
  await account(got.page);
  await got.page.evaluate(() => (window.samePage = true));
  got.net.off = true;
  for (const id of presses) await got.page.locator(`#${id}`).tap();
  return got;
}
const cutOff = (files) => Object.values(files).forEach((file) => file.come());
const online = async (page, net) => {
  net.off = false;
  await page.evaluate(() => dispatchEvent(new Event('online')));
};
async function opensOnline(page, top) {
  await shows(page, `${top} account`, 'back online');
  await wait(2500);
  same(await layers(page), `${top} account`, 'a while after');
  expect(await page.evaluate(() => window.samePage), 'the page loaded again');
  await back(page);
  await shows(page, 'account', 'the first back');
  await back(page);
  await shows(page, '', 'the second back');
  await leaves(page);
}
const lines = [1, 2, 3].map((id) => ({ id, from: 'pal1', text: `line ${id}`, at: NOW - (4 - id) * 60000 }));
async function withUnread(start, box = { read: 1, puts: 0, lines }) {
  const own = {
    get '/api/dms'() {
      return [{ id: 'pal1', ...person('pal1'), last: box.lines.at(-1), unread: box.lines.filter((l) => l.id > box.read).length }];
    },
    get '/api/dm/pal1'() {
      return { name: 'pal1', friends: true, lines: box.lines };
    }
  };
  const got = await start('/people', [], undefined, true, own);
  got.page.on('request', (request) => {
    if (request.method() !== 'PUT' || !request.url().endsWith('/api/dm/pal1/read')) return;
    box.puts += 1;
    box.read = request.postDataJSON().id;
  });
  await account(got.page);
  return { ...got, box };
}
const unread = (page) =>
  page.evaluate(() => [document.querySelector('#dms-open span').textContent, document.querySelector('#friend-pal1').lastElementChild.textContent]);
async function staysUnread(page, box) {
  await wait(300);
  same(box.puts, 0, 'the times the chat was marked read');
  if (!(await page.evaluate(() => !!document.querySelector('[data-drawer-open]')))) await account(page);
  same(await unread(page), ['2', '2 new'], 'the unread numbers');
  await page.reload();
  await page.locator('#user-drawer-open').waitFor();
  await wait(800);
  same(box.puts, 0, 'the times it was marked read after a reload');
  if (!(await page.evaluate(() => !!document.querySelector('[data-drawer-open]')))) await account(page);
  same(await unread(page), ['2', '2 new'], 'the unread numbers after a reload');
}
const BOTH_SIZES = [['a phone', false], ['a computer', true]];
const drawnLines = (page) => page.evaluate(() => (document.querySelector('#friend-chat-log')?.innerText.match(/line \d+/g) ?? []).map((line) => Number(line.slice(5))));
const settled = async (read, want, what) => {
  const end = Date.now() + 8000;
  for (let now = await read(); ; now = await read()) {
    if (JSON.stringify(now) === JSON.stringify(want) || Date.now() > end) return same(now, want, what);
    await wait(50);
  }
};
async function serverSaves(page, box) {
  await page.route(/\/api\/dm\/pal1(\/shield\/nudge)?$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const { text = '', kind, mascot, viewing, seen } = route.request().postDataJSON();
    const notice = route.request().url().endsWith('/nudge') ? { text: '', notice: 'shield_nudge' } : {};
    const id = 1 + Math.max(0, ...box.lines.map((l) => l.id));
    const line = { id, from: 'ann', to: 'pal1', text: text || 'mood', at: NOW + id, images: [], reply: null, ...(mascot ? { kind, mascot } : {}), ...notice };
    box.lines = [...box.lines, line];
    if (viewing !== false) box.read = Math.max(box.read, Math.min(id, seen ?? id));
    box.sent = (box.sent ?? 0) + 1;
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(line) });
  });
}
async function setUpToChatPrivately(page) {
  const json = (body) => (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/shield/config', json({ enabled: { keys: true, dms: true }, allowed: true, moderation_keys: [], limits: {} }));
  await page.route('**/api/shield/me', json({ key: { kid: 'A'.repeat(22) }, history: [], logins: 1 }));
  await page.evaluate(async () => {
    const { id } = await (await fetch('/api/me')).json();
    const none = new Uint8Array(32);
    const self = { id: 'self', accountId: id, kid: new Uint8Array(16), xpk: none, edpk: none, createdMs: 1, cache: {}, x: {}, ed: {}, basic: null, link: null };
    await new Promise((done, fail) => {
      const ask = indexedDB.open('shield');
      ask.onupgradeneeded = () => ['self', 'peers', 'groupKeys', 'cache', 'seen', 'media', 'device'].forEach((name) => ask.result.createObjectStore(name));
      ask.onerror = () => fail(ask.error);
      ask.onsuccess = () => {
        const save = ask.result.transaction('self', 'readwrite');
        save.objectStore('self').put(self, 'self');
        save.oncomplete = () => done(ask.result.close());
        save.onerror = () => fail(save.error);
      };
    });
  });
  await page.reload();
  await page.locator('#user-drawer, #user-panel').first().waitFor({ state: 'attached' });
  await wait(500);
}
async function besideList(start, wide, box, how = {}) {
  const got = await start('/people', [], undefined, false, {
    get '/api/dms'() {
      return [{ id: 'pal1', ...person('pal1'), last: box.lines.at(-1), unread: box.lines.filter((l) => l.from === 'pal1' && l.id > box.read).length }, ...(box.others ?? [])];
    },
    get '/api/dm/pal1'() {
      return { name: 'pal1', friends: true, lines: box.lines, ...box.thread };
    }
  }, { ...how, wide });
  const { page } = got;
  box.marks ??= [];
  page.on('request', (request) => {
    if (request.method() !== 'PUT' || !request.url().endsWith('/api/dm/pal1/read')) return;
    box.read = Math.max(box.read, request.postDataJSON().id);
    box.marks.push(request.postDataJSON().id);
  });
  const list = async () => {
    if (!wide && !(await page.evaluate(() => !!document.querySelector('[data-drawer-open]')))) await account(page);
  };
  const say = () => {
    const id = box.lines.at(-1).id + 1;
    const line = { id, from: 'pal1', to: 'ann', text: `line ${id}`, at: NOW + id };
    box.lines = [...box.lines, line];
    tell(got.net, { type: 'dm', ...line });
  };
  return {
    ...got,
    say,
    openChat: async (name = 'pal1') => {
      await list();
      await page.locator(`#friend-${name}`).hover();
      await page.locator(wide ? `#friend-chat-${name}` : `#friend-${name}`).click();
      await page.locator('#friend-chat').waitFor();
    },
    pickChat: async (name) => {
      if (!wide) await page.locator('#friend-chat-back').click();
      await page.locator(wide ? `#friend-chat-tab-${name}` : `#friend-chat-pick-${name}`).click();
    },
    searchChat: async () => {
      await page.route('**/api/dm/pal1/search*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ lines }) }));
      await page.locator('#friend-chat-search-open').click();
      await page.locator('#friend-chat-search').fill('line');
      await page.locator('#friend-chat-search').press('Enter');
      await page.locator('#friend-chat-results').waitFor();
    },
    closeChat: async () => {
      await page.locator('#friend-chat-close').click();
      await page.waitForFunction(() => !document.querySelector('#friend-chat'));
    },
    fresh: async () => {
      await list();
      return page.evaluate((wide) => Number((wide ? document.querySelector('#friend-pal1-unread') : document.querySelector('#friend-pal1'))?.innerText.match(/(\d+)(?= new|$)/)?.[1] ?? 0), wide);
    }
  };
}
async function pressChat(page) {
  const thread = page.waitForResponse('**/api/dm/pal1');
  await page.locator('#friend-pal1').tap();
  await thread;
  await wait(150);
}
async function liveInSlowChat(start, history = lines, withLive = true) {
  const got = await withUnread(start);
  const { page, net, box } = got;
  const live = (id) => {
    const line = { id, from: 'pal1', to: 'ann', text: `line ${id}`, at: NOW + (id - 100) * 120000 };
    box.lines = [...box.lines, line];
    tell(net, { type: 'dm', ...line });
  };
  const asks = [];
  let answers = 0;
  await page.route('**/api/dm/pal1', async (route) => {
    const how = await new Promise((done) => asks.push(done));
    answers += 1;
    return how === 'fail' ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' }) : route.fallback();
  });
  cutOff(got.files);
  box.lines = history;
  if (withLive) live(100);
  await page.waitForFunction((n) => document.querySelector('#friend-pal1').lastElementChild.textContent === `${n} new`, withLive ? 3 : 2);
  await page.locator('#friend-pal1').tap();
  await page.locator(withLive ? '#friend-chat-log [data-id="100"]' : '#chat-loading').waitFor();
  await wait(600);
  const view = () =>
    page.evaluate(() => {
      const box = (el) => el && ['left', 'top', 'width', 'height'].map((side) => el.getBoundingClientRect()[side]);
      const log = document.querySelector('#friend-chat-log');
      const row = log.querySelector('#friend-chat-older-failed');
      const bones = log.querySelector('[data-chat-skeleton]');
      return { live: box(log.querySelector('[data-id="100"]')), row: box(row), words: row?.innerText.split('\n'), bones: bones && [...bones.children].map(box), room: box(log.querySelector('#chat-loading')) };
    });
  const answered = async (how) => {
    asks.at(-1)(how);
    await page.waitForFunction((sel) => document.querySelector(sel) && !document.querySelector('#chat-loading'), how === 'fail' ? '#friend-chat-older-failed' : '#friend-chat-log [data-id="3"]');
    await wait(300);
  };
  return { ...got, live, asks, open: () => asks.length - answers, view, answered, again: page.locator('#friend-chat-older-retry') };
}
const word = (id, channel, text) => ({ id: `${id}-0`, from: 'pal1', channel, text, verified: true, groups: [], avatar: null, at: id, images: [] });
const withGroups = () => {
  const channels = [group.channels[0], { name: 'memes', about: '', home: false, can_delete: true, can_edit: true }, { name: 'talk', kind: 'voice', about: '', home: false, can_delete: true, can_edit: true }];
  const [club, den] = ['club', 'den'].map((name) => ({ ...room, name, slug: name, title: name, badge: name, channels }));
  const items = [news(14, 'chat', 'pal1', { text: 'words', channel: 'club/general' }), news(12, 'chat', 'pal1', { text: 'a joke', channel: 'club/memes' })];
  return {
    '/api/notifications': { settings: {}, items },
    '/api/explore': { yours: [club, den], discover: [] },
    '/api/groups/club': club,
    '/api/groups/den': den,
    '/api/groups/club/messages': { general: [word(NOW - 60000, 'general', 'words in club')], memes: [word(NOW - 90000, 'memes', 'a joke')] },
    '/api/groups/den/messages': { general: [word(NOW - 60000, 'general', 'words in den')], memes: [word(NOW - 60000, 'memes', 'a den joke')] },
    '/api/groups/den/members': { members, next: null },
    '/api/groups/den/emotes': { emotes: [], max: 50, manage: true }
  };
};
const readsOf = (page, from = 0) => {
  const reads = [];
  page.on('request', (request) => {
    const at = new URL(request.url()).pathname.match(/^\/api\/groups\/(\w+)\/channels\/(\w+)\/read$/);
    if (at && request.method() === 'PUT' && request.postDataJSON().id >= from) reads.push(`${at[1]}/${at[2]}`);
  });
  return reads;
};
const NEW_LINE = 20;
const newLine = async (page, net) => {
  tell(net, { type: 'notification', to: 'ann', ...news(NEW_LINE, 'chat', 'pal1', { text: 'more words', channel: 'club/general' }) });
  await wait(500);
};
const LOOK_MS = 200;
const lineRests = ({ below, id }) => {
  const box = document.querySelector('#chat-lines');
  const row = [...(box?.querySelectorAll('[data-id]') ?? [])].at(-1);
  if (!row) return false;
  const { top, bottom } = row.getBoundingClientRect();
  const place = `${row.dataset.id} ${top}`;
  window.__rested = place === window.__restPlace ? window.__rested + 1 : 0;
  window.__restPlace = place;
  return window.__rested > 1 && (!id || row.dataset.id === id) && bottom <= box.getBoundingClientRect().bottom && top >= innerHeight === below;
};
async function readsNothing(page, net, reads) {
  await newLine(page, net);
  same(reads, [], 'the channels marked read while the chat is not shown');
}
const DESK = [1280, 800];
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const gone = (selector) => async (page) => {
  await page.keyboard.press('Escape');
  await page.waitForFunction((one) => !document.querySelector(one), selector);
};
const search = async (page) => {
  await page.locator('#group-search').fill('words');
  await page.locator('#group-search').press('Enter');
  await page.locator('#chat-results').waitFor();
};
const noHits = (page) => page.locator('#chat-results-close').click();
const drawer = async (page) => {
  await page.locator('#group-drawer-open').tap();
  await page.locator('#group-drawer #group-manage-open').waitFor();
};
const LONG = 30;
const LINK = ' https://example.org/words';
const longChat = (line) => Array.from({ length: LONG }, (_, i) => line(i));
async function overNewest(page, list) {
  const at = await page.evaluate((sel) => {
    const { top } = document.querySelector(sel).getBoundingClientRect();
    const { left, top: y, height } = [...document.querySelectorAll(`${sel} [data-id] a[data-site], ${sel} [data-id] a[target=_blank]`)].map((a) => a.getBoundingClientRect()).find((a) => a.top > top + 60);
    return [left + 20, y + height / 2];
  }, list);
  await page.touchscreen.tap(...at);
  await page.locator('#leave-site[open]').waitFor();
  await wait(500);
  const now = await page.evaluate((sel) => {
    const rows = [...document.querySelectorAll(`${sel} [data-id]`)].map((row) => row.getBoundingClientRect());
    const sheet = document.querySelector('#leave-site').getBoundingClientRect().top;
    const { top } = document.querySelector(sel).getBoundingClientRect();
    return { newest: rows.at(-1).top >= sheet, older: rows.some((row) => row.top >= top && row.bottom < sheet) };
  }, list);
  same(now, { newest: true, older: true }, 'the newest line under the sheet, older ones above it');
}
const COVERS = {
  nothing: { seen: true, cover: async () => undefined, uncover: async () => undefined },
  'search results': { cover: async (page) => (await drawer(page), search(page)), uncover: noHits },
  'the group drawer': { cover: drawer, uncover: (page) => page.touchscreen.tap(382, 400) },
  'the menu': { cover: account, uncover: (page) => page.touchscreen.tap(8, 400) },
  'the picture viewer': { cover: async (page) => (await page.getByLabel('open image').tap(), page.locator('#chat-picture-view').waitFor()), uncover: back },
  settings: { cover: async (page) => (await account(page), page.locator('#settings').tap(), page.locator('#user-modal').waitFor()), uncover: async (page) => (await back(page), await wait(300), await back(page)) },
  'the password sheet': {
    cover: async (page) => (await account(page), await page.locator('#settings').tap(), await page.locator('#tab-security').tap(), await page.locator('#sec-password').tap(), page.locator('#sec-password-sheet').waitFor()),
    uncover: async (page) => {
      for (let i = 0; i < 4; i += 1) await (back(page), wait(300));
    }
  },
  'a small sheet over the group drawer': {
    cover: async (page) => (await drawer(page), await page.locator('#room-leave').tap(), page.locator('#room-leave-confirm').waitFor()),
    uncover: async (page) => (await back(page), await wait(300), await back(page))
  },
  'group manage': {
    cover: async (page) => (await drawer(page), await page.locator('#group-manage-open').tap(), page.locator('#group-manage').waitFor()),
    uncover: async (page) => (await back(page), await wait(300), await back(page))
  },
  'search results on a computer': { size: DESK, cover: search, uncover: noHits },
  'group manage, pressed where it is on a computer': {
    size: [1280, 850],
    cover: async (page) => (await page.locator('#group-manage-open').click(), page.locator('#group-manage').waitFor()),
    uncover: gone('#group-manage')
  },
  'a small window on a computer': { size: DESK, seen: true, cover: async (page) => (await page.locator('#room-leave').click(), page.locator('#room-leave-confirm').waitFor()), uncover: gone('#room-leave-confirm') }
};
const groupUnread = (page, name) => page.evaluate((id) => Number(document.querySelector(id).ariaLabel.match(/(\d+) unread/)?.[1] ?? 0), `#sidebar-group-${name}`);
const focused = (page) => page.evaluate(() => ({ id: document.activeElement.id, ring: document.activeElement.matches(':focus-visible') }));

const LONG_CHAT = 40;
const longGroups = (memes = []) => {
  const own = withGroups();
  own['/api/groups/club/messages'] = { general: Array.from({ length: LONG_CHAT }, (_, i) => word(NOW - (60 - i) * 60000, 'general', `words ${i} in club`)), memes };
  return own;
};
const wheelUntil = async (page, far, there, arg) => {
  await page.mouse.move(640, 60);
  const end = Date.now() + 20000;
  for (let done = false; !done; ) {
    expect(Date.now() < end, 'the page does not scroll');
    await page.mouse.wheel(0, far);
    done = await page.waitForFunction(there, arg, { timeout: 2000 }).then(() => true, () => false);
  }
};
const pageUp = async (page) => {
  await page.waitForFunction(() => document.documentElement.scrollHeight > innerHeight);
  await wheelUntil(page, -3000, () => scrollY === 0);
};
const toFriend = async (page) => {
  await page.locator('#friend-pal2').click();
  await page.waitForFunction(() => !document.querySelector('#chat-lines'));
};
const toAddress = (page, path) =>
  page.evaluate((to) => {
    history.pushState({}, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
const longChatShows = (page) => page.getByText('words 39 in club').first().waitFor();
const RETURNS = {
  'with the back button': {
    leave: async (page) => {
      await longChatShows(page);
      await wait(1000);
      await pageUp(page);
      await toFriend(page);
    },
    come: (page) => page.goBack()
  },
  'with the back button while its lines are slow': {
    slow: true,
    leave: (page) => RETURNS['with the back button'].leave(page),
    come: (page) => page.goBack()
  },
  'with the forward button': {
    from: '/people',
    leave: async (page) => {
      await page.locator('#sidebar-group-club').click();
      await longChatShows(page);
      await wait(1000);
      await pageUp(page);
      await page.goBack();
      await page.waitForFunction(() => !document.querySelector('#chat-lines'));
    },
    come: (page) => page.goForward()
  },
  'by its address inside the page': { from: '/people', leave: () => undefined, come: (page) => toAddress(page, '/groups/club') },
  'from an empty channel of it': {
    from: '/groups/club/memes',
    leave: async (page) => {
      await page.getByText('nothing yet. say something.').first().waitFor();
      await wait(1000);
    },
    come: async (page) => {
      await pageUp(page);
      await toAddress(page, '/groups/club');
    }
  },
  'from a short channel of it': {
    from: '/groups/club/memes',
    memes: [word(NOW - 90000, 'memes', 'a joke')],
    leave: async (page) => {
      await page.getByText('a joke').first().waitFor();
      await wait(1000);
    },
    come: async (page) => {
      await pageUp(page);
      await toAddress(page, '/groups/club');
    }
  }
};

const CASES = {
  ...Object.fromEntries(
    Object.entries(RETURNS).map(([way, { from = '/groups/club', memes, slow, leave, come }]) => [
      `a group line below the screen of a computer stays unread when you come to the group ${way}`,
      async (start) => {
        const own = longGroups(memes);
        const { page, net, context } = await start(from, [], undefined, false, own, { wide: true });
        await leave(page);
        await newLine(page, net);
        const line = word(NOW, 'general', 'more words');
        own['/api/groups/club/messages'].general.push(line);
        tell(net, { type: 'message', topic: 'chat:club/general', ...line });
        if (slow)
          await context.route('**/api/groups/club/messages*', async (route) => {
            await wait(1000);
            await route.fallback();
          });
        const before = await groupUnread(page, 'club');
        expect(before > 0, 'a new message waits');
        const reads = readsOf(page);
        await come(page);
        await page.waitForFunction(lineRests, { below: true, id: line.id });
        await wait(3 * LOOK_MS);
        same(reads.filter((one) => one === 'club/general'), [], 'marked read below the screen');
        same(await groupUnread(page, 'club'), before, 'the unread number while the line is below the screen');
        await wheelUntil(page, 3000, lineRests, { below: false, id: line.id });
        await settled(() => reads.filter((one) => one === 'club/general').length, 1, 'the times marked read once the line shows');
      }
    ])
  ),
  ...Object.fromEntries(
    [
      ['with the back button', (page) => page.goBack()],
      ['by the sidebar', (page) => page.locator('#sidebar-group-club').click()]
    ].map(([way, come]) => [
      `a group line that shows when you come to the group ${way} is read`,
      async (start) => {
        const own = longGroups();
        const { page, net } = await start('/people', [], undefined, false, own, { wide: true });
        await page.locator('#sidebar-group-club').click();
        await longChatShows(page);
        await wait(1000);
        await toFriend(page);
        await newLine(page, net);
        const line = word(NOW, 'general', 'more words');
        own['/api/groups/club/messages'].general.push(line);
        const reads = readsOf(page);
        await come(page);
        await page.waitForFunction(lineRests, { below: false, id: line.id });
        await settled(() => reads, ['club/general'], 'the channels marked read');
      }
    ])
  ),
  'notifications open over the account sheet, and closing them shows it as it was': async (start, engine) => {
    const { page } = await start('/people');
    const was = await scrolledAndFolded(page);
    await shot(page, `${engine}-account`);
    for (const [way, close] of Object.entries(WAYS)) {
      await page.locator('#drawer-notifications').tap();
      await shows(page, 'news account', 'after pressing notifications');
      same(await look(page), was, 'the account sheet under notifications');
      const under = await page.evaluate(() => {
        const drawer = document.querySelector('#user-drawer');
        const on = (x, y) => document.elementFromPoint(x, y)?.id;
        const sheet = document.querySelector('#notifications-panel').getBoundingClientRect();
        return { inert: drawer.inert, modal: drawer.ariaModal, page: document.querySelector('#page').inert, above: [on(8, 30), on(200, 30)], sheet: !!document.elementFromPoint(200, sheet.top + 30).closest('#notifications-panel'), focus: !!document.activeElement.closest('#notifications-panel') };
      });
      same(under, { inert: true, modal: 'false', page: true, above: ['notifications-dim', 'notifications-dim'], sheet: true, focus: true }, 'what is under notifications');
      await shot(page, `${engine}-over`);
      await close(page, engine);
      await shows(page, 'account', `closed by ${way}`);
      same(await look(page), was, `the account sheet after ${way}`);
      const now = await focused(page);
      expect(now.id === 'drawer-notifications', `the focus is on "${now.id}" after ${way}`);
      if (way !== 'escape') expect(!now.ring, `a ring is drawn after ${way}`);
      expect(!(await page.evaluate(() => document.querySelector('#user-drawer').inert)), 'the account sheet takes no taps');
      await shot(page, `${engine}-closed`);
    }
    await page.touchscreen.tap(8, 400);
    await shows(page, '', 'a tap on the strip');
    await leaves(page);
  },
  'the count opens them too, and shows the new number after': async (start) => {
    const { page } = await start('/people');
    await account(page);
    const count = () => page.locator('#notifications-new span').first().textContent();
    same(await count(), '6', 'the count before');
    await page.locator('#notifications-new').tap();
    await shows(page, 'news account', 'after pressing the count');
    await page.locator('#notifications-close').tap();
    await shows(page, 'account', 'after closing');
    same(await count(), '0', 'the count after');
    same((await focused(page)).id, 'notifications-new', 'the focus');
  },
  ...Object.fromEntries(
    Object.entries(WAYS).filter(([way]) => way !== 'escape' && way !== 'a tap on the strip').map(([way, close]) => [
      `both opened and closed ${TIMES} times by ${way}, no step is left`,
      async (start, engine) => {
        const { page } = await start('/people');
        const steps = await page.evaluate(() => history.length);
        for (let i = 0; i < TIMES; i += 1) {
          await account(page);
          await page.locator(`#${BUTTONS[i % 2]}`).tap();
          await page.locator('#notifications-panel').waitFor();
          await close(page, engine);
          await page.waitForFunction(() => !document.querySelector('#notifications-panel'));
          same(await lostUnder(page), 'nothing', `what is lost with notifications, time ${i + 1}`);
          if (way === 'back') await back(page);
          else if (way === 'the close button') await page.locator('#user-drawer-back').tap();
          else await page.touchscreen.tap(8, 400);
          await page.waitForFunction(() => !document.querySelector('[data-drawer-open]') && getComputedStyle(document.querySelector('#user-drawer')).visibility === 'hidden' && !history.state?.mobileSheet);
          same(await page.evaluate(() => history.length), steps + 1, `the steps after time ${i + 1}`);
        }
        await wait(100);
        await leaves(page);
      }
    ])
  ),
  'back closes the top sheet first, turned or not': async (start) => {
    for (const turns of [0, 1, 2]) {
      const { page } = await start('/people');
      await account(page);
      await page.locator('#drawer-notifications').tap();
      await shows(page, 'news account', 'both open');
      for (let i = 0; i < turns; i += 1) {
        await page.setViewportSize({ width: 844, height: 390 });
        await page.locator('#user-panel').waitFor();
        await wait(400);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('#user-drawer').waitFor();
        await shows(page, 'news account', `after turn ${i + 1}`);
        same(await page.evaluate(() => [document.elementFromPoint(200, 30).id, !!document.elementFromPoint(200, 830).closest('#notifications-panel')]), ['notifications-dim', true], 'what is on top after a turn');
      }
      await back(page);
      await shows(page, 'account', `the first back, ${turns} turns`);
      await back(page);
      await shows(page, '', `the second back, ${turns} turns`);
      await leaves(page);
    }
  },
  'every notification takes the person where it leads': async (start) => {
    for (const [from, id, path, after] of [
      ['/people', 16, '/profile/pal2', ''],
      ['/people', 14, '/groups/club', ''],
      ['/people', 13, '/groups/club', ''],
      ['/groups/club', 13, '/groups/club', ''],
      ['/people', 12, '/profile/fo3', ''],
      ['/people', 15, '/people', 'chat account']
    ]) {
      const { page } = await start(from);
      await account(page);
      await page.locator('#drawer-notifications').tap();
      await page.locator(`#notification-${id}`).tap();
      await page.waitForURL(`**${path}`);
      await shows(page, after, `after notification ${id} from ${from}`);
      same(await page.evaluate(() => document.querySelector('#page').inert), after !== '', `the page out of reach after notification ${id}`);
    }
    for (const what of ['words', 'accept', 'name']) {
      const { page } = await start('/people');
      await account(page);
      await page.locator('#drawer-notifications').tap();
      const row = page.locator('#notification-11');
      await (what === 'accept' ? page.locator('#notification-11-yes') : what === 'words' ? row.locator('text=wants to be friends') : row.locator('a')).tap();
      await shows(page, what === 'name' ? '' : 'chat account', `after the friend request: ${what}`);
      if (what === 'name') await page.waitForURL('**/profile/pal3');
    }
  },
  'news that comes and lists that reload leave both sheets still': async (start) => {
    const { page, net } = await start('/people');
    const listed = page.waitForResponse('**/api/following');
    await account(page);
    await listed;
    await page.locator('#user-drawer-back').tap();
    await shows(page, '', 'closed to open again');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#user-drawer')).visibility === 'hidden');
    await wait(100);
    let answerNow;
    net.wait = new Promise((done) => (answerNow = done));
    const asked = page.waitForRequest('**/api/following', { timeout: 60000 });
    const answered = page.waitForResponse('**/api/following', { timeout: 60000 });
    answered.catch(() => undefined);
    const was = await scrolledAndFolded(page);
    await asked;
    await page.locator('#drawer-notifications').tap();
    await shows(page, 'news account', 'both open');
    tell(net, { type: 'notification', ...news(17, 'follow', 'pal9'), read: undefined });
    await page.locator('#notification-17').waitFor();
    same(await look(page), was, 'after a new notification');
    answerNow();
    await answered;
    const servers = page.waitForResponse('**/api/explore');
    tell(net, { type: 'group', group: 'club', what: 'joined', who: 'ann' });
    await servers;
    await wait(500);
    same(await layers(page), 'news account', 'after a reload');
    same(await look(page), was, 'after a reload');
    await back(page);
    await shows(page, 'account', 'closed');
    same(await look(page), was, 'closed after a reload');
  },
  'both fit at every width': async (start, engine) => {
    const { page } = await start('/people');
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await account(page);
      await page.locator('#drawer-notifications').tap();
      await shows(page, 'news account', `at ${width}`);
      const now = await page.evaluate(() => {
        const at = document.querySelector('#notifications-panel').getBoundingClientRect();
        return { left: at.left, right: innerWidth - at.right, bottom: innerHeight - at.bottom, wide: document.documentElement.scrollWidth <= innerWidth };
      });
      same(now, { left: 0, right: 0, bottom: 0, wide: true }, `notifications at ${width}`);
      await shot(page, `${engine}-over-${width}`);
      await page.touchscreen.tap(8, 20);
      await shows(page, 'account', `closed at ${width}`);
      await wait(550);
      await page.touchscreen.tap(8, 20);
      await shows(page, '', `both closed at ${width}`);
    }
  },
  'settings open over the account sheet': async (start, engine) => {
    const { page } = await start('/people');
    const was = await scrolledAndFolded(page);
    for (const close of [back, (p) => p.locator('#user-modal-close').tap()]) {
      await page.locator('#settings').tap();
      await shows(page, 'settings account', 'after pressing settings');
      await shot(page, `${engine}-settings`);
      await close(page);
      await shows(page, 'account', 'after closing settings');
      same(await look(page), was, 'the account sheet after settings');
      same(await focused(page), { id: 'settings', ring: false }, 'the focus after settings');
    }
    await page.locator('#drawer-notifications').tap();
    await page.locator('#notifications-settings').tap();
    await shows(page, 'settings account', 'the gear on notifications');
    await wait(300);
    await back(page);
    await shows(page, 'account', 'after the gear');
    same(await focused(page), { id: 'drawer-notifications', ring: false }, 'the focus after the gear');
    await back(page);
    await shows(page, '', 'the account sheet closed');
    await leaves(page);
  },
  ...Object.fromEntries(
    [
      ['drawer-notifications', 'settings'],
      ['notifications-new', 'settings'],
      ['settings', 'drawer-notifications'],
      ['settings', 'notifications-new'],
      ['dms-open', 'settings'],
      ['friends-manage', 'settings'],
      ['settings', 'dms-open'],
      ['settings', 'friends-manage'],
      ['drawer-notifications', 'dms-open'],
      ['drawer-notifications', 'friends-manage'],
      ['drawer-notifications', 'friend-pal1'],
      ['dms-open', 'drawer-notifications'],
      ['drawer-notifications', 'settings', 'drawer-notifications'],
      ['drawer-notifications', 'drawer-notifications'],
      ['settings', 'settings']
    ].map((presses) => [
      `a slow first load, ${presses.join(' then ')}: the last press wins and one back closes it`,
      async (start) => {
        const names = [...new Set(presses.map((id) => SHEET_OF[id]))];
        for (const order of names.length > 1 ? [names, names.toReversed()] : [names]) {
          for (const turn of [false, true]) await slowly(start, presses, order, turn);
        }
      }
    ])
  ),
  ...Object.fromEntries(
    ['drawer-notifications', 'settings', 'dms-open'].map((id) => [
      `a slow first load, ${id}, then the account sheet is closed: nothing opens later`,
      async (start) => {
        for (const close of [back, (page) => page.touchscreen.tap(8, 400), (page) => page.locator('#user-drawer-back').tap()]) {
          const { page, files } = await start('/people', [], undefined, true);
          await account(page);
          await page.locator(`#${id}`).tap();
          await wait(100);
          await close(page);
          await shows(page, '', 'closed before the file came');
          for (const file of Object.values(files)) file.come();
          await wait(700);
          same(await layers(page), '', 'once the file came');
          await account(page);
          await page.locator(`#${id}`).tap();
          await shows(page, `${SHEET_OF[id]} account`, 'pressed again');
          await back(page);
          await shows(page, 'account', 'the first back');
          await back(page);
          await shows(page, '', 'the second back');
          await leaves(page);
        }
      }
    ])
  ),
  'a slow first load, notifications then pick a name: settings open alone': async (start) => {
    const { page, files } = await start('/people', [], undefined, true, { '/api/me': { ...answer('/api/me'), name: 'Bad Name!' } });
    await account(page);
    await page.locator('#drawer-notifications').tap();
    await wait(100);
    await page.locator('#you').tap();
    for (const name of ['settings', 'news', 'chat']) {
      files[name].come();
      await wait(400);
    }
    await shows(page, 'settings', 'once the files came');
    await back(page);
    await shows(page, '', 'the first back');
    await leaves(page);
  },
  ...Object.fromEntries(
    [
      ['drawer-notifications', 'settings'],
      ['settings', 'drawer-notifications'],
      ['drawer-notifications', 'dms-open'],
      ['dms-open', 'settings']
    ].flatMap(([first, last]) => [
      [
        `offline, ${first} then ${last} at once: one notice, and only the last press opens later`,
        async (start) => {
          const { page, net, files } = await offline(start, [first, last]);
          cutOff(files);
          await shows(page, 'account notice', 'offline');
          same(await page.locator('#offline').count(), 1, 'the notices');
          await online(page, net);
          await opensOnline(page, SHEET_OF[last]);
        }
      ],
      [
        `offline, the notice for ${first} closed, then ${last}: only the last press opens later`,
        async (start) => {
          const { page, net, files } = await offline(start, [first]);
          cutOff(files);
          await shows(page, 'account notice', 'offline');
          await back(page);
          await shows(page, 'account', 'the notice closed');
          await page.locator(`#${last}`).tap();
          await shows(page, 'account notice', 'the second press');
          await online(page, net);
          await opensOnline(page, SHEET_OF[last]);
        }
      ]
    ])
  ),
  ...Object.fromEntries(
    ['drawer-notifications', 'settings', 'dms-open'].flatMap((id) => [
      [
        `offline, ${id}, try again once the connection is back: it opens over the account sheet`,
        async (start) => {
          const { page, net, files } = await offline(start, [id]);
          cutOff(files);
          await shows(page, 'account notice', 'offline');
          net.off = false;
          await page.locator('#offline-yes').tap();
          await opensOnline(page, SHEET_OF[id]);
        }
      ],
      [
        `offline, ${id}, then both closed: nothing opens when the connection is back`,
        async (start) => {
          for (const standing of [true, false]) {
            const { page, net, files } = await offline(start, [id]);
            if (standing) {
              cutOff(files);
              await shows(page, 'account notice', 'offline');
              await back(page);
              await shows(page, 'account', 'the notice closed');
            }
            await back(page);
            await shows(page, '', 'the account sheet closed');
            cutOff(files);
            await wait(500);
            same(await layers(page), '', 'once the file failed');
            await online(page, net);
            await wait(2500);
            same(await layers(page), '', 'back online');
            await account(page);
            await page.locator(`#${id}`).tap();
            await opensOnline(page, SHEET_OF[id]);
          }
        }
      ]
    ])
  ),
  ...Object.fromEntries(
    [
      ...['settings', 'drawer-notifications', 'dms-open'].map((id) => [
        `${id} pressed before it opens`,
        async (page, files) => {
          await page.locator(`#${id}`).tap();
          for (const file of Object.values(files)) file.come();
          await shows(page, `${SHEET_OF[id]} account`, 'the last press');
          await back(page);
          await shows(page, 'account', 'closed again');
        }
      ]),
      [
        'the account sheet closed before it opens',
        async (page, files) => {
          await back(page);
          await shows(page, '', 'closed');
          for (const file of Object.values(files)) file.come();
        }
      ],
      [
        'its offline notice closed',
        async (page, files, net) => {
          net.off = true;
          cutOff(files);
          await shows(page, 'account notice', 'offline');
          await back(page);
          await shows(page, 'account', 'the notice closed');
          await online(page, net);
          await wait(2500);
          same(await layers(page), 'account', 'back online');
        }
      ]
    ].map(([what, end]) => [
      `a chat with unread messages, ${what}: they stay unread, also after a reload`,
      async (start) => {
        const { page, files, net, box } = await withUnread(start);
        await pressChat(page);
        same(await layers(page), 'account', 'the chat on its way');
        await end(page, files, net);
        await staysUnread(page, box);
      }
    ])
  ),
  'a chat with unread messages that opens is marked read once': async (start) => {
    for (const way of ['late', 'loaded', 'offline']) {
      const { page, files, net, box } = await withUnread(start);
      if (way !== 'late') for (const [name, file] of Object.entries(files)) if (way === 'loaded' || name !== 'chat') file.come();
      if (way === 'loaded') {
        await page.locator('#dms-open').tap();
        await shows(page, 'chat account', 'the list of chats');
        await back(page);
        await shows(page, 'account', 'the list closed');
      }
      same(box.puts, 0, 'marked read before the press');
      await pressChat(page);
      if (way !== 'loaded') same(box.puts, 0, 'marked read before it opened');
      net.off = way === 'offline';
      cutOff(files);
      if (way === 'offline') {
        await shows(page, 'account notice', 'offline');
        same(box.puts, 0, 'marked read behind the notice');
        await online(page, net);
      }
      await shows(page, 'chat account', `open, ${way}`);
      await page.locator('#friend-chat').getByText('line 3').first().waitFor();
      await wait(300);
      same([box.puts, box.read], [1, 3], `marked read, ${way}`);
      await back(page);
      await shows(page, 'account', 'closed');
      same(await unread(page), ['0', ''], `the unread numbers, ${way}`);
    }
  },
  ...Object.fromEntries(
    ['general', 'memes'].map((from) => [
      `a group opened from #${from} of another one: the channel shown is marked read, the others stay unread`,
      async (start) => {
        const { page } = await start(`/groups/den${from === 'general' ? '' : `/${from}`}`, [], undefined, false, withGroups());
        const reads = readsOf(page);
        await page.getByText(from === 'general' ? 'words in den' : 'a den joke').first().waitFor();
        await account(page);
        same(await groupUnread(page, 'club'), 2, 'the unread number before');
        await page.locator('#sidebar-group-club').tap();
        await page.getByText('words in club').first().waitFor();
        await wait(500);
        same(reads, ['club/general'], 'the channels marked read');
        await account(page);
        same(await groupUnread(page, 'club'), 1, 'the unread number after');
      }
    ])
  ),
  'a group line that comes while its voice room is shown stays unread until the chat is back': async (start) => {
    const { page, net } = await start('/groups/club', [], undefined, false, withGroups());
    await page.getByText('words in club').first().waitFor();
    await page.locator('#group-drawer-open').tap();
    await page.locator('#group-voice-talk').first().tap();
    await page.locator('#voice-room').waitFor();
    await wait(500);
    const reads = readsOf(page);
    await readsNothing(page, net, reads);
    await account(page);
    same(await groupUnread(page, 'club'), 2, 'the unread number beside the voice room');
    await back(page);
    await wait(400);
    await back(page);
    await page.getByText('words in club').first().waitFor();
    await wait(500);
    same(reads, ['club/general'], 'the channels marked read once the chat is back');
  },
  'an empty channel open on the screen is read once: the bell goes from 1 to nothing': async (start) => {
    const own = withGroups();
    const items = own['/api/notifications'].items.filter((item) => item.channel === 'club/memes');
    own['/api/notifications'].items = items;
    own['/api/groups/club/messages'].memes = [];
    const { page, context } = await start('/people', [], undefined, false, own, { wide: true });
    let come;
    const held = new Promise((done) => (come = done));
    await context.route('**/api/groups/club/messages*', async (route) => {
      await held;
      await route.fallback();
    });
    const reads = readsOf(page);
    own['/api/notifications'] = { settings: {}, get items() { return items.map((item) => ({ ...item, read: reads.length > 0 })); } };
    const bell = () => page.evaluate(() => document.querySelector('#notifications-unread')?.textContent ?? '');
    await page.goto(`${BASE}/groups/club/memes`);
    await page.locator('#chat-lines').waitFor();
    await settled(bell, '1', 'the bell before the channel is drawn');
    await wait(500);
    same(reads, [], 'the channels marked read before the channel is drawn');
    come();
    await page.locator('#chat-lines').getByText('nothing yet. say something.').waitFor();
    await settled(bell, '', 'the bell over the empty channel');
    await wait(2500);
    same(reads, ['club/memes'], 'the channels marked read');
  },
  'a group left before its lines came stays unread': async (start) => {
    const { page, context } = await start('/people', [], undefined, false, withGroups());
    let come;
    const held = new Promise((done) => (come = done));
    await context.route('**/api/groups/club/messages*', async (route) => {
      await held;
      await route.abort().catch(() => undefined);
    });
    const reads = readsOf(page);
    await account(page);
    await page.locator('#sidebar-group-club').tap();
    await page.locator('#chat-lines').waitFor();
    await wait(800);
    same(await page.getByText('words in club').count(), 0, 'the lines shown');
    await back(page);
    await page.waitForURL('**/people');
    await wait(500);
    come();
    same(reads, [], 'the channels marked read');
    await account(page);
    same(await groupUnread(page, 'club'), 2, 'the unread number');
  },
  'a group line that comes under a chat stays unread until the chat and the sheet under it are closed': async (start) => {
    const { page, net } = await start('/groups/club', [], undefined, false, withGroups());
    await page.getByText('words in club').first().waitFor();
    await account(page);
    await page.locator('#friend-pal1').tap();
    await shows(page, 'chat account', 'the chat over the group');
    const reads = readsOf(page);
    await readsNothing(page, net, reads);
    await back(page);
    await shows(page, 'account', 'the chat closed');
    await wait(500);
    same(reads, [], 'the channels marked read under the account sheet');
    await back(page);
    await shows(page, '', 'the account sheet closed');
    await wait(500);
    same(reads, ['club/general'], 'the channels marked read once both are closed');
  },
  ...Object.fromEntries(
    Object.entries(COVERS).map(([what, { size = [390, 844], cover, uncover, seen = false }]) => [
      `a group line that comes under ${what} ${seen ? 'is read at once' : 'stays unread until it is gone, and is then read once'}`,
      async (start) => {
        const own = withGroups();
        own['/api/groups/club/messages'].general[0].images = ['p1'];
        const { page, net, context } = await start('/groups/club', [], undefined, false, own);
        await context.route('**/api/chat-images/p1*', (route) => route.fulfill({ contentType: 'image/png', body: PICTURE }));
        await context.route('**/chat/club/general/search*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ lines: [word(NOW - 60000, 'general', 'words in club')] }) }));
        await page.setViewportSize({ width: size[0], height: size[1] });
        await page.reload();
        await page.getByText('words in club').first().waitFor();
        await wait(3500);
        const reads = readsOf(page);
        await cover(page);
        await wait(500);
        await newLine(page, net);
        await wait(500);
        same(reads, seen ? ['club/general'] : [], 'the channels marked read under it');
        await shot(page, `cover-${what.replaceAll(/\W+/g, '-')}`);
        await uncover(page);
        await wait(900);
        same(reads, ['club/general'], 'the channels marked read once it is gone');
      }
    ])
  ),
  ...Object.fromEntries(
    [[844, 390], [932, 430]].flatMap(([width, height]) =>
      Object.entries({
        'scrolled to': (page) => page.getByText('words in club').first().evaluate((row) => row.scrollIntoView({ block: 'center' })),
        'on the screen after turning back': (page) => page.setViewportSize({ width: 390, height: 844 })
      }).map(([way, show]) => [
        `a group line that comes below the screen of a phone turned to ${width}x${height} stays unread, and is read once when it is ${way}`,
        async (start) => {
          const { page, net } = await start('/groups/club', [], undefined, false, withGroups());
          await page.getByText('words in club').first().waitFor();
          await wait(500);
          await page.setViewportSize({ width, height });
          await wait(600);
          const top = () => page.evaluate(() => document.querySelector('#chat-lines').getBoundingClientRect().top - innerHeight);
          expect((await top()) >= 0, `the chat starts ${-(await top())} px above the end of the screen`);
          const reads = readsOf(page, NEW_LINE);
          await readsNothing(page, net, reads);
          await wait(1700);
          same(reads, [], 'the channels marked read below the screen');
          await show(page);
          await wait(2500);
          same(reads, ['club/general'], 'the channels marked read once the line shows');
        }
      ])
    )
  ),
  'a group line that comes under the sheet of a link stays unread until it is closed, and is then read once': async (start) => {
    const own = withGroups();
    own['/api/groups/club/messages'].general = longChat((i) => word(NOW - (LONG - i) * 60000, 'general', `line ${i}${LINK}`));
    const { page, net } = await start('/groups/club', [], undefined, false, own);
    await page.getByText(`line ${LONG - 1} `).first().waitFor();
    await wait(800);
    const reads = readsOf(page, NEW_LINE);
    await overNewest(page, '#chat-lines');
    await readsNothing(page, net, reads);
    await wait(1700);
    same(reads, [], 'the channels marked read under the sheet');
    await gone('#leave-site')(page);
    await wait(2500);
    same(reads, ['club/general'], 'the channels marked read once the sheet is closed');
  },
  'a message that comes under the sheet of a link stays unread until it is closed, and is then read once': async (start) => {
    const said = longChat((i) => ({ id: i + 1, from: 'pal1', to: 'ann', text: `line ${i}${LINK}`, at: NOW - (LONG - i) * 60000 }));
    const { page, net, files, box } = await withUnread(start, { read: 1, puts: 0, lines: said });
    cutOff(files);
    await page.locator('#friend-pal1').tap();
    await page.locator('#friend-chat').getByText(`line ${LONG - 1} `).first().waitFor();
    await wait(800);
    same([box.puts, box.read], [1, LONG], 'marked read once it opened');
    await overNewest(page, '#friend-chat-log');
    const live = { id: LONG + 1, from: 'pal1', to: 'ann', text: 'one more', at: NOW };
    box.lines = [...said, live];
    tell(net, { type: 'dm', ...live });
    await wait(1200);
    same(box.puts, 1, 'the marks under the sheet');
    await gone('#leave-site')(page);
    await wait(1200);
    same([box.puts, box.read], [2, LONG + 1], 'the marks once the sheet is closed');
  },
  'a message that comes behind the search hits of its chat stays unread until they are closed': async (start) => {
    const { page, context, net, files, box } = await withUnread(start);
    cutOff(files);
    await context.route('**/api/dm/pal1/search*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ lines }) }));
    await page.locator('#friend-pal1').tap();
    await page.locator('#friend-chat').getByText('line 3').first().waitFor();
    await wait(400);
    same([box.puts, box.read], [1, 3], 'marked read once it opened');
    await page.locator('#friend-chat-search-open').tap();
    await page.locator('#friend-chat-search').fill('line');
    await page.locator('#friend-chat-search').press('Enter');
    await page.locator('#friend-chat-results').waitFor();
    const live = { id: 4, from: 'pal1', to: 'ann', text: 'line 4', at: NOW };
    box.lines = [...lines, live];
    tell(net, { type: 'dm', ...live });
    await wait(900);
    same([box.puts, (await unread(page))[1]], [1, '1 new'], 'the marks and the unread number behind the hits');
    await page.locator('#friend-chat-results-close').tap();
    await wait(900);
    same([box.puts, box.read, (await unread(page))[1]], [2, 4, ''], 'the marks, the line read and the number once they are closed');
  },
  ...Object.fromEntries(
    ['slow', 'failing'].map((line) => [
      `a chat with unread messages and a live one, opened on a ${line} line: read once its messages are drawn`,
      async (start) => {
        const here = await withUnread(start);
        const { page, box } = here;
        const other = await withUnread(start, box);
        const live = { id: 4, from: 'pal1', to: 'ann', text: 'line 4', at: NOW };
        const bothUnread = async (when) => {
          for (const at of [page, other.page]) {
            await at.waitForFunction(() => document.querySelector('#friend-pal1')?.lastElementChild.textContent === '3 new', null, { timeout: 5000 }).catch(() => undefined);
            same(await unread(at), ['3', '3 new'], `the unread numbers ${when}`);
          }
          same([box.puts, box.read], [0, 1], `marked read ${when}`);
        };
        box.lines = [...lines, live];
        for (const one of [here, other]) {
          cutOff(one.files);
          tell(one.net, { type: 'dm', ...live });
        }
        await bothUnread('before the press');
        let come;
        const held = new Promise((done) => (come = done));
        await page.route('**/api/dm/pal1', async (route) => {
          if (line === 'failing') return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' });
          await held;
          return route.fallback();
        });
        const log = page.locator('#friend-chat-log');
        await page.locator('#friend-pal1').tap();
        await log.getByText('line 4').first().waitFor();
        await wait(400);
        same(await log.getByText('line 1').count(), 0, 'the older messages drawn');
        await back(page);
        await shows(page, 'account', 'closed before it loaded');
        come();
        await wait(300);
        await bothUnread('closed again');
        await page.unroute('**/api/dm/pal1');
        await page.reload();
        await page.locator('#user-drawer-open').waitFor();
        await wait(800);
        if (!(await page.evaluate(() => !!document.querySelector('[data-drawer-open]')))) await account(page);
        await bothUnread('after a reload');
        await page.locator('#friend-pal1').tap();
        await log.getByText('line 1').first().waitFor();
        await wait(300);
        same([box.puts, box.read], [1, 4], 'marked read once it loaded');
      }
    ])
  ),
  'a slow chat with a live message draws the loading skeleton above it': async (start) => {
    const { page, view, live, asks, answered } = await liveInSlowChat(start);
    const was = await view();
    expect(was.room && was.room[3] > 100 && was.bones.length > 5, `no skeleton: ${JSON.stringify(was)}`);
    expect(was.room[1] + was.room[3] <= was.live[1], 'the skeleton is not above the message');
    live(101);
    await page.locator('#friend-chat-log [data-id="101"]').waitFor();
    await wait(300);
    same((await view()).bones, was.bones, 'the skeleton once another message came');
    await answered();
    same(await page.locator('#chat-loading, #friend-chat-older-failed').count(), 0, 'the skeletons and rows once loaded');
    same(asks.length, 1, 'the times the chat was asked for');
  },
  ...Object.fromEntries(
    ['bubbles', 'blocks', 'log'].map((style) => [
      `the live message stays where it is once the older ones are there, in the ${style} style`,
      async (start) => {
        for (const size of [100, 125]) {
          const styled = async (...how) => {
            const got = await start(...how);
            await got.page.evaluate(([style, size]) => {
              localStorage.setItem('settings.chatStyle', JSON.stringify(style));
              localStorage.setItem('settings.textSize', String(size));
            }, [style, size]);
            await got.page.reload();
            await got.page.locator('#user-drawer-open').waitFor();
            await wait(500);
            return got;
          };
          const { page, answered } = await liveInSlowChat(styled, lines.map((line) => ({ ...line, at: NOW - 1000 })));
          const place = () =>
            page.evaluate(() => {
              const log = document.querySelector('#friend-chat-log');
              const words = document.createTreeWalker(log.querySelector('[data-id="100"]'), NodeFilter.SHOW_TEXT);
              while (words.nextNode() && words.currentNode.data !== 'line 100');
              const text = document.createRange();
              text.selectNodeContents(words.currentNode);
              return { style: log.dataset.style, top: Math.round(text.getBoundingClientRect().top * 10) / 10 };
            });
          const was = await place();
          same(was.style, style, 'the message style');
          await answered();
          same(await place(), was, `the words of the message at text size ${size}`);
          await page.context().close();
        }
      }
    ])
  ),
  'a failed chat with a live message says so in a row and loads again in place': async (start) => {
    const { page, box, view, live, asks, answered, again } = await liveInSlowChat(start);
    await answered('fail');
    const was = await view();
    same(was.words, ['older messages did not load', 'try again'], 'the words of the row');
    same(await page.getByRole('button', { name: 'try again', exact: true }).count(), 1, 'the buttons called try again');
    same(await page.locator('#friend-chat-error').count(), 0, 'the errors in the box');
    expect(!(await focused(page)).id.startsWith('friend-chat-older'), 'the row took the focus');
    live(101);
    await page.locator('#friend-chat-log [data-id="101"]').waitFor();
    await wait(300);
    same((await view()).row, was.row, 'the row once another message came');
    await again.focus();
    await page.keyboard.press('Enter');
    await page.locator('#chat-loading').waitFor();
    same(await again.count(), 0, 'the rows while it loads again');
    await answered('fail');
    same((await view()).row, was.row, 'the row after a second failure');
    same(box.puts, 0, 'the marks before it loaded');
    await again.tap();
    await answered();
    same(await again.count(), 0, 'the rows once loaded');
    same([asks.length, box.puts, box.read], [3, 1, 101], 'the asks, the marks and the line read');
  },
  'a double press on try again asks for the chat once': async (start) => {
    const { page, asks, answered, again } = await liveInSlowChat(start);
    await answered('fail');
    await again.evaluate((button) => {
      button.click();
      button.click();
    });
    await wait(400);
    same(asks.length, 2, 'the asks after a double press');
    await answered();
    same(await page.locator('#friend-chat-log [data-id="1"]').count(), 1, 'the first message drawn');
    same(asks.length, 2, 'the asks in the end');
  },
  ...Object.fromEntries(
    [
      ['a chat with a live message', true, '#friend-chat-older-retry'],
      ['a chat with no message drawn', false, '#friend-chat-retry']
    ].flatMap(([name, withLive, retry]) => {
      const failing = async (start) => {
        const got = await liveInSlowChat(start, lines, withLive);
        const { page, asks } = got;
        const failed = async () => {
          asks.at(-1)('fail');
          await page.locator(retry).waitFor();
          await wait(300);
        };
        await failed();
        const on = () => page.evaluate(() => document.activeElement.id);
        const loads = async () => {
          await page.locator('#chat-loading').waitFor();
          await wait(200);
        };
        const loaded = async () => {
          asks.at(-1)();
          await page.locator('#friend-chat-log [data-id="3"]').waitFor();
          await wait(300);
        };
        const words = () => page.evaluate(() => document.querySelector('#friend-chat-text').textContent.trim());
        return { ...got, failed, on, loads, loaded, words, button: page.locator(retry) };
      };
      return [
        [
          `${name}: try again pressed by key leads to the message field, and back when it fails`,
          async (start) => {
            const { page, open, failed, on, loads, loaded, words, button } = await failing(start);
            await page.locator('#friend-chat-text').focus();
            await page.keyboard.type('ab');
            for (const key of ['Enter', 'Space']) {
              await button.focus();
              await page.keyboard.down(key);
              await page.waitForFunction((k) => k === 'Space' || !!document.querySelector('#chat-loading'), key);
              if (key === 'Enter') await page.keyboard.down(key);
              await page.keyboard.up(key);
              await loads();
              same([await on(), await words(), open()], ['friend-chat-text', 'ab', 1], `the focus, the words and the open asks after ${key}`);
              await failed();
              same(await on(), await button.getAttribute('id'), `the focus once it failed again after ${key}`);
            }
            await page.keyboard.press('Enter');
            await loads();
            await page.keyboard.type('cd');
            const typed = await words();
            expect(typed.length === 4 && /c.?d|cd/.test(typed), `the words typed on: ${typed}`);
            await failed();
            same(await on(), 'friend-chat-text', 'the focus of one who types on');
            await button.focus();
            await page.keyboard.press('Enter');
            await loaded();
            same([await on(), await words()], ['friend-chat-text', typed], 'the focus and the words once loaded');
          }
        ],
        [
          `${name}: try again pressed by finger raises no keyboard and rests on the messages`,
          async (start) => {
            const { page, failed, on, loads, loaded, button } = await failing(start);
            await page.evaluate(() => {
              window.fields = [];
              document.addEventListener('focusin', (e) => e.target.matches('input, textarea, [contenteditable]') && window.fields.push(e.target.id));
            });
            const room = () => page.evaluate(() => [visualViewport.height, document.querySelector('#friend-chat').getBoundingClientRect().top, window.fields]);
            const was = await room();
            await button.tap();
            await loads();
            same([await on(), await room()], ['friend-chat-log', was], 'the focus and the room after a tap');
            same(await page.evaluate(() => [document.activeElement.matches(':focus-visible'), getComputedStyle(document.activeElement).outlineStyle]), [false, 'none'], 'the ring on the messages');
            await failed();
            same(await on(), 'friend-chat-log', 'the focus once it failed again');
            await button.tap();
            await loaded();
            same([await on(), await room()], ['friend-chat-log', was], 'the focus and the room once loaded');
            await page.locator('#friend-chat-text').focus();
            same(await page.evaluate(() => [document.querySelector('#friend-chat-log').hasAttribute('tabindex'), document.querySelector('#friend-chat-log').style.outline]), [false, ''], 'the messages once the focus left');
          }
        ],
        [
          `${name}: focus moved while try again loads is left alone`,
          async (start) => {
            const { page, failed, on, loads, button } = await failing(start);
            await button.click();
            await loads();
            same(await on(), 'friend-chat-text', 'the focus after a mouse press');
            await failed();
            same(await on(), 'friend-chat-text', 'the focus once it failed again after a mouse press');
            await button.focus();
            await page.keyboard.press('Enter');
            await loads();
            same(await on(), 'friend-chat-text', 'the focus after the press');
            await page.locator('#friend-chat-search-open').tap();
            await page.waitForFunction(() => document.activeElement.id === 'friend-chat-search');
            await failed();
            same(await on(), 'friend-chat-search', 'the focus in the search once it failed again');
          }
        ]
      ];
    })
  ),
  'a loaded chat that loads again once the link is back shows no skeleton and no row': async (start) => {
    const { page, net, files } = await withUnread(start);
    cutOff(files);
    await page.locator('#friend-pal1').tap();
    await page.locator('#friend-chat-log [data-id="3"]').waitFor();
    await wait(500);
    const place = () => page.evaluate(() => [...document.querySelectorAll('#friend-chat-log [data-id]')].map((line) => line.getBoundingClientRect().top));
    const was = await place();
    let come;
    const asked = new Promise((done) => (come = done));
    await page.route('**/api/dm/pal1', async (route) => {
      come();
      await wait(600);
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' });
    });
    await [...net.sockets].at(-1).close();
    await asked;
    for (const when of ['while it loads again', 'once that failed']) {
      await wait(300);
      same([await page.locator('#chat-loading, #friend-chat-older-failed').count(), await place()], [0, was], when);
      await wait(700);
    }
  },
  'a friend renamed while their chat loads leaves no skeleton behind': async (start) => {
    const { page, net, asks } = await liveInSlowChat(start);
    tell(net, { type: 'dm', id: 101, from: 'pal40', from_id: 'pal1', to: 'ann', text: 'line 101', at: NOW + 120000 });
    await page.locator('#friend-chat-log [data-id="101"]').waitFor();
    await page.waitForFunction(() => !document.querySelector('#chat-loading'));
    asks.at(-1)();
    await wait(300);
    same(await page.locator('#chat-loading, #friend-chat-older-failed').count(), 0, 'the skeletons and rows');
  },
  'try again under way when its chat is closed draws nothing and asks no more': async (start) => {
    const { page, box, asks, answered, again } = await liveInSlowChat(start);
    await answered('fail');
    await again.tap();
    await page.locator('#chat-loading').waitFor();
    await back(page);
    await shows(page, 'account', 'closed');
    await page.locator('#friend-pal2').tap();
    await page.locator('#friend-chat-wave').waitFor();
    asks.at(-1)();
    await wait(1500);
    same(await page.locator('#friend-chat-log [data-id]').count(), 0, 'the messages in the other chat');
    same([asks.length, box.puts], [2, 0], 'the asks and the marks');
  },
  ...Object.fromEntries(
    [
      ['a short', lines],
      ['a long', Array.from({ length: 40 }, (_, i) => ({ ...lines[0], id: i + 1, text: `line ${i + 1}${i % 8 === 1 ? ' and more words'.repeat(9) : ''}`, at: NOW - (100 - i) * 60000 }))]
    ].map(([name, history]) => [
      `a live message stays in its place while ${name} chat loads, fails and loads again`,
      async (start) => {
        const { page, view, asks, answered, again } = await liveInSlowChat(start, history);
        const { live, room } = await view();
        expect(room, 'no skeleton');
        await answered('fail');
        same((await view()).live, live, 'the message under the failed row');
        await again.tap();
        await wait(400);
        const now = await view();
        same([now.live, now.room], [live, room], 'the message and the skeleton while it loads again');
        await answered();
        same((await view()).live, live, 'the message under the older ones');
        const over = await page.evaluate(() => [...document.querySelectorAll('#friend-chat-log [data-id]')].filter((row) => row.querySelector('[data-bubble]').getBoundingClientRect().bottom > row.getBoundingClientRect().bottom + 1).length);
        same(over, 0, 'the messages taller than their row');
        same(asks.length, 2, 'the asks');
      }
    ])
  ),
  'a chat whose mark as read is lost sends it again while it stays open': async (start) => {
    const { page, files, box } = await withUnread(start);
    cutOff(files);
    let lost = 0;
    await page.route('**/api/dm/pal1/read', async (route) => {
      if (lost) return route.fulfill({ status: 204 });
      lost += 1;
      await wait(50);
      box.read = 1;
      return route.abort('internetdisconnected');
    });
    await page.locator('#friend-pal1').tap();
    await page.locator('#friend-chat').getByText('line 3').first().waitFor();
    await wait(2500);
    same([lost, box.puts, box.read], [1, 2, 3], 'the marks lost and sent, and the line read');
    await back(page);
    await shows(page, 'account', 'closed');
    same(await unread(page), ['0', ''], 'the unread numbers');
    await page.reload();
    await page.locator('#user-drawer-open').waitFor();
    await wait(800);
    if (!(await page.evaluate(() => !!document.querySelector('[data-drawer-open]')))) await account(page);
    same(await unread(page), ['0', ''], 'the unread numbers after a reload');
  },
  ...Object.fromEntries(
    BOTH_SIZES.flatMap(([size, wide]) =>
      [false, true].map((fails) => [
        `an empty chat opened before the first link, its second load ${fails ? 'fails' : 'is slow'}, on ${size}`,
        async (start) => {
          let closed = false;
          let link = () => undefined;
          let answer = () => undefined;
          const linked = new Promise((done) => (link = done));
          const held = new Promise((done) => (answer = done));
          const box = { read: 0, lines: [] };
          const { page, net, openChat, closeChat, fresh } = await besideList(start, wide, box, { linked });
          await openChat();
          await page.locator('#friend-chat').getByText('wave').first().waitFor();
          const say = (id) => box.lines.push({ id, from: 'pal1', to: 'ann', text: `line ${id}`, at: NOW + id });
          [1, 2, 3].forEach(say);
          let asks = 0;
          await page.route('**/api/dm/pal1', async (route) => {
            asks += 1;
            if (asks === 1) await held;
            return fails && !closed ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' }) : route.fallback();
          });
          link();
          await settled(() => asks, 1, 'the second load');
          expect(await page.locator('#friend-chat').getByText('wave').count(), 'the empty chat went back to loading');
          say(4);
          tell(net, { type: 'dm', ...box.lines.at(-1) });
          await settled(() => drawnLines(page), [4], 'the new message');
          const top = () => page.evaluate(() => Math.round(document.querySelector('#friend-chat-log [data-id="4"]').getBoundingClientRect().top));
          await wait(300);
          const at = await top();
          same(box.marks, [], 'the marks before the messages are drawn');
          answer();
          if (!fails) {
            await settled(() => drawnLines(page), [1, 2, 3, 4], 'the messages');
            return settled(() => box.marks, [4], 'the marks');
          }
          await page.locator('#friend-chat-older-failed').waitFor();
          await wait(300);
          same(await top(), at, 'the place of the new message once the load failed');
          await shot(page, `first-link-${wide ? 'wide' : 'phone'}`);
          await wait(300);
          await closeChat();
          closed = true;
          same([box.marks, await fresh()], [[], 4], 'the marks and the number after a load that failed');
          await openChat();
          await settled(() => drawnLines(page), [1, 2, 3, 4], 'the messages when opened again');
          await settled(() => box.marks, [4], 'the marks when opened again');
        }
      ])
    )
  ),
  ...Object.fromEntries(
    BOTH_SIZES.flatMap(([size, wide]) =>
      ['words', 'a mood', 'a nudge'].map((what) => [
        `${what} sent while the friend's last messages are missing here read only what was drawn, on ${size}`,
        async (start) => {
          const box = { read: 1, lines };
          const { page, net, openChat, closeChat, fresh } = await besideList(start, wide, box);
          await serverSaves(page, box);
          if (what === 'a nudge') {
            box.thread = { shield: { on: false, by: null, at: null }, keys: { me: null, them: null } };
            await setUpToChatPrivately(page);
          }
          const send = async () => {
            const sent = box.sent ?? 0;
            if (what === 'words') {
              await page.locator('#friend-chat-text').fill('mine');
              await page.locator('#friend-chat-send').click();
            } else if (what === 'a nudge') {
              await page.locator('#friend-chat-shield').click();
              await page.getByText('nudge', { exact: true }).click();
            } else {
              await page.locator('#friend-chat-picture').click();
              await page.locator('#friend-chat-picture-menu [data-pick=mood]').click();
              await page.locator('[data-mood]').first().click();
            }
            await settled(() => box.sent ?? 0, sent + 1, 'the message sent');
            await wait(200);
          };
          await openChat();
          await settled(() => box.read, 3, 'the messages read');
          if (what !== 'a nudge') await send();
          const say = () => {
            const id = box.lines.at(-1).id + 1;
            box.lines = [...box.lines, { id, from: 'pal1', to: 'ann', text: `line ${id}`, at: NOW + id }];
          };
          say();
          say();
          await send();
          const missed = () => box.lines.filter((l) => l.from === 'pal1' && l.id > box.read).length;
          same(missed(), 2, 'the messages still new after the send');
          await closeChat();
          await openChat();
          await wait(400);
          same(missed(), 2, 'the messages still new after opening the chat again');
          await closeChat();
          await [...net.sockets].at(-1).close();
          await settled(fresh, 2, 'the number once the link is back');
          await openChat();
          await settled(missed, 0, 'the new messages once they are drawn');
        }
      ])
    )
  ),
  ...Object.fromEntries(
    BOTH_SIZES.map(([size, wide]) => [
      `messages behind open search hits stay new when the chat is closed and opened again, on ${size}`,
      async (start) => {
        const box = { read: 1, lines };
        const { page, say, openChat, closeChat, searchChat, fresh } = await besideList(start, wide, box);
        await openChat();
        await settled(() => box.read, 3, 'the messages read');
        await searchChat();
        say();
        say();
        for (let i = 0; i < 3; i++) {
          await wait(450 + i * 70);
          await closeChat();
          same([box.read, await fresh()], [3, 2], 'the last message read and the number after closing');
          await openChat();
          await page.locator('#friend-chat-results').waitFor();
        }
        await page.locator('#friend-chat-results-close').click();
        await settled(() => box.read, 5, 'the last message read once the hits are closed');
      }
    ])
  ),
  ...Object.fromEntries(
    BOTH_SIZES.map(([size, wide]) => [
      `messages behind open search hits stay new when another chat is looked at and left again, on ${size}`,
      async (start) => {
        const box = { read: 1, lines, others: [{ id: 'pal2', ...person('pal2'), last: { ...lines[0], from: 'pal2' }, unread: 0 }] };
        const { page, say, openChat, pickChat, searchChat } = await besideList(start, wide, box);
        await openChat();
        await settled(() => box.read, 3, 'the messages read');
        await searchChat();
        if (wide) await openChat('pal2');
        else await pickChat('pal2');
        await page.locator('#friend-chat-results').waitFor({ state: 'detached' });
        say();
        say();
        await wait(400);
        await pickChat('pal1');
        await page.locator('#friend-chat-results').waitFor();
        await wait(600);
        same(box.read, 3, 'the last message read behind the hits');
        await page.locator('#friend-chat-results-close').click();
        await settled(() => box.read, 5, 'the last message read once the hits are closed');
      }
    ])
  ),
  ...Object.fromEntries(
    BOTH_SIZES.map(([size, wide]) => [
      `a message read on another device before it is heard here is not new, on ${size}`,
      async (start) => {
        const box = { read: 3, lines };
        const { page, net, fresh } = await besideList(start, wide, box);
        same(await fresh(), 0, 'the number before');
        const live = (id) => ({ id, from: 'pal1', to: 'ann', text: `line ${id}`, at: NOW + id });
        tell(net, { type: 'dm_read', name: 'ann', peer: 'pal1', id: 4 });
        tell(net, { type: 'dm', ...live(4) });
        await wait(400);
        same(await fresh(), 0, 'the number after a message read elsewhere');
        tell(net, { type: 'dm', ...live(5) });
        await settled(fresh, 1, 'the number after the next message');
      }
    ])
  ),
  'a group line below the screen of a computer stays unread until the page is scrolled to it': async (start) => {
    const own = withGroups();
    own['/api/groups/club/messages'].general = Array.from({ length: 40 }, (_, i) => word(NOW - (60 - i) * 60000, 'general', `words ${i} in club`));
    const { page, net } = await start('/groups/club', [], undefined, false, own, { wide: true });
    await page.getByText('words 39 in club').first().waitFor();
    await wait(3500);
    const reads = readsOf(page);
    const newest = () => page.evaluate(() => [...document.querySelectorAll('#chat-lines [data-id]')].at(-1).getBoundingClientRect().top - innerHeight);
    const scroll = async (far) => {
      await page.mouse.move(640, 60);
      await page.mouse.wheel(0, far);
      await wait(700);
    };
    await scroll(-3000);
    same((await newest()) >= 0, true, 'the newest line is below the screen');
    await newLine(page, net);
    await wait(700);
    same(reads, [], 'the channels marked read while the line is below the screen');
    await scroll(3000);
    same((await newest()) < 0, true, 'the newest line is on the screen');
    await wait(500);
    same(reads, ['club/general'], 'the channels marked read once it is on the screen');
  },
  'a group line of another kind or writer that lands below the screen of a computer stays unread until it shows': async (start) => {
    const own = withGroups();
    own['/api/groups/club/messages'].general = Array.from({ length: 40 }, (_, i) => word(NOW - (60 - i) * 60000, 'general', `words ${i} in club`));
    const { page, net } = await start('/groups/club', [], undefined, false, own, { wide: true });
    const reads = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/groups/club/channels/general/read') reads.push(request.postDataJSON().id);
    });
    const quoted = { id: `${NOW - 60 * 60000}-0`, from: 'pal1', text: 'words 0 in club' };
    const kinds = {
      'another writer': { from: 'fo3' },
      'the same writer': { from: 'fo3' },
      'a reply': { from: 'fo3', reply: quoted },
      'a picture': { from: 'pal1', images: ['00000000-0000-0000-0000-00000000aaaa'], text: '' },
      'a link with a preview': { from: 'fo3', embed: { url: 'https://example.com/a', title: 'a page', description: 'some words' } },
      'the first line after a long break': { from: 'fo3', late: 86400000 }
    };
    await page.getByText('words 39 in club').first().waitFor();
    await page.evaluate(() => {
      const send = EventTarget.prototype.dispatchEvent;
      let held = null;
      EventTarget.prototype.dispatchEvent = function (event) {
        if (event.type !== 'message' || !String(event.data).includes('"notification"')) return send.call(this, event);
        held = () => {
          send.call(this, event);
          window.__told = JSON.parse(event.data).id;
        };
        return true;
      };
      const rows = () => [...document.querySelectorAll('#chat-lines [data-id]')].map((row) => Number.parseInt(row.dataset.id));
      let newest = rows().at(-1);
      new MutationObserver(() => {
        const now = rows().at(-1) ?? 0;
        if (now <= newest) return;
        newest = now;
        held?.();
        held = null;
      }).observe(document.querySelector('#chat-lines'), { subtree: true, childList: true });
    });
    const unread = () => groupUnread(page, 'club');
    const turn = async (far, below, what) => {
      await page.mouse.move(640, 60);
      const end = Date.now() + 20000;
      for (let there = false; !there; ) {
        expect(Date.now() < end, what);
        await page.mouse.wheel(0, far);
        there = await page.waitForFunction(lineRests, { below }, { timeout: 2000 }).then(() => true, () => false);
      }
    };
    let id = NEW_LINE;
    let at = NOW;
    await settled(unread, 1, 'the unread number of the group with one other channel unread');
    for (const [width, height] of [[1280, 850], [1440, 900], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      for (const [what, { late = 1000, ...more }] of Object.entries(kinds)) {
        const when = `at ${width} with ${what}`;
        await turn(-3000, true, `${when}: the line before it never goes below the screen`);
        at += late;
        const line = { ...word(at, 'general', `line ${at}`), ...more };
        id += 1;
        tell(net, { type: 'notification', to: 'ann', ...news(id, 'chat', line.from, { text: line.text, channel: 'club/general' }) });
        tell(net, { type: 'message', topic: 'chat:club/general', ...line });
        await page.waitForFunction((one) => window.__told === one, id);
        await page.waitForFunction(lineRests, { below: true, id: line.id });
        await page.evaluate((ms) => new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), ms)), LOOK_MS + 50);
        await settled(unread, 2, `${when}: the unread number while the line is below the screen`);
        same(reads.filter((one) => one >= id), [], `${when}: marked read below the screen`);
        await turn(3000, false, `${when}: the line never shows`);
        await settled(unread, 1, `${when}: the unread number once the line shows`);
      }
      await settled(() => reads.at(-1), id, `the last line marked read at ${width}`);
    }
  },
  'a friend card leaves the row and its button free when a chat picked by its tab does not load': async (start) => {
    const live = { id: 4, from: 'pal1', to: 'ann', text: 'line 4', at: NOW };
    const { page, net } = await start('/people', [], undefined, false, {
      '/api/dms': ['pal2', 'pal1', 'fo3'].map((name, i) => ({ id: name, ...person(name), last: { ...lines[0], from: name, at: NOW - i * 60000 }, unread: 0 })),
      '/api/dm/pal1': { name: 'pal1', friends: true, lines: [...lines, live] }
    }, { wide: true });
    await page.locator('#friend-pal2').hover();
    await page.locator('#friend-chat-pal2').click();
    await page.locator('#friend-chat-tab-fo3').hover();
    await page.locator('#friend-chat-peek-fo3').waitFor();
    let down = true;
    await page.route('**/api/dm/pal1', (route) => (down ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' }) : route.fallback()));
    await page.locator('#friend-chat-tab-pal1').click();
    await page.locator('#friend-chat-peek-pal1').waitFor();
    tell(net, { type: 'dm', ...live });
    await page.locator('#friend-chat-older-failed').waitFor();
    const free = () =>
      page.evaluate(() =>
        ['#friend-chat-older-failed span', '#friend-chat-older-retry'].map((id) => {
          const el = document.querySelector(id);
          const { left, right, top, bottom } = el.getBoundingClientRect();
          return [0.05, 0.5, 0.95].every((x) => [0.2, 0.8].every((y) => el.contains(document.elementFromPoint(left + (right - left) * x, top + (bottom - top) * y))));
        })
      );
    await wait(600);
    same(await free(), [true, true], 'the words and the button free with the mouse on the tab');
    await page.locator('#friend-chat-tab-pal2').hover();
    await wait(800);
    same(await free(), [true, true], 'the words and the button free with the mouse on another tab');
    await page.locator('#friend-chat-tab-pal1').hover();
    await wait(800);
    down = false;
    const spot = await page.locator('#friend-chat-older-retry').boundingBox();
    await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2, { steps: 12 });
    await page.mouse.down();
    await page.mouse.up();
    await settled(() => drawnLines(page), [1, 2, 3, 4], 'the messages after a press');
    await page.locator('#friend-chat-tab-pal1').hover();
    await page.locator('#friend-chat-peek-pal1').waitFor();
  },
  'escape on a tab closes the chats at once while a chat that did not load leaves out its friend card': async (start) => {
    const live = { id: 4, from: 'pal1', to: 'ann', text: 'line 4', at: NOW };
    const { page, net } = await start('/people', [], undefined, false, {
      '/api/dms': ['pal2', 'pal1', 'fo3'].map((name, i) => ({ id: name, ...person(name), last: { ...lines[0], from: name, at: NOW - i * 60000 }, unread: 0 })),
      '/api/dm/pal1': { name: 'pal1', friends: true, lines: [...lines, live] }
    }, { wide: true });
    await page.locator('#friend-pal2').hover();
    await page.locator('#friend-chat-pal2').click();
    await page.locator('#friend-chat-tab-fo3').hover();
    await page.locator('#friend-chat-peek-fo3').waitFor();
    await page.route('**/api/dm/pal1', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' }));
    await page.locator('#friend-chat-tab-pal1').click();
    await page.locator('#friend-chat-peek-pal1').waitFor();
    tell(net, { type: 'dm', ...live });
    await page.locator('#friend-chat-older-failed').waitFor();
    await page.locator('#friend-chat-tab-pal2').hover();
    await page.locator('#friend-chat-tab-pal1').hover();
    await wait(800);
    await page.locator('#friend-chat-tab-pal1').focus();
    same(await page.locator('#friend-chat-peek-pal1').count(), 0, 'the friend cards open');
    await page.keyboard.press('Escape');
    await page.locator('#friend-chat').waitFor({ state: 'detached', timeout: 3000 });
  },
  'a message that comes while its chat is on its way counts under the bell': async (start) => {
    const { page, files, net, box } = await withUnread(start);
    const bell = () => page.evaluate(() => document.querySelector('#notifications-new span').textContent);
    const live = { id: 4, from: 'pal1', to: 'ann', text: 'line 4', at: NOW };
    const before = await bell();
    await pressChat(page);
    same(await layers(page), 'account', 'the chat on its way');
    box.lines = [...lines, live];
    tell(net, { type: 'dm', ...live });
    tell(net, { type: 'notification', ...news(17, 'dm', 'pal1', { text: 'line 4' }), to: 'ann' });
    await page.waitForFunction(() => document.querySelector('#friend-pal1').lastElementChild.textContent === '3 new');
    await wait(150);
    same(await bell(), before, 'the bell while the chat is on its way');
    await back(page);
    await shows(page, '', 'closed');
    cutOff(files);
    await account(page);
    same([await bell(), box.puts], [before, 0], 'the bell and the marks after closing');
  },
  'a chat is marked read only while it is drawn, at each opening': async (start) => {
    const { page, files, net, box } = await withUnread(start);
    await page.evaluate(() => {
      window.marks = [];
      const real = window.fetch;
      window.fetch = (...ask) => {
        if (ask[1]?.method === 'PUT' && String(ask[0]).endsWith('/read')) window.marks.push(!!document.querySelector('#friend-chat'));
        return real(...ask);
      };
    });
    const marks = () => page.evaluate(() => window.marks.splice(0));
    await pressChat(page);
    await back(page);
    await shows(page, '', 'closed before it opened');
    files.chat.come();
    await wait(500);
    same([box.puts, await marks()], [0, []], 'marked read though it never opened');
    for (const id of [4, 5]) {
      await account(page);
      await page.locator('#friend-pal1').tap();
      await shows(page, 'chat account', `open before line ${id}`);
      await wait(300);
      same(await marks(), [true], `drawn when it was marked read, before line ${id}`);
      await back(page);
      await shows(page, 'account', 'closed again');
      const live = { id, from: 'pal1', to: 'ann', text: `line ${id}`, at: NOW + id };
      box.lines = [...box.lines, live];
      tell(net, { type: 'dm', ...live });
      await page.waitForFunction(() => document.querySelector('#friend-pal1').lastElementChild.textContent === '1 new');
      same(await marks(), [], `marked read while closed, line ${id}`);
      await back(page);
      await shows(page, '', 'the sheet closed');
    }
  },
  [`notifications and settings by turns ${TIMES} times, no step is left`]: async (start) => {
    const { page } = await start('/people');
    const steps = await page.evaluate(() => history.length);
    await account(page);
    for (let i = 0; i < TIMES; i += 1) {
      const [id, name] = i % 2 ? ['settings', 'settings'] : ['drawer-notifications', 'news'];
      await page.locator(`#${id}`).tap({ timeout: 8000 }).catch((e) => {
        throw new Error(`time ${i + 1}: the press on ${id}: ${e.message}`);
      });
      await lands(page, `time ${i + 1}: ${name}`, (sel) => !!document.querySelector(sel), LAYERS[name]);
      same(await layers(page), `${name} account`, `open, time ${i + 1}`);
      await back(page);
      await lands(page, `time ${i + 1}: the step back from ${name}`, (sel) => !document.querySelector(sel) && history.state?.mobileSheet, LAYERS[name]);
      same(await layers(page), 'account', `closed, time ${i + 1}`);
      same(await page.evaluate(() => history.length), steps + 1, `the steps after time ${i + 1}`);
    }
    await back(page);
    await shows(page, '', 'the account sheet closed');
    await leaves(page);
  },
  ...Object.fromEntries(
    [['drawer-notifications', 'news'], ['settings', 'settings']].map(([id, name]) => [
      `back in the moment ${name} is drawn closes it, not the account sheet`,
      async (start) => {
        const { page } = await start('/people');
        const steps = await page.evaluate(() => history.length);
        await account(page);
        await page.evaluate((sel) => {
          window.__drawn = 0;
          const post = MessagePort.prototype.postMessage;
          MessagePort.prototype.postMessage = function (...words) {
            setTimeout(() => post.apply(this, words), 100);
          };
          const seen = new MutationObserver(() => {
            if (!document.querySelector(sel)) return;
            seen.disconnect();
            window.__drawn += 1;
            history.back();
          });
          seen.observe(document, { subtree: true, childList: true });
        }, LAYERS[name]);
        await page.locator(`#${id}`).tap();
        await lands(page, `the step back from ${name}`, (sel) => window.__drawn === 1 && !document.querySelector(sel) && history.state?.mobileSheet, LAYERS[name]);
        await shows(page, 'account', 'after the back');
        same(await page.evaluate(() => history.length), steps + 1, 'the steps after the back');
        await back(page);
        await shows(page, '', 'the account sheet closed');
        await leaves(page);
      }
    ])
  ),
  'a link in settings shows its page, also from that page': async (start) => {
    const { page } = await start('/groups', ['/api/groups']);
    await account(page);
    await page.locator('#settings').tap();
    await page.locator('#tab-groups').tap();
    await page.locator('#groups-find').tap();
    await shows(page, '', 'after find groups');
    same(await page.evaluate(() => [location.pathname, document.querySelector('#page').inert]), ['/groups', false], 'the page after find groups');
  },
  'the settings link to your own page closes both sheets there too': async (start) => {
    const { page } = await start('/profile/ann', [], '#user-drawer');
    await sideways(page);
    await page.mouse.move(400, 200);
    await page.mouse.move(30, 150);
    await page.waitForFunction(() => document.querySelector('#user-panel').dataset.open === 'true');
    await upright(page);
    await shows(page, 'account', 'turned with the side panel open');
    await page.locator('#settings').tap();
    await page.locator('#tab-profile').tap();
    await wait(550);
    await page.locator('#profile-your-page').tap();
    await shows(page, '', 'after the link to your own page');
    same(await page.evaluate(() => [location.pathname, document.querySelector('#page').inert]), ['/profile/ann', false], 'the page after the link');
  },
  'the settings link to the group you are in closes both sheets, turned sideways': async (start) => {
    const { page } = await start('/groups/club');
    await account(page);
    await page.locator('#settings').tap();
    await page.locator('#tab-groups').tap();
    await sideways(page);
    await page.locator('#group-goto-club').tap();
    await shows(page, '', 'after the link to the group');
    await upright(page);
    await shows(page, '', 'after the turn back');
    same(await page.evaluate(() => [location.pathname, document.querySelector('#page').inert]), ['/groups/club', false], 'the page after the link');
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const contexts = [];
          const start = async (path, none, ready, slow, own, how) => {
            const got = await open(browser, engine, path, none, ready, slow, own, how);
            contexts.push(got.context);
            return got;
          };
          try {
            await job[1](start, engine);
            console.log(`PASS  ${engine}: ${job[0]}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${job[0]}: ${e.message.split('\n')[0]}`);
          } finally {
            await Promise.all(contexts.map((context) => context.close()));
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
