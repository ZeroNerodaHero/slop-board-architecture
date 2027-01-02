const { chromium, webkit } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const NAME = 'bigroom';
const PAGE = 50;
const FIRST = 100;
const MOST = 300;
const KEPT = 200;
const UNDER_HAND = 600;
const SWIPE_REST_MS = 200;
const STUCK_SWIPES = 8;
const LEFT = 50;
const OPENINGS = 4;
const BLANK_OPENINGS = 5;
const TURNS = 8;
const TURN_PX = 100;
const TURNED_PX = 250;
const STILL_PX = 1;
const OLDER_STILL_PX = 20;
const FAR_PX = 900;
const PRESSES = 5;
const FAR_TURNS = 28;
const FAR_TURN_PX = 120;
const COVERED = 0.6;
const EMPTY_FRAMES = 2;
const LIST = '#chat-lines [data-virtuoso-scroller]';
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const WORDS = ['that turn was clean', 'lol', 'gg', 'what car is that', 'the rev match tho', 'first time here hi', 'pog', 'a longer line that wraps onto a second row in a narrow chat panel for sure, and then onto a third'];
const CHANNELS = ['general', 'side', 'memes', 'clips'];
const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false };
const ROOM = { name: NAME, badge: 'big', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, perms: PERMS, roles: [], channels: CHANNELS.map((name) => ({ name, about: '', home: name === 'general', can_delete: false })), roster: [], roster_next: null };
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
const results = [];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
async function until(ready, what, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(25)) if (await ready()) return;
  throw new Error(`never: ${typeof what === 'function' ? await what() : what}`);
}

const idOf = (n) => `${T0 + n * 60000}-0`;
const numberOf = (id) => (Number(id.split('-')[0]) - T0) / 60000;

function lineOf(n, channel = 'general', media = false, uneven = false) {
  const from = uneven ? (Math.floor(n / 3) % 2 ? 'user1' : 'ann') : n % 5 < 2 ? 'ann' : `user${(n >> 1) % 5}`;
  const text = uneven ? `line ${n}${' long words that wrap onto more lines'.repeat((n * 7) % 9)}` : `${WORDS[n % 8]} ${n}`;
  const line = { id: idOf(n), from, channel, text, verified: true, groups: [], avatar: null, at: T0 + n * 60000, images: [] };
  if (media && n % 10 === 0) return { ...line, images: [`${channel}${n}`], sizes: { [`${channel}${n}`]: [320, 240] } };
  if (media && n % 25 === 1) return { ...line, text: '', audio: { id: `${channel}${n}`, duration_ms: 60000 } };
  return line;
}

