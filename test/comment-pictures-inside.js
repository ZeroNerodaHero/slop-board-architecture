const { chromium, webkit } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const UID = '00000000-0000-0000-0000-000000000001';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const LONG = 40;
const SHORT = 2;
const UPLOAD_MS = 700;
const GROWTH = 130;
const AT_END = 40;
const ROUNDING = Number(process.env.ROUNDING || 4);
const postOf = (id) => ({ id, text: `line ${id}`, at: 1765000000000 + id * 60000, op: id === 1, images: [], audio: null, file: null, reply: null });
const PHONE = { isMobile: true, hasTouch: true };
const VIEWS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  'short window': { viewport: { width: 1280, height: 420 } },
  phone: { viewport: { width: 390, height: 844 }, ...PHONE },
  'phone, keyboard open': { viewport: { width: 390, height: 400 }, ...PHONE },
  'phone on its side, keyboard open': { viewport: { width: 667, height: 200 }, ...PHONE }
};
const TINY = 'phone on its side, keyboard open';
const LONG_NAME = 'a very long file name that never fits under one small picture.png';
const picture = (i, name = `p${i}.png`) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from([i])]) });
const pictures = (count) => Array.from({ length: count }, (_, i) => picture(i));
const TEXT = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('some words') };
const TALL = Array.from({ length: 6 }, (_, i) => `row ${i + 1}`).join('\n');
const results = [];
async function step(name, fn) {
  try {
    const info = await fn();
    results.push(true);
    console.log(`PASS  ${name.padEnd(84)} ${info || ''}`);
    return true;
  } catch (e) {
    results.push(false);
    console.log(`FAIL  ${name.padEnd(84)} ${e.message.split('\n')[0]}`);
    return false;
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
async function open(browser, { view = 'desktop', shape = 'block', count = LONG, sends = 201, live = false } = {}) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ ...VIEWS[view], serviceWorkers: 'block' });
  await context.addInitScript((shape) => {
    delete window.SharedWorker;
    localStorage.setItem('nick', JSON.stringify('billy'));
    localStorage.setItem('settings.shape', JSON.stringify(shape));
  }, shape);
  await context.routeWebSocket(/.*/, () => {});
  let push = () => {};
  let answer = () => {};
  const answered = new Promise((done) => (answer = done));
  if (live)
    await context.routeWebSocket(/\/rt$/, (ws) => {
      push = (frame) => ws.send(JSON.stringify(frame));
      ws.onMessage((raw) => {
        const said = JSON.parse(String(raw));
        if (said.type === 'hello') push({ type: 'ready' });
        if (said.type === 'sub') push({ type: 'subbed', rev: said.rev, topics: said.topics, refused: [], evicted: [] });
      });
    });
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  let uploads = 0;
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (p === '/api/board-images' || p === '/api/board-files') {
      uploads += 1;
      const id = `upload-${uploads}`;
      await new Promise((done) => setTimeout(done, UPLOAD_MS));
      return json({ id }, 201);
    }
    if (req.method() === 'POST' && p.endsWith('/posts') && live) {
      const post = { ...postOf(count + 1), text: 'sent', images: [1, 2, 3].map((id) => ({ id: `sent-${id}`, aspect: 1 })) };
      push({ type: 'board_post', board: 'random', slug: 'hello', post, closed: false });
      await answered;
      return json({ post }, 201);
    }
    if (req.method() === 'POST' && p.endsWith('/posts')) return sends === 201 ? json({ post: { ...postOf(count + 1), text: 'sent' } }, 201) : json({ error: 'could not save' }, sends);
    if (p === '/api/me') return json({ id: UID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/explore') return json({ yours: [], discover: [], groups_per_owner: 3 });
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p === '/api/board-threads') return json({ boards: [{ slug: 'random', threads: [], next: null }] });
    if (p === '/api/me/board-filters') return json({ words: [] });
    if (p === '/api/feed') return json({ posts: [] });
    if (p.endsWith('/mine')) return json({ postIds: [] });
    if (/\/threads\/[^/]+$/.test(p)) return json({ board: BOARD, thread: { subject: 'hello', archived: false, closed: false, posts: Array.from({ length: count }, (_, i) => postOf(i + 1)), hasMoreAfter: false } });
    if (p.endsWith('/threads')) return json({ board: BOARD, threads: [], next: null });
    if (['/api/following', '/api/groups', '/api/search', '/api/dms'].includes(p)) return json([]);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/board/random/hello`, { waitUntil: 'domcontentloaded' });
  await page.locator('#reply-text').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(400);
  return { context, page, answer };
}
const calm = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 30)))));
const slid = (page) => page.waitForFunction(() => !document.getAnimations().some((a) => a.effect?.target?.matches('#reply-tray [data-reorder-item]')));
const tiles = (page, n) => page.waitForFunction((n) => document.querySelectorAll('#reply-tray [data-attach-tile]').length === n, n);
const attach = async (page, files, total = files.length) => {
  await page.setInputFiles('#reply-image-file', files);
  await tiles(page, total);
  await calm(page);
};
const strip = async (page) => {
  while (await page.locator('#reply-tray button[aria-label="remove"]').count()) await page.locator('#reply-tray button[aria-label="remove"]').first().evaluate((el) => el.click());
  await page.locator('#reply-tray').waitFor({ state: 'detached' });
  await calm(page);
};
const replyTo = async (page, id) => {
  await page.evaluate((id) => document.querySelector(`#p${id} [data-line-actions] button[aria-label="reply"]`).click(), id);
  await page.locator('#chat-replying').waitFor();
  await calm(page);
};
const cancel = async (page) => {
  await page.locator('#chat-reply-cancel').evaluate((el) => el.click());
  await page.locator('#chat-replying').waitFor({ state: 'detached' });
  await calm(page);
};
const scrollTo = async (page, where) => {
  await page.evaluate((where) => {
    const el = document.querySelector('#thread');
    const end = el.scrollHeight - el.clientHeight;
    el.scrollTop = where === 'end' ? end : where === 'middle' ? Math.round(end / 2) : 0;
  }, where);
  await calm(page);
};
const type = async (page, words) => {
  await page.evaluate((words) => {
    document.querySelector('#reply-text').focus();
    document.execCommand('insertText', false, words);
  }, words);
  await calm(page);
};
const look = (page) =>
  page.evaluate(() => {
    const boxOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const at = (id) => document.querySelector(id);
    const text = at('#reply-text');
    const tray = at('#reply-tray');
    let box = tray?.parentElement ?? null;
    while (box && !box.contains(text)) box = box.parentElement;
    const cs = box && getComputedStyle(box);
    const edged = !!cs && ['Top', 'Right', 'Bottom', 'Left'].every((side) => parseFloat(cs[`border${side}Width`]) > 0 && !/, 0\)|\/ 0\)|transparent/.test(cs[`border${side}Color`]));
    const thread = at('#thread');
    const pinned = getComputedStyle(thread).overflowY === 'auto';
    const frame = thread.getBoundingClientRect();
    const posts = [...thread.querySelectorAll('[data-post]')].map((el) => {
      const r = el.getBoundingClientRect();
      const top = pinned ? Math.max(r.top, frame.top) : r.top;
      const bottom = pinned ? Math.min(r.bottom, frame.bottom) : r.bottom;
      return { id: Number(el.dataset.post), top: r.top, bottom: r.bottom, seen: bottom > top ? { top, bottom } : null };
    });
    const hit = (el) => {
      const r = el.getBoundingClientRect();
      const x = (r.left + r.right) / 2;
      const y = (r.top + r.bottom) / 2;
      return x > 0 && x < innerWidth && y > 0 && y < innerHeight && el.contains(document.elementFromPoint(x, y));
    };
    const cards = [...document.querySelectorAll('#reply-tray [data-attach-tile]')].map((el) => {
      const name = el.querySelector('[data-attach-name]');
      const media = el.querySelector('img, video, svg');
      return { box: boxOf(el), kind: el.dataset.media, primary: el.dataset.primary === 'true', name: name && { ...boxOf(name), text: name.textContent.trim(), cut: name.scrollWidth > name.clientWidth, dots: getComputedStyle(name).textOverflow === 'ellipsis', tall: name.getClientRects().length }, media: boxOf(media) };
    });
    return {
      tray: boxOf(tray),
      box: boxOf(box),
      edged,
      strip: boxOf(at('#chat-replying')),
      dock: boxOf(at('[data-dock]')),
      text: boxOf(text),
      send: boxOf(at('#reply-send') ?? at('#reply-error')),
      line: ['#reply-as', '#reply-attach', '#reply-text'].map((id) => boxOf(at(id))).concat(boxOf(at('#reply-send') ?? at('#reply-error'))),
      reachable: hit(text) && hit(at('#reply-send') ?? at('#reply-error')),
      scroll: thread.scrollTop,
      left: thread.scrollHeight - thread.scrollTop - thread.clientHeight,
      wide: tray ? tray.scrollWidth - tray.clientWidth : 0,
      window: { width: innerWidth, height: innerHeight },
      pinned,
      posts,
      cards
    };
  });
