const playwright = require('./browser');
const { adminSite } = require('./admin-site');

const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const WORDS = { description: '', belong: '', dont: '', note: '' };
const board = (slug, position, over = {}) => ({ slug, title: slug, category: 'main', hue: 30 + position * 70, slots: 100, bumpLimit: 300, postMax: 500, nsfw: false, autoArchive: true, siteModsOnly: false, ...WORDS, threads: 4, position, archivedAt: null, ...over });
const start = () => [board('tech', 0), board('random', 1, { nsfw: true }), board('meta', 2, { siteModsOnly: true })];

async function open(browser, site, { width = 1440, state = {}, theme = 'dark', path = '/boards' } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 768, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((name) => localStorage.setItem('admin.theme', name), theme);
  state.boards ??= start();
  state.sent = [];
  await context.route((url) => url.origin !== site.url, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(`${site.url}/api/**`, (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const p = url.pathname.replace('/api/boards-admin/', '');
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (method !== 'GET') {
      const body = route.request().postDataJSON();
      state.sent.push({ method, p, body });
      const at = state.boards.find((one) => p === `boards/${one.slug}`);
      if (at) Object.assign(at, body);
      if (p === 'boards') state.boards.push(board(body.slug, state.boards.length, body));
      return at ? route.fulfill({ status: 204 }) : json(201, { slug: body.slug });
    }
    if (url.pathname === '/api/me') return json(200, { user: 'made-up', github: null, editing: 'on', standalone: true, account: null, level: 'edit', manager: false });
    if (p === 'boards') return json(200, { boards: state.boards });
    if (/^boards\/\w+\/threads$/.test(p)) return json(200, { rows: [], page: 0, more: false });
    return json(404, { error: 'none' });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(`${site.url}${path}`);
  return page;
}

const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const marked = async (page) => {
  await page.locator('#boards li').nth(2).waitFor();
  return page.locator('#boards li').evaluateAll((all) => all.map((li) => `${li.querySelector('code').textContent}${[...li.querySelectorAll('span')].some((one) => !one.children.length && one.textContent === 'nsfw') ? ' nsfw' : ''}`).join());
};
const picked = (page, id) => page.locator(`${id} [role="radio"][aria-checked="true"]`).getAttribute('data-value');
const words = (page) => page.evaluate(() => document.body.innerText);

const TESTS = {
  'the list marks the boards that allow it': async (open) => {
    for (const [width, theme] of [[1440, 'dark'], [390, 'dark'], [1440, 'light']]) {
      const page = await open({ width, theme });
      expect((await marked(page)) === '/tech/,/random/ nsfw,/meta/', `marks at ${width}: ${await marked(page)}`);
      expect(!/\bsfw\b/.test(await words(page)), `the old word at ${width}`);
      await shot(page, `boards-${theme}-${width}`);
    }
  },
  'a new board has it off, and sends what was picked': async (open) => {
    for (const on of [false, true]) {
      const state = {};
      const page = await open({ state });
      await page.locator('#board-new').click();
      await page.locator('#board-slug').fill('shapes');
      await page.locator('#board-title').fill('shapes');
      expect((await picked(page, '#board-nsfw')) === 'off', 'a new board starts with it on');
      if (on) await page.locator('#board-nsfw [data-value="on"]').click();
      await shot(page, `new-board-${on ? 'on' : 'off'}`);
      await page.locator('#board-form button[type="submit"]').click();
      await page.locator('#board-form').waitFor({ state: 'hidden' });
      expect(state.sent.length === 1 && state.sent[0].body.nsfw === on && !('strictSfw' in state.sent[0].body), JSON.stringify(state.sent));
      expect((await page.locator('#boards li').nth(3).innerText()).includes('nsfw') === on, 'the list after the new board');
    }
  },
  "a board's settings turn it on and off": async (open) => {
    for (const width of [1440, 390]) {
      const state = {};
      const page = await open({ width, state, path: '/boards/tech' });
      if (width < 768) await page.getByRole('button', { name: 'settings' }).or(page.getByRole('tab', { name: 'settings' })).or(page.getByRole('radio', { name: 'settings' })).first().click();
      const at = page.locator('#board-sheet [role="radiogroup"][aria-label="nsfw"]');
      for (const [value, sent] of [['on', true], ['off', false]]) {
        await at.locator(`[data-value="${value}"]`).click();
        await shot(page, `settings-${value}-${width}`);
        await page.locator('#sheet-save').click();
        await page.waitForFunction(() => document.querySelector('#sheet-save').disabled);
        const last = state.sent.at(-1);
        expect(last.method === 'PATCH' && last.p === 'boards/tech' && JSON.stringify(last.body) === JSON.stringify({ nsfw: sent }), JSON.stringify(last));
        expect((await at.locator('[aria-checked="true"]').getAttribute('data-value')) === value, `kept ${value}`);
      }
    }
  }
};

(async () => {
  const site = await adminSite();
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    for (const [name, run] of Object.entries(TESTS).filter(([one]) => ONLY.test(one))) {
      const pages = [];
      try {
        await run(async (options) => {
          const page = await open(browser, site, options);
          pages.push(page);
          return page;
        });
        const errors = pages.flatMap((page) => page.errors);
        expect(!errors.length, errors.join(' / '));
        console.log(`PASS  ${engine}: ${name}`);
      } catch (e) {
        failed += 1;
        console.log(`FAIL  ${engine}: ${name}  ${e.message}`);
      }
      await Promise.all(pages.map((page) => page.context().close()));
    }
    await browser.close();
  }
  site.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
