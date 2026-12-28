const http = require('node:http');
const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = process.env.ONLY || '';
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now() - 3600000;
const COUNT = 100;
const ROOTS = { group: '#chat-lines', phone: '#chat-lines', private: '#friend-chat-log' };
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#cc3366"/></svg>';
const PICTURES = /^\/api\/(emotes|chat-images)\/[0-9a-f]{8}-/;
const FACES = /^\/api\/(users\/[^/]+\/(avatar|about-file\/\d+)|groups\/[^/]+\/(icon|banner))$/;
const LEADS = /^\/api\/chat-images\/99999999-/;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (ok, what) => {
  if (!ok) throw new Error(what);
};
const idOf = (kind, i) => `${String(kind).repeat(8)}-4444-4444-8444-${String(i).padStart(12, '0')}`;
const [EMOTE, SAME, IMAGE, CARD] = [4, 5, 6, 7];
const emote = (kind, i) => `<:face:${idOf(kind, i)}>`;
const textOf = (i) => (i % 4 === 0 ? emote(EMOTE, i) : i % 4 === 2 ? `some words ${emote(EMOTE, i)} and ${emote(SAME, 1)}` : i % 25 === 9 ? 'see https://example.com/a' : `line ${i}`);
const lineOf = (i) => ({
  from: 'bob', text: textOf(i), at: NOW + i * 1000, reactions: [],
  images: i % 10 === 5 ? [idOf(IMAGE, i)] : i % 10 === 7 ? [idOf(IMAGE, i), idOf(IMAGE, i + 500)] : [],
  sizes: i % 10 === 5 ? { [idOf(IMAGE, i)]: [640, 480] } : {},
  embed: i % 25 === 9 ? { url: 'https://example.com/a', site: 'example', title: 'a page', image: { id: idOf(CARD, i), width: 1200, height: 630 } } : null
});
const privateLine = (i) => ({ ...lineOf(i), id: i, to: 'ann', reply: null });
const all = (make) => Array.from({ length: COUNT }, (_, i) => make(i + 1));
const ROOM = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'clb', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'bob', created_at: 1, score: 1, muted: [],
  owner: false, owner_role: 'owner', perms: { appearance: false, roles: false, channels: false, kick: false, ban: false }, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: [], roster_next: null, holders: {}, ban_count: 0, shield: null, join: null,
  channels: [{ name: 'general', about: '', home: true, can_delete: false, can_edit: false, uid: 'uid-general' }]
};
const ANSWERS = {
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/groups/club': ROOM,
  '/api/groups': [],
  '/api/news': { posts: [] },
  '/api/groups/club/messages': { general: all((i) => ({ ...lineOf(i), id: `${NOW + i * 1000}-0`, verified: true, oauth_verified: false, groups: [], avatar: null, channel: 'general' })) },
  '/api/following': [{ name: 'bob', verified: true, avatar: null, bio: '', presence: 'online', followed_at: '2026-11-02T00:00:00Z', mutual: true }],
  '/api/dms': [{ id: 'd-bob', name: 'bob', verified: true, avatar: null, bio: '', presence: 'online', last: privateLine(COUNT), unread: 0 }],
  '/api/dm/bob': { name: 'bob', friends: true, lines: all(privateLine) },
  '/api/notifications': { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] },
  '/api/emotes/mine': { emotes: [], group: null, sections: [] },
  '/api/me/threads': { posted: [], opened: [] },
  '/api/rt/ticket': { ticket: 'a'.repeat(32), ttl: 30 }
};

