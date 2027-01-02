const { chromium, webkit } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const PAGE = 50;
const MOST = 300;
const KEPT = 200;
const LEFT = 50;
const STILL_PX = 1;
const COMES_MS = 3000;
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const WORDS = ['that turn was clean', 'lol', 'gg', 'what car is that', 'the rev match tho', 'first time here hi', 'pog', 'a longer line that wraps onto a second row in a narrow chat panel for sure, and then onto a third'];
const PEERS = ['bob', 'cat', 'dan', 'eve'];
const results = [];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
async function until(ready, what, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(25)) if (await ready()) return;
  throw new Error(`never: ${typeof what === 'function' ? await what() : what}`);
}

const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="#557"/></svg>';
const wav = (() => {
  const rate = 8000;
  const size = rate * 60;
  const out = Buffer.alloc(44 + size, 128);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + size, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate, 28);
  out.writeUInt16LE(1, 32);
  out.writeUInt16LE(8, 34);
  out.write('data', 36);
  out.writeUInt32LE(size, 40);
  return out;
})();

function lineOf(n, peer, media) {
  const from = n % 5 < 2 ? 'ann' : peer;
  const line = { id: n, from, to: from === 'ann' ? peer : 'ann', text: `${WORDS[n % 8]} ${n}`, at: T0 + n * 60000, images: [], reply: null };
  if (media && n % 10 === 0) return { ...line, images: [`${peer}${n}`], sizes: { [`${peer}${n}`]: [320, 240] } };
  if (media && n % 25 === 1) return { ...line, text: '', audio: { id: `${peer}${n}`, duration_ms: 60000 } };
  return line;
}

async function open(browser, { count = 1200, phone = false, media = false, unread = 0, delay = 30, view = null, box = null, text = 100, said = null, side = 'left' } = {}) {
  const lineAt = said ?? lineOf;
  const mail = Object.fromEntries(PEERS.map((peer) => [peer, Array.from({ length: peer === 'bob' ? count : 400 }, (_, i) => i + 1)]));
  const net = { asked: [], gate: null, refuses: false, cut: false, sockets: [], mail };
  const host = new URL(BASE).host;
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' } : { viewport: view ?? { width: 1280, height: 800 }, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: 'dark' }));
  });
  if (text !== 100) await context.addInitScript((size) => localStorage.setItem('settings.textSize', JSON.stringify(size)), text);
  if (side !== 'left') await context.addInitScript((side) => localStorage.setItem('settings.panelSide', JSON.stringify(side)), side);
  if (box) await context.addInitScript((dm) => localStorage.setItem('settings.chatLayout.v1', JSON.stringify({ dm })), box);
  await context.routeWebSocket(/.*/, (ws) => {
    if (net.cut) return void ws.close({ code: 1001 });
    net.sockets.push(ws);
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
  });
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const last = (peer) => lineAt(mail[peer].at(-1), peer, media);
  const row = (peer) => ({ id: `d-${peer}`, name: peer, verified: true, avatar: null, bio: '', presence: 'online', last: last(peer), unread: peer === 'bob' ? unread : 0 });
  const answer = (path) => {
    if (path === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
    if (path.includes('/rt/ticket')) return { ticket: 'a'.repeat(32), ttl: 30 };
    if (path === '/api/following') return PEERS.map((name) => ({ name, bio: '', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true, followed_at: '2026-12-02T00:00:00Z', mutual: true }));
    if (path === '/api/dms') return PEERS.map(row);
    if (path === '/api/groups') return [];
    if (path === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
    if (path === '/api/oauth/providers') return { providers: [] };
    if (path === '/api/news') return { posts: [] };
    if (path === '/api/people') return [];
    return undefined;
  };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (url.pathname.startsWith('/api/chat-images/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', headers: { 'cache-control': 'max-age=600' }, body: PICTURE }).catch(() => undefined);
    if (url.pathname.startsWith('/api/chat-audio')) return route.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes' }, body: wav }).catch(() => undefined);
    if (/^\/api\/dm\/\w+\/read$/.test(url.pathname)) return route.fulfill({ status: 204, body: '' }).catch(() => undefined);
    const [, peer, after] = /^\/api\/dm\/(\w+)(\/after)?$/.exec(url.pathname) ?? [];
    if (peer && route.request().method() === 'GET') {
      const before = Number(url.searchParams.get('before') ?? Infinity);
      const id = Number(url.searchParams.get('id'));
      const ask = after ? `after ${id}` : before === Infinity ? 'newest' : `before ${before}`;
      net.asked.push(`${peer} ${ask}`);
      await wait(delay);
      if (ask !== 'newest') await net.gate;
      if (ask !== 'newest' && net.refuses) return json({ error: 'no' }, 503);
      const ids = after ? mail[peer].filter((n) => n > id).slice(0, PAGE) : mail[peer].filter((n) => n < before).slice(-PAGE);
      return json({ name: peer, friends: true, lines: ids.map((n) => lineAt(n, peer, media)) });
    }
    const body = answer(url.pathname);
    return json(body ?? { error: 'none' }, body === undefined ? 404 : 200);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const at = { page, context, net, phone, media, engine: browser.browserType().name() };
  at.arrives = (peer, n = 1) => {
    const lines = Array.from({ length: n }, () => {
      mail[peer].push(mail[peer].at(-1) + 1);
      return last(peer);
    });
    for (const line of lines) net.sockets.at(-1).send(JSON.stringify({ type: 'dm', from_id: `d-${line.from}`, ...line }));
  };
  at.store = (peer = 'bob') =>
    page.evaluate(async (peer) => {
      const { store } = await import('/src/infra/store.ts');
      const { dmReadingAtom, dmThreadsAtom, dmsAtom } = await import('/src/infra/atoms/dm-atoms.ts');
      const thread = store.get(dmThreadsAtom)[peer];
      return { reading: store.get(dmReadingAtom) === peer, ids: (thread?.lines ?? []).map((l) => l.id), away: !!thread?.missed, start: !!thread?.start, loaded: !!thread?.loaded, unread: store.get(dmsAtom).find((d) => d.name === peer)?.unread };
    }, peer);
  at.look = () =>
    page.evaluate(() => {
      const el = document.querySelector('#friend-chat-log');
      if (!el) return null;
      const box = el.getBoundingClientRect();
      const rows = [...el.querySelectorAll('[data-id]')].map((r) => ({ id: Number(r.dataset.id), top: r.getBoundingClientRect().top - box.top, bottom: r.getBoundingClientRect().bottom - box.top }));
      const button = document.querySelector('#friend-chat-latest');
      return { rows: rows.length, seen: rows.filter((r) => r.bottom > 0 && r.top < box.height), top: el.scrollTop, gap: el.scrollHeight - el.scrollTop - el.clientHeight, high: el.clientHeight, fresh: Number(button?.dataset.count ?? 0), paused: button?.dataset.paused === 'true' };
    });
  at.open = async (peer = 'bob') => {
    await page.evaluate(async (peer) => (await import('/src/infra/atoms/dm-atoms.ts')).openDmWith(peer), peer);
    await page.waitForFunction((peer) => document.querySelector('#friend-chat')?.dataset.with === peer && document.querySelectorAll('#friend-chat-log [data-id]').length > 0, peer);
    await wait(200);
  };
  at.show = (state) =>
    page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  at.leave = () => page.evaluate(async () => (await import('/src/infra/atoms/dm-atoms.ts')).hideDms());
  at.scroll = (to) =>
    page.evaluate((to) => {
      const el = document.querySelector('#friend-chat-log');
      el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: to === 'end' ? 1 : -1 }));
      el.scrollTop = to === 'end' ? el.scrollHeight : to;
    }, to);
  at.nearEnd = async () =>
    at.scroll(
      await page.evaluate(() => {
        const el = document.querySelector('#friend-chat-log');
        return el.scrollHeight - el.clientHeight - 1300;
      })
    );
  at.press = () => page.evaluate(() => document.querySelector('#friend-chat-latest').click());
  await page.goto(`${BASE}/people`, { waitUntil: 'domcontentloaded' });
  await until(() => net.sockets.length > 0, 'the live link opens', 60000);
  await until(async () => (await at.store()).unread !== undefined, 'the list of chats is in', 60000);
  return at;
}

