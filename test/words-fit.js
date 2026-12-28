const fs = require('fs');
const path = require('path');
const { chromium } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const UID = '00000000-0000-0000-0000-000000000001';
const KEY = { user_id: UID, name: 'billy', kid: 'k1a2b3c4d5e6f708', x25519: 'AAAA', ed25519: 'AAAA', binding_sig: 'AAAA', created_ms: 1765000000000 };
const PASSKEY = { cred_hash: 'abcdef0123456789', cred_id: 'Y3JlZA', label: 'macbook', created_at: 1765000000000, last_used_at: null, prf_salt: 'AAAA', wrapped: 'AAAA', iv: 'AAAA', kid: KEY.kid };
const LIST = fs.readFileSync(path.join(__dirname, '../frontend/node_modules/@scure/bip39/wordlists/english.js'), 'utf8').match(/\x60([a-z\n]+)\x60/)[1].trim().split('\n');
const LONG = LIST.filter((w) => w.length === Math.max(...LIST.map((x) => x.length)));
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
async function open(browser, viewport, mobile, size, locked, { passkeys = [PASSKEY], link = false } = {}) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  await context.addInitScript((size) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('nick', JSON.stringify('billy'));
    localStorage.setItem('settings.textSize', JSON.stringify(size));
    localStorage.setItem('settings.userTab.v1', JSON.stringify('security'));
  }, size);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/api/me') return json({ id: UID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/shield/config') return json({ enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys: true, link, optin: true }, allowed: true, rp_id: new URL(BASE).hostname, moderation_keys: [], limits: {} });
    if (p === '/api/shield/me') return json({ key: locked ? KEY : null, history: [], logins: 2 });
    if (p === '/api/shield/passkeys') return json({ passkeys: locked ? passkeys : [] });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/explore') return json({ yours: [], discover: [], groups_per_owner: 3 });
    if (['/api/following', '/api/groups', '/api/search', '/api/dms'].includes(p)) return json([]);
    if (req.method() !== 'GET') return json(null, 403);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  if (mobile) {
    await page.locator('#user-drawer-open').tap();
    await page.locator('#settings').tap();
    await page.locator('#tab-security').tap();
  } else {
    await page.locator('#settings').first().waitFor({ state: 'attached', timeout: 20000 });
    await page.waitForTimeout(800);
    await page.locator('#settings').first().dispatchEvent('click');
  }
  await page.waitForSelector('#shield-settings', { state: 'visible' });
  await page.waitForTimeout(700);
  return { context, page };
}
const sheetNow = (page) =>
  page.evaluate(() => {
    const sheet = document.querySelector('#shield-unlock-sheet');
    const box = (id) => {
      const el = sheet.querySelector(id);
      const r = el && el.getBoundingClientRect();
      return r && { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) };
    };
    const grid = sheet.querySelector('ol');
    const edge = grid && grid.getBoundingClientRect().right;
    const fields = [...sheet.querySelectorAll('ol input')].map((i) => i.getBoundingClientRect());
    return {
      height: sheet.offsetHeight,
      typing: document.activeElement instanceof HTMLInputElement,
      cut: fields.filter((r) => r.right > edge + 0.05).length,
      cols: new Set(fields.map((r) => Math.round(r.left))).size,
      title: box('#shield-unlock-title'),
      grid: box('ol'),
      scan: box('#shield-sheet-scan'),
      back: box('#shield-sheet-back, #shield-sheet-words-back'),
      paste: box('#shield-sheet-paste'),
      unlock: box('#shield-sheet-unlock')
    };
  });
const overflowing = (page, sel, long) =>
  page.evaluate(
    ([sel, long]) => {
      const root = document.querySelector(sel);
      const lis = [...root.querySelectorAll('ol li')].filter((l) => !l.closest('[inert]'));
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const box = root.getBoundingClientRect();
      const bad = new Set();
      const word = (li) => li.querySelector('input') || li.lastElementChild.querySelector('span') || li.lastElementChild;
      for (let k = 0; k < long.length; k += lis.length) {
        lis.forEach((li, j) => {
          const w = word(li);
          if (w instanceof HTMLInputElement) set.call(w, long[(k + j) % long.length]);
          else w.textContent = long[(k + j) % long.length];
        });
        for (const li of lis) {
          const w = word(li);
          const cell = w instanceof HTMLInputElement ? w : li.lastElementChild;
          const text = w instanceof HTMLInputElement ? w.value : w.textContent;
          if (w.scrollWidth > w.clientWidth || cell.scrollWidth > cell.clientWidth || getComputedStyle(w).textOverflow === 'ellipsis' || li.getBoundingClientRect().right > Math.min(box.right, innerWidth)) bad.add(text);
        }
      }
      return { bad: [...bad], cols: new Set(lis.map((l) => Math.round(l.getBoundingClientRect().left))).size };
    },
    [sel, long]
  );
