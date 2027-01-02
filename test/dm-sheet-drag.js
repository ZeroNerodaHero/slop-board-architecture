const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 2);
const SHOTS = process.env.SHOTS;
const NOW = Date.parse('2026-12-20T12:00:00Z');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (ready, what, ms = 6000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(40)) if (await ready()) return;
  throw new Error(`never: ${await (typeof what === 'function' ? what() : what)}`);
};

const person = (name) => ({ name, bio: 'a few words', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true });
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 3, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'fo3', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms: {}, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (i) => ({ id: `m${10 + i}`, from: 'fo3', text: `words number ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW + i * 1000, images: [], channel: 'general', reactions: [] });
const dm = (id, from, to, text) => ({ id, from, to, text, at: NOW + id * 60000, images: [] });
const chat = [dm(1, 'fo3', 'ann', 'hello'), dm(2, 'ann', 'fo3', 'hi, you around later?'), dm(3, 'fo3', 'ann', 'yes, after eight')];

function answer(p) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: Array.from({ length: 6 }, (_, i) => line(i)) };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: [] };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/groups') return [group];
  if (p === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [{ id: 7, kind: 'dm', name: 'fo3', verified: true, avatar: null, text: 'yes, after eight', count: 1, at: NOW, read: false }] };
  if (p === '/api/following') return ['fo3', 'pal1'].map((name) => ({ ...person(name), followed_at: '2026-12-02T00:00:00Z', mutual: true }));
  if (p === '/api/dms') return [{ id: 'd1', name: 'fo3', verified: true, avatar: null, bio: '', presence: 'online', last: chat[2], unread: 0 }];
  if (p === '/api/dm/fo3') return { name: 'fo3', friends: true, lines: chat };
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/people') return [];
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  const user = p.match(/^\/api\/users\/(\w+)$/);
  if (user) return { ...person(user[1]), followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (p.endsWith('/about-blocks')) return { cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, blocks: [] };
  return undefined;
}

async function open(browser, engine, path) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...device, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const at = { page, context, engine, shots: 0 };
  at.tap = (sel) => page.locator(sel).last().tap();
  at.look = () =>
    page.evaluate(() => {
      const sheet = document.querySelector('#friend-chat');
      return { with: sheet?.dataset.with ?? null, open: !!sheet, top: sheet ? Math.round(sheet.getBoundingClientRect().top) : null, requests: !!document.querySelector('#friend-list-incoming') };
    });
  at.shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${engine}-${name}-${(at.shots += 1)}.png` });
  at.chat = async () => {
    await until(async () => (await at.look()).with === 'fo3', 'the message sheet opens');
    let last = -1;
    await until(async () => {
      const { top } = await at.look();
      const still = top === last && top < 200;
      last = top;
      await wait(60);
      return still;
    }, 'the message sheet stands still at the top');
    at.top = last;
  };
  at.drag = async (by, grip = '#friend-chat-grab', name = '') => {
    const box = await page.locator(grip).boundingBox();
    const x = 195;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i += 1) {
      await page.mouse.move(x, y + (by * i) / 10);
      await wait(20);
    }
    await wait(80);
    await page.mouse.move(x, y + by + 1);
    if (name) await at.shot(name);
    await page.evaluate(() => {
      window.sawRequests = false;
      window.watching = new MutationObserver(() => {
        if (document.querySelector('#friend-list-incoming')) window.sawRequests = true;
      });
      window.watching.observe(document.body, { childList: true, subtree: true });
      if (document.querySelector('#friend-list-incoming')) window.sawRequests = true;
    });
    await page.mouse.up();
  };
  at.gone = async (why) => {
    await until(async () => !(await at.look()).open, async () => `${why}: the message sheet is gone, but ${JSON.stringify(await at.look())}`, 3000);
    if (await page.evaluate(() => window.sawRequests)) throw new Error(`${why}: friend requests showed`);
    await wait(150);
    if ((await at.look()).open) throw new Error(`${why}: the sheet came back`);
  };
  await page.goto(`${BASE}${path}`);
  await page.locator('#user-drawer-open, #profile-message, #chat-lines').first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(400);
  return at;
}

