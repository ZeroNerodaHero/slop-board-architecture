const { join } = require('node:path');
const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const STAYS_MS = 3000;
const NEXT_TAP_MS = 550;
const YEARS_AGO = 1000000000;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};

const NONE = { appearance: false, roles: false, channels: false, kick: false, ban: false, emotes: false, filter: false };
const ALL = Object.fromEntries(Object.keys(NONE).map((key) => [key, true]));
const LONG = 'a_very_long_channel_name_of_32ab';
const WIDE = 'mmmmwwwwmmmmwwww';
const LONGEST = 'wm'.repeat(16);
const SMILE = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><circle cx="64" cy="64" r="60" fill="#f2cc60"/></svg>';
const GAINS_BAN = 'somebody gives the open role the ban power';
const HELPER = { ...NONE, channels: true, roles: true, emotes: true };

function site({ owner = false, full = false, locked = false, maker = false, emotes = 2, home = 'general', long = [], shut = [], longest = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const text = (name, uid, home = false) => ({ name, uid, home, can_delete: !home, can_edit: !home || !maker, about: '', cooldown: 0, hidden: false });
  const voice = (name, uid) => ({ ...text(name, uid), kind: 'voice', user_limit: 0 });
  const channels = [text(home, 'u1', true), text('music', 'u2'), text(LONG, 'u3'), text(WIDE, 'u4'), ...(full ? Array.from({ length: 17 }, (_, i) => text(`bed-${i}`, `b${i}`)) : []), ...Array.from({ length: full ? 4 : 1 }, (_, i) => voice(`talk-${i}`, `v${i}`))];
  const role = (id, name, color, perms, position) => ({ id, name, color, perms, channels: [], cooldown: 0, position });
  const changed = locked ? now : YEARS_AGO;
  const group = { name: 'garden', slug: 'garden', title: 'garden', tag: 100, badge: 'GR', color: '#3fb950', text_color: null, about: 'a place to talk', icon: null, banner: null, members: 2, mine: true, made_by: 'pal1', created_at: 1, score: 1, muted: [], public: true, renamed_at: changed, badge_changed_at: changed, channels };
  const member = (name, isOwner) => ({ name, owner: isOwner, avatar: null, joined: 1700000000000, roles: [], timeout: null });
  const room = { ...group, owner, owner_role: 'owner', perms: owner ? ALL : maker ? NONE : HELPER, roles: [role('r1', 'readers', '#f2cc60', NONE, 1), role('r2', 'keepers', '#58a6ff', { ...NONE, ban: true }, 2), ...long.map((name, i) => role(`r${i + 3}`, name, '#3fb950', NONE, i + 3)), ...shut.map((name, i) => role(`s${i}`, name, '#58a6ff', { ...NONE, ban: true }, i + 30))], favorite: false, tab_title: null, pins: {}, voice: {}, roster: [member('ann', owner), member('pal1', !owner)], roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
  const answers = {
    '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true },
    '/api/config/turnstile': { enabled: false, siteKey: null },
    '/api/groups': [group],
    '/api/groups/garden': room,
    '/api/groups/garden/messages': { [home]: [] },
    '/api/groups/garden/join-requests': [],
    '/api/groups/garden/emotes': { emotes: Array.from({ length: emotes }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, name: i || !longest ? `wave_${i}` : LONGEST, by: 'ann' })), max: 50, manage: true },
    '/api/notifications': { settings: {}, items: [] },
    '/api/following': [],
    '/api/dms': []
  };
  return { answers, sent: [], trouble: 'server trouble', status: 500, silent: null, broken: '', lost: null, held: null, drawn: longest };
}

