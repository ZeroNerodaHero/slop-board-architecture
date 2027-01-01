const { createPrivateKey, createPublicKey, randomBytes } = require('node:crypto');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const NAME = 'older';
const PAGE = 50;
const FIRST = 100;
const NEWEST = 200;
const NEAR = 50;
const MOST = 300;
const MOST_UNDER_HAND = 600;
const STILL_PX = 20;
const LATE_STILL_PX = 7;
const LATE_MS = 1500;
const BACK_MS = 20000;
const CUT_MS = 1800;
const PULL_LINES = 10;
const WHEEL_PULL_LINES = 3;
const PICTURE_MS = 250;
const HASTY_MS = [150, 5];
const OPEN_MS = 120000;
const ABOVE_MS = 20000;
const OLDER_PX = 900;
const LAND_MS = 3000;
const STAY_MS = 700;
const CARD_MS = [0, 30, 80, 150, 300];
const OLDER_MS = [0, 40, 0];
const JUMP_SLOWED = 4;
const SETTLES_PX = 12;
const PHONE_BUTTON_PX = 80;
const GLIDES_PX = 150;
const COMES_MS = 3000;
const STANDS_PX = 3;
const BLINKS_MS = 500;
const STOOD_MS = 1200;
const MIDDLE_PX = 60;
const PAGE_MS = 4000;
const AFTER_PAGE_MS = 1000;
const BUSY_MS = 400;
const EDGE_PX = 6;
const NEAR_END_PX = 54;
const CLOSES_FRAMES = 4;
const QUICK_FRAMES = 5;
const LOG_ROWS = 4;
const OLDER_AT_PX = 900;
const HELD_MS = 70;
const SLOWED = 6;
const TICK_LOST = process.env.WEBKIT ? 24 : 16;
const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false };
const ROOM = { name: NAME, badge: 'old', color: '#f2cc60', about: '', members: 1, mine: false, owner: false, icon: null, banner: null, perms: PERMS, roles: [], channels: [{ name: 'general', about: '', home: true, can_delete: false }, { name: 'small', about: '', home: false, can_delete: false }], roster: [], roster_next: null };
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const WORDS = ['that turn was clean', 'lol', 'gg', 'what car is that', 'the rev match tho', 'first time here hi', 'pog', 'a longer line that wraps onto a second row in a narrow chat panel for sure'];
const TALL = 'a longer line that wraps onto more rows in a narrow chat panel for sure, yes it does, and then some more of it to make it tall ';
const LONG_WORD = String.fromCodePoint(0x627).repeat(1400);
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
const SMALL = Array.from({ length: 5 }, (_, i) => ({ ...lineOf(9000 + i), channel: 'small' }));
const numberOf = (id) => (id.startsWith('s') ? Number(id.slice(1)) : (Number(id.split('-')[0]) - T0) / 20000);

const ANN = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';
const SHIELD = '33333333-3333-4333-8333-333333333333';
const GENERAL = '44444444-4444-4444-8444-444444444444';
const ZERO_KEYS = 'barely float industry interest innocent fragile soon flash afraid document ride cheap';

async function seals(context, count, words) {
  const page = await context.newPage();
  await page.goto(`${BASE}/sealing.html`);
  const made = await page.evaluate(
    async ([ANN, BEN, SHIELD, GENERAL, count, words, given]) => {
      const load = (name) => import(`/src/infra/shield/${name}.ts`);
      const [{ sealGroup }, { epochWire, wrapWire }, { createEpoch, wrapTo }, { textInner }, { derive, publicOf, toWire }, { newPhrase }, { rawSigner }] = await Promise.all(
        ['envelope', 'group-check', 'group-keys', 'inner', 'keys', 'phrase', 'primitives'].map(load)
      );
      const person = (id, phrase = newPhrase()) => {
        const keys = derive(phrase, id);
        const pub = publicOf(keys, id, 1);
        return { phrase, signer: rawSigner(keys, id), pub, wire: toWire(pub) };
      };
      const [ann, ben] = [person(ANN, given), person(BEN)];
      const { K, epoch } = await createEpoch(ben.signer, SHIELD, 1, 'create', [ANN, BEN], null);
      const lines = [];
      for (let n = 1; n <= count; n++) {
        const embed = n % 3 ? null : { url: 'https://a.example/', title: 'a page' };
        const { wire } = await sealGroup(ben.signer, { sid: SHIELD, cid: GENERAL, epoch: 1, K }, textInner(`${words[n % 8]} ${n}`, { embed }));
        lines.push({ id: `s${n}`, from: 'ben', from_id: BEN, verified: true, groups: [], avatar: null, at: Date.UTC(2026, 11, 7, 9) + n * 20000, reactions: [], channel: 'general', sealed: wire });
      }
      return { phrase: ann.phrase, lines, keys: [ann.wire, ben.wire], epoch: epochWire(epoch), wrap: wrapWire(await wrapTo(ben.signer, ann.pub, SHIELD, 1, K)) };
    },
    [ANN, BEN, SHIELD, GENERAL, count, WORDS, words]
  );
  await page.close();
  return made;
}

async function openSealed(browser, view, mobile, count, words) {
  const net = { older: [], gate: null, socket: null };
  const context = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 } });
  await context.addInitScript((view) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.chatStyle', JSON.stringify(view));
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: 'dark' }));
  }, view);
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await context.route(
    (url) => url.host !== new URL(BASE).host,
    (route) => route.fulfill({ status: 404, body: '' })
  );
  await context.route(`${BASE}/sealing.html`, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>sealing</title>' }));
  const { phrase, lines, keys, epoch, wrap } = await seals(context, count, words);
  const members = ['ann', 'ben'].map((name, i) => ({ name, id: [ANN, BEN][i], kid: keys[i].kid }));
  const answers = {
    '/api/me': { id: ANN, name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true },
    '/api/rt/ticket': { ticket: 'a'.repeat(32), ttl: 30 },
    '/api/shield/config': { enabled: { keys: true, dms: true, media: true, groups: true, unfurl: false, passkeys: false, link: false, optin: false }, allowed: true, moderation_keys: [], limits: {}, rp_id: 'local' },
    '/api/shield/me': { key: keys[0], history: [], logins: 1 },
    [`/api/groups/${NAME}`]: { ...ROOM, members: 2, mine: true, channels: [{ name: 'general', uid: GENERAL, about: '', home: true, can_delete: false }], shield: { id: SHIELD, epoch: 1, rotate_since: null, keeper: false, keepers: [], pending_count: 0 } },
    [`/api/groups/${NAME}/messages`]: { general: [] },
    [`/api/groups/${NAME}/shield`]: { shield_id: SHIELD, epoch: 1, rotate_since: null, epochs: [epoch], my_wraps: [wrap], keepers: [], owners: ['ben'], keeper: false, members, pending: [], awaiting_keys: [] },
    [`/api/groups/${NAME}/shield/keys`]: keys
  };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|avatars?|media|u|events|rt)\//, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname in answers) return json(route, answers[url.pathname]);
    if (!url.pathname.endsWith('/general/sealed')) return json(route, null, route.request().method() === 'GET' ? 404 : 403);
    const before = url.searchParams.get('before');
    const at = before ? lines.findIndex(({ id }) => id === before) : lines.length;
    const placeOf = (what) => lines.findIndex(({ id }) => id === url.searchParams.get(what));
    const [mid, from] = [placeOf('around'), placeOf('after')];
    if (mid >= 0) return json(route, { lines: lines.slice(Math.max(0, mid - 25), mid + 25), next: mid > 25 ? lines[mid - 25].id : null });
    if (from >= 0) return json(route, { lines: lines.slice(from + 1, from + 1 + PAGE), next: null });
    const page = url.searchParams.has('after') ? [] : lines.slice(Math.max(0, at - PAGE), at);
    if (before) {
      net.older.push(at);
      await net.gate;
    }
    return json(route, { lines: page, next: page.length === PAGE && at > PAGE ? page[0].id : null });
  });
  await context.routeWebSocket(/.*/, (ws) => {
    net.socket = ws;
    ws.onMessage((raw) => {
      const said = JSON.parse(String(raw));
      if (said.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (said.type === 'auth') ws.send(JSON.stringify({ type: 'authed', ok: true, name: 'ann' }));
      if (said.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: said.rev, topics: said.topics, refused: [], evicted: [] }));
    });
  });
  const page = await context.newPage();
  page.touch = mobile;
  await page.exposeFunction('hears', (frame) => net.socket.send(JSON.stringify(frame)));
  await page.goto(`${BASE}/groups/${NAME}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#chat-lines', { timeout: 30000, state: 'attached' });
  if (mobile) {
    const tab = page.locator('[aria-controls="panel-chat"]');
    await page.waitForTimeout(800);
    if (await tab.count()) await tab.first().tap();
  }
  await page.waitForSelector('#chat-lines [data-id]', { timeout: 30000 });
  await page.waitForTimeout(1500);
  return { context, page, net, phrase };
}

const keyStorage = (page) =>
  page.evaluate(async () => {
    const wait = (request) =>
      new Promise((done, fail) => {
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
    try {
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
      const opening = indexedDB.open('can-store-keys');
      opening.onupgradeneeded = () => opening.result.createObjectStore('keys');
      const keys = (await wait(opening)).transaction('keys', 'readwrite').objectStore('keys');
      await wait(keys.put(key, 'one'));
      return (await wait(keys.get('one'))) ? 'this browser stores keys' : 'this browser loses the keys it stores';
    } catch (err) {
      return `this browser cannot store keys (${err.name}: ${err.message})`;
    }
  });

async function unlocks(page, phrase) {
  const { unlocked, before, why } = await page.evaluate(async (phrase) => {
    const { store } = await import('/src/infra/store.ts');
    const { shieldStateAtom } = await import('/src/infra/atoms/shield-state.ts');
    const { shieldErrorAtom, unlockShield } = await import('/src/infra/atoms/shield-atoms.ts');
    for (const end = Date.now() + 15000; store.get(shieldStateAtom) !== 'locked' && Date.now() < end; ) await new Promise((done) => setTimeout(done, 25));
    const before = store.get(shieldStateAtom);
    return { unlocked: await unlockShield(phrase), before, why: store.get(shieldErrorAtom) };
  }, phrase);
  if (unlocked !== 'ok') throw new Error(`the keys did not open: ${unlocked ?? (why || 'no reason given')}, from ${before}, ${await keyStorage(page)}`);
  await opened(page);
}

const opened = async (page) => {
  const shut = await page.evaluate(async ([name, limit]) => {
    const { shieldStateAtom } = await import('/src/infra/atoms/shield-state.ts');
    const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
    const { store } = await import('/src/infra/store.ts');
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    let still = 0;
    for (const end = Date.now() + limit; still < 20 && Date.now() < end; await frame()) {
      const lines = store.get(room.linesAtom);
      still = lines.length && lines.every(({ lock }) => lock === 'ok') ? still + 1 : 0;
    }
    return still === 20 ? null : `the keys are ${store.get(shieldStateAtom)}`;
  }, [NAME, OPEN_MS]);
  if (shut) throw new Error(`some encrypted lines stayed shut: ${shut}, ${await keyStorage(page)}`);
};

async function open(browser, view, mobile, count, hasty, texts) {
  const host = new URL(BASE).host;
  const all = Array.from({ length: count }, (_, n) => ({ ...lineOf(n), ...(texts?.(n) && { text: texts(n) }) }));
  if (count > 200) all.at(-1).reply = { id: all[100].id, from: all[100].from, text: all[100].text, verified: false };
  const net = { older: [], newer: [], all, fail: false, delay: 60, gate: null };
  const context = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 } });
  await context.addInitScript((view) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('nick', JSON.stringify('tester'));
    localStorage.setItem('settings.chatStyle', JSON.stringify(view));
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: 'dark' }));
  }, view);
  if (hasty)
    await context.addInitScript(([usual, cut]) => {
      const real = window.setTimeout;
      window.setTimeout = (fn, ms, ...rest) => real(fn, ms === usual ? cut : ms, ...rest);
    }, HASTY_MS);
  await context.routeWebSocket(/.*/, () => {});
  await context.route(
    (url) => url.host !== host,
    (route) => route.fulfill({ status: 404, body: '' })
  );
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await context.route(/^https?:\/\/[^/]+\/(api|chat|avatars?|media|u|events)\//, (route) => json(route, null, route.request().method() === 'GET' ? 404 : 403));
  await context.route(new RegExp(`^https?://[^/]+/api/groups/${NAME}(\\?.*)?$`), (route) => json(route, ROOM));
  await context.route(new RegExp(`^https?://[^/]+/api/groups/${NAME}/messages(\\?.*)?$`), (route) => json(route, { general: all.slice(-FIRST), small: SMALL }));
  await context.route(new RegExp(`^https?://[^/]+/chat/${NAME}/general/`), async (route) => {
    const url = new URL(route.request().url());
    const [, act, id] = /general\/(\w+)\/?([^/]*)$/.exec(url.pathname) ?? [];
    if (act === 'before') {
      const at = url.searchParams.has('id') ? all.findIndex((l) => l.id === url.searchParams.get('id')) : all.length;
      net.older.push(at);
      await new Promise((done) => setTimeout(done, net.delay));
      await net.gate;
      if (net.fail) return json(route, { error: 'database error' }, 500);
      return json(route, { lines: all.slice(Math.max(0, at - (url.searchParams.has('id') ? PAGE : NEWEST)), at) });
    }
    if (act === 'after') {
      const at = all.findIndex((l) => l.id === url.searchParams.get('id'));
      net.newer.push(at);
      await new Promise((done) => setTimeout(done, net.delay));
      if (net.fail) return json(route, { error: 'database error' }, 500);
      return json(route, { lines: all.slice(at + 1, at + 1 + PAGE) });
    }
    if (act === 'around') {
      const at = all.findIndex((l) => l.id === decodeURIComponent(id));
      return json(route, { lines: all.slice(Math.max(0, at - 25), at + 25) });
    }
    if (act === 'search') return json(route, { lines: all.filter((l) => l.text.includes(url.searchParams.get('q'))).slice(0, 20) });
    return json(route, null, 404);
  });
  await context.route(/^https?:\/\/[^/]+\/api\/chat-images\//, async (route) => {
    await new Promise((done) => setTimeout(done, PICTURE_MS));
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#888"/></svg>' });
  });
  const page = await context.newPage();
  page.saves = (lines) => all.push(...lines.filter((line) => !all.some((have) => have.id === line.id)));
  page.loses = (ids) => all.splice(0, all.length, ...all.filter((line) => !ids.includes(line.id)));
  page.touch = mobile;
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
    return { top: list.scrollTop, height: list.scrollHeight - (parseFloat(list.querySelector('[data-testid="virtuoso-item-list"]')?.style.marginTop) || 0), client: list.clientHeight, rows, seen };
  });

async function wheel(page, dy) {
  const box = await page.locator('#chat-lines').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, dy);
}

async function landsOn(page, n, press) {
  await comeToRest(page);
  const start = Date.now();
  await press();
  return reaches(page, n, start);
}
async function reaches(page, n, start) {
  const there = atLine(page, n);
  while (!(await there())) {
    expect(Date.now() - start < LAND_MS, `line ${await firstSeen(page)} is on screen, not ${n}, ${LAND_MS / 1000} s after the jump`);
    await page.waitForTimeout(25);
  }
  const took = Date.now() - start;
  await page.waitForTimeout(STAY_MS);
  await comeToRest(page);
  expect(await there(), `the jump reached line ${n} and left it, line ${await firstSeen(page)} is on screen`);
  return took;
}
const jumpsTo = (page, how, n) =>
  landsOn(page, n, () => page.evaluate(async ([name, how, id]) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name)[how](id), [NAME, how, lineOf(n).id]));

