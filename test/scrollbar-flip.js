const { webkit } = require('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const UID = '00000000-0000-0000-0000-000000000001';
const BLOCK = { id: 'tttttttttt1', kind: 'text', col: 1, row: 1, w: 8, h: 3, md: 'hi', html: '<p>hi</p>', phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', file: 0, bg: 0 };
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
async function open(browser, width) {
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
    if (p.endsWith('/draft')) return json({ ...PAGE, changed: false });
    if (p.endsWith('/about-blocks')) return json(PAGE);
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
const flips = (page) =>
  page.evaluate(async () => {
    let count = 0;
    let last = document.documentElement.clientWidth;
    const end = performance.now() + 2000;
    while (performance.now() < end) {
      await new Promise(requestAnimationFrame);
      const width = document.documentElement.clientWidth;
      if (width !== last) count++;
      last = width;
    }
    return { count, width: last };
  });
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
  const failed = results.filter((r) => !r).length;
  console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