async function open(browser, { count = 1200, phone = false, media = false, uneven = false, delay = 30, view = null, first = FIRST, text = 100, pins = false } = {}) {
  const said = Object.fromEntries(CHANNELS.map((name) => [name, Array.from({ length: name === 'general' ? count : 400 }, (_, i) => i + 1)]));
  const net = { asked: [], gate: null, refuses: false, cut: false, sockets: [], said };
  const host = new URL(BASE).host;
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' } : { viewport: view ?? { width: 1280, height: 800 }, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: 'dark' }));
  });
  if (text !== 100) await context.addInitScript((size) => localStorage.setItem('settings.textSize', JSON.stringify(size)), text);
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
  const lines = (channel, ids) => ids.map((n) => lineOf(n, channel, media, uneven));
  const answer = (path) => {
    if (path === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
    if (path.includes('/rt/ticket')) return { ticket: 'a'.repeat(32), ttl: 30 };
    if (path === `/api/groups/${NAME}`) return pins ? { ...ROOM, perms: { ...PERMS, channels: true } } : ROOM;
    if (path === `/api/groups/${NAME}/messages`) return Object.fromEntries(CHANNELS.map((name) => [name, lines(name, said[name].slice(-first))]));
    if (path === `/api/groups/${NAME}/channels/general/pins`) return { pins: [{ ...lineOf(3), pinned_by: 'ann' }] };
    if (['/api/dms', '/api/groups', '/api/following'].includes(path)) return [];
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
    const [, channel, act, around] = new RegExp(`^/chat/${NAME}/(\\w+)/(\\w+)/?([^/]*)$`).exec(url.pathname) ?? [];
    if (!channel) {
      const body = answer(url.pathname);
      return json(body ?? { error: 'none' }, body === undefined ? 404 : 200);
    }
    const all = said[channel];
    const id = around ? decodeURIComponent(around) : url.searchParams.get('id');
    const at = id && numberOf(id) + (id.endsWith('-0') ? 0 : 0.5);
    const ask = id ? `${act} ${at}` : 'newest';
    net.asked.push(`${channel} ${ask}`);
    const ids = act === 'around' ? all.filter((n) => n > at - 26 && n < at + 25) : act === 'after' ? all.filter((n) => n > at).slice(0, PAGE) : all.filter((n) => !id || n < at).slice(-PAGE);
    await wait(delay);
    if (id) await net.gate;
    if (id && net.refuses) return json({ error: 'no' }, 503);
    return json({ lines: lines(channel, ids) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const at = { page, context, net, phone, media };
  at.arrives = (n = 1, channel = 'general') => {
    for (let i = 0; i < n; i++) {
      said[channel].push(said[channel].at(-1) + 1);
      net.sockets.at(-1).send(JSON.stringify({ type: 'message', topic: `chat:${NAME}/${channel}`, ...lineOf(said[channel].at(-1), channel, media, uneven) }));
    }
  };
  at.store = () =>
    page.evaluate(async (name) => {
      const { store } = await import('/src/infra/store.ts');
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      const numbers = (lines) => lines.map((line) => line.id);
      return { ids: numbers(store.get(room.linesAtom)), away: store.get(room.pinnedAtom), waiting: store.get(room.waitingAtom), tails: Object.fromEntries([...room.tails].map(([name, lines]) => [name, numbers(lines)])) };
    }, NAME).then(({ ids, tails, ...rest }) => ({ ...rest, ids: ids.map(numberOf), tails: Object.fromEntries(Object.entries(tails).map(([name, lines]) => [name, lines.map(numberOf)])) }));
  at.look = () =>
    page.evaluate((list) => {
      const el = document.querySelector(list);
      if (!el) return null;
      const box = el.getBoundingClientRect();
      const rows = [...el.querySelectorAll('[data-id]')].map((r) => ({ id: r.dataset.id, top: r.getBoundingClientRect().top - box.top, bottom: r.getBoundingClientRect().bottom - box.top }));
      const button = document.querySelector('#chat-latest');
      return { tall: el.scrollHeight, rows: rows.length, seen: rows.filter((r) => r.bottom > 0 && r.top < box.height), gap: el.scrollHeight - el.scrollTop - el.clientHeight, high: el.clientHeight, fresh: Number(button?.dataset.count ?? 0), paused: button?.dataset.paused === 'true' };
    }, LIST).then((now) => now && { ...now, seen: now.seen.map((row) => ({ ...row, id: numberOf(row.id) })) });
  at.go = (path) => page.evaluate(async (path) => (await import('/src/router.tsx')).router.navigate(path), path);
  at.hears = () =>
    page.evaluate((list) => {
      const el = document.querySelector(list);
      let heard = false;
      const hear = (e) => {
        heard = true;
        e.stopImmediatePropagation();
      };
      el.addEventListener('wheel', hear, { capture: true });
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: 0 }));
      el.removeEventListener('wheel', hear, { capture: true });
      return heard;
    }, LIST);
  at.open = async (channel = 'general') => {
    await at.go(`/groups/${NAME}${channel === 'general' ? '' : `/${channel}`}`);
    await page.waitForSelector('#chat-lines', { state: 'attached' });
    if (phone) {
      const tab = page.locator('[aria-controls="panel-chat"]');
      await wait(400);
      if (await tab.count()) await tab.first().tap();
    }
    await page.waitForFunction(([list, channel]) => document.querySelector('#channel')?.textContent === `#${channel}` && document.querySelectorAll(`${list} [data-id]`).length > 0, [LIST, channel]);
    await until(async () => (await at.look()).gap <= 1, async () => `the newest line is on screen, ${(await at.look()).gap}px to go`);
    await wait(300);
    await until(() => at.hears(), 'the chat is open and takes the wheel');
  };
  at.show = (state) =>
    page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  at.reload = async () => {
    await page.goto(`${BASE}/people`, { waitUntil: 'domcontentloaded' });
    await wait(500);
    await page.goto(`${BASE}/groups/${NAME}`, { waitUntil: 'commit' });
  };
  at.load = async () => {
    await at.reload();
    await page.waitForFunction(([list, id]) => {
      const row = document.querySelector(`${list} [data-id="${id}"]`)?.getBoundingClientRect();
      const box = document.querySelector(list)?.getBoundingClientRect();
      window.drawn = row && row.top >= box.top && row.bottom <= box.bottom + 1 ? (window.drawn ?? 0) + 1 : 0;
      return window.drawn >= 3;
    }, [LIST, idOf(count)], { polling: 'raf' });
  };
  at.leave = async () => {
    await at.go('/people');
    await page.waitForFunction(() => !document.querySelector('#chat-lines'));
    await wait(300);
  };
  at.scroll = (to) =>
    page.evaluate(([list, to]) => {
      const el = document.querySelector(list);
      el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: to === 'end' ? 1 : -1 }));
      el.scrollTop = to === 'end' ? el.scrollHeight : to === 'near the end' ? el.scrollHeight - el.clientHeight - 1300 : to;
    }, [LIST, to]);
  at.toEnd = () =>
    until(async () => {
      await page.evaluate((list) => {
        const el = document.querySelector(list);
        el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 1 }));
        el.scrollTop += 500;
      }, LIST);
      await wait(60);
      return (await at.look()).gap <= 1;
    }, 'the end is reached');
  at.press = () => page.evaluate(() => document.querySelector('#chat-latest').click());
  await page.goto(`${BASE}/people`, { waitUntil: 'domcontentloaded' });
  await until(() => net.sockets.length > 0, 'the live link opens', 60000);
  return at;
}

const inOrder = (ids) => ids.every((id, i) => i === 0 || id === ids[i - 1] + 1);

async function holds(at, most, when) {
  const { ids, tails } = await at.store();
  expect(inOrder(ids), `${when}: a line is missing or twice`);
  expect(ids.length <= most, `${when}: ${ids.length} lines are held, ${most} at most`);
  for (const [name, lines] of Object.entries(tails)) expect(lines.length <= LEFT, `${when}: ${lines.length} lines of ${name} are held, ${LEFT} at most`);
  return ids;
}

