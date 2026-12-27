const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 2);
const MOST = Number(process.env.MOST || 1500);
const NOW = Date.parse('2026-12-20T12:00:00Z');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const fill = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));

const REAL = [
  'שלום לכולם, מישהו מכיר מקום טוב לקפה ליד התחנה המרכזית?',
  'שלום hello עולם 2024, נפגש ב-5:30 ביום 24.12.2024 😀 תודה!',
  'مرحبا hello بالعالم، رقمي ١٢٣٤ أو 5678 (GitHub) 😀 شكرا',
  'השתמשנו ב-React ו-TypeScript עם ה-API של ה-Vercel בגרסה 5.2 '.repeat(20),
  'سلام، من با React و TypeScript کار می‌کنم، نسخهٔ ۵٫۲ '.repeat(20),
  'an english line with שלום עולם and مرحبا بالعالم inside, then 42.',
  'כתבה https://he.site.example/חדשות/2024/05/כתבה-מספר-12345?a=whatsapp וגם https://a.example/one-two',
  'א=1,ב=2,ג=3,ד=4,ה=5,ו=6,ז=7,ח=8,ט=9',
  '漢字かな交じり文と hello を混ぜた文です。한국어도 있습니다.',
  'नमस्ते दुनिया, यह एक परीक्षण है। ภาษาไทยก็มี',
  `a long address https://a.example/${'final-office_flow%20'.repeat(24)}?token=${'f'.repeat(200)}`,
  `key ${'A1b2C3d4'.repeat(170)}`,
  'plain words, nothing else in here',
  `😀 https://a.example/one?X-Amz-Signature=${'A1b2C3d4'.repeat(100)}`,
  `she said \u201clook\u201d https://a.example/one?token=${'f0e1d2c3'.repeat(100)}`,
  `😀 ${'ه'.repeat(120)}`,
  'да\n'.repeat(300),
  'วันนี้อากาศดีมากเราจึงไปเดินเล่นที่สวนสาธารณะกับเพื่อนแล้วก็กินข้าวด้วยกัน'.repeat(10)
];
const glued = (n, words) => many(n, (i) => words[i % words.length]).join(',');
const TONGUES = [
  ['מילים לשיעור אנגלית', ['tree=עץ', 'car=מכונית', 'milk=חלב', 'door=דלת', 'moon=ירח'], ['דנה+052-3456789', 'אורי+054-1234567', 'מאיה+050-7654321']],
  ['قائمة الصف الأول', ['tree=شجرة', 'car=سيارة', 'milk=حليب', 'door=باب', 'moon=قمر'], ['سارة+052-3456789', 'عمر+054-1234567', 'ليلى+050-7654321']],
  ['واژه های درس اول', ['tree=درخت', 'car=ماشین', 'milk=شیر', 'door=در', 'moon=ماه'], ['مریم+052-3456789', 'رضا+054-1234567', 'نگار+050-7654321']]
];
const LISTS = TONGUES.flatMap(([title, words, people]) => [...[27, 45, 62, 200].map((n) => `${title}\n${glued(n, words)}`), `${title}\n${glued(45, people)}`]);
const LEAK = '\u2069\u202c\u202ehello there';
const SIGNS = [[0x1b44], [0x102b], [0x5b7, 0x661], [0x661, 0x31], [0x1a68, 0x1a08], [0x61, 0x1712], [0xc2b, 0xc04]].map((codes) => String.fromCodePoint(...codes));
const EMOJI = [[0x1f54a, 0x1f385], [0x1f1e6, 0x7d5], [0x1f3fb], [0x65b, 0x3000], [0x1f34b, 0x1f3ff], [0x1f54a, 0x1f385, 0x2764], [0x1f54a, 0x1f385, 0x2600], [0x1f54a, 0x1f385, 0x2764, 0x1f54a, 0x2764]].map((codes) => String.fromCodePoint(...codes));
const rowOf = (unit, n) => unit.repeat(Math.floor(n / unit.length));
const TEXTS = {
  emoji: (n) => (i) => rowOf(EMOJI[i % EMOJI.length], n),
  signs: (n) => (i) => fill(SIGNS[i % SIGNS.length], n),
  letters: (n) => () => fill('aא', n),
  arabic: (n) => () => fill('aאا', n),
  unbroken: (n) => () => fill('ا', n),
  mongolian: (n) => () => fill('ᠠ', n),
  marks: (n) => () => fill('\u202e\u2067aאا\u2066', n),
  sentences: (n) => () => fill('مرحبا بالعالم اليوم ', n),
  near: (n) => () => fill('سa', Math.min(n, 390)),
  under: (n) => () => fill('سa', Math.min(n, 520)),
  commas: (n) => () => fill('א, a, ', n),
  words: (n) => () => fill('שלום, hello, עולם, world, ', n),
  lists: (n) => (i) => LISTS[i % LISTS.length].slice(0, n),
  leak: () => () => LEAK,
  plain: (n) => () => fill('ab ', n),
  real: () => (i) => REAL[i % REAL.length]
};

