const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = 1798560000000;
const PAGE = 60;
const LAST = 300;
const FAR = 257;
const GONE = 150;
const OP = 1;
const SPEECH = 'a few ordinary words about an old laptop';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const picture = (id) => ({ id: `s${id}`, src: '', aspect: 1.78 });
const author = (name, groups = []) => ({ name, verified: true, oauth_verified: true, avatar: null, has_page: false, groups });
const group = (name, tag) => ({ name, tag, color: '#4477aa', text_color: null, icon: null, public: true });
const SPECIAL = {
  1: { images: [picture(1)] },
  2: { images: [picture(2)], text: '' },
  3: { author: author('a-very-long-account-name-of-32-x', [group('old-laptops', 'laptops'), group('repair-people', 'repair')]) },
  4: { author: author('sam') },
  5: { reply: { id: 3, text: 'some words', images: 0, file: null, audio: null } },
  6: { images: [picture(6)], text: '' }
};
const KINDS = { 'the first post': 1, 'a picture alone': 2, 'a long name with badges': 3, 'an own comment': 4, 'an anonymous one': 5, 'an own picture': 6 };
const POSTS = Array.from({ length: LAST }, (_, i) => i + 1)
  .filter((id) => id !== GONE)
  .map((id) => ({ id, text: `${SPEECH} ${id}`, at: NOW + id * 60000, op: id === OP, images: [], audio: null, file: null, reply: null, ...SPECIAL[id] }));
const BOARD = { slug: 'linux', title: 'linux', hue: 142, slots: 100, threads: 1, posts: LAST, images: 0, archived: 0, category: 'main', postMax: 2000 };
const CARD = { slug: 'old-laptop', board: 'linux', subject: 'which distro for an old laptop', opNum: OP, opName: null, createdAt: NOW, bumpedAt: NOW, lastPostAt: NOW, replies: LAST, images: 0, views: 9, sticky: false, sunk: false, excerpt: SPEECH, opText: SPEECH, thumb: null, last: [] };
const ART = '<svg xmlns="http://www.w3.org/2000/svg" width="1060" height="596"><rect width="1060" height="596" fill="#f7f4ea"/><rect y="430" width="1060" height="166" fill="#c9b28a"/><rect x="330" y="170" width="400" height="250" fill="#2b2f3a"/><rect x="350" y="190" width="360" height="210" fill="#8fd0c4"/><circle cx="530" cy="290" r="50" fill="#f2c14e"/></svg>';
const THREAD = '/board/linux/old-laptop';

async function open(browser, { width = 1280, height = 800, text = 100, share = 'none', path = THREAD, first = null } = {}) {
  const host = new URL(BASE).host;
  const phone = width < 768;
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: phone, deviceScaleFactor: SHOTS ? 2 : 1 });
  await context.addInitScript(
    ([text, share]) => {
      delete window.SharedWorker;
      localStorage.setItem('settings.textSize', String(text));
      window.copied = [];
      window.shared = [];
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (words) => void window.copied.push(words) } });
      const answers = {
        none: undefined,
        done: async (data) => void window.shared.push(data),
        closed: async (data) => {
          window.shared.push(data);
          throw new DOMException('closed', 'AbortError');
        }
      };
      Object.defineProperty(navigator, 'share', { configurable: true, value: answers[share] });
    },
    [text, share]
  );
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const url = new URL(route.request().url());
    const at = url.pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (at.startsWith('/api/chat-images/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: ART }).catch(() => {});
    if (at === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (at === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (at.endsWith('/mine')) return json({ postIds: [4, 6] });
    if (at.endsWith('/threads/old-laptop')) {
      const later = POSTS.filter((post) => post.id > Number(url.searchParams.get('after') ?? 0));
      return json({ board: BOARD, thread: { subject: CARD.subject, archived: false, closed: false, posts: later.slice(0, PAGE), hasMoreAfter: later.length > PAGE } });
    }
    if (at.endsWith('/threads')) return json({ board: BOARD, threads: [CARD], next: null });
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  if (first) await page.goto(BASE + first, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#p1').waitFor();
  if (!phone) await page.mouse.move(width * 0.7, 6);
  return { context, page };
}

const still = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        const el = document.querySelector('#thread');
        const start = performance.now();
        let since = start;
        let was = '';
        const look = () => {
          const now = performance.now();
          const is = `${el.scrollTop} ${el.scrollHeight}`;
          if (is !== was) [was, since] = [is, now];
          if (now - since > 600 || now - start > 12000) done();
          else requestAnimationFrame(look);
        };
        look();
      })
  );
const rows = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#thread article')].slice(0, 8).map((row) => {
      const { top, height } = row.getBoundingClientRect();
      return `${row.id} ${(top + document.querySelector('#thread').scrollTop).toFixed(1)} ${height.toFixed(1)}`;
    }).join('\n')
  );
