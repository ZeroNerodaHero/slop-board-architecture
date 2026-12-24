const playwright = require('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const TIMES = Number(process.env.TIMES || 20);
const SLIDE_MS = 200;
const BEFORE = '/before';
const NOW = Date.now();
const SIZES = [
  [320, 568],
  [360, 740],
  [375, 667],
  [390, 844],
  [412, 915],
  [430, 932],
  [740, 360]
];
const ROOM = [
  { width: 320, height: 568, text: 100, counts: 9, bar: 4.3 },
  { width: 360, height: 740, text: 100, counts: 15, bar: 6.5 },
  { width: 320, height: 568, text: 125, counts: 7, bar: 3.5 },
  { width: 360, height: 740, text: 125, counts: 2.5, bar: 5.5 }
];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const person = (name) => ({ name, bio: '', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true });
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const posts = Array.from({ length: 30 }, (_, i) => ({ postId: 30 - i, board: 'random', slug: 'hello', subject: 'hello', kind: 'reply', text: `post ${i}`, images: [], audio: null, file: null, reply: null, at: NOW - i * 1000, closed: false, sunk: false }));

function answer(p) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/following') return ['fo3', ...Array.from({ length: 30 }, (_, i) => `pal${i}`)].map(person);
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: [] };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: [] };
  if (p === '/api/groups') return [group];
  if (p === '/api/explore') return { yours: [group], discover: [] };
  if (p === '/api/anon-requests') return { requests: [] };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/feed') return { posts };
  if (p === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/dms') return [];
  return null;
}

