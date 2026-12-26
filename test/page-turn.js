const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const WORDS = 'typed before the turn';
const LINK = 'A'.repeat(22);
const TURNS = {
  'phone turned': [{ width: 390, height: 844 }, { width: 844, height: 390 }],
  'window narrowed': [{ width: 1100, height: 700 }, { width: 700, height: 700 }]
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)} instead of ${JSON.stringify(want)}`);
};

const group = (name) => ({ name, slug: name, title: name, tag: 100, badge: name, color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 3, mine: false, made_by: 'fo3', created_at: 1, score: 1, muted: [], channels: [{ name: 'general', about: 'talk', home: true }] });
const ANSWERS = {
  '/api/me': { renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/boards': { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW },
  '/api/board-threads': { boards: [] },
  '/api/news': { posts: [] },
  '/api/feed': { posts: [] },
  '/api/groups/trending': { updated_at: NOW / 1000, groups: [group('club'), group('den')] },
  '/api/explore': { yours: [], discover: [group('club'), group('den')], groups_per_owner: 2 },
  '/api/me/board-filters': { words: [] },
  '/api/notifications': { settings: {}, items: [] },
  '/api/config/turnstile': { enabled: false, siteKey: null },
  '/api/oauth/providers': { providers: [] },
  '/api/errors': [],
  '/api/jannies': [],
  '/api/groups': [],
  '/api/following': [],
  '/api/dms': [],
  '/api/people': [],
  '/api/shield/config': { enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys: false, link: true, optin: true }, allowed: true, rp_id: 'localhost', moderation_keys: [], limits: {} },
  '/api/shield/me': { key: { kid: LINK }, history: [], logins: 2 },
  [`/api/shield/links/${LINK}`]: { state: 'joined', via: 2 }
};

async function open(browser, size, path) {
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const sent = [];
  const server = { name: 'ann', told: 0 };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const request = route.request();
    const p = new URL(request.url()).pathname;
    const say = (body, status) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (request.method() !== 'GET') {
      if (p !== '/api/errors') sent.push(`${request.method()} ${p}`);
      return say(p === '/api/shield/links/join' ? { link_id: LINK } : { ok: true }, 200);
    }
    if (p === '/api/me') {
      server.told += 1;
      return say({ ...ANSWERS[p], id: `id-${server.name}`, name: server.name }, 200);
    }
    return say(ANSWERS[p] ?? { error: 'none' }, ANSWERS[p] === undefined ? 404 : 200);
  });
  await context.route(`${BASE}/other-tab`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>other</title>' }));
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => e.message.includes('access control checks') || errors.push(e.message));
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  return { context, page, server, sent, errors };
}

async function logInElsewhere({ context, server }, name) {
  const { told } = server;
  const other = await context.newPage();
  await other.goto(`${BASE}/other-tab`);
  server.name = name;
  await other.evaluate(() => localStorage.setItem('login-mark', `${Date.now()}.other ${(localStorage.getItem('login-mark') ?? '0 0').split(' ')[1]}`));
  await other.close();
  for (const end = Date.now() + 8000; Date.now() < end && server.told === told; ) await wait(40);
  if (server.told === told) throw new Error('the page never asked who is logged in');
  await wait(700);
}

const turn = async (page, size) => {
  await page.setViewportSize(size);
  await page.waitForFunction((width) => innerWidth === width, size.width);
  await wait(300);
};
const thereAndBack = async (page, [from, to], check) => {
  await check('before the turn');
  await turn(page, to);
  await check('after one turn');
  await turn(page, from);
  await check('after two turns');
};
const keeps = (page, field, words) => async (when) => {
  same(await page.evaluate((field) => document.querySelector(field)?.value ?? null, field), words, `${field} ${when}`);
};

const form = (page) =>
  page.evaluate(() => {
    const at = document.querySelector('#groups-make');
    return (
      at && {
        open: at.matches('dialog:modal'),
        typed: ['name', 'badge', 'about'].map((id) => at.querySelector(`#groups-make-${id}`).value),
        colours: [at.querySelector('[data-swatch][aria-pressed=true]')?.dataset.swatch, at.querySelector('[data-text-swatch][aria-pressed=true]')?.dataset.textSwatch],
        closed: at.querySelector('#groups-make-private').getAttribute('aria-checked') === 'true',
        pictures: at.querySelectorAll('img[src^="blob:"]').length
      }
    );
  });
const openForm = async (page) => {
  await page.locator('button:visible', { hasText: 'create group' }).first().click();
  await page.locator('#groups-make-name').waitFor();
};
const pick = async (page, kind) => {
  const was = (await form(page)).pictures;
  await page.locator(`#groups-make-${kind}-pick`).setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG });
  await page.locator('#crop-use:not([disabled]):not([aria-disabled=true])').click();
  await page.locator('#crop').waitFor({ state: 'detached' });
  await page.waitForFunction((was) => document.querySelectorAll('#groups-make img[src^="blob:"]').length > was, was);
};
const CLOSERS = {
  escape: (page) => page.keyboard.press('Escape'),
  cancel: (page) => page.locator('#groups-make button', { hasText: 'cancel' }).click(),
  back: (page) => page.evaluate(() => history.back())
};

