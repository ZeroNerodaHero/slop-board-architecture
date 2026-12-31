const playwright = require('./browser');
const { mkdirSync } = require('node:fs');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const SHOTS = process.env.SHOTS || '';
const UID = '00000000-0000-0000-0000-000000000001';
const NAME = 'ann';
const LINE = '#profile-line';
const FIELD = '#profile-status';
const TOLD = '#profile-bio-status-dialog';
const LONG = 'most weeks i draw a small comic about my cat and the bread i bake, and on sundays i read what you all sent me about yours';
const HEAD = { picture: '#profile-picture', name: '#profile-title', line: LINE, head: 'header:has(#profile-title)', edit: '#about-edit' };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (got, wanted, what) => {
  if (JSON.stringify(got) !== JSON.stringify(wanted)) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
};
const until = async (ready, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(30)) if (await ready()) return;
  throw new Error(`never: ${what}`);
};

const blocks = Array.from({ length: 30 }, (_, i) => ({
  id: `ttttttttt${String(i).padStart(2, '0')}`, kind: 'text', col: 1, row: 1 + i * 6, w: 16, h: 6, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'middle', pad: 12, href: '', title: '', sub: '', md: `part ${i}`, html: `<p>part ${i}</p>`, file: 0, bg: 0
}));

async function open(browser, engine, phone, bio, { late = false } = {}) {
  const { defaultBrowserType, ...device } = phone ? playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'] : {};
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const context = await browser.newContext({ ...device, viewport, screen: viewport, serviceWorkers: 'block', colorScheme: 'dark', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const server = { bio, sent: [], refuses: false };
  let answer = () => undefined;
  const held = late ? new Promise((done) => (answer = done)) : null;
  const socials = { layout: 'row', size: 'medium', links: [] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|media)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p === '/api/me') return json({ id: UID, name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === `/api/users/${NAME}` && req.method() === 'PUT') {
      server.sent.push(req.postDataJSON().bio);
      if (server.refuses) return json({ error: 'down for a moment' }, 503);
      server.bio = server.sent.at(-1).trim().split(/\s+/).join(' ');
      return json({ name: NAME, bio: server.bio });
    }
    if (p === `/api/users/${NAME}`) {
      await held;
      return json({ name: NAME, bio: server.bio, verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true, socials });
    }
    if (p.endsWith('/about-blocks')) return json({ cols: 16, pcols: 3, followers: 3, joined: '2026-10-01T00:00:00Z', avatar: null, socials, blocks });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/news'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/profile/${NAME}`);
  if (!late) await page.locator(`${FIELD}:not([disabled])`).waitFor();
  if (!late) await page.locator('#about-edit:not([disabled])').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await wait(400);
  const at = { page, context, server, phone, engine, answer };
  at.press = async (selector, across = 0.5) => {
    const { x, y, width, height } = await page.locator(selector).first().boundingBox();
    const spot = [x + width * across, y + height / 2];
    await (phone ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
    await wait(250);
  };
  at.outside = async () => {
    await (phone ? page.touchscreen.tap(200, 500) : page.mouse.click(720, 500));
    await wait(250);
  };
  at.toEnd = () => page.locator(FIELD).evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  at.boxes = () =>
    page.evaluate((all) => {
      const boxes = { page: [scrollY, document.body.getBoundingClientRect().height] };
      for (const [what, selector] of Object.entries(all)) {
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
        boxes[what] = [x, y, width, height].map((n) => Math.round(n * 100) / 100);
      }
      return boxes;
    }, HEAD);
  at.look = () =>
    page.evaluate(
      ([line, field]) => {
        const words = document.querySelector(line);
        const box = document.querySelector(field);
        const under = document.querySelector('#profile-status-line');
        return {
          line: words.textContent,
          field: box.value,
          drawn: getComputedStyle(words).visibility === 'visible' ? 'line' : getComputedStyle(box).opacity === '1' ? 'field' : 'nothing',
          border: under ? under.getBoundingClientRect().height : 0,
          typing: document.activeElement === box && !box.readOnly
        };
      },
      [LINE, FIELD]
    );
  at.shot = async (what, clip) => {
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${engine}-${phone ? 390 : 1440}-${what}.png`, ...(clip ? { clip } : {}) });
  };
  return at;
}

const rests = (line) => ({ line, field: line, drawn: 'line', border: 0, typing: false });
const types = (line, field = line) => ({ line, field, drawn: 'field', border: 1, typing: true });

const lineShot = async (at) => {
  const { x, y, width, height } = await at.page.locator(LINE).evaluate((el) => {
    const r = el.parentElement.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  return (await at.page.screenshot({ clip: { x, y, width, height } })).toString('base64');
};

const CASES = {
  'nothing moves before, while and after editing': async (go) => {
    for (const bio of ['i draw small comics', LONG, '']) {
      const at = await go(bio);
      const { page, server, phone } = at;
      const before = await at.boxes();
      same(await at.look(), rests(bio), 'at rest');
      const words = phone ? '' : await lineShot(at);
      await at.shot(`rest-${bio.length}`);
      await at.press(FIELD, 0.02);
      same([await at.look(), await at.boxes()], [types(bio), before], 'pressed');
      if (words && bio && bio !== LONG && (await lineShot(at)) !== words) throw new Error('the words are drawn elsewhere while editing');
      await at.toEnd();
      await page.keyboard.type(' and more', { delay: 20 });
      same([await at.look(), await at.boxes()], [types(bio, `${bio} and more`), before], 'typed');
      await at.shot(`editing-${bio.length}`);
      await page.keyboard.press('Enter');
      const kept = `${bio} and more`.trim();
      await until(() => server.bio === kept, 'the words are saved');
      await wait(400);
      same([await at.look(), await at.boxes(), server.sent], [rests(kept), before, [kept]], 'saved');
      await at.shot(`saved-${bio.length}`);
      await at.context.close();
    }
  },
  'the caret goes where the line is pressed': async (go) => {
    const at = await go(LONG);
    const x = await at.page.locator(LINE).evaluate((el) => {
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
      const range = document.createRange();
      range.setStart(text, 9);
      range.setEnd(text, 10);
      const r = range.getBoundingClientRect();
      const all = el.parentElement.getBoundingClientRect();
      return (r.left + r.width * 0.2 - all.left) / all.width;
    });
    await at.press(LINE, x);
    same(await at.page.locator(FIELD).evaluate((el) => [el.selectionStart, el.selectionEnd, el.scrollLeft]), [9, 9, 0], 'the caret');
  },
  'escape puts the stored words back, a press elsewhere saves': async (go) => {
    const at = await go('old words');
    const { page, server } = at;
    await at.press(FIELD);
    await page.keyboard.type('xx');
    await page.keyboard.press('Escape');
    await wait(300);
    same([await at.look(), server.sent], [rests('old words'), []], 'after escape');
    await at.press(FIELD);
    await at.toEnd();
    await page.keyboard.type(' now');
    await at.outside();
    await until(() => server.sent.length, 'the save is out');
    await wait(300);
    same([await at.look(), server.sent], [rests('old words now'), ['old words now']], 'after a press elsewhere');
  },
  'one line, and typing stops at 200': async (go) => {
    const at = await go('');
    const { page, server } = at;
    await at.press(FIELD);
    await page.evaluate(() => document.execCommand('insertText', false, 'one\ntwo'));
    same((await at.look()).field, 'one two', 'a line break');
    await page.keyboard.insertText('a'.repeat(250));
    same((await at.look()).field.length, 200, 'the most letters');
    await page.keyboard.press('Enter');
    await until(() => server.sent.length, 'the save is out');
    same(server.sent[0].length, 200, 'the letters sent');
  },
  'a refused save is told once and the words stay': async (go) => {
    const at = await go('old words');
    const { page, server } = at;
    const before = await at.boxes();
    server.refuses = true;
    await at.press(FIELD);
    await at.toEnd();
    await page.keyboard.type(' now');
    await page.keyboard.press('Enter');
    await page.locator(TOLD).waitFor();
    await at.press(`${TOLD}-ok`);
    await page.locator(TOLD).waitFor({ state: 'detached' });
    await wait(600);
    same([await at.look(), await at.boxes(), await page.locator(TOLD).count()], [rests('old words now'), before, 0], 'after the notice');
    server.refuses = false;
    await at.press(FIELD);
    await page.keyboard.press('Enter');
    await until(() => server.bio === 'old words now', 'the words are saved the second time');
  },
  'the line waits for the status': async (go) => {
    const at = await go('old words', { late: true });
    const { page } = at;
    same(await page.locator(`${FIELD}:not([disabled])`).count(), 0, 'open fields');
    at.answer();
    await page.locator(`${FIELD}:not([disabled])`).waitFor();
    await wait(400);
    await at.press(FIELD);
    same(await at.look(), types('old words'), 'once it is there');
  },
  'tab reaches the line and enter starts': async (go) => {
    const at = await go('old words');
    const { page, server, phone, engine } = at;
    if (phone) return;
    await page.locator('#profile-picture').focus();
    await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab');
    await wait(200);
    await page.keyboard.type('zz');
    same(await at.look(), rests('old words'), 'reached');
    await page.keyboard.press('Enter');
    same(await at.look(), types('old words'), 'started');
    await page.keyboard.type(' now');
    await page.keyboard.press('Enter');
    await until(() => server.sent.length, 'the save is out');
    same(server.sent, ['old words now'], 'the saves');
    same((await at.look()).border, 0, 'the border after enter');
  },
  'the placeholder shows under the pointer and in editing only': async (go) => {
    const at = await go('');
    const { page, phone } = at;
    const shown = () => page.locator(FIELD).evaluate((el) => [el.placeholder, getComputedStyle(el).opacity, getComputedStyle(el).cursor]);
    same(await shown(), ['status', '0', 'text'], 'at rest');
    if (!phone) await page.locator(FIELD).hover();
    if (!phone) same((await shown())[1], '1', 'under the pointer');
    await at.press(FIELD);
    same((await shown())[1], '1', 'in editing');
  },
  'a phone does not zoom in': async (go) => {
    const at = await go('old words');
    if (!at.phone) return;
    same(await at.page.locator(FIELD).evaluate((el) => parseFloat(getComputedStyle(el).fontSize) >= 16), true, 'letters of 16 px or more');
  },
  'a scrolled page and its bar stay where they are': async (go) => {
    const at = await go('old words');
    const { page } = at;
    await page.evaluate(() => scrollTo(0, 300));
    await wait(300);
    const before = await at.boxes();
    same([before.page[0], before.head[1] > -7], [300, true], 'the scrolled page and its bar');
    await at.press(FIELD);
    same([await at.boxes(), (await at.look()).typing], [before, true], 'while editing');
    await page.keyboard.type(' now', { delay: 30 });
    await wait(200);
    same(await at.boxes(), before, 'typed');
    await page.keyboard.press('Enter');
    await wait(400);
    same(await at.boxes(), before, 'saved');
  }
};

(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  let failed = 0;
  let ran = 0;
  await Promise.all(
    ENGINES.map(async (engine) => {
      const browser = await playwright[engine].launch();
      const lane = async (phone) => {
        for (const [name, run] of Object.entries(CASES)) {
          const what = `${engine} ${phone ? 390 : 1440} ${name}`;
          if (!ONLY.test(what)) continue;
          ran += 1;
          const opened = [];
          const go = async (...how) => {
            const at = await open(browser, engine, phone, ...how);
            opened.push(at);
            return at;
          };
          try {
            await run(go);
            console.log(`ok   ${what}`);
          } catch (err) {
            failed += 1;
            console.log(`FAIL ${what}: ${String(err.message).split('\n')[0]}`);
            await opened.at(-1)?.shot('failed').catch(() => undefined);
          }
          for (const { context } of opened) await context.close();
        }
      };
      await Promise.all([lane(false), lane(true)]);
      await browser.close();
    })
  );
  console.log(`${ran - failed} of ${ran} passed`);
  process.exit(failed ? 1 : 0);
})();
