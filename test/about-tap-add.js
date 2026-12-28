const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const SHOTS = process.env.SHOTS || '';
const NAME = 'ann';
const COLS = 16;
const ROWS = 160;
const KINDS = ['text', 'image', 'socials'];
const SIZES = [[320, 568], [390, 844], [430, 932]];
const HOLD_MS = 220;
const EDITOR_TAKES_MS = 750;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (ready, what) => {
  for (const end = Date.now() + 15000; Date.now() < end; await wait(40)) if (await ready()) return;
  throw new Error(`never: ${what}`);
};
const block = (n, col, row, w, h) => ({
  id: `ttttttttt${String(n).padStart(2, '0')}`, kind: 'text', col, row, w, h, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: `words ${n}`, file: 0, bg: 0
});
const stack = (rows, w = COLS) => Array.from({ length: Math.ceil(rows / 16) }, (_, n) => block(n, 1, 1 + n * 16, w, Math.min(16, rows - n * 16)));

async function open(browser, engine, [width, height], blocks, shape) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...device, viewport: { width, height }, screen: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'dark' });
  await context.addInitScript((look) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.shape', JSON.stringify(look));
  }, shape);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const live = { cols: COLS, blocks };
  const api = { draft: null, version: '~start' };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const whole = (page, changed) => ({ pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, ...page, changed, version: api.version });
    if (p === '/api/me') return json({ id: '00000000-0000-0000-0000-000000000001', name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === `/api/users/${NAME}`) return json({ name: NAME, bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p.endsWith('/presets')) return json({ slots: [null, null, null] });
    if (p.endsWith('/about-blocks') && req.method() === 'PUT') {
      const { blocks: sent, cols, stamp } = req.postDataJSON();
      api.draft = { cols, blocks: sent };
      api.version = stamp || '~old';
      return json(whole(api.draft, true));
    }
    if (p.endsWith('/draft')) return json(whole(api.draft || live, api.draft !== null));
    if (p.endsWith('/about-blocks')) return json(whole(live));
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/boards', '/api/news'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const at = { page, api, context, errors: [] };
  page.on('pageerror', (e) => e.message.includes('access control checks') || at.errors.push(e.message));
  const cdp = engine === 'chromium' ? await context.newCDPSession(page) : null;
  const touch = async (type, x, y) => {
    if (cdp) return cdp.send('Input.dispatchTouchEvent', { type: `touch${type}`, touchPoints: type === 'End' ? [] : [{ x, y }] });
    await page.evaluate(([what, clientX, clientY]) => {
      const el = (window.finger = what === 'Start' ? document.elementFromPoint(clientX, clientY) : window.finger);
      const name = { Start: 'pointerdown', Move: 'pointermove', End: 'pointerup' }[what];
      el.dispatchEvent(new PointerEvent(name, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX, clientY, bubbles: true, cancelable: true }));
    }, [type, x, y]);
  };
  at.tap = (x, y) => page.touchscreen.tap(x, y);
  at.drag = async ([x, y], [x1, y1], hold = HOLD_MS) => {
    await touch('Start', x, y);
    await wait(hold);
    for (let i = 1; i <= 6; i += 1) {
      await touch('Move', x + ((x1 - x) * i) / 6, y + ((y1 - y) * i) / 6);
      await wait(16);
    }
    await touch('End', x1, y1);
  };
  at.grid = () =>
    page.evaluate((cols) => {
      const grid = document.querySelector('#about-canvas');
      const r = grid.getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(grid).columnGap);
      const scale = r.width / grid.offsetWidth;
      const step = ((grid.offsetWidth + gap) / cols) * scale;
      return { left: r.left, top: r.top, step, rows: Math.round((r.height + gap * scale) / step) };
    }, COLS);
  at.cell = async (col, row) => {
    const { left, top, step } = await at.grid();
    return [left + (col - 0.55) * step, top + (row - 0.55) * step];
  };
  at.show = async (row, col = 1) => {
    const [x, y] = await at.cell(col, row);
    await page.evaluate(
      ([dx, dy]) => {
        window.scrollBy({ top: dy - innerHeight / 2, behavior: 'instant' });
        document.querySelector('#about-fit').scrollBy({ left: dx - innerWidth / 2, behavior: 'instant' });
      },
      [x, y]
    );
    await wait(120);
  };
  at.picker = async () => {
    await page.locator('#about-cell-picker').waitFor();
    const kinds = await page.locator('#about-cell-picker button').evaluateAll((all) => all.map((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return el.contains(top) && r.x >= 0 && r.right <= innerWidth && r.y >= 0 && r.bottom <= innerHeight ? el.id.replace('about-pick-', '') : `${el.id} is covered`;
    }));
    expect(kinds.join() === KINDS.join(), `the picker has ${kinds}`);
  };
  at.shut = async () => {
    await page.keyboard.press('Escape');
    await page.locator('#about-cell-picker').waitFor({ state: 'detached' });
  };
  at.pick = async (kind) => {
    const was = await page.locator('#about-canvas [data-block]').count();
    await at.picker();
    await page.locator(`#about-pick-${kind}`).tap();
    await until(() => at.api.draft?.blocks.length === was + 1, `the ${kind} is saved`);
    await wait(300);
    return at.api.draft.blocks.at(-1);
  };
  at.zoom = async () => {
    const was = (await at.grid()).step;
    await page.locator('#about-more').tap();
    await page.locator('#about-zoom').tap();
    await until(async () => (await at.grid()).step !== was, 'the grid is another size');
    await wait(150);
  };
  at.shot = async (what) => SHOTS && page.screenshot({ path: `${SHOTS}/${engine}-${width}-${what}.png` });
  await page.goto(`${BASE}/profile/${NAME}`);
  await page.locator('#about-edit:not([disabled])').tap();
  await page.locator('#about-canvas').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(EDITOR_TAKES_MS);
  return at;
}

