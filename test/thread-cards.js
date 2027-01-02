const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const TUBE = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const STORY = 'https://news.example.com/story';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const BOARD = { slug: 'tech', title: 'tech', hue: 210, slots: 100, threads: 1, posts: 30, images: 2, archived: 0, category: 'main', postMax: 2000 };
const picId = (n) => `0c8f1b0e-1111-4222-8333-${String(n).padStart(12, '0')}`;
const image = (n) => ({ id: picId(n), src: `/api/chat-images/${picId(n)}`, aspect: n % 2 ? 1.5 : 0.75 });
const post = (id, text, pictures = [], over = {}) => ({ id, text, at: NOW - 9e6 + id * 60000, op: id === 1, images: pictures.map(image), audio: null, file: null, reply: null, ...over });
const card = (n, over = {}) => ({ url: STORY, site: 'example news', title: 'a bridge opens over the river after nine years', description: 'more words', image: { id: picId(n), width: 864, height: 486 }, ...over });
const STILL = { url: TUBE, image: { id: picId(90), width: 480, height: 360 } };
const FILMS = [TUBE, 'https://youtu.be/aqz-KE-bpKQ', 'https://vimeo.com/76979871'];
const film = (at, n = 90 + at) => ({ at, url: FILMS[at], title: `film ${at}`, image: { id: picId(n), width: 480, height: 360 } });
const drawing = (n) => `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="100%" height="100%" fill="hsl(${(n * 47) % 360} 45% 35%)"/><circle cx="600" cy="200" r="90" fill="hsl(${(n * 47 + 40) % 360} 70% 65%)"/><path d="M0 600L300 260 520 480 680 340 900 600z" fill="hsl(${(n * 47 + 200) % 360} 35% 25%)"/></svg>`;
const SHOWN = [
  post(1, `two pictures, words, a video ${TUBE} and a page ${STORY}`, [1, 2], { card: card(3), still: STILL }),
  post(2, STORY, [], { card: card(4) }),
  post(3, `a page without a picture ${STORY}`, [], { card: card(5, { image: undefined }) }),
  post(4, `only a video ${TUBE}`, [], { still: STILL }),
  post(5, 'nothing to show')
];
const WORDS = 'the council asks every reader who crossed the old bridge this year to write down what they saw there and send it in before friday';
const HOST = 'https://a-very-long-newspaper-name.example.com/story';
const BARE = [
  card(5, { image: undefined }),
  card(5, { image: undefined, title: 'short' }),
  card(5, { image: undefined, url: HOST, site: 'the very long name of a newspaper from a very long town', title: WORDS }),
  card(5, { image: undefined, url: HOST, site: 'the very long name of a newspaper from a very long town', title: 'short' }),
  card(5, { image: undefined, title: 'w'.repeat(180) })
];
const FAR = 'paypal.com.signin.secure-session-check.account-77.xn--bcher-kva.and-many-more-words-in-between.check.evil.example';
const PAGE_NAME = 'the very long name of a newspaper from a very long town far away from here';
const ADDRESSES = [
  { host: FAR, site: 'paypal.com', cut: true },
  { host: FAR, site: PAGE_NAME, cut: true },
  { host: FAR, site: 'x', cut: true },
  { host: 'short.example', site: PAGE_NAME },
  { host: 'short.example', site: 'short news' },
  { host: 'short.example', site: 'x' },
  { host: 'short.example' }
];
const LONG = Array.from({ length: 30 }, (_, i) => post(i + 1, `comment ${i + 1} with ${'a few more words '.repeat(1 + (i % 4))}${i % 3 ? '' : STORY}`));

