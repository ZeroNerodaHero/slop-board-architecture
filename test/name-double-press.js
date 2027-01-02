const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS || '';
const TRIES = 5;
const DOUBLE_MS = 500;
const GAP_MS = 120;
const LATER_MS = 700;
const NOW = Date.now();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const late = (what) => Object.assign(new Error(what), { late: true });
const SOCIALS = { layout: 'row', size: 'medium', links: [] };
const PALS = ['bob', 'cat'];
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 40, images: 0, archived: 0, category: 'main', postMax: 2000 };
const author = (name) => ({ name, avatar: null, verified: true, oauth_verified: false, has_page: true, groups: [] });
const postOf = (name) => (i) => ({ id: i + 1, text: `answer ${i} and a few more words`, at: NOW - 9e6 + i * 60000, op: i === 0, images: [], audio: null, file: null, reply: null, author: author(name) });
const memberOf = (name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null, has_page: true });
const members = ['ann', 'bob', 'cat', 'sam'].map(memberOf);
const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const GROUP = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 4, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const ROOM = { ...GROUP, owner: true, owner_role: 'owner', perms: PERMS, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const lineOf = (i) => ({ id: `m${10 + i}`, from: ['bob', 'sam'][i % 2], text: i === 9 ? 'hello @cat' : `words number ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW - 1e6 + i * 1000, images: [], channel: 'general', reactions: [], mentions: i === 9 ? ['cat'] : [] });
const block = { id: 'tttttttttt1', kind: 'text', col: 1, row: 1, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: 'words', html: '<p>words</p>', file: 0, bg: 0 };
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));

function site() {
  const added = new Set(PALS);
  const asks = [];
  const person = (name) => ({ name, bio: '', verified: true, avatar: null, presence: 'online', has_page: true });
  const answer = (method, p) => {
    const follow = method === 'POST' && p.match(/^\/api\/users\/(\w+)\/(follow|unfollow)$/);
    if (follow) {
      asks.push(`${follow[2]} ${follow[1]}`);
      if (follow[2] === 'unfollow') added.delete(follow[1]);
      else added.add(follow[1]);
      return { ok: true };
    }
    if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
    if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
    if (p === '/api/following') return [...added].map((name) => ({ ...person(name), followed_at: '2026-12-01T00:00:00Z', mutual: PALS.includes(name) }));
    if (p === '/api/notifications') return { settings: {}, items: [] };
    if (p === '/api/anon-requests') return { requests: [] };
    if (p === '/api/boards') return { boards: [BOARD], totals: BOARD, at: NOW };
    if (p === '/api/board-threads') return { boards: [] };
    const thread = p.match(/^\/api\/boards\/random\/threads\/(\w+)$/);
    if (thread) return { board: BOARD, thread: { id: 1, slug: thread[1], subject: 'a thread', archived: false, closed: false, replies: 39, images: 0, views: 3, posts: many(40, postOf(thread[1])), hasMoreAfter: false } };
    if (p.endsWith('/mine')) return { postIds: [] };
    if (p === '/api/groups') return [GROUP];
    if (p === '/api/explore') return { yours: [GROUP], discover: [] };
    if (p === '/api/groups/club') return ROOM;
    if (p === '/api/groups/club/messages') return { general: many(10, lineOf) };
    if (p === '/api/groups/club/members') return { members, next: null };
    if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
    if (p.endsWith('/pins')) return { pins: [] };
    if (p.endsWith('/before')) return { lines: [], next: null };
    if (p === '/api/news' || p === '/api/feed') return { posts: [] };
    if (p === '/api/dms') return PALS.map((name, n) => ({ id: `d${n}`, ...person(name), last: { id: n + 1, from: name, to: 'ann', text: 'hello', at: NOW, images: [] }, unread: 0 }));
    const dm = p.match(/^\/api\/dm\/(\w+)$/);
    if (dm) return { name: dm[1], friends: true, lines: [] };
    if (p.endsWith('/about-blocks')) return { cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: SOCIALS, blocks: [block] };
    const user = p.match(/^\/api\/users\/(\w+)$/);
    if (user) return { ...person(user[1]), following: added.has(user[1]), follows_you: PALS.includes(user[1]), followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: SOCIALS };
    return null;
  };
  return { asks, answer };
}

const POPUP = '#profile-popup';
const BUTTON = '#profile-popup-follow';

async function open(browser, engine, { phone = false, wide = 1280, path }) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(phone ? { ...device, viewport: { width: 390, height: 844 } } : { viewport: { width: wide, height: 800 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    window.downs = [];
    window.addEventListener('pointerdown', (e) => window.downs.push(e.timeStamp), true);
  });
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const { asks, answer } = site();
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const body = answer(route.request().method(), new URL(route.request().url()).pathname);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${path}`);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  const press = ([x, y], clickCount = 1) => {
    if (phone) return page.touchscreen.tap(x, y);
    return page.mouse.move(x, y).then(() => page.mouse.down({ clickCount })).then(() => page.mouse.up({ clickCount }));
  };
  const middle = async (selector) => {
    const box = await page.locator(selector).first().boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const since = (ms) => page.waitForFunction((after) => performance.now() - window.downs.at(-1) >= after, ms, { polling: 5 });
  const gap = () => page.evaluate(() => window.downs.at(-1) - window.downs.at(-2));
  const quick = async () => {
    const ms = await gap();
    if (ms >= DOUBLE_MS) throw late(`the second press came ${Math.round(ms)} ms after the first`);
  };
  const rest = async (selector) => {
    let was = '';
    for (let n = 0; n < 40; n += 1) {
      const now = String(await middle(selector));
      if (now === was) return now.split(',').map(Number);
      was = now;
      await wait(100);
    }
    throw new Error(`${selector} does not rest`);
  };
  const shut = async () => {
    await page.keyboard.press('Escape');
    await page.locator(POPUP).waitFor({ state: 'detached' });
    await wait(DOUBLE_MS + 100);
  };
  const now = () => page.evaluate((popup) => ({ path: location.pathname, popup: !!document.querySelector(popup), chat: !!document.querySelector('#friend-chat-log') }), POPUP);
  return { context, page, asks, press, middle, since, gap, quick, rest, shut, now };
}

const placeUnder = (page, opener, spot) =>
  page.evaluate(
    ([on, [x, y]]) => {
      const el = document.querySelector(on);
      el.style.cssText += ';position:fixed;z-index:9999;margin:0;left:0;top:0;display:block';
      const box = el.getBoundingClientRect();
      el.style.left = `${x - box.x - box.width / 2}px`;
      el.style.top = `${y - box.y - box.height / 2}px`;
      if (!el.contains(document.elementFromPoint(x, y))) throw new Error(`${on} is not under the pointer`);
    },
    [opener, spot]
  );

const scrollUnder = async (page, opener, [x, y]) => {
  const spot = await page.evaluate(
    ([on, left, top]) => {
      const all = [...document.querySelectorAll(on)];
      const middle = (el) => {
        const box = el.getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2];
      };
      for (const el of all) {
        const [, now] = middle(el);
        const scroller = [...document.querySelectorAll('*')].filter((one) => one.contains(el) && one.scrollHeight > one.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(one).overflowY)).pop() ?? document.scrollingElement;
        scroller.scrollTop += now - top;
        const at = middle(el);
        if (Math.abs(at[1] - top) < 2 && Math.abs(at[0] - left) < 85 && el.contains(document.elementFromPoint(...at))) return at;
      }
      return null;
    },
    [opener, x, y]
  );
  if (!spot) throw new Error('no name can stand under the button');
  await wait(600);
  return spot;
};

