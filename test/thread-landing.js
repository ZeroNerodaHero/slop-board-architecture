const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const QUIET_MS = 600;
const LONGEST_MS = 12000;
const TOLERANCE = 12;
const TURN_TOLERANCE = 4;
const POSTS = 45;
const LETTERS = 1900;
const QUOTED = 11;
const QUOTING = 34;
const REPLYING = 33;
const SIZES = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
const TURNED = { phone: { width: 844, height: 390 }, desktop: { width: 700, height: 800 } };
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: POSTS, images: 0, archived: 0, postMax: 2000 };
const ROW = String.fromCodePoint(0x1f3ff, 0x1f54a);
const LONG = {
  'long rows of signs': ROW.repeat(Math.floor(LETTERS / ROW.length)),
  'one long word': String.fromCodePoint(0x627).repeat(LETTERS)
};
const KINDS = { chromium: Object.keys(LONG), webkit: ['one long word'] };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const textOf = (id, kind) => {
  if (id === QUOTING) return `>>${QUOTED}\nline ${id}`;
  return kind && id % 3 === 1 ? LONG[kind] : `line ${id} some ordinary words here`;
};
const postOf = (id, kind) => ({ id, text: textOf(id, kind), at: 1765000000000 + id * 60000, op: id === 1, images: [], audio: null, file: null, reply: id === REPLYING ? { id: QUOTED, text: 'some words', images: 0, file: null, audio: null } : null });

async function open(browser, size, kind, path) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: size.width < 768 });
  await context.addInitScript(() => delete window.SharedWorker);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (path === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (path === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (path.endsWith('/mine')) return json({ postIds: [] });
    if (/\/threads\/[^/]+$/.test(path)) return json({ board: BOARD, thread: { subject: 'one', archived: false, closed: false, posts: Array.from({ length: POSTS }, (_, i) => postOf(i + 1, kind)), hasMoreAfter: false } });
    if (path.endsWith('/threads')) return json({ board: BOARD, threads: [], next: null });
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/board/random/one${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator(`#p${POSTS}`).waitFor({ state: 'attached' });
  return { context, page };
}

const settle = (page) =>
  page.evaluate(
    ([quiet, longest]) =>
      new Promise((done) => {
        const el = document.querySelector('#thread');
        const start = performance.now();
        let since = start;
        let was = '';
        let frames = 0;
        const look = () => {
          const now = performance.now();
          const is = `${el.scrollTop} ${el.scrollHeight}`;
          if (is !== was) [was, since, frames] = [is, now, 0];
          frames += 1;
          if ((now - since > quiet && frames > 20) || now - start > longest) done();
          else requestAnimationFrame(look);
        };
        look();
      }),
    [QUIET_MS, LONGEST_MS]
  );
const landed = async (page, id, what) => {
  await settle(page);
  const { off, shown, at } = await page.evaluate((id) => {
    const el = document.querySelector('#thread');
    const box = el.getBoundingClientRect();
    const row = document.getElementById(`p${id}`);
    const { top, bottom } = row.getBoundingClientRect();
    const was = el.scrollTop;
    row.scrollIntoView({ block: 'center' });
    const off = el.scrollTop - was;
    el.scrollTop = was;
    return { off, shown: top >= box.top && bottom <= box.bottom, at: `${Math.round(top - box.top)} to ${Math.round(bottom - box.top)} of ${Math.round(box.height)}` };
  }, id);
  if (!shown || Math.abs(off) > TOLERANCE) throw new Error(`${what}: post ${id} is at ${at}, ${Math.round(off)} px from the middle`);
};
const goTo = (page, id) =>
  page.evaluate((id) => {
    history.pushState({}, '', `/board/random/one#p${id}`);
    dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, id);
const place = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('#thread');
    const edge = el.getBoundingClientRect().top;
    const row = [...el.querySelectorAll('[data-post]')].find((one) => one.getBoundingClientRect().bottom > edge + 1);
    const { top, height } = row.getBoundingClientRect();
    return { id: row.id, into: Math.max(0, edge - top) / height, height };
  });
const near = (now, was, what) => {
  if (now.id !== was.id || Math.abs(now.into - was.into) * now.height > TURN_TOLERANCE) throw new Error(`${what}: ${now.id} at ${now.into.toFixed(2)} instead of ${was.id} at ${was.into.toFixed(2)}`);
};

const HANDS = {
  wheel: () => new WheelEvent('wheel', { deltaY: -100, bubbles: true }),
  finger: () => new Event('touchstart', { bubbles: true }),
  key: () => new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }),
  press: () => new PointerEvent('pointerdown', { bubbles: true })
};
const handWins = (make) => async ({ page }) => {
  await settle(page);
  await page.evaluate(
    async ([make]) => {
      const el = document.querySelector('#thread');
      const frame = () => new Promise(requestAnimationFrame);
      const was = el.scrollTop;
      history.pushState({}, '', '/board/random/one#p35');
      dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      while (el.scrollTop === was) await frame();
      const event = new Function(`return (${make})()`)();
      el.querySelector('#p35').dispatchEvent(event);
      el.scrollTop = 0;
    },
    [make.toString()]
  );
  await settle(page);
  const top = await page.evaluate(() => document.querySelector('#thread').scrollTop);
  if (top > TOLERANCE) throw new Error(`pulled back to ${Math.round(top)} px`);
};
const at = (path, run) => Object.assign(run, { path });

