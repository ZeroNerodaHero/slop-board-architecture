const http = require('node:http');
const playwright = require('./browser');
const BASE = new URL(process.env.BASE_URL || 'http://localhost:5173');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = 1765000000000;
const WORDS = 'half written words';
const GONE = /\/Notifications[-.][^/]*(js|tsx)$/;
const BOX = '#page [contenteditable="true"], #page textarea';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const until = async (want, read, what, ms = 8000) => {
  let now;
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    now = await read().catch(() => 'a page that loads');
    if (JSON.stringify(now) === JSON.stringify(want)) return;
  }
  same(now, want, what);
};
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const channels = ['general', 'plans'].map((name) => ({ name, about: '', home: name === 'general', can_delete: false, can_edit: true }));
const group = { name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 1, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [], channels };
const members = [{ name: 'ann', owner: true, avatar: null, joined: 1700000000000, roles: [], timeout: null }];
const room = { ...group, owner: true, owner_role: 'owner', perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const board = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000, category: 'talk' };
const post = { id: 1, text: 'first', at: NOW, op: true, images: [], audio: null, file: null, reply: null };
const friend = { name: 'pal1', bio: '', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true };
const ANSWERS = {
  '/api/groups/club/messages': { general: [], plans: [] },
  '/api/groups/club/members': { members, next: null },
  '/api/groups/club/emotes': { emotes: [], max: 50, manage: true },
  '/api/groups/club/pins': { pins: [] },
  '/api/groups': [group],
  '/api/explore': { yours: [group], discover: [] },
  '/api/following': [friend],
  '/api/anon-requests': { requests: [] },
  '/api/notifications': { settings: {}, items: [] },
  '/api/boards': { boards: [board], totals: board, at: NOW },
  '/api/board-threads': { boards: [{ slug: 'random', threads: [], next: null }] },
  '/api/boards/random/threads': { board, threads: [], next: null },
  '/api/boards/random/threads/hello': { board, thread: { id: 1, slug: 'hello', subject: 'hello', archived: false, closed: false, replies: 0, views: 1, posts: [post], hasMoreAfter: false } },
  '/api/me/board-filters': { words: [] },
  '/api/config/turnstile': { enabled: false, siteKey: null },
  '/api/news': { posts: [] },
  '/api/dms': [],
  '/api/dm/pal1': { name: 'pal1', friends: true, lines: [] }
};