const ready = async (it, opener, control) => {
  await it.page.locator(opener).first().waitFor();
  await wait(700);
  const from = await it.rest(opener);
  await it.press(from);
  await it.page.locator(control).waitFor();
  const spot = await it.rest(control);
  await it.shut();
  return spot;
};

const CASES = {};
const SAM = { path: '/board/random/sam', who: 'sam', sends: 'follow sam' };
const BOB = { path: '/board/random/bob', who: 'bob', sends: 'unfollow bob' };
const NAMES = (who) => `main a[href="/profile/${who}"]:not([tabindex="-1"])`;

for (const [what, { path, who, sends }] of Object.entries({ 'a stranger': SAM, 'a friend': BOB })) {
  CASES[`a double click on the name of ${what} in a thread sends nothing, one press later does`] = {
    path,
    run: async (it) => {
      const spot = await scrollUnder(it.page, NAMES(who), await ready(it, NAMES(who), BUTTON));
      await it.press(spot);
      await it.since(GAP_MS);
      await it.press(spot, 2);
      await it.quick();
      await wait(600);
      same([await it.now(), it.asks], [{ path, popup: true, chat: false }, []], 'after the double click');
      await it.since(LATER_MS);
      await it.press(spot);
      await wait(400);
      same(it.asks, [sends], 'after one press later');
    }
  };
  CASES[`one press on the name of ${what} and one on the button ${LATER_MS} ms later sends it`] = {
    path,
    run: async (it) => {
      const spot = await scrollUnder(it.page, NAMES(who), await ready(it, NAMES(who), BUTTON));
      await it.press(spot);
      await it.since(LATER_MS);
      await it.press(spot);
      await wait(400);
      same(it.asks, [sends], 'sent');
    }
  };
}