const serve = (net) =>
  http.createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, BASE);
    const say = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (PICTURES.test(pathname) || FACES.test(pathname)) {
      net.asks.push({ how: req.method, path: FACES.test(pathname) || LEADS.test(pathname) ? req.url : pathname, at: Date.now() });
      if (net.answer !== 200) return say(net.answer, { error: 'no picture' });
      await wait(req.method === 'GET' ? 40 : 0);
      return res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': !pathname.includes('chat-images') || LEADS.test(pathname) ? 'public, max-age=86400' : 'private, no-store' }).end(PICTURE);
    }
    if (pathname === '/api/emotes') return say(200, { emotes: searchParams.get('ids').split(',').map((id) => ({ id, name: 'face', group: 'band', by: 'bob', badge: null })) });
    if (/^\/(api|chat|rt|events)(\/|$)/.test(pathname)) return say((net.own[pathname] ?? ANSWERS[pathname]) ? 200 : 404, searchParams.get('before') ? { name: 'bob', friends: true, lines: [] } : (net.own[pathname] ?? ANSWERS[pathname] ?? null));
    const from = await fetch(BASE + req.url, { headers: { accept: req.headers.accept || '*/*' } }).catch(() => null);
    if (!from) return res.writeHead(502).end();
    return res.writeHead(from.status, { 'content-type': from.headers.get('content-type') || 'text/plain' }).end(Buffer.from(await from.arrayBuffer()));
  });

