const http = require('node:http');
const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const NOW = Date.now();
const WORD = 'converting...';
const VIDEO = { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('a video no browser can play') };
const SAVED = { id: '00000002-0000-4000-8000-000000000000', poster: '00000003-0000-4000-8000-000000000000', duration_ms: 1000 };
const PDF = { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('a pdf no browser can read') };
const SLOW = 1200;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (ok, what) => {
  for (let i = 0; i < 300 && !ok(); i += 1) await wait(50);
  expect(ok(), what);
};

const group = {
  name: 'slop', slug: 'slop', title: 'slop', tag: 100, badge: 'slop', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'mira', created_at: 1, score: 1,
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false }], muted: []
};
const members = ['mira', 'otto'].map((name) => ({ name, owner: name === 'mira', avatar: null, joined: 1, roles: [], timeout: null }));
const room = { ...group, owner: false, owner_role: 'owner', perms: {}, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const mira = { name: 'mira', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3, following: true };
const line = { id: 100, from: 'mira', to: 'otto', text: 'hello', at: NOW - 60000, images: [] };
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const POST = { id: 1, text: 'first', at: 1765000000000, op: true, images: [], audio: null, file: null, reply: null };
const HELLO = { board: BOARD, thread: { subject: 'hello', archived: false, closed: false, posts: [POST], hasMoreAfter: false } };
const ANSWERS = {
  '/api/boards': { boards: [BOARD], totals: BOARD, at: 1 },
  '/api/board-threads': { boards: [{ slug: 'random', threads: [], next: null }] },
  '/api/me/board-filters': { words: [] },
  '/api/feed': { posts: [] },
  '/api/boards/random/threads': { board: BOARD, threads: [], next: null },
  '/api/boards/random/threads/hello': HELLO,
  '/api/boards/random/threads/made': HELLO,
  '/api/boards/random/threads/hello/mine': { postIds: [] },
  '/api/boards/random/threads/made/mine': { postIds: [] },
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'otto', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/config/turnstile': { enabled: false, siteKey: null },
  '/api/notifications': { settings: {}, items: [] },
  '/api/groups': [group],
  '/api/groups/slop': room,
  '/api/groups/slop/messages': { general: [{ id: 'k1', from: 'mira', text: 'hello', verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW - 60000, images: [], channel: 'general', reactions: [] }] },
  '/api/groups/slop/members': members,
  '/api/groups/slop/emotes': { emotes: [], max: 50, manage: false },
  '/api/users/mira': mira,
  '/api/users/mira/about-blocks': { blocks: [], cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } },
  '/api/following': [{ ...mira, followed_at: '2026-12-02T00:00:00Z', mutual: true }],
  '/api/dms': [{ id: 'd1', name: 'mira', verified: true, avatar: null, bio: '', presence: 'online', last: line, unread: 0 }],
  '/api/dm/mira': { name: 'mira', friends: true, lines: [line] }
};