async function open(browser, { touch = true, width = touch ? 390 : 1280, height = touch ? 844 : 800, text = 100, old = false, gives = 0, ...room }) {
  const at = site(room);
  const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((size) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.textSize', String(size));
  }, text);
  if (gives)
    await context.addInitScript((ms) => {
      const limit = AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout = (asked) => limit(asked === 20000 || asked === 10000 ? ms : asked);
    }, gives);
  if (old) await context.addInitScript({ path: join(__dirname, 'browser/old-safari.js') });
  const sockets = new Set();
  await context.routeWebSocket(/.*/, (socket) => {
    sockets.add(socket);
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics, refused: [], evicted: [] }));
    });
  });
  const { host } = new URL(BASE);
  await context.route((url) => url.host !== host && url.protocol !== 'blob:', (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const method = route.request().method();
    const { pathname } = new URL(route.request().url());
    if (method !== 'GET' && pathname !== '/api/errors') at.sent.push(`${method} ${pathname}`);
    if (method !== 'GET' && at.held) await at.held;
    if (at.silent?.(method, pathname)) return;
    if (method === 'GET' && at.broken === pathname && at.lost) return at.lost === 'cut' ? route.abort('connectionreset') : route.fulfill({ status: at.lost, body: '' });
    if (at.cut?.(method, pathname)) return route.abort();
    if (method === 'GET' && at.broken === pathname) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no list"}' });
    if (at.drawn && pathname.startsWith('/api/emotes/0')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SMILE });
    const [status, body] = method === 'GET' ? (pathname in at.answers ? [200, at.answers[pathname]] : [404, null]) : at.trouble ? [at.status, { error: at.trouble }] : [200, {}];
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/groups/garden?manage`);
  await page.locator('[id^=manage-tab-]').first().waitFor();
  const press = async (selector) => {
    if (touch) await wait(NEXT_TAP_MS);
    await (touch ? page.locator(selector).first().tap() : page.locator(selector).first().click());
    if (touch) await page.mouse.move(2, 2);
  };
  const pressOff = async (selector) => {
    const one = page.locator(selector).first();
    await one.scrollIntoViewIfNeeded();
    let box = await one.boundingBox();
    for (let still = 0; still < 3; ) {
      await wait(100);
      const next = await one.boundingBox();
      still = JSON.stringify(next) === JSON.stringify(box) ? still + 1 : 0;
      box = next;
    }
    const at = [box.x + box.width / 2, box.y + box.height / 2];
    await (touch ? page.touchscreen.tap(...at) : page.mouse.click(...at));
  };
  const words = () => page.evaluate(() => [...document.querySelectorAll('[role=tooltip]')].filter((one) => one.checkVisibility({ opacityProperty: true })).map((one) => one.innerText));
  const until = async (read, want, what, ms = 3000) => {
    const end = Date.now() + ms;
    let now = await read();
    while (JSON.stringify(now) !== JSON.stringify(want) && Date.now() < end) {
      await wait(50);
      now = await read();
    }
    same(now, want, what);
  };
  const places = () =>
    page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('#group-manage, #group-manage *')]
        .filter((one) => !one.closest('[role=tooltip]') && !one.closest('[id$=-why]') && !one.matches(':has(> [id$=-why])'))
        .map((one) => {
          const { x, y, width: w, height: h } = one.getBoundingClientRect();
          const scrolls = /auto|scroll/.test(getComputedStyle(one).overflowY);
          return `${one.id || one.tagName} ${[x, y, w, h, scrolls ? one.scrollHeight : 0, one.scrollTop].map((n) => Math.round(n * 100) / 100).join(' ')}`;
        })
        .join('\n')
    );
  const whole = (selector) =>
    page.locator(selector).evaluate((one) => {
      const { left, right, top, bottom } = one.getBoundingClientRect();
      const sheet = document.getElementById('group-manage').getBoundingClientRect();
      return one.scrollWidth <= one.clientWidth && one.scrollHeight <= one.clientHeight + 3 && left >= sheet.left && right <= sheet.right && top >= sheet.top && bottom <= sheet.bottom;
    });
  const hears = (news) => {
    for (const socket of sockets) socket.send(JSON.stringify({ type: 'group', group: 'garden', ...news }));
  };
  const changesRole = (now) => {
    const role = Object.assign(at.answers['/api/groups/garden'].roles[0], now);
    const { id, name, color, perms, cooldown } = role;
    hears({ what: 'role', role: { id, name, color, perms, cooldown }, channels_changed: false });
  };
  const gains = (ban = true) => changesRole({ perms: { ...at.answers['/api/groups/garden'].roles[0].perms, ban } });
  const tabsTo = async (id) => {
    const now = () => page.evaluate(() => document.activeElement?.id);
    for (let i = 0; i < 40 && (await now()) !== id; i += 1) await page.keyboard.press(browser.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab');
    same(await now(), id, 'where tab came to');
  };
  const gainsBan = async () => {
    gains();
    await page.locator('#role-perm-ban[aria-pressed=true]').waitFor();
  };
  const go = async (steps) => {
    for (const step of steps) await (step === GAINS_BAN ? gainsBan() : press(step));
  };
  return { at, context, page, touch, press, pressOff, words, until, places, whole, go, gains, changesRole, hears, tabsTo };
}

const STRONGER = ['#manage-tab-roles', '#role-row-r1', GAINS_BAN];
const CHANNEL = (name) => ['#manage-tab-channels', `#channel-open-${name}`];
const OFF = {
  'everyone in the home channel': [{}, CHANNEL('general'), '#channel-seers-everyone', "general stays everyone's"],
  'everyone in a home channel with a long name': [{ home: 'the_first_channel_of_32_letters_' }, CHANNEL('the_first_channel_of_32_letters_'), '#channel-seers-everyone', "the_first_channel_of_32_letters_ stays everyone's"],
  'a role in the home channel': [{}, CHANNEL('general'), '#channel-role-r1', "general stays everyone's"],
  'a role with a power you do not hold': [{}, CHANNEL('music'), '#channel-role-r2', "it carries a power you don't hold"],
  'a power you do not hold': [{}, ['#manage-tab-roles', '#role-row-r1'], '#role-perm-ban', 'ban: not yours to give'],
  'a power of the owner': [{ owner: true }, ['#manage-tab-roles', '#role-row-owner'], '#owner-role-perm-ban', 'owner has every power'],
  'the lock of the owner': [{ owner: true }, ['#manage-tab-roles', '#role-row-owner'], '#role-head [role=img]', 'owner has every power'],
  'a role you cannot open': [{}, ['#manage-tab-roles'], '#role-row-r2', "it carries a power you don't hold"],
  'delete of an open role that got a power you do not hold': [{}, STRONGER, '#role-delete', "it carries a power you don't hold"],
  'a text channel too many': [{ owner: true, full: true }, ['#manage-tab-channels'], '#manage-channel-add', '20 text channels max. delete one first.'],
  'a voice channel too many': [{ owner: true, full: true }, ['#manage-tab-channels'], '#manage-voice-add', '4 voice channels max. delete one first.'],
  'a name changed just now': [{ owner: true, locked: true }, ['#manage-tab-about'], '#group-name-wait', /^group name locked for \d+ days?$/],
  'a badge changed just now': [{ owner: true, locked: true }, ['#manage-tab-about'], '#group-badge-wait', /^badge locked for \d+ days?$/]
};
const SAID = { 'the lock of the owner': 'label', 'a name changed just now': 'label', 'a badge changed just now': 'label', 'a power of the owner': 'power' };
const CASES = [];
const add = (name, size, run) => CASES.push([name, size, run]);

const alike = (now, reason) => now.length === 1 && (reason instanceof RegExp ? reason.test(now[0]) : now[0] === reason);

for (const [name, [room, way, off, reason]] of Object.entries(OFF)) {
  const enter = async (it) => {
    await it.go(way);
    await it.page.locator(off).scrollIntoViewIfNeeded();
    await wait(400);
    same(await it.words(), [], 'the words before a press');
  };
  const shows = (it) => it.until(async () => alike(await it.words(), reason), true, 'the words after a tap');
  for (const [size, how] of [['a phone', {}], ['320 wide', { width: 320, height: 700 }], ['text 125', { text: 125 }], ['320 wide, text 125', { width: 320, height: 700, text: 125 }]])
    add(`${name}: ${size}, a tap says why`, { ...how, ...room }, async (it) => {
      await enter(it);
      const state = () => it.page.locator(off).evaluate((one) => [one.getAttribute('aria-pressed'), one.getAttribute('aria-disabled')]);
      const [before, was] = [await it.places(), await state()];
      await it.pressOff(off);
      const tapped = Date.now();
      await shows(it);
      same(await it.whole('[role=tooltip]'), true, 'the words are whole and inside the settings');
      same((await it.places()) === before, true, 'everything stands where it stood');
      if (size === 'a phone') {
        await wait(STAYS_MS - 1000 - (Date.now() - tapped));
        same(alike(await it.words(), reason), true, 'the words stay');
        await it.until(it.words, [], 'the words go by themselves', 3000);
        same((await it.places()) === before, true, 'everything stands where it stood at the end');
      }
      same([await state(), it.at.sent], [was, []], 'the button and what was sent');
    });
  add(`${name}: a computer, no label at rest nor after a click, the tooltip under the mouse`, { touch: false, ...room }, async (it) => {
    await enter(it);
    const box = await it.page.locator(off).boundingBox();
    await it.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    if (name !== 'a power of the owner') await shows(it);
    else await it.until(async () => (await it.words())[0]?.startsWith('ban: '), true, 'the tooltip');
    await it.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await it.page.mouse.move(5, 5);
    await it.until(it.words, [], 'the words when the mouse is gone');
    same(it.at.sent, [], 'what was sent');
  });
  add(`${name}: a screen reader hears why`, { touch: false, ...room }, async (it) => {
    await enter(it);
    const heard = await it.page.locator(off).evaluate((one) => [one.getAttribute('aria-label'), one.hasAttribute('aria-describedby') ? document.getElementById(one.getAttribute('aria-describedby')).textContent : one.getAttribute('aria-description')]);
    const [label, more] = heard.map((one) => one ?? '');
    const kind = SAID[name];
    if (kind === 'power') return same(heard, [null, 'ban and unban members'], 'what is heard');
    const said = kind === 'label' ? label : more;
    const want = reason instanceof RegExp ? reason : new RegExp(`${reason.replace('ban: ', '').replace(/[.]/g, '\\.')}$`);
    same(want.test(said), true, `heard ${JSON.stringify(heard)}`);
  });
}
for (const [size, how] of [['a phone', {}], ['a computer', { touch: false }]])
  add(`a role in the home channel: ${size} with an older Safari, the page stays and says why`, { ...how, old: true }, async (it) => {
    const errors = [];
    it.page.on('pageerror', (e) => errors.push(e.message));
    const [, way, off, reason] = OFF['a role in the home channel'];
    await it.go(way);
    if (it.touch) await it.pressOff(off);
    else await it.page.locator(off).hover();
    await it.until(() => it.page.locator('[role=tooltip]').allInnerTexts(), [reason], 'the words');
    const over = await it.page.evaluate(() => document.querySelector('[role=tooltip]').parentElement.closest('dialog')?.id ?? 'the page');
    same([await it.whole('[role=tooltip]'), over, await it.page.locator('#group-manage').count(), errors], [true, 'group-manage', 1, []], 'the words are whole, over what, the settings and the errors');
  });
add('a second tap starts the seconds again', {}, async (it) => {
  for (const step of CHANNEL('general')) await it.press(step);
  await it.pressOff('#channel-role-r1');
  await wait(STAYS_MS - 1000);
  await it.pressOff('#channel-role-r1');
  await wait(STAYS_MS - 1000);
  same(await it.words(), ["general stays everyone's"], 'the words after the first three seconds');
  await it.until(it.words, [], 'the words at the end');
});
add('a tap on another button that is off moves the label', {}, async (it) => {
  for (const step of ['#manage-tab-roles', '#role-row-r1']) await it.press(step);
  await it.pressOff('#role-perm-ban');
  await it.until(it.words, ['ban: not yours to give'], 'the first');
  await it.pressOff('#role-perm-kick');
  await it.until(it.words, ['kick: not yours to give'], 'the second alone');
});
add('a button that is on works at once while the label stands', {}, async (it) => {
  for (const step of CHANNEL('music')) await it.press(step);
  await it.pressOff('#channel-role-r2');
  await it.until(it.words, ["it carries a power you don't hold"], 'the words');
  await it.press('#channel-role-r1');
  await it.until(it.words, [], 'the words after another press');
  same(await it.page.locator('#channel-role-r1').getAttribute('aria-pressed'), 'true', 'the role that was pressed');
});
for (const [size, how] of [['a phone', {}], ['320 wide, text 125', { width: 320, height: 700, text: 125 }]])
  add(`the words of a wrong name give way to those of a tapped button and come back: ${size}`, how, async (it) => {
    for (const step of CHANNEL('music')) await it.press(step);
    await it.page.locator('#channel-name').fill('around');
    const label = () => it.page.locator('#channel-name-why').evaluate((one) => one.checkVisibility({ visibilityProperty: true }));
    await it.until(label, true, 'the words of the name');
    const before = await it.places();
    await it.pressOff('#channel-role-r2');
    await it.until(it.words, ["it carries a power you don't hold"], 'the words of the button');
    same([await label(), (await it.places()) === before], [false, true], 'the words of the name, and everything in its place');
    await it.until(it.words, [], 'the words go by themselves', 5000);
    same(await label(), true, 'the words of the name are back');
  });
for (const [what, channel, off, reason] of [
  ['a role that is off', 'music', '#channel-role-r2', "it carries a power you don't hold"],
  ['everyone of the home channel', 'general', '#channel-seers-everyone', "general stays everyone's"]
])
  add(`the words of a wrong name give way to the tooltip of ${what}: a narrow window with a mouse, and come back when it leaves`, { touch: false, width: 600 }, async (it) => {
    for (const step of CHANNEL(channel)) await it.press(step);
    await it.page.locator('#channel-name').fill('around');
    const label = () => it.page.locator('#channel-name-why').evaluate((one) => one.checkVisibility({ visibilityProperty: true }));
    await it.page.mouse.move(2, 2);
    await it.until(async () => [await label(), await it.words()], [true, []], 'the words of the name alone');
    const before = await it.places();
    await it.page.locator(off).hover();
    await it.until(it.words, [reason], 'the tooltip');
    same([await label(), (await it.places()) === before], [false, true], 'the words of the name while the tooltip stands, and everything in its place');
    await it.page.mouse.move(2, 2);
    await it.until(async () => [await it.words(), await label()], [[], true], 'the words of the name when the mouse has left');
    same((await it.places()) === before, true, 'everything stands where it stood');
  });
add('delete of an open role that got a power you do not hold: a computer, the keyboard gets the tooltip and enter sends nothing', { touch: false }, async (it) => {
  await it.go(STRONGER);
  await it.tabsTo('role-delete');
  await it.until(it.words, ["it carries a power you don't hold"], 'the tooltip');
  await it.page.keyboard.press('Enter');
  await wait(300);
  same([it.at.sent, await it.page.locator('#role-form').count()], [[], 1], 'what was sent, and the role stays open');
});
for (const [size, how] of [['a phone', {}], ['a computer', { touch: false }]])
  add(`delete of an open role goes on again when the role loses the power: ${size}, the next press asks and sends nothing`, how, async (it) => {
    await it.go(STRONGER);
    await it.pressOff('#role-delete');
    await it.until(it.words, ["it carries a power you don't hold"], 'the words');
    it.gains(false);
    await it.page.locator('#role-delete:not([aria-disabled])').waitFor();
    await it.press('#role-delete');
    await it.page.locator('#role-delete-confirm[open]').waitFor();
    await wait(300);
    same([await it.words(), it.at.sent], [[], []], 'the words and what was sent');
  });
const SHUT = "it carries a power you don't hold";
const LETTERS = 'mw'.repeat(16);
const inRow = async (it, id) => {
  await it.until(it.words, [SHUT], 'the words');
  const out = await it.page.evaluate((id) => {
    const box = (one) => one.getBoundingClientRect();
    const row = document.getElementById(id);
    const name = box(row.querySelector('.truncate'));
    const [at, own] = [box(document.querySelector('[role=tooltip]')), box(row.closest('li'))];
    const meets = (one) => Math.min(one.right, at.right) - Math.max(one.left, at.left) > 0.5 && Math.min(one.bottom, at.bottom) - Math.max(one.top, at.top) > 0.5;
    const wrong = [];
    if (at.top < own.top - 0.5 || at.bottom > own.bottom + 0.5) wrong.push(`${at.top} to ${at.bottom} leaves the row ${own.top} to ${own.bottom}`);
    if (at.left < own.left || at.right > own.right || at.left < 0 || at.right > innerWidth) wrong.push(`${at.left} to ${at.right} leaves the row or the window`);
    for (const other of document.querySelectorAll('#group-roles > li')) if (other !== row.closest('li') && meets(box(other))) wrong.push(`over ${other.dataset.role}`);
    if (own.right - name.right >= at.width + 16 && meets(name)) wrong.push('over the name with room beside it');
    return wrong;
  }, id);
  same(out, [], `the words of ${id} stand in its row`);
  same(await it.whole('[role=tooltip]'), true, 'the words are whole');
};
for (const width of [320, 390, 740])
  for (const text of [100, 125])
    add(`the reason of a role you cannot open stands in the tapped row: ${width} wide, text ${text}, a short name, then a long one, then a role that opens`, { width, height: 700, text, shut: [LETTERS] }, async (it) => {
      await it.go(['#manage-tab-roles']);
      await wait(400);
      const before = await it.places();
      for (const id of ['role-row-r2', 'role-row-s0', 'role-row-r2']) {
        await it.pressOff(`#${id}`);
        await inRow(it, id);
        same((await it.places()) === before, true, 'everything stands where it stood');
      }
      await it.press('#role-row-r1');
      await it.page.locator('#role-form').waitFor();
      same([await it.words(), it.at.sent], [[], []], 'the words and what was sent after a role that opens');
    });
const LIST = Array.from({ length: 16 }, (_, i) => `keepers ${i}`);
for (const [size, how] of [['a phone', { height: 500 }], ['320 wide, text 125', { width: 320, height: 500, text: 125 }]])
  add(`the reason of a role you cannot open in a long list: ${size}, the first, the last and one half under the head keep it in their row`, { ...how, shut: LIST }, async (it) => {
    await it.go(['#manage-tab-roles']);
    for (const id of ['role-row-r2', 'role-row-s15']) {
      await it.pressOff(`#${id}`);
      await inRow(it, id);
      await it.until(it.words, [], 'the words go', 5000);
      await it.page.mouse.move(2, 2);
    }
    const spot = await it.page.evaluate(() => {
      const row = document.getElementById('role-row-s4');
      const pane = row.closest('[role=tabpanel]');
      const { top, height } = row.getBoundingClientRect();
      pane.scrollTop += top + height / 2 - pane.getBoundingClientRect().top;
      const now = row.getBoundingClientRect();
      return { x: now.x + now.width / 2, y: now.bottom - 6, hidden: pane.getBoundingClientRect().top - now.top };
    });
    same(spot.hidden > 8, true, `px of the row under the head, ${spot.hidden}`);
    await wait(600);
    const before = await it.places();
    await it.page.touchscreen.tap(spot.x, spot.y);
    await inRow(it, 'role-row-s4');
    same((await it.places()) === before, true, 'nothing scrolls and nothing moves');
  });
add('the tooltip of a role you cannot open: a computer, it stands over the row as others do', { touch: false }, async (it) => {
  await it.go(['#manage-tab-roles']);
  await it.page.locator('#role-row-r2').hover({ position: { x: 200, y: 10 } });
  await it.until(it.words, [SHUT], 'the tooltip');
  const [gap, middle] = await it.page.evaluate(() => {
    const [at, row] = ['[role=tooltip]', '#role-row-r2'].map((one) => document.querySelector(one).getBoundingClientRect());
    return [Math.round(row.top - at.bottom), Math.abs(at.left + at.right - row.left - row.right) < 2];
  });
  same([gap, middle], [8, true], 'px over the row, and in its middle');
});
add('a role you cannot open: a computer, the keyboard reaches the row, gets the tooltip, and enter and space open nothing', { touch: false }, async (it) => {
  await it.go(['#manage-tab-roles']);
  await it.tabsTo('role-row-r2');
  await it.until(it.words, ["it carries a power you don't hold"], 'the tooltip');
  await it.page.keyboard.press('Enter');
  await it.page.keyboard.press('Space');
  await wait(300);
  same([it.at.sent, await it.page.locator('#role-form').count(), await it.page.evaluate(() => document.activeElement.id)], [[], 0, 'role-row-r2'], 'what was sent, open roles and the focus');
});
add('a role in the list gets a power you do not hold while the keyboard is on it: the focus stays and the row says why', { touch: false }, async (it) => {
  await it.go(['#manage-tab-roles']);
  await it.tabsTo('role-row-r1');
  await it.gains();
  await it.page.locator('#role-row-r1[aria-disabled=true]').waitFor();
  same(await it.page.evaluate(() => document.activeElement.id), 'role-row-r1', 'the focus');
  await it.until(it.words, ["it carries a power you don't hold"], 'the tooltip');
});
for (const [size, how] of [['a phone', {}], ['320 wide, text 125', { width: 320, height: 700, text: 125 }], ['a computer', { touch: false }]])
  add(`the question about a role whose name is 32 letters without a space: ${size}, it is whole and so are its buttons`, { ...how, long: ['mw'.repeat(16)] }, async (it) => {
    await it.go(['#manage-tab-roles', '#role-row-r3', '#role-delete']);
    await it.page.locator('#role-delete-confirm[open]').waitFor();
    await wait(400);
    const out = await it.page.evaluate(() => {
      const box = document.getElementById('role-delete-confirm').getBoundingClientRect();
      const range = document.createRange();
      const cut = ['title', 'message', 'no', 'yes'].filter((part) => {
        range.selectNodeContents(document.getElementById(`role-delete-confirm-${part}`));
        return [...range.getClientRects()].some(({ left, right, top, bottom }) => left < box.left || right > box.right || top < Math.max(0, box.top) || bottom > Math.min(innerHeight, box.bottom));
      });
      return [document.getElementById('role-delete-confirm-title').innerText, cut, document.documentElement.scrollWidth <= innerWidth];
    });
    same([out, it.at.sent], [[`delete role ${'mw'.repeat(16)}?`, [], true], []], 'the question, what is cut and what was sent');
  });
const PLACES = [320, 390].flatMap((width) => [100, 125].map((text) => [`${width} wide, text ${text}`, { width, height: width === 320 ? 700 : 844, text }]));
for (const [size, how] of [...PLACES, ['a computer', { touch: false }]]) {
  const enter = async (it) => {
    await it.go(['#manage-tab-roles', '#role-row-r1']);
    await it.page.locator('#role-delete').waitFor();
    await wait(NEXT_TAP_MS);
    return it.page.locator('#role-delete').boundingBox();
  };
  const kept = async (it) => {
    await wait(600);
    same([it.at.sent, await it.page.locator('#role-form').count()], [[], 1], 'what was sent, and the role stays open');
  };
  add(`a hurried press on delete of a role never says yes: ${size}, yes stands elsewhere`, how, async (it) => {
    const off = await enter(it);
    await it.press('#role-delete');
    await it.page.locator('#role-delete-confirm[open]').waitFor();
    await wait(400);
    const yes = await it.page.locator('#role-delete-confirm-yes').boundingBox();
    const apart = Math.max(yes.y - off.y - off.height, off.y - yes.y - yes.height, yes.x - off.x - off.width, off.x - yes.x - yes.width);
    same(apart > 0, true, `yes at ${JSON.stringify(yes)}, delete at ${JSON.stringify(off)}, apart`);
  });
  for (const gap of [150, 400])
    add(`a hurried press on delete of a role never says yes: ${size}, two presses in its place ${gap} ms apart`, how, async (it) => {
      const { x, y, width, height } = await enter(it);
      const spot = [x + width / 2, y + height / 2];
      const hit = () => (it.touch ? it.page.touchscreen.tap(...spot) : it.page.mouse.click(...spot));
      const began = Date.now();
      await hit();
      await wait(began + gap - Date.now());
      await hit();
      await kept(it);
    });
  add(`a hurried press on delete of a role never says yes: ${size}, enter held down on it`, how, async (it) => {
    await enter(it);
    await it.page.locator('#role-delete').focus();
    for (let i = 0; i < 15; i += 1) {
      await it.page.keyboard.down('Enter');
      await wait(40);
    }
    await it.page.keyboard.up('Enter');
    await kept(it);
  });
}
add('a role you may delete: a phone, no words at a tap, yes sends it once, and none while it is on its way', {}, async (it) => {
  for (const step of ['#manage-tab-roles', '#role-row-r1']) await it.press(step);
  const button = it.page.locator('#role-delete');
  const state = () => button.evaluate((one) => [one.disabled, one.getAttribute('aria-disabled'), one.getAttribute('aria-describedby')]);
  same([await state(), await it.page.locator('#role-delete-why').count()], [[false, null, null], 0], 'a button that is on');
  let answer;
  it.at.held = new Promise((done) => (answer = done));
  await it.press('#role-delete');
  await it.page.locator('#role-delete-confirm[open]').waitFor();
  same([await it.words(), it.at.sent], [[], []], 'the words and what was sent before the answer');
  await it.press('#role-delete-confirm-yes');
  await it.until(state, [true, null, null], 'the button while the delete is on its way');
  await it.pressOff('#role-delete');
  await wait(300);
  same([await it.words(), await it.page.locator('#role-delete-why').count()], [[], 0], 'no words while it is on its way');
  same(it.at.sent, ['DELETE /api/groups/garden/roles/r1'], 'what was sent');
  answer();
});
add('closing the settings takes the label away', {}, async (it) => {
  for (const step of CHANNEL('general')) await it.press(step);
  await it.pressOff('#channel-role-r1');
  await it.until(async () => (await it.words()).length, 1, 'the words');
  await it.page.keyboard.press('Escape');
  await it.page.locator('#group-manage-title').waitFor({ state: 'detached' });
  same(await it.words(), [], 'the words without the settings');
});

const drawn = (page, label) =>
  page.evaluate((id) => {
    const why = document.getElementById(id);
    const at = why.getBoundingClientRect();
    const meets = ({ left, right, top, bottom }) => Math.min(right, at.right) - Math.max(left, at.left) > 0.5 && Math.min(bottom, at.bottom) - Math.max(top, at.top) > 0.5;
    const seen = (one) => one.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const range = document.createRange();
    const rows = (node) => {
      range.selectNodeContents(node);
      return [...range.getClientRects()];
    };
    const over = [];
    const walk = document.createTreeWalker(document.getElementById('group-manage'), NodeFilter.SHOW_TEXT);
    for (let text = walk.nextNode(); text; text = walk.nextNode()) {
      const one = text.parentElement;
      if (!why.contains(one) && !one.closest('.sr-only') && text.data.trim() && seen(one) && rows(text).some(meets)) over.push(text.data.trim());
    }
    for (const one of document.querySelectorAll('#group-manage button, #group-manage svg, #group-manage img')) if (seen(one) && meets(one.getBoundingClientRect())) over.push(one.id || one.tagName);
    for (const field of document.querySelectorAll('#group-manage input')) {
      const box = field.getBoundingClientRect();
      const { borderRightWidth, paddingRight } = getComputedStyle(field);
      if (seen(field) && meets(box) && at.left < box.right - parseFloat(borderRightWidth) - parseFloat(paddingRight)) over.push('the letters of a field');
    }
    const style = getComputedStyle(why);
    const room = at.width - ['borderLeftWidth', 'borderRightWidth', 'paddingLeft', 'paddingRight'].reduce((sum, side) => sum + parseFloat(style[side]), 0);
    range.selectNodeContents(why);
    const letters = range.getBoundingClientRect().width;
    return { over, lines: rows(why).map((one) => one.top).sort((a, b) => a - b).filter((top, i, all) => !i || top - all[i - 1] > 4).length, cut: letters > room + 0.02 };
  }, label.slice(1));
const within = (page, label, home) =>
  page.evaluate(
    ([label, home]) => {
      const [at, box] = [label, home].map((one) => document.querySelector(one).getBoundingClientRect());
      return at.left >= box.left && at.right <= box.right && at.top >= box.top && at.bottom <= box.bottom;
    },
    [label, home]
  );
const TOUCHED = [['a phone', {}], ['320 wide', { width: 320, height: 700 }], ['text 125', { text: 125 }], ['320 wide, text 125', { width: 320, height: 700, text: 125 }], ['a touch tablet', { width: 1024, height: 768 }]];
const paneApart = (places) => {
  let tall = 0;
  const rest = places.replace(/^(manage-panel-\w+ (?:\S+ ){4})(\S+)/m, (_, box, height) => {
    tall = Number(height);
    return box;
  });
  return [rest, tall];
};
const stands = async (it, label, reason) => {
  const seen = () => it.page.locator(label).evaluateAll((all) => all.filter((one) => one.checkVisibility()).map((one) => one.innerText));
  await it.until(seen, [reason], 'the words, without a touch');
  same(await it.whole(label), true, 'the words are whole');
  same(await drawn(it.page, label), { over: [], lines: 1, cut: false }, 'the words lie over nothing, on one line');
  same(await it.page.locator(label).evaluate((one) => one.closest('[aria-hidden=true]') !== null), true, 'the label is not read a second time');
  const onTop = await it.page.locator(label).evaluate((one) => {
    one.style.pointerEvents = 'auto';
    const { left, right, top, bottom } = one.getBoundingClientRect();
    const all = [left + 12, (left + right) / 2, right - 12].flatMap((x) => [top + 4, bottom - 4].map((y) => one.contains(document.elementFromPoint(x, y))));
    one.style.pointerEvents = '';
    return all.every(Boolean);
  });
  same(onTop, true, 'nothing is drawn over the words');
  const [before, tall] = paneApart(await it.places());
  const style = await it.page.addStyleTag({ content: `:has(> ${label}) { display: none !important; }` });
  same(await seen(), [], 'the words are taken out');
  const [now, tallNow] = paneApart(await it.places());
  same(now === before, true, 'everything stands where it stands without the words');
  same(tall - tallNow, 0, 'how much longer the page is with the words');
  await style.evaluate((one) => one.remove());
};
const hidden = async (it, label) => same(await it.page.locator(label).evaluateAll((all) => all.filter((one) => one.checkVisibility()).length), 0, 'labels on a computer');
const NAMES = {
  nothing: ['', 'bad name: use letters, digits, _ and -', 'needs a name'],
  'a reserved word': ['around', 'reserved name: #around is a reserved word', 'reserved word'],
  'a wide name that is taken': [WIDE, `name taken: there is a #${WIDE} already`, 'name taken'],
  'a long name that is taken': [LONG, `name taken: there is a #${LONG} already`, 'name taken']
};
for (const [name, [typed, reason, short]] of Object.entries(NAMES)) {
  const enter = async (it) => {
    for (const step of CHANNEL('music')) await it.press(step);
    const width = () => it.page.locator('#channel-name').evaluate((one) => [one.getBoundingClientRect().x, one.getBoundingClientRect().width]);
    const rest = await width();
    await it.page.locator('#channel-name').fill(typed);
    same(await width(), rest, 'the field keeps its place and its width');
  };
  const label = '#channel-name-why';
  const field = '#channel-name';
  const heard = (it) => it.page.evaluate(() => document.getElementById(document.getElementById('channel-name').getAttribute('aria-describedby')).textContent);
  const told = async (it, maker) => {
    await stands(it, label, short);
    same(await within(it.page, label, maker ? field : '#channel-form'), true, `the words stay inside the ${maker ? 'field' : 'form'}`);
    same(await heard(it), reason, 'what a screen reader hears');
  };
  const goes = async (it) => {
    await it.page.locator(field).fill('music');
    await it.until(() => it.page.locator(label).count(), 0, 'the label of a good name');
    same(it.at.sent, [], 'what was sent');
  };
  const presses = async (it, maker) => {
    const spot = await it.page.locator(maker ? label : field).boundingBox();
    await it.page.locator(field).evaluate((one) => one.blur());
    await wait(NEXT_TAP_MS);
    await it.page.touchscreen.tap(spot.x + spot.width / 2, spot.y + spot.height / 2);
    await it.until(() => it.page.evaluate(() => document.activeElement.id), 'channel-name', 'a press on the field');
    if (maker) return;
    await it.press('#channel-role-r1');
    same(await it.page.locator('#channel-role-r1').getAttribute('aria-pressed'), 'true', 'a press on the button under the words');
    same(await it.page.locator(label).count(), 1, 'the words after the presses');
  };
  for (const [size, how] of TOUCHED)
    for (const maker of [false, true])
      add(`a channel called ${name}: ${size}, ${maker ? 'only their own channel' : 'the channels power'}, short words over nothing while the mark is there`, { ...how, maker }, async (it) => {
        await enter(it);
        await told(it, maker);
        await presses(it, maker);
        await goes(it);
        if (!maker) return same(await it.page.locator('#channel-seers-label').evaluate((one) => getComputedStyle(one).visibility), 'visible', 'the caption is back');
        await it.page.locator(field).fill(typed);
        await it.press('#channel-cancel');
        await it.page.locator('#channel-form').waitFor({ state: 'detached' });
      });
  const hovers = async (it) => {
    await it.page.locator(`${field} ~ span svg`).last().hover();
    await it.until(it.words, [reason], 'the tooltip');
    same(await heard(it), reason, 'what a screen reader hears');
  };
  add(`a channel called ${name}: a computer has the tooltip alone`, { touch: false }, async (it) => {
    await enter(it);
    await wait(200);
    await hidden(it, label);
    same(await it.words(), [], 'the words at rest');
    await hovers(it);
    await goes(it);
  });
  for (const maker of [false, true])
    add(`a channel called ${name}: a narrow window with a mouse, ${maker ? 'only their own channel' : 'the channels power'}, has both and they stand apart`, { touch: false, width: 600, maker }, async (it) => {
      await enter(it);
      await told(it, maker);
      await hovers(it);
      const apart = await it.page.evaluate(() => {
        const [a, b] = [document.getElementById('channel-name-why'), document.querySelector('[role=tooltip]')].map((one) => one.getBoundingClientRect());
        return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      });
      same(apart, true, 'the label and the tooltip stand apart');
      await goes(it);
    });
}
for (const [size, how] of [TOUCHED[0], TOUCHED[3]])
  for (const maker of [false, true])
    add(`a name that turns wrong moves nothing in the settings: ${size}, ${maker ? 'only their own channel' : 'the channels power'}`, { ...how, maker }, async (it) => {
      for (const step of CHANNEL('music')) await it.press(step);
      await it.page.locator('#channel-name').fill('danour');
      const rest = await it.page.evaluateHandle(() => {
        const at = (one) => [...Object.values(one.getBoundingClientRect().toJSON()), one.scrollTop, one.scrollHeight].map((n) => Math.round(n * 100) / 100).join(' ');
        const leaf = (one) => (one.childElementCount ? '' : one.textContent);
        const all = [...document.querySelectorAll('#group-manage, #group-manage *')].filter((one) => !one.closest('#channel-form > :first-child > *')).map((one) => [one, at(one), leaf(one)]);
        return { count: all.length, moved: () => all.filter(([one, was, text]) => !one.isConnected || (leaf(one) === text && at(one) !== was)).map(([one, was]) => `${one.id || one.tagName} ${was} now ${at(one)}`) };
      });
      same(await rest.evaluate((one) => one.count > 60), true, 'enough is compared');
      await it.page.locator('#channel-name').fill('around');
      await it.page.locator('#channel-name-why').waitFor();
      same(await rest.evaluate((one) => one.moved()), [], 'what moved');
    });
const FOUR = ['keepers of the old garden', 'readers of every long page', 'friends of the first hour', 'people who water the beds'];
add('a wrong name over four roles with long names: 320 wide, text 125, the words lie over none of them', { width: 320, height: 700, text: 125, long: FOUR }, async (it) => {
  for (const step of CHANNEL('music')) await it.press(step);
  await it.page.locator('#channel-name').fill('around');
  await stands(it, '#channel-name-why', 'reserved word');
  const rows = await it.page.locator('[id^=channel-role-r]:is(button)').evaluateAll((all) => new Set(all.map((one) => Math.round(one.getBoundingClientRect().top))).size);
  same(rows >= 4, true, `the roles wrap, rows ${rows}`);
});
const FAIL = ['#manage-tab-emotes', '[data-emote=wave_0]', '#emote-view-delete', '#emote-delete-confirm button:has-text("delete")'];
const LONG_WORDS = 'the server could not save this change right now, try it again in a few minutes';
const PLACED = { 'in the third column': 2, 'in the last column': 4, 'in the first column': 5, 'first in the last row': 45, 'in the last place of all': 49 };
const LOW = ['a low window', { height: 420 }];
const clearOfEmotes = (it) =>
  it.page.evaluate(() => {
    const why = document.getElementById('emote-add-why').getBoundingClientRect();
    return [...document.querySelectorAll('[data-emote-slot]:not([data-emote-slot=empty])')].every((one) => {
      const { left, right, top, bottom } = one.getBoundingClientRect();
      return right <= why.left || left >= why.right || bottom <= why.top || top >= why.bottom;
    });
  });
const PLUS = '#emote-add';
const pane = (it, run, by) => it.page.locator('#manage-panel-emotes').evaluate(run, by);
const top = (it) => pane(it, (one) => one.scrollTop);
const plusBelowEdge = (it) => pane(it, (one) => Math.round(document.getElementById('emote-add').getBoundingClientRect().top - one.getBoundingClientRect().bottom));
const showsPlusBy = (it, by) => pane(it, (one, px) => one.scrollBy(0, document.getElementById('emote-add').getBoundingClientRect().top - one.getBoundingClientRect().bottom + px), by);
const showsLine = (it) => it.page.locator('#emote-add-why').evaluate((one) => one.scrollIntoView({ block: 'nearest' }));
const gridStands = async (it) => {
  await it.press(FAIL[0]);
  await it.page.locator(PLUS).waitFor();
  const all = () => pane(it, (one) => `${one.scrollHeight} ${document.getElementById('emote-add').offsetTop}`);
  let before = '';
  for (let now = await all(); now !== before; now = await all()) {
    before = now;
    await wait(300);
  }
};
const answersLate = async (it, words, meanwhile = () => it.page.locator(PLUS).scrollIntoViewIfNeeded()) => {
  await gridStands(it);
  let answer;
  it.at.held = new Promise((done) => (answer = done));
  it.at.trouble = words;
  for (const step of FAIL.slice(1)) await it.press(step);
  await it.until(() => it.at.sent.filter((one) => one.startsWith('DELETE')).length, 1, 'the delete that was sent');
  await it.page.locator('#emote-delete-confirm, #emote-view').first().waitFor({ state: 'detached' });
  await meanwhile();
  answer();
};
const TABLET_LARGE = ['a touch tablet, text 125', { ...TOUCHED[4][1], text: 125 }];
for (const [where, emotes] of Object.entries(PLACED)) {
  for (const [size, how] of [...TOUCHED, ...(emotes >= 45 ? [TABLET_LARGE] : []), LOW])
    add(`an emote that failed, the plus ${where}: ${size}, the words stand while the mark is there`, { ...how, emotes }, async (it) => {
      await answersLate(it, 'server trouble');
      await it.page.locator('#emote-add').scrollIntoViewIfNeeded();
      await showsLine(it);
      await stands(it, '#emote-add-why', 'server trouble');
      same(await clearOfEmotes(it), true, 'the words lie over no emote and not over the plus');
      const [ink, plain] = await it.page.evaluate(() => ['emote-add-why', 'group-manage-title'].map((id) => getComputedStyle(document.getElementById(id)).color));
      same(ink, plain, 'the colour of the words');
      same(await it.page.locator('#emote-add').getAttribute('aria-label'), 'add emote: server trouble', 'what a screen reader hears');
    });
  add(`an emote that failed, the plus ${where}: a computer has the tooltip alone`, { touch: false, emotes }, async (it) => {
    await answersLate(it, 'server trouble');
    await it.page.locator('#emote-add[aria-label*="server trouble"]').waitFor();
    await hidden(it, '#emote-add-why');
    await it.page.locator('#emote-add').hover();
    await it.until(it.words, ['server trouble'], 'the tooltip');
  });
}
for (const [where, emotes] of [['in the first row', 2], ['in the last place of all', 49]])
  add(`an emote that failed, the plus ${where}: a narrow window with a mouse, the label gives way to the tooltip`, { touch: false, width: 600, emotes }, async (it) => {
    await answersLate(it, 'server trouble');
    await it.page.mouse.move(2, 2);
    await showsLine(it);
    await stands(it, '#emote-add-why', 'server trouble');
    const label = () => it.page.locator('#emote-add-why').evaluate((one) => one.checkVisibility({ visibilityProperty: true }));
    await it.page.locator('#emote-add').hover();
    await it.until(it.words, ['server trouble'], 'the tooltip');
    same(await label(), false, 'the label while the tooltip is open');
    await it.page.mouse.move(2, 2);
    await it.until(it.words, [], 'the tooltip after the mouse left');
    same(await label(), true, 'the label after the mouse left');
  });
add('an emote that failed: a phone, a change that works takes the words away', {}, async (it) => {
  for (const step of FAIL) await it.press(step);
  await stands(it, '#emote-add-why', 'server trouble');
  it.at.trouble = '';
  for (const step of FAIL.slice(1)) await it.press(step);
  await it.until(() => it.page.locator('#emote-add-why').count(), 0, 'the words after a change that worked');
  same(it.at.sent.filter((one) => one.startsWith('DELETE')).length, 2, 'deletes that were sent');
  same(await it.page.locator('#emote-add').getAttribute('aria-label'), 'add emote', 'what a screen reader hears');
});
const LOW_SMALL = ['a low window, 320 wide, text 125', { width: 320, height: 420, text: 125 }];
const SMALL = TOUCHED[3];
const LONGEST_NAME = `rename emote ${LONGEST}: no answer`;
const WRAPS_AT = [['in the last column', 4, TOUCHED.slice(0, 4)], ['in the first column', 5, TOUCHED.slice(0, 4)], ['in a middle row', 22, [SMALL, LOW_SMALL]], ['in the last place of all', 49, TOUCHED.slice(0, 4)]];
const wraps = async (it, reason) => {
  const label = it.page.locator('#emote-add-why');
  await label.scrollIntoViewIfNeeded();
  same(await label.innerText(), reason, 'the words');
  const { over, lines, cut } = await drawn(it.page, '#emote-add-why');
  same([cut, over, lines > 1, await it.whole('#emote-add-why'), await clearOfEmotes(it)], [false, [], true, true, true], 'the words are whole, on more lines, over nothing');
};
for (const [what, words] of [['a long sentence for an emote', LONG_WORDS], ['the longest name an emote can have', LONGEST_NAME]])
  for (const [where, emotes, sizes] of WRAPS_AT)
    for (const [size, how] of sizes)
      add(`${what}, the plus ${where}: ${size}, it is whole on more lines without a tap`, { ...how, emotes }, async (it) => {
        await it.press(FAIL[0]);
        await it.page.locator('#emote-add').waitFor();
        const slots = () => it.page.locator('[data-emote-slot]').evaluateAll((all) => all.map((one) => [one.offsetLeft, one.offsetTop, one.offsetWidth, one.offsetHeight].join(' ')).join(' | '));
        let before = '';
        for (let now = await slots(); now !== before; now = await slots()) {
          before = now;
          await wait(400);
        }
        it.at.trouble = words;
        for (const step of FAIL.slice(1)) await it.press(step);
        await it.page.locator('#emote-add-why').waitFor();
        await wraps(it, words);
        same(await slots(), before, 'every place of the grid stands where it stood');
      });
const LOW_ENDS = [['390 wide', { height: 420 }], ['390 wide, text 125', { height: 420, text: 125 }], ['320 wide', { width: 320, height: 420 }], LOW_SMALL, ['a computer', { touch: false }]];
const notices = (it) => it.page.evaluate(() => [...document.querySelectorAll('dialog[open]')].filter((one) => one.id !== 'group-manage').map((one) => [one.id, one.innerText.replace(/\s+/g, ' ').trim()]));
const plusLooks = (it) => it.page.locator(PLUS).evaluate((one) => [one.getAttribute('aria-label'), one.classList.contains('text-decrease'), document.getElementById('emote-add-why') === null]);
const renamesLate = async (it, meanwhile) => {
  await gridStands(it);
  let answer;
  it.at.held = new Promise((done) => (answer = done));
  for (const step of ['[data-emote-slot=emote]', '#emote-view-rename']) await it.press(step);
  await it.page.locator('#emote-rename-form input').fill('leaf');
  await it.page.keyboard.press('Enter');
  await it.press('#emote-view-close');
  await it.page.locator('#emote-view').waitFor({ state: 'detached' });
  same(it.at.sent.filter((one) => one.includes('/groups/garden/emotes/')).length, 1, 'the rename that was sent');
  await meanwhile();
  answer();
};
const tellsOnce = async (it, late, heading, reason) => {
  let before;
  await late(async () => {
    before = await top(it);
    same((await plusBelowEdge(it)) >= 0, true, 'the plus is out of view');
  });
  await it.until(() => notices(it), [['emote-error-dialog', `${heading} ${reason} ok`]], 'the notice', 6000);
  const heard = await it.page.locator('#emote-error-dialog').evaluate((one) => ['aria-labelledby', 'aria-describedby'].map((key) => document.getElementById(one.getAttribute(key))?.textContent));
  same(heard, [heading, reason], 'the heading and the reason, as they are heard');
  same(await it.page.locator('#emote-error').getAttribute('aria-live'), null, 'the notice alone is heard');
  same(await it.page.locator('#emote-error-dialog').evaluate((one) => [one, ...one.querySelectorAll('h2, p')].every((part) => part.scrollWidth <= part.clientWidth + 1)), true, 'no word is cut');
  same([await top(it), await it.page.locator('#emote-add-why').count()], [before, 0], 'the scroll place and the line behind the notice');
  await it.press('#emote-error-dialog button:has-text("ok")');
  await it.until(() => notices(it), [], 'the notice after ok');
  same(await top(it), before, 'the scroll place after ok');
  await it.page.locator(PLUS).scrollIntoViewIfNeeded();
  await wait(300);
  same([await plusLooks(it), await notices(it)], [['add emote', false, true], []], 'the plus after ok');
};
const KINDS = { 'no answer and it was not done': (method) => method !== 'GET', 'no answer and nobody can know': (method, path) => method !== 'GET' || path.endsWith('/emotes') };
for (const [kind, silent] of Object.entries(KINDS))
  for (const what of ['delete', 'rename'])
    add(`an emote that failed, the plus out of view: a ${what}, ${kind}, the notice names it over the reason alone`, { height: 420, emotes: 49, gives: 1500 }, (it) =>
      tellsOnce(
        it,
        (meanwhile) => {
          const late = async () => {
            await meanwhile();
            it.at.silent = silent;
          };
          return what === 'delete' ? answersLate(it, '', late) : renamesLate(it, late);
        },
        `${what} emote wave_0`,
        'no answer'
      )
    );
add('an emote that failed, the plus out of view: after ok a name that is taken is told in its own words', { height: 420, emotes: 49 }, async (it) => {
  await answersLate(it, 'try again later', async () => undefined);
  await it.until(async () => (await notices(it)).length, 1, 'the notice');
  await it.press('#emote-error-dialog button:has-text("ok")');
  await it.until(() => notices(it), [], 'the notice after ok');
  for (const step of ['[data-emote-slot=emote]', '#emote-view-rename']) await it.press(step);
  await it.page.locator('#emote-rename-form input').fill('wave_2');
  await it.page.keyboard.press('Enter');
  const told = async () => (await notices(it)).filter(([id]) => id === 'emote-error-dialog').map(([, words]) => words);
  await it.until(async () => (await told()).length, 1, 'the notice of the name');
  same((await told())[0].includes('taken'), true, `the words of the name: ${await told()}`);
});
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const EMOTE_LIST = '/api/groups/garden/emotes';
const holdsNext = (it) => {
  let answer;
  it.at.held = new Promise((done) => (answer = done));
  return answer;
};
const told = async (it) => (await notices(it)).filter(([id]) => id !== 'emote-view');
const okay = (it) => it.press('#emote-error-dialog button:has-text("ok")');
const readersLine = (it) => it.page.locator('#emote-error').evaluate((one) => [one.textContent, one.getAttribute('aria-live')]);
const listTold = async (it, when, reason = 'no list') => {
  await it.until(() => told(it), [['emote-error-dialog', `emotes ${reason} ok`]], `the notice of the list ${when}`, 6000);
  const heard = await it.page.locator('#emote-error-dialog').evaluate((one) => ['aria-labelledby', 'aria-describedby'].map((key) => document.getElementById(one.getAttribute(key))?.textContent));
  same(heard, ['emotes', reason], 'the heading and the reason, as they are heard');
  same(await it.page.locator('#emote-error-dialog').evaluate((one) => [one.querySelector('#emote-error-dialog-icon') === null, one.querySelectorAll('h2 svg').length]), [true, 1], 'no large sign and the small one beside the heading');
  same(await it.page.locator('#emote-error-dialog').evaluate((one) => one.contains(document.activeElement)), true, 'the notice has the focus');
  same(await readersLine(it), [reason, null], 'the line for readers is not heard beside it');
  await wait(NEXT_TAP_MS);
  await okay(it);
  await it.until(() => told(it), [], 'the notice of the list after ok');
  await wait(300);
  same([await told(it), (await readersLine(it))[0]], [[], ''], 'nothing is told again');
  if (await it.page.locator(PLUS).count()) same(await plusLooks(it), ['add emote', false, true], 'the plus after ok');
};
const renamesHeld = async (it) => {
  const stored = holdsNext(it);
  for (const step of ['[data-emote=wave_1]', '#emote-view-rename']) await it.press(step);
  await it.page.locator('#emote-rename-form input').fill('leaf');
  await it.page.keyboard.press('Enter');
  await it.until(() => it.at.sent.filter((one) => one.startsWith(`PATCH ${EMOTE_LIST}/`)).length, 1, 'the rename that was sent');
  await it.press('#emote-view-close');
  await it.page.locator('#emote-view').waitFor({ state: 'detached' });
  return stored;
};
const deletesHeld = async (it, emote = FAIL[1]) => {
  const refused = holdsNext(it);
  for (const step of [emote, ...FAIL.slice(2)]) await it.press(step);
  await it.until(() => it.at.sent.filter((one) => one.startsWith(`DELETE ${EMOTE_LIST}/`)).length, 1, 'the delete that was sent');
  return refused;
};
const DELETED = [['emote-error-dialog', 'delete emote wave_0 try again later ok']];
const OF_LIST = [['emote-error-dialog', 'emotes no list ok']];
const bothFail = async (it, order, stored, refused, change) => {
  const first = order === 'after' ? change : OF_LIST;
  const reads = async () => {
    it.at.trouble = '';
    it.at.broken = EMOTE_LIST;
    stored();
    await it.until(async () => (await readersLine(it))[0], 'no list', 'the list could not be read');
  };
  const refuses = async () => {
    it.at.trouble = 'try again later';
    refused();
    if (order === 'after') await it.until(() => told(it), first, 'the notice of the change');
    else await it.until(async () => (await readersLine(it))[0], 'delete emote wave_0: try again later', 'the change that failed');
  };
  for (const step of order === 'after' ? [refuses, reads] : [reads, refuses]) await step();
  await wait(200);
  same([await told(it), (await readersLine(it))[1]], [first, null], 'the notice when both have failed');
};
const secondTold = async (it, order, change) => {
  await okay(it);
  if (order === 'after') return listTold(it, 'after ok');
  await it.until(() => told(it), change, 'the notice of the change after ok');
  await wait(500);
  await okay(it);
  await it.until(() => told(it), [], 'the notice of the change after ok on it');
  await wait(300);
  same([await told(it), (await readersLine(it))[0]], [[], ''], 'nothing is told again');
};
for (const [size, how] of [LOW_ENDS[0], LOW_ENDS[4]])
  for (const order of ['after', 'before'])
    add(`an emote that failed, the plus out of view: ${size}, a list that cannot be read, asked ${order} it, ${order === 'after' ? 'is told after ok' : 'keeps its notice and the emote is told after ok'}`, { ...how, emotes: 49 }, async (it) => {
      it.at.drawn = true;
      await gridStands(it);
      const stored = await renamesHeld(it);
      await bothFail(it, order, stored, await deletesHeld(it), DELETED);
      await secondTold(it, order, DELETED);
    });
for (const order of ['after', 'before'])
  add(`a list of emotes that cannot be read in a full group: a phone, asked ${order} a delete that failed, ${order === 'after' ? 'is told after ok' : 'keeps its notice and the delete is told after ok'}`, { emotes: 50 }, async (it) => {
    it.at.drawn = true;
    await it.press(FAIL[0]);
    const stored = await renamesHeld(it);
    await bothFail(it, order, stored, await deletesHeld(it), DELETED);
    await secondTold(it, order, DELETED);
  });
for (const [size, how] of [['a phone', {}], ['a computer', { touch: false }]])
  add(`a list of emotes that cannot be read while an emote is open: ${size}, asked after a rename that failed, is told after ok`, { ...how, emotes: 2 }, async (it) => {
    it.at.drawn = true;
    await it.press(FAIL[0]);
    const stored = await renamesHeld(it);
    const refused = holdsNext(it);
    for (const step of ['[data-emote=wave_0]', '#emote-view-rename']) await it.press(step);
    await it.page.locator('#emote-rename-form input').fill('bud');
    await it.page.keyboard.press('Enter');
    await it.until(() => it.at.sent.filter((one) => one.startsWith(`PATCH ${EMOTE_LIST}/`)).length, 2, 'the renames that were sent');
    await bothFail(it, 'after', stored, refused, [['emote-error-dialog', 'rename emote wave_0 try again later ok']]);
    await okay(it);
    await listTold(it, 'after ok');
    same(await it.page.locator('#emote-view').count(), 1, 'the window of the emote is still open');
  });
const uploadsOne = async (it) => {
  await it.page.locator('#emote-file').setInputFiles({ name: 'bud.png', mimeType: 'image/png', buffer: PICTURE });
  await it.press('#crop-use:not([disabled])');
  await it.until(() => it.at.sent.filter((one) => one.startsWith(`POST ${EMOTE_LIST}`)).length, 1, 'the upload that was sent');
};
const STORED = {
  'a delete': async (it) => {
    for (const step of FAIL.slice(1)) await it.press(step);
  },
  'a rename': async (it) => (await renamesHeld(it))(),
  'an upload': uploadsOne
};
for (const [size, how] of [LOW_ENDS[0], LOW_ENDS[4]])
  for (const [what, stores] of Object.entries(STORED))
    add(`a list of emotes that cannot be read after ${what}, the plus out of view: ${size}, one notice says so and the page stands`, { ...how, emotes: 49 }, async (it) => {
      Object.assign(it.at, { drawn: true, trouble: '' });
      await gridStands(it);
      const before = await top(it);
      same((await plusBelowEdge(it)) >= 0, true, 'the plus is out of view');
      it.at.broken = EMOTE_LIST;
      await stores(it);
      await listTold(it, 'at once');
      same(await top(it), before, 'the scroll place after ok');
    });
for (const [size, how, end, lost] of [['390 wide', LOW_ENDS[0][1], 'a cut connection', 'cut'], ['390 wide', LOW_ENDS[0][1], 'a server that is away', 503], ['a computer', LOW_ENDS[4][1], 'a cut connection', 'cut']])
  add(`a list of emotes that cannot be read for ${end}, the plus out of view: ${size}, the notice is as short as for any other reason`, { ...how, emotes: 49 }, async (it) => {
    Object.assign(it.at, { drawn: true, trouble: '', lost });
    await gridStands(it);
    it.at.broken = EMOTE_LIST;
    await STORED['a delete'](it);
    await listTold(it, 'at once', 'could not reach the server');
  });
for (const [where, emotes, stores] of [['in a full group, after a delete', 50, STORED['a delete']], ['with its window open, after a rename', 2, (it) => renamesOpen(it)]])
  add(`a list of emotes that cannot be read ${where}: a phone, one notice says so`, { emotes }, async (it) => {
    Object.assign(it.at, { drawn: true, trouble: '' });
    await it.press(FAIL[0]);
    await it.page.locator('[data-emote=wave_0]').waitFor();
    it.at.broken = EMOTE_LIST;
    await stores(it);
    await listTold(it, 'at once');
  });
for (const [size, how] of [LOW_ENDS[0], LOW_ENDS[4]]) {
  const touch = how.touch !== false;
  const atPlus = async (it, when) => {
    same((await plusLooks(it)).slice(0, 2), ['add emote: no list', true], `the red plus ${when}`);
    if (touch) same(await it.page.locator('#emote-add-why').innerText(), 'no list', `the line at the plus ${when}`);
    same(await told(it), [], `the notices ${when}`);
  };
  add(`a list of emotes that cannot be read, the plus in view: ${size}, the plus says so and no notice comes`, { ...how, emotes: 49 }, async (it) => {
    it.at.drawn = true;
    await answersLate(it, '', async () => {
      await it.page.locator(PLUS).scrollIntoViewIfNeeded();
      it.at.broken = EMOTE_LIST;
    });
    await it.until(() => readersLine(it), ['no list', 'polite'], 'the line for readers');
    await atPlus(it, 'as the answer came');
  });
  add(`a list of emotes that cannot be read, the plus in view again before ok: ${size}, the plus says so and the line is live before its words`, { ...how, emotes: 49 }, async (it) => {
    it.at.drawn = true;
    await gridStands(it);
    const stored = await renamesHeld(it);
    await bothFail(it, 'after', stored, await deletesHeld(it), DELETED);
    await pane(it, () => document.getElementById('emote-add').scrollIntoView({ block: 'center' }));
    await it.page.evaluate(() => {
      const line = document.getElementById('emote-error');
      window.lineSaid = [];
      const note = () => window.lineSaid.push([line.getAttribute('aria-live'), line.textContent, performance.now()]);
      new MutationObserver(note).observe(line, { attributes: true, childList: true, characterData: true, subtree: true });
    });
    await okay(it);
    await it.until(() => readersLine(it), ['no list', 'polite'], 'the line for readers after ok');
    const said = await it.page.evaluate(() => window.lineSaid);
    same(said.map(([live, words]) => [live, words]), [['polite', ''], ['polite', 'no list']], 'the line is live first and gets its words then');
    same(said[1][2] - said[0][2] >= 50, true, 'time between the two');
    await atPlus(it, 'after ok');
  });
}
add('a list of emotes that cannot be read, the plus in view again: 390 wide, ok is pressed the moment it fails, the line is live before its words', { height: 420, emotes: 49 }, async (it) => {
  await gridStands(it);
  const stored = await renamesHeld(it);
  const refused = await deletesHeld(it);
  it.at.trouble = 'try again later';
  refused();
  await it.until(() => told(it), DELETED, 'the notice of the delete');
  await pane(it, () => document.getElementById('emote-add').scrollIntoView({ block: 'center' }));
  await it.page.evaluate(() => {
    const line = document.getElementById('emote-error');
    window.lineSaid = [];
    new MutationObserver(() => window.lineSaid.push([line.getAttribute('aria-live'), line.textContent])).observe(line, { attributes: true, childList: true, characterData: true, subtree: true });
    const reads = Response.prototype.text;
    Response.prototype.text = async function () {
      const words = await reads.call(this);
      if (this.status === 500 && words.includes('no list')) {
        window.pressedAt = 'not pressed';
        (async () => {
          for (let i = 0; i < 100; i++) await null;
          window.pressedAt = line.textContent;
          document.getElementById('emote-error-dialog-ok').click();
        })();
      }
      return words;
    };
  });
  Object.assign(it.at, { trouble: '', broken: EMOTE_LIST });
  stored();
  await it.until(() => readersLine(it), ['no list', 'polite'], 'the line for readers after ok');
  same(await it.page.evaluate(() => [window.pressedAt, window.lineSaid.filter(([live]) => live === 'polite')]), ['try again later', [['polite', ''], ['polite', 'no list']]], 'the page had not drawn the failure at the press, and the line is live first and gets its words then');
  same(await told(it), [], 'the notices');
});
add('a list of emotes that cannot be read after an upload, the plus out of view: 390 wide, asked while a delete that failed is told, is told after ok', { height: 420, emotes: 48 }, async (it) => {
  it.at.drawn = true;
  await gridStands(it);
  const stored = holdsNext(it);
  await uploadsOne(it);
  await it.page.locator('#crop').waitFor({ state: 'hidden' });
  await bothFail(it, 'after', stored, await deletesHeld(it), DELETED);
  await okay(it);
  await listTold(it, 'after ok');
});
add('a list of emotes that cannot be read as the tab opens: a phone, the notice keeps its words', {}, async (it) => {
  it.at.broken = EMOTE_LIST;
  await it.press(FAIL[0]);
  await it.until(() => told(it), [['emote-error-dialog', 'no list ok']], 'the notice');
});
for (const [size, how] of LOW_ENDS) {
  const touch = how.touch !== false;
  add(`an emote that failed, the plus out of view: ${size}, one notice says why and the page stands`, { ...how, emotes: 49 }, (it) => {
    it.at.status = 409;
    return tellsOnce(it, (meanwhile) => answersLate(it, 'try again later', meanwhile), 'delete emote wave_0', 'try again later');
  });
  add(`an emote with the longest name that is not renamed, the plus out of view: ${size}, one notice says why and the page stands`, { ...how, emotes: 49, longest: true }, (it) => {
    it.at.status = 409;
    it.at.trouble = 'name taken';
    return tellsOnce(it, (meanwhile) => renamesLate(it, meanwhile), `rename emote ${LONGEST}`, 'name taken');
  });
  for (const [what, moves] of [['in view by a little', (it) => showsPlusBy(it, 6)], ['scrolled into view before the answer', (it) => it.page.locator(PLUS).scrollIntoViewIfNeeded()]])
    add(`an emote that failed, the plus ${what}: ${size}, ${touch ? 'the line' : 'the red plus'} and no notice, also after it is scrolled away`, { ...how, emotes: 49 }, async (it) => {
      let before;
      await answersLate(it, LONGEST_NAME, async () => {
        await moves(it);
        same((await plusBelowEdge(it)) < 0, true, 'the plus is in view');
        before = await top(it);
      });
      await it.until(async () => (await plusLooks(it)).slice(0, 2), [`add emote: ${LONGEST_NAME}`, true], 'the red plus');
      const shown = () => it.page.locator('#emote-add-why').evaluateAll((all) => all.filter((one) => one.checkVisibility()).map((one) => one.innerText));
      const stays = async (when) => same([await shown(), await notices(it)], [touch ? [LONGEST_NAME] : [], []], `the line and the notices ${when}`);
      await stays('as the answer came');
      same(await top(it), before, 'the scroll place');
      await pane(it, (one) => one.scrollTo(0, 0));
      await wait(300);
      same((await plusBelowEdge(it)) >= 0, true, 'the plus is out of view later');
      await stays('after it was scrolled away');
    });
}
const NOTICE = '#emote-error-dialog';
const drawnNotice = (it, window = NOTICE) =>
  it.page.locator(window).evaluate((box) => {
    const part = (end) => document.getElementById(`${box.id}-${end}`);
    const edge = box.getBoundingClientRect();
    const inside = (one) => {
      const { left, right, top, bottom } = one.getBoundingClientRect();
      return left >= edge.left - 1 && right <= edge.right + 1 && top >= Math.max(edge.top, 0) - 1 && bottom <= Math.min(edge.bottom, innerHeight) + 1;
    };
    const [space, sign] = [part('icon'), part('icon')?.querySelector('svg')];
    const all = (...ends) => ends.map(part).filter(Boolean).every(inside);
    return {
      place: box.scrollTop,
      heading: all('title', 'close'),
      rest: all('message', 'ok', 'no', 'yes') && (!sign || inside(sign)),
      ok: all('ok', 'no', 'yes'),
      focus: document.activeElement === (part('ok') ?? part('no')),
      scrolls: box.scrollHeight - box.clientHeight > 1,
      sign: sign ? Math.round(sign.getBoundingClientRect().height * 10) / 10 : null,
      line: parseFloat(getComputedStyle(part('title')).lineHeight),
      space: space && parseFloat(getComputedStyle(space).paddingTop),
      written: [space?.parentElement, space, sign].some((one) => one?.hasAttribute('style'))
    };
  });
const stillNotice = async (it, window = NOTICE) => {
  await it.page.locator(`${window}[open]`).waitFor();
  let before = '';
  for (let now = JSON.stringify(await drawnNotice(it, window)); now !== before; now = JSON.stringify(await drawnNotice(it, window))) {
    before = now;
    await wait(150);
  }
  return JSON.parse(before);
};
const resized = (it, width, height) => it.page.setViewportSize({ width, height });
const failsAt = async (it, { width = 390, height }, words = 'try again later') => {
  it.at.drawn = true;
  await it.press(FAIL[0]);
  const refused = await deletesHeld(it, '[data-emote-slot=emote]');
  await it.page.locator('#emote-view').waitFor({ state: 'detached' });
  await resized(it, width, height);
  it.at.trouble = words;
  refused();
  return stillNotice(it);
};
const opensWhole = ({ place, heading, rest, focus, scrolls, sign, line, space }, touch = true) =>
  same([place, heading, rest, focus, scrolls, sign >= line - 0.1, !touch || space >= 8], [0, true, true, true, false, true, true], 'the window is at its top, its heading, cross, sign, reason and buttons are whole, ok or no has the focus, nothing is left to scroll, the sign is a line high or more, with its room');
const LOW_NOTICES = [['390x420, text 125', { height: 420, text: 125 }], ['320x420, text 125', { width: 320, height: 420, text: 125 }], ['667x375', { width: 667, height: 375 }], ['667x375, text 125', { width: 667, height: 375, text: 125 }], ['a computer, 1280x240', { touch: false, width: 1280, height: 240 }]];
for (const [size, { touch, text, ...low }] of LOW_NOTICES)
  add(`a notice in a low window: ${size}, it opens at its heading and all of it fits`, { touch, text, width: low.width, emotes: 50 }, async (it) => opensWhole(await failsAt(it, low), touch));
for (const [size, { touch, text, ...low }] of [LOW_NOTICES[1], LOW_NOTICES[4]])
  add(`a notice with the longest name in a low window: ${size}, it opens at its heading and ok is reached by a scroll`, { touch, text, width: low.width, emotes: 50, longest: true }, async (it) => {
    const { place, heading, focus, scrolls, sign, line } = await failsAt(it, low);
    same([place, heading, focus, scrolls, Math.abs(sign - line) < 0.2], [0, true, true, true, true], 'the notice is at its top, its heading and cross are whole, ok has the focus, there is more to scroll, the sign is one line high');
    await it.page.locator(NOTICE).evaluate((one) => one.scrollTo(0, one.scrollHeight));
    same((await stillNotice(it)).ok, true, 'ok after the scroll');
  });
for (const [size, { touch, text, ...low }, high] of [['390x420', { height: 420 }, 96], ['320x568', { width: 320, height: 568 }, 96], ['320x568, text 125', { width: 320, height: 568, text: 125 }, 120], ['844x390', { width: 844, height: 390 }, 44], ['a computer, 1280x256', { touch: false, width: 1280, height: 256 }, 44]])
  add(`a notice that fits its window: ${size}, its sign is as large as ever`, { touch, text, emotes: 50 }, async (it) => {
    const now = await failsAt(it, low);
    opensWhole(now, false);
    same([now.sign, now.written], [high, false], 'the height of the sign, and whether a size was written');
  });
add('a notice in a low window after ok on another: 390x420, text 125, it is measured for its own words', { text: 125, emotes: 50 }, async (it) => {
  it.at.drawn = true;
  await it.press(FAIL[0]);
  const renamed = await renamesHeld(it);
  const long = await failsAt(it, { height: 420 }, LONG_WORDS);
  opensWhole(long);
  it.at.trouble = 'try again later';
  renamed();
  await it.until(async () => (await readersLine(it))[0], 'try again later', 'the rename that failed');
  same([await told(it), await stillNotice(it)], [[['emote-error-dialog', `delete emote wave_0 ${LONG_WORDS} ok`]], long], 'the notice of the delete, its words and its sign, while the rename waits');
  await okay(it);
  await it.until(() => told(it), [['emote-error-dialog', 'rename emote wave_1 try again later ok']], 'the notice of the rename after ok');
  const short = await stillNotice(it);
  opensWhole(short);
  const written = () => it.page.locator(NOTICE).evaluate((box) => {
    const sign = document.querySelector(`#${box.id}-icon svg`);
    return [sign.parentElement.parentElement, sign.parentElement, sign].map((part) => part.getAttribute('style'));
  });
  const sizes = await written();
  same([long.sign < 120, short.sign, sizes[2]], [true, 120, null], 'the sign is smaller under long words, large under short ones, and no size is written on it');
  await wait(500);
  await okay(it);
  await it.until(() => told(it), [], 'the notices after the last ok');
  await refuses(it, await sendsRename(it, 'wave_1', 'moon'), 'try again later');
  same([await told(it), await stillNotice(it), await written()], [[['emote-error-dialog', 'rename emote wave_1 try again later ok']], short, sizes], 'the same notice opened alone, its sizes and what is written on its parts');
});
add('a notice on a phone that is turned: 390x844 and 844x390, its sign is as large as ever', { emotes: 50 }, async (it) => {
  const signs = [(await failsAt(it, { height: 844 })).sign];
  for (const [width, height] of [[844, 390], [390, 844]]) {
    await resized(it, width, height);
    await wait(100);
    const now = await stillNotice(it);
    opensWhole(now, false);
    signs.push(now.sign, now.written);
  }
  same(signs, [96, 44, false, 96, false], 'the height of the sign, and whether a size was written');
});
add('a notice on a phone that is turned: 375x667 and 667x375, text 125, its sign is smaller only while the window is low', { width: 375, text: 125, emotes: 50 }, async (it) => {
  const signs = [(await failsAt(it, { width: 375, height: 667 })).sign];
  for (const [width, height] of [[667, 375], [375, 667]]) {
    await resized(it, width, height);
    await wait(100);
    const now = await stillNotice(it);
    opensWhole(now);
    signs.push(now.sign < 120);
  }
  same(signs, [120, true, false], 'the sign is smaller');
});
add('a notice that is scrolled as its window changes: 320 wide, text 125, it stays where it is', { width: 320, text: 125, emotes: 50, longest: true }, async (it) => {
  await failsAt(it, { width: 320, height: 420 });
  await it.page.locator(NOTICE).evaluate((one) => one.scrollTo(0, 10));
  await resized(it, 320, 424);
  await wait(100);
  same((await stillNotice(it)).place, 10, 'the scroll place');
});
const keyboardUp = async (it, tall) => {
  await it.page.evaluate((px) => {
    Object.defineProperty(visualViewport, 'height', { get: () => innerHeight - px, configurable: true });
    visualViewport.dispatchEvent(new Event('resize'));
  }, tall);
  await it.page.waitForFunction((px) => document.documentElement.style.getPropertyValue('--vvh') === `${innerHeight - px}px`, tall);
};
for (const [how, leaves, stays] of [['the field is left', (it) => it.page.evaluate(() => document.activeElement.blur()), false], ['escape gives it the focus before the keyboard is down', (it) => it.page.keyboard.press('Escape'), true]])
  add(`a notice beside the typing on a phone: text 125, ${how}, it comes to the front at its heading`, { height: 700, text: 125, emotes: 2 }, async (it) => {
    it.at.drawn = true;
    await it.press(FAIL[0]);
    const refused = await deletesHeld(it);
    for (const step of ['[data-emote=wave_1]', '#emote-view-rename']) await it.press(step);
    await it.page.locator('#emote-rename-form input').focus();
    await keyboardUp(it, 300);
    await it.page.keyboard.type('leaf');
    it.at.trouble = 'try again later';
    refused();
    const beside = await stillNotice(it);
    same([beside.place, beside.heading, beside.rest, beside.focus, beside.sign < 120 || beside.space < 40], [0, true, true, false, true], 'beside the typing it is whole, without the focus, and gives way');
    await it.page.keyboard.type('s');
    await leaves(it);
    await it.page.locator(`${NOTICE}:modal`).waitFor();
    const front = await stillNotice(it);
    opensWhole(front);
    await keyboardUp(it, 0);
    await wait(200);
    const after = await stillNotice(it);
    same([after.sign, after.space, after.written], [front.sign, front.space, front.written], 'the sign as the keyboard goes down');
    same(after.written, stays, 'the size stays written');
    await resized(it, 390, 701);
    await wait(100);
    same((await stillNotice(it)).written, false, 'the size after the window changed');
  });
const LAST = Date.now();
const BOARD = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 1, posts: 3, images: 0, archived: 0, category: 'main', postMax: 2000 };
const POSTS = [1, 2, 3].map((id) => ({ id, text: `post ${id}`, at: LAST - 60000, op: id === 1, images: [], audio: null, file: null, reply: null }));
const clicks = (it, selector) =>
  it.page.waitForFunction((one) => {
    const found = [...document.querySelectorAll(one)].at(-1);
    found?.click();
    return !!found;
  }, selector);
