const { join } = require('node:path');
const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const VIEWS = {
  phone: { width: 390, height: 844, touch: true },
  'narrow phone': { width: 320, height: 640, touch: true },
  'phone at 125': { width: 390, height: 844, touch: true, size: 125 },
  'narrow phone at 125': { width: 320, height: 640, touch: true, size: 125 },
  'turned phone': { width: 740, height: 360, touch: true },
  tablet: { width: 1024, height: 768, touch: true },
  'tablet at 125': { width: 1024, height: 768, touch: true, size: 125 },
  computer: { width: 1280, height: 800, touch: false },
  'computer at 125': { width: 1280, height: 800, touch: false, size: 125 }
};
const PHONES = ['phone', 'narrow phone', 'phone at 125', 'narrow phone at 125'];
const PART = 'visitors see part of it';
const GONE = 'the picture in block 12 is gone, pick it again and publish once more';
const REFUSED = `not published: ${GONE}`;
const BAD_LINK = 'not a link. it needs to be an <b>http</b> or https address';
const UNSAVED = `not saved: ${BAD_LINK}`;
const NOTHING = 'nothing to publish';
const LONGEST = Array.from({ length: 6 }, () => GONE).join(', ');
const BROKEN = 'cannot play this sound';
const SHORT = 'cannot play';
const OLD = join(__dirname, 'browser/old-safari.js');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
};
const until = async (is, what) => {
  for (const end = Date.now() + 10000; !(await is()); await wait(50)) if (Date.now() > end) throw new Error(`never: ${typeof what === 'string' ? what : await what()}`);
};
const block = (id, row, more) => ({
  id, kind: 'text', col: 1, row, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: '', file: 0, bg: 0, ...more
});
const WORDS = block('tttttttttt1', 1, { md: 'the otters swim at noon' });
const OTHER = block('tttttttttt2', 8, { md: 'moss' });
const SOUND = block('ssssssssss1', 6, { kind: 'sound', title: 'otter song', file: 5, h: 2 });
const SMALL = block('ssssssssss2', 9, { kind: 'sound', title: 'short', file: 5, h: 2, w: 5, fill: 'accent', accent: '#ff8800' });
const BAR_OF = '[role=slider][aria-label="position in the sound"]';
const NARROW = [1, 2, 3, 5, 8].map((w, i) => block(`nnnnnnnnnn${i}`, 12 + i * 3, { kind: 'sound', title: 'a song of otters', file: 5, h: 3, w }));
const SLIM = { ...NARROW[1], row: 6 };
const CROWD = [6, 8, 10, 12].flatMap((row, i) => Array.from({ length: 8 }, (_, j) => block(`c${i}${j}cccccccc`, row, { kind: 'sound', title: 'a song', file: 5, h: 2, w: 2, col: 1 + j * 2 })));
const WIDTHS = [1, 2, 3, 4, 5, 6, 7, 8].map((w, i) => block(`wwwwwwwwww${i}`, 6 + i * 4, { kind: 'sound', title: 'song', file: 5, h: 4, w }));
const NO_LINKS = { layout: 'row', size: 'medium', links: [] };

