const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { chromium, webkit } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const OLD_API = process.env.OLD_API === '1';
const NAME = 'garage';
const GONE = 'deleted message';
const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false };
const ROOM = { name: NAME, badge: 'car', color: '#f2cc60', about: '', members: 5, mine: false, owner: false, icon: null, banner: null, perms: PERMS, roles: [], channels: [{ name: 'general', about: '', home: true, can_delete: false }], roster: [], roster_next: null };
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const lineOf = (n, from, text, reply) => ({ id: `${T0 + n * 60000}-0`, from, channel: 'general', text, verified: false, groups: [], avatar: null, at: T0 + n * 60000, images: [], reactions: [], ...(reply ? { reply } : {}) });
const quoteOf = (line, more) => ({ id: line.id, from: line.from, text: line.text, verified: false, ...more });
const early = Array.from({ length: 60 }, (_, n) => lineOf(n, `user${n % 4}`, `early words ${n}`));
const older = lineOf(61, 'mia', 'older secret about the gearbox');
const between = Array.from({ length: 48 }, (_, n) => lineOf(62 + n, `user${n % 4}`, `lap ${n} was clean`));
const first = lineOf(120, 'rob', 'secret plan for friday');
const kept = lineOf(121, 'ana', 'bring the blue one');
const picture = lineOf(122, 'rob', '');
const toOlder = lineOf(123, 'leo', 'answer about older', quoteOf(older));
const toFirst = lineOf(124, 'mia', 'answer about friday', quoteOf(first));
const toKept = lineOf(125, 'leo', 'answer about blue', quoteOf(kept));
const toPicture = lineOf(126, 'ana', 'answer about picture', quoteOf(picture, { images: 1 }));
const ALL = [...early, older, ...between, first, kept, picture, toOlder, toFirst, toKept, toPicture];
const ROUNDS = [
  [false, true],
  [false, false],
  [true, true]
];
const SECRETS = ['secret', 'rob', 'gearbox'];
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok ? '' : info}`);
};

async function open(browser, phone, member) {
  const host = new URL(BASE).host;
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, serviceWorkers: 'block' } : { viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: 'dark' }));
  });
  const deleted = new Set();
  const sockets = [];
  await context.routeWebSocket(/.*/, (ws) => {
    sockets.push(ws);
    ws.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev, topics, refused: [], evicted: [] }));
    });
  });
  const told = (lines) =>
    lines.filter((line) => !deleted.has(line.id)).map((line) => (line.reply && deleted.has(line.reply.id) && !OLD_API ? { ...line, reply: { id: line.reply.id, gone: true } } : line));
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|avatars?|media)\//, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (path === '/api/me') return member ? json({ id: 'u1', name: 'tester', renamed_at: null, has_password: true, held: [], oauth_verified: true }) : json({ error: 'not logged in' }, 401);
    if (path === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (path.endsWith('/rt/ticket')) return json({ ticket: 'a'.repeat(32), ttl: 30 });
    if (path === `/api/groups/${NAME}`) return json({ ...ROOM, mine: member });
    if (path === `/api/groups/${NAME}/messages`) return json({ general: told(ALL.slice(-50)) });
    if (path === `/chat/${NAME}/general/before`) {
      const at = url.searchParams.has('id') ? ALL.findIndex((line) => line.id === url.searchParams.get('id')) : ALL.length;
      return json({ lines: told(ALL.slice(Math.max(0, at - 50), at)) });
    }
    if (path === `/chat/${NAME}/general/search`) return json({ lines: told(ALL.filter((line) => line.text.includes(url.searchParams.get('q')))).reverse() });
    return json({ error: 'not found' }, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const enter = async () => {
    await page.goto(`${BASE}/groups/${NAME}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#chat-lines', { state: 'attached' });
    const tab = page.locator('[aria-controls="panel-chat"]').first();
    await tab.or(row(page, toPicture)).first().waitFor();
    if (phone && (await tab.count())) await tab.tap();
    await row(page, toPicture).waitFor();
    await page.waitForTimeout(400);
  };
  const remove = (line) => {
    deleted.add(line.id);
    sockets.at(-1).send(JSON.stringify({ type: 'delete', topic: `chat:${NAME}/general`, id: line.id }));
  };
  return { page, enter, remove, close: () => context.close() };
}