const near = (a, b) => Math.abs(a - b) < 0.6;
const SIDES = ['left', 'top', 'right', 'bottom'];
const same = (a, b) => (!a && !b) || (!!a && !!b && SIDES.every((side) => near(a[side], b[side])));
const within = (a, b) => a.left >= b.left - 0.6 && a.top >= b.top - 0.6 && a.right <= b.right + 0.6 && a.bottom <= b.bottom + 0.6;
const clear = (a, b) => a.bottom <= b.top + 0.6 || b.bottom <= a.top + 0.6;
const lastOf = (now) => now.posts.at(-1);
const sits = (now) => {
  expect(now.tray, 'no pictures');
  expect(now.edged, 'no border goes around the pictures and the typing line');
  expect(within(now.tray, now.box), 'the pictures stick out of the box');
  for (const part of now.line) {
    expect(within(part, now.box), 'the typing line sticks out of the box');
    expect(now.tray.bottom <= part.top + 0.6, `the pictures end at ${now.tray.bottom}, under the top of the typing line at ${part.top}`);
  }
  expect(near(now.box.bottom, Math.max(...now.line.map((part) => part.bottom)) + 4) || near(now.box.bottom, Math.max(...now.line.map((part) => part.bottom)) + 5), 'something sits under the typing line');
  expect(now.reachable, 'the typing line or send is out of reach');
  expect(within(now.box, { left: 0, top: 0, right: now.window.width, bottom: now.window.height }), 'the box leaves the window');
  for (const post of now.posts) if (post.seen) expect(clear(post.seen, now.box), `the box covers post ${post.id}`);
  if (now.strip) expect(now.strip.bottom <= now.box.top + 0.6, 'the reply strip is not on top of the box');
};
const back = (was, now) => {
  for (const key of ['dock', 'text', 'send', 'strip']) expect(same(was[key], now[key]), `${key} is not back in its old place`);
  expect(near(was.scroll, now.scroll), `the thread is at ${now.scroll}, not ${was.scroll}`);
  expect(same({ ...was.posts[0], left: 0, right: 0 }, { ...now.posts[0], left: 0, right: 0 }), 'the posts moved');
};
const shot = (page) => page.locator('#thread-drop, #thread').first().evaluate(() => document.activeElement?.blur()).then(() => page.screenshot({ animations: 'disabled' }));
const barOf = (page) =>
  page.locator('[data-dock]').evaluate((el) => {
    const copy = el.cloneNode(true);
    for (const part of [copy, ...copy.querySelectorAll('*')]) {
      const own = [...part.attributes].sort((a, b) => a.name.localeCompare(b.name));
      for (const { name } of own) part.removeAttribute(name);
      for (const { name, value } of own) if (name !== 'style' || value) part.setAttribute(name, value);
    }
    return copy.outerHTML;
  });
