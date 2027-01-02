const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS || '';
const NOW = Date.parse('2026-12-20T12:00:00Z');
const UID = '00000000-0000-0000-0000-000000000001';
const STAY_MS = 3000;
const SIZES = [
  { name: '390', width: 390, text: 100 },
  { name: '320', width: 320, text: 100 },
  { name: '390-125', width: 390, text: 125 },
  { name: '320-125', width: 320, text: 125 }
];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (ok, what) => {
  if (!ok) throw new Error(what);
};

const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const channel = (name, more) => ({ name, about: '', home: false, can_delete: true, can_edit: true, cooldown: 0, ...more });
const channels = [
  channel('general', { home: true, can_delete: false }),
  ...Array.from({ length: 19 }, (_, i) => channel(`talk-${i + 1}`)),
  ...Array.from({ length: 4 }, (_, i) => channel(`lounge-${i + 1}`, { kind: 'voice' }))
];
const group = { name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 1, mine: true, primary: true, favorite: false, made_by: 'ann', created_at: 1, score: 1, muted: [], channels };
const members = [{ name: 'ann', owner: true, avatar: null, joined: 1700000000, roles: [], timeout: null }];
const room = { ...group, owner: true, owner_role: 'owner', perms, roles: [], tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };

function answer(p) {
  if (p === '/api/me') return { id: UID, name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: [] };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: [] };
  if (p === '/api/groups') return [group];
  if (p === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
  if (p === '/api/following' || p === '/api/dms' || p === '/api/search') return [];
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/people') return Array.from({ length: 30 }, (_, i) => ({ name: `person${i}`, presence: 'offline', verified: false, oauth_verified: false, avatar: null }));
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  return undefined;
}

async function open(browser, { width, height = 760, text = 100, phone = true }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'dark' });
  await context.addInitScript(
    ([text]) => {
      for (const gone of ['SharedWorker', 'RTCPeerConnection', 'AudioContext', 'webkitAudioContext']) delete window[gone];
      delete HTMLMediaElement.prototype.setSinkId;
      const track = Object.assign(new EventTarget(), { kind: 'audio', readyState: 'live', enabled: true, stop() {}, getSettings: () => ({}), applyConstraints: async () => undefined });
      const stream = { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] };
      const list = ['audioinput', 'audiooutput', 'videoinput'].map((kind) => ({ kind, deviceId: `${kind}-desk`, groupId: '', label: `desk ${kind.slice(0, 5)}` }));
      Object.defineProperty(navigator, 'mediaDevices', { value: Object.assign(new EventTarget(), { enumerateDevices: async () => list, getUserMedia: async () => stream }) });
      const keep = (key, value) => localStorage.setItem(key, JSON.stringify(value));
      keep('settings.textSize', text);
      keep('settings.userTab.v1', 'profile');
      keep('settings.sidebarLists', [{ list: 'friends', on: true }, { list: 'groups', on: false }]);
    },
    [text]
  );
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => e.message.includes('access control checks') || errors.push(e.message));
  return { context, page, errors, phone };
}

const ready = async (page) => {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(700);
};
const club = async ({ page, phone }) => {
  await page.goto(`${BASE}/groups/club`);
  await page.locator('#chat-text').waitFor({ state: 'attached' });
  if (phone) await page.locator('#group-drawer-open').dispatchEvent('click');
  await ready(page);
};
const settings = (tab, prepare) => async ({ page }) => {
  await page.goto(`${BASE}/people`);
  await page.locator('#settings').first().waitFor({ state: 'attached' });
  await page.locator('#settings').first().dispatchEvent('click');
  await page.locator('#user-modal').waitFor();
  await page.locator(`#tab-${tab}`).first().dispatchEvent('click');
  await page.locator(`#panel-${tab}`).waitFor();
  if (prepare) await prepare(page);
  await ready(page);
};
const oneList = async (page) => {
  const on = page.locator('[id^="sidebar-list-"][id$="-on"]:checked');
  if ((await on.count()) > 1) await page.locator('#sidebar-list-groups-on').dispatchEvent('click');
  await page.locator('#sidebar-list-friends-on:disabled').waitFor();
};
const isolationOn = async (page) => {
  const box = page.locator('#voice-isolation');
  await box.waitFor();
  if (!(await box.isChecked())) await box.dispatchEvent('click');
  await page.locator('#voice-isolation-warn').waitFor();
};

