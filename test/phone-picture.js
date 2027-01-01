const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const LONG = 'a-board-with-a-very-long-name-that-never-fits';
const CLUB = 'a-group-with-quite-a-long-name';
const WIDTHS = [320, 390, 430];
const WHO = { 'signed in': 'ann', 'signed out': null, loading: undefined };
const LOOKS = [['square', 100], ['square', 125], ['bubble', 100], ['bubble', 125]];
const PAGES = {
  '/': '#home-pages',
  '/?view=boards': '#home-page-1',
  '/?view=groups': '#home-page-2',
  '/?view=profile': '#home-page-3',
  '/board/tech': '#phone-board-rule',
  [`/board/${LONG}`]: '#phone-board-rule',
  '/board/tech/archive': '#phone-board-rule',
  [`/board/${LONG}/archive`]: '#phone-board-rule',
  '/board/tech/one': '[data-post]',
  [`/board/${LONG}/one`]: '[data-post]',
  '/board/nope': '#board-index-title',
  '/news': '#news-title',
  '/news/hello': '#news-list [data-entry="hello"]',
  '/board': '#board-index-title',
  '/groups': '#groups-title',
  '/people': '#people-title',
  '/groups/club': '#group-chat, #chat-lines, #chat',
  '/groups/club/side': 'text=side',
  '/groups/club?voice=lounge': '#voice-room',
  '/groups/club/nope': 'text=no such channel',
  '/groups/club/a.b': 'text=no such channel',
  '/groups/nope': 'text=no such group',
  '/groups/a.b': 'text=no such group',
  '/groups/slow': '#group-loading',
  '/groups/club?manage=1': '#group-drawer-open',
  [`/groups/${CLUB}`]: '#group-drawer-open',
  '/profile/ann': '#phone-profile-bar',
  '/profile/mia': '#phone-profile-bar',
  '/profile/slow': '#phone-profile-bar',
  '/profile/ghost': '#profile-gone',
  '/admin': 'text=errors from the pages',
  '/join/abc': '#join-title',
  '/link': '#link-title',
  '/oauth?error=no': '#oauth-error',
  '/login': '#auth-dialog',
  '/not/here': 'text=that page does not exist'
};
const WAITS = { '/login': '#phone-you', '/groups/club': '#group-loading', '/groups/club/side': '#group-loading', '/groups/club?voice=lounge': '#group-loading', '/groups/club/nope': '#group-loading', '/groups/club?manage=1': '#group-loading', [`/groups/${CLUB}`]: '#group-loading', '/groups/nope': '#group-loading', '/people': '#people-title' };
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
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const members = ['ann', 'mia', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const group = (name) => ({
  name, slug: name, title: name === CLUB ? 'a group with a very long name that never fits' : 'game club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 3, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [], owner: true, owner_role: 'owner',
  perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null,
  channels: [{ name: name === CLUB ? 'a-very-long-channel-name-too' : 'general', about: 'talk', home: true, can_delete: false, can_edit: true }, { name: 'side', about: '', can_delete: true, can_edit: true }, { name: 'lounge', about: '', kind: 'voice', can_delete: true, can_edit: true }]
});
const news = ['later', 'hello'].map((slug, i) => ({ id: slug, slug, title: slug, body: many(40, (n) => `line ${n}`).join('\n\n'), publishedAt: NOW - 9e6 - i }));

function answer(p, me) {
  if (/\/ghost(\/|$)/.test(p)) return undefined;
  if (p === '/api/me') return me ? { id: '00000000-0000-0000-0000-000000000001', name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : null;
  if (p === '/api/boards') return { boards, totals: { threads: 60, posts: 50, images: 0, archived: 6 }, at: NOW };
  const [, slug, rest] = p.match(/^\/api\/boards\/([^/]+)\/(.+)$/) || [];
  const board = boards.find((one) => one.slug === slug);
  if (board && rest === 'threads') return { board, threads: many(30, (i) => card(slug, i)), next: null };
  if (board && rest === 'archive') return { board, threads: many(3, (i) => card(slug, i + 40)), next: null };
  if (board && rest === 'threads/one') return { board, thread: { subject: 'thread 0', archived: false, closed: false, replies: 4, views: 9, posts: many(40, post), hasMoreAfter: false } };
  if (p === '/api/news') return { posts: news };
  if (p === '/api/feed') return { posts: [] };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  const club = p.match(/^\/api\/groups\/([^/]+)(\/.*)?$/);
  if (club && ['club', CLUB].includes(club[1])) return club[2] === undefined ? group(club[1]) : club[2] === '/messages' ? {} : club[2] === '/members' ? { members, next: null } : club[2] === '/pins' ? { pins: [] } : undefined;
  if (p.endsWith('/about-blocks')) return { cols: 16, pcols: 3, followers: 3, joined: null, avatar: me === 'mia' ? 7 : null, changed: false, socials: { layout: 'row', size: 'medium', links: [] }, blocks: [] };
  if (p.startsWith('/api/users/')) return { name: me, bio: '', verified: true, avatar: me === 'mia' ? 7 : null, presence: 'online', followers: 0, joined_at: '2026-01-01T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (p === '/api/groups' && me) return [group('club')];
  if (p === '/api/explore') return { yours: me ? [group('club')] : [], discover: [], groups_per_owner: 2 };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, me, width = 390, held = false, [shape, text] = LOOKS[0]) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...phone, viewport: { width, height: 760 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    ([shape, text]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      localStorage.setItem('settings.shape', JSON.stringify(shape));
      localStorage.setItem('settings.textSize', JSON.stringify(text));
    },
    [shape, text]
  );
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    if ((p === '/api/me' && me === undefined) || /\/slow(\/|$)/.test(p) || (held && p.startsWith('/api/boards'))) return undefined;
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
const visit = async (page, path, me, held = false) => {
  await page.goto(BASE + path);
  await page.locator((me === undefined && WAITS[path]) || (!held && PAGES[path]) || '#phone-you').first().waitFor({ state: 'attached' });
  await page.locator(`#phone-you ${PART[me].replace('#phone-you ', '')}`).waitFor();
  await page.evaluate(() => document.fonts.ready);
};
const scrollBarsOfAnIphone = (page) =>
  page.evaluate(() => {
    for (const sheet of document.styleSheets) for (let n = sheet.cssRules.length - 1; n >= 0; n -= 1) if (sheet.cssRules[n].cssText.includes('::-webkit-scrollbar')) sheet.deleteRule(n);
    return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  });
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
    const view = document.querySelector('#board-view');
    const at = box(plus);
    const hits = at && [[-4.5, 0], [0, -3.5], [38.5, 0], [0, 39.5]].every(([x, y]) => plus.contains(document.elementFromPoint(at.left + (x || 18), at.top + (y || 18))));
    return {
      you: JSON.stringify([box(you), box(you.querySelector('canvas, img, #user-drawer-open, [aria-hidden]'))]),
      left: you.getBoundingClientRect().left,
      buttons: document.querySelectorAll('#user-drawer-open').length,
      plus: at,
      view: box(view),
      search: box(document.querySelector('#board-search-open')),
      label: plus?.getAttribute('aria-label'),
      words: plus?.textContent,
      hits,
      name: box(name),
      cut: name && name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === 'ellipsis',
      line: bar && [you.querySelector('canvas, img') ?? you.querySelector('#user-drawer-open, [aria-hidden]'), bar.querySelector('svg'), name, plus, view].map(middle).filter((at) => at !== null),
      back: bar?.textContent,
      title: document.querySelector('#board-title')?.textContent,
      said: bar?.getAttribute('aria-label'),
      header: document.querySelector('header').textContent,
      over: [...you.closest('header').querySelectorAll('a, button, h1')]
        .filter((el) => !you.contains(el) && !el.closest('[inert], .invisible, [role=tablist], h1 > *') && !el.classList.contains('sr-only'))
        .filter((el) => el.getBoundingClientRect().right > you.getBoundingClientRect().left + 0.5)
        .map((el) => `${el.id || el.textContent} runs into the picture`)
        .join(', '),
      rule: box(document.querySelector('#phone-board-rule')),
      wide: document.documentElement.scrollWidth - innerWidth
    };
  });

const watch = (page) =>
  page.evaluate(() => {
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

const TESTS = {
  ...Object.fromEntries(
    WIDTHS.flatMap((width) =>
      [...Object.entries(WHO).map(([who, me]) => [who, me, LOOKS[0]]), ...LOOKS.slice(1).map((look) => ['signed in', 'ann', look])].map(([who, me, look]) => [
        `${width} wide, ${look.join(' ')}, ${who}: the same picture in the same place on every page`,
        async (start) => {
          const page = await start(me, width, false, look);
          let home;
          const moved = [];
          for (const path of Object.keys(PAGES)) {
            if (me === undefined && path === '/login') continue;
            await visit(page, path, me);
            if (path !== '/board/nope' && /^\/board\/[^/]+(\/(one|archive))?$/.test(path)) await page.locator('#phone-board-rule').waitFor();
            if (/one$/.test(path)) await page.locator('[data-post]').first().waitFor();
            if (path === '/news/hello') {
              await page.waitForURL(`${BASE}/news#hello`);
              await scrollBarsOfAnIphone(page);
              expect(await page.evaluate(() => scrollY > 400), `${path}: the page did not jump to its news`);
            }
            const now = await read(page);
            home ??= now.you;
            if (process.env.LIST) console.log(`${width} ${look.join(' ')} ${who} ${path}: ${now.you}`);
            if (now.you !== home) moved.push(`${path}: ${now.you}, at home ${home}`);
            if (now.buttons !== (me === undefined ? 0 : 1)) moved.push(`${path}: ${now.buttons} buttons open the account`);
            if (now.wide > 0) moved.push(`${path}: ${now.wide}px too wide`);
            if (now.over) moved.push(`${path}: ${now.over}`);
            if (look !== LOOKS[0] || path === '/board/nope') continue;
            const board = /^\/board\/[^/]+$/.test(path);
            expect(!!now.plus === board, `${path}: the + is ${now.plus ? 'there' : 'missing'}`);
            if (now.rule) expect(now.rule.left === 0 && now.rule.right === width, `${path}: the coloured line is ${JSON.stringify(now.rule)}`);
            if (board) {
              expect(now.label === 'new thread' && !now.words, `${path}: the + says ${now.label} ${now.words}`);
              expect(now.hits, `${path}: the + is smaller than 44px`);
              expect(now.view && now.plus.right - now.plus.left === 36 && now.plus.bottom - now.plus.top === 36 && now.plus.right === now.view.left - 8 && now.view.right - now.view.left === 36 && now.view.bottom - now.view.top === 36 && now.view.right === now.search.left - 8 && now.search.right === now.left - 4, `${path}: the + is at ${JSON.stringify(now.plus)}, the view button at ${JSON.stringify(now.view)}, the search at ${JSON.stringify(now.search)}`);
              expect(now.name.right <= now.plus.left, `${path}: the name runs into the +`);
            }
            if (now.line) {
              const slug = path.split('/')[2];
              const archive = path.endsWith('/archive');
              expect(now.line.length === (board ? 5 : archive ? 4 : 3) && now.line.every((at) => Math.abs(at - now.line[0]) < 0.3), `${path}: picture, arrow, name, + and view button are centred at ${now.line}`);
              expect(now.back === `/${slug}/${archive ? 'archive' : ''}`, `${path}: the header says ${now.back}`);
              expect(now.title === (/one$/.test(path) ? undefined : `/${slug}/`) && now.said.includes(`/${slug}/`), `${path}: the title is ${now.title}, the arrow ${now.said}`);
            }
            if (path.startsWith(`/board/${LONG}`)) expect(now.name.right <= now.left && (now.cut || width > 390), `${path}: the long name is not cut`);
            if (/one$/.test(path)) expect(!/\d+ re|view/.test(now.header) && !(await page.locator('#phone-thread-meta').count()), `the counts are still there: ${now.header}`);
          }
          expect(!moved.length, moved.join('\n  '));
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
        await watch(page);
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
  ...Object.fromEntries(
    ['ann', 'mia'].map((me) => [
      `home, group, profile and back: ${me === 'mia' ? 'an uploaded picture' : 'a drawn face'} is there in every frame and asked for once`,
      async (start) => {
        const page = await start(me);
        const asked = [];
        page.on('request', (one) => /\/avatar(\?|$)/.test(one.url()) && asked.push(one.url()));
        await visit(page, '/?view=groups', me);
        await page.waitForFunction(() => document.querySelector('#user-drawer-open img')?.complete ?? true);
        await page.locator('#home-page-2 a[href="/groups/club"]').first().waitFor();
        await page.route(/\/api\/(groups|explore)\/club(\?|$)/, async (route) => {
          await wait(400);
          await route.fallback();
        });
        await watch(page);
        await page.locator('#home-page-2 a[href="/groups/club"]').first().tap();
        await page.locator('#group-loading').waitFor({ state: 'attached' });
        await page.locator('#group-drawer-open:not([disabled])').waitFor();
        await page.locator('#user-drawer-open').tap();
        await page.waitForFunction(() => document.querySelector('#user-drawer')?.getBoundingClientRect().right <= innerWidth + 0.5);
        await page.locator('#user-drawer #you').tap();
        await page.locator('#about-edit:not([disabled])').waitFor();
        await page.locator('#phone-back').tap();
        await page.locator('#group-drawer-open:not([disabled])').waitFor();
        await page.locator('#home').tap();
        await page.locator('#home-page-2').waitFor();
        await wait(200);
        const { seen, frames } = await page.evaluate(() => ({ seen: [...window.seen], frames: window.frames }));
        expect(frames > 10 && seen.length === 1 && seen[0].endsWith('true'), `${frames} frames: ${seen.join(', ')}`);
        expect(asked.length === (me === 'mia' ? 1 : 0), `the picture was asked for ${asked.length} times: ${asked}`);
      }
    ])
  ),
  'a board, its archive and a thread load with one bone on the centre line': async (start) => {
    const page = await start('ann', 390, true);
    for (const path of ['/board/tech', '/board/tech/archive', '/board/tech/one']) {
      await visit(page, path, 'ann', true);
      const at = await page.evaluate(() => [...document.querySelectorAll('#user-drawer-open canvas, #phone-back svg, #phone-back .animate-pulse, #board-new-thread, #board-view')].map((el) => (el.getBoundingClientRect().top + el.getBoundingClientRect().bottom) / 2));
      expect(at.length === { '/board/tech': 5, '/board/tech/archive': 4, '/board/tech/one': 3 }[path] && at.every((one) => Math.abs(one - at[0]) < 0.3), `${path}: centred at ${at}`);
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
            await run(async (me, width, held, look) => {
              const page = await open(browser, me, width, held, look);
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
