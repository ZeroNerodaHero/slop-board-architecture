const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const LOST = 'could not reach the server';
const WEB_PAGE = [200, 'text/html', '<!doctype html><title>log in</title><h1>log in</h1>'];
const GONE = [404, 'application/json', '{"error":"no such thread"}'];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

const board = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 4, posts: 50, images: 9, archived: 80, category: 'main', postMax: 2000 };
const card = (i) => ({ slug: `old${i}`, board: 'tech', subject: `old${i} desks`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: i % 9, images: 0, views: 9, sticky: false, sunk: false, archived: true, closed: true, excerpt: 'a few words', opText: 'a few words', thumb: null, last: [] });
const part = (later) => ({ board, threads: many(40, (i) => card(later ? i + 40 : i)), next: later ? null : 'c1' });
const member = (name, owner) => ({ name, owner, avatar: null, joined: 1700000000000, roles: [], timeout: null });
const channel = { name: 'general', uid: 'u1', home: true, can_delete: false, can_edit: true, about: '', cooldown: 0, hidden: false };
const group = { name: 'garden', slug: 'garden', title: 'garden', tag: 100, badge: 'GR', color: '#3fb950', text_color: null, about: 'a place to talk', icon: null, banner: null, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [], public: true, renamed_at: 1, badge_changed_at: 1, channels: [channel] };
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const room = { ...group, owner: true, owner_role: 'owner', perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: [member('ann', true), member('pal1', false)], roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const LINK = { code: 'abc', url: '/join/abc', created_by: 'ann', created_at: 1, uses: 0, max_uses: null, expires_at: null, auto_approve: false, revoked: false };
const SEALED = { ...room, public: false, shield: { id: 's1', epoch: 1, rotate_since: null, keeper: true, keepers: ['ann'] } };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const LEAF = { name: 'leaf.png', mimeType: 'image/png', buffer: PNG };
const block = (id, col, kind) => ({ id, kind, col, row: 1, w: 5, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: kind === 'text' ? 'words' : '', file: 0, bg: 0 });
const ABOUT = { blocks: [block('tttttttttt1', 1, 'text'), block('tttttttttt2', 6, 'image')], cols: 16, pcols: 3, followers: 1, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, changed: false };
const ANSWERS = {
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/config/turnstile': { enabled: false, siteKey: null },
  '/api/boards': { boards: [board], totals: { threads: 4, posts: 50, images: 9, archived: 80 }, at: NOW },
  '/api/boards/tech/threads': { board, threads: many(4, card), next: null },
  '/api/groups': [group],
  '/api/groups/garden': room,
  '/api/groups/garden/messages': { general: [] },
  '/api/groups/garden/emotes': { emotes: [], max: 50, manage: true },
  '/api/groups/garden/join-requests': [],
  '/api/groups/garden/invites': [LINK],
  '/api/groups/garden/members': { members: room.roster, next: null },
  '/api/notifications': { settings: {}, items: [] },
  '/api/anon-requests': { requests: [] },
  '/api/me/watches': { watches: [], away: [] },
  '/api/me/board-filters': { hiddenBoards: [], words: [], hiddenThreads: [] },
  '/api/emotes/mine': { emotes: [], group: null, sections: [] },
  '/api/news': { posts: [] },
  '/api/feed': { posts: [] },
  '/api/following': [],
  '/api/users/ann': { name: 'ann', bio: '', verified: true, avatar: null, presence: 'online', followers: 1 },
  '/api/users/ann/avatar/use': { avatar: null, custom_avatar: null },
  '/api/users/ann/about-blocks': ABOUT,
  '/api/users/ann/about-blocks/draft': ABOUT,
  '/api/users/ann/about-blocks/presets': { slots: [null, null, null] },
  '/api/dms': []
};
const SIZES = { computer: { viewport: { width: 1280, height: 760 } }, phone: { viewport: { width: 390, height: 760 }, hasTouch: true } };

async function open(browser, size, path, broken, { sort, sealed } = {}) {
  const at = { broken, asks: 0, faults: [] };
  const context = await browser.newContext({ ...SIZES[size], serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((by) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    if (by) localStorage.setItem('boards:sort', by);
  }, sort);
  await context.routeWebSocket(/.*/, () => {});
  const { host } = new URL(BASE);
  await context.route((url) => url.host !== host, (route) => route.abort());
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const method = route.request().method();
    const later = searchParams.has('cursor');
    const what = later ? 'later part' : method === 'GET' ? pathname : `${method} ${pathname}`;
    const body = pathname === '/api/boards/tech/archive' ? part(later) : sealed && pathname === '/api/groups/garden' ? SEALED : ANSWERS[pathname];
    if (what in at.broken) at.asks += 1;
    const [status, contentType, text] = at.broken[what] ?? [body ? 200 : 404, 'application/json', JSON.stringify(body ?? { error: 'none' })];
    return route.fulfill({ status, contentType, body: text }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => at.faults.push(e.message));
  await page.goto(BASE + path);
  return { page, at };
}

const threads = (page) => page.evaluate(() => new Set([...document.querySelectorAll('a[href*="/board/tech/old"]')].map((a) => a.getAttribute('href').split('#')[0])).size);
const toTheEnd = (page) => page.evaluate(() => ((document.querySelector('#phone-board') ?? document.querySelector('[data-desk-scroll]')).scrollTop = 1e6));
const broke = (page) => page.evaluate(() => /something broke/.test(document.body.innerText));

async function until(page, want, what) {
  for (const end = Date.now() + 15000; Date.now() < end; await wait(100)) if ((await threads(page)) === want) return;
  throw new Error(`${what}: ${await threads(page)} threads, not ${want}${(await broke(page)) ? ', the page broke' : ''}`);
}

async function tells(page) {
  const told = page.locator('#threads-failed');
  await told.waitFor().catch(async () => {
    throw new Error((await broke(page)) ? 'the page broke' : 'nothing is told');
  });
  expect((await told.innerText()).includes(LOST), `it says "${await told.innerText()}"`);
  return told.getByRole('button', { name: 'try again' });
}

const TESTS = {};
for (const size of Object.keys(SIZES)) {
  TESTS[`${size}: the archive gets a web page, and comes with try again`] = async (start) => {
    const { page, at } = await start(size, '/board/tech/archive', { '/api/boards/tech/archive': WEB_PAGE });
    const again = await tells(page);
    await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }));
    await again.waitFor();
    at.broken = {};
    await again.click();
    await until(page, 40, 'after try again');
  };
  for (const sort of ['bump', 'replies'])
    TESTS[`${size}: a later part of the archive by ${sort} gets a web page, and comes with try again`] = async (start) => {
      const { page, at } = await start(size, '/board/tech/archive', { 'later part': WEB_PAGE }, { sort });
      if (sort === 'bump' || size === 'computer') await until(page, 40, 'at first').then(() => toTheEnd(page));
      const again = await tells(page);
      await until(page, 40, 'behind the notice');
      at.broken = {};
      await again.click();
      await toTheEnd(page);
      await until(page, 80, 'after try again');
    };
  TESTS[`${size}: the emote settings get a web page and say so`] = async (start) => {
    const { page, at } = await start(size, '/groups/garden?manage', { '/api/groups/garden/emotes': WEB_PAGE });
    await page.locator('#manage-tab-emotes').click();
    const told = page.locator('#emote-error-dialog');
    await told.waitFor();
    expect((await told.innerText()).includes(LOST), `it says "${await told.innerText()}"`);
    expect(at.asks === 1, `asked ${at.asks} times`);
  };
}
for (const size of Object.keys(SIZES))
  for (const [what, answer] of [['a 502', [502, 'text/html', '<h1>Bad gateway</h1>']], ['a web page', WEB_PAGE]])
    TESTS[`${size}: the invites get ${what}: they say couldn't load, not that there are none, and come with try again`] = async (start) => {
      const { page, at } = await start(size, '/groups/garden?manage', { '/api/groups/garden/invites': answer }, { sealed: true });
      await page.locator('#manage-tab-invites').click();
      const section = page.locator('#manage-invites-section');
      await section.getByText(/^(couldn't load|no invites\.)$/).waitFor();
      expect((await section.getByText("couldn't load").count()) === 1 && (await section.getByText('no invites.').count()) === 0, `it says "${await section.innerText()}"`);
      at.broken = {};
      await page.locator('#manage-invites-retry').click();
      await page.locator('[data-invite=abc]').waitFor();
      expect((await section.getByText("couldn't load").count()) === 0, 'it still says so');
    };
const cropped = async (page) => {
  await page.locator('#crop-use:not([disabled])').click();
  await page.locator('#crop').waitFor({ state: 'detached' });
};
const picked = async (page, pick) => {
  await page.locator(pick).setInputFiles(LEAF);
  await cropped(page);
};
const managed = (pick) => async (page) => {
  await page.locator('#manage-tab-about').click();
  await picked(page, pick);
};
const UPLOADS = {
  'a chat picture': { path: '/groups/garden/general', ask: 'POST /api/chat-images', send: (page) => page.locator('#chat-picture-file').setInputFiles(LEAF) },
  'an emote': {
    path: '/groups/garden?manage',
    ask: 'POST /api/groups/garden/emotes',
    send: async (page) => {
      await page.locator('#manage-tab-emotes').click();
      await page.locator('#emote-file').setInputFiles(LEAF);
      await page.locator('#crop-name').fill('leaf');
      await page.locator('#crop-name').press('Enter');
    }
  },
  'an about picture': {
    path: '/profile/ann',
    ask: 'PUT /api/users/ann/about-file',
    send: async (page) => {
      await page.locator('#about-edit').click();
      await page.locator('#about-canvas [data-block="tttttttttt2"]').waitFor();
      await page.evaluate((bytes) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], 'leaf.png', { type: 'image/png' }));
        const at = document.querySelector('#about-canvas [data-block="tttttttttt2"]');
        for (const type of ['dragover', 'drop']) at.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
      }, PNG.toString('base64'));
    }
  },
  'a group image': { path: '/groups/garden?manage', ask: 'PUT /api/groups/garden/icon', send: managed('#manage-icon-pick') },
  'a group banner': { path: '/groups/garden?manage', ask: 'PUT /api/groups/garden/banner', send: managed('#manage-banner-pick') },
  'a profile picture': {
    path: '/profile/ann',
    ask: 'PUT /api/users/ann/avatar',
    send: async (page) => {
      await page.locator('#profile-picture').click();
      await page.locator('#profile-change-picture').click();
      await picked(page, '#avatar-dialog-file');
      await page.locator('#avatar-dialog-save').click();
    }
  }
};
for (const size of Object.keys(SIZES))
  for (const [what, { path, ask, send }] of Object.entries(UPLOADS))
    TESTS[`${size}: ${what} gets a web page and says so`] = async (start) => {
      const { page, at } = await start(size, path, { [ask]: WEB_PAGE });
      await send(page);
      const told = () => page.evaluate((lost) => [document.body.innerText, ...[...document.querySelectorAll('[aria-label]')].map((el) => el.ariaLabel)].some((words) => words.includes(lost)), LOST);
      for (const end = Date.now() + 10000; !(await told()); await wait(100)) expect(Date.now() < end, `nothing is told, asked ${at.asks} times`);
      const words = await page.evaluate(() => document.body.innerText);
      expect(!/null|undefined/.test(words), `it says "${words}"`);
      expect(at.asks === 1, `asked ${at.asks} times`);
    };
TESTS['phone: a later part of the archive by replies that is gone leaves the threads that came'] = async (start) => {
  const { page, at } = await start('phone', '/board/tech/archive', { 'later part': GONE }, { sort: 'replies' });
  await until(page, 40, 'the first part');
  await wait(1000);
  expect((await threads(page)) === 40 && at.asks === 1, `${await threads(page)} threads, asked ${at.asks} times`);
  expect((await page.locator('#threads-failed').count()) === 0, 'it is told as a failure');
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const left = Object.entries(TESTS).filter(([name]) => ONLY.test(name));
    const lane = async () => {
      for (let next = left.shift(); next; next = left.shift()) {
        const [name, run] = next;
        const pages = [];
        try {
          await run(async (...where) => {
            const one = await open(browser, ...where);
            pages.push(one);
            return one;
          });
          const faults = pages.flatMap(({ at }) => at.faults);
          expect(faults.length === 0, `threw ${faults.join(' | ')}`);
          console.log(`PASS  ${engine}: ${name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${engine}: ${name}  ${e.message.split('\n')[0]}`);
        }
        await Promise.all(pages.map(({ page }) => page.context().close()));
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
