const playwright = require('playwright');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS || '';
const SHORT = 'https://github.com/stablyai/orca';
const LONG = 'https://docs.some-very-long-project-name.example.com/guides/getting-started/install?ref=nodentity&utm_source=boards';
const HUGE = `https://${'a'.repeat(21)}.${'b'.repeat(21)}.${'c'.repeat(21)}.evil.example/${'path/'.repeat(81)}`;
const PHONE = { width: 390, height: 844 };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

async function open(browser, url, { size = PHONE, shape = 'bubble', theme = 'dark', phone = true } = {}) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    (look) => {
      delete window.SharedWorker;
      window.localStorage.setItem('settings.shape', JSON.stringify(look.shape));
      window.localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: look.theme }));
    },
    { shape, theme }
  );
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route(
    (to) => to.host !== host,
    (route) => route.fulfill({ status: 200, contentType: 'text/html', body: 'another site' })
  );
  const at = 1766500000000;
  const board = { slug: 'tech', title: 'technology', hue: 200, slots: 100, threads: 1, posts: 2, images: 0, archived: 0 };
  const post = (id, text) => ({ id, text, at, op: id === 1, images: [], audio: null, file: null, reply: null });
  const thread = { subject: 'self hosting on an old thinkpad', archived: false, closed: false, hasMoreAfter: false, posts: [post(1, 'want it to do backups'), post(2, `follow this: [the guide](${url})`)] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (path === '/api/boards') return json({ boards: [board], totals: { threads: 1, posts: 2, images: 0, archived: 0 }, at });
    if (path.endsWith('/mine')) return json({ postIds: [] });
    if (path === '/api/boards/tech/threads/one') return json({ board, thread });
    return json(null, 404);
  });
  const tab = await context.newPage();
  tab.setDefaultTimeout(15000);
  await tab.goto(`${BASE}/board/tech/one`, { waitUntil: 'load' });
  const link = tab.locator('a[data-site]').first();
  await link.waitFor();
  await tab.evaluate(() => document.fonts.ready);
  const ask = async () => {
    await link.click();
    await tab.locator('#leave-site[open]').waitFor();
    await wait(150);
  };
  await ask();
  const gone = () => tab.locator('#leave-site').waitFor({ state: 'detached', timeout: 5000 });
  const box = (selector) => tab.locator(selector).boundingBox();
  const shot = async (name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await tab.screenshot({ path: join(SHOTS, `${browser.browserType().name()}-${name}.png`) });
  };
  return { context, tab, ask, gone, box, shot };
}

const words = (tab) => tab.locator('#leave-site-title > span').allTextContents();
const spill = (tab) =>
  tab.evaluate(() => {
    const sheet = document.querySelector('#leave-site');
    const wide = [...sheet.querySelectorAll('*')].filter((e) => !e.classList.contains('sr-only') && e.getBoundingClientRect().right > window.innerWidth + 0.5);
    return sheet.scrollWidth - sheet.clientWidth + wide.length;
  });
const warns = (tab) => tab.evaluate(() => window.localStorage.getItem('settings.linkWarning'));