async function open(browser, engine, path, motion, text = 100) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...device, viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: motion ? 'no-preference' : 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    window.pressed = 0;
    addEventListener('click', (e) => (window.pressed += e.target.closest?.('#page') ? 1 : 0), true);
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  await context.route(`${BASE}${BEFORE}`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>before</title>' }));
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${BEFORE}`);
  await page.evaluate((size) => localStorage.setItem('settings.textSize', size), String(text));
  await page.goto(`${BASE}${path}`);
  await page.locator('#user-drawer-open').waitFor();
  await page.waitForFunction(() => document.querySelector('#user-drawer-open')?.tagName === 'BUTTON' && !!document.querySelector('#user-drawer'));
  await wait(500);
  return { context, page };
}

const seen = (page) =>
  page.evaluate(() => {
    const drawer = document.querySelector('#user-drawer');
    const strip = document.querySelector('[data-drawer-strip]');
    const at = drawer.getBoundingClientRect();
    const beside = strip.getBoundingClientRect();
    const look = getComputedStyle(strip);
    return {
      open: !!document.querySelector('[data-drawer-open]'),
      hidden: getComputedStyle(drawer).visibility === 'hidden',
      left: at.left,
      right: innerWidth - at.right,
      strip: { left: beside.left, width: beside.width, height: beside.height },
      blur: look.backdropFilter || look.webkitBackdropFilter,
      close: !!drawer.querySelector('#user-drawer-close, [aria-label="close"]'),
      inert: document.querySelector('#page').inert,
      pressed: window.pressed,
      scroll: scrollY,
      place: location.pathname + location.search,
      steps: history.length,
      held: !!history.state?.mobileSheet
    };
  });

async function show(page) {
  await page.locator('#user-drawer-open').tap();
  await page.waitForFunction(() => document.querySelector('[data-drawer-open]') && document.querySelector('#user-drawer').getBoundingClientRect().right <= innerWidth + 0.5);
}

async function closed(page) {
  await page.waitForFunction(() => !document.querySelector('[data-drawer-open]') && getComputedStyle(document.querySelector('#user-drawer')).visibility === 'hidden' && !history.state?.mobileSheet);
}

async function swipe(page, engine) {
  if (engine === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: 500 }] });
    await touch('touchStart', 60);
    for (let x = 100; x <= 340; x += 40) await touch('touchMove', x);
    await touch('touchEnd');
    await cdp.detach();
    return;
  }
  await page.evaluate(async () => {
    const at = document.querySelector('#account-page');
    const tell = (type, x) => {
      const touch = { clientX: x, clientY: 500, identifier: 1, target: at };
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [touch] });
      at.dispatchEvent(event);
    };
    tell('touchstart', 60);
    for (let x = 100; x <= 340; x += 40) {
      await new Promise(requestAnimationFrame);
      tell('touchmove', x);
    }
    tell('touchend', 340);
  });
}

const WAYS = {
  strip: (page) => page.touchscreen.tap(8, 400),
  arrow: (page) => page.locator('#user-drawer-back').tap(),
  swipe,
  back: (page) => page.evaluate(() => history.back())
};

const CASES = {
  'the sheet has no x and leaves a blurred strip of the page': async (start) => {
    const { page } = await start('/');
    await show(page);
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => innerWidth === w && document.querySelector('#user-drawer').getBoundingClientRect().height === h, [width, height]);
      const now = await seen(page);
      const want = Math.max(16, width * 0.05);
      expect(now.open && !now.close, `an x is in the sheet at ${width}`);
      expect(Math.abs(now.left - want) < 0.6 && Math.abs(now.right) < 0.6, `the sheet starts at ${now.left}, not at ${want}, at ${width}`);
      expect(Math.abs(now.strip.left) < 1.1 && Math.abs(now.strip.width - want) < 0.6 && now.strip.height === height, `the strip is ${JSON.stringify(now.strip)} at ${width}`);
      expect(/blur\(3px\)/.test(now.blur), `the strip is not blurred: ${now.blur}`);
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll('#friends-manage, #dms-open, #notifications-new, #user-drawer-tools button')]
          .filter((b) => {
            const words = document.createRange();
            words.selectNodeContents(b.lastElementChild?.tagName === 'SPAN' ? b.lastElementChild : b);
            const box = b.getBoundingClientRect();
            const at = words.getBoundingClientRect();
            return at.left < box.left + 2 || at.right > box.right - 2;
          })
          .map((b) => b.id)
      );
      expect(cut.length === 0, `words do not fit at ${width}: ${cut}`);
    }
  },
  'the words of the counts and the bottom bar keep their room at a larger text size': async (start) => {
    const pages = {};
    for (const { width, height, text, counts, bar } of ROOM) {
      if (!pages[text]) {
        pages[text] = (await start('/', false, text)).page;
        await show(pages[text]);
      }
      const page = pages[text];
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => innerWidth === w && document.querySelector('#user-drawer').getBoundingClientRect().height === h, [width, height]);
      const now = await page.evaluate(async () => {
        await document.fonts.ready;
        const room = (sel) =>
          [...document.querySelectorAll(sel)].map((b) => {
            const words = document.createRange();
            words.selectNodeContents(b.lastElementChild?.tagName === 'SPAN' ? b.lastElementChild : b);
            const box = b.getBoundingClientRect();
            const at = words.getBoundingClientRect();
            return { id: b.id, left: at.left - box.left, right: box.right - at.right };
          });
        return { root: getComputedStyle(document.documentElement).fontSize, counts: room('#friends-manage, #dms-open, #notifications-new'), bar: room('#user-drawer-tools button') };
      });
      const at = `at ${width} wide, text size ${text}`;
      expect(now.root === `${text * 0.16}px`, `the text is ${now.root} ${at}`);
      expect(now.counts.length === 3 && now.bar.length === 3, `${now.counts.length} counts and ${now.bar.length} buttons ${at}`);
      for (const [floor, words] of [[counts, now.counts], [bar, now.bar]]) {
        for (const { id, left, right } of words) expect(left >= Math.min(floor, 7.5) && right >= floor, `${id} has ${left.toFixed(1)} px before it and ${right.toFixed(1)} px after it, under ${floor}, ${at}`);
      }
    }
  },
  'the head holds the back arrow and the title and nothing else to press': async (start) => {
    const { page } = await start('/');
    await show(page);
    const now = await page.evaluate(() => {
      const drawer = document.querySelector('#user-drawer');
      const back = document.querySelector('#user-drawer-back');
      const head = back.parentElement.getBoundingClientRect();
      const pressed = [...drawer.querySelectorAll('button, a, input, [role="button"], [tabindex], [onclick]')].filter((el) => {
        const at = el.getBoundingClientRect();
        return at.width > 0 && at.height > 0 && at.top < head.bottom - 1 && at.bottom > head.top + 1;
      });
      return { pressed: pressed.map((el) => el.id || el.outerHTML.slice(0, 80)), words: back.parentElement.textContent, arrow: back.querySelectorAll('svg').length, pictures: back.parentElement.querySelectorAll('svg, img').length, wide: Math.abs(back.getBoundingClientRect().right - head.right) };
    });
    expect(JSON.stringify(now.pressed) === '["user-drawer-back"]', `the head holds ${now.pressed.join(', ')}`);
    expect(now.words === 'you' && now.arrow === 1 && now.pictures === 1 && now.wide < 1, `the head is ${JSON.stringify(now)}`);
  },
  'nothing of the page shows through the sheet': async (start) => {
    const { page } = await start('/');
    await show(page);
    const now = await page.evaluate(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
      const drawer = document.querySelector('#user-drawer');
      canvas.fillStyle = getComputedStyle(drawer).backgroundColor;
      canvas.fillRect(0, 0, 1, 1);
      let opacity = 1;
      for (let el = drawer; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity);
      return { alpha: canvas.getImageData(0, 0, 1, 1).data[3], opacity, colour: getComputedStyle(drawer).backgroundColor };
    });
    expect(now.alpha === 255 && now.opacity === 1, `the sheet is see-through: ${JSON.stringify(now)}`);
  },
  'a tap on the strip only closes the sheet': async (start) => {
    const { page } = await start('/');
    await show(page);
    const before = await seen(page);
    expect(before.inert, 'the page under the sheet can still be reached');
    for (const y of [30, 200, 420, 640, 820]) {
      await page.touchscreen.tap(8, y);
      await closed(page);
      const now = await seen(page);
      expect(now.pressed === before.pressed, `the tap at ${y} also pressed the page`);
      expect(now.place === before.place && now.scroll === before.scroll && !now.inert, `the page changed: ${JSON.stringify(now)}`);
      await show(page);
      before.pressed = (await seen(page)).pressed;
    }
  },
  'the button that opened the sheet has the focus again': async (start) => {
    const { page } = await start('/');
    await page.locator('#user-drawer-open').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('[data-drawer-open]'));
    for (let i = 0; i < 60; i += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('#user-drawer'));
      expect(inside, `tab ${i + 1} went out of the sheet`);
    }
    await page.keyboard.press('Escape');
    await closed(page);
    expect((await page.evaluate(() => document.activeElement.id)) === 'user-drawer-open', 'the focus is lost');
  },
  ...Object.fromEntries(
    Object.entries(WAYS).map(([name, close]) => [
      `closed by ${name} ${TIMES} times, no step is left`,
      async (start, engine) => {
        const { page } = await start('/');
        const { steps, place } = await seen(page);
        for (let i = 0; i < TIMES; i += 1) {
          await show(page);
          const up = await seen(page);
          expect(up.steps === steps + 1 && up.held, `${up.steps} steps with the sheet open, ${steps} before it`);
          await close(page, engine);
          await closed(page);
          const now = await seen(page);
          expect(now.steps === steps + 1 && now.place === place, `${now.steps} steps after closing, at ${now.place}`);
        }
        await wait(100);
        await page.evaluate(() => history.back());
        await page.waitForURL(`**${BEFORE}`);
      }
    ])
  ),
  'the strip comes in with the sheet and is never late': async (start) => {
    const { page } = await start('/', true);
    const read = await page.evaluate(async () => {
      const drawer = document.querySelector('#user-drawer');
      const under = document.querySelector('#page');
      const still = under.getBoundingClientRect();
      const out = [];
      document.querySelector('#user-drawer-open').click();
      for (const end = performance.now() + 500; performance.now() < end; ) {
        await new Promise(requestAnimationFrame);
        const time = drawer.getAnimations()[0]?.currentTime ?? null;
        const at = drawer.getBoundingClientRect();
        const strip = document.querySelector('[data-drawer-strip]');
        const beside = strip ? strip.getBoundingClientRect().right - 1 : -innerWidth;
        const later = drawer.getBoundingClientRect();
        const gap = Math.max(0, beside - Math.max(at.left, later.left), Math.min(at.left, later.left) - beside);
        const now = under.getBoundingClientRect();
        const look = strip ? getComputedStyle(strip) : {};
        out.push({ time, left: at.left, gap, blur: look.backdropFilter || look.webkitBackdropFilter, moved: now.left !== still.left || now.top !== still.top || now.width !== still.width });
      }
      return out;
    });
    const rest = read.at(-1).left;
    const neverDrawn = (f, next) => f.time >= SLIDE_MS - 2 && f.time < SLIDE_MS && Math.abs(next?.left - rest) < 0.6;
    const frames = read.filter((f, i) => !neverDrawn(f, read[i + 1]));
    expect(read.length - frames.length <= 1, 'more than the last frame of the slide was left out');
    expect(Math.abs(rest - 19.5) < 0.6, `the sheet rests at ${rest}`);
    expect(frames.every((f) => f.left >= rest - 0.6), 'the sheet covered the strip on its way');
    expect(frames.every((f, i) => !i || f.left <= frames[i - 1].left + 0.6), 'the sheet went back on its way');
    expect(frames.every((f) => f.gap < 1.6 && /blur/.test(f.blur)), 'the blur is not beside the sheet all the way');
    expect(frames.every((f) => !f.moved), 'the page under the sheet moved');
  },
  'the group drawer is as it was': async (start) => {
    const { page } = await start('/groups/club');
    await page.locator('#group-drawer-open').tap();
    await page.waitForFunction(() => document.querySelector('#group-drawer').getBoundingClientRect().left < innerWidth * 0.11);
    const now = await page.evaluate(() => {
      const drawer = document.querySelector('#group-drawer');
      const at = drawer.getBoundingClientRect();
      return { left: at.left, right: at.right, strip: !!drawer.querySelector('[data-drawer-strip]'), dim: getComputedStyle(drawer.previousElementSibling).backgroundColor, line: getComputedStyle(drawer).borderLeftWidth };
    });
    expect(Math.abs(now.left - 39) < 0.6 && Math.abs(now.right - 390) < 0.6 && !now.strip && now.dim === 'rgba(0, 0, 0, 0.6)' && now.line === '1px', JSON.stringify(now));
    await page.touchscreen.tap(12, 400);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#group-drawer')).visibility === 'hidden');
  }
};

(async () => {
  let failed = 0;
  await Promise.all(
    ENGINES.map(async (engine) => {
      const browser = await playwright[engine].launch();
      const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const contexts = [];
            const start = async (path, motion, text) => {
              const got = await open(browser, engine, path, motion, text);
              contexts.push(got.context);
              return got;
            };
            try {
              await job[1](start, engine);
              console.log(`PASS  ${engine}: ${job[0]}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${engine}: ${job[0]}: ${e.message.split('\n')[0]}`);
            } finally {
              await Promise.all(contexts.map((context) => context.close()));
            }
          }
        })
      );
      await browser.close();
    })
  );
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