const boxOf = (b) => [b.col, b.row, b.w, b.h].join();
const empty = async (at) => {
  const { page } = at;
  const hint = page.locator('#about-first-tap');
  const top = (await at.grid()).top;
  const said = await hint.innerText();
  expect(said === (at.shape === 'bubble' ? 'tap a dot to add' : 'tap a square to add'), `an empty page says ${said}`);
  await at.shot('empty');
  const [x, y] = await hint.locator('span').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  await at.tap(x, y);
  await at.picker();
  await at.shot('picker');
  await at.shut();
  await at.drag(await at.cell(3, 2), await at.cell(8, 5));
  const first = await at.pick('text');
  expect(boxOf(first) === '3,2,6,4', `a drag over 6 by 4 made ${boxOf(first)}`);
  expect((await hint.count()) === 0, 'the line stays with a block there');
  expect((await at.grid()).top === top, 'the line took room');
};
const kinds = async (at) => {
  for (const [i, kind] of KINDS.entries()) {
    await at.tap(...(await at.cell(4, 1 + i * 6)));
    const made = await at.pick(kind);
    expect(made.kind === kind && made.col === 1 && made.w === COLS && made.row === 1 + i * 6, `a tap made ${made.kind} ${boxOf(made)}`);
  }
};
const spare = async (at) => {
  const { rows } = await at.grid();
  const used = 40;
  expect(rows === used + 10, `${rows - used} free rows under the last block`);
  await at.page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await wait(150);
  await at.shot('spare');
  for (let row = used + 1; row <= rows; row += 1)
    for (const col of [1, 8, COLS]) {
      await at.tap(...(await at.cell(col, row)));
      await at.picker();
      await at.shut();
    }
  await at.drag(await at.cell(2, rows - 2), await at.cell(9, rows));
  const made = await at.pick('text');
  expect(boxOf(made) === `2,${rows - 2},8,3`, `a drag over the last rows made ${boxOf(made)}`);
  const now = await at.grid();
  expect(now.rows === rows + 10, `${now.rows - rows} free rows under the new block`);
};
const zoomed = async (at) => {
  await at.zoom();
  await at.shot('zoomed');
  for (const [col, row] of [[2, 42], [COLS, 44]]) {
    await at.show(row, col);
    await at.tap(...(await at.cell(col, row)));
    await at.picker();
    await at.shut();
  }
  await at.show(46, 5);
  await at.drag(await at.cell(4, 45), await at.cell(7, 47));
  const made = await at.pick('text');
  expect(boxOf(made) === '4,45,4,3', `a drag while zoomed in made ${boxOf(made)}`);
  await at.zoom();
  await at.show(43);
  await at.tap(...(await at.cell(3, 42)));
  const next = await at.pick('text');
  expect(next.row === 42 && next.w === COLS, `a tap after zooming out made ${boxOf(next)}`);
};
const beside = async (at) => {
  const { page } = at;
  const picked = async () => {
    if ((await page.locator('#about-resize-h').count()) === 0) {
      await page.locator('#about-canvas [data-block] > [role=button]').first().press('Enter');
      await page.locator('#about-block-modal').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('#about-block-modal').waitFor({ state: 'detached' });
    }
    await page.locator('#about-resize-h').waitFor();
    await wait(60);
  };
  for (const col of [1, 6, 7, 8, 9, 10, COLS]) {
    await picked();
    await at.tap(...(await at.cell(col, 7)));
    await at.picker();
    await at.shut();
  }
  if (at.engine !== 'chromium') return;
  await picked();
  const bar = page.locator('#about-resize-h');
  const from = await bar.boundingBox();
  const step = (await at.grid()).step;
  await at.drag([from.x + from.width / 2, from.y + from.height / 2], [from.x + from.width / 2, from.y + from.height / 2 + 2 * step]);
  await until(() => at.api.draft?.blocks[0].h === 8, 'the bar under the block makes it 2 rows taller');
  expect((await page.locator('#about-cell-picker').count()) === 0, 'a pull at the bar opened the picker');
};
const toTheEnd = async (at) => {
  await at.show(ROWS - 1);
  await at.tap(...(await at.cell(3, ROWS)));
  const last = await at.pick('text');
  expect(boxOf(last) === `1,${ROWS},${COLS},1`, `the last row took ${boxOf(last)}`);
};
const hole = async (at) => {
  await at.show(70, 12);
  await at.tap(...(await at.cell(12, 70)));
  const made = await at.pick('text');
  expect(made.col === 11 && made.w === 6 && made.row === 70, `the free place took ${boxOf(made)}`);
};
const scrolls = async (at) => {
  const was = await at.page.evaluate(() => scrollY);
  await at.drag(await at.cell(8, 45), await at.cell(8, 40), 0);
  await wait(400);
  expect((await at.page.locator('#about-cell-picker').count()) === 0, 'a quick swipe opened the picker');
  expect((await at.page.evaluate(() => scrollY)) !== was, 'a quick swipe did not scroll');
};