const farthest = (page, a, b) =>
  page.evaluate(
    async (shots) => {
      const [old, now] = await Promise.all(
        shots.map(async (shot) => {
          const img = new Image();
          img.src = `data:image/png;base64,${shot}`;
          await img.decode();
          const ink = new OffscreenCanvas(img.width, img.height).getContext('2d');
          ink.drawImage(img, 0, 0);
          return ink.getImageData(0, 0, img.width, img.height).data;
        })
      );
      if (old.length !== now.length) return 255;
      let most = 0;
      for (let i = 0; i < old.length; i++) most = Math.max(most, Math.abs(old[i] - now[i]));
      return most;
    },
    [a.toString('base64'), b.toString('base64')]
  );
const comesAndGoes = (files, where) => async (page) => {
  await scrollTo(page, where);
  const old = await look(page);
  const oldBar = await barOf(page);
  const oldShot = await shot(page);
  await attach(page, files);
  const now = await look(page);
  sits(now);
  expect(now.pinned === old.pinned, 'the box changed its place in the page');
  expect(near(now.dock.bottom, old.dock.bottom) || !old.pinned, 'the bar did not grow upward');
  expect(same(now.text, old.text) || !old.pinned, 'the typing line moved');
  if (!old.pinned) {
    expect(near(now.dock.top, old.dock.top), 'the box did not grow where it stands');
    expect(near(lastOf(now).bottom, lastOf(old).bottom), 'the posts moved');
  } else if (old.left <= AT_END) {
    const gap = now.dock.top - lastOf(now).bottom;
    expect(gap >= -0.6 && (near(gap, old.dock.top - lastOf(old).bottom) || near(lastOf(now).bottom, lastOf(old).bottom) || near(now.left, 0)), `the last post ends ${gap}px above the box`);
  } else expect(near(now.scroll, old.scroll) && near(now.posts[0].top, old.posts[0].top), 'the reader lost their place');
  await strip(page);
  back(old, await look(page));
  const nowBar = await barOf(page);
  const from = [...oldBar].findIndex((letter, i) => letter !== nowBar[i]);
  expect(nowBar === oldBar, `the bar reads ${nowBar.slice(from - 40, from + 60)} once the pictures are gone, not ${oldBar.slice(from - 40, from + 60)}`);
  const off = await farthest(page, oldShot, await shot(page));
  expect(off <= ROUNDING, `the page looks different by ${off} once the pictures are gone`);
  return `${now.dock.bottom - now.dock.top - (old.dock.bottom - old.dock.top)}px taller`;
};
const EVERY = [
  ['one picture, at the end', comesAndGoes(pictures(1), 'end')],
  ['ten pictures, further up', comesAndGoes(pictures(10), 'middle')],
  ['a text file, at the end', comesAndGoes([TEXT], 'end')],
  [
    'pictures, then a reply',
    async (page, count) => {
      await scrollTo(page, 'end');
      const bare = await look(page);
      await attach(page, pictures(2));
      const old = await look(page);
      sits(old);
      await replyTo(page, count);
      const now = await look(page);
      sits(now);
      for (const key of ['tray', 'box', 'text', 'dock']) expect(same(old[key], now[key]), `${key} moved when the reply started`);
      if (now.strip.top > now.dock.top - 60) expect(clear(lastOf(now), now.strip) || count === LONG, 'the strip covers the last post');
      await cancel(page);
      for (const key of ['tray', 'box', 'text', 'dock']) expect(same(old[key], (await look(page))[key]), `${key} moved when the reply went away`);
      await strip(page);
      back(bare, await look(page));
    }
  ],
  [
    'a reply, then pictures',
    async (page, count) => {
      await scrollTo(page, 'end');
      await replyTo(page, count);
      const old = await look(page);
      await attach(page, pictures(1));
      const now = await look(page);
      sits(now);
      expect(near(old.dock.top - old.strip.bottom, now.dock.top - now.strip.bottom), 'the strip left the top of the box');
      await strip(page);
      back(old, await look(page));
      await attach(page, pictures(1));
      await cancel(page);
      sits(await look(page));
      await strip(page);
    }
  ],
  [
    'a six line comment',
    async (page) => {
      await scrollTo(page, 'end');
      await type(page, TALL);
      const old = await look(page);
      await attach(page, pictures(1));
      sits(await look(page));
      await strip(page);
      const now = await look(page);
      for (const key of ['dock', 'text', 'send']) expect(same(old[key], now[key]), `${key} is not back in its old place`);
      await page.locator('#reply-text').evaluate((el) => {
        el.focus();
        document.execCommand('selectAll');
        document.execCommand('delete');
      });
      await calm(page);
    }
  ]
];
const CARDS = [
  [
    'a card says its file name on one line under the picture',
    async (page) => {
      await attach(page, [picture(0, LONG_NAME), picture(1), TEXT]);
      const { cards } = await look(page);
      const [long, plain, file] = cards;
      for (const card of cards) {
        expect(card.name, 'no file name');
        expect(card.media.bottom <= card.name.top + 0.6 && within(card.name, card.box), 'the name is not under the picture, inside the card');
        expect(card.name.bottom - card.name.top <= 26, `the name is ${card.name.bottom - card.name.top}px tall`);
      }
      expect(long.name.text === LONG_NAME && long.name.cut && long.name.dots, 'the long name is not cut with dots');
      expect(plain.name.text === 'p1.png' && !plain.name.cut, `the short name reads ${plain.name.text}`);
      expect(file.name.text === 'notes.txt', `the file reads ${file.name.text}`);
      await strip(page);
    }
  ],
  [
    'ten pictures are one row that scrolls sideways, and an eleventh stays out',
    async (page) => {
      await attach(page, pictures(1));
      const one = await look(page);
      await strip(page);
      await attach(page, pictures(10));
      const ten = await look(page);
      expect(new Set(ten.cards.map((card) => Math.round(card.box.top))).size === 1, 'more than one row');
      expect(ten.wide > 0, 'the row does not scroll');
      expect(near(one.tray.bottom - one.tray.top, ten.tray.bottom - ten.tray.top), 'ten pictures make a taller box than one');
      await attach(page, [picture(11)], 10);
      sits(await look(page));
      await strip(page);
    }
  ],
  [
    'pressing a picture, the drag handle and its keys still work',
    async (page) => {
      await attach(page, pictures(3));
      const names = async () => (await look(page)).cards.map((card) => card.name.text).join(' ');
      await page.locator('[id^="reply-primary-"]').nth(1).click();
      await calm(page);
      expect((await names()) === 'p1.png p0.png p2.png', `after the press: ${await names()}`);
      expect((await look(page)).cards[0].primary, 'the pressed picture is not the main one');
      await page.locator('[id^="reply-drag-"]').nth(1).focus();
      for (const key of [' ', 'ArrowRight', ' ']) await page.keyboard.press(key);
      await calm(page);
      await slid(page);
      expect((await names()) === 'p1.png p2.png p0.png', `after the keys: ${await names()}`);
      const handle = await page.locator('[id^="reply-drag-"]').nth(2).boundingBox();
      const target = (await look(page)).cards[1].box;
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.left + 10, handle.y, { steps: 6 });
      await page.mouse.up();
      await calm(page);
      expect((await names()) === 'p1.png p0.png p2.png', `after the drag: ${await names()}`);
      await strip(page);
    }
  ],
  [
    'the box grows once, not again when pictures load and upload',
    async (page) => {
      await scrollTo(page, 'end');
      await page.evaluate(() => {
        window.heights = [];
        const dock = document.querySelector('[data-dock]');
        new ResizeObserver(() => window.heights.push(dock.offsetHeight)).observe(dock);
      });
      await calm(page);
      const uploaded = page.waitForResponse((res) => res.url().endsWith('/api/board-images'));
      await attach(page, pictures(2));
      const old = await look(page);
      await uploaded;
      await page.waitForTimeout(300);
      const now = await look(page);
      const heights = await page.evaluate(() => window.heights);
      expect(heights.length === 2, `the bar had the heights ${heights.join(', ')}`);
      for (const key of ['tray', 'box', 'text', 'dock']) expect(same(old[key], now[key]), `${key} moved after the upload`);
      expect(near(old.scroll, now.scroll), 'the thread scrolled after the upload');
      return heights.join(', ');
    }
  ]
];
const FAILED = [
  [
    'a failed send keeps the pictures in the box',
    async (page) => {
      await attach(page, pictures(2));
      const old = await look(page);
      await page.locator('#reply-send').click();
      await page.locator('#reply-error').waitFor();
      await calm(page);
      const now = await look(page);
      sits(now);
      expect(now.cards.length === 2, `${now.cards.length} pictures left`);
      expect(same(old.box, now.box), 'the box moved');
    }
  ],
  [
    'a draft opens again with its pictures in the box',
    async (page) => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await tiles(page, 2);
      await page.waitForTimeout(400);
      const now = await look(page);
      sits(now);
      expect(now.cards.map((card) => card.name.text).join(' ') === 'p0.png p1.png', 'the names are gone');
      expect(near(now.scroll, 0), `the thread opened at ${now.scroll}`);
    }
  ]
];
const SLIPPED = [
  [
    'the error of a failed send stays on its mark when the pictures go',
    async (page) => {
      await attach(page, pictures(1));
      await type(page, 'words');
      await page.locator('#reply-send').click();
      await page.locator('#reply-error-tip').waitFor();
      const apart = () =>
        page.evaluate(() => {
          const [mark, tip] = ['#reply-error', '#reply-error-tip'].map((id) => document.querySelector(id).getBoundingClientRect());
          return mark.top - tip.bottom;
        });
      const old = await apart();
      await strip(page);
      const now = await apart();
      expect(near(old, now), `the words are ${now}px from their mark, not ${old}px`);
    }
  ]
];
const SENT = [
  [
    'a sent comment gives back the bar with the new post above it',
    async (page) => {
      await scrollTo(page, 'end');
      const old = await look(page);
      await attach(page, pictures(2));
      await page.locator('#reply-send').click();
      await page.locator('#reply-tray').waitFor({ state: 'detached' });
      await page.locator(`#p${LONG + 1}`).waitFor();
      await calm(page);
      const now = await look(page);
      expect(same(old.dock, now.dock) && same(old.text, now.text), 'the bar is not back in its old place');
      expect(lastOf(now).bottom <= now.dock.top + 0.6 && lastOf(now).top > 0, 'the new post is out of sight');
    }
  ]
];
const press = (page) => page.locator('#reply-send').click();
const landed = (page) => page.locator(`#p${LONG + 1}`).waitFor();
const closed = async (page) => {
  await page.locator('#reply-tray').waitFor({ state: 'detached' });
  await calm(page);
};
const grow = async (page) => {
  await page.locator(`#p${LONG + 1}`).evaluate((el, by) => {
    el.style.paddingTop = `${by}px`;
  }, GROWTH);
  await calm(page);
};
const inView = async (page, when) => {
  const now = await look(page);
  const { top, bottom } = lastOf(now);
  expect(lastOf(now).id === LONG + 1 && top > 0 && bottom <= now.dock.top + 0.6, `${when}, the new post ends ${bottom - now.dock.top}px under the top of the box`);
};
const kept = async (page, place, when) => {
  const { scroll } = await look(page);
  expect(near(scroll, place), `${when}, the thread is at ${scroll}, not ${place}`);
};
const readUp = async (page) => {
  await scrollTo(page, 'middle');
  return (await look(page)).scroll;
};
const FOLLOWED = [
  [
    'the new post stays in view when it grows late',
    async (page) => {
      await scrollTo(page, 'end');
      await attach(page, pictures(3));
      await press(page);
      await landed(page);
      await closed(page);
      await inView(page, 'once the row closed');
      await grow(page);
      await inView(page, 'once it grew');
    }
  ],
  [
    'a comment sent from further up brings the reader to it',
    async (page) => {
      await attach(page, pictures(3));
      await scrollTo(page, 'middle');
      await press(page);
      await landed(page);
      await closed(page);
      await inView(page, 'once the row closed');
    }
  ],
  [
    'a reader who scrolls up during the upload is left there',
    async (page) => {
      await scrollTo(page, 'end');
      await attach(page, pictures(3));
      await press(page);
      const place = await readUp(page);
      await landed(page);
      await closed(page);
      await grow(page);
      await kept(page, place, 'once it was sent');
    }
  ],
  [
    'a reader who scrolls up once the post is there is left there',
    async (page) => {
      await scrollTo(page, 'end');
      await attach(page, pictures(3));
      await press(page);
      await landed(page);
      await closed(page);
      const place = await readUp(page);
      await grow(page);
      await kept(page, place, 'once it grew');
    }
  ]
];
const EARLY = [
  [
    'the new post is in view when it lands before the row closes',
    async (page, _, answer) => {
      await scrollTo(page, 'end');
      await attach(page, pictures(3));
      await press(page);
      await landed(page);
      expect(await page.locator('#reply-tray').count(), 'the row closed first');
      answer();
      await closed(page);
      await inView(page, 'once the row closed');
      await grow(page);
      await inView(page, 'once it grew');
    }
  ],
  [
    'the new post is in view when it grows before the row closes',
    async (page, _, answer) => {
      await scrollTo(page, 'end');
      await attach(page, pictures(3));
      await press(page);
      await landed(page);
      await grow(page);
      expect(await page.locator('#reply-tray').count(), 'the row closed first');
      answer();
      await closed(page);
      await inView(page, 'once the row closed');
    }
  ],
  [
    'a reader who scrolls up before the row closes is left there',
    async (page, _, answer) => {
      await scrollTo(page, 'end');
      await attach(page, pictures(3));
      await press(page);
      await landed(page);
      const place = await readUp(page);
      expect(await page.locator('#reply-tray').count(), 'the row closed first');
      answer();
      await closed(page);
      await grow(page);
      await kept(page, place, 'once the row closed');
    }
  ]
];
(async () => {
  const browser = await { chromium, webkit }[process.env.ENGINE || 'chromium'].launch();
  const run = async (options, cases) => {
    const { view = 'desktop', shape = 'block', count = LONG } = options;
    const { context, page, answer } = await open(browser, options);
    for (const [name, fn] of cases) {
      const title = `${view}, ${shape}, ${count === LONG ? 'long' : count === SHORT ? 'short' : 'nearly full'}: ${name}`;
      if (!title.includes(process.env.ONLY || '')) continue;
      if (!(await step(title, () => fn(page, count, answer)))) {
        await strip(page).catch(() => {});
        if (await page.locator('#chat-replying').count()) await cancel(page).catch(() => {});
      }
    }
    await context.close();
  };
  const jobs = [
    ...Object.keys(VIEWS).flatMap((view) => ['block', 'bubble'].flatMap((shape) => [LONG, SHORT].map((count) => [{ view, shape, count }, view === TINY ? EVERY.slice(0, 5) : EVERY]))),
    [{ shape: 'soft' }, EVERY],
    [{ count: 12 }, EVERY],
    [{}, CARDS],
    [{ view: 'phone', shape: 'bubble' }, CARDS],
    [{ sends: 500 }, FAILED],
    [{ view: 'phone', shape: 'bubble', sends: 500 }, FAILED],
    [{ count: SHORT, sends: 500 }, SLIPPED],
    [{}, SENT],
    [{ view: 'phone', shape: 'bubble' }, SENT],
    ...[{}, { view: 'phone', shape: 'bubble' }].flatMap((options) => [...FOLLOWED.map((one) => [options, [one]]), ...EARLY.map((one) => [{ ...options, live: true }, [one]])])
  ];
  const [part, parts] = (process.env.PART || '1/1').split('/').map(Number);
  jobs.splice(0, jobs.length, ...jobs.filter((_, i) => i % parts === part - 1));
  const next = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await run(...job);
  };
  await Promise.all(Array.from({ length: Number(process.env.PAGES || 6) }, next));
  await browser.close();
  const failed = results.filter((ok) => !ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
