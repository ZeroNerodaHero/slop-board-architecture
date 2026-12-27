const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NAME = 'ann';
const MOD = 'ControlOrMeta';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const LOOKS = [
  ['bold', '**', `${MOD}+b`],
  ['italic', '*', `${MOD}+i`],
  ['strike', '~~', `${MOD}+Shift+x`]
];
const SPOTS = [
  ['first', '', ' today'],
  ['middle', 'my page ', ' today'],
  ['last', 'my page ', '']
];
const STARTS = [
  { name: 'a new box', md: '' },
  { name: 'a new box typed in and emptied', md: '', typed: 'see me', keys: [`${MOD}+a`, 'Backspace'] },
  { name: 'a box with one line', md: 'see', typed: ' ', before: 'see ' },
  { name: 'an emptied box', md: 'see me', keys: [`${MOD}+a`, 'Backspace'], few: true },
  { name: 'a box rubbed out letter by letter', md: 'see me', keys: Array(6).fill('Backspace'), few: true },
  { name: 'an empty box and backspace', md: '', keys: ['Backspace', 'Delete', 'Backspace'], few: true },
  { name: 'an emptied box and backspace', md: 'see\n\nme', keys: [`${MOD}+a`, 'Backspace', 'Backspace', 'Backspace'], few: true },
  { name: 'an emptied list and backspace', md: '- see me', keys: [`${MOD}+a`, 'Backspace', 'Backspace', 'Backspace'], few: true },
  { name: 'an emptied quote and backspace', md: '> see me', keys: [`${MOD}+a`, 'Backspace', 'Backspace', 'Backspace'], few: true },
  { name: 'an emptied link', md: '[see me](https://x.example/a)', keys: [`${MOD}+a`, 'Backspace'], few: true },
  { name: 'a link cut out and backspace', md: '[see me](https://x.example/a)', keys: [`${MOD}+a`, `${MOD}+x`, 'Backspace'], few: true },
  { name: 'two emptied links and backspace', md: '[see](https://x.example/a)\n\n[me](https://x.example/b)', keys: [`${MOD}+a`, 'Backspace', 'Backspace'], few: true }
];
const joined = (...parts) => parts.join('').trim();
const CASES = [];
const add = (name, start, want, act, { rows = 1, only } = {}) => CASES.push({ name: `${name}, ${start.name}`, start, want: joined(start.before ?? '', want), act, rows, only });

for (const start of STARTS) {
  for (const [look, mark, key] of LOOKS)
    for (const by of ['key', 'button'])
      for (const [spot, before, after] of SPOTS)
        if (!start.few || (by === 'key' && spot === 'middle')) add(`${look} by ${by}, ${spot} word`, start, `${before}${mark}is new${mark}${after}`, async ({ page, press }) => {
          const turn = () => (by === 'key' ? page.keyboard.press(key) : press(`#about-set-format-${look}`));
          await page.keyboard.type(before);
          await turn();
          await page.keyboard.type('is new');
          if (!after) return;
          await turn();
          await page.keyboard.type(after);
        });
  add('a plain line', start, 'my page is new today', ({ page }) => page.keyboard.type('my page is new today'));
  if (start.few) continue;
  add('stars typed', start, 'my page **is new** today', ({ page }) => page.keyboard.type('my page **is new** today'));
  add('a word picked and made bold', start, 'my page **new** today', async ({ page }) => {
    await page.keyboard.type('my page new');
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press(`${MOD}+b`);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press(`${MOD}+b`);
    await page.keyboard.type(' today');
  });
  add('enter behind a bold word', start, 'my **page**\n\nis *new*', async ({ page }) => {
    await page.keyboard.type('my ');
    await page.keyboard.press(`${MOD}+b`);
    await page.keyboard.type('page');
    await page.keyboard.press(`${MOD}+b`);
    await page.keyboard.press('Enter');
    await page.keyboard.type('is ');
    await page.keyboard.press(`${MOD}+i`);
    await page.keyboard.type('new');
  }, { rows: 2 });
  add('a word composed in bold', start, 'my **日本** today', async ({ page, compose }) => {
    await page.keyboard.type('my ');
    await page.keyboard.press(`${MOD}+b`);
    await compose(['n', 'に', 'にほ', 'にほん'], '日本');
    await page.keyboard.press(`${MOD}+b`);
    await page.keyboard.type(' today');
  }, { only: 'chromium' });
  add('a dead key', start, 'été **à** new', async ({ page, compose }) => {
    await compose(['´'], 'é');
    await page.keyboard.type('t');
    await compose(['´'], 'é');
    await page.keyboard.type(' ');
    await page.keyboard.press(`${MOD}+b`);
    await compose(['`'], 'à');
    await page.keyboard.press(`${MOD}+b`);
    await page.keyboard.type(' new');
  }, { only: 'chromium' });
  add('a bigger size, then typed on', start, '', async ({ page, press }) => {
    await page.keyboard.type('my page');
    await press('#about-set-format-size-more');
    await page.keyboard.type(' today');
  });
  CASES.at(-1).want = `{lg|${joined(start.before ?? '', 'my page today')}}`;
}

const block = (id, n, md) => ({
  id, kind: 'text', col: 1 + (n % 2) * 8, row: 1 + 4 * Math.floor(n / 2), w: 8, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});

