const http = require('node:http');
const playwright = require('./browser');
const BASE = new URL(process.env.BASE_URL || 'http://localhost:5173');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.parse('2026-12-20T12:00:00Z');
const SOON = 1000;
const WHOLE = 20 * 1024 * 1024;
const CLIP = Buffer.from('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', 'base64');
const PADDING = Buffer.from([0xec, 0x01, 0, 0, 0, ...[24, 16, 8, 0].map((by) => ((WHOLE - CLIP.length - 9) >>> by) & 255)]);
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#d63"/></svg>';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (good, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (await good()) return;
  throw new Error(`never: ${what}`);
};

const board = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 3, images: 1, archived: 0, postMax: 2000 };
const post = (id, over) => ({ id, text: `post ${id}`, at: NOW + id * 1000, op: id === 1, images: [], audio: null, file: null, reply: null, ...over });
const clip = (name) => ({ id: `file-${name}`, kind: 'video', name: `${name}.webm`, size: WHOLE, src: `/${name}`, videoId: name, posterId: 'still', poster: '/api/chat-images/still', w: 640, h: 360, durationMs: 6000 });
const THREADS = {
  two: [post(1, { file: clip('one') }), post(2, { file: clip('two') })],
  mixed: [post(1, { file: clip('one') }), post(2, { images: [{ id: 'pic', src: '/api/chat-images/pic', aspect: 16 / 9 }] })]
};
const person = { name: 'fo3', bio: '', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true };
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'fo3'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms: { kick: true, ban: true }, roles: [], favorite: false, tab_title: null, pins: { general: [] }, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (id, over) => ({ id, from: 'fo3', text: 'look', verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW, images: [], reactions: [], ...over });
const sent = { id: 'one', poster: 'still', duration_ms: 6000, width: 640, height: 360, bytes: WHOLE };
const socials = { layout: 'row', size: 'medium', links: [] };
const block = {
  id: 'tttttttttt1', kind: 'image', video: true, col: 1, row: 1, w: 6, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: '', file: 7, bg: 0
};