async function standIn(cuts, guest) {
  const seen = { uploads: [], left: 0, messages: [], words: [], finish: null };
  const server = http.createServer((req, res) => {
    const path = new URL(req.url, BASE).pathname;
    const parts = [];
    req.on('data', (part) => parts.push(part));
    req.on('end', async () => {
      const say = (body, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (path === '/api/chat-videos' || path === '/api/board-files') {
        seen.uploads.push(Buffer.concat(parts).toString());
        const nth = seen.uploads.length;
        res.on('close', () => {
          if (nth > cuts && !res.writableEnded) seen.left += 1;
        });
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'x-late': '1' });
        res.write(' ');
        await wait(700);
        if (nth <= cuts) return req.socket.destroy();
        seen.finish = () => res.end(`${JSON.stringify({ status: 200, type: 'application/json' })}\n${JSON.stringify(SAVED)}`);
        return undefined;
      }
      if (path === '/api/dm/mira' && req.method === 'POST') {
        const sent = JSON.parse(Buffer.concat(parts));
        seen.messages.push(sent.video);
        seen.words.push(sent.text);
        return say({ ...line, id: 101, from: 'otto', to: 'mira', text: '', at: Date.now(), video: SAVED }, 201);
      }
      if (req.method === 'POST' && /\/(threads|posts)$/.test(path)) {
        const { fileId, text } = JSON.parse(Buffer.concat(parts));
        seen.messages.push(fileId);
        seen.words.push(text);
        return say(path.endsWith('/threads') ? { thread: { slug: 'made' } } : { post: { ...POST, id: 2, op: false, text: 'sent' } }, 201);
      }
      if (guest && path === '/api/me') return say({ error: 'not logged in' }, 401);
      if (/^\/(api|chat|rt)(\/|$)/.test(path)) return say(ANSWERS[path] ?? null, path in ANSWERS ? 200 : 404);
      const page = await fetch(BASE + req.url, { headers: { accept: req.headers.accept ?? '*/*' } });
      return res.writeHead(page.status, { 'content-type': page.headers.get('content-type') ?? '' }).end(Buffer.from(await page.arrayBuffer()));
    });
  });
  await new Promise((up) => server.listen(0, '127.0.0.1', up));
  return { seen, server, url: `http://127.0.0.1:${server.address().port}` };
}

const chat = (path, box) => ({
  path,
  file: `#${box}-picture-file`,
  text: `#${box}-text`,
  word: `#${box}-picture-panel [role="status"]`,
  failed: `#${box}-picture-panel [data-status="error"]`,
  remove: `#${box}-picture-panel [data-attach-remove]`,
  post: async (page) => {
    await page.focus(`#${box}-text`);
    await page.keyboard.press('Enter');
  },
  ready: async (page) => {
    if (box === 'friend-chat') await page.locator('#profile-message').evaluate((button) => button.click());
    await page.locator(`#${box}-picture`).waitFor();
  }
});
const thread = {
  path: '/board/random',
  file: '#thread-video-file',
  text: '#thread-text',
  zone: '#thread-text',
  word: '#new-thread-dialog [data-shot-word][role="status"]',
  failed: '#thread-notice:has-text("could not reach the server")',
  remove: '#thread-tray [aria-label^="remove"]',
  post: (page) => page.click('#thread-send'),
  sending: '#thread-send[aria-busy="true"]',
  ready: async (page) => {
    await page.click('#board-new-thread');
    await page.fill('#thread-subject', 'a clip');
  }
};
const comment = {
  path: '/board/random/hello',
  file: '#reply-image-file',
  text: '#reply-text',
  zone: '#reply-text',
  word: '#reply-tray [data-shot-word][role="status"]',
  failed: 'text=could not reach the server',
  remove: '#reply-tray [aria-label="remove"]',
  post: (page) => page.click('#reply-send'),
  sending: '#reply-send:disabled',
  ready: (page) => page.locator('#reply-text').waitFor()
};
const CHATS = { 'group chat': chat('/groups/slop', 'chat'), 'direct message': chat('/profile/mira', 'friend-chat') };
const BOARDS = { 'new thread': thread, comment };
const GUESTS = { 'new thread, signed out': { ...thread, guest: true }, 'comment, signed out': { ...comment, guest: true } };

const inHand = (file) => ({ name: file.name, type: file.mimeType, body: file.buffer.toString() });
const HANDS = {
  pick: (page, place, file) => page.setInputFiles(place.file, file),
  drop: (page, place, file) =>
    page.locator(place.zone).evaluate((zone, { name, type, body }) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([body], name, { type }));
      for (const what of ['dragenter', 'dragover', 'drop']) zone.dispatchEvent(new DragEvent(what, { bubbles: true, cancelable: true, dataTransfer }));
    }, inHand(file)),
  paste: (page, place, file) =>
    page.locator(place.text).evaluate((box, { name, type, body }) => {
      const files = new DataTransfer();
      files.items.add(new File([body], name, { type }));
      const paste = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(paste, 'clipboardData', { value: files });
      box.dispatchEvent(paste);
    }, inHand(file))
};
const enter = async (page, place) => {
  await page.focus(place.text);
  await page.keyboard.press('Enter');
};

