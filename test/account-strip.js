const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const TIMES = Number(process.env.TIMES || 20);
const SLIDE_MS = 200;
const SHADE = 0.35;
const EDGE = 3;
const BLACK = `rgba(0, 0, 0, ${SHADE})`;
const BEFORE = '/before';
const ERROR = '#chat-error-tip';
const LABEL = '[role=tooltip]:not([id$="-error-tip"])';
const CHAT = '#user-drawer [aria-label^="message "]';
const FOUND = '#result-chat-pal1';
const FOUND_CARD = '#friends-peek-pal1';
const READ = '[data-label-read]';
const LEAVES_MS = 2000;
const PICKER = '[data-reaction-picker]';
const SHEET = '[data-emote-sheet]';
const EMOTE = '11111111-2222-4333-8444-555555555555';
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#a5f"/></svg>';
const FAR_RIGHT = [60, 120, 200, 260];
const FAR_LEFT = [300, 240, 160, 100];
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
  { width: 320, height: 568, text: 100, counts: 10, bar: 9 },
  { width: 360, height: 740, text: 100, counts: 15, bar: 11.5 },
  { width: 320, height: 568, text: 125, counts: 10, bar: 8 },
  { width: 360, height: 740, text: 125, counts: 6, bar: 10.5 },
  { width: 390, height: 844, text: 125, counts: 8, bar: 14 }
];
const NEXT_TAP_MS = 550;
const FRAMES = 4;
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
const lines = Array.from({ length: 20 }, (_, i) => ({ id: `m${10 + i}`, from: ['ann', 'pal1'][i % 2], text: `words number ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: 1765000000000 + i * 1000, images: [], channel: 'general', reactions: [] }));

function answer(p) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/following') return ['fo3', ...Array.from({ length: 30 }, (_, i) => `pal${i}`)].map(person);
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: lines };
  if (p === '/chat/club/general/before') return { lines: [], next: null };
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
  if (p === '/api/search') return [person('pal1')];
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
    const shade = document.querySelector('[data-drawer-shade]');
    const at = drawer.getBoundingClientRect();
    const whole = shade.getBoundingClientRect();
    const look = getComputedStyle(shade);
    return {
      open: !!document.querySelector('[data-drawer-open]'),
      hidden: getComputedStyle(drawer).visibility === 'hidden',
      left: at.left,
      right: innerWidth - at.right,
      shade: { left: whole.left, top: whole.top, width: whole.width, height: whole.height },
      back: look.backgroundColor,
      strength: Number(look.opacity),
      line: getComputedStyle(drawer).borderLeftWidth,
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

async function settles(read, good) {
  let now = await read();
  for (let i = 0; i < 15 && !good(now); i += 1) {
    await wait(200);
    now = await read();
  }
  return now;
}

async function part(page, where) {
  const clip = await page.evaluate((where) => {
    const sheet = document.querySelector('#user-drawer').getBoundingClientRect();
    const head = document.querySelector('#user-drawer-back').parentElement.getBoundingClientRect();
    const left = Math.ceil(sheet.left) + 1;
    if (where === 'strip') return { x: 0, y: 0, width: Math.floor(sheet.left) - 1, height: innerHeight - 2 };
    if (where === 'sheet') return { x: left, y: 0, width: Math.floor(sheet.right) - left - 2, height: innerHeight - 2 };
    return { x: Math.floor(sheet.right) - 58, y: Math.ceil(head.top) + 1, width: 56, height: Math.floor(head.height) - 5 };
  }, where);
  return page.screenshot({ clip, animations: 'disabled' });
}

async function colours(page, picture) {
  const blank = await page.context().newPage();
  const found = await blank.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
    canvas.drawImage(image, 0, 0);
    return new Set(new Uint32Array(canvas.getImageData(0, 0, image.width, image.height).data.buffer)).size;
  }, picture.toString('base64'));
  await blank.close();
  return found;
}

async function apart(page, before, after, shade) {
  const blank = await page.context().newPage();
  const found = await blank.evaluate(
    async ([pictures, shade]) => {
      const [was, now] = await Promise.all(
        pictures.map(async (data) => {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
          canvas.drawImage(image, 0, 0);
          return canvas.getImageData(0, 0, image.width, image.height).data;
        })
      );
      let most = was.length === now.length ? 0 : 255;
      for (let i = 0; i < was.length; i += 1) if (i % 4 < 3) most = Math.max(most, Math.abs(now[i] - was[i] * (1 - shade)));
      return most;
    },
    [[before, after].map((one) => one.toString('base64')), shade]
  );
  await blank.close();
  return found;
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

const NOTICE_MS = 3000;

const keepNotices = (page) =>
  page.context().addInitScript((ms) => {
    const later = window.setTimeout;
    window.setTimeout = (run, after, ...given) => (after === ms ? 0 : later(run, after, ...given));
  }, NOTICE_MS);

async function troubled(start) {
  const { page } = await start('/groups/club', true);
  await keepNotices(page);
  await page.route('**/chat/club/general/before*', (route) => route.fulfill({ status: 404, body: '' }));
  await page.reload();
  await page.locator(ERROR).waitFor();
  await page.waitForFunction(() => document.querySelector('#user-drawer-open')?.tagName === 'BUTTON' && !!document.querySelector('#group-drawer'));
  await wait(SLIDE_MS + 100);
  expect((await film(page, ERROR, '#group-drawer', null)).every((one) => one.over), 'the error does not lie over the page to begin with');
  return page;
}

async function alone(page, words, card, ms) {
  const others = () =>
    page.evaluate(
      ([all, card, words]) => {
        const up = [...document.querySelectorAll(all)].filter((one) => !card || !one.matches(card));
        const own = up.find((one) => one.textContent === words);
        own?.setAttribute('data-label-read', '');
        return { own: !!own, others: up.filter((one) => one !== own).map((one) => one.textContent) };
      },
      [LABEL, card, words]
    );
  const end = Date.now() + ms;
  let now = await others();
  while ((!now.own || now.others.length) && Date.now() < end) {
    await wait(50);
    now = await others();
  }
  expect(now.own, `the label "${words}" is gone, up now: ${JSON.stringify(now.others)}`);
  expect(!now.others.length, `a second label stays up beside "${words}": ${JSON.stringify(now.others)}`);
}

async function label(page, button, words, card = null) {
  await page.keyboard.press('Tab');
  await page.locator(button).first().focus();
  await page.locator(LABEL).filter({ hasText: new RegExp(`^${words}$`) }).first().waitFor();
  await alone(page, words, card, LEAVES_MS);
}

async function talk(start, path, width = 390) {
  const { page } = await start(path, true);
  await page.setViewportSize({ width, height: 844 });
  const text = `words <:blob:${EMOTE}>`;
  const said = Array.from({ length: 6 }, (_, i) => ({ id: 100 + i, from: i % 2 ? 'ann' : 'fo3', to: i % 2 ? 'fo3' : 'ann', text, at: NOW - 60000 + i * 1000, images: [] }));
  const json = (body) => (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/groups/club/messages*', json({ general: lines.map((line) => ({ ...line, text })) }));
  await page.route('**/api/dm/fo3*', json({ name: 'fo3', friends: true, lines: said }));
  await page.route(/\/api\/emotes(\?|$)/, json({ emotes: [{ id: EMOTE, name: 'blob', group: 'club', animated: false }] }));
  await page.route(`**/api/emotes/${EMOTE}*`, (route) => route.fulfill({ contentType: 'image/svg+xml', body: PICTURE }));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#user-drawer-open')?.tagName === 'BUTTON' && !!document.querySelector('#user-drawer'));
  await wait(500);
  return page;
}

async function pick(page, list) {
  const button = page.locator(`${list} [data-line-action=react]`).last();
  await button.waitFor();
  await button.evaluate((el) => {
    el.focus({ preventScroll: true });
    el.click();
  });
  await page.locator(PICKER).waitFor();
}

async function pinch(page, list) {
  const emote = page.locator(`${list} [data-emote]`).last();
  await emote.waitFor();
  await wait(300);
  await emote.tap();
  await page.locator(SHEET).waitFor();
}

async function goesUnder(page, what, sheet) {
  await page.evaluate(() => {
    cancelAnimationFrame(window.stepping);
    window.steps = [];
    const look = () => {
      const at = document.querySelector('[data-reaction-picker], [data-emote-sheet]');
      const drawer = document.querySelector('[data-drawer-open]');
      if (drawer) window.steps.push(!!at);
      window.stepping = requestAnimationFrame(look);
    };
    look();
  });
  await page.locator(`${sheet}-open`).focus();
  expect(await page.locator(what).isVisible(), `${what} was closed before ${sheet} opened`);
  await page.keyboard.press('Enter');
  await page.waitForFunction((sheet) => document.querySelector(sheet).closest('[data-drawer-open]'), sheet);
  await wait(SLIDE_MS + 200);
  await page.waitForFunction((enough) => window.steps.length >= enough, FRAMES).catch(() => undefined);
  const steps = await page.evaluate(() => window.steps);
  expect(steps.length >= FRAMES, `too few frames to judge: ${steps.length} painted with ${sheet} open, ${FRAMES} wanted`);
  const over = steps.slice(1).filter(Boolean).length;
  expect(over === 0, `${what} lies over ${sheet} in ${over} of ${steps.length - 1} frames after the first`);
  expect(await page.evaluate((sheet) => document.activeElement === document.querySelector(sheet), sheet), `the focus is not in ${sheet}`);
  await page.keyboard.press('Escape');
  await page.waitForFunction((sheet) => getComputedStyle(document.querySelector(sheet)).visibility === 'hidden', sheet);
  expect(await page.evaluate((sheet) => document.activeElement === document.querySelector(`${sheet}-open`), sheet), `the focus did not go back to the button of ${sheet}`);
}

const film = (page, label, sheet, press, finger = [], ms = 400) =>
  page.evaluate(
    async ([label, sheet, press, finger, ms]) => {
      const panel = document.querySelector(sheet);
      const out = [];
      const look = () => {
        const at = document.querySelector(label);
        if (!at) return out.push({ gone: true });
        const box = at.getBoundingClientRect();
        at.style.pointerEvents = 'auto';
        const over = at.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
        at.style.pointerEvents = '';
        out.push({ over, left: Math.round(panel.getBoundingClientRect().left), drawn: getComputedStyle(panel).visibility === 'visible' });
      };
      const tell = (type, x) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: x === undefined ? [] : [{ clientX: x, clientY: 300, identifier: 1, target: panel }] });
        panel.dispatchEvent(event);
      };
      if (press) document.querySelector(press).click();
      if (finger.length) tell('touchstart', finger[0]);
      for (const x of finger.slice(1)) {
        tell('touchmove', x);
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        look();
      }
      if (finger.length) tell('touchcancel');
      for (const end = performance.now() + ms; performance.now() < end; look()) await new Promise(requestAnimationFrame);
      return out;
    },
    [label, sheet, press, finger, ms]
  );

const WAYS = {
  strip: (page) => page.touchscreen.tap(8, 400),
  arrow: (page) => page.locator('#user-drawer-back').tap(),
  swipe,
  back: (page) => page.evaluate(() => history.back())
};

const CASES = {
  'the sheet has no x and leaves a strip of the page beside it': async (start) => {
    const { page } = await start('/');
    await show(page);
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => innerWidth === w && document.querySelector('#user-drawer').getBoundingClientRect().height === h, [width, height]);
      const now = await seen(page);
      const want = Math.max(32, width * 0.12);
      expect(now.open && !now.close, `an x is in the sheet at ${width}`);
      expect(Math.abs(now.left - want) < 0.6 && Math.abs(now.right) < 0.6, `the sheet starts at ${now.left}, not at ${want}, at ${width}`);
      expect(now.shade.left === 0 && now.shade.top === 0 && now.shade.width === width && now.shade.height === height, `the shade is ${JSON.stringify(now.shade)} at ${width}`);
      expect(now.back === BLACK && now.strength === 1 && now.blur === 'none', `the shade is ${now.back} at ${now.strength} with the filter ${now.blur}`);
      expect(now.line === '1px', `the edge of the sheet is ${now.line}`);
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
  'the top right of the sheet draws nothing and takes no tap of its own': async (start) => {
    for (const [width, height] of SIZES) {
      const { page } = await start('/');
      await page.setViewportSize({ width, height });
      await show(page);
      const taps = () => page.evaluate(() => {
        const back = document.querySelector('#user-drawer-back');
        const head = back.parentElement.getBoundingClientRect();
        const found = new Set();
        for (let x = head.right - 58; x < head.right; x += 4) {
          for (let y = head.top + 2; y < head.bottom - 3; y += 4) {
            const at = document.elementFromPoint(x, y);
            if (at !== back.parentElement && !at?.closest('#user-drawer-back')) found.add(at?.id || at?.outerHTML.slice(0, 80));
          }
        }
        return [...found];
      });
      const hit = await settles(taps, (found) => found.length === 0);
      expect(hit.length === 0, `the top right at ${width} belongs to ${hit.join(', ')}`);
      const drawn = async () => colours(page, await part(page, 'corner'));
      expect((await settles(drawn, (n) => n === 1)) === 1, `something is drawn in the top right at ${width}`);
    }
  },
  'the page shows in the strip as it was, sharp and a little darker, and not through the sheet': async (start) => {
    const { page } = await start('/groups/club');
    await page.getByText('words number 19').waitFor();
    await wait(700);
    const clip = { x: 0, y: 0, width: 45, height: 842 };
    const bare = () => page.screenshot({ clip, animations: 'disabled' });
    let was = null;
    const calm = async (take) => {
      let last = null;
      return settles(async () => {
        const before = last;
        last = await take();
        return !!before?.equals(last);
      }, Boolean).then((still) => still && last);
    };
    was = await calm(bare);
    expect(was, 'the page does not stay still');
    expect((await colours(page, was)) > 20, 'there is nothing of the page to see beside the sheet');
    await show(page);
    const off = await settles(async () => apart(page, was, await bare(), SHADE), (now) => now <= 2);
    expect(off <= 2, `the page in the strip is ${off} levels off the page as it was, ${SHADE * 100}% darker`);
    const sheet = await calm(() => part(page, 'sheet'));
    expect(sheet, 'the sheet does not stay still');
    await page.evaluate(() => {
      const under = document.querySelector('#page');
      for (const el of [document.documentElement, document.body, under]) el.style.background = '#f0f';
      for (const el of under.children) el.style.visibility = 'hidden';
    });
    const changed = await settles(async () => apart(page, was, await bare(), SHADE), (now) => now > 20);
    expect(changed > 20, 'the page beside the sheet did not change');
    const through = await settles(async () => apart(page, sheet, await part(page, 'sheet'), 0), (now) => now <= EDGE);
    expect(through <= EDGE, `the page shows through the sheet, by ${through} levels`);
  },
  'the page is as it was once the sheet is closed': async (start) => {
    const { page } = await start('/groups/club');
    await page.getByText('words number 19').waitFor();
    await wait(700);
    const whole = () => page.screenshot({ animations: 'disabled' });
    const was = await whole();
    for (let i = 0; i < 3; i += 1) {
      await show(page);
      await page.touchscreen.tap(8, 400);
      await closed(page);
      await page.evaluate(() => document.activeElement?.blur());
      const off = await settles(async () => apart(page, was, await whole(), 0), (now) => now <= 2);
      expect(off <= 2, `the page is ${off} levels off after closing ${i + 1}`);
    }
  },
  'a tap on the strip only closes the sheet': async (start) => {
    const { page } = await start('/');
    await show(page);
    const before = await seen(page);
    expect(before.inert, 'the page under the sheet can still be reached');
    for (const [x, y] of [[2, 30], [8, 200], [24, 420], [38, 640], [45, 820], [45, 30], [38, 200]]) {
      await page.touchscreen.tap(x, y);
      await closed(page);
      const now = await seen(page);
      expect(now.pressed === before.pressed, `the tap at ${x}, ${y} also pressed the page`);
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
          await wait(NEXT_TAP_MS);
        }
        await wait(100);
        await page.evaluate(() => history.back());
        await page.waitForURL(`**${BEFORE}`);
      }
    ])
  ),
  'the shade comes and goes with the sheet, over a page that stays still': async (start) => {
    const { page } = await start('/', true);
    const film = (press) =>
      page.evaluate(async (press) => {
        const drawer = document.querySelector('#user-drawer');
        const shade = document.querySelector('[data-drawer-shade]');
        const under = document.querySelector('#page');
        const still = under.getBoundingClientRect();
        const out = [];
        document.querySelector(press).click();
        for (const end = performance.now() + 500; performance.now() < end; ) {
          await new Promise(requestAnimationFrame);
          const at = drawer.getBoundingClientRect();
          const whole = shade.getBoundingClientRect();
          const look = getComputedStyle(shade);
          const now = under.getBoundingClientRect();
          out.push({ left: at.left, strength: Number(look.opacity), back: look.backgroundColor, drawn: look.visibility === 'visible', moves: shade.getAnimations().map((one) => one.transitionProperty).join(), whole: whole.left === 0 && whole.width === innerWidth && whole.height === innerHeight, moved: now.left !== still.left || now.top !== still.top || now.width !== still.width });
        }
        return out;
      }, press);
    for (const [press, way, left, strength] of [['#user-drawer-open', 1, 46.8, 1], ['#user-drawer-back', -1, 390, 0]]) {
      const read = await film(press);
      const rest = read.at(-1);
      expect(Math.abs(rest.left - left) < 0.6 && rest.strength === strength, `the sheet rests at ${rest.left} with the shade at ${rest.strength}`);
      expect(rest.drawn === (way > 0), 'the sheet is drawn when it is closed, or not when it is open');
      expect(read.every((f, i) => !i || ((read[i - 1].left - f.left) * way > -0.6 && (f.strength - read[i - 1].strength) * way > -0.01)), 'the sheet or the shade went back on its way');
      const off = Math.max(...read.map((f) => Math.abs(f.strength - (390 - f.left) / 343.2)));
      expect(off < 0.05, `the shade is ${off.toFixed(2)} off the way of the sheet`);
      expect(read.every((f) => f.drawn || f.strength < 0.02), 'the sheet was gone before its slide was over');
      expect(read.every((f) => f.whole && f.back === BLACK), 'the shade moved or changed its colour');
      expect(read.every((f) => f.moves === '' || f.moves === 'opacity'), `the shade moves ${[...new Set(read.map((f) => f.moves))].join(' ')}`);
      expect(read.every((f) => !f.moved), 'the page under the sheet moved');
    }
  },
  'the shade goes with the finger': async (start) => {
    const { page } = await start('/', true);
    await show(page);
    await wait(SLIDE_MS + 100);
    const read = await page.evaluate(async () => {
      const at = document.querySelector('#account-page');
      const drawer = document.querySelector('#user-drawer');
      const shade = document.querySelector('[data-drawer-shade]');
      const wide = drawer.offsetWidth;
      const tell = (type, x) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: x === undefined ? [] : [{ clientX: x, clientY: 500, identifier: 1, target: at }] });
        at.dispatchEvent(event);
      };
      const out = [];
      tell('touchstart', 60);
      for (const x of [100, 160, 220, 120, 80]) {
        tell('touchmove', x);
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const look = getComputedStyle(shade);
        out.push({ off: drawer.getBoundingClientRect().left - (innerWidth - wide + x - 60), want: 1 - (x - 60) / wide, strength: Number(look.opacity), back: look.backgroundColor, left: shade.getBoundingClientRect().left, moves: shade.getAnimations().length });
      }
      tell('touchcancel');
      return out;
    });
    expect(read.every((f) => Math.abs(f.off) < 1 && Math.abs(f.strength - f.want) < 0.01 && f.back === BLACK && f.left === 0 && f.moves === 0), `the sheet and the shade are not with the finger: ${JSON.stringify(read)}`);
    const now = await settles(() => seen(page), (one) => one.strength === 1);
    expect(now.open && now.strength === 1, `the shade is at ${now.strength} after the finger left`);
  },
  'an error of the page stays under both drawers, all the way in and out': async (start) => {
    const page = await troubled(start);
    for (const [sheet, far] of [['#user-drawer', FAR_RIGHT], ['#group-drawer', FAR_LEFT]]) {
      for (const [way, press, finger] of [['in', `${sheet}-open`], ['with the finger', null, far], ['out', `[data-drawer]:has(${sheet}) > [aria-hidden]`]]) {
        const read = await film(page, ERROR, sheet, press, finger);
        const drawn = read.filter((one) => one.drawn);
        expect(drawn.length > 0 && !read.some((one) => one.gone), `${sheet} ${way}: ${JSON.stringify(read)}`);
        expect(drawn.every((one) => !one.over), `the error lies over ${sheet} on its way ${way}, at ${drawn.filter((one) => one.over).map((one) => one.left)}`);
      }
      await page.waitForFunction((sheet) => getComputedStyle(document.querySelector(sheet)).visibility === 'hidden', sheet);
      expect((await film(page, ERROR, sheet, null)).every((one) => one.over), `the error does not come back once ${sheet} is closed`);
      await wait(100);
    }
  },
  'a label of a drawer shows over it, also under the finger': async (start) => {
    const { page } = await start('/groups/club', true);
    for (const [sheet, button, finger, words, card] of [['#user-drawer', FOUND, FAR_RIGHT, 'chat', FOUND_CARD], ['#group-drawer', '#room-leave', FAR_LEFT, 'leave', null]]) {
      await page.locator(`${sheet}-open`).tap();
      await page.waitForFunction((sheet) => {
        const at = document.querySelector(sheet).getBoundingClientRect();
        return at.left > -0.5 && at.right < innerWidth + 0.5;
      }, sheet);
      if (button === FOUND) await page.locator('#friends-search').fill('pal1');
      await label(page, button, words, card);
      const read = await film(page, READ, sheet, null, finger);
      expect(read.every((one) => one.over && one.drawn), `the label is under its own drawer: ${JSON.stringify(read)}`);
      await alone(page, words, card, 0);
      await page.locator(`[data-drawer]:has(${sheet}) > [aria-hidden]`).evaluate((shade) => shade.click());
      await page.waitForFunction((sheet) => getComputedStyle(document.querySelector(sheet)).visibility === 'hidden', sheet);
    }
  },
  'a label of a chat over the account page shows over both': async (start) => {
    const { page } = await start('/', true);
    await show(page);
    await page.locator(CHAT).first().tap();
    await page.locator('#friend-chat').waitFor();
    await wait(SLIDE_MS + 200);
    await label(page, '#friend-chat-back', 'back to chats');
    const read = await film(page, READ, '#user-drawer', null);
    expect(read.every((one) => one.over && one.drawn), `the label is under its own window: ${JSON.stringify(read)}`);
    await alone(page, 'back to chats', null, 0);
  },
  ...Object.fromEntries(
    [390, 700].flatMap((width) =>
      [['the reaction picker', PICKER, pick], ['the emote sheet', SHEET, pinch]].map(([name, what, show]) => [
        `${name} of the page closes when a drawer is opened by key, at ${width}`,
        async (start) => {
          const page = await talk(start, '/groups/club', width);
          for (const sheet of ['#user-drawer', '#group-drawer']) {
            await show(page, '#page');
            await goesUnder(page, what, sheet);
          }
        }
      ])
    )
  ),
  'the reaction picker and the emote sheet of a chat over the account page stay': async (start) => {
    const page = await talk(start, '/');
    await show(page);
    await page.locator('#user-drawer [aria-label^="message fo3"]').first().tap();
    await page.locator('#friend-chat').waitFor();
    await wait(SLIDE_MS + 200);
    for (const [what, open] of [[PICKER, pick], [SHEET, pinch]]) {
      await open(page, '#friend-chat');
      const read = await film(page, what, '#user-drawer', null);
      expect(read.every((one) => one.over && one.drawn), `${what} does not stay over its chat: ${JSON.stringify(read.at(-1))}`);
      await page.keyboard.press('Escape');
      await page.locator(what).waitFor({ state: 'detached' });
    }
  },
  'the group drawer comes from the left, over a dim page': async (start) => {
    const { page } = await start('/groups/club');
    await page.locator('#group-drawer-open').tap();
    await page.waitForFunction(() => document.querySelector('#group-drawer').getBoundingClientRect().left > -0.5);
    const now = await page.evaluate(() => {
      const drawer = document.querySelector('#group-drawer');
      const at = drawer.getBoundingClientRect();
      return { left: at.left, right: at.right, shade: !!document.querySelector('[data-drawer]:has(#group-drawer) [data-drawer-shade]'), dim: getComputedStyle(drawer.previousElementSibling).backgroundColor, line: getComputedStyle(drawer).borderRightWidth };
    });
    expect(Math.abs(now.left) < 0.6 && Math.abs(now.right - 351) < 0.6 && !now.shade && now.dim === 'rgba(0, 0, 0, 0.6)' && now.line === '1px', JSON.stringify(now));
    await page.touchscreen.tap(378, 400);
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