const inOrder = (ids) => ids.every((id, i) => i === 0 || id === ids[i - 1] + 1);

async function holds(at, most, when) {
  const { ids } = await at.store();
  const { rows } = await at.look();
  expect(inOrder(ids), `${when}: a line is missing or twice`);
  expect(ids.length <= most, `${when}: ${ids.length} lines are held, ${most} at most`);
  expect(rows <= most, `${when}: ${rows} lines are drawn, ${most} at most`);
  return ids;
}

async function readUp(at, to, most = MOST) {
  for (let i = 0; ; i++) {
    const { ids } = await at.store();
    if (ids[0] <= to) return ids;
    expect(i < 400, `reading up stops at line ${ids[0]}`);
    await at.scroll(0);
    await until(async () => (await at.store()).ids[0] < ids[0], () => `older lines than ${ids[0]}`);
    if (most) await holds(at, most, `reading up at ${ids[0]}`);
  }
}

async function readDown(at) {
  for (let i = 0; ; i++) {
    const { ids, away } = await at.store();
    if (!away) return ids;
    expect(i < 400, `reading down stops at line ${ids.at(-1)}`);
    await at.scroll('end');
    await until(async () => (await at.store()).ids.at(-1) > ids.at(-1) || !(await at.store()).away, () => `newer lines than ${ids.at(-1)}`);
    await holds(at, MOST, `reading down at ${ids.at(-1)}`);
  }
}

const watch = (at, ms) =>
  at.page.evaluate(
    (ms) =>
      new Promise((done) => {
        const el = document.querySelector('#friend-chat-log');
        const place = (row) => row.getBoundingClientRect().top - el.getBoundingClientRect().top;
        const id = [...el.querySelectorAll('[data-id]')].find((row) => place(row) > el.clientHeight / 3).dataset.id;
        const kick = document.createElement('div');
        kick.style.cssText = 'position:fixed;left:-50px;top:0;width:1px;height:1px;visibility:hidden';
        document.body.appendChild(kick);
        const tops = [];
        const seen = new ResizeObserver(() => {
          const row = el.querySelector(`[data-id="${id}"]`);
          tops.push(row ? place(row) : null);
        });
        seen.observe(kick);
        let wide = false;
        const end = performance.now() + ms;
        const tick = () => {
          wide = !wide;
          kick.style.width = wide ? '2px' : '1px';
          if (performance.now() < end) return requestAnimationFrame(tick);
          seen.disconnect();
          kick.remove();
          done({ id: Number(id), tops });
        };
        requestAnimationFrame(tick);
      }),
    ms
  );