const CASES = {
  'an empty page': { blocks: [], run: empty },
  'an empty page in blocks': { blocks: [], shape: 'block', run: empty },
  'right under the picked block': { blocks: stack(6), run: beside },
  'every kind': { blocks: [], run: kinds },
  'the rows under the last block': { blocks: stack(40), run: spare },
  'zoomed in and out': { blocks: stack(40), run: zoomed },
  'the very last row of the page': { blocks: stack(ROWS - 1), run: toTheEnd },
  'a page of 160 rows with a free place': { blocks: stack(ROWS, 10), run: hole },
  'a quick swipe scrolls': { blocks: stack(40), only: 'chromium', run: scrolls }
};

(async () => {
  const jobs = ENGINES.flatMap((engine) => SIZES.flatMap((size) => Object.entries(CASES).filter(([name, one]) => ONLY.test(`${size[0]} ${name}`) && (!one.only || one.only === engine)).map(([name, one]) => ({ engine, size, name, one }))));
  const browsers = Object.fromEntries(await Promise.all(ENGINES.map(async (engine) => [engine, await playwright[engine].launch()])));
  let next = 0;
  let bad = 0;
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      while (next < jobs.length) {
        const { engine, size, name, one } = jobs[next++];
        const shape = one.shape || 'bubble';
        let at;
        try {
          at = Object.assign(await open(browsers[engine], engine, size, one.blocks, shape), { shape, engine });
          await one.run(at);
          expect(at.errors.length === 0, `the page threw: ${at.errors[0]}`);
          console.log(`ok   ${engine} ${size[0]} ${name}`);
        } catch (err) {
          bad += 1;
          console.log(`FAIL ${engine} ${size[0]} ${name}: ${String(err.message).split('\n')[0]}`);
          await at?.shot('fail').catch(() => undefined);
        } finally {
          await at?.context.close().catch(() => undefined);
        }
      }
    })
  );
  await Promise.all(Object.values(browsers).map((b) => b.close()));
  console.log(`${jobs.length - bad} of ${jobs.length} passed`);
  process.exit(bad || !jobs.length ? 1 : 0);
})();
