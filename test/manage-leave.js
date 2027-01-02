const http = require('http');
const playwright = require('./browser');
const { becomes, pressLogOut, site } = require('./manage-mock');
const { pressSave } = require('./save-key');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const NEXT_TAP_MS = 550;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};

function inOrder(at) {
  const books = {};
  let seq = 1;
  const seen = () => {
    at.room.save_seq = seq;
    at.room.channels[1].save_seq = seq;
  };
  seen();
  at.saves = (method, path, { turn, uid, ...body }) => {
    const place = path.replace(/channels\/[\w-]+/, 'channels/*');
    const left = [];
    const asked = Object.keys(body).length;
    for (const [part, value] of Object.entries(body)) {
      const book = (books[`${place} ${part}`] ??= { at: 0, by: null, last: {}, made: {} });
      const { n, seen, after = [] } = turn?.parts?.[part] ?? turn ?? {};
      const own = (by) => by === turn?.page || after.some(([page, last]) => page === by && book.last[page] <= last);
      const changes = place.endsWith('channels/*/roles') ? Object.entries(book.made) : [[book.by, book.at]];
      const lost = turn && (book.last[turn.page] >= n || changes.some(([by, at]) => seen < at && !own(by)));
      if (turn) book.last[turn.page] = Math.max(book.last[turn.page] ?? 0, n);
      const same = book.value === JSON.stringify(value);
      if (lost) {
        if (!same) left.push(part);
        delete body[part];
        continue;
      }
      if (!same) {
        Object.assign(book, { at: (seq += 1), by: turn?.page, value: JSON.stringify(value) });
        book.made[turn?.page ?? ''] = seq;
      }
    }
    at.done.push(...Object.entries(body).map((part) => JSON.stringify(part)));
    if (path.endsWith('/automod')) return [200, at.store(method, path, body)[2]];
    const splits = place.endsWith('channels/*');
    at.lefts += left.length;
    if (left.length && (!splits || left.length === asked)) return [409, { error: 'changed somewhere else', code: 'save_left' }];
    const [what, news, done] = Object.keys(body).length || left.length ? at.store(method, path, { uid, ...body }) : [null, null, {}];
    seen();
    if (what) at.unsaid.push([what, { ...news, seq }]);
    return [200, done && { ...done, seq, ...(left.length && { left }) }];
  };
}

async function standIn() {
  const at = site();
  at.slow = null;
  at.refuses = null;
  at.breaks = null;
  at.came = [];
  at.done = [];
  at.lefts = 0;
  at.told = 0;
  at.onLogOut = () => undefined;
  at.unsaid = [];
  at.reads = null;
  at.bans = [];
  at.banReads = 0;
  at.banPages = 0;
  at.banAnswer = null;
  at.room.tab_title = 'a title';
  inOrder(at);
  const server = http.createServer((req, res) => {
    const parts = [];
    let left = false;
    res.on('close', () => {
      left = !res.writableFinished;
    });
    req.on('data', (part) => parts.push(part));
    req.on('end', async () => {
      const path = new URL(req.url, BASE).pathname;
      const say = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (path === '/elsewhere') return res.writeHead(200, { 'content-type': 'text/html' }).end('elsewhere');
      if (path === '/slow-site') return wait(1500).then(() => res.writeHead(200, { 'content-type': 'text/html' }).end('elsewhere'));
      if (path === '/api/logout') at.onLogOut();
      if (/^\/api\/(login|logout)$/.test(path)) return say(...(await at.respond(req.method, path, JSON.parse(Buffer.concat(parts).toString() || '{}'))));
      if (/^\/(api|chat|rt)\//.test(path)) {
        if (path === '/api/groups/garden') await at.reads;
        if (req.method === 'GET' && path === '/api/groups/garden/bans') {
          const { searchParams } = new URL(req.url, BASE);
          const [from, limit] = [Number(searchParams.get('cursor')), Number(searchParams.get('limit'))];
          const total = at.bans.length;
          const items = at.bans.slice(from, from + limit).map((name) => ({ name, avatar: null, reason: '', banned_at: 1, by: 'pal1' }));
          if (from) at.banPages += 1;
          else at.banReads += 1;
          await at.banAnswer;
          return say(200, { items, next_cursor: from + limit < total ? String(from + limit) : null, total });
        }
        if (req.method === 'GET' || !path.includes('/garden/')) return say(...at.read(path));
        at.came.push(`${req.method} ${path}`);
        if (at.breaks === 'every' || (at.breaks === 'the first' && !req.headers['cache-control'])) return req.socket.destroy();
        if (at.refuses) {
          res.on('finish', () => (at.told += 1));
          return say(at.refuses, { error: 'not allowed' });
        }
        const { slow } = at;
        const hold = () => new Promise((go) => at.held.push(go));
        if (slow === 'on its way') await hold();
        if (slow === 'begun') await hold();
        else if (left) return undefined;
        const body = JSON.parse(Buffer.concat(parts));
        const channel = path.split('/channels/')[1]?.split('/')[0];
        if (channel && channel !== at.room.channels[1].name && body.uid !== 'u2') {
          at.came.push('404');
          return say(404, { error: 'no such channel' });
        }
        const answer = at.saves(req.method, path, body);
        if (slow === 'stored') await hold();
        return say(...answer);
      }
      const file = await fetch(BASE + req.url);
      return res.writeHead(file.status, { 'content-type': file.headers.get('content-type') || 'application/octet-stream' }).end(Buffer.from(await file.arrayBuffer()));
    });
  });
  await new Promise((up) => server.listen(0, '127.0.0.1', up));
  at.url = `http://127.0.0.1:${server.address().port}`;
  at.close = () => {
    server.closeAllConnections();
    server.close();
  };
  return at;
}

function handsOf(page, phone) {
  const press = async (selector) => {
    if (phone) await wait(NEXT_TAP_MS);
    await (phone ? page.locator(selector).tap() : page.locator(selector).click());
  };
  return {
    press,
    into: async (tab, row) => {
      if (await page.locator(`#manage-tab-${tab}`).isVisible()) await press(`#manage-tab-${tab}`);
      if (row) await press(row);
    },
    write: async (id, words) => {
      await press(`#${id}`);
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(words);
      await page.keyboard.press('Enter');
    }
  };
}

