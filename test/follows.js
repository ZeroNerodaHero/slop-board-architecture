const { chromium, request } = require('playwright');
const { execSync } = require('child_process');
const BASE = process.env.BASE_URL || 'https://127.0.0.1';
const LOCAL = process.env.LOCAL === '1';
const REPO = require('path').join(__dirname, '..');
const RUN = Date.now().toString(36).slice(-5);
const FAN = 'fan' + RUN;
const STAR = 'star' + RUN;
const FREE = 'free' + RUN;
const RENAMED = 'nova' + RUN;
const PW = 'correct horse battery 9!';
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
const find = (list, name) => (Array.isArray(list) ? list.find((f) => f.name === name) : undefined);

(async () => {
  const fan = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const star = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const anon = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });

  await step('nobody: follow 401, the list 401, a profile says 0 followers and not following, search answers', async () => {
    const up = await star.post('/api/signup', { data: { name: STAR, password: PW } });
    expect(up.status() === 201, `signup of ${STAR} got ${up.status()}`);
    const f = await anon.post(`/api/users/${STAR}/follow`);
    const l = await anon.get('/api/following');
    expect(f.status() === 401 && l.status() === 401, `nobody got ${f.status()} and ${l.status()}`);
    const p = await body(await anon.get(`/api/users/${STAR}`));
    expect(p.followers === 0 && p.following === false, `profile says ${JSON.stringify(p)}`);
    const hits = await body(await anon.get(`/api/search?q=${STAR.slice(0, 6)}`));
    expect(Array.isArray(hits) && find(hits, STAR) && find(hits, STAR).following === false, `search says ${JSON.stringify(hits)}`);
    return `${hits.length} hit(s) for ${STAR.slice(0, 6)}`;
  });

  await step('fan follows star: 204, twice 204, self 400; the counts and the flag', async () => {
    const up = await fan.post('/api/signup', { data: { name: FAN, password: PW } });
    expect(up.status() === 201, `signup of ${FAN} got ${up.status()}`);
    const one = await fan.post(`/api/users/${STAR}/follow`);
    const two = await fan.post(`/api/users/${STAR}/follow`);
    const self = await fan.post(`/api/users/${FAN}/follow`);
    expect(one.status() === 204 && two.status() === 204, `follow got ${one.status()} then ${two.status()}`);
    expect(self.status() === 400, `following yourself got ${self.status()}`);
    const mine = await body(await fan.get(`/api/users/${STAR}`));
    const theirs = await body(await anon.get(`/api/users/${STAR}`));
    expect(mine.followers === 1 && mine.following === true, `as fan: ${JSON.stringify(mine)}`);
    expect(theirs.followers === 1 && theirs.following === false, `as nobody: ${JSON.stringify(theirs)}`);
    expect(mine.follows_you === false && theirs.follows_you === false, `follows_you: ${mine.follows_you} / ${theirs.follows_you}`);
    const made = Date.now() - new Date(mine.joined_at).getTime();
    expect(made >= 0 && made < 60 * 1000, `joined_at ${mine.joined_at} is ${Math.round(made / 1000)}s old`);
    return `followers 1, following true; joined just now`;
  });

  await step('the list has star with a word; a name nobody has is no such user, yet followable', async () => {
    const list = await body(await fan.get('/api/following'));
    const s = find(list, STAR);
    expect(s && typeof s.presence === 'string' && s.verified === true && s.mutual === false, `the list: ${JSON.stringify(list)}`);
    const noSuchUser = async (when) => {
      const res = await fan.get(`/api/users/${FREE}`);
      const said = await body(res);
      expect(res.status() === 404 && said?.error === 'no such user', `a name nobody has, ${when}: ${res.status()} ${JSON.stringify(said)}`);
    };
    await noSuchUser('before the follow');
    const f = await fan.post(`/api/users/${FREE}/follow`);
    expect(f.status() === 204, `following a free name got ${f.status()}`);
    await noSuchUser('after the follow');
    const hit = find(await body(await fan.get(`/api/search?q=${FREE}`)), FREE);
    expect(hit && hit.verified === false && hit.following === true, `the search after the follow: ${JSON.stringify(hit)}`);
    const again = await body(await fan.get('/api/following'));
    expect(again.length === 2 && find(again, FREE), `the list now: ${again.map((f) => f.name).join(' ')}`);
    expect(find(again, FREE).verified === false, `a name nobody has is listed as an account: ${JSON.stringify(find(again, FREE))}`);
    const back = await star.post(`/api/users/${FAN}/follow`);
    expect(back.status() === 204, `star following fan got ${back.status()}`);
    const mutual = find(await body(await fan.get('/api/following')), STAR);
    const freeMutual = find(await body(await fan.get('/api/following')), FREE);
    expect(mutual && mutual.mutual === true, `star should be a friend: ${JSON.stringify(mutual)}`);
    expect(freeMutual && freeMutual.mutual === false, `a free name cannot follow back: ${JSON.stringify(freeMutual)}`);
    const friend = await body(await fan.get(`/api/users/${STAR}`));
    const stranger = await body(await anon.get(`/api/users/${STAR}`));
    expect(friend.follows_you === true && stranger.follows_you === false, `follows_you as fan ${friend.follows_you}, as nobody ${stranger.follows_you}`);
    const undo = await star.post(`/api/users/${FAN}/unfollow`);
    expect(undo.status() === 204, `star unfollowing fan got ${undo.status()}`);
    const plain = find(await body(await fan.get('/api/following')), STAR);
    expect(plain && plain.mutual === false, `after star unfollows: ${JSON.stringify(plain)}`);
    const unfriended = await body(await fan.get(`/api/users/${STAR}`));
    expect(unfriended.follows_you === false, `after star unfollows the profile says follows_you ${unfriended.follows_you}`);
    return `${STAR} is ${s.presence}; ${FREE} is no such user and followed; mutual and follows_you flip`;
  });

  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true, args: ARGS });
  const fresh = async () => (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  const login = async (p, name) => {
    await p.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    await p.fill('#auth-name', name);
    await p.fill('#auth-password', PW);
    await p.click('#auth-submit');
    await p.waitForFunction((n) => document.querySelector('#me')?.textContent === n, name, { timeout: 10000 });
  };
  let fanPage;

  await step('the corner: hovering the panel shows who fan follows, online first once star logs in', async () => {
    fanPage = await fresh();
    await login(fanPage, FAN);
    await fanPage.hover('#user-panel');
    await fanPage.waitForSelector('#user-panel[data-open="true"]', { timeout: 10000 });
    await fanPage.waitForSelector(`#friend-${STAR}`, { timeout: 10000 });
    await fanPage.waitForSelector(`#friend-${FREE}`, { timeout: 10000 });
    await login(await fresh(), STAR);
    await fanPage.mouse.move(600, 100);
    await fanPage.waitForSelector('#user-panel[data-open="false"]', { timeout: 5000 });
    let word = '';
    for (let i = 0; i < 10 && word !== 'online'; i++) {
      await fanPage.hover('#user-panel');
      await fanPage.waitForSelector('#user-panel[data-open="true"]', { timeout: 10000 });
      await fanPage.waitForSelector(`#friend-${STAR}`, { timeout: 10000 });
      word = await fanPage.$eval(`#friend-${STAR}`, (el) => el.closest('li')?.dataset.presence || '');
      if (word !== 'online') {
        await fanPage.mouse.move(600, 100);
        await fanPage.waitForSelector('#user-panel[data-open="false"]', { timeout: 5000 });
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    expect(word === 'online', `star reads ${word}`);
    const first = await fanPage.$eval('#friends-list li', (el) => el.querySelector('a')?.id || '');
    expect(first === `friend-${STAR}`, `first in the list is ${first}`);
    return `${STAR} online, first`;
  });

  await step('the card: the pointer resting on a row shows the face with the word on it, the name and their status; nothing counted', async () => {
    const STATUS = 'hello from the card test';
    const put = await star.put(`/api/users/${STAR}`, { data: { bio: STATUS } });
    expect(put.status() === 200, `setting star's status got ${put.status()}`);
    await fanPage.mouse.move(600, 100);
    await fanPage.waitForSelector('#user-panel[data-open="false"]', { timeout: 5000 });
    await fanPage.hover('#user-panel');
    await fanPage.waitForSelector('#user-panel[data-open="true"]', { timeout: 10000 });
    await fanPage.hover(`#friend-${STAR}`);
    await fanPage.waitForSelector(`#friends-peek-${STAR}[data-presence="online"]`, { timeout: 5000 });
    await fanPage.waitForFunction(([sel, status]) => (document.querySelector(sel)?.textContent || '').includes(status), [`#friends-peek-${STAR}`, STATUS], { timeout: 10000 });
    const text = (await fanPage.textContent(`#friends-peek-${STAR}`)) || '';
    expect(text.includes(STATUS) && /online/.test(text), `the card says "${text}"`);
    expect(!/follower/.test(text) && !/follows you/.test(text) && !/joined/.test(text), `the card still counts: "${text}"`);
    await fanPage.hover(`#friend-${FREE}`);
    await fanPage.waitForSelector(`#friends-peek-${STAR}`, { state: 'detached', timeout: 5000 });
    await fanPage.waitForSelector(`#friends-peek-${FREE}[data-presence]`, { timeout: 5000 });
    const free = (await fanPage.textContent(`#friends-peek-${FREE}`)) || '';
    expect(free.includes(FREE) && !/follower/.test(free) && !/joined/.test(free), `the free name's card says "${free}"`);
    return `"${text}"`;
  });

  await step('the search box: type a few letters, a result with a follow button; following it, the button is the list\'s × and the name joins the list', async () => {
    const other = 'pal' + RUN;
    const up = await anon.post('/api/signup', { data: { name: other, password: PW } });
    expect(up.status() === 201, `signup of ${other} got ${up.status()}`);
    await anon.post('/api/logout');
    await fanPage.hover('#user-panel');
    await fanPage.waitForSelector('#friends-search', { timeout: 10000 });
    await fanPage.fill('#friends-search', 'PAL' + RUN.slice(0, 2));
    await fanPage.waitForSelector(`#result-${other}`, { timeout: 10000 });
    const state = await fanPage.getAttribute(`#result-follow-${other}`, 'data-following');
    expect(state === 'false', `the button says following=${state}`);
    await fanPage.click(`#result-follow-${other}`);
    await fanPage.waitForSelector(`#result-unfollow-${other}`, { timeout: 10000 });
    expect(!(await fanPage.$(`#result-follow-${other}`)), 'the follow button is still on a followed result');
    const list = await body(await fan.get('/api/following'));
    expect(find(list, other), `${other} is not in the list: ${list.map((f) => f.name).join(' ')}`);
    await fanPage.fill('#friends-search', '');
    await fanPage.waitForSelector(`#friend-${other}`, { timeout: 10000 });
    return `${other} found and followed`;
  });

  await step('the people page: the button says following, unfollow and follow again move the count', async () => {
    const button = `#person-follow-${STAR}`;
    await fanPage.goto(`${BASE}/people`, { waitUntil: 'domcontentloaded' });
    await fanPage.waitForFunction((sel) => document.querySelector(sel)?.dataset.following === 'true', button, { timeout: 15000 });
    await fanPage.click(button);
    await fanPage.waitForFunction((sel) => document.querySelector(sel)?.dataset.following === 'false', button, { timeout: 10000 });
    const gone = await body(await anon.get(`/api/users/${STAR}`));
    expect(gone.followers === 0, `after unfollow the api says ${gone.followers}`);
    await fanPage.click(button);
    await fanPage.waitForFunction((sel) => document.querySelector(sel)?.dataset.following === 'true', button, { timeout: 10000 });
    const back = await body(await anon.get(`/api/users/${STAR}`));
    expect(back.followers === 1, `after following again the api says ${back.followers}`);
    return 'following → follow → following, 1 → 0 → 1';
  });

  await step('/people: star and pal are there with a word, online first; the sidebar search finds pal and opens the profile', async () => {
    const pal = 'pal' + RUN;
    const people = await body(await anon.get('/api/people'));
    expect(Array.isArray(people) && find(people, STAR) && find(people, pal), `people: star ${!!find(people, STAR)}, pal ${!!find(people, pal)}`);
    const rank = { online: 0, dnd: 1, offline: 2 };
    for (let i = 1; i < people.length; i++) expect(rank[people[i - 1].presence] <= rank[people[i].presence], `not online first: ${people[i - 1].name} ${people[i - 1].presence} before ${people[i].name} ${people[i].presence}`);
    await fanPage.goto(`${BASE}/people`, { waitUntil: 'domcontentloaded' });
    await fanPage.waitForSelector(`#person-${pal}`, { timeout: 15000 });
    await fanPage.waitForSelector(`#person-${STAR}[data-presence="online"]`, { timeout: 15000 });
    const word = await fanPage.getAttribute(`#person-${pal}`, 'data-presence');
    expect(word && word in rank, `pal's card says ${word}`);
    const button = await fanPage.getAttribute(`#person-follow-${pal}`, 'data-following');
    expect(button === 'true', `pal's card button says following=${button}`);
    await fanPage.hover('#user-panel');
    await fanPage.waitForSelector('#user-panel[data-open="true"]', { timeout: 10000 });
    await fanPage.fill('#friends-search', 'PAL' + RUN.slice(0, 3));
    await fanPage.waitForSelector(`#result-${pal}`, { timeout: 10000 });
    await fanPage.click(`#result-${pal}`);
    await fanPage.waitForFunction((n) => location.pathname === `/profile/${n}`, pal, { timeout: 10000 });
    return `${people.length} people, ${pal} ${word}; the search went to /profile/${pal}`;
  });

  await step('a guest follows from the box, in the browser alone: kept over a reload with the word the api gives, the api told nothing, unfollowed from the row', async () => {
    const p = await fresh();
    await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await p.hover('#user-panel');
    await p.waitForSelector('#friends-search', { timeout: 10000 });
    await p.fill('#friends-search', STAR);
    await p.waitForSelector(`#result-${STAR}`, { timeout: 10000 });
    await p.click(`#result-follow-${STAR}`);
    await p.waitForSelector(`#result-unfollow-${STAR}`, { timeout: 10000 });
    expect(!(await p.$('#sec-name')), 'the security tab opened for a follow that needs no account');
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector(`#friends-list #friend-${STAR}`, { timeout: 15000 });
    const theirs = await body(await anon.get(`/api/users/${STAR}`));
    const word = await p.$eval(`#friend-${STAR}`, (el) => el.closest('li')?.dataset.presence || '');
    expect(word === theirs.presence, `the row reads ${word}, the api says ${theirs.presence}`);
    expect(theirs.followers === 1, `a guest's follow moved the count: ${theirs.followers} followers`);
    await p.hover('#user-panel');
    await p.waitForSelector(`#friend-unfollow-${STAR}`, { timeout: 10000 });
    await p.click(`#friend-unfollow-${STAR}`);
    await p.waitForSelector(`#friend-${STAR}`, { state: 'detached', timeout: 10000 });
    const kept = await p.evaluate(() => localStorage.getItem('follows'));
    expect(kept === '[]', `the browser still keeps ${kept}`);
    await p.close();
    return `${STAR} followed in the browser, ${word} after a reload, still 1 follower`;
  });

  await step('a rename keeps the followers (the edge points at the id): the list says the new name', async () => {
    const res = await star.post('/api/name', { data: { name: RENAMED, password: PW } });
    expect(res.status() === 200, `rename got ${res.status()} ${JSON.stringify(await body(res))}`);
    const list = await body(await fan.get('/api/following'));
    expect(find(list, RENAMED) && !find(list, STAR), `the list after the rename: ${list.map((f) => f.name).join(' ')}`);
    const p = await body(await fan.get(`/api/users/${RENAMED}`));
    expect(p.followers === 1 && p.following === true, `the new name says ${JSON.stringify(p)}`);
    return `${STAR} → ${RENAMED}, still followed`;
  });

  await step('unfollow from the list: 204, gone, 0 followers; twice is 204 too', async () => {
    await fanPage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await fanPage.hover('#user-panel');
    await fanPage.waitForSelector(`#friend-unfollow-${RENAMED}`, { timeout: 10000 });
    await fanPage.click(`#friend-unfollow-${RENAMED}`);
    await fanPage.waitForSelector(`#friend-${RENAMED}`, { state: 'detached', timeout: 10000 });
    const again = await fan.post(`/api/users/${RENAMED}/unfollow`);
    expect(again.status() === 204, `unfollowing again got ${again.status()}`);
    const p = await body(await anon.get(`/api/users/${RENAMED}`));
    expect(p.followers === 0, `after unfollow: ${JSON.stringify(p)}`);
    for (const n of [FREE, 'pal' + RUN]) await fan.post(`/api/users/${n}/unfollow`);
    const list = await body(await fan.get('/api/following'));
    expect(list.length === 0, `the list is not empty: ${list.map((f) => f.name).join(' ')}`);
    return 'nobody followed';
  });

  if (LOCAL) {
    execSync(`docker compose exec -T redis sh -c "redis-cli --scan --pattern 'rl:signup:*' | xargs -r redis-cli del"`, { cwd: REPO, stdio: 'ignore' });
  }

  await browser.close();
  await fan.dispose();
  await star.dispose();
  await anon.dispose();
  const failed = results.filter((r) => !r).length;
  console.log(failed ? `\nFAIL  ${results.length - failed}/${results.length}` : `\nPASS  ${results.length}/${results.length}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