async function still(at, act, landed, what) {
  let free;
  at.net.gate = new Promise((done) => (free = done));
  const asked = at.net.asked.length;
  await act();
  await until(() => at.net.asked.length > asked, `${what}: a page is asked for`);
  await wait(150);
  const was = (await at.store()).ids;
  const drawn = watch(at, 900);
  await wait(200);
  at.net.gate = null;
  free();
  const { id, tops } = await drawn;
  const now = (await at.store()).ids;
  expect(landed(was, now), `${what}: the page did not land, ${was[0]}-${was.at(-1)} to ${now[0]}-${now.at(-1)}`);
  expect(!tops.includes(null), `${what}: line ${id} went away while it was on screen`);
  const moved = Math.max(...tops.map((top) => Math.abs(top - tops[0])));
  expect(moved <= STILL_PX, `${what}: the line being read moved ${moved.toFixed(1)}px`);
  return moved;
}

const finger = (at, down) =>
  at.page.evaluate((down) => {
    const el = document.querySelector('#friend-chat-log');
    if (down) el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    else window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
  }, down);

const wheelsFarUp = async (at) => {
  await at.scroll('end');
  await wait(300);
  await at.scroll(await at.page.evaluate(() => document.querySelector('#friend-chat-log').scrollHeight - 5000));
  await wait(1200);
  const bar = await at.page.locator('#friend-chat-latest').boundingBox();
  const box = await at.page.locator('#friend-chat-log').boundingBox();
  await at.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await at.page.mouse.wheel(0, -500);
  return async () => {
    await at.page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2);
    await at.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  };
};

const touchesOf = async (at) => {
  if (at.engine === 'chromium') {
    const cdp = await at.context.newCDPSession(at.page);
    return (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [point] });
  }
  return (type, { x, y }) =>
    at.page.evaluate(
      ([type, x, y]) => {
        const touches = type === 'touchEnd' ? [] : [{ clientX: x, clientY: y }];
        const el = document.querySelector('#friend-chat-log');
        if (type === 'touchStart') window.under = document.elementFromPoint(x, y);
        window.under.dispatchEvent(Object.assign(new Event(type.toLowerCase(), { bubbles: true, cancelable: true }), { touches, changedTouches: [{ clientX: x, clientY: y }] }));
        if (type === 'touchMove') el.dispatchEvent(new Event('scroll'));
      },
      [type, x, y]
    );
};

const meetsGlide = async (at, left, by, hold, count) => {
  for (let turn = 0; turn < 5; turn++) {
    const done = await fingerInGlide(at, left, by, hold, count);
    if (done.met > 150) return done;
  }
  throw new Error('the glide was over before the finger came, 5 times');
};

const fingerInGlide = async (at, left, by, hold = 90, count = 0) => {
  await at.scroll('end');
  await wait(300);
  await at.scroll(await at.page.evaluate(() => document.querySelector('#friend-chat-log').scrollHeight - 3000));
  await wait(1200);
  const far = await at.look();
  expect(far.paused && far.gap > 700, `not far up before the press: ${Math.round(far.gap)}px, paused ${far.paused}`);
  const box = await at.page.locator('#friend-chat-log').boundingBox();
  const point = { x: box.x + box.width / 2, y: box.y + box.height * 0.4 };
  const touch = await touchesOf(at);
  const came = await at.page.evaluate(
    async ([left, ms]) => {
      const el = document.querySelector('#friend-chat-log');
      const gap = () => el.scrollHeight - el.scrollTop - el.clientHeight;
      window.metAt = 0;
      el.addEventListener('touchstart', () => (window.metAt = gap()), { once: true, passive: true, capture: true });
      document.querySelector('#friend-chat-latest').click();
      for (const until = performance.now() + ms; gap() > left && performance.now() < until; ) await new Promise(requestAnimationFrame);
      return gap();
    },
    [left, COMES_MS]
  );
  expect(came <= left, `the chat did not glide: ${Math.round(came)}px from the end ${COMES_MS / 1000} s after the press`);
  await touch('touchStart', point);
  for (let step = 0; by && step < 10; step++) {
    point.y += by / 10;
    await touch('touchMove', point);
    await wait(16);
  }
  await wait(hold);
  await touch('touchEnd', point);
  const lifted = await at.look();
  if (count) at.arrives('bob', count);
  const met = await at.page.evaluate(() => window.metAt);
  await wait(2000);
  return { met, lifted, now: await at.look() };
};

const pullsFromLostPicture = async (at, up) => {
  await at.scroll('end');
  await wait(300);
  const [top, x] = await at.page.evaluate((up) => {
    const el = document.querySelector('#friend-chat-log');
    const picture = [...el.querySelectorAll('[data-media-box] img')].at(-up).getBoundingClientRect();
    return [el.scrollTop + picture.top + picture.height / 2 - el.getBoundingClientRect().top - el.clientHeight / 2, picture.left + picture.width / 2];
  }, up);
  await at.scroll(top);
  await wait(1200);
  const { gap, paused } = await at.look();
  expect(paused && gap > 700, `not far up before the press: ${Math.round(gap)}px, paused ${paused}`);
  const box = await at.page.locator('#friend-chat-log').boundingBox();
  const point = { x, y: box.y + box.height / 2 };
  const under = await at.page.evaluate(({ x, y }) => document.elementFromPoint(x, y).tagName, point);
  expect(under === 'IMG', `no picture under the finger but ${under}`);
  const touch = await touchesOf(at);
  await at.page.evaluate(() => {
    const el = document.querySelector('#friend-chat-log');
    window.pull = { gap: 0, gone: false };
    const met = ({ target }) => {
      window.touched = target;
      target.addEventListener('touchmove', () => (window.pull = { gap: el.scrollHeight - el.scrollTop - el.clientHeight, gone: !target.isConnected }), { once: true, passive: true });
      setTimeout(() => target.dispatchEvent(new Event('error')));
    };
    el.addEventListener('touchstart', met, { once: true, passive: true, capture: true });
    document.querySelector('#friend-chat-latest').click();
  });
  await touch('touchStart', point);
  await at.page.waitForFunction(() => !window.touched.isConnected, null, { polling: 'raf', timeout: COMES_MS });
  for (let step = 0; step < 10; step++) {
    point.y += 22;
    await touch('touchMove', point);
    await wait(16);
  }
  await touch('touchEnd', point);
  const pull = await at.page.evaluate(() => window.pull);
  await wait(2000);
  return { pull, now: await at.look() };
};

