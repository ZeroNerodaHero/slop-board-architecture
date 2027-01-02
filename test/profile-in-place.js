const playwright = require('./browser');
const { mkdirSync } = require('node:fs');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 2);
const SLOW = Number(process.env.SLOW || 1);
const TIMES = process.env.TIMES || '';
const SHOTS = process.env.SHOTS || '';
const ANSWER_MS = Number(process.env.ANSWER_MS || 350);
const SECOND_MS = Number(process.env.SECOND_MS || 0);
const UID = '00000000-0000-0000-0000-000000000001';
const NAME = 'ann';
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450"><rect width="600" height="450" fill="#3b5b8c"/><circle cx="300" cy="225" r="120" fill="#e8c26a"/></svg>';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const block = (n, col, row, w, h, md, more = {}) => ({
  id: `ttttttttt${String(n).padStart(2, '0')}`, kind: 'text', col, row, w, h, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'middle', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0, ...more
});
const drawn = (page) => ({ ...page, blocks: page.blocks.map((b) => ({ ...b, html: `<p>${b.md}</p>` })) });
const PAGE = [
  block(1, 1, 1, 16, 3, 'hi, i draw small comics about my cat', { align: 'center' }),
  block(2, 1, 4, 8, 6, '', { kind: 'image', file: 7, fill: 'none' }),
  block(3, 9, 4, 8, 6, 'most weeks i post a new one here'),
  block(4, 1, 10, 8, 4, 'on weekends i bake bread'),
  block(5, 9, 10, 8, 4, 'thanks for reading', { fill: 'accent' })
];

