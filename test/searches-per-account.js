const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const WORD = 'zebra';
const GROUP = 'quokka';
const PHONE = { width: 390, height: 844 };
const DESK = { width: 1280, height: 860 };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (good, what) => {
  if (!good) throw new Error(what);
};

const none = { items: [], more: false };
const tech = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 12, posts: 12, images: 0, archived: 0, category: 'main' };
const card = (i) => ({ slug: `t${i}`, board: 'tech', subject: i % 3 ? `thread ${i}` : `${WORD} ${i}`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 0, views: 9, sticky: false, sunk: false, excerpt: 'a few words', opText: 'a few words', thumb: null, last: [] });
const cards = Array.from({ length: 12 }, (_, i) => card(i));
const matches = cards.filter(({ subject }) => subject.includes(WORD)).map(({ board, slug, subject, createdAt }) => ({ board, hue: tech.hue, slug, subject, archived: false, at: createdAt, line: null }));
const post = (i) => ({ id: i + 1, text: `post ${i}`, at: NOW - 9e6 + i * 60000, op: i === 0, images: [], audio: null, file: null, reply: null });
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const groupOf = (name) => ({ name, slug: name, title: name, tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 3, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [], channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }] });
const groups = ['club', 'zebras'].map(groupOf);
const members = ['ann', 'fo3', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000, roles: [], timeout: null }));
const room = { ...groups[0], owner: true, owner_role: 'owner', perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (i) => ({ id: `m${10 + i}`, from: ['fo3', 'pal1'][i % 2], text: `words number ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW + i * 1000, images: [], channel: 'general', reactions: [] });
const dm = { id: 1, from: 'fo3', to: 'ann', text: 'hello', at: NOW, images: [] };
const person = (name) => ({ name, bio: 'a few words', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true, followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } });

const outside = { ...room, ...groupOf('open'), mine: false, owner: false, members: 9, perms: Object.fromEntries(Object.keys(perms).map((power) => [power, false])), roster: members.slice(1).map((one, i) => ({ ...one, owner: i === 0 })) };

function answer(p, me) {
  if (p === '/api/me') return me ? { id: `id-${me}`, name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : undefined;
  if (p === '/api/boards') return { boards: [tech], totals: { threads: 12, posts: 12, images: 0, archived: 0 }, at: NOW };
  if (p === '/api/boards/tech/threads') return { board: tech, threads: cards, next: null, thread: { slug: 't1' } };
  if (/^\/api\/boards\/tech\/threads\/t[13]$/.test(p)) return { board: tech, thread: { subject: 'thread 1', archived: false, closed: false, replies: 4, views: 9, posts: Array.from({ length: 5 }, (_, i) => post(i)), hasMoreAfter: false } };
  if (p === '/api/boards/tech/threads/t3/posts') return { post: { ...post(5), text: WORD } };
  if (p === '/api/board-images') return { id: 'pic1' };
  if (p === '/api/anon-requests') return { requests: [] };
  if (p.endsWith('/ask')) return { id: 'r1' };
  if (p.endsWith('/mine')) return { ids: [] };
  if (p === '/api/board-threads') return { boards: [{ slug: 'tech', threads: cards, next: null }] };
  if (p === '/api/search/all') return { boards: none, threads: { items: matches, more: false }, groups: none, people: none };
  if (p === '/api/groups/trending') return { updated_at: NOW / 1000, groups };
  if (p === '/api/explore') return { yours: groups, discover: [], groups_per_owner: 2 };
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/open') return outside;
  if (p === '/api/groups/club/messages') return { general: Array.from({ length: 12 }, (_, i) => line(i)) };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p.startsWith('/api/groups/club/members/')) return members.find(({ name }) => p.endsWith(`/${name}`));
  if (p === '/api/groups/club/timeouts') return { timeouts: [], next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: [] };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/groups') return groups.map((group) => ({ ...group, primary: false }));
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/people') return [];
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/me/board-filters') return { words: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p === '/api/following') return me ? [{ ...person('fo3'), followed_at: '2026-12-02T00:00:00Z', mutual: true }] : [];
  if (p === '/api/search') return [person('quinn')];
  if (p === '/api/dms') return me ? [{ id: 'd1', name: 'fo3', verified: true, avatar: null, bio: '', presence: 'online', last: dm, unread: 0 }] : [];
  if (p === '/api/dm/fo3') return { name: 'fo3', friends: true, lines: [dm] };
  if (/^\/api\/users\/\w+$/.test(p)) return person(p.split('/').pop());
  return undefined;
}

function savedOf(p, body, me) {
  if (p === '/api/name') return { id: `id-${me}`, name: body.name, renamed_at: null };
  return p.endsWith('/socials') ? { name: me, socials: body } : {};
}

async function open(browser, size, me, path) {
  const context = await browser.newContext({ viewport: size, hasTouch: size === PHONE, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const server = { me, down: false, told: 0, held: null, nobody: false, making: null, refuses: null, answered: null, open: false, unread: null, sent: [], holds: null, hangs: null, own: [] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/me') server.told += 1;
    if (p === '/api/me' && server.down) return route.abort('internetdisconnected').catch(() => undefined);
    if (p === '/api/search') await server.held;
    const asks = `${route.request().method()} ${p}`;
    if (!asks.startsWith('GET ')) server.sent.push(asks);
    if (server.refuses?.test(asks)) {
      await server.answered;
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"not now"}' }).catch(() => undefined);
    }
    if (server.unread === p) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"not now"}' }).catch(() => undefined);
    if (server.holds?.test(asks)) await server.answered;
    if (server.hangs?.test(asks)) {
      const first = server.own.push(asks) === 1;
      const saved = savedOf(p, route.request().postDataJSON(), server.me);
      if (p === '/api/name' && !first) server.me = saved.name;
      const refused = first && (await server.answered) === 'refused';
      return route.fulfill({ status: refused ? 503 : 200, contentType: 'application/json', body: JSON.stringify(refused ? { error: 'not now' } : saved) }).catch(() => undefined);
    }
    if (p === '/api/logout') server.me = null;
    if (p === '/api/login') server.me = route.request().postDataJSON().name;
    const makes = p === '/api/groups' && route.request().method() === 'POST';
    const refused = makes && (await server.making) === 'refused';
    const body = p === '/api/login' ? { name: server.me } : refused ? { error: 'not now' } : makes ? groupOf(GROUP) : p === '/api/search' && server.nobody ? [] : p === '/api/explore' && server.open ? { yours: groups, discover: [{ ...groupOf('open'), mine: false, members: 9 }], groups_per_owner: 2 } : answer(p, server.me);
    const status = refused ? 409 : p === '/api/me' && !server.me ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  await context.route(`${BASE}/other-tab`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>other</title>' }));
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.server = server;
  await page.goto(BASE + path);
  await page.locator(size === PHONE ? '#user-drawer-open' : '#user-panel').waitFor({ state: 'attached' });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(400);
  return page;
}

async function elsewhere(page, name) {
  const { server } = page;
  const told = server.told;
  const other = await page.context().newPage();
  await other.goto(`${BASE}/other-tab`);
  server.me = name;
  await other.evaluate((left) => {
    const [came, gone] = (localStorage.getItem('login-mark') ?? '0 0').split(' ');
    const now = `${Date.now()}.other`;
    localStorage.setItem('login-mark', left ? `${came} ${now}` : `${now} ${gone}`);
  }, name === null);
  await other.close();
  for (const end = Date.now() + 8000; Date.now() < end && server.told === told; ) await wait(40);
  expect(server.told > told, 'the page never asked who is logged in');
  await wait(700);
}

const click = (page, sel) =>
  page.waitForFunction((sel) => {
    const found = [...document.querySelectorAll(sel)].find((el) => el.getBoundingClientRect().width > 0);
    found?.click();
    return found !== undefined;
  }, sel);
const shown = (page, sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].some((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden'), sel);
const typed = (page) => page.evaluate((word) => [...document.querySelectorAll('input, textarea, [contenteditable=true]')].filter((el) => (el.value ?? el.textContent).includes(word)).map((el) => el.id), WORD);
const presses = (...steps) => async (page) => {
  for (const step of steps) {
    await click(page, step);
    await wait(350);
  }
};
const MANAGE = '#group-manage-open, #group-manage-button, [aria-label="manage group"]';
const panel = async (page) => {
  await page.mouse.move(700, 400);
  await page.mouse.move(20, 300, { steps: 4 });
  await page.waitForFunction(() => document.querySelector('#friends-search')?.getBoundingClientRect().width > 0);
  await wait(400);
};
const chat = (...steps) => (page) => panel(page).then(() => presses(CHAT, ...steps)(page));
const CHAT = '[aria-label="chat with fo3"]';

const FAULTY = {
  'a board': { size: DESK, path: '/board/tech', field: '#desk-search' },
  'the boards page': { size: DESK, path: '/board', field: '#desk-search' },
  'the thread list beside a thread': { size: DESK, path: '/board/tech/t1', field: '#board-search-side-bar', reach: presses('#board-side [aria-label="search"], nav [aria-label="search"]') },
  'the groups page': { size: DESK, path: '/groups', field: '#groups-search' },
  'a board on a phone': { size: PHONE, path: '/board/tech', field: '#phone-board-search', reach: presses('#board-search-open') },
  'the groups page on a phone': { size: PHONE, path: '/groups', field: '#groups-search' }
};
const FINE = {
  'a group chat': { size: DESK, path: '/groups/club', field: '#group-search' },
  'the emotes of a group chat': { size: DESK, path: '/groups/club', field: '#chat-picture-emotes-search', reach: presses('#chat-picture', '#chat-picture-emotes') },
  'a private chat': { size: DESK, path: '/people', field: '#friend-chat-search', reach: chat('#friend-chat-search-open') },
  'the emotes of a private chat': { size: DESK, path: '/people', field: '#friend-chat-picture-emotes-search', reach: chat('#friend-chat-picture', '#friend-chat-picture-emotes') },
  'the members of a group': { size: DESK, path: '/groups/club', field: '#manage-members-search', reach: presses(MANAGE, '#manage-tab-members') },
  'the timeouts of a group': { size: DESK, path: '/groups/club', field: '#timeouts-search', reach: presses(MANAGE, '#manage-tab-timeouts') },
  'the side panel': { size: DESK, path: '/people', field: '#friends-search', reach: panel },
  'the account page on a phone': { size: PHONE, path: '/people', field: '#friends-search', reach: presses('#user-drawer-open') }
};
const answered = async (server) => {
  const { told } = server;
  server.down = false;
  for (const end = Date.now() + 8000; Date.now() < end && server.told === told; ) await wait(40);
  expect(server.told > told, 'the page never asked again');
  await wait(1200);
};
const logIn = async (page, name) => {
  if (page.viewportSize().width === PHONE.width) await click(page, '#user-drawer-open');
  await page.locator('#login-link, #account-login').first().waitFor({ state: 'attached' });
  await page.evaluate(() => document.querySelector('#login-link, #account-login').click());
  await page.locator('#auth-name').fill(name);
  await page.locator('#auth-password').fill('correct horse battery 9!');
  await click(page, '#auth-submit');
  await page.locator('#auth-dialog').waitFor({ state: 'detached' });
  await wait(700);
};
const type = async (page, box) => {
  if (!(await shown(page, box.field))) await (box.reach ? box.reach(page) : page.locator(box.field).last().waitFor());
  await page.locator(box.field).last().fill(WORD);
  await wait(400);
  expect((await typed(page)).length > 0, 'the word was not typed');
};
const starts = async (page, box, who) => {
  const left = await typed(page);
  expect(left.length === 0, `${who}: the word is still in ${left}`);
  if (await shown(page, box.field)) return;
  if (!box.reach || !page.server.me) return;
  await box.reach(page);
  expect((await typed(page)).length === 0, `${who}: the word is back when the search opens again`);
};
const cardsOf = (page, within = 'body') => page.evaluate((within) => new Set([...document.querySelectorAll(`${within} a[href^="/board/tech/t"]`)].filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.getAttribute('href'))).size, within);
const FOUND = '#board-under';
const hits = (page) => page.evaluate(() => document.querySelectorAll('#people li').length);

const TESTS = {};
for (const [name, box] of Object.entries({ ...FAULTY, ...FINE }))
  TESTS[`${name}: empty for another account and after a log out`] = async (start) => {
    const page = await start('ann', box);
    await type(page, box);
    await elsewhere(page, 'bob');
    await starts(page, box, 'another account');
    await type(page, box);
    await elsewhere(page, null);
    await starts(page, box, 'a log out');
  };
for (const [name, box] of Object.entries(FAULTY))
  TESTS[`${name}: a visitor who logs in keeps the word`] = async (start) => {
    const page = await start(null, box);
    await type(page, box);
    await logIn(page, 'ann');
    expect((await typed(page)).length > 0, 'the word is gone');
  };
for (const [name, box] of Object.entries(FAULTY))
  TESTS[`${name}: the word waits for a late answer and leaves with the account`] = async (start) => {
    const page = await start('ann', box);
    await type(page, box);
    const { server } = page;
    server.down = true;
    await elsewhere(page, 'ann');
    expect((await typed(page)).length > 0, 'the word is gone without an answer');
    await answered(server);
    expect((await typed(page)).length > 0, 'the word is gone for the same account');
    server.down = true;
    await elsewhere(page, 'bob');
    await answered(server);
    await starts(page, box, 'another account after a failed ask');
  };
TESTS['the list beside a thread has all its threads again for another account'] = async (start) => {
  const box = FAULTY['the thread list beside a thread'];
  const page = await start('ann', box);
  expect((await cardsOf(page)) === 12, `${await cardsOf(page)} threads at first`);
  await type(page, box);
  expect((await cardsOf(page)) === 5, `${await cardsOf(page)} threads for the word and the open one`);
  await elsewhere(page, 'bob');
  expect((await cardsOf(page)) === 12, `${await cardsOf(page)} threads for another account`);
};
TESTS['a word in the search of a board leaves the threads that have it, and clearing brings all back'] = async (start) => {
  const page = await start('ann', FAULTY['a board']);
  await type(page, FAULTY['a board']);
  expect((await cardsOf(page)) === 4 && (await cardsOf(page, '#board-catalog')) === 4, `${await cardsOf(page)} threads for the word`);
  await page.locator('#desk-search-clear').click();
  await wait(300);
  expect((await cardsOf(page)) === 12, `${await cardsOf(page)} threads after closing`);
};
TESTS['a board left for a thread: the word comes back for the same account only'] = async (start) => {
  const box = FAULTY['a board on a phone'];
  for (const name of ['ann', 'bob']) {
    const page = await start('ann', box);
    await type(page, box);
    await click(page, `${FOUND} a[href="/board/tech/t3"]`);
    await page.waitForURL(/\/board\/tech\/t3$/);
    await page.locator('#thread-title').waitFor({ state: 'attached' });
    await wait(400);
    await elsewhere(page, name);
    expect(page.url().endsWith('/t3'), 'the thread did not stay');
    await page.goBack();
    await page.waitForURL(/\/board\/tech$/);
    await wait(700);
    if (name === 'ann') expect((await typed(page)).length > 0 && (await cardsOf(page, FOUND)) === 4, 'the word is gone for the same account');
    else {
      expect((await cardsOf(page, FOUND)) === 0, `${await cardsOf(page, FOUND)} found threads for another account`);
      await starts(page, box, 'another account');
      expect((await cardsOf(page)) === 12, `${await cardsOf(page)} threads for another account`);
    }
  }
};
TESTS['the groups page: an answer still on its way is not shown to another account'] = async (start) => {
  const page = await start('ann', FAULTY['the groups page']);
  let answerNow;
  page.server.held = new Promise((done) => (answerNow = done));
  const asked = page.waitForRequest(/\/api\/search\?/);
  await type(page, FAULTY['the groups page']);
  await asked;
  await elsewhere(page, 'bob');
  answerNow();
  await wait(500);
  expect((await hits(page)) === 0, 'the people of the old search are listed');
  await starts(page, FAULTY['the groups page'], 'another account');
};
TESTS['the groups page: the people it found leave with the word'] = async (start) => {
  const page = await start('ann', FAULTY['the groups page']);
  await type(page, FAULTY['the groups page']);
  await page.locator('#people li').first().waitFor();
  await elsewhere(page, null);
  expect((await hits(page)) === 0, 'the people of the old search are listed');
};

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const FORM = '#groups-make';
const formOf = (page) =>
  page.evaluate(() => {
    const form = document.querySelector('#groups-make');
    return form && { typed: ['name', 'badge', 'about'].map((id) => form.querySelector(`#groups-make-${id}`).value).join('|'), pictures: form.querySelectorAll('img[src^="blob:"]').length };
  });
const formFrom = {
  'a search': async (page) => {
    page.server.nobody = true;
    await page.locator('#groups-search').fill(GROUP);
    await click(page, '#groups-miss-create');
    await page.locator(FORM).waitFor();
    expect((await formOf(page)).typed === `${GROUP}||`, 'the form does not open with the word');
  },
  'a link': async (page) => {
    await page.evaluate(() => window.history.replaceState({ usr: { make: true }, key: 'linked', idx: 0 }, ''));
    await page.reload();
    await page.locator(FORM).waitFor();
    await page.locator('#groups-make-name').fill(GROUP);
  }
};
const fillForm = async (page) => {
  await page.locator('#groups-make-badge').fill('quo');
  await page.locator('#groups-make-about').fill('words of ann');
  await page.locator('#groups-make-banner-pick').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PIXEL });
  await page.locator('#crop-use:not([disabled]):not([aria-disabled=true])').click();
  await page.locator('#crop').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('#groups-make img[src^="blob:"]'));
  await wait(400);
};
const formGone = async (page, who) => {
  const form = await formOf(page);
  expect(form === null, `${who}: the form is still open with ${JSON.stringify(form)}`);
};
const FORM_PAGES = { 'the group form': FAULTY['the groups page'], 'the group form on a phone': FAULTY['the groups page on a phone'] };
for (const [name, box] of Object.entries(FORM_PAGES))
  for (const [way, openForm] of Object.entries(formFrom)) {
    for (const [next, who] of [
      ['bob', 'another account'],
      [null, 'a log out']
    ])
      TESTS[`${name} from ${way}: gone after ${who}`] = async (start) => {
        const page = await start('ann', box);
        await openForm(page);
        await fillForm(page);
        await elsewhere(page, next);
        await formGone(page, who);
        expect(!(await shown(page, '#auth-dialog')), 'the log in window opened by itself');
        expect(new URL(page.url()).pathname === '/groups', `the page is ${page.url()}`);
        await page.reload();
        await page.locator('#groups').waitFor({ state: 'attached' });
        await wait(700);
        await formGone(page, `${who}, page loaded again`);
        if (!next) return;
        await formFrom['a search'](page);
        expect((await formOf(page)).pictures === 0, 'the picture is back');
      };
    TESTS[`${name} from ${way}: stays for the same account and without an answer`] = async (start) => {
      const page = await start('ann', box);
      await openForm(page);
      await fillForm(page);
      const before = JSON.stringify(await formOf(page));
      const { server } = page;
      server.down = true;
      await elsewhere(page, 'ann');
      expect(JSON.stringify(await formOf(page)) === before, 'the form changed without an answer');
      await answered(server);
      expect(JSON.stringify(await formOf(page)) === before, 'the form changed for the same account');
    };
  }