async function staysLanded(page, id, act = null, comes = null) {
  const watch = page.evaluate(
    async ([name, id, frames, middle, limit, comes]) => {
      const kick = document.createElement('div');
      kick.style.cssText = 'position:fixed;left:-50px;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none';
      let deep = kick;
      for (let i = 0; i < 120; i++) deep = deep.appendChild(document.createElement('div'));
      deep.style.cssText = 'width:1px;height:1px';
      document.body.appendChild(kick);
      let wide = false;
      let told = () => {};
      let placed = false;
      const first = new ResizeObserver(() => (deep.style.width = wide ? '2px' : '1px'));
      const last = new ResizeObserver(() => {
        const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
        const line = list?.querySelector(`[data-id="${id}"]`);
        const row = line?.getBoundingClientRect();
        const item = line?.closest('[data-index]').getBoundingClientRect();
        const box = list?.getBoundingClientRect();
        const left = list ? list.scrollHeight - list.clientHeight - list.scrollTop : 0;
        placed = !!row && (Math.abs(item.top + item.bottom - box.top - box.bottom) / 2 <= middle || left < 2 || list.scrollTop < 2);
        told(row && row.bottom > box.top && row.top < box.bottom ? row.top - box.top : null);
      });
      first.observe(kick);
      last.observe(deep);
      const painted = () =>
        new Promise((done) =>
          requestAnimationFrame(() => {
            told = done;
            kick.style.width = (wide = !wide) ? '2px' : '1px';
          })
        );
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      window.atRest = window.landedDone = false;
      const opens = (ids, on = true) => ids.forEach((id) => room.onWire({ type: 'embed', id, embed: on ? { url: 'https://a.example/', title: 'a page' } : null }, 'general'));
      const blinks = (id, until, on = true) => {
        opens([id], on);
        if (performance.now() < until) requestAnimationFrame(() => setTimeout(() => blinks(id, until, !on)));
      };
      const opensEach = ([ids, ...rest]) => {
        opens(ids);
        if (rest.length) requestAnimationFrame(() => setTimeout(() => opensEach(rest)));
      };
      const come = () => {
        if (comes.each) return opensEach(comes.each);
        if (!comes.ids) return window.landsOlder();
        opens(comes.ids);
        if (comes.blinks) blinks(comes.blinks, performance.now() + comes.long);
      };
      const whenDrawn = () => {
        const rows = document.querySelector('#chat-lines [data-testid="virtuoso-item-list"]');
        const top = rows.firstElementChild;
        const drawn = new MutationObserver(() => {
          if (rows.firstElementChild === top) return;
          drawn.disconnect();
          window.cameAsDrawn = true;
          come();
        });
        drawn.observe(rows, { childList: true });
      };
      window.cameAsDrawn = false;
      void room.jumpToReply(id);
      let rest = null;
      let same = 0;
      let most = 0;
      const places = [];
      for (const end = performance.now() + limit; performance.now() < end && !window.landedDone; ) {
        const top = await painted();
        if (top !== places.at(-1)) places.push(top);
        if (window.atRest) most = Math.max(most, top === null ? Infinity : Math.abs(top - rest));
        else {
          same = placed && top !== null && rest !== null && Math.abs(top - rest) < 1 ? same + 1 : 0;
          rest = top;
          window.atRest = same >= frames;
          if (window.atRest && comes) comes.drawn ? whenDrawn() : setTimeout(come, comes.wait);
        }
      }
      first.disconnect();
      last.disconnect();
      kick.remove();
      const rested = window.atRest;
      window.atRest = false;
      return { most: rested ? most : 'never at rest', places };
    },
    [NAME, id, comes ? comes.after : 6, MIDDLE_PX, 30000, comes]
  );
  watch.catch(() => {});
  await page.waitForFunction(() => window.atRest, null, { timeout: 10000 });
  await act?.();
  await page.waitForTimeout(comes ? comes.wait + STOOD_MS : STAY_MS);
  await page.evaluate(() => (window.landedDone = true));
  const { most, places } = await watch;
  expect(most < (comes ? comes.most : SETTLES_PX), `the line jumped to moved ${most}${typeof most === 'number' ? 'px' : ''}, painted at ${places.join(', ')}px`);
  return most;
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
        const height = () => list.scrollHeight - (parseFloat(list.querySelector('[data-testid="virtuoso-item-list"]').style.marginTop) || 0);
        const tall = height();
        const end = performance.now() + 5000;
        const kick = document.createElement('div');
        kick.style.cssText = 'position:fixed;left:-50px;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none';
        let deep = kick;
        for (let i = 0; i < 120; i++) deep = deep.appendChild(document.createElement('div'));
        deep.style.cssText = 'width:1px;height:1px';
        document.body.appendChild(kick);
        let flip = false;
        let left = 30;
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
          if (height() > tall + 500 || performance.now() > end) left -= 1;
          if (left > 0) return requestAnimationFrame(tick);
          first.disconnect();
          last.disconnect();
          kick.remove();
          done(tops);
        };
        requestAnimationFrame(tick);
      })
  );

const paintedTop = (page, id) =>
  page.evaluate(
    (id) =>
      new Promise((done) => {
        const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
        const kick = document.createElement('div');
        kick.style.cssText = 'position:fixed;left:-50px;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none';
        let deep = kick;
        for (let i = 0; i < 120; i++) deep = deep.appendChild(document.createElement('div'));
        deep.style.cssText = 'width:1px;height:1px';
        document.body.appendChild(kick);
        let top = null;
        const first = new ResizeObserver(() => (deep.style.width = '2px'));
        const last = new ResizeObserver(() => {
          const row = list.querySelector(`[data-id="${id}"]`);
          top = row ? row.getBoundingClientRect().top - list.getBoundingClientRect().top : null;
        });
        first.observe(kick);
        last.observe(deep);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            first.disconnect();
            last.disconnect();
            kick.remove();
            done(top);
          })
        );
      }),
    id
  );

async function readLine(page) {
  const { rows } = await look(page);
  const read = rows.find(({ top }) => top >= -EDGE_PX).id;
  const above = rows.slice(0, rows.findIndex(({ id }) => id === read)).slice(-3).map(({ id }) => id);
  return { read, above, at: await paintedTop(page, read) };
}

const mostMoved = (tops, at) => Math.max(...tops.map((top) => (top === null ? Infinity : Math.abs(top - at))));

async function lands(page, read, steps, rest = 30, end = rest, grows = 0) {
  return page.evaluate(
    async ([name, read, steps, rest, end, limit, grows]) => {
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      const { store } = await import('/src/infra/store.ts');
      const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
      const row = () => list.querySelector(`[data-id="${read}"]`);
      const ids = steps.flat().flatMap(({ id }) => id ?? []);
      const heightOf = (id) => list.querySelector(`[data-id="${id}"]`)?.getBoundingClientRect().height;
      const height = () => heightOf(ids.at(-1));
      const bare = ids.map(heightOf);
      const drawn = () => ids.every((id, i) => (heightOf(id) - bare[i]) * grows > 15);
      const act = (frame) => {
        if (frame.type === 'group') window.hears(frame);
        else if (frame.type === 'busy') for (const until = performance.now() + frame.ms; performance.now() < until; );
        else if (frame.type === 'own') room.deleteOwn(store.get(room.linesAtom).find(({ id }) => id === frame.id));
        else if (frame.missed) room.dropLines('general', [frame.id]);
        else room.onWire(frame, 'general');
      };
      const tops = [];
      const kick = document.createElement('div');
      kick.style.cssText = 'position:fixed;left:-50px;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none';
      let deep = kick;
      for (let i = 0; i < 120; i++) deep = deep.appendChild(document.createElement('div'));
      deep.style.cssText = 'width:1px;height:1px';
      document.body.appendChild(kick);
      let wide = false;
      let turn = 0;
      let told = 0;
      const first = new ResizeObserver(() => (deep.style.width = wide ? '2px' : '1px'));
      const last = new ResizeObserver(() => {
        if (told === turn) tops.pop();
        told = turn;
        tops.push(row() ? row().getBoundingClientRect().top - list.getBoundingClientRect().top : null);
      });
      first.observe(kick);
      last.observe(deep);
      const frames = async (count) => {
        for (let i = 0; i < count; i++)
          await new Promise((done) =>
            requestAnimationFrame(() => {
              turn += 1;
              kick.style.width = (wide = !wide) ? '2px' : '1px';
              done();
            })
          );
      };
      await frames(5);
      let waits = true;
      let fault = null;
      Promise.resolve(window.landsToo?.())
        .catch((e) => (fault = e))
        .finally(() => (waits = false));
      const heights = [height()];
      for (const step of steps) {
        step.forEach(act);
        if (step === steps.at(-1)) for (const late = performance.now() + limit; waits && performance.now() < late; ) await frames(1);
        if (grows && step === steps.at(-1)) for (const late = performance.now() + limit; !drawn() && performance.now() < late; ) await frames(1);
        await frames(step === steps.at(-1) ? end : rest);
        heights.push(height());
      }
      await frames(30);
      first.disconnect();
      last.disconnect();
      kick.remove();
      if (fault) throw fault;
      if (waits) throw new Error(`what should land had not landed after ${limit / 1000} s`);
      return { tops, heights };
    },
    [NAME, read, steps, rest, end, 2 * OPEN_MS, grows]
  );
}

const previews = (id, on) => ({ type: 'embed', id, embed: on ? { url: 'https://a.example/', title: 'a page' } : null });
const cards = (above, on) => above.map((id) => previews(id, on));

async function cardsLand(page, read, above, on) {
  const { tops, heights } = await lands(page, read, [cards(above, on)]);
  return { tops, tall: heights.at(-1) };
}

const TALL_CARD = { url: 'https://a.example/', title: 'a page', description: 'words of the page '.repeat(8), image: { id: '01234567-89ab-4def-8123-456789abcdef', width: 800, height: 420 } };
const tallPreviews = (id, on) => ({ type: 'embed', id, embed: on ? TALL_CARD : null });

async function closesNearTheEnd(page, count, rest, change) {
  await wheel(page, -NEAR_END_PX);
  await settled(page);
  const gap = async () => (await state(page, 261)).gap;
  expect(Math.abs((await gap()) - NEAR_END_PX) < 5, `the chat rests ${await gap()}px above its end`);
  const { rows } = await look(page);
  const above = rows.filter(({ bottom }) => bottom < -EDGE_PX).slice(-count).map(({ id }) => id);
  expect(above.length === count, `only ${above.length} lines are drawn above the screen`);
  const read = rows.find(({ top }) => top > EDGE_PX).id;
  const { heights } = await lands(page, read, [above.map((id) => change(id, true))]);
  expect(heights[1] - heights[0] > 15, `the line above went from ${heights.join(' to ')}px`);
  await settled(page);
  const [at, left] = [await paintedTop(page, read), await gap()];
  expect(Math.abs(left - NEAR_END_PX) < 9, `the chat went ${left}px above its end as the previews opened`);
  const { tops } = await lands(page, read, above.map((id) => [change(id, false)]), rest, 30);
  const most = mostMoved(tops, at);
  const now = await state(page, 261);
  expect(now.paused, `${left}px above its end, the chat went to its newest line: ${JSON.stringify(now)}`);
  expect(most <= 4, `the line being read moved ${most}px, the chat is ${now.gap}px above its end and was ${left}px`);
  await tell(page, [{ lines: run(262, 1), frames: 20 }]);
  const moved = Math.abs((await paintedTop(page, read)) - at);
  expect(moved <= 4, `the line being read moved ${moved}px with the next line`);
  return `${most.toFixed(1)}px`;
}

async function jumpNearTheEnd(page) {
  const up = await page.evaluate((rows) => (localStorage.getItem('settings.chatStyle') === '"log"' ? rows : 0), LOG_ROWS);
  const near = (n) => lineOf(n - up).id;
  await tell(page, [{ resume: true }]);
  await lands(page, lineOf(261).id, [[tallPreviews(near(249), true), tallPreviews(near(248), true), previews(near(256), true)]]);
  await settled(page);
  const read = near(252);
  await tell(page, [{ jump: read }]);
  await page.waitForTimeout(STOOD_MS);
  await settled(page);
  const at = await paintedTop(page, read);
  const was = await state(page, 252 - up);
  expect(at !== null && was.paused && was.gap > 48, `the jump ended elsewhere: ${JSON.stringify(was)}`);
  const quick = [[248, null], [243, previews], [243, null], [243, previews], [243, null], [243, tallPreviews], [243, null], [243, tallPreviews], [244, previews], [244, null]];
  const { tops } = await lands(page, read, quick.map(([n, opens]) => [(opens ?? previews)(near(n), opens !== null)]), QUICK_FRAMES, 60);
  const most = mostMoved(tops, at);
  const now = await state(page, 252 - up);
  expect(now.paused, `the chat went to its newest line: ${JSON.stringify(now)}`);
  expect(most <= 4, `the line of the jump moved ${most}px, the chat is ${now.gap}px above its end and was ${was.gap}px`);
  return `${most.toFixed(1)}px, ${was.gap}px above the end`;
}

const KINDS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '👏', '👎', '😡', '🙏', '💯', '👀', '🤔', '😍', '😎', '🤣', '😭', '😅', '🙌'];
const reacts = (id, emoji, on, who = 'user1') => ({ type: 'react', id, emoji, who, on });

async function settled(page) {
  await comeToRest(page);
  await page.waitForFunction(() => !parseFloat(document.querySelector('#chat-lines [data-testid="virtuoso-item-list"]').style.marginTop));
  await comeToRest(page);
}

async function clearOfTheEdge(page) {
  for (let turn = 0; turn < 8; turn++) {
    const near = (await look(page)).rows.find(({ top }) => Math.abs(top) <= EDGE_PX);
    if (!near) return;
    await wheel(page, near.top - EDGE_PX - 3);
    await settled(page);
  }
  throw new Error('a line still starts at the top edge');
}

async function waitsForOlder(page, net, top = OLDER_AT_PX) {
  let open;
  net.gate = new Promise((done) => (open = done));
  const asked = net.older.length;
  expect(await wheelUntil(page, () => net.older.length > asked), 'no older page was asked for');
  await settled(page);
  const { first } = await heldBy(page);
  let now = await look(page);
  for (let turn = 0; turn < 4 && !(now.top > top && now.top < top + 40); turn++) {
    await wheel(page, top + 12 - now.top);
    await settled(page);
    now = await look(page);
  }
  expect(now.top > top && now.top < top + 40 && now.rows[0].id === first, `the list is at ${now.top}px and line ${numberOf(now.rows[0].id)} is the first drawn`);
  return { open, first };
}

async function twoOlderPages({ page, net }, frames, top) {
  const { open, first } = await waitsForOlder(page, net, top);
  const { read, at } = await lineInView(page);
  const second = run(numberOf(first) - PAGE * 2, PAGE);
  await page.exposeFunction('landsToo', async () => {
    await page.evaluate(
      async ([name, second, frames]) => {
        const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
        const { store } = await import('/src/infra/store.ts');
        const land = (left) => (left ? requestAnimationFrame(() => land(left - 1)) : room.putAbove(second));
        const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
        const rows = list.querySelector('[data-testid="virtuoso-item-list"]');
        const firstDrawn = () => rows.firstElementChild.dataset.index;
        const landOnceDrawn = () => {
          const was = firstDrawn();
          list.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true }));
          const drawn = new MutationObserver(() => {
            if (!rows.style.transform || firstDrawn() === was) return;
            drawn.disconnect();
            land(0);
          });
          drawn.observe(rows, { attributes: true, attributeFilter: ['style'] });
        };
        const stop = store.sub(room.linesAtom, () => {
          stop();
          if (frames) land(frames);
          else landOnceDrawn();
        });
      },
      [NAME, second, frames]
    );
    open();
    return olderThan(page, second[1].id);
  });
  const { tops } = await lands(page, read, [[{ type: 'none' }]], 30, 60);
  net.gate = null;
  expect((await heldBy(page)).first === second[0].id, 'the second older page did not arrive');
  return stood(mostMoved(tops, at));
}

async function landsInTurn(page, change) {
  await wheelUntil(page, atLine(page, 150));
  await settled(page);
  const { read, above } = await readLine(page);
  let most = 0;
  for (const rest of [1, 2])
    for (const on of [true, false]) {
      const at = await paintedTop(page, read);
      const { tops, heights } = await lands(page, read, above.map((id, n) => [change(id, on, n)]), rest, rest, on ? 1 : -1);
      expect(on ? heights.at(-1) - heights[0] > 15 : heights[0] - heights.at(-1) > 15, `the line above is ${heights.join(', then ')}px tall`);
      expect(tops.length > 30, `only ${tops.length} frames were seen`);
      most = Math.max(most, mostMoved(tops, at));
    }
  expect(most < 4, `the line being read moved ${most}px`);
  return `${most.toFixed(1)}px`;
}

const gone = (ids) => ids.map((id) => ({ type: 'delete', id }));

async function lineInView(page) {
  const { rows } = await look(page);
  const read = rows.filter(({ top }) => top >= EDGE_PX)[1].id;
  return { read, above: rows.filter(({ bottom }) => bottom <= 0).map(({ id }) => id), at: await paintedTop(page, read) };
}

async function atRest(page) {
  await wheelUntil(page, atLine(page, 150));
  await settled(page);
  return lineInView(page);
}

async function undrawnAbove(page) {
  const lines = async () => ({ first: numberOf((await heldBy(page)).first), drawn: numberOf((await look(page)).rows[0].id) });
  const enough = async () => {
    const { first, drawn } = await lines();
    return drawn > first + 1;
  };
  for (const end = Date.now() + ABOVE_MS; Date.now() < end; await page.waitForTimeout(250)) {
    if (await enough()) {
      await settled(page);
      if (await enough()) return lineInView(page);
    }
    if ((await look(page)).top < OLDER_PX) await wheel(page, -90);
  }
  const { first, drawn } = await lines();
  throw new Error(`no older lines came in ${ABOVE_MS} ms: line ${first} is the first, line ${drawn} the first drawn`);
}

async function linesGo(page, read, steps, rest = 30) {
  const at = await paintedTop(page, read);
  const ids = steps.flat().flatMap(({ type, id }) => (type === 'delete' ? [id] : []));
  page.loses(ids);
  const { tops } = await lands(page, read, steps, rest, 30);
  const left = (await look(page)).rows.filter(({ id }) => ids.includes(id));
  expect(left.length === 0, `${left.length} deleted lines are still there`);
  expect(tops.length > 30, `only ${tops.length} frames were seen`);
  return Math.max(mostMoved(tops, at), Math.abs((await topOf(page, read)) - at));
}

