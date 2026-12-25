const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const GAP = 6;
const TOLERANCE = 1.5;
const FULL = 844;
const UP = 508;
const RISE = [780, 690, 600, 540, UP];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 80, images: 0, archived: 0, postMax: 2000 };
const WORDS = 'some words that wrap onto another line on a phone. ';
const postOf = (id) => ({ id, text: `line ${id}. ${WORDS.repeat(id % 4)}`, at: 1765000000000 + id * 60000, op: id === 1, images: [], audio: null, file: null, reply: null });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const check = (ok, words) => {
  if (!ok) throw new Error(words);
};

async function open(browser, { posts = 40, pageSize = 200, slow = 0, desktop = false } = {}) {
  const host = new URL(BASE).host;
  const context = await browser.newContext(
    desktop ? { viewport: { width: 1024, height: FULL }, hasTouch: true, serviceWorkers: 'block', reducedMotion: 'reduce' } : { viewport: { width: 390, height: FULL }, hasTouch: true, serviceWorkers: 'block', reducedMotion: 'reduce' }
  );
  await context.addInitScript(() => {
    delete window.SharedWorker;
    const view = new EventTarget();
    let height = null;
    Object.defineProperties(view, {
      height: { get: () => height ?? innerHeight },
      width: { get: () => innerWidth },
      offsetTop: { value: 0 },
      offsetLeft: { value: 0 },
      pageTop: { value: 0 },
      pageLeft: { value: 0 },
      scale: { value: 1 }
    });
    Object.defineProperty(window, 'visualViewport', { get: () => view });
    window.keyboardAt = (to) => {
      height = to;
      view.dispatchEvent(new Event('resize'));
    };
    window.gapOf = (id) => {
      const rows = document.querySelectorAll('#thread [data-post]');
      const row = id ? document.getElementById(id) : rows[rows.length - 1];
      return document.querySelector('[data-dock]').getBoundingClientRect().top - row.getBoundingClientRect().bottom;
    };
    window.watch = () => {
      const seen = [];
      const channel = new MessageChannel();
      let on = true;
      channel.port1.onmessage = () => {
        const rows = document.querySelectorAll('#thread [data-post]');
        seen.push({ last: rows[rows.length - 1].id, gap: window.gapOf(), top: document.querySelector('#thread').scrollTop });
      };
      const tick = () => {
        channel.port2.postMessage(0);
        if (on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      window.watched = () => {
        on = false;
        return seen;
      };
    };
  });
  const sockets = [];
  await context.routeWebSocket(/.*/, (ws) => {
    sockets.push(ws);
    ws.onMessage((data) => {
      const frame = JSON.parse(data);
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
    ws.send(JSON.stringify({ type: 'ready' }));
  });
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const asked = [];
  let newest = posts;
  let held = null;
  const hold = () => {
    let answer;
    held = new Promise((done) => (answer = done));
    return answer;
  };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (request.method() === 'POST' && /^\/api\/board-images$/.test(path)) return json({ id: 'upload-1' }, 201);
    if (request.method() === 'POST' && path.endsWith('/posts')) {
      await held;
      return json({ post: { ...postOf(++newest), text: JSON.parse(request.postData()).text } }, 201);
    }
    if (path === '/api/me') return json({ id: '00000000-0000-0000-0000-000000000001', name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (path === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (path === '/api/notifications') return json({ settings: {}, items: [] });
    if (path === '/api/explore') return json({ yours: [], discover: [], groups_per_owner: 3 });
    if (path === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (path === '/api/board-threads') return json({ boards: [{ slug: 'random', threads: [], next: null }] });
    if (path === '/api/me/board-filters') return json({ words: [] });
    if (path === '/api/feed') return json({ posts: [] });
    if (path.endsWith('/mine')) return json({ postIds: [] });
    if (/\/threads\/[^/]+$/.test(path)) {
      const after = Number(url.searchParams.get('after') || 0);
      asked.push(after);
      if (after) await wait(slow);
      const rest = Array.from({ length: posts }, (_, i) => postOf(i + 1)).filter((post) => post.id > after);
      return json({ board: BOARD, thread: { subject: 'a thread', archived: false, closed: false, posts: rest.slice(0, pageSize), hasMoreAfter: rest.length > pageSize } });
    }
    if (path.endsWith('/threads')) return json({ board: BOARD, threads: [], next: null });
    if (['/api/following', '/api/groups', '/api/search', '/api/dms'].includes(path)) return json([]);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(`${BASE}/board/random/one`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#reply-text').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(300);
  const live = (id) => {
    newest = id;
    sockets.forEach((ws) => ws.send(JSON.stringify({ type: 'board_post', board: 'random', slug: 'one', closed: false, post: postOf(id) })));
  };
  return { context, page, asked, live, hold };
}

const gap = (page, id) => page.evaluate((id) => window.gapOf(id), id);
const top = (page) => page.evaluate(() => document.querySelector('#thread').scrollTop);
const last = (page) => page.evaluate(() => [...document.querySelectorAll('#thread [data-post]')].at(-1).id);
const lands = async (page, what, id, want = GAP) => {
  const now = await gap(page, id);
  check(Math.abs(now - want) <= TOLERANCE, `${what}: ${now.toFixed(1)} px between the post and the box instead of ${want}`);
};
const middle = async (page) => {
  await page.evaluate(() => document.getElementById('p12').scrollIntoView({ block: 'start' }));
  await wait(200);
};
const keyboard = async (page, heights) => {
  for (const height of heights) {
    await page.evaluate((height) => window.keyboardAt(height), height);
    await wait(40);
  }
  await wait(150);
};
const press = async (page) => {
  await page.locator('#reply-text').tap();
  await keyboard(page, RISE);
  check(await page.evaluate(() => document.documentElement.hasAttribute('data-keyboard')), 'the keyboard never came up');
};
const drag = async (page, by) => {
  await page.evaluate(async (by) => {
    const el = document.querySelector('#thread');
    const row = el.querySelector('[data-post]');
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    for (let i = 0; i < 10; i++) {
      el.scrollTop += by / 10;
      await new Promise(requestAnimationFrame);
    }
    row.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
  }, by);
  await wait(100);
};
const button = (page, id, name) => page.evaluate(([id, name]) => document.querySelector(`#p${id} button[aria-label="${name}"]`).click(), [id, name]);

const using = (options, run) => Object.assign(run, { options });

const CASES = {
  'a press goes to the last post once and stays there while the keyboard moves': async ({ page }) => {
    await middle(page);
    await page.evaluate(() => window.watch());
    await press(page);
    await lands(page, 'keyboard up');
    await keyboard(page, [UP - 44, UP + 20, UP]);
    await lands(page, 'other keyboard height');
    const seen = await page.evaluate(() => window.watched());
    const from = seen.findIndex((one) => Math.abs(one.gap - GAP) <= TOLERANCE);
    const off = seen.slice(from).find((one) => Math.abs(one.gap - GAP) > TOLERANCE);
    check(!off, `a frame showed the last post ${off?.gap.toFixed(1)} px from the box`);
    const between = seen.slice(0, from).find((one) => Math.abs(one.top - seen[0].top) > 1);
    check(!between, 'a frame showed another place first');
  },
  'more lines and a picture keep the last post above the box': async ({ page }) => {
    await middle(page);
    await press(page);
    for (const word of ['one', 'two', 'three', 'four']) {
      await page.keyboard.type(word);
      await page.keyboard.press('Shift+Enter');
    }
    await wait(150);
    await lands(page, 'five lines');
    await page.setInputFiles('#reply-image-file', { name: 'a.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('#reply-tray [data-attach-tile]').waitFor();
    await wait(200);
    await lands(page, 'a picture');
  },
  'lines typed slowly keep the last post above the box': async ({ page }) => {
    await middle(page);
    await press(page);
    await wait(700);
    for (const word of ['one', 'two', 'three', 'four', 'five']) {
      for (const letter of word) {
        await page.keyboard.type(letter);
        await wait(60);
        await lands(page, `typing ${word}`);
      }
      await page.keyboard.press('Shift+Enter');
      await wait(60);
      await lands(page, `a line after ${word}`);
    }
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Backspace');
      await wait(60);
      await lands(page, `backspace ${i + 1}`);
    }
  },
  'a long thread goes to its real last post in one step': using({ posts: 120, pageSize: 40, slow: 250 }, async ({ page, asked }) => {
    await page.evaluate(() => window.watch());
    await press(page);
    await page.locator('#p120').waitFor({ state: 'attached' });
    await wait(250);
    await lands(page, 'the real end');
    check((await last(page)) === 'p120', `the last post is ${await last(page)}`);
    check(JSON.stringify(asked) === '[0,40,80]', `pages asked: ${asked}`);
    const seen = await page.evaluate(() => window.watched());
    const middle = seen.find((one) => one.last !== 'p120' && Math.abs(one.gap) < 60);
    check(!middle, `it stopped at ${middle?.last} on the way`);
  }),
  'scrolling while the rest loads stays where the person is': using({ posts: 120, pageSize: 40, slow: 500 }, async ({ page }) => {
    await middle(page);
    await press(page);
    await drag(page, -200);
    const was = await top(page);
    await page.locator('#p120').waitFor({ state: 'attached' });
    await wait(250);
    check(Math.abs((await top(page)) - was) <= 1, `moved from ${was} to ${await top(page)}`);
  }),
  'a short thread stays at the top': using({ posts: 2 }, async ({ page }) => {
    const was = await page.evaluate(() => document.querySelector('#p1').getBoundingClientRect().top);
    await press(page);
    const now = await page.evaluate(() => document.querySelector('#p1').getBoundingClientRect().top);
    check(Math.abs(now - was) <= 1 && (await top(page)) === 0, `the first post moved from ${was} to ${now}`);
  }),
  'a thread that only fills the smaller screen ends above the box': using({ posts: 7 }, async ({ page }) => {
    check((await top(page)) === 0 && (await gap(page)) > 20, 'the thread is not shorter than the screen');
    await press(page);
    await lands(page, 'keyboard up');
  }),
  'a pressed number keeps that post above the box': async ({ page }) => {
    await middle(page);
    await button(page, 14, 'quote no.14');
    await keyboard(page, RISE);
    await lands(page, 'the quoted post', 'p14');
  },
  'reply keeps that post above the reply line': async ({ page }) => {
    await middle(page);
    await button(page, 14, 'reply');
    await page.locator('#chat-replying').waitFor();
    await keyboard(page, RISE);
    const space = await page.evaluate(() => document.querySelector('#chat-replying').getBoundingClientRect().top - document.querySelector('#p14').getBoundingClientRect().bottom);
    check(space >= 0 && space <= 14, `${space.toFixed(1)} px between the post and the reply line`);
    await page.keyboard.type('yes');
    await page.evaluate(() => document.querySelector('#reply-send').click());
    await page.locator('#p41').waitFor();
    await wait(200);
    await lands(page, 'the sent reply', 'p41');
  },
  'a reader who scrolls up is left alone': async ({ page, live }) => {
    await press(page);
    await drag(page, -400);
    const was = await top(page);
    live(41);
    await page.locator('#p41').waitFor({ state: 'attached' });
    await keyboard(page, [UP - 44, UP]);
    check(Math.abs((await top(page)) - was) <= 1, `moved from ${was} to ${await top(page)}`);
    await drag(page, 2000);
    live(42);
    await page.locator('#p42').waitFor({ state: 'attached' });
    await wait(150);
    await lands(page, 'back at the end');
  },
  'a new post, a closed keyboard and a sent comment stay at the end': async ({ page, live }) => {
    await middle(page);
    await press(page);
    live(41);
    await page.locator('#p41').waitFor();
    await wait(150);
    await lands(page, 'a new post', 'p41');
    await page.evaluate(() => document.activeElement.blur());
    await keyboard(page, [600, 780, FULL]);
    await wait(250);
    await lands(page, 'keyboard closed');
    await press(page);
    await page.keyboard.type('mine');
    await page.evaluate(() => document.querySelector('#reply-send').click());
    await page.locator('#p42').waitFor();
    await wait(300);
    await lands(page, 'the sent comment', 'p42');
  },
  'a comment that lands after a turn to the desktop layout does not hold the end': async ({ page, hold, live }) => {
    await press(page);
    await page.keyboard.type('mine');
    const answer = hold();
    await page.evaluate(() => document.querySelector('#reply-send').click());
    await page.evaluate(() => window.keyboardAt(null));
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => !document.querySelector('#thread h1'));
    await wait(250);
    answer();
    await page.locator('#p41').waitFor();
    await middle(page);
    const was = await top(page);
    live(42);
    await page.locator('#p42').waitFor({ state: 'attached' });
    await wait(200);
    check(Math.abs((await top(page)) - was) <= 1, `moved from ${was} to ${await top(page)}`);
  },
  'the desktop layout does not move': using({ desktop: true }, async ({ page }) => {
    await middle(page);
    const was = await top(page);
    await page.locator('#reply-text').tap();
    await keyboard(page, RISE);
    check((await top(page)) === was, `moved from ${was} to ${await top(page)}`);
    check((await page.evaluate(() => getComputedStyle(document.querySelector('#p40').parentElement).paddingBottom)) === '36px', 'the room under the last post changed');
  })
};

(async () => {
  let failed = 0;
  let passed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES);
    const lane = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [name, run] = job;
        const title = `${engine}: ${name}`;
        if (!ONLY.test(title)) continue;
        let on;
        try {
          on = await open(browser, run.options);
          await run(on);
          passed += 1;
          console.log(`PASS  ${title}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${title}\n      ${e.message.split('\n')[0]}`);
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