async function open(browser, where, { answer, own = {}, at = '/groups/club/general', until = `${ROOTS[where]} [data-media-box]`, go }) {
  const net = { asks: [], answer, own };
  const server = serve(net);
  const site = await new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)));
  const context = await browser.newContext({ viewport: where === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 800 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  context.on('close', () => server.close());
  if (own === TALK) await context.addInitScript(() => void (Math.random = () => 0.42));
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, (ws) =>
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    })
  );
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${site}${at}`, { waitUntil: 'domcontentloaded' });
  await go?.(page, where);
  if (where === 'private') {
    await page.locator('#user-panel').waitFor();
    await page.hover('#user-panel', { position: { x: 20, y: 300 } });
    await page.locator('#friend-chat-bob').waitFor({ state: 'attached' });
    await page.evaluate(() => document.querySelector('#friend-chat-bob').click());
  }
  await page.locator(until).last().waitFor({ state: 'attached' });
  return { context, page, net, root: ROOTS[where] };
}

const marks = (page, root) => page.evaluate((root) => document.querySelectorAll(`${root} [data-media-broken]`).length, root);

async function readBack(page, root) {
  const box = await page.locator(root).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -100);
    await wait(60);
  }
  await wait(1200);
}

const watch = (page, root) =>
  page.evaluate((root) => {
    const list = document.querySelector(root);
    const edge = () => (list.querySelector('[data-virtuoso-scroller]') ?? list).getBoundingClientRect().top;
    const row = [...list.querySelectorAll('[data-id]')].find((one) => one.getBoundingClientRect().top >= edge() + 1);
    const boxes = new Map();
    const seen = (window.seen = { tops: [], faults: new Set(), above: 0, came: 0 });
    seen.above = [...list.querySelectorAll('[data-media-broken]')].filter((one) => one.getBoundingClientRect().bottom < edge()).length;
    const look = () => {
      seen.tops.push(row.isConnected ? row.getBoundingClientRect().top : null);
      for (const box of list.querySelectorAll('[data-media-box]')) {
        const { width, height } = box.getBoundingClientRect();
        const was = boxes.get(box);
        const now = { size: `${width.toFixed(2)}x${height.toFixed(2)}`, marked: Boolean(box.querySelector('[data-media-broken]')) };
        const img = box.querySelector('img');
        const drawn = Boolean(img?.complete && img.naturalWidth);
        if (was && was.size !== now.size) seen.faults.add(`a box went from ${was.size} to ${now.size}`);
        if (was?.marked && !now.marked) {
          seen.came += 1;
          if (!drawn) seen.faults.add('a mark went before its picture was there');
        }
        if (was && !was.marked && now.marked) seen.faults.add('a mark came back');
        boxes.set(box, now);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, root);

async function looked(page) {
  const { tops, faults, above, came } = await page.evaluate(() => ({ ...window.seen, faults: [...window.seen.faults] }));
  expect(faults.length === 0, faults.join(', '));
  expect(tops.length > 30 && !tops.includes(null), `${tops.length} frames were seen`);
  const most = Math.max(...tops.map((top) => Math.abs(top - tops[0])));
  expect(most < 1, `the line being read moved ${most.toFixed(1)}px`);
  return { above, came };
}

const down = async ({ page, root }) => {
  await page.locator(`${root} [data-media-broken]`).last().waitFor({ state: 'attached' });
  await wait(800);
};

const club = (i) => ({ ...ROOM, name: `club${i}`, slug: `club${i}`, title: `club ${i}`, icon: 3, banner: 5, mine: i < 3 });
const CLUBS = Array.from({ length: 6 }, (_, i) => club(i));
const HOME = { '/api/groups/trending': { updated_at: 1, groups: CLUBS }, '/api/groups': CLUBS.slice(0, 3), '/api/explore': { yours: CLUBS.slice(0, 3), discover: CLUBS.slice(3), groups_per_owner: 3 }, '/api/feed': { posts: [] } };
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 9, images: 0, archived: 0, postMax: 2000 };
const BADGE = { name: 'club', badge: 'clb', color: '#4f8bff', text_color: null, icon: 3 };
const postOf = (i) => ({ id: i + 1, text: `post ${i}`, at: NOW + i * 1000, op: i === 0, images: [], audio: null, file: null, reply: null, author: { name: `bob${i % 4}`, avatar: 7, verified: true, oauth_verified: false, groups: i % 2 ? [] : [BADGE] } });
const FACED = {
  '/api/groups/club': { ...ROOM, icon: 3, banner: 5, roster: ['bob', 'cat', 'dan'].map((name) => ({ name, owner: name === 'bob', avatar: 7, joined: 1700000000000, roles: [], timeout: null })) },
  '/api/groups/club/messages': { general: [] },
  '/api/boards/random/threads/hello': { board: BOARD, thread: { subject: 'hello', archived: false, closed: false, posts: Array.from({ length: 9 }, (_, i) => postOf(i)), hasMoreAfter: false } }
};
const FACE = { imgs: 'img:is([src*="/avatar?"], [src*="/icon?"], [src*="/banner?"])', least: 2 };
const plain = (page, { imgs, around }) =>
  page.evaluate(([imgs, around]) => {
    const seen = [...document.querySelectorAll(imgs)].filter((img) => img.complete && img.getClientRects().length);
    const boxes = around ? document.querySelectorAll(around) : seen;
    return { whole: seen.filter((img) => img.naturalWidth).length, lost: seen.filter((img) => !img.naturalWidth).length, places: [...boxes].map((box) => Object.values(box.getBoundingClientRect().toJSON()).map(Math.round).join()).join(' ') };
  }, [imgs, around]);
const logOut = async ({ page, net }) => {
  net.own = { ...net.own, '/api/logout': {}, '/api/me': { id: null, name: null } };
  await page.locator('#logout').waitFor({ state: 'attached' });
  await page.evaluate(() => document.querySelector('#logout').click());
  await page.locator('#logout').waitFor({ state: 'detached' });
};
const facesReturn = async ({ page, net }, before = async () => undefined, what = FACE) => {
  const from = Date.now();
  let was = await plain(page, what);
  for (let last = null; Date.now() - from < 15000 && (was.lost === 0 || was.lost !== last); was = await plain(page, what)) {
    last = was.lost;
    await wait(700);
  }
  expect(was.lost >= what.least && was.whole === 0, `${was.lost} lost and ${was.whole} whole pictures at the start`);
  await before({ page, net });
  const down = net.asks.length;
  await wait(3000);
  const tried = net.asks.slice(down);
  expect(tried.length <= 4 && tried.every(({ how }) => how === 'HEAD'), `${tried.length} asks in three seconds while the server is down`);
  expect((await plain(page, what)).lost === was.lost, 'some came back from a server that is down');
  const asked = net.asks.length;
  net.answer = 200;
  const well = Date.now();
  let now = await plain(page, what);
  for (; Date.now() - well < 30000 && now.lost > 0; now = await plain(page, what)) await wait(50);
  const took = Date.now() - well;
  expect(now.lost === 0, `${now.lost} of ${was.lost} are still lost after ${took} ms`);
  expect(now.whole >= was.lost, `${now.whole} are there, ${was.lost} were lost`);
  const first = was.places.split(' ');
  expect(first.every((place) => now.places.includes(place)), 'something moved');
  await wait(1000);
  const gets = net.asks.slice(asked).filter(({ how }) => how === 'GET').map(({ path }) => path);
  expect(gets.length === new Set(gets).size, `${gets.length - new Set(gets).size} were asked for twice`);
  return `${was.lost} in ${took} ms, ${net.asks.length - asked} asks`;
};

const TALKS = ['random', 'tech', 'music'].map((slug, i) => ({ ...BOARD, slug, title: slug, hue: 30 + i * 110, threads: 4, posts: 20, images: 4, category: 'main' }));
const leadOf = (board, i) => `/api/chat-images/${idOf(9, board * 10 + i)}`;
const cardOf = (board, i) => ({ slug: `c${board}${i}`, board: TALKS[board].slug, subject: `talk ${board}${i}`, opNum: i + 1, opName: null, createdAt: NOW - i * 36e5, bumpedAt: NOW - i * 6e5, lastPostAt: NOW - i * 6e5, replies: 4, images: 1, views: 9, sticky: false, sunk: false, archived: false, closed: false, excerpt: 'a few words', opText: 'a few words', thumb: leadOf(board, i), video: board === 1 && i === 1, last: [] });
const LISTS = TALKS.map((talk, board) => ({ slug: talk.slug, threads: Array.from({ length: 4 }, (_, i) => cardOf(board, i)), next: null }));
const VISITED = LISTS.flatMap(({ slug, threads }, board) => threads.map((one, i) => ({ board: slug, hue: TALKS[board].hue, slug: one.slug, subject: one.subject, archived: false, excerpt: 'a few words', text: 'a few words', thumb: one.thumb, video: one.video, no: i + 1, replies: 4, images: 1, at: one.createdAt })));
const TALK = {
  '/api/groups/trending': { updated_at: 1, groups: [] },
  '/api/explore': { yours: [], discover: [], groups_per_owner: 3 },
  '/api/boards': { boards: TALKS, totals: { threads: 12, posts: 60, images: 12, archived: 0 }, at: NOW },
  '/api/board-threads': { boards: LISTS },
  '/api/boards/random/threads': { board: TALKS[0], threads: LISTS[0].threads, next: null },
  '/api/boards/random/threads/c00': { board: TALKS[0], thread: { subject: 'talk 00', archived: false, closed: false, posts: [{ ...postOf(0), author: undefined }], hasMoreAfter: false } },
  '/api/feed': { posts: LISTS.flatMap(({ slug, threads }, board) => threads.map((one, i) => ({ postId: 500 - board * 10 - i, board: slug, slug: one.slug, subject: one.subject, text: 'a few words', kind: 'thread', at: one.createdAt, images: [{ id: `p${board}${i}`, src: one.thumb }], audio: null, file: null, reply: null, closed: false, sunk: false }))) },
  '/api/me/board-filters': { hiddenBoards: [], words: [], hiddenThreads: [] },
  '/api/me/threads': { opened: [], posted: VISITED.slice(0, 10) }
};
const leads = (page) =>
  page.evaluate(() => ({
    drawn: [...document.querySelectorAll('img[src^="/api/chat-images/"]')].filter((img) => img.getClientRects().length && img.complete && img.naturalWidth).length,
    places: JSON.stringify([...document.querySelectorAll('a[href^="/board/"], #home-boards, #board-threads')].map((box) => Object.values(box.getBoundingClientRect().toJSON()).map(Math.round)))
  }));
const lookBack = (page) =>
  page.evaluate(async () => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((done) => setTimeout(done, 300));
    }
  });
const quiet = async (net) => {
  for (let last = -1; last !== net.asks.length || !last; await wait(700)) last = net.asks.length;
};
const leadsReturn = async ({ page, net }, until, before = async () => undefined) => {
  await quiet(net);
  await before({ page, net });
  const lost = await leads(page);
  expect(lost.drawn === 0, `${lost.drawn} pictures while the server is down`);
  const down = net.asks.length;
  await lookBack(page);
  await wait(7500);
  const tried = net.asks.slice(down);
  expect(tried.length >= 1 && tried.length < 10 && tried.every(({ how }) => how === 'HEAD'), `${tried.length} asks in 8 seconds after a look back at a server that is down`);
  const asked = net.asks.length;
  net.answer = 200;
  const well = Date.now();
  let now = await leads(page);
  while (Date.now() - well < 40000 && !now.drawn) {
    await wait(50);
    now = await leads(page);
  }
  const took = Date.now() - well;
  await wait(1500);
  now = await leads(page);
  expect(now.places === lost.places, 'something moved');
  const gets = net.asks.slice(asked).filter(({ how }) => how === 'GET').map(({ path }) => path);
  expect(gets.length === new Set(gets).size, `${gets.length - new Set(gets).size} were asked for twice`);
  const asks = net.asks.length - asked;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator(until).last().waitFor({ state: 'attached' });
  await wait(2500);
  const healthy = await leads(page);
  expect(healthy.drawn > 0 && now.drawn === healthy.drawn, `${now.drawn} pictures came back in ${took} ms, a page that was never down has ${healthy.drawn}`);
  return `${now.drawn} in ${took} ms, ${asks} asks`;
};
const talk = (at, until, places, before) => ({ answer: 503, own: TALK, at, until, places, run: (opened) => leadsReturn(opened, until, before) });

const MOJIS = Array.from({ length: 9 }, (_, i) => ({ id: idOf(8, i + 1), name: `face${i}`, group: 'club', by: 'bob', at: 1, badge: null }));
const emoteLine = { ...lineOf(1), id: `${NOW}-0`, text: `hello ${emote(8, 1)}`, reactions: MOJIS.slice(0, 5).map(({ id }) => ({ emoji: id, count: 1, who: ['bob'] })), verified: true, oauth_verified: false, groups: [], avatar: null, channel: 'general' };
const PINNED = { ...emoteLine, text: 'look at these', reactions: [], images: [1, 2, 3].map((i) => idOf(IMAGE, i)), sizes: {}, pinned_by: 'bob', pinned_at: NOW };
const OWNER = { ...ROOM, owner: true, perms: { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true } };
const MOJI = {
  '/api/groups/club': OWNER,
  '/api/groups/club/messages': { general: [emoteLine] },
  '/api/groups/club/emotes': { emotes: MOJIS, max: 50, manage: true },
  '/api/groups/club/channels/general/pins': { pins: [PINNED] },
  '/api/emotes/mine': { emotes: MOJIS, group: 'club', sections: [{ group: 'club', badge: null, emotes: MOJIS }] }
};
const cell = (over) => ({ phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'middle', pad: 12, href: '', title: '', sub: '', md: '', file: 0, bg: 0, ...over });
const ABOUT = {
  '/api/users/bob': { name: 'bob', bio: '', verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true },
  '/api/users/bob/about-blocks': {
    cols: 16, pcols: 3, followers: 3, joined: '2026-11-02T00:00:00Z', avatar: null, socials: { layout: 'row', size: 'medium', links: [] },
    blocks: [
      cell({ id: 'text1', kind: 'text', col: 1, row: 1, w: 16, h: 2, fill: 'card', md: 'words above', html: '<p>words above</p>' }),
      cell({ id: 'image1', kind: 'image', col: 1, row: 3, w: 9, h: 7, file: 7, title: 'a hill' }),
      cell({ id: 'image2', kind: 'image', col: 10, row: 3, w: 7, h: 4, file: 8, href: 'https://example.com/' }),
      cell({ id: 'text2', kind: 'text', col: 1, row: 10, w: 16, h: 2, fill: 'card', md: 'words below', html: '<p>words below</p>' })
    ]
  }
};
const moji = (imgs, around, least, go, places) => ({ answer: 503, own: MOJI, until: '[data-reactions] img', run: (opened) => facesReturn(opened, undefined, { imgs, around, least }), go, places });
const ABOUT_PICTURES = { imgs: '[data-kind="image"] img', around: '[data-kind], [data-kind] *:not(img)', least: 2 };
const aboutPage = (before) => ({ answer: 503, own: ABOUT, at: '/profile/bob', until: ABOUT_PICTURES.imgs, run: (opened) => facesReturn(opened, before, ABOUT_PICTURES) });
const picker = async (page) => {
  await page.locator('#chat-picture').click();
  await page.locator('#chat-picture-emotes').click();
};
const typing = async (page) => {
  await page.locator('#chat-text').click();
  await page.keyboard.type(':fa');
};
const reacting = async (page) => {
  await page.locator('[data-reactions] img').first().waitFor({ state: 'attached' });
  await wait(800);
  await page.locator('[data-line-action="react-more"]').click({ force: true });
};
const settings = async (page) => {
  await page.locator('#manage-tab-emotes').click();
};

const CASES = {
  'the emotes of the picker come back': moji('[data-emote-cell] img', '[data-emote-cell]', 3, picker, ['group', 'phone']),
  'the emotes of the list while typing come back': moji('[data-emote-option] img', '[data-emote-option], [data-emote-option] span', 5, typing, ['group', 'phone']),
  'the emotes under a message come back': moji('[data-reaction] img', '[data-reaction], [data-reaction] span', 5, undefined, ['group', 'phone']),
  'the emotes of the reaction picker come back': moji('[data-reaction-picker] img', '[data-reaction-picker] button', 9, reacting, ['group', 'phone']),
  'the emote on its card comes back': moji('[data-emote-card] img', '[data-emote-card-picture]', 1, (page) => page.locator('#chat-lines [data-media-box]').first().hover(), ['group']),
  "the emotes in a group's settings come back": { ...moji('#emote-grid img', '#emote-grid li', 9, settings, ['group', 'phone']), at: '/groups/club?manage', until: '#emote-grid img' },
  'the pictures of the pins come back': { ...moji('#pin-sheet [data-pin-pictures] img', undefined, 3, (page) => page.locator('#pin-sheet-open').click(), ['phone']), until: '#pin-sheet [data-pin-pictures] img' },
  'the pictures of an about page come back': { ...aboutPage(), places: ['group', 'phone'] },
  'the pictures of an about page come back after a log out': { ...aboutPage(logOut), places: ['group'] },
  'the icon and the banner of a group come back': { answer: 503, own: FACED, at: '/groups/club', until: '#group-banner img', run: facesReturn, places: ['group', 'phone'] },
  'the faces and badges of a thread come back': { answer: 503, own: FACED, at: '/board/random/hello', until: 'img[src*="/avatar?"]', run: facesReturn, places: ['group', 'phone'] },
  'the faces and badges of a thread come back after a log out': { answer: 503, own: FACED, at: '/board/random/hello', until: 'img[src*="/avatar?"]', run: (opened) => facesReturn(opened, logOut), places: ['group'] },
  'the icons and banners of the home page come back': { answer: 503, own: HOME, at: '/', until: '[id^="home-group-row-"] img', run: facesReturn, places: ['group', 'phone'], go: (page, where) => where === 'phone' && page.locator('#home-tab-2').click() },
  'the thread pictures of the home page come back': talk('/', 'a[href^="/board/"]', ['group']),
  'the thread pictures of the home page come back after a log out': talk('/', 'a[href^="/board/"]', ['group'], logOut),
  'the pictures of the bulletin come back': talk('/', 'a[href^="/board/"]', ['phone']),
  'the pictures of the boards page come back': talk('/?view=boards', '#home-boards-map a', ['phone']),
  'the pictures of a board come back': talk('/board/random', 'a[href^="/board/random/"]', ['group', 'phone']),
  'the pictures beside a thread come back': talk('/board/random/c00', 'a[href="/board/random/c01"]', ['group']),
  'broken pictures come back and the line being read stays': {
    answer: 503,
    run: async ({ page, net, root }) => {
      await down({ page, root });
      await readBack(page, root);
      await wait(1500);
      await watch(page, root);
      await wait(300);
      const was = await marks(page, root);
      const from = net.asks.length;
      net.answer = 200;
      const started = Date.now();
      while (Date.now() - started < 30000 && (await marks(page, root)) > 0) await wait(50);
      const took = Date.now() - started;
      expect((await marks(page, root)) === 0, `${await marks(page, root)} of ${was} marks are left after ${took} ms`);
      await wait(600);
      const { above, came } = await looked(page);
      expect(above > 5 && came >= was, `${above} marks above the text, ${came} of ${was} became pictures`);
      const gets = net.asks.slice(from).filter(({ how }) => how === 'GET');
      const twice = gets.length - new Set(gets.map(({ path }) => path)).size;
      expect(twice === 0, `${twice} pictures were asked for twice`);
      return `${was} marks in ${took} ms, ${net.asks.length - from} asks`;
    }
  },
  'a server that is down is asked by one picture at a time, and no mark blinks': {
    answer: 503,
    run: async ({ page, net, root }) => {
      await down({ page, root });
      await watch(page, root);
      const from = net.asks.length;
      await wait(9000);
      const more = net.asks.slice(from);
      expect(more.length >= 1 && more.length <= 8, `${more.length} asks in nine seconds`);
      expect(more.every(({ how }) => how === 'HEAD'), 'a whole picture was asked for');
      const { came } = await looked(page);
      expect(came === 0, `${came} marks went`);
      return `${more.length} asks in 9 s with ${await marks(page, root)} marks`;
    }
  },
  'deleted pictures are not asked for again': {
    answer: 404,
    run: async ({ page, net, root }) => {
      await down({ page, root });
      await wait(3000);
      const from = net.asks.length;
      const emotes = net.asks.filter(({ path }) => path.includes('/emotes/'));
      const drawn = emotes.filter(({ how }) => how === 'GET').length;
      expect(emotes.length <= drawn * 2, `${emotes.length - drawn} looks for emotes that were drawn ${drawn} times`);
      await wait(5000);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await wait(3000);
      expect(net.asks.length === from, `${net.asks.length - from} more asks`);
      return `${emotes.length - drawn} looks for emotes that were drawn ${drawn} times`;
    }
  }
};

(async () => {
  const runs = [];
  const results = [];
  const browsers = [];
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    browsers.push(browser);
    for (const where of Object.keys(ROOTS))
      for (const [name, one] of Object.entries(CASES)) {
        if (one.places && !one.places.includes(where)) continue;
        const title = `${engine} ${where}: ${name}`;
        if (!title.includes(ONLY)) continue;
        runs.push(async () => {
          let opened;
          try {
            opened = await open(browser, where, one);
            console.log(`ok   ${title} (${await one.run(opened)})`);
            results.push(true);
          } catch (e) {
            console.log(`FAIL ${title}: ${e.message.split('\n')[0]}`);
            results.push(false);
          } finally {
            await opened?.context.close();
          }
        });
      }
  }
  const next = async () => {
    for (let run = runs.shift(); run; run = runs.shift()) await run();
  };
  await Promise.all(Array.from({ length: LANES }, next));
  await Promise.all(browsers.map((browser) => browser.close()));
  const passed = results.filter(Boolean).length;
  console.log(`${passed}/${results.length} passed`);
  process.exit(passed && passed === results.length ? 0 : 1);
})();
