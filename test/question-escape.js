const playwright = require('playwright');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS || '';
const NOW = Date.now();
const WORDS = 'words i typed';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const board = { slug: 'g', title: 'technology', hue: 60, slots: 100, threads: 1, posts: 3, images: 0, archived: 0, category: 'main' };
const card = { slug: 't1-g', board: 'g', subject: 'a line', opNum: 1, createdAt: NOW - 1500000, bumpedAt: NOW - 900000, replies: 2, images: 0, views: 3, sticky: false, sunk: false, excerpt: 'post 0', thumb: null };
const draft = { id: 'kept', mode: 'thread', board: 'g', boardTitle: 'technology', subject: 'a kept draft', text: WORDS, media: [], at: NOW - 600000 };
const ANSWERS = {
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/users/billy': { name: 'billy', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 },
  '/api/me/board-filters': { words: [] },
  '/api/notifications': { settings: {}, items: [] },
  '/api/boards': { boards: [board], totals: { threads: 1, posts: 3, images: 0, archived: 0 }, at: NOW },
  '/api/boards/g/threads': { board, threads: [card], next: null },
  '/api/groups': [],
  '/api/following': [],
  '/api/dms': [],
  '/api/news': { posts: [] }
};
const GUEST = { '/api/me': null, '/api/oauth/signup': { provider: 'github', suggested: 'newname' }, '/api/names/newname': { free: true }, '/api/config/turnstile': { enabled: true, siteKey: 'k' } };

async function open(browser, path, { answers = {}, drafts = [] }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((kept) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    HTMLMediaElement.prototype.play = () => Promise.resolve();
    delete window.AudioContext;
    delete window.webkitAudioContext;
    if (kept.length > 0) window.localStorage.setItem('board.drafts', JSON.stringify(kept));
  }, drafts);
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.abort());
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const body = { ...ANSWERS, ...answers }[new URL(route.request().url()).pathname];
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body ?? null) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
  return { context, page };
}

const FORM = '#new-thread-dialog';
const up = (page, selector) => page.evaluate((s) => !!document.querySelector(s)?.open, selector);
const seen = (page, selector) => page.locator(`${selector}[open]`).waitFor();
const escape = async (page) => {
  await page.keyboard.press('Escape');
  await wait(400);
};
const typed = (page) => page.evaluate(() => [document.querySelector('#thread-subject')?.value, document.querySelector('#thread-text')?.value].join('|'));

async function form(page) {
  await page.locator('#board-new-thread').first().click();
  await seen(page, FORM);
}

async function filled(page) {
  await form(page);
  await page.locator('#thread-subject').fill('hello');
  await page.locator('#thread-text').fill(WORDS);
  await wait(300);
}

async function oneEscape(page, question, window) {
  await seen(page, question);
  await wait(200);
  await escape(page);
  expect(await up(page, window), `escape on ${question} closed ${window} too`);
  expect(!(await up(page, question)), `escape did not close ${question}`);
}

const leaving = (press) => async (page) => {
  await filled(page);
  await press(page);
  await oneEscape(page, '#thread-keep', FORM);
  expect((await typed(page)) === `hello|${WORDS}`, `the form holds ${await typed(page)}`);
  await escape(page);
  expect(await up(page, '#thread-keep'), 'the next escape does not ask again');
  expect(await up(page, FORM), 'the next escape closed the form');
};

const CASES = {
  'keep as draft, asked by escape': ['/board/g', leaving((page) => page.keyboard.press('Escape'))],
  'keep as draft, asked by the x': ['/board/g', leaving((page) => page.locator('#new-thread-close').click())],
  'keep as draft, asked by cancel': ['/board/g', leaving((page) => page.locator('#thread-cancel').click())],
  'delete draft': [
    '/board/g',
    async (page) => {
      await form(page);
      await page.locator('#thread-tab-drafts').click();
      await page.locator('#thread-draft-delete').click();
      await oneEscape(page, '#draft-delete', FORM);
      expect((await page.evaluate(() => JSON.parse(window.localStorage.getItem('board.drafts')).length)) === 1, 'the draft is gone');
      await escape(page);
      expect(!(await up(page, FORM)), 'the next escape does not close a form with nothing in it');
    },
    { drafts: [draft] }
  ],
  'the format window over a form with words': [
    '/board/g',
    async (page) => {
      await filled(page);
      await page.locator('#thread-format').click();
      await oneEscape(page, '[id^=thread-format][data-sheet]', FORM);
      expect(!(await up(page, '#thread-keep')), 'escape on the format window asks to keep a draft');
    }
  ],
  'a file window closed with nothing picked': [
    '/board/g',
    async (page) => {
      await form(page);
      await page.evaluate(() => {
        const input = document.querySelector('#new-thread-dialog input[type=file]');
        input.dispatchEvent(new Event('cancel', { bubbles: true }));
      });
      await wait(300);
      expect(await up(page, FORM), 'the form is gone');
    }
  ],
  'human check notice over the name pick': [
    '/oauth?pick',
    async (page) => {
      await oneEscape(page, '#oauth-turnstile-failed', '#oauth-pick');
      expect((await page.locator('#oauth-name').inputValue()) === 'newname', 'the name is gone');
      await page.keyboard.press('Escape');
      const left = await page.locator('#oauth-pick').waitFor({ state: 'detached' }).then(() => true, () => false);
      expect(left, 'the next escape does not leave');
    },
    { answers: GUEST }
  ]
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES)
      .map(([name, one]) => ({ name: `${engine}: ${name}`, one }))
      .filter(({ name }) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [path, run, how = {}] = job.one;
          const { context, page } = await open(browser, path, how);
          try {
            await run(page);
            console.log(`PASS  ${job.name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${job.name}: ${e.message.split('\n')[0]}`);
            if (SHOTS) {
              mkdirSync(SHOTS, { recursive: true });
              await page.screenshot({ path: join(SHOTS, `${job.name.replace(/\W+/g, '-')}.png`) });
            }
          } finally {
            await context.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
