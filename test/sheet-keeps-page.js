const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = 1765000000000;
const THREAD = '/board/random/one';
const NEWS = '/news';
const CODE = /\/stage[-.][^/]*(js|tsx)$/;
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 2, posts: 4, images: 0, archived: 0, postMax: 2000, category: 'talk' };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const cardOf = (slug, i) => ({ slug, board: 'random', subject: `thread ${slug}`, opNum: i + 1, createdAt: NOW, bumpedAt: NOW - i, replies: 1, images: 0, views: 3, sticky: false, sunk: false, closed: false, excerpt: 'words', thumb: null, opText: 'words', opName: null, last: [], at: NOW });
const postOf = (id) => ({ id, text: `line ${id}`, at: NOW + id, op: id === 1, images: [], audio: null, file: null, reply: null });
const cards = ['one', 'two'].map(cardOf);

function answer(path) {
  if (path === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (path === '/api/following' || path === '/api/dms') return [];
  if (path === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (path === '/api/boards') return { boards: [BOARD], totals: BOARD, at: NOW };
  if (path === '/api/board-threads') return { boards: [{ slug: 'random', threads: cards, next: null }] };
  if (path === '/api/news') return { posts: [] };
  if (path.endsWith('/mine')) return { postIds: [] };
  if (path.endsWith('/threads')) return { board: BOARD, threads: cards, next: null };
  if (/\/threads\/[^/]+$/.test(path)) return { board: BOARD, thread: { id: 1, slug: path.split('/').pop(), subject: `thread ${path.split('/').pop()}`, archived: false, closed: false, replies: 1, views: 3, posts: [1, 2].map(postOf), hasMoreAfter: false } };
  if (path === '/api/groups') return [];
  return null;
}

async function open(browser, engine, wide) {
  const { defaultBrowserType, ...phone } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(wide ? { viewport: { width: 1280, height: 800 } } : { ...phone, viewport: { width: 390, height: 844 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const net = { waiting: [], cut: false };
  await context.route((url) => url.host !== new URL(BASE).host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  await context.route((url) => CODE.test(url.pathname), async (route) => {
    if (net.cut) return route.abort('internetdisconnected').catch(() => undefined);
    if (net.waiting) await new Promise((go) => net.waiting.push(go));
    if (net.cut) return route.abort('internetdisconnected').catch(() => undefined);
    if (net.gone > 0) {
      net.gone -= 1;
      return route.fulfill({ status: 404, body: '' }).catch(() => undefined);
    }
    return route.continue().catch(() => undefined);
  });
  net.arrive = () => {
    const { waiting } = net;
    net.waiting = null;
    for (const go of waiting ?? []) go();
  };
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const first = `#page a[href="${THREAD}"]`;
  await page.locator(first).first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(500);
  const at = { context, page, net };
  const shown = page.locator(first).first();
  at.press = async () => {
    if (wide) await shown.click();
    else await shown.tap({ position: { x: 20, y: 40 } });
    await wait(300);
    same(await at.path(), THREAD, 'the page on its way');
    await page.evaluate((link) => {
      window.lost = 0;
      const look = () => {
        if (location.pathname === '/board/random/one' && window.watching && !document.querySelector(link)?.checkVisibility()) window.lost += 1;
        requestAnimationFrame(look);
      };
      window.watching = true;
      look();
    }, first);
  };
  at.path = () => page.evaluate(() => location.pathname);
  at.kept = async (what) => {
    await wait(500);
    same([await at.path(), await shown.isVisible(), await page.evaluate(() => window.lost)], [THREAD, true, 0], what);
  };
  at.opens = async () => {
    await page.evaluate(() => void (window.watching = false));
    at.net.arrive();
    await shown.waitFor({ state: 'detached' });
    await page.getByText('line 2').first().waitFor();
    same(await at.path(), THREAD, 'the page opened');
    await at.back();
    await shown.waitFor();
    same(await at.path(), '/', 'one back');
  };
  at.back = async () => {
    await page.evaluate(() => history.back());
    await wait(500);
  };
  at.settings = async () => {
    if (!wide) {
      await page.locator('#user-drawer-open').click();
      await page.locator('[data-drawer-open]').waitFor();
    } else {
      await page.mouse.move(700, 500);
      await page.mouse.move(12, 400);
      await page.mouse.move(16, 404);
      await wait(400);
    }
    await page.locator('#settings').click();
    await page.locator('#user-modal').waitFor();
    await wait(400);
  };
  at.shut = async (how) => {
    if (how === 'back') await at.back();
    else await page.locator('#user-modal-close').click();
    await page.locator('#user-modal').waitFor({ state: 'detached' });
    if (wide) return;
    await at.kept('one sheet closed');
    await at.back();
    await page.locator('[data-drawer-open]').waitFor({ state: 'detached' });
  };
  return at;
}

const closed = (how) => async (at) => {
  await at.press();
  await at.settings();
  await at.shut(how);
  await at.kept('the sheet closed');
  await at.settings();
  await at.shut(how);
  await at.kept('a second sheet closed');
  await at.opens();
};
const offline = async (at) => {
  await at.press();
  await at.settings();
  await at.shut('x');
  at.net.cut = true;
  await at.context.setOffline(true);
  at.net.arrive();
  await at.page.locator('#offline').waitFor();
  await at.kept('offline');
  at.net.cut = false;
  await at.context.setOffline(false);
  await at.page.locator('#offline').waitFor({ state: 'detached' });
  await at.opens();
};
const offlineLeft = async (at) => {
  await at.press();
  await at.settings();
  await at.shut('back');
  at.net.cut = true;
  await at.context.setOffline(true);
  at.net.arrive();
  await at.page.locator('#offline').waitFor();
  await at.kept('offline');
  await at.page.locator('#offline').press('Escape');
  await at.page.locator('#offline').waitFor({ state: 'detached' });
  await wait(500);
  same([await at.path(), await at.page.locator(`#page a[href="${THREAD}"]`).first().isVisible()], ['/', true], 'the notice closed');
};
const fails = async (at) => {
  await at.press();
  await at.settings();
  await at.shut('x');
  await at.kept('the sheet closed');
  at.net.gone = 99;
  const again = at.page.waitForEvent('framenavigated').then(() => {
    at.net.gone = 0;
  });
  at.net.arrive();
  await again;
  await at.page.getByText('line 2').first().waitFor();
  same(await at.path(), THREAD, 'after the one reload');
};
const pressed = async (at) => {
  at.net.arrive();
  await at.page.locator('#user-drawer-open').click();
  await at.page.locator('[data-drawer-open]').waitFor();
  await wait(400);
  await at.page.evaluate((to) => {
    const back = history.back;
    history.back = () => {
      delete history.back;
      back.call(history);
      document.querySelector(`#page a[href="${to}"]`).click();
    };
    document.querySelector('#user-drawer-back').click();
  }, THREAD);
  await at.page.getByText('line 2').first().waitFor({ timeout: 5000 });
  await wait(500);
  same(await at.path(), THREAD, 'the page pressed');
  await at.back();
  same(await at.path(), '/', 'one back');
};

const CASES = {
  'phone, two sheets, the x and then back': { run: closed('x') },
  'phone, two sheets, back and back': { run: closed('back') },
  'phone, a link pressed while the last sheet steps back opens its page': { run: pressed },
  'desktop, the x': { wide: true, run: closed('x') },
  'desktop, back with a window open is a real step to the shown page': {
    wide: true,
    run: async (at) => {
      await at.press();
      await at.settings();
      await at.back();
      same([await at.path(), await at.page.locator(`#page a[href="${THREAD}"]`).first().isVisible(), await at.page.evaluate(() => window.lost)], ['/', true, 0], 'back');
    }
  },
  'phone, offline after the sheet closed, then online': { run: offline },
  'desktop, offline after the sheet closed, then online': { wide: true, run: offline },
  'phone, offline after the sheet closed, then the notice closed': { run: offlineLeft },
  'phone, the page fails to load after the sheet closed': { run: fails },
  'desktop, the page fails to load after the sheet closed': { wide: true, run: fails },
  'a real step back to a page still on its way leaves the shown page': {
    wide: true,
    run: async (at) => {
      await at.press();
      await at.page.evaluate(() => void (window.watching = false));
      await at.page.locator(`#page a[href="${NEWS}"]`).first().click();
      await at.page.locator('#news-title').waitFor();
      await at.back();
      same([await at.path(), await at.page.evaluate(() => document.querySelector('#page').innerText.trim())], [THREAD, ''], 'back');
      at.net.arrive();
      await at.page.getByText('line 2').first().waitFor();
    }
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, { wide = false, run }] = job;
          let at;
          try {
            at = await open(browser, engine, wide);
            await run(at);
            console.log(`PASS  ${engine}: ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${name}: ${e.message.split('\n')[0]}`);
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