const person = (name) => ({ name, bio: 'a few words', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true });
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'fo3'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms: { kick: true, ban: true }, roles: [], favorite: false, tab_title: null, pins: { general: many(50, (i) => `m${100 + i}`) }, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (text, i) => ({ id: `m${100 + i}`, from: 'fo3', text, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW + i * 1000, images: [], channel: 'general', reactions: [], pinned_by: 'ann' });
const dm = (text, i) => ({ id: 100 + i, from: 'fo3', to: 'ann', text, at: NOW + i * 60000, images: [] });
const boards = ['tech', 'art', 'food', 'cars'].map((slug, i) => ({ slug, title: slug, hue: 200 + i * 30, slots: 100, threads: 50, posts: 50, images: 0, archived: 0, category: 'main' }));
const [board] = boards;
const card = (text, i) => ({
  slug: `t${i}-g`, board: 'tech', subject: i % 2 ? '' : `thread ${i}`, opNum: i + 1, opName: null, createdAt: NOW - i * 60000, bumpedAt: NOW - i * 60000, lastPostAt: NOW - i * 60000, replies: 1, images: 0, views: 3, sticky: false, sunk: false,
  excerpt: text.slice(0, 140), opText: text, thumb: null, last: [{ no: 900 + i, name: 'fo3', at: NOW - i * 60000, text: text.slice(0, 300), thumb: null }]
});

const news = (text, i) => ({ postId: 5000 + i, board: 'art', slug: `t${i % 50}-art`, subject: `thread ${i}`, kind: 'reply', text: text.slice(0, 280), images: [], reply: { text: REAL.includes(text) ? text : LEAK }, at: NOW + i * 1000, closed: false, sunk: false });
const post = (text, i) => ({ id: i + 1, text, at: NOW + i * 60000, op: i === 0, images: [], audio: null, file: null, reply: null });

function answer(p, words) {
  const hits = (n, of) => many(n, (i) => of(words(i), i));
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: hits(50, line) };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/members/fo3') return members[1];
  if (p === '/api/groups/club/members/fo3/messages') return { lines: hits(50, line), next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: hits(50, line) };
  if (p.startsWith('/chat/') && p.endsWith('/search')) return { lines: hits(50, line) };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/groups') return [group];
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/following') return [{ ...person('fo3'), followed_at: '2026-12-02T00:00:00Z', mutual: true }];
  if (p === '/api/dms') return [{ id: 'd1', name: 'fo3', verified: true, avatar: null, bio: '', presence: 'online', last: hits(50, dm)[49], unread: 0 }];
  if (p === '/api/dm/fo3') return { name: 'fo3', friends: true, lines: hits(50, dm) };
  if (p === '/api/dm/fo3/search') return { lines: hits(50, dm) };
  if (p === '/api/boards') return { boards, totals: { threads: 200, posts: 50, images: 0, archived: 0 }, at: NOW };
  if (p === '/api/boards/tech/threads') return { board, threads: hits(50, card), next: null };
  const other = boards.find(({ slug }) => p === `/api/boards/${slug}/threads`);
  if (other) return { board: other, threads: hits(50, (text, i) => ({ ...card(text, i), slug: `t${i}-${other.slug}`, board: other.slug })), next: null };
  if (p === '/api/feed') return { posts: hits(72, news) };
  if (p === '/api/me/board-filters') return { hiddenBoards: [], words: [], hiddenThreads: [] };
  if (p === '/api/boards/tech/threads/one') return { board, thread: { subject: 'a thread', archived: false, closed: false, posts: hits(40, post), hasMoreAfter: false } };
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  const user = p.match(/^\/api\/users\/(\w+)$/);
  if (user) return { ...person(user[1]), followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  return undefined;
}