async function stoodAsWide(page, read, at) {
  const { width, height } = page.viewportSize();
  for (const wide of [width - 6, width]) {
    await page.setViewportSize({ width: wide, height });
    await page.waitForTimeout(STAY_MS);
  }
  const off = Math.abs((await topOf(page, read)) - at);
  expect(off < 4, `line ${numberOf(read)}, the one being read, moved ${off}px once the window was narrower and as wide again`);
  return `${off.toFixed(1)}px after the window changed its width`;
}

async function backRefused(page, pick) {
  const { read, above, at } = await atRest(page);
  const ids = pick(above);
  const what = `line ${ids.map(numberOf).join(', ')}`;
  let refuse;
  const refused = new Promise((done) => (refuse = done));
  await page.context().route(/\/channels\/general\/messages\//, async (route) => {
    await refused;
    return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"database error"}' });
  });
  const drawn = (count) => page.waitForFunction(([ids, count]) => ids.filter((id) => document.querySelector(`#chat-lines [data-id="${id}"]`)).length === count, [ids, count], { timeout: BACK_MS });
  await page.exposeFunction('landsToo', async () => {
    await drawn(0).catch(() => expect(false, `${what} did not go in ${BACK_MS / 1000} s`));
    await page.waitForTimeout(300);
    refuse();
    await drawn(ids.length).catch(() => expect(false, `${what} did not come back in ${BACK_MS / 1000} s`));
  });
  const { tops } = await lands(page, read, [ids.map((id) => ({ type: 'own', id }))], 30, 60);
  const { rows } = await look(page);
  expect(ids.every((id) => rows.some((row) => row.id === id)), `${what} came back and did not stay`);
  const most = Math.max(mostMoved(tops, at), Math.abs((await topOf(page, read)) - at));
  expect(most < 4, `${what} came back, but line ${numberOf(read)}, the one being read, moved ${most}px, painted at ${[...new Set(tops)].join(', ')}px`);
  return `${most.toFixed(1)}px, ${await stoodAsWide(page, read, at)}, ${what} came back`;
}

const stood = (most) => {
  expect(most < 4, `the line being read moved ${most}px`);
  return `${most.toFixed(1)}px`;
};

const drawnAbove = async (page) => (await lineInView(page)).above;

const goAsPageLands = (page, ids, late) =>
  page.evaluate(
    async ([name, ids, late]) => {
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      const { store } = await import('/src/infra/store.ts');
      const had = store.get(room.linesAtom)[0].id;
      const go = () => ids.forEach((id) => room.onWire({ type: 'delete', id }, 'general'));
      const say = (left) => (left ? requestAnimationFrame(() => say(left - 1)) : go());
      if (late < 0) return requestAnimationFrame(go);
      if (late === 'put') {
        const list = document.querySelector('#chat-lines [data-testid=virtuoso-item-list]');
        const put = new MutationObserver(() => {
          if (!parseFloat(list.style.marginTop)) return;
          put.disconnect();
          go();
        });
        return put.observe(list, { attributes: true, attributeFilter: ['style'] });
      }
      const stop = store.sub(room.linesAtom, () => {
        if (store.get(room.linesAtom)[0].id === had) return;
        stop();
        queueMicrotask(() => say(late));
      });
    },
    [NAME, ids, late]
  );

const isHead = (id) => numberOf(id) % 2 === 0;

async function readsOn(page, net, dy, late = 0, still = STILL_PX) {
  let open;
  net.gate = new Promise((done) => (open = done));
  const asked = net.older.length;
  expect(await wheelUntil(page, () => net.older.length > asked, dy), `no older page was asked for after ${asked}, at line ${await firstSeen(page)}, ${(await look(page)).top}px down`);
  await page.waitForTimeout(120);
  const before = (await heldBy(page)).first;
  await page.waitForTimeout(late);
  const watch = watchPaint(page);
  await page.waitForTimeout(300);
  open();
  const tops = await watch;
  net.gate = null;
  expect(numberOf((await heldBy(page)).first) < numberOf(before), 'the older page did not arrive');
  const moved = Math.max(...tops.map((top) => (top === null ? Infinity : Math.abs(top - tops[0]))));
  expect(moved < still, `the line being read moved ${moved}px`);
  return moved;
}

const hear = (page, from, count) => {
  page.saves(run(from, count));
  return page.evaluate(
    async ([name, lines]) => {
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      const { store } = await import('/src/infra/store.ts');
      for (const line of lines) room.onWire({ ...line, type: 'message' }, 'general');
      return store.get(room.linesAtom)[0].id;
    },
    [NAME, run(from, count)]
  );
};

const heldBy = (page) =>
  page.evaluate(async (name) => {
    const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
    const { store } = await import('/src/infra/store.ts');
    const lines = store.get(room.linesAtom);
    return { first: lines[0].id, count: lines.length };
  }, NAME);

const topOf = (page, id) =>
  page.evaluate((id) => {
    const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
    const row = list.querySelector(`[data-id="${id}"]`);
    return row ? row.getBoundingClientRect().top - list.getBoundingClientRect().top : null;
  }, id);

async function wheelsFull(page, dy, ticks, each, slack = 16, rest = 400) {
  const { seen, client } = await look(page);
  const id = seen[seen.length >> 1].id;
  const from = await topOf(page, id);
  for (let i = 0; i < ticks; i++) {
    await wheel(page, dy / ticks);
    await page.waitForTimeout(50);
    await each?.(i);
  }
  await page.waitForTimeout(rest);
  const to = await topOf(page, id);
  expect(to !== null, `line ${numberOf(id)} is gone after a wheel of ${dy}px in ${client}px`);
  const off = Math.abs(to - from + dy);
  expect(off < slack, `a wheel of ${dy}px moved the text ${from - to}px`);
  return off;
}

async function heardUpToTheCut(page, net) {
  await readsOn(page, net, -200);
  await page.waitForTimeout(400);
  let next = 812;
  const more = async (count) => {
    await hear(page, (next += count) - count, count);
    return heldBy(page);
  };
  const fill = async (past = 0) => more(MOST - (await heldBy(page)).count + past);
  await fill();
  await tell(page, [{ jump: lineOf(next - 90).id }]);
  await page.waitForTimeout(3300);
  for (const dy of [-400, 400, 400, -400]) {
    await wheel(page, dy);
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(800);
  return { more, fill, newest: () => lineOf(next++) };
}

async function olderThan(page, first) {
  for (const end = Date.now() + OPEN_MS; Date.now() < end; await page.waitForTimeout(25)) if (numberOf((await heldBy(page)).first) < numberOf(first)) return;
  throw new Error('the older page did not arrive');
}

const deleteOldestAsItLands = (page) =>
  page.evaluate(async (name) => {
    const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
    const { store } = await import('/src/infra/store.ts');
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const res = await real(input, init);
      if (!String(input).includes('/before')) return res;
      window.fetch = real;
      const parts = [new Uint8Array(await res.arrayBuffer())];
      room.removeLine(store.get(room.linesAtom)[0].id, 'general');
      return { ok: true, status: 200, headers: res.headers, body: { getReader: () => ({ read: async () => ({ done: parts.length === 0, value: parts.pop() }) }) } };
    };
  }, NAME);

const quoting = (n, quoted) => ({ ...lineOf(n), reply: { id: lineOf(quoted).id, from: lineOf(quoted).from, text: lineOf(quoted).text, verified: false } });

const tell = (page, steps) => {
  page.saves(steps.flatMap(({ lines }) => lines ?? []));
  return page.evaluate(
    async ([name, steps]) => {
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      const { store } = await import('/src/infra/store.ts');
      if (!window.pauses) {
        window.pauses = [];
        store.sub(room.pausedAtom, () => window.pauses.push(store.get(room.pausedAtom)));
      }
      for (const { lines, jump, resume, frames, gone, card } of steps) {
        if (card) room.onWire({ type: 'embed', id: card, embed: { url: 'https://a.example/', title: 'a page' } }, 'general');
        if (gone) room.onWire({ type: 'delete', id: gone }, 'general');
        for (const line of lines ?? []) room.onWire({ ...line, type: 'message' }, 'general');
        if (jump) void room.jumpToReply(jump);
        if (resume) room.resume(true);
        for (let i = 0; i < (frames ?? 0); i++) await new Promise((done) => requestAnimationFrame(done));
      }
    },
    [NAME, steps]
  );
};

const run = (from, count) => Array.from({ length: count }, (_, i) => lineOf(from + i));

const state = (page, n) =>
  page.evaluate(
    async ([name, id]) => {
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      const { store } = await import('/src/infra/store.ts');
      const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
      const box = list.getBoundingClientRect();
      const row = list.querySelector(`[data-id="${id}"]`)?.getBoundingClientRect();
      return {
        gap: Math.round(list.scrollHeight - list.scrollTop - list.clientHeight),
        top: row && row.bottom > box.top && row.top < box.bottom ? row.top - box.top : null,
        paused: store.get(room.pausedAtom),
        count: Number(document.querySelector('#chat-latest').dataset.count),
        bar: document.querySelector('#chat-latest').dataset.paused === 'true',
        pauses: window.pauses ?? []
      };
    },
    [NAME, lineOf(n).id]
  );

async function clickQuote(page, n, wait = 500) {
  const quote = page.locator(`#chat-lines [data-id="${lineOf(n).id}"] [data-reply-quote] button`).first();
  await quote.click();
  await page.waitForTimeout(wait);
}

async function wheelsFarUp(page, n) {
  await tell(page, [{ lines: [quoting(n, 180)] }]);
  if ((await state(page, n)).paused) await tell(page, [{ resume: true }]);
  await page.waitForTimeout(1300);
  await clickQuote(page, n, 1600);
  const bar = await page.locator('#chat-latest').boundingBox();
  await wheel(page, -500);
  return () => page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2);
}

async function comesBack(page, n) {
  for (const end = Date.now() + LAND_MS; Date.now() < end; await page.waitForTimeout(50)) {
    const now = await state(page, n);
    if (now.gap <= 1 && now.top !== null && !now.paused && !now.bar) return true;
  }
  return false;
}

const follows = (now, when) => expect(now.gap <= 1 && !now.paused && !now.bar && now.count === 0, `${when}: ${JSON.stringify(now)}`);
const waits = (now, count, when) => expect(now.gap > 48 && now.top !== null && now.paused && now.bar && now.count === count, `${when}: ${JSON.stringify(now)}`);

async function staysOn(page, from, line) {
  waits(await state(page, line), 0, 'right after the jump');
  await page.waitForTimeout(1500);
  const was = await state(page, line);
  waits(was, 0, 'after the jump');
  let total = 0;
  for (const count of [1, 4, 15]) {
    await tell(page, [{ lines: run(from + total, count) }]);
    total += count;
    await page.waitForTimeout(300);
    const now = await state(page, line);
    waits(now, total, `after ${total} new lines`);
    expect(Math.abs(now.top - was.top) < 2, `the line moved ${now.top - was.top}px`);
  }
  return from + total;
}

async function goesOn(page, from) {
  await page.locator('#chat-latest').click();
  await page.waitForTimeout(1200);
  follows(await state(page, from - 1), 'back at the bottom');
  await tell(page, [{ lines: run(from, 3) }]);
  await page.waitForTimeout(400);
  follows(await state(page, from), 'a new line at the bottom');
}

const firstSeen = async (page) => {
  const row = (await look(page)).seen[0];
  return row ? numberOf(row.id) : null;
};
const atLine = (page, n) => async () => (await look(page)).seen.some((row) => numberOf(row.id) === n);