async function open(browser, engine, phone, saves = false) {
  const { defaultBrowserType, ...device } = phone ? playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'] : {};
  const viewport = phone ? { width: 390, height: 844 } : { width: 1280, height: 860 };
  const context = await browser.newContext({ ...device, viewport, screen: viewport, serviceWorkers: 'block', colorScheme: 'dark' });
  await context.addInitScript((frugal) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.shape', '"bubble"');
    if (frugal) Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true });
    const seen = (window.seen = { frames: [], at: 0 });
    const kinds = '#about-canvas [data-block], [id^="profile-"][aria-label^="about"] [data-kind]';
    addEventListener('click', () => (seen.at = performance.now()), true);
    addEventListener('keydown', () => (seen.at = performance.now()), true);
    const look = (t) => {
      const shown = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
      };
      const blocks = [...document.querySelectorAll(kinds)].filter(shown);
      const editor = document.querySelector('#about-canvas');
      const done = document.querySelector('#about-done, #about-retry-save');
      const pencil = [...document.querySelectorAll('#about-edit, #home-profile-edit')].find(shown);
      seen.frames.push({
        t,
        blocks: blocks.length,
        top: blocks.length ? Math.round(Math.min(...blocks.map((el) => el.getBoundingClientRect().top))) : null,
        words: blocks.map((el) => el.textContent.trim()).join('|'),
        editor: Boolean(editor && done && shown(done)),
        profile: Boolean(pencil && !editor),
        bones: Boolean(document.querySelector('#about-editor-loading, #profile-loading, [aria-label="loading profile"], header span[class*="animate-pulse"]')),
        head: Boolean(done && shown(done)) || Boolean(pencil),
        asleep: Boolean(pencil?.disabled)
      });
    };
    const drawn = new MessageChannel();
    let began = 0;
    drawn.port1.onmessage = () => look(began);
    const frame = () => {
      began = performance.now();
      drawn.port2.postMessage(0);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, saves);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const api = { live: { cols: 16, blocks: PAGE }, draft: null, version: '~start', ms: ANSWER_MS, hold: null, asked: [] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|media)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const method = req.method();
    api.asked.push(`${method} ${p}`);
    if (/files?\//.test(p) || p.includes('about-file')) return route.fulfill({ contentType: 'image/svg+xml', headers: { 'cache-control': 'max-age=3600' }, body: PICTURE });
    const json = async (body, status = 200) => {
      const text = JSON.stringify(body);
      await wait(api.ms);
      if (api.hold && p.includes('/about-blocks')) await api.hold;
      return route.fulfill({ status, contentType: 'application/json', body: text }).catch(() => undefined);
    };
    const whole = (page) => ({ pcols: 3, followers: 3, joined: '2026-10-01T00:00:00Z', avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, ...drawn(page) });
    const own = (page) => ({ ...whole(page), cut: false, changed: api.draft !== null, version: api.version, age: 1000, now: Date.now(), owner: UID });
    if (p === '/api/me') return json({ id: UID, name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (/^\/api\/users\/\w+$/.test(p)) return json({ name: p.split('/').pop(), bio: 'small comics', verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true });
    if (p.endsWith('/presets')) return json({ slots: [null, null, null] });
    if (method === 'PUT' && p.endsWith('/about-blocks')) {
      const { cols, blocks, stamp } = req.postDataJSON();
      Object.assign(api, { draft: { cols, blocks }, version: stamp });
      return json(own(api.draft));
    }
    if (p.endsWith('/publish')) {
      const { cols, blocks, stamp } = req.postDataJSON();
      Object.assign(api, { live: { cols, blocks }, draft: null, version: stamp });
      return json(own(api.live));
    }
    if (p.endsWith('/draft')) return json(own(api.draft || api.live));
    if (p.endsWith('/about-blocks')) return json(whole(api.live));
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/news'].includes(p)) return json([]);
    return json(null, method === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  if (SLOW > 1 && engine === 'chromium') await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: SLOW });
  const files = [];
  page.on('request', (req) => files.push(new URL(req.url()).pathname));
  const press = async (selector) => {
    const { x, y, width, height } = await page.locator(selector).boundingBox();
    const spot = [x + width / 2, y + height / 2];
    return phone ? page.touchscreen.tap(...spot) : page.mouse.click(...spot);
  };
  const pencil = (selector) => page.locator(`${selector}:not([disabled])`).waitFor();
  const quiet = async () => {
    await page.waitForLoadState('networkidle');
    await wait(500 * Math.min(SLOW, 3));
  };
  const turn = async (what, act, ready) => {
    await page.evaluate(() => Object.assign(window.seen, { frames: [], at: 0 }));
    await act();
    await page.waitForFunction((key) => window.seen.at > 0 && window.seen.frames.some((f) => f.t > window.seen.at && f[key]), ready);
    await wait(api.ms + 250 * Math.min(SLOW, 3));
    const { frames, at } = await page.evaluate(() => window.seen);
    const after = frames.filter((f) => f.t >= at);
    const n = after.findIndex((f) => f[ready]);
    return { what, ms: Math.round(after[n + 1 < after.length ? n + 1 : n].t - at), blank: after.filter((f) => f.blocks === 0).length, bones: after.filter((f) => f.bones).length, bare: after.filter((f) => !f.head).length, frames: after.length, tops: [...new Set(after.slice(n).map((f) => f.top))], after };
  };
  return { context, page, api, files, press, pencil, quiet, turn, phone };
}

const steady = (t) => {
  expect(t.blank === 0, `${t.what}: ${t.blank} of ${t.frames} frames show no page`);
  expect(t.bones === 0, `${t.what}: ${t.bones} of ${t.frames} frames show grey boxes`);
  expect(t.bare === 0, `${t.what}: ${t.bare} of ${t.frames} frames have no header`);
  expect(t.tops.length === 1, `${t.what}: the page moves after it is there, tops ${t.tops}`);
};

const LAST = 'thanks for reading';
const drop = async (at) => {
  await at.page.evaluate((words) => [...document.querySelectorAll('#about-canvas [data-block]')].find((el) => el.textContent.includes(words)).querySelector('[role=button]').focus(), LAST);
  await at.page.keyboard.press('Delete');
  await at.page.waitForFunction((words) => !document.querySelector('#about-canvas').textContent.includes(words), LAST);
};
const editorCode = (at) => at.files.filter((path) => /AboutEditor/.test(path)).length;
const opened = async (at, name = NAME) => {
  await at.page.goto(`${BASE}/profile/${name}`);
  if (name === NAME) await at.pencil('#about-edit');
  await at.page.getByText(LAST).waitFor();
  await at.quiet();
};

const TAB = '[role=tab]:has-text("profile")';
const onTab = async (at) => {
  await at.page.goto(`${BASE}/`);
  await at.page.locator('#home-tab-0').waitFor();
  await at.press(TAB);
  await at.pencil('#home-profile-edit');
  await at.quiet();
};

const CASES = {
  'the page to the editor and back, twice': async (at) => {
    await opened(at);
    if (at.phone) return [await at.turn('pencil to editor', () => at.press('#about-edit'), 'editor')];
    const all = [];
    for (const nth of ['first', 'second']) {
      all.push(await at.turn(`${nth} time, pencil to editor`, () => at.press('#about-edit'), 'editor'));
      all.push(await at.turn(`${nth} time, done to page`, () => at.press('#about-done'), 'profile'));
    }
    return all;
  },
  'the profile tab to the editor and back, twice': async (at) => {
    if (!at.phone) return null;
    await onTab(at);
    const all = [];
    for (const [nth, way] of [['first', '#phone-back'], ['second', '#about-done']]) {
      all.push(await at.turn(`${nth} time, tab to editor`, () => at.press('#home-profile-edit'), 'editor'));
      expect(new URL(at.page.url()).pathname.endsWith(`/${NAME}`), `the editor is at ${at.page.url()}`);
      all.push(await at.turn(`${nth} time, back to the tab`, () => at.press(way), 'profile'));
      expect(new URL(at.page.url()).pathname === '/', `back is at ${at.page.url()}`);
      await at.pencil('#home-profile-edit');
      await at.quiet();
    }
    return all;
  },
  'a change that is published is on the page at once': async (at) => {
    const pencil = at.phone ? '#home-profile-edit' : '#about-edit';
    await (at.phone ? onTab(at) : opened(at));
    await at.press(pencil);
    await at.page.locator('#about-done').waitFor();
    await wait(700);
    await drop(at);
    const back = await at.turn('publish to page', () => at.press('#about-done'), 'profile');
    expect(at.api.live.blocks.length === PAGE.length - 1, 'the change is not published');
    expect(back.after.filter((f) => f.profile).every((f) => !f.words.includes(LAST)), 'the old page shows after the publish');
    const again = await at.turn('to the editor after a publish', () => at.press(pencil), 'editor');
    expect(again.after.every((f) => !f.words.includes(LAST)), 'the editor opens with the old page');
    return [back, again];
  },
  'the page stays while the editor is not there yet': async (at) => {
    await opened(at);
    expect(editorCode(at) === 0, 'the code of the editor is fetched while data is saved');
    const first = await at.turn('pencil to editor, saving data', () => at.press('#about-edit'), 'editor');
    expect(editorCode(at) > 0, 'the code of the editor is never fetched');
    return [first];
  },
  'a newer page takes the place of the held one': async (at) => {
    await opened(at);
    let go;
    at.api.hold = new Promise((done) => (go = done));
    Object.assign(at.api, { draft: { cols: 16, blocks: PAGE.map((b, n) => (n === 4 ? { ...b, md: 'from my other phone' } : b)) }, version: '~other' });
    const first = await at.turn('pencil to editor, before any answer', () => at.press('#about-edit'), 'editor');
    expect(first.after.at(-1).words.includes(LAST), 'the held page is not on the grid');
    await at.page.evaluate(() => (window.seen.frames = []));
    go();
    await at.page.locator('#about-canvas').getByText('from my other phone').waitFor();
    const frames = await at.page.evaluate(() => window.seen.frames);
    expect(frames.every((f) => f.editor && f.blocks === PAGE.length), 'the grid goes away while the newer page comes in');
    return [first];
  },
  'a page that is scrolled keeps its place': async (at) => {
    at.api.live.blocks = Array.from({ length: 24 }, (_, n) => block(n + 1, n % 2 ? 9 : 1, 1 + Math.floor(n / 2) * 7, 8, 6, n === 23 ? LAST : `words ${n + 1}`));
    const topOf = (what, words) => at.page.evaluate(([all, same]) => {
      const bar = document.querySelector('main header').getBoundingClientRect().bottom;
      const el = [...document.querySelectorAll(all)].find((one) => (same ? one.textContent.trim() === same : one.getBoundingClientRect().bottom > bar));
      return { words: el.textContent.trim(), top: el.getBoundingClientRect().top };
    }, [what, words]);
    const [page, grid] = ['[id^="profile-ann-"][data-kind]', '#about-canvas [data-block]'];
    await opened(at);
    await at.page.evaluate(() => scrollTo({ top: 420, behavior: 'instant' }));
    await wait(200);
    const before = await topOf(page);
    const there = await at.turn('pencil to editor, scrolled', () => at.press('#about-edit'), 'editor');
    const stays = (now, where) => expect(Math.abs(now.top - before.top) <= 1, `${before.words} was at ${before.top}, ${where} at ${now.top}`);
    stays(await topOf(grid, before.words), 'in the editor');
    if (at.phone) return [there];
    const back = await at.turn('done to page, scrolled', () => at.press('#about-done'), 'profile');
    stays(await topOf(page, before.words), 'back on the page');
    return [there, back];
  },
  'nobody else fetches the editor': async (at) => {
    await opened(at, 'bob');
    expect(editorCode(at) === 0, 'the code of the editor is fetched on the page of somebody else');
    return [];
  }
};
const FRUGAL = 'the page stays while the editor is not there yet';

async function run(browser, engine, name, phone) {
  const at = await open(browser, engine, phone, name === FRUGAL);
  try {
    const turns = (await CASES[name](at)) || [];
    if (TIMES) for (const t of turns) console.log(`     ${engine} ${phone ? 'phone' : 'computer'}: ${t.what}: ${t.ms} ms, ${t.blank} blank, ${t.bones} grey, ${t.bare} without header, of ${t.frames} frames, tops ${t.tops}`);
    else {
      turns.forEach(steady);
      if (SECOND_MS) for (const t of turns) if (t.what.startsWith('second')) expect(t.ms < SECOND_MS, `${t.what} took ${t.ms} ms`);
    }
    return turns;
  } catch (err) {
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await at.page.screenshot({ path: `${SHOTS}/${engine}-${phone ? 'phone' : 'computer'}.png` }).catch(() => undefined);
    }
    throw err;
  } finally {
    await at.context.close();
  }
}

(async () => {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.keys(CASES).flatMap((name) => [true, false].map((phone) => [name, phone])).filter(([name, phone]) => ONLY.test(`${engine} ${phone ? 'phone' : 'computer'}: ${name}`));
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const what = `${engine} ${job[1] ? 'phone' : 'computer'}: ${job[0]}`;
        ran += 1;
        try {
          await run(browser, engine, ...job);
          console.log(`ok   ${what}`);
        } catch (err) {
          failed += 1;
          console.log(`FAIL ${what}: ${err.message.split('\n')[0]}`);
        }
      }
    }));
    await browser.close();
  }
  console.log(failed ? `${failed} of ${ran} failed` : `${ran} of ${ran} pass`);
  process.exit(failed ? 1 : 0);
})();
