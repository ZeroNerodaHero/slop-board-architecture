const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { chromium, webkit } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const NARROW = { chromium: 768, webkit: process.platform === 'darwin' ? 768 : 774 };
const NOW = Date.now();
const HOUR = 3600e3;
const SUBJECTS = ['a fan that is quiet', 'what did you eat', 'pictures of your desk', 'old laptop thread', 'prompts that work'];
const WORDS = ['the one i have hums at night', 'rice and eggs again', 'here is mine', 'post a link', 'short ones are better', 'still runs after ten years', 'try a bigger one', 'it drew this for me'];
const SLUGS = ['tech', 'random', 'ai'];
const BOARDS = SLUGS.map((slug, i) => ({ slug, title: slug, hue: 40 + i * 110, slots: 100, threads: 1, posts: 40, images: 9, archived: 0, postMax: 2000, category: 'other' }));
const image = (id) => ({ id, src: `/api/chat-images/${id}` });
const film = { kind: 'video', name: 'clip.mp4', size: 5e6, src: '/api/chat-videos/film', poster: '/api/chat-images/still' };
const postOf = (id, more = {}) => ({ postId: id, board: SLUGS[id % 3], slug: `t${id % 5}`, subject: SUBJECTS[id % 5], kind: 'reply', text: WORDS[id % 8], images: [], audio: null, file: null, reply: null, at: NOW - (41 - id) * HOUR, closed: false, sunk: false, ...more });
const ALL = 120;
const PAGE = 48;
const NEWEST = 400;
const mediaOf = (n) => (n % 7 === 2 ? { file: film } : n % 7 === 5 ? { file: { ...film, src: `/api/chat-videos/bare${n}`, poster: null } } : { images: [image(`p${n}`)] });
const MEDIA = Array.from({ length: ALL }, (_, n) => postOf(NEWEST - n * 2, { at: NOW - (n + 1) * HOUR, ...mediaOf(n) }));
const FEED = Array.from({ length: 40 }, (_, n) => MEDIA.find((post) => post.postId === NEWEST - n) || postOf(NEWEST - n, { at: NOW - (n + 1) * HOUR }));
const NEWS = [['phone home redesign', 'bulletin first on phones', 2], ['hello ppl', 'the site is open', 9]].map(([title, body, days], i) => ({ id: `n${i}`, slug: `n${i}`, title, body, href: null, publishedAt: NOW - days * 24 * HOUR }));
const drawing = (name) => {
  const hue = (name.charCodeAt(name.lastIndexOf('/') + 1) * 67) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="100%" height="100%" fill="hsl(${hue} 45% 35%)"/><circle cx="35%" cy="30%" r="10%" fill="hsl(${(hue + 90) % 360} 75% 65%)"/><path d="M0 160 90 70l50 45 35-30 65 75z" fill="hsl(${hue} 50% 20%)"/></svg>`;
};
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`);
};
async function open(browser, { width = 1440, height = 900, theme = 'yotsuba', shape = 'block', media = MEDIA, feed = FEED, before, path = '/', still = true, ...extra } = {}) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce', ...extra });
  await context.addInitScript(
    ({ theme, shape, now, before, still }) => {
      delete window.SharedWorker;
      if (still) {
        const real = Date;
        window.Date = class extends real {
          constructor(...args) {
            super(...(args.length ? args : [now + (window.later || 0)]));
          }
          static now() {
            return now + (window.later || 0);
          }
        };
        let seed = 7;
        Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      }
      localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: theme }));
      localStorage.setItem('settings.shape', JSON.stringify(shape));
      for (const [key, value] of Object.entries(before || {})) localStorage.setItem(key, value);
    },
    { theme, shape, now: NOW, before, still }
  );
  const sockets = [];
  await context.routeWebSocket(/.*/, (ws) => {
    sockets.push(ws);
    ws.onMessage((data) => {
      const frame = JSON.parse(data);
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
    ws.send(JSON.stringify({ type: 'ready' }));
  });
  const state = { media, wait: null, broken: false, brokenNext: false };
  const asked = [];
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    asked.push(p + search);
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (p === '/api/feed' && search.includes('with=pictures')) {
      const query = new URLSearchParams(search);
      const page = () => {
        const all = state.media.filter((post) => post.postId < Number(query.get('before') ?? Infinity));
        const posts = all.slice(0, Number(query.get('limit') ?? 18));
        return json({ posts, next: all.length > posts.length ? posts.at(-1).postId : null });
      };
      if (state.wait) await state.wait;
      return state.broken || (state.brokenNext && query.has('before')) ? json({ error: 'down' }, 503) : page();
    }
    if (p === '/api/feed') return json({ posts: feed });
    if (p === '/api/boards') return json({ boards: BOARDS, totals: BOARDS[0], at: 1 });
    if (p === '/api/board-threads') return json({ boards: SLUGS.map((slug) => ({ slug, threads: [], next: null })) });
    if (p.startsWith('/api/chat-images/')) {
      if (p.includes('held')) return json({ error: 'sensitive' }, 409);
      return route.fulfill({ contentType: 'image/svg+xml', body: drawing(p) }).catch(() => {});
    }
    if (p === '/api/news') return json({ posts: NEWS });
    if (p === '/api/groups/trending') return json({ updated_at: 1, groups: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/me') return json({ error: 'not logged in' }, 401);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const phone = width < 768;
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector(`${phone ? '[data-post]' : '#home-feed a'}, #home-feed li[aria-hidden], #home-boards-new-list li`, { state: 'attached' });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const send = (frame) => sockets.forEach((ws) => ws.send(JSON.stringify(frame)));
  const live = (id, more) => send({ type: 'board_feed', ...postOf(id, more) });
  const gone = (id) => send({ type: 'board_post_removed', board: postOf(id).board, slug: postOf(id).slug, postId: id });
  const pages = () => asked.filter((url) => url.includes('with=pictures'));
  return { context, page, asked, pages, live, gone, state, phone };
}
const TAB = '#home-media-title';
const posts = (phone) => (phone ? '#home-boards-new' : '#new-title');
const look = (page) =>
  page.evaluate(() => {
    const box = (el) => el && (({ left, top, right, bottom }) => [left, top, right, bottom].map((n) => Math.round(n * 100) / 100))(el.getBoundingClientRect());
    const get = (at) => document.querySelector(at);
    const gallery = get('#home-gallery');
    const first = get('#new-title, #home-boards-new');
    const mark = first?.firstElementChild;
    return {
      tabs: [box(first), box(get('#home-media-title'))],
      on: [...document.querySelectorAll('#new-title, #home-boards-new, #home-media-title')].filter((tab) => tab.getAttribute('aria-selected') === 'true').map((tab) => tab.textContent).join(),
      box: box(get('#home-feed, #home-boards-new-panel, #home-gallery')),
      news: box(get('#home-news')),
      map: box(get('#home-boards-map')),
      tiles: gallery ? [...gallery.querySelectorAll('a')].map((a) => ({ post: Number(a.hash.slice(2)), play: !!a.querySelector('[data-play-mark]'), picture: !!a.querySelector('img'), box: box(a) })) : [],
      bones: gallery ? [...gallery.querySelectorAll('[aria-busy] > *')].map(box) : [],
      words: gallery && gallery.querySelectorAll('a').length === 0 ? gallery.innerText.trim() : '',
      top: gallery?.scrollTop ?? null,
      bar: gallery ? gallery.offsetWidth - gallery.clientWidth : 0,
      mark: mark && { name: mark.getAttribute('aria-label'), bars: getComputedStyle(mark).backgroundImage !== 'none', size: [mark.offsetWidth, mark.offsetHeight] },
      title: first?.textContent,
      line: first && getComputedStyle(first).borderBottomColor,
      focus: document.activeElement?.id || document.activeElement?.hash || '',
      panel: get('[aria-selected=true]#new-title, [aria-selected=true]#home-boards-new, [aria-selected=true]#home-media-title')?.getAttribute('aria-controls'),
      wide: document.documentElement.scrollWidth <= document.documentElement.clientWidth
    };
  });
const until = async (page, good, what) => {
  let now;
  for (const end = Date.now() + 8000; Date.now() < end; await page.waitForTimeout(50)) if (good((now = await look(page)))) return now;
  throw new Error(`${what}: ${JSON.stringify({ ...now, tiles: now.tiles.slice(0, 3), bones: now.bones.length })}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const places = ({ tabs, box, news, map }) => [tabs, box, news, map];
const scrollTo = (page, top) => page.evaluate((top) => (document.querySelector('#home-gallery').scrollTop = top), top);
const shot = async (page, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const PHONE = { width: 390, height: 844, hasTouch: true, path: '/?view=boards' };
const SIZES = (engine) => [{}, { width: NARROW[engine], height: 900 }, PHONE, { ...PHONE, width: 667, height: 375 }];

async function sizes(browser, engine) {
  for (const size of SIZES(engine)) {
    for (const shape of ['block', 'soft', 'bubble']) {
      const { context, page, phone, pages } = await open(browser, { ...size, shape, theme: shape === 'bubble' ? 'dark' : 'yotsuba' });
      const at = `${engine} ${size.width ?? 1440} ${shape}`;
      const before = await look(page);
      check(`${at}: starts on new posts, no media asked`, before.on === 'new posts' && pages().length === 0 && before.tiles.length === 0, before.on);
      const [[left], [, , right]] = before.tabs;
      check(`${at}: a tab at each end`, Math.abs(left - before.box[0]) < 0.6 && Math.abs(right - before.box[2]) < 0.6, JSON.stringify([before.tabs, before.box]));
      await page.locator(TAB).click();
      const after = await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
      check(`${at}: switching moves nothing`, same(places(before), places(after)) && after.wide && after.bar === 0, JSON.stringify([places(before), places(after)]));
      const wide = !phone && size.width === undefined;
      const cols = after.tiles.filter(({ box }) => box[1] === after.tiles[0].box[1]).length;
      const [l, t, r, b] = after.tiles[0].box;
      check(`${at}: the columns, the shape and the gaps`, cols === (wide ? 6 : 4) && Math.abs((r - l) / (b - t) - (phone ? 4 / 3 : 3 / 2)) < 0.02 && Math.abs(after.tiles[1].box[0] - r - 4) < 0.1 && Math.abs(after.tiles.at(cols).box[1] - b - 4) < 0.1, `${cols} ${r - l}x${b - t}`);
      if (!size.width) check(`${at}: three and a half rows show`, Math.abs((after.box[3] - after.box[1]) / (b - t + 4) - 3.5) < 0.2, `${(after.box[3] - after.box[1]) / (b - t + 4)}`);
      check(`${at}: newest first, videos with a mark`, after.tiles.every(({ post, play }, i) => post === MEDIA[i].postId && play === !!MEDIA[i].file), after.tiles.map(({ post }) => post).join());
      await shot(page, `${engine}-${size.width ?? 1440}x${size.height ?? 900}-${shape}-media`);
      if (!phone) {
        await page.locator('#home-gallery a').nth(1).hover();
        await page.waitForTimeout(300);
        const lit = await page.locator('#home-gallery a').nth(1).evaluate((tile) => [...[...tile.children].slice(-2).map((one) => (getComputedStyle(one).display === 'none' ? 'none' : getComputedStyle(one).opacity)), tile.getAttribute('aria-label')].join());
        check(`${at}: the mouse on a tile shows the border${wide ? ' and the caption' : ' alone'}, and it has a name`, lit === `${wide ? 1 : 'none'},1,image in /${MEDIA[1].board}/ ${MEDIA[1].subject}`, lit);
        await page.mouse.move(700, 250);
      }
      await page.locator(posts(phone)).click();
      const again = await until(page, ({ on }) => on === 'new posts', 'the list');
      check(`${at}: and back`, same(places(before), places(again)));
      await context.close();
    }
  }
}
async function keys(browser, engine) {
  for (const size of [{}, PHONE]) {
    const { context, page, phone } = await open(browser, size);
    const at = `${engine} ${size.width ?? 1440}`;
    const [first, last] = [posts(phone).slice(1), TAB.slice(1)];
    await page.locator(`#${first}`).focus();
    const steps = [];
    for (const [key, id] of [['ArrowRight', last], ['ArrowRight', first], ['ArrowLeft', last], ['Home', first], ['End', last]]) {
      await page.keyboard.press(key);
      const now = await look(page);
      steps.push(now.focus === id && now.on === (id === last ? 'media' : 'new posts') && (await page.locator(`#${now.panel}`).getAttribute('role')) === 'tabpanel');
    }
    check(`${at}: arrows, home and end pick a tab`, steps.every(Boolean), steps.join());
    await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
    const ring = await page.locator(TAB).evaluate((el) => getComputedStyle(el).outlineStyle);
    check(`${at}: the focus shows`, ring === 'solid', ring);
    await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab');
    const { focus } = await look(page);
    check(`${at}: tab goes into the pictures`, focus === `#p${NEWEST}`, focus);
    const lit = await page.evaluate(async () => {
      await new Promise((done) => setTimeout(done, 250));
      const [caption, border] = [...document.activeElement.children].slice(-2);
      return [getComputedStyle(caption).display === 'none' ? 'none' : getComputedStyle(caption).opacity, getComputedStyle(border).opacity, caption.innerText.replace(/\s+/g, ' ')];
    });
    check(`${at}: focus shows the border${phone ? '' : ' and the caption'}`, lit[1] === '1' && (phone ? lit[0] === 'none' : lit[0] === '1' && lit[2].includes(MEDIA[0].subject) && lit[2].includes('1h')), lit.join(' '));
    await context.close();
  }
}
async function asks(browser, engine) {
  for (const size of [{}, PHONE]) {
    const { context, page, pages, asked, phone } = await open(browser, size);
    const at = `${engine} ${size.width ?? 1440}`;
    await page.waitForTimeout(700);
    check(`${at}: home alone asks for no media`, pages().length === 0);
    if (!phone) {
      await page.locator(TAB).hover();
      await page.waitForTimeout(400);
      check(`${at}: the pointer over the tab asks once, and for no picture`, pages().length === 1 && (await look(page)).on === 'new posts', pages().join());
    }
    await page.locator(TAB).click();
    await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
    await page.waitForTimeout(300);
    check(`${at}: opening it is one ask`, pages().length === 1, pages().join());
    await scrollTo(page, 100000);
    await until(page, ({ tiles }) => tiles.length === PAGE * 2, 'the second page');
    const now = await look(page);
    check(`${at}: far tiles wait for the reader`, now.tiles.at(-1).picture === false || now.tiles.slice(-4).every(({ picture, post }) => picture || !MEDIA.find((one) => one.postId === post).images.length), '');
    await scrollTo(page, 100000);
    const all = await until(page, ({ tiles }) => tiles.length === ALL, 'the last page');
    check(`${at}: every one once, in order`, same(all.tiles.map(({ post }) => post), MEDIA.map(({ postId }) => postId)));
    await scrollTo(page, 100000);
    await page.waitForTimeout(400);
    check(`${at}: the end is quiet`, pages().length === 3 && (await look(page)).tiles.length === ALL, pages().join());
    const big = asked.filter((url) => /chat-images\/[^?]*$/.test(url));
    check(`${at}: small copies only`, big.length === 0, big.join());
    await context.close();
  }
}
async function living(browser, engine) {
  for (const size of [{}, PHONE]) {
    const { context, page, live, gone, phone, state } = await open(browser, { ...size, still: false });
    const at = `${engine} ${size.width ?? 1440}`;
    await page.locator(TAB).click();
    await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
    await page.mouse.move(size.width ? 200 : 700, size.width ? 5 : 250);
    live(501, { images: [image('new')] });
    await until(page, ({ tiles }) => tiles[0].post === 501, 'the new one');
    check(`${at}: a new one comes in at the front`, true);
    gone(501);
    await until(page, ({ tiles }) => tiles[0].post === NEWEST, 'the removed one left');
    check(`${at}: a removed post takes its picture along`, true);
    await scrollTo(page, 90);
    await page.waitForTimeout(200);
    const was = await look(page);
    live(503, { images: [image('later')] });
    await page.waitForTimeout(500);
    const now = await look(page);
    check(`${at}: nothing moves under somebody who scrolled`, now.top === 90 && same(was.tiles.map(({ post, box }) => [post, box]).slice(0, 24), now.tiles.map(({ post, box }) => [post, box]).slice(0, 24)), `${now.tiles[0].post}`);
    await scrollTo(page, 0);
    await until(page, ({ tiles }) => tiles[0].post === 503, 'it comes at the top');
    check(`${at}: it is there at the top`, true);
    if (!phone) {
      await page.locator('#home-gallery a').nth(8).hover();
      const held = await until(page, ({ mark }) => mark.bars, 'the red bars');
      live(505, { images: [image('held')] });
      await page.waitForTimeout(400);
      const still = await look(page);
      check(`${at}: the gallery holds the feed`, still.tiles[0].post === 503 && held.title === 'new posts' && held.mark.name === 'paused' && same(held.mark.size, [8, 8]) && same(held.tabs, was.tabs), JSON.stringify([held.title, held.mark]));
      const caption = await page.evaluate(async () => {
        await new Promise((done) => setTimeout(done, 250));
        const tile = document.querySelector('#home-gallery a:hover');
        return [...tile.children].slice(-2).map((one) => getComputedStyle(one).opacity).join() + ` ${document.querySelectorAll('[data-preview]').length}`;
      });
      check(`${at}: hover shows the border and the caption, no card`, caption === '1,1 0', caption);
      await shot(page, `${engine}-hover`);
      await page.mouse.move(700, 250);
      await until(page, ({ tiles, mark }) => tiles[0].post === 505 && !mark.bars, 'the held one');
      check(`${at}: and lets it go`, true);
      await page.locator(posts(false)).click();
      await page.locator('#home-feed li a').nth(2).hover();
      const list = await until(page, ({ mark }) => mark.bars, 'the red bars over the list');
      check(`${at}: the list holds it the same way, the green line stays`, same(list.tabs, was.tabs) && list.title === 'new posts' && list.line !== was.line, `${list.line}`);
      await shot(page, `${engine}-held`);
    }
    state.media = [];
    await context.close();
  }
}
const slot = (page) =>
  page.evaluate(() => {
    const box = document.querySelector('#home-gallery');
    const end = document.querySelector('#home-gallery-end');
    const button = end?.querySelector('button');
    return { tall: box.scrollHeight, top: box.scrollTop, slot: end?.offsetHeight ?? 0, button: button ? button.textContent + (button.disabled ? ' off' : '') : '', seen: !!button && button.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom + 0.5 };
  });
async function further(browser, engine) {
  for (const size of [{}, PHONE]) {
    const at = `${engine} ${size.width ?? 1440}`;
    const { context, page, pages, state } = await open(browser, size);
    state.brokenNext = true;
    await page.locator(TAB).click();
    await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
    const before = await slot(page);
    await scrollTo(page, 100000);
    await page.locator('#home-gallery-more').waitFor();
    const after = await slot(page);
    check(`${at}: a failed further page says try again in its own place`, before.slot > 0 && before.button === '' && after.button === 'try again' && after.seen && after.tall === before.tall, JSON.stringify([before, after]));
    await shot(page, `${engine}-${size.width ?? 1440}-further-failed`);
    const asked = pages().length;
    for (let n = 0; n < 12; n += 1) {
      await scrollTo(page, n % 2 ? 100000 : 60);
      await page.waitForTimeout(250);
    }
    check(`${at}: scrolling asks no more until the press`, pages().length === asked, `${asked} ${pages().length}`);
    state.brokenNext = false;
    await page.locator('#home-gallery-more').click();
    await until(page, ({ tiles }) => tiles.length >= PAGE * 2, 'the next page');
    const on = await slot(page);
    check(`${at}: try again brings the next page under the same rows`, on.button === '' && Math.abs(on.top - after.top) < 1, JSON.stringify([after, on]));
    await context.close();
    const none = await open(browser, { ...size, before: { 'boards:filters': JSON.stringify({ words: SUBJECTS }) } });
    none.state.brokenNext = true;
    await none.page.locator(TAB).click();
    const lost = await until(none.page, ({ words }) => words !== '', 'the failed further page');
    check(`${at}: with the first page hidden a failed second one is no empty gallery`, /^media did not load\s+try again$/.test(lost.words), lost.words);
    await shot(none.page, `${engine}-${size.width ?? 1440}-hidden-failed`);
    none.state.brokenNext = false;
    await none.page.locator('#home-gallery-retry').click();
    await until(none.page, ({ words }) => words === 'no media yet', 'the end of the hidden list');
    check(`${at}: and try again looks on to the end`, true);
    await none.context.close();
  }
}
async function returns(browser, engine) {
  for (const size of [{}, PHONE]) {
    const at = `${engine} ${size.width ?? 1440}`;
    const { context, page, pages, state } = await open(browser, size);
    await page.locator(TAB).click();
    for (const many of [PAGE, PAGE * 2, ALL]) {
      await until(page, ({ tiles }) => tiles.length === many, 'the pages');
      await scrollTo(page, 100000);
    }
    await scrollTo(page, 400);
    await page.waitForTimeout(200);
    const was = await look(page);
    const asked = pages().length;
    state.media = [postOf(NEWEST + 2, { images: [image('fresh')] }), ...MEDIA.filter((post) => post.postId !== NEWEST - 2)];
    await page.evaluate(() => {
      window.later = 120000;
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      window.dispatchEvent(new Event('focus'));
    });
    await until(page, ({ tiles }) => !tiles.some(({ post }) => post === NEWEST - 2), 'the removed one left');
    await page.waitForTimeout(300);
    const now = await look(page);
    check(`${at}: a return after two minutes asks once and keeps the place`, pages().length === asked + 1 && now.top === 400 && now.tiles.length === was.tiles.length - 1, `${pages().length - asked} ${now.top} ${now.tiles.length}`);
    await scrollTo(page, 0);
    await until(page, ({ tiles }) => tiles[0].post === NEWEST + 2, 'the newer one at the top');
    check(`${at}: what came meanwhile is at the top`, true);
    await context.close();
  }
}
async function flood(browser, engine) {
  for (const size of [{}, PHONE]) {
    const at = `${engine} ${size.width ?? 1440}`;
    const { context, page, live, gone } = await open(browser, size);
    await page.locator(TAB).click();
    await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
    await page.mouse.move(size.width ? 200 : 700, size.width ? 5 : 250);
    live(501, { images: [image('first')] });
    live(502, { images: [image('second')] });
    await until(page, ({ tiles }) => tiles[0].post === 502, 'the new ones');
    for (let id = 503; id < 603; id += 1) live(id);
    live(603, { images: [image('last')] });
    const now = await until(page, ({ tiles }) => tiles[0].post === 603, 'the last one');
    check(`${at}: live pictures stay when 100 posts came after them`, same(now.tiles.slice(0, 4).map(({ post }) => post), [603, 502, 501, NEWEST]), now.tiles.slice(0, 4).map(({ post }) => post).join());
    gone(501);
    await until(page, ({ tiles }) => tiles[1].post === 502 && tiles[2].post === NEWEST, 'the removed one left');
    check(`${at}: and a removed one still goes`, true);
    await context.close();
  }
}
const pass = (page, ms) =>
  page.evaluate((ms) => {
    window.later = (window.later || 0) + ms;
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    window.dispatchEvent(new Event('focus'));
  }, ms);
const shownAt = (page) =>
  page.evaluate(() => {
    const box = document.querySelector('#home-gallery').getBoundingClientRect();
    const tiles = [...document.querySelectorAll('#home-gallery a')];
    const tile = tiles.find((one) => one.getBoundingClientRect().bottom > box.top + 1);
    return { hash: tile?.hash, y: Math.round(tile?.getBoundingClientRect().top - box.top), last: tiles.at(-1)?.hash, count: tiles.length };
  });
async function crowd(browser, engine) {
  const many = (from, count) => Array.from({ length: count }, (_, n) => postOf(from - n, { at: NOW - HOUR, images: [image(`m${from - n}`)] }));
  for (const size of [{}, PHONE]) {
    const at = `${engine} ${size.width ?? 1440}`;
    const { context, page, pages, state } = await open(browser, { ...size, media: many(3000, 300), feed: [] });
    await page.locator(TAB).click();
    for (let n = 1; n <= 5; n += 1) {
      await until(page, ({ tiles }) => tiles.length >= PAGE * n, `page ${n}`);
      if (n < 5) await scrollTo(page, 100000);
    }
    await page.evaluate(() => {
      const box = document.querySelector('#home-gallery');
      box.scrollTop = box.scrollHeight - box.clientHeight * 2.2;
    });
    await page.waitForTimeout(400);
    const was = await shownAt(page);
    const asked = pages().length;
    state.media = [...many(3100, 100), ...state.media];
    await pass(page, 660000);
    for (const end = Date.now() + 8000; Date.now() < end && pages().length < asked + 5; ) await page.waitForTimeout(50);
    await page.waitForTimeout(600);
    const now = await shownAt(page);
    check(`${at}: 100 new ones after 11 minutes move nothing far down`, was.count >= PAGE * 5 && same(was, now), JSON.stringify([was, now, pages().length - asked]));
    await scrollTo(page, 0);
    await until(page, ({ tiles }) => tiles[0].post === 3100 && tiles.length === was.count + 100, 'all of them at the top');
    check(`${at}: and all of them are at the top`, true);
    await context.close();
  }
}
async function anew(browser, engine) {
  const many = (from, count) => Array.from({ length: count }, (_, n) => postOf(from - n, { at: NOW - HOUR, images: [image(`m${from - n}`)] }));
  for (const size of [{}, PHONE]) {
    const at = `${engine} ${size.width ?? 1440}`;
    const { context, page, pages, state } = await open(browser, { ...size, media: many(3000, 300), feed: [] });
    await page.locator(TAB).click();
    await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
    await scrollTo(page, 100000);
    await until(page, ({ tiles }) => tiles.length >= PAGE * 2, 'the second page');
    await scrollTo(page, 400);
    await page.waitForTimeout(400);
    const asked = pages().length;
    state.media = [...many(4200, 1200), ...state.media];
    await pass(page, 660000);
    const now = await until(page, ({ tiles }) => tiles[0]?.post === 4200, 'the newest page');
    await page.waitForTimeout(1500);
    const rest = await look(page);
    check(`${at}: a return after very many stops at 20 requests and starts at the top`, now.top === 0 && rest.top === 0 && rest.tiles.length === PAGE && rest.tiles[0].post === 4200 && pages().length === asked + 20, `${rest.top} ${rest.tiles.length} ${pages().length - asked}`);
    await scrollTo(page, 100000);
    await until(page, ({ tiles }) => tiles.length >= PAGE * 2 && tiles[PAGE].post === 4200 - PAGE, 'the page after it');
    check(`${at}: and goes on from there`, (await page.locator('#home-gallery button').count()) === 0);
    await context.close();
  }
}
async function half(browser, engine) {
  for (const size of [{}, PHONE]) {
    const at = `${engine} ${size.width ?? 1440}`;
    const { context, page, pages, state, live, gone } = await open(browser, size);
    await page.locator(TAB).click();
    await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
    await scrollTo(page, 100000);
    await until(page, ({ tiles }) => tiles.length === PAGE * 2, 'the second page');
    await scrollTo(page, 0);
    await page.mouse.move(size.width ? 200 : 700, size.width ? 5 : 250);
    const extra = { images: [image('first')] };
    live(501, extra);
    for (let id = 502; id < 602; id += 1) live(id);
    await until(page, ({ tiles }) => tiles[0].post === 501, 'the live one');
    const asked = pages().length;
    state.media = [postOf(501, extra), ...MEDIA];
    state.brokenNext = true;
    await pass(page, 660000);
    for (const end = Date.now() + 8000; Date.now() < end && pages().length < asked + 3; ) await page.waitForTimeout(50);
    await page.waitForTimeout(500);
    const now = await look(page);
    check(`${at}: a live picture stays when the second page of a return fails`, pages().length >= asked + 3 && now.tiles[0].post === 501 && now.tiles.length === PAGE * 2 + 1, `${now.tiles[0].post} ${now.tiles.length} ${pages().length - asked}`);
    state.brokenNext = false;
    state.media = MEDIA;
    await pass(page, 660000);
    await until(page, ({ tiles }) => tiles[0].post === NEWEST, 'the one taken down meanwhile left');
    check(`${at}: and the next whole read takes along what is gone`, true);
    await context.close();
  }
}
async function pressed(browser, engine) {
  for (const size of [{}, PHONE]) {
    const at = `${engine} ${size.width ?? 1440}`;
    const { context, page, pages, state } = await open(browser, size);
    state.brokenNext = true;
    await page.locator(TAB).click();
    await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
    await scrollTo(page, 100000);
    const again = page.locator('#home-gallery-more');
    await again.waitFor();
    await again.focus();
    const asked = pages().length;
    await page.keyboard.press('Enter');
    for (const end = Date.now() + 8000; Date.now() < end && (pages().length < asked + 2 || (await slot(page)).button !== 'try again'); ) await page.waitForTimeout(50);
    await page.waitForTimeout(200);
    const lost = await look(page);
    check(`${at}: try again by key that fails again keeps the focus`, lost.focus === 'home-gallery-more', lost.focus);
    const { top } = await slot(page);
    state.brokenNext = false;
    await again.focus();
    await page.keyboard.press('Enter');
    await until(page, ({ tiles }) => tiles.length >= PAGE * 2, 'the next page');
    await page.waitForTimeout(200);
    const now = await look(page);
    check(`${at}: try again by key goes on at the first new tile without a jump`, now.focus === `#p${MEDIA[PAGE].postId}` && now.top === top, `${now.focus} ${top} ${now.top}`);
    await context.close();
  }
}
async function back(browser, engine) {
  for (const size of [{}, PHONE]) {
    const { context, page, pages } = await open(browser, size);
    const at = `${engine} ${size.width ?? 1440}`;
    await page.locator(TAB).click();
    await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
    await scrollTo(page, 100000);
    await until(page, ({ tiles }) => tiles.length === PAGE * 2, 'the second page');
    await page.waitForTimeout(200);
    await scrollTo(page, 300);
    await page.waitForTimeout(200);
    const was = await look(page);
    await page.locator('#home-gallery a').nth(30).evaluate((link) => link.click());
    await page.waitForURL(/\/board\//);
    await page.goBack();
    const now = await until(page, ({ top }) => top === 300, 'the place');
    check(`${at}: back keeps the tab and the place`, now.on === 'media' && same(now.tiles.map(({ post }) => post), was.tiles.map(({ post }) => post)) && pages().length === 2, `${now.on} ${now.top} ${pages().length}`);
    await page.locator(posts(!!size.width)).click();
    await page.locator(TAB).click();
    await until(page, ({ top }) => top === 300, 'the place after a look at the list');
    check(`${at}: a look at the list keeps it too`, pages().length === 2, `${pages().length}`);
    await page.reload();
    const again = await until(page, ({ top }) => top === 300, 'the place after a reload');
    check(`${at}: and a reload`, again.on === 'media');
    await context.close();
  }
  const { context, page } = await open(browser);
  await page.locator(TAB).click();
  await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
  await page.locator('#home-boards-title').click();
  await page.waitForURL(/\/board$/);
  await page.locator('a[href="/"]').first().click();
  const fresh = await until(page, ({ box }) => box !== null, 'home again');
  check(`${engine}: a new visit starts on new posts`, fresh.on === 'new posts', fresh.on);
  await context.close();
}
async function filters(browser, engine) {
  const held = postOf(NEWEST + 1, { images: [image('held')] });
  const { context, page, pages } = await open(browser, { media: [held, ...MEDIA], before: { 'boards:filters': JSON.stringify({ words: ['laptop'] }) } });
  await page.locator(TAB).click();
  const { tiles } = await until(page, ({ tiles }) => tiles.length > 12 && tiles[0].post !== held.postId, 'the gallery');
  check(`${engine}: a hidden word hides its pictures`, tiles.every(({ post }) => postOf(post).subject !== 'old laptop thread'), tiles.map(({ post }) => post).join());
  check(`${engine}: a picture held back leaves its place to the next`, tiles[0].post === MEDIA.find((post) => post.subject !== 'old laptop thread').postId, `${tiles[0].post}`);
  await context.close();
  const none = await open(browser, { before: { 'boards:filters': JSON.stringify({ words: SUBJECTS.slice(0, 5) }) } });
  await none.page.locator(TAB).click();
  const empty = await until(none.page, ({ words }) => words !== '', 'the end of a hidden list');
  check(`${engine}: with everything hidden it looks to the end, then says so`, empty.words === 'no media yet' && none.pages().length === 3, `${empty.words} ${none.pages().length}`);
  await none.context.close();
  check(`${engine}: a hidden word costs no extra page`, pages().length <= 2, pages().join());
}
async function states(browser, engine) {
  for (const size of [{}, PHONE, { ...PHONE, width: 667, height: 375 }]) {
    const at = `${engine} ${size.width ?? 1440}`;
    const two = await open(browser, { ...size, media: MEDIA.slice(0, 2), shape: 'bubble', theme: 'dark' });
    two.state.broken = true;
    await two.page.route(/with=pictures/, (route) => route.fallback());
    await two.page.locator(TAB).click();
    const broken = await until(two.page, ({ words }) => words !== '', 'the failed load');
    check(`${at}: a failed load says so with try again`, /^media did not load\s+try again$/.test(broken.words), broken.words);
    await shot(two.page, `${engine}-${size.width ?? 1440}-failed`);
    two.state.broken = false;
    let go;
    two.state.wait = new Promise((done) => (go = done));
    await two.page.locator('#home-gallery-retry').click();
    const loading = await until(two.page, ({ bones }) => bones.length === 24, 'the quiet tiles');
    await shot(two.page, `${engine}-${size.width ?? 1440}-loading`);
    go();
    const few = await until(two.page, ({ tiles }) => tiles.length === 2, 'two pictures');
    check(`${at}: two pictures stand where the quiet tiles were`, same(few.tiles.map(({ box }) => box), loading.bones.slice(0, 2)), JSON.stringify([few.tiles.map(({ box }) => box), loading.bones.slice(0, 2)]));
    await shot(two.page, `${engine}-${size.width ?? 1440}-two`);
    const empty = await open(browser, { ...size, shape: 'bubble', theme: 'dark', media: [], feed: FEED.map((post) => ({ ...post, images: [], file: null })) });
    await empty.page.locator(TAB).click();
    const none = await until(empty.page, ({ words }) => words !== '', 'no media');
    check(`${at}: no media yet`, none.words === 'no media yet', none.words);
    check(`${at}: every state has the same places`, [broken, loading, few, none].every((one) => same([one.box, one.news, one.map], [few.box, few.news, few.map])));
    await shot(empty.page, `${engine}-${size.width ?? 1440}-empty`);
    await two.context.close();
    await empty.context.close();
  }
}
async function phone(browser, engine) {
  const { context, page } = await open(browser, { ...PHONE, path: '/' });
  const seen = await page.evaluate(() => document.querySelector('#home-pages').scrollLeft);
  await page.locator('#home-tab-1').click();
  await page.waitForFunction((pages) => pages.scrollLeft === pages.clientWidth, await page.$('#home-pages'));
  await page.locator(TAB).tap();
  await until(page, ({ tiles }) => tiles.length === PAGE, 'the gallery');
  const can = await page.evaluate(() => {
    const box = document.querySelector('#home-gallery');
    return [getComputedStyle(box).touchAction, box.scrollHeight > box.clientHeight, document.querySelector('#home-page-1').scrollHeight <= document.querySelector('#home-page-1').clientHeight];
  });
  check(`${engine}: a phone scrolls the gallery and not the page`, seen === 0 && can[0] === 'auto' && can[1] && can[2], can.join());
  const tall = await page.locator(TAB).evaluate((el) => {
    const row = el.closest('h2').getBoundingClientRect();
    const { left, width } = el.getBoundingClientRect();
    return row.height === 44 && [row.top + 1, row.bottom - 1].every((y) => document.elementFromPoint(left + width / 2, y) === el);
  });
  check(`${engine}: a finger has the whole row`, tall);
  await context.close();
}
const PARTS = [sizes, keys, asks, living, further, returns, flood, crowd, anew, half, pressed, back, filters, states, phone].filter((part) => !process.env.ONLY || process.env.ONLY.split(',').includes(part.name));
(async () => {
  await Promise.all(
    [chromium, webkit].filter((type) => !process.env.ENGINE || process.env.ENGINE === type.name()).map(async (type) => {
      const browser = await type.launch();
      for (const part of PARTS) {
        try {
          await part(browser, type.name());
        } catch (e) {
          check(`${type.name()}: ${part.name} ran to the end`, false, e.message);
        }
      }
      await browser.close();
    })
  );
  process.exit(failed ? 1 : 0);
})();