async function readUp(at, to, most = MOST) {
  for (let i = 0; ; i++) {
    const { ids } = await at.store();
    if (ids[0] <= to) return ids;
    expect(i < 400, `reading up stops at line ${ids[0]}`);
    await at.scroll(i % 2 ? 5 : 0);
    const top = async () => {
      const { tall, gap, high } = await at.look();
      return Math.round(tall - gap - high);
    };
    let jumped = Date.now();
    await until(
      async () => {
        if ((await at.store()).ids[0] < ids[0]) return true;
        if (Date.now() - jumped > 1000 && (await top()) > FAR_PX) {
          jumped = Date.now();
          await at.scroll(i % 2 ? 5 : 0);
        }
        return false;
      },
      async () => `older lines than ${ids[0]}, ${await top()}px from the top`
    );
    if (most) await holds(at, most, `reading up at ${ids[0]}`);
  }
}

async function readDown(at) {
  for (let i = 0; ; i++) {
    const { ids, away } = await at.store();
    if (!away) return ids;
    expect(i < 400, `reading down stops at line ${ids.at(-1)}`);
    await until(
      async () => {
        await at.scroll('end');
        await wait(60);
        const now = await at.store();
        return now.ids.at(-1) > ids.at(-1) || !now.away;
      },
      () => `newer lines than ${ids.at(-1)}`
    );
    await holds(at, MOST, `reading down at ${ids.at(-1)}`);
  }
}

const watch = (at, ms) =>
  at.page.evaluate(
    ([list, ms]) =>
      new Promise((done) => {
        const el = document.querySelector(list);
        const place = (row) => row.getBoundingClientRect().top - el.getBoundingClientRect().top;
        const id = [...el.querySelectorAll('[data-id]')].find((row) => place(row) > el.clientHeight / 3).dataset.id;
        const kick = document.createElement('div');
        kick.style.cssText = 'position:fixed;left:-50px;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none';
        let deep = kick;
        for (let i = 0; i < 120; i++) deep = deep.appendChild(document.createElement('div'));
        deep.style.cssText = 'width:1px;height:1px';
        document.body.appendChild(kick);
        const tops = [];
        let wide = false;
        const early = new ResizeObserver(() => (deep.style.width = wide ? '2px' : '1px'));
        const late = new ResizeObserver(() => {
          const row = el.querySelector(`[data-id="${id}"]`);
          tops.push(row ? place(row) : null);
        });
        early.observe(kick);
        late.observe(deep);
        const end = performance.now() + ms;
        const tick = () => {
          wide = !wide;
          kick.style.width = wide ? '2px' : '1px';
          if (performance.now() < end) return requestAnimationFrame(tick);
          early.disconnect();
          late.disconnect();
          kick.remove();
          done({ id, tops });
        };
        requestAnimationFrame(tick);
      }),
    [LIST, ms]
  );

async function still(at, to, landed, what, most = STILL_PX) {
  let free;
  at.net.gate = new Promise((done) => (free = done));
  const asked = at.net.asked.length;
  await at.scroll(to);
  await until(() => at.net.asked.length > asked, `${what}: a page is asked for`);
  await wait(300);
  const was = (await at.store()).ids;
  const drawn = watch(at, 1100);
  await wait(200);
  at.net.gate = null;
  free();
  const { id, tops } = await drawn;
  const now = (await at.store()).ids;
  expect(landed(was, now), `${what}: the page did not land, ${was[0]}-${was.at(-1)} to ${now[0]}-${now.at(-1)}`);
  expect(!tops.includes(null), `${what}: line ${numberOf(id)} went away while it was on screen`);
  const moved = Math.max(...tops.map((top) => Math.abs(top - tops[0])));
  expect(moved <= most, `${what}: the line being read moved ${moved.toFixed(1)}px`);
  return moved;
}

const finger = (at, down) =>
  at.page.evaluate(([list, down]) => {
    const el = document.querySelector(list);
    if (down) el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    else window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
  }, [LIST, down]);

async function swipes(at) {
  const { x, y, high } = await at.page.evaluate((list) => {
    const box = document.querySelector(list).getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y, high: box.height };
  }, LIST);
  if (at.engine === 'webkit') {
    return (down) =>
      at.page.evaluate(
        async ([list, by]) => {
          const el = document.querySelector(list);
          el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
          for (let i = 0; i < 8; i++) {
            el.scrollTop += by / 8;
            await new Promise(requestAnimationFrame);
          }
          window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
        },
        [LIST, high * (down ? 0.7 : -0.7)]
      );
  }
  const cdp = await at.context.newCDPSession(at.page);
  const touch = (type, share) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: share === undefined ? [] : [{ x, y: y + high * share }] });
  return async (down) => {
    const [from, to] = down ? [0.85, 0.15] : [0.15, 0.85];
    await touch('touchStart', from);
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', from + ((to - from) * i) / 8);
      await wait(8);
    }
    await touch('touchEnd');
  };
}

async function swipeOn(at, down, done) {
  const swipe = await swipes(at);
  let [edge, stuck, most] = [null, 0, 0];
  for (let i = 0; i < 300; i++) {
    await swipe(down);
    await wait(SWIPE_REST_MS);
    const { ids, away } = await at.store();
    expect(inOrder(ids), `a line is missing or twice after ${ids.find((id, i) => ids[i + 1] !== id + 1)}`);
    most = Math.max(most, ids.length);
    const { seen, gap } = await at.look();
    if (done({ ids, away, seen, gap })) return most;
    const now = (down ? seen.at(-1) : seen[0])?.id;
    stuck = now === edge ? stuck + 1 : 0;
    edge = now;
    expect(stuck < STUCK_SWIPES, `${stuck} swipes in a row did nothing at line ${edge}`);
  }
  throw new Error(`300 swipes ended at line ${edge}`);
}

