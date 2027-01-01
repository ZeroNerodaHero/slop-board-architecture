const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = 1765000000000;
const THREAD = '/board/random/one';
const OTHER = '/board/random/two';
const NEWS = '/news';
const NOTE = '/news#note';
const BOARDS = '/board';
const BACK = '#home';
const CODE = /\/(stage|index-page)[-.][^/]*(js|tsx)$/;
const HOME_CODE = /\/HomePage[-.][^/]*(js|tsx)$/;
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 2, posts: 4, images: 0, archived: 0, postMax: 2000, category: 'talk' };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const cardOf = (slug, i) => ({ slug, board: 'random', subject: `thread ${slug}`, opNum: i + 1, createdAt: NOW, bumpedAt: NOW - i, replies: 1, images: 0, views: 3, sticky: false, sunk: false, closed: false, excerpt: 'words', thumb: null, opText: 'words', opName: null, last: [], at: NOW });
const postOf = (id) => ({ id, text: `line ${id}`, at: NOW + id, op: id === 1, images: [], audio: null, file: null, reply: null });
const LINKS = ['see [there](https://example.com/)', `[all boards](${BOARDS})`, `[this news](${NOTE})`, `[all news](${NEWS})`, `[a thread](${THREAD})`];
const newsOf = (slug, i, words) => ({ id: slug, slug, title: `a ${slug}`, body: [...words, ...Array.from({ length: 60 }, (_, n) => `line ${n}`)].join('\n\n'), publishedAt: NOW - i });
const news = [newsOf('later', 0, []), newsOf('note', 1, LINKS)];
const cards = ['one', 'two'].map(cardOf);

