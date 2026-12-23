const { chromium, request } = require('playwright');
const { execSync } = require('child_process');
const BASE = (process.env.BASE_URL || 'https://127.0.0.1').replace(/\/$/, '');
const LOCAL = process.env.LOCAL === '1';
const REPO = require('path').join(__dirname, '..');
const RUN = Date.now().toString(36).slice(-5);
const NAME = `pr${RUN}`;
const CLAIMED = 'rp1';
const PW = `a password for ${RUN} 3!`;
const ARGS = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required'];
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  const ms = () => String(Date.now() - t0).padStart(6);
  try {
    const info = await fn();
    if (info && typeof info === 'object' && info.skip) {
      results.push('skip');
      console.log(`SKIP  ${name.padEnd(70)} ${ms()} ms  ${info.skip}`);
      return;
    }
    results.push('pass');
    console.log(`PASS  ${name.padEnd(70)} ${ms()} ms  ${info || ''}`);
  } catch (e) {
    results.push('fail');
    console.log(`FAIL  ${name.padEnd(70)} ${ms()} ms\n      ${String(e.message).split('\n').join('\n      ')}`);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const compose = (cmd) => execSync(`docker compose ${cmd}`, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const onlineIn = (service) => {
  const raw = compose(`exec -T ${service} bash -c 'exec 3<>/dev/tcp/127.0.0.1/4100; printf "GET /online HTTP/1.0\\r\\n\\r\\n" >&3; cat <&3'`);
  return JSON.parse(raw.slice(raw.indexOf('{')));
};
const online = () => {
  const all = {};
  for (const service of ['events', 'chat']) for (const [name, n] of Object.entries(onlineIn(service))) all[name] = (all[name] || 0) + n;
  return all;
};

async function pollUntil(fn, until, { timeout, interval = 300, label }) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeout) {
    last = await fn();
    if (until(last)) return last;
    await sleep(interval);
  }
  throw new Error(`${label}: timed out after ${timeout} ms; last value: ${JSON.stringify(last)}`);
}