async function pressFarUp(at, end = false) {
  const { page } = at;
  await at.open();
  const box = await page.locator(LIST).boundingBox();
  const empty = [];
  for (let press = 0; press < PRESSES; press++) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < FAR_TURNS; i++) {
      await page.mouse.wheel(0, -FAR_TURN_PX);
      await wait(30);
    }
    await until(async () => (await at.look()).paused, 'the chat is read far up');
    await wait(600);
    if (end && !(await page.locator('#group-pins').count())) {
      await page.locator('#group-pins-open').click();
      await page.locator('#group-pins-list li').waitFor();
    }
    expect((await at.look()).gap > FAR_PX, 'the wheel reads far up');
    await page.evaluate(([list, covered, end]) => {
      const el = document.querySelector(list);
      window.frames = { all: 0, empty: 0 };
      const look = () => {
        const box = el.getBoundingClientRect();
        const drawn = [...el.querySelectorAll('[data-id]')].reduce((sum, row) => {
          const at = row.getBoundingClientRect();
          return sum + Math.max(0, Math.min(at.bottom, box.bottom) - Math.max(at.top, box.top));
        }, 0);
        window.frames.all += 1;
        if (drawn < box.height * covered) window.frames.empty += 1;
        if (window.frames.all < 90) requestAnimationFrame(look);
      };
      const pressed = () => requestAnimationFrame(look);
      if (!end) return document.querySelector('#chat-latest').addEventListener('click', pressed, { once: true });
      const { top, bottom } = el.getBoundingClientRect();
      const seen = [...el.querySelectorAll('[data-id] [tabindex], [data-id] button')].find((one) => one.getBoundingClientRect().top > top && one.getBoundingClientRect().bottom < bottom);
      seen.focus({ preventScroll: true });
      document.addEventListener('keydown', pressed, { once: true });
    }, [LIST, COVERED, end]);
    if (end) await page.keyboard.press('End');
    else await page.locator('#chat-latest').click();
    await until(() => page.evaluate(() => window.frames.all >= 90), 'the frames after the press are read');
    empty.push(await page.evaluate(() => window.frames.empty));
    await until(async () => {
      const { seen, gap, paused } = await at.look();
      return gap <= 1 && !paused && seen.at(-1)?.id === 420;
    }, 'the newest line is on screen');
  }
  at.info = `${empty.join(', ')} empty frames`;
  expect(empty.every((frames) => frames <= EMPTY_FRAMES), `${empty.join(', ')} empty frames after a press, ${EMPTY_FRAMES} at most`);
}

