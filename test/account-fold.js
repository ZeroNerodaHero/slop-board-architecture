const playwright = require('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const NOW = Date.now();
const KEYBOARD = 300;
const SIZES = [
  { width: 390, height: 844 },
  { width: 360, height: 740 },
  { width: 320, height: 568 }
];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (length, of) => Array.from({ length }, (_, n) => of(n));
const friend = (n, all) => ({ name: `pal${n}`, verified: true, avatar: null, bio: '', presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: n < all * 0.7 });
const group = (n) => ({
  name: `group${n}`, slug: `group${n}`, title: `group${n}`, tag: 100 + n, badge: 'grp', color: '#4f8bff', about: '', icon: null, banner: null, public: true, members: 2, mine: true,
  channels: [{ name: 'general', about: 'talk' }]
});

function answer(p, friends) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/following') return many(friends, (n) => friend(n, friends));
  if (p === '/api/explore') return { yours: many(3, group), discover: [] };
  if (p === '/api/anon-requests') return { requests: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  if (['/api/dms', '/api/groups', '/api/news'].includes(p)) return [];
  return null;
}

async function open(browser, engine, { width, height }, friends, text = 100) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...device, viewport: { width, height }, screen: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  const api = { friends, delay: 0 };
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/following') await wait(api.delay);
    const body = answer(path, api.friends);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const first = await context.newPage();
  await first.goto(`${BASE}/icon.svg`);
  await first.evaluate((size) => localStorage.setItem('settings.textSize', size), String(text));
  await first.close();
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${BASE}/?view=boards`, { waitUntil: 'load' });
  await show(page);
  return { context, page, api };
}

const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

async function show(page) {
  await page.locator('#user-drawer-open').tap();
  await page.locator('#groups-list-fold').waitFor();
  await wait(700);
}

const look = (page, id) =>
  page.evaluate((of) => {
    const at = document.querySelector('#account-page');
    const area = at.getBoundingClientRect();
    const spot = document.getElementById(of).getBoundingClientRect();
    const seen = [...at.querySelectorAll('button, a, input')].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.height && r.bottom > area.top + 4 && r.top < area.bottom - 4;
    });
    return {
      top: spot.top,
      middle: spot.top + spot.height / 2,
      bottom: area.bottom,
      height: spot.height,
      whole: spot.top >= area.top - 1 && spot.bottom <= area.bottom + 1,
      open: document.getElementById(of).ariaExpanded,
      scroll: at.scrollTop,
      room: at.scrollHeight - at.clientHeight,
      blank: area.bottom - document.querySelector('#friends').getBoundingClientRect().bottom,
      controls: seen.length,
      drawer: !!document.querySelector('[data-drawer-open]'),
      place: location.pathname + location.search
    };
  }, id);

async function keyboard(page, height) {
  await page.evaluate((tall) => {
    Object.defineProperty(visualViewport, 'height', { get: () => innerHeight - tall, configurable: true });
    visualViewport.dispatchEvent(new Event('resize'));
  }, height);
  await frames(page);
}

async function fold(page, id, from) {
  if (from !== null)
    await page.evaluate(
      ([of, off]) => {
        const at = document.querySelector('#account-page');
        at.scrollTop += document.getElementById(of).getBoundingClientRect().top - at.getBoundingClientRect().top - off;
      },
      [id, from]
    );
  await frames(page);
  const before = await look(page, id);
  expect(before.whole, 'the heading is not in view to begin with');
  await page.touchscreen.tap(90, before.middle);
  return before;
}

async function under(page, id, before, when) {
  const now = await look(page, id);
  expect(Math.abs(now.top - before.top) <= 1.5, `the heading went from ${Math.round(before.top)} to ${Math.round(now.top)} ${when}`);
  return now;
}

async function held(page, id = 'groups-list-fold', from = 150) {
  const before = await fold(page, id, from);
  await wait(900);
  const now = await under(page, id, before, 'after the tap');
  expect(now.open === 'false', 'the heading did not fold');
  expect(now.blank > 1, 'no space is held, so there is nothing to check');
  return now;
}

async function sideways(page, { width, height }) {
  await page.setViewportSize({ width: height, height: width });
  await page.waitForFunction((low) => innerHeight === low && document.querySelector('#account-page').getBoundingClientRect().bottom <= low, width);
  await frames(page);
}

async function widthFirst(page, size) {
  await page.setViewportSize({ width: size.height, height: size.height });
  await page.waitForFunction((wide) => innerWidth === wide, size.height);
  await frames(page);
  await sideways(page, size);
}

async function noBlank(page, id, when) {
  await page.evaluate(() => (document.querySelector('#account-page').scrollTop = 1e6));
  await frames(page);
  const now = await look(page, id);
  expect(now.controls > 0, `the page is empty ${when}`);
  expect(now.room <= 0 || now.blank <= 1, `${Math.round(now.blank)} of blank at the end ${when}`);
  return now;
}

async function flick(page, speed) {
  const { width, height } = page.viewportSize();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(width / 2), y: height - 80, yDistance: -170, speed, gestureSourceType: 'touch', preventFling: false });
  await wait(900);
}

const CASES = {
  'a folded heading stays under the finger, and so does an unfolded one': async (start) => {
    for (const friends of [3, 40]) {
      const { page } = await start(friends);
      let done = 0;
      for (const id of ['mutual-list-fold', 'friends-list-fold', 'groups-list-fold']) {
        for (const when of ['after the fold', 'after the unfold']) {
          const before = await fold(page, id, 150).catch(() => null);
          if (!before) continue;
          await frames(page);
          await under(page, id, before, when);
          await wait(400);
          await under(page, id, before, `${when}, later`);
          done += 1;
        }
      }
      expect(done >= 4, `only ${done} taps were checked`);
    }
  },
  'a second tap in the same spot folds back and opens nothing': async (start) => {
    for (const gap of [0, 150, 500, 2000]) {
      const { page, size } = await start(6);
      const id = 'friends-list-fold';
      await page.locator('#friends-search').tap();
      await keyboard(page, KEYBOARD);
      await wait(100);
      const before = await fold(page, id, 100);
      for (const height of gap === 500 ? [200, 100, 0] : [0]) {
        await keyboard(page, height);
        if (height) await wait(90);
      }
      await wait(gap);
      await page.touchscreen.tap(90, before.middle);
      await wait(500);
      const now = await under(page, id, before, `after a second tap ${gap} ms later at ${size.width}`);
      expect(now.drawer && now.place === '/?view=boards', `a tap ${gap} ms later opened something`);
      expect(now.open === before.open, `a tap ${gap} ms later did not fold back`);
    }
  },
  'a folded heading is still on the screen once the phone is turned sideways': async (start) => {
    for (const [id, from] of [
      ['groups-list-fold', 120],
      ['friends-list-fold', 120],
      ['groups-list-fold', -1e6]
    ]) {
      const { page, size } = await start(40);
      const before = await held(page, id, from);
      await sideways(page, size);
      const now = await look(page, id);
      const want = Math.min(before.top, now.bottom - now.height);
      expect(now.whole, `the folded heading is off the screen at ${Math.round(now.top)}, the screen ends at ${Math.round(now.bottom)}`);
      expect(Math.abs(now.top - want) <= 1.5, `the folded heading is at ${Math.round(now.top)}, not at ${Math.round(want)} near where it was tapped`);
    }
  },
  'a folded heading is still on the screen when the phone is sideways width first': async (start) => {
    for (const [friends, id, from] of [
      [3, 'groups-list-fold', null],
      [40, 'mutual-list-fold', null],
      [12, 'friends-list-fold', 0]
    ]) {
      const { page, size } = await start(friends);
      const before = await fold(page, id, from);
      await wait(900);
      await widthFirst(page, size);
      const now = await look(page, id);
      const want = Math.max(now.top - (now.room - now.scroll), Math.min(before.top, now.bottom - now.height));
      expect(now.whole, `the folded heading is off the screen at ${Math.round(now.top)}, the screen ends at ${Math.round(now.bottom)}`);
      expect(Math.abs(now.top - want) <= 1.5, `the folded heading is at ${Math.round(now.top)}, not at ${Math.round(want)} near where it was tapped`);
      if (from !== null) continue;
      await page.setViewportSize(size);
      await page.waitForFunction((tall) => innerHeight === tall && document.querySelector('#account-page').getBoundingClientRect().bottom > tall / 2, size.height);
      await frames(page);
      expect((await look(page, id)).scroll === before.scroll, 'the page is not at its top again after turning back');
    }
  },
  'the phone turned sideways and back has no blank to scroll to': async (start, engine) => {
    const speeds = engine === 'chromium' ? [0, 600, 3000, 6000, 10000] : [0];
    for (const speed of speeds) {
      const { page, size } = await start(40);
      await held(page);
      await sideways(page, size);
      if (speed) for (let i = 0; i < 2; i += 1) await flick(page, speed);
      await noBlank(page, 'groups-list-fold', 'sideways');
      await page.setViewportSize(size);
      await wait(300);
      const now = await noBlank(page, 'groups-list-fold', 'turned back');
      expect(now.whole, 'the heading is out of view after turning back');
    }
  },
  'a keyboard that opens and closes leaves no blank': async (start) => {
    const { page } = await start(40);
    await held(page);
    await keyboard(page, KEYBOARD);
    await noBlank(page, 'groups-list-fold', 'over the keyboard');
    await keyboard(page, 0);
    await noBlank(page, 'groups-list-fold', 'after the keyboard');
  },
  'a text size set in another tab leaves no blank': async (start) => {
    for (const [from, to] of [
      [125, 100],
      [100, 125],
      [100, 110]
    ]) {
      const { context, page } = await start(40, from);
      await held(page);
      const other = await context.newPage();
      await other.goto(`${BASE}/icon.svg`);
      await page.bringToFront();
      await other.evaluate((size) => localStorage.setItem('settings.textSize', size), String(to));
      await page.waitForFunction((size) => (document.documentElement.style.fontSize || '100%') === `${size}%`, to);
      await frames(page);
      const now = await look(page, 'groups-list-fold');
      expect(now.room <= 0 || now.blank <= 1, `${Math.round(now.blank)} of blank with no touch, ${from} to ${to}`);
      await noBlank(page, 'groups-list-fold', `at text size ${to}`);
    }
  },
  'a list that comes back shorter leaves no blank': async (start) => {
    for (const friends of [5, 8]) {
      const { page, api } = await start(40);
      await page.locator('#user-drawer-back').tap();
      await wait(600);
      Object.assign(api, { friends, delay: 4000 });
      await show(page);
      await held(page, 'groups-list-fold', -1e6);
      await page.waitForFunction(() => document.querySelectorAll('#friends li').length < 20);
      await frames(page);
      const now = await look(page, 'groups-list-fold');
      expect(now.room <= 0 || now.blank <= 1, `${Math.round(now.blank)} of blank after ${friends} came for 40`);
      if (now.room <= 0) expect(now.scroll === 0, 'the page is not at its top');
      await noBlank(page, 'groups-list-fold', `after ${friends} came for 40`);
    }
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = SIZES.flatMap((size) => Object.entries(CASES).map(([name, run]) => ({ name: `${engine} ${size.width}: ${name}`, size, run }))).filter((job) => ONLY.test(job.name) && !(job.size.height > 767 && /sideways/.test(job.name)));
    await Promise.all(
      many(LANES, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const contexts = [];
          const start = async (friends, text) => {
            const got = await open(browser, engine, job.size, friends, text);
            contexts.push(got.context);
            return { ...got, size: job.size };
          };
          try {
            await job.run(start, engine);
            console.log(`PASS  ${job.name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${job.name}: ${e.message.split('\n')[0]}`);
          } finally {
            await Promise.all(contexts.map((context) => context.close()));
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