const club = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 1, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const people = [{ name: 'ann', owner: true, avatar: null, joined: 1700000000000, roles: [], timeout: null }];
const room = { ...club, owner: true, owner_role: 'owner', perms: { kick: true, ban: true }, roles: [], favorite: false, tab_title: null, pins: { general: [] }, voice: {}, roster: people, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (embed, i) => ({ id: `m${100 + i}`, from: 'ann', text: embed.url, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW - 9e6 + i * 60000, images: [], channel: 'general', reactions: [], embed });

function answer(url, posts, hides, chat) {
  const p = url.pathname;
  if (chat && p === '/api/groups') return [club];
  if (chat && p === '/api/groups/club') return room;
  if (chat && p === '/api/groups/club/messages') return { general: chat.map(line) };
  if (chat && p === '/api/groups/club/members') return { members: people, next: null };
  if (chat && p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (chat && p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/boards') return { boards: [BOARD], totals: BOARD, at: NOW };
  if (p.endsWith('/mine')) return { postIds: [], hidesCards: hides };
  if (p === '/api/boards/tech/threads/one') return { board: BOARD, thread: { subject: 'videos and links', archived: false, closed: false, replies: posts.length - 1, views: 9, posts, hasMoreAfter: false } };
  if (p === '/api/boards/tech/threads') return { board: BOARD, threads: [], next: null };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { width, posts = [], refuse = false, hides = true, chat }) {
  const phone = width < 768;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    if (window !== top) return;
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  const state = { live: false, push: () => {}, asked: [], pictures: [], hidden: [] };
  await context.routeWebSocket(/.*/, () => {});
  await context.routeWebSocket(/\/rt$/, (ws) => {
    state.push = (frame) => ws.send(JSON.stringify(frame));
    ws.onMessage((raw) => {
      const said = JSON.parse(String(raw));
      if (said.type === 'hello') state.push({ type: 'ready' });
      if (said.type === 'sub') state.push({ type: 'subbed', rev: said.rev, topics: said.topics, refused: [], evicted: [] });
      state.live ||= said.type === 'sub' && said.topics.includes('board:tech:one');
    });
  });
  const { host } = new URL(BASE);
  await context.route((url) => url.host !== host, (route) => {
    const url = new URL(route.request().url());
    if (!/^https?:$/.test(url.protocol)) return route.fallback();
    state.asked.push(url.host);
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="background:#123">player' });
  });
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const url = new URL(route.request().url());
    const picture = url.pathname.match(/^\/api\/chat-images\/0c8f1b0e-1111-4222-8333-(\d+)$/)?.[1];
    if (picture) {
      state.pictures.push(Number(picture));
      return route.fulfill({ contentType: 'image/svg+xml', body: drawing(Number(picture)) }).catch(() => undefined);
    }
    if (url.pathname.endsWith('/card/hide')) {
      state.hidden.push(url.pathname);
      return route.fulfill(refuse ? { status: 403, contentType: 'application/json', body: '{"error":"admins only"}' } : { status: 204 }).catch(() => undefined);
    }
    const body = answer(url, posts, hides, chat);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  if (chat) {
    await page.goto(`${BASE}/groups/club/general`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.locator('[data-link-embed]').nth(chat.length - 1).waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await wait(300);
    return { page, state };
  }
  await page.goto(`${BASE}/board/tech/one`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#p1').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (let tries = 0; !state.live && tries < 200; tries += 1) await wait(50);
  expect(state.live, 'the thread never asked for its live news');
  await wait(300);
  const send = (id, what, part = 'card', place = {}) => state.push({ type: 'board_post_card', board: 'tech', slug: 'one', postId: id, part, card: what, ...place });
  return { page, state, send };
}

const scrollTo = (page, where) =>
  page.evaluate(async (where) => {
    const el = document.getElementById('thread');
    if (where === 'end') el.scrollTop = el.scrollHeight;
    else el.scrollTop += document.getElementById(where).getBoundingClientRect().top - el.getBoundingClientRect().top - 90;
    await new Promise((done) => setTimeout(done, 250));
  }, where);

const record = (page, id) =>
  page.evaluate((id) => {
    const el = document.getElementById('thread');
    window.seen = [];
    const look = () => {
      window.seen.push({ row: document.getElementById(id).getBoundingClientRect().top, end: el.scrollHeight - el.scrollTop - el.clientHeight, cards: document.querySelectorAll('[data-link-embed]').length });
      window.frame = requestAnimationFrame(look);
    };
    look();
  }, id);

const recorded = async (page, cards) => {
  await page.waitForFunction((n) => document.querySelectorAll('[data-link-embed]').length === n, cards);
  await wait(400);
  return page.evaluate(() => (cancelAnimationFrame(window.frame), window.seen));
};

const spread = (all) => Math.max(...all) - Math.min(...all);

const besideHide = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-link-embed]')].map((el) => {
      const edges = (box) => ({ left: box.left, top: box.top, right: box.right, bottom: box.bottom });
      const whole = edges(el.getBoundingClientRect());
      const seen = (node) => {
        const own = node.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()]
          .map((box) => ({ left: Math.max(box.left, own.left), top: Math.max(box.top, own.top), right: Math.min(box.right, own.right), bottom: Math.min(box.bottom, own.bottom) }))
          .filter((box) => box.right > box.left && box.bottom > box.top);
      };
      const [title, site, domain] = ['title', 'site', 'domain'].map((part) => el.querySelector(`[data-embed-${part}]`));
      const hide = el.querySelector('[data-embed-hide]');
      return { whole, hide: hide && edges(hide.getBoundingClientRect()), pad: getComputedStyle(title).paddingRight, domain: edges(domain.getBoundingClientRect()), taken: [...seen(title), edges(site.getBoundingClientRect()), edges(domain.getBoundingClientRect())] };
    })
  );