const CASES = {
  'the buttons of a line are all one size with large text': [
    async (at) => {
      await at.open();
      const sizes = await at.page.evaluate(() =>
        [...document.querySelector('#chat-lines [data-line-actions]:has(#group-msg-pin)').querySelectorAll('button')].map((button) => {
          const { width, height } = button.getBoundingClientRect();
          return `${button.getAttribute('aria-label')} ${width}x${height}`;
        })
      );
      expect(sizes.length === 4, `the buttons are ${sizes.join(', ')}`);
      expect(new Set(sizes.map((size) => size.split(' ').at(-1))).size === 1, `the buttons differ: ${sizes.join(', ')}`);
    },
    { count: 120, text: 125, pins: true }
  ],
  'at the newest line a channel holds the newest 200': async (at) => {
    await at.open();
    await readUp(at, 901);
    await readDown(at);
    await at.toEnd();
    await until(async () => {
      const { gap, paused } = await at.look();
      return (await at.store()).ids.length === KEPT && gap <= 1 && !paused;
    }, async () => `the older lines go, ${(await at.store()).ids.length} held, ${(await at.look()).gap}px to go`);
    const asked = at.net.asked.length;
    for (let i = 0; i < 6; i++) {
      at.arrives(5);
      const newest = at.net.said.general.at(-1);
      await until(async () => (await at.store()).ids.at(-1) === newest, 'new lines come in');
    }
    await wait(300);
    await holds(at, MOST, 'as 30 new lines come');
    await until(async () => (await at.store()).ids.length <= KEPT, async () => `the oldest lines go, ${(await at.store()).ids.length} held`, 3000);
    const ids = await holds(at, KEPT, 'after 30 new lines');
    expect(ids[0] === 1031 && ids.at(-1) === 1230, `${ids[0]} to ${ids.at(-1)} are held`);
    await until(async () => (await at.look()).gap <= 1, 'the newest line is on screen', 3000);
    expect(at.net.asked.length === asked, `asked for ${at.net.asked.slice(asked)}`);
  },
  'reading back to the first line and down again never holds more': async (at) => {
    await at.open();
    await readUp(at, 1);
    expect((await at.store()).away, 'the newest lines were let go');
    await readDown(at);
    const { ids } = await at.store();
    expect(ids.at(-1) === 1200, `the newest held is ${ids.at(-1)}`);
    expect(new Set(at.net.asked).size === at.net.asked.length, 'a page was asked for twice');
    at.arrives();
    await until(async () => (await at.store()).ids.at(-1) === 1201, 'live lines join in again');
    await holds(at, MOST, 'after a new line');
    await at.toEnd();
    await until(async () => !(await at.look()).paused && (await at.look()).gap <= 1, 'the chat follows its newest line again');
  },
  'lines that come in while reading back are counted, and one press goes to the newest': async (at) => {
    await at.open();
    await readUp(at, 601);
    await at.scroll(1200);
    await wait(500);
    const was = await at.store();
    const place = await at.look();
    at.arrives(230);
    await until(async () => (await at.look()).fresh === 230, async () => `230 new, ${(await at.look()).fresh} counted`);
    expect(JSON.stringify((await at.store()).ids) === JSON.stringify(was.ids), 'the lines held changed');
    const same = (await at.look()).seen.find((row) => row.id === place.seen[2].id);
    expect(same && Math.abs(same.top - place.seen[2].top) <= STILL_PX, 'the text moved');
    const asked = at.net.asked.length;
    await at.press();
    await until(async () => (await at.look()).seen.at(-1)?.id === 1430, 'the newest line is on screen');
    expect(at.net.asked[asked] === 'general newest', `asked for ${at.net.asked.slice(asked)}`);
    await wait(600);
    const now = await at.look();
    expect(now.gap <= 1 && now.fresh === 0 && !now.paused, `at the end: ${JSON.stringify({ ...now, seen: undefined })}`);
    await holds(at, KEPT, 'after the press');
  },
  'latest pressed far up shows the newest lines at once': [(at) => pressFarUp(at), { count: 420 }],
  'end pressed far up with the pins open shows the newest lines at once': [(at) => pressFarUp(at, true), { count: 420 }],
  'a channel that is left keeps its newest 50 and is drawn at once': async (at) => {
    await at.open();
    await holds(at, KEPT, 'after opening');
    await readUp(at, 301);
    await at.go(`/groups/${NAME}/side`);
    await until(async () => (await at.store()).tails.general?.length === LEFT, 'the newest lines of the first channel are kept');
    const { tails } = await at.store();
    expect(tails.general.at(-1) === 1200, `the last kept line is ${tails.general.at(-1)}`);
    await at.page.evaluate(() => {
      window.empty = 0;
      const look = () => {
        if (!document.querySelector('#chat-lines [data-id]')) window.empty += 1;
        if (window.empty >= 0) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await at.open('general');
    const empty = await at.page.evaluate(() => window.empty);
    const now = await at.look();
    expect(now.gap <= 1 && now.seen.at(-1).id === 1200, `opened again at line ${now.seen.at(-1)?.id}, ${now.gap}px from the end`);
    expect(empty <= 2, `${empty} frames without a line`);
    await holds(at, KEPT, 'opened again');
  },
  'a group that is left lets go of every line': async (at) => {
    await at.open();
    await readUp(at, 601);
    await at.leave();
    const { ids, tails } = await at.store();
    expect(ids.length === 0 && Object.keys(tails).length === 0, `${ids.length} lines and ${Object.keys(tails)} are held`);
    await at.open();
    const now = await at.look();
    expect(now.seen.at(-1).id === 1200, `opened again at line ${now.seen.at(-1)?.id}`);
  },
  'a jump to an old line lands on it, with lines to read on both sides': async (at) => {
    await at.open();
    await at.page.evaluate(async ([name, id]) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).jumpToReply(id), [NAME, idOf(400)]);
    await until(async () => (await at.look()).seen.some((row) => row.id === 400), 'the old line is on screen');
    await wait(2000);
    expect((await at.look()).seen.some((row) => row.id === 400), 'the old line stays on screen');
    const ids = await holds(at, MOST, 'after the jump');
    expect(ids[0] < 400 && ids.at(-1) > 400, `${ids[0]} to ${ids.at(-1)} are held`);
    await readUp(at, 200);
    await readDown(at);
  },
  'a voice message keeps playing when its line is let go': [async (at) => {
    await at.open();
    const id = 1176;
    await until(async () => {
      if (await at.page.evaluate((id) => !!document.querySelector(`#chat-lines [data-id="${id}"] audio`), idOf(id))) return true;
      await at.page.evaluate((list) => (document.querySelector(list).scrollTop -= 200), LIST);
      return false;
    }, 'the last voice is drawn');
    const press = (row) => at.page.evaluate((id) => document.querySelector(`#chat-lines [data-id="${id}"] [data-chat-audio] button`).click(), idOf(row));
    const sound = () =>
      at.page.evaluate((id) => {
        const row = document.querySelector(`#chat-lines [data-id="${id}"]`);
        return {
          paused: window.heard.paused,
          there: window.heard.isConnected,
          hosts: document.querySelectorAll('[data-put-away]').length,
          hosted: !!window.heard.closest('[data-put-away]'),
          tall: [...document.querySelectorAll('[data-put-away]')].reduce((sum, host) => sum + host.getBoundingClientRect().height, 0),
          inList: !!document.querySelector('#chat-lines [data-put-away]'),
          inRow: !!row?.contains(window.heard),
          sounds: row?.querySelectorAll('audio').length ?? 0,
          lit: !!row?.querySelector('[data-playing]'),
          stops: window.stops
        };
      }, idOf(id));
    await at.page.evaluate((id) => {
      window.heard = document.querySelector(`#chat-lines [data-id="${id}"] audio`);
      window.stops = 0;
      window.heard.addEventListener('pause', () => (window.stops += 1));
    }, idOf(id));
    const plays = async (inRow, when) => {
      const now = await sound();
      expect(!now.paused && now.there && now.stops === 0, `${when}: ${JSON.stringify(now)}`);
      expect(inRow ? now.inRow && now.lit && now.sounds === 1 && now.hosts === 0 : now.hosted && now.hosts === 1 && now.tall === 0 && !now.inList, `${when}: ${JSON.stringify(now)}`);
    };
    await press(id);
    await until(async () => (await sound()).lit, 'the voice plays');
    await plays(true, 'on screen');
    await at.scroll(0);
    await until(async () => (await sound()).hosted, async () => `off screen: ${JSON.stringify(await sound())}`);
    expect((await at.store()).ids.includes(id), 'the line is still held');
    await plays(false, 'off screen');
    await at.toEnd();
    await until(async () => (await sound()).inRow, async () => `on screen again: ${JSON.stringify(await sound())}`);
    await plays(true, 'on screen again');
    await readUp(at, 801);
    expect(!(await at.store()).ids.includes(id), 'the line was let go');
    await plays(false, 'let go');
    await at.page.evaluate(() => window.heard.pause());
    await until(async () => (await sound()).hosts === 0, 'the host goes once it is quiet');
    expect(!(await sound()).there, 'the quiet sound is let go');
  }, { media: true }],
  'a playing voice message ends when its channel is left': [async (at) => {
    const { page } = at;
    const id = idOf(1176);
    const row = `#chat-lines [data-id="${id}"]`;
    const sound = () =>
      page.evaluate((row) => ({
        there: window.heard.isConnected,
        hosted: !!window.heard.closest('[data-put-away]'),
        hosts: document.querySelectorAll('[data-put-away]').length,
        lit: document.querySelectorAll('[data-playing]').length,
        sounds: document.querySelector(row)?.querySelectorAll('audio').length ?? 0,
        button: document.querySelector(`${row} [data-chat-audio] button`)?.getAttribute('aria-label') ?? null
      }), row);
    const shown = () =>
      until(async () => {
        if (await page.evaluate((row) => !!document.querySelector(`${row} audio`), row)) return true;
        await page.evaluate((list) => (document.querySelector(list).scrollTop -= 200), LIST);
        return false;
      }, 'the voice is drawn');
    const empties = (channel) => page.evaluate(async ([name, channel]) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).emptyChannel(channel), [NAME, channel]);
    const ways = {
      'another channel': () => at.open('side'),
      'another channel and straight back': async () => {
        await at.go(`/groups/${NAME}/side`);
        await page.waitForFunction(() => document.querySelector('#channel').textContent === '#side', null, { polling: 'raf' });
        await at.go(`/groups/${NAME}`);
      },
      'another page': () => at.leave(),
      'the channel was emptied': () => empties('general')
    };
    for (const [way, leave] of Object.entries(ways)) {
      for (const away of [false, true]) {
        const when = `${way}, ${away ? 'scrolled away' : 'on screen'}`;
        await at.open();
        await shown();
        await page.evaluate((row) => {
          window.heard = document.querySelector(`${row} audio`);
          document.querySelector(`${row} [data-chat-audio] button`).click();
        }, row);
        await until(async () => (await sound()).lit === 1, `${when}: the voice plays`);
        if (away) {
          await at.scroll(0);
          await until(async () => (await sound()).hosted, `${when}: the voice is put away`);
        }
        await leave();
        await until(async () => {
          const now = await sound();
          return !now.there && now.hosts === 0 && now.lit === 0;
        }, async () => `${when}: the voice ends, ${JSON.stringify(await sound())}`, 5000);
        if (way === 'the channel was emptied') await at.leave();
        await at.open();
        await shown();
        const back = await sound();
        expect(!back.there && back.hosts === 0 && back.lit === 0 && back.sounds === 1 && back.button === 'play voice message', `${when}, back again: ${JSON.stringify(back)}`);
        await at.leave();
      }
    }
  }, { media: true }],
  'a playing voice message goes on when its channel is renamed': [async (at) => {
    const { page, net } = at;
    const row = `#chat-lines [data-id="${idOf(376)}"]`;
    net.said.slide = net.said.glide = net.said.side;
    const sound = () =>
      page.evaluate(() => ({
        there: window.heard.isConnected,
        hosted: !!window.heard.closest('[data-put-away]'),
        hosts: document.querySelectorAll('[data-put-away]').length
      }));
    const goesOn = async (when) => {
      const now = await sound();
      expect(now.there && now.hosted && now.hosts === 1, `${when}: ${JSON.stringify(now)}`);
    };
    const rename = async (channel, name) => {
      net.sockets.at(-1).send(JSON.stringify({ type: 'group', group: NAME, what: 'channel_renamed', channel, name }));
      await page.waitForFunction((name) => document.querySelector('#channel')?.textContent === `#${name}`, name);
      await wait(500);
    };
    const putAway = async (when) => {
      await at.scroll(0);
      await until(async () => (await sound()).hosted, async () => `${when}: the voice is put away, ${JSON.stringify(await sound())}`, 5000);
    };
    await at.open('side');
    await until(async () => {
      if (await page.evaluate((row) => !!document.querySelector(`${row} audio`), row)) return true;
      await page.evaluate((list) => (document.querySelector(list).scrollTop -= 200), LIST);
      return false;
    }, 'the voice is drawn');
    await page.evaluate((row) => {
      window.heard = document.querySelector(`${row} audio`);
      document.querySelector(`${row} [data-chat-audio] button`).click();
    }, row);
    await until(() => page.evaluate(() => document.querySelectorAll('[data-playing]').length === 1), 'the voice plays');
    await rename('side', 'slide');
    const still = await sound();
    expect(still.there && !still.hosted, `renamed on screen: ${JSON.stringify(still)}`);
    await putAway('renamed, then scrolled away');
    await goesOn('renamed, then scrolled away');
    await rename('slide', 'glide');
    await goesOn('scrolled away, then renamed');
    await at.open();
    await until(async () => {
      const now = await sound();
      return !now.there && now.hosts === 0;
    }, async () => `renamed, then another channel: the voice ends, ${JSON.stringify(await sound())}`, 5000);
  }, { media: true }],
  'a hidden tab asks once for newer lines while the server is down, and reads on when it is shown': async (at) => {
    await at.open();
    await readUp(at, 701);
    await at.show('hidden');
    at.net.refuses = true;
    at.net.cut = true;
    for (const ws of at.net.sockets) await ws.close({ code: 1001 }).catch(() => undefined);
    const newer = () => at.net.asked.filter((ask) => ask.includes('after')).length;
    const before = newer();
    const box = await at.page.locator('#chat-lines').boundingBox();
    await at.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await until(async () => {
      await at.page.mouse.wheel(0, 240);
      await wait(50);
      return (await at.look()).gap <= 1;
    }, async () => `the lower edge is reached, ${(await at.look()).gap}px to go`, 40000);
    await until(() => newer() > before, 'newer lines are asked for at the edge');
    const asked = newer();
    await wait(10000);
    expect(newer() - asked <= 1, `hidden and down for 10 s: asked ${newer() - asked} more times`);
    const newest = (await at.store()).ids.at(-1);
    at.net.refuses = false;
    at.net.cut = false;
    await at.show('visible');
    await until(async () => (await at.store()).ids.at(-1) > newest, 'newer lines come in once it is shown', 40000);
    await holds(at, MOST, 'after the outage');
  }
};

const fills = async (at, what) => {
  await until(async () => {
    const { ids } = await at.store();
    const { tall, high } = await at.look();
    return ids[0] === 1 || ids.length >= KEPT || tall > high;
  }, async () => `${what}: the list can scroll, ${JSON.stringify({ ...(await at.look()), seen: undefined })}, ${(await at.store()).ids.length} held`, 5000);
  await wait(600);
  await until(async () => (await at.look()).seen.at(-1)?.id === (await at.store()).ids.at(-1), async () => `${what}: the newest line is on screen, ${(await at.look()).gap}px to go`, 5000);
  await holds(at, KEPT, what);
};
const TALL = {
  'a very tall window fills up with older lines': [async (at) => {
    await at.open();
    await fills(at, 'opened');
    await at.open('side');
    await fills(at, 'the next channel');
    await at.open();
    await fills(at, 'opened again');
  }, { view: { width: 1600, height: 3800 } }],
  'a window made very tall fills up with older lines': [async (at) => {
    await at.open();
    await at.page.setViewportSize({ width: 1600, height: 3800 });
    await fills(at, 'made taller');
  }, { first: 73 }],
  'a very tall window asks once when older lines fail, and again when it is opened again': [async (at) => {
    at.net.refuses = true;
    await at.open();
    await wait(4000);
    expect(at.net.asked.length === 1, `asked for ${at.net.asked}`);
    at.net.refuses = false;
    await at.open('side');
    await at.open();
    await fills(at, 'opened again');
  }, { view: { width: 1600, height: 3800 } }],
  'a very tall window stops at the first line': [async (at) => {
    await at.open();
    await until(async () => (await at.store()).ids.length === 120, async () => `all 120 lines, ${(await at.store()).ids.length} held`, 5000);
    await wait(800);
    expect(at.net.asked.length === 1, `asked for ${at.net.asked}`);
  }, { view: { width: 1600, height: 3800 }, count: 120 }]
};

const PLACES = {};
for (const phone of [false, true]) {
  const on = phone ? 'on a phone' : 'on a computer';
  PLACES[`nothing moves as lines come and go at either end ${on}`] = [phone, async (at) => {
    await at.open();
    const older = [];
    const newer = [];
    for (let i = 0; i < 6; i++) older.push(await still(at, i % 2 ? 0 : 30, (was, now) => now[0] < was[0], `older page ${i + 1}`, OLDER_STILL_PX));
    expect((await at.store()).away, 'the newest lines were let go');
    const first = (await at.store()).ids[0];
    for (let i = 0; i < 5 && (await at.store()).away; i++) newer.push(await still(at, 'near the end', (was, now) => now.at(-1) > was.at(-1), `newer page ${i + 1}`));
    expect((await at.store()).ids[0] > first, 'the oldest lines were let go');
    at.info = `${Math.max(...older).toFixed(2)}px as older pages land, ${Math.max(...newer).toFixed(2)}px as newer ones do`;
  }];
  PLACES[`nothing moves under a finger ${on}`] = [phone, async (at) => {
    await at.open();
    await readUp(at, 601);
    await wait(700);
    const moved = [];
    await finger(at, true);
    const pages = phone ? 2 : 4;
    for (let i = 0; i < pages; i++) moved.push(await still(at, 'near the end', (was, now) => now.at(-1) > was.at(-1), `newer page ${i + 1}`));
    await holds(at, MOST, 'under the finger');
    const drawn = watch(at, 1200);
    await wait(100);
    await finger(at, false);
    const { tops } = await drawn;
    expect(!tops.includes(null), 'the line being read went away once the finger was up');
    moved.push(...tops.map((top) => Math.abs(top - tops[0])));
    expect(Math.max(...moved) <= STILL_PX, `the text moved ${Math.max(...moved)}px once the finger was up`);
    await until(async () => (await at.store()).ids.length <= KEPT + PAGE, 'the lines above go once the finger is up');
    at.info = `${Math.max(...moved).toFixed(2)}px`;
  }];
}

PLACES['swiping without a pause goes on, down to the newest line and up to the first'] = [true, async (at) => {
  await at.open();
  await readUp(at, 501);
  await wait(700);
  const most = await swipeOn(at, true, ({ away, gap }) => !away && gap <= 1);
  expect(most > MOST && most <= UNDER_HAND, `${most} lines were held, ${UNDER_HAND} at most`);
  await until(async () => (await at.store()).ids.length === KEPT, async () => `the older lines go, ${(await at.store()).ids.length} held`);
  await readUp(at, 201);
  await wait(700);
  const from = (await at.store()).ids.at(-1);
  await swipeOn(at, true, ({ ids }) => ids.at(-1) >= from + 2 * PAGE && ids.length > MOST - PAGE);
  await swipeOn(at, false, ({ ids }) => ids[0] === 1);
  at.info = `${most} lines at most`;
}];

CASES['the wheel right after a chat of uneven lines opens goes as far as it is turned'] = [async (at) => {
  const rests = [];
  for (let i = 0; i < OPENINGS; i++) {
    await at.load();
    const box = await at.page.locator(LIST).boundingBox();
    await at.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let turn = 0; turn < TURNS; turn++) {
      await at.page.mouse.wheel(0, -TURN_PX);
      await wait(40);
    }
    await wait(1500);
    const { gap, seen } = await at.look();
    expect(seen.length > 0, `opening ${i + 1}: no line is on screen`);
    rests.push(Math.round(gap));
  }
  expect(rests.every((gap) => Math.abs(gap - TURNS * TURN_PX) <= TURNED_PX), `${TURNS * TURN_PX}px turned, ${rests.join(', ')}px from the end`);
  at.info = `${rests.join(', ')}px from the end`;
}, { count: 220, uneven: true }];

