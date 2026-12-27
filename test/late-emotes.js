const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = process.env.ONLY || '';
const LANES = Number(process.env.LANES || 3);
const NOW = 1765000000000;
const COUNT = 100;
const LIVE = '22222222-2222-4222-8222-222222222222';
const ROOTS = { group: '#chat-lines', phone: '#chat-lines', private: '#friend-chat-log' };
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#cc3366"/></svg>';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (ok, what) => {
  if (!ok) throw new Error(what);
};
const goneOf = (i) => `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`;
const reactionOf = (emoji) => ({ emoji, count: 1, who: ['bob'] });
const textOf = (i) => (i === COUNT - 1 ? `see <:live:${LIVE}>` : i % 4 === 0 ? `<:gone:${goneOf(i)}>` : i % 4 === 2 ? `some words <:gone:${goneOf(i)}> and more` : `line ${i}`);
const lineOf = (i) => ({ from: 'bob', text: textOf(i), at: NOW + i, images: [], reactions: i % 7 === 0 ? [reactionOf(LIVE), reactionOf(goneOf(i))] : [] });
const privateLine = (i) => ({ ...lineOf(i), id: i, to: 'ann', reply: null });
const all = (make) => Array.from({ length: COUNT }, (_, i) => make(i + 1));
const OLDER = Array.from({ length: 50 }, (_, i) => ({ ...privateLine(i - 49), text: `older ${i}`, reactions: [] }));
const ROOM = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'clb', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'bob', created_at: 1, score: 1, muted: [],
  owner: false, owner_role: 'owner', perms: { appearance: false, roles: false, channels: false, kick: false, ban: false }, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: [], roster_next: null, holders: {}, ban_count: 0, shield: null, join: null,
  channels: [{ name: 'general', about: '', home: true, can_delete: false, can_edit: false, uid: 'uid-general' }]
};
const ANSWERS = {
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/groups/club': ROOM,
  '/api/groups': [],
  '/api/news': { posts: [] },
  '/api/groups/club/messages': { general: all((i) => ({ ...lineOf(i), id: `${NOW + i}-0`, verified: true, oauth_verified: false, groups: [], avatar: null, channel: 'general' })) },
  '/api/following': [{ name: 'bob', verified: true, avatar: null, bio: '', presence: 'online', followed_at: '2026-11-02T00:00:00Z', mutual: true }],
  '/api/dms': [{ id: 'd-bob', name: 'bob', verified: true, avatar: null, bio: '', presence: 'online', last: privateLine(COUNT), unread: 0 }],
  '/api/dm/bob': { name: 'bob', friends: true, lines: all(privateLine) },
  '/api/notifications': { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] },
  '/api/emotes/mine': { emotes: [], group: null, sections: [] },
  '/api/me/threads': { posted: [], opened: [] },
  '/api/rt/ticket': { ticket: 'a'.repeat(32), ttl: 30 }
};