(async () => {
  const api = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const presenceOf = async (name) => (await (await api.get(`/api/users/${name}`)).json()).presence;
  const presenceIs = (name, want, timeout = 5000) => pollUntil(() => presenceOf(name), (p) => p === want, { timeout, label: `${name} is ${want}` });
  const shownIs = (page, selector, want, timeout = 5000) => page.waitForSelector(`${selector}[data-presence="${want}"]`, { timeout });
  const heard = (page, want, timeout = 5000) => page.waitForFunction((w) => window.__heard === w, want, { timeout });
  const pick = async (page, choice) => {
    await page.click(`label[for="presence-${choice}"]`);
    expect(await page.isChecked(`#presence-${choice}`), `#presence-${choice} is not checked`);
  };
  const openProfile = async (page) => {
    await page.hover('#user-panel');
    await page.waitForSelector('#user-panel[data-open="true"]', { timeout: 10000 });
    await page.click('#settings');
    await page.waitForSelector('#user-modal[open]', { timeout: 5000 });
    await page.click('#tab-profile');
    await page.waitForSelector('#panel-profile', { timeout: 5000 });
  };
  const openInspectorFromSettings = async (page) => {
    await page.hover('#user-panel');
    await page.waitForSelector('#user-panel[data-open="true"]', { timeout: 10000 });
    await page.click('#settings');
    await page.waitForSelector('#user-modal[open]', { timeout: 5000 });
    await page.click('#tab-advanced');
    await page.waitForSelector('#inspector-open-settings', { timeout: 15000 });
    await page.click('#inspector-open-settings');
    await page.waitForSelector('#inspector-panel[open]', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#user-modal', { state: 'detached', timeout: 5000 });
    await page.waitForSelector('#inspector-panel[open]', { timeout: 5000 });
  };

  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: !process.env.HEADED, args: ARGS });
  const ctxA = await browser.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] });
  const ctxB = await browser.newContext({ ignoreHTTPSErrors: true });
  const a = await ctxA.newPage();
  const w = await ctxB.newPage();

  await step(`${NAME} signs up and is offline`, async () => {
    const up = await ctxA.request.post('/api/signup', { data: { name: NAME, password: PW } });
    expect(up.status() === 201, `signup of ${NAME} got ${up.status()}`);
    const word = await presenceOf(NAME);
    expect(word === 'offline', `${NAME} reads ${word}`);
    return word;
  });

  await step(`a watcher of presence:${NAME} on /rt hears offline, pushed, with no poll of the api`, async () => {
    let asked = 0;
    w.on('request', (r) => {
      if (new RegExp(`/api/users/${NAME}$`).test(r.url())) asked++;
    });
    await w.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await w.evaluate((name) => {
      window.__heard = null;
      window.__frames = 0;
      const ws = new WebSocket(`wss://${location.host}/rt`);
      ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', v: 1 }));
      ws.onmessage = (e) => {
        const f = JSON.parse(e.data);
        if (f.type === 'ready') ws.send(JSON.stringify({ type: 'sub', rev: 1, topics: [`presence:${name}`] }));
        if (f.type === 'presence' && f.name === name) {
          window.__heard = f.presence;
          window.__frames++;
        }
      };
      window.__watcher = ws;
    }, NAME);
    await heard(w, 'offline', 15000);
    await sleep(6000);
    expect(asked === 0, `the watcher asked /api/users/${NAME} ${asked} time(s)`);
    return `${await w.evaluate(() => window.__frames)} frame(s)`;
  });

  await step(`a tab as ${NAME}: the api says online within 5s, the square is green, the watcher is told`, async () => {
    await a.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await a.hover('#user-panel');
    await a.waitForSelector('#my-presence', { timeout: 15000 });
    await presenceIs(NAME, 'online');
    await shownIs(a, '#my-presence', 'online');
    await heard(w, 'online');
    return 'pushed';
  });

  await step('the inspector setting on: the frames are kept from here', async () => {
    await a.hover('#user-panel');
    await a.click('#settings');
    await a.waitForSelector('#user-modal[open]', { timeout: 5000 });
    await a.click('#tab-advanced');
    await a.waitForSelector('#inspector', { timeout: 5000 });
    await a.click('#inspector');
    expect(await a.isChecked('#inspector'), '#inspector is not checked');
    await a.waitForSelector('#inspector-open-settings', { timeout: 5000 });
    await a.keyboard.press('Escape');
    await a.waitForSelector('#user-modal', { state: 'detached', timeout: 5000 });
  });

  await step('do not disturb: the api, the square, the watcher, all within 3s, no reload', async () => {
    await openProfile(a);
    await pick(a, 'dnd');
    await presenceIs(NAME, 'dnd', 3000);
    await shownIs(a, '#my-presence', 'dnd', 3000);
    await heard(w, 'dnd', 3000);
    await a.keyboard.press('Escape');
    await a.waitForSelector('#user-modal', { state: 'detached', timeout: 5000 });
  });

  await step('appear offline: the watcher and the api read offline while the tab is open; the chooser still knows', async () => {
    await openProfile(a);
    await pick(a, 'invisible');
    await presenceIs(NAME, 'offline', 3000);
    await heard(w, 'offline', 3000);
    await shownIs(a, '#my-presence', 'offline', 3000);
    expect(await a.isChecked('#presence-invisible'), 'the card forgot the choice');
    await a.keyboard.press('Escape');
    await a.waitForSelector('#user-modal', { state: 'detached', timeout: 5000 });
  });

  await step('the inspector: a me frame, a presence frame, the filter narrows', async () => {
    await openInspectorFromSettings(a);
    await a.waitForSelector('#inspector-frames li[data-source="/events"][data-type="me"], #inspector-frames li[data-source="/rt"][data-type="me"]', { timeout: 5000 });
    await a.fill('#inspector-filter', 'invisible');
    await a.waitForFunction(() => {
      const rows = [...document.querySelectorAll('#inspector-frames li[data-source]')];
      return rows.length > 0 && rows.every((li) => /invisible/i.test(li.textContent || ''));
    }, null, { timeout: 5000 });
    await a.fill('#inspector-filter', '');
    const count = await a.textContent('#inspector-count');
    expect(/\d+ of the last \d+/.test(count || ''), `count line: ${count}`);
    await a.click('#inspector-close');
    return count;
  });

  let a2 = null;
  await step('two tabs, one socket: the second tab knows the word at once; locally /online counts one socket', async () => {
    for (const close of ['#user-modal-close', '#inspector-close']) if (await a.$(close)) await a.click(close);
    await openProfile(a);
    await pick(a, 'online');
    await a.keyboard.press('Escape');
    await a.waitForSelector('#user-modal', { state: 'detached', timeout: 5000 });
    await presenceIs(NAME, 'online', 5000);
    a2 = await ctxA.newPage();
    await a2.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await shownIs(a2, '#my-presence', 'online', 5000);
    const cdp = await browser.newBrowserCDPSession();
    const { targetInfos } = await cdp.send('Target.getTargets');
    const workers = targetInfos.filter((t) => t.type === 'shared_worker' && /events|rt\.worker/.test(t.url));
    await cdp.detach();
    expect(workers.length === 2, `${workers.length} events worker(s) for two browsers with three pages (want 2): ${workers.map((t) => t.url).join(', ')}`);
    if (!LOCAL) return `2 workers for 3 pages; /online is on the box`;
    const sockets = online();
    expect(sockets[NAME] === 1, `/online says ${JSON.stringify(sockets)} (want ${NAME}: 1)`);
    return `2 workers, ${NAME}: 1 socket`;
  });

  await step('one of two tabs closes: still online. the last one closes: offline within 5s, at once, not at the ttl', async () => {
    await a.close();
    await sleep(3000);
    expect((await presenceOf(NAME)) === 'online', 'offline after one of two tabs closed');
    await a2.close();
    await presenceIs(NAME, 'offline', 5000);
    await heard(w, 'offline', 5000);
  });

  await step(`a guest hello naming ${CLAIMED} is nobody, and ${CLAIMED} is never online`, async () => {
    const res = await api.post('/api/signup', { data: { name: CLAIMED, password: PW } });
    expect([201, 409].includes(res.status()), `signup got ${res.status()}`);
    const c = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
    await c.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    const first = await c.evaluate(
      (name) =>
        new Promise((resolve) => {
          const ws = new WebSocket(`wss://${location.host}/events`);
          ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', nick: name }));
          ws.onmessage = (e) => resolve(JSON.parse(e.data));
          ws.onerror = () => resolve({ type: 'error', error: 'socket error' });
          setTimeout(() => resolve({ type: 'timeout' }), 8000);
        }),
      CLAIMED
    );
    expect(first.type === 'me' && first.name === null && first.presence === 'offline', `got ${JSON.stringify(first)}`);
    await sleep(1000);
    expect((await presenceOf(CLAIMED)) === 'offline', `${CLAIMED} reads ${await presenceOf(CLAIMED)}`);
    await c.context().close();
    if (!LOCAL) return 'a nobody';
    expect(compose(`exec -T redis redis-cli exists seen:${CLAIMED}`) === '0', `seen:${CLAIMED} exists`);
    return 'a nobody, no seen key';
  });

  await step('local: the seen set has a ttl in (0, 90], and comes back within 35s after a DEL', async () => {
    if (!LOCAL) return { skip: 'redis is on the box' };
    const ctxC = await browser.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
    const login = await ctxC.request.post('/api/login', { data: { name: NAME, password: PW } });
    expect(login.status() === 200, `login got ${login.status()}`);
    const p = await ctxC.newPage();
    await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await presenceIs(NAME, 'online', 5000);
    const ttl = Number(compose(`exec -T redis redis-cli ttl seen:${NAME}`));
    expect(ttl > 0 && ttl <= 90, `ttl ${ttl}`);
    compose(`exec -T redis redis-cli del seen:${NAME}`);
    expect((await presenceOf(NAME)) === 'offline', 'still online right after DEL');
    await presenceIs(NAME, 'online', 35000);
    await ctxC.close();
    await presenceIs(NAME, 'offline', 5000);
    return `ttl ${ttl}, back after the refresh`;
  });

  await browser.close();
  await api.dispose();
  const failed = results.filter((r) => r === 'fail').length;
  const skipped = results.filter((r) => r === 'skip').length;
  console.log(`\n${failed ? 'FAIL' : 'PASS'}  ${results.length - failed - skipped}/${results.length}${skipped ? `  (${skipped} skipped)` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
