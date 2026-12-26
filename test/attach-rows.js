const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const voice = { src: '/api/chat-audio/v1', durationMs: 7000, peaks: many(48, (i) => (i % 9) / 9) };
const clip = { id: 'f1', kind: 'video', name: 'clip.mp4', size: 9, src: '/f1', videoId: 'clip', posterId: 'x', poster: '/api/chat-images/x', w: 540, h: 720, durationMs: 4000 };
const pdf = { id: 'f2', kind: 'pdf', name: 'a file with quite a long name.pdf', size: 90000, src: '/f2', pages: 3 };
const words = { id: 'f3', kind: 'text', name: 'notes.txt', size: 900, src: '/f3' };
const MIXED = [1.52, 1.06, 0.75, 0.97, 1.35, 1, 0.5625, 1.7778, 2.4, 0.6667];
const KINDS = {
  'one narrow': { aspects: [0.5] },
  'one wide': { aspects: [4] },
  'two narrow': { aspects: [0.5, 0.75] },
  'two wide': { aspects: [2.4, 2.4] },
  'five narrow': { aspects: many(5, () => 0.5) },
  'five mixed': { aspects: MIXED.slice(0, 5) },
  'five wide': { aspects: many(5, () => 1.7778) },
  'six mixed': { aspects: MIXED.slice(0, 6) },
  'six and a video': { aspects: MIXED.slice(0, 6), file: clip, fileAt: 2 },
  'a wide one last': { aspects: [0.5, 0.5, 0.5, 0.5, 2.4] },
  'ten narrow': { aspects: many(10, () => 0.5) },
  'ten mixed': { aspects: MIXED },
  'ten wide': { aspects: many(10, () => 2.4) },
  'ten and a voice': { aspects: MIXED, audio: voice },
  'ten and a pdf': { aspects: MIXED, file: pdf, fileAt: 3 },
  'a text file between': { aspects: [1.5, 1.5, undefined], file: words, fileAt: 1 },
  'only a voice': { aspects: [], audio: voice },
  'only a pdf': { aspects: [], file: pdf }
};
const NAMES = Object.keys(KINDS);
const PLAIN = 3;
const idOf = (name) => 2 + NAMES.indexOf(name) * PLAIN;
const LAST = 1 + (NAMES.length + 4) * PLAIN;
const posts = many(LAST, (i) => {
  const id = i + 1;
  const kind = id === 1 ? KINDS['six mixed'] : (id - 2) % PLAIN === 0 ? KINDS[NAMES[(id - 2) / PLAIN]] : null;
  const { aspects = [], file = null, fileAt = null, audio = null } = kind ?? {};
  return { id, text: `post ${id} with a few words`, at: NOW - 9e6 + id * 1000, op: id === 1, images: aspects.map((aspect, n) => ({ id: `p${id}n${n}`, src: '', aspect })), file, fileAt, audio, reply: null };
});
const board = { slug: 'tech', title: 'tech', hue: 210, slots: 100, threads: 1, posts: LAST, images: 0, archived: 0, category: 'main', postMax: 2000 };
const card = { slug: 'one', board: 'tech', subject: 'many pictures', opNum: 1, opName: null, createdAt: NOW, bumpedAt: NOW, lastPostAt: NOW, replies: 4, images: 0, views: 9, sticky: false, sunk: false, excerpt: 'a few words', opText: 'a few words', thumb: null, last: [] };
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"><rect width="90" height="60" fill="#47a"/></svg>';

async function open(browser, { width = 1440, height = 850, shape = 'soft', hash = '', held = null, text = 100 } = {}) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: width < 768 });
  await context.addInitScript(([shape, text]) => {
    delete window.SharedWorker;
    localStorage.setItem('settings.shape', JSON.stringify(shape));
    localStorage.setItem('settings.textSize', JSON.stringify(text));
  }, [shape, text]);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (path.startsWith('/api/chat-images/')) {
      await held;
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PICTURE }).catch(() => {});
    }
    if (path === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (path === '/api/boards') return json({ boards: [board], totals: board, at: 1 });
    if (path.endsWith('/mine')) return json({ postIds: [] });
    if (path.endsWith('/threads/one')) return json({ board, thread: { subject: 'many pictures', archived: false, closed: false, posts, hasMoreAfter: false } });
    if (path.endsWith('/threads')) return json({ board, threads: [card], next: null });
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/board/tech/one${hash}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator(`#p${LAST}`).waitFor({ state: 'attached' });
  await page.evaluate(() => document.fonts.ready);
  await wait(100);
  return page;
}

