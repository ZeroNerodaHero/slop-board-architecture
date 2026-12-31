const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const GAPS = (process.env.GAPS || '130,240,300,360').split(',').map(Number);
const SHOTS = process.env.SHOTS || '';
const TRIES = 6;
const LATE_MS = 480;
const DOUBLE_MS = 500;
const NEXT_PRESS_MS = 560;
const CLEAR_MS = 280;
const HOLD_MS = 110;
const STEPS = [300, 380, 440];
const REST_MS = 300;
const REST_FRAMES = 5;
const NOW = Date.now();
const SIZES = [
  { width: 390, height: 844 },
  { width: 320, height: 568 }
];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const late = (what) => Object.assign(new Error(what), { late: true });
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const PALS = Array.from({ length: 8 }, (_, n) => `pal${n}`);
const person = (name) => ({ name, bio: '', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true });
const memberOf = (name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null });
const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const GROUP = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 4, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 0, posts: 40, images: 0, archived: 0, category: 'main', postMax: 2000 };
const SOCIALS = { layout: 'row', size: 'medium', links: [] };

function answer(p) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/following') return PALS.map(person);
  if (p === '/api/anon-requests') return { requests: [] };
  if (p === '/api/notifications/read') return { ok: true };
  if (p === '/api/notifications') return { settings: {}, items: Array.from({ length: 24 }, (_, n) => ({ id: 24 - n, kind: 'follow', name: `kid${n}`, actor: `kid${n}`, verified: true, avatar: null, at: NOW - (n + 1) * 60000, read: true, text: '', session: null })) };
  if (p === '/api/groups/club') return { ...GROUP, owner: true, owner_role: 'owner', perms: PERMS, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: ['ann', 'pal1'].map(memberOf), roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
  if (p === '/api/groups/club/messages') return { general: [] };
  if (p === '/api/groups/club/members') return { members: ['ann', 'pal1'].map(memberOf), next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: [] };
  if (p === '/api/groups') return [GROUP];
  if (p === '/api/explore') return { yours: [GROUP], discover: [] };
  if (p === '/api/boards') return { boards: [BOARD], totals: BOARD, at: NOW };
  if (p === '/api/board-threads') return { boards: [] };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/dms') return PALS.map((name, n) => ({ id: `d${n}`, name, verified: true, avatar: null, bio: '', presence: 'online', last: { id: n + 1, from: name, to: 'ann', text: `hello ${n}`, at: NOW - (n + 1) * 60000, images: [] }, unread: 0 }));
  const dm = p.match(/^\/api\/dm\/(\w+)$/);
  if (dm) return { name: dm[1], friends: true, lines: [] };
  const user = p.match(/^\/api\/users\/(\w+)$/);
  if (user) return { ...person(user[1]), followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: SOCIALS };
  if (p.endsWith('/about-blocks')) return { cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: SOCIALS, blocks: [] };
  return null;
}

