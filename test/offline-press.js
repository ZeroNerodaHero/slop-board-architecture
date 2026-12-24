const http = require('node:http');
const playwright = require('playwright');
const BASE = new URL(process.env.BASE_URL || 'http://localhost:5173');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS || '';
const NOW = Date.now();
const WORDS = 'half written words';
const BOX = '#page [contenteditable="true"], #page textarea';
const WARMED = /\/UserModal[-.][^/]*(js|tsx)$/;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const person = (name) => ({ name, bio: '', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true });
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const ANSWERS = {
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/following': ['pal1', 'pal2'].map(person),
  '/api/groups/club': room,
  '/api/groups/club/messages': { general: [] },
  '/api/groups/club/members': { members, next: null },
  '/api/groups/club/emotes': { emotes: [], max: 50, manage: true },
  '/api/groups/club/pins': { pins: [] },
  '/api/groups': [group],
  '/api/explore': { yours: [group], discover: [] },
  '/api/anon-requests': { requests: [] },
  '/api/notifications/read': { ok: true },
  '/api/notifications': { settings: {}, items: [{ id: 16, kind: 'follow', name: 'pal2', actor: 'pal2', verified: true, avatar: null, at: NOW - 60000, read: false, text: '', session: null }] },
  '/api/boards': { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW },
  '/api/news': { posts: [] },
  '/api/dms': [],
  '/api/dm/pal1': { name: 'pal1', friends: true, lines: [] },
  '/api/users/ann': { ...person('ann'), followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } },
  '/api/users/ann/about-blocks': { cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, blocks: [] },
  '/api/users/pal1': { ...person('pal1'), followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } }
};

async function site() {
  const net = { down: false, warmed: 'held' };
  const held = [];
  const sockets = new Set();
  const server = http.createServer((ask, reply) => {
    const { pathname } = new URL(ask.url, BASE);
    if (/^\/(api|chat|rt)\//.test(pathname)) {
      const body = ANSWERS[pathname];
      reply.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
      return reply.end(JSON.stringify(body ?? {}));
    }
    if (WARMED.test(pathname) && net.warmed === 'held') return held.push(reply);
    if (WARMED.test(pathname) && net.warmed === 'cut') return reply.destroy();
    const on = http.request({ host: BASE.hostname, port: BASE.port || 80, path: ask.url, method: ask.method, headers: { ...ask.headers, host: BASE.host } }, (got) => {
      reply.writeHead(got.statusCode, got.headers);
      got.pipe(reply);
    });
    on.on('error', () => reply.destroy());
    ask.pipe(on);
  });
  server.on('connection', (socket) => {
    if (net.down) return socket.destroy();
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  net.url = `http://127.0.0.1:${server.address().port}`;
  net.drop = () => {
    net.down = true;
    for (const socket of sockets) socket.destroy();
  };
  net.failHeld = () => {
    net.warmed = 'cut';
    for (const reply of held) reply.destroy();
  };
  net.close = () => {
    net.drop();
    server.close();
  };
  return net;
}

const says = (page, name) => page.evaluate((type) => dispatchEvent(new Event(type)), name);
const CUTS = {
  'the offline switch': {
    off: (page) => page.context().setOffline(true),
    on: (page) => page.context().setOffline(false)
  },
  'a server that drops connections': {
    off: async (page, net) => {
      net.drop();
      await says(page, 'offline');
    },
    on: async (page, net) => {
      net.down = false;
      await says(page, 'online');
    }
  },
  'both, back a second before the server': {
    off: async (page, net) => {
      net.drop();
      await page.context().setOffline(true);
    },
    on: async (page, net) => {
      await page.context().setOffline(false);
      await wait(1000);
      net.down = false;
    }
  }
};
const PARTS = {
  notifications: ['#drawer-notifications', '#notifications-panel'],
  settings: ['#settings', '#user-modal'],
  chat: ['#user-drawer [id="friend-pal1"]', '#friend-chat']
};
const LAYERS = { account: '[data-drawer-open]', notice: '#offline', ...Object.fromEntries(Object.entries(PARTS).map(([name, [, layer]]) => [name, layer])) };
const look = (page) =>
  page.evaluate(
    ([layers, box]) => {
      const words = document.querySelector(box);
      return { layers: Object.keys(layers).filter((name) => document.querySelector(layers[name])), words: words ? (words.value ?? words.innerText).trim() : null, same: window.here === true };
    },
    [LAYERS, BOX]
  );

async function type(page, net) {
  await page.goto(`${net.url}/groups/club`);
  await page.locator(BOX).first().click();
  await page.keyboard.type(WORDS);
}

async function link(page, net, cut, name) {
  net.warmed = 'open';
  await type(page, net);
  await page.locator('#user-drawer-open').tap();
  await page.locator('#settings').tap();
  await page.locator('#tab-profile').tap();
  await page.locator('#profile-about-me').waitFor();
  await wait(800);
  await page.evaluate(() => void (window.here = true));
  await cut.off(page, net);
  await page.locator('#profile-about-me').tap();
  await page.locator('#offline').waitFor();
  await wait(1200);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-off.png` });
  const kept = await look(page);
  same([kept.words, kept.same], [WORDS, true], 'offline');
  await cut.on(page, net);
  await page.waitForFunction(() => !document.querySelector('#offline') && !document.querySelector('#page') && !!document.querySelector('main'), undefined, { timeout: 9000 }).catch(() => undefined);
  await wait(500);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
  same(await page.evaluate(() => [location.pathname, !!document.querySelector('main'), !!document.querySelector('#page'), window.here === true]), ['/about-me/ann', true, false, true], 'back online');
}

async function press(page, net, part, cut, name) {
  await type(page, net);
  await page.locator('#user-drawer-open').tap();
  await page.locator('#groups-list-fold').waitFor();
  await wait(800);
  await page.evaluate(() => void (window.here = true));
  await cut.off(page, net);
  net.failHeld();
  await page.locator(PARTS[part][0]).tap();
  await page.locator('#offline').waitFor();
  await wait(1200);
  same(await look(page), { layers: ['account', 'notice'], words: WORDS, same: true }, 'offline');
  net.warmed = 'open';
  await cut.on(page, net);
  await page.locator(PARTS[part][1]).waitFor({ timeout: 9000 }).catch(() => undefined);
  await wait(1500);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
  same(await look(page), { layers: ['account', part], words: WORDS, same: true }, 'back online');
}

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CUTS)
      .flatMap(([when, cut], n) => [
        ...Object.keys(PARTS).map((part) => [`${part} pressed offline opens over the account sheet, no reload: ${when}`, (page, net) => press(page, net, part, cut, `${engine}-${part}-${n}`)]),
        [`a link to an about page keeps the page until it opens, no reload: ${when}`, (page, net) => link(page, net, cut, `${engine}-link-${n}`)]
      ])
      .filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, run] = job;
          const net = await site();
          const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
          const context = await browser.newContext({ ...device, viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
          try {
            await context.addInitScript(() => {
              delete window.SharedWorker;
              delete window.RTCPeerConnection;
            });
            await context.routeWebSocket(/.*/, (socket) => {
              socket.onMessage((data) => {
                if (/"type":"hello"/.test(String(data))) socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
              });
            });
            const page = await context.newPage();
            page.setDefaultTimeout(15000);
            await run(page, net);
            console.log(`PASS  ${engine}: ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${name}: ${e.message.split('\n')[0]}`);
          } finally {
            await context.close();
            net.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