const inGroup = async (it) => {
  const said = { id: 'm1', from: 'pal1', text: 'hello', verified: true, oauth_verified: false, groups: [], avatar: null, at: LAST, images: [], channel: 'general', reactions: [] };
  it.at.answers['/api/groups/garden/messages'] = { general: [said] };
  await it.page.goto(`${BASE}/groups/garden`);
  await it.page.locator('#chat-lines').getByText('hello').waitFor();
};
const inThread = async (it) => {
  Object.assign(it.at.answers, {
    '/api/boards': { boards: [BOARD], totals: BOARD, at: LAST },
    '/api/board-threads': { boards: [{ slug: 'tech', threads: [], next: null }] },
    '/api/me/board-filters': { words: [] },
    '/api/boards/tech/threads/t1': { board: BOARD, thread: { subject: 'a thread', archived: false, closed: false, replies: 2, views: 9, posts: POSTS, hasMoreAfter: false } }
  });
  await it.page.goto(`${BASE}/board/tech/t1`);
  await it.page.getByText('post 3').first().waitFor();
};
const picks = async (it, menu, name) => {
  await clicks(it, `${menu} [aria-label="more"]`);
  await it.page.getByRole('menuitem', { name }).evaluate((one) => one.click());
};
const QUESTIONS = {
  'delete role': ['#role-delete-confirm', (it) => it.go(['#manage-tab-roles', '#role-row-r1']), (it) => clicks(it, '#role-delete')],
  'delete role with a long name': ['#role-delete-confirm', (it) => it.go(['#manage-tab-roles', '#role-row-r3']), (it) => clicks(it, '#role-delete')],
  'leave group': ['#room-leave-confirm', async (it) => {
    await inGroup(it);
    if (it.touch) await clicks(it, '#group-drawer-open');
    await it.page.locator('#room-leave').waitFor();
  }, (it) => clicks(it, '#room-leave')],
  'add friend': ['#ask-confirm', inThread, (it) => picks(it, '#thread', 'add friend')],
  'time out': ['#mod-timeout', inGroup, (it) => picks(it, '#chat-lines', 'time out')]
};
const asksAt = async (it, what, { width = 390, height }) => {
  const [question, way, asks] = QUESTIONS[what];
  await way(it);
  await resized(it, width, height);
  await wait(NEXT_TAP_MS);
  await asks(it);
  return stillNotice(it, question);
};
const DESK_LOW = { touch: false, width: 1280, height: 240 };
const DESK_FITS_SMALL = ['a computer, 1280x260', { touch: false, width: 1280, height: 260 }];
for (const [what, sizes] of [
  ['delete role', [...LOW_NOTICES.slice(0, 4), DESK_FITS_SMALL]],
  ['leave group', [LOW_NOTICES[1]]],
  ['add friend', [['390x420', { height: 420 }], LOW_NOTICES[3]]]
])
  for (const [size, { touch, text, ...low }] of sizes)
    add(`a question in a low window: ${what}, ${size}, it opens at its heading and all of it fits`, { touch, text, width: low.width }, async (it) => opensWhole(await asksAt(it, what, low), touch));
