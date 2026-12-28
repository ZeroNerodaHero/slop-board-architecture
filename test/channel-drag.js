const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = 1765000000000;
const NEAR = 2;
const TEXTS = ['general', 'news', 'garden', 'recipes', 'books', 'music', 'films', 'travel', 'photos', 'games', 'bikes', 'trains', 'maps', 'tea', 'coffee', 'birds', 'stars', 'paper-boats', 'puzzles', 'help'];
const VOICES = ['lounge', 'studio', 'porch'];
const PERMS = { appearance: true, roles: true, channels: true, kick: false, ban: false };
const LISTS = { text: '#manage-channels', voice: '#manage-voice-channels' };
const DESK = { wide: true, hand: 'mouse' };
const NARROW = { wide: false, hand: 'mouse' };
const FINGER = { wide: false, hand: 'finger' };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (good, what) => {
  if (!good) throw new Error(what);
};
const same = (now, want, what) => expect(JSON.stringify(now) === JSON.stringify(want), `${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
const movedTo = (list, from, to) => {
  const next = list.filter((_, i) => i !== from);
  next.splice(to, 0, list[from]);
  return next;
};
const channelOf = (name, more) => ({ name, about: '', home: name === 'general', can_delete: name !== 'general', can_edit: true, cooldown: 0, uid: `uid-${name}`, ...more });
const roomOf = (texts) => ({
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'clb', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  owner: true, owner_role: 'owner', perms: PERMS, roles: [{ id: 'r1', name: 'gardeners', color: '#3fa36b', perms: PERMS, channels: ['garden'] }], favorite: false, tab_title: null, pins: {}, voice: {}, roster: [], roster_next: null, holders: {}, ban_count: 0, shield: null, join: null,
  channels: [...texts.map((name) => channelOf(name)), ...VOICES.map((name) => channelOf(name, { kind: 'voice' }))]
});

function answer(path, club) {
  if (path === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (path.includes('/rt/ticket')) return { ticket: 'a'.repeat(32), ttl: 30 };
  if (path === '/api/groups/club') return club;
  if (path === '/api/groups/club/messages') return Object.fromEntries(club.channels.filter((one) => one.kind !== 'voice').map(({ name }) => [name, []]));
  if (['/api/groups', '/api/following', '/api/dms'].includes(path)) return [];
  if (path === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
  if (path === '/api/news') return { posts: [] };
  if (path === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (path === '/api/me/watches') return { watches: [], away: [] };
  if (path === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  return null;
}

function watchPage() {
  delete window.SharedWorker;
  delete window.RTCPeerConnection;
  const live = new Set();
  const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype;
  const named = (el) => (el === window || el === document || (el instanceof Element && el.matches('[id^=manage-], [data-reorder-item]')) ? el : null);
  const keyOf = (type, fn, options) => [type, fn, typeof options === 'object' ? !!options?.capture : !!options];
  EventTarget.prototype.addEventListener = function (type, fn, options) {
    const el = named(this ?? window);
    if (el && fn && !(el === window && type === 'scroll') && /^(pointer|key|click|lost|scroll|visib)/.test(type)) {
      const one = { el, key: keyOf(type, fn, options) };
      live.add(one);
      const { signal } = typeof options === 'object' && options ? options : {};
      if (signal) add.call(signal, 'abort', () => live.delete(one));
    }
    return add.call(this ?? window, type, fn, options);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, options) {
    const el = named(this ?? window);
    const key = keyOf(type, fn, options);
    if (el) for (const one of live) if (one.el === el && one.key.every((part, i) => part === key[i])) live.delete(one);
    return remove.call(this ?? window, type, fn, options);
  };
  window.__frames = new Set();
  const { requestAnimationFrame: ask, cancelAnimationFrame: drop, ResizeObserver: Sized } = window;
  window.requestAnimationFrame = (fn) => {
    const id = ask.call(window, (at) => {
      window.__frames.delete(id);
      fn(at);
    });
    window.__frames.add(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    window.__frames.delete(id);
    drop.call(window, id);
  };
  window.__sized = 0;
  window.ResizeObserver = class extends Sized {
    observe(el, options) {
      if (!this.on && el.matches?.('[id^=manage-]')) window.__sized += this.on = 1;
      super.observe(el, options);
    }
    disconnect() {
      if (this.on) window.__sized -= 1;
      this.on = 0;
      super.disconnect();
    }
  };
  window.__listeners = () => [...live].map(({ el, key }) => `${el.id || el.nodeName || 'window'} ${key[0]}`).sort();
  const { setPointerCapture, hasPointerCapture, releasePointerCapture } = Element.prototype;
  Element.prototype.setPointerCapture = function (id) {
    return id >= 900 ? undefined : setPointerCapture.call(this, id);
  };
  Element.prototype.hasPointerCapture = function (id) {
    return id >= 900 ? false : hasPointerCapture.call(this, id);
  };
  Element.prototype.releasePointerCapture = function (id) {
    return id >= 900 ? undefined : releasePointerCapture.call(this, id);
  };
}

async function handOf(page, hand, engine) {
  if (hand === 'mouse') return { down: async (x, y) => (await page.mouse.move(x, y), await page.mouse.down()), move: (x, y) => page.mouse.move(x, y), up: () => page.mouse.up() };
  if (engine === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    let at;
    return {
      down: (x, y) => send('touchStart', [(at = { x, y, id: 1 })]),
      move: (x, y) => send('touchMove', [(at = { x, y, id: 1 })]),
      up: () => send('touchEnd', []),
      second: () => send('touchStart', [at, { x: 40, y: 300, id: 2 }]),
      cancel: () => send('touchCancel', [])
    };
  }
  const send = (type, x, y, id = 901) =>
    page.evaluate(
      ([type, x, y, id]) => {
        const at = document.elementFromPoint(x, y) ?? document.body;
        at.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 901, bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 }));
      },
      [type, x, y, id]
    );
  let at = [0, 0];
  return {
    down: (...to) => send('pointerdown', ...(at = to)),
    move: (...to) => send('pointermove', ...(at = to)),
    up: () => send('pointerup', ...at),
    second: () => send('pointerdown', 40, 300, 902),
    cancel: () => send('pointercancel', ...at)
  };
}

async function open(browser, engine, { wide, hand, texts = TEXTS.slice(0, 8), looks = {}, reduced = false, scale = 1, height = wide ? 800 : 844 }) {
  const context = await browser.newContext({
    viewport: { width: wide ? 1280 : 390, height },
    hasTouch: hand === 'finger',
    deviceScaleFactor: scale,
    serviceWorkers: 'block',
    reducedMotion: reduced ? 'reduce' : 'no-preference'
  });
  const net = { club: roomOf(texts), puts: [], sockets: [], fails: false, slow: 60 };
  await context.addInitScript(watchPage);
  await context.addInitScript((kept) => {
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, JSON.stringify(value));
  }, looks);
  await context.routeWebSocket(/.*/, (ws) => {
    net.sockets.push(ws);
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
  });
  await context.route((url) => url.host !== new URL(BASE).host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const say = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (request.method() === 'PUT' && path === '/api/groups/club/channels') {
      const { order } = request.postDataJSON();
      net.puts.push(order);
      await wait(net.slow);
      if (net.fails) return say({ error: 'the order was not saved' }, 500);
      net.club = { ...net.club, channels: order.map((name) => net.club.channels.find((one) => one.name === name)) };
      return say({ order });
    }
    const body = answer(path, net.club);
    return say(body, body ? 200 : 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/groups/club/general?manage`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#manage-tab-channels').click();
  await page.locator('#manage-channels li').first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForFunction(() => !document.getAnimations().some((one) => one.playState === 'running' && one.effect?.target?.closest?.('#group-manage')));
  await wait(200);
  const at = { page, context, net, hand: await handOf(page, hand, engine), engine };
  at.order = (kind = 'text') => page.evaluate((list) => [...document.querySelectorAll(`${list} > li`)].map((li) => li.dataset.channel), LISTS[kind]);
  at.seen = (kind = 'text') =>
    page.evaluate((list) => [...document.querySelectorAll(`${list} > li`)].map((li) => [li.dataset.channel, li.getBoundingClientRect().top]).sort((a, b) => a[1] - b[1]).map(([name]) => name), LISTS[kind]);
  at.box = (name) =>
    page.evaluate((name) => {
      const r = document.querySelector(`li[data-channel="${name}"]`).getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, middle: (r.top + r.bottom) / 2, height: r.height };
    }, name);
  at.grip = (name) =>
    page.evaluate((name) => {
      const r = document.querySelector(`#channel-drag-${name}`).getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, name);
  at.drawn = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))));
  at.pick = async (name) => {
    await page.evaluate((name) => document.querySelector(`#channel-drag-${name}`).scrollIntoView({ block: 'nearest' }), name);
    await at.drawn();
    const { x, y } = await at.grip(name);
    const lead = (await at.box(name)).middle - y;
    await at.hand.down(x, y);
    await at.drawn();
    return { x, y, lead };
  };
  at.near = async (name, y, what) => {
    const { middle } = await at.box(name);
    expect(Math.abs(middle - y) <= NEAR, `${what}: the middle of ${name} is ${Math.round((middle - y) * 10) / 10}px from the pointer`);
  };
  at.state = () =>
    page.evaluate(() => {
      const rows = [...document.querySelectorAll('#manage-channels > li, #manage-voice-channels > li')];
      return {
        listeners: window.__listeners(),
        sized: window.__sized,
        styles: rows.filter((li) => li.getAttribute('style')).map((li) => `${li.dataset.channel} ${li.getAttribute('style')}`),
        lists: [...document.querySelectorAll('#manage-channels, #manage-voice-channels')].filter((ul) => ul.getAttribute('style')).length,
        moving: rows.flatMap((li) => li.getAnimations()).length,
        frames: window.__frames.size,
        hints: rows.filter((li) => getComputedStyle(li).willChange !== 'auto').length
      };
    });
  at.settled = async () => {
    await page.waitForFunction(() => {
      const busy = [...document.querySelectorAll('[data-reorder-item]')].some((li) => li.style.transform || li.style.transition || li.getAnimations().length);
      window.__calm = busy ? 0 : (window.__calm ?? 0) + 1;
      return window.__calm > 6;
    });
    await page.evaluate(() => {
      window.__calm = 0;
    });
  };
  at.hear = async (change) => {
    net.sockets.at(-1).send(JSON.stringify({ type: 'group', group: 'club', ...change }));
    await wait(120);
  };
  return at;
}

