const { chromium, webkit } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ROWS = 8;
const HELD = 40;
const USUAL_MS = 600;
const NARROW = { chromium: 768, webkit: process.platform === 'darwin' ? 768 : 774 };
const SETTLE_MS = Number(process.env.SETTLE_MS || USUAL_MS);
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: HELD, images: 0, archived: 0, postMax: 2000 };
const postOf = (id) => ({ postId: id, board: 'random', slug: 'hello', subject: 'hello', kind: 'reply', text: `post ${id}`, images: [], audio: null, file: null, reply: null, at: 1765000000000 + id, closed: false, sunk: false });
const newestFirst = (count) => Array.from({ length: count }, (_, i) => postOf(count - i));
const HELLO = { slug: 'hello', board: 'random', subject: 'hello', opNum: 1, opName: null, createdAt: 1765000000000, bumpedAt: 1765000000000, lastPostAt: 1765000000000, replies: 7, images: 0, views: 1234, sticky: false, sunk: false, archived: false, closed: false, excerpt: 'hello', opText: 'hello', thumb: null, video: false, last: [] };
const CARD_FILE = /\/NewsStart(-[^/]*)?\.(js|again\.js|tsx)(\?|$)/;
const picture = (name) => ({ id: name, src: `/api/chat-images/${name}` });
const drawing = (name, thumb) => {
  const [w, h] = name.includes('tall') ? [900, 1600] : [1200, 800];
  const scale = thumb ? thumb / Math.min(w, h) : 1;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}"><rect width="100%" height="100%" fill="hsl(${(name.length * 47) % 360} 50% 45%)"/><circle cx="50%" cy="40%" r="20%" fill="#fc6"/></svg>`;
};
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`);
};
async function open(browser, count, width = 1440, height = 900, news = [], { files, ...extra } = {}) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce', ...extra });
  await context.addInitScript(() => delete window.SharedWorker);
  const sockets = [];
  await context.routeWebSocket(/.*/, (ws) => {
    sockets.push(ws);
    ws.onMessage((data) => {
      const frame = JSON.parse(data);
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
    ws.send(JSON.stringify({ type: 'ready' }));
  });
  let answer;
  const asked = new Promise((resolve) => (answer = resolve));
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname: p, search } = new URL(route.request().url());
    page.asked.push(p + search);
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (p === '/api/feed') {
      await asked;
      return json({ posts: newestFirst(count) });
    }
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p === '/api/board-threads') return json({ boards: [{ slug: 'random', threads: [HELLO], next: null }] });
    if (p.startsWith('/api/chat-images/')) {
      if (p.includes('held')) return json({ error: 'sensitive' }, 409);
      return route.fulfill({ contentType: 'image/svg+xml', body: drawing(p, Number(search.split('thumb=')[1])) }).catch(() => {});
    }
    if (p === '/api/news') {
      const posts = await news;
      return posts ? json({ posts }) : json(null, 500);
    }
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/me') return json({ error: 'not logged in' }, 401);
    return json(null, 404);
  });
  if (files) await context.route(CARD_FILE, files);
  const page = await context.newPage();
  page.asked = [];
  page.setDefaultTimeout(20000);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector(extra.hasTouch ? 'main' : '#home-feed li');
  return { context, page, answer, live: (id, more) => sockets.at(-1).send(JSON.stringify({ type: 'board_feed', ...postOf(id), ...more })) };
}
const look = (page) =>
  page.evaluate(() => {
    const feed = document.querySelector('#home-feed');
    const box = feed.getBoundingClientRect();
    const list = feed.querySelector('ul').getBoundingClientRect();
    const start = Math.max(box.top, box.top + (list.top + feed.scrollTop - box.top));
    const rows = [...feed.querySelectorAll('li')].map((li) => ({ id: Number(li.querySelector('a')?.hash.slice(2) ?? 0), at: li.getBoundingClientRect() }));
    const seen = rows.filter(({ at }) => at.height > 0 && at.top >= start - 0.5 && at.bottom <= box.bottom + 0.5);
    return { ids: rows.map((row) => row.id).filter(Boolean), seen: seen.map((row) => row.id), top: box.top, height: box.height, scrolled: feed.scrollTop };
  });
const landed = (page, id) => page.waitForSelector(`#home-feed a[href$="#p${id}"]`, { state: 'attached' });
const same = (a, b) => a.join() === b.join();
const range = (from, count) => Array.from({ length: count }, (_, i) => from - i);
async function full(browser, engine) {
  const { context, page, answer, live } = await open(browser, HELD);
  const waiting = await look(page);
  check(`${engine}: loading holds ${ROWS} rows`, waiting.seen.length === ROWS, `${waiting.seen.length}`);
  answer();
  await landed(page, HELD);
  const first = await look(page);
  check(`${engine}: ${ROWS} rows at first`, same(first.seen, range(HELD, ROWS)), `${first.seen.length}`);
  check(`${engine}: nothing moves when posts arrive`, first.top === waiting.top && first.height === waiting.height, `${waiting.top} to ${first.top}`);
  live(HELD + 1);
  await landed(page, HELD + 1);
  const after = await look(page);
  check(`${engine}: still ${ROWS} rows after a live post`, same(after.seen, range(HELD + 1, ROWS)) && after.top === first.top && after.height === first.height, `${after.seen.length}`);
  await page.evaluate(() => (document.querySelector('#home-feed').scrollTop = 240));
  const reading = await look(page);
  live(HELD + 2);
  await landed(page, HELD + 2);
  const read = await look(page);
  check(`${engine}: a live post leaves older rows in place`, reading.seen.length === ROWS && reading.seen[0] === HELD - 9 && same(read.seen, reading.seen), `${reading.seen[0]} to ${read.seen[0]}`);
  await page.evaluate(() => (document.querySelector('#home-feed').scrollTop = 103));
  const t0 = Date.now();
  const place = () => page.evaluate(() => document.querySelector('#home-feed').scrollTop);
  while ((await place()) !== 96 && Date.now() - t0 < SETTLE_MS) await page.waitForTimeout(30);
  const settled = (await place()) === 96;
  const took = Date.now() - t0;
  if (settled && took > USUAL_MS) console.log(`NOTE  ${engine}: the list took ${took} ms to settle on whole rows`);
  await page.waitForTimeout(600);
  const rest = await place();
  check(`${engine}: the list rests on whole rows`, settled && rest === 96, `${rest} after ${took} ms`);
  await page.evaluate(() => (document.querySelector('#home-feed').scrollTop = 0));
  const spot = await page.locator('#home-feed').boundingBox();
  await page.mouse.move(spot.x + 100, spot.y + 60);
  const met = new Set();
  let last = 0;
  let most = 0;
  const note = async () => {
    const now = await look(page);
    for (const id of now.seen) met.add(id);
    const step = Math.abs(now.scrolled - last);
    most = Math.max(most, step);
    last = now.scrolled;
    return step > 0;
  };
  await note();
  let turns = 0;
  for (; turns < 20 && !met.has(1); turns++) {
    await page.mouse.wheel(0, 96);
    for (let i = 0; i < 40 && !(await note()); i++) await page.waitForTimeout(30);
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(100);
      if (!(await note())) break;
    }
  }
  const end = await look(page);
  check(`${engine}: scrolling reaches every older post once`, same(end.ids, range(HELD + 2, HELD + 2)) && end.ids.every((id) => met.has(id)), `${met.size} of ${HELD + 2} in ${turns} turns, ${most}px at most between two looks, not seen: ${end.ids.filter((id) => !met.has(id)).join(', ') || 'none'}`);
  await context.close();
}
async function few(browser, engine) {
  const { context, page, answer } = await open(browser, 3);
  answer();
  await landed(page, 3);
  const { seen } = await look(page);
  const still = await page.evaluate(() => document.querySelector('#home-feed').scrollHeight === document.querySelector('#home-feed').clientHeight);
  check(`${engine}: 3 posts keep ${ROWS} rows and do not scroll`, same(seen, [3, 2, 1, 0, 0, 0, 0, 0]) && still, `${seen}`);
  await context.close();
}
const MIXED = [
  ['מה שלומך היום', '12 people here'],
  ['كيف حالك اليوم', '3) this one'],
  ['מה שלומך היום', 'הכל טוב תודה'],
  ['how are you', '12 people here']
];
async function mixed(browser, engine) {
  const { context, page, answer, live } = await open(browser, 3);
  answer();
  await landed(page, 3);
  for (const [i, [quote, text]] of MIXED.entries()) {
    live(10 + i, { text, reply: { postId: 1, text: quote } });
    await landed(page, 10 + i);
  }
  for (const [i, [quote, text]] of MIXED.entries()) {
    const [said, own] = await page.evaluate(
      ([id, quote, text]) => {
        const row = document.querySelector(`#home-feed a[href$="#p${id}"]`).children[2];
        const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        const boxes = [];
        for (let node = walk.nextNode(); node; node = walk.nextNode()) boxes.push(node);
        const range = document.createRange();
        const spans = (words) => {
          const node = boxes.find((box) => box.data.includes(words));
          return words.split(' ').map((word) => {
            const at = node.data.indexOf(word);
            range.setStart(node, at);
            range.setEnd(node, at + word.length);
            return range.getBoundingClientRect();
          });
        };
        return [quote, text].map(spans).map((words) => ({ left: Math.min(...words.map((word) => word.left)), right: Math.max(...words.map((word) => word.right)) }));
      },
      [10 + i, quote, text]
    );
    check(`${engine}: "${text}" stands after the quote "${quote}"`, own.left >= said.right, `${said.right} then ${own.left}`);
  }
  await context.close();
}
async function noBar(browser, engine, width) {
  const { context, page, answer } = await open(browser, HELD, width);
  answer();
  await landed(page, HELD);
  const at = await page.evaluate(() => {
    const feed = document.querySelector('#home-feed');
    const edge = feed.closest('section').getBoundingClientRect().right;
    const ends = [feed.firstElementChild, feed.firstElementChild.lastElementChild, feed.querySelector('li'), feed.querySelector('li a').lastElementChild];
    const css = getComputedStyle(feed);
    return { bar: feed.offsetWidth - feed.clientWidth, css: css.scrollbarWidth, flow: css.overflowY, over: feed.scrollHeight > feed.clientHeight, gaps: ends.map((el) => edge - el.getBoundingClientRect().right) };
  });
  check(`${engine}: no scroll bar at ${width}px`, at.bar === 0 && (at.css ?? 'none') === 'none' && at.flow === 'auto' && at.over, JSON.stringify(at));
  check(`${engine}: age ends at the right edge at ${width}px`, at.gaps.every((gap) => Math.abs(gap) < 0.5), at.gaps.join(', '));
  const place = () => page.evaluate(() => document.querySelector('#home-feed').scrollTop);
  const rests = async (from) => {
    let last = -1;
    for (let i = 0; i < 100; i++) {
      const now = await place();
      if (now > from && now === last && now % 24 === 0) return now;
      last = now;
      await page.waitForTimeout(100);
    }
    return 0;
  };
  await page.locator('#home-feed li a').first().focus();
  await page.keyboard.press('PageDown');
  const paged = await rests(0);
  check(`${engine}: page down scrolls the list at ${width}px`, paged > 0, `${paged}`);
  await page.evaluate(() => (document.querySelector('#home-feed').scrollTop = 0));
  await page.locator('#home-feed li a').first().focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press(engine === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  const tabbed = await page.evaluate(() => {
    const box = document.querySelector('#home-feed').getBoundingClientRect();
    const row = document.activeElement.getBoundingClientRect();
    return { id: Number(document.activeElement.hash?.slice(2)), shown: row.top >= box.top && row.bottom <= box.bottom + 0.5 };
  });
  check(`${engine}: tab brings later rows into view at ${width}px`, tabbed.id === HELD - 12 && tabbed.shown && (await place()) > 0, JSON.stringify(tabbed));
  await context.close();
}
const LINE = `its made for people who like it and it is pretty cool ${'and more words follow '.repeat(12)}`;
async function preview(browser, engine, width, height) {
  const at = `${engine} at ${width}x${height}`;
  const { context, page, answer, live } = await open(browser, 12, width, height);
  answer();
  await landed(page, 12);
  live(13, { kind: 'thread', subject: 'I love it', text: `${LINE.slice(0, 200)} https://a.example/some/long/address` });
  live(14, { subject: 'a talk', text: 'my own words', reply: { postId: 1, text: 'what was said before' } });
  live(15, { subject: 'only a picture', text: '' });
  await landed(page, 15);
  await page.waitForTimeout(400);
  const before = page.asked.length;
  const shown = () =>
    page.evaluate(() => {
      const tips = [...document.querySelectorAll('[role=tooltip]')].filter((tip) => getComputedStyle(tip).visibility === 'visible');
      return { words: tips.map((tip) => (tip.querySelector('[data-preview]') ? [...tip.querySelectorAll('[data-part]')].map((part) => part.textContent).filter(Boolean) : tip.textContent)), box: tips[0]?.getBoundingClientRect().toJSON(), title: [document.querySelector('#new-title [aria-label]')?.getAttribute('aria-label'), document.querySelector('#new-title').textContent].filter(Boolean).join(' ') };
    });
  const when = async (good) => {
    let now;
    for (let i = 0; i < 100; i++) {
      now = await shown();
      if (good(now)) return now;
      await page.waitForTimeout(40);
    }
    return { ...now, late: true };
  };
  const row = (id) => page.locator(`#home-feed a[href$="#p${id}"]`).boundingBox();
  const over = async (id, right = 200) => {
    const box = await row(id);
    await page.mouse.move(box.x + right, box.y + box.height / 2);
    return box;
  };
  const list = await page.locator('#home-feed').boundingBox();
  let box = await over(13);
  const long = await when(({ words }) => words.length === 1);
  check(`${at}: the card has the subject and the start of the text`, !long.late && long.words[0][0] === 'I love it' && long.words[0][1].startsWith('its made for people') && long.words[0].length === 2, JSON.stringify(long.words));
  const beside = long.box && long.box.left >= list.x + list.width - 0.5 && Math.abs(long.box.top - box.y) < 1;
  check(`${at}: the card is beside the row`, !!long.box && beside && long.box.left >= 0 && long.box.right <= width && long.box.top >= 0 && long.box.bottom <= height, JSON.stringify([long.box, box, list]));
  check(`${at}: the list is held`, long.title === 'paused new posts', long.title);
  await over(14);
  const reply = await when(({ words }) => words.length === 1 && words[0][0] === 'a talk');
  check(`${at}: a reply has its quote`, !reply.late && reply.words[0].join('|') === 'a talk|> what was said before|my own words', JSON.stringify(reply.words));
  await over(15);
  const bare = await when(({ words }) => words.length === 1 && words[0][0] === 'only a picture');
  check(`${at}: a post without words has the subject only`, !bare.late && bare.words[0].length === 1, JSON.stringify(bare.words));
  const most = [];
  for (const id of [15, 14, 13, 12, 11, 10, 9]) {
    await over(id);
    const now = await when(({ words }) => words.length === 1 && words[0].at(-1).startsWith(id > 12 ? '' : `post ${id}`));
    most.push(now.late ? 'late' : now.words.length);
  }
  check(`${at}: one card from row to row`, most.every((count) => count === 1), most.join());
  box = await row(12);
  await page.mouse.move(box.x + box.width - 14, box.y + box.height / 2);
  const age = await when(({ words }) => words.length === 1 && typeof words[0] === 'string');
  check(`${at}: the age has its own bubble alone`, !age.late && /\d/.test(age.words[0]), JSON.stringify(age.words));
  await over(12);
  const back = await when(({ words }) => words.length === 1 && Array.isArray(words[0]));
  check(`${at}: the card is back beside the age`, !back.late, JSON.stringify(back.words));
  const cut = await page.evaluate(
    ([x, y]) => {
      const inside = [];
      for (let el = document.elementFromPoint(x, y); el && el.id !== 'home-feed'; el = el.parentElement) inside.push(getComputedStyle(el).textOverflow);
      const cells = [...document.querySelectorAll('#home-feed li a')].flatMap((row) => [...row.children]);
      return { inside, cut: cells.filter((cell) => cell.scrollWidth > cell.clientWidth).length, look: getComputedStyle(cells[2]).textOverflow, titles: document.querySelectorAll('#home-feed [title]').length };
    },
    [box.x + 90, box.y + box.height / 2]
  );
  check(`${at}: the mouse never meets a cut text`, cut.inside.every((one) => one === 'clip') && cut.cut > 0 && cut.look === 'ellipsis' && cut.titles === 0, JSON.stringify(cut));
  const asked = page.asked.slice(before).filter((p) => !/^\/api\/(groups\/trending|anon-requests)$/.test(p));
  check(`${at}: a hover asks for nothing`, asked.length === 0, asked.join());
  await page.mouse.wheel(0, 96);
  const gone = await when(({ words }) => !JSON.stringify(words).includes('post 12'));
  check(`${at}: the card goes with its row`, !gone.late, JSON.stringify(gone.words));
  await page.mouse.move(2, 2);
  const left = await when(({ words }) => words.length === 0);
  check(`${at}: no card with the mouse away`, !left.late && left.title === 'new posts', JSON.stringify(left));
  await page.keyboard.press('Shift');
  await page.locator('#home-feed a[href$="#p11"]').focus();
  const focused = await when(({ words }) => words.length === 1);
  check(`${at}: keyboard focus shows it`, !focused.late && focused.words[0].at(-1) === 'post 11', JSON.stringify(focused.words));
  await page.keyboard.press('Escape');
  check(`${at}: escape closes it`, !(await when(({ words }) => words.length === 0)).late);
  await context.close();
}
async function pictures(browser, engine, width, height) {
  const at = `${engine} pictures at ${width}x${height}`;
  const { context, page, answer, live } = await open(browser, 3, width, height);
  answer();
  await landed(page, 3);
  live(20, { subject: 'words only', text: 'words' });
  live(21, { subject: '', text: '', images: [picture('land-h')] });
  live(22, { kind: 'thread', subject: 'a clip', text: 'words', file: { kind: 'video', name: 'a.mp4', size: 9, src: '/api/board-files/a', poster: '/api/chat-images/land-g' } });
  live(23, { subject: 'held back', text: 'words', images: ['held-b', 'land-f'].map(picture) });
  live(24, { subject: 'one of two is held back', text: 'words', images: ['land-e', 'held-a'].map(picture) });
  live(25, { subject: 'four', text: LINE, images: ['land-a', 'tall-b', 'land-c', 'land-d'].map(picture) });
  live(26, { subject: 'tall', text: LINE, images: [picture('tall-one')], reply: { postId: 1, text: 'what was said before' } });
  live(27, { subject: 'one', text: LINE, images: [picture('land-one')] });
  await landed(page, 27);
  await page.waitForFunction(() => [21, 22, 24, 25, 26, 27].every((id) => document.querySelector(`#home-feed a[href$="#p${id}"] img`)?.naturalWidth > 0));
  for (let last = -1; last !== page.asked.length; await page.waitForTimeout(600)) last = page.asked.length;
  const before = page.asked.length;
  const list = await page.locator('#home-feed').boundingBox();
  const card = () =>
    page.evaluate(() => {
      const cards = [...document.querySelectorAll('[data-preview]')];
      const [card] = cards;
      const words = card?.querySelector('[data-part="words"]');
      return {
        count: cards.length,
        title: card?.querySelector('[data-part="title"]')?.textContent ?? '',
        head: card?.firstElementChild.textContent,
        box: card?.getBoundingClientRect().toJSON(),
        words: words?.getBoundingClientRect().toJSON(),
        rows: words ? Math.round(words.clientHeight / parseFloat(getComputedStyle(words).lineHeight)) : 0,
        play: !!card?.querySelector('[data-play-mark]'),
        height: card?.querySelector('[data-part="pictures"]')?.getBoundingClientRect().height ?? 0,
        pictures: [...(card?.querySelectorAll('[data-picture]') ?? [])].map((canvas) => ({ src: canvas.dataset.picture.split('/').at(-1), side: Math.min(canvas.width, canvas.height), drawn: canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3] === 255 }))
      };
    });
  const seen = {};
  const sizes = {};
  for (const [id, title, shown] of [
    [27, 'one', ['land-one']],
    [26, 'tall', ['tall-one']],
    [25, 'four', ['land-a', 'tall-b', 'land-c']],
    [24, 'one of two is held back', ['land-e']],
    [23, 'held back', []],
    [22, 'a clip', ['land-g']],
    [21, '', ['land-h']],
    [20, 'words only', []]
  ]) {
    const row = await page.locator(`#home-feed a[href$="#p${id}"]`).boundingBox();
    if (row.y + row.height > height) {
      check(`${at}: "${title}" is below a low window`, height < 700 && id < 23, JSON.stringify(row));
      continue;
    }
    await page.mouse.move(row.x + 150, row.y + row.height / 2);
    let now;
    for (const end = Date.now() + 8000; Date.now() < end; await page.waitForTimeout(30)) {
      now = await card();
      if (now.count !== 1 || now.title !== title || !now.head.startsWith(`0x${id.toString(16).padStart(8, '0')}`)) continue;
      sizes[id] = [...new Set([...(sizes[id] ?? []), `${now.box.width}x${now.box.height}`])];
      if (now.pictures.map(({ src }) => src).join() === shown.join() && now.pictures.every(({ side, drawn }) => side === 320 && drawn)) break;
    }
    seen[id] = now;
    check(`${at}: "${title}" shows ${shown.join() || 'no picture'}`, now.pictures.map(({ src }) => src).join() === shown.join() && now.pictures.every(({ side, drawn }) => side === 320 && drawn), JSON.stringify(now));
    check(`${at}: "${title}" is beside the list, level with its row or moved up`, now.box.left >= list.x + list.width - 0.5 && now.box.right <= width && now.box.top >= 0 && now.box.bottom <= height && (Math.abs(now.box.top - row.y) < 1 || (now.box.top < row.y && Math.abs(now.box.bottom - height) < 5)), JSON.stringify([now.box, row, list]));
    check(`${at}: "${title}" keeps its size`, sizes[id].length === 1, sizes[id].join());
  }
  const long = [27, 26, 25];
  check(`${at}: five whole lines under a picture`, long.every((id) => seen[id].rows === 5 && seen[id].words.bottom <= seen[id].box.bottom), JSON.stringify(long.map((id) => [seen[id].rows, seen[id].words, seen[id].box])));
  check(`${at}: at most 200px of picture, none without one`, Math.abs(seen[26].height - 200) < 1 && seen[27].height > 150 && seen[27].height < 200 && seen[23].height === 0 && (seen[20]?.height ?? 0) === 0, JSON.stringify(long.map((id) => seen[id].height)));
  check(`${at}: only the video has a play mark`, Object.entries(seen).every(([id, { play }]) => play === (id === '22')));
  check(`${at}: the number, the board and the counts`, seen[27].head === '0x0000001b/random/141.2k', seen[27].head);
  const asked = page.asked.slice(before).filter((p) => p.startsWith('/api/chat-images/'));
  const sharp = asked.filter((p) => p.endsWith('?thumb=320'));
  const wanted = ['land-one', 'tall-one', 'land-a', 'tall-b', 'land-c', 'land-e', 'held-a', ...(seen[22] ? ['land-g'] : []), ...(seen[21] ? ['land-h'] : [])].map((id) => `/api/chat-images/${id}?thumb=320`);
  check(`${at}: one sharper picture each, never the original`, new Set(sharp).size === sharp.length && wanted.every((p) => page.asked.includes(p)) && asked.every((p) => wanted.includes(p) || p.includes('held')), page.asked.join());
  await context.close();
}
const NEWS = [
  { id: 'n1', slug: 'a-list', title: 'a list and two parts', body: 'the first part has **bold** words\n\n- one thing\n- [another thing](/board/random)\n\nthe second part', publishedAt: new Date(2026, 11, 18, 12).getTime() },
  { id: 'n2', slug: 'a-long-one', title: 'a long one', body: Array.from({ length: 40 }, (_, i) => `line ${i} of the long news`).join('\n'), publishedAt: new Date(2026, 11, 11, 12).getTime() },
  { id: 'n3', slug: 'no-words', title: 'no words', body: '', publishedAt: new Date(2026, 11, 4, 12).getTime() }
];
const newsBox = (page) =>
  page.evaluate(() => {
    const box = (el) => (({ left, top, right, bottom }) => ({ left, top, right, bottom }))(el.getBoundingClientRect());
    const news = document.querySelector('#home-news');
    const section = news.closest('section');
    const words = section.querySelector('#home-news-failed p, #home-news-empty');
    const range = document.createRange();
    if (words) range.selectNodeContents(words);
    return {
      text: section.innerText.trim(),
      heading: box(section.querySelector('h2')),
      news: box(news),
      feed: box(document.querySelector('#home-feed')),
      rows: [...news.children].map(box),
      words: words && box(range)
    };
  });