const PLACES = {
  'add channel': { go: club, on: '#group-channel-add', words: '20 text channels max. delete one first.', told: true },
  'add voice channel': { go: club, on: '#group-voice-add', words: '4 voice channels max. delete one first.', told: true },
  'output list': { go: settings('voice'), on: '#voice-output', at: '#voice-output-0', words: 'not supported in this browser', told: true },
  'last list': { go: settings('sidebar', oneList), on: '#sidebar-list-friends-on', words: 'one list stays', told: true },
  'voice isolation sign': { go: settings('voice', isolationOn), on: '#voice-isolation-warn', words: 'failed, using built-in suppression' }
};

const TIP = '[role=tooltip]';
const tips = (page) => page.locator(TIP).evaluateAll((all) => all.map((el) => el.textContent));
const until = async (check, what, ms = 2000) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    expect(Date.now() < end, what);
    await wait(40);
  }
};
const boxes = (page, on) =>
  page.evaluate((on) => {
    const root = document.querySelector(on).closest('nav, section, aside, dialog') ?? document.body;
    const all = [...root.querySelectorAll('*')].filter((el) => !el.closest('[role=tooltip]') && !el.closest('#voice-gate-level'));
    return JSON.stringify(all.map((el) => { const r = el.getBoundingClientRect(); return [el.id || el.tagName, r.x, r.y, r.width, r.height]; }));
  }, on);
const middle = async (page, place) => {
  let spot;
  const inView = async () => {
    await page.locator(place.on).evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await wait(250);
    const { x, y, width, height } = await page.locator(place.at ?? place.on).boundingBox();
    spot = [x + width / 2, y + height / 2];
    return y >= 0 && y + height <= page.viewportSize().height;
  };
  await until(inView, `${place.on} does not stay in view`, 5000);
  return spot;
};
const whole = (page, on) =>
  page.evaluate(([tip, on]) => {
    const el = document.querySelector(tip);
    const r = el.getBoundingClientRect();
    const c = document.querySelector(on).getBoundingClientRect();
    const passes = getComputedStyle(el).pointerEvents === 'none';
    el.style.pointerEvents = 'auto';
    const seen = [[r.left + 2, r.top + r.height / 2], [r.right - 2, r.top + r.height / 2], [r.left + r.width / 2, r.top + 2], [r.left + r.width / 2, r.bottom - 2]].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
    el.style.pointerEvents = '';
    const inside = r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    const clear = r.bottom <= c.top || r.top >= c.bottom;
    return { inside, seen, passes, clear, fits: el.scrollWidth <= el.clientWidth + 1, shadow: getComputedStyle(el).boxShadow, size: [r.x, r.y, r.width, r.height] };
  }, [TIP, on]);

const tells = (place, size) => async (at, shot) => {
  const { page } = at;
  await place.go(at);
  const [x, y] = await middle(page, place);
  const before = await boxes(page, place.on);
  if (SHOTS) await page.screenshot({ path: `${shot}-rest.png` });
  expect((await tips(page)).length === 0, 'a label stands there before the tap');
  await page.touchscreen.tap(x, y);
  const start = Date.now();
  if (SHOTS) {
    await wait(400);
    await page.screenshot({ path: `${shot}.png` });
  }
  await until(async () => (await tips(page)).length === 1, 'no label after a tap');
  expect((await tips(page))[0] === place.words, `the label says ${JSON.stringify(await tips(page))}`);
  const look = await whole(page, place.on);
  expect(look.inside && look.seen && look.passes && look.clear && look.fits && look.shadow === 'none', `the label is ${JSON.stringify(look)}`);
  expect((await boxes(page, place.on)) === before, 'something moved when the label came');
  await wait(1500);
  await page.touchscreen.tap(x, y);
  await wait(200);
  expect((await tips(page)).length === 1, `${(await tips(page)).length} labels after a second tap`);
  const again = Date.now();
  await wait(Math.max(0, start + STAY_MS + 400 - Date.now()));
  expect((await tips(page)).length === 1, 'the second tap did not start the time again');
  await until(async () => (await tips(page)).length === 0, 'the label stays', again + STAY_MS + 1500 - Date.now());
  expect((await boxes(page, place.on)) === before, 'something moved when the label went');
  return `${size.name} ${look.size.map((n) => Math.round(n)).join(' ')}`;
};