const SMALL_LOW = { width: 320, height: 390, text: 125 };
for (const [what, size, { touch, text, ...low }, shown] of [
  ['delete role', 'a computer, 1280x240', DESK_LOW, true],
  ['delete role with a long name', 'a computer, 1280x240', DESK_LOW, false],
  ['delete role with a long name', '320x350, text 125', { ...SMALL_LOW, height: 350 }, false],
  ['time out', 'a computer, 1280x240', DESK_LOW, false]
])
  add(`a question too tall for a low window: ${what}, ${size}, it opens at its heading, no has the focus and a scroll shows the rest`, { touch, text, width: low.width, owner: what === 'time out', long: ['mw'.repeat(16)] }, async (it) => {
    const { place, heading, ok, focus, scrolls, sign, line, written } = await asksAt(it, what, low);
    same([place, heading, ok, focus, scrolls, sign === null ? !written : Math.abs(sign - line) < 0.2], [0, true, shown, true, true, true], 'the question is at its top, its heading is whole, whether no and yes are, no has the focus, there is more to scroll, the sign is one line high or there is none and nothing is written');
    const [question] = QUESTIONS[what];
    await it.page.locator(question).evaluate((one) => one.scrollTo(0, one.scrollHeight));
    same((await stillNotice(it, question)).ok, true, 'no and yes after the scroll');
  });