async function open(browser, phone, from, inWindow) {
  const at = await standIn();
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 700 } }), serviceWorkers: 'block', reducedMotion: 'reduce', proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1,localhost' } });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    new MutationObserver(() => {
      const words = document.querySelector('#group-manage-error, #group-manage-notice, #group-action-error, #channel-edit-status')?.textContent;
      if (words) console.log(`told: ${words}`);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await context.routeWebSocket(/.*/, (socket) => {
    at.sockets.add(socket);
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const out = new Map();
  const broke = [];
  const pathOf = (one) => `${one.method()} ${new URL(one.url()).pathname}`;
  page.on('request', (one) => out.set(one, pathOf(one)));
  page.on('requestfinished', (one) => out.delete(one));
  page.on('requestfailed', (one) => out.delete(one) && broke.push(`${pathOf(one)} ${one.failure()?.errorText}`));
  page.on('pageerror', (e) => broke.push(e.message));
  const asked = [];
  const told = [];
  page.on('console', (line) => line.text().startsWith('told: ') && told.push(line.text()));
  page.on('dialog', (question) => {
    asked.push(question.message());
    void question.accept();
  });
  if (from) await page.goto(`${at.url.replace('127.0.0.1', 'localhost')}/${from}`);
  const entries = await page.evaluate(() => history.length);
  await page.goto(`${at.url}/groups/garden${inWindow ? '' : '?manage'}`);
  await page.locator(inWindow ? '#group-drawer-open:not([disabled]):visible, #group-channels:visible' : '#manage-tab-bans').first().waitFor().catch((e) => {
    throw new Error(`the page did not open, nothing was pressed yet; still out: ${[...out.values()].join(', ') || 'nothing'}; broke: ${broke.join(', ') || 'nothing'}; ${e.message}`);
  });
  const until = async (read, want, what) => {
    const end = Date.now() + 4000;
    while (JSON.stringify(read()) !== JSON.stringify(want) && Date.now() < end) await wait(20);
    same(read(), want, what);
  };
  return {
    at,
    page,
    from: entries,
    phone,
    asked,
    told,
    until,
    shut: async () => {
      await context.close();
      at.close();
    },
    ...handsOf(page, phone)
  };
}

const walks = async ({ at, page }, to) => {
  const url = `${at.url.replace('127.0.0.1', 'localhost')}/${to}`;
  for (let tries = 1; page.url() !== url; tries += 1) {
    if (tries > 3) throw new Error(`still at ${page.url()}`);
    if (tries > 1) console.log(`NOTE  the way to ${to} was broken off, try ${tries}`);
    await page.evaluate((url) => void setTimeout(() => location.assign(url)), url).catch(() => undefined);
    for (const end = Date.now() + 4000; page.url() !== url && Date.now() < end; ) await wait(20);
  }
};
const LEAVES = {
  'the page is loaded again': ({ page }) => page.reload({ waitUntil: 'commit' }),
  'the tab is closed': async ({ page }) => {
    await page.close();
    same(page.isClosed(), true, 'the tab is closed');
  },
  'another site is opened': (it) => walks(it, 'elsewhere'),
  'a slow site is opened': (it) => walks(it, 'slow-site')
};
const SLOW = ['on its way', 'stored'];
const leave = async (it, go) => {
  const held = it.at.held.splice(0);
  it.at.slow = null;
  it.at.came.length = 0;
  it.at.done.length = 0;
  await go(it);
  for (const end = Date.now() + 3000; held.length && !it.at.came.length && Date.now() < end; ) await wait(10);
  await wait(150);
  for (const answer of held) answer();
  await wait(100);
};
const twice = (done) => done.filter((part, i) => done.indexOf(part) !== i);
const cameOnce = ({ at, told }, how, comes) => {
  same(told, [], 'what was told of a save that was sent');
  same(twice(at.done), [], `what was stored twice after the page was left (${at.came})`);
  if (how !== 'a slow site is opened') same(at.came.length, comes, 'saves that came after the page was left');
};
const FIELDS = {
  about: ['about', null, 'group-about', (room) => room.about],
  'tab title': ['about', null, 'group-tab-title', (room) => room.tab_title ?? ''],
  'owner role': ['roles', '#role-row-owner', 'owner-role-name', (room) => room.owner_role],
  'role name': ['roles', '#role-row-r1', 'role-name', (room) => room.roles[0].name],
  'channel name': ['channels', '#channel-open-music', 'channel-name', (room) => room.channels[1].name]
};
const THEIRS = {
  about: ['PUT', 'about', 'about'],
  'tab title': ['PUT', 'tab-title', 'tab_title'],
  'owner role': ['PUT', 'owner-role', 'name'],
  'role name': ['PATCH', 'roles/r1', 'name'],
  'channel name': ['PUT', 'channels/music', 'name']
};
const anotherSaves = ({ at }, what, words = 'theirs') => {
  const [method, path, part] = THEIRS[what];
  at.saves(method, `/api/groups/garden/${path}`, { [part]: words, uid: 'u2' });
};
const newsOf = ({ at }) => at.unsaid.splice(0);
const says = async ({ at }, news) => {
  for (const [what, more] of news) at.news(what, more);
  await wait(150);
};
const PRESSES = {
  'a press that waits': () => ['one', 'two'],
  'the old words, waiting': (was) => ['one', was],
  'the only press': () => ['one']
};
const CASES = {};
for (const [what, [tab, row, id, now]] of Object.entries(FIELDS))
  for (const [which, words] of Object.entries(PRESSES))
    for (const [how, go] of Object.entries(LEAVES))
      for (const slow of SLOW)
        CASES[`${what}: ${which} is stored when ${how}, the first one ${slow}`] = async (it) => {
          const all = words(now(it.at.room));
          it.at.slow = slow;
          await it.into(tab, row);
          await it.write(id, all[0]);
          await it.until(() => it.at.held.length, 1, 'saves on their way');
          if (all[1]) await it.write(id, all[1]);
          await leave(it, go);
          await it.until(() => now(it.at.room), all.at(-1), 'what is stored');
          same(it.asked, [], 'questions');
          cameOnce(it, how, 1);
        };
const HANDS = {
  'the save keys': (it) => pressSave(it.page),
  enter: (it, id) => it.page.locator(`#${id}`).press('Enter'),
  'the button': (it, id, save) => it.press(save)
};
const BUTTONS = { 'owner role': '#owner-role-save', 'role name': '#role-save', 'channel name': '#channel-save' };
for (const [what, [tab, row, id, now]] of Object.entries(FIELDS))
  for (const [how, go] of Object.entries(LEAVES))
    for (const slow of SLOW)
      for (const [hand, acts] of Object.entries(HANDS)) {
        const own = what === 'owner role';
        const pressable = what === 'channel name' ? 'on its way' : 'stored';
        if (!own && (hand !== 'the button' || slow !== pressable || how !== 'the page is loaded again')) continue;
        CASES[`${what}: opened again and ${hand} pressed on the untouched form, the only press is stored when ${how}, the first one ${slow}`] = async (it) => {
          it.at.slow = slow;
          await it.into(tab, row);
          await it.write(id, 'one');
          await it.until(() => it.at.held.length, 1, 'saves on their way');
          await it.press(row ? `#${what === 'owner role' ? 'owner-role' : tab.slice(0, -1)}-cancel` : '#manage-tab-members');
          await it.into(tab, row);
          await acts(it, id, BUTTONS[what] ?? `#${id} ~ * button, #${id} ~ button`);
          await wait(150);
          await leave(it, go);
          await it.until(() => now(it.at.room), 'one', 'what is stored');
          cameOnce(it, how, 1);
        };
      }
for (const [what, [tab, row, id, now]] of Object.entries(FIELDS)) {
  for (const [how, go] of Object.entries(LEAVES)) {
    CASES[`${what}: the last press stays when ${how} and the api ends the first one after it`] = async (it) => {
      it.at.slow = 'begun';
      await it.into(tab, row);
      await it.write(id, 'one');
      await it.until(() => it.at.held.length, 1, 'saves on their way');
      await it.write(id, 'two');
      await leave(it, go);
      await it.until(() => now(it.at.room), 'two', 'what is stored');
      it.at.came = it.at.came.filter((one) => one !== '404');
      cameOnce(it, how, 1);
    };
    CASES[`${what}: what another manager saved stays when ${how} and the press is sent once more`] = async (it) => {
      it.at.slow = 'stored';
      await it.into(tab, row);
      await it.write(id, 'one');
      await it.until(() => [it.at.held.length, now(it.at.room)], [1, 'one'], 'what is stored first');
      anotherSaves(it, what);
      await leave(it, go);
      await it.until(() => it.at.came.length, 1, 'saves that came after the page was left');
      same(now(it.at.room), 'theirs', 'what is stored');
    };
  }
  CASES[`${what}: a press after the page was loaded again stays, also when the older one ${what === 'channel name' ? 'comes' : 'is stored'} in between`] = async (it) => {
    it.at.slow = 'begun';
    await it.into(tab, row);
    await it.write(id, 'one');
    await it.until(() => it.at.held.length, 1, 'saves on their way');
    await it.page.reload({ waitUntil: 'commit' });
    await it.page.goto(`${it.at.url}/groups/garden?manage`);
    await it.page.locator('#manage-tab-bans').waitFor();
    await it.until(() => it.at.held.length, 2, 'saves of the page before');
    const older = it.at.held.splice(0);
    await it.into(tab, row);
    await it.write(id, 'two');
    await it.until(() => it.at.held.length, 1, 'saves of the page now');
    await it.write(id, 'three');
    it.at.held.splice(0)[0]();
    await it.until(() => [it.at.held.length, now(it.at.room)], [1, 'two'], 'the press that waited is on its way');
    older[0]();
    if (what === 'channel name') await it.until(() => [it.at.lefts, now(it.at.room)], [1, 'two'], 'the older press is left unwritten');
    else await it.until(() => now(it.at.room), 'one', 'the older press is stored in between');
    it.at.held.splice(0)[0]();
    await it.until(() => now(it.at.room), 'three', 'what is stored');
    older[1]();
    await wait(100);
    same(now(it.at.room), 'three', 'what is stored after the older press came once more');
    if (what === 'channel name') same([it.at.lefts, it.told], [2, []], 'presses left unwritten, and what is told');
  };
  CASES[`${what}: a copy of the tab saves for itself, and ${what === 'channel name' ? 'a press that had not heard its save is told' : 'the newer press of the two stays'}`] = async (it) => {
    await it.into(tab, row);
    await it.write(id, 'one');
    await it.until(() => now(it.at.room), 'one', 'what is stored first');
    const [copy] = await Promise.all([it.page.context().waitForEvent('page'), it.page.evaluate((url) => void window.open(url), `${it.at.url}/groups/garden?manage`)]);
    copy.setDefaultTimeout(10000);
    await copy.locator('#manage-tab-bans').waitFor();
    same(await copy.evaluate(() => sessionStorage.length > 0), true, 'the copy has what the tab kept');
    const its = handsOf(copy, it.phone);
    const again = async (saved) => {
      if (!row) return;
      await it.page.locator(`#${id}`).waitFor({ state: 'detached' });
      await it.press(what === 'channel name' ? `#channel-open-${saved}` : row);
    };
    await its.into(tab, what === 'channel name' ? '#channel-open-one' : row);
    it.at.slow = 'begun';
    await its.write(id, 'two');
    await it.until(() => it.at.held.length, 1, 'saves of the copy');
    await its.write(id, 'three');
    it.at.held.splice(0)[0]();
    await it.until(() => [it.at.held.length, now(it.at.room)], [1, 'two'], 'the press of the copy that waited');
    await again('one');
    await it.write(id, 'four');
    await it.until(() => it.at.held.length, 2, 'a newer press of the first tab');
    const [waited, newer] = it.at.held.splice(0);
    it.at.slow = null;
    newer();
    if (what === 'channel name') {
      await it.until(() => [it.at.lefts, now(it.at.room)], [1, 'two'], 'the press of the tab that had not heard the copy is left unwritten');
      await it.until(() => it.told.some((words) => words.includes('channel name not saved') && words.includes('changed somewhere else')), true, 'the first tab tells it');
      waited();
      await it.until(() => now(it.at.room), 'three', 'the press of the copy is stored');
      await wait(150);
      return same([it.at.lefts, now(it.at.room)], [1, 'three'], 'presses left unwritten, and what is stored at the end');
    }
    await it.until(() => now(it.at.room), 'four', 'the newer press is stored');
    waited();
    await wait(150);
    same(now(it.at.room), 'four', 'what is stored after the older press of the copy');
    await copy.locator('#group-manage-notice, #group-manage-error').filter({ hasText: 'changed somewhere else' }).first().waitFor();
    const ok = copy.locator('#group-manage-notice-ok, #group-manage-error-ok');
    if (await ok.count()) await its.press(`#${await ok.first().getAttribute('id')}`);
    await its.write(id, 'five');
    await it.until(() => now(it.at.room), 'five', 'the next save of the copy');
    await again('four');
    await it.write(id, 'six');
    await it.until(() => now(it.at.room), 'six', 'the next save of the first tab');
  };
  if (what === 'channel name') continue;
  CASES[`${what}: a waiting press that would write over another manager's save is told, once`] = async (it) => {
    it.at.slow = 'stored';
    await it.into(tab, row);
    await it.write(id, 'one');
    await it.until(() => it.at.held.length, 1, 'saves on their way');
    anotherSaves(it, what);
    await it.write(id, 'two');
    it.at.slow = null;
    it.at.held.splice(0)[0]();
    const words = it.page.locator('#group-manage-notice, #group-manage-error').filter({ hasText: 'changed somewhere else' });
    await words.first().waitFor();
    await it.page.waitForFunction(([box, stored]) => document.getElementById(box)?.value === stored, [id, 'theirs']);
    same([now(it.at.room), it.at.came.length], ['theirs', 2], 'what is stored, and the saves that came');
    await leave(it, LEAVES['the page is loaded again']);
    same([now(it.at.room), it.at.came], ['theirs', []], 'what is stored, and the saves that came after the page was left');
  };
}
const showsIn = async (it, id, words) => {
  await it.page.waitForFunction(([id, words]) => document.getElementById(id)?.value === words, [id, words], { timeout: 4000 }).catch(() => undefined);
  same(await it.page.locator(`#${id}`).inputValue(), words, 'what the field shows');
};
for (const [what, [tab, row, id, now]] of Object.entries(FIELDS)) {
  const name = what === 'channel name';
  if (!name)
    CASES[`${what}: news of two other managers in the wrong order, the newer words show, and save on them stores no older ones`] = async (it) => {
      anotherSaves(it, what, 'older');
      anotherSaves(it, what);
      await says(it, newsOf(it).reverse());
      await it.into(tab, row);
      await showsIn(it, id, 'theirs');
      await it.press(`#${id}`);
      await it.page.keyboard.press('Enter');
      await wait(200);
      same(now(it.at.room), 'theirs', 'what is stored after save on the field nobody typed in');
      if (row && !(await it.page.locator(`#${id}`).count())) await it.press(row);
      await it.write(id, 'mine');
      await it.until(() => now(it.at.room), 'mine', 'what is stored after a new value');
    };
  CASES[`${what}: news of another field do not count as seen, a waiting press leaves what somebody else saved`] = async (it) => {
    it.at.slow = 'stored';
    await it.into(tab, row);
    await it.write(id, 'one');
    await it.until(() => [it.at.held.length, now(it.at.room)], [1, 'one'], 'what is stored first');
    newsOf(it);
    anotherSaves(it, what);
    newsOf(it);
    if (name) it.at.saves('PUT', '/api/groups/garden/channels/music/cooldown', { seconds: 30, uid: 'u2' });
    else anotherSaves(it, what === 'about' ? 'tab title' : 'about', 'other');
    await says(it, newsOf(it));
    await it.write(id, 'two');
    it.at.slow = null;
    it.at.held.splice(0)[0]();
    await it.until(() => it.at.came.length, 2, 'saves that came');
    await wait(150);
    same(now(it.at.room), 'theirs', 'what is stored');
  };
  CASES[`${what}: an answer that comes after somebody else's newer save shows that one`] = async (it) => {
    it.at.slow = 'stored';
    await it.into(tab, row);
    await it.write(id, 'one');
    await it.until(() => [it.at.held.length, now(it.at.room)], [1, 'one'], 'what is stored first');
    const own = newsOf(it);
    anotherSaves(it, what);
    await says(it, newsOf(it));
    it.at.slow = null;
    it.at.held.splice(0)[0]();
    await wait(300);
    await says(it, own);
    if (row) {
      if (await it.page.locator(`#${id}`).count()) await it.press(`#${id.replace(/-name$/, '')}-cancel`);
      await it.press(name ? '#channel-open-theirs' : row);
    } else await it.page.evaluate(() => document.activeElement.blur());
    await showsIn(it, id, 'theirs');
    same(now(it.at.room), 'theirs', 'what is stored');
  };
}
CASES['channel name: renamed and named back by others, the news in the wrong order while the group cannot be read, the name stays'] = async (it) => {
  const [tab, , id, now] = FIELDS['channel name'];
  await it.into(tab);
  await it.page.locator('#channel-open-music').waitFor();
  anotherSaves(it, 'channel name', 'older');
  anotherSaves(it, 'channel name', 'music');
  let read;
  it.at.reads = new Promise((go) => (read = go));
  await says(it, newsOf(it).reverse());
  same(await it.page.locator('[id^=channel-open-]').evaluateAll((rows) => rows.map((row) => row.id)), ['channel-open-general', 'channel-open-music'], 'the channels that show');
  await it.press('#channel-open-music');
  await it.press(`#${id}`);
  await it.page.keyboard.press('Enter');
  await wait(200);
  same(now(it.at.room), 'music', 'what is stored after save on the untouched form');
  read();
};
const NEW_CHANNEL = {
  name: [(it, words) => it.write('channel-name', words), ['one', 'two'], '', 'name', 'theirs', (room) => room.channels[1].name],
  cooldown: [(it, secs) => it.press(`#channel-cooldown-${secs}`), [30, 60], '/cooldown', 'seconds', 300, (room) => room.channels[1].cooldown],
  'who sees it': [(it, role) => it.press(`#channel-role-${role}`), ['r1', 'r2'], '/roles', 'roles', [], (room) => room.roles.filter(({ channels }) => channels.length).map(({ id }) => id)]
};
const HEARD = {
  'its news': [],
  'its news and counted ones of its name and cooldown': [['', { name: 'songs' }], ['/cooldown', { seconds: 5 }], ['', { name: 'music' }]]
};
for (const [part, [change, [first, second], path, key, theirs, now]] of Object.entries(NEW_CHANNEL))
  for (const [which, before] of Object.entries(HEARD))
    CASES[`a new channel, ${part}: known by ${which}, a waiting press leaves what somebody else saved, and says so`] = async (it) => {
      const save = (path, body) => it.at.saves('PUT', `/api/groups/garden/channels/music${path}`, { uid: 'u2', ...body });
      const { name, uid, about, cooldown } = it.at.room.channels[1];
      await it.into('channels');
      await it.page.locator('#channel-open-music').waitFor();
      await says(it, [['unchannel', { channel: name, uid }]]);
      await it.page.locator('#channel-open-music').waitFor({ state: 'detached' });
      await says(it, [['channel', { channel: { name, uid, about, cooldown, made_by: 'pal1', kind: 'text', user_limit: 0, home: false } }]]);
      for (const [path, body] of before) save(path, body);
      await says(it, newsOf(it));
      await it.press('#channel-open-music');
      it.at.slow = 'stored';
      await change(it, first);
      if (part !== 'name') await it.press('#channel-save');
      await it.until(() => it.at.held.length, 1, 'saves on their way');
      save(path, { [key]: theirs });
      newsOf(it);
      const stored = now(it.at.room);
      await change(it, second);
      if (part !== 'name') await it.press('#channel-save');
      it.at.slow = null;
      it.at.held.splice(0)[0]();
      await it.until(() => it.at.came.length, 2, 'saves that came');
      await it.page.locator('#group-manage-notice, #group-manage-error').filter({ hasText: 'changed somewhere else' }).first().waitFor({ timeout: 4000 }).catch(() => undefined);
      same([now(it.at.room), it.told.some((words) => words.includes('changed somewhere else'))], [stored, true], 'what is stored, and whether it is told');
    };
CASES['channel visibility: a role taken back in a hidden channel while its save is out does not open it to everyone'] = async (it) => {
  it.at.room.channels[1].hidden = true;
  const seers = () => [it.at.room.channels[1].hidden, it.at.room.roles.filter(({ channels }) => channels.length).map(({ id }) => id)];
  const lit = () => it.page.locator('[aria-labelledby=channel-seers-label] [aria-pressed=true]').evaluateAll((all) => all.map((one) => one.id));
  await it.into('channels');
  await says(it, [['seers', {}]]);
  await it.page.locator('#channel-open-music', { hasText: 'hidden' }).waitFor();
  await it.press('#channel-open-music');
  same(await lit(), [], 'what is picked in a hidden channel');
  it.at.slow = 'on its way';
  await it.press('#channel-role-r1');
  await it.press('#channel-save');
  await it.until(() => it.at.held.length, 1, 'saves on their way');
  await it.press('#channel-role-r1');
  await it.press('#channel-save');
  it.at.slow = null;
  it.at.held.splice(0)[0]();
  const told = it.page.locator(`${it.phone ? 'dialog' : 'p'}#group-manage-error`, { hasText: 'pick everyone or a role' });
  await told.waitFor({ state: 'visible', timeout: 4000 });
  await wait(200);
  same([seers(), it.at.came.length, await told.isVisible()], [[false, ['r1']], 1, true], 'who sees it, the saves that came, and whether the words are in sight');
  const mark = () => it.page.locator('#group-manage li[data-channel="music"] [aria-label^="only "]').getAttribute('aria-label', { timeout: 4000 });
  same([await lit(), await mark()], [[], 'only helpers'], 'what is picked after it was told, and what its row reads');
  if (it.phone) await it.press('dialog#group-manage-error button:text-is("ok")');
  await it.press('#channel-cancel');
  await it.page.locator('#channel-form').waitFor({ state: 'detached' });
  same([await mark(), it.at.came.length], ['only helpers', 1], 'what the row reads after cancel, and the saves that came');
  if (!it.phone) same(await it.page.locator('p#group-manage-error').textContent(), '', 'the line once its question was cancelled');
};
CASES['channel visibility: the question of a save she left for another tab is a notice over settings that names the channel'] = async (it) => {
  it.at.room.channels[1].hidden = true;
  await it.into('channels');
  await says(it, [['seers', {}]]);
  await it.page.locator('#channel-open-music', { hasText: 'hidden' }).waitFor();
  await it.press('#channel-open-music');
  it.at.slow = 'on its way';
  await it.press('#channel-role-r1');
  await it.press('#channel-save');
  await it.until(() => it.at.held.length, 1, 'saves on their way');
  await it.press('#channel-role-r1');
  await it.press('#channel-save');
  if (it.phone) await it.page.goBack();
  await it.into('roles');
  await it.page.locator('#channel-form').waitFor({ state: 'detached' });
  it.at.slow = null;
  it.at.held.splice(0)[0]();
  const notice = it.page.locator('#group-action-error');
  await notice.filter({ hasText: 'pick everyone or a role' }).waitFor();
  await wait(300);
  if (process.env.SHOT) await it.page.screenshot({ path: `${process.env.SHOT}-${it.phone ? 390 : 1280}.png` });
  same([(await notice.innerText()).includes('#music visibility'), await it.page.locator('#group-manage').isVisible(), await it.page.locator('#group-manage-error', { hasText: 'visibility' }).count()], [true, true, 0], 'whether the notice names the channel, settings are up, and the lines about it');
  await it.press('#group-action-error button:text-is("ok")');
  await notice.waitFor({ state: 'detached' });
};
CASES['a late ban: older than the last read of the group it changes nothing, a newer one takes the member off the list'] = async (it) => {
  const { room } = it.at;
  const shown = async (want, what) => {
    const now = () => it.page.evaluate(() => [document.querySelector('#group-members-count').textContent, ...[...document.querySelectorAll('#manage-members > li')].map((row) => row.dataset.member)]);
    for (const end = Date.now() + 4000; JSON.stringify(await now()) !== JSON.stringify(want) && Date.now() < end; ) await wait(50);
    same(await now(), want, what);
  };
  const ban = (seq, members) => says(it, [['banned', { who: 'pal1', reason: '', members, seq }]]);
  await it.into('members');
  await shown(['1', 'ann'], 'the count and the list at first');
  room.roster.push({ ...room.roster[0], name: 'pal1', owner: false });
  Object.assign(room, { members: 5, save_seq: 9 });
  await says(it, [['seers', {}]]);
  await shown(['5', 'ann', 'pal1'], 'the count and the list after the read');
  await ban(7, 3);
  await wait(200);
  await shown(['5', 'ann', 'pal1'], 'the count and the list after the older ban');
  await ban(10, 4);
  await shown(['4', 'ann'], 'the count and the list after the newer ban');
};
const banned = (who, seq) => ['banned', { who, reason: '', members: 1, seq }];
const lifted = (who, seq) => ['unbanned', { who, seq }];
const readsGroup = async (it, save_seq) => {
  it.at.room.save_seq = save_seq;
  const read = it.page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/groups/garden');
  await says(it, [['seers', {}]]);
  await read;
  await wait(200);
};
const bansTab = async (it) => {
  await it.into('bans');
  await it.until(() => it.at.banReads, 1, 'reads of the bans when the tab was opened');
  await it.page.locator('#group-bans-count', { hasText: /^\d+$/ }).waitFor();
  return async (rows, reads, what) => {
    const now = async () => [await it.page.locator('#group-bans li').evaluateAll((all) => all.map((row) => row.id)), await it.page.locator('#group-bans-count').textContent(), it.at.banReads];
    const want = [rows.map((name) => `ban-${name}`), String(rows.length), reads];
    for (const end = Date.now() + 3000; JSON.stringify(await now()) !== JSON.stringify(want) && Date.now() < end; ) await wait(50);
    await wait(200);
    same(await now(), want, `the bans that show, their count and the reads of the list ${what}`);
  };
};
const OPEN_BANS = {
  'two bans that are heard after the group was read again stand on it, with one more read': async (it, shows) => {
    it.at.bans = ['moss', 'fern'];
    await readsGroup(it, 9);
    await says(it, [banned('fern', 7), banned('moss', 8)]);
    await shows(['moss', 'fern'], 2, 'after the news');
  },
  'a lift that is heard after the group was read again takes the row away, with one more read': async (it, shows) => {
    await says(it, [banned('fern', 5)]);
    await shows(['fern'], 1, 'after the ban');
    await readsGroup(it, 9);
    await says(it, [lifted('fern', 7)]);
    await shows([], 2, 'after the lift');
  },
  'an older ban after a newer lift brings no row back': async (it, shows) => {
    await says(it, [banned('fern', 5), lifted('fern', 7), banned('fern', 6)]);
    await shows([], 1, 'after the news');
    await readsGroup(it, 9);
    await says(it, [banned('fern', 6)]);
    await shows([], 2, 'after the older ban came once more behind the read');
  },
  'an older lift after a newer ban takes no row away': async (it, shows) => {
    await says(it, [banned('fern', 7), lifted('fern', 6)]);
    await shows(['fern'], 1, 'after the news');
    it.at.bans = ['fern'];
    await readsGroup(it, 9);
    await says(it, [lifted('fern', 6)]);
    await shows(['fern'], 2, 'after the older lift came once more behind the read');
  },
  'a ban heard before the read of the group lands is told once, with no more read': async (it, shows) => {
    let land;
    it.at.reads = new Promise((go) => (land = go));
    const read = readsGroup(it, 9);
    await wait(300);
    it.at.bans = ['fern'];
    await says(it, [banned('fern', 8)]);
    await shows(['fern'], 1, 'before the read landed');
    land();
    await read;
    await shows(['fern'], 1, 'after the read landed');
  },
  'a ban heard while the list is read once more stays': async (it, shows) => {
    await says(it, [banned('fern', 5)]);
    await readsGroup(it, 9);
    let answer;
    it.at.banAnswer = new Promise((go) => (answer = go));
    await says(it, [lifted('fern', 7)]);
    await it.until(() => it.at.banReads, 2, 'reads of the bans');
    it.at.bans = ['moss'];
    await says(it, [banned('moss', 10)]);
    answer();
    await shows(['moss'], 3, 'after both');
  }
};
for (const [what, run] of Object.entries(OPEN_BANS)) CASES[`a late ban, the bans tab is open: ${what}`] = async (it) => run(it, await bansTab(it));
CASES['a late ban, the bans tab is open: a long list that was read on keeps its length and its place'] = async (it) => {
  it.at.bans = Array.from({ length: 50 }, (_, i) => `pal${i}`);
  const shows = await bansTab(it);
  await it.page.locator('#ban-pal29').scrollIntoViewIfNeeded();
  await shows(it.at.bans, 1, 'after it was read on');
  await it.page.locator('#ban-pal40').scrollIntoViewIfNeeded();
  const place = () => it.page.locator('#ban-pal40').evaluate((row) => Math.round(row.getBoundingClientRect().top));
  const before = await place();
  await readsGroup(it, 9);
  it.at.bans = it.at.bans.slice(0, -1);
  await says(it, [lifted('pal49', 7)]);
  await shows(it.at.bans, 2, 'after the lift');
  same([await place(), it.at.banPages], [before, 1], 'the place of a row, and the further pages that were read');
};
CASES['a late ban, the bans tab is opened after the group was read again: the news make no more read'] = async (it) => {
  it.at.bans = ['fern'];
  await readsGroup(it, 9);
  const shows = await bansTab(it);
  await says(it, [banned('fern', 7), lifted('moss', 8)]);
  await shows(['fern'], 1, 'after the news');
};
const FORMS = {
  role: ['roles', 'role', '#role-row-r1', ({ roles: [{ name, cooldown }] }) => [name, cooldown], 1],
  channel: ['channels', 'channel', '#channel-open-music', ({ channels: [, { name, cooldown }] }) => [name, cooldown], 2]
};
for (const [what, [tab, id, row, now, comes]] of Object.entries(FORMS))
  for (const [how, go] of Object.entries(LEAVES))
    for (const slow of SLOW) {
      CASES[`${what}: both parts of one press are stored when ${how}, the first ${slow}`] = async (it) => {
        it.at.slow = slow;
        await it.into(tab, row);
        await it.press(`#${id}-cooldown-30`);
        await it.write(`${id}-name`, 'one');
        await it.until(() => it.at.held.length, 1, 'saves on their way');
        await leave(it, go);
        await it.until(() => now(it.at.room), ['one', 30], 'what is stored');
        cameOnce(it, how, comes);
      };
      CASES[`${what}: every press is stored when its form was opened again and ${how}, the first one ${slow}`] = async (it) => {
        it.at.slow = slow;
        await it.into(tab, row);
        await it.write(`${id}-name`, 'one');
        await it.until(() => it.at.held.length, 1, 'saves on their way');
        await it.press(`#${id}-cooldown-30`);
        await it.press(`#${id}-save`);
        await it.press(`#${id}-cancel`);
        await it.press(row);
        await it.write(`${id}-name`, 'three');
        await leave(it, go);
        await it.until(() => now(it.at.room), ['three', 30], 'what is stored');
        cameOnce(it, how, comes);
      };
    }
const REFUSALS = [400, 403, 409];
Object.entries(FIELDS).forEach(([what, [tab, row, id, now]], i) =>
  Object.entries(LEAVES).forEach(([how, go], j) => {
    const refuses = REFUSALS[(i + j) % REFUSALS.length];
    CASES[`${what}: refused with ${refuses}, it is not sent again when ${how}`] = async (it) => {
      const was = now(it.at.room);
      it.at.refuses = refuses;
      await it.into(tab, row);
      await it.write(id, 'one');
      await it.until(() => it.at.told, 1, 'refusals');
      await wait(200);
      it.at.refuses = null;
      await leave(it, go);
      same([it.at.came, now(it.at.room)], [[], was], 'saves that came after the page was left, and what is stored');
    };
  })
);
const fields = Object.entries(FIELDS);
Object.entries(LEAVES).forEach(([how, go], i) =>
  [1, 5, 29].forEach((secs, j) => {
    const [what, [tab, row, id, now]] = fields[(i * 3 + j) % fields.length];
    CASES[`${what}: broken off and told as not saved, it is not sent when ${how} ${secs} s later`] = async (it) => {
      const was = now(it.at.room);
      it.at.breaks = 'every';
      await it.into(tab, row);
      await it.write(id, 'one');
      await it.page.locator('#group-manage-error:not(:empty), #group-manage-notice').first().waitFor();
      it.at.breaks = null;
      await wait(secs * 1000);
      await leave(it, go);
      same([it.at.came, now(it.at.room)], [[], was], 'saves that came after the page was left, and what is stored');
    };
  })
);
const BUSY = {
  'channel name': [...FIELDS['channel name'], '#channel-save'],
  'filter word': ['automod', null, 'automod-word', null, '#automod-word-add'],
  ban: ['bans', null, 'ban-name', null, '#ban-submit']
};
for (const [what, [tab, row, id, now, button]] of Object.entries({ ...FIELDS, ...BUSY }))
  CASES[`${what}: broken off once while the page stays, it is stored, nothing is told${button ? ' and its button stays off' : ''}`] = async (it) => {
    it.at.breaks = 'the first';
    it.at.slow = 'on its way';
    await it.into(tab, row);
    if (button)
      await it.page.evaluate((button) => {
        const drawn = (window.drawn = []);
        const look = () => {
          const now = document.querySelector(button)?.disabled ? 'off' : 'ready';
          if (drawn.at(-1) !== now) drawn.push(now);
          if (!window.answered) requestAnimationFrame(look);
        };
        document.addEventListener('submit', () => requestAnimationFrame(() => requestAnimationFrame(look)), { capture: true, once: true });
      }, button);
    await it.write(id, 'one');
    await it.until(() => it.at.held.length, 1, 'saves sent once more');
    if (button) {
      await wait(200);
      same(await it.page.evaluate(() => ((window.answered = true), window.drawn)), ['off'], 'how its button was drawn until the answer');
    }
    it.at.slow = null;
    it.at.held.splice(0).forEach((answer) => answer());
    if (now) await it.until(() => now(it.at.room), 'one', 'what is stored');
    await wait(400);
    same([it.at.done.length > 0, twice(it.at.done), it.told], [true, [], []], 'whether it was stored, what was stored twice, and what is told');
  };
for (const [which, words] of Object.entries({ 'another name': 'two', 'the old name put back': 'music' }))
  CASES[`channel name: broken off once, ${which} can be saved before the answer and is stored after it`] = async (it) => {
    const [tab, row, id, now] = FIELDS['channel name'];
    it.at.breaks = 'the first';
    it.at.slow = 'on its way';
    await it.into(tab, row);
    await it.write(id, 'one');
    await it.until(() => it.at.held.length, 1, 'saves sent once more');
    it.at.breaks = null;
    await it.press(`#${id}`);
    await it.page.keyboard.press('ControlOrMeta+a');
    await it.page.keyboard.type(words);
    same(await it.page.locator('#channel-save').isEnabled(), true, 'the save button is ready for the new value');
    await it.press('#channel-save');
    await wait(100);
    same([it.at.held.length, it.at.done], [1, []], 'saves on their way, and what is stored before the answer');
    it.at.slow = null;
    it.at.held.splice(0).forEach((answer) => answer());
    await it.until(() => it.at.done, ['one', words].map((name) => JSON.stringify(['name', name])), 'what was stored, in its order');
    await wait(400);
    same([now(it.at.room), it.at.done.length, it.told], [words, 2, []], 'what is stored, how often, and what is told');
  };
CASES['about: what one account pressed is not sent as the next one when the page is loaded again'] = async (it) => {
  const was = it.at.room.about;
  it.at.slow = 'on its way';
  await it.into('about');
  await it.write('group-about', 'one');
  await it.until(() => it.at.held.length, 1, 'saves on their way');
  await it.write('group-about', 'two');
  await it.press('#group-manage-close');
  await becomes(it, 'pal1');
  await leave(it, LEAVES['the page is loaded again']);
  same([it.at.came, it.at.room.about], [[], was], 'saves that came after the page was left, and what is stored');
};
for (const what of ['about', 'role name', 'channel name'])
  for (const slow of SLOW)
    CASES[`${what}: a log out waits until the last press is stored, the first one ${slow}`] = async (it) => {
      const [tab, row, id, now] = FIELDS[what];
      const storedAtLogOut = [];
      it.at.onLogOut = () => storedAtLogOut.push(now(it.at.room));
      it.at.slow = slow;
      await it.into(tab, row);
      await it.write(id, 'one');
      await it.until(() => it.at.held.length, 1, 'saves on their way');
      await it.write(id, 'two');
      await it.press('#group-manage-close');
      await pressLogOut(it);
      await wait(500);
      same([storedAtLogOut, it.at.held.length], [[], 1], 'log outs before the answer, and saves on their way');
      it.at.slow = null;
      it.at.held.splice(0).forEach((answer) => answer());
      await it.page.locator('#login-link, #account-login').first().waitFor({ state: 'attached' });
      same([storedAtLogOut, now(it.at.room), it.told], [['two'], 'two', []], 'what was stored at the log out, what is stored, and what is told');
    };
CASES['about: what waits when another tab logs out is not sent as the next one'] = async (it) => {
  it.at.slow = 'stored';
  await it.into('about');
  await it.write('group-about', 'one');
  await it.until(() => it.at.held.length, 1, 'saves on their way');
  await it.write('group-about', 'two');
  const page = await it.page.context().newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${it.at.url}/groups/garden`);
  await page.locator('#logout').waitFor({ state: 'attached' });
  const press = (selector) => (it.phone ? page.locator(selector).tap() : page.locator(selector).click());
  await becomes({ page, press, phone: it.phone }, 'pal1');
  it.at.slow = null;
  it.at.came.length = 0;
  it.at.held.splice(0).forEach((answer) => answer());
  await wait(500);
  same([it.at.came, it.at.room.about, it.told], [[], 'one', []], 'saves that came as the next one, what is stored, and what is told');
};
const FILTER = {
  'on or off': ['enabled', '#automod-enabled', [false, true]],
  mode: ['mode', (value) => `#automod-mode-${value}`, ['censor', 'block']],
  'warns before timeout': ['warns_before_timeout', '#automod-warns-more', [4, 5]],
  window: ['window_minutes', '#automod-window-more', [11, 12]],
  'timeout length': ['timeout_seconds', (value) => `#automod-length-${value}`, [60, 3600]],
  'warns before ban': ['warns_before_ban', '#automod-ban-more', [1, 2]]
};
const FILTER_LEAVES = {
  ...LEAVES,
  'the browser goes back': async (it) => {
    await it.page.evaluate((from) => void setTimeout(() => history.go(from - history.length)), it.from);
    await it.until(() => new URL(it.page.url()).pathname, '/elsewhere', 'the page after going back');
  }
};
const presses = async (it, what, value) => {
  const [, at] = FILTER[what];
  await it.press(typeof at === 'string' ? at : at(value));
};
const filterOpens = async (it, slow) => {
  Object.assign(it.at.filter, { mode: 'block' });
  await it.into('automod');
  await it.page.locator('#automod-enabled').waitFor();
  it.at.slow = slow;
};
const filterPress = async (it, what, slow) => {
  await filterOpens(it, slow);
  await presses(it, what, FILTER[what][2][0]);
  await it.until(() => it.at.held.length, 1, 'saves on their way');
};
const FILTER_SAVE = '/api/groups/garden/automod';
const others = Object.keys(FILTER);
others.forEach((what, i) => {
  const [part, , [one, two]] = FILTER[what];
  const next = what === 'mode' || what === 'on or off' ? 'on or off' : 'mode';
  const [nextPart, , values] = FILTER[next];
  const last = values[next === what ? 1 : 0];
  Object.entries(FILTER_LEAVES).forEach(([how, go], j) => {
    CASES[`filter, ${what}: the only press is stored when ${how}, the first one ${SLOW[(i + j) % 2]}`] = async (it) => {
      await filterPress(it, what, SLOW[(i + j) % 2]);
      await leave(it, go);
      await it.until(() => it.at.filter[part], one, 'what is stored');
      same(it.asked, [], 'questions');
      cameOnce(it, how, 1);
    };
    CASES[`filter, ${what}: it and a press that waits behind it are stored when ${how}, the first one ${SLOW[(i + j + 1) % 2]}`] = async (it) => {
      await filterPress(it, what, SLOW[(i + j + 1) % 2]);
      await presses(it, next, last);
      await leave(it, go);
      await it.until(() => [it.at.filter[part], it.at.filter[nextPart]], next === what ? [two, two] : [one, last], 'what is stored');
      cameOnce(it, how, 1);
    };
  });
  CASES[`filter, ${what}: another manager's later change of it stays when the page is loaded again and the press is sent once more`] = async (it) => {
    await filterPress(it, what, 'stored');
    await it.until(() => it.at.filter[part], one, 'what is stored first');
    it.at.saves('PATCH', FILTER_SAVE, { [part]: two });
    await leave(it, LEAVES['the page is loaded again']);
    await it.until(() => it.at.came.length, 1, 'saves that came after the page was left');
    same(it.at.filter[part], two, 'what is stored');
  };
});
Object.entries(FILTER_LEAVES).forEach(([how, go], i) => {
  CASES[`filter: a switch pressed behind a mode stays when ${how} and the api ends the first one after it`] = async (it) => {
    await filterPress(it, 'mode', 'begun');
    await presses(it, 'on or off');
    await leave(it, go);
    await it.until(() => [it.at.filter.mode, it.at.filter.enabled], ['censor', false], 'what is stored');
    cameOnce(it, how, 1);
  };
  CASES[`filter: refused with ${REFUSALS[i % 3]}, it is not sent again when ${how}`] = async (it) => {
    await filterOpens(it, null);
    it.at.refuses = REFUSALS[i % 3];
    await presses(it, 'on or off');
    await it.page.locator('#automod-error-dialog').waitFor();
    it.at.refuses = null;
    await leave(it, go);
    same([it.at.came, it.at.filter.enabled], [[], true], 'saves that came after the page was left, and what is stored');
  };
  CASES[`filter: broken off and told as not saved, it is not sent when ${how}`] = async (it) => {
    await filterOpens(it, null);
    it.at.breaks = 'every';
    await presses(it, 'on or off');
    await it.page.locator('#automod-error-dialog').waitFor();
    it.at.breaks = null;
    await leave(it, go);
    same([it.at.came, it.at.filter.enabled], [[], true], 'saves that came after the page was left, and what is stored');
  };
  CASES[`filter: nothing is sent when ${how} and every press was answered`] = async (it) => {
    await filterOpens(it, null);
    await presses(it, 'on or off');
    await it.until(() => it.at.filter.enabled, false, 'what is stored');
    await wait(150);
    await leave(it, go);
    same(it.at.came, [], 'saves that came after the page was left');
  };
});
CASES['filter: broken off once while the page stays, it is stored and nothing is told'] = async (it) => {
  await filterOpens(it, 'on its way');
  it.at.breaks = 'the first';
  await presses(it, 'on or off');
  await it.until(() => it.at.held.length, 1, 'saves sent once more');
  it.at.slow = null;
  it.at.held.splice(0)[0]();
  await it.until(() => it.at.filter.enabled, false, 'what is stored');
  await wait(400);
  same([it.at.done.length, await it.page.locator('#automod-error-dialog').count(), await it.page.locator('#automod-enabled').getAttribute('aria-checked')], [1, 0, 'false'], 'how often it was stored, what is told, and how the switch stands');
};
CASES['filter: what one account pressed is not sent as the next one when the page is loaded again'] = async (it) => {
  await filterPress(it, 'mode', 'on its way');
  await presses(it, 'on or off');
  await it.press('#group-manage-close');
  await becomes(it, 'pal1');
  await leave(it, LEAVES['the page is loaded again']);
  same([it.at.came, it.at.filter.enabled], [[], true], 'saves that came after the page was left, and what is stored');
};
for (const slow of SLOW)
  CASES[`filter: a log out waits until the last press is stored, the first one ${slow}`] = async (it) => {
    const storedAtLogOut = [];
    it.at.onLogOut = () => storedAtLogOut.push([it.at.filter.mode, it.at.filter.enabled]);
    await filterPress(it, 'mode', slow);
    await presses(it, 'on or off');
    await it.press('#group-manage-close');
    await pressLogOut(it);
    await wait(500);
    same([storedAtLogOut, it.at.held.length], [[], 1], 'log outs before the answer, and saves on their way');
    it.at.slow = null;
    it.at.held.splice(0)[0]();
    await it.page.locator('#login-link, #account-login').first().waitFor({ state: 'attached' });
    same([storedAtLogOut, it.told], [[['censor', false]], []], 'what was stored at the log out, and what is told');
    it.at.came.length = 0;
    await leave(it, LEAVES['the page is loaded again']);
    same(it.at.came, [], 'saves that came after the log out');
  };
const WINDOW = {
  about: ['channel-edit-about', (room) => room.channels[1].about],
  name: ['channel-edit-name', (room) => room.channels[1].name]
};
const windowOpens = async (it, channel = 'music') => {
  if (it.phone && !(await it.page.locator(`#channel-edit-${channel}`).isVisible())) {
    await it.press('#group-drawer-open');
    await wait(400);
  }
  if (!it.phone) await it.page.locator('#group-channels li', { hasText: `#${channel}` }).hover();
  await it.press(`#channel-edit-${channel}`);
};
const windowPress = async (it, what, slow, words = 'one', others = {}) => {
  it.at.slow = slow;
  await windowOpens(it);
  for (const [other, more] of Object.entries(others)) await it.page.locator(`#${WINDOW[other][0]}`).fill(more);
  if (words !== null) await it.write(WINDOW[what][0], words);
};
const windowOut = async (it, what, slow, words) => {
  await windowPress(it, what, slow, words);
  await it.until(() => it.at.held.length, 1, 'saves on their way');
};
const windowButton = (it) => it.page.locator('#channel-edit-submit').innerText();
for (const [what, [id, now]] of Object.entries(WINDOW)) {
  Object.entries(LEAVES).forEach(([how, go], i) => {
    for (const slow of SLOW)
      CASES[`channel window, ${what}: the only press is stored when ${how}, the first one ${slow}`] = async (it) => {
        await windowOut(it, what, slow);
        same(await windowButton(it), 'saving\u2026', 'the button');
        await it.press(`#${id}`);
        await it.page.keyboard.type('later');
        await leave(it, go);
        await it.until(() => now(it.at.room), 'one', 'what is stored');
        same(it.asked, [], 'questions');
        cameOnce(it, how, 1);
      };
    CASES[`channel window, ${what}: refused with ${REFUSALS[i % 3]}, it is not sent again when ${how}`] = async (it) => {
      const was = now(it.at.room);
      it.at.refuses = REFUSALS[i % 3];
      await windowPress(it, what, null);
      await it.until(() => it.at.told, 1, 'refusals');
      await it.page.locator('#channel-edit-status').filter({ hasText: 'not allowed' }).waitFor();
      it.at.refuses = null;
      await leave(it, go);
      same([it.at.came, now(it.at.room)], [[], was], 'saves that came after the page was left, and what is stored');
    };
  });
  CASES[`channel window, ${what}: nothing is sent when the page is loaded again and the press was answered`] = async (it) => {
    await windowPress(it, what, null);
    await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
    await leave(it, LEAVES['the page is loaded again']);
    same([it.at.came, now(it.at.room), it.told], [[], 'one', []], 'saves that came after the page was left, what is stored, and what is told');
  };
  for (const hand of ['enter', 'the button']) {
    const typesOn = async (it, keys, slow = 'on its way') => {
      await windowOpens(it);
      await it.page.locator(`#${id}`).fill('one');
      it.at.slow = slow;
      await HANDS[hand](it, id, '#channel-edit-submit');
      await it.until(() => it.at.held.length, 1, 'saves on their way');
      if (hand === 'the button') await it.press(`#${id}`);
      for (const key of keys) await it.page.keyboard.press(key);
      same(await windowButton(it), 'saving\u2026', 'the button');
    };
    const isStored = async (it) => {
      it.at.slow = null;
      it.at.held.splice(0).forEach((answer) => answer());
      await it.until(() => now(it.at.room), 'one', 'what is stored');
    };
    const title = what === 'name' ? 'edit #one' : 'edit #music';
    const stays = async (it, shows, isOn = true) => {
      await it.page.locator('#channel-edit-submit').filter({ hasText: /^save$/ }).waitFor();
      await wait(400);
      same([await it.page.locator('#channel-edit-title').innerText(), await it.page.locator(`#${id}`).inputValue(), await it.page.locator('#channel-edit-submit').isEnabled(), it.at.came.length, it.told], [title, shows, isOn, 1, []], 'the heading, the field, save, how often it was sent, and what is told');
    };
    const sendsRest = async (it, words) => {
      await HANDS[hand](it, id, '#channel-edit-submit');
      await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
      same([now(it.at.room), it.at.came.length, it.told], [words, 2, []], 'what is stored, how often it was sent, and what is told');
    };
    const closes = async (it, words = 'one') => {
      await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
      await wait(400);
      same([now(it.at.room), it.at.came.length, it.told], [words, 1, []], 'what is stored, how often it was sent, and what is told');
    };
    CASES[`channel window, ${what}: letters typed after ${hand} stay in the open window once the save is stored, and the next press stores them`] = async (it) => {
      await typesOn(it, 'more');
      await isStored(it);
      await stays(it, 'onemore');
      same(now(it.at.room), 'one', 'what is stored');
      await sendsRest(it, 'onemore');
    };
    CASES[`channel window, ${what}: pressed again by ${hand} while the save is out nothing is sent, and the next press stores the later letters`] = async (it) => {
      await typesOn(it, 'more');
      if (hand === 'enter') await it.page.keyboard.press('Enter');
      else await it.page.locator('#channel-edit-submit').click({ force: true });
      await wait(200);
      same([await it.page.locator('#channel-edit-submit').isDisabled(), it.at.came.length], [true, 1], 'save is off, and how often it was sent');
      await isStored(it);
      await stays(it, 'onemore');
      await sendsRest(it, 'onemore');
    };
    if (what === 'name')
      CASES[`channel window, name: emptied after ${hand} it stays open and empty with save off once the save is stored`] = async (it) => {
        await typesOn(it, ['Backspace', 'Backspace', 'Backspace']);
        await isStored(it);
        await stays(it, '', false);
      };
    if (what === 'about') {
      for (const [later, which] of [['more', 'stay and are stored over it by the next press'], ['', 'close it when they read the same']])
        CASES[`channel window, about: letters typed after ${hand} before another owner's about is heard ${which}`] = async (it) => {
          await typesOn(it, 'more', 'stored');
          it.at.saves('PUT', '/api/groups/garden/channels/music', { about: later ? 'theirs' : 'onemore', uid: 'u2' });
          await says(it, newsOf(it));
          it.at.slow = null;
          it.at.held.splice(0).forEach((answer) => answer());
          if (!later) return closes(it, 'onemore');
          await stays(it, 'onemore');
          return sendsRest(it, 'onemore');
        };
      CASES[`channel window, about: a letter typed in the name and taken away after ${hand} closes it once the save is stored, though an older rename may still land`] = async (it) => {
        it.at.breaks = 'every';
        await windowPress(it, 'name', null, 'songs');
        await it.page.locator('#channel-edit-status').filter({ hasText: 'could not reach the server' }).waitFor();
        it.at.breaks = null;
        await it.press('#channel-edit-status-ok');
        await it.press('#channel-edit button:has-text("cancel")');
        await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
        it.at.came.length = 0;
        it.told.length = 0;
        await typesOn(it, []);
        await it.press('#channel-edit-name');
        for (const key of ['End', 'x', 'Backspace']) await it.page.keyboard.press(key);
        same(await it.page.locator('#channel-edit-name').inputValue(), 'music', 'the name');
        await isStored(it);
        await closes(it);
        same(it.at.room.channels[1].name, 'music', 'the stored name');
      };
    }
    for (const [order, keys, shows] of [
      ['letters typed and taken away', ['m', 'o', 'Backspace', 'Backspace'], 'one'],
      what === 'name' ? ['a key the field does not take', ['!'], 'one'] : ['a space typed at the end', ['Space'], 'one ']
    ])
      CASES[`channel window, ${what}: ${order} after ${hand}, it closes once the save is stored`] = async (it) => {
        await typesOn(it, keys);
        same(await it.page.locator(`#${id}`).inputValue(), shows, 'the field');
        await isStored(it);
        await closes(it);
      };
  }
  CASES[`channel window, ${what}: broken off once while the page stays, it is stored, nothing is told and its button stays off`] = async (it) => {
    it.at.breaks = 'the first';
    await windowOut(it, what, 'on its way');
    await wait(200);
    same([await windowButton(it), await it.page.locator('#channel-edit-submit').isDisabled()], ['saving\u2026', true], 'the button until the answer');
    it.at.slow = null;
    it.at.held.splice(0).forEach((answer) => answer());
    await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
    await wait(400);
    same([now(it.at.room), it.at.done.length, it.told], ['one', 1, []], 'what is stored, how often, and what is told');
  };
  CASES[`channel window, ${what}: broken off once it closes as soon as it is stored, also while the group is still being read`] = async (it) => {
    let read;
    it.at.breaks = 'the first';
    it.at.reads = new Promise((go) => (read = go));
    await windowPress(it, what, null);
    await it.page.locator('#channel-edit').waitFor({ state: 'detached', timeout: 4000 });
    same([now(it.at.room), it.at.done.length], ['one', 1], 'what is stored, and how often');
    read();
    await wait(400);
    same([it.at.done.length, it.told], [1, []], 'how often it is stored, and what is told');
  };
  CASES[`channel window, ${what}: broken off twice it is told in the window and not sent when the page is loaded again`] = async (it) => {
    const was = now(it.at.room);
    it.at.breaks = 'every';
    await windowPress(it, what, null);
    await it.page.locator('#channel-edit-status').filter({ hasText: 'could not reach the server' }).waitFor();
    same([new Set(it.told).size, await it.page.locator(`#${id}`).inputValue(), await windowButton(it)], [1, 'one', 'save'], 'what is told, the field, and the button');
    it.at.breaks = null;
    await leave(it, LEAVES['the page is loaded again']);
    same([it.at.came, now(it.at.room)], [[], was], 'saves that came after the page was left, and what is stored');
  };
  CASES[`channel window, ${what}: what one account pressed is not sent as the next one when the page is loaded again`] = async (it) => {
    const was = now(it.at.room);
    await windowOut(it, what, 'on its way');
    await it.press('#channel-edit button:has-text("cancel")');
    await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
    if (it.phone) await it.page.goBack();
    await becomes(it, 'pal1');
    await leave(it, LEAVES['the page is loaded again']);
    same([it.at.came, now(it.at.room)], [[], was], 'saves that came after the page was left, and what is stored');
  };
  for (const slow of SLOW)
    CASES[`channel window, ${what}: a log out waits until it is stored, the first one ${slow}`] = async (it) => {
      const storedAtLogOut = [];
      it.at.onLogOut = () => storedAtLogOut.push(now(it.at.room));
      await windowOut(it, what, slow);
      await it.press('#channel-edit button:has-text("cancel")');
      await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
      if (it.phone) await it.page.goBack();
      await pressLogOut(it);
      await wait(500);
      same([storedAtLogOut, it.at.held.length], [[], 1], 'log outs before the answer, and saves on their way');
      it.at.slow = null;
      it.at.held.splice(0).forEach((answer) => answer());
      await it.page.locator('#login-link, #account-login').first().waitFor({ state: 'attached' });
      same([storedAtLogOut, now(it.at.room), it.told], [['one'], 'one', []], 'what was stored at the log out, what is stored, and what is told');
    };
}
for (const [what, [id, now]] of Object.entries(WINDOW)) {
  const theySave = ({ at }) => at.saves('PUT', '/api/groups/garden/channels/music', { [what]: 'theirs', uid: 'u2' });
  CASES[`channel window, ${what}: what another manager saved stays when the page is loaded again and the press is sent once more`] = async (it) => {
    await windowOut(it, what, 'stored');
    same(now(it.at.room), 'one', 'what is stored first');
    theySave(it);
    await leave(it, LEAVES['the page is loaded again']);
    await it.until(() => it.at.came.length, 1, 'saves that came after the page was left');
    same(now(it.at.room), 'theirs', 'what is stored');
  };
  CASES[`channel window, ${what}: what another manager saved stays when the page is loaded again and the first one never arrived`] = async (it) => {
    await windowOut(it, what, 'on its way');
    theySave(it);
    await leave(it, LEAVES['the page is loaded again']);
    await it.until(() => it.at.came.length, 1, 'saves that came after the page was left');
    same(now(it.at.room), 'theirs', 'what is stored');
  };
  for (const saved of [false, true])
    CASES[`channel window, ${what}: a press over what another manager saved while it was open${saved ? ' after a save of its own' : ''} is stored when the page is loaded again and the first one never arrived`] = async (it) => {
      await windowPress(it, what, null, null);
      if (saved) {
        await it.page.locator(`#${id}`).fill('two');
        await pressSave(it.page);
        await it.until(() => now(it.at.room), 'two', 'what is stored first');
        await it.page.locator('#channel-edit-submit').filter({ hasText: /^save$/ }).waitFor();
      }
      await it.page.locator(`#${id}`).fill('one');
      theySave(it);
      await says(it, newsOf(it));
      it.at.slow = 'on its way';
      await it.press('#channel-edit-submit');
      await it.until(() => it.at.held.length, 1, 'saves on their way');
      await leave(it, LEAVES['the page is loaded again']);
      await it.until(() => it.at.came.length, 1, 'saves that came after the page was left');
      await it.until(() => now(it.at.room), 'one', 'what is stored');
      same(it.at.lefts, 0, 'presses left unwritten');
    };
  for (const saved of [false, true])
    CASES[`channel window, ${what}: what another manager saves shows in a field nobody typed in${saved ? ' since a save of its own' : ''}, and is not saved again`] = async (it) => {
      const field = it.page.locator(`#${id}`);
      await windowPress(it, what, null, null);
      if (saved) {
        await field.fill('two');
        await pressSave(it.page);
        await it.until(() => now(it.at.room), 'two', 'what is stored first');
        await it.page.locator('#channel-edit-submit').filter({ hasText: /^save$/ }).waitFor();
      }
      const sees = await field.inputValue();
      await field.focus();
      theySave(it);
      await says(it, newsOf(it));
      await wait(350);
      same([await field.inputValue(), await it.page.locator('#channel-edit-submit').isDisabled()], [sees, true], 'the field while it is in use, and whether save is off');
      await it.page.locator(`#${WINDOW[what === 'name' ? 'about' : 'name'][0]}`).focus();
      const end = Date.now() + 4000;
      while ((await field.inputValue()) !== 'theirs' && Date.now() < end) await wait(20);
      same([await field.inputValue(), await it.page.locator('#channel-edit-submit').isDisabled(), it.told], ['theirs', true, []], 'the field, whether save is off, and what is told');
    };
  CASES[`channel window, ${what}: broken off once and changed by another manager meanwhile, it says so and shows what is stored`] = async (it) => {
    it.at.breaks = 'the first';
    await windowOut(it, what, 'on its way');
    theySave(it);
    it.at.slow = null;
    it.at.held.splice(0).forEach((answer) => answer());
    await it.page.locator('#channel-edit-status').filter({ hasText: 'changed somewhere else' }).waitFor();
    same([await it.page.locator(`#${id}`).inputValue(), await windowButton(it), now(it.at.room)], ['theirs', 'save', 'theirs'], 'the field, the button, and what is stored');
    await leave(it, LEAVES['the page is loaded again']);
    same([it.at.came, now(it.at.room)], [[], 'theirs'], 'saves that came after the page was left, and what is stored');
  };
}
for (const [what, long] of [['plain', 'quietafternoonsinthegardenhouses'], ['wide', 'w'.repeat(32)]])
  CASES[`channel window: a name of 32 ${what} letters without a dash is whole inside its title`] = async (it) => {
    await windowPress(it, 'name', null, null);
    it.at.saves('PUT', '/api/groups/garden/channels/music', { name: long, uid: 'u2' });
    await says(it, newsOf(it));
    await it.page.locator('#channel-edit-title').filter({ hasText: long }).waitFor();
    const drawn = await it.page.locator('#channel-edit-title').evaluate((title) => {
      const all = document.createRange();
      all.selectNodeContents(title);
      const lines = [...all.getClientRects()];
      const inside = ({ left, right }) => lines.every((line) => line.left >= left && line.right <= right);
      return { words: title.textContent, inTitle: inside(title.getBoundingClientRect()), inWindow: inside(title.closest('dialog').getBoundingClientRect()), wider: title.scrollWidth > title.clientWidth };
    });
    same(drawn, { words: `edit #${long}`, inTitle: true, inWindow: true, wider: false }, 'the title, and whether its lines are inside it and inside the window');
  };
CASES['channel window: a long name another manager saves is whole in its title, and the window grows by its second line only'] = async (it) => {
  await windowPress(it, 'name', null, null);
  const places = () =>
    it.page.locator('#channel-edit').evaluate((box) => {
      const title = box.querySelector('h2');
      const from = box.getBoundingClientRect().top;
      const parts = [...box.querySelectorAll('h2, input, button')].map((part) => part.getBoundingClientRect()).map(({ top, height }) => [Math.round(top - from), Math.round(height)]);
      return { parts, line: Math.round(parseFloat(getComputedStyle(title).lineHeight)), height: Math.round(box.getBoundingClientRect().height), whole: title.scrollWidth <= title.clientWidth };
    });
  await wait(500);
  const before = await places();
  const long = 'songs-for-long-evenings-outdoors';
  it.at.saves('PUT', '/api/groups/garden/channels/music', { name: long, uid: 'u2' });
  await says(it, newsOf(it));
  await it.page.locator('#channel-edit-title').filter({ hasText: long }).waitFor();
  const [title, ...others] = before.parts;
  const after = await places();
  const by = it.phone || after.parts[0][1] > title[1] ? before.line : 0;
  const moved = { ...before, height: before.height + by, parts: [[title[0], title[1] + by], ...others.map(([top, height]) => [top + by, height])] };
  same(after, moved, 'the height of the window, and the tops and heights of its parts in it');
};
CASES['channel window, name: a rename in settings left unwritten because of a newer one of the window is not told'] = async (it) => {
  if (it.phone) {
    await it.press('#group-drawer-open');
    await wait(400);
  }
  await it.press('#group-manage-open');
  await it.page.locator('#manage-tab-channels').waitFor();
  await it.into('channels');
  await it.press('#channel-open-music');
  it.at.slow = 'on its way';
  await it.write('channel-name', 'one');
  await it.until(() => it.at.held.length, 1, 'saves on their way');
  await it.press('#group-manage-close');
  await it.page.locator('#group-manage-close').waitFor({ state: 'detached' });
  await windowPress(it, 'name', null, 'two');
  await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
  same(WINDOW.name[1](it.at.room), 'two', 'what is stored first');
  const left = it.page.waitForResponse((answer) => answer.status() === 409);
  it.at.held.splice(0).forEach((answer) => answer());
  await left;
  await wait(1000);
  same([WINDOW.name[1](it.at.room), it.told, await it.page.locator('#group-action-error', { hasText: 'changed' }).count()], ['two', [], 0], 'what is stored, and what is told');
};
CASES['channel window, about: a space after the words stays after a save of its own when the group is read again'] = async (it) => {
  const field = it.page.locator('#channel-edit-about');
  await windowPress(it, 'about', null, null);
  await field.fill('two ');
  await pressSave(it.page);
  await it.until(() => WINDOW.about[1](it.at.room), 'two', 'what is stored first');
  await it.page.locator('#channel-edit-submit').filter({ hasText: /^save$/ }).waitFor();
  it.at.unsaid.length = 0;
  it.at.room.channels[1].save_seq += 5;
  await readsGroup(it, it.at.room.save_seq + 5);
  await field.press('End');
  await it.page.keyboard.type('more');
  same(await field.inputValue(), 'two more', 'the field');
};
CASES['channel window, name: left unwritten because of a newer rename in settings, nothing is told'] = async (it) => {
  await windowOut(it, 'name', 'on its way');
  await it.press('#channel-edit button:has-text("cancel")');
  await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
  it.at.slow = null;
  await it.press('#group-manage-open');
  await it.page.locator('#manage-tab-channels').waitFor();
  await it.into('channels');
  await it.press('#channel-open-music');
  await it.write('channel-name', 'two');
  await it.until(() => WINDOW.name[1](it.at.room), 'two', 'what is stored first');
  const left = it.page.waitForResponse((answer) => answer.status() === 409);
  it.at.held.splice(0).forEach((answer) => answer());
  await left;
  await wait(1000);
  same([WINDOW.name[1](it.at.room), it.told, await it.page.locator('#group-action-error', { hasText: 'changed' }).count()], ['two', [], 0], 'what is stored, and what is told');
};
CASES['channel window, name and about in one press: the name is stored and what another manager made of the about stays when the page is loaded again'] = async (it) => {
  await windowPress(it, 'name', 'on its way', 'one', { about: 'one' });
  await it.until(() => it.at.held.length, 1, 'saves on their way');
  it.at.saves('PUT', '/api/groups/garden/channels/music', { about: 'theirs', uid: 'u2' });
  await leave(it, LEAVES['the page is loaded again']);
  await it.until(() => it.at.came.length, 1, 'saves that came after the page was left');
  same([WINDOW.name[1](it.at.room), WINDOW.about[1](it.at.room)], ['one', 'theirs'], 'what is stored');
};
const LONG_NAME = 'w'.repeat(32);
const CHANGED = 'changed somewhere else';
const bothOut = async (it) => {
  it.at.breaks = 'the first';
  await windowPress(it, 'name', 'on its way', 'one', { about: 'one' });
  await it.until(() => it.at.held.length, 1, 'saves on their way');
};
const theirsIn = (it, more) => it.at.saves('PUT', '/api/groups/garden/channels/music', { ...more, uid: 'u2' });
for (const [what, theirs, title] of [
  ['the about left, the name stored', { about: 'theirs' }, '#one about not saved'],
  ['the name left, the about stored', { name: 'theirs' }, '#theirs name not saved'],
  ['both left', { name: 'theirs', about: 'theirs' }, '#theirs about and name not saved'],
  ['the name left behind one of 32 letters', { name: LONG_NAME }, `#${LONG_NAME} name not saved`]
])
  CASES[`channel window closed, name and about in one press, ${what}: the notice names the channel over the reason`] = async (it) => {
    if (title.length > 32) await it.page.setViewportSize({ width: it.phone ? 320 : 1280, height: 700 });
    await bothOut(it);
    await it.press('#channel-edit button:has-text("cancel")');
    await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
    theirsIn(it, theirs);
    await says(it, newsOf(it));
    it.at.held.splice(0).forEach((answer) => answer());
    await it.page.locator('#group-action-error').waitFor();
    await wait(300);
    const told = await it.page.locator('#group-action-error').evaluate((box) => {
      const part = (attribute) => document.getElementById(box.getAttribute(attribute))?.textContent;
      const head = box.querySelector('h2');
      return [part('aria-labelledby'), part('aria-describedby'), head.scrollWidth <= head.clientWidth && box.scrollWidth <= box.clientWidth, document.querySelectorAll('dialog[open]').length];
    });
    same(told, [title, CHANGED, true, 1], 'the title, the reason, whether they fit, and how many notices');
    same([WINDOW.name[1](it.at.room), WINDOW.about[1](it.at.room)], [theirs.name ?? 'one', theirs.about ?? 'one'], 'what is stored');
  };
CASES['channel window closed, about and name in two presses, neither saved: one notice names the channel once'] = async (it) => {
  const puts = [];
  await it.page.route('**/api/groups/garden/channels/*', (route) => (route.request().method() === 'PUT' ? puts.push(route) : route.continue()));
  for (const [i, field] of ['about', 'name'].entries()) {
    await windowPress(it, field, null, 'words');
    await it.until(() => puts.length, i + 1, 'saves on their way');
    await it.press('#channel-edit button:has-text("cancel")');
    await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
  }
  for (const put of puts) await put.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: CHANGED, code: 'save_left' }) });
  await it.page.locator('#group-action-error').waitFor();
  await wait(500);
  const told = await it.page.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((one) => one.innerText.split(/\n+/).filter(Boolean).join(' / ')));
  same(told, [`#music about and name not saved / ${CHANGED} / ok`], 'the notices');
};
CASES['channel window open, name and about in one press, the about left: its line gives the reason alone'] = async (it) => {
  await bothOut(it);
  theirsIn(it, { about: 'theirs' });
  it.at.held.splice(0).forEach((answer) => answer());
  await it.page.locator('#channel-edit-status').waitFor();
  same([await it.page.locator('#channel-edit-status-title').textContent(), await it.page.locator('#channel-edit-status-message').count(), await it.page.locator('#group-action-error').count()], [CHANGED, 0, 0], 'the title, its message, and notices of the page');
};
const NAME_TOLD = 'channel name not saved / name taken / ok';
const NAME_TOLD_CLOSED = '#music name not saved / name taken / ok';
const leftTold = (field) => `#music ${field} not saved / changed somewhere else / ok`;
const windowThenSettings = async (it, field, words) => {
  const puts = [];
  await it.page.route('**/api/groups/garden/channels/*', (route) => (route.request().method() === 'PUT' ? puts.push(route) : route.continue()));
  await windowPress(it, field, null, words);
  await it.until(() => puts.length, 1, 'saves on their way');
  await it.press('#channel-edit button:has-text("cancel")');
  await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
  await it.press('#group-manage-open');
  await it.page.locator('#manage-tab-channels').waitFor();
  await it.into('channels', '#channel-open-music');
  await it.write('channel-name', 'two');
  await it.until(() => puts.length, 2, 'saves on their way');
  const answers = (n, status, body) => puts[n].fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const read = () => it.page.evaluate(() => [[...document.querySelectorAll('dialog[open]')].filter(({ id }) => id !== 'group-manage').map((one) => one.innerText.split(/\n+/).filter(Boolean).join(' / ')), document.querySelector('p#group-manage-error')?.innerText ?? '']);
  return {
    puts,
    answers,
    refused: (n) => answers(n, 409, { error: 'name taken' }),
    left: () => answers(0, 409, { error: 'changed somewhere else', code: 'save_left' }),
    ok: (told) => it.press(`dialog[open]:not(#group-manage):has-text("${told.split(' / ')[0]}"):has-text("${told.split(' / ')[1]}") button:text-is("ok")`),
    shows: async (notices, line = '') => {
      const want = JSON.stringify([notices, line]);
      for (const end = Date.now() + 4000; JSON.stringify(await read()) !== want && Date.now() < end; ) await wait(20);
      await wait(500);
      same(await read(), [notices, line], 'the notices that are open, and the red line of settings');
    }
  };
};
const twoRenames = async (it) => {
  const { puts, answers, refused, ...more } = await windowThenSettings(it, 'name', 'one');
  await it.write('channel-name', 'three');
  await answers(1, 502, { error: 'no answer' });
  await it.until(() => puts.length, 3, 'saves on their way');
  return { ...more, refused: () => refused(2) };
};
CASES['channel window, name: refused in settings and left unwritten from the window, the two are told one after the other once settings are closed'] = async (it) => {
  const { refused, left, ok, shows } = await twoRenames(it);
  await it.press('#group-manage-close');
  await shows([]);
  await refused();
  await shows([NAME_TOLD_CLOSED]);
  await left();
  await shows([NAME_TOLD_CLOSED]);
  await ok(NAME_TOLD_CLOSED);
  await shows([leftTold('name')]);
  await ok(leftTold('name'));
  await shows([]);
};
CASES['channel window, name: left unwritten from the window while settings are open and tell a refusal, on a phone it waits for its ok'] = async (it) => {
  const { refused, left, ok, shows } = await twoRenames(it);
  const line = it.phone ? '' : 'channel name not saved: name taken';
  const own = it.phone ? [NAME_TOLD] : [];
  await refused();
  await shows(own, line);
  await left();
  await shows(it.phone ? own : [leftTold('name')], line);
  await ok(it.phone ? NAME_TOLD : leftTold('name'));
  await shows(it.phone ? [leftTold('name')] : [], line);
  if (it.phone) await ok(leftTold('name'));
  await shows([], line);
};
CASES['channel window, about: told while settings are open, a refusal of settings waits for its ok on a phone'] = async (it) => {
  const { refused, left, ok, shows } = await windowThenSettings(it, 'about', 'words');
  const line = it.phone ? '' : 'channel name not saved: name taken';
  await left();
  await shows([leftTold('about')]);
  await refused(1);
  await shows(it.phone ? [leftTold('about')] : [leftTold('about'), NAME_TOLD], line);
  await ok(it.phone ? leftTold('about') : NAME_TOLD);
  await shows([it.phone ? NAME_TOLD : leftTold('about')], line);
  await ok(it.phone ? NAME_TOLD : leftTold('about'));
  await shows([], line);
};
CASES['channel window, about: told over a refusal of settings on a wide screen that turns narrow, the refusal comes after its ok'] = async (it) => {
  await it.page.setViewportSize({ width: 1280, height: 800 });
  await it.page.locator('#group-drawer-open').waitFor({ state: 'detached' });
  const { refused, left, ok, shows } = await windowThenSettings(it, 'about', 'words');
  await it.page.evaluate(() => document.activeElement.blur());
  await left();
  await shows([leftTold('about')]);
  await refused(1);
  await shows([leftTold('about'), NAME_TOLD], 'channel name not saved: name taken');
  await it.page.setViewportSize({ width: 390, height: 844 });
  await shows([leftTold('about')]);
  await ok(leftTold('about'));
  await shows([NAME_TOLD]);
  await ok(NAME_TOLD);
  await shows([]);
};
const answeredBadly = async (it, ...ends) => {
  const sent = [];
  const waiting = [];
  await it.page.route('**/api/groups/garden/channels/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    const body = route.request().postDataJSON();
    const end = ends[sent.push(body.name) - 1];
    if (end?.startsWith('held')) await new Promise((go) => waiting.push(go));
    const [status, done] = it.at.saves('PUT', new URL(route.request().url()).pathname, body);
    if (end === 'held, cut') return route.abort('connectionreset');
    return route.fulfill({ status: end ? 502 : status, contentType: 'application/json', body: JSON.stringify(end ? { error: 'no answer' } : done) });
  });
  await it.into('channels', '#channel-open-music');
  return { sent, go: () => waiting.splice(0).forEach((next) => next()) };
};
CASES['channel name: the first name saved again is stored though the page shows it, the second sent at once and stored without an answer'] = async (it) => {
  const { sent, go } = await answeredBadly(it, 'held, cut', 'held, no answer');
  await it.write('channel-name', 'one');
  await it.until(() => sent, ['one'], 'what was sent');
  await it.write('channel-name', 'two');
  go();
  await it.until(() => sent, ['one', 'two'], 'what was sent');
  await says(it, newsOf(it));
  await it.write('channel-name', 'one');
  go();
  await it.until(() => sent, ['one', 'two', 'one'], 'what was sent');
  await says(it, newsOf(it));
  await wait(400);
  same([it.at.room.channels[1].name, await it.page.locator('#channel-name').count(), it.told], ['one', 0, []], 'what is stored, whether the form is open, and what is told');
};
for (const [held, more] of [['the name box', '#channel-name'], ['a cooldown', '#channel-cooldown-30']])
  CASES[`channel name: a form with the cursor in ${held} stays open when another manager renames the channel, and takes the name once the box is left`] = async (it) => {
    await it.into('channels', '#channel-open-music');
    const box = it.page.locator('#channel-name');
    await it.page.locator(more).focus();
    anotherSaves(it, 'channel name', 'theirs');
    await says(it, newsOf(it));
    await wait(350);
    same(await box.inputValue(), more === '#channel-name' ? 'music' : 'theirs', 'the name box');
    await it.page.locator('#channel-cooldown-30').focus();
    await wait(100);
    same([await box.inputValue(), it.told], ['theirs', []], 'the name box once it is left, and what is told');
  };
