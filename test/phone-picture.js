const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const LONG = 'a-board-with-a-very-long-name-that-never-fits';
const WIDTHS = [320, 390, 430];
const WHO = { 'signed in': 'ann', 'signed out': null, loading: undefined };
const PAGES = ['/', '/board/tech', `/board/${LONG}`, '/board/tech/archive', `/board/${LONG}/archive`, '/board/tech/one', `/board/${LONG}/one`, '/news', '/news/hello', '/board', '/groups', '/people'];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const boards = ['tech', LONG].map((slug, i) => ({ slug, title: slug, hue: 120 + i * 90, slots: 100, threads: 30, posts: 50, images: 0, archived: 3, category: 'main' }));
const card = (board, i) => ({
  slug: i ? `t${i}` : 'one', board, subject: `thread ${i}`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 4, images: 0, views: 9, sticky: false, sunk: false,
  excerpt: 'a few words', opText: 'a few words', thumb: null, last: []
});
const post = (i) => ({ id: i + 1, text: `post ${i} with a few words`, at: NOW - 9e6 + i * 60000, op: i === 0, images: [], audio: null, file: null, reply: null });
const news = [{ id: 'hello', slug: 'hello', title: 'hello', body: 'words', publishedAt: NOW - 9e6 }];

function answer(p, me) {
  if (p === '/api/me') return me ? { id: '00000000-0000-0000-0000-000000000001', name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : null;
  if (p === '/api/boards') return { boards, totals: { threads: 60, posts: 50, images: 0, archived: 6 }, at: NOW };
  const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
  const board = boards.find((one) => one.slug === slug);
  if (board && rest === 'threads') return { board, threads: many(30, (i) => card(slug, i)), next: null };
  if (board && rest === 'archive') return { board, threads: many(3, (i) => card(slug, i + 40)), next: null };
  if (board && rest === 'threads/one') return { board, thread: { subject: 'thread 0', archived: false, closed: false, replies: 4, views: 9, posts: many(40, post), hasMoreAfter: false } };
  if (p === '/api/news') return { posts: news };
  if (p === '/api/news/hello') return { post: news[0] };
  if (p === '/api/feed') return { posts: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p.startsWith('/api/users/')) return { name: me, bio: '', verified: true, avatar: me === 'mia' ? 7 : null, presence: 'online', followers: 0, joined_at: '2026-01-01T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, me, width = 390, held = false) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...phone, viewport: { width, height: 760 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    if ((p === '/api/me' && me === undefined) || (held && p.startsWith('/api/boards'))) return undefined;
    if (/avatar/.test(p)) return route.fulfill({ contentType: 'image/svg+xml', headers: { 'cache-control': 'max-age=600' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#d63"/></svg>' });
    const body = answer(p, me);
    const status = p === '/api/me' && !me ? 401 : body === undefined ? 404 : 200;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return page;
}

const PART = { ann: 'button#user-drawer-open canvas', mia: 'button#user-drawer-open img', null: 'button#user-drawer-open', undefined: '#phone-you [aria-busy]' };
const visit = async (page, path, me) => {
  await page.goto(BASE + path);
  await page.locator(`#phone-you ${PART[me].replace('#phone-you ', '')}`).waitFor();
  await page.evaluate(() => document.fonts.ready);
};
const read = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      if (!el) return null;
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const you = document.querySelector('#phone-you');
    const name = document.querySelector('#phone-back span.truncate, #phone-back h1');
    const middle = (el) => (el ? (el.getBoundingClientRect().top + el.getBoundingClientRect().bottom) / 2 : null);
    const bar = document.querySelector('#phone-board-rule') && document.querySelector('#phone-back');
    const plus = document.querySelector('#board-new-thread');
    const at = box(plus);
    const hits = at && [[-4.5, 0], [0, -3.5], [38.5, 0], [0, 39.5]].every(([x, y]) => plus.contains(document.elementFromPoint(at.left + (x || 18), at.top + (y || 18))));
    return {
      you: JSON.stringify([box(you), box(you.querySelector('canvas, img, #user-drawer-open, [aria-hidden]'))]),
      left: you.getBoundingClientRect().left,
      buttons: document.querySelectorAll('#user-drawer-open').length,
      plus: at,
      search: box(document.querySelector('#board-search-open')),
      label: plus?.getAttribute('aria-label'),
      words: plus?.textContent,
      hits,
      name: box(name),
      cut: name && name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === 'ellipsis',
      line: bar && [you.querySelector('canvas, img') ?? you.querySelector('#user-drawer-open, [aria-hidden]'), bar.querySelector('svg'), name, plus].map(middle).filter((at) => at !== null),
      back: bar?.textContent,
      title: document.querySelector('#board-title')?.textContent,
      said: bar?.getAttribute('aria-label'),
      header: document.querySelector('header').textContent,
      rule: box(document.querySelector('#phone-board-rule')),
      wide: document.documentElement.scrollWidth - innerWidth
    };
  });

const TESTS = {
  ...Object.fromEntries(
    WIDTHS.flatMap((width) =>
      Object.entries(WHO).map(([who, me]) => [
        `${width} wide, ${who}: the same picture in the same place on every page`,
        async (start) => {
          const page = await start(me, width);
          let home;
          for (const path of PAGES) {
            await visit(page, path, me);
            if (/^\/board\/[^/]+(\/(one|archive))?$/.test(path)) await page.locator('#phone-board-rule').waitFor();
            if (/one$/.test(path)) await page.locator('[data-post]').first().waitFor();
            const now = await read(page);
            home ??= now.you;
            expect(now.you === home, `${path}: ${now.you}, at home ${home}`);
            expect(now.buttons === (me === undefined ? 0 : 1), `${path}: ${now.buttons} buttons open the account`);
            expect(now.wide <= 0, `${path}: ${now.wide}px too wide`);
            const board = /^\/board\/[^/]+$/.test(path);
            expect(!!now.plus === board, `${path}: the + is ${now.plus ? 'there' : 'missing'}`);
            if (now.rule) expect(now.rule.left === 0 && now.rule.right === width, `${path}: the coloured line is ${JSON.stringify(now.rule)}`);
            if (board) {
              expect(now.label === 'new thread' && !now.words, `${path}: the + says ${now.label} ${now.words}`);
              expect(now.hits, `${path}: the + is smaller than 44px`);
              expect(now.plus.right - now.plus.left === 36 && now.plus.bottom - now.plus.top === 36 && now.plus.right === now.search.left - 8 && now.search.right === now.left - 4, `${path}: the + is at ${JSON.stringify(now.plus)}, the search at ${JSON.stringify(now.search)}`);
              expect(now.name.right <= now.plus.left, `${path}: the name runs into the +`);
            }
            if (now.line) {
              const slug = path.split('/')[2];
              const archive = path.endsWith('/archive');
              expect(now.line.length === (board ? 4 : 3) && now.line.every((at) => Math.abs(at - now.line[0]) < 0.3), `${path}: picture, arrow, name and + are centred at ${now.line}`);
              expect(now.back === `/${slug}/${archive ? 'archive' : ''}`, `${path}: the header says ${now.back}`);
              expect(now.title === (/one$/.test(path) ? undefined : `/${slug}/`) && now.said.includes(`/${slug}/`), `${path}: the title is ${now.title}, the arrow ${now.said}`);
            }
            if (path.includes(LONG)) expect(now.name.right <= now.left && (now.cut || width > 390), `${path}: the long name is not cut`);
            if (/one$/.test(path)) expect(!/\d+ re|view/.test(now.header) && !(await page.locator('#phone-thread-meta').count()), `the counts are still there: ${now.header}`);
          }
        }
      ])
    )
  ),
  ...Object.fromEntries(
    Object.entries({ 'a drawn face': 'ann', 'an uploaded picture': 'mia' }).map(([kind, me]) => [
      `home, board, thread and back: ${kind} is there in every frame`,
      async (start) => {
        const page = await start(me);
        await visit(page, '/?view=boards', me);
        await page.waitForFunction(() => document.querySelector('#user-drawer-open img')?.complete ?? true);
        await page.locator('#home-page-1 a[href="/board/tech"]').first().waitFor();
        await page.evaluate(() => {
          window.seen = new Set();
          window.frames = 0;
          const look = () => {
            const face = document.querySelector('#user-drawer-open canvas, #user-drawer-open img');
            const at = face?.getBoundingClientRect();
            const drawn = face?.tagName === 'IMG' ? face.complete && face.naturalWidth > 0 && face.decoding === 'sync' : face?.getContext('2d').getImageData(0, 0, face.width, face.height).data.some(Boolean);
            window.seen.add(face ? `${at.left} ${at.top} ${at.width} ${drawn}` : 'gone');
            window.frames += 1;
            requestAnimationFrame(look);
          };
          look();
        });
        await page.locator('#home-page-1 a[href="/board/tech"]').first().tap();
        await page.locator('#phone-board-list a').first().waitFor();
        await page.locator('#phone-board-list a').first().tap();
        await page.locator('[data-post]').first().waitFor();
        await page.locator('#phone-back').tap();
        await page.locator('#phone-board-list a').first().waitFor();
        await page.locator('#phone-back').tap();
        await page.locator('#home-page-1').waitFor();
        await wait(200);
        const { seen, frames } = await page.evaluate(() => ({ seen: [...window.seen], frames: window.frames }));
        expect(frames > 10 && seen.length === 1 && seen[0].endsWith('true'), `${frames} frames: ${seen.join(', ')}`);
      }
    ])
  ),
  'a board, its archive and a thread load with one bone on the centre line': async (start) => {
    const page = await start('ann', 390, true);
    for (const path of ['/board/tech', '/board/tech/archive', '/board/tech/one']) {
      await visit(page, path, 'ann');
      const at = await page.evaluate(() => [...document.querySelectorAll('#user-drawer-open canvas, #phone-back svg, #phone-back .animate-pulse, #board-new-thread')].map((el) => (el.getBoundingClientRect().top + el.getBoundingClientRect().bottom) / 2));
      expect(at.length === (path === '/board/tech' ? 4 : 3) && at.every((one) => Math.abs(one - at[0]) < 0.3), `${path}: centred at ${at}`);
    }
  },
  'the + opens the new thread form': async (start) => {
    const page = await start('ann');
    await visit(page, '/board/tech', 'ann');
    await page.locator('#board-new-thread:not([disabled])').tap();
    await page.locator('#new-thread-dialog').waitFor();
  },
  ...Object.fromEntries(
    [['/board/tech', '#phone-board'], ['/board/tech/one', '#thread']].flatMap(([path, list]) =>
      ['ann', null].map((me) => [
        `${path}, ${me ? 'signed in' : 'signed out'}: the account sheet keeps the place and gives the focus back`,
        async (start) => {
          const page = await start(me);
          await visit(page, path, me);
          await page.locator('#phone-board-list a, [data-post]').first().waitFor();
          await wait(400);
          const place = () =>
            page.evaluate((selector) => {
              const inside = [...document.querySelectorAll(`${selector}, ${selector} *`)].find((el) => el.scrollHeight > el.clientHeight + 100 && /auto|scroll/.test(getComputedStyle(el).overflowY));
              window.pane ??= inside;
              return [window.pane?.isConnected, window.pane?.scrollTop, scrollY].join(' ');
            }, list);
          await place();
          await page.evaluate(() => (window.pane.scrollTop = 420));
          await wait(300);
          const before = await place();
          expect(before === 'true 420 0', `the list did not scroll: ${before}`);
          for (const close of ['arrow', 'strip', 'back', 'escape']) {
            await page.locator('#user-drawer-open').tap();
            await page.waitForFunction(() => document.querySelector('[data-drawer-open]') && history.state?.mobileSheet);
            await wait(100);
            expect((await place()) === before, `opening moved the list: ${await place()}`);
            if (close === 'arrow') await page.locator('#user-drawer-back').tap();
            else if (close === 'strip') await page.touchscreen.tap(6, 300);
            else if (close === 'back') await page.evaluate(() => history.back());
            else await page.keyboard.press('Escape');
            await page.waitForFunction(() => !document.querySelector('[data-drawer-open]') && !history.state?.mobileSheet);
            await wait(300);
            const now = await page.evaluate(() => document.activeElement?.id);
            expect((await place()) === before, `${close} moved the list: ${await place()}, before ${before}`);
            expect(now === 'user-drawer-open', `after ${close} the focus is on ${now || 'nothing'}`);
          }
        }
      ])
    )
  )
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(TESTS).filter(([name]) => ONLY.test(name));
    await Promise.all(
      many(LANES, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, run] = job;
          const pages = [];
          try {
            await run(async (me, width, held) => {
              const page = await open(browser, me, width, held);
              pages.push(page);
              return page;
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