const LINE = '#chat-lines [data-from="bob"][role=button]';
const CONTROLS = { 'the button': BUTTON, message: '#profile-popup-message', 'the link on the name': '#profile-popup-page', 'the link on the picture': '#profile-popup-face', 'the ×': '#profile-popup-close' };
const OPENERS = {
  'a name in a chat': { path: '/groups/club', opener: LINE, controls: CONTROLS },
  'a picture in a chat': { path: '/groups/club', opener: '#chat-lines [data-face-from="bob"]', controls: { 'the button': BUTTON } },
  'a mention in a chat': { path: '/groups/club', opener: '#chat-lines [data-mention="cat"] a', controls: { 'the button': BUTTON } },
  'a member of a group': { path: '/groups/club', opener: '#group-roster a[href="/profile/bob"]', controls: { 'the button': BUTTON } },
  'the picture of a profile': { path: '/profile/bob', opener: '#profile-picture', controls: { 'the button': BUTTON, message: '#profile-popup-message' } },
  'the name over a private chat': { path: '/', opener: '#friend-chat-profile', controls: { 'the button': BUTTON }, before: async (it) => {
    await it.page.locator('#friend-bob').waitFor({ state: 'attached' });
    await it.page.evaluate(() => document.querySelector('#friends-manage').click());
    await it.page.locator('#friend-row-bob-chat').click();
    await it.page.locator('#friend-chat-profile').waitFor();
  } }
};

for (const [name, { path, opener, controls, before }] of Object.entries(OPENERS))
  for (const [what, control] of Object.entries(controls))
    CASES[`${name}: the second press of a double click reaches nothing on ${what}`] = {
      path,
      run: async (it) => {
        await before?.(it);
        const spot = await ready(it, opener, control);
        const start = await it.now();
        await placeUnder(it.page, opener, spot);
        await it.press(spot);
        await it.since(GAP_MS);
        await it.press(spot, 2);
        await it.quick();
        await wait(600);
        same([await it.now(), it.asks], [{ ...start, popup: true }, []], 'after the double click');
      }
    };