CASES['a wheel turned while a chat of uneven lines is still blank counts from the newest line'] = [async (at) => {
  const { page } = at;
  const newest = [LIST, idOf(220)];
  await at.load();
  const box = await page.locator(LIST).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const rests = [];
  let early = 0;
  for (let i = 0; i < BLANK_OPENINGS; i++) {
    await at.reload();
    await page.waitForFunction(([list, id]) => {
      if (!document.querySelector(`${list} [data-id="${id}"]`)) return false;
      const el = document.querySelector(list);
      window.early = 0;
      const drawn = () => {
        const row = el.querySelector(`[data-id="${id}"]`)?.getBoundingClientRect();
        const edge = el.getBoundingClientRect();
        window.shown ||= !!row && row.top >= edge.top && row.bottom <= edge.bottom + 1 && getComputedStyle(el.querySelector('[data-testid=virtuoso-item-list]')).visibility !== 'hidden';
        if (!window.shown) requestAnimationFrame(drawn);
      };
      drawn();
      window.addEventListener('wheel', () => (window.early += window.shown ? 0 : 1), { capture: true, passive: true });
      return true;
    }, newest, { polling: 'raf' });
    for (let turn = 0; turn < TURNS; turn++) {
      await page.mouse.wheel(0, -TURN_PX);
      await wait(20);
    }
    await wait(1500);
    early += await page.evaluate(() => window.early);
    rests.push(await page.evaluate((list) => {
      const el = document.querySelector(list);
      return Math.round(el.scrollHeight - el.scrollTop - el.clientHeight);
    }, LIST));
  }
  expect(rests.every((gap) => Math.abs(gap - TURNS * TURN_PX) <= TURNED_PX), `${TURNS * TURN_PX}px turned, ${rests.join(', ')}px from the end`);
  at.info = `${rests.join(', ')}px from the end, ${early} turns while blank`;
}, { count: 220, uneven: true }];

async function main() {
  const jobs = [];
  for (const engine of ENGINES) {
    const browser = await { chromium, webkit }[engine].launch({});
    jobs.push(
      (async () => {
        const left = [...Object.entries({ ...CASES, ...TALL }).map(([name, one]) => (Array.isArray(one) ? [name, one[1], one[0]] : [name, {}, one])), ...Object.entries(PLACES).map(([name, [phone, run]]) => [name, { phone }, run])].filter(([name]) => name.includes(process.env.ONLY || ''));
        const lane = async () => {
          for (let next = left.shift(); next; next = left.shift()) {
            const [name, options, run] = next;
            const t0 = Date.now();
            let at;
            try {
              at = await open(browser, options);
              at.engine = engine;
              await run(at);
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

module.exports = { open, readUp, readDown, until, wait, numberOf, idOf };
if (require.main === module) void main();
