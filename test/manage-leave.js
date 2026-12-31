const http = require('http');
const playwright = require('./browser');
const { becomes, site } = require('./manage-mock');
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

async function standIn() {
  const at = site();
  at.slow = null;
  at.refuses = null;
  at.breaks = null;
  at.came = [];
  at.done = [];
  at.told = 0;
  at.room.tab_title = 'a title';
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
      if (/^\/api\/(login|logout)$/.test(path)) return say(...(await at.respond(req.method, path, JSON.parse(Buffer.concat(parts).toString() || '{}'))));
      if (/^\/(api|chat|rt)\//.test(path)) {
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
        if (left) return undefined;
        const body = JSON.parse(Buffer.concat(parts));
        const channel = path.split('/channels/')[1]?.split('/')[0];
        if (channel && channel !== at.room.channels[1].name && body.uid !== 'u2') {
          at.came.push('404');
          return say(404, { error: 'no such channel' });
        }
        const done = at.store(req.method, path, body);
        const { uid, ...saved } = body;
        at.done.push(...Object.entries(saved).map((part) => JSON.stringify(part)));
        if (slow === 'stored') await hold();
        return say(200, done);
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

async function open(browser, phone) {
  const at = await standIn();
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 700 } }), serviceWorkers: 'block', reducedMotion: 'reduce', proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1,localhost' } });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    new MutationObserver(() => {
      const words = document.querySelector('#group-manage-error, #group-manage-notice')?.textContent;
      if (words) console.log(`told: ${words}`);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const asked = [];
  const told = [];
  page.on('console', (line) => line.text().startsWith('told: ') && told.push(line.text()));
  page.on('dialog', (question) => {
    asked.push(question.message());
    void question.accept();
  });
  await page.goto(`${at.url}/groups/garden?manage`);
  await page.locator('#manage-tab-bans').waitFor();
  const press = async (selector) => {
    if (phone) await wait(NEXT_TAP_MS);
    await (phone ? page.locator(selector).tap() : page.locator(selector).click());
  };
  const until = async (read, want, what) => {
    const end = Date.now() + 4000;
    while (JSON.stringify(read()) !== JSON.stringify(want) && Date.now() < end) await wait(20);
    same(read(), want, what);
  };
  return {
    at,
    page,
    phone,
    press,
    asked,
    told,
    until,
    shut: async () => {
      await context.close();
      at.close();
    },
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
for (const [how, go] of Object.entries(LEAVES))
  for (const slow of SLOW)
    CASES[`owner role: opened again and the save keys pressed on the untouched form, the only press is stored when ${how}, the first one ${slow}`] = async (it) => {
      const [tab, row, id, now] = FIELDS['owner role'];
      it.at.slow = slow;
      await it.into(tab, row);
      await it.write(id, 'one');
      await it.until(() => it.at.held.length, 1, 'saves on their way');
      await it.press('#owner-role-cancel');
      await it.press(row);
      await pressSave(it.page);
      await wait(150);
      await leave(it, go);
      await it.until(() => now(it.at.room), 'one', 'what is stored');
      cameOnce(it, how, 1);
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
              it = await open(browser, phone);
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
