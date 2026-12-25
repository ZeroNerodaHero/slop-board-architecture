const http = require('node:http');
const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const NOW = Date.now();
const WORD = 'converting...';
const VIDEO = { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('a video no browser can play') };
const SAVED = { id: '00000002-0000-4000-8000-000000000000', poster: '00000003-0000-4000-8000-000000000000', duration_ms: 1000 };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (ok, what) => {
  for (let i = 0; i < 300 && !ok(); i += 1) await wait(50);
  expect(ok(), what);
};

const group = {
  name: 'slop', slug: 'slop', title: 'slop', tag: 100, badge: 'slop', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'mira', created_at: 1, score: 1,
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false }], muted: []
};
const members = ['mira', 'otto'].map((name) => ({ name, owner: name === 'mira', avatar: null, joined: 1, roles: [], timeout: null }));
const room = { ...group, owner: false, owner_role: 'owner', perms: {}, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const mira = { name: 'mira', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3, following: true };
const line = { id: 100, from: 'mira', to: 'otto', text: 'hello', at: NOW - 60000, images: [] };
const ANSWERS = {
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'otto', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/config/turnstile': { enabled: false, siteKey: null },
  '/api/notifications': { settings: {}, items: [] },
  '/api/boards': { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW },
  '/api/groups': [group],
  '/api/groups/slop': room,
  '/api/groups/slop/messages': { general: [{ id: 'k1', from: 'mira', text: 'hello', verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW - 60000, images: [], channel: 'general', reactions: [] }] },
  '/api/groups/slop/members': members,
  '/api/groups/slop/emotes': { emotes: [], max: 50, manage: false },
  '/api/users/mira': mira,
  '/api/users/mira/about-blocks': { blocks: [], cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } },
  '/api/following': [{ ...mira, followed_at: '2026-12-02T00:00:00Z', mutual: true }],
  '/api/dms': [{ id: 'd1', name: 'mira', verified: true, avatar: null, bio: '', presence: 'online', last: line, unread: 0 }],
  '/api/dm/mira': { name: 'mira', friends: true, lines: [line] }
};

async function standIn(cuts) {
  const seen = { uploads: [], left: 0, messages: [], finish: null };
  const server = http.createServer((req, res) => {
    const path = new URL(req.url, BASE).pathname;
    const parts = [];
    req.on('data', (part) => parts.push(part));
    req.on('end', async () => {
      const say = (body, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (path === '/api/chat-videos') {
        seen.uploads.push(Buffer.concat(parts).toString());
        const nth = seen.uploads.length;
        res.on('close', () => {
          if (nth > cuts && !res.writableEnded) seen.left += 1;
        });
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'x-late': '1' });
        res.write(' ');
        await wait(700);
        if (nth <= cuts) return req.socket.destroy();
        seen.finish = () => res.end(`${JSON.stringify({ status: 200, type: 'application/json' })}\n${JSON.stringify(SAVED)}`);
        return undefined;
      }
      if (path === '/api/dm/mira' && req.method === 'POST') {
        const sent = JSON.parse(Buffer.concat(parts));
        seen.messages.push(sent.video);
        return say({ ...line, id: 101, from: 'otto', to: 'mira', text: '', at: Date.now(), video: SAVED }, 201);
      }
      if (/^\/(api|chat|rt)(\/|$)/.test(path)) return say(ANSWERS[path] ?? null, path in ANSWERS ? 200 : 404);
      const page = await fetch(BASE + req.url, { headers: { accept: req.headers.accept ?? '*/*' } });
      return res.writeHead(page.status, { 'content-type': page.headers.get('content-type') ?? '' }).end(Buffer.from(await page.arrayBuffer()));
    });
  });
  await new Promise((up) => server.listen(0, '127.0.0.1', up));
  return { seen, server, url: `http://127.0.0.1:${server.address().port}` };
}