function answer(p, self) {
  const lines = [line('m101', { channel: 'general', video: sent }), line('m102', { channel: 'general', at: NOW + 60000, text: `watch ${self}/files/linked.webm` })];
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/boards') return { boards: [board], totals: board, at: 1 };
  if (p === '/api/board-threads') return { boards: [{ slug: 'random', threads: [], next: null }] };
  const thread = THREADS[p.match(/\/threads\/(\w+)$/)?.[1]];
  if (thread) return { board, thread: { subject: 'clips', archived: false, closed: false, posts: thread, hasMoreAfter: false } };
  if (p.endsWith('/threads')) return { board, threads: [], next: null };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/me/board-filters') return { words: [] };
  if (p === '/api/groups') return [group];
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: lines };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/following') return [person];
  if (p === '/api/dm/fo3') return { name: 'fo3', friends: true, lines };
  if (p === '/api/users/ann') return { ...person, name: 'ann', followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials };
  if (p === '/api/users/ann/about-blocks') return { cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials, blocks: [block] };
  if (p === '/api/explore') return { yours: [group], discover: [], groups_per_owner: 3 };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function site() {
  const net = { open: {}, asked: {}, url: '' };
  const slowly = (name, ask, reply) => {
    const range = /bytes=(\d+)-(\d*)/.exec(ask.headers.range || '');
    const from = Number(range?.[1] || 0);
    const to = Math.min(Number(range?.[2] || WHOLE - 1), WHOLE - 1);
    const start = Buffer.concat([CLIP, PADDING]).subarray(from, to + 1);
    reply.writeHead(range ? 206 : 200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': to - from + 1, 'cache-control': 'no-store', ...(range && { 'content-range': `bytes ${from}-${to}/${WHOLE}` }) });
    net.asked[name] = (net.asked[name] || 0) + 1;
    net.open[name] = (net.open[name] || 0) + 1;
    reply.write(start);
    let left = to - from + 1 - start.length;
    const more = setInterval(() => {
      const size = Math.min(left, 4096);
      left -= size;
      if (left > 0) reply.write(Buffer.alloc(size));
      else reply.end(Buffer.alloc(size));
      if (left <= 0) clearInterval(more);
    }, 50);
    reply.on('close', () => {
      clearInterval(more);
      net.open[name] -= 1;
    });
  };
  const server = http.createServer((ask, reply) => {
    const { pathname } = new URL(ask.url, BASE);
    const slow = pathname.match(/^\/(?:api\/chat-videos|files|api\/users\/ann\/about-file)\/(\w+)/)?.[1];
    if (slow) return slowly(slow, ask, reply);
    if (pathname.startsWith('/api/chat-images/')) return reply.writeHead(200, { 'content-type': 'image/svg+xml' }).end(PICTURE);
    if (/^\/(api|chat|rt)\//.test(pathname)) {
      const body = answer(pathname, net.url);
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
  net.loads = (name) => until(() => net.open[name] > 0, `${name} is loading`);
  net.stops = async (name, after) => {
    const from = Date.now();
    await until(() => !net.open[name], `${name} stopped within ${SOON} ms of ${after}`, SOON);
    return `${name} closed ${Date.now() - from} ms after ${after}`;
  };
  return net;
}

async function open(browser, net, path, { phone = false } = {}) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(net.url + path, { waitUntil: 'domcontentloaded' });
  return page;
}

const VIEW = '#chat-picture-view';
const PLAYER = '#chat-video-view';
const state = (page, selector = PLAYER) => page.locator(selector).evaluate((el) => ({ src: el.currentSrc.split('/').pop(), at: el.currentTime, muted: el.muted, paused: el.paused, broken: !!el.error }));
const plays = async (page, name) => {
  let now;
  await until(async () => {
    now = await state(page);
    return now.src === name && !now.paused && now.at > 0;
  }, `${name} plays`);
  expect(!now.muted && !now.broken, `${name} plays without sound or broken: ${JSON.stringify(now)}`);
  expect(now.at < 3, `${name} did not start at its beginning: ${now.at}`);
};
const gone = async (page) => {
  await page.locator(VIEW).waitFor({ state: 'detached' });
  expect((await page.locator('[role="alert"], [role="alertdialog"]').count()) === 0, 'an error showed');
};
const first = async (page) => {
  await page.locator('[data-chat-video-play]').first().click();
};
const leave = async (page) => {
  await page.evaluate(() => {
    history.pushState({}, '', '/');
    dispatchEvent(new PopStateEvent('popstate'));
  });
};

const CLOSES = {
  'the x': (page) => page.click('#chat-picture-close'),
  escape: (page) => page.keyboard.press('Escape'),
  'a press beside': (page) => page.mouse.click(20, 200),
  back: (page) => page.goBack()
};

const TESTS = {
  'a thread: next and close stop the video that was left': async (browser, net) => {
    const page = await open(browser, net, '/board/random/two');
    await page.click('#thread-pictures');
    await plays(page, 'one');
    await net.loads('one');
    await page.click('#chat-picture-next');
    const told = [await net.stops('one', 'next')];
    await plays(page, 'two');
    await net.loads('two');
    await page.click('#chat-picture-close');
    told.push(await net.stops('two', 'closing'));
    await gone(page);
    return told.join(', ');
  },
  'a thread: a video already seen plays again': async (browser, net) => {
    const page = await open(browser, net, '/board/random/two');
    await page.click('#thread-pictures');
    await plays(page, 'one');
    await page.click('#chat-picture-next');
    await plays(page, 'two');
    await page.click('#chat-picture-prev');
    await net.stops('two', 'previous');
    await plays(page, 'one');
    await net.loads('one');
    expect(net.asked.one > 1, 'the first video was not asked for again');
  },
  'a thread: a picture beside a video': async (browser, net) => {
    const page = await open(browser, net, '/board/random/mixed', { phone: true });
    await page.click('#thread-pictures');
    await plays(page, 'one');
    await net.loads('one');
    await page.keyboard.press('ArrowRight');
    const told = await net.stops('one', 'the step to a picture');
    await page.locator(`${VIEW} [data-media-picture]`).waitFor();
    await page.keyboard.press('ArrowLeft');
    await plays(page, 'one');
    return told;
  },
  'a thread: picture in picture plays on until its window closes': async (browser, net) => {
    const page = await open(browser, net, '/board/random/two');
    await page.click('#thread-pictures');
    await plays(page, 'one');
    const small = await page.locator(PLAYER).evaluateHandle(async (el) => {
      await el.requestPictureInPicture();
      return el;
    });
    await page.locator('#chat-picture-close').evaluate((el) => el.click());
    await gone(page);
    await wait(SOON);
    const now = await small.evaluate((el) => ({ paused: el.paused, src: el.hasAttribute('src'), small: document.pictureInPictureElement === el }));
    expect(now.small && !now.paused && now.src && net.open.one > 0, `the small window stopped: ${JSON.stringify(now)}`);
    await page.evaluate(() => document.exitPictureInPicture());
    return net.stops('one', 'the small window closed');
  },
  'a group: a sent video': async (browser, net) => {
    const page = await open(browser, net, '/groups/club/general');
    await first(page);
    await plays(page, 'one');
    await net.loads('one');
    await page.keyboard.press('Escape');
    const told = await net.stops('one', 'escape');
    await gone(page);
    return told;
  },
  'a group: a linked video': async (browser, net) => {
    const page = await open(browser, net, '/groups/club/general');
    const video = '[data-embed="file"] video';
    const start = (el) => {
      if (el.paused) el.play().catch(() => {});
    };
    await until(async () => {
      await page.locator(video).evaluate(start);
      return (await state(page, video)).at > 0;
    }, 'the linked video plays');
    await net.loads('linked');
    await leave(page);
    await page.locator(video).waitFor({ state: 'detached' });
    return net.stops('linked', 'leaving the group');
  },
  'an about page: its video': async (browser, net) => {
    const page = await open(browser, net, '/profile/ann');
    await page.click('[aria-label="play the clip"]');
    await net.loads('7');
    await until(async () => (await state(page, 'video')).at > 0, 'the about video plays');
    await leave(page);
    await page.locator('[aria-label="play the clip"], video').first().waitFor({ state: 'detached' });
    return net.stops('7', 'leaving the profile');
  }
};
for (const [how, close] of Object.entries(CLOSES))
  TESTS[`a thread: closed by ${how}`] = async (browser, net) => {
    const page = await open(browser, net, '/board/random/two', { phone: how === 'back' });
    await page.click('#thread-pictures');
    await plays(page, 'one');
    await net.loads('one');
    await close(page);
    const told = await net.stops('one', 'closing');
    await gone(page);
    return told;
  };

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(TESTS).filter(([name]) => ONLY.test(name) && (engine === 'chromium' || !name.includes('picture in picture')));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, run] = job;
          const net = await site();
          const pages = [];
          try {
            const told = await run({ newContext: async (options) => pages[pages.push(await browser.newContext(options)) - 1] }, net);
            console.log(`PASS  ${engine}: ${name}${told ? `  (${told})` : ''}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${name}  ${e.message}`);
          }
          await Promise.all(pages.map((context) => context.close()));
          net.close();
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
