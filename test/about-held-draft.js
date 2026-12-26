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
const until = async (is, what) => {
  for (const end = Date.now() + 15000; !(await is()); await wait(50)) expect(Date.now() < end, `${what}: never`);
};
const block = (n, md) => ({
  id: `held${n}`, kind: 'text', col: 1, row: 1 + (n - 1) * 5, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});
const page = (...words) => ({ cols: 16, blocks: words.map((md, n) => block(n + 1, md)) });
const wordsOf = (doc) => doc && doc.blocks.map((b) => b.md).join('|');

async function open(browser, engine, phone, shot) {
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
  const api = { live: page('public'), draft: page('old words', 'second'), version: 'startversion-1', at: Date.now(), read: null, publish: null, log: [], made: 0 };
  const mark = (version) => Object.assign(api, { version, at: Date.now() });
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|media)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const method = req.method();
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const down = () => json({ error: 'down for a moment' }, 503);
    const drawn = (doc) => ({ ...doc, blocks: doc.blocks.map((b) => ({ ...b, html: `<p>${b.md}</p>` })) });
    const whole = (doc) => ({ pcols: 3, followers: 3, joined: '2026-10-01T00:00:00Z', avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, ...drawn(doc) });
    const own = () => ({ ...whole(api.draft || api.live), cut: false, changed: api.draft !== null, version: api.version, age: Date.now() - api.at, now: Date.now(), owner: UID });
    if (p === '/api/me') return json({ id: UID, name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (/^\/api\/users\/\w+$/.test(p)) return json({ name: NAME, bio: '', verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true });
    if (p.endsWith('/presets')) return json({ slots: [null, null, null] });
    const what = p.endsWith('/publish') ? 'publish' : method === 'PUT' && p.endsWith('/about-blocks') ? 'save' : null;
    if (what) {
      if (what === 'publish' && api.publish === 'down') return down();
      const { cols, blocks, stamp, over } = req.postDataJSON();
      const passes = !over || over.includes(api.version) || stamp === api.version;
      api.log.push(`${what} ${passes ? 200 : 409}`);
      if (!passes) return json({ error: 'the draft changed since', code: 'draft_moved', version: api.version, age: Date.now() - api.at, now: Date.now() }, 409);
      Object.assign(api, what === 'save' ? { draft: { cols, blocks } } : { live: { cols, blocks }, draft: null });
      mark(stamp);
      return json(own());
    }
    if (p.endsWith('/draft')) {
      if (api.read === 'down') return down();
      if (api.read) await api.read;
      return json(own());
    }
    if (p.endsWith('/about-blocks')) return json(whole(api.live));
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/news'].includes(p)) return json([]);
    return json(null, method === 'GET' ? 404 : 403);
  });
  const tab = await context.newPage();
  tab.setDefaultTimeout(15000);
  const errors = [];
  tab.on('pageerror', (err) => errors.push(err.message));
  const press = (selector) => (phone ? tab.locator(selector).first().tap() : tab.locator(selector).first().click());
  const shows = () => tab.locator('#about-canvas').innerText();
  const elsewhere = (...words) => {
    api.draft = page(...words);
    mark(`elsewhereversion-${++api.made}`);
  };
  const holdRead = () => {
    let go;
    api.read = new Promise((done) => (go = done));
    return () => {
      api.read = null;
      go();
    };
  };
  const edit = async () => {
    await press('#about-edit');
    await tab.locator('#about-undo').waitFor({ timeout: 2500 });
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
    if (SHOTS) await wait(400).then(() => shot(tab, 'notice'));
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
  return { context, tab, api, press, shows, elsewhere, holdRead, edit, write, says, undo, notice, errors, phone };
}

const isSafe = ({ api }, what) => {
  expect(wordsOf(api.draft)?.includes('THEIRS'), `${what}: the newer draft is lost, the draft is ${wordsOf(api.draft)}`);
  expect(wordsOf(api.live) === 'public', `${what}: ${wordsOf(api.live)} is public`);
};
const both = async (at) => {
  await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
  isSafe(at, 'after the read');
  await at.undo();
};

const ask = async (at, what) => {
  if (what === 'discard') {
    await at.press(at.phone ? '#about-more' : '#about-save-preset');
    await at.press('#about-discard');
  } else await at.press('#about-remove-all');
  await at.tab.locator(`#about-${what}-confirm-yes`).waitFor();
};
const yesAfter = (what) => async (at) => {
  at.elsewhere('old words', 'second', 'THEIRS');
  const go = at.holdRead();
  await at.edit();
  await ask(at, what);
  go();
  await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
  await wait(400);
  const yes = at.tab.locator(`#about-${what}-confirm-yes`);
  const left = await yes.count();
  if (left) await at.press(`#about-${what}-confirm-yes`);
  await wait(1500);
  isSafe(at, 'after the yes');
  expect(!left, 'the confirm is still open over the newer draft');
  expect((await at.shows()).includes('THEIRS'), 'the newer draft left the grid');
  expect(!at.api.log.length, `the editor sent ${at.api.log}`);
};

