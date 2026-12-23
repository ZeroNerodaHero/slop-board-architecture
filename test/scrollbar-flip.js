const { chromium, webkit } = require('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const UID = '00000000-0000-0000-0000-000000000001';
const BLOCK = { id: 'tttttttttt1', kind: 'text', col: 1, row: 1, w: 8, h: 3, md: 'hi', html: '<p>hi</p>', phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', file: 0, bg: 0 };
const at = (id, row, h, col = 1, w = 16) => ({ ...BLOCK, id: 'ttttttttt' + id, col, row, w, h });
const TALL = [at('01', 1, 4), at('02', 5, 4), at('03', 40, 4)];
const LOW = [at('01', 1, 4, 1, 8), at('02', 1, 4, 9, 8)];
const SOCIALS = { layout: 'row', size: 'medium', links: [] };
const PAGE = { cols: 16, blocks: [BLOCK], avatar: null, socials: SOCIALS, followers: 3, joined: '2026-10-01T00:00:00Z' };
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    results.push(true);
    console.log('PASS  ' + name.padEnd(62) + ' ' + String(Date.now() - t0).padStart(6) + ' ms  ' + (info || ''));
  } catch (e) {
    results.push(false);
    console.log('FAIL  ' + name.padEnd(62) + ' ' + String(Date.now() - t0).padStart(6) + ' ms\n      ' + e.message.split('\n')[0]);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
async function open(browser, width, blocks = PAGE.blocks) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/api/me') return json({ id: UID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/shield/config') return json({ enabled: { dms: false, groups: false }, allowed: false });
    if (p.endsWith('/presets')) return json([null, null, null]);
    if (p.endsWith('/draft')) return json({ ...PAGE, blocks, changed: false });
    if (p.endsWith('/about-blocks')) return json({ ...PAGE, blocks });
    if (p === '/api/users/billy') return json({ name: 'billy', bio: 'hello', verified: false, avatar: null, socials: SOCIALS, presence: 'online', followers: 3, joined_at: PAGE.joined });
    return json([]);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(BASE + '/profile/billy', { waitUntil: 'domcontentloaded' });
  await page.locator('#about-edit').waitFor();
  await page.waitForTimeout(800);
  return { context, page };
}
const flips = (page, ms = 2000) =>
  page.evaluate(async (ms) => {
    let count = 0;
    let last = document.documentElement.clientWidth;
    const end = performance.now() + ms;
    while (performance.now() < end) {
      await new Promise(requestAnimationFrame);
      const width = document.documentElement.clientWidth;
      if (width !== last) count++;
      last = width;
    }
    return { count, width: last };
  }, ms);
(async () => {
  const browser = await webkit.launch({ headless: !process.env.HEADED });
  await Promise.all(
    [767, 768, 770, 773, 774].map((width) =>
      step('edit about holds still in webkit, ' + width + 'px', async () => {
        const { context, page } = await open(browser, width);
        try {
          await page.locator('#about-edit').click();
          await page.waitForTimeout(1000);
          const seen = await flips(page);
          expect(!seen.count, seen.count + ' layout flips in 2 s');
          if (width >= 768) {
            await page.locator('#about-preview').click();
            await page.locator('#about-preview-modal').waitFor();
          }
          return 'page ' + seen.width + 'px';
        } finally {
          await context.close();
        }
      })
    )
  );
  await browser.close();
  for (const [engine, name, options] of [
    [chromium, 'chromium', { ignoreDefaultArgs: ['--hide-scrollbars'] }],
    [webkit, 'webkit', {}]
  ]) {
    const other = await engine.launch({ headless: !process.env.HEADED, ...options });
    await Promise.all([
      step('two layouts of unlike height hold still in ' + name, async () => {
        const { context, page } = await open(other, 640, TALL);
        try {
          for (let width = 594; width >= 580; width--) {
            await page.setViewportSize({ width, height: 700 });
            await page.waitForTimeout(700);
            const seen = await flips(page, 700);
            expect(!seen.count, seen.count + ' layout flips at ' + width + 'px');
          }
          return '594 to 580px';
        } finally {
          await context.close();
        }
      }),
      step('a narrow editor holds still in ' + name, async () => {
        const { context, page } = await open(other, 390, LOW);
        try {
          await page.locator('#about-edit').click();
          await page.setViewportSize({ width: 390, height: 300 });
          await page.waitForTimeout(1000);
          const tall = await page.evaluate(() => document.documentElement.scrollHeight);
          for (let height = tall - 2; height <= tall + 6; height++) {
            await page.setViewportSize({ width: 390, height });
            await page.waitForTimeout(700);
            const seen = await flips(page, 700);
            expect(!seen.count, seen.count + ' layout flips at ' + height + 'px high');
          }
          return tall - 2 + ' to ' + (tall + 6) + 'px high';
        } finally {
          await context.close();
        }
      })
    ]);
    await other.close();
  }
  const failed = results.filter((r) => !r).length;
  console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