CASES['channel name: the old name put back is stored after a rename that was stored without an answer'] = async (it) => {
  const { sent } = await answeredBadly(it, 'no answer');
  await it.write('channel-name', 'one');
  await it.until(() => it.at.room.channels[1].name, 'one', 'what is stored first');
  await it.page.locator('#group-manage-error').filter({ hasText: 'no answer' }).waitFor();
  if (it.phone) await it.press('#group-manage-error-ok');
  await it.write('channel-name', 'music');
  await it.until(() => sent, ['one', 'music'], 'what was sent');
  await says(it, newsOf(it));
  await wait(400);
  same([it.at.room.channels[1].name, await it.page.locator('#channel-name').count()], ['music', 0], 'what is stored, and whether the form is open');
};
CASES['channel window, name: the first name saved again in settings is stored though the page shows it, while the newer one of the window is out'] = async (it) => {
  const settings = async () => {
    if (!(await it.page.locator('#group-manage-open').isVisible())) {
      await it.press('#group-drawer-open');
      await wait(400);
    }
    await it.press('#group-manage-open');
    await it.page.locator('#manage-tab-channels').waitFor();
    await it.into('channels', '#channel-open-music');
  };
  await settings();
  it.at.slow = 'on its way';
  await it.write('channel-name', 'one');
  await it.until(() => it.at.held.length, 1, 'saves on their way');
  const [first] = it.at.held.splice(0);
  await it.press('#group-manage-close');
  await it.page.locator('#group-manage-close').waitFor({ state: 'detached' });
  await windowOut(it, 'name', 'on its way', 'two');
  const [newer] = it.at.held.splice(0);
  await it.press('#channel-edit button:has-text("cancel")');
  await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
  await settings();
  await it.write('channel-name', 'one');
  first();
  await it.until(() => it.at.held.length, 1, 'the first name sent again');
  await says(it, newsOf(it));
  it.at.held.splice(0).forEach((answer) => answer());
  await wait(300);
  newer();
  await wait(1000);
  await says(it, newsOf(it));
  same([WINDOW.name[1](it.at.room), it.told], ['one', []], 'what is stored, and what is told');
};
async function longList(it) {
  await it.page.setViewportSize({ width: 1280, height: 480 });
  const many = Array.from({ length: 30 }, (_, i) => ({ ...it.at.room.channels.at(-1), name: `room${i}`, uid: `room${i}` }));
  it.at.room.channels = [...it.at.room.channels, ...many];
  await it.page.goto(`${it.at.url}/groups/garden?manage`);
  await it.page.locator('#manage-tab-channels').waitFor();
  const out = [];
  await it.page.route('**/api/groups/garden/channels/room*/**', answered);
  await it.page.route('**/api/groups/garden/channels/room*', answered);
  async function answered(route) {
    if (route.request().method() !== 'PUT') return route.fallback();
    const [status, body] = await new Promise((go) => out.push(go));
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }
  await it.into('channels');
  return async (at, ...end) => {
    for (let i = 0; out.length <= at; i++) {
      if (i > 100) throw new Error(`${out.length} saves are out, not ${at + 1}`);
      await new Promise((done) => setTimeout(done, 50));
    }
    out[at](end);
  };
}

