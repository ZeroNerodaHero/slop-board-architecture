const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const ann = { name: 'ann', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3, following: true };
const billy = { id: '00000000-0000-0000-0000-000000000001', name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true };
const about = { blocks: [], cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
const ANSWERS = {
  '/api/users/billy': { name: 'billy', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 },
  '/api/users/ann': ann,
  '/api/users/billy/about-blocks': about,
  '/api/users/ann/about-blocks': about,
  '/api/me/board-filters': { words: [] },
  '/api/config/turnstile': { enabled: false, siteKey: null },
  '/api/notifications': { settings: {}, items: [] },
  '/api/boards': { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW },
  '/api/groups': [],
  '/api/following': [{ ...ann, followed_at: '2026-12-02T00:00:00Z', mutual: true }],
  '/api/anon-requests': { requests: [] },
  '/api/dms': [],
  '/api/news': { posts: [] }
};
const STRIP = [24, 400];
const NUDGED = [27, 406];
const AWAY = [700, 300];
const OUTSIDE = [-5, 300];

async function open(browser, { guest = false, touch = false, list }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: touch, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const live = { me: guest ? null : billy };
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/login') live.me = billy;
    const body = path === '/api/me' || path === '/api/login' ? live.me : ANSWERS[path];
    return route.fulfill({ status: body || path === '/api/me' ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body ?? null) }).catch(() => undefined);
  });
  if (list) await context.route(/\/Friends-[^/]*\.js$/, async (route) => {
    await list.held;
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/`, { waitUntil: list ? 'domcontentloaded' : 'load' });
  await page.locator('#user-panel').waitFor();
  if (!list) await page.locator(guest ? '#login-link' : '#friends li[data-presence]').waitFor({ state: 'attached' });
  await page.mouse.move(...AWAY);
  await wait(300);
  return { context, page };
}

const isOpen = (page) => page.evaluate(() => document.querySelector('#user-panel').dataset.open === 'true');

async function opens(page, when) {
  await page.waitForFunction(() => document.querySelector('#user-panel').dataset.open === 'true', null, { timeout: 2000 }).catch(() => {
    throw new Error(`the sidebar stayed shut ${when}`);
  });
}

async function shuts(page, when) {
  await page.waitForFunction(() => document.querySelector('#user-panel').dataset.open === 'false', null, { timeout: 2000 }).catch(() => {
    throw new Error(`the sidebar stayed open ${when}`);
  });
}

async function under(page, button, dialog) {
  await page.evaluate((s) => document.querySelector(s).click(), button);
  await page.locator(dialog).waitFor();
  await page.mouse.move(...AWAY);
  await page.mouse.move(...STRIP);
  await wait(400);
  await shuts(page, 'under the window');
}

async function closed(page, dialog, engine) {
  await page.waitForFunction((s) => !document.querySelector(s), dialog);
  await wait(700);
  if (engine === 'chromium') expect(!(await isOpen(page)), 'a mouse that did not move opened the sidebar');
}

async function moves(page) {
  await page.mouse.move(...NUDGED);
  await opens(page, 'while the mouse moved inside it');
  await page.mouse.move(...AWAY);
  await shuts(page, 'after the mouse left');
}

const SETTINGS = ['#settings', '#user-modal[open]'];
const LOGIN = ['#login-link', '#auth-dialog[open]'];
const FRIENDS = ['#friends-manage', '#friend-manager[open]'];

async function friendsWindow(page) {
  await page.mouse.move(...STRIP);
  await opens(page, 'under the mouse');
  await page.evaluate((s) => document.querySelector(s).setAttribute('tabindex', '0'), FRIENDS[0]);
  await page.click(FRIENDS[0]);
  await page.locator(FRIENDS[1]).waitFor();
  await page.mouse.move(...AWAY);
  await shuts(page, 'under the window');
}

async function friendsWindowByKeys(page, engine) {
  await page.locator('#friends-search').focus();
  await opens(page, 'with the keyboard in it');
  for (let i = 0; i < 20 && (await page.evaluate(() => document.activeElement?.id)) !== 'friends-manage'; i += 1) await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab');
  await page.keyboard.press('Enter');
  await page.locator(FRIENDS[1]).waitFor();
}

async function goneBack(page) {
  await page.waitForFunction((s) => !document.querySelector(s), FRIENDS[1]);
  await wait(400);
  const at = await page.evaluate(() => document.activeElement?.id);
  expect(at === 'friends-manage', `the focus went to ${at || 'nothing'}`);
}

async function staysForKeys(page) {
  await opens(page, 'with the keyboard in it');
  await page.mouse.move(...NUDGED);
  await page.mouse.move(...AWAY);
  await wait(400);
  expect(await isOpen(page), 'the sidebar shut with the keyboard in it');
  await page.keyboard.press('Shift+Tab');
  await wait(400);
  expect(await isOpen(page), 'the sidebar shut on a tab inside it');
}

const CASES = {
  ...Object.fromEntries(
    [['over the page', AWAY], ['out of the window', OUTSIDE, 'chromium']].map(([where, to, only]) => [
      `the mouse leaves ${where} as the list comes in`,
      [
        { list: true, only },
        async (page, engine, list) => {
          await page.mouse.move(...STRIP);
          await opens(page, 'before its list came');
          await wait(300);
          await page.evaluate(([x, y]) => {
            const under = document.elementFromPoint(x, y);
            new MutationObserver((seen, watch) => {
              if (under.isConnected) return;
              watch.disconnect();
              console.log('the list is in');
              for (const end = performance.now() + 400; performance.now() < end; );
            }).observe(document.querySelector('#user-panel'), { subtree: true, childList: true });
          }, STRIP);
          const swapped = page.waitForEvent('console', (said) => said.text() === 'the list is in');
          list.comes();
          await swapped;
          await page.mouse.move(...to);
          await shuts(page, 'after the mouse left as its list came in');
          await moves(page);
        }
      ]
    ])
  ),
  'settings closed by escape': [
    {},
    async (page, engine) => {
      await under(page, ...SETTINGS);
      await page.keyboard.press('Escape');
      await closed(page, SETTINGS[1], engine);
      await moves(page);
    }
  ],
  'login closed by escape': [
    { guest: true },
    async (page, engine) => {
      await under(page, ...LOGIN);
      await page.keyboard.press('Escape');
      await closed(page, LOGIN[1], engine);
      await moves(page);
    }
  ],
  'login closed by logging in': [
    { guest: true },
    async (page, engine) => {
      await under(page, ...LOGIN);
      await page.fill('#auth-name', 'billy');
      await page.fill('#auth-password', 'correct horse battery 9!');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('#me')?.textContent === 'billy');
      await closed(page, LOGIN[1], engine);
      await moves(page);
    }
  ],
  'the friends window closed by a press on done': [
    {},
    async (page, engine) => {
      await friendsWindow(page);
      await page.click('#friend-manager-ok');
      await goneBack(page);
      expect(!(await isOpen(page)), 'the sidebar opened with the mouse outside it');
      await page.mouse.move(600, 100);
      await wait(400);
      expect(!(await isOpen(page)), 'the sidebar opened over the page');
      await moves(page);
    }
  ],
  'the friends window closed by a press beside it': [
    {},
    async (page, engine) => {
      await friendsWindow(page);
      await page.mouse.click(1100, 120);
      await goneBack(page);
      expect(!(await isOpen(page)), 'the sidebar opened with the mouse outside it');
      await moves(page);
    }
  ],
  'the friends window opened by keys and closed by a press on done': [
    {},
    async (page, engine) => {
      await friendsWindowByKeys(page, engine);
      await page.click('#friend-manager-ok');
      await goneBack(page);
      expect(!(await isOpen(page)), 'the sidebar opened with the mouse outside it');
      await moves(page);
    }
  ],
  ...Object.fromEntries(
    ['Escape', 'Enter'].map((key) => [
      `the friends window opened and closed by keys, ${key}`,
      [
        {},
        async (page, engine) => {
          await friendsWindowByKeys(page, engine);
          await page.keyboard.press(key);
          await goneBack(page);
          await staysForKeys(page);
        }
      ]
    ])
  ),
  'escape inside the sidebar keeps it shut': [
    {},
    async (page) => {
      await page.mouse.move(...STRIP);
      await opens(page, 'under the mouse');
      await page.locator('#friends-search').focus();
      await page.keyboard.press('Escape');
      await shuts(page, 'after escape');
      await page.mouse.move(...NUDGED);
      await wait(400);
      expect(!(await isOpen(page)), 'the sidebar opened again after escape');
      await page.mouse.move(...AWAY);
      await page.mouse.move(...STRIP);
      await opens(page, 'after the mouse came back');
    }
  ],
  'a picked row keeps it shut': [
    {},
    async (page) => {
      await page.mouse.move(...STRIP);
      await opens(page, 'under the mouse');
      await wait(300);
      await page.click('#you');
      await page.waitForURL((url) => url.pathname === '/profile/billy');
      await shuts(page, 'after the press');
      const box = await page.locator('#you').boundingBox();
      await page.mouse.move(box.x + 6, box.y + 6);
      await wait(400);
      expect(!(await isOpen(page)), 'the sidebar opened again after the press');
    }
  ],
  'a tap after a closed window does what it did': [
    { touch: true },
    async (page, engine) => {
      await under(page, ...SETTINGS);
      await page.keyboard.press('Escape');
      await closed(page, SETTINGS[1], engine);
      const before = await isOpen(page);
      await page.touchscreen.tap(...NUDGED);
      await wait(400);
      expect((await isOpen(page)) === before, 'the tap changed the sidebar');
    }
  ],
  'a first tap opens it': [
    { touch: true },
    async (page) => {
      await page.touchscreen.tap(...STRIP);
      await opens(page, 'after a tap');
    }
  ]
};

(async () => {
  let failed = 0;
  await Promise.all(
    ENGINES.map(async (engine) => {
      const browser = await playwright[engine].launch();
      const jobs = Object.entries(CASES).filter(([name, [{ only }]]) => (!only || only === engine) && ONLY.test(`${engine}: ${name}`));
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, [how, run]] = job;
            let context;
            const list = {};
            list.held = new Promise((done) => (list.comes = done));
            try {
              const opened = await open(browser, { ...how, list: how.list && list });
              context = opened.context;
              await run(opened.page, engine, list);
              console.log(`PASS  ${engine}: ${name}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${engine}: ${name}: ${e.message.split('\n')[0]}`);
            } finally {
              await context?.close();
            }
          }
        })
      );
      await browser.close();
    })
  );
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
