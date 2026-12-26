const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const ID = '00000000-0000-0000-0000-000000000001';
const SOCIALS = { layout: 'row', size: 'medium', links: [] };
const OPEN = { chromium: { ignoreDefaultArgs: ['--hide-scrollbars'] }, webkit: {} };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const block = (n) => ({
  id: `ttttttttt${String(n).padStart(2, '0')}`, kind: 'text', col: 1, row: 1 + n * 4, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: `words ${n}`, html: `<p>words ${n}</p>`, file: 0, bg: 0
});

async function open(browser, { width, height, blocks, name, shape = 'bubble' }) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((look) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    window.localStorage.setItem('settings.shape', JSON.stringify(look));
  }, shape);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  let page = { cols: 16, blocks: Array.from({ length: blocks }, (_, n) => block(n)), avatar: null, socials: SOCIALS, followers: 3, joined: '2026-10-01T00:00:00Z' };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p === '/api/me') return json({ id: ID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p.endsWith('/presets')) return json([null, null, null]);
    if (p.endsWith('/publish')) return json({ ...page, changed: false });
    if (p.endsWith('/draft')) return json({ ...page, changed: false });
    if (p.endsWith('/about-blocks') && req.method() === 'PUT') {
      page = { ...page, ...req.postDataJSON() };
      return json({ ...page, changed: true });
    }
    if (p.endsWith('/about-blocks')) return json(page);
    if (/^\/api\/users\/[^/]+$/.test(p)) return json({ name: p.split('/').at(-1), bio: 'words', verified: false, avatar: null, socials: SOCIALS, presence: 'online', followers: 3, joined_at: page.joined });
    if (['/api/following', '/api/groups', '/api/dms', '/api/boards', '/api/news'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const tab = await context.newPage();
  tab.setDefaultTimeout(15000);
  const at = { tab, errors: [] };
  tab.on('pageerror', (e) => e.message.includes('access control checks') || at.errors.push(e.message));
  at.close = () => context.close();
  at.press = async (selector) => {
    await tab.locator(selector).first().waitFor();
    const box = await tab.locator(selector).first().boundingBox();
    expect(box && box.y >= 0 && box.y + box.height <= height, `${selector} is not on screen`);
    await tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  at.top = () => tab.evaluate(() => Math.round(window.scrollY));
  at.scroll = async (y) => {
    await tab.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
    await wait(250);
    expect((await at.top()) === y, `the page does not scroll to ${y}`);
    await tab.evaluate(() => {
      const list = [...document.querySelectorAll('#about-canvas [data-block], [data-kind]')];
      window.under = list.find((e) => e.getBoundingClientRect().top > 150);
    });
  };
  at.place = () => tab.evaluate(() => `${Math.round(window.scrollY)}/${Math.round(window.under.getBoundingClientRect().top)}`);
  at.dialog = async (selector, hold) => {
    await at.press(selector);
    await tab.waitForFunction(() => document.querySelector('dialog:modal'));
    await wait(hold);
    const during = await at.place();
    await tab.keyboard.press('Escape');
    await tab.waitForFunction(() => !document.querySelector('dialog:modal'));
    await wait(350);
    return during;
  };
  at.edit = async () => {
    await tab.locator('#about-edit:not([disabled])').waitFor();
    await at.press('#about-edit');
    await tab.locator('#about-canvas [data-block]').first().waitFor();
    await wait(900);
  };
  await tab.goto(`${BASE}/profile/${name}`, { waitUntil: 'load' });
  await tab.locator('[data-kind]').first().waitFor();
  await wait(700);
  const bar = await tab.evaluate(() => window.innerWidth - document.documentElement.clientWidth);
  expect(bar > 0, 'the scrollbar takes no room, so nothing is tested');
  return at;
}

const stays = async (at, selector, { rounds, hold }) => {
  const was = await at.place();
  for (let i = 1; i <= rounds; i += 1) {
    const during = await at.dialog(selector, hold);
    expect(during === was, `round ${i}: open, the page went from ${was} to ${during}`);
    const now = await at.place();
    expect(now === was, `round ${i}: closed, the page went from ${was} to ${now}`);
  }
  return `${was} for ${rounds} rounds`;
};

const adds = async (at) => {
  await at.edit();
  const ids = () => at.tab.evaluate(() => [...new Set([...document.querySelectorAll('#about-canvas [data-block]')].map((e) => e.dataset.block))]);
  const was = await ids();
  await at.tab.keyboard.press('Escape');
  const [x, y] = await at.tab.evaluate(() => {
    const grid = document.querySelector('#about-canvas');
    const last = [...grid.querySelectorAll('[data-block]')].at(-1);
    const step = last.getBoundingClientRect().height / 4;
    window.scrollBy({ top: last.getBoundingClientRect().bottom + step * 1.5 - window.innerHeight, behavior: 'instant' });
    return [grid.getBoundingClientRect().left + step * 1.5, last.getBoundingClientRect().bottom + step / 2];
  });
  await wait(250);
  await at.tab.mouse.click(x, y);
  await at.press('#about-pick-text');
  await wait(1200);
  const added = (await ids()).filter((id) => !was.includes(id));
  expect(added.length === 1, `${added.length} blocks were added`);
  const [top, bottom] = await at.tab.evaluate((id) => {
    const box = document.querySelector(`#about-canvas [data-block="${id}"]`).getBoundingClientRect();
    return [Math.round(box.top), Math.round(box.bottom)];
  }, added[0]);
  expect(top >= 0 && bottom <= 900, `the new block is at ${top} to ${bottom} of 900`);
  return `at ${top} to ${bottom} of 900`;
};

const CASES = {
  'the end of an edit keeps the place': [{ width: 1300, height: 800, blocks: 36, name: 'billy' }, async (at) => {
    await at.edit();
    await at.scroll(600);
    await at.press('#about-done');
    await at.tab.locator('#about-edit').waitFor();
    await wait(700);
    expect((await at.top()) === 600, `the page is at ${await at.top()}, not 600`);
    return 'still at 600';
  }],
  'dialogs closed at once keep the place': [{ width: 1300, height: 800, blocks: 50, name: 'billy' }, async (at) => {
    await at.edit();
    await at.scroll(600);
    const was = await at.place();
    for (let i = 1; i <= 20; i += 1) {
      await at.dialog('#about-settings', i * 5);
      const now = await at.place();
      expect(now === was, `round ${i}: the page went from ${was} to ${now}`);
    }
    return `${was} for 20 rounds`;
  }],
  'a new block at 800 wide is scrolled to': [{ width: 800, height: 900, blocks: 14, name: 'billy', shape: 'block' }, adds],
  'a new block at 785 wide is scrolled to': [{ width: 785, height: 900, blocks: 14, name: 'billy' }, adds]
};
for (const y of [600, 2000, 6000]) {
  CASES[`editing at ${y}, 8 dialogs keep the place`] = [{ width: 1300, height: 800, blocks: 50, name: 'billy' }, async (at) => {
    await at.edit();
    await at.scroll(y);
    return stays(at, '#about-settings', { rounds: 8, hold: 1500 });
  }];
  CASES[`reading at ${y}, a dialog keeps the place`] = [{ width: 1300, height: 800, blocks: 50, name: 'bob' }, async (at) => {
    await at.scroll(y);
    return stays(at, '#profile-picture', { rounds: 3, hold: 500 });
  }];
}

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch(OPEN[engine]);
    const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [name, [size, run]] = job;
        const title = `${engine}: ${name}`.padEnd(58);
        let at;
        try {
          at = await open(browser, size);
          const info = await run(at);
          expect(at.errors.length === 0, `page errors: ${at.errors}`);
          console.log(`PASS  ${title} ${info}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${title} ${e.message.split('\n')[0]}`);
        }
        if (at) await at.close();
      }
    }));
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})();