const CASES = {
  'discard asked before a newer draft arrives, yes after': yesAfter('discard'),
  'remove all asked before a newer draft arrives, yes after': yesAfter('remove-all'),
  'discard pressed while the read is held, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    const go = at.holdRead();
    await at.edit();
    await ask(at, 'discard');
    await at.press('#about-discard-confirm-yes');
    await wait(500);
    go();
    await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
    await at.tab.locator('#about-discard-confirm').waitFor({ state: 'detached' });
    await wait(1500);
    isSafe(at, 'after the read');
    expect(!at.api.log.length, `the editor sent ${at.api.log}`);
  },
  'discard with nothing newer elsewhere goes back to the public page': async (at) => {
    await at.edit();
    await ask(at, 'discard');
    await at.press('#about-discard-confirm-yes');
    await until(() => wordsOf(at.api.draft) === 'public', 'the discard is saved');
    await at.tab.locator('#about-discard-confirm').waitFor({ state: 'detached' });
  },
  'typed while the read is held, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    const go = at.holdRead();
    await at.edit();
    expect(!(await at.shows()).includes('THEIRS'), 'the editor did not open on the held page');
    await at.write(' mine');
    await until(() => at.api.log.includes('save 409'), 'the save is refused');
    await wait(1200);
    isSafe(at, 'before the read');
    go();
    await both(at);
  },
  'typed while the read fails, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    at.api.read = 'down';
    await at.edit();
    await at.write(' mine');
    await until(() => at.tab.locator('#about-retry-save').count(), 'retry');
    isSafe(at, 'while the read fails');
    at.api.read = null;
    await both(at);
  },
  'publish without typing while the read is held, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    const go = at.holdRead();
    await at.edit();
    await at.press('#about-done');
    await wait(1500);
    isSafe(at, 'before the read');
    go();
    await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
    await until(async () => (await at.says()).includes('not published'), 'the reason');
    await wait(500);
    isSafe(at, 'after the read');
  },
  'publish without typing while the read fails, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    at.api.read = 'down';
    await at.edit();
    await at.press('#about-done');
    await until(() => at.tab.locator('#about-retry-save').count(), 'retry');
    isSafe(at, 'while the read fails');
    at.api.read = null;
    await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
    await until(async () => (await at.says()).includes('not published'), 'the reason');
    isSafe(at, 'after the read');
  },
  'publish before the read answers, nothing changed elsewhere': async (at) => {
    const go = at.holdRead();
    await at.edit();
    await at.press('#about-done');
    await wait(300);
    go();
    await until(() => wordsOf(at.api.live) === 'old words|second', 'the publish goes through');
    await at.tab.locator('#about-editor').waitFor({ state: 'detached' });
  },
  'typed and left before the read answers, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    const go = at.holdRead();
    await at.edit();
    await at.write(' mine');
    await at.tab.goto('about:blank');
    go();
    await wait(300);
    isSafe(at, 'after leaving');
    await at.tab.goto(`${BASE}/profile/${NAME}`);
    await at.tab.locator('#about-edit:not([disabled])').waitFor();
    await at.press('#about-edit');
    await both(at);
  },
  'the reason of a refused publish stays when the read answers': async (at) => {
    at.api.publish = 'down';
    const go = at.holdRead();
    await at.edit();
    await at.press('#about-done');
    await until(async () => (await at.says()).includes('down for a moment'), 'the reason');
    go();
    await wait(1200);
    expect((await at.says()).includes('down for a moment'), `the reason is gone, the editor says ${await at.says()}`);
    expect(!(await at.notice.count()), 'the own save counts as a newer draft');
  },
  'an open block takes the newer words and keeps the cursor': async (at) => {
    at.elsewhere('THEIRS', 'second');
    const go = at.holdRead();
    await at.edit();
    await at.write('');
    go();
    const box = at.tab.locator('#about-block-modal [contenteditable="true"]');
    await until(async () => (await box.innerText()).includes('THEIRS'), 'the newer words are in the open block');
    await at.tab.keyboard.type(' and mine');
    await until(() => wordsOf(at.api.draft) === 'THEIRS and mine|second', 'typing goes on behind the newer words');
    expect(!(await at.notice.count()), 'a notice although nothing was typed before');
  },
  'an open block that is gone in the newer draft closes': async (at) => {
    at.api.draft = page('old words', 'THEIRS');
    at.api.draft.blocks.shift();
    at.api.version = 'elsewhereversion-gone';
    const go = at.holdRead();
    await at.edit();
    await at.write('');
    go();
    await at.tab.locator('#about-block-modal').waitFor({ state: 'detached' });
    expect((await at.shows()).trim() === 'THEIRS', `the grid shows ${await at.shows()}`);
  }
};

async function run(browser, engine, name, phone) {
  const shot = async (tab, what) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await tab.screenshot({ path: `${SHOTS}/${engine}-${phone ? 'phone' : 'computer'}-${name.replace(/\W+/g, '-')}-${what}.png` }).catch(() => undefined);
  };
  const at = await open(browser, engine, phone, shot);
  try {
    await CASES[name](at);
    expect(at.errors.length === 0, `the page threw ${at.errors[0]}`);
  } finally {
    await shot(at.tab, 'end');
    await at.context.close();
  }
}

(async () => {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.keys(CASES).flatMap((name) => [true, false].map((phone) => [name, phone])).filter(([name, phone]) => ONLY.test(`${engine} ${phone ? 'phone' : 'computer'}: ${name}`));
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const what = `${engine} ${job[1] ? 'phone' : 'computer'}: ${job[0]}`;
        ran += 1;
        try {
          await run(browser, engine, ...job);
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
})();
