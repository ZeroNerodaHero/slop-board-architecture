const { chromium, webkit } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const BODY = [
  '## what changed',
  'news can be **bold**, *italic* and `code`',
  'on two lines',
  '',
  '- read the [boards](/board/tech)',
  '- or [the docs](https://docs.example/start)',
  '',
  '1. first',
  '2. second',
  '',
  '3. third',
  '',
  '99. almost',
  '100. there',
  '',
  '> said on the site',
  '',
  '[trap](javascript:document.title=1) <img src=x onerror=alert(1)>'
].join('\n');
const POSTS = [
  { id: 'a1', slug: 'new-look', title: 'news has a new look', body: BODY, href: 'https://nodentity.xyz/', publishedAt: NOW - 60_000 },
  { id: 'a2', slug: 'moar-news', title: 'moar news', body: 'i am updating this page a lot. no one is here but me.', href: 'https://nodentity.xyz/', publishedAt: NOW - 3_600_000 },
  { id: 'a3', slug: 'hello-ppl', title: 'hello ppl', body: 'hi this is test', href: null, publishedAt: NOW - 6 * 86_400_000 }
];
const BOARD = { slug: 'tech', title: 'tech', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`);
};
async function open(browser, width, path) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => delete window.SharedWorker);
  await context.routeWebSocket(/.*/, (ws) => ws.send(JSON.stringify({ type: 'ready' })));
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/api/news') return json({ posts: POSTS });
    if (p.startsWith('/api/news/')) return json({ post: POSTS.find((post) => p.endsWith(post.slug)) });
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p === '/api/feed') return json({ posts: [] });
    if (p === '/api/board-threads') return json({ boards: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/me') return json({ error: 'not logged in' }, 401);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  return page;
}
const drawn = (root) => ({
  tags: ['h3', 'strong', 'em', 'code', 'br', 'ul li', 'ol li', 'blockquote'].filter((tag) => !root.querySelector(`.about-md ${tag}`)),
  links: [...root.querySelectorAll('.about-md a')].map((a) => a.getAttribute('href')),
  numbers: [...root.querySelectorAll('.about-md ol')].flatMap((ol) => [...ol.children].map((_, i) => Number(getComputedStyle(ol).counterReset.split(' ')[1]) + i + 1)),
  tight: [...root.querySelectorAll('.about-md ol li')].filter((li) => parseFloat(getComputedStyle(li, '::before').width) > parseFloat(getComputedStyle(li).paddingLeft)).length,
  images: root.querySelectorAll('img').length,
  text: root.innerText
});
async function run(engine, type) {
  const browser = await type.launch();
  for (const width of [1280, 390]) {
    const at = `${engine} ${width}`;
    let page = await open(browser, width, '/news');
    await page.waitForSelector('#news-list li');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/news-${engine}-${width}.png` });
    const list = await page.$eval('#news-list', drawn);
    check(`${at}: the list draws every mark`, list.tags.length === 0, list.tags.join());
    check(`${at}: only the safe links are links`, list.links.join() === '/board/tech,https://docs.example/start', list.links.join());
    check(`${at}: numbered lists count on over an empty line`, list.numbers.join() === '1,2,3,99,100' && list.tight === 0, `${list.numbers.join()}, ${list.tight} over their words`);
    check(`${at}: html stays text and the link chip is gone`, list.images === 0 && list.text.includes('<img src=x') && !list.text.includes('nodentity.xyz'));
    check(`${at}: nothing is wider than the page`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click('#news-list a[href="https://docs.example/start"]');
    check(`${at}: a link out asks first`, (await page.locator('#leave-site').count()) === 1);
    await page.keyboard.press('Escape');
    await page.click('#news-list > li:nth-child(2) h2 a');
    await page.waitForSelector('#news-post');
    check(`${at}: a press on a title opens its post`, page.url().endsWith('/news/moar-news'), page.url());
    await page.context().close();
    page = await open(browser, width, '/news/new-look');
    await page.waitForSelector('#news-post-body a');
    const post = await page.$eval('#news-post', drawn);
    check(`${at}: the post draws every mark, no chip`, post.tags.length === 0 && !post.text.includes('nodentity.xyz'), post.tags.join());
    await page.click('#news-post-body a[href="/board/tech"]');
    check(`${at}: a site link stays in the tab`, new URL(page.url()).pathname === '/board/tech', page.url());
    await page.context().close();
    if (width < 768) continue;
    page = await open(browser, width, '/');
    await page.waitForSelector('#home-news a');
    const row = await page.$eval('#home-news li', (li) => ({ text: li.innerText, high: li.offsetHeight, links: li.querySelectorAll('a').length }));
    check(`${at}: home shows one plain row`, row.text.includes('what changed news can be bold, italic and code on two lines') && !/[*`#]/.test(row.text) && row.high <= 32 && row.links === 1, JSON.stringify(row));
    await page.context().close();
  }
  await browser.close();
}
(async () => {
  for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) if (!process.env.ENGINE || process.env.ENGINE === engine) await run(engine, type);
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
