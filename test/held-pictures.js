const http = require('node:http');
const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const FRAMES = 32;
const FRAME_MS = 100;
const SLOW = Number(process.env.SLOW || 0);
const HELD_MS = 1500 + SLOW * 10;
const LARGE_HELD_MS = 8000 + SLOW * 40;
const BLUR = 12;
const GOES_MS = 1500 + SLOW * 10;
const REST_MS = 300 + SLOW * 4;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

const word = (n) => [n & 255, n >> 8];
function gif(frames) {
  const [w, h] = [64, 48];
  const bytes = [...Buffer.from('GIF89a'), ...word(w), ...word(h), 0xf4, 0, 0, ...many(32, (i) => [i * 8, 128, 255 - i * 8]).flat()];
  if (frames > 1) bytes.push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0);
  for (let frame = 0; frame < frames; frame += 1) {
    bytes.push(0x21, 0xf9, 4, 4, ...word(FRAME_MS / 10), 0, 0, 0x2c, 0, 0, 0, 0, ...word(w), ...word(h), 0, 5);
    const colour = (i) => (i < w * 4 ? (frame + 16) % 32 : frame);
    const codes = many(w * h, (i) => (i % 30 ? [colour(i)] : [32, colour(i)])).flat();
    codes.push(33);
    const data = [];
    let held = 0;
    let bits = 0;
    for (const code of codes) {
      held |= code << bits;
      bits += 6;
      while (bits >= 8) {
        data.push(held & 255);
        held >>= 8;
        bits -= 8;
      }
    }
    if (bits) data.push(held & 255);
    for (let at = 0; at < data.length; at += 255) {
      const block = data.slice(at, at + 255);
      bytes.push(block.length, ...block);
    }
    bytes.push(0);
  }
  return Buffer.from([...bytes, 0x3b]);
}
const MOVING = gif(FRAMES);
const STILL = gif(1);

const LONGEST_RUN = 1000;
function largeGif([w, h], frames) {
  const parts = [Buffer.from([...Buffer.from('GIF89a'), ...word(w), ...word(h), 0xf4, 0, 0, ...many(32, (i) => [i * 8, 128, 255 - i * 8]).flat(), 0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0])];
  for (let frame = 0; frame < frames; frame += 1) {
    const data = [];
    let held = 0;
    let bits = 0;
    let size = 6;
    let next = 34;
    const put = (code) => {
      held |= code << bits;
      bits += size;
      while (bits >= 8) {
        data.push(held & 255);
        held >>= 8;
        bits -= 8;
      }
    };
    for (const [colour, length] of [[(frame + 16) % 32, w * (h / 10)], [frame % 32, w * (h - h / 10)]]) {
      let left = length;
      for (let run = 1; left > 0; run = run < LONGEST_RUN ? run + 1 : 1) {
        if (run === 1) {
          put(32);
          size = 6;
          next = 34;
        }
        const takes = Math.min(run, left);
        put(takes === 1 ? colour : 32 + takes);
        left -= takes;
        next += 1;
        if (next > 1 << size && size < 12) size += 1;
      }
    }
    put(33);
    if (bits) data.push(held & 255);
    parts.push(Buffer.from([0x21, 0xf9, 4, 4, ...word(FRAME_MS / 10), 0, 0, 0x2c, 0, 0, 0, 0, ...word(w), ...word(h), 0, 5]));
    for (let at = 0; at < data.length; at += 255) parts.push(Buffer.from([Math.min(255, data.length - at), ...data.slice(at, at + 255)]));
    parts.push(Buffer.from([0]));
  }
  return Buffer.concat([...parts, Buffer.from([0x3b])]);
}
const LARGE_SIZE = [1600, 1200];
const LARGE = largeGif(LARGE_SIZE, FRAMES);

