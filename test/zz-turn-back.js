const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const SHOTS = process.env.SHOTS;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEBAH/bb0p8QAAAABJRU5ErkJggg==', 'base64');
const LONG = 'the_very_long_sunday_garden_club';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (good, what) => {
  if (!good) throw new Error(what);
};
const same = (a, b, what) => expect(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);
const COLORS = ['#2f6b4f', '#35508f', '#a8483f', '#5a4a7a', '#8a6a2f'];
const groupOf = (name, tag, members, more = {}) => ({ name, slug: name, title: name, tag, badge: 'club', color: COLORS[tag % 5], text_color: null, about: 'we talk about small things', icon: null, banner: null, public: true, members, mine: false, owner: false, created_at: 1765000000, channels: [], muted: [], ...more });
const world = (more = {}) => ({
  me: 'ann',
  groups: [
    groupOf('night_radio', 2101, 12, { mine: true, owner: true }),
    groupOf('secret_garden', 2102, 3, { mine: true, public: false, about: 'only for us' }),
    groupOf(LONG, 2103, 12345, { mine: true, favorite: true }),
    groupOf('paper_boats', 2104, 80, { about: 'folding boats and letting them go on every river we can find, all year long' }),
    groupOf('tea', 2105, 41),
    groupOf('map_makers', 2106, 9),
    groupOf('quiet_club', 2107, 230, { about: '' })
  ],
  trending: ['night_radio', 'tea', 'paper_boats'],
  cap: 5,
  down: null,
  held: 0,
  asked: [],
  links: [],
  ...more
});

async function visit(browser, given = world(), { width = 390, height = 844, shape = 'soft', scheme = 'dark', path = '/?view=groups' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: scheme, hasTouch: true, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    (looks) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      for (const [key, value] of Object.entries(looks)) if (value) localStorage.setItem(key, JSON.stringify(value));
    },
    { 'settings.shape': shape, 'settings.theme': scheme === 'dark' ? null : { kind: 'preset', name: scheme } }
  );
  await context.routeWebSocket(/.*/, (ws) => {
    given.links.push(ws);
    ws.send(JSON.stringify({ type: 'ready' }));
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const p = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (route.request().resourceType() === 'image') return route.fulfill({ contentType: 'image/png', body: PNG }).catch(() => undefined);
    given.asked.push(`${method} ${p}`);
    if (given.held && p !== '/api/me') await wait(given.held);
    if (given.down?.test(p)) return json({ error: 'down' }, 500);
    const mine = (group) => !!given.me && group.mine;
    const shown = given.groups.map((group) => ({ ...group, mine: mine(group), owner: mine(group) && group.owner }));
    if (p === '/api/me') return given.me ? json({ id: `id-${given.me}`, name: given.me, renamed_at: null, has_password: true, held: [], oauth_verified: true }) : json({ id: null, name: null, renamed_at: null, has_password: null, held: [], oauth_verified: null });
    if (p === '/api/login') {
      given.me = route.request().postDataJSON().name;
      return json({ name: given.me });
    }
    if (p === '/api/groups/trending') return json({ updated_at: 1765000000, groups: given.trending.map((name, i) => ({ ...shown.find((group) => group.name === name), score: 9 - i })) });
    if (p === '/api/explore') return json({ yours: shown.filter((group) => group.mine), discover: shown.filter((group) => !group.mine && group.public), groups_per_owner: given.cap });
    if (p === '/api/groups' && method === 'POST') {
      const made = groupOf(route.request().postDataJSON().name, 2200, 1, { mine: true, owner: true });
      given.groups.push(made);
      return json(made);
    }
    if (p === '/api/groups') return json(shown.filter((group) => group.public || group.mine));
    const join = /^\/api\/groups\/([^/]+)\/join$/.exec(p);
    if (join && method === 'POST') {
      const group = given.groups.find((one) => one.name === join[1]);
      Object.assign(group, { mine: true, members: group.members + 500 });
      return json({ pending: false });
    }
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/oauth/providers') return json({ providers: [] });
    if (p === '/api/feed' || p === '/api/news') return json({ posts: [] });
    if (p === '/api/boards') return json({ boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: 1 });
    if (p === '/api/board-threads') return json({ boards: [] });
    if (p === '/api/me/watches') return json({ watches: [], away: [] });
    if (['/api/following', '/api/dms'].includes(p)) return json([]);
    return json({ error: 'none' }, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  return { context, page, given };
}

const ready = async (page) => {
  await page.waitForFunction(() => document.querySelector('#home-groups-yours:not([aria-busy])') && !document.querySelector('#home-groups-loading'));
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
};
const names = (page, id) => page.evaluate((at) => [...document.querySelectorAll(`#${at} a`)].map((a) => a.id.replace('home-group-row-', '')), id);
const yours = (page) => names(page, 'home-groups-yours');
const discover = (page) => names(page, 'home-groups-list');
const places = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#home-groups-yours > li, #home-groups-list > li')].map((li) => {
      const { x, y, width, height } = li.getBoundingClientRect();
      return `${li.querySelector('a')?.id ?? 'create'} ${[x, y, width, height].map(Math.round).join(',')}`;
    })
  );
const shoot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });


const spy = () => {
  window.__log = [];
  const t0 = performance.now();
  const say = (what) => window.__log.push(`${Math.round(performance.now() - t0)} ${what} len=${history.length} idx=${history.state?.idx} sheet=${!!history.state?.mobileSheet}`);
  for (const name of ['pushState', 'back']) {
    const own = history[name].bind(history);
    history[name] = (...a) => { own(...a); say(name); };
  }
  addEventListener('popstate', () => say('pop'));
  addEventListener('resize', () => say(`resize ${innerWidth}`));
};
const where = async (page) => `${page.url().replace(BASE, '')} window=${await page.locator('#groups-make').count().catch(() => 'x')}`;
async function open(browser) {
  const got = await visit(browser, world(), { path: '/' });
  await got.page.evaluate(spy);
  await got.page.waitForTimeout(500);
  await got.page.evaluate(() => 0);
  return got;
}
const turnCase = (before, turns, after = 600) => async (browser) => {
  const { context, page } = await visit(browser);
  await ready(page);
  await page.evaluate(spy);
  await page.locator('#home-groups-create').tap();
  await page.locator('#groups-make-name').fill('half_done');
  await wait(before);
  for (let i = 0; i < turns; i++) {
    await page.setViewportSize({ width: 844, height: 390 });
    await wait(300);
    await page.setViewportSize({ width: 390, height: 844 });
    await wait(after);
  }
  const log = await page.evaluate(() => window.__log);
  await page.goBack().catch((e) => console.log(e.message.split('\n')[0]));
  await wait(800);
  const out = await where(page);
  await context.close();
  return `${out}   | ${log.join(' ; ')}`;
};
const lists = (mode) => async (browser) => {
  const { context, page, given } = await visit(browser);
  await ready(page);
  await wait(1500);
  await page.evaluate(() => dispatchEvent(new Event('pagehide')));
  if (mode.fresh) await context.addInitScript(() => localStorage.removeItem('last:groups'));
  given.down = /trending/;
  given.slow = mode;
  await context.route(/\/api\/(explore|groups\/trending|me)$/, async (route) => {
    const p = new URL(route.request().url()).pathname;
    await wait(p === '/api/explore' ? mode.explore ?? 0 : p.endsWith('trending') ? mode.trending ?? 0 : mode.me ?? 0);
    return route.fallback();
  });
  await context.addInitScript(() => {
    const t0 = performance.now();
    window.__seen = [];
    let last = '';
    const look = () => {
      const now = [...document.querySelectorAll('#home-groups-list a')].map((a) => a.id.replace('home-group-row-', '')).join(',') + ` busy=${!!document.querySelector('#home-groups-yours[aria-busy]')} bones=${!!document.querySelector('#home-groups-loading')}`;
      if (now !== last) window.__seen.push(`${Math.round(performance.now() - t0)}: ${now}`);
      last = now;
      requestAnimationFrame(look);
    };
    look();
  });
  await page.reload();
  await wait(4500);
  const seen = await page.evaluate(() => window.__seen);
  await context.close();
  return seen.join('  ->  ');
};
const plain = (first, second, gesture) => async (browser) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await context.route(/plain\.test/, (route) => route.fulfill({ contentType: 'text/html', body: `<title>${route.request().url()}</title><button id=b style="width:200px;height:200px">b</button>` }));
  const page = await context.newPage();
  await page.goto('http://plain.test/one');
  await page.goto('http://plain.test/two');
  if (gesture) await page.locator('#b').tap();
  await page.evaluate((ms) => new Promise((done) => setTimeout(() => { history.pushState({ a: 1 }, '', '/two?sheet'); done(); }, ms)), first);
  if (second) await page.evaluate((ms) => new Promise((done) => { history.back(); setTimeout(() => { history.pushState({ a: 1 }, '', '/two?sheet'); done(); }, ms); }), second);
  await page.goBack();
  await wait(500);
  const out = page.url();
  await context.close();
  return out;
};
const ALL = {
  'plain: tap then push': plain(0, 0, true),
  'plain: no tap, push': plain(0, 0, false),
  'plain: tap, push 12 s later': plain(12000, 0, true),
  'plain: tap, push, back, push': plain(0, 500, true),
  'no turn, back at once': turnCase(0, 0),
  'no turn, back after 11 s': turnCase(11000, 0),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`turn soon ${n}`, turnCase(0, 1)])),
  ...Object.fromEntries([1, 2].map((n) => [`turn soon, back 3 s later ${n}`, turnCase(0, 1, 3000)])),
  ...Object.fromEntries([1, 2, 3].map((n) => [`turn 11 s after the tap ${n}`, turnCase(11000, 1)])),
  'lists: trending down': lists({}),
  'lists: trending down, explore 1.5 s late': lists({ explore: 1500 })
};
(async () => {
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const todo = Object.entries(ALL).filter(([name]) => ONLY.test(name));
    const lane = async () => { for (let n = todo.shift(); n; n = todo.shift()) console.log(`${engine} | ${n[0]} | ${await n[1](browser).catch((e) => 'ERR ' + e.message.split('\n')[0])}`); };
    await Promise.all([lane(), lane(), lane()]);
    await browser.close();
  }
  console.log('PASS'); process.exit(0);
})();
