const { chromium, webkit } = require('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const NAME = 'older';
const PAGE = 50;
const STILL_PX = 20;
const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false };
const ROOM = { name: NAME, badge: 'old', color: '#f2cc60', about: '', members: 1, mine: false, owner: false, icon: null, banner: null, perms: PERMS, roles: [], channels: [{ name: 'general', about: '', home: true, can_delete: false }], roster: [], roster_next: null };
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const WORDS = ['that turn was clean', 'lol', 'gg', 'what car is that', 'the rev match tho', 'first time here hi', 'pog', 'a longer line that wraps onto a second row in a narrow chat panel for sure'];
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    results.push(true);
    console.log(`PASS  ${name.padEnd(64)} ${String(Date.now() - t0).padStart(6)} ms  ${info || ''}`);
  } catch (e) {
    results.push(false);
    console.log(`FAIL  ${name.padEnd(64)} ${String(Date.now() - t0).padStart(6)} ms\n      ${e.message}`);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const lineOf = (n) => ({ id: `${T0 + n * 20000}-0`, from: `user${(n >> 1) % 5}`, channel: 'general', text: `${WORDS[n % 8]} ${n}`, verified: false, groups: [], avatar: null, at: T0 + n * 20000, images: [] });
const numberOf = (id) => (Number(id.split('-')[0]) - T0) / 20000;

async function open(browser, view, mobile, count) {
  const host = new URL(BASE).host;
  const all = Array.from({ length: count }, (_, n) => lineOf(n));
  if (count > 200) all.at(-1).reply = { id: all[100].id, from: all[100].from, text: all[100].text, verified: false };
  const net = { older: [], fail: false, delay: 60 };
  const context = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 } });
  await context.addInitScript((view) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('nick', JSON.stringify('tester'));
    localStorage.setItem('settings.chatStyle', JSON.stringify(view));
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: 'dark' }));
  }, view);
  await context.routeWebSocket(/.*/, () => {});
  await context.route(
    (url) => url.host !== host,
    (route) => route.fulfill({ status: 404, body: '' })
  );
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await context.route(/^https?:\/\/[^/]+\/(api|chat|avatars?|media|u|events)\//, (route) => json(route, null, route.request().method() === 'GET' ? 404 : 403));
  await context.route(new RegExp(`^https?://[^/]+/api/groups/${NAME}(\\?.*)?$`), (route) => json(route, ROOM));
  await context.route(new RegExp(`^https?://[^/]+/api/groups/${NAME}/messages(\\?.*)?$`), (route) => json(route, { general: all.slice(-PAGE) }));
  await context.route(new RegExp(`^https?://[^/]+/chat/${NAME}/general/`), async (route) => {
    const url = new URL(route.request().url());
    const [, act, id] = /general\/(\w+)\/?([^/]*)$/.exec(url.pathname) ?? [];
    if (act === 'before') {
      const at = url.searchParams.has('id') ? all.findIndex((l) => l.id === url.searchParams.get('id')) : all.length;
      net.older.push(at);
      await new Promise((done) => setTimeout(done, net.delay));
      if (net.fail) return json(route, { error: 'database error' }, 500);
      return json(route, { lines: all.slice(Math.max(0, at - PAGE), at) });
    }
    if (act === 'around') {
      const at = all.findIndex((l) => l.id === decodeURIComponent(id));
      return json(route, { lines: all.slice(Math.max(0, at - 25), at + 25) });
    }
    if (act === 'search') return json(route, { lines: all.filter((l) => l.text.includes(url.searchParams.get('q'))).slice(0, 20) });
    return json(route, null, 404);
  });
  const page = await context.newPage();
  await page.goto(`${BASE}/groups/${NAME}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#chat-lines', { timeout: 30000, state: 'attached' });
  if (mobile) {
    const tab = page.locator('[aria-controls="panel-chat"]');
    await page.waitForTimeout(800);
    if (await tab.count()) await tab.first().tap();
  }
  await page.waitForSelector('#chat-lines [data-id]', { timeout: 30000 });
  await page.waitForTimeout(1500);
  return { context, page, net };
}

const look = (page) =>
  page.evaluate(() => {
    const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
    const box = list.getBoundingClientRect();
    const rows = [...list.querySelectorAll('[data-id]')].map((r) => ({ id: r.getAttribute('data-id'), top: r.getBoundingClientRect().top - box.top, bottom: r.getBoundingClientRect().bottom - box.top }));
    const seen = rows.filter((r) => r.bottom > 0 && r.top < box.height);
    return { top: list.scrollTop, height: list.scrollHeight, client: list.clientHeight, rows, seen };
  });

async function wheel(page, dy) {
  const box = await page.locator('#chat-lines').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, dy);
}

async function wheelUntil(page, done, dy = -300, limit = 160) {
  for (let i = 0; i < limit; i++) {
    if (await done()) return true;
    await wheel(page, dy);
    await page.waitForTimeout(50);
  }
  return done();
}

const watchPaint = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
        const at = (row) => row.getBoundingClientRect().top - list.getBoundingClientRect().top;
        const id = [...list.querySelectorAll('[data-id]')].find((row) => at(row) > 20).getAttribute('data-id');
        const tops = [];
        const kick = document.createElement('div');
        kick.style.cssText = 'position:fixed;left:-50px;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none';
        let deep = kick;
        for (let i = 0; i < 120; i++) deep = deep.appendChild(document.createElement('div'));
        deep.style.cssText = 'width:1px;height:1px';
        document.body.appendChild(kick);
        let flip = false;
        let left = 60;
        const first = new ResizeObserver(() => {
          deep.style.width = flip ? '2px' : '1px';
        });
        const last = new ResizeObserver(() => {
          const row = list.querySelector(`[data-id="${id}"]`);
          tops.push(row ? at(row) : null);
        });
        first.observe(kick);
        last.observe(deep);
        const tick = () => {
          flip = !flip;
          kick.style.width = flip ? '2px' : '1px';
          if (--left > 0) return requestAnimationFrame(tick);
          first.disconnect();
          last.disconnect();
          kick.remove();
          done(tops);
        };
        requestAnimationFrame(tick);
      })
  );

async function readsOn(page, net, dy) {
  net.delay = 500;
  const asked = net.older.length;
  expect(await wheelUntil(page, () => net.older.length > asked, dy), `no older page was asked for after ${asked}, at line ${await firstSeen(page)}, ${(await look(page)).top}px down`);
  await page.waitForTimeout(120);
  const before = (await look(page)).height;
  const tops = await watchPaint(page);
  net.delay = 60;
  expect((await look(page)).height > before + 500, 'the older page did not arrive');
  const moved = Math.max(...tops.map((top) => (top === null ? Infinity : Math.abs(top - tops[0]))));
  expect(moved < STILL_PX, `the line being read moved ${moved}px`);
  return moved;
}

const hear = (page, from, count) =>
  page.evaluate(
    async ([name, lines]) => {
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      const { store } = await import('/src/infra/store.ts');
      for (const line of lines) room.onWire({ ...line, type: 'message' }, 'general');
      return store.get(room.linesAtom)[0].id;
    },
    [NAME, Array.from({ length: count }, (_, i) => lineOf(from + i))]
  );

const firstSeen = async (page) => {
  const row = (await look(page)).seen[0];
  return row ? numberOf(row.id) : null;
};
const atLine = (page, n) => async () => (await look(page)).seen.some((row) => numberOf(row.id) === n);

const CASES = {
  'scrolling up reaches the first line': async ({ page, net }) => {
    expect(await wheelUntil(page, atLine(page, 0)), `stopped at line ${await firstSeen(page)} after ${net.older.length} older pages`);
    const asked = net.older.length;
    expect(new Set(net.older).size === asked, `asked twice: ${net.older.join(', ')}`);
    await wheelUntil(page, () => false, 200, 6);
    await wheelUntil(page, () => false, -200, 10);
    expect(net.older.length === asked, `asked ${net.older.length - asked} times more at the start`);
    return `${asked} older pages`;
  },
  'a jump to an old line can be read up from': async ({ page, net }) => {
    await page.evaluate(async ([name, id]) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).jumpToReply(id), [NAME, lineOf(100).id]);
    await page.waitForTimeout(700);
    expect(await atLine(page, 100)(), `line ${await firstSeen(page)} is on screen, not 100`);
    await page.evaluate(async ([name, id]) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).jumpToReply(id), [NAME, lineOf(130).id]);
    await page.waitForTimeout(700);
    expect(await atLine(page, 130)(), `line ${await firstSeen(page)} is on screen, not 130`);
    expect(await wheelUntil(page, atLine(page, 0)), `stopped at line ${await firstSeen(page)}`);
    await page.evaluate(async ([name, id]) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).openLine(id), [NAME, lineOf(205).id]);
    await page.waitForTimeout(700);
    expect(await atLine(page, 205)(), `line ${await firstSeen(page)} is on screen, not 205`);
    expect(await wheelUntil(page, atLine(page, 120)), `after a second jump, stopped at line ${await firstSeen(page)}`);
    return `${net.older.length} older pages`;
  },
  'search results close back to the same place': async ({ page }) => {
    await wheelUntil(page, atLine(page, 150));
    const was = await firstSeen(page);
    await page.evaluate(async (name) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).search('car'), NAME);
    await page.waitForSelector('#chat-results', { timeout: 5000 });
    await page.evaluate(async (name) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).clearResults(), NAME);
    await page.waitForTimeout(400);
    const now = await firstSeen(page);
    expect(Math.abs(was - now) <= 1, `was at line ${was}, came back to ${now}`);
    expect(await wheelUntil(page, atLine(page, 0)), `stopped at line ${await firstSeen(page)}`);
    return `line ${was}, then ${now}`;
  },
  'a failed page is not asked for in a loop': async ({ page, net }) => {
    net.fail = true;
    const asked = net.older.length;
    const t0 = Date.now();
    await wheelUntil(page, () => net.older.length > asked);
    for (let i = 0; i < 50; i++) {
      await wheel(page, i % 2 ? 150 : -150);
      await page.waitForTimeout(40);
    }
    const tries = net.older.length - asked;
    const most = 1 + Math.ceil((Date.now() - t0) / 3000);
    expect(tries >= 1 && tries <= most, `${tries} tries in ${Date.now() - t0} ms`);
    net.fail = false;
    await page.waitForTimeout(3000);
    expect(await wheelUntil(page, atLine(page, 0)), `stopped at line ${await firstSeen(page)} after it worked again`);
    return `${tries} tries, then all of it`;
  }
};

const LONG = {
  'the line being read stays put': async ({ page, net }) => {
    const moved = [];
    for (const dy of [-200, -1500, -200]) moved.push(await readsOn(page, net, dy));
    return `moved ${Math.max(...moved).toFixed(1)}px at most`;
  },
  'lines cut far above do not move the text': async ({ page, net }) => {
    await readsOn(page, net, -200);
    await page.waitForTimeout(400);
    const first = numberOf((await look(page)).seen[0].id);
    const top = await hear(page, 812, 2010);
    await page.waitForTimeout(400);
    expect(numberOf((await look(page)).seen[0].id) === first, `was at line ${first}, now at ${await firstSeen(page)}`);
    const watch = watchPaint(page);
    let after = top;
    for (let i = 0; i < 10; i++) {
      after = await hear(page, 2822 + i, 1);
      await page.waitForTimeout(60);
    }
    const tops = await watch;
    expect(numberOf(after) === numberOf(top) + 10, `the first line went from ${numberOf(top)} to ${numberOf(after)}`);
    const moved = Math.max(...tops.map((one) => (one === null ? Infinity : Math.abs(one - tops[0]))));
    expect(moved < 2, `the line being read moved ${moved}px`);
    return `moved ${moved.toFixed(1)}px, 20 lines cut`;
  }
};

const SHORT = {
  'a channel too short to scroll asks once': async ({ page, net }) => {
    await wheelUntil(page, () => false, -200, 10);
    const now = await look(page);
    expect(now.height <= now.client, `it scrolls: ${now.height} in ${now.client}`);
    expect(net.older.length <= 1, `asked ${net.older.length} times`);
    expect(now.seen.length === 5, `${now.seen.length} lines on screen`);
    return `${net.older.length} asks`;
  }
};

(async () => {
  const browser = process.env.WEBKIT ? await webkit.launch() : await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: !process.env.HEADED });
  const runs = [];
  for (const [cases, count] of [
    [CASES, 262],
    [LONG, 812],
    [SHORT, 5]
  ])
    for (const [name, run] of Object.entries(cases))
      for (const [view, mobile] of [
        ['blocks', false],
        ['bubbles', true],
        ['log', false],
        ['blocks', true]
      ]) {
        const title = `${view} ${mobile ? 'phone' : 'desktop'}: ${name}`;
        if ((process.env.WEBKIT && mobile) || (process.env.ONLY && !title.includes(process.env.ONLY))) continue;
        runs.push(() =>
          step(title, async () => {
            const opened = await open(browser, view, mobile, count);
            try {
              return await run(opened);
            } finally {
              await opened.context.close();
            }
          })
        );
      }
  const next = async () => {
    for (let run = runs.shift(); run; run = runs.shift()) await run();
  };
  await Promise.all([next(), next(), next(), next()]);
  await browser.close();
  const passed = results.filter(Boolean).length;
  console.log(`${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
