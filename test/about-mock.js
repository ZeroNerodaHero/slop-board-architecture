const playwright = require('./browser');
const { mkdirSync } = require('node:fs');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS || '';
const UID = '00000000-0000-0000-0000-000000000001';
const NAME = 'ann';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const TRIES = 3;
const tooSlow = (waits, seen) => Object.assign(new Error('this machine was too slow to judge'), { waits: waits.join(' '), seen: JSON.stringify(seen) });
const until = async (is, what) => {
  for (const end = Date.now() + 15000; !(await is()); await wait(50)) expect(Date.now() < end, `${what}: never`);
};
const block = (n, md) => ({
  id: `held${n}`, kind: 'text', col: 1, row: 1 + (n - 1) * 5, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});
const page = (...words) => ({ cols: 16, blocks: words.map((md, n) => block(n + 1, md)) });
const wordsOf = (doc) => doc && doc.blocks.map((b) => b.md).join('|');
const CUT_OFF = /(due to access control checks|Importing a module script failed)\.$/;
const NO_LINKS = { layout: 'row', size: 'medium', links: [] };
const PAL = { name: 'pal', bio: '', verified: true, oauth_verified: false, avatar: null, presence: 'online' };
const PAL_LINE = { id: 1, from: 'pal', to: NAME, text: 'hello', at: Date.UTC(2026, 11, 7, 9), images: [], reply: null };
const FRIENDS = {
  '/api/following': [{ ...PAL, following: true, followed_at: '2026-12-02T00:00:00Z', mutual: true }],
  '/api/dms': [{ ...PAL, id: 'd-pal', last: PAL_LINE, unread: 0 }],
  '/api/dm/pal': { name: 'pal', friends: true, lines: [PAL_LINE] },
  '/api/users/pal': { ...PAL, followers: 3, following: true }
};
const newApi = () => ({ live: page('public'), draft: page('old words', 'second'), version: 'startversion-1', at: Date.now(), read: null, save: null, publish: null, publishes: null, answers: null, lives: null, sent: 0, who: { id: UID, name: NAME }, log: [], made: 0, slots: [null, null, null] });