async function open(browser, place, cuts, posted) {
  const { seen, server, url } = await standIn(cuts, place.guest);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((slow) => {
    delete window.SharedWorker;
    if (!slow) return;
    const late = (kind, name) => {
      const own = Object.getOwnPropertyDescriptor(kind, name);
      Object.defineProperty(kind, name, { ...own, set(to) { setTimeout(() => own.set.call(this, to), slow); } });
    };
    late(HTMLMediaElement.prototype, 'src');
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function arrayBuffer() {
      await new Promise((done) => setTimeout(done, slow));
      return read.call(this);
    };
  }, posted?.at === 'once' ? SLOW : 0);
  await context.route((to) => to.origin !== url, (route) => route.fulfill({ status: 404, body: '' }));
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, rid, topics = [], video, text } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
      if (type !== 'say') return;
      seen.messages.push(video);
      seen.words.push(text);
      socket.send(JSON.stringify({ type: 'ack', rid, id: `k${seen.messages.length + 1}`, text: '' }));
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(url + place.path, { waitUntil: 'load' });
  await place.ready(page);
  await wait(500);
  const close = async () => {
    await context.close();
    server.closeAllConnections();
    server.close();
  };
  if (posted?.at === 'once') {
    await page.locator(place.text).fill('words');
    await posted.by(page, place, posted.file ?? VIDEO);
    await (posted.press ?? place.post)(page, place);
    return { page, seen, close, place };
  }
  await page.setInputFiles(place.file, VIDEO);
  await page.locator(place.remove).first().waitFor({ state: 'attached' });
  if (posted) await place.post(page);
  await page.locator(place.word, { hasText: WORD }).first().waitFor();
  await page.evaluate((word) => {
    window.said = [];
    const look = () => {
      const now = document.querySelector(word)?.textContent ?? '';
      if (window.said.at(-1) !== now) window.said.push(now);
      requestAnimationFrame(look);
    };
    look();
  }, place.word);
  return { page, seen, close, place, posted };
}

const secondTry = ({ seen }) => until(() => seen.finish, `${seen.uploads.length} uploads after the cut, not 2`);
const stillConverting = async ({ page }) => {
  await wait(500);
  const said = await page.evaluate(() => window.said);
  expect(said.join() === WORD, `the box said ${said.join(', then ')}`);
};
const postedOnce = async ({ seen }) => {
  await until(() => seen.messages.length > 0, 'nothing was posted');
  await wait(1500);
  expect(seen.uploads.length === 2 && seen.uploads[0] === VIDEO.buffer.toString() && seen.uploads[1] === seen.uploads[0], `${seen.uploads.length} uploads`);
  expect(seen.messages.join() === SAVED.id, `posted ${seen.messages.join()}`);
};
const nothingElse = async ({ seen }) => {
  await wait(1500);
  expect(seen.uploads.length === 2, `${seen.uploads.length} uploads, not 2`);
  expect(seen.messages.length === 0, 'something was posted');
};
const stops = async (at) => {
  await until(() => at.seen.left === 1, 'the second try went on');
  await nothingElse(at);
};

const waits = async (at) => {
  await secondTry(at);
  await stillConverting(at);
  expect(at.seen.messages.length === 0, 'it was posted before the video was there');
  at.seen.finish();
  await postedOnce(at);
};
const failsTwice = async (at) => {
  await at.page.locator(at.place.failed).first().waitFor();
  await nothingElse(at);
};
const takenOut = async (at) => {
  await secondTry(at);
  if (at.posted) expect(await at.page.locator(at.place.sending).count() === 1, 'post was not on its way');
  await at.page.locator(at.place.remove).first().evaluate((button) => button.click());
  await stops(at);
};

