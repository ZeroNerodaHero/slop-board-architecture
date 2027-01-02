const http = require('node:http');
const { stripVTControlCharacters } = require('node:util');
const playwright = require('./browser');
const CLIP = require('./clip');
const BASE = new URL(process.env.BASE_URL || 'http://localhost:5173');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.parse('2026-12-20T12:00:00Z');
const UPRIGHT = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
const VIEW = '#chat-picture-view';
const VIDEO = '#chat-video-view';
const TURNS = { upright: [UPRIGHT, SIDEWAYS], 'on its side': [SIDEWAYS, UPRIGHT] };
const COLORS = ['#c65', '#5a8', '#58c', '#a6c', '#ca4', '#4aa'];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)} instead of ${JSON.stringify(want)}`);
};
const until = async (ready, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(25)) if (await ready()) return;
  throw new Error(`never: ${what}`);
};
const middleOf = (buttons) =>
  buttons.map((button) => {
    const { left, top, width, height } = button.getBoundingClientRect();
    const [x, y] = [left + width / 2, top + height / 2];
    const over = document.elementFromPoint(x, y);
    const what = !over ? 'nothing' : button.contains(over) ? 'the button itself' : over.outerHTML.slice(0, 300);
    return `at ${Math.round(x)}, ${Math.round(y)}, the middle of a button of ${Math.round(width)} by ${Math.round(height)} in a window of ${innerWidth} by ${innerHeight}, stands ${what}`;
  });
const click = (button) =>
  button.click().catch(async (e) => {
    const seen = await Promise.race([button.evaluateAll(middleOf), wait(5000).then(() => ['the page does not say what stands there'])]).catch((no) => [no.message]);
    throw new Error([e.message.trimEnd(), ...(seen.length ? seen : ['there is no such button'])].join('\n'));
  });
const picture = (name) => {
  const n = Number(name.match(/\d+/)?.[0] ?? 0);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="${COLORS[n % COLORS.length]}"/><circle cx="480" cy="270" r="150" fill="#fff" opacity=".8"/><rect x="60" y="420" width="840" height="60" fill="#fff" opacity=".4"/></svg>`;
};

const PICTURE = 16;
const ROW = 20;
const CLIPPED = 24;
const COUNT = 40;
const ROW_IDS = ['row0', 'row1', 'row2', 'row3', 'row4'];
const sent = { id: 'clip', poster: 'pic9', duration_ms: 6000, width: 640, height: 360, bytes: CLIP.length };
const media = (n) => {
  const images = n === PICTURE ? ['pic1'] : n === ROW ? ROW_IDS : [];
  return { images, sizes: Object.fromEntries(images.map((id) => [id, [960, 540]])), video: n === CLIPPED ? sent : null };
};
const words = (n) => `words number ${n}`;
const roomLine = (n) => ({ id: `${1000 + n}-0`, channel: 'general', from: n % 2 ? 'fo3' : 'pal1', text: words(n), at: NOW + n * 60000, verified: true, oauth_verified: false, groups: [], avatar: null, reactions: [], ...media(n) });
const dmLine = (n) => ({ id: 1000 + n, from: n % 3 ? 'fo3' : 'ann', to: n % 3 ? 'ann' : 'fo3', text: words(n), at: NOW + n * 60000, reply: null, ...media(n) });
const lines = (of) => Array.from({ length: COUNT }, (_, n) => of(n));

const person = { name: 'fo3', bio: '', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true, followed_at: '2026-12-01T00:00:00Z', mutual: true };
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 3, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'fo3', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms: { kick: true, ban: true, channels: true }, roles: [], favorite: false, tab_title: null, pins: { general: [`${1000 + PICTURE}-0`] }, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const board = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 1, posts: 12, images: 1, archived: 0, category: 'main', postMax: 2000 };
const post = (id) => ({ id, text: `post ${id}`, at: NOW + id * 1000, op: id === 1, images: id === 1 || id === 2 ? [{ id: `post${id}`, src: `/api/chat-images/post${id}`, aspect: 16 / 9 }] : [], audio: null, file: null, reply: null });
const card = { slug: 'one', board: 'tech', subject: 'a thread', opNum: 1, createdAt: NOW, bumpedAt: NOW, replies: 11, images: 2, views: 3, sticky: false, closed: false, excerpt: 'post 1', thumb: '/api/chat-images/post1' };