async function newsLevel(browser, engine, width) {
  const at = `${engine} site news at ${width}px`;
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `m${i}`, slug: `news-${i}`, title: `news ${i}`, body: `words ${i}`, publishedAt: 1765000000000 - i * 86400000 }));
  const near = (a, b) => Math.abs(a - b) < 0.5;
  const places = ({ heading, news, feed, rows }) => JSON.stringify([heading, news, feed, rows]);
  const whole = ({ heading, news, feed, rows }) =>
    near(news.top, feed.top) && near(news.bottom, feed.bottom) && near(news.top, heading.bottom) && rows.length === ROWS && near(rows[0].top, news.top) && near(rows.at(-1).bottom, news.bottom) && rows.every((row) => near(row.bottom - row.top, (news.bottom - news.top) / ROWS));
  let arrive;
  const { context, page, answer } = await open(browser, 12, width, 900, new Promise((resolve) => (arrive = resolve)));
  answer();
  await landed(page, 12);
  const loading = await newsBox(page);
  check(`${at}: only the heading is over the rows while loading`, loading.text === 'site news', JSON.stringify(loading.text));
  check(`${at}: starts and ends level with new posts while loading`, whole(loading), JSON.stringify(loading));
  arrive(many);
  await page.waitForSelector('#home-news a');
  const full = await newsBox(page);
  check(`${at}: the words title, text and age are gone`, /^site news\s+news 0\s+words 0/.test(full.text) && !/\b(title|text|age)\b/.test(full.text), JSON.stringify(full.text.slice(0, 60)));
  check(`${at}: nothing moves when the news arrive`, places(full) === places(loading), JSON.stringify([loading, full]));
  await context.close();
  for (const [name, answered, id] of [['failed', null, '#home-news-failed'], ['empty', [], '#home-news-empty']]) {
    const next = await open(browser, 12, width, 900, answered);
    next.answer();
    await landed(next.page, 12);
    await next.page.waitForSelector(id);
    const now = await newsBox(next.page);
    check(`${at}: the ${name} words are in the middle, nothing moves`, places(now) === places(loading) && near((now.words.top + now.words.bottom) / 2, (now.news.top + now.news.bottom) / 2), JSON.stringify(now));
    await next.context.close();
  }
}
async function newsCard(browser, engine, width, height) {
  const at = `${engine} news at ${width}x${height}`;
  const { context, page, answer } = await open(browser, 12, width, height, NEWS);
  answer();
  await landed(page, 12);
  await page.waitForSelector('#home-news a');
  await page.waitForTimeout(600);
  const before = page.asked.length;
  const row = (i) => page.locator('#home-news a').nth(i).boundingBox();
  const shown = () =>
    page.evaluate(() => {
      const tips = [...document.querySelectorAll('[role=tooltip]')];
      const words = tips[0]?.querySelector('[data-part="words"]');
      const style = words && getComputedStyle(words);
      return {
        cards: tips.map((tip) => (tip.querySelector('[data-preview]') ? ['head', 'title', 'words'].map((part) => tip.querySelector(`[data-part="${part}"]`)?.innerText ?? '') : tip.textContent)),
        box: tips[0]?.getBoundingClientRect().toJSON(),
        soft: (style?.maskImage || style?.webkitMaskImage || 'none') !== 'none',
        high: words?.clientHeight ?? 0,
        marks: ['strong', 'ul li'].every((tag) => words?.querySelector(tag)),
        presses: tips[0]?.querySelectorAll('a, button').length
      };
    });
  const when = async (good) => {
    let now;
    for (let i = 0; i < 100; i++) {
      now = await shown();
      if (good(now)) return now;
      await page.waitForTimeout(40);
    }
    return { ...now, late: true };
  };
  const titled = (title) => when(({ cards }) => cards.length === 1 && cards[0][1] === title);
  const over = async (i, right = 60) => {
    const box = await row(i);
    await page.mouse.move(box.x + right, box.y + box.height / 2);
  };
  const rest = await row(0);
  await over(0);
  const first = await titled(NEWS[0].title);
  check(`${at}: the card has the date, the title and the text`, !first.late && first.cards[0][0] === 'dec 18 2026' && ['the first part has bold words', 'one thing', 'another thing', 'the second part'].every((words) => first.cards[0][2].includes(words)) && first.marks && !first.soft, JSON.stringify(first));
  check(`${at}: nothing in it can be pressed`, first.presses === 0, `${first.presses}`);
  check(`${at}: it is left of the row, level with it`, !!first.box && Math.abs(first.box.right - (rest.x - 8)) < 1 && Math.abs(first.box.top - rest.y) < 1 && first.box.left >= 0 && first.box.bottom <= height, JSON.stringify([first.box, rest]));
  check(`${at}: the row stays in place`, JSON.stringify(await row(0)) === JSON.stringify(rest));
  await over(1);
  await page.waitForTimeout(50);
  const swapped = await shown();
  check(`${at}: the next row swaps it at once`, swapped.cards.length === 1 && swapped.cards[0][1] === NEWS[1].title, JSON.stringify(swapped.cards));
  const long = await titled(NEWS[1].title);
  check(`${at}: long news ends softly after 12 lines`, long.soft && long.high === 192 && long.box.top >= 0 && long.box.bottom <= height, JSON.stringify([long.soft, long.high, long.box]));
  await over(2);
  const bare = await titled(NEWS[2].title);
  check(`${at}: news without words has its title`, !bare.late && bare.cards[0][2] === '', JSON.stringify(bare.cards));
  const last = await row(2);
  await over(2, last.width - 14);
  const age = await when(({ cards }) => cards.length === 1 && typeof cards[0] === 'string');
  check(`${at}: the age has its own label alone`, !age.late && /\d/.test(age.cards[0]), JSON.stringify(age.cards));
  await over(2);
  check(`${at}: the card is back beside the age`, !(await titled(NEWS[2].title)).late);
  await page.mouse.move(width / 2, 6);
  check(`${at}: it closes when the mouse leaves`, !(await when(({ cards }) => cards.length === 0)).late);
  await page.keyboard.press('Shift');
  await page.locator('#home-news a').first().focus();
  check(`${at}: keyboard focus shows it`, !(await titled(NEWS[0].title)).late);
  await page.keyboard.press('Escape');
  check(`${at}: escape closes it`, !(await when(({ cards }) => cards.length === 0)).late);
  const asked = page.asked.slice(before).filter((p) => /news|images/.test(p));
  check(`${at}: a hover asks for nothing`, asked.length === 0, asked.join());
  await over(0);
  await titled(NEWS[0].title);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForURL(/\/news#a-list$/);
  check(`${at}: a press opens the news and the card goes`, !(await when(({ cards }) => cards.length === 0)).late);
  await context.close();
}
async function newsLate(browser, engine) {
  let asks = 0;
  let mode = 'held';
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const { context, page, answer } = await open(browser, 12, 1280, 800, NEWS, {
    files: async (route) => {
      asks += 1;
      if (mode === 'held') await held;
      if (mode === 'cut') return route.abort('connectionfailed').catch(() => {});
      if (mode === 'gone') return route.fulfill({ status: 404, body: '' }).catch(() => {});
      return route.continue().catch(() => {});
    }
  });
  answer();
  await page.waitForSelector('#home-news a');
  await page.evaluate(() => {
    window.__kept = true;
    window.__seen = [];
    const look = () => {
      const card = document.querySelector('[data-preview]');
      if (card) {
        const { width, height } = card.getBoundingClientRect();
        window.__seen.push(`${width}x${height} ${card.innerText.replace(/\s+/g, ' ')}`);
      }
      requestAnimationFrame(look);
    };
    look();
  });
  const count = () => page.locator('[data-preview]').count();
  const over = async (i) => {
    const box = await page.locator('#home-news a').nth(i).boundingBox();
    await page.mouse.move(box.x + 60, box.y + box.height / 2);
  };
  await over(0);
  await page.waitForTimeout(1000);
  const early = await count();
  mode = 'open';
  release();
  await page.waitForSelector('[data-preview]');
  await page.waitForTimeout(400);
  const seen = await page.evaluate(() => [...new Set(window.__seen)]);
  check(`${engine}: a card whose file is a second late opens whole`, early === 0 && asks > 0 && seen.length === 1 && seen[0].includes(NEWS[0].title) && seen[0].includes('the second part'), JSON.stringify([early, asks, seen]));
  await context.close();
  for (const lost of ['cut', 'gone']) {
    mode = lost;
    asks = 0;
    const errors = [];
    const next = await open(browser, 12, 1280, 800, NEWS, {
      files: (route) => {
        asks += 1;
        if (mode === 'cut') return route.abort('connectionfailed').catch(() => {});
        if (mode === 'gone') return route.fulfill({ status: 404, body: '' }).catch(() => {});
        return route.continue().catch(() => {});
      }
    });
    next.page.on('pageerror', (e) => errors.push(e.message));
    next.answer();
    await next.page.waitForSelector('#home-news a');
    await next.page.evaluate(() => (window.__kept = true));
    const row = await next.page.locator('#home-news a').first().boundingBox();
    const hover = () => next.page.mouse.move(row.x + 60, row.y + row.height / 2);
    await hover();
    await next.page.waitForTimeout(2500);
    const none = await next.page.locator('[data-preview]').count();
    const kept = await next.page.evaluate(() => window.__kept === true && document.querySelectorAll('#home-news a').length === 3);
    check(`${engine}: a file that is ${lost} leaves the page as it is, with no card`, none === 0 && kept && asks > 0 && errors.length === 0, JSON.stringify([none, kept, asks, errors]));
    mode = 'open';
    await next.page.mouse.move(640, 6);
    await next.page.waitForTimeout(200);
    await hover();
    const back = await next.page.waitForSelector('[data-preview]', { timeout: 8000 }).then(
      () => true,
      () => false
    );
    check(`${engine}: the next hover after a file was ${lost} brings the card`, back && (await next.page.evaluate(() => window.__kept === true)), `${asks} asks`);
    await next.context.close();
  }
}
async function newsTap(browser, engine) {
  let files = 0;
  const { context, page, answer } = await open(browser, 3, 1024, 768, NEWS, {
    hasTouch: true,
    isMobile: true,
    files: (route) => {
      files += 1;
      return route.continue().catch(() => {});
    }
  });
  answer();
  await page.waitForSelector('#home-news a');
  await page.waitForTimeout(3000);
  const asked = files;
  await page.evaluate(() => {
    window.__cards = 0;
    new MutationObserver(() => (window.__cards += document.querySelectorAll('[data-preview]').length)).observe(document.body, { childList: true, subtree: true });
  });
  await page.locator('#home-news a').first().tap();
  await page.waitForURL(/\/news#a-list$/);
  await page.waitForTimeout(700);
  const cards = await page.evaluate(() => window.__cards);
  check(`${engine}: a tap opens the news with no card`, cards === 0, `${cards}`);
  check(`${engine}: touch never asks for the card's file`, asked === 0, `${asked}`);
  await context.close();
}
(async () => {
  await Promise.all(
    [chromium, webkit].map(async (type) => {
      const browser = await type.launch(type.name() === 'chromium' ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {});
      try {
        await Promise.all([full(browser, type.name()), few(browser, type.name()), mixed(browser, type.name()), noBar(browser, type.name(), NARROW[type.name()]), noBar(browser, type.name(), 1280), preview(browser, type.name(), 1440, 900), preview(browser, type.name(), 800, 640), pictures(browser, type.name(), 1440, 900), pictures(browser, type.name(), 1280, 620), newsLevel(browser, type.name(), NARROW[type.name()]), newsLevel(browser, type.name(), 1440), newsCard(browser, type.name(), 1280, 800), newsCard(browser, type.name(), 1600, 900), newsTap(browser, type.name()), newsLate(browser, type.name())]);
      } catch (e) {
        check(`${type.name()}: ran to the end`, false, e.message);
      }
      await browser.close();
    })
  );
  process.exit(failed ? 1 : 0);
})();