const placeOf = (page, id) =>
  page.evaluate((id) => {
    const row = document.getElementById(`p${id}`);
    const box = row.querySelector('[data-line-actions]');
    const of = (el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return { left, right, top, bottom, mid: (top + bottom) / 2 };
    };
    return { row: of(row), box: of(box), head: of(box.parentElement), time: of(row.querySelector('time')), no: of(row.querySelector('[aria-label^="quote no."]')), shown: getComputedStyle(box).opacity, buttons: [...box.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')).join(' ') };
  }, id);
const tip = (page, words) => page.locator('[role="tooltip"]', { hasText: words }).first().waitFor({ timeout: 4000 });
const url = (id) => BASE + THREAD + (id ? `/${id}` : '');

const places = (size) =>
  Object.assign(
    async ({ page }) => {
      await page.locator('#p2 img').first().waitFor();
      await still(page);
      const before = await rows(page);
      for (const [what, id] of Object.entries(KINDS)) {
        await page.locator(`#p${id} time`).hover();
        await page.waitForFunction((id) => getComputedStyle(document.querySelector(`#p${id} [data-line-actions]`)).opacity === '1', id);
        const at = await placeOf(page, id);
        const place = `${what}: ${JSON.stringify(at)}`;
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${size.engine}-${size.width}-${size.text ?? 100}-${id}.png` });
        expect(at.box.top >= at.row.top, `above the line, ${place}`);
        expect(Math.abs(at.box.mid - at.head.mid) <= 1, `not in the middle of the first row, ${place}`);
        expect(at.time.right <= at.box.left && at.no.right <= at.time.left, `the number or the time is covered, ${place}`);
        expect(at.box.right <= at.row.right, `out of the thread, ${place}`);
        expect(at.buttons === (id === 6 ? 'reply share' : 'reply share more'), `${what} has ${at.buttons}`);
        const now = await rows(page);
        expect(now === before, `${what}: the rows moved under the mouse: ${before.replaceAll('\n', ', ')} is now ${now.replaceAll('\n', ', ')}`);
      }
      await page.mouse.move((size.width ?? 1280) * 0.7, 6);
      expect((await rows(page)) === before, 'the rows moved when the mouse left');
    },
    { size }
  );

const press = async (page, id) => {
  const at = await page.locator(`#p${id} time`).boundingBox();
  const spot = { clientX: at.x + 4, clientY: at.y + 4, pointerType: 'touch', isPrimary: true, bubbles: true };
  await page.locator(`#p${id}`).dispatchEvent('pointerdown', spot);
  await page.waitForFunction((id) => getComputedStyle(document.querySelector(`#p${id} [data-line-actions]`)).opacity === '1', id);
  await page.locator(`#p${id}`).dispatchEvent('pointerup', spot);
  await wait(700);
  await page.locator(`#p${id} [data-line-action="share"]`).click();
};
const got = (page) => page.evaluate(() => ({ copied: window.copied, shared: window.shared.map((data) => data.url) }));
const same = (is, want, what) => expect(JSON.stringify(is) === JSON.stringify(want), `${what}: ${JSON.stringify(is)}`);

const spotOf = async (page, id) => {
  await page.locator(`#p${id}`).waitFor({ state: 'attached' });
  await still(page);
  return page.evaluate((id) => {
    const box = document.querySelector('#thread').getBoundingClientRect();
    const row = document.getElementById(`p${id}`).getBoundingClientRect();
    return { top: Math.round(row.top - box.top), inside: row.top >= box.top && row.bottom <= box.bottom };
  }, id);
};
const landed = async (page, id) => {
  const shared = await spotOf(page, id);
  same(new URL(page.url()).pathname + new URL(page.url()).hash, `${THREAD}#p${id}`, 'the address');
  expect(shared.inside, `comment ${id} is out of sight, ${shared.top} px from the top`);
  const other = await page.context().newPage();
  await other.goto(`${BASE}${THREAD}#p${id}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const old = (await spotOf(other, id)).top;
  await other.close();
  expect(Math.abs(shared.top - old) <= 1, `comment ${id} is ${shared.top} px from the top, by the # link ${old} px`);
};
const atTop = async (page) => {
  await still(page);
  expect(await page.evaluate(() => document.querySelector('#thread').scrollTop === 0 && !!document.querySelector('#p1')), 'the thread is not at its top');
};
const PHONE = { width: 390, height: 844 };
const on = (size, run) => Object.assign(run, { size });

const CASES = {
  ...Object.fromEntries(
    [[1280, 100], [1280, 125], [1440, 100], [800, 100], [800, 125], [1000, 100]].map(([width, text]) => [`the buttons at ${width} px, text ${text}`, places({ width, text })])
  ),
  'share on a computer copies the link of the comment': on({ share: 'done' }, async ({ page }) => {
    await page.locator('#p5 time').hover();
    await page.locator('#p5 [data-line-action="share"]').hover();
    await tip(page, /^share$/);
    await page.locator('#p5 [data-line-action="share"]').click();
    await tip(page, 'link copied');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/link-copied.png` });
    same(await got(page), { copied: [url(5)], shared: [] }, 'after a press');
  }),
  'share on the first post copies the link of the thread': on({}, async ({ page }) => {
    await page.locator('#p1 time').hover();
    await page.locator('#p1 [data-line-action="share"]').click();
    await tip(page, 'link copied');
    same(await got(page), { copied: [url()], shared: [] }, 'after a press');
  }),
  'share by the keyboard': on({}, async ({ page }) => {
    await page.locator('#p5 [data-line-action="share"]').focus();
    await page.keyboard.press('Enter');
    await tip(page, 'link copied');
    same(await got(page), { copied: [url(5)], shared: [] }, 'after enter');
  }),
  'share on a phone opens its own window': on({ ...PHONE, share: 'done' }, async ({ page }) => {
    await press(page, 5);
    await page.waitForFunction(() => window.shared.length);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone.png` });
    same(await got(page), { copied: [], shared: [url(5)] }, 'after a press');
  }),
  'a phone window closed again says nothing': on({ ...PHONE, share: 'closed' }, async ({ page }) => {
    await press(page, 5);
    await page.waitForFunction(() => window.shared.length);
    await wait(500);
    same(await got(page), { copied: [], shared: [url(5)] }, 'after a press');
    expect(!(await page.getByText(/link copied|could not copy/).count()), 'it says something');
  }),
  'a phone without a share window copies': on(PHONE, async ({ page }) => {
    await press(page, 5);
    await tip(page, 'link copied');
    same(await got(page), { copied: [url(5)], shared: [] }, 'after a press');
  }),
  'a phone with large text': on({ ...PHONE, text: 125, share: 'done' }, async ({ page }) => {
    await press(page, 3);
    const at = await placeOf(page, 3);
    expect(at.box.left >= at.row.left && at.box.right <= at.row.right, `the buttons are out of the comment: ${JSON.stringify(at)}`);
  }),
  ...Object.fromEntries(
    Object.entries({ computer: {}, phone: PHONE }).flatMap(([name, size]) => [
      [`a shared link far down, ${name}`, on({ ...size, first: '/board/linux', path: `${THREAD}/${FAR}` }, async ({ page }) => {
        await landed(page, FAR);
        await page.goBack();
        await page.waitForURL(`${BASE}/board/linux`);
      })],
      [`a shared link near the top, ${name}`, on({ ...size, path: `${THREAD}/30` }, ({ page }) => landed(page, 30))],
      [`a link to a removed comment, ${name}`, on({ ...size, path: `${THREAD}/${GONE}` }, ({ page }) => atTop(page))],
      [`a link to no comment, ${name}`, on({ ...size, path: `${THREAD}/99999` }, ({ page }) => atTop(page))]
    ])
  )
};

(async () => {
  let failed = 0;
  let passed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).map(([name, run]) => ({ title: `${engine}: ${name}`, run }));
    const lane = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        if (!ONLY.test(job.title)) continue;
        let tab;
        try {
          job.run.size.engine = engine;
          tab = await open(browser, job.run.size);
          await job.run(tab);
          passed += 1;
          console.log(`PASS  ${job.title}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${job.title}\n      ${e.message.split('\n')[0]}`);
        }
        await tab?.context.close();
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
