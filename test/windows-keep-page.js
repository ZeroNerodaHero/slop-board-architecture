const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const OPEN = { chromium: { ignoreDefaultArgs: ['--hide-scrollbars'] }, webkit: {} };
const NOW = Date.now();
const STILL_PX = 0.01;
const SAME_COLOUR = 3;
const REST_FRAMES = 15;
const REST_MOST_MS = 8000;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="#557"/></svg>';
const SOCIALS = { layout: 'row', size: 'medium', links: [] };

const boards = ['tech', 'random'].map((slug, i) => ({ slug, title: slug, hue: 120 + i * 90, slots: 100, threads: 90, posts: 50, images: 9, archived: 3, category: 'main' }));
const card = (board, i) => ({
  slug: `t${i}`, board, subject: `thread ${i} about something`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 0, views: 9, sticky: false, sunk: false,
  excerpt: 'a few words', opText: 'a few words', thumb: null, last: []
});
const post = (i) => ({ id: i + 1, text: `post ${i} with a few words`, at: NOW - 9e6 + i * 60000, op: i === 0, images: i === 1 ? [{ id: 'pic1', src: '/api/chat-images/pic1', aspect: 1.5 }] : [], audio: null, file: null, reply: null });
const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const club = (name) => ({
  name, slug: name, title: name, tag: 100, badge: name.slice(0, 5), color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 3, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
});
const members = ['ann', 'bob', 'cat'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...club('club'), owner: true, owner_role: 'owner', perms: PERMS, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (i) => ({ id: `m${10 + i}`, from: ['bob', 'cat'][i % 2], text: `words number ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW - 1e6 + i * 1000, images: [], channel: 'general', reactions: [] });
const person = (name) => ({ name, bio: 'a few words', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true });
const block = (n) => ({
  id: `ttttttttt${String(n).padStart(2, '0')}`, kind: 'text', col: 1, row: 1 + n * 4, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: `words ${n}`, html: `<p>words ${n}</p>`, file: 0, bg: 0
});
const about = (name) => ({ cols: 16, blocks: many(name === 'cat' ? 1 : 30, block), avatar: null, socials: SOCIALS, followers: 3, joined: '2026-10-01T00:00:00Z' });

function answer(p, me) {
  if (p === '/api/me') return me ? { id: '00000000-0000-0000-0000-000000000001', name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : null;
  if (p === '/api/boards') return { boards, totals: { threads: 80, posts: 50, images: 9, archived: 6 }, at: NOW };
  const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
  const board = boards.find((one) => one.slug === slug);
  if (board && rest === 'threads') return { board, threads: many(slug === 'tech' ? 90 : 2, (i) => card(slug, i)), next: null };
  if (board && rest === 'archive') return { board, threads: many(3, (i) => card(slug, i + 100)), next: null };
  if (board && /^threads\/t\d+$/.test(rest)) return { board, thread: { subject: 'a subject that is long enough to be cut in every window there is, however wide somebody makes it, so it goes on and on for a while', archived: false, closed: false, replies: 40, views: 9, posts: many(rest === 'threads/t1' ? 2 : 40, post), hasMoreAfter: false } };
  if (p.includes('/rt/ticket')) return { ticket: 'a'.repeat(32), ttl: 30 };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/groups') return me ? many(30, (i) => club(i ? `club${i}` : 'club')) : [];
  if (p === '/api/explore') return { yours: me ? many(3, (i) => ({ ...club(i ? `club${i}` : 'club'), owner: false })) : [], discover: many(30, (i) => ({ ...club(`open${i}`), mine: false })), groups_per_owner: 3 };
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: many(30, line) };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: [] };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/following') return me ? ['bob', 'cat'].map((name) => ({ ...person(name), followed_at: '2026-12-02T00:00:00Z', mutual: true })) : undefined;
  if (p === '/api/dms') return me ? [{ id: 'd1', name: 'bob', verified: true, avatar: null, bio: '', presence: 'online', last: { id: 1, from: 'bob', to: 'ann', text: 'hello', at: NOW, images: [] }, unread: 0 }] : undefined;
  if (p === '/api/dm/bob') return { name: 'bob', friends: true, lines: [{ id: 1, from: 'bob', to: 'ann', text: 'hello', at: NOW, images: [] }] };
  if (p === '/api/people') return many(40, (i) => person(`man${i}`));
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/me/threads') return { posted: [], opened: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p.endsWith('/presets')) return [null, null, null];
  const [, name, part] = p.match(/^\/api\/users\/([^/]+)\/?(.*)$/) || [];
  if (part === 'about-blocks') return about(name);
  if (part === 'about-blocks/draft') return { ...about(name), changed: false };
  if (name && !part) return { ...person(name), followers: 3, joined_at: '2026-10-01T00:00:00Z', badge: null, socials: SOCIALS };
  return undefined;
}

const SETTINGS = ['settings', '#settings', '#user-modal'];
const NEWS = ['notifications', '#notifications', '#notifications-panel'];
const ACCOUNT = ['account', '#user-drawer-open', '[data-drawer-open]'];
const LOOK = ['page look', '#about-settings', '#about-settings-dialog'];
const THREAD = ['new thread', '#board-new-thread', 'dialog:modal'];
const PAGES = {
  home: { path: '/', windows: [SETTINGS, NEWS] },
  'the boards': { path: '/board', windows: [SETTINGS, NEWS] },
  'a long board': { path: '/board/tech', windows: [THREAD, SETTINGS, NEWS], inside: true },
  'a short board': { path: '/board/random', windows: [THREAD, SETTINGS, NEWS] },
  'an archive': { path: '/board/tech/archive', windows: [SETTINGS, NEWS] },
  'a thread': { path: '/board/tech/t0', windows: [['picture', '[data-post="2"] button:has(img)', '#chat-picture-view'], SETTINGS, NEWS] },
  'the groups': { path: '/groups', windows: [['new group', '#groups-create', '#groups-make'], SETTINGS, NEWS] },
  'a group': { path: '/groups/club', windows: [['manage', '#group-manage-open', '#group-manage'], ['a person', '#chat-lines [data-from="bob"][role=button]', '#profile-popup'], SETTINGS, NEWS] },
  'your profile': { path: '/profile/ann', windows: [SETTINGS, NEWS], long: true },
  'a profile': { path: '/profile/bob', windows: [['a person', '#profile-picture', '#profile-popup'], SETTINGS, NEWS], long: true },
  'a short profile': { path: '/profile/cat', windows: [['a person', '#profile-picture', '#profile-popup'], SETTINGS] },
  'the people': { path: '/people', windows: [SETTINGS, NEWS] }
};

async function open(browser, { path, width = 1280, height = 800, me = 'ann', chat = false, ring = false, edit = false }) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  const sockets = [];
  await context.routeWebSocket(/.*/, (ws) => {
    sockets.push(ws);
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p.startsWith('/api/chat-images/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PICTURE }).catch(() => undefined);
    const body = answer(p, me);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(BASE + path, { waitUntil: 'load' });
  await page.locator(width < 768 ? 'main' : '#notifications').first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForFunction(() => !document.querySelector('.animate-pulse')).catch(() => undefined);
  await wait(700);
  if (chat) {
    await page.locator('#user-panel').hover({ position: { x: 20, y: 300 } });
    await page.locator('#friend-bob').hover();
    await page.locator('#friend-chat-bob').click();
    await page.locator('#friend-chat').waitFor();
    await page.mouse.move(width / 2, 2);
    await wait(900);
  }
  if (edit) {
    await page.locator('#about-edit:not([disabled])').click();
    await page.locator('#about-canvas [data-block]').first().waitFor();
    await page.mouse.move(width / 2, 2);
    await wait(900);
  }
  if (ring) {
    for (const ws of sockets) ws.send(JSON.stringify({ type: 'call', caller: 'bob', callee: 'ann', what: 'ringing', id: 'c1', ring: 30, server: `dm--${'a'.repeat(28)}`, channel: 'call' }));
    await page.locator('#call-ring').waitFor();
    await wait(300);
  }
  return page;
}

const watch = (page, layer) =>
  page.evaluate((own) => {
    const at = new Map();
    const place = (el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    for (const el of document.body.querySelectorAll('*')) {
      const box = place(el);
      if (box.right - box.left > 1 && box.bottom - box.top > 1 && !el.closest('svg *, script, dialog, [data-drawer]') && !el.closest(own)) at.set(el, box);
    }
    const seen = { on: true, frames: 0, most: 0, bell: 0, what: '', moved: new Set(), watched: at.size, y: window.scrollY };
    const look = () => {
      if (!seen.on) return;
      seen.frames += 1;
      if (window.scrollY !== seen.y) {
        seen.most = Math.max(seen.most, Math.abs(window.scrollY - seen.y));
        seen.what ||= `the scroll went from ${seen.y} to ${window.scrollY}`;
      }
      for (const [el, was] of at) {
        if (!el.isConnected) continue;
        const now = place(el);
        const by = Math.max(...['left', 'top', 'right'].map((side) => Math.abs(now[side] - was[side])));
        if (by <= 0.01 || getComputedStyle(el).visibility !== 'visible') continue;
        seen.moved.add(el);
        if (el.id === 'notifications') seen.bell = Math.max(seen.bell, by);
        if (by > seen.most) {
          seen.most = by;
          seen.what = `${el.id ? `#${el.id}` : `${el.tagName.toLowerCase()} "${(el.textContent || el.className).slice(0, 24)}"`} from ${was.left},${was.top},${was.right} to ${now.left},${now.top},${now.right}`;
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    window.seen = seen;
  }, layer);

const stop = (page) =>
  page.evaluate(() => {
    const { frames, most, bell, what, moved, watched } = window.seen;
    window.seen.on = false;
    return { frames, most, bell, what, moved: moved.size, watched };
  });

const edge = async (page, width, height) => {
  const shot = await page.screenshot({ clip: { x: width - 12, y: 0, width: 12, height } });
  return page.evaluate(async (bytes) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const pen = canvas.getContext('2d');
    pen.drawImage(image, 0, 0);
    const { data } = pen.getImageData(0, 0, image.width, image.height);
    let most = 0;
    for (let y = 0; y < image.height; y += 1)
      for (let x = 5; x < 12; x += 1) for (let part = 0; part < 3; part += 1) most = Math.max(most, Math.abs(data[(y * image.width + x) * 4 + part] - data[(y * image.width + 4) * 4 + part]));
    return most;
  }, [...shot]);
};

const drawn = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

const rest = (page) =>
  page.evaluate(
    ([frames, most]) =>
      new Promise((done, fail) => {
        const start = performance.now();
        let was = '';
        let calm = 0;
        const look = () => {
          const opening = document.querySelector('#chat-lines') && !document.querySelector('#chat-lines [data-id]');
          const now = [...document.querySelectorAll('main *')].map((el) => Object.values(el.getBoundingClientRect().toJSON()).join()).join(' ');
          calm = now === was && !opening ? calm + 1 : 0;
          was = now;
          if (calm >= frames) done();
          else if (performance.now() - start > most) fail(new Error(`the page did not come to rest in ${most} ms`));
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
    [REST_FRAMES, REST_MOST_MS]
  );

async function still(page, [name, opener, layer], { width, height }) {
  await page.mouse.move(width / 2, 2);
  const button = page.locator(opener).first();
  await button.waitFor({ state: 'attached' });
  await rest(page);
  await watch(page, layer);
  await wait(100);
  await button.evaluate((el) => el.click());
  await page.locator(layer).first().waitFor();
  await wait(350);
  if (await page.evaluate(() => getComputedStyle(document.documentElement).overflowY === 'hidden')) {
    await page.evaluate(() => {
      window.turned = new Promise((done) => window.addEventListener('wheel', () => done(), { once: true, capture: true, passive: true }));
    });
    await page.mouse.wheel(0, 300);
    await page.evaluate(() => window.turned);
    await drawn(page);
    await wait(150);
    const off = width < 768 ? 0 : await edge(page, width, height);
    expect(off <= SAME_COLOUR, `${name}: the right edge is ${off} levels off the cover`);
  }
  await page.keyboard.press('Escape');
  await page.locator(layer).first().waitFor({ state: 'hidden' });
  await wait(350);
  const seen = await stop(page);
  expect(seen.frames >= 10, `${name}: only ${seen.frames} frames were seen`);
  expect(seen.most <= STILL_PX, `${name}: ${seen.moved} of ${seen.watched} parts moved, the bell ${Math.round(seen.bell * 100) / 100} px, at most ${Math.round(seen.most * 100) / 100} px: ${seen.what}`);
  return `${name} ${seen.frames}`;
}

const scroll = async (page, y) => {
  const at = await page.evaluate((top) => {
    window.scrollTo({ top, behavior: 'instant' });
    const inside = [...document.querySelectorAll('main *')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + top);
    for (const el of inside) el.scrollTo({ top, behavior: 'instant' });
    return [window.scrollY, Math.max(0, ...inside.map((el) => el.scrollTop))];
  }, y);
  await wait(250);
  return at;
};

const CASES = {};
const add = (title, size, page) => {
  CASES[title] = async (browser) => {
    const tab = await open(browser, { ...size, path: page.path });
    try {
      const { width = 1280, height = 800 } = size;
      const said = [];
      const bad = [];
      for (const y of size.once ? [120] : [0, 120]) {
        const at = await scroll(tab, y);
        expect(!page.long || at[0] === y, `the page is at ${at[0]}, not at ${y}`);
        expect(!page.inside || at[1] === y, `the list in the page is at ${at[1]}, not at ${y}`);
        if (y && !size.once && !Math.max(...at)) break;
        for (const one of page.windows) await still(tab, one, { width, height }).then((ok) => said.push(ok), (e) => bad.push(`${y ? `at ${y}, ` : ''}${e.message.split('\n')[0]}`));
      }
      expect(!bad.length, bad.join('\n      '));
      return said.join(', ');
    } finally {
      await tab.context().close();
    }
  };
};
for (const [name, page] of Object.entries(PAGES)) add(name, {}, page);
add('a long board with a chat open', { chat: true }, PAGES['a long board']);
add('a short board while a call rings', { ring: true }, { ...PAGES['a short board'], windows: [THREAD, SETTINGS] });
add('a short board with a chat open', { chat: true, width: 1440 }, PAGES['a short board']);
for (const width of [768, 774, 962, 1024, 1027, 1202, 1283]) for (const name of ['a long board', 'the people', 'a group', 'a profile']) add(`${name}, ${width} wide`, { width, once: true }, { ...PAGES[name], windows: PAGES[name].windows.filter((one) => one !== NEWS) });
add('your profile while you edit it', { edit: true }, { ...PAGES['your profile'], windows: [LOOK] });
add('your profile while you edit it, 962 wide', { edit: true, width: 962, once: true }, { ...PAGES['your profile'], windows: [LOOK] });
for (const [name, width] of [['a thread', 1202], ['your profile', 962], ['home', 1024], ['home', 1280]]) add(`${name}, ${width} wide`, { width, once: true }, { ...PAGES[name], windows: [SETTINGS] });
for (const width of [390, 700]) for (const name of ['a long board', 'a profile']) add(`${name}, ${width} wide`, { width, once: true }, { ...PAGES[name], windows: name === 'a profile' ? [['a chat', '#profile-message', '#friend-chat']] : [ACCOUNT, THREAD] });

const POPUP = '#profile-popup';
const WAYS = { picture: '#profile-popup-face', name: '#profile-popup-page' };
const showBob = async (page) => {
  await page.locator('#chat-lines [data-from="bob"][role=button]').last().click();
  await page.locator(`${POPUP}[open] #profile-popup-about`).waitFor();
};
const profileLinks = (page) =>
  page.evaluate((box) => [...document.querySelectorAll(`${box} a[href^="/profile/"]`)].map((el) => ({ id: el.id, to: el.getAttribute('href'), met: el.tabIndex >= 0 && !el.closest('[aria-hidden]') })), POPUP);
const walk = async (page) => {
  const key = page.context().browser().browserType().name() === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  const met = [];
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press(key);
    met.push(await page.evaluate(() => document.activeElement?.id));
  }
  return [...new Set(met)];
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

for (const width of [1280, 390]) {
  for (const [way, spot] of Object.entries(WAYS)) {
    CASES[`a person, the ${way} opens the page, ${width} wide`] = async (browser) => {
      const page = await open(browser, { path: '/groups/club', width, height: width < 768 ? 844 : 800 });
      try {
        await showBob(page);
        const links = await profileLinks(page);
        expect(same(links.map((one) => one.to), ['/profile/bob', '/profile/bob']), `the links are ${JSON.stringify(links)}`);
        expect(same(links.filter((one) => one.met).map((one) => one.id), ['profile-popup-page']), `the links a screen reader meets are ${JSON.stringify(links)}`);
        expect((await page.locator(`${WAYS.name} svg`).count()) === 0, 'an arrow is drawn beside the name');
        const look = await page.locator(`${WAYS.picture} > *`).evaluate((el) => getComputedStyle(el).cursor);
        expect(look === 'pointer', `the pointer over the picture is ${look}`);
        const stops = await walk(page);
        expect(stops.includes('profile-popup-page') && !stops.includes('profile-popup-face'), `the tab key meets ${stops}`);
        await page.locator(spot).click();
        await page.waitForURL((url) => url.pathname === '/profile/bob');
        await page.locator(POPUP).waitFor({ state: 'detached' });
        await page.locator('main [data-kind]').first().waitFor();
        await page.goBack();
        await page.waitForURL((url) => url.pathname === '/groups/club');
        await page.locator('#chat-lines [data-from="bob"][role=button]').last().waitFor();
        expect((await page.locator(POPUP).count()) === 0, 'back opened the popup again');
        return stops.join(' ');
      } finally {
        await page.context().close();
      }
    };
  }
}
CASES['a person, a key held opens the page in a new tab'] = async (browser) => {
  const page = await open(browser, { path: '/groups/club' });
  const tabs = browser.browserType().name() === 'chromium';
  try {
    await page.evaluate(() => {
      for (const kind of ['click', 'auxclick']) window.addEventListener(kind, (e) => (window.left = { kind, own: e.defaultPrevented }));
    });
    for (const spot of Object.values(WAYS)) {
      for (const how of [{ modifiers: ['ControlOrMeta'] }, ...(tabs ? [{ button: 'middle' }] : [])]) {
        if (!(await page.locator(POPUP).count())) await showBob(page);
        await page.evaluate(() => (window.left = null));
        const [tab] = await Promise.all([tabs ? page.context().waitForEvent('page') : null, page.locator(spot).click(how)]);
        await tab?.waitForURL((url) => url.pathname === '/profile/bob');
        await tab?.close();
        const left = await page.evaluate(() => window.left);
        expect(left?.kind === (how.button ? 'auxclick' : 'click') && !left.own, `${spot} ${JSON.stringify(how)} was not left to the browser: ${JSON.stringify(left)}`);
        expect(new URL(page.url()).pathname === '/groups/club', `${spot} ${JSON.stringify(how)} turned this tab`);
      }
    }
    return 'picture and name';
  } finally {
    await page.context().close();
  }
};
CASES['a person on their own page has no link'] = async (browser) => {
  const page = await open(browser, { path: '/profile/bob' });
  try {
    await page.locator('#profile-picture').click();
    await page.locator(`${POPUP}[open] #profile-popup-about`).waitFor();
    const links = await profileLinks(page);
    expect(links.length === 0, `the links are ${JSON.stringify(links)}`);
    await page.locator(`${POPUP} header > :first-child`).click();
    await wait(300);
    expect((await page.locator(POPUP).count()) === 1, 'a press on the picture closed the popup');
    return 'plain';
  } finally {
    await page.context().close();
  }
};
CASES['the sample in the editor leads nowhere'] = async (browser) => {
  const page = await open(browser, { path: '/profile/ann', edit: true });
  try {
    await page.locator('#about-preview').click();
    await page.locator('#about-preview-profile').waitFor();
    for (const spot of Object.values(WAYS)) {
      await page.locator(`#about-preview-profile ${spot}`).click();
      await wait(300);
      expect(new URL(page.url()).pathname === '/profile/ann' && (await page.locator('#about-preview-profile').count()) === 1, `${spot} left the preview`);
    }
    return 'picture and name';
  } finally {
    await page.context().close();
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch(OPEN[engine]);
    const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    await Promise.all(
      many(LANES, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, run] = job;
          try {
            console.log(`PASS  ${engine}: ${name.padEnd(36)} ${await run(browser)}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${name}\n      ${e.message.split('\n').slice(0, 12).join('\n')}`);
          }
        }
      })
    );
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})();