TESTS['the group form: a picture being cropped leaves with it'] = async (start) => {
  const page = await start('ann', FAULTY['the groups page']);
  await formFrom['a search'](page);
  await page.locator('#groups-make-icon-pick').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PIXEL });
  await page.locator('#crop').waitFor();
  await elsewhere(page, 'bob');
  await formGone(page, 'another account');
  expect((await page.locator('#crop').count()) === 0, 'the picture is still being cropped');
};
for (const end of ['made', 'refused'])
  TESTS[`the group form: a group ${end} after the account left`] = async (start) => {
    const page = await start('ann', FAULTY['the groups page']);
    const faults = [];
    page.on('pageerror', (e) => faults.push(e.message));
    await formFrom['a search'](page);
    await page.locator('#groups-make-badge').fill('quo');
    let answerNow;
    page.server.making = new Promise((done) => (answerNow = done));
    const asked = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/groups'));
    await click(page, '#groups-make-submit');
    await asked;
    await elsewhere(page, 'bob');
    await formGone(page, 'another account');
    answerNow(end);
    await wait(1500);
    expect((await page.locator('#groups-join-error').count()) === 0, 'the next account is told of it');
    expect(new URL(page.url()).pathname === '/groups', `the page is ${page.url()}`);
    expect(faults.length === 0, faults[0]);
    await formGone(page, 'after the answer');
  };