const goesAlong = async ({ seen }) => {
  await until(() => seen.finish || seen.messages.length > 0, 'nothing went up and nothing was posted');
  expect(seen.messages.length === 0, 'the words went out without the file');
  seen.finish();
  await until(() => seen.messages.length > 0, 'nothing was posted');
  await wait(1500);
  expect(seen.uploads.length === 1 && seen.messages.join() === SAVED.id, `${seen.uploads.length} uploads, posted ${seen.messages.join()}`);
  expect(seen.words.join() === 'words', `the words were ${seen.words.join()}`);
};
const atOnce = (by, more) => [0, { at: 'once', by, ...more }, goesAlong];

const CASES = [
  [{ ...CHATS, ...BOARDS, ...GUESTS }, { 'a video sent right after it is picked goes along': atOnce(HANDS.pick) }],
  [BOARDS, { 'a video posted right after it is dropped goes along': atOnce(HANDS.drop) }],
  [{ comment }, {
    'a video sent with enter right after it is pasted goes along': atOnce(HANDS.paste, { press: enter }),
    'a pdf sent right after it is picked goes along': atOnce(HANDS.pick, { file: PDF })
  }],
  [CHATS, {
    'a video cut short goes up once more and is posted once': [1, false, async (at) => {
      await at.place.post(at.page);
      await waits(at);
    }],
    'a video cut short twice says so and waits for retry': [2, false, failsTwice],
    'a video taken out during the second try stops it': [1, false, takenOut]
  }],
  [{ ...BOARDS, ...GUESTS }, {
    'a video cut short after post goes up once more and is posted once': [1, true, waits],
    'a video cut short twice after post says so and waits for post': [2, true, failsTwice],
    'a video taken out during the second try after post stops it': [1, true, takenOut]
  }],
  [BOARDS, {
    'a video cut short while writing goes up once more and post uses it': [1, false, async (at) => {
      await secondTry(at);
      await stillConverting(at);
      at.seen.finish();
      await at.page.locator(at.place.word).first().waitFor({ state: 'detached' });
      expect(at.seen.messages.length === 0, 'it was posted by itself');
      await at.place.post(at.page);
      await postedOnce(at);
    }],
    'a video cut short twice while writing is not sent a third time': [2, false, async (at) => {
      await at.page.locator(at.place.word).first().waitFor({ state: 'detached' });
      await nothingElse(at);
    }],
    'a video taken out during the second try while writing stops it': [1, false, takenOut]
  }],
  [{ 'new thread': thread }, {
    'a form thrown away during the second try stops it': [1, false, async (at) => {
      await secondTry(at);
      await at.page.click('#new-thread-close');
      await at.page.click('#thread-keep-no');
      await stops(at);
    }],
    'a form closed after post still sends the second try and one thread': [1, true, async (at) => {
      await at.page.click('#new-thread-close');
      await secondTry(at);
      at.seen.finish();
      await postedOnce(at);
    }]
  }]
];

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const runs = CASES.flatMap(([places, cases]) => Object.entries(places).flatMap(([where, place]) => Object.entries(cases).map(([what, [cuts, posted, check]]) => ({ name: `${engine}, ${where}: ${what}`, place, cuts, posted, check }))));
    const left = runs.filter(({ name }) => ONLY.test(name));
    const run = async ({ name, place, cuts, posted, check }) => {
      let at;
      try {
        at = await open(browser, place, cuts, posted);
        await check(at);
        console.log(`PASS  ${name}`);
      } catch (e) {
        failed += 1;
        console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`);
      } finally {
        await at?.close();
      }
    };
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (left.length > 0) await run(left.shift());
    }));
    await browser.close();
  }
  console.log(failed ? `\n${failed} failed` : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