const beyond = (list, other) => {
  const left = [...other];
  return list.filter((one) => {
    const i = left.indexOf(one);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
};
const sameListeners = (now, before, what) => same([beyond(now.listeners, before.listeners), beyond(before.listeners, now.listeners)], [[], []], `listeners too many and too few after ${what}`);

const rest = async (at, before, what) => {
  await at.settled();
  await at.page.waitForFunction(() => window.__frames.size === 0, null, { timeout: 3000 }).catch(() => undefined);
  const now = await at.state();
  same({ ...now, listeners: [] }, { listeners: [], sized: before.sized, styles: [], lists: 0, moving: 0, frames: 0, hints: 0 }, `${what} left something behind`);
  sameListeners(now, before, what);
};

async function travels(at, name, to, { kind = 'text', free = true, what = 'a drag' } = {}) {
  const was = await at.order(kind);
  const from = was.indexOf(name);
  const { x, y, lead } = await at.pick(name);
  const target = await at.box(was[to]);
  const own = await at.box(name);
  const end = to > from ? target.bottom - own.height / 2 - lead : target.top + own.height / 2 - lead;
  for (let i = 1; i <= 10; i += 1) {
    const now = y + ((end - y) * i) / 10;
    await at.hand.move(x, now);
    await at.drawn();
    if (free) await at.near(name, now + lead, `${what}, step ${i}`);
  }
  await wait(220);
  const want = movedTo(was, from, to);
  same(await at.seen(kind), want, `${what}: the places before the drop`);
  same(await at.order(kind), was, `${what}: the order kept in the page before the drop`);
  return { was, want };
}

const watchDrop = (page, name) =>
  page.evaluate((name) => {
    const list = document.querySelector(`li[data-channel="${name}"]`).parentElement;
    const seen = [];
    window.__drop = seen;
    const look = () => {
      seen.push(Object.fromEntries([...list.children].map((li) => [li.dataset.channel, Math.round(li.getBoundingClientRect().top * 10) / 10])));
      if (seen.length < 40) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, name);

async function quietDrop(at, name, what) {
  await at.page.waitForFunction(() => window.__drop.length >= 40);
  const seen = await at.page.evaluate(() => window.__drop);
  const end = seen.at(-1);
  const far = (frame) => Math.abs(frame[name] - end[name]);
  for (let i = 1; i < seen.length; i += 1) {
    expect(far(seen[i]) <= far(seen[i - 1]) + 1, `${what}: ${name} went away from its place at frame ${i}`);
    for (const other of Object.keys(end)) if (other !== name) expect(Math.abs(seen[i][other] - end[other]) <= 1, `${what}: ${other} jumped ${seen[i][other] - end[other]}px at frame ${i}`);
  }
}

const follows = (setup) => async (browser, engine) => {
  const at = await open(browser, engine, setup);
  const before = await at.state();
  for (const [name, to] of [['news', 5], ['music', 0], ['garden', 7]]) {
    const { want } = await travels(at, name, to, { what: `${name} to ${to}` });
    const sent = at.net.puts.length;
    await watchDrop(at.page, name);
    await at.hand.up();
    await quietDrop(at, name, `the drop of ${name}`);
    same(await at.order(), want, 'the order shown');
    same(await at.seen(), want, 'the order seen');
    same(at.net.puts.length, sent + 1, 'the saves');
    same(at.net.puts.at(-1), [...want, ...VOICES], 'the order saved');
  }
  const { want } = await travels(at, 'lounge', 2, { kind: 'voice', what: 'a voice channel' });
  await at.hand.up();
  await at.settled();
  same(await at.order('voice'), want, 'the voice order shown');
  same(at.net.puts.at(-1), [...(await at.order()), ...want], 'the voice order saved');
  await rest(at, before, 'four drags');
  await at.context.close();
};

const stays = (setup) => async (browser, engine) => {
  const at = await open(browser, engine, setup);
  const { x } = await at.pick('garden');
  const ends = await at.page.evaluate(() => {
    const r = document.querySelector('#manage-channels').getBoundingClientRect();
    return [r.top, r.bottom, r.left];
  });
  const left = await at.page.evaluate(() => document.querySelector('li[data-channel="garden"]').getBoundingClientRect().left);
  for (const [dx, y] of [[30, ends[0] - 60], [-5, ends[1] + 60]]) {
    await at.hand.move(x + dx, y);
    await at.drawn();
    const { top, bottom } = await at.box('garden');
    expect(top >= ends[0] - 0.6 && bottom <= ends[1] + 0.6, `the row left its list: ${top} to ${bottom}, the list is ${ends[0]} to ${ends[1]}`);
    same(await at.page.evaluate(() => document.querySelector('li[data-channel="garden"]').getBoundingClientRect().left), left, 'the row went sideways');
  }
  await at.hand.up();
  await at.settled();
  same((await at.order()).at(-1), 'garden', 'the last row');
  await at.context.close();
};

const scrolls = (setup) => async (browser, engine) => {
  const at = await open(browser, engine, { ...setup, texts: TEXTS, height: 620 });
  const before = await at.state();
  const pane = () => at.page.evaluate(() => {
    const el = document.querySelector('#manage-panel-channels');
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, scroll: el.scrollTop };
  });
  const { x, lead } = await at.pick('news');
  for (const way of ['down', 'up']) {
    const { top, bottom, scroll } = await pane();
    const y = way === 'down' ? bottom - 22 : top + 22;
    await at.hand.move(x, y);
    await at.drawn();
    const off = await at.page.evaluate(
      ([y, way]) =>
        new Promise((done) => {
          const row = document.querySelector('li[data-channel="news"]');
          const el = document.querySelector('#manage-panel-channels');
          let worst = 0;
          let last = el.scrollTop;
          let still = 0;
          let frames = 0;
          const look = () => {
            const r = row.getBoundingClientRect();
            const list = row.parentElement.getBoundingClientRect();
            const atEnd = way === 'down' ? r.bottom >= list.bottom - 1 : r.top <= list.top + 1;
            if (!atEnd) worst = Math.max(worst, Math.abs((r.top + r.bottom) / 2 - y));
            still = el.scrollTop === last ? still + 1 : 0;
            last = el.scrollTop;
            frames += 1;
            if (still > 20 || frames > 900) done({ worst, scroll: last, frames, shown: r.bottom <= innerHeight && r.top >= 0, atEnd });
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }),
      [y + lead, way]
    );
    expect(way === 'down' ? off.scroll > scroll + 40 : off.scroll < scroll - 40, `the pane did not scroll ${way}: ${scroll} to ${off.scroll}`);
    expect(off.worst <= NEAR, `the row was ${off.worst}px from the pointer while the pane scrolled ${way}`);
    expect(off.shown, `the row is out of sight after scrolling ${way}`);
    const middle = way === 'down' ? bottom - 90 : top + 170;
    await at.hand.move(x, middle);
    await at.drawn();
    await at.near('news', middle + lead, `after scrolling ${way}`);
    same(await at.page.evaluate(() => window.__frames.size), 0, 'frames asked for while nothing moves');
  }
  await at.hand.up();
  await at.settled();
  same(at.net.puts.at(-1), [...(await at.order()), ...VOICES], 'the order saved');
  await rest(at, before, 'a drag that scrolled');
  await at.context.close();
};

const heights = (setup) => async (browser, engine) => {
  const texts = ['general', 'news', 'garden', 'the-long-sunday-evening-walks', 'books', 'music'];
  const at = await open(browser, engine, { ...setup, texts });
  await at.page.locator('#channel-open-garden').click();
  await at.page.locator('#channel-form').waitFor();
  await at.drawn();
  const tall = [...new Set(await at.page.evaluate(() => [...document.querySelectorAll('#manage-channels > li')].map((li) => Math.round(li.getBoundingClientRect().height))))];
  expect(tall.length >= 2, `all rows are ${tall}px high`);
  const before = await at.state();
  for (const [name, to] of [['news', 3], ['garden', 0], ['garden', 5], ['books', 1]]) {
    const { want } = await travels(at, name, to, { what: `${name} to ${to} among uneven rows`, free: false });
    await watchDrop(at.page, name);
    await at.hand.up();
    await quietDrop(at, name, `the drop of ${name}`);
    same(await at.order(), want, 'the order shown');
    same(at.net.puts.at(-1), [...want, ...VOICES], 'the order saved');
  }
  await rest(at, before, 'drags among uneven rows');
  await at.context.close();
};

const HIDE = (page, hidden) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
const renamed = (net, from, to) => (net.club = { ...net.club, channels: net.club.channels.map((one) => (one.name === from ? { ...one, name: to } : one)) });
const STOPS = {
  escape: { run: (at) => at.page.keyboard.press('Escape'), hands: ['mouse', 'finger'] },
  'a cancelled pointer': { run: (at) => at.hand.cancel(), hands: ['finger'] },
  'a second finger': { run: (at) => at.hand.second(), hands: ['finger'] },
  'a lost pointer': { run: async (at) => (await at.page.evaluate(() => document.querySelector('#manage-channels').releasePointerCapture(1)), await at.page.mouse.move(700, 300)), hands: ['mouse'] },
  'a hidden page': { run: async (at) => (await HIDE(at.page, true), await HIDE(at.page, false)), hands: ['mouse', 'finger'] },
  'the held channel renamed': { run: (at) => (renamed(at.net, 'news', 'daily-news'), at.hear({ what: 'channel_renamed', channel: 'news', name: 'daily-news', uid: 'uid-news' })), hands: ['mouse', 'finger'], order: (was) => was.map((name) => (name === 'news' ? 'daily-news' : name)) },
  'the held channel deleted': { run: (at) => ((at.net.club = { ...at.net.club, channels: at.net.club.channels.filter((one) => one.name !== 'news') }), at.hear({ what: 'unchannel', channel: 'news' })), hands: ['mouse', 'finger'], order: (was) => was.filter((name) => name !== 'news') },
  'an order by somebody else': {
    run: (at) => {
      const order = ['books', ...at.net.club.channels.map((one) => one.name).filter((name) => name !== 'books')];
      at.net.club = { ...at.net.club, channels: order.map((name) => at.net.club.channels.find((one) => one.name === name)) };
      return at.hear({ what: 'channel_order', order });
    },
    hands: ['mouse', 'finger'],
    order: (was) => ['books', ...was.filter((name) => name !== 'books')]
  },
  'a turned window': { run: (at) => at.page.setViewportSize({ width: 360, height: 700 }), hands: ['mouse', 'finger'], narrow: true }
};

const cancels = (setup) => async (browser, engine) => {
  for (const [how, { run, hands, order = (was) => was, narrow }] of Object.entries(STOPS)) {
    if (!hands.includes(setup.hand) || (narrow && setup.wide)) continue;
    const at = await open(browser, engine, setup);
    const before = await at.state();
    const { was } = await travels(at, 'news', 5, { what: how });
    await run(at);
    await at.settled();
    expect(await at.page.locator('#group-manage[open]').count(), `${how} closed the settings`);
    same(await at.order(), order(was), `the order after ${how}`);
    same(await at.seen(), order(was), `the order seen after ${how}`);
    const words = await at.page.evaluate(() => document.querySelector('#manage-channels').parentElement.querySelector('[role=status]').textContent);
    expect(/^move cancelled/.test(words), `${how} is told as "${words}"`);
    if (!/pointer|finger/.test(how)) await at.hand.up();
    if (setup.hand === 'mouse') await at.page.mouse.up();
    await wait(100);
    same(at.net.puts, [], `saves after ${how}`);
    await rest(at, before, how);
    await at.context.close();
  }
};

const leaves = (setup) => async (browser, engine) => {
  for (const [how, press] of [
    ['another tab', '#manage-tab-roles'],
    ['closing the settings', '#group-manage-close']
  ]) {
    const at = await open(browser, engine, setup);
    await at.page.locator('#manage-tab-roles').click();
    await wait(300);
    const before = await at.state();
    await at.page.locator('#manage-tab-channels').click();
    await at.page.locator('#manage-channels li').first().waitFor();
    await wait(200);
    await travels(at, 'news', 5, { what: how });
    await at.page.evaluate((press) => document.querySelector(press).click(), press);
    await at.page.locator('#manage-channels').waitFor({ state: 'detached' });
    await wait(300);
    const now = await at.state();
    if (how === 'another tab') sameListeners(now, before, how);
    else same(now.listeners.filter((one) => /pointermove|lostpointer/.test(one)), before.listeners.filter((one) => /pointermove|lostpointer/.test(one)), `listeners after ${how}`);
    same([now.sized, now.frames], [0, 0], `size watchers and frames after ${how}`);
    await at.hand.up();
    await wait(150);
    same(at.net.puts, [], `saves after ${how}`);
    await at.context.close();
  }
};

const fails = (setup) => async (browser, engine) => {
  const at = await open(browser, engine, setup);
  const before = await at.state();
  Object.assign(at.net, { fails: true, slow: 500 });
  const { was, want } = await travels(at, 'news', 4);
  await at.hand.up();
  await at.settled();
  same(await at.order(), want, 'the order while it is saved');
  await at.page.waitForFunction(() => [...document.querySelectorAll('#manage-channels > li')].some((li) => li.getAnimations().some((one) => one.id === 'lift-slide')));
  await at.settled();
  same(await at.order(), was, 'the order after a failed save');
  same(await at.seen(), was, 'the order seen after a failed save');
  expect(/the order was not saved/.test(await at.page.locator('#group-manage-error').first().textContent()), 'the failed save is not told');
  if (!setup.wide) await at.page.keyboard.press('Escape');
  await wait(300);
  if (setup.wide) await rest(at, before, 'a failed save');
  await at.context.close();
};

const still = (setup) => async (browser, engine) => {
  const at = await open(browser, engine, { ...setup, reduced: true });
  const { x, y, lead } = await at.pick('news');
  const other = (await at.box('garden')).top;
  const step = (await at.box('garden')).top - (await at.box('news')).top;
  await at.hand.move(x, y + step);
  await at.drawn();
  await at.near('news', y + step + lead, 'with reduced motion');
  expect(Math.abs((await at.box('garden')).top - (other - step)) < 1, 'a row slides with reduced motion');
  same(await at.page.evaluate(() => [...document.querySelectorAll('#manage-channels > li')].flatMap((li) => li.getAnimations()).filter((one) => !/^border/.test(one.transitionProperty)).length), 0, 'moving rows with reduced motion');
  await at.hand.up();
  await at.drawn();
  same(await at.page.evaluate(() => [...document.querySelectorAll('#manage-channels > li')].flatMap((li) => li.getAnimations()).filter((one) => one.id === 'lift-slide').length), 0, 'moving rows after the drop with reduced motion');
  await at.context.close();
};

const asBefore = (setup) => async (browser, engine) => {
  const at = await open(browser, engine, setup);
  const { page } = at;
  const before = await at.state();
  const was = await at.order();
  const words = () => page.evaluate(() => document.querySelector('#manage-channels').parentElement.querySelector('[role=status]').textContent);
  await page.focus('#channel-drag-news');
  await page.keyboard.press('Space');
  same(await words(), 'picked up #news, position 2 of 8', 'picked up');
  await page.keyboard.press('ArrowDown');
  same(await words(), '#news, position 3 of 8', 'one down');
  same(await at.order(), movedTo(was, 1, 2), 'the order one down');
  same(await page.evaluate(() => [...document.querySelectorAll('#manage-channels > li')].filter((li) => li.style.transform || li.getAnimations().some((one) => one.id === 'lift-slide')).length), 0, 'rows moved aside by a key');
  await page.keyboard.press('Escape');
  same(await words(), 'move cancelled. #news, position 2 of 8', 'cancelled');
  same([await at.order(), at.net.puts], [was, []], 'the order after escape');
  same(await page.evaluate(() => document.activeElement.id), 'channel-drag-news', 'the focus');
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  same(await words(), 'dropped #news, position 4 of 8', 'dropped');
  same(await at.order(), movedTo(was, 1, 3), 'the order after the keys');
  await wait(150);
  same(at.net.puts, [[...movedTo(was, 1, 3), ...VOICES]], 'the order saved');
  await rest(at, before, 'the keys');
  const { x, y } = await at.grip('music');
  await at.hand.down(x, y);
  await at.hand.up();
  await at.settled();
  same([at.net.puts.length, await at.order()], [1, movedTo(was, 1, 3)], 'a press on the handle');
  const row = page.locator('#channel-open-music');
  await (setup.hand === 'finger' ? row.tap() : row.click());
  await page.locator('li[data-channel="music"][data-open] #channel-form').waitFor();
  await at.context.close();
};

const PLACES = { 'mouse at 1280': DESK, 'mouse at 390': NARROW, 'finger at 390': FINGER };
const KINDS = {
  'the row stays under the pointer and the order shown is saved': follows,
  'the row stays inside its list': stays,
  'the pane scrolls at its edges and the row stays under the pointer': scrolls,
  'rows of different heights change places': heights,
  'a drag that is stopped sends nothing and leaves nothing': cancels,
  'leaving in the middle of a drag leaves nothing': leaves,
  'a failed save slides back and is told': fails,
  'reduced motion follows and does not slide': still,
  'keys, their words and a press stay as they were': asBefore
};
const CASES = Object.entries(PLACES).flatMap(([place, setup]) => Object.entries(KINDS).map(([kind, make]) => [`${place}: ${kind}`, make(setup)]));

module.exports = { open, TEXTS };

if (require.main === module)
  (async () => {
    let failed = 0;
    for (const engine of ENGINES) {
      const browser = await playwright[engine].launch();
      const jobs = Array.from({ length: Number(process.env.TIMES || 1) }, () => CASES.filter(([name]) => ONLY.test(name))).flat();
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, run] = job;
            try {
              await run(browser, engine);
              console.log(`PASS  ${engine}  ${name}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${engine}  ${name}  ${e.message.split('\n')[0].slice(0, 400)}`);
            }
          }
        })
      );
      await browser.close();
    }
    console.log(failed ? `${failed} failed` : 'all passed');
    process.exit(failed ? 1 : 0);
  })();
