const playwright = require('./browser');
const { adminSite } = require('./admin-site');

const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const MINUTE = 60000;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const upload = (n, over = {}) => ({ id: uuid(n), kind: 'image', createdAt: NOW - n * 47 * MINUTE, board: 'tech', thread: 'made-up', post: 300 - n, removed: false, poster: null, bytes: 60000 + n * 41000, name: null, ...over });
const ODD = {
  2: { kind: 'video', poster: uuid(902), bytes: 7_400_000, name: 'waves.mp4' },
  4: { kind: 'audio', bytes: 212_000 },
  5: { kind: 'pdf', bytes: 1_258_291, name: 'a-very-long-name-of-a-made-up-plan.pdf' },
  6: { kind: 'text', bytes: 900, name: 'notes.txt' },
  7: { board: null, thread: null, post: null },
  8: { bytes: null },
  9: { removed: true }
};
const FIRST = many(36, (i) => upload(i + 1, ODD[i + 1]));
const SECOND = many(5, (i) => upload(i + 41));
const WEB_PAGE = { status: 200, contentType: 'text/html', body: '<!doctype html><title>wi-fi</title><h1>sign in</h1>' };
const TALL = { text: 'a few made-up words in a post' };
const post = (id) => ({ id, anon: 'a1', text: TALL.text, author: null, at: NOW - id * MINUTE, images: id % 9 ? [] : [uuid(id)], audio: false, file: null });
const POSTS = [many(100, (i) => post(i + 120)), many(90, (i) => post(i + 220))];
const thread = { slug: 'made-up', subject: 'a made-up thread', replies: 189, images: 9, bumpedAt: NOW, createdAt: NOW - 9e6, sticky: false, locked: false, sunk: false, archivedAt: null, archiveReason: null };
const board = { slug: 'tech', title: 'technology', category: 'main', hue: 210, slots: 100, bumpLimit: 300, postMax: 500, strictSfw: false, autoArchive: true, siteModsOnly: false, description: '', belong: '', dont: '', note: '', threads: 1, position: 0, archivedAt: null };

const COVER = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="21"><linearGradient id="a" x2="1" y2="1"><stop stop-color="#4661c8"/><stop offset="1" stop-color="#c8ab57"/></linearGradient><rect width="32" height="21" fill="url(#a)"/></svg>').toString('base64')}`;

