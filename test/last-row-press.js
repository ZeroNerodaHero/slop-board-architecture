const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const SHOTS = process.env.SHOTS || '';
const TRIES = 5;
const ONE_PRESS_MS = 500;
const NEXT_PRESS_MS = 560;
const NOW = Date.now();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const person = (name) => ({ name, bio: '', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true });
const PALS = ['pal0', 'pal1', 'pal2', 'pal3', 'pal4', 'pal5', 'pal6', 'pal7'];
const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const memberOf = (name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null });
const GROUP = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 4, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const SHIELD = { id: 's1', epoch: 1, rotate_since: null, keeper: true, keepers: ['ann'], pending_count: 0 };
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 40, images: 0, archived: 0, category: 'main', postMax: 2000 };
const threadOf = (n) => ({ slug: `t${n}`, board: 'random', subject: `thread ${n}`, opNum: 1, opName: null, createdAt: NOW - n * 60000, bumpedAt: NOW - n * 60000, lastPostAt: NOW - n * 60000, replies: 7, images: 0, views: 12, sticky: false, sunk: false, archived: false, closed: false, excerpt: `words ${n}`, opText: `words ${n}`, thumb: null, video: false, last: [] });

function site({ asks = 1, sealed = false } = {}) {
  const left = {
    asks: ['ask1', 'ask2', 'ask3'].slice(0, asks),
    requests: ['kid0', 'kid1', 'kid2'],
    invites: ['code0', 'code1', 'code2'],
    timeouts: ['pal1', 'pal2', 'pal3'],
    members: ['ann', 'pal1', 'pal2', 'pal3']
  };
  const drop = (list, one) => {
    left[list] = left[list].filter((name) => name !== one);
    return { ok: true };
  };
  const answer = (method, p, body) => {
    const ask = p.match(/^\/api\/anon-requests\/(\w+)\/decline$/);
    if (ask) return drop('asks', ask[1]);
    const denied = p.match(/^\/api\/groups\/club\/join-requests\/(\w+)\/deny$/);
    if (denied) return drop('requests', denied[1]);
    const code = p.match(/^\/api\/groups\/club\/invites\/(\w+)$/);
    if (code && method === 'DELETE') return drop('invites', code[1]);
    const lifted = p.match(/^\/api\/groups\/club\/timeout\/(\w+)$/);
    if (lifted) return drop('timeouts', lifted[1]);
    if (p === '/api/groups/club/kick') return drop('members', body.name);
    if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
    if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
    if (p === '/api/following') return PALS.map(person);
    if (p === '/api/anon-requests') return { requests: left.asks.map((id, n) => ({ id, board: 'random', slug: 'hello', postId: 7 + n, status: 'pending', incoming: true, from: { name: `kid${n}`, avatar: null, verified: true } })) };
    if (p === '/api/notifications/read') return { ok: true };
    if (p === '/api/notifications') {
      const row = (id, kind, name, text = '') => ({ id, kind, name, actor: name, verified: true, avatar: null, at: NOW - (100 - id) * 60000, read: false, text, session: null });
      return { settings: {}, items: [...left.asks.map((id, n) => row(20 - n, 'friend_ask', `kid${n}`, id)), row(10, 'follow', 'pal2')] };
    }
    if (p === '/api/groups/club') return { ...GROUP, owner: true, owner_role: 'owner', perms: PERMS, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: left.members.map(memberOf), roster_next: null, holders: {}, ban_count: 0, shield: sealed ? SHIELD : null, join: null };
    if (p === '/api/groups/club/messages') return { general: [] };
    if (p === '/api/groups/club/members') return { members: left.members.map(memberOf), next: null };
    if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
    if (p === '/api/groups/club/join-requests') return left.requests.map((name) => ({ name, avatar: null, requested_at: 1, invite: null, kid: 'k', note: '' }));
    if (p === '/api/groups/club/invites') return left.invites.map((one) => ({ code: one, url: `/i/${one}`, max_uses: null, uses: 0, auto_approve: false, expires_at: null, revoked: false, created_at: 1, created_by: 'ann' }));
    if (p === '/api/groups/club/timeouts') return { items: left.timeouts.map((name) => ({ name, avatar: null, until: Math.floor(NOW / 1000) + 3000, reason: '', by: 'ann', member: true, created_at: 1 })), next_cursor: null, total: left.timeouts.length };
    if (p === '/api/groups/club/bans') return { items: [], next_cursor: null, total: 0 };
    if (p.endsWith('/pins')) return { pins: [] };
    if (p === '/api/groups') return [GROUP];
    if (p === '/api/explore') return { yours: [GROUP], discover: [] };
    if (p === '/api/boards') return { boards: [BOARD], totals: BOARD, at: NOW };
    if (p === '/api/board-threads') return { boards: [{ slug: 'random', threads: Array.from({ length: 20 }, (_, n) => threadOf(n)), next: null }] };
    if (p === '/api/news' || p === '/api/feed') return { posts: [] };
    if (p === '/api/dms') return PALS.map((name, n) => ({ id: `d${n}`, name, verified: true, avatar: null, bio: '', presence: 'online', last: { id: n + 1, from: name, to: 'ann', text: `hello ${n}`, at: NOW - (n + 1) * 60000, images: [] }, unread: 0 }));
    const dm = p.match(/^\/api\/dm\/(\w+)$/);
    if (dm) return { name: dm[1], friends: true, lines: [] };
    const user = p.match(/^\/api\/users\/(\w+)$/);
    if (user) return { ...person(user[1]), followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
    if (p.endsWith('/about-blocks')) return { cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, blocks: [] };
    return null;
  };
  return { left, answer };
}

async function open(browser, engine, { phone = false, path = '/', ...own }) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(phone ? { ...device, viewport: { width: 390, height: 844 } } : { viewport: { width: 1280, height: 850 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    window.downs = [];
    window.addEventListener('pointerdown', (e) => window.downs.push(e.timeStamp), true);
  });
  const sockets = new Set();
  await context.routeWebSocket(/.*/, (socket) => {
    sockets.add(socket);
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const { left, answer } = site(own);
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const request = route.request();
    const p = new URL(request.url()).pathname;
    const body = answer(request.method(), p, request.postDataJSON());
    if (p === '/api/groups/club/kick') for (const socket of sockets) socket.send(JSON.stringify({ type: 'group', group: 'club', what: 'left', who: request.postDataJSON().name }));
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${path}`);
  await page.locator(phone ? '#user-drawer-open, #group-drawer-open' : '#user-panel').first().waitFor();
  await wait(500);

  const middle = async (selector) => {
    const box = await page.locator(selector).first().boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const press = async ([x, y], clickCount = 1) => {
    if (phone) return page.touchscreen.tap(x, y);
    await page.mouse.move(x, y);
    await page.mouse.down({ clickCount });
    await page.mouse.up({ clickCount });
  };
  const gap = () => page.evaluate(() => window.downs.at(-1) - window.downs.at(-2));
  const settled = async (ms) => page.waitForFunction((after) => performance.now() - window.downs.at(-1) >= after, ms);
  const gone = (selector) => page.locator(selector).first().waitFor({ state: 'detached' });
  const twice = async (selector, row) => {
    const spot = await middle(selector);
    await press(spot);
    if (row) await gone(row);
    await press(spot, 2);
    const ms = await gap();
    if (ms >= ONE_PRESS_MS) throw Object.assign(new Error(`the second press came ${Math.round(ms)} ms after the first`), { late: true });
    await wait(700);
  };
  const now = () =>
    page.evaluate(() => {
      const seen = (selector) => !!document.querySelector(selector)?.checkVisibility();
      return { path: location.pathname, chat: seen('#friend-chat-log'), chats: seen('#friend-chat-pick'), bell: seen('#notifications-panel'), manager: seen('#friend-manager'), manage: seen('#group-manage') };
    });
  return { context, page, left, middle, press, gap, settled, gone, twice, now };
}

const chats = async ({ page }) => {
  await page.locator('#user-drawer-open').tap();
  await page.locator('#friends-manage').tap();
  await page.locator('#friend-in-ask1-no').waitFor();
  await wait(600);
};
const bell = (phone) => async ({ page }) => {
  if (phone) {
    await page.locator('#user-drawer-open').tap();
    await page.locator('#notifications-new').tap();
  } else await page.locator('#notifications').click();
  await page.locator('#notification-20-no').waitFor();
  await wait(600);
};
const manager = async ({ page }) => {
  await page.evaluate(() => document.querySelector('#friends-manage').click());
  await page.locator('#friend-tab-incoming').click();
  await page.locator('#friend-in-ask1-no').waitFor();
  await wait(300);
};
const manage = (tab, phone) => async ({ page }) => {
  if (phone) {
    await page.locator('#group-drawer-open').tap();
    await page.locator('#group-drawer #group-manage-open').tap();
  } else await page.locator('#group-manage-open').click();
  await page.locator(`#manage-tab-${tab}`).click();
  await wait(600);
};

const LISTS = {
  members: { rows: 'ul#manage-members li:not([data-owner])', button: 'button[aria-label^="kick"]', list: 'members', left: 1 },
  requests: { rows: '#manage-requests li', button: 'button[id^="request-deny-"]', list: 'requests', left: 0, sealed: true },
  bans: { rows: '#bans-asks li', button: 'button[id^="request-deny-"]', list: 'requests', left: 0 },
  invites: { rows: '#manage-invites li', button: 'button[id^="invite-revoke-"]', list: 'invites', left: 0, sealed: true },
  timeouts: { rows: '[id^="timeout-pal"]', button: 'button[id^="timeouts-lift-"]', list: 'timeouts', left: 0 }
};
const PLACES = {
  'phone, chats': { phone: true, ready: chats, row: '#friend-in-ask1', button: '#friend-in-ask1-no', stays: 'chats' },
  'computer, bell': { ready: bell(false), row: '#notification-20', button: '#notification-20-no', stays: 'bell' },
  'phone, bell': { phone: true, ready: bell(true), row: '#notification-20', button: '#notification-20-no', stays: 'bell' },
  'computer, friends window': { ready: manager, row: '#friend-in-ask1', button: '#friend-in-ask1-no', stays: 'manager' }
};

const CASES = {};
for (const [name, { ready, row, button, ...at }] of Object.entries(PLACES)) {
  CASES[`${name}: a second press after the last request is declined reaches nothing under it`] = {
    ...at,
    run: async (it) => {
      await ready(it);
      const before = await it.now();
      same(before[at.stays], true, 'the list is open');
      await it.twice(button, row);
      same(it.left.asks, [], 'requests left');
      same(await it.now(), before, 'the page');
    }
  };
  CASES[`${name}: requests declined one after the other in one place all count`] = {
    ...at,
    asks: 3,
    run: async (it) => {
      await ready(it);
      const before = await it.now();
      for (const n of [0, 1, 2]) {
        const [id] = it.left.asks;
        await it.press(await it.middle(at.stays === 'bell' ? `#notification-${20 - n}-no` : `#friend-in-${id}-no`));
        await it.gone(at.stays === 'bell' ? `#notification-${20 - n}` : `#friend-in-${id}`);
        await it.settled(NEXT_PRESS_MS);
      }
      same(it.left.asks, [], 'requests left');
      same(await it.now(), before, 'the page');
    }
  };
}
CASES['phone, chats: a press on a chat further down right after the last request is declined opens it'] = {
  phone: true,
  run: async (it) => {
    await chats(it);
    await it.press(await it.middle('#friend-in-ask1-no'));
    await it.gone('#friend-in-ask1');
    await it.press(await it.middle('#friend-chat-pick-pal4'));
    const ms = await it.gap();
    if (ms >= ONE_PRESS_MS) throw Object.assign(new Error(`the press came ${Math.round(ms)} ms later`), { late: true });
    await it.page.locator('#friend-chat-log').waitFor();
    same((await it.now()).chat, true, 'the chat is open');
  }
};
CASES['phone, chats: a key right after the last request is declined opens a chat'] = {
  phone: true,
  run: async (it) => {
    await chats(it);
    await it.press(await it.middle('#friend-in-ask1-no'));
    await it.gone('#friend-in-ask1');
    await it.page.locator('#friend-chat-pick-pal0').focus();
    await it.page.keyboard.press('Enter');
    await it.page.locator('#friend-chat-log').waitFor();
  }
};
CASES['computer, bell: a press outside right after the last request is declined closes it'] = {
  run: async (it) => {
    await bell(false)(it);
    await it.press(await it.middle('#notification-20-no'));
    await it.gone('#notification-20');
    await it.press([640, 20]);
    const ms = await it.gap();
    if (ms >= ONE_PRESS_MS) throw Object.assign(new Error(`the press came ${Math.round(ms)} ms later`), { late: true });
    await wait(300);
    same((await it.now()).bell, false, 'the bell is open');
  }
};
for (const [tab, { rows, button, list, left, sealed }] of Object.entries(LISTS))
  for (const phone of [false, true])
    CASES[`${phone ? 'phone' : 'computer'}, group ${tab}: a double press takes one row, and every later press takes the next, the last one too`] = {
      phone,
      sealed,
      path: '/groups/club',
      run: async (it) => {
        await manage(tab, phone)(it);
        const first = `${rows} ${button}`;
        await it.page.locator(first).first().waitFor();
        const count = () => it.page.locator(rows).count();
        const before = await it.now();
        for (let kept = (await count()) - 1; kept >= 0; kept -= 1) {
          await it.twice(first);
          same([await count(), it.left[list].length], [kept, kept + left], 'rows on the page and at the server');
          same(await it.now(), before, 'the page');
          await it.settled(NEXT_PRESS_MS);
        }
      }
    };

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    if (!jobs.length) failed += 1;
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, { run, ...how }] = job;
          for (let left = TRIES; left > 0; left -= 1) {
            let it;
            try {
              it = await open(browser, engine, how);
              await run(it);
              console.log(`PASS  ${engine}: ${name}`);
              left = 0;
            } catch (e) {
              if (e.late && left > 1) continue;
              failed += 1;
              console.log(`FAIL  ${engine}: ${name}: ${e.message.split('\n')[0]}`);
              if (SHOTS) await it?.page.screenshot({ path: `${SHOTS}/${engine}-${name.replace(/\W+/g, '-').slice(0, 60)}.png` });
              left = 0;
            } finally {
              await it?.context.close();
            }
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