async function comeToRest(page, quiet = 500, limit = 5000) {
  const end = Date.now() + limit;
  let was = null;
  let since = Date.now();
  while (Date.now() < end) {
    const { top } = await look(page);
    if (top !== was) since = Date.now();
    else if (Date.now() - since >= quiet) return;
    was = top;
    await page.waitForTimeout(50);
  }
  throw new Error(`the list was still moving after ${limit} ms`);
}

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
    const took = [await jumpsTo(page, 'jumpToReply', 100), await jumpsTo(page, 'jumpToReply', 130)];
    expect(await wheelUntil(page, atLine(page, 0)), `stopped at line ${await firstSeen(page)}`);
    took.push(await jumpsTo(page, 'openLine', 205));
    expect(await wheelUntil(page, atLine(page, 120)), `after a second jump, stopped at line ${await firstSeen(page)}`);
    return `${net.older.length} older pages, landed after ${took.join(', ')} ms`;
  },
  'a jump lands from the newest line, the middle and the first line': async ({ page }) => {
    const took = [await jumpsTo(page, 'openLine', 100)];
    for (const how of ['openLine', 'jumpToReply'])
      for (const from of [60, 0]) {
        expect(await wheelUntil(page, atLine(page, from)), `stopped at line ${await firstSeen(page)}`);
        took.push(await jumpsTo(page, how, 205));
      }
    return `landed after ${took.join(', ')} ms`;
  },
  'a jump right after an older page landed keeps its line in the chat': async ({ page, net }) => {
    const held = () => page.evaluate(async (name) => (await import('/src/infra/store.ts')).store.get((await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).linesAtom).length, NAME);
    expect(await wheelUntil(page, async () => (await held()) >= 200), 'the chat never held 200 lines');
    await comeToRest(page);
    let open;
    net.gate = new Promise((done) => (open = done));
    const asked = net.older.length;
    expect(await wheelUntil(page, () => net.older.length > asked), 'no older page was asked for');
    await comeToRest(page);
    const had = await held();
    const wanted = 230;
    const jumped = page.evaluate(
      async ([name, id]) => {
        const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
        const { store } = await import('/src/infra/store.ts');
        const had = store.get(room.linesAtom).length;
        await new Promise((done) => {
          const off = store.sub(room.linesAtom, () => {
            if (store.get(room.linesAtom).length <= had) return;
            off();
            setTimeout(done, 90);
          });
          window.readyToJump = true;
        });
        const jump = room.jumpToReply(id);
        const busy = performance.now() + 30;
        while (performance.now() < busy);
        await jump;
      },
      [NAME, lineOf(wanted).id]
    );
    await page.waitForFunction(() => window.readyToJump);
    open();
    await jumped;
    const took = await reaches(page, wanted, Date.now());
    return `${had} lines held, landed after ${took} ms`;
  },
  'a link preview that lands on screen above the line of a jump does not move it': async ({ page }) => {
    const fresh = run(262, 24);
    await tell(page, [{ lines: fresh }]);
    await comeToRest(page);
    const most = await staysLanded(page, fresh[6].id, () => tell(page, [{ card: fresh[4].id }]));
    await wheel(page, -90);
    await settled(page);
    const { read, above, at } = await readLine(page);
    const { tops } = await cardsLand(page, read, above.slice(-1), true);
    const moved = mostMoved(tops, at);
    expect(moved < 4, `after a wheel the line being read moved ${moved}px`);
    return `${most.toFixed(1)}px, after a wheel ${moved.toFixed(1)}px`;
  },
  'link previews that open as a jump lands do not move its line for a frame': async ({ page }) => {
    const cdp = process.env.WEBKIT ? null : await page.context().newCDPSession(page);
    await cdp?.send('Emulation.setCPUThrottlingRate', { rate: JUMP_SLOWED });
    const moves = [];
    for (const [turn, wait] of CARD_MS.entries()) {
      const n = 230 - turn * 9;
      moves.push(await staysLanded(page, lineOf(n).id, null, { ids: [1, 3, 5].map((up) => lineOf(n - up).id), after: 3, wait, most: STANDS_PX }));
      const tall = await page.evaluate((id) => document.querySelector(`#chat-lines [data-id="${id}"]`).getBoundingClientRect().height, lineOf(n - 1).id);
      expect(tall > 50, `the line above is ${tall}px tall`);
      await tell(page, [{ resume: true }]);
      await page.waitForTimeout(1300);
    }
    return `${moves.map((by) => by.toFixed(1)).join(', ')}px`;
  },
  'link previews that keep changing below the line of a jump do not take it away while those above it open': async ({ page }) => {
    const moves = [];
    for (const n of [230, 221, 212]) {
      const ids = Array.from({ length: 7 }, (_, i) => lineOf(n - i - 1).id);
      moves.push(await staysLanded(page, lineOf(n).id, null, { ids, blinks: lineOf(n + 1).id, long: BLINKS_MS, after: 1, wait: 0, most: STANDS_PX }));
      await tell(page, [{ resume: true }]);
      await page.waitForTimeout(1300);
    }
    return `${moves.map((by) => by.toFixed(1)).join(', ')}px`;
  },
  'link previews that open one after another above the line of a jump do not take it away': async ({ page }) => {
    const moves = [];
    for (const n of [230, 221, 212]) {
      const above = Array.from({ length: 24 }, (_, i) => lineOf(n - i - 1).id);
      const each = [above.slice(0, 5), above.slice(5, 10), ...above.slice(10).map((id) => [id])];
      moves.push(await staysLanded(page, lineOf(n).id, null, { each, after: 3, wait: 0, most: STANDS_PX }));
      const tall = await page.evaluate((id) => document.querySelector(`#chat-lines [data-id="${id}"]`).getBoundingClientRect().height, lineOf(n - 1).id);
      expect(tall > 50, `the line above is ${tall}px tall`);
      await tell(page, [{ resume: true }]);
      await page.waitForTimeout(1300);
    }
    return `${moves.map((by) => by.toFixed(1)).join(', ')}px`;
  },
  'a link preview above the line being read does not move it': async ({ page }) => {
    await wheelUntil(page, atLine(page, 150));
    await comeToRest(page);
    const { read, above, at } = await readLine(page);
    let most = 0;
    for (const on of [true, false]) {
      const { tops, tall } = await cardsLand(page, read, above, on);
      expect(on ? tall > 50 : tall < 50, `the line above is ${tall}px tall`);
      expect(tops.length > 30, `only ${tops.length} frames were seen`);
      most = Math.max(most, mostMoved(tops, at));
    }
    expect(most < 4, `the line being read moved ${most}px`);
    return `${most.toFixed(1)}px`;
  },
  'a link preview that closes above the screen near the newest line does not move the line being read': ({ page }) => closesNearTheEnd(page, 1, CLOSES_FRAMES, previews),
  'link previews that close one after another near the newest line do not move the line being read': ({ page }) => closesNearTheEnd(page, 3, CLOSES_FRAMES, previews),
  'link previews with pictures that close one after another near the newest line do not move the line being read': ({ page }) => closesNearTheEnd(page, 6, CLOSES_FRAMES, tallPreviews),
  'link previews with pictures that close at once near the newest line do not move the line being read': ({ page }) => closesNearTheEnd(page, 6, 0, tallPreviews),
  'link previews that open and close quickly above a line near the end that a jump brought do not move it': ({ page }) => jumpNearTheEnd(page),
  'a reaction above the line being read does not move it': async ({ page }) => {
    await wheelUntil(page, atLine(page, 150));
    await comeToRest(page);
    const { read, above, at } = await readLine(page);
    const { tops, heights } = await lands(page, read, [true, false].map((on) => above.map((id) => reacts(id, KINDS[0], on))));
    const [bare, worn, last] = heights;
    expect(worn - bare > 15 && last === bare, `the line above is ${heights.join(', then ')}px tall`);
    expect(tops.length > 60, `only ${tops.length} frames were seen`);
    const most = mostMoved(tops, at);
    expect(most < 4, `the line being read moved ${most}px`);
    return `${most.toFixed(1)}px, the line above grew ${worn - bare}px`;
  },
  'a new row of reactions above the line being read does not move it': async ({ page }) => {
    await wheelUntil(page, atLine(page, 150));
    await comeToRest(page);
    const { read, above } = await readLine(page);
    const id = above.at(-1);
    await lands(page, read, [[reacts(id, KINDS[0], true)]]);
    await page.waitForTimeout(200);
    const from = await paintedTop(page, read);
    const { tops, heights } = await lands(page, read, [true, false].flatMap((on) => KINDS.slice(1).map((kind) => [reacts(id, kind, on)])), 12);
    const talls = [...new Set(heights)];
    expect(talls.length > 1, `the line above stayed ${talls[0]}px tall`);
    const most = mostMoved(tops, from);
    expect(most < 4, `the line being read moved ${most}px, the line above was ${talls.join(', ')}px tall`);
    return `${most.toFixed(1)}px, the line above was ${talls.join(', ')}px tall`;
  },
  'reactions in frames right after each other above the line being read do not move it': ({ page }) => landsInTurn(page, (id, on) => reacts(id, KINDS[0], on)),
  'a reaction drawn long after it came does not move the line being read': async ({ page }) => {
    await wheelUntil(page, atLine(page, 150));
    await settled(page);
    const { read, above } = await readLine(page);
    let most = 0;
    for (const on of [true, false]) {
      const at = await paintedTop(page, read);
      const { tops, heights } = await lands(page, read, [[reacts(above.at(-1), KINDS[0], on), { type: 'busy', ms: BUSY_MS }]], 30, 30, on ? 1 : -1);
      expect(Math.abs(heights.at(-1) - heights[0]) > 15, `the line above is ${heights.join(', then ')}px tall`);
      most = Math.max(most, mostMoved(tops, at));
    }
    expect(most < 4, `the line being read moved ${most}px`);
    return `${most.toFixed(1)}px`;
  },
  'link previews in frames right after each other above the line being read do not move it': ({ page }) => landsInTurn(page, previews),
  'link previews that land with an older page do not move the line being read': async ({ page, net }) => {
    let open;
    await page.exposeFunction('landsToo', () => open());
    let most = 0;
    for (const slowed of [1, SLOWED]) {
      net.gate = new Promise((done) => (open = done));
      const asked = net.older.length;
      expect(await wheelUntil(page, () => net.older.length > asked), 'no older page was asked for');
      await comeToRest(page);
      const { read, above, at } = await readLine(page);
      const cdp = process.env.WEBKIT ? null : await page.context().newCDPSession(page);
      await cdp?.send('Emulation.setCPUThrottlingRate', { rate: slowed });
      const first = (await heldBy(page)).first;
      const { tops, tall } = await cardsLand(page, read, above, true);
      await cdp?.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      net.gate = null;
      expect(numberOf((await heldBy(page)).first) < numberOf(first), 'the older page did not arrive');
      expect(tall > 50, `the line above is ${tall}px tall`);
      most = Math.max(most, mostMoved(tops, at));
    }
    expect(most < STILL_PX, `the line being read moved ${most}px`);
    return `${most.toFixed(1)}px`;
  },
  'a deleted line above the line being read does not move it': async ({ page }) => {
    const { read } = await atRest(page);
    let most = 0;
    for (const nth of [-1, -3, -8]) most = Math.max(most, await linesGo(page, read, [gone([(await drawnAbove(page)).at(nth)])]));
    return stood(most);
  },
  'the first line of a group deleted above the line being read does not move it': async ({ page }) => {
    await atRest(page);
    const next = (await look(page)).seen.find(({ id, top }) => !isHead(id) && top > 0);
    await wheel(page, Math.floor(next.top));
    await settled(page);
    const { read, above, at } = await lineInView(page);
    expect(above.at(-1) === lineOf(numberOf(next.id) - 1).id, `line ${numberOf(above.at(-1))} is the last above the screen, not the head of line ${numberOf(next.id)}`);
    const tall = async () => (await look(page)).rows.filter(({ id }) => id === next.id).map(({ top, bottom }) => bottom - top)[0];
    const bare = await tall();
    const most = await linesGo(page, read, [gone([above.at(-1)])]);
    const named = await tall();
    const names = await page.evaluate(() => localStorage.getItem('settings.chatStyle') !== '"log"');
    expect(!names || named - bare > 10, `the next line is ${bare}, then ${named}px tall`);
    return `${stood(most)}, ${await stoodAsWide(page, read, at)}, the next line grew ${named - bare}px`;
  },
  'several lines deleted at once above the line being read do not move it': async ({ page }) => {
    const { read } = await atRest(page);
    let most = 0;
    for (const count of [3, 10]) most = Math.max(most, await linesGo(page, read, [gone((await drawnAbove(page)).slice(-count))]));
    return stood(most);
  },
  'lines deleted in frames right after each other above the line being read do not move it': async ({ page }) => {
    const { read } = await atRest(page);
    let most = 0;
    for (const rest of [1, 2]) most = Math.max(most, await linesGo(page, read, (await drawnAbove(page)).slice(-5).map((id) => gone([id])), rest));
    return stood(most);
  },
  'a line deleted far above the drawn ones does not move the line being read': async ({ page }) => {
    await atRest(page);
    const { read } = await undrawnAbove(page);
    const { first } = await heldBy(page);
    const drawn = numberOf((await look(page)).rows[0].id);
    expect(drawn > numberOf(first) + 1, `line ${numberOf(first)} is the first, line ${drawn} the first drawn`);
    let most = 0;
    for (const n of [numberOf(first) + 1, numberOf(first)]) most = Math.max(most, await linesGo(page, read, [gone([lineOf(n).id])]));
    return stood(most);
  },
  'a long run of lines deleted above the line being read does not move it': async ({ page }) => {
    const { read } = await atRest(page);
    const n = numberOf(read);
    return stood(await linesGo(page, read, [gone(Array.from({ length: 45 }, (_, i) => lineOf(n - 47 + i).id))]));
  },
  'a deleted line drawn long after it went does not move the line being read': async ({ page }) => {
    const { read, above } = await atRest(page);
    return stood(await linesGo(page, read, [[...gone([above.at(-1)]), { type: 'busy', ms: BUSY_MS }]]));
  },
  'a deleted line with a picture above the line being read does not move it': async ({ page }) => {
    const { above } = await atRest(page);
    const id = above.at(-2);
    await page.evaluate(async ([name, id]) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).patchLine('general', id, (line) => ({ ...line, images: ['p1'], image: 'p1' })), [NAME, id]);
    await page.waitForTimeout(PICTURE_MS);
    await settled(page);
    const { rows } = await look(page);
    const { top, bottom } = rows.find((row) => row.id === id);
    await wheel(page, bottom + 60);
    await settled(page);
    const { read } = await lineInView(page);
    expect(bottom - top > 100 && (await drawnAbove(page)).includes(id), `the line with the picture is ${bottom - top}px tall`);
    return `${stood(await linesGo(page, read, [gone([id])]))}, the line was ${Math.round(bottom - top)}px tall`;
  },
  'a run of lines deleted with the whole screen shows the lines beside it': async ({ page }) => {
    await atRest(page);
    const { seen } = await look(page);
    const [from, to] = [numberOf(seen[0].id) - 25, numberOf(seen.at(-1).id) + 5];
    const ids = Array.from({ length: to - from + 1 }, (_, i) => lineOf(from + i).id);
    page.loses(ids);
    await lands(page, seen[0].id, [gone(ids)]);
    const now = (await look(page)).seen.map(({ id }) => numberOf(id));
    expect(now.some((n) => n >= from - 6 && n <= to + 1), `lines ${from} to ${to} went, lines ${now[0]} to ${now.at(-1)} are on screen`);
    return `lines ${from} to ${to} went, lines ${now[0]} to ${now.at(-1)} are on screen`;
  },
  'the first line of a person that comes back above the line being read does not move it': ({ page }) => backRefused(page, (above) => [above.findLast(isHead)]),
  'a follow-up line that comes back above the line being read does not move it': ({ page }) => backRefused(page, (above) => [above.findLast((id) => !isHead(id))]),
  'the first line of a person far up that comes back above the line being read does not move it': ({ page }) => backRefused(page, (above) => [above.slice(0, -8).findLast(isHead)]),
  'several lines that come back above the line being read do not move it': ({ page }) => backRefused(page, (above) => above.slice(-5)),
  'lines found deleted after a lost connection do not move the line being read': async ({ page }) => {
    const { read } = await atRest(page);
    let most = 0;
    for (const count of [1, 12]) most = Math.max(most, await linesGo(page, read, [(await drawnAbove(page)).slice(-count).map((id) => ({ type: 'delete', id, missed: true }))]));
    return stood(most);
  },
  'a wheel while lines above are deleted goes its full way': async ({ page }) => {
    await atRest(page);
    const above = await drawnAbove(page);
    const off = await wheelsFull(page, -200, 5, (i) => tell(page, [{ gone: above.at(-14 - i) }]));
    return `${off.toFixed(1)}px off`;
  },
  'lines deleted above the newest line leave the chat at its end': async ({ page }) => {
    const rows = (await look(page)).rows.map(({ id }) => id);
    for (const ids of [[rows.at(-30)], rows.slice(-12, -4), [rows.at(-1)]]) {
      page.loses(ids);
      await tell(page, ids.map((id) => ({ gone: id })));
      await page.waitForTimeout(500);
      follows(await state(page, 261), `after ${ids.length} deleted lines`);
    }
    await tell(page, [{ lines: run(262, 2) }]);
    await page.waitForTimeout(500);
    const now = await state(page, 263);
    follows(now, 'after a new line');
    expect(now.top !== null, 'the new line is not on screen');
  },
  'a line deleted at the top edge or below leaves the lines on screen': async ({ page }) => {
    const { read } = await atRest(page);
    const { rows, client } = await look(page);
    const below = rows.find(({ top }) => top > client).id;
    const here = rows[rows.findIndex(({ id }) => id === read) + 2].id;
    const first = rows.find(({ top }) => top >= 0).id;
    const after = rows[rows.findIndex(({ id }) => id === read) + 4].id;
    return stood(Math.max(await linesGo(page, read, [gone([below])]), await linesGo(page, read, [gone([here])]), await linesGo(page, after, [gone([first])])));
  },
  'search results close back to the same place': async ({ page }) => {
    await wheelUntil(page, atLine(page, 150));
    await comeToRest(page);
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
  'a typed search shows its hits and one opens its line': async ({ page }) => {
    const phone = (await page.viewportSize()).width < 768;
    if (phone) await page.locator('#group-drawer-open').tap();
    const box = page.locator('#group-search');
    await box.fill('rev match');
    await box.press('Enter');
    const first = page.locator('#chat-results [data-id]').first();
    await first.waitFor({ timeout: 5000 });
    await page.waitForFunction(() => {
      const hit = document.querySelector('#chat-results [data-id]');
      const { left, top, width, height } = hit.getBoundingClientRect();
      return hit.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    }, null, { timeout: 5000 });
    const wanted = numberOf(await first.getAttribute('data-id'));
    const took = await landsOn(page, wanted, () => first.click());
    return `line ${wanted}, landed after ${took} ms`;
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
  'a reaction right after an older page lands does not move the line being read': async ({ page, net }) => {
    let most = 0;
    for (const late of [0, 1, 0, 1, 1]) {
      let open;
      net.gate = new Promise((done) => (open = done));
      const asked = net.older.length;
      expect(await wheelUntil(page, () => net.older.length > asked), 'no older page was asked for');
      await settled(page);
      const { read, above, at } = await readLine(page);
      const tall = async () => (await look(page)).rows.filter(({ id }) => id === above.at(-1)).map(({ top, bottom }) => bottom - top)[0];
      const bare = await tall();
      await page.evaluate(
        async ([name, frame, late]) => {
          const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
          const { store } = await import('/src/infra/store.ts');
          const had = store.get(room.linesAtom)[0].id;
          const say = (left) => requestAnimationFrame(() => (left ? say(left - 1) : room.onWire(frame, 'general')));
          const stop = store.sub(room.linesAtom, () => {
            if (store.get(room.linesAtom)[0].id === had) return;
            stop();
            say(late);
          });
        },
        [NAME, reacts(above.at(-1), KINDS[0], true), late]
      );
      const watch = lands(page, read, [[{ type: 'none', id: above.at(-1) }]], 60);
      open();
      const { tops } = await watch;
      net.gate = null;
      const worn = await tall();
      expect(worn - bare > 15, `the line above is ${bare}, then ${worn}px tall`);
      most = Math.max(most, Math.abs((await topOf(page, read)) - at), mostMoved(tops.slice(-30), at));
    }
    expect(most < 4, `the line being read is ${most}px off`);
    return `${most.toFixed(1)}px`;
  },
  'lines deleted as an older page lands do not move the line being read': async ({ page, net }) => {
    let most = 0;
    for (const [late, count] of [[0, 1], [1, 1], ['put', 1], [0, 8], [2, 8], [-1, 8]]) {
      let open;
      net.gate = new Promise((done) => (open = done));
      const asked = net.older.length;
      expect(await wheelUntil(page, () => net.older.length > asked), 'no older page was asked for');
      await settled(page);
      const { read, at, above } = await lineInView(page);
      const ids = above.slice(-count);
      const { first } = await heldBy(page);
      await goAsPageLands(page, ids, late);
      const watch = lands(page, read, [[{ type: 'none' }]], 60);
      open();
      const { tops } = await watch;
      net.gate = null;
      page.loses(ids);
      expect(numberOf((await heldBy(page)).first) < numberOf(first), 'the older page did not arrive');
      expect(!(await look(page)).rows.some(({ id }) => ids.includes(id)), 'a deleted line is still there');
      most = Math.max(most, Math.abs((await topOf(page, read)) - at), mostMoved(tops.slice(-30), at));
    }
    return stood(most);
  },
  'an older page that lands with no new line drawn above does not move the line being read': async ({ page, net }) => {
    const { open, first } = await waitsForOlder(page, net);
    const { read, at } = await lineInView(page);
    await page.exposeFunction('landsToo', () => {
      open();
      return olderThan(page, first);
    });
    const { tops } = await lands(page, read, [[{ type: 'none' }]], 30, 60);
    net.gate = null;
    expect(numberOf((await heldBy(page)).first) < numberOf(first), 'the older page did not arrive');
    return stood(mostMoved(tops, at));
  },
  'two older pages that land in one frame with no new line drawn above do not move the line being read': (all) => twoOlderPages(all, 1),
  'two older pages that land a frame apart with no new line drawn above do not move the line being read': (all) => twoOlderPages(all, 2),
  'an older page that lands as the one before it is drawn, 20 px from the top, does not move the line being read': (all) => twoOlderPages(all, 1, 20),
  'an older page that lands as the one before it is drawn, 300 px from the top, does not move the line being read': (all) => twoOlderPages(all, 1, 300),
  'an older page that lands once the one before it is drawn, just after a wheel near the top, does not move the line being read': (all) => twoOlderPages(all, 0, 60),
  'an older page that lands once the one before it is there, just after a wheel with no new line drawn above, does not move the line being read': (all) => twoOlderPages(all, 0),
  'the line being read stays put': async ({ page, net }) => {
    const moved = [];
    for (const dy of [-200, -1500, -200]) moved.push(await readsOn(page, net, dy));
    return `moved ${Math.max(...moved).toFixed(1)}px at most`;
  },
  'the line being read stays put under a page that lands late': async ({ page, net }) => {
    const moved = [];
    for (const dy of [-200, -1500, -200]) moved.push(await readsOn(page, net, dy, LATE_MS, LATE_STILL_PX));
    return `moved ${Math.max(...moved).toFixed(1)}px at most`;
  },
  'lines cut far above do not move the text': async ({ page, net }) => {
    const { more } = await heardUpToTheCut(page, net);
    const { first } = await heldBy(page);
    const line = numberOf((await look(page)).seen[0].id);
    const watch = watchPaint(page);
    let now;
    for (let i = 0; i < 10; i++) {
      now = await more(1);
      await page.waitForTimeout(60);
    }
    const tops = await watch;
    const cut = numberOf(now.first) - numberOf(first);
    expect(cut >= 50, `only ${cut} lines were cut`);
    expect(numberOf((await look(page)).seen[0].id) === line, `was at line ${line}, now at ${await firstSeen(page)}`);
    const moved = Math.max(...tops.map((one) => (one === null ? Infinity : Math.abs(one - tops[0]))));
    expect(moved < 2, `the line being read moved ${moved}px`);
    return `moved ${moved.toFixed(1)}px, ${cut} lines cut`;
  },
  'lines cut just after a link preview landed do not blank the chat': async ({ page, net }) => {
    const { fill, newest } = await heardUpToTheCut(page, net);
    let most = 0;
    for (const on of [true, false]) {
      const { first, count } = await fill();
      await comeToRest(page);
      const { read, above, at } = await readLine(page);
      const due = Math.min(count + 1 - NEWEST, numberOf((await look(page)).seen[0].id) - numberOf(first) - NEAR);
      expect(due > 5, `only ${due} lines are far enough above to be cut`);
      const line = newest();
      page.saves([line]);
      const { tops } = await lands(page, read, [cards(above, on), [{ ...line, type: 'message' }]], 2, 30);
      const cut = numberOf((await heldBy(page)).first) - numberOf(first);
      expect(cut >= due - 5, `only ${cut} of ${due} lines were cut`);
      expect(tops.every((top) => top !== null), `the line being read was gone for ${tops.filter((top) => top === null).length} frames`);
      most = Math.max(most, mostMoved(tops, at));
    }
    expect(most < 4, `the line being read moved ${most}px`);
    return `${most.toFixed(1)}px`;
  },
  'a wheel after lines were cut far above goes its full way': async ({ page, net }) => {
    const { fill } = await heardUpToTheCut(page, net);
    const off = [];
    for (const wait of [700, 60, 100]) {
      const was = await heldBy(page);
      const now = await fill(1);
      expect(numberOf(now.first) > numberOf(was.first), 'no lines were cut');
      await page.waitForTimeout(wait);
      for (const dy of [-200, 200]) {
        off.push(await wheelsFull(page, dy, 1));
        await page.waitForTimeout(400);
      }
      await tell(page, [{ jump: (await look(page)).rows.at(-20).id }]);
      await page.waitForTimeout(3300);
    }
    return `off by ${Math.max(...off).toFixed(1)}px at most`;
  },
  'a wheel while lines are cut far above goes its full way': async ({ page, net }) => {
    const { more } = await heardUpToTheCut(page, net);
    const { first } = await heldBy(page);
    const off = [];
    for (const dy of [-300, 300, 300, -300]) off.push(await wheelsFull(page, dy, 10, () => more(1)));
    const id = (await look(page)).seen[0].id;
    const from = await topOf(page, id);
    await page.waitForTimeout(800);
    const moved = Math.abs((await topOf(page, id)) - from);
    const now = await heldBy(page);
    expect(moved < 2, `the late cut moved the text ${moved}px`);
    expect(now.count <= MOST && (page.touch || numberOf(now.first) > numberOf(first)), `${now.count} lines are held, from ${numberOf(now.first)}, before from ${numberOf(first)}`);
    return `off by ${Math.max(...off).toFixed(1)}px at most, ${moved.toFixed(1)}px at the late cut`;
  },
  'a hand that never rests still lets lines be cut': async ({ page, net }) => {
    const { more } = await heardUpToTheCut(page, net);
    const off = [];
    let most = 0;
    for (const dy of [-300, 300, -300, 300]) off.push(await wheelsFull(page, dy, 10, async () => (most = Math.max(most, (await more(20)).count)), 40));
    const limit = page.viewportSize().width < 500 ? MOST_UNDER_HAND : MOST;
    expect(most <= limit, `${most} lines are held under a hand`);
    await page.waitForTimeout(1500);
    const { count } = await heldBy(page);
    expect(count <= MOST, `${count} lines are still held at rest`);
    return `off by ${Math.max(...off).toFixed(1)}px at most, ${most} lines held, ${count} at rest`;
  }
};

const landsWith = (page, jump) =>
  page.evaluate(async ([name, jump]) => {
    const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
    const { store } = await import('/src/infra/store.ts');
    const had = store.get(room.linesAtom).length;
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const res = await real(input, init);
      if (!String(input).includes('/before')) return res;
      window.fetch = real;
      const parts = [new Uint8Array(await res.arrayBuffer())];
      if (jump) void room.jumpToReply(jump);
      else room.resume(true);
      return { ok: true, status: 200, headers: res.headers, body: { getReader: () => ({ read: async () => ({ done: parts.length === 0, value: parts.pop() }) }) } };
    };
    await room.loadOlder();
    window.fetch = real;
    return store.get(room.linesAtom).length - had;
  }, [NAME, jump]);

