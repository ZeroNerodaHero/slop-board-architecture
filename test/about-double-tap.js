const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const TRIES = Number(process.env.TRIES || 1);
const ANSWER_MS = Number(process.env.ANSWER_MS || 60);
const GAPS = (process.env.GAPS || '100,200,320,450').split(',').map(Number);
const SHAPES = { tablet: [768, 1024], sideways: [844, 390], phone: [390, 844], computer: [1280, 860] };
const TOUCH = ['tablet', 'sideways', 'phone'];
const UID = '00000000-0000-0000-0000-000000000001';
const NAME = 'ann';
const WAITING = 'words nobody may see yet';
const LATER_MS = 900;
const CELL = '[data-block="ttttttttt01"] > [role=button]';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const block = (md) => ({
  id: 'ttttttttt01', kind: 'text', col: 1, row: 1, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});

async function open(browser, engine, shape, waiting) {
  const [width, height] = SHAPES[shape];
  const kind = { tablet: 'iPad Mini', sideways: engine === 'webkit' ? 'iPhone 13 landscape' : 'Pixel 7 landscape', phone: engine === 'webkit' ? 'iPhone 13' : 'Pixel 7' }[shape];
  const { defaultBrowserType, ...device } = playwright.devices[kind] || {};
  if (shape === 'tablet' && engine === 'chromium') delete device.userAgent;
  const context = await browser.newContext({ ...device, viewport: { width, height }, screen: { width, height }, serviceWorkers: 'block', colorScheme: 'dark' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    window.presses = [];
    const note = (e) => window.presses.push([e.type, Math.round(e.timeStamp), e.detail, e.target.closest?.('button')?.id || e.target.nodeName]);
    for (const type of ['pointerdown', 'click']) addEventListener(type, note, true);
    const look = () => {
      const now = Boolean(document.querySelector('#about-done'));
      if (now !== window.publishThere) window.presses.push([now ? 'editor' : 'page', Math.round(performance.now())]);
      window.publishThere = now;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const api = { live: { cols: 16, blocks: [block('hi')] }, draft: waiting ? { cols: 16, blocks: [block(WAITING)] } : null, version: '~start', publishes: 0 };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const method = req.method();
    const json = async (body, status = 200) => {
      const text = JSON.stringify(body);
      await wait(ANSWER_MS);
      return route.fulfill({ status, contentType: 'application/json', body: text }).catch(() => undefined);
    };
    const whole = (page) => ({ pcols: 3, followers: 3, joined: '2026-10-01T00:00:00Z', avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, ...page, blocks: page.blocks.map((b) => ({ ...b, html: `<p>${b.md}</p>` })) });
    const own = (page) => ({ ...whole(page), cut: false, changed: api.draft !== null, version: api.version, age: 1000, now: Date.now(), owner: UID });
    if (p === '/api/me') return json({ id: UID, name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (/^\/api\/users\/\w+$/.test(p)) return json({ name: NAME, bio: 'small comics', verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true });
    if (p.endsWith('/presets')) return json({ slots: [null, null, null] });
    if (method === 'PUT' && p.endsWith('/about-blocks')) {
      const { cols, blocks, stamp } = req.postDataJSON();
      Object.assign(api, { draft: { cols, blocks }, version: stamp });
      return json(own(api.draft));
    }
    if (p.endsWith('/publish')) {
      const { cols, blocks, stamp } = req.postDataJSON();
      Object.assign(api, { live: { cols, blocks }, draft: null, version: stamp, publishes: api.publishes + 1 });
      return json(own(api.live));
    }
    if (p.endsWith('/draft')) return json(own(api.draft || api.live));
    if (p.endsWith('/about-blocks')) return json(whole(api.live));
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/news'].includes(p)) return json([]);
    return json(null, method === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const at = { page, api, context, shape };
  at.spot = async (selector) => {
    const { x, y, width: w, height: h } = await page.locator(selector).boundingBox();
    return [x + w / 2, y + h / 2];
  };
  at.press = async (spot, clickCount = 1) => {
    if (TOUCH.includes(shape)) return page.touchscreen.tap(...spot);
    await page.mouse.move(...spot);
    await page.mouse.down({ clickCount });
    await page.mouse.up({ clickCount });
  };
  at.twice = async (selector, gap) => {
    const spot = await at.spot(selector);
    const start = Date.now();
    await at.press(spot);
    await wait(gap - (Date.now() - start));
    await at.press(spot, 2);
  };
  at.hold = async (ms) => {
    await page.keyboard.down('Enter');
    await wait(450);
    for (const start = Date.now(); Date.now() - start < ms - 450; await wait(33)) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
  };
  at.see = () =>
    page.evaluate(() => {
      const there = (what) => Boolean(document.querySelector(what));
      return { editor: there('#about-canvas'), pencil: there('#about-edit'), home: there('#home-pages'), block: there('#about-block-modal'), menu: there('[role=menu]') };
    });
  at.arrive = async () => {
    await page.goto(`${BASE}/profile/${NAME}`);
    await page.locator('#about-edit:not([disabled])').waitFor();
    await page.waitForLoadState('networkidle');
    await wait(600);
  };
  at.editor = async () => {
    await at.press(await at.spot('#about-edit'));
    await page.locator('#about-done').waitFor();
    await wait(1200);
  };
  await at.arrive();
  return at;
}

const settled = async (at) => {
  await wait(1100 + 4 * ANSWER_MS);
  return at.see();
};
const staysOpen = async (at) => {
  const seen = await settled(at);
  expect(at.api.publishes === 0, 'the waiting draft is public');
  expect(seen.editor, 'the editor is shut');
  expect(!seen.menu, 'the menu beside publish is open');
  expect(!seen.block, 'a block is open');
};
const staysShut = async (at, publishes) => {
  const seen = await settled(at);
  expect(at.api.publishes === publishes, `${at.api.publishes} publishes, not ${publishes}`);
  expect(!seen.block, 'the editor and a block are open again');
  expect(!seen.editor && (at.shape === 'phone' ? seen.home : seen.pencil), 'the editor is open again');
};
const publishes = async (at) => {
  await at.press(await at.spot('#about-done'));
  await staysShut(at, 1);
};

const ALL = Object.keys(SHAPES);
const CASES = [
  ...GAPS.flatMap((gap) => [
    [`edit about pressed twice, ${gap} ms`, ALL, true, async (at) => {
      await at.twice('#about-edit', gap);
      await staysOpen(at);
      await publishes(at);
    }],
    [`done pressed twice, ${gap} ms`, ALL, false, async (at) => {
      await at.editor();
      await at.twice('#about-done', gap);
      await staysShut(at, 0);
      if (at.shape === 'phone') await at.arrive();
      await at.editor();
    }],
    [`publish pressed twice, ${gap} ms`, ALL, true, async (at) => {
      await at.editor();
      await at.twice('#about-done', gap);
      await staysShut(at, 1);
    }]
  ]),
  ['the pencil of the profile tab pressed twice, 200 ms', ['phone'], true, async (at) => {
    await at.page.goto(`${BASE}/`);
    await at.press(await at.spot('[role=tab]:has-text("profile")'));
    await at.page.locator('#home-profile-edit:not([disabled])').waitFor();
    await wait(1200);
    await at.twice('#home-profile-edit', 200);
    await staysOpen(at);
    await publishes(at);
  }],
  [`publish pressed ${LATER_MS} ms after edit about`, ALL, true, async (at) => {
    const start = Date.now();
    await at.press(await at.spot('#about-edit'));
    const spot = await at.spot('#about-done');
    await wait(LATER_MS - (Date.now() - start));
    await at.press(spot);
    await staysShut(at, 1);
  }],
  ['edit about, a box and its cross pressed in a row', ['phone', 'computer'], true, async (at) => {
    if (at.shape === 'phone') await at.page.setViewportSize({ width: 390, height: 664 });
    await wait(300);
    await at.press(await at.spot('#about-edit'));
    await at.page.locator(CELL).waitFor();
    await at.press(await at.spot(CELL));
    await at.page.locator('#about-modal-close').waitFor();
    await at.press(await at.spot('#about-modal-close'));
    await staysOpen(at);
    await publishes(at);
  }],
  ['enter held on publish', ['computer', 'tablet'], true, async (at) => {
    await at.editor();
    await at.page.locator('#about-done').focus();
    await at.hold(1200);
    await staysShut(at, 1);
    await at.page.keyboard.press('Enter');
    await at.page.locator('#about-done').waitFor();
  }],
  ['enter held on edit about', ['computer', 'tablet'], true, async (at) => {
    await at.page.locator('#about-edit').focus();
    await at.hold(1200);
    await staysOpen(at);
  }],
  ['enter pressed twice on done', ['computer', 'tablet'], false, async (at) => {
    await at.editor();
    await at.page.locator('#about-done').focus();
    await at.page.keyboard.press('Enter');
    await wait(200);
    await at.page.keyboard.press('Enter');
    await staysShut(at, 0);
  }]
];

(async () => {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = CASES.flatMap(([name, shapes, waiting, act]) => shapes.map((shape) => ({ what: `${engine} ${shape}: ${name}`, shape, waiting, act }))).filter((job) => ONLY.test(job.what));
    const queue = jobs.flatMap((job) => Array.from({ length: TRIES }, () => job));
    const said = new Map(jobs.map((job) => [job, []]));
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const at = await open(browser, engine, job.shape, job.waiting).catch((err) => ({ err }));
        try {
          if (at.err) throw at.err;
          await job.act(at);
          said.get(job).push('');
        } catch (err) {
          said.get(job).push(err.message.split('\n')[0]);
          if (process.env.LOG) console.log(job.what, JSON.stringify(await at.page?.evaluate(() => window.presses).catch(() => null)));
        } finally {
          await at.context?.close();
        }
      }
    }));
    for (const [job, all] of said) {
      const bad = all.filter(Boolean);
      ran += 1;
      if (bad.length) failed += 1;
      const count = TRIES > 1 ? ` (${bad.length} of ${all.length} wrong)` : '';
      console.log(bad.length ? `FAIL ${job.what}${count}: ${[...new Set(bad)].join(' / ')}` : `ok   ${job.what}${count}`);
    }
    await browser.close();
  }
  console.log(failed ? `${failed} of ${ran} failed` : `${ran} of ${ran} pass`);
  process.exit(failed ? 1 : 0);
})();