async function open(browser, words, { phone = false, theme = 'dark', view = 'list', shape = 'bubble' }) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(([name, view, shape]) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name }));
    localStorage.setItem('boards:view', view);
    localStorage.setItem('settings.shape', JSON.stringify(shape));
    window.gap = 0;
    let last = performance.now();
    const beat = () => {
      const now = performance.now();
      window.gap = Math.max(window.gap, now - last);
      last = now;
      setTimeout(beat, 10);
    };
    beat();
  }, [theme, view, shape]);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname, words);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(Number(process.env.PATIENCE || 60000));
  return { context, page };
}

const board50 = { n: 2000, path: '/board/tech' };
const thread = { n: 1990, path: '/board/tech/one', rows: '#thread [data-post]', go: async () => undefined };
const openChat = async (page) => {
  await page.evaluate(() => document.querySelector('#friends-manage').click());
  await page.locator('#friend-row-fo3-chat').click();
};
const home = { n: 2000, reply: 280, path: '/', few: 3, more: ['unbroken', 'sentences'], go: async () => undefined };
const club = { n: 1490, path: '/groups/club' };
const PLACES = {
  thread: { ...thread, copy: true },
  'thread, phone': { ...thread, phone: true },
  'group chat': { ...club, copy: true, rows: '#chat [data-id]', few: 0, go: async () => undefined },
  'group chat, phone': { ...club, path: '/groups/club/general', phone: true, rows: '#chat [data-id]', few: 0, go: async () => undefined },
  'private chat': { ...club, copy: true, path: '/profile/fo3', rows: '#friend-chat [data-id]', ready: '#friends-manage', go: openChat },
  'board list': { ...board50, rows: '#board-list article', go: async () => undefined },
  'board list, phone': { ...board50, phone: true, rows: '#phone-board-list > li', go: async () => undefined },
  home: { ...home, shape: 'block', rows: '[data-title=bulletin] a[data-size]' },
  'home, rounded': { ...home, rows: '[data-title=bulletin] a[data-size]' },
  'new posts': { ...home, few: 3, more: [], shown: 280, rows: '#home-feed li' },
  'home, phone': { ...home, phone: true, rows: '#front-page > li' },
  'group search': {
    ...club,
    inline: true,
    rows: '#chat-results li',
    ready: '#group-search',
    go: async (page) => {
      await page.locator('#group-search').fill('words');
      await page.keyboard.press('Enter');
    }
  },
  'chat search': {
    inline: true,
    n: 1490,
    path: '/profile/fo3',
    rows: '#friend-chat-results li',
    ready: '#friends-manage',
    before: async (page) => {
      await openChat(page);
      await page.locator('#friend-chat-search-open').click();
      await page.locator('#friend-chat-search').fill('words');
    },
    go: (page) => page.keyboard.press('Enter')
  },
  'pinned messages': { ...club, inline: true, rows: '#group-pins-list li', ready: '#group-pins-open', go: (page) => page.locator('#group-pins-open').click() },
  "a member's messages": {
    ...club,
    inline: true,
    rows: '#member-info-lines li[data-id]',
    ready: '[data-member=fo3]',
    before: async (page) => {
      await page.locator('[data-member=fo3]').hover();
      await page.locator('[data-card-action=info]').waitFor();
    },
    go: (page) => page.locator('[data-card-action=info]').click()
  }
};