CASES['a refused role of the form before cancel: nothing is told once the save that took it off is stored and closes the form'] = async (it) => {
  if (it.phone) return;
  const answers = await longList(it);
  await it.press('#channel-open-room29');
  await it.press('#channel-role-r1');
  await it.press('#channel-save');
  await it.press('#channel-cancel');
  await it.press('#channel-open-room29');
  await it.press('#channel-role-r1');
  await it.press('#channel-save');
  await answers(0, 403, { error: "you can't say who sees a channel" });
  await answers(1, 200, { roles: [], hidden: false });
  await it.page.locator('#channel-form').waitFor({ state: 'detached' });
  await wait(1000);
  same([await it.page.locator('#group-manage-notice').count(), (await it.page.locator('#group-manage-error').allTextContents()).join('')], [0, ''], 'the notice and the line');
};
for (const place of ['in sight', 'scrolled away'])
  CASES[`a refusal of another channel: it stands over the page with its name, the one of the open channel in its form, the form ${place}`] = async (it) => {
    if (it.phone) return;
    const answers = await longList(it);
    await it.press('#channel-open-room0');
    await it.press('#channel-cooldown-30');
    await it.press('#channel-save');
    await it.press('#channel-cancel');
    const open = place === 'in sight' ? 'room1' : 'room29';
    await it.press(`#channel-open-${open}`);
    await it.write('channel-name', 'news');
    if (place === 'in sight') await it.page.setViewportSize({ width: 1280, height: 1000 });
    else await it.page.evaluate(() => { document.getElementById('channel-open-room0').scrollIntoView({ block: 'center' }); });
    await answers(1, 409, { error: 'name taken' });
    await answers(0, 403, { error: 'not allowed' });
    await it.page.locator('#group-manage-form-error:not(:empty)').waitFor({ timeout: 3000 });
    const words = (id) => it.page.locator(`#${id}`).allTextContents();
    same([await words('group-manage-error'), await words('group-manage-form-error'), await it.page.locator('#channel-form #group-manage-form-error').count()], [['#room0 cooldown not saved: not allowed'], ['channel name not saved: name taken'], 1], 'the line over the page and the one in the form');
    same(await it.page.locator('#group-manage-notice').count(), place === 'in sight' ? 0 : 1, 'the notices');
  };