async function open(browser, engine, phone, doc) {
  const { defaultBrowserType, ...device } = phone ? playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'] : {};
  const viewport = phone ? { width: 390, height: 844 } : { width: 1280, height: 860 };
  const context = await browser.newContext({ ...device, viewport, screen: viewport, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const own = () => ({ cols: 16, pcols: 3, blocks: doc.blocks, cut: false, changed: true, version: doc.version, age: 0, now: Date.now(), followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } });
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|media)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p === '/api/me') return json({ id: '00000000-0000-0000-0000-000000000001', name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === `/api/users/${NAME}`) return json({ name: NAME, bio: '', verified: true, avatar: null, presence: 'online', followers: 3, has_page: true });
    if (p.endsWith('/presets')) return json({ slots: [null, null, null] });
    if (req.method() === 'PUT' && p.endsWith('/about-blocks')) {
      const { blocks, stamp } = req.postDataJSON();
      Object.assign(doc, { blocks, version: stamp });
      return json(own());
    }
    if (/\/about-blocks(\/draft)?$/.test(p)) return json(own());
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/news'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return { context, page };
}

const watchRows = (ink) =>
  ink.evaluate((el) => {
    const count = () => {
      const tops = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const at = document.createRange();
        at.selectNodeContents(walk.currentNode);
        for (const { top, bottom, width } of at.getClientRects()) {
          const middle = (top + bottom) / 2;
          if (width > 0 && !tops.some((one) => Math.abs(one - middle) < (bottom - top) / 2)) tops.push(middle);
        }
      }
      window.mostRows = Math.max(window.mostRows, tops.length);
    };
    window.mostRows = 0;
    window.countRows = count;
    el.addEventListener('input', count);
  });

async function write({ start, act }, page, taps, id) {
  const press = (selector) => (taps ? page.locator(selector).first().tap() : page.locator(selector).first().click());
  await page.locator(`#about-canvas [data-block="${id}"] > [role=button]`).focus();
  await page.keyboard.press('Enter');
  const ink = page.locator(`#about-modal-ink-${id}-md`);
  await ink.waitFor();
  await ink.evaluate((el) => new Promise((done) => {
    const look = () => (document.activeElement === el ? done() : requestAnimationFrame(look));
    look();
  }));
  if (start.typed) await page.keyboard.type(start.typed);
  for (const key of start.keys ?? []) await page.keyboard.press(key);
  await watchRows(ink);
  const compose = async (letters, word) => {
    const cdp = await page.context().newCDPSession(page);
    for (const text of letters) await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await cdp.send('Input.insertText', { text: word });
    await cdp.detach();
  };
  await act({ page, press, compose });
  const rows = await page.evaluate(() => {
    window.countRows();
    return window.mostRows;
  });
  const html = await ink.evaluate((el) => el.innerHTML);
  await press('#about-modal-close');
  await ink.waitFor({ state: 'detached' });
  return { rows, html };
}

async function batch(browser, engine, phone, cases) {
  const ids = cases.map((_, n) => `firstline${String(n).padStart(2, '0')}`);
  const doc = { version: 'startversion-1', blocks: cases.map(({ start }, n) => block(ids[n], n, start.md)) };
  const { context, page } = await open(browser, engine, phone, doc);
  const thrown = [];
  page.on('pageerror', (err) => thrown.push(err.message));
  try {
    await page.goto(`${BASE}/profile/${NAME}`);
    await page.locator('#about-edit:not([disabled])').click();
    await page.locator('#about-undo').waitFor();
    const seen = [];
    for (const [n, one] of cases.entries()) seen.push(await write(one, page, phone && engine === 'chromium', ids[n]).catch((err) => ({ rows: 0, html: err.message.split('\n')[0] })));
    const saved = () => ids.map((id) => doc.blocks.find((b) => b.id === id)?.md);
    for (const end = Date.now() + 5000; Date.now() < end && saved().some((md, n) => md !== cases[n].want); ) await wait(50);
    return cases.map(({ name, want, rows }, n) => {
      const md = saved()[n];
      const ok = md === want && seen[n].rows === rows && !thrown.length;
      const why = ok ? '' : `: saved ${JSON.stringify(md)}, not ${JSON.stringify(want)}, on ${seen[n].rows} rows, not ${rows}, from ${seen[n].html} ${thrown.join()}`;
      return { ok, line: `${engine} ${phone ? 'phone' : 'computer'}: ${name}${why}` };
    });
  } finally {
    await context.close();
  }
}

(async () => {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    try {
      const jobs = [];
      for (const phone of [false, true]) {
        const chosen = CASES.filter(({ name, only }) => (!only || only === engine) && ONLY.test(`${engine} ${phone ? 'phone' : 'computer'}: ${name}`));
        for (let at = 0; at < chosen.length; at += 12) jobs.push([phone, chosen.slice(at, at + 12)]);
      }
      await Promise.all(Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift())
          for (const { ok, line } of await batch(browser, engine, ...job)) {
            ran += 1;
            if (!ok) failed += 1;
            console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`);
          }
      }));
    } finally {
      await browser.close();
    }
  }
  if (!ran) failed = 1;
  console.log(failed ? `${failed} of ${ran} failed` : `${ran} of ${ran} pass`);
  process.exit(failed ? 1 : 0);
})();
