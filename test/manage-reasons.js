const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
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
const HELPER = { ...NONE, channels: true, roles: true, emotes: true };

function site({ owner = false, full = false, locked = false, maker = false, emotes = 2 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const text = (name, uid, home = false) => ({ name, uid, home, can_delete: !home, can_edit: !home || !maker, about: '', cooldown: 0, hidden: false });
  const voice = (name, uid) => ({ ...text(name, uid), kind: 'voice', user_limit: 0 });
  const channels = [text('general', 'u1', true), text('music', 'u2'), text(LONG, 'u3'), text(WIDE, 'u4'), text(WIDE.slice(4), 'u5'), ...(full ? Array.from({ length: 17 }, (_, i) => text(`bed-${i}`, `b${i}`)) : []), ...Array.from({ length: full ? 4 : 1 }, (_, i) => voice(`talk-${i}`, `v${i}`))];
  const role = (id, name, color, perms, position) => ({ id, name, color, perms, channels: [], cooldown: 0, position });
  const changed = locked ? now : YEARS_AGO;
  const group = { name: 'garden', slug: 'garden', title: 'garden', tag: 100, badge: 'GR', color: '#3fb950', text_color: null, about: 'a place to talk', icon: null, banner: null, members: 2, mine: true, made_by: 'pal1', created_at: 1, score: 1, muted: [], public: true, renamed_at: changed, badge_changed_at: changed, channels };
  const member = (name, isOwner) => ({ name, owner: isOwner, avatar: null, joined: 1700000000000, roles: [], timeout: null });
  const room = { ...group, owner, owner_role: 'owner', perms: owner ? ALL : maker ? NONE : HELPER, roles: [role('r1', 'readers', '#f2cc60', NONE, 1), role('r2', 'keepers', '#58a6ff', { ...NONE, ban: true }, 2)], favorite: false, tab_title: null, pins: {}, voice: {}, roster: [member('ann', owner), member('pal1', !owner)], roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
  const answers = {
    '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true },
    '/api/config/turnstile': { enabled: false, siteKey: null },
    '/api/groups': [group],
    '/api/groups/garden': room,
    '/api/groups/garden/messages': { general: [] },
    '/api/groups/garden/join-requests': [],
    '/api/groups/garden/emotes': { emotes: Array.from({ length: emotes }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, name: `wave_${i}`, by: 'ann' })), max: 50, manage: true },
    '/api/notifications': { settings: {}, items: [] },
    '/api/following': [],
    '/api/dms': []
  };
  return { answers, sent: [], trouble: 'server trouble' };
}

async function open(browser, { touch = true, width = touch ? 390 : 1280, height = touch ? 844 : 800, text = 100, ...room }) {
  const at = site(room);
  const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((size) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.textSize', String(size));
  }, text);
  await context.routeWebSocket(/.*/, () => undefined);
  const { host } = new URL(BASE);
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const method = route.request().method();
    const { pathname } = new URL(route.request().url());
    if (method !== 'GET' && pathname !== '/api/errors') at.sent.push(`${method} ${pathname}`);
    const [status, body] = method === 'GET' ? (pathname in at.answers ? [200, at.answers[pathname]] : [404, null]) : [500, { error: at.trouble }];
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
        .filter((one) => !one.closest('[role=tooltip]') && !one.matches('[id$=-why], :has(> [id$=-why])'))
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
  return { at, context, page, press, words, until, places, whole };
}

const CHANNEL = (name) => ['#manage-tab-channels', `#channel-open-${name}`];
const CASES = [];
const add = (name, size, run) => CASES.push([name, size, run]);

const clear = (page, label) =>
  page.evaluate((id) => {
    const why = document.getElementById(id).getBoundingClientRect();
    return [...document.querySelectorAll('#group-manage button, #group-manage input')]
      .filter((one) => one.checkVisibility())
      .filter((one) => {
        const { left, right, top, bottom } = one.getBoundingClientRect();
        return Math.min(right, why.right) - Math.max(left, why.left) > 1 && Math.min(bottom, why.bottom) - Math.max(top, why.top) > 1;
      })
      .map((one) => one.id || one.textContent);
  }, label);
