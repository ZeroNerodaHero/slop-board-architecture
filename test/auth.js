const { chromium, request } = require('playwright');
const { execSync } = require('child_process');
const BASE = process.env.BASE_URL || 'https://127.0.0.1';
const LOCAL = process.env.LOCAL === '1';
const REPO = require('path').join(__dirname, '..');
const RUN = Date.now().toString(36).slice(-5);
const NAME = 'acct' + RUN;
const PW = 'correct horse battery 9!';
const NEW = 'renamed' + RUN;
let CURRENT = NAME;
const ARGS = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--ignore-certificate-errors'];
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    results.push(true);
    console.log(`PASS  ${name.padEnd(62)} ${String(Date.now() - t0).padStart(6)} ms  ${info || ''}`);
  } catch (e) {
    results.push(false);
    console.log(`FAIL  ${name.padEnd(62)} ${String(Date.now() - t0).padStart(6)} ms\n      ${e.message}`);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const body = async (res) => {
  try {
    return await res.json();
  } catch {
    return null;
  }
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const busyFor = async (res) => {
  const said = res.status() === 429 ? await body(res) : null;
  return said && /^too many requests/.test(said.error) ? said.retry_after : 0;
};
const patient = (ctx) => {
  const post = ctx.post.bind(ctx);
  ctx.post = async (...args) => {
    const res = await post(...args);
    const wait = await busyFor(res);
    if (!wait) return res;
    await sleep(wait * 1000 + 500);
    return post(...args);
  };
  return Object.assign(ctx, { rush: post });
};
const press = async (p, button, path) => {
  const once = async () => {
    const [res] = await Promise.all([p.waitForResponse((r) => new URL(r.url()).pathname === path, { timeout: 10000 }), p.click(button)]);
    return res;
  };
  const wait = await busyFor(await once());
  if (!wait) return;
  await p.keyboard.press('Escape');
  await sleep(wait * 1000 + 500);
  await once();
};
const logIn = async (p, name, password) => {
  await p.fill('#auth-name', name);
  await p.fill('#auth-password', password);
  await press(p, '#auth-submit', '/api/login');
};

(async () => {
  const owner = patient(await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true }));
  const anon = patient(await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true }));

  await step('sign up: short, no-number and no-symbol passwords 400, good one 201, /api/me knows me', async () => {
    const short = await owner.post('/api/signup', { data: { name: NAME, password: 'short' } });
    expect(short.status() === 400, `short password got ${short.status()}`);
    const noNumber = await owner.post('/api/signup', { data: { name: NAME, password: 'no number here!' } });
    const noSymbol = await owner.post('/api/signup', { data: { name: NAME, password: 'no symbol here 9' } });
    expect(noNumber.status() === 400 && noSymbol.status() === 400, `no number got ${noNumber.status()}, no symbol got ${noSymbol.status()}`);
    const res = await owner.post('/api/signup', { data: { name: NAME, password: PW } });
    expect(res.status() === 201, `signup got ${res.status()} ${JSON.stringify(await body(res))}`);
    const cookie = res.headers()['set-cookie'] || '';
    expect(/login=[0-9a-f]{64}/.test(cookie) && /HttpOnly/i.test(cookie) && /Secure/i.test(cookie) && /SameSite=Lax/i.test(cookie), `cookie: ${cookie}`);
    const me = await body(await owner.get('/api/me'));
    const nobody = await body(await anon.get('/api/me'));
    expect(me && me.name === NAME, `me = ${JSON.stringify(me)}`);
    expect(nobody && nobody.name === null, `anonymous me = ${JSON.stringify(nobody)}`);
    return `as ${NAME}`;
  });

  await step('the name is taken now: a second signup is 409', async () => {
    const res = await anon.post('/api/signup', { data: { name: NAME, password: 'another password 4!' } });
    expect(res.status() === 409, `got ${res.status()}`);
    for (const name of ['anon', 'Anonymous']) {
      const kept = await anon.post('/api/signup', { data: { name, password: PW } });
      expect(kept.status() === 400 && /kept/.test((await body(kept)).error), `a signup as ${name} got ${kept.status()}`);
    }
    return 'and anon and anonymous are kept, 400';
  });

  await step('the bio of a claimed name: anonymous 401, another account 403, the owner 200', async () => {
    const no = await anon.put(`/api/users/${NAME}`, { data: { bio: 'not mine' } });
    expect(no.status() === 401, `anonymous got ${no.status()}`);
    const stranger = patient(await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true }));
    const up = await stranger.post('/api/signup', { data: { name: 'else' + RUN, password: PW } });
    expect(up.status() === 201, `another account's signup got ${up.status()}`);
    const theirs = await stranger.put(`/api/users/${NAME}`, { data: { bio: 'not mine' } });
    expect(theirs.status() === 403, `another account got ${theirs.status()}`);
    await stranger.dispose();
    const yes = await owner.put(`/api/users/${NAME}`, { data: { bio: 'mine' } });
    expect(yes.status() === 200, `owner got ${yes.status()}`);
    const read = await body(await anon.get(`/api/users/${NAME}`));
    expect(read.bio === 'mine', `bio is ${JSON.stringify(read)}`);
    return 'bio stays "mine"';
  });

  await step('log out, wrong password 401, unknown name 401 (same words), right one 200', async () => {
    const out = await owner.post('/api/logout');
    expect(out.status() === 204, `logout got ${out.status()}`);
    const cleared = out.headers()['set-cookie'] || '';
    expect(/login=;/.test(cleared) && /Max-Age=0/i.test(cleared), `logout did not clear the cookie: ${cleared}`);
    const gone = await body(await owner.get('/api/me'));
    expect(gone.name === null, `after logout me = ${JSON.stringify(gone)}`);
    const wrong = await owner.post('/api/login', { data: { name: NAME, password: 'nope nope nope' } });
    const unknown = await owner.post('/api/login', { data: { name: 'nobody' + RUN, password: PW } });
    const w = await body(wrong);
    const u = await body(unknown);
    expect(wrong.status() === 401 && unknown.status() === 401 && w.error === u.error, `wrong ${wrong.status()} "${w && w.error}", unknown ${unknown.status()} "${u && u.error}"`);
    const right = await owner.post('/api/login', { data: { name: NAME.toUpperCase(), password: PW } });
    expect(right.status() === 200, `right password got ${right.status()}`);
    const me = await body(await owner.get('/api/me'));
    expect(me.name === NAME, `me = ${JSON.stringify(me)}`);
    return `"${w.error}"`;
  });

  await step('change password: old one stops working, new one works', async () => {
    const bad = await owner.post('/api/password', { data: { old: 'wrong', new: 'a brand new password 7!' } });
    expect(bad.status() === 403, `wrong old got ${bad.status()}`);
    const ok = await owner.post('/api/password', { data: { old: PW, new: 'a brand new password 7!' } });
    expect(ok.status() === 204, `change got ${ok.status()}`);
    const still = await body(await owner.get('/api/me'));
    expect(still.name === NAME, 'the changing login was logged out');
    const old = await anon.post('/api/login', { data: { name: NAME, password: PW } });
    const fresh = await anon.post('/api/login', { data: { name: NAME, password: 'a brand new password 7!' } });
    expect(old.status() === 401 && fresh.status() === 200, `old ${old.status()}, new ${fresh.status()}`);
    await anon.post('/api/logout');
    return 'and this login survived';
  });

  await step('nobody: /api/password and /api/logout-all are 401. logout-all ends the other device too', async () => {
    const pw = await anon.post('/api/password', { data: { old: 'a brand new password 7!', new: 'yet another password 5!' } });
    const all = await anon.post('/api/logout-all');
    expect(pw.status() === 401 && all.status() === 401, `nobody got ${pw.status()} and ${all.status()}`);
    const phone = await anon.post('/api/login', { data: { name: NAME, password: 'a brand new password 7!' } });
    expect(phone.status() === 200, `second device got ${phone.status()}`);
    const out = await owner.post('/api/logout-all');
    expect(out.status() === 204, `logout-all got ${out.status()}`);
    const first = await body(await owner.get('/api/me'));
    const second = await body(await anon.get('/api/me'));
    expect(first.name === null && second.name === null, `after logout-all: ${JSON.stringify(first)} and ${JSON.stringify(second)}`);
    return 'both devices out';
  });

  await step('a password typed decomposed (200 raw chars) logs in composed: nfkc first, then the length rule', async () => {
    const name = 'nfc' + RUN;
    const decomposed = 'e\u0301'.repeat(100) + '1!';
    const composed = '\u00e9'.repeat(100) + '1!';
    const up = await anon.post('/api/signup', { data: { name, password: decomposed } });
    expect(up.status() === 201, `signup got ${up.status()} ${JSON.stringify(await body(up))}`);
    const same = await anon.post('/api/login', { data: { name, password: decomposed } });
    const other = await anon.post('/api/login', { data: { name, password: composed } });
    expect(same.status() === 200 && other.status() === 200, `decomposed ${same.status()}, composed ${other.status()}`);
    await anon.post('/api/logout');
    return 'é × 100, both spellings';
  });

  await step('15 wrong passwords on one name at once: 10 are 401, 5 are 429, and the 16th is 429', async () => {
    let name = 'lock' + RUN;
    const guess = () => Promise.all(Array.from({ length: 15 }, (_, i) => anon.rush('/api/login', { data: { name, password: 'wrong guess ' + i } })));
    let burst = await guess();
    const wait = Math.max(...(await Promise.all(burst.map(busyFor))));
    if (wait) {
      await sleep(wait * 1000 + 500);
      name = 'bolt' + RUN;
      burst = await guess();
    }
    const codes = burst.map((r) => r.status());
    const wrong = codes.filter((c) => c === 401).length;
    const limited = codes.filter((c) => c === 429).length;
    expect(wrong === 10 && limited === 5, `burst got ${codes.sort().join(' ')}`);
    const again = await anon.post('/api/login', { data: { name, password: 'guess again' } });
    expect(again.status() === 429 && /too many tries/.test((await body(again)).error), `16th try got ${again.status()} ${JSON.stringify(await body(again))}`);
    return `"${(await body(again)).error}"`;
  });

  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true, args: ARGS });
  const fresh = async () => (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();

  await step('the login page: the user panel shows me, ?next= lands on that page', async () => {
    const p = await fresh();
    await p.goto(`${BASE}/login?next=/people`, { waitUntil: 'domcontentloaded' });
    await logIn(p, NAME, 'a brand new password 7!');
    await p.waitForFunction((n) => document.querySelector('#me')?.textContent === n, NAME, { timeout: 10000 });
    await p.waitForURL((u) => u.pathname === '/people', { timeout: 10000 });
    await p.close();
    return 'then /people';
  });

  await step('?next=/\\evil.com (a browser reads it as //evil.com) is not a place to land: home instead', async () => {
    const p = await fresh();
    await p.goto(`${BASE}/login?next=${encodeURIComponent('/\\evil.com')}`, { waitUntil: 'domcontentloaded' });
    await logIn(p, NAME, 'a brand new password 7!');
    await p.waitForFunction((n) => document.querySelector('#me')?.textContent === n, NAME, { timeout: 10000 });
    const url = new URL(p.url());
    expect(url.origin === new URL(BASE).origin && url.pathname === '/', `landed on ${p.url()}`);
    await p.close();
    return `landed on ${url.pathname}`;
  });

  await step('log out from the user panel: the name box is free again', async () => {
    const p = await fresh();
    await p.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    await logIn(p, NAME, 'a brand new password 7!');
    await p.hover('#user-panel');
    await p.waitForSelector('#logout', { timeout: 10000 });
    await press(p, '#logout', '/api/logout');
    await p.waitForSelector('#login-link', { timeout: 10000 });
    const me = await body(await anon.get('/api/me'));
    expect(me.name === null, 'anon context should still be nobody');
    await p.close();
    return 'the panel shows log in';
  });

  const PW2 = 'a brand new password 7!';
  const OTHER = 'other' + RUN;

  await step('rename: nobody 401, wrong password 403, own name 400, a kept name 400, a taken name 409', async () => {
    const nobody = await anon.post('/api/name', { data: { name: NEW, password: PW2 } });
    expect(nobody.status() === 401, `nobody got ${nobody.status()}`);
    const login = await owner.post('/api/login', { data: { name: NAME, password: PW2 } });
    expect(login.status() === 200, `login got ${login.status()}`);
    const me = await body(await owner.get('/api/me'));
    expect(me.id && me.name === NAME && me.renamed_at === null, `me before: ${JSON.stringify(me)}`);
    const wrong = await owner.post('/api/name', { data: { name: NEW, password: 'not the password' } });
    const same = await owner.post('/api/name', { data: { name: NAME, password: PW2 } });
    const kept = await owner.post('/api/name', { data: { name: 'anon', password: PW2 } });
    const up = await anon.post('/api/signup', { data: { name: OTHER, password: PW } });
    expect(up.status() === 201, `signup of ${OTHER} got ${up.status()}`);
    await anon.post('/api/logout');
    const taken = await owner.post('/api/name', { data: { name: OTHER, password: PW2 } });
    expect(wrong.status() === 403, `wrong password got ${wrong.status()}`);
    expect(same.status() === 400, `the own name got ${same.status()}`);
    expect(kept.status() === 400 && /kept/.test((await body(kept)).error), `a kept name got ${kept.status()} ${JSON.stringify(await body(kept))}`);
    expect(taken.status() === 409, `a taken name got ${taken.status()}`);
    return `id ${me.id.slice(0, 8)}…  403 400 400 409`;
  });

  await step('rename: same id, the other device stays in', async () => {
    const device = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
    const second = await device.post('/api/login', { data: { name: NAME, password: PW2 } });
    expect(second.status() === 200, `the other device's login got ${second.status()}`);
    const before = await body(await owner.get('/api/me'));
    const res = await owner.post('/api/name', { data: { name: NEW, password: PW2 } });
    const got = await body(res);
    if (res.status() === 200) CURRENT = NEW;
    expect(res.status() === 200 && got.name === NEW && got.id === before.id && got.renamed_at, `rename got ${res.status()} ${JSON.stringify(got)}`);
    const after = await body(await owner.get('/api/me'));
    const other = await body(await device.get('/api/me'));
    expect(after.name === NEW && after.id === before.id, `me after: ${JSON.stringify(after)}`);
    expect(other.name === NEW && other.id === before.id, `the other device sees ${JSON.stringify(other)}`);
    await device.dispose();
    return `${NAME} → ${NEW}, id ${before.id.slice(0, 8)}… kept`;
  });

  await step('the old name is held: signup 409, another rename waits', async () => {
    const up = await anon.post('/api/signup', { data: { name: NAME, password: PW } });
    expect(up.status() === 409, `a signup on the held name got ${up.status()}`);
    const again = await owner.post('/api/name', { data: { name: 'again' + RUN, password: PW2 } });
    expect(again.status() === 403 && /again from/.test((await body(again)).error), `a second rename got ${again.status()}`);
    const old = await anon.get(`/api/users/${NAME}`);
    const now = await body(await anon.get(`/api/users/${NEW}`));
    expect(old.status() === 404 && now.verified === true, `the old name got ${old.status()} ${JSON.stringify(await body(old))}, new verified ${now.verified}`);
    return `${NAME} held for ${NEW}`;
  });

  await step('the pages: logging in as the new name shows it, and the profile tab holds the name box for 30 days', async () => {
    const p = await fresh();
    await p.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    await logIn(p, NEW, PW2);
    await p.waitForFunction((n) => document.querySelector('#me')?.textContent === n, NEW, { timeout: 10000 });
    await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 10000 });
    await p.hover('#user-panel');
    await p.waitForSelector('#user-panel[data-open="true"]', { timeout: 10000 });
    await p.click('#settings');
    await p.waitForSelector('#user-modal[open]', { timeout: 5000 });
    await p.click('#tab-profile');
    await p.waitForSelector('#profile-new-name', { timeout: 10000 });
    await p.waitForFunction(() => /\d+ days? left/.test(document.querySelector('#profile-rename-cooldown')?.getAttribute('aria-label') || ''), null, { timeout: 10000 });
    const note = await p.getAttribute('#profile-rename-cooldown', 'aria-label');
    expect((await p.isDisabled('#profile-new-name')) && (await p.inputValue('#profile-new-name')) === NEW, `the name box holds ${await p.inputValue('#profile-new-name')} and must be off until the wait ends`);
    await p.close();
    return `#me is ${NEW}; "${(note || '').trim()}"`;
  });

  if (LOCAL) {
    await step('api passwd <name> prints a new password that works, and ends the logins', async () => {
      const before = await owner.post('/api/login', { data: { name: CURRENT, password: 'a brand new password 7!' } });
      expect(before.status() === 200, `login before passwd got ${before.status()}`);
      const out = execSync(`docker compose exec -T api api passwd ${CURRENT}`, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      const pw = (out.match(/new password is\s+(\S+)/) || [])[1];
      expect(pw, `no password in: ${out}`);
      const dead = await body(await owner.get('/api/me'));
      expect(dead.name === null, `a login survived passwd: ${JSON.stringify(dead)}`);
      const old = await anon.post('/api/login', { data: { name: CURRENT, password: 'a brand new password 7!' } });
      const fresh = await anon.post('/api/login', { data: { name: CURRENT, password: pw } });
      expect(old.status() === 401 && fresh.status() === 200, `old ${old.status()}, printed one ${fresh.status()}`);
      let refused = '';
      try {
        execSync(`docker compose exec -T api api passwd ${NAME}`, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) {
        refused = String(e.stderr || e.stdout || e.message);
      }
      expect(/held/.test(refused), `passwd on the held name: ${refused || 'went through'}`);
      return `"${pw}"; the held ${NAME} refused`;
    });

    execSync(`docker compose exec -T redis sh -c "for p in 'rl:login:*' 'rl:signup:*'; do redis-cli --scan --pattern \\"\\$p\\" | xargs -r redis-cli del; done"`, { cwd: REPO, stdio: 'ignore' });
  }

  await browser.close();
  await owner.dispose();
  await anon.dispose();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${failed ? 'FAIL' : 'PASS'}  ${results.length - failed}/${results.length}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
