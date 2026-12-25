const { existsSync, readFileSync } = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('./browser');
const DIST = path.resolve(process.env.DIST || path.join(__dirname, '../frontend/dist'));
const UID = '00000000-0000-0000-0000-000000000001';
const API_MS = 100;
const LANES = Number(process.env.LANES || 4);
const LIMIT_MS = 250;
const FOLLOWS_WAIT_MS = [400, 10000];
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const POST = { id: 1, text: 'first', at: 1765000000000, op: true, images: [], audio: null, file: null, reply: null };
const FRIEND = { name: 'bob', verified: false, oauth_verified: false, avatar: null, presence: 'online' };
const PAGES = [
  ['home', '/'],
  ['a board', '/board/random'],
  ['a thread', '/board/random/hello'],
  ['a group', '/groups/woods'],
  ['the groups page', '/groups'],
  ['a profile', '/profile/ann']
];
const PICTURED = [...PAGES.filter(([, to]) => !/^\/(groups\/|profile)/.test(to)), ['the board list', '/board'], ['site news', '/news'], ['people', '/people']];
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    results.push(true);
    console.log('PASS  ' + name.padEnd(62) + ' ' + String(Date.now() - t0).padStart(6) + ' ms  ' + (info || ''));
  } catch (e) {
    results.push(false);
    console.log('FAIL  ' + name.padEnd(62) + ' ' + String(Date.now() - t0).padStart(6) + ' ms\n      ' + e.message);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
function answer(p, login) {
  if (p === '/api/me') return login ? [200, { id: UID, name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true }] : [401, { error: 'not logged in' }];
  if (p === '/api/config/turnstile') return [200, { enabled: false, siteKey: null }];
  if (p === '/api/notifications') return [200, { settings: {}, items: [] }];
  if (p === '/api/explore') return [200, { yours: [], discover: [], groups_per_owner: 3 }];
  if (p === '/api/boards') return [200, { boards: [BOARD], totals: BOARD, at: 1 }];
  if (p === '/api/board-threads') return [200, { boards: [{ slug: 'random', threads: [], next: null }] }];
  if (p === '/api/me/board-filters') return [200, { words: [] }];
  if (p === '/api/feed') return [200, { posts: [] }];
  if (p.endsWith('/mine')) return [200, { postIds: [] }];
  if (/\/threads\/[^/]+$/.test(p)) return [200, { board: BOARD, thread: { subject: 'hello', archived: false, closed: false, posts: [POST], hasMoreAfter: false } }];
  if (p.endsWith('/threads')) return [200, { board: BOARD, threads: [], next: null }];
  if (p === '/api/people') return [200, [FRIEND]];
  if (p === '/api/following') return [200, login ? [{ ...FRIEND, bio: '', followed_at: '2026-01-01T00:00:00Z', mutual: false }] : []];
  if (['/api/groups', '/api/search', '/api/dms'].includes(p)) return [200, []];
  return [404, null];
}
const site = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p.startsWith('/api/')) {
    const [status, body] = answer(p, /login=1/.test(req.headers.cookie || ''));
    setTimeout(() => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    }, API_MS);
    return;
  }
  const asset = p.startsWith('/assets/');
  const wanted = path.join(DIST, p);
  const file = wanted.startsWith(DIST + path.sep) && path.extname(p) && existsSync(wanted) ? wanted : asset ? null : path.join(DIST, 'index.html');
  if (!file) return res.writeHead(404, { 'cache-control': 'no-store' }).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': asset ? 'public, max-age=31536000, immutable' : 'no-cache' });
  res.end(readFileSync(file));
});
async function open(browser, base, { login, phone }) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, serviceWorkers: 'block' });
  if (login) await context.addCookies([{ name: 'login', value: '1', url: base }]);
  await context.addInitScript(() => {
    delete window.SharedWorker;
    window.__drawn = 0;
    const look = () => {
      const area = document.querySelector('#page');
      if (area && area.firstElementChild) window.__drawn = performance.now();
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  return { context, page };
}
const watch = (page, selector) =>
  page.addInitScript((wanted) => {
    window.__seen = false;
    const look = () => {
      if (document.querySelector(wanted)) window.__seen = true;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, selector);
async function visit(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  const waited = await page.waitForFunction(() => {
    const me = performance.getEntriesByType('resource').find((entry) => new URL(entry.name).pathname === '/api/me');
    return window.__drawn > 0 && me ? { ms: Math.round(window.__drawn - me.startTime) } : null;
  });
  return (await waited.jsonValue()).ms;
}
(async () => {
  if (!existsSync(path.join(DIST, 'index.html'))) throw new Error(`no build in ${DIST}: run npm run build in frontend first`);
  await new Promise((ready) => site.listen(0, '127.0.0.1', ready));
  const base = `http://127.0.0.1:${site.address().port}`;
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] });
  const jobs = [false, true].flatMap((phone) => [false, true].flatMap((login) => PAGES.map((page) => [phone, login, ...page])));
  const lane = async () => {
    for (let job; (job = jobs.shift()); ) {
      const [phone, login, name, to] = job;
      await step(`${phone ? 'phone' : 'desktop'}, ${login ? 'logged in' : 'logged out'}: ${name} is drawn at once on return`, async () => {
        const { context, page } = await open(browser, base, { login, phone });
        await visit(page, base + to);
        const waited = Math.min(await visit(page, base + to), await visit(page, base + to));
        await context.close();
        expect(waited <= LIMIT_MS, `the page area stayed empty for ${waited} ms after asking who you are, want at most ${LIMIT_MS}`);
        return `${waited} ms`;
      });
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  for (const to of ['/login', '/signup']) {
    await step(`logged in: ${to} never shows the sign-in form on return`, async () => {
      const { context, page } = await open(browser, base, { login: true });
      await watch(page, '#auth-name');
      await page.goto(base + to);
      await page.goto(base + to);
      await page.waitForFunction(() => document.querySelector('#auth-dialog')?.innerText.includes('carry on'));
      const seen = await page.evaluate(() => ({ form: window.__seen, focus: document.activeElement.id }));
      await context.close();
      expect(!seen.form, 'the sign-in form showed before the answer to who you are');
      expect(seen.focus === 'auth-close', `the focus is on "${seen.focus}", want the close button`);
    });
  }
  for (const login of [false, true]) {
    for (const [name, to] of PICTURED) {
      await step(`phone, ${login ? 'logged in' : 'logged out'}: ${name} never shows a grey circle for your picture on return`, async () => {
        const { context, page } = await open(browser, base, { login, phone: true });
        await watch(page, '#phone-you [aria-label="loading who you are"], #phone-you .animate-pulse');
        await page.goto(base + to);
        await page.goto(base + to);
        await page.waitForSelector('#phone-you #user-drawer-open');
        const seen = await page.evaluate(() => window.__seen);
        await context.close();
        expect(!seen, 'the grey circle showed before the answer to who you are');
      });
    }
  }
  await step('logged in: people you follow never show as not followed', async () => {
    const { context, page } = await open(browser, base, { login: true });
    await page.addInitScript(([usual, long]) => {
      const real = window.setTimeout;
      window.__stretched = 0;
      window.setTimeout = (fn, ms, ...rest) => {
        if (ms !== usual) return real(fn, ms, ...rest);
        window.__stretched += 1;
        return real(fn, long, ...rest);
      };
    }, FOLLOWS_WAIT_MS);
    await watch(page, '#person-follow-bob[data-following="false"]');
    await page.goto(base + '/people');
    await page.goto(base + '/people');
    await page.waitForSelector('#person-follow-bob[data-following="true"]');
    const seen = await page.evaluate(() => ({ follow: window.__seen, stretched: window.__stretched }));
    await context.close();
    expect(seen.stretched > 0, `the page has no wait of ${FOLLOWS_WAIT_MS[0]} ms any more, the test cannot make it longer`);
    expect(!seen.follow, 'the button said follow before it said following');
  });
  await browser.close();
  site.close();
  const failed = results.filter((r) => !r).length;
  console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