for (const [what, size, { touch, text, ...low }, high] of [
  ['delete role', '390x420', { height: 420 }, 96],
  ['delete role', '390x844, text 125', { height: 844, text: 125 }, 120],
  ['delete role', 'a computer, 1280x275', { touch: false, width: 1280, height: 275 }, 44],
  ['leave group', '390x420', { height: 420 }, 96],
  ['add friend', '390x844', { height: 844 }, 96],
  ['time out', '390x844', { height: 844 }, null]
])
  add(`a question that fits its window: ${what}, ${size}, its sign is as large as ever`, { touch, text, width: low.width, owner: what === 'time out' }, async (it) => {
    const now = await asksAt(it, what, low);
    same([now.place, now.heading, now.rest, now.focus, now.scrolls, now.sign, now.written], [0, true, true, true, false, high, false], 'the question is whole, no has the focus, the height of the sign, and whether a size was written');
  });
add('a question in a low window whose heading changes: 320x390, text 125, it is measured for its new words and stays where it is', { width: 320, text: 125 }, async (it) => {
  const [question] = QUESTIONS['delete role'];
  const renamed = async (name) => {
    it.changesRole({ name });
    await it.page.locator(`${question} h2`, { hasText: `delete role ${name}?` }).waitFor();
    return stillNotice(it, question);
  };
  const short = await asksAt(it, 'delete role', SMALL_LOW);
  opensWhole(short);
  const long = await renamed('mw'.repeat(16));
  same([long.scrolls, Math.abs(long.sign - long.line) < 0.2, long.sign < short.sign], [true, true, true], 'the long name has more to scroll and a sign one line high');
  await it.page.locator(question).evaluate((one) => one.scrollTo(0, 10));
  same((await renamed('wm'.repeat(16))).place, 10, 'the scroll place under other words');
  opensWhole(await renamed('readers'));
  same((await stillNotice(it, question)).sign, short.sign, 'the sign under the first words');
});
add('a question on a phone that is turned: 375x667 and 667x375, text 125, its sign is smaller only while the window is low', { width: 375, text: 125 }, async (it) => {
  const [question] = QUESTIONS['delete role'];
  const signs = [(await asksAt(it, 'delete role', { width: 375, height: 667 })).sign];
  for (const [width, height] of [[667, 375], [375, 667]]) {
    await resized(it, width, height);
    await wait(100);
    const now = await stillNotice(it, question);
    opensWhole(now);
    signs.push(now.sign < 120, now.written);
  }
  same(signs, [120, true, true, false, false], 'the sign is smaller, and whether a size was written');
});
add('a question after ok on the notice of its refusal: a computer, 1280x240, it stays where it was', { touch: false }, async (it) => {
  const [question] = QUESTIONS['leave group'];
  await asksAt(it, 'leave group', DESK_LOW);
  await it.press(`${question}-yes`);
  await it.page.locator(`${question}-error-dialog[open]`).waitFor();
  const under = await stillNotice(it, question);
  await it.press(`${question}-error-dialog-ok`);
  await it.page.locator(`${question}-error-dialog`).waitFor({ state: 'detached' });
  const { place, sign, ok } = await stillNotice(it, question);
  same([place, sign, ok], [under.place, under.sign, true], 'the scroll place, the sign, and no and yes');
});
const asksOverKeyboard = async (it, pressed) => {
  await it.go(['#manage-tab-roles', '#role-row-r1']);
  await it.page.locator('#role-name').focus();
  await keyboardUp(it, 300);
  await it.page.evaluate(async (press) => {
    document.getElementById('role-delete').click();
    for (let i = 0; i < 100 && !document.querySelector('#role-delete-confirm[open]'); i += 1) await null;
    window.lowSign = document.querySelector('#role-delete-confirm-icon svg').getBoundingClientRect().height;
    if (press) document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
  }, pressed);
  const now = await stillNotice(it, '#role-delete-confirm');
  same([await it.page.evaluate(() => window.lowSign < 120), now.place, now.heading, now.rest, now.focus], [true, 0, true, true, true], 'it was measured over the keyboard, and it is whole at its top with the focus on no');
  await keyboardUp(it, 0);
  await wait(200);
  return stillNotice(it, '#role-delete-confirm');
};
add('a question asked while a name is typed on a phone: text 125, its sign is as large as ever once the keyboard is down', { height: 640, text: 125 }, async (it) => {
  const now = await asksOverKeyboard(it, false);
  same([now.sign, now.space, now.written], [120, 40, false], 'the sign, its room, and whether a size was written');
});
add('a question asked while a name is typed on a phone, a key pressed before the keyboard is down: text 125, its sign grows no more until the window changes', { height: 640, text: 125 }, async (it) => {
  const now = await asksOverKeyboard(it, true);
  same([now.sign < 120, now.written], [true, true], 'the sign is smaller, and a size is written');
  await resized(it, 390, 641);
  await wait(100);
  same((await stillNotice(it, '#role-delete-confirm')).written, false, 'the size after the window changed');
});
const room = (it) =>
  it.page.locator('#emote-add-why').evaluate((one) => {
    const box = one.getBoundingClientRect();
    const words = one.firstElementChild.getBoundingClientRect();
    return [words.top - box.top, box.bottom - words.bottom].map((px) => Math.round(px * 10) / 10);
  });
const share = (it) =>
  pane(it, (one) => {
    const box = document.getElementById('emote-add-why').getBoundingClientRect();
    const grid = document.getElementById('emote-grid').getBoundingClientRect().bottom;
    return [box.top - grid, grid + parseFloat(getComputedStyle(one).paddingBottom) - box.bottom];
  });
for (const [size, how] of [...TOUCHED, TABLET_LARGE])
  add(`an emote that failed: ${size}, the words have the same room above and below in a row and under the grid`, { ...how, emotes: 49 }, async (it) => {
    const rooms = [];
    for (const emotes of [4, 49]) {
      const all = it.at.answers['/api/groups/garden/emotes'];
      all.emotes = Array.from({ length: emotes }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, name: `wave_${i}`, by: 'ann' }));
      it.at.held = null;
      it.at.sent.length = 0;
      await it.page.goto('about:blank');
      await it.page.goto(`${BASE}/groups/garden?manage`);
      await answersLate(it, how.width === 1024 ? 'server trouble' : LONGEST_NAME);
      await it.page.locator('#emote-add-why').waitFor();
      await showsLine(it);
      same([await clearOfEmotes(it), await it.whole('#emote-add-why')], [true, true], 'the words lie over nothing and are whole');
      const under = await it.page.evaluate(() => document.getElementById('emote-add-why').getBoundingClientRect().top >= document.getElementById('emote-grid').getBoundingClientRect().bottom);
      same(under, emotes === 49, 'the words hang under the grid');
      rooms.push(await room(it));
    }
    same([rooms[0][0] === rooms[0][1], rooms[0][0] > 4], [true, true], `the room in a row ${rooms[0]}`);
    if (how.width !== 1024) return same(rooms[1], rooms[0], 'the room under the grid');
    const [above, below] = await share(it);
    same([rooms[1][0] === rooms[1][1], Math.abs(above - below) < 0.1, above >= 0], [true, true, true], `the room in the box ${rooms[1]}, above it ${above} and below it ${below}`);
  });
for (const [size, how] of [TOUCHED[4], TABLET_LARGE]) {
  const range = (it) => pane(it, (one) => one.scrollHeight);
  const toEnd = (it) => pane(it, (one) => one.scrollTo(0, one.scrollHeight));
  add(`an emote that failed: ${size}, at the very end of the scroll nothing moves as the words come and go`, { ...how, emotes: 49 }, async (it) => {
    const all = async () => [await it.places(), await range(it)];
    let before;
    await answersLate(it, 'server trouble', async () => {
      await toEnd(it);
      await wait(300);
      before = await all();
    });
    await it.page.locator('#emote-add-why').waitFor();
    await wait(300);
    same((await range(it)) - before[1], 0, 'how much longer the page is as the words come');
    same((await all())[0] === before[0], true, 'everything stands where it stood as the words come');
    await toEnd(it);
    same((await all())[0] === before[0], true, 'the end of the scroll is where it was');
    const { over, lines, cut } = await drawn(it.page, '#emote-add-why');
    same([over, lines, cut, await it.whole('#emote-add-why')], [[], 1, false, true], 'the words are whole, on one line, over nothing');
    const style = await it.page.addStyleTag({ content: ':has(> #emote-add-why) { display: none !important; }' });
    same((await all())[0] === before[0], true, 'everything stands where it stood as the words go');
    await style.evaluate((one) => one.remove());
  });
  add(`an emote that failed: ${size}, more lines under the grid keep their room and the page is longer by what does not fit`, { ...how, emotes: 49 }, async (it) => {
    await answersLate(it, `${LONG_WORDS}, ${LONG_WORDS}, ${LONG_WORDS}`);
    await it.page.locator('#emote-add-why').waitFor();
    await showsLine(it);
    const { over, lines, cut } = await drawn(it.page, '#emote-add-why');
    same([over, lines > 1, cut, await it.whole('#emote-add-why')], [[], true, false, true], 'the words are whole, on more lines, over nothing');
    const [[above, under], [gap], tall, longer] = [await room(it), await share(it), (await it.page.locator('#emote-add-why').boundingBox()).height, await range(it)];
    same([above === under, above > 4, Math.round(gap)], [true, true, 1], `the room in the box ${above},${under} and the gap`);
    await it.page.addStyleTag({ content: ':has(> #emote-add-why) { display: none !important; }' });
    const spare = await pane(it, (one) => parseFloat(getComputedStyle(one).paddingBottom));
    same(Math.abs(longer - (await range(it)) - (tall + gap - spare)) <= 1, true, `the page is longer by what does not fit`);
  });
}
add('an emote that failed in a full group: a phone, there is no plus and a notice says why', { emotes: 50 }, async (it) => {
  for (const step of FAIL) await it.press(step);
  await it.page.locator('#emote-error-dialog').waitFor();
  same([(await it.page.locator('#emote-error-dialog').innerText()).includes('server trouble'), await it.page.locator('#emote-add, #emote-add-why').count()], [true, 0], 'the notice and no label');
});
const renamesOpen = async (it, name = 'leaf') => {
  for (const step of [FAIL[0], '[data-emote=wave_0]', '#emote-view-rename']) await it.press(step);
  await it.page.locator('#emote-rename-form input').fill(name);
  await it.page.keyboard.press('Enter');
};
const deletes = async (it) => {
  for (const step of FAIL) await it.press(step);
};
const renamesClosed = async (it) => {
  let answer;
  it.at.held = new Promise((done) => (answer = done));
  await renamesOpen(it);
  await it.press('#emote-view-close');
  await it.page.locator('#emote-view').waitFor({ state: 'detached' });
  answer();
};
const headed = async (it, heading, reason, line, sent) => {
  await it.until(async () => (await notices(it)).filter(([id]) => id !== 'emote-view'), [['emote-error-dialog', `${heading} ${reason} ok`]], 'the notice', 6000);
  const heard = await it.page.locator('#emote-error-dialog').evaluate((one) => ['aria-labelledby', 'aria-describedby'].map((key) => document.getElementById(one.getAttribute(key))?.textContent));
  same(heard, [heading, reason], 'the heading and the reason, as they are heard');
  same(await it.page.locator('#emote-error').evaluate((one) => [one.textContent, one.getAttribute('aria-live')]), [line, null], 'the line for readers is not heard beside it');
  same(it.at.sent.filter((one) => one.includes('/groups/garden/emotes/')).length, sent, 'what was sent');
  await it.press('#emote-error-dialog button:has-text("ok")');
  await it.until(async () => (await notices(it)).filter(([id]) => id !== 'emote-view'), [], 'the notice after ok');
};
const OTHERS = [['in a full group, a delete', 50, deletes, 'delete emote wave_0', 'not deleted'], ['in a full group, a rename', 50, renamesClosed, 'rename emote wave_0', 'not saved'], ['with its window open, a rename', 2, renamesOpen, 'rename emote wave_0', 'not saved']];
for (const [what, emotes, tries, heading, verdict] of OTHERS) {
  for (const [size, how] of [['a phone', {}], ['a computer', { touch: false }]])
    add(`an emote that failed ${what}: ${size}, refused, the notice names it over the reason`, { ...how, emotes }, async (it) => {
      it.at.drawn = true;
      Object.assign(it.at, { status: 409, trouble: 'try again later' });
      await tries(it);
      await headed(it, heading, 'try again later', 'try again later', 1);
    });
  for (const [kind, silent] of Object.entries(KINDS))
    add(`an emote that failed ${what}: a phone, ${kind}, the notice names it over the reason alone`, { emotes, gives: 2500 }, async (it) => {
      it.at.drawn = true;
      it.at.silent = (method, path) => it.at.sent.some((one) => one.includes('/groups/garden/emotes/')) && silent(method, path);
      await tries(it);
      await headed(it, heading, 'no answer', kind === 'no answer and nobody can know' ? `${heading}: no answer` : `${verdict}: no answer`, 1);
    });
}
for (const [what, name, reason] of [['is taken', 'wave_1', 'that name is taken in this group'], ['is too short', 'a', 'a name is 2 to 32 of a-z 0-9 _']])
  add(`an emote with its window open: a phone, a new name that ${what}, the notice is the sentence alone and nothing is sent`, {}, async (it) => {
    await renamesOpen(it, name);
    await it.until(() => told(it), [['emote-error-dialog', `${reason} ok`]], 'the notice');
    const looks = await it.page.locator('#emote-error-dialog').evaluate((one) => [one.querySelector('h2').textContent, one.getAttribute('aria-describedby'), one.querySelectorAll('h2 svg').length, one.querySelectorAll('[data-modal-body]').length]);
    same(looks, [reason, null, 1, 0], 'the heading, no description, the small sign beside it and nothing under it');
    same(await it.page.getByRole('dialog', { name: reason, exact: true }).count(), 1, 'the one dialog a screen reader hears by the sentence');
    same(await readersLine(it), [reason, null], 'the line for readers is not heard beside it');
    same(it.at.sent.filter((one) => one.includes('/groups/garden/emotes/')).length, 0, 'what was sent');
    await okay(it);
    await it.until(() => told(it), [], 'the notice after ok');
    same(await it.page.locator('#emote-rename-form input').inputValue(), name, 'the name that was typed');
  });

add('an upload that failed: a phone, the words follow those of the cross and stay, and a later failure is told too', {}, async (it) => {
  await it.press('#manage-tab-emotes');
  await it.page.locator('#emote-file').setInputFiles({ name: 'leaf.png', mimeType: 'image/png', buffer: PICTURE });
  await it.page.locator('#crop-use:not([disabled])').waitFor();
  await it.press('#crop-use');
  await it.page.locator('#manage-emotes [data-upload-phase=fail]').waitFor();
  const cross = await it.page.locator('#manage-emotes [data-upload-phase=fail] [role=img]').getAttribute('aria-label');
  await hidden(it, '#emote-add-why');
  await it.page.locator('#emote-add-why').waitFor({ timeout: 5000 });
  await it.until(it.words, [], 'the words of the cross');
  same(await it.page.locator('#emote-add-why').innerText(), cross, 'the words under the cross');
  it.at.trouble = 'try again later';
  for (const step of FAIL.slice(1)) await it.press(step);
  await stands(it, '#emote-add-why', 'try again later');
});
add('an upload that failed: a phone, the tap on the cross that starts the next upload takes the words away', {}, async (it) => {
  const leaf = { name: 'leaf.png', mimeType: 'image/png', buffer: PICTURE };
  const uploads = () => it.at.sent.filter((one) => one.startsWith('POST') || one.startsWith('PUT')).length;
  await it.press('#manage-tab-emotes');
  await it.page.locator('#emote-file').setInputFiles(leaf);
  await it.press('#crop-use:not([disabled])');
  await it.page.locator('#emote-add-why').waitFor({ timeout: 8000 });
  same(uploads(), 1, 'uploads that were sent');
  it.at.trouble = '';
  const asked = it.page.waitForEvent('filechooser');
  await it.press('#manage-emotes [data-upload-phase=fail] [role=img]');
  await (await asked).setFiles(leaf);
  await it.press('#crop-use:not([disabled])');
  await it.until(() => it.page.locator('#emote-add-why').count(), 0, 'the words after the next upload began');
  await it.until(uploads, 2, 'uploads that were sent');
});