(async () => {
  const browser = await chromium.launch();
  const sizes = [
    ['desktop', { width: 1280, height: 860 }, false, 3],
    ['390px', { width: 390, height: 844 }, true, 2]
  ];
  const jobs = [];
  for (const [label, viewport, mobile, cols] of sizes) {
    for (const size of [100, 125]) {
      jobs.push(() => step('view and quick check grids fit every 8-letter word, ' + label + ', text ' + size + '%', async () => {
        const { context, page } = await open(browser, viewport, mobile, size, false);
        try {
          await page.click('#shield-setup');
          await page.waitForSelector('#shield-setup-dialog[open]');
          await page.waitForTimeout(500);
          await page.click('#shield-intro-next');
          await page.waitForSelector('#shield-kit-words');
          await page.waitForTimeout(500);
          expect(!(await page.locator('#shield-setup-dialog').innerText()).includes('write these down'), 'copy row is back');
          const view = await overflowing(page, '#shield-setup-dialog', LONG);
          expect(!view.bad.length, 'clipped in view: ' + view.bad.join(' '));
          expect(view.cols === cols, 'expected ' + cols + ' columns, got ' + view.cols);
          await page.click('#shield-wrote');
          await page.waitForTimeout(500);
          const ids = await page.$$eval('#shield-setup-dialog input[id^="shield-confirm-"]', (is) => is.map((i) => i.id));
          expect(ids.length === 2, 'quick check asks for ' + ids.length + ' words, not 2');
          for (const word of LONG) {
            for (const id of ids) await page.fill('#' + id, word);
            const over = await page.$$eval('#shield-setup-dialog input[id^="shield-confirm-"]', (is) => is.filter((i) => i.scrollWidth > i.clientWidth).length);
            expect(!over, 'clipped in quick check: ' + word);
          }
          return LONG.length + ' words, ' + view.cols + ' columns';
        } finally {
          await context.close();
        }
      }));
      jobs.push(() => step('input grid fits every typed 8-letter word, ' + label + ', text ' + size + '%', async () => {
        const { context, page } = await open(browser, viewport, mobile, size, true);
        try {
          await page.click('#shield-open-unlock');
          await page.waitForSelector('#shield-unlock-sheet[open]');
          await page.waitForTimeout(700);
          await page.click('#shield-sheet-words');
          await page.waitForSelector('#shield-unlock-sheet ol input');
          await page.waitForTimeout(500);
          const ids = await page.$$eval('#shield-unlock-sheet ol input', (is) => is.map((i) => i.id));
          for (let i = 0; i < ids.length; i++) await page.fill('#' + ids[i], LONG[i]);
          const grid = await overflowing(page, '#shield-unlock-sheet', LONG);
          expect(!grid.bad.length, 'clipped in input grid: ' + grid.bad.join(' '));
          return LONG.length + ' words, ' + grid.cols + ' columns';
        } finally {
          await context.close();
        }
      }));
    }
  }
  const phones = [320, 360, 390, 393, 402, 430].flatMap((width) => [100, 125].map((size) => [width, size]));
  const checkPhone = ([width, size]) =>
    step('scan at the start, whole boxes, one height, ' + width + 'px, text ' + size + '%', async () => {
      const seen = [];
      for (const passkeys of [[], [PASSKEY]]) {
        const { context, page } = await open(browser, { width, height: 860 }, true, size, true, { passkeys, link: true });
        try {
          await page.click('#shield-open-unlock');
          await page.waitForSelector('#shield-unlock-sheet[open]');
          await page.waitForTimeout(700);
          const first = await sheetNow(page);
          expect(!first.typing, 'a word field has the focus, so the keyboard opens');
          expect(await page.locator('#shield-sheet-scan').getAttribute('aria-label') === 'scan qr code', 'scan is not named in full');
          expect((await page.locator('#shield-sheet-scan').innerText()).trim() === 'scan', 'scan says something else');
          if (passkeys.length) await page.click('#shield-sheet-words');
          await page.waitForSelector('#shield-sheet-word-1');
          await page.waitForTimeout(200);
          const words = await sheetNow(page);
          const start = passkeys.length ? words.back : words.scan;
          expect(!words.cut, words.cut + ' boxes are cut off');
          expect(words.cols === (width === 320 && size === 125 ? 1 : 2), words.cols + ' columns');
          const over = await overflowing(page, '#shield-unlock-sheet', LONG);
          expect(!over.bad.length, 'clipped: ' + over.bad.join(' '));
          expect(!passkeys.length || !words.scan, 'scan is offered twice');
          expect(start.left === words.grid.left && start.right < words.paste.left, 'the start button is not at the left of the row');
          expect(start.top === words.unlock.top && start.bottom === words.unlock.bottom, 'the start button is not as high as unlock');
          expect(words.grid.top - words.title.bottom <= 24 * (size / 100), 'the words begin ' + (words.grid.top - words.title.bottom) + 'px under the title');
          if (passkeys.length) await page.click('#shield-sheet-words-back');
          await page.click('#shield-sheet-scan');
          await page.waitForSelector('#shield-scan');
          await page.waitForTimeout(200);
          const scanning = await sheetNow(page);
          seen.push(first.height, words.height, scanning.height);
        } finally {
          await context.close();
        }
      }
      expect(new Set(seen).size === 1, 'the sheet changes its height: ' + seen.join(' '));
      return seen[0] + 'px high';
    });
  jobs.push(...phones.map((phone) => () => checkPhone(phone)));
  const lanes = Array.from({ length: 4 }, async () => {
    for (let job; (job = jobs.shift()); ) await job();
  });
  await Promise.all(lanes);
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