const BESIDE = {
  'a member of a group at 1280': { wide: 1280, opener: '#group-roster a[href="/profile/bob"]' },
  'a name in a chat at 1920': { wide: 1920, opener: LINE }
};
for (const [name, { wide, opener }] of Object.entries(BESIDE)) {
  const onDark = async (it) => {
    await ready(it, opener, BUTTON);
    const spot = await it.rest(opener);
    await it.press(spot);
    await it.page.locator(BUTTON).waitFor();
    const dark = await it.page.evaluate(([popup, [x, y]]) => document.elementFromPoint(x, y) === document.querySelector(popup), [POPUP, spot]);
    same(dark, true, 'the name stands on the dark area');
    return spot;
  };
  CASES[`${name}, beside the window: a double click leaves it open, a press on the dark area ${LATER_MS} ms later closes it`] = {
    wide,
    path: '/groups/club',
    run: async (it) => {
      const spot = await onDark(it);
      const start = await it.now();
      await it.since(GAP_MS);
      await it.press(spot, 2);
      await it.quick();
      await wait(600);
      same([await it.now(), it.asks], [start, []], 'after the double click');
      await it.since(LATER_MS);
      await it.press(spot);
      await it.page.locator(POPUP).waitFor({ state: 'detached' });
    }
  };
  CASES[`${name}, beside the window: a quick press on the dark area in another place closes it`] = {
    wide,
    path: '/groups/club',
    run: async (it) => {
      const [x, y] = await onDark(it);
      await it.press([x, y + 100]);
      await it.quick();
      await it.page.locator(POPUP).waitFor({ state: 'detached' });
    }
  };
}

CASES['a quick press in another place of the window is heard'] = {
  path: '/groups/club',
  run: async (it) => {
    const spot = await ready(it, LINE, '#profile-popup-close');
    await it.press(await it.middle(LINE));
    await it.page.locator('#profile-popup-close').waitFor();
    await it.press(spot);
    await it.quick();
    await it.page.locator(POPUP).waitFor({ state: 'detached' });
  }
};
CASES['opened by a key right after a press in the same place: the button is heard'] = {
  path: '/groups/club',
  run: async (it) => {
    const spot = await ready(it, LINE, BUTTON);
    await it.page.locator(LINE).first().focus();
    await it.page.mouse.move(...spot);
    await it.page.mouse.down();
    await it.page.mouse.up();
    await it.page.locator(LINE).first().press('Enter');
    await it.page.locator(BUTTON).waitFor();
    await it.press(spot);
    await it.quick();
    await wait(400);
    same(it.asks, ['unfollow bob'], 'sent');
  }
};
CASES['enter on the button right after a press opened the window is heard'] = {
  path: '/groups/club',
  run: async (it) => {
    await ready(it, LINE, BUTTON);
    await it.press(await it.middle(LINE));
    await it.page.locator(BUTTON).press('Enter');
    await wait(400);
    same(it.asks, ['unfollow bob'], 'sent');
  }
};
for (const [what, control] of Object.entries({ 'the button': BUTTON, message: '#profile-popup-message' }))
  CASES[`phone: two quick taps on a name in a chat reach nothing on ${what}, a later tap does`] = {
    phone: true,
    path: '/groups/club',
    run: async (it) => {
      const spot = await ready(it, LINE, control);
      await placeUnder(it.page, LINE, spot);
      await it.press(spot);
      await it.since(GAP_MS);
      await it.press(spot);
      await it.quick();
      await wait(600);
      same([(await it.now()).popup, (await it.now()).chat, it.asks], [true, false, []], 'after two taps');
      await it.since(LATER_MS);
      await it.press(spot);
      await wait(600);
      same([(await it.now()).chat, it.asks], control === BUTTON ? [false, ['unfollow bob']] : [true, []], 'after a later tap');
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
              if (SHOTS) await it?.page.screenshot({ path: `${SHOTS}/${engine}-${name.replace(/\W+/g, '-').slice(0, 90)}.png` });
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
