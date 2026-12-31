const playwright = require('./browser');
const { mkdirSync } = require('node:fs');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const SHOTS = process.env.SHOTS;
const BOARD = { slug: 'tech', title: 'tech', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const LONG = 'https://www.example.com/r/words/comments/1yy1ibt/some_title_of_a_long_page_kept_in_here/';
const TYPED = `it is gone now. use this one please.\n\n[${LONG}]${LONG})`;
const PLAIN = `>see www.example.com/a.\n(https://example.com/wiki/Foo_(bar)) https://127.0.0.1/x https://example.com%2eevil.example/a`;
const WORD = `https://example.com/${'a'.repeat(700)}`;
const SIZES = [1440, 390];
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const same = (is, want, what) => expect(JSON.stringify(is) === JSON.stringify(want), `${what}: ${JSON.stringify(is)}, want ${JSON.stringify(want)}`);

async function open(browser, width) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'dark', hasTouch: width < 768, deviceScaleFactor: SHOTS ? 2 : 1 });
  const thread = { subject: '', archived: false, closed: false, replies: 0, views: 1, posts: [], hasMoreAfter: false };
  await context.addInitScript(() => delete window.SharedWorker);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host && url.protocol !== 'blob:', (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const asked = route.request();
    const p = new URL(asked.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    const keep = () => {
      const { text } = asked.postDataJSON();
      const post = { id: thread.posts.length + 1, text, at: Date.now(), op: thread.posts.length === 0, images: [], audio: null, file: null, reply: null };
      thread.posts.push(post);
      return post;
    };
    if (p === '/api/board-images') return json({ id: 'image-1' }, 201);
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p.endsWith('/mine')) return json({ postIds: [] });
    if (p.endsWith('/threads') && asked.method() === 'POST') {
      thread.subject = asked.postDataJSON().subject;
      return json({ thread: { slug: 'one', subject: thread.subject }, post: keep() }, 201);
    }
    if (p.endsWith('/posts') && asked.method() === 'POST') return json({ post: keep(), closed: false, sunk: false }, 201);
    if (/\/threads\/[^/]+$/.test(p)) return json({ board: BOARD, thread });
    if (p.endsWith('/threads')) return json({ board: BOARD, threads: [], next: null });
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return { context, page, thread };
}

const shot = async (page, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const start = async (page, text, named) => {
  await page.goto(`${BASE}/board/tech`, { waitUntil: 'domcontentloaded' });
  await page.click('#board-new-thread');
  await page.fill('#thread-subject', 'a page to keep');
  await page.fill('#thread-text', text);
  await page.setInputFiles('#thread-image-file', { name: 'a.png', mimeType: 'image/png', buffer: PICTURE });
  await page.locator('#thread-tray img').first().waitFor();
  const blue = await page.evaluate(() => [...document.querySelectorAll('#thread-preview .flow-root .text-primaryBlue')].map((one) => one.textContent));
  const shown = await page.locator('#thread-preview').isVisible();
  if (shown) {
    const over = await page.evaluate(() => {
      const box = document.querySelector('#thread-preview .overflow-y-auto');
      return box.scrollWidth - box.clientWidth;
    });
    expect(over <= 0, `the preview is ${over} px too wide`);
  }
  await shot(page, `${named}-box`);
  await page.click('#thread-send');
  await page.locator('#p1').waitFor();
  await shot(page, `${named}-post`);
  return shown ? blue : null;
};
const reply = async (page, text, id) => {
  await page.fill('#reply-text', text);
  await page.click('#reply-send');
  await page.locator(`#p${id}`).waitFor();
};
const linksOf = (page, id) => page.evaluate((id) => [...document.querySelectorAll(`#p${id} a[data-site]`)].map((one) => [one.textContent, one.getAttribute('href')]), id);
const inside = async (page, id) => {
  const over = await page.evaluate((id) => {
    const post = document.getElementById(`p${id}`);
    const edge = post.getBoundingClientRect();
    const walk = document.createTreeWalker(post, NodeFilter.SHOW_TEXT);
    let most = 0;
    while (walk.nextNode()) {
      if (walk.currentNode.parentElement.closest('[data-line-actions]')) continue;
      const range = document.createRange();
      range.selectNodeContents(walk.currentNode);
      for (const { left, right, width } of range.getClientRects()) if (width > 1) most = Math.max(most, right - edge.right, edge.left - left);
    }
    return Math.max(most, post.scrollWidth - post.clientWidth);
  }, id);
  expect(over < 1, `post ${id} is ${Math.round(over)} px too wide`);
};
const asksFirst = async (page, id, n, href) => {
  const link = page.locator(`#p${id} a[data-site]`).nth(n);
  await link.scrollIntoViewIfNeeded();
  const box = await link.evaluate((one) => {
    const { x, y, height } = one.getClientRects()[0];
    return { x: x + 12, y: y + height / 2 };
  });
  await page.mouse.click(box.x, box.y);
  await page.locator('#leave-site').waitFor();
  same(await page.locator('#leave-site-href').textContent(), href, 'the question');
  await page.keyboard.press('Escape');
  await page.locator('#leave-site').waitFor({ state: 'detached' });
};

const CASES = {
  'an address in square brackets and one behind it': async ({ page, thread }, width, named) => {
    const blue = await start(page, TYPED, named);
    if (blue) same(blue, [LONG, LONG], 'blue in the preview');
    same(thread.posts[0].text, TYPED, 'the words that were sent');
    same(await linksOf(page, 1), [[LONG, LONG], [LONG, LONG]], 'the links');
    await inside(page, 1);
    await asksFirst(page, 1, 0, LONG);
    await asksFirst(page, 1, 1, LONG);
  },
  'plain addresses in a thread and a comment': async ({ page }, width, named) => {
    const want = [
      ['www.example.com/a', 'https://www.example.com/a'],
      ['https://example.com/wiki/Foo_(bar)', 'https://example.com/wiki/Foo_(bar)'],
      ['https://example.com%2eevil.example/a (example.com.evil.example)', 'https://example.com.evil.example/a']
    ];
    const blue = await start(page, PLAIN, `${named}-plain`);
    if (blue) same(blue, want.map(([words]) => words), 'blue in the preview');
    same(await linksOf(page, 1), want, 'the links of the thread');
    await asksFirst(page, 1, 0, want[0][1]);
    await reply(page, PLAIN, 2);
    same(await linksOf(page, 2), want, 'the links of the comment');
    await asksFirst(page, 2, 1, want[1][1]);
    await reply(page, WORD, 3);
    same(await linksOf(page, 3), [], 'a refused address');
    for (const id of [1, 2, 3]) await inside(page, id);
  }
};

(async () => {
  let failed = 0;
  let passed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    for (const width of SIZES) {
      for (const [name, run] of Object.entries(CASES)) {
        const title = `${engine}, ${width} wide: ${name}`;
        if (!ONLY.test(title)) continue;
        const on = await open(browser, width);
        try {
          await run(on, width, `${engine}-${width}`);
          passed += 1;
          console.log(`PASS  ${title}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${title}\n      ${e.message.split('\n')[0]}`);
        }
        await on.context.close();
      }
    }
    await browser.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