const FILE = { name: 'a.png', mimeType: 'image/png', buffer: PIXEL };
const HOME = { size: DESK, path: '/people' };
const CLUB = { size: DESK, path: '/groups/club' };
const settings = async (page) => {
  if (page.viewportSize().width === PHONE.width) await click(page, '#user-drawer-open');
  await click(page, '#settings');
  await page.locator('#user-modal').waitFor();
  await wait(500);
  if (!(await shown(page, '#profile-bio'))) await click(page, '#tab-profile');
  await page.locator('#profile-bio').waitFor();
  await wait(400);
};
const cropAvatar = async (page) => {
  await settings(page);
  await click(page, '#profile-avatar-open');
  await page.locator('#avatar-dialog-file').setInputFiles(FILE);
  await page.locator('#crop').waitFor();
};
const useCrop = async (page) => {
  await page.locator('#crop-use:not([disabled]):not([aria-disabled=true])').click();
  await page.locator('#crop').waitFor({ state: 'detached' });
};
const pickAvatar = async (page) => {
  await cropAvatar(page);
  await useCrop(page);
  await page.waitForFunction(() => document.querySelector('#avatar-dialog img[src^="blob:"]'));
};
const cropGroup = async (page) => {
  await presses(MANAGE)(page);
  if (!(await page.locator('#manage-icon-pick').count())) await presses('#manage-tab-about')(page);
  await page.locator('#manage-icon-pick').setInputFiles(FILE);
  await page.locator('#crop').waitFor();
};
const failBio = async (page) => {
  page.server.refuses = /^PUT \/api\/users\/\w+$/;
  await settings(page);
  await page.locator('#profile-bio').fill(WORD);
  await page.waitForFunction(() => document.querySelector('#profile-bio-status')?.textContent.includes('not saved'));
};
const windows = (page) => page.evaluate(() => ['avatar-dialog', 'crop'].filter((id) => document.getElementById(id)).join(' '));
const bioIs = (page) => page.evaluate(() => document.querySelector('#profile-bio')?.value ?? null);
const LEFT_OPEN = {
  'a picture being cropped': [HOME, cropAvatar, windows, 'avatar-dialog crop'],
  'a picture that was picked': [HOME, pickAvatar, windows, 'avatar-dialog'],
  'a picture that was picked on a phone': [{ ...HOME, size: PHONE }, pickAvatar, windows, 'avatar-dialog'],
  'a group picture being cropped': [CLUB, cropGroup, windows, 'crop'],
  'a status text that was not saved': [HOME, failBio, bioIs, WORD]
};
for (const [name, [box, start, look, open]] of Object.entries(LEFT_OPEN)) {
  for (const [next, who] of [
    ['bob', 'another account'],
    [null, 'a log out']
  ])
    TESTS[`${name}: gone after ${who}`] = async (begin) => {
      const page = await begin('ann', box);
      await start(page);
      expect((await look(page)) === open, `it starts with ${await look(page)}`);
      page.server.sent.length = 0;
      await elsewhere(page, next);
      const left = await look(page);
      expect(left !== open && !left?.includes('crop') && !left?.includes('avatar'), `${who}: still there: ${left}`);
      page.server.refuses = null;
      if (next && look === bioIs) {
        if (!(await shown(page, '#profile-bio'))) await settings(page);
        await page.locator('#profile-bio').click();
        await page.locator('#profile-bio').blur();
        await wait(1200);
        expect((await bioIs(page)) === 'a few words', `the status is ${await bioIs(page)}`);
      }
      const writes = page.server.sent.filter((one) => /^(PUT|POST) \/api\/(users|groups)\//.test(one));
      expect(writes.length === 0, `the page saved by itself: ${writes}`);
    };
  TESTS[`${name}: stays for the same account and without an answer`] = async (begin) => {
    const page = await begin('ann', box);
    await start(page);
    const { server } = page;
    server.down = true;
    await elsewhere(page, 'ann');
    expect((await look(page)) === open, 'it is gone without an answer');
    await answered(server);
    expect((await look(page)) === open, 'it is gone for the same account');
  };
}
const REFUSED = {
  'joining a group': [{ size: DESK, path: '/groups' }, /\/join$/, '#groups-join-error', presses('#featured-join'), 'not joined not now'],
  'joining a group that cannot be read': [{ size: DESK, path: '/groups' }, /\/join$/, '#group-action-error', presses('#featured-join'), 'open · join not now', '/api/groups/open'],
  'kicking a member': [CLUB, /\/kick$/, '#group-action-error', presses(MANAGE, '#manage-tab-members', '[aria-label="kick fo3"]'), 'not kicked not now']
};
const refusedLate = async (begin, name, next) => {
  const [box, path, , press, , unread = null] = REFUSED[name];
  const page = await begin('ann', box);
  const { server } = page;
  let answerNow;
  Object.assign(server, { open: true, unread, refuses: path, answered: new Promise((done) => (answerNow = done)) });
  if (name !== 'kicking a member') {
    await page.reload();
    await page.locator('#featured-join').waitFor();
  }
  const asked = page.waitForRequest((r) => r.method() === 'POST' && path.test(r.url()));
  await press(page);
  await asked;
  if (next !== 'ann') await elsewhere(page, next);
  else if (name === 'kicking a member') await presses('#group-manage-close')(page);
  answerNow();
  return page;
};
const toldIn = async (begin, name) => {
  const page = await refusedLate(begin, name, 'ann');
  const since = Date.now();
  const notice = page.locator(REFUSED[name][2]);
  await notice.waitFor().catch(() => expect(false, 'nothing is said'));
  const took = Date.now() - since;
  await wait(500);
  expect((await notice.count()) === 1, `${await notice.count()} notices`);
  const words = (await notice.innerText()).replace(/\s+/g, ' ').replace(/ ok$/, '').trim();
  expect(words === REFUSED[name][4], `it says "${words}"`);
  return took;
};
for (const name of Object.keys(REFUSED))
  for (const [next, who] of [
    ['ann', 'the same account'],
    ['bob', 'another account'],
    [null, 'nobody']
  ])
    TESTS[`${name}, refused late: ${who} is ${next === 'ann' ? '' : 'not '}told`] = async (begin) => {
      const took = await toldIn(begin, name);
      if (next === 'ann') return;
      const page = await refusedLate(begin, name, next);
      await wait(Math.max(1500, took * 2));
      expect((await page.locator(REFUSED[name][2]).count()) === 0, 'the notice is there');
    };

const WRITES = {
  'a new thread': [
    { size: DESK, path: '/board/tech' },
    /^POST \/api\/boards\/tech\/threads$/,
    async (page) => {
      await click(page, '#board-new-thread');
      await page.locator('#thread-image-file').setInputFiles(FILE);
      await page.locator('#thread-subject').fill(WORD);
      await wait(1200);
      await click(page, '#thread-send');
    }
  ],
  'a reply': [
    { size: DESK, path: '/board/tech/t3' },
    /^POST \/api\/boards\/tech\/threads\/t3\/posts$/,
    async (page) => {
      await page.locator('#reply-text').fill(WORD);
      await click(page, '#reply-send:not([disabled])');
    }
  ],
  'a friend request to a poster': [
    { size: DESK, path: '/board/tech/t3' },
    /\/ask$/,
    async (page) => {
      await askPoster(page);
      await click(page, '#ask-confirm-yes');
    }
  ]
};
const askPoster = async (page) => {
  await page.locator('#thread').hover();
  await page.locator('text=post 3').first().hover();
  await click(page, '[aria-label="more"]');
  await wait(300);
  await page.locator('text=add friend').first().click();
  await page.locator('#ask-confirm').waitFor();
};
const toldOf = (page) => page.evaluate(() => ['#thread-notice', '#reply-notice', '#reply-status', '#ask-failed'].map((id) => document.querySelector(id)?.textContent ?? '').join('') + ([...document.querySelectorAll('dialog[open], [role=alert]')].some((el) => el.textContent.includes('not now')) ? 'not now' : ''));
for (const [name, [box, path, write]] of Object.entries(WRITES))
  for (const [next, who] of [
    ['ann', 'the same account'],
    ['bob', 'another account'],
    [null, 'nobody']
  ])
    for (const works of [true, false])
      TESTS[`${name}, ${works ? 'taken' : 'refused'} late: ${who}`] = async (begin) => {
        const page = await begin('ann', box);
        const { server } = page;
        let answerNow;
        Object.assign(server, { [works ? 'holds' : 'refuses']: path, answered: new Promise((done) => (answerNow = done)) });
        const asked = page.waitForRequest((r) => r.method() === 'POST' && path.test(`POST ${new URL(r.url()).pathname}`));
        await write(page);
        await asked;
        if (next !== 'ann') await elsewhere(page, next);
        answerNow();
        await wait(1500);
        const at = new URL(page.url()).pathname;
        const moves = name === 'a new thread' && works && next === 'ann';
        expect(at === (moves ? '/board/tech/t1' : box.path), `the page is ${at}`);
        const told = await toldOf(page);
        expect(told.includes('not now') === (!works && next === 'ann'), `it says ${told}`);
      };
for (const [next, who] of [
  ['bob', 'another account'],
  [null, 'nobody']
])
  TESTS[`a question about a friend request leaves with the account: ${who}`] = async (begin) => {
    const page = await begin('ann', { size: DESK, path: '/board/tech/t3' });
    await askPoster(page);
    await elsewhere(page, next);
    expect((await page.locator('#ask-confirm').count()) === 0, 'the question is still there');
    expect(!page.server.sent.some((one) => one.endsWith('/ask')), 'it was sent');
  };

const logOut = async (page) => {
  if (page.viewportSize().width === PHONE.width && !(await shown(page, '#logout'))) await click(page, '#user-drawer-open');
  await click(page, '#logout');
  await page.locator('#login-link, #account-login').first().waitFor({ state: 'attached' });
  await wait(700);
};
const keys = async (page, sel, words) => {
  await page.locator(sel).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(words, { delay: 20 });
};
const canPress = async (page, sel) => {
  await page.locator(sel).first().waitFor();
  expect(!(await page.locator(sel).first().isDisabled()), `${sel} can not be pressed`);
  await page.locator(sel).first().click();
};
const PASS = 'correct horse battery 9!';
const NEW_PASS = 'wrong donkey charger 8!';
const HUNG = {
  links: {
    path: /^PUT \/api\/users\/\w+\/socials$/,
    press: async (page, who) => {
      await click(page, '#socials-edit');
      await page.locator('#socials-editor').waitFor();
      await click(page, '#socials-add-web');
      await keys(page, '#socials-url-0', `https://example.com/${who}`);
      await canPress(page, '#socials-save');
    }
  },
  'a new name': {
    path: /^POST \/api\/name$/,
    window: '#profile-rename-confirm',
    press: async (page, who) => {
      await keys(page, '#profile-new-name', `${who}-new`);
      await canPress(page, '#profile-rename');
      await keys(page, '#profile-rename-password', PASS);
      await canPress(page, '#profile-rename-confirm-yes');
    }
  },
  'a new password': {
    path: /^POST \/api\/password$/,
    tab: '#tab-security',
    window: '#sec-password-sheet',
    press: async (page) => {
      const phone = page.viewportSize().width === PHONE.width;
      if (phone) await canPress(page, '#sec-password');
      for (const [field, words] of [['old', PASS], ['new', NEW_PASS], ['again', NEW_PASS]]) {
        await wait(phone ? 600 : 0);
        await keys(page, `#sec-${field}`, words);
        if (phone) await canPress(page, '#sec-change');
      }
      if (!phone) await canPress(page, '#sec-change');
    }
  },
  'the main group': {
    path: /^(PUT|DELETE) \/api\/groups\/\w+\/primary$/,
    tab: '#tab-groups',
    press: (page) => canPress(page, '#group-primary-club')
  }
};
const settingsAt = async (page, tab) => {
  await settings(page);
  if (tab) await click(page, tab);
  await wait(600);
};
const shutWindow = async (page, sel) => {
  if (!sel || !(await page.locator(sel).count())) return;
  await wait(10600);
  await page.keyboard.press('Escape');
  await page.locator(sel).waitFor({ state: 'detached' });
  await wait(600);
};
for (const [name, { path, tab, window, press }] of Object.entries(HUNG))
  for (const [on, size, end] of [
    ['a computer', DESK, 'refused'],
    ['a phone', PHONE, 'saved']
  ])
    TESTS[`${name} of the last account still being saved, ${end} late: the next one is not held up on ${on}`] = async (begin) => {
      const page = await begin('ann', { ...HOME, size });
      const { server } = page;
      let answerNow;
      Object.assign(server, { hangs: path, answered: new Promise((done) => (answerNow = done)) });
      await settingsAt(page, tab);
      await press(page, 'ann');
      for (const limit = Date.now() + 5000; Date.now() < limit && server.own.length < 1; ) await wait(40);
      expect(server.own.length === 1, 'the first save never went out');
      await shutWindow(page, window);
      await page.keyboard.press('Escape');
      await page.locator('#user-modal').waitFor({ state: 'detached' });
      await wait(600);
      await logOut(page);
      await logIn(page, 'pal1');
      await settingsAt(page, tab);
      await press(page, 'pal1');
      for (const limit = Date.now() + 3000; Date.now() < limit && server.own.length < 2; ) await wait(40);
      expect(server.own.length === 2, 'the save of the next account waits');
      expect(!server.own[1].includes('/ann/'), `it went out as ${server.own[1]}`);
      await wait(900);
      answerNow(end);
      await wait(1500);
      const says = await page.evaluate(() => [...document.querySelectorAll('dialog[open], [role=alert]')].some((el) => el.textContent.includes('not now')));
      expect(!says, 'the next account is told of it');
      const words = await page.evaluate(() => [document.querySelector('#user-modal').textContent, ...[...document.querySelectorAll('#user-modal input:not([type=password])')].map((el) => el.value)].join(' '));
      expect(!/\bann\b/.test(words), 'settings are not those of the next account');
    };

(async () => {
  let failed = 0;
  await Promise.all(
    ENGINES.map(async (engine) => {
      const browser = await playwright[engine].launch();
      const jobs = Object.entries(TESTS).filter(([name]) => ONLY.test(name));
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, run] = job;
            const pages = [];
            try {
              await run(async (me, box) => {
                const page = await open(browser, box.size, me, box.path);
                pages.push(page);
                return page;
              });
              console.log(`PASS  ${engine}: ${name}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${engine}: ${name}  ${e.message.split('\n')[0]}`);
            }
            await Promise.all(pages.map((page) => page.context().close()));
          }
        })
      );
      await browser.close();
    })
  );
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();