function answer(p) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p.endsWith('/rt/ticket')) return { ticket: 'a'.repeat(32), ttl: 30 };
  if (p === '/api/groups') return [group];
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: lines(roomLine) };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: [{ ...roomLine(PICTURE), pinned_by: 'ann', pinned_at: NOW }] };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/following') return [person];
  if (p === '/api/dms') return [{ ...person, id: 'd1', last: dmLine(COUNT - 1), unread: 0 }];
  if (p === '/api/dm/fo3') return { name: 'fo3', friends: true, lines: lines(dmLine) };
  if (p === '/api/boards') return { boards: [board], totals: board, at: NOW };
  if (p === '/api/boards/tech/threads') return { board, threads: [card], next: null };
  if (p === '/api/boards/tech/threads/one') return { board, thread: { subject: 'a thread', archived: false, closed: false, posts: Array.from({ length: 12 }, (_, i) => post(i + 1)), hasMoreAfter: false } };
  if (p === '/api/board-threads') return { boards: [{ slug: 'tech', threads: [card], next: null }] };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/me/board-filters') return { words: [] };
  if (p === '/api/explore') return { yours: [group], discover: [], groups_per_owner: 3 };
  if (p === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/people') return [];
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  return undefined;
}

async function site() {
  const net = { clips: 0 };
  const server = http.createServer((ask, reply) => {
    const { pathname } = new URL(ask.url, BASE);
    if (pathname.startsWith('/api/chat-videos/')) {
      const [, from = 0, to = CLIP.length - 1] = /bytes=(\d+)-(\d+)?/.exec(ask.headers.range || '') ?? [];
      net.clips += 1;
      const part = CLIP.subarray(Number(from), Number(to) + 1);
      reply.writeHead(ask.headers.range ? 206 : 200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': part.length, 'content-range': `bytes ${from}-${Number(from) + part.length - 1}/${CLIP.length}` });
      return reply.end(part);
    }
    if (pathname.startsWith('/api/chat-images/') || pathname.startsWith('/api/thumb')) return reply.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=600' }).end(picture(pathname));
    if (/^\/(api|chat|rt)\//.test(pathname)) {
      const body = answer(pathname);
      return reply.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(body ?? {}));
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

async function open(browser, net, size, path) {
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('boards:view', 'list');
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: 'dark' }));
  });
  const sockets = [];
  await context.routeWebSocket(/.*/, (ws) => {
    sockets.push(ws);
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => e.message.includes('access control checks') || errors.push(e.message));
  await page.goto(`${net.url}/people`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForFunction(() => document.querySelector('main, #page'));
  await page.evaluate((to) => {
    history.pushState({}, '', to);
    dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, path);
  return { page, context, errors, net, tell: (frame) => sockets.at(-1).send(JSON.stringify(frame)) };
}

const GROUP = {
  path: '/groups/club',
  log: '#chat-lines',
  scroller: '#chat-lines [data-virtuoso-scroller]',
  chat: '#chat',
  id: (n) => `${1000 + n}-0`,
  enter: async ({ page }) => page.locator('#chat-lines [data-id]').first().waitFor(),
  remove: (at, n) => at.tell({ type: 'delete', topic: 'chat:club/general', id: `${1000 + n}-0` })
};
const PRIVATE = {
  path: '/boards',
  log: '#friend-chat-log',
  scroller: '#friend-chat-log',
  chat: '#friend-chat',
  id: (n) => `${1000 + n}`,
  enter: async ({ page }) => {
    if (page.viewportSize().width < 768) {
      await click(page.locator('#user-drawer-open'));
      await click(page.locator('#friend-fo3'));
    } else {
      await page.locator('#friend-fo3').hover();
      await click(page.locator('#friend-chat-fo3'));
    }
    await page.locator('#friend-chat-log [data-id]').first().waitFor();
  },
  remove: (at, n) => at.tell({ type: 'dm_delete', id: 1000 + n, from: 'fo3', to: 'ann' })
};
const PLACES = { 'a group channel': GROUP, 'a private chat': PRIVATE };

const isUp = (page) => page.evaluate((view) => document.querySelector(view)?.matches('dialog:modal') === true, VIEW);
const turn = async (page, size) => {
  await page.setViewportSize(size);
  await page.waitForFunction(([wide, side]) => innerWidth === wide && !!document.querySelector('#user-panel') === side, [size.width, size.width >= 768]);
  await wait(400);
};
const place = (page, where) =>
  page.evaluate(([scroller]) => {
    const el = document.querySelector(scroller);
    const box = el.getBoundingClientRect();
    return [...el.querySelectorAll('[data-id]')].filter((row) => row.getBoundingClientRect().bottom > box.top + 2 && row.getBoundingClientRect().top < box.bottom - 2).map((row) => row.dataset.id);
  }, [where.scroller]);
const keeps = async (page, where, first, what) => {
  await until(async () => (await place(page, where))[0] === first, `${what} the chat begins at ${first}`, 3000).catch(async (e) => {
    throw new Error(`${e.message}, it is at ${(await place(page, where))[0]}`);
  });
};
const readBack = async (page, where, n) => {
  await page.locator(where.scroller).hover({ position: { x: 20, y: 60 }, force: true });
  const top = () =>
    page.evaluate(
      ([scroller, id]) => {
        const el = document.querySelector(scroller);
        const row = el.querySelector(`[data-id="${id}"]`);
        return row ? row.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
      },
      [where.scroller, where.id(n)]
    );
  let at = null;
  for (let i = 0; i < 60; i += 1) {
    at = await top();
    if (at !== null && at > 5 && at < 70) {
      await wait(500);
      at = await top();
      if (at !== null && at >= 0 && at <= 90) return;
    }
    await page.mouse.wheel(0, at === null ? -300 : Math.max(-300, Math.min(300, at - 40)));
    await wait(80);
  }
  throw new Error(`line ${n} was not reached, it is at ${at}`);
};
const press = async (page, where, n, nth = 0) => {
  const button = page.locator(`${where.log} [data-id="${where.id(n)}"]`).locator('button[aria-label^="open image"], button[aria-label^="play video"]').nth(nth);
  await click(button);
  await page.locator(VIEW).waitFor();
  await until(() => isUp(page), 'the picture opens');
};
const src = (page) => page.evaluate((view) => document.querySelector(`${view} [data-media-picture]`)?.getAttribute('src')?.split('/').pop().split('?')[0] ?? null, VIEW);
const label = (page) => page.evaluate((view) => document.querySelector(view)?.getAttribute('aria-label') ?? null, VIEW);
const tag = (page, selector) =>
  page.evaluate((selector) => {
    document.querySelector(selector).marked = true;
  }, selector);
const isTagged = (page, selector) => page.evaluate((selector) => document.querySelector(selector)?.marked === true, selector);
const shuts = async (page, where) => {
  await until(async () => (await page.locator(VIEW).count()) === 0, 'the picture closes');
  await wait(350);
  same(await page.locator(VIEW).count(), 0, 'pictures open after a close');
  if (where) same(await page.locator(where.chat).count(), 1, 'the chat under it');
};
const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name.replace(/\W+/g, '-')}.png` });
};
const steps = (page) => page.evaluate(() => ({ path: location.pathname, sheet: !!history.state?.mobileSheet }));
const back = async (page) => {
  await page.evaluate(() => setTimeout(() => history.back(), 0));
  await wait(400);
};
const leaves = async (at, where) => {
  const { page } = at;
  if (where === PRIVATE) {
    await click(page.locator('#friend-chat-close'));
    await page.locator('#friend-chat').waitFor({ state: 'detached' });
    await wait(400);
    if (await page.evaluate(() => !!document.querySelector('[data-drawer-open]'))) await back(page);
  }
  same((await steps(page)).sheet, false, 'a step left over');
  await back(page);
  same((await steps(page)).path, '/people', 'the page one back leads to');
};

const CLOSERS = {
  'the x': (page) => click(page.locator('#chat-picture-close')),
  escape: (page) => page.keyboard.press('Escape'),
  back
};

const chatCases = (where) => ({
  ...Object.fromEntries(
    Object.entries(CLOSERS).flatMap(([how, close]) =>
      [1, 2].map((turns) => [
        `a picture stays open, ${how} closes it after ${turns === 1 ? 'one turn' : 'a turn there and back'}`,
        async (at, [from, to]) => {
          const { page } = at;
          await readBack(page, where, PICTURE);
          const [first] = await place(page, where);
          await press(page, where, PICTURE);
          await tag(page, VIEW);
          await shot(page, `${at.name} 1`);
          for (const size of [to, from].slice(0, turns)) {
            await turn(page, size);
            await shot(page, `${at.name} ${size.width}`);
            same([await isUp(page), await isTagged(page, VIEW), await src(page)], [true, true, 'pic1'], `the picture at ${size.width}`);
          }
          await close(page);
          await shuts(page, where);
          await keeps(page, where, first, 'after the close');
          if (turns === 1) await turn(page, from);
          same(await page.locator(VIEW).count(), 0, 'pictures that come back with a turn');
          await keeps(page, where, first, 'at the end');
          await leaves(at, where);
        }
      ])
    )
  ),
  'the same picture of a row, and the arrows go on': async (at, [from, to]) => {
    const { page } = at;
    await readBack(page, where, ROW);
    await press(page, where, ROW, 1);
    await page.keyboard.press('ArrowRight');
    same(await label(page), 'picture 3 of 5', 'after a step');
    await turn(page, to);
    same([await isUp(page), await label(page), await src(page)], [true, 'picture 3 of 5', 'row2'], 'after one turn');
    await page.keyboard.press('ArrowRight');
    await turn(page, from);
    same([await isUp(page), await label(page), await src(page)], [true, 'picture 4 of 5', 'row3'], 'after two turns');
    await page.keyboard.press('Escape');
    await shuts(page, where);
    await leaves(at, where);
  },
  'a video plays on, and a paused one waits': async (at, [from, to]) => {
    const { page, net } = at;
    await readBack(page, where, CLIPPED);
    await press(page, where, CLIPPED);
    const state = () => page.evaluate((video) => (({ paused, currentTime, marked }) => ({ paused, at: currentTime, marked: marked === true }))(document.querySelector(video)), VIDEO);
    await until(async () => (await page.locator(VIDEO).count()) === 1 && (await state()).at > 0.2, 'the video plays');
    await tag(page, VIDEO);
    const asked = net.clips;
    const was = await state();
    await turn(page, to);
    const now = await state();
    same([now.marked, now.paused, now.at > was.at], [true, false, true], `the video after one turn, ${was.at} then ${now.at}`);
    await click(page.locator('#chat-video-play'));
    await wait(150);
    const held = await state();
    same(held.paused, true, 'paused');
    await turn(page, from);
    same(await state(), held, 'the paused video after two turns');
    same(net.clips, asked, 'times the video was asked for again');
    await page.keyboard.press('Escape');
    await shuts(page, where);
  },
  'a message deleted over a turn takes its picture along': async (at, [, to]) => {
    const { page } = at;
    await readBack(page, where, PICTURE);
    await press(page, where, PICTURE);
    await turn(page, to);
    where.remove(at, PICTURE + 1);
    await wait(300);
    same(await isUp(page), true, 'the picture after another message went');
    where.remove(at, PICTURE);
    await shuts(page, where);
  }
});

const BOARD = { path: '/board/tech', enter: async ({ page }) => page.locator('#board-list, [href$="/board/tech/one"]').first().waitFor() };
const THREAD = { path: '/board/tech/one', enter: async ({ page }) => page.locator('#p2').waitFor() };
const boardCase = (openIt) => async (at, [from, to]) => {
  const { page } = at;
  await openIt(page);
  await until(() => isUp(page), 'the picture opens');
  await tag(page, VIEW);
  for (const size of [to, from]) {
    await turn(page, size);
    same([await isUp(page), await isTagged(page, VIEW)], [true, true], `the picture at ${size.width}`);
  }
  await page.keyboard.press('Escape');
  await shuts(page);
  await leaves(at);
};

const CASES = [
  ...Object.entries(PLACES).flatMap(([name, where]) => Object.entries(TURNS).flatMap(([kind, sizes]) => Object.entries(chatCases(where)).map(([what, run]) => ({ name: `${name}, phone ${kind}: ${what}`, where, sizes, run })))),
  {
    name: 'the pinned messages, phone on its side: a picture stays open',
    where: GROUP,
    sizes: TURNS['on its side'],
    run: boardCase(async (page) => {
      await click(page.locator('#group-pins-open'));
      await click(page.locator('[data-pin-pictures] button').first());
    })
  },
  { name: 'a board as a list, phone on its side: a picture stays open', where: BOARD, sizes: TURNS['on its side'], run: boardCase((page) => click(page.locator('#board-list button[aria-label="open picture"]').first())) },
  ...Object.entries(TURNS).flatMap(([kind, sizes]) => [
    { name: `a comment, phone ${kind}: a picture stays open`, where: THREAD, sizes, run: boardCase((page) => click(page.locator('[data-post="2"] button:has(img)').first())) },
    { name: `all pictures of a thread, phone ${kind}: a picture stays open`, where: THREAD, sizes, run: boardCase((page) => click(page.locator('#thread-pictures'))) }
  ])
];

(async () => {
  const jobs = ENGINES.flatMap((engine) => CASES.map((one) => ({ ...one, engine, name: `${engine}, ${one.name}` }))).filter((job) => ONLY.test(job.name));
  const browsers = Object.fromEntries(await Promise.all([...new Set(jobs.map((job) => job.engine))].map(async (engine) => [engine, await playwright[engine].launch()])));
  let failed = 0;
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const net = await site();
        let at;
        try {
          at = Object.assign(await open(browsers[job.engine], net, job.sizes[0], job.where.path), { name: job.name });
          await job.where.enter(at);
          await at.page.evaluate(() => document.fonts.ready.then(() => undefined));
          await wait(300);
          await job.run(at, job.sizes);
          same(at.errors, [], 'page errors');
          console.log(`PASS  ${job.name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${job.name}\n      ${stripVTControlCharacters(String(e.message)).trimEnd().split('\n').join('\n      ')}`);
          if (at) await shot(at.page, `failed ${job.name}`).catch(() => undefined);
        } finally {
          await at?.context.close();
          net.close();
        }
      }
    })
  );
  await Promise.all(Object.values(browsers).map((browser) => browser.close()));
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
