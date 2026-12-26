const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const WORD = 'にほん';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (length, of) => Array.from({ length }, (_, n) => of(n));
const board = { slug: 'g', title: 'technology', hue: 60, slots: 100, threads: 1, posts: 3, images: 0, archived: 0, category: 'main' };
const posts = many(3, (n) => ({ id: n + 1, text: `post ${n}`, at: NOW - (5 - n) * 300000, op: n === 0, images: [], audio: null, file: null, reply: null, author: { name: 'ann', avatar: null, verified: true, oauth_verified: false, groups: [] } }));
const lines = many(6, (n) => ({ id: `k${100 + n}`, from: 'ann', text: `line ${n}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW - 600000 + n * 1000, images: [], channel: 'general', reactions: [] }));
const group = {
  name: 'slop', slug: 'slop', title: 'slop', tag: 100, badge: 'slop', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1,
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false }], muted: []
};
const members = ['ann', 'billy'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1, roles: [], timeout: null }));
const room = { ...group, owner: false, owner_role: 'owner', perms: {}, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const ann = { name: 'ann', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3, following: true };
const about = { blocks: [], cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
const dms = many(6, (n) => ({ id: 100 + n, from: n % 2 ? 'billy' : 'ann', to: n % 2 ? 'ann' : 'billy', text: `chat words ${n}`, at: NOW - 9000000 + n * 60000, images: [] }));
const card = { slug: 't1-g', board: 'g', subject: 'a line', opNum: 1, createdAt: NOW - 1500000, bumpedAt: NOW - 900000, replies: 2, images: 0, views: 3, sticky: false, sunk: false, excerpt: 'post 0', thumb: null };
const ANSWERS = {
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/users/billy': { name: 'billy', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 },
  '/api/users/ann': ann,
  '/api/users/billy/about-blocks': about,
  '/api/users/ann/about-blocks': about,
  '/api/me/board-filters': { words: [] },
  '/chat/slop/general/before': { lines: [] },
  '/api/notifications': { settings: {}, items: [] },
  '/api/boards': { boards: [board], totals: { threads: 1, posts: 3, images: 0, archived: 0 }, at: NOW },
  '/api/boards/g/threads': { board, threads: [card], next: null },
  '/api/boards/g/threads/t1-g': { board, thread: { subject: 'a thread', archived: false, closed: false, posts, hasMoreAfter: false } },
  '/api/groups': [group],
  '/api/groups/slop': room,
  '/api/groups/slop/messages': { general: lines },
  '/api/groups/slop/members': members,
  '/api/groups/slop/emotes': { emotes: [], max: 50, manage: false },
  '/api/following': [{ ...ann, followed_at: '2026-12-02T00:00:00Z', mutual: true }],
  '/api/dms': [{ id: 'd1', name: 'ann', verified: true, avatar: null, bio: '', presence: 'online', last: dms.at(-1), unread: 0 }],
  '/api/dm/ann': { name: 'ann', friends: true, lines: dms },
  '/api/news': { posts: [] }
};

async function open(browser, path) {
  const said = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, topics = [], text } = JSON.parse(raw);
      if (type === 'say') said.push(text);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const body = ANSWERS[new URL(route.request().url()).pathname];
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body ?? null) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
  return { context, page, said };
}

const has = (selector) => (page) => page.evaluate((s) => !!document.querySelector(s), selector);
const press = (page, selector) => page.locator(selector).last().evaluate((el) => el.click());

async function friend(page) {
  await page.locator('#user-panel').waitFor();
  await page.hover('#user-panel', { position: { x: 20, y: 300 } });
  await page.locator('#friend-chat-ann').waitFor({ state: 'attached' });
  await wait(300);
  await press(page, '#friend-chat-ann');
  await page.mouse.move(700, 100);
  await page.locator('#friend-chat-log').waitFor();
  await page.locator('#friend-chat-text').focus();
}

async function answer(page, log, bar) {
  await page.locator(`${log} [data-line-action=reply]`).last().waitFor({ state: 'attached' });
  await wait(500);
  await press(page, `${log} [data-line-action=reply]`);
  await page.locator(bar).waitFor();
}

const typed = (selector) => (page) => page.evaluate((s) => !!document.querySelector(s)?.value.replace('\u200b', ''), selector);
const fill = (selector) => async (page) => {
  await page.locator(selector).waitFor();
  await wait(500);
  await page.locator(selector).focus();
  await page.keyboard.type('line');
};

const CASES = {
  'direct message stays open': ['/profile/ann', friend, has('#friend-chat')],
  'direct message keeps its reply': ['/profile/ann', (page) => friend(page).then(() => answer(page, '#friend-chat-log', '#friend-chat-replying')), has('#friend-chat-replying')],
  'direct message keeps its search': [
    '/profile/ann',
    async (page) => {
      await friend(page);
      await press(page, '#friend-chat-search-open');
      await fill('#friend-chat-search')(page);
    },
    typed('#friend-chat-search')
  ],
  'group chat keeps its reply': ['/groups/slop', (page) => answer(page, '#chat-lines', '#chat-replying'), has('#chat-replying')],
  'group search keeps its words': ['/groups/slop', fill('#group-search'), typed('#group-search')],
  'thread keeps its reply': ['/board/g/t1-g', (page) => answer(page, '#thread', '#chat-replying'), has('#chat-replying')],
  'friend search stays open': [
    '/profile/ann',
    async (page) => {
      await page.locator('#user-panel').waitFor();
      await wait(500);
      await page.locator('#friends-search').focus();
      await page.waitForFunction(() => document.querySelector('#user-panel').dataset.open === 'true');
      await page.keyboard.type('line');
    },
    async (page) => (await has('#user-panel[data-open=true]')(page)) && typed('#friends-search')(page)
  ],
  'board search keeps its words': ['/board/g', fill('#desk-search'), typed('#desk-search')]
};

const KEYS = {
  async composing(page) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: WORD, selectionStart: 3, selectionEnd: 3 });
    await wait(200);
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await wait(500);
    return () => cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  },
  marked: (page) => sent(page, { isComposing: true, keyCode: 229 }),
  'only 229': (page) => sent(page, { isComposing: false, keyCode: 229 })
};

async function sent(page, more) {
  await page.evaluate((init) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true, ...init })), more);
  await wait(500);
  return () => undefined;
}

async function run(page, [, ready, there], how) {
  await ready(page);
  await wait(300);
  await page.evaluate(() => {
    window.heard = [];
    window.addEventListener('keydown', (e) => window.heard.push(`${e.key}/${e.isComposing}/${e.keyCode}`), true);
  });
  expect(await there(page), 'not there to begin with');
  const undo = await KEYS[how](page);
  const heard = await page.evaluate(() => window.heard.join());
  expect(heard === `Escape/${how !== 'only 229'}/229`, `the page heard ${heard}`);
  expect(await there(page), 'gone after escape in a half typed word');
  await undo();
  await wait(200);
  await page.keyboard.press('Escape');
  await wait(500);
  await wait(300);
  expect(!(await there(page)), 'still there after a plain escape');
}

const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PLACES = {
  'private message': {
    path: '/profile/ann',
    text: '#friend-chat-text',
    log: '#friend-chat-log',
    async ready(page, said, held) {
      await page.route('**/api/dm/ann', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        const { text } = route.request().postDataJSON();
        said.push(text);
        if (said.length === 1) await held;
        return route.fulfill({ status: 201, json: { id: 200 + said.length, from: 'billy', to: 'ann', text, at: NOW, images: [], reply: null } });
      });
      await friend(page);
    }
  },
  'group message with a picture': {
    path: '/groups/slop',
    text: '#chat-text',
    log: '#chat-lines',
    async ready(page, said, held) {
      await page.route('**/api/chat-images*', async (route) => {
        await held;
        return route.fulfill({ status: 201, json: { id: '00000000-0000-4000-8000-000000000001', width: 1, height: 1 } });
      });
      await page.locator('#chat-lines [data-id]').first().waitFor({ state: 'attached' });
      await page.setInputFiles('#chat-picture-file', { name: 'a.png', mimeType: 'image/png', buffer: PICTURE });
      await page.locator('#chat-picture-panel').waitFor();
      await page.locator('#chat-text').focus();
    }
  }
};

async function composedAsItLands(page, said, { text, log, ready }, ending) {
  let land;
  await ready(page, said, new Promise((done) => (land = done)));
  const box = () => page.evaluate((s) => document.querySelector(s).innerText.trim(), text);
  const shown = (words) => page.waitForFunction(([s, w]) => document.querySelector(s).innerText.includes(w), [log, words]);
  await page.keyboard.type('hello');
  await page.keyboard.press('Enter');
  const cdp = await page.context().newCDPSession(page);
  const compose = (words) => cdp.send('Input.imeSetComposition', { text: words, selectionStart: words.length, selectionEnd: words.length });
  await compose(WORD);
  land();
  await shown('hello');
  await wait(200);
  if (ending !== WORD) await compose(`${WORD}ご`);
  await cdp.send('Input.insertText', { text: ending });
  await wait(300);
  expect((await box()) === ending, `the box says ${await box()}`);
  await page.keyboard.press('Enter');
  await shown(ending);
  expect(said.join() === `hello,${ending}`, `sent ${said.join()}`);
  expect((await box()) === '', `left in the box: ${await box()}`);
}

const ENDINGS = { 'composed on while a': '日本語', 'composed before a': WORD };
const LANDINGS = Object.entries(ENDINGS).flatMap(([when, ending]) => Object.entries(PLACES).map(([what, place]) => ({ name: `words ${when} ${what} lands`, one: [place.path], how: 'composing', place, ending })));

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES)
      .flatMap(([name, one]) => Object.keys(KEYS).map((how) => ({ name: `${engine}, ${how}: ${name}`, one, how })))
      .concat(LANDINGS.map((job) => ({ ...job, name: `${engine}, composing: ${job.name}` })))
      .filter(({ name, how }) => ONLY.test(name) && (how !== 'composing' || engine === 'chromium'));
    await Promise.all(
      many(LANES, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const { context, page, said } = await open(browser, job.one[0]);
          try {
            await (job.place ? composedAsItLands(page, said, job.place, job.ending) : run(page, job.one, job.how));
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