const TALL = { view: { width: 1440, height: 2300 }, box: { x: 20, y: 8, w: 700, h: 2284 } };
const grow = async (at) => {
  const { x, y, width, height } = await at.page.locator('#friend-chat').boundingBox();
  await at.page.mouse.move(x + width - 2, y + height - 2);
  await at.page.mouse.down();
  await at.page.mouse.move(x + width - 2, TALL.view.height - 20, { steps: 4 });
  await at.page.mouse.up();
};

const turn = async (at, dy, times) => {
  const box = await at.page.locator('#friend-chat-log').boundingBox();
  await at.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < times; i++) {
    await at.page.mouse.wheel(0, dy);
    await wait(40);
  }
  await wait(600);
};
const pageTop = (at) => at.page.evaluate(() => Math.round(window.scrollY));
const tallPage = async (at, to) => {
  await at.page.evaluate((to) => {
    const more = document.createElement('div');
    more.style.height = '3000px';
    document.body.append(more);
    window.scrollTo({ top: to, behavior: 'instant' });
  }, to);
  await wait(400);
  expect((await pageTop(at)) === to, `the page is at ${await pageTop(at)}px, not at ${to}`);
};
const SITE = 'example.com';
const withAddress = (n, peer) => {
  const line = { ...lineOf(n, peer), text: SITE };
  return n > 2 ? { ...line, embed: { url: `https://${SITE}/`, site: null, title: 'a page about roses', image: null } } : line;
};

const ADDRESSES = ['https://a.example/', 'https://garden-news.example/'];
const withLongAddress = (n, peer) => {
  const line = { ...lineOf(n, peer), text: ADDRESSES[n % 2] };
  return n % 2 ? { ...line, embed: { url: ADDRESSES[1], site: null, title: 'roses in june', image: null } } : line;
};
const edges = (at) =>
  at.page.evaluate(() => {
    const { left, right, width, height } = document.querySelector('#friend-chat').getBoundingClientRect();
    return { left, right, width, height, room: document.documentElement.clientWidth };
  });
const SIDEBAR_PX = 300;