const addresses = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-link-embed]')].map((el) => {
      const edges = (box) => ({ left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width });
      const [chip, domain] = ['site', 'domain'].map((part) => el.querySelector(`[data-embed-${part}]`));
      const row = chip.parentElement;
      const style = getComputedStyle(row);
      const text = document.createTreeWalker(domain, NodeFilter.SHOW_TEXT).nextNode();
      const part = (from) => {
        const range = document.createRange();
        range.setStart(text, from);
        range.setEnd(text, text.length);
        return edges(range.getBoundingClientRect());
      };
      const name = chip.lastElementChild;
      const range = document.createRange();
      range.selectNodeContents(name);
      const dots = domain.querySelector('[data-site-cut]');
      const last = domain.querySelector('[data-site-end]');
      const cut = Boolean(dots) && dots.getBoundingClientRect().width > 0.1;
      const end = part(Math.max(0, text.length - 'evil.example'.length));
      const drawn = last && edges(last.getBoundingClientRect());
      getSelection().selectAllChildren(domain);
      const copied = getSelection().toString().trim();
      getSelection().removeAllRanges();
      const edge = row.getBoundingClientRect().right - parseFloat(style.paddingRight);
      return {
        edge,
        room: edge - chip.getBoundingClientRect().left,
        box: edges(domain.getBoundingClientRect()),
        whole: part(0),
        end: cut ? { left: drawn.right - end.width, right: drawn.right } : end,
        cut,
        drawn: last?.dataset.siteEnd,
        chip: edges(chip.getBoundingClientRect()),
        icon: edges(chip.querySelector('svg').getBoundingClientRect()),
        name: { box: edges(name.getBoundingClientRect()), text: edges(range.getBoundingClientRect()) },
        dots: dots && edges(dots.getBoundingClientRect()),
        words: domain.textContent,
        copied
      };
    })
  );