async function open(browser, engine, { size, path = '/' }) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...device, viewport: size, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    window.downs = [];
    window.clicks = 0;
    window.moved = 0;
    window.addEventListener('scroll', (e) => (window.moved = e.timeStamp), true);
    window.addEventListener('pointerdown', (e) => window.downs.push({ at: e.timeStamp, by: e.pointerType }), true);
    window.addEventListener('click', () => (window.clicks += 1), true);
  });
  await context.routeWebSocket(/.*/, (socket) =>
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    })
  );
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${path}`);
  await page.locator('#user-drawer-open').first().waitFor();
  await wait(600);

  const cdp = engine === 'chromium' ? await context.newCDPSession(page) : null;
  const middle = async (selector) => {
    const box = await page.locator(selector).first().boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const rests = async (selector) => {
    const spot = await page.waitForFunction(
      ([on, frames]) =>
        new Promise((done) => {
          let was = '';
          let same = 0;
          const look = () => {
            const el = document.querySelector(on);
            const box = el?.getBoundingClientRect() ?? new DOMRect();
            const spot = [box.x + box.width / 2, box.y + box.height / 2];
            const free = !!el?.contains(document.elementFromPoint(...spot));
            same = free && String(spot) === was ? same + 1 : 0;
            was = String(spot);
            if (same >= frames) return done(spot);
            requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }),
      [selector, REST_FRAMES]
    );
    return spot.jsonValue();
  };
  const tap = ([x, y]) => page.touchscreen.tap(x, y);
  const finger = async ([x, y]) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await wait(HOLD_MS);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const drag = async ([x, y], [dx, dy], parts = [0.25, 0.5, 0.75, 1], hold = 0) => {
    const sent = [cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })];
    for (const part of parts) {
      sent.push(cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * part, y: y + dy * part }] }));
      await wait(12);
    }
    await wait(hold);
    sent.push(cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }));
    await Promise.all(sent);
  };
  const since = (ms) => page.waitForFunction((after) => performance.now() - window.downs.at(-1).at >= after, ms, { polling: 5 });
  const still = () =>
    page.evaluate(
      ([quiet, frames]) =>
        new Promise((done) => {
          const from = performance.now();
          let was = -1;
          let same = 0;
          const look = () => {
            same = window.moved === was ? same + 1 : 0;
            was = window.moved;
            if (same >= frames && performance.now() - Math.max(from, was) >= quiet) return done();
            requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }),
      [REST_MS, REST_FRAMES]
    );
  const gap = () => page.evaluate(() => window.downs.at(-1).at - window.downs.at(-2).at);
  const press = async (selector, ms = 700) => {
    await tap(await rests(selector));
    await wait(ms);
  };
  const seen = () =>
    page.evaluate(() => {
      const up = (selector) => !!document.querySelector(selector)?.checkVisibility({ visibilityProperty: true });
      const all = { account: '#account-page', group: '#group-drawer', chat: '#friend-chat', bell: '#notifications-panel', settings: '#user-modal', manage: '#group-manage', profile: '#profile-popup' };
      return { path: location.pathname, ...Object.fromEntries(Object.entries(all).flatMap(([name, selector]) => (up(selector) ? [[name, true]] : []))) };
    });
  return { context, page, middle, rests, tap, finger, drag, since, still, gap, press, seen };
}

const account = async (it) => it.press('#user-drawer-open');
const PLACES = {
  'x of a chat': {
    ready: async (it) => {
      await account(it);
      await it.press('#friend-pal0');
    },
    button: '#friend-chat-close',
    after: { path: '/', account: true },
    next: '#settings',
    then: { path: '/', account: true, settings: true }
  },
  'notifications of the account page': {
    ready: account,
    button: '#drawer-notifications',
    after: { path: '/', account: true, bell: true },
    slides: true,
    next: '#notifications-close',
    then: { path: '/', account: true }
  },
  'x of settings': {
    ready: async (it) => {
      await account(it);
      await it.press('#settings');
    },
    button: '#user-modal-close',
    after: { path: '/', account: true },
    next: '#drawer-notifications',
    then: { path: '/', account: true, bell: true },
    twice: { path: '/' }
  },
  'x of group settings': {
    path: '/groups/club',
    ready: async (it) => {
      await it.press('#group-drawer-open');
      await it.press('#group-drawer #group-manage-open');
    },
    button: '#group-manage-close',
    after: { path: '/groups/club', group: true },
    next: '#group-drawer #group-manage-open',
    then: { path: '/groups/club', group: true, manage: true },
    twice: { path: '/groups/club' }
  }
};

const CASES = {};
for (const size of SIZES)
  for (const [name, { path, ready, button, after, slides, next, then, twice }] of Object.entries(PLACES)) {
    const at = `${size.width} px, ${name}`;
    for (const ms of GAPS)
      CASES[`${at}: a second tap ${ms} ms later does nothing`] = {
        size,
        path,
        run: async (it) => {
          await ready(it);
          const spot = await it.rests(button);
          await it.tap(spot);
          await it.since(ms);
          await it.tap(spot);
          const gap = await it.gap();
          if (gap >= DOUBLE_MS) throw late(`the second tap came ${Math.round(gap)} ms after the first`);
          await wait(700);
          same(await it.seen(), after, `after two taps ${Math.round(gap)} ms apart`);
          if (gap >= LATE_MS) throw late(`the second tap came ${Math.round(gap)} ms after the first`);
        }
      };
    CASES[`${at}: one tap`] = {
      size,
      path,
      run: async (it) => {
        await ready(it);
        await it.tap(await it.rests(button));
        await wait(900);
        same(await it.seen(), after, 'after one tap');
      }
    };
    if (!slides)
      CASES[`${at}: a tap on another button right after it answers`] = {
        size,
        path,
        run: async (it) => {
          await ready(it);
          await it.tap(await it.rests(button));
          await it.since(CLEAR_MS);
          await it.tap(await it.middle(next));
          const gap = await it.gap();
          if (gap >= LATE_MS) throw late(`the next tap came ${Math.round(gap)} ms after the first`);
          await wait(900);
          same(await it.seen(), then, `after the next tap, ${Math.round(gap)} ms later`);
        }
      };
    CASES[`${at}: a key right after it answers`] = {
      size,
      path,
      run: async (it) => {
        await ready(it);
        await it.tap(await it.rests(button));
        await it.since(CLEAR_MS);
        await it.page.locator(next).focus();
        await it.page.keyboard.press('Enter');
        await wait(900);
        same(await it.seen(), then, 'after the key');
      }
    };
    if (!twice) continue;
    CASES[`${at}: two taps ${NEXT_PRESS_MS} ms apart close two things`] = {
      size,
      path,
      run: async (it) => {
        await ready(it);
        const spot = await it.rests(button);
        await it.tap(spot);
        await it.since(NEXT_PRESS_MS);
        await it.tap(spot);
        await wait(700);
        same(await it.seen(), twice, 'after two taps');
      }
    };
    CASES[`${at}: a double click of a mouse closes two things`] = {
      size,
      path,
      run: async (it) => {
        await ready(it);
        const [x, y] = await it.rests(button);
        await it.page.mouse.click(x, y);
        await it.since(CLEAR_MS);
        await it.page.mouse.click(x, y);
        await wait(700);
        same(await it.seen(), twice, 'after two clicks');
      }
    };
  }
for (const size of SIZES)
  CASES[`${size.width} px, x of a chat: a second tap still down when the chat has gone does nothing`] = {
    size,
    engines: ['chromium'],
    run: async (it) => {
      const { ready, button, after } = PLACES['x of a chat'];
      await ready(it);
      const spot = await it.rests(button);
      await it.tap(spot);
      await it.since(150);
      await it.finger(spot);
      const gap = await it.gap();
      if (gap >= 200) throw late(`the second tap came ${Math.round(gap)} ms after the first`);
      await wait(700);
      same(await it.seen(), after, `after two taps ${Math.round(gap)} ms apart`);
    }
  };
const rowUnder = (it, spot) => it.page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('#notifications-list li')?.textContent ?? '', spot);
const rowOpened = async (it, row) => {
  if (!row) throw new Error('no notification is under the finger');
  await wait(900);
  const { bell, account: still, ...rest } = await it.seen();
  if (bell) throw new Error(`the row did not open: ${JSON.stringify({ bell, account: still, ...rest })}`);
};
for (const size of SIZES) {
  for (const ms of STEPS)
    CASES[`${size.width} px, notifications of the account page: a tap ${ms} ms after a drag of the list opens the row`] = {
      size,
      engines: ['chromium'],
      run: async (it) => {
        await account(it);
        const spot = await it.middle('#drawer-notifications');
        await it.tap(spot);
        await it.since(ms);
        await it.drag(spot, [0, -60], undefined, HOLD_MS);
        const first = await it.gap();
        await it.since(ms);
        const row = await rowUnder(it, spot);
        await it.tap(spot);
        const second = await it.gap();
        if (Math.max(first, second) >= LATE_MS) throw late(`the steps came ${Math.round(first)} and ${Math.round(second)} ms apart`);
        await rowOpened(it, row);
      }
    };
  CASES[`${size.width} px, notifications of the account page: a tap when a flick of the list has stopped opens the row`] = {
    size,
    engines: ['chromium'],
    run: async (it) => {
      await account(it);
      const spot = await it.middle('#drawer-notifications');
      await it.tap(spot);
      await it.page.locator('#notifications-list').waitFor();
      await it.still();
      await it.drag(spot, [0, -60]);
      await it.still();
      const top = await it.page.locator('#notifications-list').evaluate((list) => list.scrollTop);
      if (top <= 0) throw new Error('the flick did not move the list');
      const row = await rowUnder(it, spot);
      await it.tap(spot);
      await rowOpened(it, row);
    }
  };
  CASES[`${size.width} px, the account page swiped shut: a tap where the swipe began answers`] = {
    size,
    engines: ['chromium'],
    run: async (it) => {
      const tab = '#home-tab-2';
      const spot = await it.middle(tab);
      await account(it);
      await it.drag(spot, [size.width - 10 - spot[0], 0], [0.5, 1]);
      await it.page.waitForFunction(([x, y, on]) => document.elementFromPoint(x, y)?.closest(on), [...spot, tab], { polling: 5 });
      await it.tap(spot);
      const gap = await it.gap();
      if (gap >= LATE_MS) throw late(`the tap came ${Math.round(gap)} ms after the swipe began`);
      await wait(700);
      same(await it.seen(), { path: '/' }, 'after the swipe');
      same(await it.page.locator(tab).getAttribute('aria-selected'), 'true', `the tab tapped ${Math.round(gap)} ms after the swipe began`);
    }
  };
}

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).filter(([name, { engines }]) => ONLY.test(name) && (!engines || engines.includes(engine)));
    if (!jobs.length) failed += 1;
    const judge = async ([name, { run, ...how }]) => {
      for (let tries = 1; ; tries += 1) {
        let it;
        try {
          it = await open(browser, engine, how);
          await run(it);
          console.log(`PASS  ${engine}: ${name}`);
          return null;
        } catch (e) {
          if (e.late && tries < TRIES) continue;
          if (e.late) return e.message;
          failed += 1;
          console.log(`FAIL  ${engine}: ${name}: ${e.message.split('\n')[0]}`);
          if (SHOTS) await it?.page.screenshot({ path: `${SHOTS}/${engine}-${name.replace(/\W+/g, '-').slice(0, 80)}.png` });
          return null;
        } finally {
          await it?.context.close();
        }
      }
    };
    const alone = [];
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) if (await judge(job)) alone.push(job);
      })
    );
    for (const job of alone) {
      console.log(`NOTE  ${engine}: ${job[0]}: too slow to judge in ${TRIES} tries beside the others, tried again alone`);
      const why = await judge(job);
      if (!why) continue;
      failed += 1;
      console.log(`FAIL  ${engine}: ${job[0]}: too slow to judge in ${TRIES} more tries alone: ${why}`);
    }
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
