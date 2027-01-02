const http = require('node:http');
const playwright = require('./browser');
const BASE = new URL(process.env.BASE_URL || 'http://localhost:5173');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const SHOTS = process.env.SHOTS;
const LANES = Number(process.env.LANES || 3);
const NOW = Date.parse('2026-12-20T12:00:00Z');
const SOON = 1000;
const WHOLE = 20 * 1024 * 1024;
const CLIP = require('./clip');
const PADDING = Buffer.from([0xec, 0x01, 0, 0, 0, ...[24, 16, 8, 0].map((by) => ((WHOLE - CLIP.length - 9) >>> by) & 255)]);
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#d63"/></svg>';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (good, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (await good()) return;
  throw new Error(`never: ${what}`);
};

const board = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 3, images: 1, archived: 0, postMax: 2000 };
const post = (id, over) => ({ id, text: `post ${id}`, at: NOW + id * 1000, op: id === 1, images: [], audio: null, file: null, reply: null, ...over });
const clip = (name) => ({ id: `file-${name}`, kind: 'video', name: `${name}.webm`, size: WHOLE, src: `/${name}`, videoId: name, posterId: 'still', poster: '/api/chat-images/still', w: 640, h: 360, durationMs: 6000 });
const THREADS = {
  two: [post(1, { file: clip('one') }), post(2, { file: clip('two') })],
  mixed: [post(1, { file: clip('one') }), post(2, { images: [{ id: 'pic', src: '/api/chat-images/pic', aspect: 16 / 9 }] })]
};
const person = { name: 'fo3', bio: '', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true };
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'fo3'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms: { kick: true, ban: true }, roles: [], favorite: false, tab_title: null, pins: { general: [] }, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (id, over) => ({ id, from: 'fo3', text: 'look', verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW, images: [], reactions: [], ...over });
const sent = { id: 'one', poster: 'still', duration_ms: 6000, width: 640, height: 360, bytes: WHOLE };
const socials = { layout: 'row', size: 'medium', links: [] };
const block = {
  id: 'tttttttttt1', kind: 'image', video: true, col: 1, row: 1, w: 6, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: '', file: 7, bg: 0
};

