const { chromium } = require('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const UID = '00000000-0000-0000-0000-000000000001';
const UPLOAD_MS = 1500;
const LIMIT = 10;
const IN_THREAD = 4;
const IN_REPLY = 6;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const POST = { id: 1, text: 'first', at: 1765000000000, op: true, images: [], audio: null, file: null, reply: null };
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    results.push(true);
    console.log('PASS  ' + name.padEnd(62) + ' ' + String(Date.now() - t0).padStart(6) + ' ms  ' + (info || ''));
  } catch (e) {
    results.push(false);
    console.log('FAIL  ' + name.padEnd(62) + ' ' + String(Date.now() - t0).padStart(6) + ' ms\n      ' + e.message);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const pictures = (count) => Array.from({ length: count }, (_, i) => ({ name: `p${i}.png`, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from([i])]) }));
async function open(browser, path, breaks = () => null) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const seen = { uploads: [], refused: 0, posts: [] };
  let tries = 0;
  await context.addInitScript(() => {
    delete window.SharedWorker;
    localStorage.setItem('nick', JSON.stringify('billy'));
  });
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (p === '/api/board-images') {
      const which = req.postDataBuffer().at(-1);
      const n = ++tries;
      await new Promise((r) => setTimeout(r, UPLOAD_MS));
      const broken = breaks(n);
      if (broken) return json({ error: 'could not save the picture' }, broken);
      if (seen.uploads.length >= LIMIT) {
        seen.refused += 1;
        return json({ error: 'slow down' }, 429);
      }
      seen.uploads.push(which);
      return json({ id: `image-${which}-${n}` }, 201);
    }
    if (req.method() === 'POST' && /\/(threads|posts)$/.test(p)) {
      seen.posts.push(req.postDataJSON());
      return json(p.endsWith('/threads') ? { thread: { slug: 'made' } } : { post: { ...POST, id: 2, op: false, text: 'sent' } }, 201);
    }
    if (p === '/api/me') return json({ id: UID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/explore') return json({ yours: [], discover: [], groups_per_owner: 3 });
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p === '/api/board-threads') return json({ boards: [{ slug: 'random', threads: [], next: null }] });
    if (p === '/api/me/board-filters') return json({ words: [] });
    if (p === '/api/feed') return json({ posts: [] });
    if (p.endsWith('/mine')) return json({ postIds: [] });
    if (/\/threads\/[^/]+$/.test(p)) return json({ board: BOARD, thread: { subject: 'hello', archived: false, closed: false, posts: [POST], hasMoreAfter: false } });
    if (p.endsWith('/threads')) return json({ board: BOARD, threads: [], next: null });
    if (['/api/following', '/api/groups', '/api/search', '/api/dms'].includes(p)) return json([]);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  return { context, page, seen };
}
const sent = async (page, seen) => {
  const until = Date.now() + 20000;
  while (!seen.posts.length && !seen.refused && Date.now() < until) await page.waitForTimeout(50);
};
const once = (seen, count) => {
  const counts = pictures(count).map((_, i) => seen.uploads.filter((which) => which === i).length);
  expect(!seen.refused && counts.every((n) => n === 1), `uploads per picture ${counts.join(' ')}, refused ${seen.refused}, posts ${seen.posts.length}`);
  expect(seen.posts.length === 1, `posts ${seen.posts.length}`);
  const ids = seen.posts[0].imageIds.map((id) => Number(id.split('-')[1])).join(' ');
  expect(ids === counts.map((_, i) => i).join(' '), `pictures in the post ${ids}`);
  return `uploads per picture ${counts.join(' ')}, 1 post`;
};
const fillThread = async (page) => {
  await page.click('#board-new-thread');
  await page.fill('#thread-subject', 'four pictures');
  await page.setInputFiles('#thread-image-file', pictures(IN_THREAD));
};
(async () => {
  const browser = await chromium.launch();
  await Promise.all([
    step('a thread sent while its draft uploads', async () => {
      const { context, page, seen } = await open(browser, '/board/random');
      try {
        await fillThread(page);
        await page.waitForTimeout(1000);
        await page.click('#thread-send');
        await sent(page, seen);
        return once(seen, IN_THREAD);
      } finally {
        await context.close();
      }
    }),
    step('a reply sent while its draft uploads', async () => {
      const { context, page, seen } = await open(browser, '/board/random/hello');
      try {
        await page.setInputFiles('#reply-image-file', pictures(IN_REPLY));
        await page.waitForTimeout(1000);
        await page.click('#reply-send');
        await sent(page, seen);
        return once(seen, IN_REPLY);
      } finally {
        await context.close();
      }
    }),
    step('a draft closed and opened again while it uploads', async () => {
      const { context, page, seen } = await open(browser, '/board/random');
      try {
        await fillThread(page);
        await page.waitForTimeout(1000);
        await page.click('#thread-tab-drafts');
        await page.click('#thread-resume');
        await page.click('#thread-send');
        await sent(page, seen);
        return once(seen, IN_THREAD);
      } finally {
        await context.close();
      }
    }),
    step('a failed upload is tried again by send', async () => {
      const { context, page, seen } = await open(browser, '/board/random', (n) => (n <= 2 ? 502 : null));
      try {
        await fillThread(page);
        await page.waitForTimeout(1000);
        await page.click('#thread-send');
        await sent(page, seen);
        return once(seen, IN_THREAD);
      } finally {
        await context.close();
      }
    }),
    step('a failed send uploads only what is missing', async () => {
      const { context, page, seen } = await open(browser, '/board/random', (n) => (n === 1 || n === IN_THREAD + 1 ? 502 : null));
      try {
        await fillThread(page);
        await page.waitForTimeout(1000);
        await page.click('#thread-send');
        await page.waitForTimeout(UPLOAD_MS * 3);
        expect(!seen.posts.length, 'posted without every picture');
        await page.click('#thread-send');
        await sent(page, seen);
        return once(seen, IN_THREAD);
      } finally {
        await context.close();
      }
    })
  ]);
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