const SOCIALS = { layout: 'row', size: 'medium', links: [] };
const boards = ['tech'].map((slug) => ({ slug, title: slug, hue: 120, slots: 100, threads: 90, posts: 50, images: 9, archived: 3, category: 'main' }));
const card = (i) => ({
  slug: `t${i}`, board: 'tech', subject: `thread ${i}`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 1, views: 9, sticky: false, sunk: false,
  excerpt: 'a few words', opText: 'a few words', thumb: `/api/chat-images/card${i}`, last: []
});
const pictures = (n, name) => many(n, (i) => ({ id: `${name}${i}`, src: `/api/chat-images/${name}${i}`, aspect: 4 / 3 }));
const post = (name) => (i) => ({ id: i + 1, text: `post ${i}`, at: NOW - 9e6 + i * 60000, op: i === 0, images: i === 0 ? pictures(10, name) : i === 30 ? pictures(3, `${name}far`) : [], audio: null, file: null, reply: null });
const person = (name) => ({ name, bio: 'words', verified: true, oauth_verified: false, avatar: 1, presence: 'online', following: true });
const block = (n, kind, more) => ({
  id: `ttttttttt${String(n).padStart(2, '0')}`, kind, col: 1 + (n % 2) * 8, row: 1 + (n >> 1) * 8, w: 8, h: 8, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: '', html: '', file: 0, bg: 0, ...more
});
const about = { cols: 16, blocks: [block(0, 'image', { file: 1 }), block(1, 'text', { fill: 'image', bg: 2, md: 'words', html: '<p>words</p>' })], avatar: 1, socials: SOCIALS, followers: 3, joined: '2026-10-01T00:00:00Z' };
const large = { ...about, blocks: many(6, (i) => ({ ...block(i, 'image', { file: 11 + i, w: 5, h: 5 }), col: [1, 6, 12][i % 3], row: 1 + Math.floor(i / 3) * 5 })) };

function answer(p) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true, avatar: 1 };
  if (p === '/api/boards') return { boards, totals: { threads: 80, posts: 50, images: 9, archived: 6 }, at: NOW };
  if (p === '/api/boards/tech/threads') return { board: boards[0], threads: many(20, card), next: null };
  const [, slug] = p.match(/^\/api\/boards\/tech\/threads\/(t\d+)$/) || [];
  if (slug) return { board: boards[0], thread: { subject: 'pictures', archived: false, closed: false, replies: 40, views: 9, posts: many(40, post(slug === 't1' ? 'still' : 'move')), hasMoreAfter: false } };
  if (p.includes('/rt/ticket')) return { ticket: 'a'.repeat(32), ttl: 30 };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/groups') return [];
  if (p === '/api/explore') return { yours: [], discover: [], groups_per_owner: 3 };
  if (p === '/api/following') return [{ ...person('bob'), followed_at: '2026-12-02T00:00:00Z', mutual: true }];
  if (p === '/api/dms') return [{ id: 'd1', name: 'bob', verified: true, avatar: 1, bio: '', presence: 'online', last: { id: 1, from: 'bob', to: 'ann', text: 'hello', at: NOW, images: [] }, unread: 0 }];
  if (p === '/api/dm/bob') return { name: 'bob', friends: true, lines: [{ id: 1, from: 'bob', to: 'ann', text: 'hello', at: NOW, images: pictures(1, 'move-dm') }] };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/me/threads') return { posted: [], opened: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p.endsWith('/presets')) return [null, null, null];
  const [, name, part] = p.match(/^\/api\/users\/([^/]+)\/?(.*)$/) || [];
  if (part === 'about-blocks') return name === 'large' ? large : about;
  if (part === 'about-blocks/draft') return { ...about, changed: false };
  if (name && !part) return { ...person(name), followers: 3, joined_at: '2026-10-01T00:00:00Z', badge: null, socials: SOCIALS };
  return undefined;
}

const serve = (asked, plain) => http.createServer(async (req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const still = plain || p.includes('/still') || p.endsWith('/avatar');
  if (/^\/api\/(chat-images\/|users\/[^/]+\/(avatar|about-file))/.test(p)) {
    asked.push(req.url);
    return res.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'public, max-age=3600' }).end(still ? STILL : /about-file\/1\d$/.test(p) ? LARGE : MOVING);
  }
  if (/^\/(api|chat|rt|events)(\/|$)/.test(p)) {
    const body = answer(p);
    return res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(body ?? { error: 'none' }));
  }
  const from = await fetch(BASE + req.url, { headers: { accept: req.headers.accept || '*/*' } }).catch(() => null);
  if (!from) return res.writeHead(502).end();
  return res.writeHead(from.status, { 'content-type': from.headers.get('content-type') || 'text/plain' }).end(Buffer.from(await from.arrayBuffer()));
});

