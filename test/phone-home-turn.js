const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const TURNS = Number(process.env.TURNS || 6);
const VIEWS = ['bulletin', 'boards', 'groups', 'profile'];
const PHONES = [[375, 667], [360, 740], [320, 693], [390, 844]];
const NOW = Date.now();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const tech = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 0, posts: 0, images: 0, archived: 0, category: 'main' };

function answer(p) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/boards') return { boards: [tech], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  if (p === '/api/board-threads') return { boards: [{ slug: 'tech', threads: [], next: null }] };
  if (p === '/api/boards/tech/threads') return { board: tech, threads: [], next: null };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/trending') return { updated_at: NOW / 1000, groups: [] };
  if (p === '/api/explore') return { yours: [], discover: [], groups_per_owner: 2 };
  if (p === '/api/me/board-filters') return { words: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (/^\/api\/users\/\w+$/.test(p)) return { name: 'ann', bio: '', verified: true, avatar: null, presence: 'online', followers: 0, joined_at: '2026-01-01T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, [width, height], path, framed = false) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...phone, viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  let site = page;
  if (framed) {
    const body = `<meta name="viewport" content="width=device-width"><body style="margin:0"><iframe name="site" src="${path}" style="border:0;width:${width}px;height:${height}px"></iframe>`;
    await page.route(`${BASE}/framed`, (route) => route.fulfill({ contentType: 'text/html', body }));
    await page.goto(`${BASE}/framed`);
    site = page.frame('site');
  } else await page.goto(BASE + path);
  await site.locator('#home-tab-1').waitFor();
  await site.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(300);
  return site;
}

const seen = (page) =>
  page.evaluate(() => {
    const pages = document.querySelector('#home-pages');
    const selected = [...document.querySelectorAll('[role=tab]')].find((tab) => tab.getAttribute('aria-selected') === 'true');
    return pages && `${new URLSearchParams(location.search).get('view') ?? 'bulletin'}, page ${pages.scrollLeft / pages.clientWidth}, ${selected?.textContent} lit`;
  });
const holds = async (page, at, what) => {
  const want = `${VIEWS[at]}, page ${at}, ${VIEWS[at]} lit`;
  let now;
  for (const end = Date.now() + 5000; Date.now() < end; await wait(40)) if ((now = await seen(page)) === want) break;
  if (now === want) {
    await wait(250);
    now = await seen(page);
  }
  if (now !== want) throw new Error(`${what}: "${now}" instead of "${want}"`);
};
const size = async (page, [width, height]) => {
  await page.setViewportSize({ width, height });
  await page.waitForFunction((want) => innerWidth === want, width);
};
const turn = async (page, phone, at, what) => {
  const wide = [phone[1], phone[0]];
  await size(page, wide);
  if (wide[0] < 768) await holds(page, at, `${what}, on its side`);
  else await wait(250);
  await size(page, phone);
  await page.locator('#home-tab-1').waitFor();
  await holds(page, at, `${what}, upright again`);
};

const swipeTo = (site, part) =>
  site.evaluate(async (to) => {
    const pages = document.querySelector('#home-pages');
    pages.style.scrollSnapType = 'none';
    pages.scrollLeft = to * pages.clientWidth;
    for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);
  }, part);
const inOneFrame = (site, sizes, press) =>
  site.evaluate(
    ([all, word]) => {
      const pages = document.querySelector('#home-pages');
      const places = [];
      pages.style.scrollSnapType = '';
      if (word !== undefined) document.querySelector(`#home-tab-${word}`).click();
      for (const [width, height] of all) {
        Object.assign(frameElement.style, { width: `${width}px`, height: `${height}px` });
        places.push(`${pages.scrollLeft / pages.clientWidth} at ${innerWidth}`);
      }
      return places.join(', ');
    },
    [sizes, press]
  );

const AT_ONCE = PHONES.flatMap((phone) => {
  const [width, height] = phone;
  const wide = [height, width];
  return [
    ...VIEWS.map((view, at) => [
      `${phone.join('x')}: ${view} stays, turned there and back within one frame`,
      async (browser) => {
        const site = await open(browser, phone, at ? `/?view=${view}` : '/', true);
        await holds(site, at, 'at the start');
        for (const [what, sizes] of Object.entries({ 'one turn': [wide, phone], 'two turns': [wide, phone, wide, phone] })) {
          const places = await inOneFrame(site, sizes);
          await holds(site, at, `${what} (page ${places})`);
        }
        await site.page().context().close();
      }
    ]),
    [
      `${phone.join('x')}: a swipe or a press goes on through a new size within one frame`,
      async (browser) => {
        const site = await open(browser, phone, '/?view=groups', true);
        for (const [part, at] of [[1.7, 2], [2.3, 2], [2.7, 3], [1.3, 1]]) {
          await swipeTo(site, part);
          const places = await inOneFrame(site, [wide, phone]);
          await holds(site, at, `a turn at ${part} (page ${places})`);
        }
        for (const [press, at] of [[3, 3], [0, 0], [2, 2]]) {
          await inOneFrame(site, [[width, height - 60], phone], press);
          await holds(site, at, `${VIEWS[at]} pressed as the height changes`);
        }
        await site.page().context().close();
      }
    ]
  ];
});

const CASES = Object.fromEntries(
  PHONES.flatMap((phone) =>
    VIEWS.map((view, at) => [
      `${phone.join('x')}: ${view} stays`,
      async (browser) => {
        const page = await open(browser, phone, at ? `/?view=${view}` : '/');
        await holds(page, at, 'at the start');
        for (let i = 1; i <= TURNS; i += 1) await turn(page, phone, at, `turn ${i}`);
        const next = (at + 1) % VIEWS.length;
        await page.locator(`#home-tab-${next}`).tap();
        await holds(page, next, 'a pressed word');
        await turn(page, phone, next, 'a turn after that');
        await page.context().close();
      }
    ])
  ).concat(AT_ONCE)
);

(async () => {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          ran += 1;
          try {
            await job[1](browser);
            console.log(`ok   ${engine} ${job[0]}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL ${engine} ${job[0]}: ${String(e.message).split('\n')[0]}`);
          }
        }
      })
    );
    await browser.close();
  }
  console.log(`${ran - failed} of ${ran} passed`);
  process.exit(failed || !ran ? 1 : 0);
})();