const BACK = {
  'the way back to the newest line ends at it': async ({ page }) => {
    for (const n of [232, 225]) {
      await tell(page, [{ jump: lineOf(n).id }]);
      await page.waitForTimeout(3200);
      waits(await state(page, n), 0, 'away from the bottom');
      await tell(page, [{ resume: true }]);
      await page.waitForTimeout(1300);
      follows(await state(page, 261), 'back at the bottom');
    }
  },
  'a line that comes in while the chat glides down is not left below': async ({ page }) => {
    for (const [i, frames] of [1, 3, 6, 10, 20].entries()) {
      const from = 262 + i;
      await tell(page, [{ jump: lineOf(from - 30).id }]);
      await page.waitForTimeout(1600);
      waits(await state(page, from - 30), 0, 'away from the bottom');
      await tell(page, [{ resume: true, frames }, { lines: run(from, 1) }]);
      await page.waitForTimeout(1300);
      follows(await state(page, from), `a line ${frames} frames into the glide`);
    }
  },
  'an older page that lands with the press back to latest does not stop it': async ({ page }) => {
    await tell(page, [{ jump: lineOf(240).id }]);
    await page.waitForTimeout(1600);
    waits(await state(page, 240), 0, 'away from the bottom');
    expect((await landsWith(page)) === PAGE, 'no older page landed');
    await page.waitForTimeout(1300);
    follows(await state(page, 261), 'back at the bottom');
  },
  'an older page that lands with a jump to a line near the end leaves the chat at its end': async ({ page }) => {
    for (const n of [260, 259, 260]) {
      await tell(page, [{ jump: lineOf(230).id, frames: 40 }, { resume: true }, { jump: lineOf(225).id }]);
      await page.waitForTimeout(1600);
      waits(await state(page, 225), 0, 'away from the bottom');
      expect((await landsWith(page, lineOf(n).id)) === PAGE, 'no older page landed');
      await page.waitForTimeout(1300);
      follows(await state(page, n), `on line ${n}`);
    }
  },
  'a wheel up as a jump lands near the end is not pulled back': async ({ page }) => {
    await page.locator('#chat-lines').hover();
    for (const wait of [0, 20, 60, 200]) {
      await tell(page, [{ jump: lineOf(230).id, frames: 40 }, { resume: true }, { jump: lineOf(225).id }]);
      await page.waitForTimeout(1600);
      await landsWith(page, lineOf(260).id);
      await page.waitForTimeout(wait);
      for (let turn = 0; turn < 3; turn++) await page.mouse.wheel(0, -120);
      await page.waitForTimeout(1300);
      const now = await state(page, 261);
      expect(now.gap > 48 && now.paused && now.bar, `a wheel ${wait} ms after the jump: ${JSON.stringify(now)}`);
    }
  },
  'a wheel up as the chat comes down is not fought': async ({ page }) => {
    for (const [i, wait] of [150, 300, 450, 600].entries()) {
      const from = 262 + i;
      await tell(page, [{ jump: lineOf(from - 30).id }]);
      await page.waitForTimeout(1600);
      await page.locator('#chat-lines').hover();
      await tell(page, [{ resume: true, frames: 2 }, { lines: run(from, 1) }]);
      await page.waitForTimeout(wait);
      await page.mouse.wheel(0, -30);
      await page.waitForTimeout(400);
      const was = (await look(page)).top;
      await page.waitForTimeout(1200);
      const moved = (await look(page)).top - was;
      expect(Math.abs(moved) < 2, `it moved ${moved}px on its own after a wheel ${wait} ms in`);
      await tell(page, [{ resume: true }]);
      await page.waitForTimeout(1300);
    }
  },
  'a wheel up in the way back to the newest line turns the chat round': async ({ page }) => {
    const gains = [];
    for (const wait of [0, 80, 160]) {
      await tell(page, [{ jump: lineOf(232).id }]);
      await page.waitForTimeout(1600);
      await page.locator('#chat-lines').hover();
      await page.evaluate(() => {
        const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
        const gap = () => list.scrollHeight - list.scrollTop - list.clientHeight;
        list.addEventListener('wheel', () => (window.turnedAt = gap()), { once: true, passive: true });
      });
      await tell(page, [{ resume: true, frames: 2 }]);
      await page.waitForTimeout(wait);
      for (let turn = 0; turn < 5; turn++) {
        await page.mouse.wheel(0, -100);
        await page.waitForTimeout(50);
      }
      await page.waitForTimeout(1200);
      const now = await state(page, 261);
      const gain = now.gap - (await page.evaluate(() => window.turnedAt));
      gains.push(Math.round(gain));
      expect(gain > 400 - TICK_LOST && now.paused && now.bar, `five turns of 100px, ${wait} ms in, went ${gain}px up: ${JSON.stringify(now)}`);
      await tell(page, [{ resume: true }]);
      await page.waitForTimeout(1300);
      follows(await state(page, 261), 'back at the bottom');
    }
    return `${gains.join(', ')}px up`;
  },
  'back to latest pressed as a wheel up still glides ends at the newest line': async ({ page }) => {
    for (const frames of [0, 0, 1, 1, 2, 2, 3, 3]) {
      await tell(page, [{ jump: lineOf(232).id }]);
      await page.waitForTimeout(1600);
      await page.locator('#chat-lines').hover();
      await page.evaluate(() => {
        const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
        window.turned = new Promise((done) => list.addEventListener('wheel', done, { once: true, passive: true }));
      });
      await page.mouse.wheel(0, -300);
      await page.evaluate(() => window.turned);
      await tell(page, [{ frames }, { resume: true }]);
      await page.waitForTimeout(1500);
      follows(await state(page, 261), `pressed ${frames} frames after the wheel`);
    }
  },
  'a click on back to latest far up as a wheel glides ends at the newest line': async ({ page }) => {
    const short = [];
    for (let turn = 0; turn < 10; turn++) {
      const click = await wheelsFarUp(page, 262 + turn);
      await page.waitForTimeout(turn % 2 ? 60 : 0);
      await click();
      if (!(await comesBack(page, 262 + turn))) short.push((await state(page, 262 + turn)).gap);
    }
    expect(short.length === 0, `${short.length} of 10 clicks ended short of the newest line, by ${short.join(', ')}px`);
  },
  'a wheel up right after a click on back to latest pauses the chat': async ({ page }) => {
    const phone = page.viewportSize().width < 768;
    for (const [turn, wait] of [0, 30, 60, 200].entries()) {
      const click = await wheelsFarUp(page, 262 + turn);
      await page.waitForTimeout(60);
      await click();
      await page.waitForTimeout(wait);
      await wheel(page, -400);
      await page.waitForTimeout(1500);
      const now = await state(page, 262 + turn);
      expect(now.gap > 48 && now.paused && (now.bar || (phone && now.gap <= PHONE_BUTTON_PX)), `a wheel ${wait} ms after the click: ${JSON.stringify(now)}`);
    }
  }
};

const QUOTES = {
  'a quote off screen pauses the chat': async ({ page }) => {
    await tell(page, [{ lines: [quoting(262, 232)] }]);
    await page.waitForTimeout(300);
    await clickQuote(page, 262);
    await goesOn(page, await staysOn(page, 263, 232));
  },
  'a quote on screen keeps the chat going': async ({ page }) => {
    await tell(page, [{ lines: [quoting(262, 260)] }]);
    await page.waitForTimeout(300);
    await clickQuote(page, 262, 0);
    follows(await state(page, 260), 'after the jump');
    for (const [from, count] of [[263, 1], [264, 4], [268, 15]]) {
      await tell(page, [{ lines: run(from, count) }]);
      await page.waitForTimeout(300);
      follows(await state(page, from), `${count} new lines`);
    }
    const { pauses } = await state(page, 260);
    expect(!pauses.includes(true), `it paused on the way: ${pauses}`);
  },
  'a new line in the middle of a jump is counted or followed': async ({ page }) => {
    await tell(page, [{ lines: run(262, 1), frames: 20 }, { jump: lineOf(261).id, lines: run(263, 1) }, { lines: run(264, 1), frames: 1 }, { lines: run(265, 1), frames: 2 }, { lines: run(266, 1), frames: 3 }, { lines: run(267, 1), frames: 60 }]);
    follows(await state(page, 261), 'a line on screen');
    for (const [i, frames] of [0, 1, 2, 4].entries()) {
      const from = 268 + i * 10;
      await tell(page, [{ jump: lineOf(from - 32).id, frames: 0 }, { lines: run(from, 1), frames }, { lines: run(from + 1, 1), frames }, { lines: run(from + 2, 1), frames: 40 }]);
      waits(await state(page, from - 32), 3, `a line off screen, a line every ${frames} frames`);
      await tell(page, [{ lines: run(from + 3, 7), resume: true, frames: 90 }]);
      follows(await state(page, from), 'back at the bottom');
    }
  },
  'a jump while the chat glides down lands on its line': async ({ page }) => {
    for (const frames of [0, 1, 3, 8]) {
      await tell(page, [{ jump: lineOf(230).id, frames: 40 }, { resume: true, frames }, { jump: lineOf(225).id, frames: 80 }]);
      waits(await state(page, 225), 0, `${frames} frames into the glide`);
      await tell(page, [{ resume: true, frames }, { jump: lineOf(260).id, frames: 80 }]);
      follows(await state(page, 260), `a line at the bottom, ${frames} frames into the glide`);
    }
    await tell(page, [{ lines: run(262, 5), frames: 20 }]);
    follows(await state(page, 262), 'new lines after it');
  },
  'a picture that loads during a jump moves nothing it should not': async ({ page }) => {
    const pictured = (n) => ({ ...lineOf(n), images: [`p${n}`], image: `p${n}` });
    await tell(page, [{ lines: [pictured(262), lineOf(263)], frames: 2 }, { jump: lineOf(263).id, frames: 60 }]);
    follows(await state(page, 263), 'a line on screen');
    await tell(page, [{ lines: [pictured(264), lineOf(265)], frames: 2 }, { jump: lineOf(228).id, frames: 60 }]);
    waits(await state(page, 228), 0, 'a line off screen');
    await tell(page, [{ lines: [pictured(266)], frames: 60 }]);
    waits(await state(page, 228), 1, 'a picture after it');
  }
};

async function loadMany(page) {
  const start = numberOf(await hear(page, 812, 450));
  expect(start === 1062, `the first line is ${start}`);
  await page.waitForTimeout(500);
  return start;
}

const LOADED = {
  'a jump far up the loaded lines stays on its line': async ({ page }) => {
    const start = await loadMany(page);
    await tell(page, [{ jump: lineOf(start + 60).id, frames: 60 }]);
    await staysOn(page, 1262, start + 60);
  }
};

const holdFrames = (page) =>
  page.evaluate((ms) => {
    const real = window.requestAnimationFrame;
    const dropped = new Set();
    let last = 0;
    window.requestAnimationFrame = (frame) => {
      const id = ++last;
      setTimeout(() => real((at) => dropped.delete(id) || frame(at)), ms);
      return id;
    };
    window.cancelAnimationFrame = (id) => dropped.add(id);
  }, HELD_MS);

