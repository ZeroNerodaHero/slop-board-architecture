const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS || '';
const BEFORE = '/before';
const NOW = Date.now();
const WIDTHS = [320, 360, 390, 430];
const CELLS = ['friends-manage', 'dms-open', 'notifications-new', 'account-shield'];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const same = (now, want, what) => expect(JSON.stringify(now) === JSON.stringify(want), `${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
const KEY = { kid: 'A'.repeat(22), created_ms: 1700000000000 };
const CONFIG = { enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys: false, link: false, optin: true }, allowed: true, rp_id: 'localhost', moderation_keys: [], limits: {} };
const person = (name) => ({ name, bio: '', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true });
const chat = (name, more) => ({ ...person(name), id: `00000000-0000-0000-0000-0000000000${name.length}${name.length}`, last: null, unread: 0, has_page: false, shield_on: false, ...more });
const asks = (n) => Array.from({ length: n }, (_, i) => ({ id: `ask${i}`, board: 'random', slug: 'hello', postId: i, status: 'pending', incoming: true, from: null }));
const news = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: 'follow', name: `f${i}`, actor: `f${i}`, verified: true, avatar: null, at: NOW - i * 1000, read: false, text: '', session: null }));

async function open(browser, engine, { counts = 0, key = null, config = CONFIG, dms, stored = {}, late = null } = {}) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...device, viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((stored) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    for (const [name, value] of Object.entries(stored)) localStorage.setItem(name, JSON.stringify(value));
    window.marks = [];
    new MutationObserver(() => {
      const mark = document.querySelector('#account-shield')?.dataset.shield;
      if (mark && window.marks.at(-1) !== mark) window.marks.push(mark);
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-shield'] });
  }, stored);
  const net = { key, late, asked: [], sockets: new Set() };
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((data) => {
      if (!/"hello"/.test(String(data))) return;
      socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      net.sockets.add(socket);
    });
  });
  const answer = (p) => {
    if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
    if (p === '/api/following') return ['pal1', 'pal22', 'pal333'].map(person);
    if (p === '/api/dms') return dms ?? [chat('pal1', { unread: counts })];
    if (p === '/api/anon-requests') return { requests: asks(counts) };
    if (p === '/api/notifications') return { settings: {}, items: news(counts) };
    if (p === '/api/shield/config') return config;
    if (p === '/api/shield/me') return { key: net.key, history: [], logins: 2 };
    if (p === '/api/search') return ['pal1', 'pal22', 'pal333'].map(person);
    if (p === '/api/oauth/providers') return { providers: ['discord', 'google', 'twitch', 'x'] };
    if (p === '/api/oauth/identities') return { has_password: true, oauth_verified: true, identities: [] };
    if (p === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
    if (p === '/api/news') return { posts: [] };
    if (p === '/api/people') return [];
    if (p === '/api/groups') return [];
    if (p === '/api/explore') return { yours: [], discover: [] };
    return null;
  };
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const request = route.request();
    const p = new URL(request.url()).pathname;
    net.asked.push(p);
    if (p.startsWith('/api/shield/')) await net.late;
    if (p === '/api/shield/keys' && request.method() === 'PUT') net.key = { ...request.postDataJSON(), user_id: '00000000-0000-0000-0000-000000000001', name: 'ann' };
    const body = p === '/api/shield/keys' ? { key: net.key } : answer(p);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  await context.route(`${BASE}${BEFORE}`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>before</title>' }));
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${BEFORE}`);
  await page.goto(`${BASE}/people`);
  await show(page);
  return { context, page, net };
}

async function show(page) {
  await page.waitForFunction(() => document.querySelector('#user-drawer-open')?.tagName === 'BUTTON' && !!document.querySelector('#user-drawer'));
  await page.locator('#user-drawer-open').tap();
  await page.waitForFunction(() => document.querySelector('[data-drawer-open]') && document.querySelector('#user-drawer').getBoundingClientRect().right <= innerWidth + 0.5);
}

