const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const FITS = '1111 1111 1111 1111 1111 1111 1111 1111 1111 1111 1111 1111';
const LONG = `${FITS} ${FITS}`;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (ready, what, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(40)) if (await ready()) return;
  throw new Error(`never: ${what}`);
};

async function open(browser, bio, late) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const socials = { layout: 'row', size: 'medium', links: [] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p === '/api/me') return json({ id: null, name: null, renamed_at: null });
    if (p.endsWith('/about-blocks')) return json({ cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials, blocks: [] });
    if (p === '/api/users/fo3') return json({ name: 'fo3', bio, verified: true, oauth_verified: false, avatar: null, presence: 'online', followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials });
    if (p === '/api/groups' || p === '/api/news') return json([]);
    return json({ error: 'none' }, 404);
  });
  let release = () => {};
  const held = new Promise((done) => (release = done));
  if (late)
    await context.route(/\.woff2$/, async (route) => {
      await held;
      await route.continue().catch(() => undefined);
    });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/profile/fo3`, { waitUntil: 'commit' });
  await page.locator('#profile-line').waitFor();
  const look = () =>
    page.evaluate(() => {
      const line = document.querySelector('#profile-line');
      const words = document.createRange();
      words.selectNodeContents(line);
      return {
        cut: words.getBoundingClientRect().width > line.getBoundingClientRect().width + 0.05,
        button: !!document.querySelector('#profile-bio-open'),
        font: [...document.fonts].some((face) => face.family.includes('Geist Variable') && face.status === 'loaded')
      };
    });
  return { context, release, look };
}

const settled = async (at, button, why) => {
  await until(async () => (await at.look()).font, 'the font arrives');
  await until(async () => (await at.look()).button === button, `${why}: ${button ? 'the button is there' : 'the button is gone'}`, 4000);
  await wait(300);
  const now = await at.look();
  expect(now.button === button && now.cut === button, `${why}: ${JSON.stringify(now)}`);
};

const CASES = {
  'a bio that fits once a late font arrives loses its button': async (browser) => {
    const at = await open(browser, FITS, true);
    await until(async () => (await at.look()).button, 'the button is there before the font');
    expect((await at.look()).cut, 'the bio is cut before the font');
    at.release();
    await settled(at, false, 'after the font');
    return at;
  },
  'a bio still cut after a late font keeps its button': async (browser) => {
    const at = await open(browser, LONG, true);
    await until(async () => (await at.look()).button, 'the button is there before the font');
    at.release();
    await settled(at, true, 'after the font');
    return at;
  },
  'a bio that fits has no button with the font there': async (browser) => {
    const at = await open(browser, FITS, false);
    await settled(at, false, 'with the font');
    return at;
  }
};

(async () => {
  let failed = 0;
  let ran = 0;
  await Promise.all(
    ENGINES.map(async (engine) => {
      const browser = await playwright[engine].launch();
      for (const [name, run] of Object.entries(CASES)) {
        ran += 1;
        try {
          await (await run(browser)).context.close();
          console.log(`ok   ${engine} ${name}`);
        } catch (err) {
          failed += 1;
          console.log(`FAIL ${engine} ${name}: ${String(err.message).split('\n')[0]}`);
        }
      }
      await browser.close();
    })
  );
  console.log(`${ran - failed} of ${ran} passed`);
  process.exit(failed ? 1 : 0);
})();
