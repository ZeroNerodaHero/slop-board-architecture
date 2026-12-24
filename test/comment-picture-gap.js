const { chromium, webkit } = require('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const GAP = 12;
const UID = '00000000-0000-0000-0000-000000000001';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const postsOf = (count) => Array.from({ length: count }, (_, i) => ({ id: i + 1, text: `line ${i + 1}`, at: 1765000000000 + i * 60000, op: i === 0, images: [], audio: null, file: null, reply: null }));
const VIEWS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  'short window': { viewport: { width: 1280, height: 420 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  'short phone': { viewport: { width: 390, height: 480 }, isMobile: true, hasTouch: true }
};
const LONG = Array.from({ length: 6 }, (_, i) => `row ${i + 1}`).join('\n');
const pictures = (count) => Array.from({ length: count }, (_, i) => ({ name: `p${i}.png`, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from([i])]) }));
const TEXT = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('some words') };
const results = [];
async function step(name, fn) {
  try {
    const info = await fn();
    results.push(true);
    console.log(`PASS  ${name.padEnd(66)} ${info || ''}`);
  } catch (e) {
    results.push(false);
    console.log(`FAIL  ${name.padEnd(66)} ${e.message}`);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
async function open(browser, view, shape, count = 40) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ ...VIEWS[view], serviceWorkers: 'block' });
  await context.addInitScript((shape) => {
    delete window.SharedWorker;
    localStorage.setItem('nick', JSON.stringify('billy'));
    localStorage.setItem('settings.shape', JSON.stringify(shape));
  }, shape);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/api/me') return json({ id: UID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/explore') return json({ yours: [], discover: [], groups_per_owner: 3 });
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p === '/api/board-threads') return json({ boards: [{ slug: 'random', threads: [], next: null }] });
    if (p === '/api/me/board-filters') return json({ words: [] });
    if (p === '/api/feed') return json({ posts: [] });
    if (p.endsWith('/mine')) return json({ postIds: [] });
    if (/\/threads\/[^/]+$/.test(p)) return json({ board: BOARD, thread: { subject: 'hello', archived: false, closed: false, posts: postsOf(count), hasMoreAfter: false } });
    if (p.endsWith('/threads')) return json({ board: BOARD, threads: [], next: null });
    if (['/api/following', '/api/groups', '/api/search', '/api/dms'].includes(p)) return json([]);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(`${BASE}/board/random/hello`, { waitUntil: 'domcontentloaded' });
  await page.locator('#reply-text').waitFor();
  await page.waitForTimeout(400);
  return { context, page };
}
const attach = async (page, files) => {
  await page.setInputFiles('#reply-image-file', files);
  await page.waitForFunction((n) => document.querySelectorAll('#reply-tray [data-attach-tile]').length === n, files.length);
};
const replyTo = async (page, id) => {
  await page.evaluate((id) => document.querySelector(`#p${id} [data-line-actions] button[aria-label="reply"]`).click(), id);
  await page.locator('#chat-replying').waitFor();
};
const places = (page) =>
  page.evaluate(() => {
    const boxOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const text = document.querySelector('#reply-text');
    const plus = document.querySelector('#reply-attach');
    const badge = [...(plus?.parentElement?.querySelectorAll('span') ?? [])].find((el) => /^\d+$/.test(el.textContent.trim()));
    return {
      tray: boxOf(document.querySelector('#reply-tray')),
      strip: boxOf(document.querySelector('#chat-replying')),
      bar: boxOf(text.closest('[data-state]')),
      dock: boxOf(document.querySelector('[data-dock]')),
      text: boxOf(text),
      plus: boxOf(plus),
      badge: boxOf(badge),
      first: boxOf(document.querySelector('#p1')),
      scroll: document.querySelector('#thread').scrollTop
    };
  });