const CASES = {
  'large text opens a chat window wide enough for longer addresses': async (browser) => {
    const at = await open(browser, { count: 6, text: 125, said: withLongAddress });
    await at.open();
    const { rows, short } = await at.page.evaluate(() => {
      const lines = [...document.querySelectorAll('#friend-chat-log [data-id]')];
      const links = lines.map((row) => row.querySelector('[data-bubble-words] a')).filter((a) => a.textContent === 'https://a.example/');
      const sites = [...document.querySelectorAll('#friend-chat-log [data-site-address]')];
      return { rows: links.map((a) => a.getClientRects().length), short: sites.map((site) => Math.ceil(site.lastElementChild.getBoundingClientRect().width - site.getBoundingClientRect().width)) };
    });
    expect(rows.length === 3 && short.length === 3, `${rows.length} addresses and ${short.length} cards are drawn`);
    expect(rows.every((n) => n === 1), `the addresses are on ${rows.join(', ')} rows`);
    expect(short.every((px) => px <= 0), `the cards are ${short.join(', ')}px too narrow for the site`);
    return at;
  },
  'the chat window stays in the page and off the sidebar at every text size': async (browser) => {
    let at;
    for (const side of ['left', 'right'])
      for (const text of [100, 125])
        for (const width of [768, 1024, 1280]) {
          await at?.context.close();
          at = await open(browser, { count: 6, text, side, view: { width, height: 800 } });
          await at.open();
          const was = await edges(at);
          const where = `${side}, ${text}, ${width}px`;
          const free = side === 'left' ? [SIDEBAR_PX, was.room] : [0, was.room - SIDEBAR_PX];
          expect(was.left >= free[0] && was.right <= free[1], `${where}: the window is from ${was.left} to ${was.right}`);
          expect(text > 100 || was.width === 400, `${where}: the window is ${was.width}px wide`);
        }
    return at;
  },
  'a chat window somebody sized keeps its width with large text': async (browser) => {
    const at = await open(browser, { count: 6, text: 125, box: { x: 500, y: 100, w: 360, h: 400 } });
    await at.open();
    const { left, width, height } = await edges(at);
    expect(left === 500 && width === 360 && height === 400, `the window is ${width} by ${height} at ${left}`);
    return at;
  },
  'large text leaves an address whole beside the buttons': async (browser) => {
    const at = await open(browser, { count: 4, text: 125, said: withAddress, view: { width: 1280, height: 1000 }, box: { x: 500, y: 20, w: 400, h: 900 } });
    await at.open();
    const seen = [];
    for (const n of [1, 2, 3, 4]) {
      await at.page.mouse.move(900, 6);
      await at.page.locator(`#friend-chat-log [data-id="${n}"] [data-bubble]`).hover();
      await until(() => at.page.evaluate((n) => !!document.querySelector(`#friend-chat-log [data-id="${n}"] [data-line-actions]`).style.top, n), `the buttons stand beside line ${n}`, 3000);
      seen.push(
        await at.page.evaluate((n) => {
          const row = document.querySelector(`#friend-chat-log [data-id="${n}"]`);
          const box = (what) => row.querySelector(what)?.getBoundingClientRect();
          const words = row.querySelector('[data-bubble-words] > span');
          const site = row.querySelector('[data-site-address]');
          const [bar, bubble, room, name] = [box('[data-line-actions]'), box('[data-bubble]'), site?.getBoundingClientRect(), site?.lastElementChild.getBoundingClientRect()];
          return { rows: words.getClientRects().length, over: bar.left < bubble.right && bubble.left < bar.right, short: site ? Math.ceil(name.width - room.width) : 0 };
        }, n)
      );
    }
    seen.forEach(({ rows, over, short }, i) => {
      expect(rows === 1, `line ${i + 1}: the address is on ${rows} rows`);
      expect(!over, `line ${i + 1}: the buttons lie on the bubble`);
      expect(short <= 0, `line ${i + 1}: the card is ${short}px too narrow for the site`);
    });
    return at;
  },
  'a click on back to latest far up as a wheel glides ends at the newest line': async (browser) => {
    const at = await open(browser);
    await at.open();
    const short = [];
    for (let i = 0; i < 10; i++) {
      const click = await wheelsFarUp(at);
      await wait(i % 2 ? 60 : 0);
      await click();
      await wait(1000);
      const { gap, paused } = await at.look();
      if (gap > 1 || paused) short.push(Math.round(gap));
    }
    expect(short.length === 0, `${short.length} of 10 clicks ended short of the newest line, by ${short.join(', ')}px`);
    return at;
  },
  'a wheel up right after a click on back to latest pauses the chat': async (browser) => {
    const at = await open(browser);
    await at.open();
    for (const ms of [0, 30, 60, 200]) {
      const click = await wheelsFarUp(at);
      await wait(60);
      await click();
      await wait(ms);
      await at.page.mouse.wheel(0, -400);
      await wait(1200);
      const { gap, paused } = await at.look();
      expect(gap > 48 && paused, `a wheel ${ms} ms after the click: ${Math.round(gap)}px from the end, paused ${paused}`);
    }
    return at;
  },
  'a finger that pulls back as the chat glides to its newest line stops it there': async (browser) => {
    const at = await open(browser, { phone: true });
    await at.open();
    const rests = [];
    for (const left of [2000, 2000, 1000]) {
      const { lifted, now } = await meetsGlide(at, left, 220);
      expect(now.paused && now.gap >= lifted.gap - 1 && now.gap > 150, `a pull ${left}px before the end: ${Math.round(lifted.gap)}px from the end at the lift, then ${Math.round(now.gap)}px, paused ${now.paused}`);
      rests.push(Math.round(now.gap));
    }
    return Object.assign(at, { info: `${rests.join(', ')}px from the end` });
  },
  'a tap or a swipe down as the chat glides to its newest line lets it arrive': async (browser) => {
    const at = await open(browser, { phone: true });
    await at.open();
    for (const by of [0, 6, -200]) {
      const { now } = await meetsGlide(at, 2000, by);
      expect(now.gap <= 1 && !now.paused, `a finger that moves ${by}px: ${Math.round(now.gap)}px from the end, paused ${now.paused}`);
    }
    return at;
  },
  'a finger that taps the chat as it glides down does not keep lines that come in then out of sight': async (browser) => {
    const at = await open(browser, { phone: true });
    await at.open();
    for (const left of [2000, 2000, 1000]) {
      const { now } = await meetsGlide(at, left, 0, 40, 3);
      expect(now.gap <= 1 && !now.paused && now.fresh === 0, `a tap ${left}px before the end, then 3 new lines: ${Math.round(now.gap)}px from the end, paused ${now.paused}`);
    }
    return at;
  },
  'a finger that pulls back on a picture that failed under it stops the glide to the newest line there': async (browser) => {
    const at = await open(browser, { phone: true, media: true });
    await at.open();
    await readUp(at, 1101);
    const rests = [];
    for (const up of [7, 6, 5, 4, 3]) {
      const { pull, now } = await pullsFromLostPicture(at, up);
      if (!pull.gone || pull.gap <= 150) continue;
      expect(now.paused && now.gap >= pull.gap - 1, `a pull ${Math.round(pull.gap)}px before the end: then ${Math.round(now.gap)}px, paused ${now.paused}`);
      rests.push(Math.round(now.gap));
      if (rests.length === 2) return Object.assign(at, { info: `${rests.join(', ')}px from the end` });
    }
    throw new Error('the glide was over before the finger pulled, 5 times');
  },
  'wheel turns while reading back leave the page behind the chat alone, also while an older page is late': async (browser) => {
    const at = await open(browser);
    await tallPage(at, 700);
    await at.open();
    let free;
    at.net.gate = new Promise((done) => (free = done));
    for (let i = 0; i < 12 && (await at.look()).top > 0; i++) await turn(at, -240, 10);
    expect((await at.look()).top === 0, 'the chat never came to its top');
    await turn(at, -240, 10);
    expect((await pageTop(at)) === 700, `the page slid from 700 to ${await pageTop(at)}px at the top of the chat`);
    at.net.gate = null;
    free();
    await until(async () => (await at.store()).ids[0] < 1151, 'the older page lands');
    await turn(at, 240, 3);
    expect((await pageTop(at)) === 700, `the page slid from 700 to ${await pageTop(at)}px on the way down`);
    return at;
  },
  'a wheel down over a chat at its end moves the page in every window size': async (browser) => {
    const moves = [];
    let last;
    for (const [width, height] of [[1300, 800], [1023, 700], [768, 1024], [700, 900], [1280, 480]]) {
      const at = await open(browser, { view: { width, height } });
      if (width >= 768) {
        await tallPage(at, 700);
        const bar = await at.page.evaluate(() => window.innerWidth - document.documentElement.clientWidth);
        if (bar > 0) await at.page.setViewportSize({ width: width + bar, height });
        await at.open();
        const under = await at.page.evaluate(() => Math.round(document.querySelector('#friend-chat-text').getBoundingClientRect().bottom - window.innerHeight));
        expect(under <= 0, `${width}x${height}: the writing box is ${under}px below the screen edge`);
        await turn(at, 120, 4);
        const early = await pageTop(at);
        await at.page.evaluate(async () => (await import('/src/infra/atoms/dm-atoms.ts')).openDmLine('bob', 1200));
        await wait(400);
        await turn(at, 120, 4);
        const rested = await pageTop(at);
        expect(early > 700, `${width}x${height}: the page stands still under a chat at its end`);
        expect(rested > early, `${width}x${height}: the page stands still after a jump to the newest line`);
        await turn(at, -120, 4);
        await until(async () => (await at.look()).gap > 100, `${width}x${height}: the chat reads back`);
        expect((await pageTop(at)) === rested, `${width}x${height}: the page went along up, ${rested} to ${await pageTop(at)}px`);
        for (let i = 0; i < 20 && (await at.look()).gap > 1; i++) await turn(at, 120, 2);
        await turn(at, 120, 4);
        expect((await pageTop(at)) > rested, `${width}x${height}: the page stands still once the chat is back at its end`);
        moves.push(`${width}x${height}`);
      } else {
        await at.open();
        await turn(at, -120, 4);
        expect((await at.look()).gap > 100, `${width}x${height}: the chat does not read back in its sheet`);
      }
      await at.context.close();
      last = at;
    }
    return Object.assign(last, { info: moves.join(', ') });
  },
  'a wheel over a chat too short to scroll moves the page, also after a jump': async (browser) => {
    const at = await open(browser, { count: 3 });
    await tallPage(at, 700);
    await at.open();
    const { high, gap, top } = await at.look();
    expect(top + gap === 0, `it scrolls by ${top + gap}px in ${high}`);
    await turn(at, -120, 2);
    const up = await pageTop(at);
    expect(up < 700, 'the page stands still');
    await at.page.evaluate(async () => (await import('/src/infra/atoms/dm-atoms.ts')).openDmLine('bob', 2));
    await wait(500);
    await turn(at, 120, 4);
    expect((await pageTop(at)) > up, 'the page stands still after a jump');
    return at;
  },
  'a low window and a touch screen scroll as before': async (browser) => {
    const phone = await open(browser, { phone: true });
    await phone.open();
    await phone.scroll(400);
    await wait(400);
    const held = await phone.page.evaluate(() => getComputedStyle(document.querySelector('#friend-chat-log')).overscrollBehaviorY);
    await phone.context.close();
    expect(held === 'auto', `the chat on a phone has overscroll ${held}`);
    const at = await open(browser, { view: { width: 1280, height: 480 } });
    await tallPage(at, 700);
    await at.open();
    let free;
    at.net.gate = new Promise((done) => (free = done));
    for (let i = 0; i < 20 && (await at.look()).top > 0; i++) await turn(at, -240, 10);
    await turn(at, -240, 5);
    free();
    expect((await pageTop(at)) < 700, 'the page stands still in a low window');
    return at;
  },
  'at the newest line a chat holds the newest 200': async (browser) => {
    const at = await open(browser);
    await at.open();
    await readUp(at, 901);
    await readDown(at);
    await at.scroll('end');
    await until(async () => {
      const { ids, reading } = await at.store();
      return !reading && ids.length === KEPT && (await at.look()).gap <= 1;
    }, async () => `the older lines go, ${(await at.store()).ids.length} held`);
    const asked = at.net.asked.length;
    for (let i = 0; i < 6; i++) {
      at.arrives('bob', 5);
      const newest = at.net.mail.bob.at(-1);
      await until(async () => (await at.store()).ids.at(-1) === newest, 'new lines come in');
    }
    await wait(300);
    const ids = await holds(at, KEPT, 'after 30 new lines');
    expect(ids[0] === 1031 && ids.at(-1) === 1230, `${ids[0]} to ${ids.at(-1)} are held`);
    expect((await at.look()).gap <= 1, 'the newest line is on screen');
    expect(at.net.asked.length === asked, `asked for ${at.net.asked.slice(asked)}`);
    return at;
  },
  'reading back to the first line and down again never holds more': async (browser) => {
    const at = await open(browser);
    await at.open();
    await readUp(at, 1);
    expect((await at.store()).away, 'the newest lines were let go');
    await readDown(at);
    const ids = (await at.store()).ids;
    expect(ids.at(-1) === 1200, `the newest held is ${ids.at(-1)}`);
    const pages = at.net.asked.filter((ask) => ask !== 'bob newest');
    expect(new Set(pages).size === pages.length, 'a page was asked for twice');
    at.arrives('bob');
    await until(async () => (await at.store()).ids.at(-1) === 1201, 'live lines join in again');
    await holds(at, MOST, 'after a new line');
    return at;
  },
  'lines that come in while reading back are counted, and one press goes to the newest': async (browser) => {
    const at = await open(browser);
    await at.open();
    await readUp(at, 601);
    await at.scroll(700);
    await wait(200);
    const was = await at.store();
    const place = await at.look();
    at.arrives('bob', 230);
    await until(async () => (await at.look()).fresh === 230, async () => `230 new, ${(await at.look()).fresh} counted`);
    expect(JSON.stringify((await at.store()).ids) === JSON.stringify(was.ids), 'the lines held changed');
    expect(Math.abs((await at.look()).seen[0].top - place.seen[0].top) <= STILL_PX, 'the text moved');
    const asked = at.net.asked.length;
    await at.press();
    await until(async () => (await at.look()).seen.at(-1)?.id === 1430, 'the newest line is on screen');
    await wait(400);
    const now = await at.look();
    expect(now.gap <= 1 && now.fresh === 0 && !now.paused, `at the end: ${JSON.stringify({ ...now, seen: undefined })}`);
    expect(JSON.stringify(at.net.asked.slice(asked)) === '["bob newest"]', `asked for ${at.net.asked.slice(asked)}`);
    await holds(at, KEPT, 'after the press');
    return at;
  },
  'leaving keeps the newest 50, and opening again draws them at once': async (browser) => {
    const at = await open(browser);
    await at.open();
    await readUp(at, 301);
    await at.leave();
    await until(async () => (await at.store()).loaded, 'the newest lines are kept');
    let { ids } = await at.store();
    expect(ids.length <= LEFT && ids.at(-1) === 1200, `${ids.length} lines are held after leaving, up to ${ids.at(-1)}`);
    await at.open();
    const now = await at.look();
    expect(now.gap <= 1 && now.rows >= 20, `opened again with ${now.rows} lines, ${now.gap}px from the end`);
    await readUp(at, 951);
    await at.scroll('end');
    await wait(300);
    await at.leave();
    await until(async () => (await at.store()).loaded, 'the newest lines are kept');
    ({ ids } = await at.store());
    expect(ids.length === LEFT && ids.at(-1) === 1200, `${ids.length} lines are held after leaving at the newest`);
    return at;
  },
  'a jump to an old line lands on it with lines on both sides': async (browser) => {
    const at = await open(browser);
    await at.open();
    await at.page.evaluate(async () => (await import('/src/infra/atoms/dm-atoms.ts')).openDmLine('bob', 400));
    await until(async () => (await at.look()).seen.some((row) => row.id === 400), 'the old line is on screen');
    const ids = await holds(at, MOST, 'after the jump');
    expect(ids[0] < 400 && ids.at(-1) > 400, `${ids[0]} to ${ids.at(-1)} are held`);
    await readDown(at);
    return at;
  },
  'a window taller than the newest 50 lines fills up with older ones': async (browser) => {
    const at = await open(browser, TALL);
    await at.open();
    const full = async (what) => {
      await until(async () => (await at.look()).rows > PAGE, `${what}: more than ${PAGE} lines are drawn`, 5000);
      await wait(500);
      const now = await at.look();
      expect(now.gap <= 1 && now.top > 0 && !now.paused, `${what}: ${JSON.stringify({ ...now, seen: undefined })}`);
      await holds(at, KEPT, what);
    };
    await full('opened');
    expect(JSON.stringify(at.net.asked) === '["bob newest","bob before 1151"]', `asked for ${at.net.asked}`);
    await at.leave();
    await at.open();
    await full('opened again');
    await at.open('cat');
    await full('the next friend');
    return at;
  },
  'a window made taller fills up, and asks once when that fails': async (browser) => {
    const at = await open(browser, { ...TALL, view: { width: 1440, height: 800 } });
    await at.open();
    await wait(500);
    expect((await at.look()).rows === PAGE && at.net.asked.length === 1, `a low window asked for ${at.net.asked}`);
    at.net.refuses = true;
    await at.page.setViewportSize(TALL.view);
    await grow(at);
    await wait(800);
    const asked = at.net.asked.length;
    await wait(1500);
    expect(asked > 1 && at.net.asked.length === asked, `${asked} pages asked for, then ${at.net.asked.length}`);
    at.net.refuses = false;
    await at.page.setViewportSize({ width: 1440, height: 2250 });
    await until(async () => (await at.look()).rows > PAGE, 'older lines come in at the next size');
    return at;
  },
  'a tall window stops at the first line': async (browser) => {
    let at;
    for (const [count, asks] of [
      [PAGE - 1, 1],
      [PAGE, 2],
      [PAGE + 3, 2]
    ]) {
      await at?.context.close();
      at = await open(browser, { ...TALL, count });
      await at.open();
      await until(async () => (await at.look()).rows === count, `all ${count} lines are drawn`);
      await wait(800);
      expect(at.net.asked.length === asks, `${count} lines: asked for ${at.net.asked}`);
    }
    return at;
  },
  'a hidden tab asks once for newer lines while the server is down, and reads on when it is shown': async (browser) => {
    const at = await open(browser);
    await at.open();
    const { ids } = await readUp(at, 701).then(() => at.store());
    await at.show('hidden');
    at.net.refuses = true;
    at.net.cut = true;
    for (const ws of at.net.sockets) await ws.close({ code: 1001 }).catch(() => undefined);
    const asked = at.net.asked.length;
    await at.nearEnd();
    await wait(10000);
    const down = at.net.asked.slice(asked).filter((ask) => ask.includes('after'));
    expect(down.length === 1, `hidden and down for 10 s: asked for ${at.net.asked.slice(asked)}`);
    at.net.refuses = false;
    at.net.cut = false;
    await at.show('visible');
    await until(async () => (await at.store()).ids.at(-1) > ids.at(-1), 'newer lines come in once it is shown', 40000);
    await holds(at, MOST, 'after the outage');
    return at;
  },
  'scrolled to the top while the held lines are checked after a lost link: the older page comes': async (browser) => {
    const at = await open(browser);
    await at.open();
    await readUp(at, 1001);
    await at.scroll(5000);
    await wait(300);
    let free;
    at.net.gate = new Promise((done) => (free = done));
    const asked = at.net.asked.length;
    await at.net.sockets.at(-1).close({ code: 1001 });
    await until(() => at.net.asked.length === asked + 2, () => `the check of the held lines, asked for ${at.net.asked.slice(asked)}`, 20000);
    at.net.gate = null;
    await at.scroll(0);
    await until(async () => (await at.store()).ids[0] <= 951, 'the older page');
    const was = (await at.store()).ids;
    free();
    await wait(500);
    expect(JSON.stringify((await at.store()).ids) === JSON.stringify(was), 'the late answer changed the lines');
    await holds(at, MOST, 'after the late answer');
    return at;
  },
  'a voice message keeps playing when its line is let go': async (browser) => {
    const at = await open(browser, { media: true });
    await at.open();
    const heard = await at.page.evaluate(async () => {
      const audio = [...document.querySelectorAll('#friend-chat-log audio')].at(-1);
      window.heard = audio;
      audio.muted = true;
      await audio.play().catch((e) => (window.refused = String(e)));
      return window.refused ?? 'plays';
    });
    if (heard !== 'plays') return at;
    await readUp(at, 501);
    const on = await at.page.evaluate(() => ({ paused: window.heard.paused, there: window.heard.isConnected, away: document.querySelectorAll('[data-put-away]').length }));
    expect(!on.paused && on.there && on.away === 1, JSON.stringify(on));
    await at.page.evaluate(() => window.heard.pause());
    await until(async () => at.page.evaluate(() => document.querySelectorAll('[data-put-away]').length === 0), 'the line goes once it is quiet');
    return at;
  }
};

