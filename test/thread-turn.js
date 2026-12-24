const playwright = require('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const UPLOAD_MS = 1500;
const TOLERANCE = 4;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 2, posts: 80, images: 0, archived: 0, postMax: 2000 };
const WORDS = 'some words that wrap onto another line when the page is narrow and stay on one when it is wide. ';
const postOf = (id) => ({ id, text: `line ${id}. ${WORDS.repeat(id % 4)}`, at: 1765000000000 + id * 60000, op: id === 1, images: id === 3 ? [{ id: 'shot', aspect: 1 }] : [], audio: null, file: null, reply: null });
const cardOf = (slug) => ({ slug, board: 'random', subject: slug, opNum: 1, createdAt: 1765000000000, bumpedAt: 1765000000000, replies: 39, images: 0, views: 3, sticky: false, closed: false, excerpt: 'line 1', thumb: null });
const TURNS = {
  'phone upright': [{ width: 390, height: 844 }, { width: 844, height: 390 }],
  'phone on its side': [{ width: 844, height: 390 }, { width: 390, height: 844 }],
  'narrowed window': [{ width: 1100, height: 700 }, { width: 700, height: 700 }]
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)} instead of ${JSON.stringify(want)}`);
};

async function open(browser, size, path = '/board/random/one') {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    localStorage.setItem('nick', JSON.stringify('billy'));
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) } });
    delete window.AudioContext;
    delete window.webkitAudioContext;
    window.MediaRecorder = class {
      static isTypeSupported = () => true;
      state = 'inactive';
      mimeType = 'audio/webm';
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        setTimeout(() => {
          this.ondataavailable({ data: new Blob(['sound'], { type: this.mimeType }) });
          this.onstop();
        }, 5);
      }
    };
  });
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const seen = { uploads: 0, posted: [], hold: null };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (request.method() === 'POST' && /^\/api\/board-(images|files|audio)$/.test(path)) {
      seen.uploads += 1;
      const id = `upload-${seen.uploads}`;
      await wait(UPLOAD_MS);
      return json({ id }, 201);
    }
    if (request.method() === 'POST' && path.endsWith('/posts')) {
      const body = JSON.parse(request.postData());
      seen.posted.push(body);
      await seen.hold;
      return json({ post: { ...postOf(41), text: body.text } }, 201);
    }
    if (path === '/api/me') return json({ id: '00000000-0000-0000-0000-000000000001', name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (path === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (path === '/api/notifications') return json({ settings: {}, items: [] });
    if (path === '/api/explore') return json({ yours: [], discover: [], groups_per_owner: 3 });
    if (path === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (path === '/api/board-threads') return json({ boards: [{ slug: 'random', threads: [], next: null }] });
    if (path === '/api/me/board-filters') return json({ words: [] });
    if (path === '/api/feed') return json({ posts: [] });
    if (path.endsWith('/mine')) return json({ postIds: [] });
    if (/\/threads\/[^/]+$/.test(path)) return json({ board: BOARD, thread: { subject: path.split('/').pop(), archived: false, closed: false, posts: Array.from({ length: 40 }, (_, i) => postOf(i + 1)), hasMoreAfter: false } });
    if (path.endsWith('/threads')) return json({ board: BOARD, threads: ['one', 'two'].map(cardOf), next: null });
    if (['/api/following', '/api/groups', '/api/search', '/api/dms'].includes(path)) return json([]);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#reply-text').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(300);
  return { context, page, seen };
}

const clip = (page) => page.locator('#reply-attach-count').textContent({ timeout: 1000 }).catch(() => 'none');
const box = (page) => page.evaluate(() => document.querySelector('#reply-text').value);
const turn = async (page, size) => {
  await page.setViewportSize(size);
  await page.waitForFunction((phone) => !!document.querySelector('#thread h1') === phone, size.width < 768);
  await wait(250);
};
const go = async (page, path) => {
  await page.evaluate((path) => {
    history.pushState({}, '', path);
    dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, path);
  await wait(500);
};
const place = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('#thread');
    const edge = el.getBoundingClientRect().top;
    const row = [...el.querySelectorAll('[data-post]')].find((one) => one.getBoundingClientRect().bottom > edge + 1);
    const { top, height } = row.getBoundingClientRect();
    return { id: row.id, into: Math.max(0, edge - top) / height, height, top: el.scrollTop, left: el.scrollHeight - el.scrollTop - el.clientHeight };
  });
const near = (now, was, what) => {
  if (now.id !== was.id || Math.abs(now.into - was.into) * now.height > TOLERANCE) throw new Error(`${what}: ${now.id} at ${now.into.toFixed(2)} instead of ${was.id} at ${was.into.toFixed(2)}`);
};
const scrollTo = async (page, id, into) => {
  await page.evaluate(([id, into]) => {
    const row = document.getElementById(id);
    row.scrollIntoView({ block: 'start' });
    document.querySelector('#thread').scrollTop += row.getBoundingClientRect().height * into;
  }, [id, into]);
  await wait(150);
};
const bothWays = async (page, [from, to], what, linked = false) => {
  const was = await place(page);
  if (linked && was.top === 0) throw new Error(`${what}: never went to the post`);
  await turn(page, to);
  near(await place(page), was, `${what} after one turn`);
  await turn(page, from);
  near(await place(page), was, `${what} after two turns`);
};
const startingAt = (path, run) => Object.assign(run, { path });
const reply = async (page, id) => {
  await page.evaluate((id) => document.querySelector(`#p${id} [data-line-actions] button[aria-label="reply"]`).click(), id);
  await page.locator('#chat-replying').waitFor();
};
const press = async (page, seen) => {
  const before = seen.posted.length;
  await page.evaluate(() => document.querySelector('#reply-send').click());
  for (let i = 0; i < 100 && seen.posted.length === before; i++) await wait(50);
  same(seen.posted.length, before + 1, 'comments sent');
  return seen.posted[before];
};