const near = (a, b) => Math.abs(a - b) < 0.6;
const same = (a, b) => !!a && !!b && ['left', 'top', 'right', 'bottom'].every((side) => near(a[side], b[side]));
const apart = (a, b) => a.bottom <= b.top + 0.6 || b.bottom <= a.top + 0.6;
const held = (was, now) => {
  for (const key of ['bar', 'dock', 'text', 'plus', 'first']) expect(same(was[key], now[key]), `${key} moved from ${was[key].top} to ${now[key].top}`);
  expect(near(was.scroll, now.scroll), `the thread scrolled from ${was.scroll} to ${now.scroll}`);
};
const sits = (now) => {
  const gap = now.bar.top - now.tray.bottom;
  expect(near(gap, GAP), `the pictures sit ${gap}px above the comment bar, not ${GAP}px`);
  expect(now.badge, 'no count on the plus');
  for (const key of ['plus', 'badge', 'text']) expect(now.tray.bottom <= now[key].top, `the pictures cover the ${key}`);
  expect(now.tray.bottom <= now.dock.top, 'the pictures cross the top line of the bar');
  return `${gap}px`;
};
(async () => {
  const browser = await { chromium, webkit }[process.env.ENGINE || 'chromium'].launch();
  const run = (name, view, shape, fn, count) =>
    step(`${view}, ${shape}: ${name}`, async () => {
      const { context, page } = await open(browser, view, shape, count);
      try {
        return await fn(page);
      } finally {
        await context.close();
      }
    });
  for (const view of Object.keys(VIEWS)) {
    for (const shape of ['block', 'bubble']) {
      await Promise.all([
        ...[
          ['one picture', pictures(1)],
          ['ten pictures', pictures(10)],
          ['a text file', [TEXT]]
        ].map(([name, files]) =>
          run(name, view, shape, async (page) => {
            const empty = await places(page);
            await attach(page, files);
            const full = await places(page);
            const gap = sits(full);
            held(empty, full);
            for (let left = files.length; left > 0; left -= 1) await page.locator('#reply-tray button[aria-label="remove"]').first().evaluate((el) => el.click());
            await page.locator('#reply-tray').waitFor({ state: 'detached' });
            held(empty, await places(page));
            return gap;
          })
        ),
        run('a tall comment', view, shape, async (page) => {
          await page.click('#reply-text');
          await page.evaluate((words) => document.execCommand('insertText', false, words), LONG);
          await page.waitForTimeout(200);
          const empty = await places(page);
          expect(empty.text.bottom - empty.text.top > 60, `the comment is only ${empty.text.bottom - empty.text.top}px tall`);
          await attach(page, pictures(1));
          const full = await places(page);
          held(empty, full);
          return sits(full);
        }),
        run('pictures hold still when a reply starts', view, shape, async (page) => {
          await attach(page, pictures(2));
          const before = await places(page);
          sits(before);
          await replyTo(page, 38);
          const after = await places(page);
          expect(same(before.tray, after.tray), `the pictures moved from ${before.tray.bottom} to ${after.tray.bottom}`);
          expect(apart(after.tray, after.strip), 'the pictures and the reply strip overlap');
          return sits(after);
        }),
        run('a reply strip holds still when pictures come and go', view, shape, async (page) => {
          await replyTo(page, 38);
          const before = await places(page);
          await attach(page, pictures(1));
          const full = await places(page);
          expect(same(before.strip, full.strip), `the strip moved from ${before.strip.bottom} to ${full.strip.bottom}`);
          expect(apart(full.tray, full.strip), 'the pictures and the reply strip overlap');
          held(before, full);
          await page.locator('#reply-tray button[aria-label="remove"]').evaluate((el) => el.click());
          await page.locator('#reply-tray').waitFor({ state: 'detached' });
          const after = await places(page);
          expect(same(before.strip, after.strip), `the strip moved from ${before.strip.bottom} to ${after.strip.bottom}`);
          held(before, after);
          await attach(page, pictures(1));
          await page.locator('#chat-reply-cancel').evaluate((el) => el.click());
          await page.locator('#chat-replying').waitFor({ state: 'detached' });
          return sits(await places(page));
        })
      ]);
    }
  }
  await run('a short thread keeps the pictures under the bar', 'desktop', 'block', async (page) => {
    const empty = await places(page);
    await attach(page, pictures(1));
    const full = await places(page);
    held(empty, full);
    const gap = full.tray.top - full.bar.bottom;
    expect(near(gap, GAP), `the pictures sit ${gap}px under the comment bar, not ${GAP}px`);
    return `${gap}px`;
  }, 2);
  await browser.close();
  const failed = results.filter((ok) => !ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