const leaves = (place) => async (at) => {
  const { page } = at;
  await place.go(at);
  const [x, y] = await middle(page, place);
  await page.touchscreen.tap(x, y);
  await until(async () => (await tips(page)).length === 1, 'no label after a tap');
  const start = Date.now();
  const moved = await page.locator(place.on).evaluate((el) => {
    for (let up = el.parentElement; up; up = up.parentElement) {
      if (up.scrollHeight <= up.clientHeight + 4 || getComputedStyle(up).overflowY === 'visible') continue;
      const was = up.scrollTop;
      up.scrollTop += was > 20 ? -20 : 20;
      if (up.scrollTop !== was) return true;
    }
    return false;
  });
  expect(moved, 'nothing scrolls here');
  await until(async () => (await tips(page)).length === 0, 'the label stays after a scroll', 1000);
  expect(Date.now() - start < 2000, 'too slow to tell a scroll from the end of the time');
};

const drawerShuts = async (at) => {
  const place = PLACES['add voice channel'];
  await place.go(at);
  const [x, y] = await middle(at.page, place);
  await at.page.touchscreen.tap(x, y);
  await until(async () => (await tips(at.page)).length === 1, 'no label after a tap');
  await at.page.goBack();
  await until(async () => (await tips(at.page)).length === 0, 'the label stays after the drawer', 1500);
};

const onlyOne = async (at) => {
  const [first, second] = [PLACES['add channel'], PLACES['add voice channel']];
  await first.go(at);
  await at.page.locator(first.on).evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await wait(250);
  for (const place of [first, second, first]) {
    const box = await at.page.locator(place.on).boundingBox();
    await at.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await wait(300);
    const now = await tips(at.page);
    expect(now.length === 1 && now[0] === place.words, `after a tap on ${place.on}: ${JSON.stringify(now)}`);
  }
};

const testSounds = async (at) => {
  await PLACES['output list'].go(at);
  await at.page.locator('#voice-test-output').evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await wait(250);
  const box = await at.page.locator('#voice-test-output').boundingBox();
  await at.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await wait(400);
  expect((await tips(at.page)).length === 0, 'the test button works and still tells why the list is off');
};

const isRead = (place) => async (at) => {
  await place.go(at);
  const told = await at.page.locator(place.on).evaluate((el) => {
    const ids = (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    return { by: ids.map((id) => document.getElementById(id)?.textContent), hidden: ids.every((id) => document.getElementById(id)?.hidden), name: el.getAttribute('aria-label') };
  });
  if (place.told) expect(told.by.length === 1 && told.by[0] === place.words && told.hidden, `a screen reader hears ${JSON.stringify(told)}`);
  else expect(told.by.length === 0 && told.name === place.words, `a screen reader hears ${JSON.stringify(told)}`);
};

const mouse = (place) => async (at, shot) => {
  const { page } = at;
  await place.go(at);
  await page.mouse.move(700, 5);
  const [x, y] = await middle(page, place);
  await page.mouse.move(x, y, { steps: 3 });
  await until(async () => (await tips(page)).includes(place.words), 'the tooltip does not come for a mouse');
  if (SHOTS) {
    await wait(300);
    await page.screenshot({ path: `${shot}.png` });
  }
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(700, 5);
  await until(async () => (await tips(page)).length === 0, 'a label is left after a click with the mouse', 1000);
};

const CASES = [];
for (const [name, place] of Object.entries(PLACES)) {
  for (const size of SIZES) CASES.push([`${name}: a tap tells why, ${size.name}`, size, tells(place, size)]);
  CASES.push([`${name}: the label goes on a scroll`, { width: 390, height: 300 }, leaves(place)]);
  CASES.push([`${name}: a screen reader hears it once`, SIZES[0], isRead(place)]);
  CASES.push([`${name}: a mouse has the tooltip as before`, { width: 1280, height: 1500, phone: false }, mouse(place)]);
}
CASES.push(['one label at a time', SIZES[0], onlyOne], ['the label goes with the drawer', SIZES[0], drawerShuts], ['the test button does not tell it', SIZES[0], testSounds]);

(async () => {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const queue = CASES.filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const [name, size, run] = next;
          const at = await open(browser, size);
          let bad = '';
          let info = '';
          try {
            info = (await run(at, `${SHOTS}/${engine}-${name.replace(/[^\w]+/g, '-')}`)) ?? '';
            expect(at.errors.length === 0, `page errors: ${at.errors.join('; ')}`);
          } catch (e) {
            bad = String(e.message).split('\n')[0];
          }
          await at.context.close();
          ran += 1;
          if (bad) failed += 1;
          console.log(`${bad ? 'FAIL' : 'PASS'}  ${engine}  ${name}  ${bad || info}`);
        }
      })
    );
    await browser.close();
  }
  console.log(`${ran} ran, ${failed} failed`);
  process.exit(failed || !ran ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