function answer(path, from) {
  if (path === '/api/me') return { id: null, name: null, renamed_at: null };
  if (path === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (path === '/api/boards') return { boards: [BOARD], totals: BOARD, at: NOW };
  if (path === '/api/board-threads') return { boards: [{ slug: 'random', threads: cards, next: null }] };
  if (path === '/api/news') return { posts: from === NEWS ? news.slice(1) : news };
  if (path.endsWith('/mine')) return { postIds: [] };
  if (path.endsWith('/threads')) return { board: BOARD, threads: cards, next: null };
  if (/\/threads\/[^/]+$/.test(path)) return { board: BOARD, thread: { id: 1, slug: path.split('/').pop(), subject: `thread ${path.split('/').pop()}`, archived: false, closed: false, replies: 1, views: 3, posts: [1, 2].map(postOf), hasMoreAfter: false } };
  if (path === '/api/groups') return [];
  return null;
}

async function open(browser, engine, wide, from, direct) {
  const { defaultBrowserType, ...phone } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(wide ? { viewport: { width: 1280, height: 800 } } : { ...phone, viewport: { width: 390, height: 844 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
  });
  await context.routeWebSocket(/.*/, () => {});
  const net = { waiting: from === '/' || direct ? [] : null, cut: false };
  await context.route((url) => url.host !== new URL(BASE).host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname, from);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  await context.route((url) => CODE.test(url.pathname) || (direct && HOME_CODE.test(url.pathname)), async (route) => {
    if (net.cut) return route.abort('internetdisconnected').catch(() => undefined);
    if (net.waiting) await new Promise((go) => net.waiting.push(go));
    return route.continue().catch(() => undefined);
  });
  net.arrive = () => {
    const { waiting } = net;
    net.waiting = null;
    for (const go of waiting ?? []) go();
  };
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  if (!direct) {
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.locator(`#page a[href="${THREAD}"]`).first().waitFor();
  }
  if (from !== '/') {
    net.waiting = [];
    await page.goto(`${BASE}${from}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  }
  const first = `#page a[href="${from === '/' ? THREAD : BOARDS}"]:not(${BACK})`;
  await page.locator(first).first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(500);
  const start = await page.evaluate(() => history.length);
  const at = { context, page, net };
  at.press = async (href, how = {}) => {
    const link = page.locator(href === BACK ? BACK : `#page a[href="${href}"]:not(${BACK}):visible`).first();
    if (how.key) await link.press(how.key);
    else if (wide) await link.click(how);
    else {
      const box = await link.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + Math.min(box.height / 2, 40));
    }
    await wait(300);
  };
  at.now = () => page.evaluate((from) => [location.pathname + location.hash, history.length - from], start);
  at.kept = () => page.locator(first).first().isVisible();
  at.gone = () => page.locator('#home-tab-0, #home-boards-title').first().waitFor({ state: 'detached' });
  at.back = async () => {
    await page.evaluate(() => history.back());
    await wait(500);
  };
  return at;
}

const twice = (how) => async (at) => {
  for (let i = 0; i < 3; i += 1) {
    await at.press(THREAD, how);
    same([await at.now(), await at.kept()], [[THREAD, 1], true], `press ${i + 1}`);
  }
  at.net.arrive();
  await at.gone();
  same(await at.now(), [THREAD, 1], 'the page opened');
  await at.back();
  same((await at.now())[0], '/', 'one back');
  await at.page.locator(`#page a[href="${THREAD}"]`).first().waitFor();
};

const spot = (at) => at.page.evaluate(() => [location.pathname + location.hash, history.state.key, history.state.idx, Boolean(history.state.mobileSheet), Math.round(scrollY)]);
const shownAgain = (how, shownPage = NOTE) => async (at) => {
  const start = await spot(at);
  await at.press(BOARDS);
  same([(await at.now())[0], await at.kept()], [BOARDS, true], 'the page on its way');
  await at.press(shownPage, how);
  const shown = await spot(at);
  if (how?.clickCount) start[1] = shown[1];
  same([shown, await at.kept()], [start, true], 'back on the shown page');
  at.net.arrive();
  await wait(500);
  same([await spot(at), await at.kept()], [start, true], 'after the other page arrived');
  await at.press(BOARDS);
  await at.page.locator('#news-list').waitFor({ state: 'detached' });
  same(await at.now(), [BOARDS, 1], 'the other page pressed again');
  await at.back();
  await at.page.locator('#news-list').waitFor();
  same((await spot(at)).slice(0, 3), start.slice(0, 3), 'one back');
  await at.back();
  await at.page.waitForURL(`${BASE}/`);
};
const askToLeave = async (at) => {
  await at.page.evaluate(() => document.querySelector('#news-list a[href^="https://example.com"]').click());
  await at.page.locator('dialog[open]').waitFor();
  await wait(300);
};
const closing = (gap) => async (at) => {
  const start = await spot(at);
  await at.press(BOARDS);
  await askToLeave(at);
  await at.page.evaluate(
    async ([href, ms]) => {
      document.querySelector('#leave-site-stay').click();
      if (ms !== null) await new Promise((done) => setTimeout(done, ms));
      document.querySelector(`#page a[href="${href}"]`).click();
    },
    [NOTE, gap]
  );
  await wait(600);
  same(await spot(at), start, 'back on the shown page');
  same(await at.page.locator('dialog[open]').count(), 0, 'open sheets');
};

const CASES = {
  'the shown page tapped on a phone while another loads': { from: NOTE, run: shownAgain() },
  'the shown page clicked while another loads': { wide: true, from: NOTE, run: shownAgain() },
  'all news clicked on its own page while another loads': { wide: true, from: NEWS, run: shownAgain({}, NEWS) },
  'the shown page double clicked while another loads': { wide: true, from: NOTE, run: shownAgain({ clickCount: 2, delay: 1 }) },
  'the shown page opened with Enter while another loads': { wide: true, from: NOTE, run: shownAgain({ key: 'Enter' }) },
  'the shown page tapped while two others load': {
    from: NOTE,
    run: async (at) => {
      const start = await spot(at);
      await at.press(BOARDS);
      await at.press(THREAD);
      same([await at.now(), await at.kept()], [[THREAD, 2], true], 'two pages on their way');
      await at.press(NOTE);
      same([await spot(at), await at.kept()], [start, true], 'back on the shown page');
    }
  },
  'two presses in one go on the shown page': {
    from: NOTE,
    run: async (at) => {
      const start = await spot(at);
      await at.press(BOARDS);
      await at.page.evaluate((href) => {
        const link = document.querySelector(`#page a[href="${href}"]`);
        link.click();
        link.click();
      }, NOTE);
      await wait(500);
      same(await spot(at), start, 'back on the shown page');
    }
  },
  'the back arrow and the shown page tapped while the page behind loads': {
    from: NOTE,
    direct: true,
    run: async (at) => {
      for (const round of [1, 2]) {
        await at.press(BACK);
        same([await at.now(), await at.kept()], [['/', 0], true], `back ${round}, on its way`);
        await at.press(NOTE);
        same([await at.now(), await at.kept()], [[NOTE, 0], true], `back ${round}, the shown page again`);
      }
      at.net.arrive();
      await wait(500);
      same([await at.now(), await at.kept()], [[NOTE, 0], true], 'after the page behind arrived');
      await at.press(BACK);
      await at.page.locator('#news-list').waitFor({ state: 'detached' });
      same(await at.now(), ['/', 0], 'the back arrow pressed again');
    }
  },
  'the shown page keeps its scroll place': {
    from: NOTE,
    run: async (at) => {
      await at.press(BOARDS);
      await at.page.evaluate(() => scrollTo({ top: 400, behavior: 'instant' }));
      await wait(200);
      const [, , , , top] = await spot(at);
      if (top < 300) throw new Error(`the page did not scroll: ${top}`);
      await at.page.evaluate((href) => document.querySelector(`#page a[href="${href}"]`).click(), NOTE);
      await wait(800);
      same([(await spot(at))[0], (await spot(at))[4]], [NOTE, top], 'the scroll place');
    }
  },
  'the shown page pressed as a sheet closes': { from: NOTE, run: closing(null) },
  'the shown page pressed right after a sheet closed': { from: NOTE, run: closing(0) },
  'the shown page pressed a moment after a sheet closed': { from: NOTE, run: closing(200) },
  'the shown page pressed as a window closes': { wide: true, from: NOTE, run: closing(null) },
  'the shown page with nothing on its way': {
    wide: true,
    from: NEWS,
    run: async (at) => {
      const [path, key, idx] = await spot(at);
      await at.press(NEWS);
      const after = await spot(at);
      same([after[0], after[2], await at.now()], [path, idx, [NEWS, 0]], 'the same place');
      if (after[1] === key) throw new Error('the press did nothing');
    }
  },
  'a middle click and a press with a key held on the shown page': {
    wide: true,
    from: NOTE,
    run: async (at) => {
      await at.press(BOARDS);
      await at.page.evaluate(() => {
        window.taken = [];
        for (const type of ['click', 'auxclick'])
          window.addEventListener(type, (e) => {
            window.taken.push(e.defaultPrevented);
            e.preventDefault();
          });
      });
      for (const how of [{ button: 'middle' }, { modifiers: ['ControlOrMeta'] }, { modifiers: ['Shift'] }, { modifiers: ['Alt'] }]) await at.press(NOTE, how);
      same(await at.page.evaluate(() => window.taken), [false, false, false, false], 'taken from the browser');
      same(await at.now(), [BOARDS, 1], 'the page on its way');
    }
  },
  'offline: the notice closes, and the shown page and the other one are pressed again': {
    from: NOTE,
    run: async (at) => {
      const start = await spot(at);
      at.net.cut = true;
      await at.context.setOffline(true);
      await at.press(BOARDS);
      await at.page.locator('#offline').waitFor();
      await at.page.locator('#offline').press('Escape');
      await at.page.locator('#offline').waitFor({ state: 'detached' });
      await wait(500);
      same(await spot(at), start, 'the notice closed');
      at.net.cut = false;
      await at.context.setOffline(false);
      await at.press(BOARDS);
      await at.press(NOTE);
      same(await spot(at), start, 'back on the shown page');
      await at.press(BOARDS);
      at.net.arrive();
      await at.page.locator('#news-list').waitFor({ state: 'detached' });
      same(await at.now(), [BOARDS, 1], 'the page opened');
    }
  },
  'a thread tapped again on a phone': { run: twice() },
  'a thread clicked again': { wide: true, run: twice() },
  'a thread double clicked': { wide: true, run: twice({ clickCount: 2, delay: 20 }) },
  'a thread opened again with Enter': { wide: true, run: twice({ key: 'Enter' }) },
  'another thread while the first loads': {
    wide: true,
    run: async (at) => {
      await at.press(THREAD);
      await at.press(OTHER);
      same(await at.now(), [OTHER, 2], 'the other thread');
      await at.press(THREAD);
      same(await at.now(), [THREAD, 3], 'the first thread again');
    }
  },
  'a press after going back from a page that still loads': {
    wide: true,
    run: async (at) => {
      await at.press(THREAD);
      await at.back();
      same(await at.now(), ['/', 1], 'back');
      await at.press(THREAD);
      same(await at.now(), [THREAD, 1], 'pressed again');
      at.net.arrive();
      await at.gone();
      same(await at.now(), [THREAD, 1], 'the page opened');
    }
  },
  'a middle click and a press with a key held are left to the browser': {
    wide: true,
    run: async (at) => {
      await at.press(THREAD);
      await at.page.evaluate(() => {
        window.taken = [];
        for (const type of ['click', 'auxclick'])
          window.addEventListener(type, (e) => {
            window.taken.push(e.defaultPrevented);
            e.preventDefault();
          });
      });
      for (const how of [{ button: 'middle' }, { modifiers: ['ControlOrMeta'] }, { modifiers: ['Shift'] }, { modifiers: ['Alt'] }]) await at.press(THREAD, how);
      same(await at.page.evaluate(() => window.taken), [false, false, false, false], 'taken from the browser');
      same(await at.now(), [THREAD, 1], 'the page pressed on');
    }
  },
  'offline: the notice closes back to the page, and the thread opens later': {
    run: async (at) => {
      at.net.cut = true;
      await at.context.setOffline(true);
      await at.press(THREAD);
      await at.page.locator('#offline').waitFor();
      same(await at.kept(), true, 'the page is kept');
      await at.page.locator('#offline').press('Escape');
      await at.page.locator('#offline').waitFor({ state: 'detached' });
      await wait(500);
      same((await at.now())[0], '/', 'the notice closed');
      at.net.cut = false;
      await at.context.setOffline(false);
      await at.press(THREAD);
      await at.press(THREAD);
      same(await at.now(), [THREAD, 1], 'pressed again');
      at.net.arrive();
      await at.gone();
      same(await at.now(), [THREAD, 1], 'the page opened');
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
          const [name, { wide = false, from = '/', direct = false, run }] = job;
          let at;
          try {
            at = await open(browser, engine, wide, from, direct);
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
