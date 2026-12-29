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
const groupOf = (name, tag, members, more = {}) => ({ name, slug: name, title: name, tag, badge: 'club', color: COLORS[tag % 5], text_color: null, about: 'we talk about small things', icon: null, banner: null, public: true, adult: false, members, mine: false, owner: false, created_at: 1765000000, channels: [], muted: [], ...more });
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

async function visit(browser, given = world(), { width = 390, height = 844, shape = 'soft', scheme = 'dark', size = 100, path = '/?view=groups' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: scheme, hasTouch: true, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    (looks) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      for (const [key, value] of Object.entries(looks)) if (value) localStorage.setItem(key, JSON.stringify(value));
    },
    { 'settings.shape': shape, 'settings.textSize': size === 100 ? null : size, 'settings.theme': scheme === 'dark' ? null : { kind: 'preset', name: scheme } }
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
const comes = async (read, want, what) => {
  let now = await read();
  for (const end = Date.now() + 10_000; JSON.stringify(now) !== JSON.stringify(want) && Date.now() < end; now = await read()) await wait(40);
  same(now, want, what);
};
const turn = async (page, width, height) => {
  await page.setViewportSize({ width, height });
  await page.waitForFunction(([wide, held]) => innerWidth === wide && !!history.state?.mobileSheet === held, [width, width < 768]);
};
const yours = (page) => names(page, 'home-groups-yours');
const discover = (page) => names(page, 'home-groups-list');
const places = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#home-groups-yours > li, #home-groups-list > li')].map((li) => {
      const { x, y, width, height } = li.getBoundingClientRect();
      return `${li.querySelector('a')?.id ?? 'create'} ${[x, y, width, height].map(Math.round).join(',')}`;
    })
  );
const MANY = Array.from({ length: 300 }, (_, i) => `club_${String(i).padStart(3, '0')}`);
const crowd = () => world({ groups: [...world().groups.slice(0, 3), ...MANY.map((name, i) => groupOf(name, 3000 + i, 900 - i))], trending: ['night_radio'] });
const cards = (page) => page.locator('[id^="home-group-row-"]').count();
const pane = (page) => page.evaluate(() => Math.round(document.querySelector('#home-page-2').scrollTop));
const roll = (page, by) => page.evaluate((step) => document.querySelector('#home-page-2').scrollBy(0, step), by);
const reach = async (page, name) => {
  for (let i = 0; i < 80 && !(await page.locator(`#home-group-row-${name}`).count()); i++) {
    await roll(page, 1200);
    await wait(60);
  }
  await page.locator(`#home-group-row-${name}`).scrollIntoViewIfNeeded();
  await wait(300);
};
const topOf = (page, name) => page.evaluate((at) => Math.round(document.querySelector(`#home-group-row-${at}`)?.getBoundingClientRect().top ?? -1e6), name);
const shoot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