const LEAF_FILE = { name: 'leaf.png', mimeType: 'image/png', buffer: PICTURE };
const EMOTES = '/api/groups/garden/emotes';
const NEWEST = '00000000-0000-4000-8000-000000000099';
const NOT_SENT = 'emote-upload-error-dialog';
const uploadsSent = (it) => it.at.sent.filter((one) => one === `POST ${EMOTES}`).length;
const crossShows = (it) =>
  pane(it, (one) => {
    const plus = document.getElementById('emote-add').getBoundingClientRect();
    const cross = 1.75 * parseFloat(getComputedStyle(document.documentElement).fontSize);
    return one.getBoundingClientRect().bottom - (plus.top + plus.bottom - cross) / 2;
  });
const showsCrossBy = async (it, by) => {
  const now = await crossShows(it);
  await pane(it, (one, add) => (one.scrollTop = Math.floor(one.scrollTop + add)), -now);
  await pane(it, (one, add) => (one.scrollTop += add), by);
};
const toTop = (it) => pane(it, (one) => (one.scrollTop = 0));
const startsUpload = async (it, { name = 'wave', byPress = false } = {}) => {
  const answer = holdsNext(it);
  if (byPress) {
    const asked = it.page.waitForEvent('filechooser');
    await it.press(PLUS);
    await (await asked).setFiles(LEAF_FILE);
  } else await it.page.locator('#emote-file').setInputFiles(LEAF_FILE);
  await it.page.locator('#crop-use:not([disabled])').waitFor();
  await it.page.locator('#crop-name').fill(name);
  await it.press('#crop-use');
  await it.until(() => uploadsSent(it), 1, 'uploads that were sent');
  await it.page.locator('#crop').waitFor({ state: 'hidden' });
  return answer;
};
const watchesCross = (it) =>
  it.page.evaluate(() => {
    window.crossSeen = 0;
    const grid = document.getElementById('emote-grid');
    new MutationObserver(() => (window.crossSeen += grid.querySelectorAll('[data-upload-phase=fail]').length)).observe(grid, { subtree: true, childList: true, attributes: true });
  });
const crossSeen = (it) => it.page.evaluate(() => window.crossSeen);
const listReads = (it) => {
  const seen = [];
  it.page.on('request', (one) => one.method() === 'GET' && new URL(one.url()).pathname === EMOTES && seen.push(1));
  return () => seen.length;
};
const saysNotSent = async (it, name, reason) => {
  const heading = `upload emote ${name}`;
  await it.until(() => notices(it), [[NOT_SENT, `${heading} ${reason} ok`]], 'the notice', 6000);
  const box = it.page.locator(`#${NOT_SENT}`);
  same(await box.evaluate((one) => ['aria-labelledby', 'aria-describedby'].map((key) => document.getElementById(one.getAttribute(key))?.textContent)), [heading, reason], 'the heading and the reason, as they are heard');
  same(await box.evaluate((one) => [one, ...one.querySelectorAll('h2, p')].every((part) => part.scrollWidth <= part.clientWidth + 1)), true, 'no word is cut');
  same(await box.locator(`#${NOT_SENT}-icon svg`).count(), 1, 'the large sign');
  same([await it.words(), await it.page.locator('#emote-error').textContent(), await it.page.locator('#emote-add-why').count(), await crossSeen(it)], [[], '', 0, 0], 'the tooltips, the line for readers, the line at the plus and the cross');
};
const okNotSent = async (it) => {
  await it.press(`#${NOT_SENT}-ok`);
  await it.until(async () => (await notices(it)).filter(([id]) => id === NOT_SENT), [], 'the notice after ok');
};
const plainAgain = async (it) => {
  await it.page.locator(PLUS).scrollIntoViewIfNeeded();
  await wait(300);
  same([await plusLooks(it), await notices(it), await crossSeen(it), await it.page.locator(PLUS).getAttribute('data-emote-slot')], [['add emote', false, true], [], 0, 'add'], 'the plus after ok');
};
const crossStays = async (it, reason) => {
  await it.page.locator('#manage-emotes [data-upload-phase=fail] [role=img]').waitFor();
  await it.until(it.words, [reason], 'the tooltip of the cross');
  same(await notices(it), [], 'no notice');
};
for (const [size, how] of LOW_ENDS)
  add(`an upload that failed, the cross out of view: ${size}, one notice says why and no cross stands after ok`, { ...how, emotes: 49 }, async (it) => {
    await gridStands(it);
    const reads = listReads(it);
    Object.assign(it.at, { status: 409, trouble: LONG_WORDS });
    const answer = await startsUpload(it, { name: size.includes('320') ? LONGEST : 'wave' });
    await watchesCross(it);
    await toTop(it);
    same((await crossShows(it)) < 0, true, 'the cross is out of view');
    answer();
    await saysNotSent(it, size.includes('320') ? LONGEST : 'wave', LONG_WORDS);
    same(await top(it), 0, 'the scroll place');
    await okNotSent(it);
    same([await top(it), reads()], [0, 0], 'the scroll place after ok, and how often the list was read');
    await plainAgain(it);
    const asked = it.page.waitForEvent('filechooser');
    await it.press(PLUS);
    await (await asked).setFiles(LEAF_FILE);
    await it.press('#crop-use:not([disabled])');
    await it.until(() => uploadsSent(it), 2, 'uploads that were sent');
  });
for (const [size, how] of [LOW_ENDS[0], LOW_ENDS[4]])
  add(`an upload that failed, the cross out of view: ${size}, picked at the plus and scrolled away, the page stands when the focus goes back`, { ...how, emotes: 49 }, async (it) => {
    await gridStands(it);
    const answer = await startsUpload(it, { byPress: true });
    await watchesCross(it);
    await toTop(it);
    same((await crossShows(it)) < 0, true, 'the cross is out of view');
    await it.page.locator(PLUS).evaluate((one) => one.focus({ preventScroll: true }));
    const now = async () => [await top(it), await it.page.evaluate(() => document.activeElement?.id)];
    same(await now(), [0, 'emote-add'], 'the scroll place, and the focus on the plus out of view');
    answer();
    await saysNotSent(it, 'wave', 'server trouble');
    same(await top(it), 0, 'the scroll place');
    await okNotSent(it);
    await wait(500);
    same(await now(), [0, 'emote-add'], 'the scroll place and the focus after ok');
    await plainAgain(it);
  });
for (const [size, how] of [LOW_ENDS[0], LOW_ENDS[1], LOW_ENDS[4], ['a computer, text 125', { touch: false, text: 125 }]]) {
  add(`an upload that failed: ${size}, one px of the cross in view, the cross says why and no notice`, { ...how, emotes: 49 }, async (it) => {
    await gridStands(it);
    const answer = await startsUpload(it);
    await showsCrossBy(it, 1);
    const [shown, before] = [await crossShows(it), await top(it)];
    same(shown > 0 && shown <= 1, true, `the cross is in view by ${shown}`);
    answer();
    await crossStays(it, 'server trouble');
    const drawn = await it.page.evaluate(() => document.getElementById('manage-panel-emotes').getBoundingClientRect().bottom - document.querySelector('[data-upload-phase=fail] [role=img]').getBoundingClientRect().top);
    same([Math.abs(drawn - shown) < 0.1, await top(it)], [true, before], `the cross stands ${drawn} in view, not ${shown}, and the scroll place`);
  });
  add(`an upload that failed: ${size}, one px less, a strip of the tile without the cross, the notice says why`, { ...how, emotes: 49 }, async (it) => {
    await gridStands(it);
    const answer = await startsUpload(it);
    await watchesCross(it);
    await showsCrossBy(it, 0);
    const [shown, before] = [await crossShows(it), await top(it)];
    same([shown <= 0 && shown > -1, (await plusBelowEdge(it)) < 0], [true, true], `the cross is in view by ${shown}, and a strip of the tile`);
    answer();
    await saysNotSent(it, 'wave', 'server trouble');
    await okNotSent(it);
    same(await top(it), before, 'the scroll place after ok');
    await plainAgain(it);
  });
}
const CROSS = '[data-upload-phase=fail] [role=img]';
const tips = (page, cross = CROSS) =>
  page.evaluate((cross) => {
    const marks = [...document.querySelectorAll(cross)].map((one) => one.getBoundingClientRect());
    return [...document.querySelectorAll('[role=tooltip]')]
      .filter((one) => one.checkVisibility())
      .map((one) => {
        const at = one.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(one);
        const tops = [...range.getClientRects()].map((row) => row.top).sort((a, b) => a - b);
        const off = marks.map((mark) => Math.max(mark.top - at.bottom, at.top - mark.bottom, mark.left - at.right, at.left - mark.right));
        return {
          words: one.innerText,
          lines: tops.filter((top, i) => !i || top - tops[i - 1] > 4).length,
          left: at.left,
          right: document.documentElement.clientWidth - at.right,
          top: at.top,
          bottom: document.documentElement.clientHeight - at.bottom,
          cut: one.scrollWidth > one.clientWidth || one.scrollHeight > one.clientHeight,
          off: off.sort((a, b) => Math.abs(a - 8) - Math.abs(b - 8))[0]
        };
      });
  }, cross);
const insideWindow = (tip, words, lines) => {
  const seen = JSON.stringify(tip);
  same(tip.words, words, 'the words of the cross');
  same(tip.cut, false, `the words are whole: ${seen}`);
  same([tip.left, tip.right].every((edge) => edge > 3.4) && [tip.top, tip.bottom].every((edge) => edge >= 0), true, `inside the window: ${seen}`);
  same(Math.abs(tip.off - 8) < 0.6, true, `8 px from the cross: ${seen}`);
  same(lines === 1 ? tip.lines === 1 : tip.lines > 1, true, `the lines: ${seen}`);
};
const failsInView = async (it, words) => {
  await gridStands(it);
  Object.assign(it.at, { status: 409, trouble: words });
  const answer = await startsUpload(it);
  await it.page.locator(PLUS).scrollIntoViewIfNeeded();
  answer();
  await crossStays(it, words);
  return (await tips(it.page))[0];
};
const NO_SPACES = 'wm'.repeat(32);
const NARROW_ONES = [['390 wide', {}], ['320 wide', { width: 320, height: 700 }], ['320 wide at text 125', { width: 320, height: 700, text: 125 }]];
for (const [size, how] of NARROW_ONES) {
  add(`an upload that failed with a long sentence: ${size}: the words of the cross are whole, on more lines and inside the window`, how, async (it) => {
    insideWindow(await failsInView(it, LONG_WORDS), LONG_WORDS, 2);
  });
  add(`an upload that failed with a long word: ${size}: the word of the cross is whole, on more lines and inside the window`, how, async (it) => {
    insideWindow(await failsInView(it, NO_SPACES), NO_SPACES, 2);
  });
}
const wordsOfWidth = (page, over, upTo) =>
  page.evaluate(
    ([over, upTo]) => {
      const one = document.createElement('span');
      one.className = 'fixed left-0 top-0 whitespace-nowrap border px-2 py-1 text-xs font-semibold';
      document.body.append(one);
      const wide = (words) => {
        one.textContent = words;
        return one.getBoundingClientRect().width;
      };
      let words = 'not saved ';
      while (wide(`${words}n`) <= over) words += 'n';
      while (wide(words) <= over) words += 'i';
      const found = [words, wide(words)];
      one.remove();
      if (found[1] > upTo) throw new Error(`no words between ${over} and ${upTo} wide: ${found}`);
      return found[0];
    },
    [over, upTo]
  );
for (const [size, how] of NARROW_ONES.slice(0, 2)) {
  add(`an upload that failed with a sentence that fits: ${size}, the cross in the last column: the words stay on one line, close to the right edge`, { ...how, emotes: PLACED['in the last column'] }, async (it) => {
    const words = 'the picture is too large to be kept';
    const tip = await failsInView(it, words);
    insideWindow(tip, words, 1);
    same(Math.abs(tip.right - 4) < 0.6, true, `4 px from the right edge: ${JSON.stringify(tip)}`);
  });
  add(`an upload that failed with a sentence as wide as the window lets it be: ${size}: one line, and one letter more is two`, how, async (it) => {
    const width = await it.page.evaluate(() => document.documentElement.clientWidth);
    const words = await wordsOfWidth(it.page, width - 7.9, width - 4);
    const tip = await failsInView(it, words);
    same([tip.lines, tip.left, tip.right >= 0, tip.cut], [1, 4, true, false], `the line that is inside the window: ${JSON.stringify(tip)}`);
    const more = await wordsOfWidth(it.page, width - 3.9, width + 4);
    await it.page.locator('[role=tooltip]').evaluate((one, words) => (one.firstChild.data = words), more);
    await it.until(async () => (await tips(it.page))[0]?.lines, 2, 'the lines of the longer one', 1000);
    insideWindow((await tips(it.page))[0], more, 2);
  });
}
add('an upload that failed with a long sentence: 320 wide, then the window is made wide and narrow again: one line, and more lines again', { width: 320, height: 700 }, async (it) => {
  await it.page.evaluate(() => {
    window.wrong = [];
    window.addEventListener('error', (e) => window.wrong.push(e.message));
  });
  const narrow = await failsInView(it, LONG_WORDS);
  const shapes = [];
  for (const width of [700, 320]) {
    await it.page.setViewportSize({ width, height: 700 });
    await it.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    shapes.push((await tips(it.page))[0]);
  }
  insideWindow(shapes[0], LONG_WORDS, 1);
  insideWindow(shapes[1], LONG_WORDS, 2);
  same([shapes[1].lines, await it.page.evaluate(() => window.wrong)], [narrow.lines, []], 'the lines at 320 wide again, and the errors of the page');
});
for (const [what, input] of [['icon', '#manage-icon-pick'], ['banner', '#manage-banner-pick']])
  add(`a group ${what} that failed with a long sentence: 320 wide: the words of the cross are whole, on more lines and inside the window`, { width: 320, height: 700, owner: true }, async (it) => {
    Object.assign(it.at, { status: 409, trouble: LONG_WORDS });
    if (!(await it.page.locator(input).count())) await it.press('#manage-tab-about');
    await it.page.locator(input).setInputFiles(LEAF_FILE);
    await it.press('#crop-use:not([disabled])');
    await it.page.locator(CROSS).waitFor();
    await it.until(it.words, [LONG_WORDS], 'the tooltip of the cross');
    insideWindow((await tips(it.page))[0], LONG_WORDS, 2);
  });
for (const [size, how] of NARROW_ONES)
  add(`two pictures that failed in create group: ${size}: the words of both crosses are whole and inside the window`, how, async (it) => {
    await it.context.route(/\/api\/groups$/, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(it.at.answers['/api/groups'][0]) }) : route.fallback()));
    it.at.answers['/api/explore'] = { yours: [], discover: [], groups_per_owner: 2 };
    await it.page.goto(`${BASE}/groups`);
    await it.press('button:visible:has-text("create group")');
    await it.page.locator('#groups-make[open]').waitFor();
    for (const [input, picture] of [['#groups-make-icon-pick', '#groups-make-icon'], ['#groups-make-banner-pick', '#groups-make-banner img']]) {
      await it.page.locator(input).setInputFiles(LEAF_FILE);
      await it.press('#crop-use:not([disabled])');
      await it.page.locator(`${picture}[src^="blob:"]`).waitFor();
      await it.page.locator('#crop').waitFor({ state: 'hidden' });
    }
    await it.page.locator('#groups-make-name').fill('garden');
    await it.page.locator('#groups-make-badge').fill('GR');
    Object.assign(it.at, { status: 409, trouble: LONG_WORDS });
    const answer = holdsNext(it);
    await it.press('#groups-make-submit');
    await it.until(() => it.at.sent.filter((one) => /^\w+ \/api\/groups\/garden\/(icon|banner)$/.test(one)).length, 2, 'the pictures that were sent');
    await it.page.locator('#groups-make-title').scrollIntoViewIfNeeded();
    answer();
    await it.until(it.words, [LONG_WORDS, LONG_WORDS], 'the tooltips of both crosses');
    const both = await tips(it.page);
    for (const tip of both) insideWindow(tip, LONG_WORDS, 2);
  });
for (const [size, how] of NARROW_ONES)
  add(`the powers of a role: ${size}, with a mouse: each label is whole and ends 4 px or more from both edges`, { ...how, owner: true, touch: false }, async (it) => {
    await it.go(['#manage-tab-roles', '#role-row-r1']);
    await it.page.locator('#role-perm-filter').waitFor();
    const near = [];
    for (const key of Object.keys(NONE)) {
      const power = `#role-perm-${key}`;
      await it.page.locator(power).scrollIntoViewIfNeeded();
      await it.page.locator(power).hover();
      await it.until(async () => (await tips(it.page, power)).map((tip) => Math.abs(tip.off - 8) < 0.6), [true], `the label of ${key}`);
      const [tip] = await tips(it.page, power);
      if (Math.min(tip.left, tip.right) < 3.95) near.push([key, tip.left, tip.right]);
      else insideWindow(tip, tip.words, tip.lines);
    }
    same(near, [], 'the labels that end nearer than 4 px to an edge');
  });
const renames = async (it, name, to) => {
  for (const step of [`[data-emote=${name}]`, '#emote-view-rename']) await it.press(step);
  await it.page.locator('#emote-rename-form input').fill(to);
  await it.page.keyboard.press('Enter');
  await it.press('#emote-view-close');
  await it.page.locator('#emote-view').waitFor({ state: 'detached' });
};
add('an upload that failed, the group full meanwhile: a phone, there is no plus and the notice says why', { emotes: 49 }, async (it) => {
  await gridStands(it);
  const answer = await startsUpload(it);
  await watchesCross(it);
  Object.assign(it.at, { held: null, trouble: '' });
  it.at.answers[EMOTES].emotes.push({ id: NEWEST, name: 'bud', by: 'pal1' });
  await renames(it, 'wave_0', 'sun');
  await it.until(() => it.page.locator(PLUS).count(), 0, 'the plus in a full group');
  Object.assign(it.at, { status: 409, trouble: 'this group has 50 emotes already' });
  answer();
  await saysNotSent(it, 'wave', 'this group has 50 emotes already');
  await okNotSent(it);
  same(await notices(it), [], 'the notices after ok');
});
const LOST = 'could not reach the server';
for (const [where, by] of [['out of view', null], ['in view', 1]])
  for (const saved of [true, false])
    add(`an upload that could not reach the server, the cross ${where}: a phone, the list is read once more ${saved ? 'and shows an emote that was saved' : 'and says nothing when it cannot be read'}`, { height: 420, emotes: 47 }, async (it) => {
      it.at.drawn = true;
      await gridStands(it);
      const answer = await startsUpload(it);
      await watchesCross(it);
      if (by === null) await toTop(it);
      else await it.page.locator(PLUS).scrollIntoViewIfNeeded();
      const reads = listReads(it);
      it.at.cut = (method) => method === 'POST';
      if (saved) it.at.answers[EMOTES].emotes.push({ id: NEWEST, name: 'wave', by: 'ann' });
      else it.at.broken = EMOTES;
      answer();
      if (by === null) await it.until(() => notices(it), [[NOT_SENT, `upload emote wave ${LOST} ok`]], 'the notice');
      else await crossStays(it, LOST);
      await it.until(reads, 1, 'how often the list was read');
      await it.until(() => it.page.locator('[data-emote=wave]').count(), saved ? 1 : 0, 'the emote that was saved');
      await wait(1000);
      same(reads(), 1, 'how often the list was read in the end');
      if (by === null) {
        await saysNotSent(it, 'wave', LOST);
        await okNotSent(it);
        await plainAgain(it);
      } else {
        same([await notices(it), await it.page.locator('[data-upload-phase=fail] [role=img]').getAttribute('aria-label')], [[], LOST], 'the cross after the list was read');
        await it.page.locator('#emote-add-why').waitFor({ timeout: 5000 });
        same(await it.page.locator('#emote-add-why').innerText(), LOST, 'the words under the cross');
      }
      same([await it.page.locator('#emote-error').textContent(), await it.page.locator(PLUS).getAttribute('aria-label')], ['', by === null ? 'add emote' : 'uploading the emote'], 'nothing is said of the list');
    });