const account = async (at) => {
  await at.tap('#user-drawer-open');
  await at.page.locator('#friend-fo3').waitFor();
  await wait(300);
};
const WAYS = {
  'friends list': { path: '/people', under: '#user-drawer', go: async (at) => (await account(at), at.tap('#friend-fo3')) },
  'friend card': { path: '/profile/fo3', go: (at) => at.tap('#profile-message') },
  'person popup': {
    path: '/groups/club',
    go: async (at) => {
      await at.tap('#chat-lines [data-from="fo3"][role=button]');
      await at.tap('#profile-popup-message');
    }
  },
  notifications: {
    path: '/people',
    under: '#user-drawer',
    go: async (at) => {
      await account(at);
      await at.tap('#notifications-new');
      await at.tap('#notification-7');
    }
  }
};
const SHUTS = {
  'a drag of the handle': (at) => at.drag(330, '#friend-chat-grab', 'dragging'),
  'a tap on the handle': (at) => at.tap('#friend-chat-grab'),
  'the x': (at) => at.tap('#friend-chat-close'),
  'a tap outside': (at) => at.page.touchscreen.tap(195, 20),
  'phone back': (at) => at.page.evaluate(() => history.back())
};

const CASES = {
  ...Object.fromEntries(
    Object.entries(WAYS).flatMap(([from, way]) =>
      Object.entries(SHUTS).map(([how, shut]) => [
        `${from}, ${how}`,
        {
          path: way.path,
          run: async (at) => {
            const steps = () => at.page.evaluate(() => !!history.state?.mobileSheet);
            await way.go(at);
            await at.chat();
            await at.shot(`${from} open`.replaceAll(' ', '-'));
            await shut(at);
            await wait(SHOTS ? 500 : 0);
            await at.shot(`${from} after ${how}`.replaceAll(' ', '-'));
            await at.gone(how);
            if (new URL(at.page.url()).pathname !== way.path) throw new Error(`the page became ${at.page.url()}`);
            const under = way.under ? await at.page.locator(way.under).isVisible() : false;
            if (way.under && !under) throw new Error(`${way.under} closed too`);
            await until(async () => (await steps()) === under, 'the history is as it was before the message');
          }
        }
      ])
    )
  ),
  'a short drag springs back': {
    path: '/people',
    run: async (at) => {
      await WAYS['friends list'].go(at);
      await at.chat();
      const { top } = at;
      await at.drag(120);
      await until(async () => (await at.look()).top === top, async () => `the sheet stands at ${(await at.look()).top}, not ${top}`);
      await at.chat();
      if (at.top !== top) throw new Error(`the sheet stands at ${at.top}, not ${top}`);
    }
  },
  'picked from the list: back shows the list, a drag closes': {
    path: '/people',
    run: async (at) => {
      await account(at);
      await at.tap('#dms-open');
      await at.tap('#friend-chat li button');
      await at.chat();
      await at.page.evaluate(() => history.back());
      await until(async () => (await at.look()).requests, 'back shows the list');
      await wait(400);
      await at.tap('#friend-chat li button');
      await at.chat();
      await at.drag(330);
      await at.gone('a drag');
    }
  }
};

(async () => {
  const jobs = ENGINES.flatMap((engine) => Object.entries(CASES).filter(([name]) => ONLY.test(name)).map(([name, one]) => ({ engine, name, one })));
  const browsers = Object.fromEntries(await Promise.all(ENGINES.map(async (engine) => [engine, await playwright[engine].launch()])));
  let next = 0;
  let failed = 0;
  await Promise.all(
    Array.from({ length: LANES * ENGINES.length }, async () => {
      while (next < jobs.length) {
        const { engine, name, one } = jobs[next++];
        let at;
        try {
          at = await open(browsers[engine], engine, one.path);
          await one.run(at);
          console.log(`ok   ${engine} ${name}`);
        } catch (err) {
          failed += 1;
          console.log(`FAIL ${engine} ${name}: ${String(err.message).split('\n')[0]}`);
        } finally {
          await at?.context.close().catch(() => undefined);
        }
      }
    })
  );
  await Promise.all(Object.values(browsers).map((b) => b.close()));
  console.log(`${jobs.length - failed} of ${jobs.length} passed`);
  process.exit(failed ? 1 : 0);
})();