const drawing = (id) => {
  const n = Number(id.slice(-4));
  const [w, h] = [[900, 600], [600, 900], [800, 800]][n % 3];
  const hue = (n * 47) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="hsl(${hue} 45% ${n % 4 ? 35 : 88}%)"/><circle cx="${w * 0.7}" cy="${h * 0.3}" r="120" fill="hsl(${hue + 40} 70% 65%)"/><path d="M0 ${h} L${w * 0.35} ${h * 0.45} L${w * 0.6} ${h * 0.8} L${w * 0.75} ${h * 0.6} L${w} ${h}Z" fill="hsl(${hue + 160} 35% 25%)"/></svg>`;
};

function answer(url, state) {
  const p = url.pathname.replace('/api/boards-admin/', '');
  const page = Number(url.searchParams.get('page') || 0);
  if (url.pathname === '/api/me') return { user: 'made-up', github: null, editing: 'on', standalone: true, account: null, level: 'edit', manager: false };
  if (p === 'boards') return { boards: [board] };
  if (p === 'board-uploads' && state.covered) return { rows: FIRST.map((one) => (state.covered.includes(one.poster ?? one.id) ? { ...one, cover: COVER } : one)), page, more: false };
  if (p === 'board-uploads') return state.rows ? { rows: state.rows, page, more: false } : { rows: page ? SECOND : FIRST, page, more: page === 0 };
  if (p === 'boards/tech/threads') return { rows: [thread], page, more: false };
  if (p === 'boards/tech/threads/made-up/posts' && state.covered) return { rows: (POSTS[page] ?? []).map((one) => ({ ...one, covers: Object.fromEntries(one.images.filter((id) => state.covered.includes(id)).map((id) => [id, COVER])) })), page, more: page === 0 };
  if (p === 'boards/tech/threads/made-up/posts') return { rows: (POSTS[page] ?? []).map((one) => (state.marks ? { ...one, removedImages: one.images.filter((id) => state.marks.includes(id)) } : one)), page, more: page === 0 };
  return undefined;
}

async function open(browser, site, { width = 1440, state = {}, theme = 'dark' } = {}) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...(width < 768 ? phone : {}), viewport: { width, height: width < 768 ? 760 : 900 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((name) => localStorage.setItem('admin.theme', name), theme);
  state.asked = [];
  state.pictures = [];
  const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  await context.route((url) => url.origin !== site.url, async (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.match(/^\/api\/chat-images\/([0-9a-f-]{36})$/)?.[1];
    if (!id) return route.fulfill({ status: 404, body: '' });
    state.pictures.push(`${id}${url.search}`);
    if (state.away?.includes(id)) return route.fulfill({ status: 410, body: '' });
    if (state.noSmall && url.search.includes('thumb')) return route.fulfill({ status: 502, body: '' });
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: drawing(id) }).catch(() => undefined);
  });
  await context.route(`${site.url}/api/**`, async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    state.asked.push(`${method} ${url.pathname.replace('/api/boards-admin/', '')}${url.search}`);
    if (method === 'POST') return route.fulfill(state.posted ?? { status: 204 });
    if (url.pathname.endsWith('/board-uploads')) {
      if (state.hold) await state.hold;
      if (state.broken) return json(route, 500, { error: 'storage is away' });
    }
    const body = answer(url, state);
    return json(route, body === undefined ? 404 : 200, body ?? { error: 'none' });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(`${site.url}/uploads`);
  if (!state.hold) await page.locator('#uploads li, #uploads-error, p:text-is("no uploads")').first().waitFor();
  return page;
}

const card = (page, n) => page.locator(`#upload-${uuid(n)}`);
const shot = async (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const boxes = (page) => page.evaluate(() => [...document.querySelectorAll('#uploads > li')].map((li) => { const r = li.getBoundingClientRect(); return [r.x, r.y + window.scrollY, r.width, r.height].map((v) => Math.round(v * 10) / 10); }));
const inFirstRow = (all) => all.filter((one) => one[1] === all[0][1]).length;
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const tip = (page) => page.evaluate(() => [...document.querySelectorAll('[role=tooltip]')].filter((t) => t.matches(':popover-open')).map((t) => t.textContent));
const drawn = (page) => page.waitForFunction(() => [...document.querySelectorAll('#uploads img')].filter((img) => img.getBoundingClientRect().top < window.innerHeight).every((img) => img.complete && img.naturalWidth));

const landsOn = async (page, n) => {
  const row = page.locator(`#post-${n}`);
  await row.waitFor();
  await page.waitForFunction((id) => {
    const at = document.getElementById(id).getBoundingClientRect();
    const pane = document.querySelector('#thread-panel-posts')?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    return at.top >= pane.top && at.bottom <= pane.bottom;
  }, `post-${n}`);
  const colours = await page.evaluate((id) => [id, `post-${Number(id.slice(5)) - 1}`].map((one) => getComputedStyle(document.getElementById(one)).backgroundColor), `post-${n}`);
  expect(colours[0] !== colours[1], 'the post is not marked');
};

const TESTS = {
  'the cards stand in a grid, all of one size': async (open) => {
    for (const [width, least, most] of [[1440, 5, 6], [1024, 3, 5], [390, 2, 2]]) {
      const page = await open({ width });
      await drawn(page);
      const all = await boxes(page);
      const row = inFirstRow(all);
      expect(row >= least && row <= most, `${row} in a row at ${width}`);
      expect(all.length === 36 && all.every((one) => Math.abs(one[2] - all[0][2]) < 0.2 && one[3] === all[0][3]), `sizes at ${width}: ${JSON.stringify(all.slice(0, 8))}`);
      expect(await fits(page), `wider than the window at ${width}`);
      await shot(page, `grid-${width}`);
    }
  },
  'a card shows a small copy, how long ago and the size': async (open) => {
    const state = {};
    const page = await open({ state });
    await drawn(page);
    const words = (n) => card(page, n).evaluate((li) => [...li.lastElementChild.children].flatMap((one) => one.getAttribute('role') === 'tooltip' ? [] : one.className === 'contents' ? [one.firstElementChild.textContent] : [one.textContent]));
    expect((await words(1)).join('|') === '47m ago|99 KB', (await words(1)).join('|'));
    expect((await words(2)).join('|') === '2h ago|7.1 MB', (await words(2)).join('|'));
    expect((await words(6)).join('|') === '5h ago|1 KB', (await words(6)).join('|'));
    expect((await words(8)).join('|') === '6h ago|', `an unknown size: ${(await words(8)).join('|')}`);
    expect(state.pictures.length && state.pictures.every((one) => one.endsWith('?thumb=320')), `asked for ${state.pictures.slice(0, 3)}`);
    await card(page, 1).getByText('47m ago').hover();
    expect((await tip(page)).join().includes(String(new Date(NOW - 47 * MINUTE).getFullYear())), `tooltip ${await tip(page)}`);
  },
  'the icons say the whole thing': async (open) => {
    const page = await open();
    for (const [part, word] of [['go', 'go to /tech/ >>299'], ['take-down', 'take down']]) {
      const icon = page.locator(`#upload-${part}-${uuid(1)}`);
      expect((await icon.getAttribute('aria-label')) === word, `${part} is named ${await icon.getAttribute('aria-label')}`);
      await icon.hover();
      expect((await tip(page)).join() === word, `${part} says ${await tip(page)}`);
      await drawn(page);
      await shot(page, `tip-${part}`);
    }
  },
  'sounds, files, a video and an unposted upload': async (open) => {
    const page = await open();
    const text = (n) => card(page, n).locator('> div').first().innerText();
    expect(await card(page, 2).locator('img[src*="000000000902"]').count() === 1 && (await card(page, 2).locator('svg').count()) === 3, 'the video has no poster with a play sign');
    for (const [n, want] of [[4, 'audio'], [5, 'pdf'], [6, 'text']]) expect((await text(n)).includes(want), `${want}: ${await text(n)}`);
    expect((await text(5)).includes('a-very-long-name') && (await text(6)).includes('notes.txt'), 'a file has no name');
    expect((await text(7)).includes('unposted') && !(await card(page, 7).locator('a').count()) && (await card(page, 7).locator('button').count()) === 1, 'the unposted one');
    expect((await text(9)).includes('taken down') && !(await card(page, 9).locator('button, img:not([data-removed-tile] img)').count()) && (await card(page, 9).locator('a').count()) === 2, 'the one taken down before');
  },
  'a take down asks first and moves nothing': async (open) => {
    for (const width of [1440, 390]) {
      const state = {};
      const page = await open({ width, state });
      await drawn(page);
      const before = await boxes(page);
      const asked = state.asked.length;
      await page.locator(`#upload-take-down-${uuid(3)}`).click();
      await page.getByText('take down image in /tech/ >>297?').waitFor();
      expect(state.asked.length === asked, 'it did not ask first');
      await page.locator('#upload-ask-no').click();
      await page.locator(`#upload-take-down-${uuid(3)}`).click();
      await page.locator('#upload-ask-yes').click();
      await card(page, 3).getByText('taken down').waitFor();
      await page.locator('#upload-ask').waitFor({ state: 'hidden' });
      expect(state.asked.slice(asked).join() === `POST board-uploads/${uuid(3)}/take-down`, state.asked.slice(asked).join());
      expect(!(await card(page, 3).locator('button, img:not([data-removed-tile] img)').count()), 'it still has its picture or its button');
      expect(JSON.stringify(await boxes(page)) === JSON.stringify(before), 'the cards moved');
      await page.mouse.move(2, 2);
      await shot(page, `taken-down-${width}`);
      await page.locator('#uploads-more').click();
      await card(page, 41).waitFor();
      expect(await card(page, 3).getByText('taken down').count() === 1, 'more cards bring it back');
    }
  },
  'a take down answered by a web page or by nothing is not done': async (open) => {
    for (const width of [1440, 390]) {
      for (const posted of [WEB_PAGE, { status: 200, body: '' }]) {
        const state = { posted };
        const page = await open({ width, state });
        await drawn(page);
        const tile = () =>
          card(page, 3).evaluate((li) => {
            const copy = li.cloneNode(true);
            copy.querySelectorAll('[role=tooltip]').forEach((tip) => tip.remove());
            return copy.outerHTML;
          });
        const before = await tile();
        await page.locator(`#upload-take-down-${uuid(3)}`).click();
        await page.locator('#upload-ask-yes').click();
        await page.waitForFunction((id) => document.querySelector('#upload-ask').innerText.includes('admin is not answering') || document.querySelector(`#upload-${id} [data-removed-tile]`), uuid(3));
        expect(!(await card(page, 3).locator('[data-removed-tile]').count()), `${width}: the tile says taken down`);
        expect(await page.locator('#upload-ask').getByText('admin is not answering').isVisible(), `${width}: nothing is told`);
        expect((await tile()) === before, `${width}: the tile changed`);
        await shot(page, `take-down-unanswered-${width}`);
        state.posted = undefined;
        await page.locator('#upload-ask-yes').click();
        await card(page, 3).getByText('taken down').waitFor();
      }
    }
  },
  'go to and the picture land on the post': async (open) => {
    for (const [width, press] of [[1440, 'go'], [1440, 'picture'], [390, 'go'], [390, 'picture']]) {
      const page = await open({ width });
      if (press === 'go') await page.locator(`#upload-go-${uuid(1)}`).click();
      else await card(page, 1).locator('> div').first().click({ position: { x: 40, y: 120 } });
      await landsOn(page, 299);
      expect(new URL(page.url()).pathname === '/boards/tech/made-up', page.url());
      await shot(page, `landed-${press}-${width}`);
    }
  },
  'the posts of a thread show the tile for a picture taken down': async (open) => {
    for (const width of [1440, 390]) {
      for (const marks of [[uuid(297)], null]) {
        const page = await open({ width, state: { marks, away: [uuid(297), uuid(288)] } });
        await page.locator(`#upload-go-${uuid(1)}`).click();
        await landsOn(page, 299);
        for (const n of [297, 288, 279]) await page.locator(`#post-${n}`).scrollIntoViewIfNeeded();
        await page.locator('#post-279 img').waitFor();
        const tiles = async (n) => [await page.locator(`#post-${n} [data-removed-tile]`).count(), await page.locator(`#post-${n} [data-broken-tile]`).count()].join();
        await page.locator('#post-297 [data-removed-tile]').waitFor();
        await page.locator(`#post-288 ${marks ? '[data-broken-tile]' : '[data-removed-tile]'}`).waitFor();
        const seen = [await tiles(297), await tiles(288), await tiles(279)].join(' ');
        expect(seen === (marks ? '1,0 0,1 0,0' : '1,0 1,0 0,0'), `${width} ${marks ? 'with' : 'without'} marks: ${seen}`);
        await page.locator('#post-297').scrollIntoViewIfNeeded();
        await shot(page, `thread-${marks ? 'marks' : 'old'}-${width}`);
      }
    }
  },
  'an nsfw picture is asked for only after a press': async (open) => {
    for (const width of [1440, 390]) {
      const [still, film, inPost] = [uuid(1), uuid(902), uuid(297)];
      const state = { covered: [still, film, inPost] };
      const page = await open({ width, state });
      const asked = (id) => state.pictures.filter((one) => one.startsWith(id));
      await card(page, 1).locator('[data-nsfw-cover]').waitFor();
      await card(page, 2).locator('[data-nsfw-cover]').waitFor();
      await drawn(page);
      await wait(400);
      expect([still, film, inPost].every((id) => !asked(id).length), `asked for a covered picture at ${width}: ${state.pictures}`);
      const was = JSON.stringify(await boxes(page));
      await shot(page, `uploads-nsfw-${width}`);
      await card(page, 1).getByRole('button', { name: 'show nsfw picture' }).click();
      await card(page, 1).locator('img[src$="?show=1"]').waitFor();
      expect(JSON.stringify(await boxes(page)) === was, `a press moved the cards at ${width}`);
      expect(asked(still).every((one) => one.endsWith('?show=1')) && !asked(film).length, `after the press at ${width}: ${state.pictures}`);
      await page.locator(`#upload-go-${still}`).click();
      await landsOn(page, 299);
      await page.locator('#post-297').scrollIntoViewIfNeeded();
      await page.locator('#post-297 [data-nsfw-cover]').waitFor();
      await wait(400);
      expect(!asked(inPost).length, `a post asked for a covered picture at ${width}`);
      await shot(page, `posts-nsfw-${width}`);
      await page.locator('#post-297').getByRole('button', { name: 'show nsfw picture' }).click();
      await page.locator('#post-297 img[src$="?show=1"]').waitFor();
      for (const end = Date.now() + 8000; !asked(inPost).length && Date.now() < end; ) await wait(50);
      expect(asked(inPost).length > 0 && asked(inPost).every((one) => one.endsWith('?show=1')), `the press did nothing at ${width}`);
    }
  },
  'a phone names the place and has room for a finger': async (open) => {
    const page = await open({ width: 390 });
    await drawn(page);
    expect(await card(page, 1).getByText('/tech/ >>299', { exact: true }).isVisible(), 'no board and number');
    const sizes = await page.evaluate(() => [...document.querySelectorAll('#uploads [id^=upload-go-], #uploads [id^=upload-take-down-]')].map((one) => one.getBoundingClientRect()).map((r) => Math.min(r.width, r.height)));
    expect(sizes.length > 50 && Math.min(...sizes) >= 36, `press size ${Math.min(...sizes)}`);
    const wide = await open();
    expect(!(await card(wide, 1).getByText('/tech/ >>299', { exact: true }).isVisible()), 'a computer shows the place twice');
  },
  'waiting, nothing and a failure': async (open) => {
    for (const width of [1440, 390]) {
      let go;
      const page = await open({ width, state: { hold: new Promise((done) => (go = done)) } });
      const size = (at) => page.locator(at).first().evaluate((li) => { const r = li.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(); });
      await page.locator('#uploads-loading li').first().waitFor();
      const waiting = await size('#uploads-loading li');
      await shot(page, `waiting-${width}`);
      go();
      await page.locator('#uploads li').first().waitFor();
      expect((await size('#uploads li')) === waiting, `the waiting card is ${waiting}, the real one ${await size('#uploads li')}`);
    }
    const none = await open({ state: { rows: [] } });
    expect(await none.getByText('no uploads').isVisible(), 'nothing is not said');
    const state = { broken: true };
    const failed = await open({ state });
    await failed.locator('#uploads-error').waitFor();
    state.broken = false;
    await failed.locator('#uploads-error-retry').click();
    await card(failed, 1).waitFor();
  },
  'without a small copy the picture itself comes': async (open) => {
    const state = { noSmall: true };
    const page = await open({ state });
    await card(page, 1).locator('img[src$="?show=1"]').waitFor();
    await drawn(page);
  }
};

(async () => {
  const site = await adminSite();
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    for (const [name, run] of Object.entries(TESTS).filter(([one]) => ONLY.test(one))) {
      const pages = [];
      try {
        await run(async (options) => {
          const page = await open(browser, site, options);
          pages.push(page);
          return page;
        });
        const errors = pages.flatMap((page) => page.errors);
        expect(!errors.length, errors.join(' / '));
        console.log(`PASS  ${engine}: ${name}`);
      } catch (e) {
        failed += 1;
        console.log(`FAIL  ${engine}: ${name}  ${e.message}`);
      }
      await Promise.all(pages.map((page) => page.context().close()));
    }
    await browser.close();
  }
  site.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