add('an upload that could not reach the server, the cross in view: a phone, a saved emote that fills the group takes the plus away and the notice says why', { emotes: 49 }, async (it) => {
  await gridStands(it);
  const answer = await startsUpload(it);
  await it.page.locator(PLUS).scrollIntoViewIfNeeded();
  it.at.cut = (method) => method === 'POST';
  const list = it.at.answers[EMOTES].emotes;
  list.push({ id: NEWEST, name: 'wave', by: 'ann' });
  answer();
  await it.until(() => notices(it), [[NOT_SENT, `upload emote wave ${LOST} ok`]], 'the notice');
  same([await it.page.locator(PLUS).count(), await it.page.locator('[data-emote=wave]').count()], [0, 1], 'the plus and the emote that was saved');
  await okNotSent(it);
  Object.assign(it.at, { held: null, trouble: '', cut: null });
  list.shift();
  for (const step of FAIL.slice(1)) await it.press(step);
  await it.page.locator(PLUS).waitFor();
  await watchesCross(it);
  await plainAgain(it);
});
add('an upload that could not reach the server: a phone, a list that could not be read before it and can be now leaves no red plus', { height: 420, emotes: 47 }, async (it) => {
  await gridStands(it);
  const answer = await startsUpload(it);
  await watchesCross(it);
  const stored = holdsNext(it);
  await renames(it, 'wave_0', 'sun');
  await it.page.locator(PLUS).scrollIntoViewIfNeeded();
  Object.assign(it.at, { trouble: '', broken: EMOTES });
  stored();
  await it.until(async () => [await it.page.locator('#emote-error').textContent(), await notices(it)], ['no list', []], 'the list could not be read');
  await toTop(it);
  Object.assign(it.at, { broken: '', cut: (method) => method === 'POST' });
  answer();
  await saysNotSent(it, 'wave', LOST);
  await okNotSent(it);
  await plainAgain(it);
});
add('an upload that could not reach the server: a phone, an older answer to the list read once more does not undo a newer one', { height: 420, emotes: 47 }, async (it) => {
  await gridStands(it);
  const answer = await startsUpload(it);
  await toTop(it);
  it.at.cut = (method) => method === 'POST';
  let late;
  const old = new Promise((done) => (late = done));
  const list = it.at.answers[EMOTES];
  const older = JSON.stringify(list);
  let asked = 0;
  await it.page.route(`**${EMOTES}`, async (route) => {
    if (route.request().method() !== 'GET' || asked > 0) return route.fallback();
    asked += 1;
    await old;
    return route.fulfill({ status: 200, contentType: 'application/json', body: older });
  });
  answer();
  await it.until(() => asked, 1, 'the list is read again');
  await okNotSent(it);
  Object.assign(it.at, { held: null, trouble: '' });
  it.at.answers[EMOTES] = { ...list, emotes: list.emotes.map((one) => (one.name === 'wave_0' ? { ...one, name: 'sun' } : one)) };
  await renames(it, 'wave_0', 'sun');
  await it.page.locator('[data-emote=sun]').waitFor();
  const came = it.page.waitForEvent('requestfinished', (one) => one.method() === 'GET' && new URL(one.url()).pathname === EMOTES);
  late();
  await came;
  await wait(500);
  same(await it.page.locator('[data-emote=sun]').count(), 1, 'the new name after the older answer');
});
const CHANGE_FAILED = 'emote-error-dialog';
const EMOTE_NOTICE = {
  upload: [NOT_SENT, 'upload emote wave no room ok'],
  rename: [CHANGE_FAILED, 'rename emote wave_0 first reason ok'],
  delete: [CHANGE_FAILED, 'delete emote wave_1 second reason ok'],
  list: [CHANGE_FAILED, 'emotes no list ok']
};
const presses = (it, method) => it.at.sent.filter((one) => one.startsWith(`${method} ${EMOTES}/`)).length;
const sendsRename = async (it, name, to) => {
  const answer = holdsNext(it);
  const sent = presses(it, 'PATCH');
  await renames(it, name, to);
  await it.until(() => presses(it, 'PATCH'), sent + 1, 'the rename that was sent');
  return answer;
};
const sendsDelete = async (it, name) => {
  const answer = holdsNext(it);
  const sent = presses(it, 'DELETE');
  for (const step of [`[data-emote=${name}]`, ...FAIL.slice(2)]) await it.press(step);
  await it.until(() => presses(it, 'DELETE'), sent + 1, 'the delete that was sent');
  return answer;
};
const answers = async (it, answer, { trouble = '', broken = '', lost }) => {
  const came = it.page.waitForResponse((one) => (broken ? one.request().method() === 'GET' : one.request().method() !== 'GET') && new URL(one.url()).pathname.startsWith(EMOTES));
  Object.assign(it.at, { status: 409, trouble, broken, lost });
  answer();
  await came;
  await wait(250);
};
const stores = (it, answer, lost) => answers(it, answer, { broken: EMOTES, lost });
const refuses = (it, answer, trouble) => answers(it, answer, { trouble });
const inTurn = async (it, all) => {
  for (const [i, [id, words]] of all.entries()) {
    await it.until(() => told(it), [[id, words]], `notice ${i + 1}, alone`);
    same(await it.page.locator(`#${id}`).evaluate((one) => one.contains(document.activeElement)), true, `the focus in notice ${i + 1}`);
    same(await it.page.locator('#emote-error').getAttribute('aria-live').then((live) => live === null || id === NOT_SENT), true, `the line for readers beside notice ${i + 1}`);
    if (i > 0) await wait(500);
    await it.press(`#${id}-ok`);
  }
  await it.until(() => told(it), [], 'the notices after the last ok');
  await wait(300);
  same([await told(it), await it.page.locator('#emote-error').textContent()], [[], ''], 'nothing is told again');
};
const mostOpen = (it) =>
  it.page.evaluate(() => {
    window.mostOpen = 0;
    const count = () => (window.mostOpen = Math.max(window.mostOpen, document.querySelectorAll('dialog[open][id$=error-dialog]').length));
    new MutationObserver(count).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
  });
const failInOrder = async (it, order) => {
  await gridStands(it);
  const wants = {};
  if (order.includes('upload')) wants.upload = await startsUpload(it);
  await watchesCross(it);
  await toTop(it);
  if (order.includes('rename')) wants.rename = await sendsRename(it, 'wave_0', 'sun');
  if (order.includes('delete')) wants.delete = await sendsDelete(it, 'wave_1');
  if (order.includes('list')) wants.list = await sendsRename(it, 'wave_2', 'moon');
  await mostOpen(it);
  const why = { upload: 'no room', rename: 'first reason', delete: 'second reason' };
  for (const what of order) {
    await (what === 'list' ? stores(it, wants.list) : refuses(it, wants[what], why[what]));
    same(await told(it), [EMOTE_NOTICE[order[0]]], `the first notice keeps its words when the ${what} has failed`);
  }
  await inTurn(it, order.map((what) => EMOTE_NOTICE[what]));
  same([await it.page.evaluate(() => window.mostOpen), await crossSeen(it)], [1, 0], 'the most notices open at once, and the cross');
  await plainAgain(it);
};
const TIMEOUTS = '/api/groups/garden/timeouts';
const NOT_LIFTED = 'timeouts-error-dialog';
const LIFTS = ['pal1', 'pal2'].map((name, i) => [name, ['first reason', 'second reason'][i]]);
const LIFT_NOTICES = LIFTS.map(([name, why]) => [NOT_LIFTED, `lift timeout ${name} ${why} ok`]);
const liftsFail = async (it) => {
  const now = Math.floor(Date.now() / 1000);
  it.at.answers[TIMEOUTS] = { items: LIFTS.map(([name]) => ({ name, avatar: null, until: now + 3000, reason: '', by: 'ann', member: true, created_at: now })), next_cursor: null, total: LIFTS.length };
  await it.press('#manage-tab-timeouts');
  const out = [];
  for (const [i, [name, why]] of LIFTS.entries()) {
    const answer = holdsNext(it);
    await wait(NEXT_TAP_MS);
    await it.press(`#timeouts-lift-${name}`);
    await it.until(() => it.at.sent.length, i + 1, `the lift of ${name} that was sent`);
    out.push([answer, why]);
  }
  await mostOpen(it);
  for (const [answer, why] of out) {
    const came = it.page.waitForResponse((one) => one.request().method() === 'DELETE');
    Object.assign(it.at, { status: 403, trouble: why });
    answer();
    await came;
    await wait(250);
    same(await notices(it), [LIFT_NOTICES[0]], `the first notice keeps its words after ${why}`);
  }
};
for (const [size, how] of [['a phone', {}], ['a computer', { touch: false }]]) {
  add(`timeout notices in turn: ${size}, the lifts of two people fail, the second is told after ok on the first`, { ...how, owner: true }, async (it) => {
    await liftsFail(it);
    for (const [i, one] of LIFT_NOTICES.entries()) {
      await it.until(() => notices(it), [one], `notice ${i + 1}, alone`);
      const [name, why] = LIFTS[i];
      const heard = await it.page.locator(`#${NOT_LIFTED}`).evaluate((box) => [...['aria-labelledby', 'aria-describedby'].map((key) => document.getElementById(box.getAttribute(key))?.textContent), box.contains(document.activeElement)]);
      same(heard, [`lift timeout ${name}`, why, true], `the heading, the reason and the focus of notice ${i + 1}`);
      same(await it.page.locator(`#${NOT_LIFTED}-icon`).count(), 1, 'the large sign');
      if (i > 0) await wait(500);
      await it.press(`#${NOT_LIFTED}-ok`);
    }
    await it.until(() => notices(it), [], 'the notices after the last ok');
    await wait(300);
    same([await notices(it), await it.page.evaluate(() => window.mostOpen), it.at.sent.length], [[], 1, LIFTS.length], 'nothing is told again, the most notices open at once, and what was sent');
  });
}
for (const [size, how] of [['a phone', {}], ['a computer', { touch: false }]])
  add(`timeout notices in turn: ${size}, somebody else lifts the first timeout, its notice closes by itself and the second comes up`, { ...how, owner: true }, async (it) => {
    await liftsFail(it);
    const [[first], [second]] = LIFTS;
    const all = it.at.answers[TIMEOUTS];
    it.at.answers[TIMEOUTS] = { ...all, items: all.items.filter((one) => one.name !== first), total: 1 };
    it.hears({ what: 'timeout', who: first, until: null });
    await it.until(() => notices(it), [LIFT_NOTICES[1]], 'the notices after the first timeout was lifted');
    await wait(500);
    same([await notices(it), await it.page.locator(`#timeouts-lift-${first}`).count(), await it.page.locator(`#timeouts-lift-${second}`).count()], [[LIFT_NOTICES[1]], 0, 1], 'the notice that stays, and the two rows');
    await it.press(`#${NOT_LIFTED}-ok`);
    await it.until(() => notices(it), [], 'the notices after ok');
  });
add('timeout notices in turn: a phone, a second tap on ok leaves the second notice open', { owner: true }, async (it) => {
  await liftsFail(it);
  await wait(NEXT_TAP_MS);
  const { x, y, width, height } = await it.page.locator(`#${NOT_LIFTED}-ok`).boundingBox();
  for (const pause of [120, 700]) {
    await it.page.touchscreen.tap(x + width / 2, y + height / 2);
    await wait(pause);
  }
  same(await notices(it), [LIFT_NOTICES[1]], 'the notices after two quick taps');
});
const LOW_PHONE = { height: 420, emotes: 49 };
for (const last of ['upload', 'rename'])
  add(`an upload and a rename that failed, both out of view: a phone, the ${last}'s notice comes after ok on the first, and each keeps its words`, LOW_PHONE, (it) => failInOrder(it, last === 'upload' ? ['rename', 'upload'] : ['upload', 'rename']));
for (const order of [['list', 'upload'], ['upload', 'list'], ['rename', 'delete'], ['rename', 'list', 'upload'], ['upload', 'list', 'delete'], ['list', 'upload', 'rename', 'delete']])
  add(`emote notices in turn: a phone, ${order.join(', then ')}, each after ok on the one before`, LOW_PHONE, (it) => failInOrder(it, order));
add('emote notices in turn: a computer, rename, then list, then upload, each after ok on the one before', { ...LOW_PHONE, touch: false }, (it) => failInOrder(it, ['rename', 'list', 'upload']));
const behindOne = async (it, meanwhile, then) => {
  await gridStands(it);
  const first = await sendsDelete(it, 'wave_1');
  const go = await meanwhile();
  await watchesCross(it);
  await toTop(it);
  await refuses(it, first, 'second reason');
  await go();
  await inTurn(it, [EMOTE_NOTICE.delete, ...then]);
};
add('emote notices in turn: a phone, a rename and then a delete of one emote wait, only the delete is told', LOW_PHONE, (it) =>
  behindOne(
    it,
    async () => {
      const [rename, gone] = [await sendsRename(it, 'wave_0', 'sun'), await sendsDelete(it, 'wave_0')];
      return async () => {
        await refuses(it, rename, 'first reason');
        await refuses(it, gone, 'third reason');
      };
    },
    [[CHANGE_FAILED, 'delete emote wave_0 third reason ok']]
  )
);
const twoNotices = {
  emote: async (it) => {
    if (!(await it.page.locator(PLUS).count())) await gridStands(it);
    await toTop(it);
    const wants = [await sendsRename(it, 'wave_0', 'sun'), await sendsDelete(it, 'wave_1')];
    for (const [i, why] of ['first reason', 'second reason'].entries()) await refuses(it, wants[i], why);
    return [EMOTE_NOTICE.rename, EMOTE_NOTICE.delete];
  },
  timeout: async (it) => {
    it.at.sent.length = 0;
    await liftsFail(it);
    return LIFT_NOTICES;
  }
};
const NO_DOUBLE_MS = 480;
const PUSHES = {
  'a click': ['pointerdown', (it, spot) => it.page.mouse.click(...spot)],
  enter: ['keydown', (it) => it.page.keyboard.press('Enter')],
  space: ['keydown', (it) => it.page.keyboard.press('Space')]
};
const CLOSERS = { ok: 'ok', 'the x': 'close' };
const closer = (it, on) => it.page.locator(`dialog[open][id$=error-dialog] [id$=-${CLOSERS[on]}]`);
const atCloser = async (it, on) => {
  if (on !== 'ok') await closer(it, on).focus();
  same(await closer(it, on).evaluate((one) => one === document.activeElement), true, `${on} has the focus`);
};
const pushTwice = async (it, on, [heard, push], ms) => {
  await wait(NEXT_TAP_MS);
  const { x, y, width, height } = await closer(it, on).boundingBox();
  if (heard === 'keydown') await atCloser(it, on);
  await it.page.evaluate((type) => {
    window.pushedAt = [];
    window.addEventListener(type, (e) => window.pushedAt.push(e.timeStamp), true);
  }, heard);
  const spot = [x + width / 2, y + height / 2];
  await push(it, spot);
  await it.page.waitForFunction((after) => performance.now() - window.pushedAt[0] >= after, ms, { polling: 5 });
  await push(it, spot);
  await wait(NEXT_TAP_MS);
  return it.page.evaluate(() => window.pushedAt[1] - window.pushedAt[0]);
};
for (const on of Object.keys(CLOSERS))
  for (const [what, size] of [['emote', { ...LOW_PHONE, touch: false }], ['timeout', { owner: true, touch: false }]]) {
    for (const [by, push] of Object.entries(PUSHES))
      add(`${what} notices in turn: a computer, ${by} on ${on} and another 10, 125 and 410 ms later leave the second notice open, 710 ms later closes it`, size, async (it) => {
        for (const ms of [10, 125, 410, 710])
          for (let tries = 1; ; tries += 1) {
            const [, second] = await twoNotices[what](it);
            const gap = await pushTwice(it, on, push, ms);
            const left = await notices(it);
            if (left.length) await closer(it, on).click();
            await it.until(() => notices(it), [], 'no notice is left');
            if (ms < NO_DOUBLE_MS && gap >= NO_DOUBLE_MS && tries < 6) continue;
            same(left, ms < NO_DOUBLE_MS ? [second] : [], `the notices after two presses ${Math.round(gap)} ms apart`);
            break;
          }
      });
    add(`${what} notices in turn: a computer, enter held on ${on} closes one notice`, size, async (it) => {
      const [, second] = await twoNotices[what](it);
      await wait(NEXT_TAP_MS);
      await atCloser(it, on);
      const sent = it.at.sent.length;
      for (let i = 0; i < 20; i += 1) {
        await it.page.keyboard.down('Enter');
        await wait(40);
      }
      await it.page.keyboard.up('Enter');
      await wait(300);
      same([await notices(it), it.at.sent.slice(sent).filter((one) => one.includes('/groups/garden/'))], [[second], []], 'the notices after enter was held, and what it sent');
      await wait(NEXT_TAP_MS);
      await it.page.keyboard.press('Enter');
      await it.until(() => notices(it), [], 'the notices after another enter');
    });
  }