const TOUCHED = [['a phone', {}], ['320 wide', { width: 320, height: 700 }], ['text 125', { text: 125 }], ['320 wide, text 125', { width: 320, height: 700, text: 125 }], ['a touch tablet', { width: 1024, height: 768 }]];
const stands = async (it, label, reason, crowded) => {
  const seen = () => it.page.locator(label).evaluateAll((all) => all.filter((one) => one.checkVisibility()).map((one) => one.innerText));
  await it.until(seen, [reason], 'the words, without a touch');
  same([await it.whole(label), crowded ? [] : await clear(it.page, label.slice(1))], [true, []], 'the words are whole and cover nothing to press');
  same(await it.page.locator(label).evaluate((one) => one.closest('[aria-hidden=true]') !== null), true, 'the label is not read a second time');
  const onTop = await it.page.locator(label).evaluate((one) => {
    one.style.pointerEvents = 'auto';
    const { left, right, top, bottom } = one.getBoundingClientRect();
    const all = [left + 12, (left + right) / 2, right - 12].flatMap((x) => [top + 4, bottom - 4].map((y) => document.elementFromPoint(x, y) === one));
    one.style.pointerEvents = '';
    return all.every(Boolean);
  });
  same(onTop, true, 'nothing is drawn over the words');
  const before = await it.places();
  await it.page.addStyleTag({ content: `:has(> ${label}) { display: none !important; }` });
  same(await seen(), [], 'the words are taken out');
  same((await it.places()) === before, true, 'everything stands where it stands without the words');
};
const hidden = async (it, label) => same(await it.page.locator(label).evaluateAll((all) => all.filter((one) => one.checkVisibility()).length), 0, 'labels on a computer');
const NAMES = { nothing: ['', 'bad name: use letters, digits, _ and -'], 'a reserved word': ['around', 'reserved name: #around is a reserved word'], 'a wide name that is taken': [WIDE, `name taken: there is a #${WIDE} already`], 'a shorter wide name that is taken': [WIDE.slice(4), `name taken: there is a #${WIDE.slice(4)} already`], 'a long name that is taken': [LONG, `name taken: there is a #${LONG} already`] };
for (const [name, [typed, reason]] of Object.entries(NAMES)) {
  const enter = async (it) => {
    for (const step of CHANNEL('music')) await it.press(step);
    await it.page.locator('#channel-name').fill(typed);
  };
  for (const [size, how] of TOUCHED)
    add(`a channel called ${name}: ${size}, the words stand while the mark is there`, how, async (it) => {
      await enter(it);
      await stands(it, '#channel-name-why', reason, name.endsWith('taken') && size === '320 wide, text 125');
      await it.page.locator('#channel-name').fill('music');
      same([await it.page.locator('#channel-name-why').count(), it.at.sent], [0, []], 'the label of a good name and what was sent');
    });
  add(`a channel called ${name}: a phone, a person who may only change their own channel`, { maker: true }, async (it) => {
    await enter(it);
    await stands(it, '#channel-name-why', reason);
  });
  add(`a channel called ${name}: a computer has the tooltip alone`, { touch: false }, async (it) => {
    await enter(it);
    await wait(200);
    await hidden(it, '#channel-name-why');
    same(await it.words(), [], 'the words at rest');
    await it.page.locator('#channel-name ~ span svg').last().hover();
    await it.until(it.words, [reason], 'the tooltip');
    same(await it.page.evaluate(() => document.getElementById(document.getElementById('channel-name').getAttribute('aria-describedby')).textContent), reason, 'what a screen reader hears');
  });
}
const FAIL = ['#manage-tab-emotes', '[data-emote=wave_0]', '#emote-view-delete', '#emote-delete-confirm button:has-text("delete")'];
const PLACED = { 'in the third column': 2, 'in the last column': 4, 'in the last place of all': 49 };
for (const [where, emotes] of Object.entries(PLACED)) {
  for (const [size, how] of TOUCHED)
    add(`an emote that failed, the plus ${where}: ${size}, the words stand while the mark is there`, { ...how, emotes }, async (it) => {
      for (const step of FAIL) await it.press(step);
      await it.page.locator('#emote-add').scrollIntoViewIfNeeded();
      await it.page.locator('#emote-add-why').scrollIntoViewIfNeeded();
      await stands(it, '#emote-add-why', 'server trouble');
      same(await it.page.locator('#emote-add').getAttribute('aria-label'), 'add emote: server trouble', 'what a screen reader hears');
    });
  add(`an emote that failed, the plus ${where}: a computer has the tooltip alone`, { touch: false, emotes }, async (it) => {
    for (const step of FAIL) await it.press(step);
    await it.page.locator('#emote-add[aria-label*="server trouble"]').waitFor();
    await hidden(it, '#emote-add-why');
    await it.page.locator('#emote-add').hover();
    await it.until(it.words, ['server trouble'], 'the tooltip');
  });
}

const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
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
