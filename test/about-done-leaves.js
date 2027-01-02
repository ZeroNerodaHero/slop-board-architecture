const { mkdirSync } = require('node:fs');
const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const SHOTS = process.env.SHOTS || '';
const NAME = 'ann';
const ID = '00000000-0000-0000-0000-000000000001';
const OWN = `/profile/${NAME}`;
const TAB = '/?view=profile';
const THREAD = '/board/random/one';
const BLOCKS = 24;
const PHONE = { width: 390, height: 844 };
const TURNED = { width: 844, height: 390 };
const COMPUTER = { width: 1280, height: 800 };
const CUT_OFF = /(due to access control checks|Importing a module script failed)\.$/;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (is, what, ms = 10000) => {
  for (const end = Date.now() + ms; !(await is()); await wait(40)) expect(Date.now() < end, `${what}: never`);
};
const block = (n) => ({
  id: `done${n}`, kind: 'text', col: 1, row: 1 + n * 4, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: `words ${n}`, file: 0, bg: 0
});
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 40, images: 0, archived: 0, postMax: 2000 };
const post = (id) => ({ id, text: `line ${id}. a few words to fill the row of this comment`, at: 1765000000000 + id * 60000, op: id === 1, images: [], audio: null, file: null, reply: null });

function watchFrames() {
  const seen = [];
  const look = () => {
    const profile = document.querySelector('#profile-page');
    const home = document.querySelector('#home-pages');
    const thread = document.querySelector('#thread');
    const inTab = Boolean(profile && home?.contains(profile));
    const page = profile && !inTab ? (document.querySelector('#about-editor') ? 'editor' : 'profile') : home ? 'home' : thread ? 'thread' : 'nothing';
    const bones = page === 'home' && seen.some((one) => one.startsWith('editor')) && [...document.querySelectorAll('[aria-label="loading profile"]')].some((el) => Math.abs(el.getBoundingClientRect().left) < 100);
    const now = bones ? 'home loading' : page;
    if (seen.at(-1) !== now) seen.push(now);
  };
  window.seen = seen;
  const frame = () => {
    look();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  new MutationObserver(look).observe(document, { childList: true, subtree: true });
}

async function open(browser, engine, size) {
  const phone = size === PHONE;
  const { defaultBrowserType, ...device } = phone ? playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'] : {};
  const context = await browser.newContext({ ...device, viewport: size, screen: size, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    if (location.protocol === 'about:') return;
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('nick', JSON.stringify('ann'));
  });
  await context.addInitScript(watchFrames);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const api = { down: false, hold: null, sent: [], version: 1, live: { blocks: Array.from({ length: BLOCKS }, (_, n) => block(n)), cols: 16, pcols: 3 }, draft: null };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const whole = (page) => ({ followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, ...page, blocks: page.blocks.map((b) => ({ ...b, html: `<p>${b.md}</p>` })) });
    const own = () => json({ ...whole(api.draft ?? api.live), cut: false, changed: api.draft !== null, version: `version-${api.version}`, age: 1000, now: Date.now(), owner: ID });
    if (p === '/api/me') return json({ id: ID, name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === `/api/users/${NAME}`) return json({ name: NAME, bio: 'hi', verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true });
    if (p.endsWith('/about-blocks/presets')) return json({ slots: [null, null, null] });
    const publish = p.endsWith('/about-blocks/publish');
    if (publish || (req.method() === 'PUT' && p.endsWith('/about-blocks'))) {
      api.sent.push(publish ? 'publish' : 'save');
      if (publish) await api.hold;
      if (publish && api.down) return json({ error: 'down for a moment' }, 503);
      const { cols, blocks } = req.postDataJSON();
      api.version += 1;
      if (publish) Object.assign(api, { live: { cols, blocks, pcols: 3 }, draft: null });
      else api.draft = { cols, blocks, pcols: 3 };
      return own();
    }
    if (p.endsWith('/about-blocks/draft')) return own();
    if (p.endsWith('/about-blocks')) return json(whole(api.live));
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/explore') return json({ yours: [], discover: [], groups_per_owner: 3 });
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p === '/api/board-threads') return json({ boards: [{ slug: 'random', threads: [], next: null }] });
    if (p === '/api/me/board-filters') return json({ words: [] });
    if (p === '/api/me/threads') return json({ posted: [], opened: [] });
    if (p === '/api/feed') return json({ posts: [] });
    if (p.endsWith('/mine')) return json({ postIds: [] });
    if (/\/threads\/[^/]+$/.test(p)) return json({ board: BOARD, thread: { subject: 'one', archived: false, closed: false, posts: Array.from({ length: 40 }, (_, i) => post(i + 1)), hasMoreAfter: false } });
    if (p.endsWith('/threads')) return json({ board: BOARD, threads: [], next: null });
    if (['/api/following', '/api/groups', '/api/dms', '/api/news', '/api/search'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => CUT_OFF.test(e.message) || errors.push(e.message));
  const at = { page, api, context, errors };
  at.press = (selector) => (phone ? page.locator(selector).first().tap() : page.locator(selector).first().click());
  at.path = () => page.evaluate(() => location.pathname + location.search);
  at.goto = async (path) => {
    await page.goto(BASE + path, { waitUntil: 'load' });
    await page.locator('#home-pages, #thread, #profile-page').first().waitFor();
    await wait(600);
  };
  at.outside = () => page.goto(`${BASE}/robots.txt`);
  at.editor = async () => {
    await page.locator('#about-done').waitFor();
    await wait(800);
  };
  at.edit = async () => {
    await page.locator('#about-edit:not([disabled])').waitFor();
    await wait(300);
    await at.press('#about-edit');
    await at.editor();
  };
  at.fromTab = async () => {
    await at.goto(TAB);
    await page.locator('#home-profile-edit').waitFor();
    await page.locator('#home-pages [data-block], #home-pages #profile-page section').first().waitFor();
    await wait(400);
    await page.evaluate(() => (document.querySelector('#home-page-3').scrollTop = 300));
    await wait(200);
    const top = await at.tabTop();
    await at.press('#home-profile-edit');
    await at.editor();
    return top;
  };
  at.tabTop = () => page.evaluate(() => Math.round(document.querySelector('#home-page-3')?.scrollTop ?? -1));
  at.fromThread = async () => {
    await at.goto(THREAD);
    await page.locator('#p30').waitFor({ state: 'attached' });
    await wait(300);
    await page.evaluate(() => document.querySelector('#p20').scrollIntoView({ block: 'start' }));
    await wait(300);
    const top = await at.threadTop();
    await at.press('#user-drawer-open');
    await page.locator('#you').waitFor();
    await wait(500);
    await at.press('#you');
    await at.edit();
    return top;
  };
  at.threadTop = () => page.evaluate(() => Math.round(document.querySelector('#p20').getBoundingClientRect().top));
  at.change = async () => {
    await page.locator('#about-canvas [data-block] > [role=button]').last().focus();
    await page.keyboard.press('Delete');
    await until(() => at.api.sent.includes('save'), 'the edit is saved');
    await wait(400);
  };
  at.commit = async (word, selector = '#about-done') => {
    const says = (await page.locator('#about-done').innerText()).trim();
    expect(says === word, `the button says ${says}, not ${word}`);
    await page.evaluate(() => window.seen.splice(0));
    await at.press(selector);
  };
  at.lands = async (path, what) => {
    await until(async () => (await at.path()) === path && (await page.locator('#about-editor').count()) === 0, `${what}: on ${path}`);
    await wait(500);
    const seen = await page.evaluate(() => window.seen);
    expect(seen.every((one) => ['editor', path === THREAD ? 'thread' : 'home'].includes(one)), `${what}: drew ${seen.join(', ')}`);
    expect((await at.path()) === path, `${what}: went on to ${await at.path()}`);
  };
  at.toast = () => page.evaluate(() => document.querySelector('#toast')?.textContent.trim() ?? '');
  at.back = async () => {
    await page.evaluate(() => window.history.back()).catch(() => undefined);
    await wait(700);
  };
  at.shot = async (name) => {
    if (!SHOTS || size !== PHONE) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${engine}-${name}.png` });
  };
  return at;
}

const PHONE_CASES = {
  'done from the profile tab goes back to it, at its place': async (at) => {
    await at.outside();
    const top = await at.fromTab();
    expect(top > 100, `the tab rests at ${top}`);
    await at.shot('1-before-done');
    await at.commit('done');
    await at.lands(TAB, 'done');
    await at.shot('2-after-done');
    expect((await at.tabTop()) === top, `the tab is at ${await at.tabTop()}, not ${top}`);
    expect((await at.toast()) === '', `done says ${await at.toast()}`);
    expect(!at.api.sent.length, `sent ${at.api.sent}`);
    await at.back();
    expect((await at.path()) === '/robots.txt', `back is at ${await at.path()}`);
  },
  'publish from the profile tab shows what was published, and says so': async (at) => {
    await at.fromTab();
    await at.change();
    await at.shot('3-before-publish');
    await at.commit('publish');
    await at.lands(TAB, 'publish');
    await until(async () => (await at.toast()) === 'published', 'the notice');
    await at.shot('4-after-publish');
    const shown = await at.page.evaluate(() => document.querySelector('#home-pages #profile-page').innerText);
    expect(shown.includes(`words ${BLOCKS - 2}`) && !shown.includes(`words ${BLOCKS - 1}`), 'the tab shows the old page');
    expect(!/draft|not published/i.test((await at.page.locator('#home-profile-edit').getAttribute('aria-label')) ?? ''), 'the dot is there');
    await until(async () => (await at.toast()) === '', 'the notice goes');
  },
  'done on the page opened from a thread goes back to the thread': async (at) => {
    const top = await at.fromThread();
    await at.commit('done');
    await at.lands(THREAD, 'done');
    expect(Math.abs((await at.threadTop()) - top) <= 2, `the thread is at ${await at.threadTop()}, not ${top}`);
    await at.back();
    expect((await at.path()) !== OWN, 'back opened the profile');
  },
  'publish on the page opened from a thread goes back to the thread': async (at) => {
    await at.fromThread();
    await at.change();
    await at.commit('publish');
    await at.lands(THREAD, 'publish');
    await until(async () => (await at.toast()) === 'published', 'the notice');
  },
  'done on a direct link goes home, and back leaves the site': async (at) => {
    await at.outside();
    await at.goto(OWN);
    await at.edit();
    await at.commit('done');
    await at.lands('/', 'done');
    await at.back();
    expect((await at.path()) === '/robots.txt', `back is at ${await at.path()}`);
  },
  'publish in the preview goes past the preview': async (at) => {
    for (const from of [at.fromTab, () => at.goto(OWN).then(at.edit)]) {
      at.api.sent = [];
      await from();
      await at.change();
      const home = (await at.page.evaluate(() => window.history.length)) && from === at.fromTab ? TAB : '/';
      await at.press('#about-more');
      await at.press('#about-preview');
      await at.page.locator('#about-preview-modal').waitFor();
      await wait(600);
      await at.commit('publish', '#about-preview-publish');
      await at.lands(home, 'publish');
      await at.back();
      expect((await at.path()) !== OWN, 'back opened the profile');
    }
  },
  'a publish that fails keeps the editor and says why': async (at) => {
    await at.fromTab();
    await at.change();
    at.api.down = true;
    await at.commit('publish');
    await until(() => at.page.evaluate(() => /not published/.test(document.querySelector('#about-draft')?.textContent ?? '')), 'the reason');
    await wait(1000);
    expect((await at.path()) === OWN && (await at.page.locator('#about-editor').count()) === 1, 'the editor closed');
    expect((await at.toast()) === '', 'it says published');
  },
  'a second tap on done opens nothing': async (at) => {
    await at.fromTab();
    const box = await at.page.locator('#about-done').boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await at.page.evaluate(() => window.seen.splice(0));
    await at.page.touchscreen.tap(x, y);
    await wait(180);
    await at.page.touchscreen.tap(x, y);
    await at.lands(TAB, 'two taps');
  },
  'after a reload in the editor done finds the page before': async (at) => {
    await at.fromTab();
    await at.page.reload({ waitUntil: 'load' });
    await at.edit();
    await at.commit('done');
    await at.lands(TAB, 'done');
  },
  'a phone turned while it publishes still goes back': async (at) => {
    await at.fromTab();
    await at.change();
    let go;
    at.api.hold = new Promise((done) => (go = done));
    await at.commit('publish');
    await until(() => at.api.sent.includes('publish'), 'the publish goes out');
    await at.page.setViewportSize(TURNED);
    await wait(400);
    go();
    await until(async () => (await at.path()) === TAB, 'back on home');
    expect(!(await at.page.evaluate(() => window.seen)).includes('profile'), 'the profile was drawn');
  },
  'somebody typing somewhere else when a publish lands keeps the words': async (at) => {
    await at.fromTab();
    await at.change();
    let go;
    at.api.hold = new Promise((done) => (go = done));
    await at.commit('publish');
    await until(() => at.api.sent.includes('publish'), 'the publish goes out');
    await at.page.setViewportSize(TURNED);
    await at.page.locator('#friends-search').click();
    await at.page.keyboard.type('a friend ');
    go();
    await until(async () => (await at.page.locator('#about-editor').count()) === 0, 'the editor closes');
    await at.page.keyboard.type('of mine');
    await wait(1800);
    expect((await at.page.locator('#friends-search').inputValue()) === 'a friend of mine', 'the words are cut');
    expect((await at.path()) === OWN, `it is at ${await at.path()}`);
  },
  'the back arrow of the editor is as it was': async (at) => {
    await at.fromTab();
    await at.press('#phone-back');
    await until(async () => (await at.path()) === TAB, 'the arrow');
  }
};
const WIDE_CASES = {
  'done and publish show the profile': async (at) => {
    await at.goto(OWN);
    await at.edit();
    await at.commit('done');
    await at.page.locator('#about-edit').waitFor();
    await wait(900);
    await at.edit();
    await at.change();
    await at.commit('publish');
    await at.page.locator('#about-edit').waitFor();
    await wait(1800);
    expect((await at.path()) === OWN && (await at.page.locator('#profile-page').count()) === 1, `it is at ${await at.path()}`);
    expect((await at.toast()) === '', 'it says published');
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = [
      ...Object.entries(PHONE_CASES).map(([name, run]) => [`${engine} 390: ${name}`, PHONE, run]),
      ...Object.entries(WIDE_CASES).flatMap(([name, run]) => [COMPUTER, TURNED].map((size) => [`${engine} ${size.width}: ${name}`, size, run]))
    ].filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        while (jobs.length) {
          const [name, size, run] = jobs.shift();
          let at;
          try {
            at = await open(browser, engine, size);
            await run(at);
            expect(at.errors.length === 0, `page error: ${at.errors[0]}`);
            console.log(`PASS  ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${name}: ${e.message.split('\n').slice(0, SHOTS ? 6 : 1).join(' ')}`);
            if (SHOTS) await at?.page.screenshot({ path: `${SHOTS}/failed-${name.replace(/\W+/g, '-')}.png` }).catch(() => undefined);
          } finally {
            await at?.context.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