const UNDRAWN = {
  'the first wheel up through lines never drawn goes its full way': async ({ page }) => {
    const start = await loadMany(page);
    await holdFrames(page);
    const off = [];
    for (const [n, ticks] of [[60, 1], [100, 1], [140, 10]]) {
      await tell(page, [{ jump: lineOf(start + n).id }]);
      await page.waitForTimeout(3300);
      off.push(await wheelsFull(page, -200, ticks, null, TICK_LOST, 1500));
    }
    return `off by ${Math.max(...off).toFixed(1)}px at most`;
  },
  'a wheel up through lines never drawn goes its full way as new lines come': async ({ page }) => {
    await loadMany(page);
    await holdFrames(page);
    await tell(page, [{ jump: lineOf(1236).id }]);
    await page.waitForTimeout(3300);
    const off = await wheelsFull(page, -200, 10, (i) => hear(page, 1262 + i, 1), TICK_LOST, 1500);
    return `off by ${off.toFixed(1)}px`;
  },
  'a wheel up through lines never drawn goes its full way as an older page lands': async ({ page, net }) => {
    const start = await loadMany(page);
    let open;
    net.gate = new Promise((done) => (open = done));
    await holdFrames(page);
    await tell(page, [{ jump: lineOf(start + 25).id }]);
    await page.waitForTimeout(3300);
    const asked = page.evaluate(async (name) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).loadOlder(), NAME);
    const off = await wheelsFull(page, -200, 10, (i) => i === 3 && open(), TICK_LOST, 1500);
    await asked;
    const first = numberOf(await hear(page, 0, 0));
    expect(first < start, 'the older page did not arrive');
    return `off by ${off.toFixed(1)}px`;
  }
};

const jumpsPastTheEnd = (page, n, atEndMs, lateMs) =>
  page.evaluate(
    async ([name, id, atEndMs, lateMs]) => {
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      const list = () => document.querySelector('#chat-lines [data-virtuoso-scroller]');
      const frame = () => new Promise(requestAnimationFrame);
      void room.jumpToReply(id);
      const left = () => list().scrollHeight - list().scrollTop - list().clientHeight > 1000;
      for (let i = 0; i < 60 && !left(); i++) await frame();
      if (!left()) throw new Error('the jump never left the end');
      for (const until = performance.now() + atEndMs; performance.now() < until; await frame()) list().scrollTop = list().scrollHeight;
      if (!lateMs) return;
      const real = window.setTimeout;
      window.setTimeout = (run, ms, ...rest) => real(run, ms === 50 ? lateMs : ms, ...rest);
      real(() => (window.setTimeout = real), lateMs);
    },
    [NAME, lineOf(n).id, atEndMs, lateMs]
  );

const HASTY = {
  'a jump the list gives up on early still lands': async ({ page }) => {
    const start = await loadMany(page);
    const short = [];
    for (let i = 0; i < 8; i++) {
      const n = start + 20 + ((i * 137) % 150);
      await tell(page, [{ jump: lineOf(n).id }]);
      await page.waitForTimeout(1600);
      for (let tries = 0; tries < 10 && (await state(page, n)).top === null; tries++) await page.waitForTimeout(200);
      const now = await state(page, n);
      if (now.top === null || !now.paused) short.push(`${n} (line ${await firstSeen(page)} is on screen)`);
      if (i % 2) await tell(page, [{ resume: true, frames: 60 }]);
    }
    expect(short.length === 0, `${short.length} of 8 jumps stopped short: ${short.join(', ')}`);
  },
  'a jump whose list first runs to its end still lands': async ({ page }) => {
    const start = await loadMany(page);
    for (const n of [60, 100, 140]) {
      await jumpsPastTheEnd(page, start + n, 1500, 0);
      await page.waitForTimeout(2000);
      waits(await state(page, start + n), 0, 'a list at its end for 1.5 seconds');
      await tell(page, [{ resume: true, frames: 90 }]);
    }
  },
  'a jump that landed is not pulled down by late news of the end': async ({ page }) => {
    const start = await loadMany(page);
    for (const n of [60, 100, 140]) {
      await jumpsPastTheEnd(page, start + n, 300, 2000);
      await page.waitForTimeout(3000);
      waits(await state(page, start + n), 0, 'a list that heard late that it left its end');
      await tell(page, [{ resume: true, frames: 90 }]);
    }
  },
  'a wheel in the middle of a jump is not fought': async ({ page }) => {
    const start = await loadMany(page);
    const drifts = [];
    for (let i = 0; i < 4; i++) {
      await page.locator('#chat-lines').hover();
      await tell(page, [{ jump: lineOf(start + 100 + i * 20).id, frames: i * 2 }]);
      const watch = watchPull(page, 1700);
      for (let turn = 0; turn < 5; turn++) {
        await page.mouse.wheel(0, -200);
        await page.waitForTimeout(50);
      }
      await page.waitForTimeout(400);
      const was = await look(page);
      const line = was.seen[0];
      await page.waitForTimeout(1000);
      const now = await look(page);
      const row = now.rows.find((one) => one.id === line.id);
      const pull = await watch;
      expect(pull <= WHEEL_PULL_LINES, `pulled back ${pull} lines, ${i * 2} frames in`);
      const drift = Math.round(now.top - was.top);
      const moved = row ? row.top - line.top : null;
      expect(row && Math.abs(moved) < 2, `the line on screen moved ${moved}px on its own, the scroll place ${drift}px, ${i * 2} frames in`);
      drifts.push(drift);
      await tell(page, [{ resume: true, frames: 60 }]);
    }
    return `the line stayed, the scroll place moved ${drifts.join(', ')}px`;
  }
};

const watchPull = (page, ms, moving = false) => {
  const pull = page.evaluate(
    ([ms, moving]) =>
      new Promise((done) => {
        const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
        const end = performance.now() + ms;
        let least = Infinity;
        let hand = moving;
        list.addEventListener('wheel', () => (hand = true), { once: true, passive: true });
        let pull = 0;
        const look = () => {
          const top = list.getBoundingClientRect().top;
          const row = [...list.querySelectorAll('[data-id]')].find((one) => one.getBoundingClientRect().top <= top + 10 && one.getBoundingClientRect().bottom > top);
          if (!row || !hand) return;
          const at = Number(row.getAttribute('data-id').split('-')[0]) / 20000;
          pull = Math.max(pull, at - least);
          least = Math.min(least, at);
        };
        const nested = (depth) => {
          const outer = document.createElement('div');
          outer.style.cssText = 'position:fixed;top:0;left:-9px;height:1px;visibility:hidden';
          let inner = outer;
          for (let i = 0; i < depth; i++) inner = inner.appendChild(document.createElement('div'));
          inner.style.height = '1px';
          document.body.append(outer);
          return { outer, inner };
        };
        const { outer, inner } = nested(120);
        let flip = 0;
        const last = new ResizeObserver(look);
        const first = new ResizeObserver(() => (inner.style.width = `${flip}px`));
        first.observe(outer);
        last.observe(inner);
        const turn = () => {
          if (performance.now() >= (window.watchUntil ?? end)) {
            first.disconnect();
            last.disconnect();
            outer.remove();
            return done(pull);
          }
          flip = 3 - (flip || 1);
          outer.style.width = `${flip}px`;
          requestAnimationFrame(turn);
        };
        requestAnimationFrame(turn);
      }),
    [ms, moving]
  );
  pull.catch(() => {});
  return pull;
};

async function olderLands(page, had, open) {
  const start = Date.now();
  open();
  while ((await look(page)).height <= had + 500) {
    expect(Date.now() - start < PAGE_MS, `the older page did not arrive in ${PAGE_MS / 1000} s`);
    await page.waitForTimeout(25);
  }
  return Date.now() - start;
}
const holdsOlder = (page) =>
  page.evaluate(() => {
    const real = window.fetch;
    window.landsOlder = null;
    window.fetch = async (input, init) => {
      const res = await real(input, init);
      if (!String(input).includes('/before')) return res;
      window.fetch = real;
      const lines = await res.arrayBuffer();
      await new Promise((done) => (window.landsOlder = done));
      return new Response(lines, { status: res.status, headers: res.headers });
    };
  });

const midRests = (page, id) =>
  page.waitForFunction(
    (id) => {
      const box = document.querySelector('#chat-lines [data-virtuoso-scroller]').getBoundingClientRect();
      const row = document.querySelector(`#chat-lines [data-id="${id}"]`)?.getBoundingClientRect();
      const off = row ? (row.top + row.bottom - box.top - box.bottom) / 2 : null;
      window.midFrames = off !== null && Math.abs(off) <= 60 && off === window.midWas ? window.midFrames + 1 : 0;
      window.midWas = off;
      return window.midFrames >= 8;
    },
    id,
    { polling: 'raf', timeout: LAND_MS }
  );

const AWAY = {
  'an older page that lands after a jump has ended leaves its line in place': async ({ page, net }) => {
    const moves = [];
    for (let round = 0; round < 3; round++) {
      let open;
      net.gate = new Promise((done) => (open = done));
      const asked = net.older.length;
      expect(await wheelUntil(page, () => net.older.length > asked), 'no older page was asked for');
      await comeToRest(page);
      const { id } = lineOf((await firstSeen(page)) + 35);
      const had = (await look(page)).height;
      await tell(page, [{ jump: id, frames: 1 }]);
      await midRests(page, id);
      const was = await topOf(page, id);
      await olderLands(page, had, open);
      await page.waitForTimeout(STAY_MS);
      await comeToRest(page);
      const now = await topOf(page, id);
      moves.push(now === null ? 'off the list' : Math.round(now - was));
    }
    expect(moves.every((by) => Math.abs(by) <= EDGE_PX), `the line moved by ${moves.join(', ')} px`);
    return `moved by ${moves.join(', ')} px`;
  },
  'an older page that lands as a jump lands does not take its line away for a frame': async ({ page }) => {
    const moves = [];
    for (const wait of OLDER_MS) {
      await holdsOlder(page);
      expect(await wheelUntil(page, () => page.evaluate(() => !!window.landsOlder)), 'no older page was asked for');
      await comeToRest(page);
      const { first } = await heldBy(page);
      moves.push(await staysLanded(page, lineOf((await firstSeen(page)) + 35).id, null, { after: 1, wait, most: EDGE_PX }));
      expect(numberOf((await heldBy(page)).first) < numberOf(first), 'the older page did not arrive');
    }
    return `${moves.map((by) => by.toFixed(1)).join(', ')}px`;
  },
  'a jump to a line that was just deleted cuts no line on screen': async ({ page, net }) => {
    const ends = [];
    const held = () => page.evaluate(async (name) => (await import('/src/infra/store.ts')).store.get((await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).linesAtom).map((line) => line.id), NAME);
    for (const [n, frames] of [[590, 1], [480, 4], [370, 8]]) {
      expect(await wheelUntil(page, atLine(page, n)), `stopped at line ${await firstSeen(page)}`);
      await comeToRest(page);
      let open;
      net.gate = new Promise((done) => (open = done));
      const asked = net.older.length;
      expect(await wheelUntil(page, () => net.older.length > asked), 'no older page was asked for');
      await comeToRest(page);
      const had = await held();
      const { id } = lineOf(numberOf(had.at(-1)) - 8);
      await tell(page, [{ jump: id, frames }, { gone: id }]);
      page.loses([id]);
      const start = Date.now();
      const watch = page.evaluate(
        async ([name, first, limit, ms]) => {
          const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
          const { store } = await import('/src/infra/store.ts');
          const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
          let end = performance.now() + limit;
          let cut = null;
          let landed = false;
          const off = store.sub(room.linesAtom, () => {
            const held = new Set(store.get(room.linesAtom).map((line) => line.id));
            if (!landed && (!held.has(first) || store.get(room.linesAtom)[0].id !== first)) {
              landed = true;
              end = performance.now() + ms;
            }
            const box = list.getBoundingClientRect();
            const gone = [...list.querySelectorAll('[data-id]')].filter((row) => {
              const { top, bottom } = row.getBoundingClientRect();
              return bottom > box.top && top < box.bottom && !held.has(row.dataset.id);
            });
            if (gone.length) cut ??= gone.map((row) => row.dataset.id);
          });
          window.watchesCuts = true;
          while (performance.now() < end) await new Promise(requestAnimationFrame);
          off();
          return { cut, landed };
        },
        [NAME, had[0], BACK_MS, CUT_MS]
      );
      await page.waitForFunction(() => window.watchesCuts);
      open();
      const { cut, landed } = await watch;
      await page.evaluate(() => (window.watchesCuts = false));
      await comeToRest(page);
      const now = await held();
      ends.push(`${numberOf(had[0])}-${numberOf(had.at(-1))} to ${numberOf(id)}, ${frames} frames: sees ${await firstSeen(page)}, holds ${numberOf(now[0])}-${numberOf(now.at(-1))}${cut ? `, cut ${cut.map(numberOf).join(' ')}` : ''}, ${Date.now() - start} ms`);
      expect(landed, `the older page did not arrive in ${BACK_MS / 1000} s: ${ends.join('; ')}`);
      expect(!cut, ends.join('; '));
      net.gate = null;
    }
    return ends.join('; ');
  },
  'a wheel away over new lines after a jump is not pulled back': async ({ page }) => {
    const start = await loadMany(page);
    const pulls = [];
    for (const [i, wait] of [0, 100, 250, 400, 600].entries()) {
      await page.locator('#chat-lines').hover();
      await tell(page, [{ jump: lineOf(start + 120 + i * 15).id, frames: 1 }]);
      await page.waitForTimeout(wait);
      const watch = watchPull(page, 2000);
      for (let turn = 0; turn < 4; turn++) {
        await page.mouse.wheel(0, -900);
        await page.waitForTimeout(40);
      }
      const pull = await watch;
      if (pull > WHEEL_PULL_LINES) pulls.push(`${pull} lines, ${wait} ms in`);
      await tell(page, [{ resume: true, frames: 60 }]);
    }
    expect(pulls.length === 0, `pulled back ${pulls.join('; ')}`);
  },
  'an older page that lands after a jump does not pull a hand back': async ({ page, net }) => {
    let open;
    net.gate = new Promise((done) => (open = done));
    const asked = net.older.length;
    expect(await wheelUntil(page, () => net.older.length > asked), 'no older page was asked for');
    const had = (await look(page)).height;
    await tell(page, [{ jump: lineOf(790).id, frames: 8 }]);
    const watch = watchPull(page, PAGE_MS + LAND_MS);
    watch.catch(() => {});
    for (let left = 900; left > 0; left -= 120) {
      await page.mouse.wheel(0, -Math.min(left, 120));
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(50);
    const took = await olderLands(page, had, open);
    await page.evaluate((ms) => (window.watchUntil = performance.now() + ms), AFTER_PAGE_MS);
    const pull = await watch;
    expect(pull <= PULL_LINES, `pulled back ${pull} lines`);
    expect(await wheelUntil(page, atLine(page, 590)), `stopped at line ${await firstSeen(page)}`);
    return `the page landed after ${took} ms`;
  }
};

const DRAG = {
  'a finger already moving when a jump starts keeps the chat': async ({ context, page }) => {
    const box = await page.locator('#chat-lines').boundingBox();
    const x = box.x + box.width / 2;
    let y = box.y + 10;
    const cdp = await context.newCDPSession(page);
    const touch = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const drag = async (by, turns) => {
      for (let turn = 0; turn < turns; turn++) {
        y += by;
        await touch('touchMove');
      }
    };
    await touch('touchStart');
    await drag(5, 8);
    const shown = page.waitForFunction((id) => document.querySelector(`#chat-lines [data-id="${id}"]`), lineOf(200).id, { polling: 'raf' });
    await tell(page, [{ jump: lineOf(200).id }]);
    await shown;
    const watch = watchPull(page, 2500, true);
    for (let turn = 0; turn < 8; turn++) await drag((box.y + box.height - 10 - y) / (8 - turn), 1);
    const pull = await watch;
    await touch('touchEnd');
    expect(pull <= PULL_LINES, `pulled back ${pull} lines`);
  },
  'a finger that pulls back as the chat glides to its newest line stops it there': async ({ context, page }) => {
    const rests = [];
    for (const [turn, left] of [2700, 2700, 1500].entries()) {
      const { lifted, now } = await meetsGlide(() => fingerInGlide(context, page, left, 220, turn), ({ lifted }) => lifted.gap > GLIDES_PX);
      expect(now.paused && now.bar && now.gap >= lifted.gap - 1, `a pull ${left}px before the end: ${lifted.gap}px from the end at the lift, then ${JSON.stringify(now)}`);
      rests.push(now.gap);
    }
    return `${rests.join(', ')}px from the end`;
  },
  'a tap or a swipe down as the chat glides to its newest line lets it arrive': async ({ context, page }) => {
    for (const [turn, by] of [0, 6, -200].entries()) {
      const { now } = await meetsGlide(() => fingerInGlide(context, page, 2700, by, turn));
      expect(now.gap <= 48 && !now.paused && !now.bar && now.count === 0, `a finger that moves ${by}px: ${JSON.stringify(now)}`);
    }
  },
  'a finger that taps or rests on the chat as it glides down does not keep it from the newest line': async ({ context, page }) => {
    let turn = 0;
    let next = 262;
    for (const [hold, count] of [[40, 0], [40, 3], [400, 3], [900, 0], [900, 3]]) {
      const { now } = await meetsGlide(() => {
        const lines = run(next, count);
        next += count;
        return fingerInGlide(context, page, 2700, 0, turn++, { hold, late: lines });
      });
      expect(now.gap <= 1 && !now.paused && !now.bar && now.count === 0, `a finger down for ${hold} ms, then ${count} new lines: ${JSON.stringify(now)}`);
    }
  },
  'a finger that rests on the chat as it glides down over new lines and then pulls back keeps it': async ({ context, page }) => {
    const rests = [];
    let next = 262;
    for (const [turn, rest] of [350, 350, 1300].entries()) {
      const { now } = await meetsGlide(() => {
        const lines = run(next, 3);
        next += 3;
        return fingerInGlide(context, page, 2700, 260, turn, { rest, early: lines });
      });
      expect(now.gap > 48 && now.paused, `a pull after ${rest} ms: ${JSON.stringify(now)}`);
      rests.push(now.gap);
    }
    return `${rests.join(', ')}px from the end`;
  },
  'a finger that pulls back once the glide has taken its line out of the list stops the chat there': async ({ context, page }) => {
    const rests = [];
    for (const turn of [0, 1, 2]) {
      const { pull, lifted, now } = await meetsGlide(() => fingerInGlide(context, page, Infinity, 260, turn, { leaves: true }), ({ pull }) => pull.gone && pull.gap > GLIDES_PX);
      expect(now.paused && now.bar && now.gap >= pull.gap - 1, `a pull ${Math.round(pull.gap)}px before the end: ${lifted.gap}px from the end at the lift, then ${JSON.stringify(now)}`);
      rests.push(now.gap);
    }
    return `${rests.join(', ')}px from the end`;
  }
};

async function meetsGlide(act, counts = () => true) {
  const missed = [];
  for (let turn = 0; turn < 5; turn++) {
    const done = await act();
    if (done.met > GLIDES_PX && counts(done)) return done;
    missed.push(`${Math.round(done.met)}px as the finger came and ${done.lifted.gap}px at the lift`);
  }
  throw new Error(`the glide was over before the finger could stop it, 5 times: ${missed.join(', ')}`);
}

async function fingerInGlide(context, page, left, by, turn, { rest = 0, leaves = false, hold = 90, early = [], late = [] } = {}) {
  await tell(page, [{ jump: lineOf(165 + turn).id }]);
  await page.waitForTimeout(1600);
  const box = await page.locator('#chat-lines').boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height * 0.4 };
  const cdp = await context.newCDPSession(page);
  const touch = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [at] });
  const far = await state(page, 261);
  expect(far.paused && far.bar && far.gap > 700, `not far up before the press: ${JSON.stringify(far)}`);
  page.saves(early);
  const came = await page.evaluate(
    async ([name, lines, left, ms]) => {
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
      const gap = () => list.scrollHeight - list.scrollTop - list.clientHeight;
      const until = performance.now() + ms;
      const comes = async (there) => {
        while (!there() && performance.now() < until) await new Promise(requestAnimationFrame);
      };
      window.metAt = 0;
      window.pull = { gap: 0, gone: false };
      const met = ({ target }) => {
        window.metAt = gap();
        window.touched = target;
        target.addEventListener('touchmove', () => (window.pull = { gap: gap(), gone: !target.isConnected }), { once: true, passive: true });
      };
      list.addEventListener('touchstart', met, { once: true, passive: true, capture: true });
      const from = list.scrollTop;
      document.querySelector('#chat-latest').click();
      await comes(() => list.scrollTop > from);
      for (const line of lines) room.onWire({ ...line, type: 'message' }, 'general');
      await comes(() => gap() <= left);
      return gap();
    },
    [NAME, early, left, COMES_MS]
  );
  expect(came <= left, `the chat did not glide: ${Math.round(came)}px from the end ${COMES_MS / 1000} s after the press`);
  await touch('touchStart');
  if (rest) await page.waitForTimeout(rest);
  if (leaves) await page.waitForFunction(() => !window.touched.isConnected, null, { polling: 'raf', timeout: COMES_MS }).catch(() => undefined);
  for (let step = 0; by && step < 10; step++) {
    at.y += by / 10;
    await touch('touchMove');
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(hold);
  await touch('touchEnd');
  const lifted = await state(page, 261);
  if (late.length) await tell(page, [{ lines: late }]);
  const { met, pull } = await page.evaluate(() => ({ met: window.metAt, pull: window.pull }));
  await page.waitForTimeout(2000);
  return { met, pull, lifted, now: await state(page, 261) };
}