const TESTS = {};
for (const width of [1440, 390, 320])
  for (const where of ['thread', 'chat'])
    TESTS[`${width} wide: a card in a ${where} always shows the end of its address`] = async (start) => {
      const cards = ADDRESSES.map(({ host, site }) => card(5, { image: undefined, url: `https://${host}/log-in`, site, title: 'log in' }));
      const { page } = await start(where === 'chat' ? { width, chat: cards } : { width, posts: cards.map((one, i) => post(i + 1, one.url, [], { card: one })) });
      const all = await addresses(page);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/addresses-${width}-${where}.png` });
      expect(all.length === ADDRESSES.length, `${all.length} cards`);
      for (const [i, one] of all.entries()) {
        const { host, cut } = ADDRESSES[i];
        const narrow = one.icon.right - one.chip.left + 4 + one.name.text.width + 7 + 8 + one.whole.width > one.room;
        const say = (what) => `card ${i + 1}: ${what} ${JSON.stringify(one)}`;
        const tight = one.room < 140;
        expect(one.end.right <= one.box.right + 0.1 && (tight ? one.box.width > 35 : one.end.left >= one.box.left - 0.1), say('the end of the address is cut'));
        expect(!tight || (width === 320 && where === 'chat'), say('the card has less room than it should'));
        expect(Math.abs(one.end.right - one.edge) < 0.6, say('the address left its right edge'));
        expect(one.words === host && (width < 768 || one.copied === host), say('the address reads as other words'));
        expect(one.icon.width >= 11.9 && one.icon.left >= one.chip.left && one.icon.right <= one.chip.right, say('the globe is cut'));
        if (tight) continue;
        if (cut) {
          expect(one.cut && one.drawn === host && Math.abs(one.dots.top - one.box.top) < 0.6 && Math.abs(one.dots.left - one.box.left) < 0.6, say('no dots stand before the cut address'));
          expect(one.name.box.width >= Math.min(20, one.name.text.width - 0.1), say('no letters of the name are left'));
        } else {
          expect(one.whole.left >= one.box.left - 0.1 && !one.cut, say('a short address is cut'));
          if (narrow) expect(one.name.box.width > 20 && one.box.left - one.chip.right < 8.6, say('the name lost more room than it had to'));
          else expect(one.name.box.width >= one.name.text.width - 0.1 && one.chip.right < one.box.left, say('a name with room is cut'));
        }
      }
    };

for (const width of [1440, 390]) {
  TESTS[`${width} wide: pictures, the text, the player with its still, then the card`] = async (start) => {
    const { page, state } = await start({ width, posts: SHOWN });
    const all = await page.evaluate(() =>
      [1, 2, 3, 4, 5].map((n) => {
        const row = document.getElementById(`p${n}`);
        const edges = (el) => {
          const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
          return { left, top, right, bottom, width, height };
        };
        const own = (el) => !el.closest('[data-embeds], [data-link-embed]');
        const words = [...row.querySelectorAll('p')].filter(own);
        return {
          row: edges(row),
          pictures: [...row.querySelectorAll('img')].filter((el) => own(el) && el.getBoundingClientRect().height > 60).map(edges),
          words: words.length ? edges(words.at(-1)) : null,
          players: [...row.querySelectorAll('[data-embed]')].map(edges),
          cards: [...row.querySelectorAll('[data-link-embed]')].map(edges),
          boxes: [...row.querySelectorAll('[data-embed-image]')].map(edges)
        };
      })
    );
    expect(all.map((one) => `${one.players.length}${one.cards.length}${one.boxes.length}`).join() === '111,011,010,100,000', `players, cards and their pictures: ${JSON.stringify(all.map((one) => [one.players.length, one.cards.length, one.boxes.length]))}`);
    expect(all[0].pictures.length >= 2 && all[0].pictures.every((one) => one.top < all[0].words.top), 'the pictures are not above the text');
    for (const [i, { row, words, players, cards }] of all.entries()) {
      let foot = words?.bottom ?? row.top;
      for (const one of [...players, ...cards]) {
        expect(one.top >= foot - 0.5, `p${i + 1}: something under the text starts at ${one.top}, above ${foot}`);
        expect(one.left >= row.left && one.right <= row.right + 0.5 && one.bottom <= row.bottom + 0.5, `p${i + 1}: it leaves the post`);
        foot = one.bottom;
      }
      for (const one of cards) expect(one.width <= 360.5, `p${i + 1}: the card is ${one.width} wide`);
    }
    expect(Math.abs(all[1].boxes[0].width / all[1].boxes[0].height - 16 / 9) < 0.02, 'the picture box has another shape');
    expect(state.asked.length === 0, `asked other sites: ${state.asked}`);
    expect(state.pictures.includes(90), 'the still was never asked for');
    if (!SHOTS) return;
    await page.screenshot({ path: `${SHOTS}/cards-${width}-first.png` });
    await page.locator('#p2').evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await wait(500);
    await page.screenshot({ path: `${SHOTS}/cards-${width}-comments.png` });
  };

  TESTS[`${width} wide: each video tile has its own picture, also one that comes late`] = async (start) => {
    const videos = (id, links) => post(id, FILMS.join('\n'), [], { still: STILL, links });
    const { page, state, send } = await start({ width, posts: [videos(1, [film(0), film(1), film(2)]), videos(2, undefined), videos(3, [film(0), { at: 1, url: FILMS[1], hidden: true }])] });
    const tiles = (id) =>
      page.locator(`#p${id} [data-embed]`).evaluateAll((all) => all.map((el) => ({ picture: Number(el.querySelector('img')?.src.match(/(\d+)$/)?.[1]) || null, drawn: el.querySelector('img')?.naturalWidth > 0, site: el.querySelector('[data-site]').href, width: el.offsetWidth, height: el.offsetHeight })));
    const shown = async (id) => (await tiles(id)).map((one) => one.picture).join();
    await page.waitForFunction(() => [...document.querySelectorAll('#p1 [data-embed] img')].filter((el) => el.naturalWidth > 0).length === 2);
    const whole = await tiles(1);
    expect(whole.length === 2 && whole.every((one, i) => one.picture === 90 + i && one.drawn && one.site === FILMS[i]), `the two tiles: ${JSON.stringify(whole)}`);
    const before = await tiles(2);
    expect(before.map((one) => one.picture).join() === '90,', `a post of an older api: ${JSON.stringify(before)}`);
    expect((await shown(3)) === '90,', 'a hidden link shows its picture');
    expect(!state.pictures.includes(92), 'a picture was asked for that no tile shows');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/films-${width}.png` });
    send(2, { ...film(1, 95), at: undefined }, 'link', { at: 1, url: FILMS[1] });
    await page.waitForFunction(() => document.querySelectorAll('#p2 [data-embed] img').length === 2);
    const after = await tiles(2);
    expect(after.map((one) => one.picture).join() === '90,95', `the late picture is in another tile: ${JSON.stringify(after)}`);
    expect(after.every((one, i) => one.width === before[i].width && one.height === before[i].height), 'a picture changed the size of its tile');
    send(1, null, 'link', { at: 1, url: FILMS[1] });
    await page.waitForFunction(() => document.querySelectorAll('#p1 [data-embed] img').length === 1);
    expect((await shown(1)) === '90,', 'hiding the second took the first picture');
    expect((await page.locator('#p1 [data-link-embed]').count()) === 0 && state.asked.length === 0, 'something else is drawn or asked');
  };

  for (const where of ['thread', 'chat'])
    TESTS[`${width} wide: the x of a card without a picture touches no words in a ${where}`] = async (start) => {
      const { page } = await start(where === 'chat' ? { width, chat: BARE } : { width, posts: BARE.map((one, i) => post(i + 1, one.url, [], { card: one })) });
      const all = await besideHide(page);
      expect(all.length === BARE.length, `${all.length} cards`);
      const size = width < 768 ? 36 : 24;
      for (const [i, { whole, hide, taken }] of all.entries()) {
        expect(hide && Math.abs(hide.right - hide.left - size) < 0.5 && Math.abs(hide.bottom - hide.top - size) < 0.5, `card ${i + 1}: the x is ${JSON.stringify(hide)}`);
        expect(hide.right <= whole.right && hide.bottom <= whole.bottom, `card ${i + 1}: the x leaves the card`);
        const hit = taken.find((box) => box.left < hide.right + 2 && box.right > hide.left - 2 && box.top < hide.bottom && box.bottom > hide.top);
        expect(!hit, `card ${i + 1}: words at ${JSON.stringify(hit)} under the x at ${JSON.stringify(hide)}`);
      }
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/bare-${width}-${where}.png` });
    };

  TESTS[`${width} wide: a card without an x keeps its whole width`] = async (start) => {
    const { page } = await start({ width, hides: false, posts: BARE.map((one, i) => post(i + 1, one.url, [], { card: one })) });
    const all = await besideHide(page);
    expect(all.length === BARE.length && all.every((one) => !one.hide && one.pad === '10px' && Math.abs(one.whole.right - one.domain.right - 11) < 0.6), JSON.stringify(all.map((one) => [one.hide, one.pad, one.whole.right - one.domain.right])));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/bare-${width}-no-x.png` });
  };

  TESTS[`${width} wide: a card arrives above without moving what is read`] = async (start) => {
    const { page, send } = await start({ width, posts: LONG });
    await scrollTo(page, 'p20');
    await record(page, 'p20');
    send(4, card(4));
    send(7, card(7, { image: undefined }));
    const seen = await recorded(page, 2);
    expect(spread(seen.map((one) => one.row)) <= 1, `the row being read moved: ${[...new Set(seen.map((one) => Math.round(one.row)))]}`);
    await record(page, 'p20');
    send(4, null);
    const after = await recorded(page, 1);
    expect(spread(after.map((one) => one.row)) <= 1, `it moved as a card was hidden: ${[...new Set(after.map((one) => Math.round(one.row)))]}`);
  };

  TESTS[`${width} wide: a card under what is read, and one at the top, move nothing`] = async (start) => {
    const { page, send } = await start({ width, posts: LONG });
    await record(page, 'p1');
    send(1, card(4));
    send(25, card(5));
    const seen = await recorded(page, 2);
    expect(spread(seen.map((one) => one.row)) <= 1, `the first post moved: ${[...new Set(seen.map((one) => Math.round(one.row)))]}`);
    const { pictures } = await page.evaluate(() => ({ pictures: document.querySelectorAll('#p25 [data-embed-image] img').length }));
    expect(pictures <= 1, 'more than one picture in a card');
  };

  TESTS[`${width} wide: a thread at its end stays there`] = async (start) => {
    const { page, send } = await start({ width, posts: LONG });
    await scrollTo(page, 'end');
    await record(page, 'p30');
    send(30, card(4));
    const seen = await recorded(page, 1);
    const far = seen.filter((one) => one.end > 1.5);
    expect(far.length === 0, `it left the end: ${far.map((one) => Math.round(one.end))}`);
    await record(page, 'p30');
    send(4, card(6));
    const above = await recorded(page, 2);
    expect(above.every((one) => one.end <= 1.5) && spread(above.map((one) => one.row)) <= 1, 'a card further up moved the end');
  };

  TESTS[`${width} wide: hiding a card, and a refusal that brings it back`] = async (start) => {
    for (const refuse of [false, true]) {
      const { page, state } = await start({ width, posts: SHOWN, refuse });
      const hide = page.locator('#p2 [data-embed-hide]');
      await page.locator('#p2 [data-link-embed]').scrollIntoViewIfNeeded();
      if (width > 768) await page.locator('#p2 [data-link-embed]').hover();
      await hide.click();
      for (let tries = 0; !state.hidden.length && tries < 100; tries += 1) await wait(50);
      expect(state.hidden.join() === '/api/boards/tech/threads/one/posts/2/card/hide', `asked ${state.hidden}`);
      if (refuse) await page.locator('#hide-failed').waitFor();
      await wait(200);
      expect((await page.locator('#p2 [data-link-embed]').count()) === Number(refuse), refuse ? 'the refused card stayed away' : 'the card still shows');
    }
  };

  TESTS[`${width} wide: a tile with its still opens the player only after a press`] = async (start) => {
    const { page, state } = await start({ width, posts: SHOWN });
    const tile = page.locator('#p4 [data-embed]');
    await tile.scrollIntoViewIfNeeded();
    await page.locator('#p4 [data-embed] img').waitFor();
    const was = await tile.boundingBox();
    expect((await page.locator('iframe').count()) === 0 && state.asked.length === 0, `asked before a press: ${state.asked}`);
    await tile.locator('[data-embed-play]').click();
    await tile.locator('iframe').waitFor();
    for (let tries = 0; !state.asked.length && tries < 100; tries += 1) await wait(50);
    expect(state.asked.length > 0 && state.asked.every((one) => one === 'www.youtube-nocookie.com'), `asked ${state.asked}`);
    const now = await tile.boundingBox();
    expect(Math.abs(now.width - was.width) < 0.5 && Math.abs(now.height - was.height) < 0.5, 'the tile changed its size');
  };

  TESTS[`${width} wide: a still arrives live in the room its tile had`] = async (start) => {
    const { page, send } = await start({ width, posts: [post(1, 'words'), post(2, TUBE), post(3, 'under it')] });
    const at = () => page.locator('#p3').boundingBox();
    const was = await at();
    send(2, STILL, 'still');
    await page.locator('#p2 [data-embed] img').waitFor();
    expect(Math.abs((await at()).y - was.y) < 0.5, 'the comment under it moved');
  };
}

const lines = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-embed-domain]')].map((domain) => {
      const edges = (el) => (({ left, top, right, bottom, width, height }) => ({ left, top, right, bottom, width, height }))(el.getBoundingClientRect());
      const box = domain.querySelector('[data-site-address]');
      return { box: edges(box), words: edges(box.lastElementChild), dots: edges(box.querySelector('[data-site-cut]')) };
    })
  );

const wholeLines = (all, high) => {
  expect(all.length === ADDRESSES.length, `${all.length} cards`);
  for (const [i, one] of all.entries()) {
    const say = (what) => `card ${i + 1}: ${what} ${JSON.stringify(one)}`;
    expect(one.words.height >= high, say('the line is not as high as this case needs'));
    expect(one.box.height >= one.words.height - 0.1, say('the lower part of the address is cut'));
    if (ADDRESSES[i].cut) {
      expect(Math.abs(one.dots.top - one.box.top) < 0.6 && one.dots.height >= one.words.height - 0.1, say('the dots stand in another line'));
      expect(one.words.top >= one.box.bottom - 0.1, say('the uncut address shows under the dots'));
    } else expect(Math.abs(one.words.top - one.box.top) < 0.6 && one.dots.width < 0.1, say('a whole address left its line'));
  }
};

const addressPosts = ADDRESSES.map(({ host, site }, i) => post(i + 1, 'a page', [], { card: card(5, { image: undefined, url: `https://${host}/log-in`, site, title: 'log in' }) }));

const LARGE_FONT = '1440 wide: a minimum font size of 16 leaves the address and its dots in their line';
TESTS[LARGE_FONT] = async () => {
  const browser = await playwright.chromium.launch({ args: ['--blink-settings=minimumFontSize=16'] });
  try {
    const { page } = await open(browser, { width: 1440, posts: addressPosts });
    wholeLines(await lines(page), 19.9);
  } finally {
    await browser.close();
  }
};

for (const width of [1440, 390])
  TESTS[`${width} wide: a reader's own line height leaves the address and its dots in their line`] = async (start) => {
    const { page } = await start({ width, posts: addressPosts });
    await page.addStyleTag({ content: '* { line-height: 1.5 !important }' });
    await wait(200);
    wholeLines(await lines(page), 16.4);
  };

TESTS['390 wide: pressing comment snaps to the end, and a card leaves it there'] = async (start) => {
  const { page, send } = await start({ width: 390, posts: LONG });
  await scrollTo(page, 'p10');
  await page.locator('#reply-text').tap();
  await page.waitForFunction(() => {
    const el = document.getElementById('thread');
    return el.scrollHeight - el.scrollTop - el.clientHeight <= 1.5;
  });
  await wait(700);
  await record(page, 'p30');
  send(30, card(4));
  send(6, card(6));
  const seen = await recorded(page, 2);
  const far = seen.filter((one) => one.end > 1.5);
  expect(far.length === 0, `it left the end in ${far.length} of ${seen.length} frames, last ${JSON.stringify(seen.at(-1))}`);
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(TESTS).filter(([name]) => (engine === 'chromium' || name !== LARGE_FONT) && ONLY.test(`${engine}: ${name}`));
    const lane = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [name, run] = job;
        const pages = [];
        try {
          await run(async (options) => {
            const opened = await open(browser, options);
            pages.push(opened.page);
            return opened;
          });
          console.log(`PASS  ${engine}: ${name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${engine}: ${name}  ${e.message.split('\n')[0]}`);
        }
        await Promise.all(pages.map((page) => page.context().close()));
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