add('emote notices in turn: a phone, the open words fail again while a delete of that emote waits, the delete is told after ok', LOW_PHONE, async (it) => {
  await gridStands(it);
  const [one, gone, two] = [await sendsRename(it, 'wave_0', 'sun'), await sendsDelete(it, 'wave_0'), await sendsRename(it, 'wave_0', 'moon')];
  await toTop(it);
  await refuses(it, one, 'first reason');
  await refuses(it, gone, 'third reason');
  await refuses(it, two, 'first reason');
  await inTurn(it, [EMOTE_NOTICE.rename, [CHANGE_FAILED, 'delete emote wave_0 third reason ok']]);
});
add('emote notices in turn: a phone, a name refused three times, the open sentence comes again and the one that waits stays', { emotes: 2 }, async (it) => {
  await it.press(FAIL[0]);
  for (const step of ['[data-emote=wave_0]', '#emote-view-rename']) await it.press(step);
  const field = it.page.locator('#emote-rename-form input');
  const taken = [CHANGE_FAILED, 'that name is taken in this group ok'];
  for (const name of ['wave_1', 'w', 'wave_1']) {
    await field.fill(name);
    await field.press('Enter');
    await wait(250);
    same((await told(it)).filter(([id]) => id === CHANGE_FAILED), [taken], `the notice when ${name} is refused`);
  }
  await it.press(`#${CHANGE_FAILED}-ok`);
  await it.until(() => told(it), [[CHANGE_FAILED, 'a name is 2 to 32 of a-z 0-9 _ ok']], 'the notice after ok');
  await wait(500);
  await it.press(`#${CHANGE_FAILED}-ok`);
  await it.until(() => told(it), [], 'the notices after the last ok');
});
add('emote notices in turn: a phone, a rename of one emote and a delete of another wait, both are told', LOW_PHONE, (it) =>
  behindOne(
    it,
    async () => {
      const [rename, gone] = [await sendsRename(it, 'wave_0', 'sun'), await sendsDelete(it, 'wave_2')];
      return async () => {
        await refuses(it, rename, 'first reason');
        await refuses(it, gone, 'third reason');
      };
    },
    [EMOTE_NOTICE.rename, [CHANGE_FAILED, 'delete emote wave_2 third reason ok']]
  )
);
add('emote notices in turn: a phone, the list cannot be read twice while a notice is up, the newer words are told once', LOW_PHONE, (it) =>
  behindOne(
    it,
    async () => {
      const [one, two] = [await sendsRename(it, 'wave_0', 'sun'), await sendsRename(it, 'wave_2', 'moon')];
      return async () => {
        await stores(it, one);
        await stores(it, two, 503);
      };
    },
    [[CHANGE_FAILED, `emotes ${LOST} ok`]]
  )
);
add('emote notices in turn: a phone, two uploads fail while a notice is up, the newer words are told once', LOW_PHONE, (it) =>
  behindOne(
    it,
    async () => {
      const one = await startsUpload(it);
      return async () => {
        await refuses(it, one, 'no room');
        it.at.sent.length = 0;
        const two = await startsUpload(it, { name: 'bud' });
        same(await told(it), [EMOTE_NOTICE.delete], 'the first notice while the next picture is sent');
        await refuses(it, two, 'too big');
      };
    },
    [[NOT_SENT, 'upload emote bud too big ok']]
  )
);
add('emote notices in turn: a phone, the plus in view at ok, the list stands there only when nothing waits behind it', LOW_PHONE, async (it) => {
  await gridStands(it);
  const list = await sendsRename(it, 'wave_2', 'moon');
  const gone = await sendsDelete(it, 'wave_1');
  const rename = await sendsRename(it, 'wave_0', 'sun');
  await watchesCross(it);
  await refuses(it, rename, 'first reason');
  await stores(it, list);
  await refuses(it, gone, 'second reason');
  await pane(it, () => document.getElementById('emote-add').scrollIntoView({ block: 'center' }));
  await inTurn(it, [EMOTE_NOTICE.rename, EMOTE_NOTICE.list, EMOTE_NOTICE.delete]);
  await plainAgain(it);
});
add("emote notices in turn: a phone, a new name saved for another emote leaves the notice that is up, the list's comes after ok", LOW_PHONE, async (it) => {
  await gridStands(it);
  await toTop(it);
  const rename = await sendsRename(it, 'wave_0', 'sun');
  for (const step of ['[data-emote=wave_1]', '#emote-view-rename']) await it.press(step);
  await it.page.locator('#emote-rename-form input').fill('leaf');
  await refuses(it, rename, 'first reason');
  const answer = holdsNext(it);
  await it.page.keyboard.press('Enter');
  await it.until(() => presses(it, 'PATCH'), 2, 'the renames that were sent');
  await stores(it, answer);
  await inTurn(it, [EMOTE_NOTICE.rename, EMOTE_NOTICE.list]);
});
for (const [size, how] of [LOW_ENDS[0], LOW_ENDS[4]])
  add(`emote notices in turn: ${size}, a new name is typed while the upload's notice waits behind a rename's`, { ...how, emotes: 49 }, async (it) => {
    await gridStands(it);
    const upload = await startsUpload(it);
    await toTop(it);
    const rename = await sendsRename(it, 'wave_0', 'sun');
    for (const step of ['[data-emote=wave_1]', '#emote-view-rename']) await it.press(step);
    const field = it.page.locator('#emote-rename-form input');
    await field.fill('l');
    const stands = async (typed, all, when) =>
      same([await field.inputValue(), await field.evaluate((one) => one === document.activeElement), (await told(it)).filter(([id]) => id.endsWith('error-dialog'))], [typed, true, all], when);
    await refuses(it, rename, 'first reason');
    await it.page.keyboard.type('e');
    await stands('le', [EMOTE_NOTICE.rename], 'the field and the notice of the rename');
    await refuses(it, upload, 'no room');
    await it.page.keyboard.type('a');
    await stands('lea', [EMOTE_NOTICE.rename], 'the field and the notices when the upload has failed');
    await it.press(`#${CHANGE_FAILED}-ok`);
    await it.until(() => told(it), [EMOTE_NOTICE.upload], 'the notice of the upload after ok');
    same(await field.inputValue(), 'lea', 'the field after ok');
    await wait(500);
    await okNotSent(it);
    same([await field.inputValue(), await told(it)], ['lea', []], 'the field after the last ok');
  });
for (const [size, how] of [LOW_ENDS[0], LOW_ENDS[4]]) {
  add(`an upload that failed while a new name is typed: ${size}, the notice comes beside the field and the letters go on`, { ...how, emotes: 49 }, async (it) => {
    await gridStands(it);
    const answer = await startsUpload(it);
    await watchesCross(it);
    await toTop(it);
    for (const step of ['[data-emote=wave_0]', '#emote-view-rename']) await it.press(step);
    const field = it.page.locator('#emote-rename-form input');
    await field.fill('su');
    answer();
    await it.page.locator(`#${NOT_SENT}`).waitFor();
    await it.page.keyboard.type('n');
    same([await field.inputValue(), await field.evaluate((one) => one === document.activeElement)], ['sun', true], 'the field while the notice stands');
    same((await notices(it)).find(([id]) => id === NOT_SENT)?.[1], 'upload emote wave server trouble ok', 'the notice');
    await okNotSent(it);
    same([await field.inputValue(), await crossSeen(it)], ['sun', 0], 'the field after ok');
  });
  add(`an upload that failed with an emote's window open: ${size}, out of view the notice comes over it, in view the cross stands behind it as ever`, { ...how, emotes: 49 }, async (it) => {
    const windows = async () => (await notices(it)).map(([id]) => id);
    await gridStands(it);
    const first = await startsUpload(it);
    await watchesCross(it);
    await toTop(it);
    await it.press('[data-emote=wave_0]');
    first();
    await it.until(windows, ['emote-view', NOT_SENT], 'the notice over the window');
    await okNotSent(it);
    same(await windows(), ['emote-view'], 'the window after ok');
    await it.press('#emote-view-close');
    await it.page.locator('#emote-view').waitFor({ state: 'detached' });
    it.at.sent.length = 0;
    const second = await startsUpload(it);
    await it.page.locator(PLUS).scrollIntoViewIfNeeded();
    await it.press('[data-emote=wave_48]');
    second();
    await it.page.locator('#manage-emotes [data-upload-phase=fail] [role=img]').waitFor({ state: 'attached' });
    await wait(500);
    same(await windows(), ['emote-view'], 'the window alone');
  });
}

const UNDER = {
  'an emote': ['[data-emote=wave_1]', false],
  'the plus': ['#emote-add', true],
  'the cross of an upload': ['#manage-emotes [data-upload-phase=fail] [role=img]', true]
};
for (const [what, [target, picks]] of Object.entries(UNDER))
  add(`a long sentence for an emote: a phone, a tap on ${what} does what it does`, {}, async (it) => {
    it.at.trouble = LONG_WORDS;
    if (what === 'the cross of an upload') {
      await it.press('#manage-tab-emotes');
      await it.page.locator('#emote-file').setInputFiles({ name: 'leaf.png', mimeType: 'image/png', buffer: PICTURE });
      await it.press('#crop-use:not([disabled])');
    } else for (const step of FAIL) await it.press(step);
    const label = it.page.locator('#emote-add-why');
    await label.waitFor({ timeout: 8000 });
    await wraps(it, await label.innerText());
    const asked = picks ? it.page.waitForEvent('filechooser') : it.page.locator('#emote-view[data-emote=wave_1]').waitFor();
    await Promise.all([asked, it.press(target)]);
    if (!picks) same(await label.count(), 0, 'the words after the tap');
  });

const LEAF = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#3fb950"/></svg>';
const toTiles = async (it) => {
  await it.context.route(/\/api\/.*0000-4000-8000-/, (route) => (route.request().method() === 'GET' ? route.fulfill({ contentType: 'image/svg+xml', body: LEAF }) : route.fallback()));
  await it.press('#manage-tab-emotes');
  await it.page.waitForFunction(() => {
    const all = [...document.querySelectorAll('#emote-grid img')];
    return all.length && all.every((one) => one.complete && one.naturalWidth && one.getBoundingClientRect().width > 5);
  });
  await it.page.evaluate(() => {
    const hits = (tile) => {
      const bar = tile.querySelector('[aria-hidden]');
      const { left, top, width, height } = bar.getBoundingClientRect();
      const count = [0.03, 0.5, 0.97].filter((x) => bar.contains(document.elementFromPoint(left + width * x, top + height / 2))).length;
      return count === 3 ? true : count && `${count} of 3 places`;
    };
    window.barShown = (tile) => {
      if (!tile.querySelector('[aria-hidden]').checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      if (!document.querySelector('#emote-view')) return hits(tile) || false;
      const top = document.createElement('dialog');
      top.style.cssText = `padding: 0; border: 0; max-width: none; width: ${tile.getBoundingClientRect().width}px`;
      top.append(tile.cloneNode(true));
      document.body.append(top);
      top.showModal();
      const shown = hits(top.firstChild) || false;
      top.remove();
      return shown;
    };
  });
  await it.page.mouse.move(2, 2);
};
const SPOTS = [[0.5, 0.05], [0.05, 0.5], [0.95, 0.5], [0.5, 0.95], [0.2, 0.8], [0.8, 0.8], [0.5, 0.5]];
const tiles = (it) =>
  it.page.evaluate((spots) =>
    [...document.querySelectorAll('[data-emote-slot=emote]')].map((tile) => {
      const [bar, picture] = [tile.querySelector('[aria-hidden]'), tile.querySelector('img')];
      const { left, top, width, height } = picture.getBoundingClientRect();
      const covered = spots.filter(([x, y]) => document.elementFromPoint(left + width * x, top + height * y) !== picture);
      const shown = window.barShown(tile);
      return { bar: shown, covered, says: tile.getAttribute('aria-label'), share: shown && Math.round((1000 * bar.getBoundingClientRect().height) / tile.getBoundingClientRect().height) / 1000 };
    }), SPOTS);
const margins = async (it, bare, what) => {
  const off = await it.page.evaluate((bare) =>
    [...document.querySelectorAll('[data-emote-slot=emote]')].flatMap((tile) => {
      const [out, picture] = [tile, tile.querySelector('img')].map((one) => one.getBoundingClientRect());
      const line = parseFloat(getComputedStyle(tile).borderTopWidth);
      const want = bare ? out.width / 12 : parseFloat(getComputedStyle(document.documentElement).fontSize) / 2;
      return [picture.left - out.left, picture.top - out.top, out.right - picture.right, out.bottom - picture.bottom].map((gap) => gap - line).filter((gap) => Math.abs(gap - want) > 0.1).map((gap) => `${gap}, not ${want}`);
    }), bare);
  same(off, [], `the margins of the pictures, ${bare ? 'a twelfth of the tile' : 'half a rem'}, ${what}`);
};
const allBare = async (it, what) => {
  await it.until(() => tiles(it), [0, 1].map((i) => ({ bar: false, covered: [], says: `:wave_${i}:`, share: false })), what);
  await margins(it, true, what);
};
const allBarred = async (it, what) => {
  await it.until(async () => (await tiles(it)).map(({ bar, says }) => [bar, says]), [0, 1].map((i) => [true, `:wave_${i}:`]), what);
  for (const { share } of await tiles(it)) same(share > 0.1 && share <= 0.25, true, `the bar covers a quarter or less, ${share}, ${what}`);
  await margins(it, false, what);
};
const FIRST = '[data-emote=wave_0]';
const first = (it) =>
  it.page.locator(`button${FIRST}`).evaluate((tile) => {
    const blue = document.createElement('i');
    blue.className = 'border-primaryBlue';
    tile.parentElement.append(blue);
    const want = getComputedStyle(blue).borderTopColor;
    blue.remove();
    return [window.barShown(tile), getComputedStyle(tile).borderTopColor === want];
  });
const opens = async (it, bar) => {
  await it.press(`button${FIRST}`);
  await it.page.locator('#emote-view[open]').waitFor();
  same((await it.page.locator('#emote-view-name').innerText()).trim(), ':wave_0:', 'the name in the window');
  await it.until(() => first(it), [bar, true], 'the bar and the blue border of the open tile');
  await it.press('#emote-view-close');
  await it.page.locator('#emote-view').waitFor({ state: 'detached' });
  await it.page.mouse.move(2, 2);
};
const TURNS = { 80: [490, 491], 90: [545, 546], 100: [599, 600], 110: [654, 655], 125: [736, 738] };
for (const [text, [small, large]] of Object.entries(TURNS))
  add(`the name bar of an emote: text ${text}, no bar up to ${small} wide where it is over a quarter of the tile, a bar from ${large}`, { width: 320, height: 700, text: Number(text) }, async (it) => {
    await toTiles(it);
    for (const width of [320, 390, small]) {
      await it.page.setViewportSize({ width, height: 700 });
      await allBare(it, `the tiles at ${width}`);
      if (width !== small) await opens(it, false);
    }
    await it.page.setViewportSize({ width: large, height: 700 });
    await allBarred(it, `at ${large}`);
    if (text === '100') same((await tiles(it))[0].share, 0.25, 'the bar is a quarter exactly');
    await opens(it, true);
  });
const walks = async (it, bar, rest) => {
  await toTiles(it);
  await it.until(() => first(it), [rest, false], 'at rest');
  await margins(it, !bar, 'at rest');
  await it.page.locator(`button${FIRST}`).hover();
  await it.until(() => first(it), [bar, true], 'under a mouse');
  await it.page.mouse.move(2, 2);
  await it.until(() => first(it), [rest, false], 'when the mouse has left');
  const on = () => it.page.evaluate(() => document.activeElement?.dataset.emote);
  for (let i = 0; i < 40 && (await on()) !== 'wave_0'; i += 1) await it.page.keyboard.press(it.context.browser().browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab');
  same(await on(), 'wave_0', 'where tab came to');
  await it.until(() => first(it), [bar, true], 'with the focus of the keyboard');
  await opens(it, bar);
};
for (const [size, how, bar, rest] of [
  ['a narrow window with a mouse', { width: 390 }, false, false],
  ['a computer, text 125', { text: 125 }, false, false],
  ['a computer', {}, true, false],
  ['a window with a mouse where the bar is a quarter exactly', { width: 600 }, true, true]
])
  add(`the name bar of an emote: ${size}, ${bar ? 'the bar as ever' : 'no bar'} at rest, under a mouse, with focus and open`, { touch: false, ...how }, (it) => walks(it, bar, rest));
add('the name bar of an emote: a touch tablet, the bar stands', { width: 1024, height: 768 }, async (it) => {
  await toTiles(it);
  await allBarred(it, 'at rest');
  await opens(it, true);
});

const NEXT = '00000000-0000-4000-8000-000000000002';
const THIRD = '00000000-0000-4000-8000-000000000003';
const PLACED_AT = `(() => {
  const place = (left, top, right, bottom) => {
    const grid = document.getElementById('emote-grid').getBoundingClientRect();
    return [left - grid.left, top - grid.top, right - grid.left, bottom - grid.top].map((n) => Math.round(n * 1000) / 1000);
  };
  const drawn = (picture) => {
    if (!picture?.complete || !picture.naturalWidth) return null;
    const { left, top, right, bottom } = picture.getBoundingClientRect();
    const look = getComputedStyle(picture);
    return {
      at: place(left + parseFloat(look.paddingLeft), top + parseFloat(look.paddingTop), right - parseFloat(look.paddingRight), bottom - parseFloat(look.paddingBottom)),
      corners: [look.borderTopLeftRadius, look.borderTopRightRadius, look.borderBottomRightRadius, look.borderBottomLeftRadius].join(' ') + (parseFloat(look.paddingTop) ? ' off the picture' : ''),
      shape: picture.naturalWidth / picture.naturalHeight
    };
  };
  window.previewDrawn = () => drawn(document.querySelector('#manage-emotes [data-upload] img'));
  window.emoteDrawn = (id) => drawn(document.querySelector('[data-emote-id="' + id + '"] img'));
  window.watchPreview = (id) => {
    window.previewSeen = {};
    const look = () => {
      const now = window.previewDrawn();
      const phase = document.querySelector('#manage-emotes [data-upload]')?.dataset.uploadPhase;
      const fades = document.querySelector('#manage-emotes [data-upload] > .opacity-0');
      if (now) (window.previewSeen[phase === 'ok' && fades ? 'fading' : phase] ??= new Set()).add(JSON.stringify(now));
      if (!window.emoteDrawn(id)) requestAnimationFrame(look);
    };
    look();
  };
})()`;
const near = (now, want) => Boolean(now && want) && now.at.every((n, i) => Math.abs(n - want.at[i]) <= 0.005);
for (const [text, widths] of [[100, [320, 599, 600, 740]], [125, [320, 736, 738, 760]], [90, [545, 546]]])
  add(`the picture of an upload stands where the emote will stand, with its corners: text ${text}, at ${widths.join(', ')} wide`, { width: widths[0], height: 700, text }, async (it) => {
    await toTiles(it);
    await it.page.evaluate(PLACED_AT);
    const wrong = [];
    const against = (what, width, now, emote) => {
      if (!near(now, emote)) wrong.push(`${what}, ${width}: ${now?.at}, the emote ${emote?.at}`);
      if (now?.corners !== emote?.corners) wrong.push(`${what}, ${width}: corners ${now?.corners}, the emote ${emote?.corners}`);
      if (now?.shape !== 1) wrong.push(`${what}, ${width}: ${now?.shape} times as wide as high`);
    };
    const pick = async (phase, name = 'leaf') => {
      await it.page.locator('#emote-file').setInputFiles({ name: `${name}.png`, mimeType: 'image/png', buffer: PICTURE });
      await it.press('#crop-use:not([disabled])');
      await it.page.locator(`#manage-emotes [data-upload-phase=${phase}] img`).waitFor();
      await it.page.locator('#crop').waitFor({ state: 'hidden' });
    };
    const wide = async (width) => {
      await it.page.setViewportSize({ width, height: 700 });
      await it.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    };
    const everywhere = async (read) => {
      const all = {};
      for (const width of widths) {
        await wide(width);
        all[width] = await it.page.evaluate(read);
      }
      return all;
    };
    const held = () => {
      let answer;
      it.at.held = new Promise((done) => (answer = done));
      return answer;
    };
    const arrives = async (answer, id, width) => {
      await wide(width);
      it.at.answers['/api/groups/garden/emotes'].emotes.push({ id, name: id === NEXT ? 'leaf' : 'bud', by: 'ann' });
      await it.page.evaluate((next) => window.watchPreview(next), id);
      answer();
      await it.page.waitForFunction((next) => window.emoteDrawn(next), id);
      const emote = await it.page.evaluate((next) => window.emoteDrawn(next), id);
      const seen = await it.page.evaluate(() => Object.fromEntries(Object.entries(window.previewSeen).map(([phase, all]) => [phase, [...all].map((one) => JSON.parse(one))])));
      for (const [phase, what] of [['ok', 'that is done'], ['fading', 'that fades']]) for (const now of seen[phase] ?? [null]) against(what, width, now, emote);
    };
    await pick('fail');
    const failed = await everywhere('previewDrawn()');
    it.at.trouble = '';
    const first = held();
    await pick('up');
    const going = await everywhere('previewDrawn()');
    await arrives(first, NEXT, widths[0]);
    const emote = await everywhere(`emoteDrawn('${NEXT}')`);
    for (const width of widths) {
      against('that failed', width, failed[width], emote[width]);
      against('on its way', width, going[width], emote[width]);
    }
    const second = held();
    await pick('up', 'bud');
    await arrives(second, THIRD, widths.at(-1));
    same(wrong, [], 'the picture of an upload against the emote');
  });

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const jobs = CASES.filter(([name]) => ONLY.test(name));
    if (!jobs.length) failed += 1;
    const browser = await playwright[engine].launch();
    try {
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, size, run] = job;
            let it;
            try {
              it = await open(browser, size);
              await run(it);
              console.log(`PASS  ${engine}: ${name}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${engine}: ${name}: ${e.message.split('\n')[0]}`);
              if (process.env.SHOTS) await it?.page.screenshot({ path: `${process.env.SHOTS}/${engine} ${name}.png` });
            } finally {
              await it?.context.close();
            }
          }
        })
      );
    } finally {
      await browser.close();
    }
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