const marked = (page, mark) => page.waitForFunction((mark) => document.querySelector('#account-shield')?.dataset.shield === mark, mark);
const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const cell = (page) =>
  page.evaluate(() => {
    const at = document.querySelector('#account-shield');
    const icon = at.querySelector('svg');
    const probe = document.body.appendChild(Object.assign(document.createElement('i'), { className: 'text-increase' }));
    const green = getComputedStyle(probe).color;
    probe.remove();
    return { word: at.textContent, label: at.ariaLabel, green: !!icon && getComputedStyle(icon).color === green, icon: !!icon };
  });

async function turnOn(page) {
  await page.locator('#account-shield').tap();
  await page.locator('#shield-setup').tap();
  await page.locator('#shield-intro-next').tap();
  const words = await page.$$eval('#shield-kit-words li', (rows) => rows.map((row) => row.lastElementChild.textContent.trim()));
  await page.locator('#shield-wrote').tap();
  await page.locator('#shield-confirm-ask').waitFor();
  for (const input of await page.locator('input[id^="shield-confirm-"]').all()) await input.fill(words[Number((await input.getAttribute('id')).split('-').pop()) - 1]);
  await page.locator('#shield-confirm').tap();
  await page.locator('#shield-on').waitFor();
  await page.locator('#shield-setup-dialog').waitFor({ state: 'detached' });
  await wait(300);
}

async function leaveSettings(page) {
  await page.evaluate(() => history.back());
  await page.waitForFunction(() => !document.querySelector('#user-modal'));
  await page.waitForFunction(() => document.querySelector('[data-drawer-open]'));
}

const row = (page, ids) =>
  page.evaluate(async (ids) => {
    await document.fonts.ready;
    return ids.map((id) => {
      const button = document.getElementById(id);
      const box = button.getBoundingClientRect();
      const parts = [...button.children].map((part) => {
        const words = document.createRange();
        words.selectNodeContents(part);
        const at = (part.querySelector('svg') ?? words).getBoundingClientRect();
        return { left: at.left - box.left, right: box.right - at.right, top: at.top - box.top, bottom: box.bottom - at.bottom, wide: at.width };
      });
      return { id, width: box.width, height: box.height, top: box.top, parts };
    });
  }, ids);

