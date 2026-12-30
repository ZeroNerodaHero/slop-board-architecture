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
  const channels = [text('general', 'u1', true), text('music', 'u2'), text(LONG, 'u3'), text(WIDE, 'u4'), ...(full ? Array.from({ length: 17 }, (_, i) => text(`bed-${i}`, `b${i}`)) : []), ...Array.from({ length: full ? 4 : 1 }, (_, i) => voice(`talk-${i}`, `v${i}`))];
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
    const [status, body] = method === 'GET' ? (pathname in at.answers ? [200, at.answers[pathname]] : [404, null]) : at.trouble ? [500, { error: at.trouble }] : [200, {}];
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
  return { at, context, page, press, words, until, places, whole };
}

const CHANNEL = (name) => ['#manage-tab-channels', `#channel-open-${name}`];
const CASES = [];
const add = (name, size, run) => CASES.push([name, size, run]);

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
    return { over, lines: new Set(rows(why).map((one) => Math.round(one.top))).size, cut: letters > room + 0.02 };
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
  const before = await it.places();
  const style = await it.page.addStyleTag({ content: `:has(> ${label}) { display: none !important; }` });
  same(await seen(), [], 'the words are taken out');
  same((await it.places()) === before, true, 'everything stands where it stands without the words');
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
for (const [where, emotes] of Object.entries(PLACED)) {
  for (const [size, how] of [...TOUCHED, LOW])
    add(`an emote that failed, the plus ${where}: ${size}, the words stand while the mark is there`, { ...how, emotes }, async (it) => {
      for (const step of FAIL) await it.press(step);
      await it.page.locator('#emote-add').scrollIntoViewIfNeeded();
      await it.page.locator('#emote-add-why').scrollIntoViewIfNeeded();
      await stands(it, '#emote-add-why', 'server trouble');
      same(await clearOfEmotes(it), true, 'the words lie over no emote and not over the plus');
      const [ink, plain] = await it.page.evaluate(() => ['emote-add-why', 'group-manage-title'].map((id) => getComputedStyle(document.getElementById(id)).color));
      same(ink, plain, 'the colour of the words');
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
for (const [where, emotes] of [['in the first row', 2], ['in the last place of all', 49]])
  add(`an emote that failed, the plus ${where}: a narrow window with a mouse, the label gives way to the tooltip`, { touch: false, width: 600, emotes }, async (it) => {
    for (const step of FAIL) await it.press(step);
    await it.page.mouse.move(2, 2);
    await it.page.locator('#emote-add-why').scrollIntoViewIfNeeded();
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
const CUT = [['in the last column', 4, TOUCHED.slice(0, 4)], ['in the first column', 5, [SMALL]], ['in a middle row', 22, [SMALL, LOW_SMALL]], ['in the last place of all', 49, TOUCHED.slice(0, 4)]];
for (const [where, emotes, sizes] of CUT)
  for (const [size, how] of sizes)
    add(`a long sentence for an emote, the plus ${where}: ${size}, it is cut, a tap opens it and the next closes it`, { ...how, emotes }, async (it) => {
      it.at.trouble = LONG_WORDS;
      for (const step of FAIL) await it.press(step);
      const label = it.page.locator('#emote-add-why');
      await label.scrollIntoViewIfNeeded();
      const cut = async () => (await drawn(it.page, '#emote-add-why')).cut;
      await it.until(cut, true, 'the sentence is cut');
      const { over, lines } = await drawn(it.page, '#emote-add-why');
      same([over, lines, await clearOfEmotes(it)], [[], 1, true], 'the cut sentence lies over nothing, on one line');
      const before = await it.places();
      const sent = () => it.at.sent.filter((one) => !one.startsWith('HEAD'));
      const first = sent();
      await it.press('#emote-add-why');
      await it.until(cut, false, 'the opened sentence');
      same([await it.whole('#emote-add-why'), await clearOfEmotes(it), (await drawn(it.page, '#emote-add-why')).over], [true, true, []], 'the opened sentence is whole and over nothing');
      await it.press('#emote-add-why');
      await it.until(cut, true, 'the sentence after a second tap');
      same((await it.places()) === before, true, 'everything stands where it stood');
      await it.press('#emote-add-why');
      await it.until(cut, false, 'the sentence opened again');
      await it.press('#group-manage-title');
      await it.until(cut, true, 'the sentence after a tap elsewhere');
      same(sent(), first, 'what was sent');
    });
add('an emote that failed in a full group: a phone, there is no plus and a notice says why', { emotes: 50 }, async (it) => {
  for (const step of FAIL) await it.press(step);
  await it.page.locator('#emote-error-dialog').waitFor();
  same([(await it.page.locator('#emote-error-dialog').innerText()).includes('server trouble'), await it.page.locator('#emote-add, #emote-add-why').count()], [true, 0], 'the notice and no label');
});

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
