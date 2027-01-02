const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const SHOTS = process.env.SHOTS;
const NOW = Date.parse('2026-12-20T12:00:00Z');
const HOUR = 3600e3;
const NEAR = 0.6;
const MIXES = [7, 11, 23, 42, 99, 1234];
const NARROW = { chromium: 768, webkit: process.platform === 'darwin' ? 768 : 774 };
const widthsOf = (engine) => [NARROW[engine], 1024, 1440, 1920];
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const near = (a, b) => Math.abs(a - b) <= NEAR;
const SLUGS = ['garden', 'bikes', 'cooking'];
const boards = SLUGS.map((slug, i) => ({ slug, title: slug, hue: 40 + i * 110, slots: 100, threads: 20, posts: 50, images: 0, archived: 0, category: 'main' }));
const TITLES = ['tomatoes on a balcony', 'which chain oil for winter rides in the rain', 'bread that stays soft', 'first frost', 'a bell you can hear', 'soup for ten'];
const LINES = ['the small ones are ripe and the large ones are still green', '> water them in the morning', 'mine stand near the wall where it is warm', 'i turn the pots once a week', 'nobody told me they grow this tall', '> use a longer stick', 'next year i start in march', 'the leaves at the bottom went yellow', 'a friend gave me the seeds', 'more pictures soon'];
const textOf = (i) => (i % 3 === 0 ? LINES.join('\n') : i % 3 === 1 ? LINES.slice(0, 2).join('\n') : LINES[i % LINES.length].slice(0, 40));
const pictureOf = (i) => (i % 4 === 3 ? null : `/api/chat-images/p${i}`);
const thread = (i) => {
  const text = textOf(i);
  const at = NOW - (i + 1) * HOUR;
  return { slug: `t${i}`, board: SLUGS[i % 3], subject: TITLES[i % 6], opNum: 10 + i, opName: null, createdAt: at, bumpedAt: at, lastPostAt: at, replies: 80 - i, images: 1, views: 90 + i, sticky: false, sunk: false, excerpt: text.slice(0, 140), opText: text, thumb: pictureOf(i), last: [] };
};
const reply = (i) => ({ postId: 900 - i, board: SLUGS[(i % 20) % 3], slug: `t${i % 20}`, subject: TITLES[(i % 20) % 6], kind: 'reply', text: LINES[i % LINES.length], images: i % 5 ? [] : [{ id: `r${i}`, src: `/api/chat-images/r${i}` }], audio: null, file: null, reply: null, at: NOW - i * 60000, closed: false, sunk: false });
const drawing = (name) => {
  const hue = ([...name].reduce((sum, sign) => sum + sign.charCodeAt(0), 0) * 67) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="100%" height="100%" fill="hsl(${hue} 45% 45%)"/><circle cx="35%" cy="30%" r="10%" fill="hsl(${(hue + 90) % 360} 75% 70%)"/><path d="M0 480 260 200l150 130 100-80 130 230z" fill="hsl(${hue} 50% 25%)"/></svg>`;
};

async function open(browser, { width, seed = 7, threads = 60, theme = 'dark', shape = 'block', late = false }) {
  const phone = width < 768;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 1000 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    ([theme, shape, seed]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      let at = seed;
      Math.random = () => (at = (at * 16807) % 2147483647) / 2147483647;
      localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: theme }));
      localStorage.setItem('settings.shape', JSON.stringify(shape));
    },
    [theme, shape, seed]
  );
  await context.routeWebSocket(/.*/, () => {});
  const cards = Array.from({ length: threads }, (_, i) => thread(i));
  const listOf = (slug) => cards.filter((card) => card.board === slug);
  let release;
  const held = late ? new Promise((done) => (release = done)) : null;
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p } = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p.startsWith('/api/chat-images/')) return route.fulfill({ contentType: 'image/svg+xml', body: drawing(p) }).catch(() => undefined);
    if (p === '/api/boards') return json({ boards, totals: { threads, posts: 50, images: 0, archived: 0 }, at: NOW });
    if (p === '/api/board-threads') {
      await held;
      return json({ boards: SLUGS.map((slug) => ({ slug, threads: listOf(slug), next: null })) });
    }
    if (p === '/api/feed') return json({ posts: Array.from({ length: 60 }, (_, i) => reply(i)) });
    if (p === '/api/news') return json({ posts: [] });
    if (p === '/api/me') return json({ error: 'not logged in' }, 401);
    if (p === '/api/me/board-filters') return json({ hiddenBoards: [], words: [], hiddenThreads: [] });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/oauth/providers') return json({ providers: [] });
    if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return json([]);
    return json({ error: 'none' }, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(`${BASE}/`);
  const ready = async () => {
    await page.locator(phone ? '#front-page [data-story]' : '[data-title="bulletin"] a[data-size]').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => [...document.querySelectorAll('[data-title="bulletin"] img, #front-page img')].every((img) => img.complete || img.loading === 'lazy'));
  };
  if (!late) await ready();
  return { page, release, ready };
}

const read = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-title="bulletin"] a[data-size], #front-page a[data-story]')].map((card) => {
      const board = card.getAttribute('href').split('/')[2];
      const at = card.getBoundingClientRect();
      const border = parseFloat(getComputedStyle(card).borderTopWidth);
      const leaves = [...card.querySelectorAll('span')].filter((el) => !el.children.length);
      const names = leaves.filter((el) => el.textContent.trim() === `/${board}/`);
      const title = leaves.find((el) => el.textContent && getComputedStyle(el).fontWeight >= 600 && !names.includes(el));
      const pictures = [...card.querySelectorAll('img')].map((img) => img.parentElement.closest('.border')).filter((el) => el && el !== card);
      const inside = [title, ...pictures].filter(Boolean).map((el) => el.getBoundingClientRect());
      const row = card.lastElementChild;
      const end = row.getBoundingClientRect();
      return {
        size: card.dataset.size ?? card.dataset.story,
        href: card.getAttribute('href'),
        x: at.x, y: at.y, w: at.width, h: at.height,
        names: names.length,
        inRow: names.every((el) => row.contains(el)),
        counts: [...row.querySelectorAll('[role="img"]')].map((el) => el.getAttribute('aria-label')),
        under: at.bottom - border - end.bottom,
        links: card.querySelectorAll('a, button').length,
        above: Math.min(...inside.map((box) => box.top)) - at.top - border,
        aside: Math.min(...inside.map((box) => box.left)) - at.left - border,
        level: title && pictures[0] ? title.getBoundingClientRect().top - pictures[0].getBoundingClientRect().top : null
      };
    })
  );

const shoot = async (page, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

const TESTS = {
  'on a computer each card names its board once, in the bottom row': async (start, engine) => {
    for (const width of widthsOf(engine)) {
      const seen = new Set();
      for (const seed of MIXES) {
        const { page } = await start({ width, seed });
        const cards = await read(page);
        expect(cards.length > 0, `${width}, mix ${seed}: no card`);
        for (const one of cards) {
          const at = `${width}, mix ${seed}, ${one.size} ${one.href}`;
          seen.add(one.size);
          expect(one.names === 1 && one.inRow, `${at}: the name stands ${one.names} times, in the bottom row: ${one.inRow}`);
          expect(one.counts.length === 2 && /repl/.test(one.counts[0]) && /view/.test(one.counts[1]), `${at}: the bottom row has ${one.counts}`);
          expect(one.links === 0, `${at}: a link or a button inside the link`);
        }
      }
      expect(seen.has('big') && seen.has('mid') && seen.has('small'), `${width}: only ${[...seen]} cards`);
    }
  },
  'the space above picture and title is the space at the side': async (start, engine) => {
    for (const width of widthsOf(engine)) {
      let large = 0;
      for (const [seed, threads] of [...MIXES.map((mix) => [mix, 60]), [7, 3], [7, 1]]) {
        const { page } = await start({ width, seed, threads });
        const big = (await read(page)).filter((one) => one.size === 'big');
        large += big.length;
        for (const one of big) {
          const at = `${width}, mix ${seed}, ${threads} threads, ${one.href}`;
          expect(near(one.above, one.aside), `${at}: ${one.above} above and ${one.aside} at the side`);
          expect(near(one.under, 0), `${at}: ${one.under} under the bottom row`);
          expect(one.level === null || one.level >= -NEAR, `${at}: the title stands above the picture`);
        }
      }
      expect(large > 0, `${width}: no large card`);
    }
  },
  'the cards stand where their empty boxes stood': async (start, engine) => {
    for (const width of [NARROW[engine], 1440]) {
      const { page, release, ready } = await start({ width, late: true });
      const boxes = () => page.evaluate(() => [...document.querySelectorAll('[data-title="bulletin"] [aria-busy] > span')].map((el) => (({ x, y, width, height }) => [x, y, width, height].map(Math.round).join())(el.getBoundingClientRect())));
      await page.locator('[data-title="bulletin"] [aria-busy] > span').first().waitFor();
      const before = await boxes();
      release();
      await ready();
      const after = (await read(page)).map((one) => [one.x, one.y, one.w, one.h].map(Math.round).join());
      expect(before.length > 1 && before.sort().join(' ') === after.sort().join(' '), `${width}: ${before.join(' ')} became ${after.join(' ')}`);
    }
  },
  'a press on the name opens the thread': async (start) => {
    const { page } = await start({ width: 1440 });
    const card = page.locator('[data-title="bulletin"] a[data-size="big"]').first();
    const href = await card.getAttribute('href');
    await card.getByText(`/${href.split('/')[2]}/`, { exact: true }).click();
    await page.waitForURL(`${BASE}${href}`);
  },
  'on a phone each story names its board once': async (start) => {
    for (const width of [320, 390, 430]) {
      const { page } = await start({ width });
      const stories = await read(page);
      expect(stories.length === 16, `${width}: ${stories.length} stories`);
      for (const one of stories) expect(one.names === 1 && one.links === 0, `${width}, ${one.size} ${one.href}: the name stands ${one.names} times`);
    }
  }
};
if (SHOTS)
  TESTS['pictures of the page'] = async (start, engine) => {
    for (const width of [1440, 390]) {
      for (const theme of ['dark', 'yotsuba']) {
        const { page } = await start({ width, theme, seed: 11 });
        await shoot(page, `${engine}-${width}-${theme}`);
      }
    }
  };

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    for (const [name, run] of Object.entries(TESTS).filter(([one]) => ONLY.test(one))) {
      const pages = [];
      try {
        await run(async (options) => {
          await Promise.all(pages.splice(0).map((page) => page.context().close()));
          const opened = await open(browser, options);
          pages.push(opened.page);
          return opened;
        }, engine);
        console.log(`PASS  ${engine}: ${name}`);
      } catch (e) {
        failed += 1;
        console.log(`FAIL  ${engine}: ${name}  ${e.message}`);
      }
      await Promise.all(pages.map((page) => page.context().close()));
    }
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