async function site(isPublic) {
  const net = { who: 'ann', meFails: false, gone: false, slow: null, asked: false };
  const server = http.createServer(async (ask, reply) => {
    const { pathname } = new URL(ask.url, BASE);
    const json = (body, status = 200) => {
      reply.writeHead(status, { 'content-type': 'application/json' });
      reply.end(JSON.stringify(body));
    };
    if (pathname === '/api/client-events') net.asked = true;
    if (pathname === '/api/me') return net.meFails ? json({ error: 'busy' }, 503) : json(net.who ? { id: `id-${net.who}`, name: net.who, renamed_at: null, has_password: true, held: [], oauth_verified: true } : { id: null, name: null, renamed_at: null });
    if (pathname === '/api/groups/club') return json({ ...room, public: isPublic });
    if (pathname.endsWith('/mine')) return json({ postIds: [] });
    if (/^\/(api|chat|rt)\//.test(pathname)) return json(ANSWERS[pathname] ?? {}, ANSWERS[pathname] ? 200 : 404);
    if (net.gone && GONE.test(pathname)) {
      reply.writeHead(404, { 'cache-control': 'no-store' });
      return reply.end();
    }
    if (net.slow && /^\/assets\/index-[^/]*\.css$/.test(pathname)) {
      const { slow } = net;
      net.slow = null;
      await slow;
    }
    const on = http.request({ host: BASE.hostname, port: BASE.port || 80, path: ask.url, method: ask.method, headers: { ...ask.headers, host: BASE.host } }, (got) => {
      reply.writeHead(got.statusCode, got.headers);
      got.pipe(reply);
    });
    on.on('error', () => reply.destroy());
    ask.pipe(on);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  net.url = `http://127.0.0.1:${server.address().port}`;
  net.close = () => {
    server.closeAllConnections();
    server.close();
  };
  return net;
}

async function open(browser, engine, { wide, path = '/groups/club', isPublic = true }) {
  const net = await site(isPublic);
  const { defaultBrowserType, ...phone } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(wide ? { viewport: { width: 1280, height: 800 } } : { ...phone, viewport: { width: 390, height: 844 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    window.found = JSON.stringify([{ ...sessionStorage }, { ...localStorage }]);
  });
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((data) => {
      if (/"type":"hello"/.test(String(data))) socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(net.url + path);
  const at = { page, net, wide };
  at.type = async (words, box = BOX) => {
    await page.locator(box).first().click();
    await page.keyboard.type(words);
  };
  at.box = (box = BOX) => page.evaluate((sel) => ((el) => (el ? (el.value ?? el.innerText).trim() : null))(document.querySelector(sel)), box);
  at.outdated = async (change = () => undefined) => {
    await wait(700);
    await page.evaluate(() => void (window.here = true));
    net.gone = true;
    change();
    if (!wide && !(await page.locator('#drawer-notifications').count())) {
      await page.locator('#user-drawer-open').tap();
      await wait(500);
    }
    await page.evaluate((sel) => document.querySelector(sel).click(), wide ? '#notifications' : '#drawer-notifications');
    await at.reloaded();
  };
  at.reloaded = () => until(true, () => page.evaluate(() => window.here !== true && !!document.querySelector('#root *')), 'the page reloaded itself', 25000);
  at.crossed = (words = WORDS) => page.evaluate((text) => window.found.includes(text), words);
  at.stays = (words = WORDS) => page.evaluate((text) => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]).includes(text), words);
  at.close = async () => {
    await context.close();
    net.close();
  };
  return at;
}

const back = async (at) => {
  await at.type(WORDS);
  await at.outdated();
  await until(WORDS, () => at.box(), 'the words after the reload');
  same(await at.stays(), false, 'words left on the device');
  await at.page.reload();
  await until('', () => at.box(), 'the box after another reload');
  await wait(1000);
  same(await at.box(), '', 'the box a second later');
};
const nothingFor = (who) => async (at) => {
  await at.type(WORDS);
  await at.outdated(() => void (at.net.who = who));
  same(await at.crossed(), true, 'the words were kept for the reload');
  await wait(1500);
  same([(await at.box()) || '', await at.stays()], ['', false], 'the box and the device');
};
const neverWritten = (box, prepare) => async (at) => {
  await prepare?.(at);
  await at.type(WORDS, box);
  await at.outdated();
  await wait(1000);
  same([await at.crossed(), await at.stays()], [false, false], 'words on the device during and after the reload');
};

const comesBackAnd = (want) => async (at) => {
  const { page, net } = at;
  await page.evaluate(() => {
    history.pushState(null, '', '/groups/club');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await at.type(WORDS);
  await wait(700);
  let go;
  net.slow = new Promise((done) => void (go = done));
  net.gone = true;
  await page.evaluate(() => {
    window.here = true;
    const later = window.setTimeout;
    window.setTimeout = (run, ms, ...rest) => later(run, ms === 4000 ? 30000 : ms, ...rest);
    const payload = new TypeError(`Failed to fetch dynamically imported module: ${location.origin}/assets/Notifications-old.js`);
    window.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload }));
  });
  await until(true, async () => net.asked, 'the reload is on its way');
  await page.evaluate(() => history.back());
  await until(null, () => at.box(), 'the group is left');
  await wait(300);
  await page.evaluate(() => history.forward());
  await until(WORDS, () => at.box(), 'the box after coming back', 20000);
  await page.locator(BOX).first().click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await until('', () => at.box(), 'the emptied box');
  if (want) await at.type(want);
  same(await page.evaluate(() => window.here), true, 'the page before the reload');
  go();
  await at.reloaded();
  await wait(1000);
  same([await at.box(), await at.crossed(want || WORDS), await at.stays(want || WORDS)], [want, want !== '', false], 'the box and the device');
};

const CASES = {
  'words emptied after leaving and coming back': {
    wide: true,
    path: '/groups',
    run: comesBackAnd('')
  },
  'words typed again after leaving and coming back': { wide: true, path: '/groups', run: comesBackAnd('newer words') },
  'a group on a phone': { run: back },
  'a group on a computer': { wide: true, run: back },
  'another account after the reload': { wide: true, run: nothingFor('bob') },
  'logged out after the reload': { wide: true, run: nothingFor(null) },
  'the answer who is logged in comes late': {
    wide: true,
    run: async (at) => {
      await at.type(WORDS);
      await at.outdated(() => void (at.net.meFails = true));
      await wait(1000);
      at.net.meFails = false;
      await until(WORDS, () => at.box(), 'the words once the account is known');
      same(await at.stays(), false, 'words left on the device');
    }
  },
  'a members only group is never written': { wide: true, isPublic: false, run: neverWritten() },
  'a private message is never written': {
    run: neverWritten('#friend-chat [contenteditable="true"], #friend-chat textarea', async (at) => {
      await at.page.locator('#user-drawer-open').tap();
      await at.page.locator('#user-drawer [id="friend-pal1"]').tap();
    })
  },
  'a reply in a thread': {
    wide: true,
    path: '/board/random/hello',
    run: async (at) => {
      await at.type(WORDS, '#reply-text');
      await at.outdated();
      await until(WORDS, () => at.box('#reply-text'), 'the reply after the reload');
    }
  },
  'a new thread': {
    wide: true,
    path: '/board/random',
    run: async (at) => {
      const box = '#new-thread-dialog textarea';
      await at.page.locator('#board-new-thread').click();
      await at.type(WORDS, box);
      await at.outdated();
      same(await at.stays(), true, 'kept as a draft');
    }
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, how] = job;
          let at;
          try {
            at = await open(browser, engine, how);
            await how.run(at);
            console.log(`PASS  ${engine}: ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${name}: ${e.message.split('\n')[0]}`);
          } finally {
            await at?.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