const CASES = {
  'create group keeps words, pictures and colours': {
    path: '/groups',
    run: async ({ page, sent }, sizes) => {
      await openForm(page);
      await page.locator('#groups-make-name').fill('recipes');
      await page.locator('#groups-make-badge').fill('eat');
      await page.locator('#groups-make-about').fill(WORDS);
      await page.locator('#groups-make [data-swatch]').nth(2).click();
      await page.locator('#groups-make [data-text-swatch]').nth(3).click();
      await page.evaluate(() => document.querySelector('#groups-make-private').click());
      await pick(page, 'icon');
      await pick(page, 'banner');
      await wait(300);
      const want = await form(page);
      same([want.open, want.typed, want.closed], [true, ['recipes', 'eat', WORDS], true], 'the filled form');
      await thereAndBack(page, sizes, async (when) => same(await form(page), want, `the form ${when}`));
      same(sent.filter((one) => one.endsWith('/api/groups')), [], 'groups made by a turn');
      await turn(page, sizes[1]);
      await page.locator('#groups-make-submit').click();
      await page.waitForFunction(() => !document.querySelector('#groups-make'));
      same(sent.filter((one) => one === 'POST /api/groups').length, 1, 'groups made');
    }
  },
  ...Object.fromEntries(
    Object.entries(CLOSERS).map(([way, close]) => [
      `create group closes by ${way} after a turn`,
      {
        path: '/groups',
        run: async ({ page }, sizes) => {
          await openForm(page);
          await page.locator('#groups-make-name').fill('recipes');
          const phone = sizes.find(({ width }) => width < 768);
          await turn(page, sizes[1]);
          if (page.viewportSize().width !== phone.width) await turn(page, phone);
          same((await form(page))?.typed[0], 'recipes', 'the name before it closes');
          await close(page);
          await page.waitForFunction(() => !document.querySelector('#groups-make'));
          same(new URL(page.url()).pathname, '/groups', 'the page under the form');
          await turn(page, sizes[1]);
          await turn(page, sizes[0]);
          same(await form(page), null, 'a closed form after a turn');
          await openForm(page);
          same((await form(page)).typed, ['', '', ''], 'a form opened again');
        }
      }
    ])
  ),
  'link this phone keeps the code': {
    path: '/link',
    run: async ({ page }, sizes) => {
      await page.locator('#shield-scan-type').click();
      await page.locator('#shield-receive-code').fill('ABCDE-FG');
      await thereAndBack(page, sizes, keeps(page, '#shield-receive-code', 'ABCDE-FG'));
    }
  },
  'link this phone stays connected': {
    path: '/link',
    run: async ({ page, sent }, sizes) => {
      await page.locator('#shield-scan-type').click();
      await page.locator('#shield-receive-code').fill('ABCDE-FGHJK');
      await page.locator('#shield-receive-go').click();
      await page.locator('[data-phase=waiting]').waitFor();
      await thereAndBack(page, sizes, async (when) => same(await page.evaluate(() => document.querySelector('#shield-receive')?.dataset.phase), 'waiting', `the link ${when}`));
      same(sent.filter((one) => one.includes('/shield/links')), ['POST /api/shield/links/join'], 'what a turn sends');
    }
  },
  'admin keeps the typed name': {
    path: '/admin',
    run: async ({ page }, sizes) => {
      await page.locator('#admin-janny-name').fill('fo3');
      await thereAndBack(page, sizes, keeps(page, '#admin-janny-name', 'fo3'));
    }
  },
  'the phone home keeps the group search': {
    path: '/?view=groups',
    only: 'phone turned',
    run: async ({ page }, [from, to]) => {
      await page.locator('#home-groups-search').fill('den');
      const found = () => page.evaluate(() => [...document.querySelectorAll('#home-groups-list > li a')].map((a) => a.id).join());
      await keeps(page, '#home-groups-search', 'den')('before the turn');
      await page.locator('#home-group-row-den').waitFor();
      same(await found(), 'home-group-row-den', 'found before the turn');
      await turn(page, to);
      await turn(page, from);
      await keeps(page, '#home-groups-search', 'den')('after two turns');
      same(await found(), 'home-group-row-den', 'found after two turns');
    }
  },
  'the group search of the phone home leaves with the account': {
    path: '/?view=groups',
    only: 'phone turned',
    run: async (at, [from, to]) => {
      const { page } = at;
      await page.locator('#home-groups-search').fill('den');
      await turn(page, to);
      await logInElsewhere(at, 'ann');
      await turn(page, from);
      await keeps(page, '#home-groups-search', 'den')('for the same account');
      await turn(page, to);
      await logInElsewhere(at, 'bob');
      await turn(page, from);
      await keeps(page, '#home-groups-search', '')('for another account');
    }
  }
};

(async () => {
  const jobs = ENGINES.flatMap((engine) =>
    Object.entries(TURNS).flatMap(([kind, sizes]) =>
      Object.entries(CASES)
        .filter(([, { only }]) => !only || only === kind)
        .map(([name, { path, run }]) => ({ engine, sizes, path, run, name: `${engine}, ${kind}: ${name}` }))
    )
  ).filter((job) => ONLY.test(job.name));
  const browsers = Object.fromEntries(await Promise.all(ENGINES.map(async (engine) => [engine, await playwright[engine].launch()])));
  let failed = 0;
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        let at;
        try {
          at = await open(browsers[job.engine], job.sizes[0], job.path);
          await job.run(at, job.sizes);
          same(at.errors, [], 'page errors');
          console.log(`PASS  ${job.name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${job.name}\n      ${String(e.message).split('\n')[0]}`);
        } finally {
          await at?.context.close();
        }
      }
    })
  );
  await Promise.all(Object.values(browsers).map((browser) => browser.close()));
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