const SLOW_DRAG = {
  'a finger dragged while a slow jump lands is not pulled to the end': async ({ context, page }) => {
    const box = await page.locator('#chat-lines').boundingBox();
    const x = box.x + box.width / 2;
    let y = box.y + 10;
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWED });
    const touch = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart');
    for (let turn = 0; turn < 8; turn++) {
      y += 5;
      await touch('touchMove');
    }
    await tell(page, [{ jump: lineOf(200).id }]);
    for (let turn = 0; turn < 12; turn++) {
      y += (box.y + box.height - 10 - y) / (12 - turn);
      await touch('touchMove');
      await page.waitForTimeout(90);
    }
    await page.waitForTimeout(1400);
    const { top, height, client } = await look(page);
    await touch('touchEnd');
    const left = Math.round(height - top - client);
    expect(left > 100, `it is ${left}px from the last line`);
    return `${left}px from the last line`;
  }
};

async function fingerAt(context, page, down) {
  const box = await page.locator('#chat-lines').boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + down };
  const cdp = await context.newCDPSession(page);
  const touch = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [at] });
  const drag = async (by) => {
    at.y += by;
    await touch('touchMove');
  };
  await touch('touchStart');
  await drag(15);
  return { cdp, drag, lift: () => touch('touchEnd') };
}

const HELD = {
  'a jump under a resting finger pauses the chat as lines come': async ({ context, page }) => {
    const finger = await fingerAt(context, page, 40);
    await tell(page, [{ jump: lineOf(235).id }, ...run(262, 25).map((line) => ({ lines: [line], frames: 2 })), { frames: 30 }]);
    waits(await state(page, 235), 25, 'under the finger');
    await finger.lift();
    await page.waitForTimeout(700);
    waits(await state(page, 235), 25, 'after the finger');
    await goesOn(page, 287);
  },
  'a second jump under a resting finger pauses the chat': async ({ context, page }) => {
    const finger = await fingerAt(context, page, 40);
    await tell(page, [{ jump: lineOf(215).id, frames: 4 }, { jump: lineOf(232).id, frames: 90 }]);
    await finger.lift();
    await page.waitForTimeout(700);
    waits(await state(page, 232), 0, 'after the finger');
    await tell(page, [{ lines: run(262, 2), frames: 20 }]);
    waits(await state(page, 232), 2, 'after two new lines');
    await goesOn(page, 264);
  },
  'a finger dragged past the end of a slow jump pauses the chat': async ({ context, page }) => {
    const finger = await fingerAt(context, page, 40);
    await finger.cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWED / 2 });
    let landed = false;
    const lines = tell(page, [{ jump: lineOf(213).id }, ...run(262, 80).map((line) => ({ lines: [line], frames: 1 }))]).then(() => (landed = true));
    for (let turn = 0; !landed; turn++) {
      await finger.drag(turn % 2 ? -8 : 8);
      await page.waitForTimeout(35);
    }
    await lines;
    await finger.lift();
    await page.waitForTimeout(900);
    waits(await state(page, 213), 80, 'after the finger');
  }
};

const SHORT_QUOTES = {
  'a jump in a channel too short to scroll keeps it going': async ({ page }) => {
    await tell(page, [{ lines: [quoting(5, 0)] }]);
    await page.waitForTimeout(300);
    await clickQuote(page, 5);
    follows(await state(page, 0), 'after the jump');
    await tell(page, [{ lines: run(6, 4) }]);
    await page.waitForTimeout(300);
    follows(await state(page, 0), 'new lines');
    await tell(page, [{ lines: run(10, 60) }]);
    await page.waitForTimeout(500);
    follows(await state(page, 0), 'once it scrolls');
    const { pauses } = await state(page, 0);
    expect(!pauses.includes(true), `it paused on the way: ${pauses}`);
  }
};

async function asOlderLands(page, net, act) {
  await page.evaluate(
    async ([name, act]) => {
      const room = (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name);
      const { store } = await import('/src/infra/store.ts');
      const had = store.get(room.linesAtom).length;
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      const off = store.sub(room.linesAtom, async () => {
        if (store.get(room.linesAtom).length <= had) return;
        off();
        const real = window.requestAnimationFrame;
        const held = [];
        window.requestAnimationFrame = (frame) => -held.push(frame);
        await wait(200);
        if (act === 'switch') document.querySelector(`a[href="/groups/${name}/small"]`).click();
        else for (const line of store.get(room.linesAtom).slice(-3)) room.onWire({ type: 'delete', id: line.id }, 'general');
        await wait(200);
        window.requestAnimationFrame = real;
        for (const frame of held) real(frame);
        await wait(500);
        window.landed = true;
      });
    },
    [NAME, act]
  );
  const landed = () => page.evaluate(() => window.landed ?? null);
  const asked = net.older.length;
  await wheelUntil(page, () => net.older.length > asked);
  for (let i = 0; i < 60 && (await landed()) === null; i++) await page.waitForTimeout(50);
  expect((await landed()) !== null, 'no older page landed');
  const broke = await page.evaluate(() => (document.querySelector('#chat-lines') ? null : document.body.innerText.slice(0, 120).replace(/\n+/g, ', ')));
  expect(broke === null, `the page is gone: ${broke}`);
}

const FROZEN = {
  'a switch to a shorter channel as an older page lands': async ({ page, net }) => {
    await asOlderLands(page, net, 'switch');
    const now = await look(page);
    expect(now.rows.map((row) => numberOf(row.id)).join() === '9000,9001,9002,9003,9004', `rows ${now.rows.map((row) => numberOf(row.id))}`);
    expect(now.seen.length === 5, `${now.seen.length} lines on screen`);
  },
  'lines deleted as an older page lands': async ({ page, net }) => {
    await asOlderLands(page, net, 'delete');
    await wheelUntil(page, atLine(page, 258), 600);
    const last = Math.max(...(await look(page)).rows.map((row) => numberOf(row.id)));
    expect(last === 258, `the last line is ${last}`);
  },
  'the oldest line deleted in the moment an older page lands': async ({ page, net }) => {
    await deleteOldestAsItLands(page);
    const moved = await readsOn(page, net, -300);
    expect(await wheelUntil(page, atLine(page, 0)), `stopped at line ${await firstSeen(page)} after ${net.older.length} older pages`);
    return `${moved}px`;
  }
};

const DRAWN = {
  'a wheel up as the chat is drawn is not pulled back': async ({ page }) => {
    const gaps = [];
    for (let i = 0; i < 3; i++) {
      await page.reload({ waitUntil: 'commit' });
      await page.waitForFunction(() => document.querySelector('#chat-lines [data-id]'), null, { polling: 'raf' });
      for (let turn = 0; turn < 3; turn++) await wheel(page, -150);
      await page.waitForTimeout(1500);
      const now = await state(page, 261);
      expect(now.paused && now.gap > 48, `it is ${now.gap.toFixed(1)}px from the end, paused ${now.paused}`);
      gaps.push(Math.round(now.gap));
      await tell(page, [{ resume: true }]);
      await page.waitForTimeout(1300);
      follows(await state(page, 261), 'back at the bottom');
    }
    return `${gaps.join(', ')} px from the end`;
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

const pageTop = (page) => page.evaluate(() => Math.round(window.scrollY));

const LATE = {
  'wheels up while an older page is late leave the page alone': async ({ page, net }) => {
    const from = await pageTop(page);
    expect(from > 100, `the page opened at ${from}px, so it has no way to slide`);
    let open;
    net.gate = new Promise((done) => (open = done));
    expect(await wheelUntil(page, async () => (await look(page)).top <= 0), 'the list never came to its top');
    for (let i = 0; i < 10; i++) {
      await wheel(page, -240);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(500);
    const to = await pageTop(page);
    open();
    expect(to === from, `the page slid from ${from} to ${to}px`);
    expect(await wheelUntil(page, atLine(page, 0)), `stopped at line ${await firstSeen(page)} after ${net.older.length} older pages`);
    expect((await pageTop(page)) === from, `the page slid from ${from} to ${await pageTop(page)}px on the way up`);
    return `at ${from}px`;
  },
  'fast wheels up from the newest line while an older page is late leave the page alone': async ({ page, net }) => {
    const from = await pageTop(page);
    expect(from > 100, `the page opened at ${from}px, so it has no way to slide`);
    let open;
    net.gate = new Promise((done) => (open = done));
    for (let i = 0; i < 30; i++) await wheel(page, -300);
    await page.waitForTimeout(700);
    const to = await pageTop(page);
    const { top } = await look(page);
    open();
    expect(top <= 0, `the list stopped ${Math.round(top)}px under its top`);
    expect(to === from, `the page slid from ${from} to ${to}px`);
    return `at ${from}px`;
  }
};

const LOW = {
  'a wheel at the end of the chat brings the writing box into a low window': async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(500);
    const box = () => page.evaluate(() => Math.round(document.querySelector('#chat [data-dock]').getBoundingClientRect().bottom - window.innerHeight));
    await page.evaluate(() => {
      const list = document.querySelector('#chat-lines');
      window.scrollTo({ top: window.scrollY + list.getBoundingClientRect().top - 120, behavior: 'instant' });
    });
    await page.waitForTimeout(500);
    const from = await box();
    expect(from > 0, `the writing box is on screen already, ${from}px`);
    await page.mouse.move(420, 260);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(50);
    }
    await page.waitForTimeout(500);
    const to = await box();
    expect(to <= 0, `the writing box is ${to}px below the screen edge`);
    return `${from}px below, then ${to}px`;
  }
};

const boxBelow = (page) => page.evaluate(() => Math.round(document.querySelector('#chat [data-dock]').getBoundingClientRect().bottom - window.innerHeight));

async function wheelsToBox(page) {
  const from = await boxBelow(page);
  expect(from > 0, `the writing box is on screen already, ${from}px`);
  const { x, width, y, height } = await page.locator('#chat-lines').boundingBox();
  const tall = page.viewportSize().height;
  await page.mouse.move(x + width / 2, (Math.max(0, y) + Math.min(tall, y + height)) / 2);
  for (let i = 0; i < 25; i++) {
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(25);
  }
  await page.waitForTimeout(500);
  const to = await boxBelow(page);
  expect(to <= 0, `the writing box is ${to}px below the screen edge, ${from}px before the wheel`);
  return `${from}px below, then ${to}px`;
}

const CROWD = Array.from({ length: 12 }, (_, i) => ({ name: `member${i}`, owner: i === 0, avatar: null, roles: [] }));

async function readsBackFromBox(page, net, [width, height], [dy, ms], { late = 60, pins = false } = {}) {
  net.delay = late;
  await page.route(new RegExp(`^https?://[^/]+/api/groups/${NAME}(\\?.*)?$`), (route) => route.fulfill({ json: { ...ROOM, members: CROWD.length, roster: CROWD } }));
  await page.setViewportSize({ width, height });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#chat-lines [data-id]', { timeout: 30000 });
  await page.waitForTimeout(1500);
  if (pins) {
    await page.locator('#group-pins-open').click();
    await page.locator('#group-pins').waitFor();
  }
  await wheelsToBox(page);
  await wheelUntil(page, () => page.evaluate(() => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1), 120, 40);
  await page.waitForTimeout(500);
  const box = await page.locator('#chat-lines').boundingBox();
  expect(box.y < -60, `the chat starts at ${Math.round(box.y)}px, so the page has no way to slide`);
  await page.mouse.move(box.x + box.width / 2, (Math.max(0, box.y) + Math.min(height, box.y + box.height)) / 2);
  await page.evaluate(() => {
    window.slid = [];
    let at = window.scrollY;
    const look = () => {
      if (Math.abs(window.scrollY - at) >= 1) window.slid.push(Math.round(window.scrollY - at));
      at = window.scrollY;
      requestAnimationFrame(look);
    };
    look();
  });
  const asked = net.older.length;
  for (let i = 0; i < 45; i++) {
    await page.mouse.wheel(0, -dy);
    await page.waitForTimeout(ms);
  }
  await page.waitForTimeout(700);
  const slid = await page.evaluate(() => window.slid);
  const { height: tall, top, client } = await look(page);
  expect(tall - top - client > 1500 && net.older.length > asked, `the chat went up only ${Math.round(tall - top - client)}px, ${net.older.length - asked} older pages`);
  expect(slid.length === 0, `at ${width}x${height}${pins ? ' with the pins open' : ''} the page slid by ${slid.join(', ')}px`);
}

const REACH = {
  'reading back from the writing box leaves a narrow page still': async ({ page, net }) => {
    await readsBackFromBox(page, net, [820, 800], [100, 120]);
    await readsBackFromBox(page, net, [820, 800], [100, 120], { pins: true });
    await readsBackFromBox(page, net, [1000, 850], [300, 16], { late: 200, pins: true });
    await readsBackFromBox(page, net, [800, 1000], [120, 60], { pins: true });
  },
  'a wheel over a chat at its newest line brings the writing box into a narrow window': async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 800 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#chat-lines [data-id]', { timeout: 30000 });
    await page.waitForTimeout(1500);
    return wheelsToBox(page);
  },
  'a wheel over a chat at its newest line brings the writing box back from the top of the page': async ({ page }) => {
    await page.setViewportSize({ width: 1300, height: 800 });
    await page.waitForTimeout(500);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(500);
    return wheelsToBox(page);
  },
  'a wheel down through a chat read back reaches the writing box': async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 800 });
    await page.waitForTimeout(500);
    await page.evaluate(() => window.scrollTo({ top: 200, behavior: 'instant' }));
    const from = await pageTop(page);
    for (let i = 0; i < 6; i++) {
      await wheel(page, -200);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(700);
    expect((await pageTop(page)) === from, `the page slid from ${from} to ${await pageTop(page)}px on the way up`);
    const { top, height, client } = await look(page);
    expect(height - top - client > 500, `the list went up only ${Math.round(height - top - client)}px`);
    return wheelsToBox(page);
  }
};