const CASES = {
  'a short address reads as the pick does': async (browser) => {
    const at = await open(browser, SHORT);
    expect((await words(at.tab)).join('|') === 'github.com', `the title is ${await words(at.tab)}`);
    expect((await at.tab.locator('#leave-site-message').textContent()) === 'a poster put this link here.', 'the poster line is missing');
    expect((await at.tab.locator('#leave-site-show-all').count()) === 0, 'a short address offers show all');
    const [sheet, go, check] = [await at.box('#leave-site'), await at.box('#leave-site-go'), await at.box('label[for="leave-site-dont-ask"]')];
    expect(go.width === 72 && go.height === 44 && check.height === 44, `the row is ${JSON.stringify([go, check])}`);
    expect(check.x === 20 && go.x + go.width === 370, 'the row is not space-between');
    expect(Math.abs(sheet.y + sheet.height - 844) < 1, 'the sheet is not at the bottom');
    const link = await at.tab.locator('#leave-site-go').evaluate((e) => [e.target, e.rel, e.getAttribute('aria-label'), e.href].join('|'));
    expect(link === `_blank|noopener noreferrer nofollow ugc|go to github.com|${SHORT}`, `the arrow is ${link}`);
    await at.shot('short');
    return at;
  },
  'a long address is cut in sight and opens whole': async (browser) => {
    const at = await open(browser, LONG);
    expect((await words(at.tab)).join('|') === 'docs.some-very-long-project-name.|example.com', `the title is ${await words(at.tab)}`);
    await at.shot('long');
    const [sheet, all] = [await at.box('#leave-site'), at.tab.locator('#leave-site-show-all')];
    await at.tab.locator('label[for="leave-site-dont-ask"]').click();
    await wait(100);
    expect(JSON.stringify(await at.box('#leave-site')) === JSON.stringify(sheet), 'ticking the box moved the sheet');
    await at.shot('ticked');
    await all.click();
    const text = await at.tab.locator('#leave-site-href').evaluate((e) => [e.textContent, e.offsetHeight, e.parentElement.clientHeight]);
    expect(text[0] === LONG && text[1] === text[2], `opened, the address is ${text}`);
    expect((await all.count()) === 0, 'show all stays after it is used');
    await at.shot('opened');
    return at;
  },
  'the ways to stay close it and keep asking': async (browser) => {
    const at = await open(browser, SHORT);
    const { tab } = at;
    const ways = {
      page: () => tab.mouse.click(200, 100),
      escape: () => tab.keyboard.press('Escape'),
      enter: () => tab.keyboard.press('Enter'),
      back: () => tab.goBack(),
      stay: () => tab.locator('#leave-site-stay').evaluate((e) => e.click()),
      drag: async () => {
        const grab = await at.box('[data-sheet-grab]');
        await tab.mouse.move(195, grab.y + 10);
        await tab.mouse.down();
        await tab.mouse.move(195, grab.y + 60, { steps: 4 });
        await tab.mouse.move(195, grab.y + 140, { steps: 4 });
        await tab.mouse.up();
      }
    };
    for (const [name, way] of Object.entries(ways)) {
      if (name !== 'page') await at.ask();
      const focus = await tab.evaluate(() => document.activeElement.id);
      expect(focus !== 'leave-site-go', `${name}: the arrow has the focus`);
      await tab.locator('label[for="leave-site-dont-ask"]').click();
      if (name === 'enter') await tab.locator('#leave-site-stay').evaluate((e) => e.focus());
      await way();
      await at.gone().catch(() => expect(false, `${name}: the sheet stays`));
      await wait(200);
      expect(at.context.pages().length === 1, `${name}: a tab opened`);
      expect((await warns(tab)) !== 'false', `${name}: the tick was saved`);
      expect(new URL(tab.url()).pathname === '/board/tech/one', `${name}: the page went to ${tab.url()}`);
    }
    return at;
  },
  'enter right after it opens stays': async (browser) => {
    const at = await open(browser, SHORT);
    await at.tab.keyboard.press('Enter');
    await wait(400);
    expect(at.context.pages().length === 1, 'enter opened a tab');
    return at;
  },
  'the arrow leaves and saves the tick': async (browser) => {
    const at = await open(browser, SHORT);
    await at.tab.locator('label[for="leave-site-dont-ask"]').click();
    const [next] = await Promise.all([at.context.waitForEvent('page'), at.tab.locator('#leave-site-go').click()]);
    await next.waitForURL(SHORT);
    await at.gone();
    expect((await warns(at.tab)) === 'false', 'the tick was not saved');
    return at;
  },
  'a huge host fits every phone': async (browser) => {
    for (const width of [320, 360, 390]) {
      for (const url of [HUGE, LONG, SHORT]) {
        const at = await open(browser, url, { size: { width, height: 640 } });
        expect((await spill(at.tab)) === 0, `${width}: ${url.slice(0, 40)} spills sideways`);
        if (url === HUGE) await at.shot(`huge-${width}`);
        if (url !== SHORT) await at.tab.locator('#leave-site-show-all').click();
        expect((await spill(at.tab)) === 0, `${width}: ${url.slice(0, 40)} opened spills sideways`);
        if (url === HUGE) {
          const cut = await at.tab.locator('#leave-site-href').evaluate((e) => e.parentElement.clientHeight % 18);
          expect(cut !== 0, 'the opened address ends on a whole line');
          await at.shot(`huge-${width}-opened`);
        }
        await at.context.close();
      }
    }
    return null;
  },
  'a lookalike host is big and whole': async (browser) => {
    const at = await open(browser, 'https://github.com.evil.example:8443/login');
    expect((await words(at.tab)).join('|') === 'github.com.evil.example:8443', `the title is ${await words(at.tab)}`);
    await at.shot('lookalike');
    return at;
  },
  'every shape and the light theme hold': async (browser) => {
    for (const [shape, theme] of [['block', 'dark'], ['soft', 'dark'], ['bubble', 'light']]) {
      const at = await open(browser, LONG, { shape, theme });
      const radius = await at.tab.locator('#leave-site-go').evaluate((e) => getComputedStyle(e).borderRadius);
      expect(radius === { block: '0px', soft: '6px', bubble: '999px' }[shape], `${shape}: the arrow is ${radius}`);
      const ground = await at.tab.locator('#leave-site').evaluate((e) => Number(getComputedStyle(e).backgroundColor.match(/\d+/)[0]));
      expect(ground > 128 === (theme === 'light'), `${theme}: the sheet's ground is ${ground}`);
      await at.shot(`${shape}-${theme}`);
      await at.context.close();
    }
    return null;
  },
  'the desktop window keeps its words': async (browser) => {
    const at = await open(browser, SHORT, { size: { width: 1280, height: 800 }, phone: false });
    const text = await at.tab.locator('#leave-site').innerText();
    for (const line of ['you are leaving this site for github.com', 'don\u2019t ask again', 'stay', 'go to github.com']) expect(text.includes(line), `no ${line}`);
    await at.shot('desktop');
    return at;
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const left = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    const lane = async () => {
      for (let next = left.shift(); next; next = left.shift()) {
        const [name, run] = next;
        try {
          const at = await run(browser);
          await at?.context.close();
          console.log(`ok   ${engine}: ${name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL ${engine}: ${name}: ${e.message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})();
