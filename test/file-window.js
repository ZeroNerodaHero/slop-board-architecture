const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const HOST = new URL(BASE).host;
const NOW = Date.now();
const SRC = '/api/board-files/f1';
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

const pdfOf = () => {
  const parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>'];
  let out = '%PDF-1.4\n';
  const at = parts.map((part, i) => {
    const from = out.length;
    out += `${i + 1} 0 obj${part}endobj\n`;
    return `${String(from).padStart(10, '0')} 00000 n \n`;
  });
  return `${out}xref\n0 4\n0000000000 65535 f \n${at.join('')}trailer<</Size 4/Root 1 0 R>>\nstartxref\n${out.length}\n%%EOF`;
};
const FILES = {
  text: { name: 'notes.txt', type: 'text/plain', body: 'one line\ntwo lines' },
  pdf: { name: 'plan.pdf', type: 'application/pdf', body: pdfOf() }
};
const board = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, category: 'main', postMax: 2000 };

async function open(browser, kind, { answer = 200, cut = null, width = 1280, refuse = false, lacks = '' } = {}) {
  const file = FILES[kind];
  const now = { answer, cut, asks: 0, reports: [], parts: [] };
  const context = await browser.newContext({ viewport: { width, height: 800 }, serviceWorkers: 'block', hasTouch: width < 768 });
  if (lacks) await context.addInitScript(lacks);
  await context.addInitScript((refuse) => {
    delete window.SharedWorker;
    if (!refuse) return;
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('refused', 'NotAllowedError'));
    const run = document.execCommand.bind(document);
    document.addEventListener('copy', () => (window.took = document.activeElement?.value ?? ''), true);
    document.execCommand = (...command) => refuse !== 'all' && run(...command);
  }, refuse);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== HOST, (route) => route.abort());
  await context.route(/\/assets\/pdf[-.]/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    now.parts.push(path);
    if (now.cut?.test(path)) return route.abort('connectionreset');
    if (!lacks || !path.includes('worker')) return route.continue();
    const response = await route.fetch();
    return route.fulfill({ response, body: `${lacks};${await response.text()}` });
  });
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (path === SRC) {
      now.asks += 1;
      if (now.answer === 'cut') return route.abort('connectionreset');
      return route.fulfill(now.answer === 200 ? { status: 200, contentType: file.type, body: file.body } : { status: now.answer, contentType: 'text/html', body: '<h1>no</h1>' });
    }
    if (path === '/api/errors') now.reports.push(JSON.parse(route.request().postData() || '{}'));
    if (path === '/api/me') return json({ name: null });
    if (path === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (path === '/api/boards') return json({ boards: [board], totals: board, at: NOW });
    if (path.endsWith('/mine')) return json({ postIds: [] });
    if (path.endsWith('/threads')) return json({ board, threads: [], next: null });
    if (path.endsWith('/threads/one')) {
      const post = { id: 1, text: 'see the file', at: NOW, op: true, images: [], audio: null, file: { id: 'f1', kind, name: file.name, size: 999, src: SRC, pages: 1 }, reply: null };
      return json({ board, thread: { subject: 'a file', archived: false, closed: false, replies: 0, images: 0, views: 1, hasMoreAfter: false, posts: [post] } });
    }
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/board/tech/one`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator(`button:has-text("${file.name}"), [aria-label*="${file.name}"]`).first().click();
  const box = page.locator('dialog[open]');
  await box.waitFor();
  const again = async () => {
    await box.locator('#file-failed').evaluate((el) => el.setAttribute('data-pressed-before', ''));
    await box.getByRole('button', { name: 'try again' }).click();
    await box.locator('#file-failed[data-pressed-before]').waitFor({ state: 'detached' });
  };
  const shown = () => (kind === 'pdf' ? box.locator('canvas') : box.getByText('two lines')).waitFor();
  const settled = async () => {
    await box.locator('#file-failed, [data-media-gone]').waitFor();
    return box.locator('[data-media-gone]').count();
  };
  return { page, box, now, again, shown, settled, close: () => context.close() };
}

const fails = (kind, how, width) => async (browser) => {
  const { box, now, again, shown, settled, close } = await open(browser, kind, { ...how, width });
  expect((await settled()) === 0, 'a file that only failed to load says "removed"');
  expect((await box.locator('#file-failed').innerText()).includes('could not load'), 'the window does not say that it could not load');
  await again();
  expect((await settled()) === 0, 'the second failure says "removed"');
  Object.assign(now, { answer: 200, cut: null });
  await again();
  await shown();
  expect((await box.locator('#file-failed').count()) === 0, 'the words stay over the file');
  await close();
};
const gone = (kind, answer) => async (browser) => {
  const { box, settled, close } = await open(browser, kind, { answer });
  expect((await settled()) === 1, `a file that answers ${answer} does not say "removed"`);
  expect((await box.getByRole('button', { name: 'try again' }).count()) === 0, 'a removed file can be tried again');
  await close();
};

const CASES = {};
for (const kind of Object.keys(FILES)) {
  for (const answer of [503, 429, 'cut']) CASES[`${kind}: ${answer}, then good`] = fails(kind, { answer }, answer === 503 ? 390 : 1280);
  for (const answer of [404, 410]) CASES[`${kind}: ${answer} is removed`] = gone(kind, answer);
}
CASES['pdf: the viewer is cut off, then good'] = fails('pdf', { cut: /\/pdf-/ }, 1280);
CASES['pdf: the worker is cut off, then good'] = fails('pdf', { cut: /\/pdf\.worker/ }, 1280);
CASES['pdf: one answer, one ask'] = async (browser) => {
  const { now, shown, close } = await open(browser, 'pdf');
  await shown();
  expect(now.asks === 1, `the file was asked for ${now.asks} times`);
  await close();
};
const LACKS = {
  'chrome 110 and safari 16': 'delete Promise.withResolvers; delete Promise.try; delete URL.parse; delete AbortSignal.any; delete ArrayBuffer.prototype.transferToFixedLength',
  'chrome 120 and safari 17.4': 'delete Promise.try; delete URL.parse'
};
for (const [name, lacks] of Object.entries(LACKS)) {
  CASES[`pdf: what ${name} lack is not needed`] = async (browser) => {
    const today = await open(browser, 'pdf');
    await today.shown();
    const older = await open(browser, 'pdf', { lacks });
    await older.shown();
    const [now, then] = [today, older].map((one) => [...new Set(one.now.parts)].sort());
    expect(now.length === 2 && then.length === 2, `a browser of today takes ${now}, an older one ${then}`);
    expect(now.every((part) => !then.includes(part)), `both take ${now}`);
    await Promise.all([today.close(), older.close()]);
  };
}
CASES['text: a refused copy says so and reports nothing'] = async (browser) => {
  const { page, box, now, shown, close } = await open(browser, 'text', { refuse: 'all' });
  await shown();
  await box.getByRole('button', { name: 'copy' }).click();
  await page.getByText('could not copy').waitFor();
  await page.getByText('could not copy').waitFor({ state: 'hidden' });
  const thrown = now.reports.filter((one) => ['error', 'rejection', 'crash'].includes(one.kind)).map((one) => one.message);
  expect(thrown.length === 0, `an error report was sent: ${thrown}`);
  await close();
};
CASES['text: without the clipboard the copy still takes the text'] = async (browser) => {
  const { page, box, shown, close } = await open(browser, 'text', { refuse: 'clipboard' });
  await shown();
  await box.getByRole('button', { name: 'copy' }).click();
  await page.waitForFunction(() => window.took !== undefined);
  const took = await page.evaluate(() => window.took);
  expect(took === FILES.text.body, `copied ${JSON.stringify(took)}`);
  await close();
};

(async () => {
  let bad = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const rows = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    const lane = async () => {
      for (let row = rows.shift(); row; row = rows.shift()) {
        try {
          await row[1](browser);
          console.log(`ok    ${engine} ${row[0]}`);
        } catch (err) {
          bad += 1;
          console.log(`FAIL  ${engine} ${row[0]}: ${String(err.message).split('\n')[0]}`);
        }
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  if (bad) process.exit(1);
})();