const row = (page, line) => page.locator(`#chat-lines [data-id="${line.id}"]`);

const quote = (page, line) =>
  row(page, line)
    .locator('[data-reply-quote]')
    .evaluate((el) => ({ text: el.textContent.trim(), pressed: el.querySelectorAll('button,a').length, media: el.querySelectorAll('img,video,audio').length, italic: [...el.querySelectorAll('span')].some((s) => getComputedStyle(s).fontStyle === 'italic'), height: el.getBoundingClientRect().height }));

async function turns(page, line) {
  await page.waitForFunction(([id, words]) => document.querySelector(`#chat-lines [data-id="${id}"] [data-reply-quote]`)?.textContent.trim() === words, [line.id, GONE], { timeout: 4000 }).catch(() => undefined);
  return quote(page, line);
}

const bare = (q) => q.text === GONE && !q.pressed && !q.media && q.italic;

async function shoot(page, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function round(browser, engine, phone, member) {
  const who = `${engine} ${phone ? 'phone' : 'computer'} ${member ? 'member' : 'visitor'}`;
  const { page, enter, remove, close } = await open(browser, phone, member);
  try {
    await enter();
    const whole = await quote(page, toFirst);
    check(`${who}: a reply quotes its message`, whole.text.includes('secret plan for friday') && whole.pressed === 1, JSON.stringify(whole));
    remove(first);
    const now = await turns(page, toFirst);
    check(`${who}: the quote says deleted at once`, bare(now), JSON.stringify(now));
    check(`${who}: the quote keeps its height`, now.height === whole.height, `${whole.height} to ${now.height}`);
    remove(picture);
    check(`${who}: a quoted picture says deleted at once`, bare(await turns(page, toPicture)));
    const far = await quote(page, toOlder);
    check(`${who}: a message further up is not called deleted`, far.text.includes(older.text), JSON.stringify(far));
    remove(older);
    check(`${who}: a deleted message further up is`, bare(await turns(page, toOlder)));
    const other = await quote(page, toKept);
    check(`${who}: another quote stays whole`, other.text.includes(kept.text) && other.pressed === 1, JSON.stringify(other));
    await enter();
    const after = await Promise.all([toFirst, toPicture, toOlder].map((line) => quote(page, line)));
    check(`${who}: all say deleted after a reload`, after.every(bare), JSON.stringify(after));
    check(`${who}: the kept one is whole after a reload`, (await quote(page, toKept)).text.includes(kept.text));
    const words = await page.locator('#chat-lines').innerText();
    check(`${who}: nothing of the deleted ones is on the page`, !SECRETS.some((secret) => words.includes(secret)), SECRETS.filter((secret) => words.includes(secret)).join());
    await shoot(page, `${engine}-${phone ? 'phone' : 'computer'}`);
    if (!phone && member) {
      await row(page, kept).hover();
      await row(page, kept).getByRole('button', { name: /^reply/ }).first().click();
      const bar = page.getByText('replying to').first();
      await bar.waitFor();
      const before = await bar.evaluate((el) => el.getBoundingClientRect().height);
      remove(kept);
      await turns(page, toKept);
      check(`${who}: the reply box says deleted too`, (await bar.innerText()).replace(/\s+/g, ' ').trim() === `replying to ${GONE}`, await bar.innerText());
      check(`${who}: the reply box keeps its height`, (await bar.evaluate((el) => el.getBoundingClientRect().height)) === before);
    }
  } catch (e) {
    check(`${who}: runs to its end`, false, e.message);
  }
  await close();
}

(async () => {
  const types = { chromium, webkit };
  const engines = process.env.ENGINE ? [process.env.ENGINE] : ['chromium', 'webkit'];
  for (const engine of engines) {
    const browser = await types[engine].launch();
    for (const [phone, member] of ROUNDS) await round(browser, engine, phone, member);
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all good');
  process.exit(failed ? 1 : 0);
})();