const CASES = {
  ...Object.fromEntries([11, 14, 26, 35].map((id) => [`a link to post ${id}`, at(`#p${id}`, ({ page }) => landed(page, id, 'the link'))])),
  'one link after another': async ({ page }) => {
    for (const id of [26, 11, 35]) {
      await goTo(page, id);
      await landed(page, id, 'the next link');
    }
  },
  'a pressed quote': at(`#p${QUOTING}`, async ({ page }, size) => {
    await settle(page);
    const quote = size === 'phone' ? page.locator(`#p${REPLYING}`).getByRole('button', { name: `go to no.${QUOTED}` }) : page.locator(`#p${QUOTING}`).getByText(`>>${QUOTED}`);
    await quote.first().click();
    await landed(page, QUOTED, 'the quote');
  }),
  'texts far from the post still wait': at('#p23', async ({ page }) => {
    await settle(page);
    const drawn = await page.evaluate(() =>
      [1, 43].filter((id) => [...document.querySelectorAll(`#p${id} *`)].every((one) => one.checkVisibility({ contentVisibilityAuto: true })))
    );
    if (drawn.length) throw new Error(`posts ${drawn.join(' and ')} are laid out`);
  }),
  'the reading place over a turn': async ({ page }, size) => {
    await settle(page);
    await goTo(page, 26);
    await settle(page);
    await page.evaluate(() => {
      const row = document.querySelector('#p26');
      row.scrollIntoView({ block: 'start' });
      document.querySelector('#thread').scrollTop += row.getBoundingClientRect().height / 2;
    });
    await settle(page);
    const was = await place(page);
    for (const next of [TURNED[size], SIZES[size]]) {
      await page.setViewportSize(next);
      await page.waitForFunction((phone) => !!document.querySelector('#thread h1') === phone, next.width < 768);
      await settle(page);
      near(await place(page), was, `at ${next.width} px`);
    }
  },
  ...Object.fromEntries(Object.entries(HANDS).map(([name, make]) => [`a ${name} during the landing wins`, handWins(make)]))
};

(async () => {
  let failed = 0;
  let passed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = [...KINDS[engine], null].flatMap((kind) =>
      Object.keys(SIZES).flatMap((size) =>
        Object.entries(CASES)
          .filter(([name]) => kind || !name.startsWith('texts far'))
          .map(([name, run]) => ({ title: `${engine}, ${size}, ${kind ?? 'ordinary words'}: ${name}`, run, size, kind }))
      )
    );
    const lane = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        if (!ONLY.test(job.title)) continue;
        let on;
        try {
          on = await open(browser, SIZES[job.size], job.kind, job.run.path ?? '');
          await job.run(on, job.size);
          passed += 1;
          console.log(`PASS  ${job.title}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${job.title}\n      ${e.message.split('\n')[0]}`);
        }
        await on?.context.close();
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
