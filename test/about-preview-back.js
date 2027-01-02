const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const ID = '00000000-0000-0000-0000-000000000001';
const HOME = '/groups';
const PROFILE = '/profile/billy';
const BLOCKS = 40;
const EDITOR_TAKES_MS = 750;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const block = (n) => ({
  id: `ttttttttt${String(n).padStart(2, '0')}`, kind: 'text', col: 1, row: 1 + n * 4, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: `words ${n}`, file: 0, bg: 0
});

async function open(browser, engine, { width, height, desktop, first = HOME }) {
  const { defaultBrowserType, ...iphone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...(desktop ? {} : iphone), viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const api = { fail: false, sent: [], live: { blocks: Array.from({ length: BLOCKS }, (_, n) => block(n)), cols: 16, pcols: 3 }, draft: null };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const whole = (page, changed) => ({ followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, ...page, changed });
    if (p === '/api/me') return json({ id: ID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/users/billy') return json({ name: 'billy', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === '/api/users/billy/about-blocks' && req.method() === 'PUT') {
      api.sent.push('save');
      if (api.fail) return json({ error: 'down' }, 500);
      api.draft = { ...api.live, ...req.postDataJSON() };
      return json(whole(api.draft, true));
    }
    if (p === '/api/users/billy/about-blocks/publish') {
      api.sent.push('publish');
      const body = req.postDataJSON();
      api.live = { ...api.live, ...(api.draft || {}), ...(body && body.blocks ? body : {}) };
      api.draft = null;
      return json(whole(api.live, false));
    }
    if (p === '/api/users/billy/about-blocks/draft') return json(whole(api.draft || api.live, Boolean(api.draft)));
    if (p === '/api/users/billy/about-blocks/presets') return json([null, null, null]);
    if (p === '/api/users/billy/about-blocks') return json(whole(api.live, false));
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/boards', '/api/news'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const at = { page, api, context, errors: [] };
  page.on('pageerror', (e) => e.message.includes('access control checks') || at.errors.push(e.message));
  at.press = async (selector) => {
    const box = await page.locator(selector).boundingBox();
    expect(box, `${selector} is not on screen`);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (desktop) await page.mouse.click(x, y);
    else await page.touchscreen.tap(x, y);
  };
  at.back = async (ms = 700) => {
    await page.evaluate(() => window.history.back());
    await wait(ms);
  };
  at.forward = async () => {
    await page.evaluate(() => window.history.forward());
    await wait(700);
  };
  at.path = () => new URL(page.url()).pathname;
  at.previewing = async () => (await page.locator('#about-preview-modal').count()) > 0;
  at.editing = async () => (await page.locator('#about-undo').count()) > 0;
  at.preview = async () => {
    if (!desktop) {
      await at.press('#about-more');
      await page.locator('#about-more-menu').waitFor();
      await wait(150);
    }
    await at.press('#about-preview');
    await page.locator('#about-preview-modal').waitFor();
    await wait(250);
  };
  at.edit = async () => {
    await page.locator('#about-edit:not([disabled])').waitFor();
    await wait(300);
    await at.press('#about-edit');
    await page.locator('#about-undo').waitFor();
    await wait(EDITOR_TAKES_MS);
  };
  at.change = async () => {
    await page.locator('#about-canvas [data-block] > [role=button]').first().focus();
    await page.keyboard.press('Delete');
    await wait(1100);
  };
  at.scroll = async (y) => {
    await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
    await wait(200);
  };
  at.state = () =>
    page.evaluate(() => ({
      blocks: [...document.querySelectorAll('#about-canvas [data-block]')].map((b) => `${b.dataset.block} ${b.innerText} ${b.style.cssText}`).join('\n'),
      top: Math.round(window.scrollY)
    }));
  at.same = async (was, what) => {
    const now = await at.state();
    expect(now.blocks === was.blocks, `${what}: the blocks changed`);
    expect(now.top === was.top, `${what}: the page moved from ${was.top} to ${now.top}`);
  };
  at.leaves = async (what) => {
    await at.back();
    await page.waitForLoadState('domcontentloaded');
    expect(at.path() === first, `${what}: one back is at ${at.path()}`);
  };
  if (first) {
    await page.goto(BASE + first, { waitUntil: 'load' });
    await page.waitForLoadState('networkidle');
  }
  await page.goto(BASE + PROFILE, { waitUntil: 'load' });
  await at.edit();
  return at;
}

const shown = (at, selector) => at.page.locator(selector).waitFor().then(() => wait(250));

const CASES = {
  'back closes the preview, the next back leaves': async (at) => {
    await at.change();
    await at.scroll(260);
    const was = await at.state();
    expect(was.top === 260, `the page does not scroll: ${was.top}`);
    await at.preview();
    await at.back();
    expect(at.path() === PROFILE, `back left for ${at.path()}`);
    expect(!(await at.previewing()), 'the preview is still open');
    expect(await at.editing(), 'the editor closed');
    await at.same(was, 'after back');
    await at.leaves('after that');
  },
  'two quick backs are two steps': async (at) => {
    await at.preview();
    await at.back(60);
    expect(at.path() === PROFILE && !(await at.previewing()), 'the first back did not just close the preview');
    await at.leaves('the second');
  },
  'the x leaves nothing behind': async (at) => {
    await at.change();
    await at.scroll(260);
    const was = await at.state();
    await at.preview();
    await at.press('#about-preview-close');
    await wait(500);
    await at.same(was, 'after the x');
    await at.forward();
    expect(at.path() === PROFILE && !(await at.previewing()) && (await at.editing()), 'forward did something');
    await at.same(was, 'after forward');
    await at.leaves('after the x');
  },
  'back right after the x leaves once': async (at) => {
    await at.preview();
    await at.press('#about-preview-close');
    await wait(120);
    await at.leaves('after the x');
  },
  'discard asks, back takes one step at a time': async (at) => {
    await at.change();
    await at.preview();
    await at.press('#about-preview-discard');
    await shown(at, '#about-discard-confirm');
    await at.back();
    expect((await at.page.locator('#about-discard-confirm').count()) === 0, 'the question is still open');
    expect(await at.previewing(), 'back closed the preview with the question');
    await at.press('#about-preview-discard');
    await shown(at, '#about-discard-confirm');
    await at.press('#about-discard-confirm-yes');
    await wait(1200);
    expect((await at.page.locator('#about-canvas [data-block]').count()) === BLOCKS, 'discard did not bring the block back');
    if (await at.previewing()) await at.back();
    expect(at.path() === PROFILE && (await at.editing()) && !(await at.previewing()), 'back did not just close the preview');
    await at.leaves('after discard');
  },
  'publish leaves nothing behind': async (at) => {
    await at.change();
    await at.preview();
    await at.press('#about-preview-publish');
    await at.page.locator('#home-pages').waitFor();
    await wait(500);
    expect(at.api.sent.filter((s) => s === 'publish').length === 1, `sent ${at.api.sent}`);
    await at.forward();
    expect(at.path() === '/' && !(await at.previewing()) && !(await at.editing()), 'forward did something');
    await at.leaves('after publish');
  },
  'a reload with the preview open has no dead back': async (at) => {
    await at.scroll(200);
    await at.preview();
    await at.page.reload({ waitUntil: 'domcontentloaded' });
    await at.page.locator('#about-edit:not([disabled])').waitFor();
    await wait(1200);
    expect(at.path() === PROFILE && !(await at.previewing()), `after the reload at ${at.path()}`);
    const { top } = await at.state();
    expect(top === 200, `the page is at ${top}, not 200`);
    await at.leaves('after the reload');
  },
  'twenty previews are one back': async (at) => {
    for (let i = 0; i < 20; i += 1) {
      await at.preview();
      if (i % 2) await at.press('#about-preview-close');
      else await at.page.evaluate(() => window.history.back());
      await at.page.locator('#about-preview-modal').waitFor({ state: 'detached' });
      await wait(150);
      expect(at.path() === PROFILE && (await at.editing()), `round ${i + 1} left the editor`);
    }
    await at.leaves('after twenty');
  },
  'after a failed save back never publishes, the edit is kept': async (at) => {
    at.api.fail = true;
    await at.change();
    await shown(at, '#about-retry-save');
    const was = await at.state();
    await at.preview();
    await at.press('#about-preview-publish');
    await at.press('#about-preview-publish');
    await at.back();
    expect(await at.editing(), 'the editor closed');
    await at.same(was, 'after the failed save');
    await at.page.evaluate(() => {
      window.presses = [];
      for (const type of ['pointerdown', 'pointerup']) window.addEventListener(type, () => window.presses.push(performance.now()), true);
    });
    let gap = Infinity;
    for (let i = 0; i < 6 && gap >= 1000; i += 1) {
      if (i) {
        if (!(await at.editing())) await at.edit();
        at.api.fail = true;
        await at.change();
        await shown(at, '#about-retry-save');
      }
      at.api.fail = false;
      at.api.sent.length = 0;
      await at.press('#about-retry-save');
      const from = await at.page.evaluate(() => window.presses.length - 1);
      await wait(250);
      await at.preview();
      await at.back(100);
      await at.press('#about-done, #about-retry-save');
      gap = await at.page.evaluate((n) => window.presses.at(-2) - window.presses[n], from);
      await wait(500);
      expect(gap >= 1000 || !at.api.sent.includes('publish'), `${Math.round(gap)} ms after the retry sent ${at.api.sent}`);
      if (at.api.sent.includes('publish') || (await at.page.locator('#about-done[aria-busy="true"]').count()) > 0) {
        await at.page.locator('#home-pages').waitFor();
        await at.page.goto(BASE + PROFILE, { waitUntil: 'load' });
      }
    }
    expect(gap < 1000, 'the computer is too slow to press inside a second');
  },
  'an edit that never saved is offered after leaving by back': async (at) => {
    at.api.fail = true;
    await at.change();
    const was = await at.state();
    await at.preview();
    await at.back();
    await at.leaves('with an unsaved edit');
    await at.page.waitForLoadState('load');
    await wait(500);
    await at.page.evaluate(() => window.history.forward());
    await at.page.waitForURL(`**${PROFILE}`);
    await at.edit();
    await wait(600);
    const now = await at.state();
    expect(now.blocks === was.blocks, 'the edit is gone');
    expect(!at.api.sent.includes('publish'), `sent ${at.api.sent}`);
  },
  'with no page before, back stays on the site': async (at) => {
    await at.preview();
    await at.back();
    expect(at.path() === PROFILE && (await at.editing()) && !(await at.previewing()), `back is at ${at.page.url()}`);
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = [];
    for (const [width, height] of [[390, 844], [320, 568]])
      for (const [name, run] of Object.entries(CASES)) jobs.push([`${engine} ${width}: ${name}`, { width, height, first: name.startsWith('with no page') ? '' : HOME }, run]);
    jobs.push([
      `${engine} 1280: a computer's back leaves the profile`,
      { width: 1280, height: 800, desktop: true },
      async (at) => {
        await at.preview();
        const length = await at.page.evaluate(() => window.history.length);
        expect(length === (engine === 'webkit' ? length : 3), `${length} entries`);
        await at.leaves('with the preview open');
      }
    ]);
    const left = jobs.filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        while (left.length) {
          const [name, view, run] = left.shift();
          let at;
          try {
            at = await open(browser, engine, view);
            await run(at);
            expect(at.errors.length === 0, `page error: ${at.errors[0]}`);
            console.log(`PASS  ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${name}: ${e.message.split('\n')[0]}`);
          } finally {
            await at?.context.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