async function show(browser, place, kind, look = {}) {
  const { n, path, rows, few = 20, ready, before, go, phone, shape } = PLACES[place];
  const { context, page } = await open(browser, TEXTS[kind](n), { phone, shape, ...look });
  await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
  if (ready) {
    await page.locator(ready).waitFor();
    await wait(400);
    await before?.(page);
    await wait(200);
    await page.evaluate(() => (window.gap = 0));
    await go(page);
  }
  await page.locator(rows).nth(few).waitFor({ state: 'attached' });
  await page.waitForFunction(
    ([rows, few]) => {
      const row = document.querySelectorAll(rows)[few];
      return !!row && getComputedStyle(row).visibility === 'visible';
    },
    [rows, few]
  );
  await page.evaluate(() => document.fonts.ready);
  await wait(500);
  const gap = Math.round(await page.evaluate(() => window.gap));
  return { context, page, rows, gap };
}

const ordered = (page, rows, texts) =>
  page.evaluate(
    ([rows, texts]) => {
      const HIDDEN = /[\u200b\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
      const nodesIn = (el) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const out = [];
        for (let node = walk.nextNode(); node; node = walk.nextNode()) out.push(node);
        return out;
      };
      const spots = (node, row, most) => {
        const range = document.createRange();
        const from = row.getBoundingClientRect();
        let bottom = from.bottom;
        for (let up = node.parentElement; up !== row; up = up.parentElement) if (getComputedStyle(up).overflowY !== 'visible') bottom = Math.min(bottom, up.getBoundingClientRect().bottom);
        const out = [];
        for (let i = 0; i < node.length && out.length < most; i += 1) {
          if (HIDDEN.test(node.data[i])) continue;
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const { x, y, width } = range.getBoundingClientRect();
          if (y > bottom - 4) break;
          out.push([x - from.x, y - from.y, width]);
        }
        return out;
      };
      const seen = { lines: 0, wrong: [] };
      const found = [...document.querySelectorAll(rows)];
      const units = [...new Set(texts.flatMap((text) => [text, text.replaceAll('\n', ' '), ...text.split('\n')]))].sort((a, b) => a.length - b.length);
      const done = new Set();
      for (const row of found) {
        for (const node of nodesIn(row)) {
          const words = node.data.replaceAll('\u200b', '');
          const line = words.trim().length > 8 && units.find((unit) => unit.startsWith(words.trimEnd()));
          if (!line || done.has(line)) continue;
          done.add(line);
          const el = node.parentElement;
          for (let up = el; up !== row.parentElement; up = up.parentElement) if (getComputedStyle(up).contentVisibility === 'auto') up.style.contentVisibility = 'visible';
          const before = spots(node, row, 3000);
          for (let up = el; up !== row.parentElement; up = up.parentElement) {
            up.style.lineBreak = 'auto';
            if (getComputedStyle(up).unicodeBidi === 'isolate-override') up.style.unicodeBidi = getComputedStyle(up).display === 'inline' ? 'normal' : 'isolate';
          }
          const kept = node.data;
          node.data = line;
          const plain = spots(node, row, before.length);
          node.data = kept;
          const off = before.findIndex((spot, i) => !plain[i] || spot.some((n, j) => Math.abs(n - plain[i][j]) > 0.1));
          seen.lines += 1;
          if (before.length < 8 || off >= 0) seen.wrong.push(`${line.length} letters "${line.slice(0, 10)}" from letter ${off} of ${before.length}`);
        }
      }
      return seen;
    },
    [rows, texts]
  );

const copied = (page, rows, texts) =>
  page.evaluate(
    ([rows, texts]) => {
      for (const row of document.querySelectorAll(rows)) for (const el of row.querySelectorAll('*')) if (getComputedStyle(el).contentVisibility === 'auto') el.style.contentVisibility = 'visible';
      const lost = new Set();
      for (const row of document.querySelectorAll(rows)) {
        getSelection().selectAllChildren(row);
        const words = getSelection().toString();
        for (const text of texts) if (row.textContent.replaceAll('\u200b', '').includes(text) && !words.includes(text)) lost.add(text.slice(0, 20));
      }
      return [...lost];
    },
    [rows, texts]
  );