const rowsOf = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#thread [data-attach-row]')].map((el) => {
      const box = el.getBoundingClientRect();
      const tiles = [...el.querySelectorAll('[data-row-tile]')].map((tile) => {
        const at = tile.getBoundingClientRect();
        return { left: at.left - box.left + el.scrollLeft, top: at.top - box.top, width: at.width, height: at.height };
      });
      const was = el.scrollLeft;
      el.scrollLeft = 1e6;
      const end = Math.max(...[...el.querySelectorAll('[data-row-tile]')].map((tile) => tile.getBoundingClientRect().right)) - box.right;
      el.scrollLeft = was;
      return { id: Number(el.id.slice(1).replace('-media', '')), room: box.width, tall: box.height, extra: el.scrollWidth - el.clientWidth, bar: el.offsetHeight - el.clientHeight, up: el.scrollHeight - el.clientHeight, end, tiles };
    })
  );
const nameOf = (id) => (id === 1 ? 'the first post' : NAMES[(id - 2) / PLAIN]);
const near = (a, b, by = 0.6) => Math.abs(a - b) <= by;

function judge(rows, width, text = 100) {
  const gap = (6 * text) / 100;
  const long = (tiles) => tiles.reduce((sum, tile) => sum + tile.width, 0) + gap * (tiles.length - 1);
  const tall = width < 768 ? 112 : 150;
  const seen = { one: 0, two: 0, scrolled: 0 };
  for (const row of rows) {
    const what = `${width} wide, ${nameOf(row.id)}`;
    const { tiles, room } = row;
    const second = tiles.findIndex((tile) => tile.top > 1);
    const lines = second < 0 ? [tiles] : [tiles.slice(0, second), tiles.slice(second)];
    lines.forEach((line, i) => {
      let left = 0;
      for (const tile of line) {
        expect(near(tile.top, i * (tall + gap)), `${what}: a tile at ${tile.top} in row ${i + 1}`);
        expect(near(tile.left, left), `${what}: a tile at ${tile.left}, not ${left}`);
        expect(near(tile.height, tall), `${what}: a tile ${tile.height} high`);
        left = tile.left + tile.width + gap;
      }
    });
    expect(near(row.tall, lines.length * (tall + gap) - gap + row.bar) && row.up <= 0, `${what}: ${row.tall} high for ${lines.length} rows`);
    const all = long(tiles);
    const splits = many(tiles.length - 1, (i) => Math.max(long(tiles.slice(0, i + 1)), long(tiles.slice(i + 1))));
    const best = Math.min(all, ...splits);
    if (all <= room - 0.5 || tiles.length === 1) expect(lines.length === 1, `${what}: two rows for ${all} in ${room}`);
    if (all > room + 0.5 && tiles.length > 1) expect(lines.length === 2, `${what}: one row for ${all} in ${room}`);
    if (best <= room - 0.5) expect(row.extra === 0, `${what}: scrolls ${row.extra} for ${best} in ${room}`);
    if (best > room + 1) {
      expect(row.extra > 0, `${what}: does not scroll for ${best} in ${room}`);
      expect(near(Math.max(...lines.map(long)), best, 1), `${what}: rows of ${lines.map(long)}, best ${best}`);
      seen.scrolled += 1;
    }
    expect(row.end <= 1, `${what}: ${row.end} px stay out of reach`);
    seen[lines.length === 1 ? 'one' : 'two'] += 1;
  }
  return seen;
}
const heights = (page) => page.evaluate(() => [...document.querySelectorAll('[data-post]')].map((el) => Math.round(el.getBoundingClientRect().height * 10) / 10).join());
const shoot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const TILE_AT = (id, n = 0) => `#p${id} [data-row-tile] >> nth=${n}`;
async function halfOut(page, id, edge, n = 0) {
  await page.locator(TILE_AT(id, n)).evaluate((tile, edge) => {
    const el = document.querySelector('#thread');
    const box = el.getBoundingClientRect();
    const at = tile.getBoundingClientRect();
    el.scrollTop += at.top + at.height / 2 - (edge === 'top' ? box.top : edge === 'bottom' ? box.bottom : (box.top + box.bottom) / 2);
  }, edge);
  await wait(400);
}
const placeOf = (page, id, n = 0) =>
  page.locator(TILE_AT(id, n)).evaluate((tile) => {
    const el = document.querySelector('#thread');
    const box = el.getBoundingClientRect();
    const at = tile.getBoundingClientRect();
    const top = Math.max(at.top, box.top);
    const bottom = Math.min(at.bottom, box.bottom);
    return { scroll: el.scrollTop, shown: bottom - top, tall: at.height, x: at.left + at.width / 2, y: (top + bottom) / 2, on: document.activeElement === tile };
  });
