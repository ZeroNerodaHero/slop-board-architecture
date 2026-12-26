const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINE = process.env.ENGINE || 'chromium';
const NAME = 'ann';
const FREEZE_MOST = 1000;
const FIRST_MOST = 300;
const COUNT = 60;
const RUN = 'Wewalkedalongtheriveruntiltheraincameandthenweranhome'.repeat(200).slice(0, 9900);
const box = (i) => ({
  id: `tttttttt${100 + i}`, kind: 'text', col: 1 + (i % 8) * 2, row: 1 + 3 * Math.floor(i / 8), w: 2, h: 3, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: RUN, file: 0, bg: 0
});
const { id } = box(3);
const BOX = `#about-canvas [data-block="${id}"] > [role=button]`;
const WORDS = `#about-modal-ink-${id}-md`;
const WAYS = {
  'the x': (page) => page.locator('#about-modal-close').click(),
  escape: (page) => page.keyboard.press('Escape'),
  'a press beside it': (page) => page.mouse.click(5, 5, { delay: 100 })
};
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

async function open(browser, phone) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 850 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    let last = performance.now();
    window.frozen = 0;
    setInterval(() => {
      const now = performance.now();
      window.frozen = Math.max(window.frozen, now - last);
      last = now;
    }, 10);
  });
  const host = new URL(BASE).host;
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const saves = [];
  const doc = { cols: 16, pcols: 3, blocks: Array.from({ length: COUNT }, (_, i) => box(i)), changed: false, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p === '/api/me') return json({ id: '00000000-0000-0000-0000-000000000001', name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === `/api/users/${NAME}`) return json({ name: NAME, bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === `/api/users/${NAME}/about-blocks/presets`) return json([null, null, null]);
    if (p === `/api/users/${NAME}/about-blocks` && req.method() === 'PUT') {
      const { blocks } = req.postDataJSON();
      saves.push(blocks.find((b) => b.id === id).md);
      return json({ changed: true, version: `v${saves.length}`, age: 0, now: Date.now() });
    }
    if (p === `/api/users/${NAME}/about-blocks` || p === `/api/users/${NAME}/about-blocks/draft`) return json(doc);
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(`${BASE}/profile/${NAME}`, { waitUntil: 'domcontentloaded' });
  await page.locator('#about-edit').click();
  await page.locator(`#about-canvas [data-block="${box(COUNT - 1).id}"]`).waitFor({ state: 'attached' });
  return { context, page, saves };
}

async function close(page, how) {
  await page.locator(BOX).focus();
  await page.keyboard.press('Enter');
  await page.locator(WORDS).waitFor();
  await page.locator(WORDS).focus();
  await page.keyboard.type('Q');
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    window.frozen = 0;
  });
  await how(page);
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await page.waitForTimeout(600);
  return page.evaluate((where) => ({ ms: Math.round(window.frozen), back: document.activeElement === document.querySelector(where), caret: getSelection().rangeCount }), BOX);
}

const OPENED = {
  box: {
    modal: '#about-block-modal',
    title: '#about-modal-title',
    x: '#about-modal-close',
    open: async (page) => {
      await page.locator(BOX).focus();
      await page.keyboard.press('Enter');
      await page.locator(WORDS).waitFor();
    }
  },
  preview: {
    modal: '#about-preview-modal',
    title: '#about-preview-title',
    x: '#about-preview-close',
    open: async (page) => {
      if (!(await page.locator('#about-preview').isVisible())) await page.locator('#about-more').click();
      await page.locator('#about-preview').click();
      await page.locator('#about-preview-modal .about-md').first().waitFor();
    }
  }
};

async function press(page, x, y) {
  await page.mouse.move(x, y);
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.frozen = 0;
  });
  await page.mouse.click(x, y, { delay: 100 });
  await page.waitForTimeout(600);
  return page.evaluate(() => Math.round(window.frozen));
}

async function pressTitle(page, { modal, title, x: close, open }) {
  const waits = [];
  for (let i = 0; i < 2; i += 1) {
    await open(page);
    await page.waitForTimeout(1500);
    const { x, y, height } = await page.locator(title).boundingBox();
    waits.push(await press(page, x + 15, y + height / 2));
    await page.locator(close).click();
    await page.locator(modal).waitFor({ state: 'detached' });
    await page.waitForTimeout(600);
  }
  return Math.min(...waits);
}

async function pressBesidePreview(page) {
  await OPENED.preview.open(page);
  await page.waitForTimeout(1500);
  const ms = await press(page, 5, 5);
  await page.locator(OPENED.preview.modal).waitFor({ state: 'detached' });
  return ms;
}

(async () => {
  const browser = await playwright[ENGINE].launch();
  let failed = 0;
  for (const phone of [true, false]) {
    const { context, page, saves } = await open(browser, phone);
    let typed = 0;
    for (const [what, how] of Object.entries(WAYS)) {
      const name = `${ENGINE} ${phone ? 'phone' : 'desktop'}: a page of heavy boxes does not freeze when one is closed with ${what}`;
      try {
        const { ms, back, caret } = await close(page, how);
        typed += 1;
        expect(ms < FREEZE_MOST, `it froze for ${ms} ms`);
        expect(back, 'the box does not have the focus back');
        expect(caret === 0, 'the closed window left its caret on the page');
        await page.waitForTimeout(900);
        expect((saves.at(-1)?.match(/Q/g) ?? []).length === typed, `the save has ${saves.at(-1)?.match(/Q/g)?.length ?? 0} of ${typed} typed letters`);
        console.log(`ok   ${name} (${ms} ms)`);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
      }
    }
    const presses = Object.entries(OPENED).map(([what, how]) => [`the first press on the title of an open ${what} does not wait`, FIRST_MOST, () => pressTitle(page, how)]);
    if (!phone) presses.push(['a page of heavy boxes does not freeze when the preview is closed with a press beside it', FREEZE_MOST, () => pressBesidePreview(page)]);
    for (const [what, most, run] of presses) {
      const name = `${ENGINE} ${phone ? 'phone' : 'desktop'}: ${what}`;
      try {
        const ms = await run();
        expect(ms < most, `it froze for ${ms} ms`);
        console.log(`ok   ${name} (${ms} ms)`);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
      }
    }
    await context.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