const turned = (page, rows, leak) =>
  page.evaluate(
    ([rows, leak]) => {
      const range = document.createRange();
      const out = new Set();
      for (const row of document.querySelectorAll(rows)) {
        const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          if (node.data.includes(leak) || node.length < 2) continue;
          let last;
          for (let i = 0; i < node.length; i += 1) {
            range.setStart(node, i);
            range.setEnd(node, i + 1);
            const box = range.getBoundingClientRect();
            if (last && box.width > 0 && Math.abs(box.y - last.y) < 2 && box.x < last.x - 0.5) {
              out.add(node.data.slice(0, 20));
              break;
            }
            if (box.width > 0) last = box;
          }
        }
      }
      return [...out];
    },
    [rows, leak]
  );

module.exports = { PLACES, show };

const CASES = Object.fromEntries(
  Object.keys(PLACES).map((place) => [
    place,
    async (browser) => {
      const seen = {};
      const { n, shown = n, reply = shown, copy, inline, more = [] } = PLACES[place];
      const kinds = process.env.KINDS ? process.env.KINDS.split(',') : ['plain', 'letters', 'arabic', 'marks', 'signs', 'emoji', 'near', 'under', 'commas', 'words', ...more, 'lists', 'leak', 'real'];
      for (const kind of kinds) {
        const { context, page, rows, gap } = await show(browser, place, kind);
        seen[kind] = gap;
        const { typed, waiting } = await page.locator(rows).evaluateAll((found) => ({
          typed: found.filter((row) => [...row.querySelectorAll('*')].some((el) => getComputedStyle(el).unicodeBidi === 'isolate-override')).length,
          waiting: found.filter((row) => [...row.querySelectorAll('*')].some((el) => getComputedStyle(el).contentVisibility === 'auto')).length
        }));
        if (process.env.MEASURE) seen[`${kind} typed`] = typed;
        else expect(typed === 0, `${typed} ${kind} rows have their letters forced into one direction`);
        if (kind === 'real' && !process.env.MEASURE) {
          if (inline) expect(waiting === 0, `${waiting} rows people write are not drawn behind the name`);
        }
        if (kind === 'lists') {
          const { lines, wrong } = await ordered(page, rows, LISTS.flatMap((text) => [text.slice(0, shown), text.slice(0, reply)]));
          seen['lines compared'] = lines;
          expect(lines > 0, 'no line of a list was found');
          expect(wrong.length === 0, `${wrong.length} of ${lines} lines of lists are not where an unprotected text has them: ${wrong.slice(0, 3).join('; ')}`);
        }
        if (kind === 'leak' || kind === 'plain') {
          const others = await turned(page, rows, LEAK.slice(-5));
          expect(others.length === 0, `direction marks turn the text beside them: ${others.join(', ')}`);
        }
        if (copy && ['lists', 'marks', 'letters', 'signs', 'emoji'].includes(kind)) {
          const lost = await copied(page, rows, kind === 'lists' ? LISTS.flatMap((text) => text.slice(0, n).split('\n')) : (kind === 'emoji' ? EMOJI : SIGNS).map((_, i) => TEXTS[kind](n)(i)));
          expect(lost.length === 0, `${kind}: ${lost.length} texts are copied with other letters: ${lost.slice(0, 3).join('; ')}`);
        }
        await context.close();
      }
      if (!process.env.MEASURE) for (const kind of kinds.filter((kind) => !['plain', 'real', 'lists', 'leak'].includes(kind))) expect(seen[kind] < seen.plain + MOST, `${kind} stopped the page for ${seen[kind]} ms, plain words for ${seen.plain}`);
      return JSON.stringify(seen);
    }
  ])
);

async function main() {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const left = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    const lane = async () => {
      for (let next = left.shift(); next; next = left.shift()) {
        const [name, run] = next;
        try {
          console.log(`ok   ${engine} ${name} ${await run(browser)}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL ${engine} ${name}: ${String(e.message).split('\n').slice(0, 4).join(' ')}`);
        }
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
}

if (require.main === module) main();