const CASES = {
  'the row is flat and every word and number is whole': async (start) => {
    await Promise.all(
      [100, 125, 80].map(async (text) => {
        for (const [counts, key] of text === 80 ? [[12, null]] : [[0, null], [12, KEY], [1200, null]]) {
          const { page } = await start({ counts, key, stored: { 'settings.textSize': text } });
          await marked(page, key ? 'locked' : 'off');
          if (counts) await page.waitForFunction(() => ['friends-manage', 'dms-open', 'notifications-new'].every((id) => !/^0/.test(document.getElementById(id).textContent)));
          for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForFunction((w) => innerWidth === w && Math.abs(document.querySelector('#user-drawer').getBoundingClientRect().right - w) < 0.6, width);
            const where = `at ${width} wide, text size ${text}, ${counts}`;
            const cells = await row(page, CELLS);
            const tall = Math.max(44, 0.48 * text);
            for (const { id, width: w, height, top, parts } of cells) {
              expect(Math.abs(height - tall) < 0.6 && w >= 44, `${id} is ${w} by ${height} ${where}`);
              expect(top === cells[0].top, `${id} is not in the row ${where}`);
              for (const { left, right, top, bottom } of parts) expect(left >= 7 && right >= 5 && top >= 2 && bottom >= 2, `${id} has ${[left, right, top, bottom].map((n) => n.toFixed(1))} px around it ${where}`);
            }
            const over = await page.evaluate(() => document.querySelector('#account-page').scrollWidth - document.querySelector('#account-page').clientWidth);
            expect(over <= 0, `the page is ${over} px too wide ${where}`);
          }
        }
      })
    );
  },
  'the longest word of the shield fits too, and looks right in every shape and theme': async (start, engine) => {
    const { page } = await start({ counts: 12 });
    await marked(page, 'off');
    await turnOn(page);
    await leaveSettings(page);
    await marked(page, 'on');
    for (const text of [100, 125]) {
      for (const shape of ['block', 'bubble']) {
        for (const theme of ['dark', 'light']) {
          await page.evaluate(([text, shape, theme]) => {
            localStorage.setItem('settings.textSize', String(text));
            localStorage.setItem('settings.shape', JSON.stringify(shape));
            localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: theme }));
          }, [text, shape, theme]);
          await page.reload();
          await show(page);
          await marked(page, 'on');
          for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForFunction((w) => innerWidth === w && Math.abs(document.querySelector('#user-drawer').getBoundingClientRect().right - w) < 0.6, width);
            const [shield] = await row(page, ['account-shield']);
            for (const { left, right } of shield.parts) expect(left >= 7 && right >= 5, `shielded has ${left.toFixed(1)} and ${right.toFixed(1)} px beside it at ${width} wide, text size ${text}`);
            await shot(page, `${engine}-row-${theme}-${shape}-${text}-${width}`);
          }
          same(await cell(page), { word: 'shielded', label: 'shielded', green: true, icon: true }, `the cell in ${theme}`);
        }
      }
    }
  },
  'the shield follows its state, opens its settings and comes back to the side bar': async (start, engine) => {
    const { page } = await start();
    await marked(page, 'off');
    same(await cell(page), { word: 'shield', label: 'shield off', green: false, icon: true }, 'the cell with no shield');
    await shot(page, `${engine}-off`);
    await page.locator('#account-shield').tap();
    await page.locator('#shield-settings').waitFor();
    await wait(300);
    for (const [width, height] of [[390, 844], [320, 568]]) {
      await page.setViewportSize({ width, height });
      const seen = await page.evaluate(() => {
        const at = document.querySelector('#shield-setup').getBoundingClientRect();
        return at.top >= 0 && at.bottom <= innerHeight && !!document.elementFromPoint(at.left + 5, at.top + 5)?.closest('#shield-setup');
      });
      expect(seen, `the shield part is not on the screen at ${width} by ${height}`);
      await shot(page, `${engine}-settings-${width}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await leaveSettings(page);
    same(await page.evaluate(() => document.activeElement?.id), 'account-shield', 'the focus');
    await turnOn(page);
    await leaveSettings(page);
    await marked(page, 'on');
    same(await cell(page), { word: 'shielded', label: 'shielded', green: true, icon: true }, 'the cell with the shield on');
    await shot(page, `${engine}-on`);
    await page.reload();
    await show(page);
    await marked(page, 'on');
    await wait(300);
    const marks = await page.evaluate(() => window.marks);
    same(marks.filter((mark) => mark !== 'unknown'), ['on'], 'the states after a reload');
    await page.locator('#account-shield').tap();
    await page.locator('#shield-lock').tap();
    await page.locator('#shield-open-unlock').waitFor();
    await leaveSettings(page);
    await marked(page, 'locked');
    same(await cell(page), { word: 'locked', label: 'shield locked', green: false, icon: true }, 'the cell with the shield locked');
    await shot(page, `${engine}-locked`);
  },
  'a state that is not known yet shows nothing and moves nothing': async (start, engine) => {
    let come;
    const { page } = await start({ key: KEY, late: new Promise((done) => (come = done)) });
    await wait(300);
    same(await cell(page), { word: '', label: 'shield', green: false, icon: false }, 'the cell before the answer');
    const before = await row(page, CELLS);
    await shot(page, `${engine}-unknown`);
    come();
    await marked(page, 'locked');
    const after = await row(page, CELLS);
    const places = (cells) => cells.map(({ id, width, height, top }) => [id, width, height, top]);
    same(places(after), places(before), 'the places of the cells');
    same(await page.evaluate(() => window.marks), ['unknown', 'locked'], 'the states');
  },
  'without a shield for this account there are three counts': async (start, engine) => {
    const { page } = await start({ config: { ...CONFIG, allowed: false } });
    await page.locator('#account-shield').waitFor({ state: 'detached' });
    const cells = await row(page, CELLS.slice(0, 3));
    const wide = await page.evaluate(() => document.querySelector('#account-page').clientWidth);
    expect(Math.abs(cells.reduce((sum, at) => sum + at.width, 0) - wide) < 4, 'the three counts do not fill the row');
    await shot(page, `${engine}-none`);
  },
  'opening the side bar loads no shield code and asks nothing per friend': async (start) => {
    const { page, net } = await start({ key: KEY });
    await marked(page, 'locked');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#user-drawer-open')?.tagName === 'BUTTON');
    await wait(1500);
    const files = [];
    page.on('request', (request) => files.push(new URL(request.url()).pathname));
    await show(page);
    await page.locator('#friend-pal1').waitFor();
    await wait(500);
    same(files.filter((file) => /shield|\/api\/dm(s|\/)/i.test(file)), [], 'what the side bar asked for');
    expect(!net.asked.some((p) => /^\/api\/dm\//.test(p)), 'a chat was asked for');
  },
  'a friend row shows a bubble, with a shield when the chat is shielded': async (start, engine) => {
    const dms = [chat('pal1', { shield_on: true }), chat('pal333', { unread: 3, shield_on: true })];
    const { page, net } = await start({ dms });
    const rows = () =>
      page.evaluate(() =>
        ['pal1', 'pal22', 'pal333'].map((name) => {
          const at = document.getElementById(`friend-${name}`);
          return [at.querySelector('[data-chat-mark]').dataset.chatMark, at.ariaLabel, at.lastElementChild.textContent];
        })
      );
    await page.locator('#friend-pal1 [data-chat-mark="shielded"]').waitFor();
    const first = await rows();
    same(first, [['shielded', 'message pal1, shielded · online', ''], ['plain', 'message pal22 · online', ''], ['shielded', 'message pal333, shielded · online · 3 unread', '3 new']], 'the rows');
    await shot(page, `${engine}-friends`);
    const at = () => page.evaluate(() => [...document.querySelectorAll('#mutual-list [data-chat-mark]')].map((mark) => mark.getBoundingClientRect().toJSON()));
    const places = await at();
    expect(places.every((p) => p.width === 20 && p.right === places[0].right), `the bubbles are at ${JSON.stringify(places)}`);
    const tell = (id, name, notice) => {
      for (const socket of net.sockets) socket.send(JSON.stringify({ type: 'dm', id, from: 'ann', to: name, text: '', at: NOW, notice }));
    };
    dms[0].shield_on = false;
    dms.push(chat('pal22', { shield_on: true }));
    tell(900, 'pal1', 'shield_off');
    tell(901, 'pal22', 'shield_on');
    await page.locator('#friend-pal22 [data-chat-mark="shielded"]').waitFor();
    await page.locator('#friend-pal1 [data-chat-mark="plain"]').waitFor();
    same(await at(), places, 'the places of the bubbles');
    await page.locator('#friends-search').fill('pal');
    await page.locator('#result-chat-pal22 [data-chat-mark="shielded"]').waitFor();
    same(await page.locator('#result-chat-pal22').getAttribute('aria-label'), 'message pal22, shielded', 'the name of a search row');
    await shot(page, `${engine}-search`);
  }
};

(async () => {
  let failed = 0;
  await Promise.all(
    ENGINES.map(async (engine) => {
      const browser = await playwright[engine].launch();
      const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const contexts = [];
            const start = async (options) => {
              const got = await open(browser, engine, options);
              contexts.push(got.context);
              return got;
            };
            try {
              await job[1](start, engine);
              console.log(`PASS  ${engine}: ${job[0]}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${engine}: ${job[0]}: ${e.message.split('\n').slice(0, 3).join(' ')}`);
            } finally {
              await Promise.all(contexts.map((context) => context.close()));
            }
          }
        })
      );
      await browser.close();
    })
  );
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