function wave() {
  const bytes = Buffer.alloc(44 + 8000, 128);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + 8000, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(8000, 28);
  bytes.writeUInt16LE(1, 32);
  bytes.writeUInt16LE(8, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(8000, 40);
  return bytes;
}

async function open(browser, view, { cut = false, changed = false, blocks = [WORDS], edit = true, plays = false, why = GONE, old = false } = {}) {
  const { width, height, touch, size = 100 } = VIEWS[view];
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'dark' });
  await context.addInitScript((text) => {
    if (location.protocol === 'about:') return;
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.shape', '"bubble"');
    localStorage.setItem('settings.textSize', String(text));
  }, size);
  if (old) await context.addInitScript({ path: OLD });
  const { host } = new URL(BASE);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const live = { cols: 16, pcols: 3, blocks };
  const api = { draft: live, changed, cut, refuses: null, asked: [] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|media)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const page = (doc, waits) => ({ ...doc, changed: waits, cut: api.cut, followers: 3, joined: null, avatar: null, socials: NO_LINKS });
    if (p === '/api/me') return json(edit ? { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true } : { id: null, name: null });
    if (p === '/api/users/ann') return json({ name: 'ann', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (plays && /about-file/.test(p)) return route.fulfill({ status: 200, contentType: 'audio/wav', body: wave() }).catch(() => undefined);
    if (p === '/api/users/ann/about-blocks/publish') return json({ error: why }, 400);
    if (p === '/api/users/ann/about-blocks' && req.method() === 'PUT') {
      const { blocks: sent, cols } = req.postDataJSON();
      api.asked.push(sent[0].md);
      if (api.refuses) return json(api.refuses, 400);
      Object.assign(api, { draft: { cols, pcols: 3, blocks: sent }, changed: true });
      return json(page(api.draft, true));
    }
    if (p === '/api/users/ann/about-blocks/draft') return json(page(api.draft, api.changed));
    if (p === '/api/users/ann/about-blocks/presets') return json({ slots: [null, null, null] });
    if (p === '/api/users/ann/about-blocks') return json(page(live, false));
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/me/watches'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => err.message.startsWith('ResizeObserver loop') || errors.push(err.message));
  page.on('console', (line) => line.type() === 'error' && !/^(Failed to load resource|ResizeObserver loop)/.test(line.text()) && errors.push(line.text().slice(0, 200)));
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/profile/ann`, { waitUntil: 'domcontentloaded' });
  if (edit) {
    await page.locator('#about-edit').click();
    await page.locator('#about-undo').waitFor();
    await wait(800);
  }
  const press = async (selector) => {
    const box = await page.locator(selector).first().boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    if (touch) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
  };
  return { context, page, press, touch, api, errors };
}

const labels = (page, words) =>
  page.evaluate((text) => {
    const shown = [...document.querySelectorAll('span')].filter((el) => el.textContent.trim() === text && el.children.length === 0 && !el.closest('.sr-only') && el.getAttribute('role') !== 'status' && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    return shown.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, right: r.right, y: r.top, bottom: r.bottom, whole: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, spoken: el.closest('[aria-hidden=true]') === null && el.getAttribute('role') !== 'tooltip' };
    });
  }, words);

const one = async (page, words) => {
  await until(async () => (await labels(page, words)).length === 1, `${JSON.stringify(words)} stands once`);
  const [label] = await labels(page, words);
  same([label.whole, label.inside, label.spoken], [true, true, false], `${JSON.stringify(words)} is whole, on the screen and not read twice`);
  return label;
};

const none = async (page, words) => same(await labels(page, words), [], `${JSON.stringify(words)} on the screen`);

const places = (page, spots) =>
  page.evaluate((all) => all.flatMap((spot) => [...document.querySelectorAll(spot)].map((el) => {
    const r = el.getBoundingClientRect();
    return [spot, r.x, r.y, r.width, r.height].join(' ');
  })).concat(`${document.documentElement.scrollWidth} ${document.documentElement.scrollHeight}`), spots);

const without = (page, label) =>
  page.evaluate((what) => {
    for (const el of document.querySelectorAll(what)) el.style.display = 'none';
  }, label);

const BAR = ['#phone-profile-bar', '#about-undo', '#about-more', '#about-save-preset', '#about-done', '#about-preview', '#about-draft', '#about-too-long', '#profile-title', '#about-canvas', '#about-canvas [data-block]'];
const FOOT = ['#about-preview-body', '#about-preview-footer', '#about-preview-link', '#about-preview-note', '#about-preview-discard', '#about-preview-publish', '#about-preview-save-preset'];
const SOUNDS = ['[data-kind=sound]', '[data-kind=sound] h3', '[data-kind=sound] button', '[data-kind=sound] [role=slider]', '[data-kind=sound] [data-sound-time]'];

const toPreview = async ({ page }) => {
  if (await page.locator('#about-more').count()) await page.locator('#about-more').click();
  await page.locator('#about-preview').click();
  await page.locator('#about-preview-publish').waitFor();
  await wait(700);
};
const toRefused = async ({ page, press }) => {
  await press('#about-done');
  await page.waitForFunction(() => document.querySelector('#about-draft')?.textContent.startsWith('not published: '));
  await wait(300);
};

const apart = (a, b) => Math.max(b.x - a.right, a.x - b.right, b.y - a.bottom, a.y - b.bottom);
const overlap = (a, b) => a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;
const spot = (page, what) =>
  page.evaluate((one) => {
    const r = document.querySelector(one).getBoundingClientRect();
    return { x: r.left, right: r.right, y: r.top, bottom: r.bottom };
  }, what);

const TOOLS = '[aria-label="about tools"]';
const atRest = (page, width, spots) =>
  page.evaluate(([wide, all]) => new Promise((done, never) => {
    const end = performance.now() + 10000;
    let last = '';
    let same = 0;
    const look = () => {
      const now = JSON.stringify(all.map((one) => {
        const r = document.querySelector(one)?.getBoundingClientRect();
        return r ? [r.x, r.y, r.width, r.height] : null;
      }));
      same = now === last && !now.includes('null') && innerWidth === wide ? same + 1 : 0;
      last = now;
      if (same >= 15) done();
      else if (performance.now() > end) never(new Error(`never at rest at ${wide}: ${now}`));
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }), [width, spots]);
const unfolds = (line, spots, apart = 0, text = REFUSED) => async (at) => {
  const { page, press } = at;
  const whole = `${line}-whole`;
  const before = await places(page, spots);
  same(await page.locator(whole).count(), 0, 'the whole line before a tap');
  await press(line);
  await page.locator(whole).waitFor();
  const seen = await page.evaluate(([one, all, group, apart]) => {
    const tools = document.querySelector(group).getBoundingClientRect();
    const el = document.querySelector(all);
    const from = document.querySelector(one).getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { text: el.textContent, whole: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, over: r.left <= from.left && r.right >= from.right - (apart && 5) && r.top <= from.top && r.bottom >= from.bottom, near: [from.left - r.left, apart ? from.top - r.top : r.bottom - from.bottom].concat(apart ? [] : r.right - from.right).map(Math.round), drawn: getComputedStyle(document.querySelector(one)).opacity, clear: !apart || tools.left - r.right >= apart - 0.05, spoken: el.getAttribute('aria-hidden') };
  }, [line, whole, TOOLS, apart]);
  same(seen, { text, whole: true, inside: true, over: true, near: apart ? [5, 5] : [5, 5, 5], drawn: apart ? '0' : '1', clear: true, spoken: 'true' }, 'the whole line');
  same(await places(page, spots), before, 'places with the whole line open');
  await wait(600);
  await press(whole);
  await page.locator(whole).waitFor({ state: 'detached' });
  same(await page.locator(line).evaluate((el) => getComputedStyle(el).opacity), '1', 'the line is drawn after a tap on the whole line');
  await wait(600);
  await press(line);
  await page.locator(whole).waitFor();
  await page.touchscreen.tap(at.view.width / 2, at.view.height / 2);
  await page.locator(whole).waitFor({ state: 'detached' });
  same(await page.locator(line).evaluate((el) => getComputedStyle(el).opacity), '1', 'the line is drawn after it closed');
  same(await places(page, spots), before, 'places after it closed');
};

const inBars = (page, where = '#profile-page') =>
  page.evaluate(([root, sound]) => [...document.querySelectorAll(`${root} ${sound}`)].map((bar) => {
    const row = bar.parentElement;
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, right: r.right, y: r.top, bottom: r.bottom };
    };
    const title = document.createRange();
    title.selectNodeContents(row.parentElement.querySelector('h3'));
    const shown = [...row.querySelectorAll('[data-sound-why]')].filter((el) => el.checkVisibility({ visibilityProperty: true }));
    return {
      words: shown.map((el) => el.textContent), labels: shown.map(box), bar: box(bar), title: box(title), time: box(row.querySelector('[data-sound-time]')), button: box(row.querySelector('button')),
      quiet: shown.every((el) => el.getAttribute('aria-hidden') === 'true' && el.scrollWidth <= el.clientWidth), own: shown.every((el) => getComputedStyle(el).color === getComputedStyle(document.body).color), said: row.querySelector('button').getAttribute('aria-label')
    };
  }), [where, BAR_OF]);

const inRow = (row) => {
  const box = (el) => el.getBoundingClientRect();
  const [r, button, bar, time, frame] = [row, row.querySelector('button'), row.querySelector('[role=slider]'), row.querySelector('[data-sound-time]'), row.parentElement].map(box);
  const k = r.width / row.offsetWidth || 1;
  const clip = box(row.querySelector('[data-sound-time]').parentElement);
  const drawn = time.top < clip.bottom - 0.5 && time.width > 0;
  const gaps = [bar.left - button.right, clip.left + k - bar.right].map((gap) => gap / k);
  const [room, wide, gap] = [r.width / k - button.width / k, time.width / k, button.width / k / 3];
  const right = drawn
    ? wide <= room + 0.1 && time.right <= r.right + 0.1 && time.right <= frame.right && gaps.every((one) => Math.abs(one - Math.max(0, Math.min(gap, (room - wide) / 2))) < 0.1)
    : wide > room - 0.1;
  const inside = button.left >= frame.left - 0.1 && button.right <= frame.right + 0.1;
  return { right: right && inside, drawn, tight: gaps[0] < gap - 0.1, row: r.width / k, gaps, wide, said: row.querySelector('[data-sound-time]').textContent };
};
const buttonAt = (page, where) =>
  page.locator(`${where} ${BAR_OF}`).first().evaluate(async (first) => {
    const shell = first.parentElement.parentElement;
    const box = (el) => el.getBoundingClientRect();
    const title = document.createRange();
    const set = (width) => (shell.style.cssText += `; width: ${width}px !important; min-width: 0 !important; max-width: none !important; flex: none !important`);
    const read = (width) => {
      const row = shell.querySelector('[role=slider]').parentElement;
      title.selectNodeContents(shell.querySelector('h3'));
      const k = box(shell).width / width;
      const [r, button, frame] = [row, row.querySelector('button'), shell].map(box);
      const slim = r.width < button.width - 0.01 * k;
      const off = slim ? [(button.left + button.right - r.left - r.right) / 2] : [button.left - r.left, button.left - title.getClientRects()[0].left];
      return { width, slim, spare: (r.width - button.width) / k, at: (button.left - frame.left) / k, right: off.every((one) => Math.abs(one) / k < (slim ? 1 : 0.1)) && button.left >= frame.left && button.right <= frame.right };
    };
    const channel = new MessageChannel();
    const drawn = () =>
      new Promise((done) => {
        channel.port1.onmessage = done;
        requestAnimationFrame(() => channel.port2.postMessage(0));
      });
    const frames = [];
    for (let i = 0; i <= 80; i += 1) {
      const width = 40 + Math.abs(40 - i) * 2.3;
      set(width);
      await drawn();
      frames.push(read(width));
    }
    const turn = frames[40].width - frames[40].spare;
    const fine = Array.from({ length: 41 }, (_, i) => {
      set(turn - 2 + i / 10);
      return read(turn - 2 + i / 10);
    });
    const jump = (all) => Math.max(...all.slice(1).map((one, i) => Math.abs(one.at - all[i].at)));
    return { wrong: [...frames, ...fine].filter((one) => !one.right), both: [frames, fine].map((all) => new Set(all.map((one) => one.slim)).size), jumps: [jump(frames), jump(fine)] };
  });
const buttonRight = async (page, where) => {
  const { wrong, both, jumps } = await buttonAt(page, where);
  same([wrong, both], [[], [2, 2]], `${where}: widths with a wrong place of the button, and rows wider and narrower than it`);
  same([jumps[0] < 1.25, jumps[1] < 0.15], [true, true], `${where}: the button moves ${jumps} px between two widths`);
};
const rowsIn = (page, where) => page.locator(`${where} ${BAR_OF}`).evaluateAll((all, read) => all.map((bar) => bar.parentElement).map(eval(read)), `(${inRow})`);
const rightInBars = async (page, where = '#profile-page', tall = true) => {
  same((await rowsIn(page, where)).filter((one) => !one.right), [], 'rows with a time past the row');
  for (const { labels: shown, bar, title, time, button, quiet, own, said, words } of await inBars(page, where)) {
    const name = JSON.stringify(words);
    same([quiet, own, said], [true, true, BROKEN], `${name}: hidden and whole, its colour, what is read aloud`);
    for (const label of shown) {
      same([label.x >= bar.x - 0.1, label.right <= bar.right + 0.1, !tall || (label.y >= bar.y - 0.1 && label.bottom <= bar.bottom + 0.1)], [true, true, true], `${name} lies in the bar`);
      same([title, time, button].map((other) => overlap(label, other)), [false, false, false], `${name} covers the title, the time or the button`);
    }
  }
};

const STILL = ['#phone-profile-bar', '#profile-title', '#notifications', '#about-undo', '#about-remove-all', '#about-more', '#about-save-preset', '#about-preview', '#about-canvas'];
const barPlaces = async (page) => (await places(page, [...STILL, '#about-done, #about-retry-save'])).slice(0, -1).map((place) => (place.startsWith('#about-canvas') ? place.split(' ').slice(0, -1).join(' ') : place));
const nudge = async (page, way = 'ArrowDown') => {
  await page.locator(`[data-block="${WORDS.id}"] > [role=button]`).focus();
  await page.keyboard.press(`Alt+${way}`);
};
const barSays = (page, words) => until(async () => (await page.locator('#about-draft').textContent()) === words && !(await page.locator('#about-draft').getAttribute('class')).includes('sr-only'), `the bar says ${words}`);
const spokenOnce = (page, words) => page.evaluate((said) => [...document.querySelectorAll('[role=status], [role=alert], [aria-live]')].filter((el) => el.textContent.includes(said)).length, words);
const heldSheet = async (page) => {
  await page.locator('#about-status-notice-message').waitFor();
  same([await page.locator('#about-status-notice-message').innerText(), await page.locator('#about-status-notice-message b').count(), await page.locator('#about-not-saved').count()], [BAD_LINK, 0, 0], 'the reason in the sheet, as text');
};
const okSheet = async (page) => {
  await wait(650);
  await page.locator('#about-status-notice-ok').tap();
  await page.locator('#about-status-notice').waitFor({ state: 'detached' });
};
const landsAgain = async ({ page, api, press }) => {
  api.refuses = null;
  await wait(650);
  await press('#about-retry-save');
  await until(async () => (await page.locator('#about-draft').textContent()) === 'draft', 'the save lands');
  await page.locator('#about-done').waitFor();
};

const stripOf = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('#about-not-published, #about-not-saved, #about-too-long');
    if (!el) return null;
    const words = document.createRange();
    words.selectNodeContents(el);
    const r = words.getBoundingClientRect();
    const sign = getComputedStyle(el, '::after');
    return { text: el.textContent, sign: sign.content.includes('›'), name: el.getAttribute('aria-label'), ends: el.getBoundingClientRect().left + parseFloat(sign.left) + parseFloat(sign.width), box: [r.x, r.y, r.width, r.height].map((n) => n.toFixed(1)).join(' '), rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
  });
const aroundStrip = (page, step = 2) =>
  page.evaluate((by) => {
    const el = document.querySelector('#about-not-published, #about-not-saved');
    const r = el.getBoundingClientRect();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const top = r.top - 8;
    const area = { x: r.left - rem * 0.75, right: r.right + rem * 0.75, y: top, bottom: r.bottom + 30 };
    const whose = (under) => (under === el ? 'own' : under?.closest('#phone-profile-bar button') ? 'bar' : under?.closest('[id^="about-resize-"]') ? 'handle' : under?.closest('[data-block] > [role=button]') ? 'block' : under?.closest('#about-canvas') ? 'square' : 'none');
    const seen = { own: [], bar: [], handle: [], block: [], square: [], none: [] };
    for (let y = area.y + 1.5; y < area.bottom - 1; y += by) {
      for (let x = area.x + 1.5; x < area.right - 1; x += by) {
        const [what, ...near] = [[0, 0], [-1.4, 0], [1.4, 0], [0, -1.4], [0, 1.4]].map(([dx, dy]) => whose(document.elementFromPoint(x + dx, y + dy)));
        if (near.every((other) => other === what)) seen[what].push([x, y]);
      }
    }
    const at = r.left + r.width / 2;
    return { words: [[at, r.top + r.height / 2], [at, r.top - 4]], ...seen };
  }, step);
const inner = (spots) => spots.filter(([x, y]) => [[-8, 0], [8, 0], [0, -8], [0, 8]].every(([dx, dy]) => spots.some((other) => Math.abs(other[0] - x - dx) < 0.1 && Math.abs(other[1] - y - dy) < 0.1)));
const outer = (spots) => [(p) => p[1], (p) => -p[1], (p) => p[0], (p) => -p[0]].map((by) => spots.reduce((a, b) => (by(b) < by(a) ? b : a)));
const refusedBehindBlock = async ({ page, press, context }) => {
  let go;
  const held = new Promise((done) => (go = done));
  await context.route('**/about-blocks/publish', async (route) => {
    await held;
    await route.fallback();
  });
  await press('#about-done');
  await wait(650);
  await press(`[data-block="${WORDS.id}"]`);
  await page.locator('#about-block-modal').waitFor();
  go();
  await page.locator('#about-not-published').waitFor({ state: 'attached' });
};
const reasonShut = async (page, when) => {
  await wait(500);
  same(await page.locator('#about-status-notice').count(), 0, `the sheet after ${when}`);
};
const stripPlaces = async (page) => [...(await barPlaces(page)), ...(await places(page, [`[data-block="${WORDS.id}"]`])).slice(0, -1)];
const signed = (strip, words) => {
  same([strip.text, strip.sign, strip.name], [words, true, `${words}, show why`], 'the strip with a reason behind it');
};

const wideTap = async (page, x, y) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, radiusX: 12, radiusY: 12 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
};
const underWords = (spots, words) => spots.filter(([x]) => Math.abs(x - words[0][0]) < 20).reduce((a, b) => (b[1] < a[1] ? b : a));
const opensBlock = async ({ page, press }, [x, y], when, wide = false) => {
  await wait(650);
  if (wide) await wideTap(page, x, y);
  else await page.touchscreen.tap(x, y);
  await page.locator('#about-block-modal').waitFor();
  await reasonShut(page, when);
  await press('#about-modal-close');
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await reasonShut(page, `${when} and the x of the block`);
};

const EDGES = [...NARROW.slice(1, 3).map((one) => ({ ...one, col: 17 - one.w })), { ...NARROW[1], id: 'llllllllll1' }, { ...NARROW[0], id: 'rrrrrrrrrr1', row: 21, col: 16, title: 'a' }];
const noBars = (page) => page.addStyleTag({ content: '*::-webkit-scrollbar { width: 0 !important; height: 0 !important; }' });
const edgesHold = async ({ page, view }) => {
  await page.locator(`button[aria-label="${BROKEN}"]`).nth(3).waitFor();
  await noBars(page);
  await wait(300);
  const [wide, slid] = await page.evaluate(() => {
    const root = document.scrollingElement;
    const to = (x) => {
      root.scrollLeft = x;
      return root.scrollLeft;
    };
    return [root.scrollWidth, [-200, 200].map(to)];
  });
  same([Math.max(wide, view.width), slid], [view.width, [0, 0]], 'the width of the page, and where it is after a slide to the left and to the right');
  const at = await page.evaluate((bar) => {
    const row = [...document.querySelectorAll(bar)].map((el) => el.parentElement).reduce((a, b) => (b.getBoundingClientRect().left < a.getBoundingClientRect().left ? b : a));
    row.scrollIntoView({ block: 'center', behavior: 'instant' });
    const words = [...row.querySelectorAll('[data-sound-why]')].map((el) => el.getBoundingClientRect());
    const r = row.getBoundingClientRect();
    const edge = row.parentElement.getBoundingClientRect().left;
    const x = Math.max(1, edge - 5);
    const y = r.top + r.height / 2;
    const whys = [...document.querySelectorAll('[data-sound-why]')];
    const over = document.elementFromPoint(x, y);
    for (const el of whys) el.style.display = 'none';
    const drawn = document.elementFromPoint(x, y);
    for (const el of whys) el.style.display = '';
    const cell = row.closest('[data-block], [data-kind]');
    const cutBy = (from, side) => {
      for (let el = from.parentElement; el; el = el.parentElement) if (getComputedStyle(el).overflowX === 'hidden' && Math.abs(el.getBoundingClientRect().left - side) < 1.5) return true;
      return false;
    };
    window.addEventListener('pointerdown', ({ target }) => (window.hit = target.closest('[data-sound-why]') ? 'the unseen words' : target === drawn || cell.contains(target) ? 'what is drawn' : target.outerHTML.slice(0, 200)), { capture: true, once: true });
    return { x, y, same: over === drawn, past: Math.round(edge - Math.min(...words.map((w) => w.left))), cut: cutBy(row, edge), grid: document.querySelector('#about-canvas') !== null };
  }, BAR_OF);
  same([at.past > 5, at.cut], [true, at.grid], `the unseen words reach ${at.past} px past the left edge of the block, and only the editor cuts them there`);
  await wait(100);
  await page.touchscreen.tap(at.x, at.y);
  same([at.same, await page.evaluate(() => window.hit)], [true, 'what is drawn'], 'what lies beside the block, and what a tap there hits');
};

const TIP = '[role=tooltip]';
const labelAt = (page, at) =>
  page.evaluate(([tip, own]) => {
    const el = document.querySelector(tip);
    const label = el.getBoundingClientRect();
    const button = document.elementFromPoint(own.x, own.y)?.closest('button') ?? document.elementsFromPoint(own.x, own.y).map((one) => one.closest('button')).find(Boolean);
    const b = button.getBoundingClientRect();
    let row = button;
    while (!row.querySelector('[role=slider]')) row = row.parentElement;
    const block = row.parentElement.getBoundingClientRect();
    const [wide, high] = [document.documentElement.clientWidth, document.documentElement.clientHeight];
    const below = b.bottom + 8 + label.height <= high - 4;
    return {
      left: Math.round(label.left - Math.max(4, Math.min(b.left, wide - label.width - 4))),
      gap: Math.round((below ? label.top - b.bottom : b.top - label.bottom) - 8),
      touches: label.left < block.right && label.right > block.left && label.top < block.bottom && label.bottom > block.top,
      words: el.textContent,
      whole: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
      inside: label.left >= 0 && label.right <= innerWidth && label.top >= 0 && label.bottom <= innerHeight,
      spoken: el.getAttribute('aria-hidden'),
      said: button.getAttribute('aria-label'),
      more: button.getAttribute('aria-describedby'),
      side: below ? 'below' : 'above',
      pushed: b.left > wide - label.width - 4
    };
  }, [TIP, at]);
const TOLD = { left: 0, gap: 0, touches: true, words: BROKEN, whole: true, inside: true, spoken: 'true', said: BROKEN, more: null };
const placed = ({ side, pushed, ...told }) => told;
const tapPlay = async (page, i, block = 'center') => {
  const button = page.locator(`#profile-page button[aria-label="${BROKEN}"]`).nth(i);
  await page.mouse.move(Math.round(page.viewportSize().width * 0.7), 6);
  await button.evaluate((el, to) => el.scrollIntoView({ block: to, behavior: 'instant' }), block);
  await wait(80);
  const r = await button.boundingBox();
  const at = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  await page.touchscreen.tap(at.x, at.y);
  return at;
};

const newer = (page) => page.evaluate(() => [['checkVisibility', Element.prototype], ['showPopover', HTMLElement.prototype]].filter(([name, on]) => name in on).map(([name]) => name).concat(CSS.supports('selector(:popover-open)') ? 'the selector' : []));
const dockWorks = async ({ page, view, press, errors }) => {
  const dock = '#about-block-dock';
  await page.locator(dock).waitFor();
  const { width, height } = view;
  const { x, right, bottom } = await spot(page, dock);
  same([x, right, bottom], [0, width, height], 'the bar at the foot of the screen');
  const tools = await page.evaluate(([bar, all]) => all.map((one) => {
    const r = document.querySelector(one).getBoundingClientRect();
    return r.width >= 40 && r.height >= 40 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(`${bar} ${one}`) !== null;
  }), [dock, ['#about-cell-duplicate', '#about-delete']]);
  same(tools, [true, true], 'the buttons of the bar take a press');
  const blocks = () => page.locator('#about-canvas [data-block]').count();
  same(await blocks(), 2, 'blocks');
  await press('#about-cell-duplicate');
  await until(async () => (await blocks()) === 3, 'a second one after duplicate');
  await wait(600);
  await press('#about-delete');
  await until(async () => (await blocks()) === 2, 'it is gone after delete');
  await wait(600);
  await press(`[data-block="${WORDS.id}"]`);
  await page.locator('#about-modal-close').waitFor();
  same(await page.locator(dock).count(), 0, 'bars under the open block');
  await wait(650);
  await press('#about-modal-close');
  await page.locator(dock).waitFor();
  same(errors, [], 'errors');
};

const listens = (page) =>
  page.evaluate(() => {
    const words = () => new Map([...document.querySelectorAll('[role=alert], [role=status], [aria-live]')].filter((el) => el.getAttribute('aria-live') !== 'off').map((el) => [el, el.textContent.trim()]));
    window.told = [];
    let was = words();
    new MutationObserver(() => {
      const now = words();
      for (const [el, says] of now) if (says && was.get(el) !== says) window.told.push(`${el.id}: ${says}`);
      was = now;
    }).observe(document, { attributes: true, characterData: true, childList: true, subtree: true });
  });
const toldSince = async (page) => {
  await wait(700);
  return page.evaluate(() => window.told.splice(0));
};

const CASES = {
  'heard: a closed reason of a refused publish is told once, as the strip says it': {
    views: ['phone', 'narrow phone at 125'],
    how: { changed: true },
    async run({ page, press, api }) {
      await press('#about-done');
      await page.locator('#about-status-notice-ok').waitFor();
      await listens(page);
      await okSheet(page);
      same(await toldSince(page), ['about-draft: not published'], 'what is told after ok');
      const saves = api.asked.length;
      await nudge(page);
      await until(async () => api.asked.length > saves, 'the next save is out');
      await wait(400);
      same((await toldSince(page)).filter((line) => line.startsWith('about-draft')), [], 'what the status line tells at the next save');
      await press('#about-not-published');
      await page.locator('#about-status-notice-ok').waitFor();
      await toldSince(page);
      await okSheet(page);
      same(await toldSince(page), ['about-draft: not published'], 'what is told after the reason was opened again and closed');
    }
  },
  'heard: a closed reason of a refused save is told once, as the strip says it': {
    views: ['phone', 'narrow phone at 125'],
    how: { changed: true },
    async run({ page, press, api }) {
      api.refuses = { error: BAD_LINK };
      await nudge(page);
      await page.locator('#about-status-notice-ok').waitFor();
      await listens(page);
      await okSheet(page);
      same(await toldSince(page), ['about-draft: not saved'], 'what is told after ok');
      const saves = api.asked.length;
      await nudge(page, 'ArrowUp');
      await until(async () => api.asked.length > saves, 'the next save is refused');
      await wait(400);
      same((await toldSince(page)).filter((line) => line.startsWith('about-draft')), [], 'what the status line tells at the same refusal');
      await landsAgain({ page, api, press });
      same((await toldSince(page)).filter((line) => line.startsWith('about-draft')), ['about-draft: draft'], 'what the status line tells once a save lands');
    }
  },
  'strip: a closed reason has a sign, and the buttons and handles by it keep their presses': {
    views: PHONES,
    how: { changed: true },
    async run(at) {
      const { page, press } = at;
      const before = await stripPlaces(page);
      await refusedBehindBlock(at);
      const plain = await stripOf(page);
      same([plain.text, plain.sign, plain.name], ['not published', false, null], 'the strip while the reason waits');
      await wait(650);
      await press('#about-modal-close');
      await page.locator('#about-status-notice-ok').waitFor();
      await okSheet(page);
      const strip = await stripOf(page);
      signed(strip, 'not published');
      same([strip.box, await stripPlaces(page), strip.ends < at.view.width], [plain.box, before, true], 'the words, the places and the end of the sign');
      const around = await aroundStrip(page);
      same([around.bar.length, around.handle.length > 0, around.own.length > 0], [0, true, true], 'the bar buttons, the handles and the own place by the strip');
      for (const [x, y] of [...around.words, ...outer(inner(around.own))]) {
        await page.touchscreen.tap(x, y);
        await page.locator('#about-status-notice-ok').waitFor();
        same([await page.locator('#about-status-notice-message').innerText(), await page.locator('#about-block-modal').count()], [GONE, 0], `a tap at ${x} ${y}`);
        await okSheet(page);
      }
      const [x, y] = around.handle[Math.floor(around.handle.length / 2)];
      const size = () => page.locator(`[data-block="${WORDS.id}"]`).evaluate((el) => el.getBoundingClientRect().width + el.getBoundingClientRect().height);
      const large = await size();
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 60, y + 40, { steps: 6 });
      await page.mouse.up();
      same([(await size()) < large - 15, await page.locator('#about-status-notice').count()], [true, 0], 'a drag of a handle by the strip');
      await wait(600);
      const { handle } = await aroundStrip(page);
      const [handleX, handleY] = handle.length ? outer(handle)[0] : [x, y];
      await page.touchscreen.tap(handleX, handleY);
      await reasonShut(page, 'a tap on a handle');
      await page.keyboard.press('Escape');
      const lowest = async (what) => {
        const at = await page.locator(what).evaluate((el) => {
          const r = el.getBoundingClientRect();
          const own = (x, y) => el.contains(document.elementFromPoint(x, y)) && el.contains(document.elementFromPoint(x, y + 0.9));
          for (let y = Math.floor(r.bottom); y > r.top; y -= 1) {
            for (let x = Math.ceil(r.left) + 1; x < r.right - 1; x += 1) if (own(x, y)) return [x, y, r.bottom - y];
          }
          return [0, 0, r.height];
        });
        same(at[2] < 3, true, `the lowest place of ${what}, ${at[2]} px over its edge`);
        await page.touchscreen.tap(at[0], at[1]);
      };
      await lowest('#about-save-preset');
      await page.locator('[role=menu]').first().waitFor();
      await reasonShut(page, 'a tap on the lowest edge of the caret');
      await page.keyboard.press('Escape');
      await wait(650);
      await press('#about-not-published');
      await page.locator('#about-status-notice-ok').waitFor();
      await okSheet(page);
      const sent = page.waitForRequest((req) => req.url().endsWith('/publish'));
      await lowest('#about-done');
      await sent;
      await page.locator('#about-status-notice-ok').waitFor();
    }
  },
  'strip: a block right under it opens at a tap, picked or not': {
    views: PHONES,
    how: { changed: true, blocks: [WORDS, OTHER] },
    async run(at) {
      const { page, press } = at;
      await press('#about-done');
      await page.locator('#about-status-notice-ok').waitFor();
      await okSheet(page);
      const picked = await aroundStrip(page);
      same([picked.handle.length > 0, picked.block.length > 0], [true, true], 'the handles and the place of the picked block');
      for (const spot of outer(picked.block).slice(0, 3)) await opensBlock(at, spot, `a tap on the picked block at ${spot}`);
      if (at.engine === 'chromium') await opensBlock(at, underWords(picked.block, picked.words), 'a wide finger on the picked block', true);
      const { x, y, width, height } = await page.locator(`[data-block="${OTHER.id}"]`).boundingBox();
      await opensBlock(at, [x + width / 2, y + height / 2], 'a tap on the block further down');
      const { handle, words, block: free } = await aroundStrip(page);
      same([handle.length, free.length > picked.block.length], [0, true], 'the handles and the place of the block that is not picked');
      await opensBlock(at, at.engine === 'chromium' ? underWords(free, words) : outer(free)[0], 'a tap on the block that is not picked', at.engine === 'chromium');
      signed(await stripOf(page), 'not published');
    }
  },
  'strip: an empty square right under it lets go of the block at a tap and adds one at a hold': {
    views: PHONES,
    how: { changed: true, blocks: [{ ...WORDS, row: 4 }] },
    async run(at) {
      const { page, press } = at;
      await press('#about-done');
      await page.locator('#about-status-notice-ok').waitFor();
      await okSheet(page);
      const around = await aroundStrip(page);
      same([around.square.length > 0, around.own.length > 0], [true, true], 'the squares and the own place by the strip');
      const taps = [() => page.touchscreen.tap(...outer(around.square)[0])];
      if (at.engine === 'chromium') taps.push(() => wideTap(page, ...underWords(around.square, around.words)));
      for (const tap of taps) {
        await wait(650);
        await tap();
        await page.locator('#about-resize-h').waitFor({ state: 'detached' });
        await reasonShut(page, 'a tap on an empty square');
        same(await page.locator('[aria-label="add block"]').count(), 0, 'pickers after a tap on an empty square');
      }
      const [x, y] = outer(around.square)[0];
      const finger = (type) =>
        page.evaluate(([name, clientX, clientY]) => {
          const el = (window.finger = name === 'pointerdown' ? document.elementFromPoint(clientX, clientY) : window.finger);
          el.dispatchEvent(new PointerEvent(name, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX, clientY, bubbles: true, cancelable: true }));
        }, [type, x, y]);
      await finger('pointerdown');
      await wait(600);
      await finger('pointerup');
      await page.locator('[aria-label="add block"]').waitFor();
      await reasonShut(page, 'a hold on an empty square');
    }
  },
  'strip: not saved has the sign too, too long has none': {
    views: ['phone', 'narrow phone at 125'],
    how: { changed: true, cut: true },
    async run(at) {
      const { page, api } = at;
      const long = await stripOf(page);
      same([long.text, long.sign, long.name], ['too long', false, null], 'the strip of a page that is too long');
      const before = await stripPlaces(page);
      api.refuses = { error: BAD_LINK };
      await nudge(page);
      await page.locator('#about-status-notice-ok').waitFor();
      await okSheet(page);
      signed(await stripOf(page), 'not saved');
      const now = await stripPlaces(page);
      same(now.slice(0, -1), before.slice(0, -1), 'places');
      const { own } = await aroundStrip(page);
      await page.touchscreen.tap(...outer(inner(own))[1]);
      await page.locator('#about-status-notice-ok').waitFor();
      same(await page.locator('#about-status-notice-message').innerText(), BAD_LINK, 'the reason after a tap');
    }
  },
  'sound: the time stays inside its block or is not drawn': {
    views: ['tablet', 'tablet at 125', 'turned phone', 'computer', 'computer at 125'],
    how: { edit: false, plays: true, blocks: [WORDS, ...WIDTHS] },
    async run({ page }) {
      await page.locator('[data-sound-time]').nth(WIDTHS.length - 1).waitFor({ state: 'attached' });
      await wait(400);
      const rows = await rowsIn(page, '#profile-page');
      same([rows.length, rows.filter((one) => !one.right)], [WIDTHS.length, []], 'rows with a wrong time');
      same([rows[0].drawn, rows[7].drawn, rows[7].tight, rows.every((one) => /^\d:\d\d$/.test(one.said))], [false, true, false, true], 'the narrowest and the widest block, and the time for a screen reader');
    }
  },
  'sound: the time is right in every frame of a new width': {
    views: ['tablet', 'computer'],
    how: { edit: false, plays: true, blocks: [WORDS, WIDTHS[4]] },
    async run({ page }) {
      await page.locator('[data-sound-time]').waitFor();
      const [wrong, told] = await page.evaluate((read) => {
        const look = eval(read);
        const cell = document.querySelector('[data-kind=sound]');
        cell.style.justifySelf = 'start';
        const bad = [];
        const states = [];
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          const now = look(cell.querySelector('[role=slider]').parentElement);
          if (!now.right) bad.push(now);
          const state = now.drawn ? (now.tight ? 'small gaps' : 'whole') : 'no time';
          if (states.at(-1) !== state) states.push(state);
        };
        return new Promise((done) => {
          let i = 0;
          const step = () => {
            if (i > 80) return setTimeout(() => done([bad, states]), 100);
            cell.style.width = `${40 + Math.abs(40 - i) * 2.3}px`;
            i += 1;
            channel.port2.postMessage(0);
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
      }, `(${inRow})`);
      same([wrong, told], [[], ['whole', 'small gaps', 'no time', 'small gaps', 'whole']], 'frames with a wrong time, and the states');
    }
  },
  'sound: the button is at the start of the title, or in the middle of a row narrower than it': {
    views: ['tablet', 'tablet at 125', 'computer', 'computer at 125'],
    how: { edit: false, plays: true, blocks: [WORDS, WIDTHS[4]] },
    async run({ page }) {
      await page.locator('[data-sound-time]').waitFor();
      await buttonRight(page, '#profile-page');
    }
  },
  'sound: the button has the same place in the grid and in the window': {
    views: ['phone', 'phone at 125', 'tablet', 'tablet at 125'],
    how: { blocks: [WORDS, WIDTHS[4]] },
    async run({ page }) {
      await page.locator(`#about-canvas button[aria-label="${BROKEN}"]`).waitFor({ state: 'attached' });
      await buttonRight(page, '#about-canvas');
      await page.locator(`[data-block="${WIDTHS[4].id}"] > [role=button]`).focus();
      await page.keyboard.press('Enter');
      await page.locator(`#about-modal-face button[aria-label="${BROKEN}"]`).waitFor();
      await wait(400);
      await buttonRight(page, '#about-modal-face');
    }
  },
  'sound: a tap on play says why where no words fit': {
    views: ['tablet', 'tablet at 125', 'turned phone'],
    how: { edit: false, blocks: [WORDS, ...NARROW] },
    async run({ page }) {
      await page.locator(`button[aria-label="${BROKEN}"]`).nth(NARROW.length - 1).waitFor();
      await noBars(page);
      await wait(300);
      const all = await inBars(page);
      same(all.some((one) => one.words.length === 0) && all.some((one) => one.words.length === 1), true, 'blocks with and without words');
      for (const [i, { words }] of all.entries()) {
        const before = await places(page, SOUNDS);
        same(await page.locator(TIP).count(), 0, 'a label before the tap');
        const at = await tapPlay(page, i);
        await wait(150);
        if (words.length) same(await page.locator(TIP).count(), 0, `a label beside ${words}`);
        else {
          same(placed(await labelAt(page, at)), TOLD, `the label of block ${i}`);
          const during = await places(page, SOUNDS);
          await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })));
          await page.locator(TIP).waitFor({ state: 'detached' });
          same(await places(page, SOUNDS), during, 'places with the label');
        }
        same(before.length, (await places(page, SOUNDS)).length, 'the parts of the blocks');
      }
      await tapPlay(page, 0);
      await wait(2000);
      same(await page.locator(TIP).count(), 1, 'labels after two seconds');
      await until(async () => (await page.locator(TIP).count()) === 0, 'the label goes by itself');
    }
  },
  'sound: the label of a tap hangs at its button in a crowd': {
    views: ['tablet', 'tablet at 125', 'turned phone'],
    how: { edit: false, blocks: [WORDS, ...CROWD, { ...CROWD[31], id: 'c47cccccccc', row: 14 }, { ...WORDS, id: 'tttttttttt9', row: 17, h: 14 }] },
    async run({ page }) {
      await page.locator(`button[aria-label="${BROKEN}"]`).nth(CROWD.length - 1).waitFor();
      await noBars(page);
      await wait(300);
      const wrong = [];
      const seen = new Set();
      for (const i of [0, 7, 12, 24, 31, 32]) {
        for (const block of ['center', 'end']) {
          const at = await tapPlay(page, i, block);
          await page.locator(TIP).waitFor();
          const told = await labelAt(page, at);
          if (JSON.stringify(placed(told)) !== JSON.stringify(TOLD)) wrong.push([i, block, told]);
          seen.add(told.side).add(told.pushed ? 'pushed in' : 'at the left edge');
          await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })));
          await page.locator(TIP).waitFor({ state: 'detached' });
        }
      }
      same(wrong, [], 'labels that are wrong');
      same([seen.has('below'), seen.has('above'), seen.has('at the left edge'), seen.has('pushed in') || page.viewportSize().width > 1000], [true, true, true, true], 'the places that were seen');
    }
  },
  'sound: a tap on play in an older Safari leaves the page there': {
    views: ['tablet', 'turned phone'],
    how: { edit: false, old: true, blocks: [WORDS, ...CROWD] },
    async run({ page, errors }) {
      await page.locator(`button[aria-label="${BROKEN}"]`).nth(CROWD.length - 1).waitFor();
      await noBars(page);
      await wait(300);
      const parts = () => page.evaluate(() => [document.querySelectorAll('#profile-title').length, document.querySelectorAll('[data-kind=sound]').length]);
      const whole = await parts();
      same([await newer(page), whole], [[], [1, CROWD.length]], 'what the browser knows, the header and the blocks');
      const at = await tapPlay(page, 0);
      await wait(200);
      same([await parts(), errors, await page.locator(TIP).count()], [whole, [], 1], 'the page after a tap, its errors, and the label');
      same(placed(await labelAt(page, at)), TOLD, 'the label');
    }
  },
  'sound: a mouse has the tooltip in an older Safari': {
    views: ['computer'],
    how: { edit: false, old: true, blocks: [WORDS, SLIM] },
    async run({ page, errors }) {
      const button = page.locator(`button[aria-label="${BROKEN}"]`);
      await button.hover();
      await page.locator(TIP).waitFor();
      const box = await button.boundingBox();
      const tip = await spot(page, TIP);
      same([await newer(page), await page.locator(TIP).allInnerTexts(), errors], [[], [BROKEN], []], 'what the browser knows, the tooltip and the errors');
      same([Math.round(box.y - tip.bottom), Math.round((tip.x + tip.right) / 2 - box.x - box.width / 2)], [8, 0], 'the place of the tooltip');
    }
  },
  'older Safari: the phone editor opens and the bar of the picked block works': {
    views: ['phone', 'narrow phone at 125'],
    how: { old: true, blocks: [WORDS, OTHER] },
    run: dockWorks
  },
  'the bar of the picked block works on a phone': {
    views: ['phone'],
    how: { blocks: [WORDS, OTHER] },
    run: dockWorks
  },
  'older Safari: a block follows the mouse and lands': {
    views: ['computer'],
    how: { old: true, blocks: [WORDS, OTHER] },
    async run({ page, errors }) {
      const cell = page.locator(`[data-block="${WORDS.id}"]`);
      const from = await cell.boundingBox();
      const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + 30, { steps: 3 });
      await page.mouse.move(x, y + 130, { steps: 3 });
      await until(async () => (await page.locator('#about-lifted').count()) === 1, 'the block is lifted');
      const lifted = await page.locator('#about-lifted').boundingBox();
      same([Math.abs(lifted.x - from.x) < 2, Math.abs(lifted.y - from.y - 130) < 2, lifted.width], [true, true, from.width], 'the lifted block under the mouse');
      await page.mouse.up();
      await page.locator('#about-lifted').waitFor({ state: 'detached' });
      await until(async () => (await cell.boundingBox()).y > from.y + 100, 'the block stands lower');
      same([await newer(page), errors], [[], []], 'what the browser knows, and the errors');
    }
  },
  'sound: a wider block has its words or the label, never both': {
    views: ['tablet'],
    how: { edit: false, blocks: [WORDS, SLIM] },
    async run({ page }) {
      await page.locator(`button[aria-label="${BROKEN}"]`).waitFor();
      await wait(300);
      await tapPlay(page, 0);
      await page.locator(TIP).waitFor();
      const seen = await page.evaluate((tip) => {
        const cell = document.querySelector('[data-kind=sound]');
        cell.style.justifySelf = 'start';
        const told = [];
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          const words = [...cell.querySelectorAll('[data-sound-why]')].filter((el) => getComputedStyle(el).visibility === 'visible').map((el) => el.textContent);
          const now = [document.querySelectorAll(tip).length, words.length].join();
          if (told.at(-1) !== now) told.push(now);
        };
        return new Promise((done) => {
          let width = 90;
          const step = () => {
            if (width > 300) return setTimeout(() => done(told), 100);
            cell.style.width = `${(width += 10)}px`;
            channel.port2.postMessage(0);
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
      }, TIP);
      same(seen, ['1,0', '0,1'], 'labels and words in each frame');
    }
  },
  'sound: a tap on play in the editor does what it did': {
    views: ['tablet'],
    how: { blocks: [WORDS, SLIM] },
    async run({ page }) {
      const cell = page.locator(`[data-block="${SLIM.id}"]`);
      const button = await cell.locator(`button[aria-label="${BROKEN}"]`).boundingBox();
      const before = await places(page, ['#about-canvas [data-block]']);
      await page.touchscreen.tap(button.x + button.width / 2, button.y + button.height / 2);
      await page.locator('#about-modal-face').waitFor();
      await wait(400);
      same(await page.locator(TIP).count(), 0, 'labels on the grid');
      const undo = await page.locator('#about-undo').isDisabled();
      const held = () => page.evaluate(() => [document.activeElement?.id, document.querySelectorAll('#about-block-modal').length, getSelection().toString()]);
      const face = await page.locator(`#about-modal-face button[aria-label="${BROKEN}"]`).boundingBox();
      const at = { x: face.x + face.width / 2, y: face.y + face.height / 2 };
      const [bar] = await inBars(page, '#about-modal-face');
      await page.touchscreen.tap(at.x, at.y);
      await wait(200);
      same(await held(), ['', 1, ''], 'the focus, the window and the selection after a tap in the window');
      if (bar.words.length) same(await page.locator(TIP).count(), 0, 'a label beside the words in the window');
      else same(placed(await labelAt(page, at)), TOLD, 'the label in the window');
      await page.keyboard.press('Escape');
      await page.locator('#about-modal-face').waitFor({ state: 'detached' });
      same([await page.locator('#about-undo').isDisabled(), await places(page, ['#about-canvas [data-block]'])], [undo, before], 'undo and the places of the blocks');
    }
  },
  'save: the first refusal says why in the bar, until a save lands': {
    views: ['computer', 'tablet', 'tablet at 125'],
    how: { changed: true },
    async run(at) {
      const { page, api, touch } = at;
      const before = await barPlaces(page);
      api.refuses = { error: BAD_LINK, block: WORDS.id };
      await nudge(page);
      await barSays(page, UNSAVED);
      same([await barPlaces(page), await spokenOnce(page, BAD_LINK), await page.locator('#about-draft b').count(), await page.locator('#about-status-notice').count(), await page.locator('#about-retry-save').innerText()], [before, 1, 0, 0, 'retry'], 'the bar with the reason');
      if (touch) await unfolds('#about-draft', STILL, 8, UNSAVED)(at);
      else {
        await page.locator('#about-draft').hover();
        await page.locator('[role=tooltip]').waitFor();
        same(await page.locator('[role=tooltip]').allInnerTexts(), [UNSAVED], 'the tooltip');
        await page.mouse.move(640, 600);
      }
      api.refuses = {};
      await nudge(page, 'ArrowUp');
      await barSays(page, 'not saved');
      same(await barPlaces(page), before, 'places without a reason');
      api.refuses = { error: 'blocks overlap' };
      await at.press('#about-retry-save');
      await barSays(page, 'not saved: blocks overlap');
      same(await barPlaces(page), before, 'places with another reason');
      await landsAgain(at);
      same([await barPlaces(page), await page.getByText('blocks overlap').count()], [before, 0], 'after the save');
    }
  },
  'save: a refusal with no block open has its sheet': {
    views: ['phone', 'narrow phone at 125'],
    how: { changed: true },
    async run(at) {
      const { page, api, press } = at;
      const before = await barPlaces(page);
      api.refuses = { error: BAD_LINK };
      await nudge(page);
      await heldSheet(page);
      await okSheet(page);
      same([await page.locator('#about-not-saved').innerText(), await barPlaces(page)], ['not saved', before], 'the strip after ok');
      await nudge(page);
      await until(() => api.asked.length === 2, 'the second save');
      await wait(900);
      same(await page.locator('#about-status-notice').count(), 0, 'the sheet for a reason that was read');
      await press('#about-retry-save');
      await heldSheet(page);
      await okSheet(page);
      await landsAgain(at);
      same([await page.locator('#about-not-saved').count(), await barPlaces(page)], [0, before], 'after the save');
    }
  },
  'save: a refusal while a block is typed in takes nothing': {
    views: ['phone', 'narrow phone at 125'],
    how: { changed: true },
    async run(at) {
      const { page, api, press } = at;
      const before = await barPlaces(page);
      await press(`[data-block="${WORDS.id}"]`);
      const box = page.locator('#about-block-modal [contenteditable]').first();
      await box.waitFor();
      await wait(650);
      await box.evaluate((el) => {
        el.focus();
        getSelection().selectAllChildren(el);
        getSelection().collapseToEnd();
      });
      api.refuses = { error: BAD_LINK };
      await page.keyboard.type(' one');
      await until(async () => (await page.locator('#about-not-saved').count()) === 1, 'the strip');
      for (const letter of ' two three') {
        await page.keyboard.type(letter);
        await wait(90);
      }
      await until(() => api.asked.at(-1).endsWith('one two three'), 'every letter is sent');
      await wait(900);
      same([await page.locator('#about-status-notice').count(), await box.evaluate((el) => el === document.activeElement), await page.locator('#about-not-saved').innerText(), await page.locator('#about-block-modal').count()], [0, true, 'not saved', 1], 'the sheet, the caret, the strip and the block');
      await press('#about-modal-close');
      await heldSheet(page);
      await okSheet(page);
      await landsAgain(at);
      same([await page.locator('#about-not-saved').count(), await barPlaces(page)], [0, before], 'after the save');
    }
  },
  'preview: publish that is off says why at a tap': {
    views: [...PHONES, 'tablet'],
    async run({ page, press }) {
      const publish = page.locator('#about-preview-publish');
      await toPreview({ page });
      const before = await places(page, FOOT);
      await none(page, NOTHING);
      same(await publish.evaluate((el) => [el.getAttribute('aria-disabled'), document.getElementById(el.getAttribute('aria-describedby'))?.textContent]), ['true', NOTHING], 'what is read aloud');
      let sent = 0;
      page.on('request', (req) => (sent += req.url().endsWith('/publish') ? 1 : 0));
      await press('#about-preview-publish');
      const label = await one(page, NOTHING);
      for (const what of ['#about-preview-publish', '#about-preview-save-preset', '#about-preview-copy', '#about-preview-open', '#about-preview-close']) same(overlap(label, await spot(page, what)), false, `the words lie on ${what}`);
      const gap = apart(label, await spot(page, '#about-preview-publish'));
      same(gap >= 4, true, `${gap.toFixed(2)} px between the words and publish are 4 or more`);
      same(await places(page, FOOT), before, 'places with the words');
      await wait(1500);
      await one(page, NOTHING);
      await until(async () => (await labels(page, NOTHING)).length === 0, 'the words go by themselves');
      same([sent, await page.locator('#about-preview-modal').count(), await places(page, FOOT)], [0, 1, before], 'publishes, the preview and places');
    }
  },
  'preview: a mouse has the tooltip of publish that is off': {
    views: ['computer'],
    async run({ page, press }) {
      await toPreview({ page });
      await none(page, NOTHING);
      await press('#about-preview-publish');
      await one(page, NOTHING);
      await wait(3500);
      await one(page, NOTHING);
      await page.mouse.move(450, 300);
      await until(async () => (await labels(page, NOTHING)).length === 0, 'the tooltip goes with the mouse');
    }
  },
  'sound: one that cannot play says so': {
    views: [...PHONES, 'tablet'],
    how: { edit: false, blocks: [WORDS, SOUND, SMALL] },
    async run({ page, view }) {
      const wide = view.width === 320 && view.size ? SHORT : BROKEN;
      const small = view.width < 560 ? wide : SHORT;
      await until(async () => JSON.stringify((await inBars(page)).map((one) => one.words)) === JSON.stringify([[wide], [small]]), async () => `the words: ${JSON.stringify(await inBars(page))}`);
      await rightInBars(page);
      const before = await places(page, SOUNDS);
      await without(page, '[data-sound-why]');
      same(await places(page, SOUNDS), before, 'places without the words');
    }
  },
  'sound: a narrow block has fewer words or none': {
    views: ['tablet', 'tablet at 125'],
    how: { edit: false, blocks: [WORDS, ...NARROW] },
    async run({ page }) {
      await page.locator(`button[aria-label="${BROKEN}"]`).nth(NARROW.length - 1).waitFor();
      await wait(300);
      same((await inBars(page)).map((one) => one.words), [[], [], [], [SHORT], [BROKEN]], 'the words of blocks of 1, 2, 3, 5 and 8 columns');
      await rightInBars(page);
    }
  },
  'sound: the words are right in every frame of a new width': {
    views: ['tablet'],
    how: { edit: false, blocks: [WORDS, SOUND, SMALL] },
    async run({ page }) {
      await until(async () => (await inBars(page)).filter((one) => one.words.length === 1).length === 2, 'the words');
      await page.evaluate(() => {
        const cell = document.querySelectorAll('[data-kind=sound]')[1];
        cell.style.justifySelf = 'start';
        window.wrong = [];
        window.told = new Set();
        const look = () => {
          const bar = cell.querySelector('[role=slider]').getBoundingClientRect();
          const all = [...cell.querySelectorAll('[data-sound-why]')];
          const shown = all.filter((el) => getComputedStyle(el).visibility === 'visible');
          const fits = all.find((el) => el.getBoundingClientRect().width <= bar.width);
          window.told.add(shown.map((el) => el.textContent).join());
          if (shown.length > 1 || shown[0] !== fits) window.wrong.push([bar.width, shown.map((el) => el.textContent)]);
        };
        const channel = new MessageChannel();
        channel.port1.onmessage = look;
        return new Promise((done) => {
          let width = 280;
          const step = () => {
            if (width < 60) return done();
            cell.style.width = `${(width -= 10)}px`;
            channel.port2.postMessage(0);
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
      });
      await wait(200);
      same(await page.evaluate(() => [window.wrong, [...window.told]]), [[], [BROKEN, SHORT, '']], 'frames with wrong words, and the words told');
    }
  },
  'sound: the words follow a turn of the device': {
    views: ['tablet'],
    how: { edit: false, blocks: [WORDS, SOUND, SMALL] },
    async run({ page }) {
      const words = async () => JSON.stringify((await inBars(page)).map((one) => one.words));
      await until(async () => (await words()) === JSON.stringify([[BROKEN], [SHORT]]), 'the words of a wide tablet');
      await page.setViewportSize({ width: 390, height: 844 });
      await until(async () => (await words()) === JSON.stringify([[BROKEN], [BROKEN]]), 'the words of a phone');
      await rightInBars(page);
      await page.setViewportSize({ width: 1024, height: 768 });
      await until(async () => (await words()) === JSON.stringify([[BROKEN], [SHORT]]), 'the words of a wide tablet again');
      await rightInBars(page);
    }
  },
  'sound: the window of a block has it at full size': {
    views: ['phone', 'narrow phone', 'narrow phone at 125', 'tablet'],
    how: { blocks: [WORDS, SOUND] },
    async run({ page, view }) {
      await page.locator(`[data-block="${SOUND.id}"] > [role=button]`).focus();
      await page.keyboard.press('Enter');
      await page.locator('#about-modal-face [data-sound-why]').first().waitFor({ state: 'attached' });
      await wait(400);
      same((await inBars(page, '#about-modal-face')).map((one) => one.words), [[BROKEN]], 'the words in the window');
      await rightInBars(page, '#about-modal-face', false);
      const size = await page.evaluate(() => {
        const el = document.querySelector('#about-modal-face [data-sound-why]');
        return el.getBoundingClientRect().height / el.offsetHeight;
      });
      same(view.width === 320 ? size > 0.75 && size <= 1.01 : Math.abs(size - 1) < 0.03, true, `the size of the words, ${size}`);
      const inside = SOUNDS.map((spot) => spot.replace('[data-kind=sound]', '#about-modal-face')).concat('#about-modal-block', '#about-block-settings');
      const before = await places(page, inside);
      same(before.length, inside.length + 1, 'the places in the window');
      await without(page, '#about-modal-face [data-sound-why]');
      same(await places(page, inside), before, 'places in the window without the words');
    }
  },
  'sound: a narrow block at an edge leaves the page as wide as the screen': {
    views: ['tablet', 'tablet at 125', 'turned phone'],
    how: { edit: false, blocks: [WORDS, ...EDGES] },
    run: edgesHold
  },
  'sound: a narrow block at an edge leaves the editor as wide as the screen': {
    views: ['tablet', 'turned phone'],
    how: { blocks: [WORDS, ...EDGES] },
    run: edgesHold
  },
  'sound: the words in the window follow its scale': {
    views: ['phone at 125', 'tablet'],
    how: { blocks: [WORDS, ...NARROW] },
    async run({ page, view }) {
      const steps = view.width < 768 ? [[340, 844], [320, 640], [360, 740], [430, 932], [480, 844], [560, 844], [640, 844], [740, 360], [390, 844]] : [[900, 768], [800, 768], [780, 1024], [820, 1180], [1180, 820], [1366, 1024], [1024, 500], [1024, 768]];
      await page.evaluate((sound) => {
        window.wrong = [];
        const look = () => {
          const bar = document.querySelector(`#about-modal-face ${sound}`);
          if (!bar) return;
          const all = [...bar.parentElement.querySelectorAll('[data-sound-why]')];
          const room = bar.getBoundingClientRect();
          const time = bar.parentElement.querySelector('[data-sound-time]').getBoundingClientRect();
          const shown = all.filter((el) => getComputedStyle(el).visibility === 'visible');
          const fits = all.find((el) => el.getBoundingClientRect().width <= room.width + 0.01);
          const late = shown.length > 0 && shown[0].getBoundingClientRect().right > time.left;
          if (shown.length > 1 || shown[0] !== fits || late) window.wrong.push([window.step, shown.map((el) => el.textContent).join(), fits?.textContent ?? '', late]);
          window.told?.add(shown.map((el) => el.textContent).join());
        };
        const channel = new MessageChannel();
        channel.port1.onmessage = look;
        const frame = () => {
          channel.port2.postMessage(0);
          requestAnimationFrame(frame);
        };
        window.told = new Set();
        requestAnimationFrame(frame);
      }, BAR_OF);
      const wrong = [];
      for (const { id, w } of NARROW.slice(1, 4)) {
        await page.locator(`[data-block="${id}"] > [role=button]`).focus();
        await page.keyboard.press('Enter');
        await page.locator('#about-modal-face [data-sound-why]').first().waitFor({ state: 'attached' });
        await wait(300);
        for (const [width, height] of steps) {
          await page.evaluate((now) => (window.step = now), `${w} columns, ${width} x ${height}`);
          await page.setViewportSize({ width, height });
          await wait(120);
          wrong.push(...(await page.evaluate(() => window.wrong.splice(0).map((one) => one.join(' | ')))));
        }
        await page.keyboard.press('Escape');
        await page.locator('#about-modal-face').waitFor({ state: 'detached' });
      }
      same([[...new Set(wrong)], await page.evaluate(() => [...window.told].sort())], [[], ['', SHORT, BROKEN]], 'steps with wrong words, and the words told');
    }
  },
  'sound: the grid of the editor keeps it in the bar': {
    views: ['phone', 'tablet'],
    how: { blocks: [WORDS, SOUND, ...NARROW] },
    async run({ page }) {
      await page.locator('#about-canvas [data-sound-why]').first().waitFor({ state: 'attached' });
      await wait(500);
      const all = await inBars(page, '#about-canvas');
      same([all.length, all[0].words, all[2].words], [6, [BROKEN], []], 'the words on the grid');
      await rightInBars(page, '#about-canvas');
    }
  },
  'sound: one that plays says nothing': {
    views: ['phone', 'tablet'],
    how: { edit: false, plays: true, blocks: [WORDS, SOUND] },
    async run({ page }) {
      await page.locator('button[aria-label="play"]').waitFor();
      await wait(1000);
      same([await page.locator('button[aria-label="play"]').count(), await page.locator('[data-sound-why]').count()], [1, 0], 'the button and the words');
    }
  },
  'sound: a mouse has the tooltip': {
    views: ['computer'],
    how: { edit: false, blocks: [WORDS, SLIM] },
    async run({ page }) {
      await page.locator(`button[aria-label="${BROKEN}"]`).waitFor();
      await none(page, BROKEN);
      const box = await page.locator(`button[aria-label="${BROKEN}"]`).boundingBox();
      await page.mouse.click(box.x + 8, box.y + 8);
      await wait(150);
      same(await page.locator('[role=tooltip]').count(), 0, 'a label at a click');
      await page.mouse.move(box.x + 8, box.y + 8);
      await page.mouse.move(box.x + 12, box.y + 12);
      await one(page, BROKEN);
      same(await page.locator('[role=tooltip]').allInnerTexts(), [BROKEN], 'the tooltip');
      const tip = await spot(page, '[role=tooltip]');
      same([Math.round(box.y - tip.bottom), Math.round((tip.x + tip.right) / 2 - box.x - box.width / 2)], [8, 0], 'the place of the tooltip');
    }
  },
  'bar: a page that is too long says why': {
    views: [...PHONES, 'tablet'],
    how: { cut: true, changed: true },
    async run({ page }) {
      const label = await one(page, PART);
      const { phone, mark } = await page.evaluate(() => ({ phone: document.querySelector('#about-too-long') !== null, mark: document.querySelector('#about-too-long') ? '#about-too-long' : '#about-draft' }));
      for (const what of [mark, '#about-undo', '#about-remove-all', '#about-done', '#about-save-preset', '#about-canvas']) same(overlap(label, await spot(page, what)), false, `the words lie on ${what}`);
      same(await page.evaluate(() => (document.querySelector('#about-draft').getAttribute('aria-label') ?? document.querySelector('#about-draft').textContent).trim()), `too long: ${PART}`, 'what is read aloud');
      const before = await places(page, BAR);
      await without(page, '#about-too-long-why');
      same(await places(page, BAR), before, `places without the words, phone ${phone}`);
    }
  },
  'bar: the words go when the page fits again': {
    views: ['phone', 'tablet'],
    how: { cut: true, changed: true },
    async run({ page, api }) {
      await one(page, PART);
      api.cut = false;
      await page.locator(`[data-block="${WORDS.id}"] > [role=button]`).focus();
      await page.keyboard.press('Alt+ArrowDown');
      await until(async () => (await labels(page, PART)).length === 0, 'the words are gone');
    }
  },
  'bar: a mouse has the tooltip for a page that is too long': {
    views: ['computer'],
    how: { cut: true, changed: true },
    async run({ page }) {
      await none(page, PART);
      await page.locator('#about-draft').hover();
      await one(page, PART);
      same(await page.locator('[role=tooltip]').allInnerTexts(), [PART], 'the tooltip');
    }
  },
  'bar: a cut line shows all of it at a tap': { views: ['tablet'], how: { changed: true }, async run(at) {
    await toRefused(at);
    await unfolds('#about-draft', BAR, 8)(at);
  } },
  'bar: the open line stays clear of the tools at every width': { views: ['tablet', 'tablet at 125'], how: { changed: true, why: LONGEST }, async run(at) {
    const { page } = at;
    await toRefused(at);
    const wrong = [];
    let opened = 0;
    for (const width of [768, 800, 834, 900, 960, 961, 1024, 1112, 1180, 1280, 1366]) {
      await page.setViewportSize({ width, height: width < 1000 ? 1024 : 600 });
      await atRest(page, width, ['#about-draft', TOOLS, '#about-done']);
      const before = await spot(page, '#about-draft');
      const tools = await spot(page, TOOLS);
      await at.press('#about-draft');
      await page.locator('#about-draft-whole').waitFor();
      const card = await spot(page, '#about-draft-whole');
      opened += 1;
      const seen = { gap: tools.x - card.right >= 7.95, left: card.x >= 0 && card.x <= before.x - 4.9, top: Math.abs(before.y - card.y - 5) < 0.1, below: card.bottom <= (width < 1000 ? 1024 : 600), still: JSON.stringify([await spot(page, '#about-draft'), await spot(page, TOOLS)]) === JSON.stringify([before, tools]) };
      if (Object.values(seen).includes(false)) wrong.push([width, seen, before, card, tools.x]);
      await page.touchscreen.tap(width / 2, 500);
      await page.locator('#about-draft-whole').waitFor({ state: 'detached' });
    }
    same([wrong, opened], [[], 11], 'widths where the open line is wrong, and how many opened');
  } },
  'bar: a refused publish has its sheet on a phone': { views: ['phone'], how: { changed: true }, async run(at) {
    await toRefused(at);
    same(await at.page.locator('#about-status-notice-message').innerText(), GONE, 'the sheet');
    same(await at.page.locator('#about-draft-whole, #about-too-long-why').count(), 0, 'words beside the sheet');
  } },
  'preview: a cut line shows all of it at a tap': { views: ['tablet'], how: { changed: true }, async run(at) {
    await toRefused(at);
    await toPreview(at);
    await unfolds('#about-preview-note', FOOT)(at);
  } },
  'bar and preview: a mouse opens no line': { views: ['computer'], how: { changed: true }, async run(at) {
    const { page } = at;
    await toRefused(at);
    await page.setViewportSize({ width: 900, height: 800 });
    await wait(300);
    await at.press('#about-draft');
    await one(page, REFUSED);
    same([await page.locator('[role=tooltip]').count(), await page.locator('#about-draft-whole').count()], [1, 0], 'the tooltip and the open line');
    await page.mouse.move(450, 500);
    await toPreview(at);
    await at.press('#about-preview-note');
    await one(page, REFUSED);
    same([await page.locator('[role=tooltip]').count(), await page.locator('#about-preview-note-whole').count()], [1, 0], 'the tooltip and the open line in the preview');
  } }
};

(async () => {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).flatMap(([name, { views }]) => views.map((view) => [name, view])).filter(([name, view]) => ONLY.test(`${engine} ${view}: ${name}`));
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [name, view] = job;
        ran += 1;
        let at;
        try {
          at = await open(browser, view, CASES[name].how);
          await CASES[name].run({ ...at, engine, view: VIEWS[view] });
          console.log(`ok   ${engine} ${view}: ${name}`);
        } catch (err) {
          failed += 1;
          console.log(`FAIL ${engine} ${view}: ${name}: ${err.message.split('\n')[0]}`);
        } finally {
          await at?.context.close();
        }
      }
    }));
    await browser.close();
  }
  console.log(failed ? `${failed} of ${ran} failed` : `${ran} of ${ran} pass`);
  process.exit(failed ? 1 : 0);
})();