function answer(p, self) {
  const lines = [line('m101', { channel: 'general', video: sent }), line('m102', { channel: 'general', at: NOW + 60000, text: `watch ${self}/files/linked.webm` })];
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/boards') return { boards: [board], totals: board, at: 1 };
  if (p === '/api/board-threads') return { boards: [{ slug: 'random', threads: [], next: null }] };
  const thread = THREADS[p.match(/\/threads\/(\w+)$/)?.[1]];
  if (thread) return { board, thread: { subject: 'clips', archived: false, closed: false, posts: thread, hasMoreAfter: false } };
  if (p.endsWith('/threads')) return { board, threads: [], next: null };
  if (p.endsWith('/mine')) return { postIds: [] };
  if (p === '/api/me/board-filters') return { words: [] };
  if (p === '/api/groups') return [group];
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: lines };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/following') return [person];
  if (p === '/api/dm/fo3') return { name: 'fo3', friends: true, lines };
  if (p === '/api/users/ann') return { ...person, name: 'ann', followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials };
  if (p === '/api/users/ann/about-blocks') return { cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials, blocks: [block] };
  if (p === '/api/explore') return { yours: [group], discover: [], groups_per_owner: 3 };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/news' || p === '/api/feed') return { posts: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (['/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function site() {
  const net = { open: {}, asked: {}, url: '', size: WHOLE };
  const slowly = (name, ask, reply) => {
    const range = /bytes=(\d+)-(\d*)/.exec(ask.headers.range || '');
    const from = Number(range?.[1] || 0);
    const to = Math.min(Number(range?.[2] || net.size - 1), net.size - 1);
    const start = Buffer.concat([CLIP, PADDING]).subarray(from, to + 1);
    reply.writeHead(range ? 206 : 200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': to - from + 1, 'cache-control': 'no-store', ...(range && { 'content-range': `bytes ${from}-${to}/${net.size}` }) });
    net.asked[name] = (net.asked[name] || 0) + 1;
    net.open[name] = (net.open[name] || 0) + 1;
    reply.write(start);
    let left = to - from + 1 - start.length;
    const more = setInterval(() => {
      const size = Math.min(left, 4096);
      left -= size;
      if (left > 0) reply.write(Buffer.alloc(size));
      else reply.end(Buffer.alloc(size));
      if (left <= 0) clearInterval(more);
    }, 50);
    reply.on('close', () => {
      clearInterval(more);
      net.open[name] -= 1;
    });
  };
  const server = http.createServer((ask, reply) => {
    const { pathname } = new URL(ask.url, BASE);
    const slow = pathname.match(/^\/(?:api\/chat-videos|files|api\/users\/ann\/about-file)\/(\w+)/)?.[1];
    if (slow) return slowly(slow, ask, reply);
    if (pathname.startsWith('/api/chat-images/')) return reply.writeHead(200, { 'content-type': 'image/svg+xml' }).end(PICTURE);
    if (/^\/(api|chat|rt)\//.test(pathname)) {
      const body = answer(pathname, net.url);
      return reply.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(body ?? {}));
    }
    const on = http.request({ host: BASE.hostname, port: BASE.port || 80, path: ask.url, method: ask.method, headers: { ...ask.headers, host: BASE.host } }, (got) => {
      reply.writeHead(got.statusCode, got.headers);
      got.pipe(reply);
    });
    on.on('error', () => reply.destroy());
    ask.pipe(on);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  net.url = `http://127.0.0.1:${server.address().port}`;
  net.close = () => {
    server.closeAllConnections();
    server.close();
  };
  net.loads = (name) => until(() => net.open[name] > 0, `${name} is loading`);
  net.stops = async (name, after) => {
    const from = Date.now();
    await until(() => !net.open[name], `${name} stopped within ${SOON} ms of ${after}`, SOON);
    return `${name} closed ${Date.now() - from} ms after ${after}`;
  };
  return net;
}

async function open(browser, net, path, { phone = false } = {}) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(net.url + path, { waitUntil: 'domcontentloaded' });
  return page;
}

const VIEW = '#chat-picture-view';
const PLAYER = '#chat-video-view';
const state = (page, selector = PLAYER) => page.locator(selector).evaluate((el) => ({ src: el.currentSrc.split('/').pop(), at: el.currentTime, muted: el.muted, paused: el.paused, broken: !!el.error }));
const plays = async (page, name) => {
  let now;
  await until(async () => {
    now = await state(page);
    return now.src === name && !now.paused && now.at > 0;
  }, `${name} plays`);
  expect(!now.muted && !now.broken, `${name} plays without sound or broken: ${JSON.stringify(now)}`);
  expect(now.at < 3, `${name} did not start at its beginning: ${now.at}`);
};
const gone = async (page) => {
  await page.locator(VIEW).waitFor({ state: 'detached' });
  expect((await page.locator('[role="alert"], [role="alertdialog"]').count()) === 0, 'an error showed');
};
const first = async (page) => {
  await page.locator('[data-chat-video-play]').first().click();
};
const leave = async (page) => {
  await page.evaluate(() => {
    history.pushState({}, '', '/');
    dispatchEvent(new PopStateEvent('popstate'));
  });
};

const CLOSES = {
  'the x': (page) => page.click('#chat-picture-close'),
  escape: (page) => page.keyboard.press('Escape'),
  'a press beside': (page) => page.mouse.click(20, 200),
  back: (page) => page.goBack()
};

const TESTS = {
  'a thread: next and close stop the video that was left': async (browser, net) => {
    const page = await open(browser, net, '/board/random/two');
    await page.click('#thread-pictures');
    await plays(page, 'one');
    await net.loads('one');
    await page.click('#chat-picture-next');
    const told = [await net.stops('one', 'next')];
    await plays(page, 'two');
    await net.loads('two');
    await page.click('#chat-picture-close');
    told.push(await net.stops('two', 'closing'));
    await gone(page);
    return told.join(', ');
  },
  'a thread: a video already seen plays again': async (browser, net) => {
    const page = await open(browser, net, '/board/random/two');
    await page.click('#thread-pictures');
    await plays(page, 'one');
    await page.click('#chat-picture-next');
    await plays(page, 'two');
    await page.click('#chat-picture-prev');
    await net.stops('two', 'previous');
    await plays(page, 'one');
    await net.loads('one');
    expect(net.asked.one > 1, 'the first video was not asked for again');
  },
  'a thread: a picture beside a video': async (browser, net) => {
    const page = await open(browser, net, '/board/random/mixed', { phone: true });
    await page.click('#thread-pictures');
    await plays(page, 'one');
    await net.loads('one');
    await page.keyboard.press('ArrowRight');
    const told = await net.stops('one', 'the step to a picture');
    await page.locator(`${VIEW} [data-media-picture]`).waitFor();
    await page.keyboard.press('ArrowLeft');
    await plays(page, 'one');
    return told;
  },
  'a thread: picture in picture plays on until its window closes': async (browser, net) => {
    const page = await open(browser, net, '/board/random/two');
    await page.click('#thread-pictures');
    await plays(page, 'one');
    const small = await page.locator(PLAYER).evaluateHandle(async (el) => {
      await el.requestPictureInPicture();
      return el;
    });
    await page.locator('#chat-picture-close').evaluate((el) => el.click());
    await gone(page);
    await wait(SOON);
    const now = await small.evaluate((el) => ({ paused: el.paused, src: el.hasAttribute('src'), small: document.pictureInPictureElement === el }));
    expect(now.small && !now.paused && now.src && net.open.one > 0, `the small window stopped: ${JSON.stringify(now)}`);
    await page.evaluate(() => document.exitPictureInPicture());
    return net.stops('one', 'the small window closed');
  },
  'a group: a sent video': async (browser, net) => {
    const page = await open(browser, net, '/groups/club/general');
    await first(page);
    await plays(page, 'one');
    await net.loads('one');
    await page.keyboard.press('Escape');
    const told = await net.stops('one', 'escape');
    await gone(page);
    return told;
  },
  'a group: a linked video': async (browser, net) => {
    const page = await open(browser, net, '/groups/club/general');
    const video = '[data-embed="file"] video';
    const start = (el) => {
      if (el.paused) el.play().catch(() => {});
    };
    await until(async () => {
      await page.locator(video).evaluate(start);
      return (await state(page, video)).at > 0;
    }, 'the linked video plays');
    await net.loads('linked');
    await leave(page);
    await page.locator(video).waitFor({ state: 'detached' });
    return net.stops('linked', 'leaving the group');
  },
  'an about page: its video': async (browser, net) => {
    const page = await open(browser, net, '/profile/ann');
    await page.click('[aria-label="play the clip"]');
    await net.loads('7');
    await until(async () => (await state(page, 'video')).at > 0, 'the about video plays');
    await leave(page);
    await page.locator('[aria-label="play the clip"], video').first().waitFor({ state: 'detached' });
    return net.stops('7', 'leaving the profile');
  }
};
const again = async (page, close) => {
  await close(page);
  await gone(page);
  await wait(600);
  await page.click('#thread-pictures');
  await page.locator(PLAYER).waitFor();
};
const toSecond = async (page, second) => {
  await page.click('#thread-pictures');
  await plays(page, 'one');
  await page.keyboard.press('ArrowRight');
  await plays(page, 'two');
  await page.locator(PLAYER).evaluate((el, to) => {
    el.currentTime = to;
  }, second);
  await until(async () => (await state(page)).at > second, `${second} seconds in`);
};
const pause = async (page) => {
  await page.click('#chat-video-play');
  await until(async () => (await state(page)).paused, 'paused');
  return (await state(page)).at;
};
const glimpsed = async (page) => {
  await page.evaluate(async () => {
    document.querySelector('#thread-pictures').click();
    while (!document.querySelector('#chat-video-view')) await new Promise(requestAnimationFrame);
    document.querySelector('#chat-picture-close').click();
  });
  await gone(page);
  await wait(600);
  await page.click('#thread-pictures');
  await page.locator(PLAYER).waitFor();
};
const shown = (page) =>
  page.evaluate(() => {
    const cover = document.querySelector('[data-media-slide="open"] [data-media-cover]');
    return { label: document.querySelector('#chat-video-now').textContent, count: document.querySelector('#chat-picture-count').textContent, cover: !!cover && getComputedStyle(cover).visibility === 'visible' };
  });
for (const phone of [true, false]) {
  const where = phone ? '390 px' : 'a computer';
  TESTS[`${where}: a playing video goes on at its second`] = async (browser, net) => {
    const page = await open(browser, net, '/board/random/two', { phone });
    await toSecond(page, 2.5);
    await again(page, phone ? CLOSES.back : CLOSES['the x']);
    const now = await state(page);
    expect(now.src === 'two' && now.at >= 2.5 && now.at < 5.5, `opened at ${JSON.stringify(now)}`);
    await until(async () => (await state(page)).at > now.at + 0.2 && !(await state(page)).paused, 'it goes on');
    expect((await shown(page)).count === '2 / 2', 'another place');
    await page.keyboard.press('ArrowLeft');
    await plays(page, 'one');
    expect((await state(page)).at < 2, 'the other video did not start at its beginning');
    await page.keyboard.press('ArrowRight');
    await until(async () => (await state(page)).src === 'two', 'the second video');
    expect((await state(page)).at < 2, 'a step back to it kept the second');
  };
  TESTS[`${where}: a paused video stays paused at its second`] = async (browser, net) => {
    const page = await open(browser, net, '/board/random/two', { phone });
    await toSecond(page, 3);
    const left = await pause(page);
    for (const close of [CLOSES.escape, CLOSES['a press beside']]) {
      await again(page, close);
      await until(async () => (await page.locator(PLAYER).evaluate((el) => el.readyState)) > 1, 'its picture is there');
      await wait(700);
      const now = await state(page);
      const look = await shown(page);
      expect(now.src === 'two' && now.paused && Math.abs(now.at - left) < 0.1, `left at ${left}, opened at ${JSON.stringify(now)}`);
      expect(look.label === '0:03' && !look.cover, `it shows ${JSON.stringify(look)}`);
    }
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/paused-${browser.engine}-${phone ? 390 : 1280}.png` });
    await page.evaluate(() => document.querySelector('#chat-picture-close').click());
    await gone(page);
    await wait(600);
    await glimpsed(page);
    await wait(300);
    const late = await state(page);
    expect(late.paused && Math.abs(late.at - left) < 0.1, `after a quick close it opened at ${JSON.stringify(late)}`);
    await page.click('#chat-video-play');
    await until(async () => (await state(page)).at > left + 0.2, 'play goes on from there');
  };
  TESTS[`${where}: a refused video goes on without sound`] = async (browser, net) => {
    const page = await open(browser, net, '/board/random/two', { phone });
    await toSecond(page, 2.5);
    await page.evaluate(() => {
      const play = HTMLVideoElement.prototype.play;
      HTMLVideoElement.prototype.play = function () {
        return this.muted ? play.call(this) : Promise.reject(new DOMException('no', 'NotAllowedError'));
      };
    });
    await again(page, CLOSES.escape);
    await until(async () => {
      const now = await state(page);
      return now.muted && !now.paused && now.at > 2.6;
    }, 'it goes on without sound');
  };
  TESTS[`${where}: leaving the thread forgets the second`] = async (browser, net) => {
    const page = await open(browser, net, '/board/random/two', { phone });
    await toSecond(page, 3);
    await page.keyboard.press('Escape');
    await gone(page);
    await leave(page);
    await page.locator('#thread-pictures').waitFor({ state: 'detached' });
    await page.goBack();
    await page.click('#thread-pictures');
    await plays(page, 'one');
    await page.keyboard.press('ArrowRight');
    await plays(page, 'two');
    expect((await state(page)).at < 2, 'the second was kept');
  };
}
TESTS['390 px: a playing video closed as it opens goes on at its second'] = async (browser, net) => {
  const page = await open(browser, net, '/board/random/two', { phone: true });
  await toSecond(page, 2.5);
  await CLOSES.escape(page);
  await gone(page);
  await wait(600);
  await glimpsed(page);
  await wait(300);
  const now = await state(page);
  expect(now.src === 'two' && !now.paused && now.at >= 2.5 && now.at < 5.5, `opened at ${JSON.stringify(now)}`);
  await until(async () => (await state(page)).at > now.at + 0.2, 'it goes on');
};
for (const [what, second] of [['paused at its first second', 0], ['played to its end', 5.5]])
  TESTS[`390 px: a video ${what} and closed as it opens stays there`] = async (browser, net) => {
    if (second) net.size = CLIP.length;
    const page = await open(browser, net, '/board/random/two', { phone: true });
    await toSecond(page, second || 1);
    if (!second) {
      await pause(page);
      await page.locator(PLAYER).evaluate((el) => {
        el.currentTime = 0;
      });
    }
    await until(async () => {
      const now = await state(page);
      return now.paused && (second ? now.at > second + 0.3 : now.at === 0);
    }, what);
    const left = (await state(page)).at;
    await again(page, CLOSES.escape);
    await CLOSES.escape(page);
    await gone(page);
    await wait(600);
    await glimpsed(page);
    await until(async () => (await page.locator(PLAYER).evaluate((el) => el.readyState)) > 0, 'its length is known');
    await wait(300);
    const now = await state(page);
    expect(now.src === 'two' && now.paused && Math.abs(now.at - left) < 0.1, `left at ${left}, opened at ${JSON.stringify(now)}`);
    if (second) return;
    await page.click('#chat-video-play');
    await until(async () => {
      const { at, paused } = await state(page);
      return !paused && at > 0.1 && at < 3;
    }, 'play begins at its start');
  };
const STARTS = {
  'the button': (page) => page.click('#chat-video-play'),
  'a press on the picture': (page) => page.click(PLAYER),
  'the key': (page) => page.locator(PLAYER).dispatchEvent('keydown', { key: 'k' })
};
for (const [how, start] of Object.entries(STARTS))
  for (const early of [false, true])
    TESTS[`${how === 'the button' ? '390 px' : 'a computer'}: a finished video opened twice starts at ${how}${early ? ', pressed before it has loaded' : ''}`] = async (browser, net) => {
      net.size = CLIP.length;
      const page = await open(browser, net, '/board/random/two', { phone: how === 'the button' });
      await toSecond(page, 5.5);
      await until(async () => {
        const now = await state(page);
        return now.paused && now.at > 5.8;
      }, 'played to its end');
      await again(page, CLOSES.escape);
      await wait(300);
      if (early) net.size = WHOLE;
      await again(page, CLOSES.escape);
      if (!early) await until(async () => (await page.locator(PLAYER).evaluate((el) => el.readyState)) > 1, 'its picture is there');
      const last = await state(page);
      expect(last.src === 'two' && last.paused && last.at > 5.8, `opened at ${JSON.stringify(last)}`);
      await start(page);
      await until(
        async () => {
          const now = await state(page);
          return !now.paused && now.at > 0.1 && now.at < 3;
        },
        'it runs from its start after one press',
        early ? 10000 : 2000
      );
    };
for (const [how, close] of Object.entries(CLOSES))
  TESTS[`a thread: closed by ${how}`] = async (browser, net) => {
    const page = await open(browser, net, '/board/random/two', { phone: how === 'back' });
    await page.click('#thread-pictures');
    await plays(page, 'one');
    await net.loads('one');
    await close(page);
    const told = await net.stops('one', 'closing');
    await gone(page);
    return told;
  };

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(TESTS).filter(([name]) => ONLY.test(name) && (engine === 'chromium' || !name.includes('picture in picture')));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, run] = job;
          const net = await site();
          const pages = [];
          try {
            const told = await run({ engine, newContext: async (options) => pages[pages.push(await browser.newContext(options)) - 1] }, net);
            console.log(`PASS  ${engine}: ${name}${told ? `  (${told})` : ''}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${name}  ${e.message}`);
          }
          await Promise.all(pages.map((context) => context.close()));
          net.close();
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