for (const phone of [false, true]) {
  const on = phone ? 'on a phone' : 'in the window';
  CASES[`nothing moves as lines come and go at either end ${on}`] = async (browser) => {
    const at = await open(browser, { phone });
    await at.open();
    const moved = [];
    for (let i = 0; i < 7; i++) moved.push(await still(at, () => at.scroll(i % 2 ? 0 : 30), (was, now) => now[0] < was[0], `older page ${i + 1}`));
    expect((await at.store()).away, 'the newest lines were let go');
    const first = (await at.store()).ids[0];
    for (let i = 0; i < 5 && (await at.store()).away; i++)
      moved.push(
        await still(
          at,
          at.nearEnd,
          (was, now) => now.at(-1) > was.at(-1),
          `newer page ${i + 1}`
        )
      );
    expect((await at.store()).ids[0] > first, 'the oldest lines were let go');
    return Object.assign(at, { info: `${Math.max(...moved).toFixed(2)}px` });
  };
  CASES[`nothing moves under a finger ${on}`] = async (browser) => {
    const at = await open(browser, { phone });
    await at.open();
    await readUp(at, 701);
    await wait(700);
    const moved = [];
    await finger(at, true);
    for (let i = 0; i < 5 && (await at.store()).away; i++) {
      moved.push(await still(at, at.nearEnd, (was, now) => now.at(-1) > was.at(-1), `newer page ${i + 1}`));
    }
    const drawn = watch(at, 1200);
    await wait(100);
    await finger(at, false);
    const { tops } = await drawn;
    moved.push(...tops.map((top) => Math.abs(top - tops[0])));
    expect(Math.max(...moved) <= STILL_PX, `the text moved ${Math.max(...moved)}px once the finger was up`);
    const room = await at.page.evaluate(() => document.querySelector('#friend-chat-log').dataset.room);
    expect(room === undefined, `${room}px are still kept free above the lines`);
    return Object.assign(at, { info: `${Math.max(...moved).toFixed(2)}px` });
  };
}

async function main() {
  const jobs = [];
  for (const engine of ENGINES) {
    const browser = await { chromium, webkit }[engine].launch(engine === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
    jobs.push(
      (async () => {
        const left = Object.entries(CASES).filter(([name]) => ONLY.test(name));
        const lane = async () => {
          for (let next = left.shift(); next; next = left.shift()) {
            const [name, run] = next;
            const t0 = Date.now();
            let at;
            try {
              at = await run(browser);
              results.push(true);
              console.log(`PASS  ${engine.padEnd(8)} ${name}  ${Date.now() - t0} ms  ${at.info ?? ''}`);
            } catch (e) {
              results.push(false);
              console.log(`FAIL  ${engine.padEnd(8)} ${name}  ${Date.now() - t0} ms\n      ${e.message}`);
            }
            await at?.context.close();
          }
        };
        await Promise.all(Array.from({ length: Number(process.env.LANES || 2) }, lane));
        await browser.close();
      })()
    );
  }
  await Promise.all(jobs);
  console.log(`${results.filter(Boolean).length}/${results.length} passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
}

module.exports = { open, readUp, readDown, until, wait, lineOf };
if (require.main === module) void main();
