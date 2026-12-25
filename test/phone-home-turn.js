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

async function open(browser, [width, height], path) {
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
  await page.goto(BASE + path);
  await page.locator('#home-tab-1').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(300);
  return page;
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
  )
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