async function open(browser, engine, phone, shot, { friends = false, read = false, api = newApi() } = {}) {
  const { defaultBrowserType, ...device } = phone ? playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'] : {};
  const viewport = phone ? { width: 390, height: 844 } : { width: 1280, height: 860 };
  const context = await browser.newContext({ ...device, viewport, screen: viewport, serviceWorkers: 'block', colorScheme: 'dark' });
  await context.addInitScript(() => {
    if (location.protocol === 'about:') return;
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.shape', '"bubble"');
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const mark = (version) => Object.assign(api, { version, at: Date.now() });
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|media)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const method = req.method();
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const down = () => json({ error: 'down for a moment' }, 503);
    const drawn = (doc) => ({ ...doc, blocks: doc.blocks.map((b) => (read ? b : { ...b, html: `<p>${b.md}</p>` })) });
    const whole = (doc) => ({ pcols: 3, followers: 3, joined: '2026-10-01T00:00:00Z', avatar: null, socials: NO_LINKS, ...drawn(doc) });
    const own = () => ({ ...whole(api.draft || api.live), cut: false, changed: api.draft !== null, version: api.version, age: Date.now() - api.at, now: Date.now(), owner: api.who.id });
    if (friends && FRIENDS[p]) return json(FRIENDS[p]);
    if (p === '/api/me') return json({ ...api.who, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (method === 'PUT' && /^\/api\/users\/\w+$/.test(p)) {
      api.bio = req.postDataJSON().bio;
      return json({ name: NAME, bio: api.bio });
    }
    if (/^\/api\/users\/\w+$/.test(p)) return json({ name: NAME, bio: api.bio ?? '', verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true, socials: NO_LINKS });
    if (p.endsWith('/presets')) return json({ slots: api.slots });
    const what = p.endsWith('/publish') ? 'publish' : method === 'PUT' && p.endsWith('/about-blocks') ? 'save' : null;
    if (what) {
      if (what === 'publish') api.sent += 1;
      if (what === 'publish' && api.publishes) await api.publishes;
      if (what === 'publish' && api.publish === 'gone') return route.abort().catch(() => undefined);
      if (what === 'publish' && api.publish === 'down') return down();
      if (what === 'save' && api.save === 'down') return down();
      if (what === 'save' && api.save === 'gone') return route.abort().catch(() => undefined);
      const { cols, blocks, stamp, over } = req.postDataJSON();
      const passes = !over || over.includes(api.version) || stamp === api.version;
      api.log.push(`${what} ${passes ? 200 : 409}`);
      if (!passes) return json({ error: 'the draft changed since', code: 'draft_moved', version: api.version, age: Date.now() - api.at, now: Date.now() }, 409);
      Object.assign(api, what === 'save' ? { draft: { cols, blocks } } : { live: { cols, blocks }, draft: null });
      mark(stamp);
      const answer = own();
      const lost = api.publish === 'answer lost';
      if (what === 'publish' && api.answers) await api.answers;
      if (what === 'publish' && lost) return route.abort().catch(() => undefined);
      return json(answer);
    }
    if (p.endsWith('/draft')) {
      if (api.read === 'down') return down();
      if (api.read) await api.read;
      return json(own());
    }
    if (p.endsWith('/about-blocks')) {
      if (api.lives) await api.lives;
      return json(whole(api.live));
    }
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/news'].includes(p)) return json([]);
    return json(null, method === 'GET' ? 404 : 403);
  });
  const tab = await context.newPage();
  tab.setDefaultTimeout(15000);
  const errors = [];
  let leaving = false;
  tab.on('pageerror', (err) => (leaving && CUT_OFF.test(err.message)) || errors.push(err.message));
  const out = new Set();
  const stopped = new Set();
  tab.on('request', (req) => {
    out.add(req);
    if (leaving && !req.isNavigationRequest()) stopped.add(req);
  });
  tab.on('requestfinished', (req) => {
    out.delete(req);
    stopped.delete(req);
  });
  tab.on('requestfailed', (req) => out.delete(req));
  tab.on('framenavigated', () => (leaving = false));
  const reload = async () => {
    for (const req of out) stopped.add(req);
    leaving = true;
    await tab.reload();
  };
  const threw = () =>
    errors.filter((message) => {
      const req = [...stopped].find((one) => message.endsWith(`${one.url().split('//')[1]} due to access control checks.`));
      return !stopped.delete(req);
    });
  const press = (selector) => (phone ? tab.locator(selector).first().tap() : tab.locator(selector).first().click());
  const shows = () => tab.locator('#about-canvas').innerText();
  const elsewhere = (...words) => {
    api.draft = page(...words);
    mark(`elsewhereversion-${++api.made}`);
  };
  const hold = (what) => {
    let go;
    api[what] = new Promise((done) => (go = done));
    return () => {
      api[what] = null;
      go();
    };
  };
  const holdRead = () => hold('read');
  const edit = async () => {
    await press('#about-edit');
    await tab.locator('#about-undo').waitFor({ timeout: 2500 });
    await wait(700);
  };
  const write = async (words) => {
    await press('[data-block="held1"] > [role=button]');
    const box = tab.locator('#about-block-modal [contenteditable="true"]');
    await box.waitFor();
    await box.evaluate((el) => new Promise((done) => {
      const look = () => (document.activeElement === el ? done() : requestAnimationFrame(look));
      look();
    }));
    await tab.keyboard.type(words);
  };
  const says = () => tab.evaluate(() => ['#about-draft', '#about-not-published', '#about-status-notice'].map((id) => document.querySelector(id)?.textContent ?? '').join(' '));
  const notice = tab.locator('#about-newer-draft');
  const undo = async () => {
    await notice.waitFor();
    expect((await notice.textContent()).includes('undo brings yours back'), 'the notice does not name undo');
    await shot(tab, 'notice');
    await press('#about-newer-draft-ok');
    await notice.waitFor({ state: 'detached' });
    if (await tab.locator('#about-block-modal').count()) await press('#about-modal-close');
    await press('#about-undo');
    await until(() => wordsOf(api.draft)?.includes('mine'), 'undo saves the words of this device');
    expect((await shows()).includes('mine'), 'undo does not show the words of this device');
  };
  await tab.goto(`${BASE}/profile/${NAME}`);
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await tab.waitForLoadState('networkidle');
  await tab.waitForFunction(() => performance.getEntriesByType('resource').some((r) => /AboutEditor/.test(r.name)));
  await wait(400);
  return { context, tab, api, press, shows, elsewhere, hold, holdRead, edit, write, says, undo, notice, reload, threw, phone, home: `${BASE}/profile/${NAME}` };
}

async function run(cases, browser, engine, name, phone, options) {
  const shot = async (tab, what) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await wait(700);
    await tab.screenshot({ path: `${SHOTS}/${engine}-${phone ? 'phone' : 'computer'}-${name.replace(/\W+/g, '-')}-${what}.png` }).catch(() => undefined);
  };
  const at = Object.assign(await open(browser, engine, phone, shot, options), { shot, engine });
  const others = [];
  at.device = async () => {
    others.push(await open(browser, engine, false, shot, { ...options, api: at.api }));
    return others.at(-1);
  };
  try {
    const slow = await cases[name](at).then(() => undefined, (err) => (err.waits ? err : Promise.reject(err)));
    const [error] = at.threw();
    expect(!error, `the page threw ${error}`);
    if (slow) throw slow;
  } finally {
    await shot(at.tab, 'end');
    for (const one of [at, ...others]) await one.context.close();
  }
}

async function judged(what, go) {
  const slow = [];
  while (slow.length < TRIES) {
    try {
      return await go();
    } catch (err) {
      if (!err.waits) throw err;
      slow.push(err.waits);
      console.log(`NOTE ${what}: try ${slow.length} could not be judged, ms between keys, moves and the look: ${err.waits}, the page then: ${err.seen}`);
    }
  }
  throw new Error(`this machine was too slow to judge in ${TRIES} tries: ${slow.join(' | ')}`);
}

async function runAll(cases, options) {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.keys(cases).flatMap((name) => (name.startsWith('phone only') ? [true] : name.startsWith('computer only') ? [false] : [true, false]).map((phone) => [name, phone]))
      .filter(([name]) => engine === 'chromium' || !/composed|settings cannot load/.test(name))
      .filter(([name, phone]) => ONLY.test(`${engine} ${phone ? 'phone' : 'computer'}: ${name}`));
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const what = `${engine} ${job[1] ? 'phone' : 'computer'}: ${job[0]}`;
        ran += 1;
        try {
          await judged(what, () => run(cases, browser, engine, ...job, options));
          console.log(`ok   ${what}`);
        } catch (err) {
          failed += 1;
          console.log(`FAIL ${what}: ${err.message.split('\n')[0]}`);
        }
      }
    }));
    await browser.close();
  }
  console.log(failed ? `${failed} of ${ran} failed` : `${ran} of ${ran} pass`);
  process.exit(failed ? 1 : 0);
}

module.exports = { expect, page, runAll, tooSlow, until, wait, wordsOf };