CASES['the red line of an open channel: it comes in the place the form keeps for it, and nothing moves, in the narrowest window of a computer'] = async (it) => {
  if (it.phone) return;
  await it.page.setViewportSize({ width: 768, height: 700 });
  await it.page.route('**/api/groups/garden/channels/music**', (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const [status, error] = route.request().url().endsWith('/roles') ? [403, "you can't say who sees a channel"] : [409, 'name taken'];
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error }) });
  });
  await it.into('channels');
  const rows = () => it.page.evaluate(() => [...document.querySelectorAll('#manage-channels > li')].map((row) => row.getBoundingClientRect().top));
  const seen = () =>
    it.page.evaluate(() => {
      const line = document.querySelector('#channel-form p[data-room]');
      const words = document.createRange();
      words.selectNodeContents(line);
      const [place, drawn] = [line.getBoundingClientRect(), words.getBoundingClientRect()];
      const inside = drawn.left >= place.left && drawn.right <= place.right && drawn.bottom <= place.bottom;
      return { inside, tops: ['channel-name', 'channel-role-r1', 'channel-save'].map((id) => document.getElementById(id).getBoundingClientRect().top) };
    });
  const closed = await rows();
  const { x, y, height } = await it.page.locator('#channel-open-music').boundingBox();
  await it.page.mouse.dblclick(x + 40, y + height / 2);
  same([await it.page.locator('#channel-name').inputValue(), await rows()], ['music', closed], 'the channel a double click opens, and where the list is');
  await it.press('#channel-cancel');
  same(await rows(), closed, 'where the list is once the form is closed');
  await it.press('#channel-open-music');
  const { tops } = await seen();
  await it.press('#channel-role-r1');
  await it.write('channel-name', 'one');
  await it.page.locator('#channel-form #group-manage-error:not(:empty)').waitFor();
  same([await it.page.locator('#group-manage-error').allTextContents(), await seen(), await rows()], [["channel visibility and name not saved: you can't say who sees a channel, name taken"], { inside: true, tops }, closed], 'the line, and where the form and the list are');
};
const windowShut = async (it) => {
  await it.press('#channel-edit button:has-text("cancel")');
  await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
};
for (const [how, save] of [
  ['the button', (it) => it.press('#channel-edit-submit')],
  ['enter', (it) => it.page.keyboard.press('Enter')],
  ['the save keys', (it) => pressSave(it.page)]
]) {
  const again = async (it, words) => {
    await it.press('#channel-edit-name');
    await it.page.keyboard.press('ControlOrMeta+a');
    await it.page.keyboard.type(words);
    await save(it);
  };
  CASES[`channel window, name: the first name saved again by ${how} is stored though the page shows it, while the second one is out`] = async (it) => {
    const sent = [];
    it.page.on('request', (one) => one.method() === 'PUT' && sent.push(one.postDataJSON().name));
    await windowOut(it, 'name', 'on its way');
    const [first] = it.at.held.splice(0);
    await windowShut(it);
    await windowOut(it, 'name', 'on its way', 'two');
    const [second] = it.at.held.splice(0);
    await windowShut(it);
    it.at.slow = null;
    first();
    await it.until(() => it.at.room.channels[1].name, 'one', 'what is stored first');
    await says(it, newsOf(it));
    await windowOpens(it, 'one');
    await again(it, 'one');
    await it.until(() => sent, ['one', 'two', 'one'], 'what was sent');
    await wait(300);
    second();
    await wait(600);
    await says(it, newsOf(it));
    if (how !== 'the save keys') await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
    same([sent.length, WINDOW.name[1](it.at.room), it.told], [3, 'one', []], 'how many were sent, what is stored, and what is told');
  };
  CASES[`channel window, name: the old name put back by ${how} is stored after a rename that was stored without an answer`] = async (it) => {
    const sent = [];
    await it.page.route('**/api/groups/garden/channels/*', async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      const body = route.request().postDataJSON();
      const [status, done] = it.at.saves('PUT', new URL(route.request().url()).pathname, body);
      const isFirst = sent.push(body.name) === 1;
      return route.fulfill({ status: isFirst ? 502 : status, contentType: 'application/json', body: JSON.stringify(isFirst ? { error: 'no answer' } : done) });
    });
    const unread = (route) => route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'no answer' }) });
    const isGroup = (url) => url.pathname === '/api/groups/garden';
    await it.page.route(isGroup, unread);
    await windowPress(it, 'name', null);
    await it.until(() => it.at.room.channels[1].name, 'one', 'what is stored first');
    await it.page.locator('#channel-edit-status').filter({ hasText: 'no answer' }).waitFor();
    await it.page.unroute(isGroup, unread);
    await it.press('#channel-edit-status-ok');
    await again(it, 'music');
    await it.until(() => sent, ['one', 'music'], 'what was sent');
    await says(it, newsOf(it));
    await wait(400);
    if (how !== 'the save keys') await it.page.locator('#channel-edit').waitFor({ state: 'detached' });
    same(WINDOW.name[1](it.at.room), 'music', 'what is stored');
  };
}
CASES['channel window, name: on a phone, over the page of its channel, it stays once the rename is stored, the address moves in place, the drawer stays open and one step back closes only the window'] = async (it) => {
  if (!it.phone) return;
  const { page } = it;
  const at = (path) => page.waitForURL((url) => url.pathname === path);
  const behind = () => page.evaluate(() => {
    const row = document.querySelector('#group-drawer [id^="channel-edit-"]');
    const { x, y, width } = row?.getBoundingClientRect() ?? {};
    return [row?.checkVisibility({ visibilityProperty: true }) ?? false, x, y, width, history.length];
  });
  await page.goto(`${it.at.url}/groups/garden/music`);
  await windowOpens(it);
  await page.locator('#channel-edit-name').fill('songs');
  it.at.slow = 'on its way';
  await page.locator('#channel-edit-name').press('Enter');
  await it.until(() => it.at.held.length, 1, 'saves on their way');
  await page.keyboard.type('more');
  const was = await behind();
  same(was[0], true, 'the drawer before the save is stored');
  it.at.slow = null;
  it.at.held.splice(0).forEach((answer) => answer());
  await at('/groups/garden/songs');
  await wait(600);
  same(await behind(), was, 'the drawer, a place in it and the steps');
  same([await page.locator('#channel-edit-name').inputValue(), await windowButton(it), it.told], ['songsmore', 'save', []], 'the field, the button, and what is told');
  await page.goBack();
  await page.locator('#channel-edit').waitFor({ state: 'detached' });
  await wait(600);
  same([new URL(page.url()).pathname, await behind(), it.told], ['/groups/garden/songs', was, []], 'the address, the drawer, and what is told');
};
(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    try {
      const jobs = Object.entries(CASES)
        .filter(([name]) => ONLY.test(name))
        .flatMap(([name, run]) => [true, false].map((phone) => [name, phone, run]));
      if (!jobs.length) failed += 1;
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, phone, run] = job;
            const at = `${engine}-${phone ? 390 : 1280}`;
            let it;
            try {
              it = await open(browser, phone, name.startsWith('filter') && 'elsewhere', name.startsWith('channel window'));
              await run(it, phone);
              console.log(`PASS  ${at}: ${name}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${at}: ${name}: ${e.message.split('\n')[0]}`);
            } finally {
              await it?.shut();
            }
          }
        })
      );
    } finally {
      await browser.close();
    }
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
