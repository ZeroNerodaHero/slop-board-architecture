const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ONLY = new RegExp(process.env.ONLY || '');
const TURNS = Number(process.env.TURNS || 14);
const NOW = Date.now();
const SPARE = { parts: 60, listeners: 12 };
const SIZES = {
  'phone turned': [{ width: 390, height: 844 }, { width: 844, height: 390 }],
  'window narrowed': [{ width: 1100, height: 700 }, { width: 700, height: 700 }]
};
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="320"><rect width="1280" height="320" fill="#346"/></svg>';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const channels = [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }];
const group = (name, i) => ({ name, slug: name, title: name, tag: 100 + i, badge: name, color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: 3, public: true, members: 30 - i, mine: name === 'club', made_by: 'ann', created_at: 1, score: 9 - i, muted: [], channels });
const groups = ['club', 'den', 'yard', 'pond'].map(group);
const members = ['ann', 'fo3', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000, roles: [], timeout: null }));
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const room = { ...groups[0], owner: true, owner_role: 'owner', perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (i) => ({ id: `m${10 + i}`, from: ['fo3', 'pal1'][i % 2], text: `words number ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW - 60000 + i * 1000, images: [], channel: 'general', reactions: [] });
const ANSWERS = {
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/boards': { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW },
  '/api/board-threads': { boards: [] },
  '/api/news': { posts: [] },
  '/api/feed': { posts: [] },
  '/api/groups/trending': { updated_at: NOW / 1000, groups },
  '/api/explore': { yours: [groups[0]], discover: groups.slice(1), groups_per_owner: 2 },
  '/api/groups/club': room,
  '/api/groups/club/messages': { general: Array.from({ length: 12 }, (_, i) => line(i)) },
  '/api/groups/club/members': { members, next: null },
  '/api/groups/club/emotes': { emotes: [], max: 50, manage: true },
  '/api/me/board-filters': { words: [] },
  '/api/me/watches': { watches: [], away: [] },
  '/api/notifications': { settings: {}, items: [] },
  '/api/config/turnstile': { enabled: false, siteKey: null },
  '/api/oauth/providers': { providers: [] },
  '/api/groups': [groups[0]],
  '/api/following': [],
  '/api/dms': [],
  '/api/people': []
};
const answerOf = (path) => (path.endsWith('/before') ? { lines: [], next: null } : path.endsWith('/pins') ? { pins: [] } : ANSWERS[path]);
const SEEN = '/groups/club/pictures';
const PAGES = { home: '/', 'the groups of the phone home': '/?view=groups', 'a group': '/groups/club', 'a group with a picture opened and closed': SEEN };

async function open(browser, size, path) {
  const pictures = path === SEEN;
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/banner')) return route.fulfill({ contentType: 'image/svg+xml', body: PICTURE }).catch(() => undefined);
    if (url.pathname.startsWith('/api/chat-images/')) return route.fulfill({ contentType: 'image/svg+xml', body: PICTURE }).catch(() => undefined);
    const body = pictures && url.pathname.endsWith('/messages') ? { general: [...ANSWERS[url.pathname].general, { ...line(12), images: ['one'], sizes: { one: [1280, 320] } }] } : answerOf(url.pathname);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${pictures ? PAGES['a group'] : path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  return { context, page };
}

const pictures = (page) => page.evaluate(() => [...document.querySelectorAll('img[srcset][sizes]')].filter((img) => img.complete && img.naturalWidth > 0).length);
const turn = async (page, size) => {
  await page.setViewportSize(size);
  await page.waitForFunction((width) => innerWidth === width, size.width);
  await wait(200);
};

async function kept(browser, [from, to], path) {
  const { context, page } = await open(browser, from, path);
  try {
    await page.locator('main').first().waitFor();
    await wait(500);
    const cdp = await context.newCDPSession(page);
    const count = async () => {
      for (let i = 0; i < 3; i += 1) {
        await cdp.send('HeapProfiler.collectGarbage');
        await wait(100);
      }
      const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
      return { parts: nodes, listeners: jsEventListeners };
    };
    let drawn = 0;
    const thereAndBack = async () => {
      if (path === SEEN) {
        await page.locator('#chat-lines button[aria-label="open image"]').click();
        await page.locator('#chat-picture-view').waitFor();
      }
      for (const size of [to, from]) {
        await turn(page, size);
        drawn = Math.max(drawn, await pictures(page));
      }
      if (path !== SEEN) return;
      await page.locator('#chat-picture-close').click();
      await page.locator('#chat-picture-view').waitFor({ state: 'detached' });
    };
    for (let i = 0; i < 2; i += 1) await thereAndBack();
    if (!drawn) throw new Error('no banner picture was drawn, so nothing was tested');
    const counts = async () => {
      const all = [];
      for (let i = 0; i < 3; i += 1) {
        await thereAndBack();
        all.push(await count());
      }
      return all;
    };
    const before = await counts();
    for (let i = 0; i < TURNS; i += 1) await thereAndBack();
    const after = await counts();
    const grown = (what) => Math.round((Math.min(...after.map((one) => one[what])) - Math.max(...before.map((one) => one[what]))) / (TURNS + 1));
    return { parts: grown('parts'), listeners: grown('listeners'), all: after.at(-1).parts };
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await playwright.chromium.launch();
  const jobs = Object.entries(SIZES).flatMap(([kind, sizes]) => Object.entries(PAGES).map(([name, path]) => ({ name: `${kind}: ${name} leaves no copy of itself behind`, sizes, path }))).filter((job) => ONLY.test(job.name));
  let failed = 0;
  for (const { name, sizes, path } of jobs) {
    try {
      const { parts, listeners, all } = await kept(browser, sizes, path);
      if (parts > SPARE.parts || listeners > SPARE.listeners) throw new Error(`each turn there and back keeps ${parts} page parts and ${listeners} listeners, ${all} parts at the end`);
      console.log(`PASS  chromium, ${name} (${parts} parts and ${listeners} listeners a turn, ${all} at the end)`);
    } catch (e) {
      failed += 1;
      console.log(`FAIL  chromium, ${name}\n      ${String(e.message).split('\n')[0]}`);
    }
  }
  await browser.close();
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