async function open(browser, path, { width, height }) {
  const asked = [];
  const server = serve(asked, path.endsWith('/t1'));
  const site = await new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)));
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' });
  context.on('close', () => server.close());
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  if (SLOW)
    await context.addInitScript((busy) => {
      setInterval(() => {
        const until = performance.now() + busy;
        while (performance.now() < until);
      }, busy + 20);
    }, SLOW);
  await context.routeWebSocket(/.*/, (ws) =>
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    })
  );
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(site + path, { waitUntil: 'load' });
  await page.locator(width < 768 ? 'main' : '#notifications').first().waitFor();
  await page.locator('main img, main [style*="url("]').first().waitFor();
  await page.waitForFunction(() => [...document.images].every((img) => img.complete || img.loading === 'lazy'));
  await wait(900);
  page.asked = asked;
  return page;
}

const places = (page, scope, every = false) =>
  page.evaluate(([within, all, blur]) => {
    const seen = [];
    for (const el of document.querySelectorAll(`${within} img, ${within} [style*="url("]`)) {
      if (/move|card|about-file/.test(el.currentSrc || el.style.backgroundImage)) el.moves = true;
      if (!el.moves) continue;
      const { left, top, width, height } = el.getBoundingClientRect();
      const y = top + height / 2;
      for (const x of [left + Math.min(20, width / 4), left + width / 2, left + width - Math.min(20, width / 4)]) {
        const on = (dx, dy) => {
          const shown = document.elementFromPoint(x + dx, y + dy);
          return shown && (el.contains(shown) || el.parentElement.contains(shown));
        };
        if (width <= 8 || height <= 8 || x <= 0 || y <= 0 || x >= innerWidth || y >= innerHeight || !(all || on(0, 0))) continue;
        if (on(0, 0)) el.inSight = true;
        if (all || [[blur, 0], [-blur, 0], [0, blur], [0, -blur]].every(([dx, dy]) => on(dx, dy))) seen.push({ x, y, box: [left, top, width, height].join() });
      }
    }
    return seen;
  }, [scope, every, BLUR]);

async function frames(page, spots) {
  const shot = await page.screenshot();
  return page.evaluate(
    async ([bytes, at]) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: 'image/png' }));
      const pen = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
      pen.drawImage(image, 0, 0);
      return at.map(({ x, y }) => {
        const [red, green, blue] = pen.getImageData(x, y, 1, 1).data;
        return Math.abs(red + blue - 2 * green) > 6 || green < 20 ? null : Math.round((red / green) * 16);
      });
    },
    [shot.toString('base64'), spots]
  );
}

const ahead = (from, to) => (to - from + FRAMES) % FRAMES;
const COMPUTER = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const SETTINGS = ['#settings', '#user-modal'];
const WRITE = ['#board-new-thread', '#new-thread-dialog'];
const VIEWER = ['[data-post="1"] button:has(img)', '#chat-picture-view'];

async function press(page, [opener, layer]) {
  await page.locator(opener).first().evaluate((el) => el.click());
  await page.locator(layer).first().waitFor();
}

async function stands(page, spots, over) {
  const open = await page.evaluate(
    ([at, layer]) => {
      const { left, top, right, bottom } = document.querySelector(layer).getBoundingClientRect();
      return at.map(({ x, y }) => x < left - 8 || x > right + 8 || y < top - 8 || y > bottom + 8);
    },
    [spots, over]
  );
  const shots = [];
  for (let i = 0; i < 3; i += 1) {
    if (i) await wait(250);
    shots.push((await frames(page, spots)).map((frame, spot) => (open[spot] ? (frame ?? 'gone') : null)));
  }
  expect(open.includes(true), `no picture can be seen beside ${over}`);
  spots.forEach(({ x, y }, i) => {
    const seen = shots.map((one) => one[i]);
    expect(!seen.includes('gone') && new Set(seen).size === 1, `a picture behind ${over} at ${Math.round(x)} ${Math.round(y)} went ${seen.join(' ')}`);
  });
  return shots;
}