const readsLines = async (page) => {
  const { rows } = await look(page);
  const texts = await page.locator('#chat-lines [data-id]').allInnerTexts();
  expect(texts.length > 0 && texts.every((text, i) => text.includes(`${WORDS[numberOf(rows[i].id) % 8]} ${numberOf(rows[i].id)}`)), `the lines read ${texts.slice(-3).join(' | ')}`);
  return texts.length;
};

const accountFaults = (page, phrase) =>
  page.evaluate(
    async ([phrase, id]) => {
      const [{ sameBytes }, { del, get, put }, { derive, importEd25519, importX25519, webCryptoSupport }, { loadSelf, signerOf }, { cryptoKeySigner, ephemeral, sharedWith, verifySig }] = await Promise.all(
        ['codec', 'db', 'keys', 'keystore', 'primitives'].map((name) => import(`/src/infra/shield/${name}.ts`))
      );
      const { shieldSigner } = await import('/src/infra/atoms/shield-atoms.ts');
      const faults = [];
      const account = derive(phrase, id);
      const record = await loadSelf();
      if (!record) {
        await put('media', 'ordinary', await importX25519(new Uint8Array(32).fill(9)));
        if (await get('media', 'ordinary')) faults.push('its keys are not stored, those of others are');
        await del('media', 'ordinary');
      } else if (!record.x || !record.ed) {
        const { x25519, ed25519 } = await webCryptoSupport();
        if (x25519 && ed25519) faults.push('its keys are stored the basic way');
      }
      const keys = record?.x && record.ed ? record : { x: await importX25519(account.xsk), ed: await importEd25519(account.edSeed) };
      const signers = { 'the open page': shieldSigner(), 'the keys': cryptoKeySigner(keys), ...(record ? { 'the stored record': await signerOf(record) } : {}) };
      for (const [name, me] of Object.entries(signers)) {
        const message = crypto.getRandomValues(new Uint8Array(40));
        if (!verifySig(await me.sign(message), message, account.edpk)) faults.push(`${name}: the signature is wrong`);
        const other = ephemeral();
        if (!sameBytes(await me.dh(other.pk), sharedWith(other.sk, account.xpk))) faults.push(`${name}: the shared secret is wrong`);
      }
      for (const name of ['x', 'ed']) {
        if (keys[name].extractable) faults.push(`${name} is extractable`);
        for (const format of ['pkcs8', 'jwk']) {
          const answer = await crypto.subtle.exportKey(format, keys[name]).then(
            () => 'the key',
            (err) => err.name
          );
          if (answer !== 'InvalidAccessError') faults.push(`${name} asked for as ${format} gives ${answer}`);
        }
      }
      return { faults, from: record ? (record.x ? 'read back' : 'kept the basic way') : 'not read back, as any x25519 key here' };
    },
    [phrase, ANN]
  );

const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');
const edPublic = (seed) => Buffer.from(createPublicKey(createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: 'der', type: 'pkcs8' })).export({ format: 'jwk' }).x, 'base64url');

const newAccounts = () => {
  const secret = (zeros) => randomBytes(32).map((byte, at) => (zeros.includes(at) ? 0 : byte || 1));
  return [
    [[], 5],
    [[0], 20],
    [[0, 1], 5],
    [[31], 5],
    [[0, 31], 5]
  ].flatMap(([zeros, count]) =>
    Array.from({ length: count }, () => {
      const [xsk, edSeed, otherSeed] = [secret(zeros), secret(zeros), secret(zeros)];
      return { name: zeros.length ? `zero at ${zeros}` : 'no zero', bytes: [xsk, edSeed, edPublic(edSeed), edPublic(otherSeed)].map((part) => [...part]) };
    })
  );
};

const newKeyFaults = (page) =>
  page.evaluate(async (accounts) => {
    const [{ sameBytes }, { importEd25519, importX25519 }, { cryptoKeySigner, ephemeral, sharedWith, verifySig }] = await Promise.all(['codec', 'keys', 'primitives'].map((name) => import(`/src/infra/shield/${name}.ts`)));
    const faults = [];
    for (const { name, bytes } of accounts) {
      const [xsk, edSeed, edpk, otherEdpk] = bytes.map((part) => Uint8Array.from(part));
      try {
        const site = cryptoKeySigner({ x: await importX25519(xsk), ed: await importEd25519(edSeed) });
        const message = crypto.getRandomValues(new Uint8Array(40));
        const signature = await site.sign(message);
        if (!verifySig(signature, message, edpk)) faults.push(`${name}: the signature is wrong`);
        if (verifySig(signature, message, otherEdpk)) faults.push(`${name}: the signature fits another key`);
        if (verifySig(signature, message.with(0, message[0] ^ 1), edpk)) faults.push(`${name}: the signature fits another text`);
        const other = ephemeral();
        if (!sameBytes(await site.dh(other.pk), sharedWith(other.sk, ephemeral(xsk).pk))) faults.push(`${name}: another shared secret`);
      } catch (err) {
        faults.push(`${name}: ${err.name}`);
      }
    }
    return faults;
  }, newAccounts());

const ZERO = {
  'an account whose private keys begin with a zero opens its encrypted chat': async ({ page, phrase }) => {
    await unlocks(page, phrase);
    const read = await readsLines(page);
    const first = await accountFaults(page, phrase);
    expect(first.faults.length === 0, `the account: ${first.faults.join(', ')}`);
    const fresh = await newKeyFaults(page);
    expect(fresh.length === 0, `new accounts: ${fresh.join(', ')}`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#chat-lines [data-id]', { timeout: 30000 });
    await opened(page);
    await readsLines(page);
    const again = await accountFaults(page, phrase);
    expect(again.faults.length === 0, `the account after a reload: ${again.faults.join(', ')}`);
    return `${read} lines read, stored keys ${again.from}`;
  }
};

const UNSTORED = {
  'an encrypted chat opens for this visit in a browser that cannot store its keys': async ({ page, phrase }) => {
    await page.evaluate(() => {
      const real = IDBObjectStore.prototype.put;
      const holdsKey = (value) => value instanceof CryptoKey || (!!value && typeof value === 'object' && !ArrayBuffer.isView(value) && Object.values(value).some(holdsKey));
      window.refusals = 0;
      IDBObjectStore.prototype.put = function (value, ...rest) {
        if (!holdsKey(value)) return real.call(this, value, ...rest);
        window.refusals += 1;
        throw new DOMException('The object can not be cloned.', 'DataCloneError');
      };
    });
    await unlocks(page, phrase);
    const read = await readsLines(page);
    const { refusals, state } = await page.evaluate(async () => {
      const { store } = await import('/src/infra/store.ts');
      const { shieldStateAtom } = await import('/src/infra/atoms/shield-state.ts');
      const { loadShield } = await import('/src/infra/atoms/shield-atoms.ts');
      await loadShield();
      return { refusals: window.refusals, state: store.get(shieldStateAtom) };
    });
    expect(refusals > 0, 'the browser was never asked to store a key');
    expect(state === 'ready', `asked again, the keys are ${state}`);
    await opened(page);
    return `${read} lines read, ${refusals} keys refused`;
  }
};

const SEALED = {
  'encrypted lines with link previews that open after a jump do not move its line': async ({ page, phrase }) => {
    await comeToRest(page);
    const late = await staysLanded(page, 's80', () => unlocks(page, phrase));
    await page.evaluate(async (name) => (await import('/src/infra/atoms/chat-atoms.ts')).serverChat(name).resume(false), NAME);
    await page.waitForFunction(() => document.querySelector('#chat-lines [data-id="s260"]'));
    await opened(page);
    await comeToRest(page);
    const open = await staysLanded(page, 's80', () => opened(page));
    return `${late.toFixed(1)}px as the keys came, ${open.toFixed(1)}px as the lines opened`;
  },
  'encrypted lines with link previews that open above the line being read do not move it': async ({ page, phrase }) => {
    await wheelUntil(page, atLine(page, 150));
    await settled(page);
    await clearOfTheEdge(page);
    const { read, above, at } = await readLine(page);
    await page.exposeFunction('landsToo', () => unlocks(page, phrase));
    const { tops, heights } = await lands(page, read, [[{ type: 'none', id: above.findLast((id) => numberOf(id) % 3 === 0) }]]);
    expect(heights[1] - heights[0] > 50, `the line above went from ${heights.join(' to ')}px`);
    const most = mostMoved(tops, at);
    expect(most < 4, `the line being read moved ${most}px`);
    return `${most.toFixed(1)}px, the line above grew ${heights[1] - heights[0]}px`;
  },
  'an encrypted link preview hidden above the line being read does not move it': async ({ page, net, phrase }) => {
    await unlocks(page, phrase);
    await wheelUntil(page, atLine(page, 150));
    await comeToRest(page);
    expect(net.older.length > 0, 'no older page was asked for');
    await opened(page);
    const { rows } = await look(page);
    const at = rows.findIndex(({ top }) => top >= 0);
    const id = rows.slice(0, at).findLast((row) => numberOf(row.id) % 3 === 0).id;
    const from = await topOf(page, rows[at].id);
    const { tops, heights } = await lands(page, rows[at].id, [[{ type: 'group', group: NAME, what: 'sealed_embed', channel: 'general', id, hidden: true }]]);
    expect(heights[0] - heights[1] > 50, `the line above went from ${heights.join(' to ')}px`);
    const most = mostMoved(tops, from);
    expect(most < 4, `the line being read moved ${most}px`);
    return `${most.toFixed(1)}px, the line above lost ${heights[0] - heights[1]}px`;
  },
  'older encrypted lines that open above the line being read do not move it': async ({ page, net, phrase }) => {
    await unlocks(page, phrase);
    let open;
    let first;
    await page.exposeFunction('landsToo', async () => {
      open();
      await olderThan(page, first);
      await opened(page);
    });
    let most = 0;
    for (let turn = 0; turn < 3; turn++) {
      net.gate = new Promise((done) => (open = done));
      const asked = net.older.length;
      expect(await wheelUntil(page, () => net.older.length > asked), 'no older page was asked for');
      await comeToRest(page);
      first = (await heldBy(page)).first;
      const { read, at } = await readLine(page);
      const { tops } = await lands(page, read, [[{ type: 'none', id: read }]]);
      net.gate = null;
      const by = mostMoved(tops, at);
      most = Math.max(most, by);
    }
    expect(most < STILL_PX, `the line being read moved ${most}px`);
    return `${most.toFixed(1)}px`;
  }
};

const FAR = {
  'a jump over texts laid out only near the screen rests in the middle': async ({ page }) => {
    const ends = [];
    for (const n of [115, 121, 130]) {
      await tell(page, [{ jump: lineOf(n).id }]);
      await page.waitForTimeout(2500);
      const offs = await page.evaluate(async (id) => {
        const list = document.querySelector('#chat-lines [data-virtuoso-scroller]');
        const seen = [];
        for (let i = 0; i < 20; i++) {
          await new Promise(requestAnimationFrame);
          const row = list.querySelector(`[data-id="${id}"]`)?.getBoundingClientRect();
          const box = list.getBoundingClientRect();
          seen.push(row ? Math.round((row.top + row.bottom - box.top - box.bottom) / 2) : null);
        }
        return seen;
      }, lineOf(n).id);
      const rests = [...new Set(offs)];
      ends.push(rests.join(' and '));
      expect(rests.length === 1 && rests[0] !== null && Math.abs(rests[0]) <= 60, `line ${n} is at ${rests.join(' and ')} px from the middle`);
    }
    return `${ends.join(', ')} px from the middle`;
  }
};

async function landsOnUneven({ page, net }, last, cuts) {
  let land;
  await page.exposeFunction('landsToo', () => land());
  let most = 0;
  for (const top of [200, 450, 700]) {
    const { open, first } = await waitsForOlder(page, net, top);
    await wheel(page, last);
    await comeToRest(page, 100);
    const { read, above } = await lineInView(page);
    const cut = cuts && above.findLast((id) => numberOf(id) % 2 === 0);
    if (cut) {
      page.loses([cut]);
      await tell(page, [{ gone: cut }]);
      await page.waitForTimeout(250);
    }
    let next;
    land = () => {
      net.gate = new Promise((done) => (next = done));
      open();
      return olderThan(page, first);
    };
    const { tops } = await lands(page, read, [[{ type: 'none' }]], 30, 60);
    next();
    net.gate = null;
    const { rows, first: now } = { ...(await look(page)), ...(await heldBy(page)) };
    expect(numberOf(now) < numberOf(first), 'the older page did not arrive');
    expect(!rows.some(({ id }) => id === cut), 'the deleted line is still there');
    most = Math.max(most, mostMoved(tops, tops[0]));
  }
  expect(most < LATE_STILL_PX, `the line being read moved ${most}px`);
  return `${most.toFixed(1)}px`;
}

const UNEVEN = {
  'an older page of uneven lines that lands right after a line above was deleted does not move the line being read': (all) => landsOnUneven(all, -40, true),
  'an older page of uneven lines that lands right after a scroll down does not move the line being read': (all) => landsOnUneven(all, 40, false)
};

const AS_DRAWN = {
  'link previews that open just as the chat draws lines above a jump leave its line where it was seen': async ({ page }) => {
    const ids = Array.from({ length: 7 }, (_, i) => lineOf(229 - i).id);
    for (let i = 0; i < 5; i++) {
      const most = await staysLanded(page, lineOf(230).id, null, { ids, blinks: lineOf(231).id, long: BLINKS_MS, after: 1, wait: 0, drawn: true, most: STANDS_PX });
      if (await page.evaluate(() => window.cameAsDrawn)) return `${most.toFixed(1)}px`;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#chat-lines [data-id]', { timeout: 30000 });
      await page.waitForTimeout(1500);
    }
    throw new Error('the chat drew no lines above the jump, 5 times');
  }
};

const { PART } = process.env;
const [part, parts] = (PART || '1/1').split('/').map(Number);
if (!Number.isInteger(part) || !(part >= 1 && part <= parts)) throw new Error(`no part "${PART}", the first of three is 1/3`);

(async () => {
  const runs = [];
  for (const [cases, count, hasty, texts] of [
    [CASES, 262],
    [LONG, 812],
    [DRAWN, 262],
    [AS_DRAWN, 262],
    [SHORT, 5],
    [QUOTES, 262],
    [BACK, 262],
    [LOADED, 812],
    [UNDRAWN, 812],
    [HASTY, 812, true],
    [AWAY, 812],
    [DRAG, 262],
    [SLOW_DRAG, 312],
    [HELD, 262],
    [FROZEN, 262],
    [SHORT_QUOTES, 5],
    [LATE, 262],
    [LOW, 262],
    [REACH, 262],
    [FAR, 160, false, (n) => n % 3 === 0 && LONG_WORD],
    [UNEVEN, 421, false, (n) => n % 4 === 1 && `${TALL.repeat(n % 3 ? 1 : 3)}${n}`],
    [SEALED, 260],
    [ZERO, 20],
    [UNSTORED, 20]
  ])
    for (const [name, run] of Object.entries(cases))
      for (const [view, mobile] of [
        ['blocks', false],
        ['bubbles', true],
        ['log', false],
        ['blocks', true],
        ...(cases === SLOW_DRAG || cases === HELD ? [['log', true]] : [])
      ]) {
        const title = `${view} ${mobile ? 'phone' : 'desktop'}: ${name}`;
        if ((process.env.WEBKIT && mobile) || ([DRAG, SLOW_DRAG, HELD].includes(cases) && !mobile) || ([LATE, LOW, REACH].includes(cases) && mobile) || (cases === AS_DRAWN && (mobile || view !== 'blocks')) || (process.env.ONLY && !title.includes(process.env.ONLY))) continue;
        const go = () =>
          step(title, async () => {
            const opened = [SEALED, ZERO, UNSTORED].includes(cases) ? await openSealed(browser, view, mobile, count, cases === ZERO ? ZERO_KEYS : undefined) : await open(browser, view, mobile, count, hasty, texts);
            try {
              return await run(opened);
            } finally {
              await opened.context.close();
            }
          });
        runs.push({ title, go });
      }
  const mine = runs.filter((_, at) => at % parts === part - 1);
  if (process.env.LIST) return mine.forEach(({ title }) => console.log(title));
  const { fullChromium, webkit } = require('./browser');
  const browser = await (process.env.WEBKIT ? webkit : fullChromium).launch();
  const next = async () => {
    for (let run = mine.shift(); run; run = mine.shift()) await run.go();
  };
  await Promise.all(Array.from({ length: Number(process.env.LANES || 4) }, next));
  await browser.close();
  const passed = results.filter(Boolean).length;
  console.log(`${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