const sentOverTurn = (atEnd) => async ({ page, seen }, [, to]) => {
  let answer;
  seen.hold = new Promise((done) => (answer = done));
  await scrollTo(page, 'p20', 0.5);
  if (atEnd) await page.evaluate(() => document.querySelector('#thread').scrollTo(0, 1e6));
  await wait(150);
  await page.locator('#reply-text').click();
  await page.keyboard.type('first');
  await press(page, seen);
  await turn(page, to);
  answer();
  await page.locator('#p41').waitFor();
  await wait(300);
  const off = await page.evaluate(() => document.querySelector('#p41').getBoundingClientRect().bottom - document.querySelector('#thread').getBoundingClientRect().bottom);
  if (off > TOLERANCE) throw new Error(`the comment is ${off} px below the edge`);
};

const CASES = {
  'words typed right before a turn stay, and typing goes on': async ({ page }, [from, to]) => {
    await page.locator('#reply-text').click();
    await page.keyboard.type('first');
    await page.setViewportSize(to);
    await page.keyboard.type(' and');
    await turn(page, to);
    same(await box(page), 'first and', 'after one turn');
    await page.keyboard.type(' more');
    await turn(page, from);
    same(await box(page), 'first and more', 'after two turns');
    await wait(900);
    await page.reload();
    await page.locator('#reply-text').waitFor();
    same(await box(page), 'first and more', 'after a reload');
  },
  'the reply target stays and goes out with the comment': async ({ page, seen }, [from, to]) => {
    await reply(page, 2);
    await turn(page, to);
    await page.locator('#chat-replying').waitFor();
    await turn(page, from);
    await page.locator('#chat-replying').waitFor();
    await page.locator('#reply-text').click();
    await page.keyboard.type('yes');
    same((await press(page, seen)).replyTo, 2, 'reply target');
  },
  'the reading place stays both ways': async ({ page }, [from, to]) => {
    for (const [id, into] of [['p7', 0.5], ['p20', 0], ['p31', 0.3]]) {
      await scrollTo(page, id, into);
      const was = await place(page);
      await turn(page, to);
      near(await place(page), was, `${id} after one turn`);
      await turn(page, from);
      near(await place(page), was, `${id} after two turns`);
    }
  },
  'a linked post stays with no scroll': startingAt('/board/random/one#p20', ({ page }, sizes) => bothWays(page, sizes, 'the linked post', true)),
  'a linked post in a kept thread stays with no scroll': async ({ page }, sizes) => {
    await go(page, '/board/random');
    await go(page, '/board/random/one#p20');
    await bothWays(page, sizes, 'the linked post', true);
  },
  'a linked post in the next thread stays with no scroll': async ({ page }, sizes) => {
    await scrollTo(page, 'p7', 0.5);
    for (const path of ['two#p20', 'one#p30']) {
      await go(page, `/board/random/${path}`);
      await bothWays(page, sizes, path, true);
    }
  },
  'the place in the next thread stays with no scroll': async ({ page }, sizes) => {
    for (const slug of ['two', 'one']) {
      await scrollTo(page, 'p20', 0.5);
      await go(page, `/board/random/${slug}`);
      await bothWays(page, sizes, slug);
    }
  },
  'a turn right after the next thread opens keeps its place': async ({ page }, [from, to]) => {
    await go(page, '/board/random/two');
    await scrollTo(page, 'p20', 0.5);
    const was = await place(page);
    for (const [slug, size] of [['one', to], ['two', from]]) {
      await page.evaluate(async (slug) => {
        const old = document.querySelector('#reply-text');
        history.pushState({}, '', `/board/random/${slug}`);
        dispatchEvent(new PopStateEvent('popstate', { state: {} }));
        while (old.isConnected || !document.querySelector('#reply-text')) await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      }, slug);
      await turn(page, size);
      near(await place(page), was, slug);
    }
  },
  'two quick turns end where they began': async ({ page }, [from, to]) => {
    for (const [id, into] of [['p7', 0.5], ['p20', 0], ['p31', 0.3]]) {
      for (const ms of [0, 0, 16, 60]) {
        await scrollTo(page, id, into);
        const was = await place(page);
        await page.setViewportSize(to);
        await page.waitForFunction((phone) => !!document.querySelector('#thread h1') === phone, to.width < 768);
        await wait(ms);
        await turn(page, from);
        near(await place(page), was, `${id}, back after ${ms} ms`);
      }
    }
  },
  'a comment sent from the middle over a turn is followed': sentOverTurn(false),
  'a comment sent from the end over a turn is followed': sentOverTurn(true),
  'the top stays the top and the end stays the end': async ({ page }, [from, to]) => {
    for (const size of [to, from]) {
      await turn(page, size);
      same((await place(page)).top, 0, 'top');
    }
    await page.evaluate(() => document.querySelector('#thread').scrollTo(0, 1e6));
    await wait(150);
    for (const size of [to, from]) {
      await turn(page, size);
      const { left } = await place(page);
      if (left > TOLERANCE) throw new Error(`${left} px from the end`);
    }
  },
  'an upload goes on once and its picture is sent': async ({ page, seen }, [, to]) => {
    await page.setInputFiles('#reply-image-file', { name: 'a.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('#reply-tray [data-attach-tile]').waitFor();
    await wait(900);
    await turn(page, to);
    same(await page.locator('#reply-tray [data-attach-tile]').count(), 1, 'pictures after a turn');
    same((await press(page, seen)).imageIds, ['upload-1'], 'pictures sent');
    same(seen.uploads, 1, 'uploads');
  },
  'a comment on its way stays on its way': async ({ page, seen }, [, to]) => {
    let answer;
    seen.hold = new Promise((done) => (answer = done));
    await page.locator('#reply-text').click();
    await page.keyboard.type('first');
    await press(page, seen);
    await turn(page, to);
    same(await page.locator('#reply-send').isDisabled(), true, 'send held');
    answer();
    await page.waitForFunction(() => document.querySelector('#reply-text').value === '');
    same(seen.posted.length, 1, 'comments sent');
  },
  'nothing goes along to another thread': async ({ page }, [, to]) => {
    await scrollTo(page, 'p20', 0);
    await reply(page, 20);
    await page.locator('#reply-text').click();
    await page.keyboard.type('mine');
    await turn(page, to);
    await go(page, '/board/random/two');
    await page.locator('#reply-text').waitFor();
    same(await box(page), '', 'words in the other thread');
    same(await page.locator('#chat-replying').count(), 0, 'reply target in the other thread');
    await go(page, '/board/random/one');
    await page.locator('#reply-text').waitFor();
    same(await box(page), 'mine', 'words back in the thread');
  },
  'a voice message goes on recording, stays, and is let go with the thread': async ({ page }, [from, to]) => {
    await page.locator('#reply-attach').click();
    await page.locator('#reply-attach-voice').click();
    await page.locator('#reply-attach-voice-record').click();
    await page.locator('#reply-attach-voice-stop').waitFor();
    await turn(page, to);
    if (!(await page.locator('#reply-attach-voice-stop').isVisible())) {
      await page.locator('#reply-attach').click();
      if (await page.locator('#reply-attach-voice').isVisible()) await page.locator('#reply-attach-voice').click();
    }
    await wait(700);
    await page.locator('#reply-attach-voice-stop').click();
    await page.waitForFunction(() => document.querySelector('#reply-attach-count')?.textContent.startsWith('1'));
    const had = await clip(page);
    for (const size of [from, to]) {
      await turn(page, size);
      same(await clip(page), had, 'clip after a turn');
    }
    await go(page, '/board/random/two');
    await page.locator('#reply-text').waitFor();
    same(await clip(page), 'none', 'clip in the other thread');
  }
};

(async () => {
  let failed = 0;
  let passed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).flatMap(([name, run]) => Object.entries(TURNS).map(([turned, sizes]) => ({ title: `${engine}, ${turned}: ${name}`, run, sizes })));
    const lane = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        if (!ONLY.test(job.title)) continue;
        let on;
        try {
          on = await open(browser, job.sizes[0], job.run.path);
          await job.run(on, job.sizes);
          passed += 1;
          console.log(`PASS  ${job.title}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${job.title}\n      ${e.message.split('\n')[0]}`);
        }
        await on?.context.close();
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