const CASES = {
  'yours has the create tile, favorites and private groups, discover the rest by rank, then members': async (browser) => {
    const { context, page } = await visit(browser);
    await ready(page);
    same(await yours(page), [LONG, 'night_radio', 'secret_garden'], 'yours');
    same(await discover(page), ['tea', 'paper_boats', 'quiet_club', 'map_makers'], 'discover');
    same(await page.locator('[data-kind="private"]').count(), 1, 'private marks');
    expect(!(await page.locator('#home-groups-yours').innerText()).includes('join'), 'a card in yours speaks of joining');
    await context.close();
  },
  'two even columns, whole press areas, nothing cut or sideways, in every shape and width': async (browser) => {
    for (const [width, height, shape] of [[390, 844, 'soft'], [320, 640, 'block'], [430, 932, 'bubble'], [740, 360, 'soft']]) {
      const { context, page } = await visit(browser, world(), { width, height, shape });
      await ready(page);
      const found = await page.evaluate(() => {
        const box = (el) => el.getBoundingClientRect();
        const tiles = [...document.querySelectorAll('#home-groups-yours > li')].map(box);
        const all = [...tiles, ...[...document.querySelectorAll('#home-groups-list > li')].map(box)];
        const area = document.querySelector('#home-page-2');
        return {
          lefts: new Set(all.map(({ left }) => Math.round(left))).size,
          widths: new Set(all.map((one) => Math.round(one.width))).size,
          heights: new Set(tiles.map((one) => Math.round(one.height))).size,
          low: [...area.querySelectorAll('a, button')].filter((el) => box(el).height && box(el).height < 44).map((el) => el.id || el.textContent),
          wide: area.scrollWidth - area.clientWidth
        };
      });
      same(found, { lefts: 2, widths: 1, heights: 1, low: [], wide: 0 }, `${width} ${shape}`);
      await context.close();
    }
  },
  'the create tile makes a group, and it is in yours on the way back': async (browser) => {
    const { context, page } = await visit(browser);
    await ready(page);
    await page.locator('#home-groups-create').tap();
    await page.locator('#groups-make-name').fill('brand_new');
    await page.locator('#groups-make-badge').fill('new');
    await page.locator('#groups-make-submit').click();
    await page.waitForURL(/\/groups\/brand_new/);
    await page.goBack();
    await ready(page);
    await page.locator('#home-groups-yours #home-group-row-brand_new').waitFor();
    same(await page.locator('#groups-make').count(), 0, 'open windows');
    await context.close();
  },
  'the window stays through a turn of the phone, and back closes it': async (browser) => {
    const { context, page } = await visit(browser);
    await ready(page);
    await page.locator('#home-groups-create').tap();
    await page.locator('#groups-make-name').fill('half_done');
    await turn(page, 844, 390);
    await turn(page, 390, 844);
    same(await page.locator('#groups-make-name').inputValue(), 'half_done', 'the typed name');
    await page.goBack();
    await page.locator('#groups-make').waitFor({ state: 'detached' });
    expect(page.url().includes('view=groups'), 'back left the page');
    await context.close();
  },
  'signed out only the create tile is in yours, a press logs in and then opens the window': async (browser) => {
    const { context, page } = await visit(browser, world({ me: null }));
    await ready(page);
    await comes(async () => [await yours(page), await discover(page)], [[], ['night_radio', 'tea', 'paper_boats', LONG, 'quiet_club', 'map_makers']], 'the two parts');
    expect(!(await page.locator('#home-page-2').innerText()).includes('secret'), 'a private group shows');
    await page.locator('#home-groups-create').tap();
    await page.locator('#auth-dialog').waitFor();
    const fields = page.locator('#auth-dialog form input');
    await fields.nth(0).fill('ann');
    await fields.nth(1).fill('a long password 1');
    await fields.nth(1).press('Enter');
    await page.locator('#groups-make').waitFor();
    same(await page.locator('#auth-dialog').count(), 0, 'login windows');
    await context.close();
  },
  'a join stays in place, and the group is in yours the next time': async (browser) => {
    const { context, page, given } = await visit(browser);
    await ready(page);
    const join = page.locator('#home-groups-list li', { has: page.locator('#home-group-row-map_makers') }).getByRole('button');
    await join.scrollIntoViewIfNeeded();
    await wait(200);
    const was = await places(page);
    await join.tap();
    await page.locator('#home-groups-list [data-joined]').waitFor();
    await wait(800);
    same(await places(page), was, 'the cards');
    same(given.asked.filter((one) => one.endsWith('/join')).length, 1, 'joins');
    await page.reload();
    await ready(page);
    await comes(async () => [(await yours(page)).includes('map_makers'), (await discover(page)).includes('map_makers')], [true, false], 'the joined group in yours and in discover');
    await context.close();
  },
  'a public group you leave is in discover at once, a private one is gone, and the answer moves nothing': async (browser) => {
    const { context, page, given } = await visit(browser);
    await ready(page);
    const leave = async (name) => {
      const group = given.groups.find((one) => one.name === name);
      Object.assign(group, { mine: false, owner: false, favorite: false, members: group.members - 1 });
      given.held = 1500;
      given.asked.length = 0;
      for (const ws of given.links) ws.send(JSON.stringify({ type: 'group', group: name, what: 'left', who: 'ann', by: 'leave', members: group.members }));
      await page.locator(`#home-groups-yours #home-group-row-${name}`).waitFor({ state: 'detached', timeout: 1000 });
      const early = await places(page);
      await wait(2500);
      expect(given.asked.includes('GET /api/explore'), 'no answer came after the leave');
      same(await places(page), early, `the cards after the answer for ${name}`);
      given.held = 0;
    };
    await leave(LONG);
    same([await yours(page), await discover(page)], [['night_radio', 'secret_garden'], ['tea', 'paper_boats', LONG, 'quiet_club', 'map_makers']], 'after leaving a public group');
    await leave('secret_garden');
    same([await yours(page), (await discover(page)).length], [['night_radio'], 5], 'after leaving a private group');
    await context.close();
  },
  'what was seen last is there at once, moves nothing, is asked for once and goes with a log out': async (browser) => {
    const { context, page, given } = await visit(browser);
    await ready(page);
    const was = await places(page);
    await wait(4500);
    given.held = 1500;
    given.asked.length = 0;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#home-group-row-secret_garden').waitFor({ timeout: 1200 });
    const early = (await places(page)).filter((_, i) => i < 6);
    same(early, was.slice(0, 6), 'the first cards');
    await wait(2600);
    same(await places(page), was, 'the cards after the answers');
    same(given.asked.filter((one) => one === 'GET /api/explore').length, 1, 'times asked');
    given.held = 0;
    given.me = null;
    await page.reload();
    await ready(page);
    await comes(() => yours(page), [], 'yours after a log out');
    expect(!(await page.evaluate(() => JSON.stringify({ ...localStorage }))).includes('secret_garden'), 'a private name is still kept');
    await context.close();
  },
  'a part that did not load says so, the other one stays, and a second try fills it': async (browser) => {
    const { context, page, given } = await visit(browser, world({ down: /explore/ }));
    await page.locator('#home-groups-yours-failed').waitFor();
    same(await discover(page), ['tea', 'paper_boats'], 'discover without yours');
    await shoot(page, `failed-${browser.engine}`);
    await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }));
    given.down = null;
    await page.locator('#home-groups-yours-failed button').tap();
    await page.locator('#home-group-row-night_radio').waitFor();
    await page.evaluate(() => delete document.visibilityState);
    await ready(page);
    same((await yours(page)).length, 3, 'yours after a second try');
    given.down = /trending/;
    await page.reload();
    await ready(page);
    await comes(async () => (await discover(page)).length, 4, 'discover without ranks');
    await context.close();
  },
  'yours starts at the top, with no search box in the tab and nothing left of words typed before': async (browser) => {
    const { context, page } = await visit(browser);
    await ready(page);
    await page.evaluate(() => sessionStorage.setItem('kept-words', JSON.stringify({ out: (localStorage.getItem('login-mark') ?? '').split(' ')[1] ?? '', list: [['home-groups', 'zebra']] })));
    await page.reload();
    await ready(page);
    same(await page.locator('#home-page-2 input').count(), 0, 'boxes to type in');
    same(await page.evaluate(() => Math.round(document.querySelector('#home-groups-yours-title').getBoundingClientRect().top - document.querySelector('#home-page-2').getBoundingClientRect().top)), 10, 'the space over yours');
    same([(await yours(page)).length, (await discover(page)).length], [3, 4], 'the cards');
    expect(!(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).includes('zebra'), 'the old words are still kept');
    await context.close();
  },
  'the loading blocks stand where the cards come, in the same size': async (browser) => {
    for (const [width, shape, size] of [[390, 'bubble', 100], [320, 'block', 125]]) {
      const { context, page } = await visit(browser, world({ held: 2500 }), { width, shape, size });
      await page.locator('#home-groups-loading').waitFor();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const boxes = (within) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((li) => [li.getBoundingClientRect()].map(({ x, y, width, height }) => [x, y, width, height].map(Math.round).join())[0]), within);
      const bones = [await boxes('#home-groups-yours > li'), await boxes('#home-groups-loading li')];
      await shoot(page, `loading-${width}-${shape}-${browser.engine}`);
      await ready(page);
      const cards = [await boxes('#home-groups-yours > li'), await boxes('#home-groups-list > li')];
      same(bones[0], cards[0].slice(0, 2), `yours at ${width}`);
      const sizes = (list) => list.map((one) => one.split(',').slice(2).join());
      same(sizes(bones[1]), sizes(cards[1]), `discover at ${width}`);
      await context.close();
    }
  },
  'the empty band is as wide as the cards, with nothing cut, in every width, shape and text size': async (browser) => {
    for (const [width, shape, scheme, size] of [[320, 'block', 'dark', 125], [320, 'bubble', 'light', 100], [390, 'bubble', 'dark', 100], [430, 'block', 'light', 125], [430, 'bubble', 'dark', 125]]) {
      const { context, page } = await visit(browser, world({ groups: world().groups.slice(0, 3), trending: ['night_radio'] }), { width, shape, scheme, size });
      await ready(page);
      const found = await page.evaluate(() => {
        const box = (el) => el.getBoundingClientRect();
        const band = document.querySelector('#home-groups-empty');
        const deck = box(document.querySelector('#home-groups-yours'));
        const own = box(band);
        const inner = [...band.querySelectorAll('canvas, p')].map(box);
        const words = inner.pop();
        const fan = { left: Math.min(...inner.map((one) => one.left)), right: Math.max(...inner.map((one) => one.right)), bottom: Math.max(...inner.map((one) => one.bottom)) };
        const off = (one) => Math.abs((one.left + one.right - own.left - own.right) / 2);
        const area = document.querySelector('#home-page-2');
        return {
          sides: [own.left - deck.left, own.right - deck.right].map(Math.round),
          cut: [...inner, words].filter((one) => one.left < own.left + 1 || one.right > own.right - 1 || one.top < own.top + 1 || one.bottom > own.bottom - 1).length,
          drawn: inner.length,
          over: fan.bottom > words.top,
          aside: off(fan) > 3 || off(words) > 1,
          wide: area.scrollWidth - area.clientWidth
        };
      });
      same(found, { sides: [0, 0], cut: 0, drawn: 3, over: false, aside: false, wide: 0 }, `${width} ${shape} ${size}`);
      await page.locator('#home-groups-empty').scrollIntoViewIfNeeded();
      await shoot(page, `empty-${width}-${shape}-${scheme}-${size}-${browser.engine}`);
      await context.close();
    }
  },
  'with 300 groups the home draws at most 60 cards while the tab is not touched': async (browser) => {
    const { context, page, given } = await visit(browser, crowd(), { path: '/' });
    await page.locator('#home-groups-yours #home-group-row-night_radio').waitFor({ state: 'attached' });
    await page.locator('#home-group-row-club_020').waitFor({ state: 'attached' });
    await wait(1500);
    expect(given.asked.includes('GET /api/explore'), 'the groups were not asked for');
    const drawn = await cards(page);
    expect(drawn <= 60, `${drawn} cards`);
    await context.close();
  },
  'scrolling brings all 300 in their order, without a stop at an end that is none': async (browser) => {
    const { context, page } = await visit(browser, crowd());
    await ready(page);
    let least = Infinity;
    for (let i = 0; i < 120 && (await discover(page)).length < MANY.length; i++) {
      await roll(page, 400);
      least = Math.min(least, await page.evaluate(() => ((el) => el.scrollHeight - el.scrollTop - el.clientHeight)(document.querySelector('#home-page-2'))));
      await wait(40);
    }
    same(await discover(page), MANY, 'discover');
    expect(least > 0, 'the list ended before its last group');
    await context.close();
  },
  'far down the list the place is kept: another tab, a group and back, and a reload': async (browser) => {
    const { context, page } = await visit(browser, crowd());
    await ready(page);
    await reach(page, 'club_230');
    const was = [await pane(page), await topOf(page, 'club_230')];
    expect(was[0] > 20_000, `only ${was[0]} down`);
    const now = async () => [await pane(page), await topOf(page, 'club_230')];
    await page.locator('#home-tab-0').tap();
    await wait(600);
    await page.locator('#home-tab-2').tap();
    await wait(600);
    same(await now(), was, 'after another tab');
    await page.evaluate(() => {
      window.__places = [];
      const look = () => {
        const el = document.querySelector('#home-page-2');
        if (el && location.pathname === '/') window.__places.push(Math.round(el.scrollTop));
        else window.__places.length = 0;
        requestAnimationFrame(look);
      };
      look();
    });
    await page.locator('#home-group-row-club_230').click();
    await page.waitForURL(/\/groups\/club_230/);
    await page.goBack();
    await page.locator('#home-group-row-club_230').waitFor();
    await wait(600);
    same(await now(), was, 'after a group and back');
    same([...new Set(await page.evaluate(() => window.__places))], [was[0]], 'the places on the way back');
    await page.reload();
    await page.locator('#home-group-row-club_230').waitFor();
    await comes(now, was, 'after a reload');
    await context.close();
  },
  'a public group you leave is in its place far down the list at once, an adult or private one never': async (browser) => {
    const given = crowd();
    given.groups.push(groupOf('far_away', 2201, 701, { mine: true }), groupOf('grown_up', 2202, 699, { mine: true, adult: true }), groupOf('own_room', 2203, 697, { mine: true, public: false }));
    const { context, page } = await visit(browser, given);
    await ready(page);
    given.held = 5000;
    for (const name of ['far_away', 'grown_up', 'own_room']) {
      const group = given.groups.find((one) => one.name === name);
      Object.assign(group, { mine: false, members: group.members - 1 });
      for (const ws of given.links) ws.send(JSON.stringify({ type: 'group', group: name, what: 'left', who: 'ann', by: 'leave', members: group.members }));
      await page.locator(`#home-groups-yours #home-group-row-${name}`).waitFor({ state: 'detached', timeout: 1000 });
    }
    given.groups = given.groups.filter((group) => group.name !== 'grown_up');
    const check = async (what) => {
      await reach(page, 'club_240');
      const list = await discover(page);
      const at = list.indexOf('far_away');
      expect(at > 195 && at < 205, `${what}: far_away is at ${at}`);
      expect(!list.includes('grown_up') && !list.includes('own_room'), `${what}: a hidden group is in discover`);
    };
    await check('at once');
    await wait(5000);
    await check('after the answer');
    await context.close();
  },
  'nothing to discover is one line, and at the limit the tile says so': async (browser) => {
    const { context, page } = await visit(browser, world({ groups: world().groups.slice(0, 1), trending: ['night_radio'], cap: 1 }));
    await ready(page);
    expect((await page.locator('#home-groups-empty').innerText()) === 'no more groups yet', 'no quiet line');
    expect((await page.locator('#home-groups-create').innerText()).includes('1 of 1 made') && (await page.locator('#home-groups-create').isDisabled()), 'the tile at the limit');
    await shoot(page, `limit-${browser.engine}`);
    await context.close();
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    browser.engine = engine;
    const waiting = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    const lane = async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const [name, run] = next;
        const problem = await run(browser).then(
          () => null,
          (err) => err.message.split('\n').slice(0, 3).join(' ')
        );
        if (problem) failed += 1;
        console.log(`${problem ? 'FAIL' : 'PASS'}  ${engine}: ${name}${problem ? `  ${problem}` : ''}`);
      }
    };
    await Promise.all([lane(), lane(), lane()]);
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})();