async function tabIntoFrame(page, id, key) {
  await page.route('http://frame.test/', (route) => route.fulfill({ contentType: 'text/html', body: '<button>in the frame</button>' }));
  await page.locator(`#p${id}-media`).evaluate((row) => {
    const frame = document.createElement('iframe');
    frame.src = 'http://frame.test/';
    row.after(frame);
  });
  const inside = page.frameLocator('iframe[src="http://frame.test/"]').locator('button');
  await inside.waitFor();
  await page.evaluate(() => {
    window.ups = 0;
    window.addEventListener('keyup', () => (window.ups += 1), true);
  });
  await page.locator(TILE_AT(id, 9)).focus();
  await page.keyboard.press(key, { delay: 300 });
  expect(await inside.evaluate((el) => document.hasFocus() && document.activeElement === el), 'the frame does not have the keyboard');
  expect((await page.evaluate(() => window.ups)) === 0, 'the page saw the key released');
}
async function viewed(page, open) {
  await open();
  await page.locator('#chat-picture-count').waitFor();
  await wait(300);
  await page.keyboard.press('Escape');
  await page.locator('#chat-picture-count').waitFor({ state: 'detached' });
  await wait(400);
}

const TESTS = {
  ...Object.fromEntries(
    [320, 390, 768, 1024, 1440, 1920].flatMap((width) =>
      ['block', 'bubble'].map((shape) => [
        `${width} wide, ${shape}: one row, or two, and nothing out of reach`,
        async (start, engine) => {
          const page = await start({ width, shape });
          const rows = await rowsOf(page);
          expect(rows.length >= NAMES.length - 4, `${rows.length} rows of attachments`);
          const seen = judge(rows, width);
          expect(seen.one > 0 && seen.two > 0, `nothing to judge: ${JSON.stringify(seen)}`);
          await page.evaluate((id) => document.querySelector(id).scrollIntoView({ block: 'start' }), `#p${idOf('ten narrow')}`);
          await wait(150);
          await shoot(page, `${engine}-${width}-${shape}`);
        }
      ])
    )
  ),
  ...Object.fromEntries(
    [80, 125].map((text) => [
      `text size ${text}: the same at five widths`,
      async (start) => {
        const page = await start({ width: 1440, text });
        for (const width of [1440, 1000, 800, 430, 340]) {
          await page.setViewportSize({ width, height: 850 });
          await page.waitForFunction((phone) => !!document.querySelector('#thread h1') === phone, width < 768);
          await wait(100);
          judge(await rowsOf(page), width, text);
        }
      }
    ])
  ),
  'every width on the way from 1500 to 300': async (start) => {
    const page = await start({ width: 1500 });
    for (let width = 1500; width >= 300; width -= 37) {
      await page.setViewportSize({ width, height: 850 });
      await page.waitForFunction((phone) => !!document.querySelector('#thread h1') === phone, width < 768);
      await page.evaluate(() => new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next))));
      judge(await rowsOf(page), width);
    }
  },
  ...Object.fromEntries(
    [390, 1440].map((width) => [
      `${width} wide: no post changes its height when the pictures come`,
      async (start) => {
        let give;
        const page = await start({ width, held: new Promise((done) => (give = done)) });
        const was = await heights(page);
        give();
        await page.locator('#thread [data-media-box="ok"]').first().waitFor();
        await page.evaluate(async () => {
          for (const row of document.querySelectorAll('[data-attach-row]')) {
            row.scrollIntoView();
            await new Promise((next) => setTimeout(next, 30));
          }
        });
        await wait(300);
        expect((await page.locator('#thread [data-media-box="ok"]').count()) > 20, 'the pictures did not come');
        expect((await heights(page)) === was, 'a post changed its height');
      }
    ])
  ),
  ...Object.fromEntries(
    [390, 1440].map((width) => [
      `${width} wide: a link to a post ends with the post in the middle`,
      async (start) => {
        const id = idOf('ten and a voice') + 1;
        const page = await start({ width, hash: `#p${id}` });
        await wait(600);
        const { off, shown } = await page.evaluate((id) => {
          const el = document.querySelector('#thread');
          const post = document.getElementById(id);
          const box = el.getBoundingClientRect();
          const at = post.getBoundingClientRect();
          const was = el.scrollTop;
          post.scrollIntoView({ block: 'center' });
          return { off: el.scrollTop - was, shown: at.top >= box.top && at.bottom <= box.bottom };
        }, `p${id}`);
        expect(shown, 'the post is not on the screen');
        expect(Math.abs(off) <= 12, `${off} px from the middle`);
      }
    ])
  ),
  'the read place stays when one row becomes two and back': async (start) => {
    const page = await start({ width: 1900 });
    const place = () =>
      page.evaluate(() => {
        const edge = document.querySelector('#thread').getBoundingClientRect().top;
        const post = [...document.querySelectorAll('[data-post]')].find((one) => one.getBoundingClientRect().bottom > edge + 1);
        const { top, height } = post.getBoundingClientRect();
        return { id: post.id, into: (edge - top) / height, height };
      });
    const at = await page.evaluate((id) => {
      const el = document.querySelector('#thread');
      const post = document.getElementById(id);
      el.scrollTop += post.getBoundingClientRect().top - el.getBoundingClientRect().top + post.offsetHeight / 2;
      return id;
    }, `p${idOf('six mixed')}`);
    await wait(300);
    const was = await place();
    expect(was.id === at, `began at ${was.id}, not ${at}`);
    const tall = [];
    for (const width of [900, 1900, 1100, 390, 1900]) {
      await page.setViewportSize({ width, height: 850 });
      await page.waitForFunction((phone) => !!document.querySelector('#thread h1') === phone, width < 768);
      await wait(400);
      const now = await place();
      tall.push(now.height);
      expect(now.id === was.id && Math.abs(now.into - was.into) * now.height <= 4, `at ${width} wide: ${now.into.toFixed(2)} into ${now.id}, not ${was.into.toFixed(2)} into ${was.id}`);
    }
    expect(tall[0] > was.height + 100, 'the post never had a second row');
  },
  ...Object.fromEntries(
    ['top', 'bottom', 'no'].map((edge) => [
      `a picture half under ${edge === 'no' ? 'no' : `the ${edge}`} edge, opened with the mouse: escape leaves the page where it was`,
      async (start) => {
        const page = await start();
        const id = idOf('ten mixed');
        await halfOut(page, id, edge);
        const was = await placeOf(page, id);
        expect(near(was.shown, edge === 'no' ? was.tall : was.tall / 2, 2), `${was.shown} of ${was.tall} px shown`);
        await viewed(page, () => page.mouse.click(was.x, was.y));
        const now = await placeOf(page, id);
        expect(near(now.scroll, was.scroll, 1), `the page moved ${now.scroll - was.scroll} px`);
      }
    ])
  ),
  'tab and shift tab show a picture whole, and enter and escape leave the page there': async (start, engine) => {
    const page = await start();
    const id = idOf('ten mixed');
    const alt = engine === 'webkit' ? 'Alt+' : '';
    for (const edge of ['top', 'bottom'])
      for (const [from, key, to] of [[0, 'Tab', 1], [2, 'Shift+Tab', 1]]) {
        const what = `${key} at the ${edge} edge`;
        await page.locator(TILE_AT(id, from)).focus();
        await halfOut(page, id, edge, to);
        await page.keyboard.press(alt + key);
        await wait(300);
        const was = await placeOf(page, id, to);
        expect(was.on, `${what}: the picture does not have the keyboard`);
        expect(near(was.shown, was.tall, 1), `${what}: ${was.shown} of ${was.tall} px shown`);
        await viewed(page, () => page.keyboard.press('Enter'));
        const now = await placeOf(page, id, to);
        expect(now.on, `${what}: the picture lost the keyboard`);
        expect(near(now.scroll, was.scroll, 1), `${what}: escape moved the page ${now.scroll - was.scroll} px`);
        await halfOut(page, id, edge, to);
        const half = await placeOf(page, id, to);
        await viewed(page, () => page.keyboard.press('Enter'));
        const after = await placeOf(page, id, to);
        expect(near(after.scroll, half.scroll, 1), `${what}, then scrolled: escape moved the page ${after.scroll - half.scroll} px`);
      }
  },
  ...Object.fromEntries(
    ['a press of the mouse on a half hidden picture', 'a picture closed with the mouse', 'a half hidden picture gets the focus back'].map((then) => [
      `tab into a frame of another site, released there, then ${then}: the page stays where it was`,
      async (start, engine) => {
        const page = await start();
        const id = idOf('ten mixed');
        await tabIntoFrame(page, id, engine === 'webkit' ? 'Alt+Tab' : 'Tab');
        await halfOut(page, id, 'top');
        const was = await placeOf(page, id);
        expect(near(was.shown, was.tall / 2, 2), `${was.shown} of ${was.tall} px shown`);
        if (then.includes('back')) await page.locator(TILE_AT(id, 0)).evaluate((tile) => tile.focus({ preventScroll: true }));
        else {
          await page.mouse.move(was.x, was.y);
          await page.mouse.down();
        }
        await wait(100);
        if (then.includes('closed')) {
          await page.mouse.up();
          await page.locator('#chat-picture-count').waitFor();
          await wait(300);
          await page.locator('#chat-picture-close').click();
          await page.locator('#chat-picture-count').waitFor({ state: 'detached' });
          await wait(400);
        }
        const now = await placeOf(page, id);
        expect(near(now.scroll, was.scroll, 1), `the page moved ${now.scroll - was.scroll} px`);
      }
    ])
  ),
  'a reply being written changes no row': async (start) => {
    const page = await start({ width: 1024 });
    const was = await heights(page);
    const post = page.locator(`#p${idOf('five mixed')}`);
    await post.scrollIntoViewIfNeeded();
    await post.hover();
    await post.locator('[data-line-actions] button').first().click();
    await page.locator('#chat-replying').waitFor();
    judge(await rowsOf(page), 1024);
    expect((await heights(page)) === was, 'a post changed its height');
    await page.locator('#chat-reply-cancel').click();
    await page.locator('#chat-replying').waitFor({ state: 'detached' });
    expect((await heights(page)) === was, 'a post changed its height after');
  },
  ...Object.fromEntries(
    [390, 1440].map((width) => [
      `${width} wide: the keyboard goes in the order seen, and the viewer counts in it`,
      async (start, engine) => {
        const page = await start({ width });
        const id = idOf('ten mixed');
        const tiles = page.locator(`#p${id} [data-row-tile]`);
        expect((await tiles.count()) === 10, 'not ten tiles');
        await tiles.first().focus();
        const key = engine === 'webkit' ? 'Alt+Tab' : 'Tab';
        for (let i = 0; i < 10; i += 1) {
          const on = await page.evaluate(() => {
            const el = document.activeElement;
            const row = el.closest('[data-attach-row]')?.getBoundingClientRect();
            const at = el.getBoundingClientRect();
            return { label: el.getAttribute('aria-label'), seen: !!row && Math.min(at.right, row.right) - Math.max(at.left, row.left) > Math.min(at.width, row.width) / 2 };
          });
          expect(on.label === `open image ${i + 1} of 10`, `step ${i + 1} is on ${on.label}`);
          expect(on.seen, `${on.label} has the keyboard out of sight`);
          if (i < 9) await page.keyboard.press(key);
        }
        await tiles.nth(6).click();
        await page.locator('#chat-picture-count').waitFor();
        const count = await page.locator('#chat-picture-count').textContent();
        expect(count.replace(/\s/g, '') === '7/10', `the viewer says ${count}`);
      }
    ])
  )
};

(async () => {
  let failed = 0;
  let passed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(TESTS).filter(([name]) => ONLY.test(name));
    const lane = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [name, run] = job;
        const pages = [];
        try {
          await run(async (options) => {
            const page = await open(browser, options);
            pages.push(page);
            return page;
          }, engine);
          passed += 1;
          console.log(`PASS  ${engine}: ${name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${engine}: ${name}\n      ${e.message.split('\n')[0]}`);
        }
        await Promise.all(pages.map((page) => page.context().close()));
      }
    };
    await Promise.all(many(LANES, lane));
    await browser.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed || !passed ? 1 : 0);
})();
