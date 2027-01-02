const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const NOW = Date.now();
const QUIET_MS = 700;
const SHAPES = { wide: [3000, 1500], photo: [1600, 1200], small: [640, 480], upright: [360, 640], tall: [1000, 1600] };
const SCREENS = { 'phone, 3 dots': [390, 844, 3], 'computer, 1 dot': [1440, 900, 1], 'computer, 2 dots': [1440, 900, 2] };
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const sizeOf = (name, side) => {
  const [w, h] = SHAPES[name];
  const scale = side && side < Math.min(w, h) ? side / Math.min(w, h) : 1;
  return [Math.round(w * scale), Math.round(h * scale)];
};
const drawing = ([w, h]) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#2c6e49"/><circle cx="40%" cy="40%" r="20%" fill="#d68c45"/></svg>`;
const boards = [{ slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 30, posts: 50, images: 9, archived: 0, category: 'main' }];
const cardOf = (name, i, told) => ({
  slug: `t${i}`, board: 'tech', subject: `story ${i}`, opNum: 10 + i, opName: null, createdAt: NOW, bumpedAt: NOW, lastPostAt: NOW, replies: 90 - i, images: name ? 1 : 0, views: 9, sticky: false, sunk: false,
  excerpt: 'a few words', opText: 'a few words', thumb: name ? `/api/chat-images/${name}-${i}` : null, last: [], ...(told && name && { thumbAspect: Math.round((SHAPES[name][0] / SHAPES[name][1]) * 1000) / 1000 })
});
const block = (kind, row, more) => ({
  id: `block${row}`, kind, col: 1, row, w: 16, h: 6, phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: '', html: '', file: 0, bg: 0, ...more
});
const aboutOf = (name, told) => ({
  cols: 16, pcols: 3, followers: 3, joined: '2026-10-01T00:00:00Z', avatar: null, rev: 1, socials: { layout: 'row', size: 'medium', links: [] },
  blocks: [block('image', 1, { file: 1 }), block('panel', 7, { file: 2, title: 'hill', md: 'words', html: '<p>words</p>' }), block('gallery', 13, { items: [{ file: 3, label: 'hill', href: '' }] }), block('text', 19, { fill: 'image', bg: 4, md: 'words', html: '<p>words</p>' }), block('image', 25, { file: 5, w: 6, phone: 'half' })],
  ...(told && { sizes: Object.fromEntries([1, 2, 3, 4, 5].map((id) => [id, SHAPES[name]])) })
});

const CASES = {
  'the front page': { path: '/', told: true, first: '#front-page img, [data-title="bulletin"] img', pictures: 1 },
  'the front page of an older api': { path: '/', told: false, first: '#front-page img, [data-title="bulletin"] img', pictures: 1, only: ['small', 'upright', 'wide'] },
  'an about page': { path: '/profile/ann', told: true, first: 'main img[src*="about-file"]', pictures: 5 },
  'an about page of an older api': { path: '/profile/ann', told: false, first: 'main img[src*="about-file"]', pictures: 5 }
};

async function asked(browser, { path, told, first }, name, [width, height, dots]) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dots, ...(width < 768 && { hasTouch: true }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  const seen = [];
  let last = Date.now();
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (/\/(chat-images|about-file)\//.test(p)) {
      const side = Number(search.split('thumb=')[1] || 0);
      if (side !== 160) seen.push({ p, side, src: p + search });
      last = Date.now();
      return route.fulfill({ contentType: 'image/svg+xml', body: drawing(sizeOf(name, side)) }).catch(() => undefined);
    }
    const cards = [cardOf(name, 0, told), ...Array.from({ length: 6 }, (_, i) => cardOf(null, i + 1, told))];
    if (p === '/api/me') return json({ error: 'not logged in' }, 401);
    if (p === '/api/boards') return json({ boards, totals: boards[0], at: NOW });
    if (p === '/api/board-threads') return json({ boards: [{ slug: 'tech', threads: cards, next: null }] });
    if (p === '/api/boards/tech/threads') return json({ board: boards[0], threads: cards, next: null });
    if (p === '/api/news' || p === '/api/feed') return json({ posts: [] });
    if (p === '/api/groups/trending') return json({ updated_at: 1, groups: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/users/ann') return json({ name: 'ann', bio: '', verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true, socials: aboutOf(name).socials });
    if (p === '/api/users/ann/about-blocks') return json(aboutOf(name, told));
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  await page.locator(first).first().waitFor();
  while (Date.now() - last < QUIET_MS) await page.waitForTimeout(100);
  const drawn = await page.evaluate(() =>
    [...document.querySelectorAll('*')].flatMap((el) => {
      const src = el.tagName === 'IMG' ? el.getAttribute('src') : /url\("([^"]*about-file[^"]*)"\)/.exec(el.style?.backgroundImage || '')?.[1];
      const { width, height } = el.getBoundingClientRect();
      return src && /chat-images|about-file/.test(src) && !src.includes('thumb=160') ? [{ src, width, height }] : [];
    })
  );
  await context.close();
  return { seen, drawn };
}

async function check(browser, what, screen, name) {
  const { seen, drawn } = await asked(browser, CASES[what], name, SCREENS[screen]);
  const dots = SCREENS[screen][2];
  const pictures = [...new Set(seen.map((one) => one.p))];
  expect(pictures.length === CASES[what].pictures, `${pictures.length} pictures asked for, not ${CASES[what].pictures}`);
  for (const p of pictures) {
    const all = [...new Set(seen.filter((one) => one.p === p).map((one) => one.src))];
    expect(all.length === 1, `in two sizes: ${all.join(' ')}`);
  }
  for (const { src, width, height } of drawn) {
    const side = Number(src.split('thumb=')[1] || 0);
    const [w, h] = sizeOf(name, side);
    expect(w === SHAPES[name][0] || (w + 1 >= width * dots && h + 1 >= height * dots), `${src} has ${w} x ${h} for ${width} x ${height} at ${dots}`);
  }
  if (name === 'wide' && CASES[what].told && dots === 3) expect(seen.every((one) => one.side > 0), `whole: ${seen.map((one) => one.src).join(' ')}`);
  return seen.map((one) => one.src.replace(/^.*\//, '')).join(' ');
}

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const rows = Object.keys(CASES).flatMap((what) => Object.keys(SCREENS).flatMap((screen) => (CASES[what].only || Object.keys(SHAPES)).map((name) => [what, screen, name])));
    const todo = rows.filter((row) => ONLY.test(row.join(', ')));
    expect(todo.length > 0, `nothing fits ${ONLY}`);
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let row = todo.shift(); row; row = todo.shift()) {
          const told = await check(browser, ...row).then((info) => ['PASS', info], (e) => ['FAIL', e.message.split('\n')[0]]);
          if (told[0] === 'FAIL') failed += 1;
          console.log(`${told[0]}  ${engine}: ${row.join(', ')}  ${told[1]}`);
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all good');
  process.exit(failed ? 1 : 0);
})();