const PLACES = {
  'group chat': { path: '/groups/slop', box: 'chat' },
  'direct message': { path: '/profile/mira', box: 'friend-chat' }
};

async function open(browser, { path, box }, cuts) {
  const { seen, server, url } = await standIn(cuts);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
  });
  await context.route((to) => to.origin !== url, (route) => route.fulfill({ status: 404, body: '' }));
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, rid, topics = [], video } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
      if (type !== 'say') return;
      seen.messages.push(video);
      socket.send(JSON.stringify({ type: 'ack', rid, id: `k${seen.messages.length + 1}`, text: '' }));
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(url + path, { waitUntil: 'load' });
  if (box === 'friend-chat') await page.locator('#profile-message').evaluate((button) => button.click());
  await page.locator(`#${box}-picture`).waitFor();
  await wait(500);
  await page.setInputFiles(`#${box}-picture-file`, VIDEO);
  await page.locator(`#${box}-picture-panel [role="status"]`, { hasText: WORD }).waitFor();
  await page.evaluate((panel) => {
    window.said = [];
    const look = () => {
      const now = document.querySelector(`${panel} [role="status"]`)?.textContent ?? '';
      if (window.said.at(-1) !== now) window.said.push(now);
      requestAnimationFrame(look);
    };
    look();
  }, `#${box}-picture-panel`);
  const close = async () => {
    await context.close();
    server.closeAllConnections();
    server.close();
  };
  return { page, seen, close, box };
}

const CASES = {
  'a video cut short goes up once more and is posted once': [1, async ({ page, seen, box }) => {
    await page.focus(`#${box}-text`);
    await page.keyboard.press('Enter');
    await until(() => seen.finish, `${seen.uploads.length} uploads after the cut, not 2`);
    await wait(500);
    const said = await page.evaluate(() => window.said);
    expect(said.join() === WORD, `the box said ${said.join(', then ')}`);
    expect(seen.messages.length === 0, 'it was posted before the video was there');
    seen.finish();
    await until(() => seen.messages.length > 0, 'nothing was posted');
    await wait(1500);
    expect(seen.uploads.length === 2 && seen.uploads[0] === VIDEO.buffer.toString() && seen.uploads[1] === seen.uploads[0], `${seen.uploads.length} uploads`);
    expect(seen.messages.join() === SAVED.id, `posted ${seen.messages.join()}`);
  }],
  'a video cut short twice says so and waits for retry': [2, async ({ page, seen, box }) => {
    await page.locator(`#${box}-picture-panel [data-status="error"]`).waitFor();
    await wait(1500);
    expect(seen.uploads.length === 2, `${seen.uploads.length} uploads, not 2`);
    expect(seen.messages.length === 0, 'something was posted');
  }],
  'a video taken out during the second try stops it': [1, async ({ page, seen, box }) => {
    await until(() => seen.finish, `${seen.uploads.length} uploads after the cut, not 2`);
    await page.locator(`#${box}-picture-panel [data-attach-remove]`).first().evaluate((button) => button.click());
    await until(() => seen.left === 1, 'the second try went on');
    await wait(1000);
    expect(seen.uploads.length === 2 && seen.messages.length === 0, `${seen.uploads.length} uploads, ${seen.messages.length} messages`);
  }]
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const runs = Object.entries(PLACES).flatMap(([where, place]) => Object.entries(CASES).map(([what, [cuts, check]]) => ({ name: `${engine}, ${where}: ${what}`, place, cuts, check })));
    await Promise.all(runs.filter(({ name }) => ONLY.test(name)).map(async ({ name, place, cuts, check }) => {
      let at;
      try {
        at = await open(browser, place, cuts);
        await check(at);
        console.log(`PASS  ${name}`);
      } catch (e) {
        failed += 1;
        console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`);
      } finally {
        await at?.close();
      }
    }));
    await browser.close();
  }
  console.log(failed ? `\n${failed} failed` : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