async function heldAfter(page, scope, within = HELD_MS) {
  const from = Date.now();
  const look = () =>
    page.evaluate((within) => {
      const worn = [...document.querySelectorAll(`${within} img, ${within} [style*="url("]`)].filter((el) => el.inSight).map((el) => /blob:[^"]+/.exec(el.style.content + el.style.backgroundImage)?.[0]);
      return { left: worn.filter((one) => !one).length, worn: worn.join(' ') };
    }, scope);
  let seen = await look();
  let changed = Date.now();
  while (seen.left ? Date.now() - from < within : Date.now() - changed < REST_MS) {
    await wait(20);
    const now = await look();
    if (now.worn !== seen.worn) changed = Date.now();
    seen = now;
  }
  const took = changed - from;
  expect(!seen.left && took <= within, `${seen.left} pictures are not held, the last change came after ${took} ms`);
  return took;
}

async function goes(page, spots, what, within = GOES_MS) {
  const from = await frames(page, spots);
  const started = Date.now();
  let left = spots.map((_, i) => i).filter((i) => from[i] !== null);
  let moved = 0;
  while (left.length && Date.now() - started < within) {
    await wait(150);
    const to = await frames(page, spots);
    moved += left.filter((i) => to[i] !== null && to[i] !== from[i]).length;
    left = left.filter((i) => to[i] === from[i]);
  }
  expect(!left.length, `${what}: a picture stands at ${from[left[0]]}`);
  expect(moved > 0, `${what}: no picture can be seen`);
}

async function heldUnder(page, window, scope = 'main', within = HELD_MS) {
  const found = await places(page, scope);
  const shown = await frames(page, found);
  const spots = found.filter((_, i) => shown[i] !== null);
  expect(spots.length > 0, 'no moving picture is in sight');
  const boxes = JSON.stringify(await places(page, scope, true));
  await goes(page, spots, 'before', 5000);
  const loads = page.asked.length;
  const started = Date.now();
  const before = await frames(page, spots);
  await press(page, window);
  const took = await heldAfter(page, scope, within);
  const most = Math.ceil((Date.now() - started) / FRAME_MS) + 2;
  const [held] = await stands(page, spots, window[1]);
  const first = await page.evaluate(() => !CSS.supports('-webkit-nbsp-mode', 'space'));
  held.forEach((frame, i) => expect(frame === null || before[i] === null || (first && frame === 0) || ahead(before[i], frame) <= most, `a picture jumped from ${before[i]} to ${frame} in ${most} frames: ${before.join(' ')} | ${held.join(' ')}`));
  const during = JSON.stringify(await places(page, scope, true));
  expect(during === boxes, `a picture changed its place or size from ${boxes} to ${during}`);
  const closing = Date.now();
  await page.keyboard.press('Escape');
  await page.locator(window[1]).first().waitFor({ state: 'hidden' });
  const on = await frames(page, spots);
  const since = Math.ceil((Date.now() - closing) / FRAME_MS) + 2;
  if (!first) held.forEach((frame, i) => expect(frame === null || on[i] === null || ahead(frame, on[i]) <= since, `a picture went on at ${on[i]}, not at ${frame}, ${since} frames after`));
  await wait(200);
  await goes(page, spots, 'after', Math.max(GOES_MS, within));
  expect(JSON.stringify(await places(page, scope, true)) === boxes, 'a picture has another place or size after');
  const again = page.asked.slice(loads).filter((url) => /move|card|about-file/.test(url) && page.asked.indexOf(url) < loads);
  expect(again.length === 0, `asked again for ${again.join(' ')}`);
  const left = await page.evaluate(() => document.querySelectorAll('[style*="content:"], [style*="blob:"]').length);
  expect(left === 0, `${left} marks were left behind`);
  return `${new Set(spots.map(({ box }) => box)).size} pictures, held in ${took} ms`;
}

const CASES = {
  'a thread under the settings': [COMPUTER, '/board/tech/t0', (page) => heldUnder(page, SETTINGS)],
  'a board under the settings': [COMPUTER, '/board/tech', (page) => heldUnder(page, SETTINGS)],
  'a board under a new thread, phone': [PHONE, '/board/tech', (page) => heldUnder(page, WRITE)],
  'an about page under the settings': [{ width: 1900, height: 1000 }, '/profile/bob', (page) => heldUnder(page, SETTINGS)],
  'very large pictures under the settings': [
    { width: 1900, height: 1000 },
    '/profile/large',
    async (page) => {
      await page.evaluate(([w]) => {
        window.takes = { all: 0, atOnce: 0, most: 0 };
        const take = window.createImageBitmap;
        window.createImageBitmap = async (from, ...rest) => {
          if (from instanceof HTMLImageElement && from.naturalWidth === w) {
            window.takes.all += 1;
            window.takes.atOnce += 1;
            window.takes.most = Math.max(window.takes.most, window.takes.atOnce);
            setTimeout(() => (window.takes.atOnce = 0));
          }
          return take.call(window, from, ...rest);
        };
      }, LARGE_SIZE);
      const said = await heldUnder(page, SETTINGS, 'main', LARGE_HELD_MS);
      const { all, most } = await page.evaluate(() => window.takes);
      expect(most <= 1, `${most} full takes in one go, ${all} in all`);
      return `${said}, ${all} takes`;
    },
    'webkit'
  ],
  'the picture viewer keeps moving': [
    COMPUTER,
    '/board/tech/t0',
    async (page) => {
      const behind = await places(page, 'main');
      await press(page, VIEWER);
      await heldAfter(page, 'main');
      const inside = await places(page, VIEWER[1]);
      const [big] = inside.toSorted((a, b) => Number(b.box.split(',')[2]) - Number(a.box.split(',')[2]));
      expect(big, 'the viewer has no picture');
      await goes(page, [big], 'in the viewer');
      const held = await page.evaluate(() => document.querySelectorAll('main img[style*="content:"]').length);
      const seen = new Set(behind.map(({ box }) => box)).size;
      expect(held >= seen, `${held} of ${seen} pictures are held`);
      expect((await page.locator(`${VIEWER[1]} img[style*="content:"]`).count()) === 0, 'a picture in the viewer is held');
      return `${held} held behind it`;
    }
  ],
  'a menu and the side chat hold nothing': [
    COMPUTER,
    '/board/tech/t0',
    async (page) => {
      const spots = await places(page, 'main');
      await page.locator('#user-panel').hover({ position: { x: 20, y: 300 } });
      await page.locator('#friend-bob').hover();
      await page.locator('#friend-chat-bob').click();
      await page.locator('#friend-chat').waitFor();
      await page.mouse.move(640, 2);
      await wait(500);
      await goes(page, (await places(page, 'main')).filter(({ box }) => spots.some((one) => one.box === box)), 'beside a chat');
      expect((await page.locator('img[style*="content:"]').count()) === 0, 'something is held');
      return `${new Set(spots.map(({ box }) => box)).size} pictures`;
    }
  ],
  'a page of still pictures gets nothing': [
    COMPUTER,
    '/board/tech/t1',
    async (page) => {
      await page.evaluate(() => {
        window.touched = 0;
        new MutationObserver((all) => (window.touched += all.filter(({ target }) => target instanceof HTMLImageElement).length)).observe(document.querySelector('main'), { subtree: true, attributes: true });
      });
      await press(page, SETTINGS);
      await wait(1200);
      const { touched, held } = await page.evaluate(() => ({ touched: window.touched, held: document.querySelectorAll('[style*="content:"]').length }));
      expect(touched === 0 && held === 0, `${touched} changes, ${held} held`);
      return 'nothing held';
    }
  ],
  'pictures out of sight are left alone': [
    COMPUTER,
    '/board/tech/t0',
    async (page) => {
      await press(page, SETTINGS);
      await wait(700);
      const far = await page.evaluate(() => [...document.images].filter((img) => img.style.content && (img.getBoundingClientRect().top > innerHeight || img.getBoundingClientRect().bottom < 0)).length);
      expect(far === 0, `${far} held out of sight`);
      return 'none held';
    }
  ]
};

(async () => {
  const results = await Promise.all(
    ENGINES.map(async (engine) => {
      const browser = await playwright[engine].launch({ args: engine === 'chromium' ? (process.env.ARGS || '').split(' ').filter(Boolean) : [] });
      const jobs = Object.entries(CASES).filter(([name, [, , , only = engine]]) => ONLY.test(name) && only === engine);
      let failed = 0;
      await Promise.all(
        many(LANES, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, [size, path, run]] = job;
            const page = await open(browser, path, size).catch((e) => e);
            try {
              if (page instanceof Error) throw page;
              console.log(`PASS  ${engine}: ${name.padEnd(42)} ${await run(page)}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${engine}: ${name}\n      ${e.message.split('\n').slice(0, 8).join('\n')}`);
              if (process.env.SHOTS && !(page instanceof Error)) await page.screenshot({ path: `${process.env.SHOTS}/${engine}-${name.replace(/\W+/g, '-')}.png` });
            } finally {
              if (!(page instanceof Error)) await page.context().close();
            }
          }
        })
      );
      await browser.close();
      return failed;
    })
  );
  process.exit(results.some(Boolean) ? 1 : 0);
})();