async function open(browser, where, anchored, keeping) {
  const context = await browser.newContext({ viewport: where === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 800 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  if (!anchored) await context.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '* { overflow-anchor: none !important }' }))));
  await context.routeWebSocket(/.*/, (ws) =>
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    })
  );
  await context.addInitScript((keeping) => {
    window.keeping = keeping;
    const [real, Socket] = [window.fetch, window.WebSocket];
    const held = [];
    window.live = [];
    window.kept = [];
    window.WebSocket = new Proxy(Socket, {
      construct(from, args) {
        const socket = new from(...args);
        window.live.push(socket);
        return socket;
      }
    });
    window.fetch = async (...args) => {
      const answer = await real(...args);
      const url = String(args[0]?.url ?? args[0]);
      const kind = /\/api\/emotes\?/.test(url) ? 'emotes' : /\/api\/dm\/bob\?.*before=/.test(url) ? 'older' : '';
      if (!window.keeping || !answer.ok || !kind) return answer;
      const text = await answer.text();
      await new Promise((go) => {
        held.push(go);
        window.kept.push({ kind, ids: kind === 'emotes' ? new URL(url, location.href).searchParams.get('ids').split(',') : [] });
      });
      return new Response(text, { status: 200, headers: { 'content-type': 'application/json' } });
    };
    window.letGo = (kind) => {
      const waiting = window.kept.filter((one) => one.kind === kind).sort((a, b) => a.ids.length - b.ids.length);
      if (waiting.length === 0) throw new Error(`no ${kind} answer is waiting`);
      const at = window.kept.indexOf(waiting[0]);
      window.kept.splice(at, 1);
      held.splice(at, 1)[0]();
    };
    window.hear = (frame) => {
      for (const socket of window.live) if (socket.readyState === 1) socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(frame) }));
    };
  }, keeping);
  const net = { down: !keeping, asks: [] };
  await context.route((url) => url.host !== new URL(BASE).host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const say = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (path === '/api/emotes') {
      const ids = url.searchParams.get('ids').split(',');
      net.asks.push({ down: net.down, ids });
      if (net.down) return say(502, { error: 'down' });
      return say(200, { emotes: ids.includes(LIVE) ? [{ id: LIVE, name: 'live', group: 'band', by: 'bob', badge: null }] : [] });
    }
    if (path === `/api/emotes/${LIVE}`) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PICTURE }).catch(() => undefined);
    if (path === '/api/dm/bob' && url.searchParams.get('before')) return say(200, { name: 'bob', friends: true, lines: net.older ? OLDER : [] });
    return say(ANSWERS[path] ? 200 : 404, ANSWERS[path] ?? null);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${BASE}/groups/club/general`, { waitUntil: 'domcontentloaded' });
  if (where === 'private') {
    await page.locator('#user-panel').waitFor();
    await page.hover('#user-panel', { position: { x: 20, y: 300 } });
    await page.locator('#friend-chat-bob').waitFor({ state: 'attached' });
    await page.evaluate(() => document.querySelector('#friend-chat-bob').click());
  }
  await page.locator(`${ROOTS[where]} [data-media-broken]`).last().waitFor({ state: 'attached' });
  await page.locator(`${ROOTS[where]} [data-id]`).last().waitFor();
  await wait(1200);
  return { context, page, net };
}

const look = (page, root) =>
  page.evaluate(
    (root) => ({
      broken: [...document.querySelectorAll(`${root} [data-media-broken]`)].length,
      names: [...new Set([...document.querySelectorAll(`${root} [data-reaction]`)].map((one) => one.getAttribute('aria-label').split(',')[0]))].sort().join(', ')
    }),
    root
  );

async function readBack(page, root) {
  const box = await page.locator(root).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -100);
    await wait(60);
  }
  await wait(1200);
}

const watch = (page, root) =>
  page.evaluate((root) => {
    const list = document.querySelector(root);
    const edge = () => (list.querySelector('[data-virtuoso-scroller]') ?? list).getBoundingClientRect().top;
    const row = [...list.querySelectorAll('[data-id]')].find((one) => one.getBoundingClientRect().top >= edge() + 1);
    const id = row.dataset.id;
    window.tops = [];
    window.above = [...list.querySelectorAll('[data-media-box]:not([data-media-box="ok"])')].filter((one) => one.getBoundingClientRect().bottom < edge()).length;
    let changed = false;
    new MutationObserver(() => (changed = true)).observe(list, { subtree: true, childList: true });
    const look = () => {
      changed = false;
      const tell = new MessageChannel();
      tell.port1.onmessage = () => {
        if (!changed && !window.framesHeld) window.tops.push(list.querySelector(`[data-id="${id}"]`)?.getBoundingClientRect().top ?? null);
      };
      tell.port2.postMessage(null);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, root);

async function comesBack(page, net, root) {
  const had = net.asks.length;
  net.down = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const end = Date.now() + 15000;
  while (Date.now() < end && (await look(page, root)).broken > 0) await wait(100);
  await wait(800);
  const now = await look(page, root);
  expect(now.broken === 0 && now.names === ':live:, a deleted emote', `after the server is well: ${JSON.stringify(now)}, ${net.asks.length - had} more asks`);
}

const stays = async ({ page, net, root }) => {
  await readBack(page, root);
  await watch(page, root);
  await wait(300);
  await comesBack(page, net, root);
  const { tops, above } = await page.evaluate(() => ({ tops: window.tops, above: window.above }));
  expect(above > 5, `only ${above} deleted emotes above the text`);
  expect(tops.length > 30 && !tops.includes(null), `${tops.length} frames were seen`);
  const most = Math.max(...tops.map((top) => Math.abs(top - tops[0])));
  expect(most < 4, `the line being read moved ${most.toFixed(1)}px, at last ${(tops.at(-1) - tops[0]).toFixed(1)}px`);
  return `${most.toFixed(1)}px, ${above} deleted emotes above`;
};

const together = (...steps) => async ({ page, net, root }) => {
  await readBack(page, root);
  net.older = steps.includes('older');
  if (net.older) {
    await page.evaluate((root) => {
      const list = document.querySelector(root);
      list.scrollTop = 0;
      list.dispatchEvent(new Event('scroll'));
    }, root);
    await page.waitForFunction(() => window.kept.some(({ kind }) => kind === 'older'));
    await page.evaluate((root) => (document.querySelector(root).scrollTop = 2000), root);
  }
  const asked = await page.evaluate(() => window.kept.filter(({ kind }) => kind === 'emotes').map(({ ids }) => ids));
  const sizes = asked.map((ids) => ids.length).join('+');
  expect(asked.length >= 2, `${asked.length} lookups are waiting, not two or more`);
  expect(new Set(asked.flat()).size === asked.flat().length, `an emote was asked for twice in lookups of ${sizes}`);
  const early = Array(asked.length - 1).fill('emotes');
  const alone = steps.filter((step) => step === 'emotes').length === 1;
  const order = alone ? steps : steps.flatMap((step, i) => (step === 'emotes' && i === steps.indexOf('emotes') ? early : step));
  if (steps.includes('scroll')) {
    await page.evaluate((root) => {
      document.querySelector(root).scrollTop = 370;
      const hand = () => document.querySelector(root).dispatchEvent(new WheelEvent('wheel', { deltaY: 0 }));
      hand();
      window.hand = setInterval(hand, 30);
    }, root);
    await wait(300);
    await page.evaluate(() => {
      for (const id of [1, 2, 3, 5, 6, 7]) window.hear({ type: 'dm_delete', id, from: 'bob', to: 'ann' });
    });
  }
  if (alone) await page.evaluate((early) => early.forEach((kind) => window.letGo(kind)), early);
  await wait(800);
  await watch(page, root);
  await wait(200);
  const { above, gone } = await page.evaluate((root) => {
    const list = document.querySelector(root);
    const edge = list.getBoundingClientRect().top;
    const ids = [...list.querySelectorAll('[data-id]')].filter((row) => row.getBoundingClientRect().bottom < edge).map((row) => Number(row.dataset.id));
    return { above: window.above, gone: ids.slice(-6, -3) };
  }, root);
  expect(above > (steps.includes('scroll') ? 1 : 2), `only ${above} deleted emotes above the text`);
  const scrolled = await page.evaluate(
    async ({ root, steps, frames }) => {
      const list = document.querySelector(root);
      const real = window.requestAnimationFrame;
      const later = [];
      const pass = () =>
        new Promise((go) => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = go;
          port2.postMessage(null);
        });
      const broken = () => list.querySelectorAll('[data-media-broken]').length;
      let scrolled = 0;
      window.framesHeld = true;
      window.requestAnimationFrame = (run) => later.push(run);
      for (const step of steps) {
        const was = broken();
        if (frames[step]) for (const frame of frames[step]) window.hear(frame);
        else if (step === 'scroll') {
          const at = list.scrollTop;
          const room = Number(list.dataset.room ?? 0);
          if (room === 0) throw new Error('no room was given above the text');
          if (at - 8 >= room + list.clientHeight / 2) throw new Error(`${at}px is not near the top, with ${room}px of room`);
          list.scrollTop = at - 8;
          scrolled += at - list.scrollTop;
          list.dispatchEvent(new Event('scroll'));
        } else window.letGo(step);
        const end = performance.now() + 2000;
        while (step === 'emotes' && broken() === was && performance.now() < end) await pass();
      }
      window.requestAnimationFrame = real;
      for (const run of later) real(run);
      real(() => (window.framesHeld = false));
      return scrolled;
    },
    {
      root,
      steps: order,
      frames: {
        deletion: gone.map((id) => ({ type: 'dm_delete', id, from: 'bob', to: 'ann' })),
        message: [{ type: 'dm', from_id: 'd-bob', ...privateLine(COUNT + 1), text: 'a new line', reactions: [] }],
        reaction: gone.map((id) => ({ type: 'dm_react', id, from: 'bob', to: 'ann', emoji: '\u{1F44D}', on: true }))
      }
    }
  );
  await page.evaluate(() => clearInterval(window.hand));
  await wait(1200);
  const { tops, ids, broken } = await page.evaluate((root) => ({ tops: window.tops, ids: [...document.querySelectorAll(`${root} [data-id]`)].map((row) => Number(row.dataset.id)), broken: document.querySelectorAll(`${root} [data-media-broken]`).length }), root);
  expect(broken === 0, `${broken} emotes are still broken`);
  if (steps.includes('deletion')) expect(!gone.some((id) => ids.includes(id)), 'the deleted lines are still there');
  if (net.older) expect(ids.includes(OLDER[0].id), 'the older page did not come');
  expect(tops.length > 30 && !tops.includes(null), `${tops.length} frames were seen`);
  const off = tops.map((top) => Math.min(Math.abs(top - tops[0]), Math.abs(top - tops[0] - scrolled)));
  const last = tops.at(-1) - tops[0] - scrolled;
  expect(Math.max(...off, Math.abs(last)) < 4, `the line being read moved ${Math.max(...off).toFixed(1)}px, at last ${last.toFixed(1)}px`);
  return `${Math.max(...off).toFixed(1)}px, ${above} deleted emotes above, lookups of ${sizes}`;
};

const UNANCHORED = 'the line being read stays in a browser that does not hold it itself';
const CASES = {
  'the names come back once the server is well': async ({ page, net, root }) => {
    const was = await look(page, root);
    expect(was.broken > 0 && was.names === 'an emote', `while the server is down: ${JSON.stringify(was)}`);
    const early = net.asks.length;
    await wait(3000);
    expect(net.asks.length - early <= 4, `${net.asks.length - early} asks in three seconds`);
    await comesBack(page, net, root);
    const asked = net.asks.length;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await wait(2500);
    expect(net.asks.length === asked, `asked ${net.asks.length - asked} times more for emotes nobody knows`);
    return `${asked} asks`;
  },
  'the line being read stays when names come back above it': stays,
  [UNANCHORED]: stays,
  'a reader at the newest line stays there': async ({ page, net, root }) => {
    await comesBack(page, net, root);
    const gap = await page.evaluate((root) => {
      const list = document.querySelector(`${root} [data-virtuoso-scroller]`) ?? document.querySelector(root);
      return list.scrollHeight - list.scrollTop - list.clientHeight;
    }, root);
    expect(Math.abs(gap) <= 1, `${gap}px from the newest line`);
    return `${gap}px`;
  }
};
const PRIVATE_CASES = {
  'two answers in one frame keep the line being read': together('emotes', 'emotes'),
  'an answer and then an older page keep the line being read': together('emotes', 'older'),
  'an older page and then an answer keep the line being read': together('older', 'emotes'),
  'an answer and then a deletion keep the line being read': together('emotes', 'deletion'),
  'a deletion and then an answer keep the line being read': together('deletion', 'emotes'),
  'an answer and then a new message keep the line being read': together('emotes', 'message'),
  'a new message and then an answer keep the line being read': together('message', 'emotes'),
  'an answer and then a reaction keep the line being read': together('emotes', 'reaction'),
  'two answers around a new message keep the line being read': together('emotes', 'message', 'emotes'),
  'an answer while the reader scrolls near the top keeps the line being read': together('emotes', 'scroll'),
  'an answer, a new message and a scroll near the top keep the line being read': together('emotes', 'message', 'scroll')
};

(async () => {
  const runs = [];
  const results = [];
  const browsers = [];
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    browsers.push(browser);
    for (const where of Object.keys(ROOTS))
      for (const [name, run] of Object.entries(where === 'private' ? { ...CASES, ...PRIVATE_CASES } : CASES)) {
        const title = `${engine} ${where}: ${name}`;
        if (!title.includes(ONLY)) continue;
        runs.push(async () => {
          let opened;
          try {
            opened = await open(browser, where, name !== UNANCHORED, where === 'private' && name in PRIVATE_CASES);
            console.log(`ok   ${title} (${await run({ ...opened, root: ROOTS[where] })})`);
            results.push(true);
          } catch (e) {
            console.log(`FAIL ${title}: ${e.message.split('\n')[0]}`);
            results.push(false);
          } finally {
            await opened?.context.close();
          }
        });
      }
  }
  const next = async () => {
    for (let run = runs.shift(); run; run = runs.shift()) await run();
  };
  await Promise.all(Array.from({ length: LANES }, next));
  await Promise.all(browsers.map((browser) => browser.close()));
  const passed = results.filter(Boolean).length;
  console.log(`${passed}/${results.length} passed`);
  process.exit(passed && passed === results.length ? 0 : 1);
})();
