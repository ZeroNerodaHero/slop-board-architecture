const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 2);
const LIVE = process.env.LIVE === '1';
const SHOTS = process.env.SHOTS;
const SITE = 'https://nodentity.xyz';
const POLICY = /\{\$CSP_HEADER:Content-Security-Policy\} "([^"]+)"/.exec(readFileSync(join(__dirname, '../frontend/Caddyfile.edge'), 'utf8'))[1];
const NOW = Date.parse('2026-12-20T12:00:00Z');
const PICTURE = '11111111-1111-4111-8111-111111111111';
const files = new Map();
const load = async (path, accept) => {
  for (let tries = 0; ; tries += 1) {
    try {
      const got = await fetch(BASE + path, { headers: { accept } });
      return { status: got.status, type: got.headers.get('content-type') || 'application/octet-stream', body: Buffer.from(await got.arrayBuffer()) };
    } catch (e) {
      if (tries === 5) throw e;
      await wait(200);
    }
  }
};
const file = (path, accept = '*/*') => {
  const key = `${accept.includes('text/html')} ${path}`;
  if (!files.has(key)) files.set(key, load(path, accept));
  return files.get(key);
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

const LINKS = {
  youtube: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
  vimeo: 'https://vimeo.com/22439234',
  'twitch channel': `https://www.twitch.tv/${process.env.TWITCH || 'twitch'}`,
  'twitch video': 'https://www.twitch.tv/videos/2960555530',
  'twitch clip': 'https://clips.twitch.tv/CrispyJollyGullHassaanChop-nPlLKGxGRcBj37e4',
  streamable: 'https://streamable.com/moo',
  tiktok: 'https://www.tiktok.com/@scout2015/video/6718335390845095173'
};
const NAMES = Object.keys(LINKS);

const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'fo3'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms: { kick: true, ban: true }, roles: [], favorite: false, tab_title: null, pins: { general: [] }, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (name, i, card) => ({
  id: `m${100 + i}`, from: 'fo3', text: `look at this ${LINKS[name]}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW + i * 60000, images: [], channel: 'general', reactions: [],
  ...(card ? { embed: { url: LINKS[name], title: 'a video', image: { id: PICTURE, width: 480, height: 360 } } } : {})
});

function answer(p, names, card) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: names.map((name, i) => line(name, i, card)) };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/groups') return [group];
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, names, { width, card = false, lost = false }) {
  const phone = width < 768;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 800 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    if (location.hostname !== 'nodentity.xyz') return;
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    window.blocked = [];
    document.addEventListener('securitypolicyviolation', (e) => window.blocked.push(`${e.effectiveDirective} ${e.blockedURI}`));
  });
  await context.routeWebSocket((url) => url.hostname === 'nodentity.xyz', () => {});
  const asked = [];
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== SITE) asked.push(url.host);
  });
  if (!LIVE)
    await context.route((url) => url.origin !== SITE, (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>player</title><body style="background:#123;color:#fff">player ${new URL(route.request().url()).host}` }));
  await context.route((url) => url.origin === SITE, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    if (pathname === `/api/chat-images/${PICTURE}`) return route.fulfill(lost ? { status: 404, body: '' } : { contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#d63"/></svg>' });
    if (/^\/(api|chat|rt)\//.test(pathname)) {
      const body = answer(pathname, names, card);
      return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
    }
    const { status, type, body } = await file(pathname + search, route.request().headers().accept);
    return route.fulfill({ status, headers: { 'content-type': type, 'content-security-policy': POLICY }, body }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  return { page, asked };
}

const go = async (page) => {
  await page.goto(`${SITE}/groups/club/general`);
  await page.locator('[data-embed-play]').first().waitFor();
};
const play = async (page) => {
  const card = page.locator('[data-embed]').first();
  await card.locator('[data-embed-play]').click();
  const frame = await (await card.locator('iframe').elementHandle()).contentFrame();
  for (let tries = 0; !/^(https|chrome-error)/.test(frame.url()) && tries < 100; tries += 1) await wait(200);
  await frame.waitForLoadState('domcontentloaded');
  return { card, frame };
};
const moving = async (page) => {
  for (let tries = 0; tries < 40; tries += 1) {
    for (const frame of page.frames().slice(1)) {
      const at = await frame.evaluate(() => Math.max(0, ...[...document.querySelectorAll('video')].map((video) => video.currentTime))).catch(() => 0);
      if (at > 0.3) return true;
    }
    await wait(1000);
  }
  return false;
};

const TESTS = {};
for (const width of [1280, 390]) {
  for (const name of NAMES)
    TESTS[`${width} wide: ${name} asks nothing before a press, then its player loads`] = async (start) => {
      const { page, asked } = await start([name], { width });
      await go(page);
      await wait(300);
      expect(asked.length === 0, `asked before a press: ${asked}`);
      expect((await page.locator('[data-embed] img').count()) === 0, 'a tile without a picture has an image');
      const { card, frame } = await play(page);
      const { host } = new URL(frame.url());
      expect(asked.includes(host), `the frame shows ${frame.url()}, asked ${asked}`);
      const seen = await frame.evaluate(() => ({ words: document.body.textContent, full: document.fullscreenEnabled ?? document.webkitFullscreenEnabled, from: document.referrer }));
      if (!LIVE) expect(seen.words === `player ${host}` && asked.every((one) => one === host), `the player says ${seen.words}, asked ${asked}`);
      const full = await page.evaluate(() => document.fullscreenEnabled ?? document.webkitFullscreenEnabled);
      expect(seen.full === full, `the page may go full screen: ${full}, the player: ${seen.full}`);
      expect(seen.from === `${SITE}/`, `was told ${seen.from}`);
      const box = await card.boundingBox();
      expect(box.x >= 0 && box.x + box.width <= width, `the player is ${JSON.stringify(box)}`);
      if (LIVE && width < 400 && name.startsWith('twitch')) await frame.locator('[data-a-target=player-play-pause-button]').click();
      const plays = !LIVE || (await moving(page));
      if (SHOTS) await card.screenshot({ path: join(SHOTS, `${name.replace(' ', '-')}-${width}-${Date.now()}.png`) });
      expect(plays, 'the picture does not move');
      const blocked = await page.evaluate(() => window.blocked);
      expect(blocked.length === 0, `blocked: ${blocked}`);
    };
  TESTS[`${width} wide: our own picture shows, and a missing one leaves the plain tile`] = async (start) => {
    const { page, asked } = await start(['youtube'], { width, card: true });
    await go(page);
    await page.locator('[data-embed] [data-media-box=ok] img').waitFor();
    expect(asked.length === 0, `asked before a press: ${asked}`);
    const { page: bare } = await start(['youtube'], { width, card: true, lost: true });
    await go(bare);
    await bare.locator('[data-embed-play] .truncate').waitFor();
    expect((await bare.locator('[data-embed] img, [data-embed] [data-media-broken]').count()) === 0, 'a lost picture is drawn broken');
  };
  TESTS[`${width} wide: a dailymotion link stays a link`] = async (start) => {
    LINKS.dailymotion = 'https://www.dailymotion.com/video/xc7hqh6';
    const { page, asked } = await start(['youtube', 'dailymotion'], { width });
    await go(page);
    expect((await page.locator('[data-embed]').count()) === 1, 'dailymotion has a player');
    expect((await page.locator(`a[href="${LINKS.dailymotion}"]`).count()) === 1, 'the dailymotion link is gone');
    expect(asked.length === 0, `asked before a press: ${asked}`);
  };
}

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(TESTS).filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, run] = job;
          const pages = [];
          try {
            await run(async (...args) => {
              const opened = await open(browser, ...args);
              pages.push(opened.page);
              return opened;
            });
            console.log(`PASS  ${engine}: ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${name}  ${e.message}`);
          }
          await Promise.all(pages.map((page) => page.context().close()));
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
