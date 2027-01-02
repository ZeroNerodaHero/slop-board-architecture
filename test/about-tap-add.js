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
const HOLD_MS = 650;
const QUICK_MS = 100;
const WORDS = 'drag or hold to add';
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

async function open(browser, engine, [width, height], { blocks, shape, cols = COLS, text = 100 }) {
  const desk = width >= 768;
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(desk ? {} : device), viewport: { width, height }, screen: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'dark' });
  await context.addInitScript(([look, size]) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.shape', JSON.stringify(look));
    localStorage.setItem('settings.textSize', JSON.stringify(size));
    window.drawnRows = [];
    const watch = () => {
      const grid = document.querySelector('#about-canvas');
      if (grid) window.drawnRows.push(grid.style.gridTemplateRows);
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
    document.addEventListener('DOMContentLoaded', () => {
      const thin = document.createElement('style');
      thin.textContent = '#about-fit::-webkit-scrollbar { display: none !important; }';
      document.head.append(thin);
    });
  }, [shape, text]);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const live = { cols, blocks };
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
  const at = { page, api, context, desk, width, height, errors: [] };
  page.on('pageerror', (e) => e.message.includes('access control checks') || at.errors.push(e.message));
  const cdp = engine === 'chromium' ? await context.newCDPSession(page) : null;
  at.fingers = async (type, ...points) => {
    if (cdp) return cdp.send('Input.dispatchTouchEvent', { type: `touch${type}`, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await page.evaluate(([what, spots]) => {
      const down = (window.fingers ??= []);
      const told = (touches, changed, name) => {
        for (const one of new Set(changed.map((f) => f.target))) {
          const e = new Event(name, { bubbles: true, cancelable: name !== 'touchcancel' });
          Object.assign(e, { touches, targetTouches: touches.filter((f) => f.target === one), changedTouches: changed });
          one.dispatchEvent(e);
        }
      };
      const points = (list, name) =>
        list.forEach((f) => f.target.dispatchEvent(new PointerEvent(name, { pointerId: 7 + f.identifier, pointerType: 'touch', isPrimary: f.identifier === 0, clientX: f.clientX, clientY: f.clientY, bubbles: true, cancelable: true })));
      const fresh = spots.slice(down.length).map(([clientX, clientY], i) => ({ identifier: down.length + i, target: document.elementFromPoint(clientX, clientY), clientX, clientY }));
      const moved = down.filter((f, i) => spots[i] && (f.clientX !== spots[i][0] || f.clientY !== spots[i][1]));
      moved.forEach((f) => ([f.clientX, f.clientY] = spots[f.identifier]));
      const gone = down.splice(spots.length);
      down.push(...fresh);
      points(fresh, 'pointerdown');
      if (fresh.length) told([...down], fresh, 'touchstart');
      points(moved, 'pointermove');
      if (moved.length) told([...down], moved, 'touchmove');
      points(gone, what === 'Cancel' ? 'pointercancel' : 'pointerup');
      if (gone.length) told([...down], gone, what === 'Cancel' ? 'touchcancel' : 'touchend');
    }, [type, points]);
  };
  at.press = (what) => (desk ? page.locator(what).click() : page.locator(what).tap());
  at.tap = (x, y) => (desk ? page.mouse.click(x, y) : page.touchscreen.tap(x, y));
  at.slide = async (from, to, steps = 6, pace = 16) => {
    for (let i = 1; i <= steps; i += 1) {
      await at.fingers('Move', ...from.map(([x, y], n) => [x + ((to[n][0] - x) * i) / steps, y + ((to[n][1] - y) * i) / steps]));
      if (pace) await wait(pace);
    }
  };
  at.drag = async (from, to, hold = 0) => {
    await at.fingers('Start', from);
    if (hold) await wait(hold);
    await at.slide([from], [to]);
    await at.fingers('End');
  };
  at.flick = ([x, y], [x1, y1]) =>
    Promise.all([at.fingers('Start', [x, y]), ...[1, 2, 3].map((i) => at.fingers('Move', [x + ((x1 - x) * i) / 3, y + ((y1 - y) * i) / 3])), at.fingers('End')]);
  at.hold = async (x, y) => {
    await at.fingers('Start', [x, y]);
    await wait(HOLD_MS);
    await at.fingers('End');
  };
  at.add = (x, y) => (desk ? page.mouse.click(x, y) : at.hold(x, y));
  at.lit = () =>
    page.evaluate(() => {
      const el = document.querySelector('#about-footprint');
      if (!el) return 'nothing';
      const [col, w] = el.style.gridColumn.match(/\d+/g);
      const [row, h] = el.style.gridRow.match(/\d+/g);
      return `${[col, row, w, h].join()}${el.dataset.bad ? ' red' : ''}`;
    });
  at.calm = async (what) => {
    await wait(350);
    const seen = await page.locator('#about-cell-picker, #about-footprint, #about-block-modal').evaluateAll((all) => all.map((el) => el.id).join());
    expect(seen === '', `${what}: ${seen} came`);
  };
  at.place = () => page.evaluate(() => [Math.round(scrollX + document.querySelector('#about-fit').scrollLeft), Math.round(scrollY)]);
  at.grid = () =>
    page.evaluate((across) => {
      const grid = document.querySelector('#about-canvas');
      const r = grid.getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(grid).columnGap);
      const scale = r.width / grid.offsetWidth;
      const step = ((grid.offsetWidth + gap) / across) * scale;
      return { left: r.left, top: r.top, step, rows: Math.round((r.height + gap * scale) / step) };
    }, cols);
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
    await at.press(`#about-pick-${kind}`);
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
  await at.press('#about-edit:not([disabled])');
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
  expect(said === WORDS, `an empty page says ${said}`);
  await at.shot('empty');
  const [x, y] = await hint.locator('span').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  await at.tap(x, y);
  await at.calm('a tap on the words');
  expect((await hint.count()) === 1, 'a tap took the words away');
  await at.hold(x, y);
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
    await at.hold(...(await at.cell(4, 1 + i * 6)));
    const made = await at.pick(kind);
    expect(made.kind === kind && made.col === 1 && made.w === COLS && made.row === 1 + i * 6, `a hold made ${made.kind} ${boxOf(made)}`);
  }
};
const quick = async (at) => {
  const { page } = at;
  await page.evaluate(() => {
    for (const type of ['pointerdown', 'pointerup']) window.addEventListener(type, (e) => ((window.pressed ??= {})[type] = e.timeStamp), true);
  });
  const ways = { right: [[5, 8], [9, 8], '5,8,5,1'], left: [[9, 8], [4, 8], '4,8,6,1'], down: [[5, 5], [5, 9], '5,5,1,5'], up: [[7, 10], [7, 6], '7,6,1,5'], slanted: [[11, 10], [8, 7], '8,7,4,4'], 'inside one dot': [[5, 5], [5, 5], '5,5,1,1'] };
  for (const [way, [from, to, area]] of Object.entries(ways)) {
    let took = Infinity;
    for (let tries = 0; took >= QUICK_MS && tries < 6; tries += 1) {
      if (tries) await at.shut();
      const start = await at.cell(...from);
      const end = await at.cell(...to);
      if (way === 'inside one dot') {
        const { step } = await at.grid();
        start[0] -= step * 0.4;
        end[0] += step * 0.35;
      }
      await at.flick(start, end);
      await at.picker();
      took = await page.evaluate(() => window.pressed.pointerup - window.pressed.pointerdown);
      const lit = await at.lit();
      expect(lit === area, `a quick drag ${way} lit ${lit}, not ${area}`);
    }
    expect(took < QUICK_MS, `this machine was too slow to judge, ${Math.round(took)} ms`);
    await at.shut();
  }
  await at.fingers('Start', await at.cell(3, 3));
  await at.slide([await at.cell(3, 3)], [await at.cell(6, 5)]);
  expect((await at.lit()) === '3,3,4,3', `under the finger ${await at.lit()} is lit`);
  await at.slide([await at.cell(6, 5)], [await at.cell(12, 9)]);
  expect((await at.lit()) === '3,3,10,7', `the area does not follow, ${await at.lit()}`);
  expect((await page.locator('#about-cell-picker').count()) === 0, 'the picker is open under the finger');
  await at.shot('drag');
  await at.fingers('End');
  const made = await at.pick('text');
  expect(boxOf(made) === '3,3,10,7', `the drag made ${boxOf(made)}`);
  await at.drag(await at.cell(2, 12), await at.cell(5, 8));
  await at.calm('an area over a block');
  await at.fingers('Start', await at.cell(2, 12));
  await at.slide([await at.cell(2, 12)], [await at.cell(5, 8)]);
  expect((await at.lit()) === '2,8,4,5 red', `over a block it is ${await at.lit()}`);
  await at.fingers('End');
  await at.calm('a red area');
};
const quiet = async (at) => {
  const { page, api } = at;
  const handles = page.locator('#about-resize-h');
  const pickBlock = async () => {
    if ((await handles.count()) === 0) {
      await page.locator('#about-canvas [data-block] > [role=button]').first().press('Enter');
      await page.locator('#about-block-modal').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('#about-block-modal').waitFor({ state: 'detached' });
    }
    await handles.waitFor();
    await wait(60);
  };
  const spots = [[1, 7], [6, 7], [7, 7], [8, 7], [9, 7], [10, 7], [COLS, 7], [8, 12]];
  for (const [col, row] of spots) {
    await pickBlock();
    const spot = await at.cell(col, row);
    await at.tap(...spot);
    await at.calm(`a tap at ${col} ${row} with a block picked`);
    expect((await handles.count()) === 0, `a tap at ${col} ${row} keeps the block picked`);
    await at.tap(...spot);
    await at.tap(...spot);
    await at.calm(`two more taps at ${col} ${row}`);
  }
  await pickBlock();
  const pull = await handles.boundingBox();
  await at.tap(pull.x + pull.width / 2, pull.y + pull.height + 6);
  await at.calm('a tap on the handle');
  expect((await handles.count()) === 0, 'a tap on the handle keeps the block picked');
  const [x, y] = await at.cell(8, 12);
  await at.fingers('Start', [x, y]);
  await at.fingers('Move', [x + 3, y - 3]);
  await at.fingers('End');
  await at.calm('a shaky tap');
  await at.fingers('Start', [x, y]);
  await wait(180);
  await at.fingers('End');
  await at.calm('a slow tap');
  expect(api.draft === null, 'a tap wrote a draft');
  await at.hold(x, y);
  await at.picker();
  await at.tap(...(await at.cell(3, 20)));
  await at.calm('a tap beside the open picker');
  if (at.engine !== 'chromium') return;
  await pickBlock();
  const bar = await handles.boundingBox();
  const from = [bar.x + bar.width / 2, bar.y + bar.height / 2];
  await at.drag(from, [from[0], from[1] + 2 * (await at.grid()).step]);
  await until(() => api.draft?.blocks[0].h === 8, 'the bar under the block makes it 2 rows taller');
  await at.calm('a pull at the bar');
};
const held = async (at) => {
  const { page } = at;
  const start = await at.cell(5, 9);
  await at.fingers('Start', start);
  await wait(250);
  expect((await at.lit()) === 'nothing', 'the free area is lit too early');
  await until(async () => (await at.lit()) !== 'nothing', 'a hold lights the free area');
  expect((await at.lit()) === `1,9,${COLS},3`, `a hold lit ${await at.lit()}`);
  expect((await page.locator('#about-cell-picker').count()) === 0, 'the picker opened under the finger');
  await at.shot('hold');
  await at.fingers('End');
  await at.picker();
  expect((await at.lit()) === `1,9,${COLS},3`, `after lifting ${await at.lit()} is lit`);
  await wait(500);
  await at.picker();
  await at.shot('hold-picker');
  await at.shut();
  await at.hold(...(await at.cell(12, 3)));
  await at.picker();
  expect((await at.lit()) === '9,3,8,3', `beside a block a hold lit ${await at.lit()}`);
  await at.shut();
  await at.fingers('Start', start);
  await wait(HOLD_MS);
  await at.slide([start], [await at.cell(7, 11)]);
  expect((await at.lit()) === '5,9,3,3', `a hold that moves lit ${await at.lit()}`);
  await at.fingers('End');
  const made = await at.pick('text');
  expect(boxOf(made) === '5,9,3,3', `a hold that moves made ${boxOf(made)}`);
};
const lost = async (at) => {
  const { page } = at;
  const start = await at.cell(5, 9);
  const end = await at.cell(9, 12);
  const draws = async () => {
    await at.fingers('Start', start);
    await at.slide([start], [end]);
    expect((await at.lit()) === '5,9,5,4', `the drag lit ${await at.lit()}`);
  };
  await draws();
  await at.fingers('Cancel');
  await at.calm('a lost touch');
  await at.fingers('Start', start);
  await wait(HOLD_MS);
  await at.fingers('Cancel');
  await at.calm('a lost hold');
  await draws();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await at.calm('another app in front');
  await at.fingers('End');
  await at.calm('the finger after another app');
  await draws();
  await at.fingers('Start', end, await at.cell(12, 14));
  await at.calm('a second finger');
  await at.fingers('End');
  await at.calm('both fingers up');
  await at.drag(start, end);
  await at.picker();
  expect((await at.lit()) === '5,9,5,4', `the next drag lit ${await at.lit()}`);
};
const spare = async (at) => {
  const { rows } = await at.grid();
  const used = 40;
  expect(rows === used + 10, `${rows - used} free rows under the last block`);
  await at.page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await wait(150);
  await at.shot('spare');
  for (let row = used + 1; row <= rows; row += 1) {
    await at.hold(...(await at.cell([1, 8, COLS][row % 3], row)));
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
    await at.hold(...(await at.cell(col, row)));
    await at.picker();
    await at.shut();
  }
  await at.show(46, 5);
  await at.drag(await at.cell(4, 45), await at.cell(7, 47));
  const made = await at.pick('text');
  expect(boxOf(made) === '4,45,4,3', `a drag while zoomed in made ${boxOf(made)}`);
  for (const [axis, dx, dy] of [[0, 70, 0], [1, 0, 70]]) {
    await at.show(43, 11);
    const was = await at.place();
    const from = [await at.cell(10, 43), await at.cell(12, 43)];
    await at.fingers('Start', ...from);
    await at.slide(from, from.map(([x, y]) => [x + dx, y + dy]), 10);
    await at.fingers('End');
    await wait(500);
    const now = await at.place();
    expect(was[axis] - now[axis] > 20 && Math.abs(was[1 - axis] - now[1 - axis]) < 2, `two fingers went from ${was} to ${now} while zoomed in`);
  }
  await at.show(44, 9);
  const left = (await at.place())[0];
  const start = await at.cell(9, 43);
  await at.fingers('Start', start);
  await at.slide([start], [[at.width - 6, start[1]]]);
  await until(async () => (await at.place())[0] > left + 30, 'the page moves along at the right edge');
  await at.fingers('End');
  await at.picker();
  const [col, row, w] = (await at.lit()).split(',').map(Number);
  expect(col === 9 && row === 43 && w > 4, `the area at the right edge is ${await at.lit()}`);
  await at.shut();
  await at.zoom();
  await at.show(43);
  await at.hold(...(await at.cell(3, 42)));
  const next = await at.pick('text');
  expect(next.row === 42 && next.w === COLS, `a hold after zooming out made ${boxOf(next)}`);
};
const toTheEnd = async (at) => {
  await at.show(ROWS - 1);
  await at.hold(...(await at.cell(3, ROWS)));
  const last = await at.pick('text');
  expect(boxOf(last) === `1,${ROWS},${COLS},1`, `the last row took ${boxOf(last)}`);
};
const hole = async (at) => {
  await at.show(70, 12);
  await at.hold(...(await at.cell(12, 70)));
  const made = await at.pick('text');
  expect(made.col === 11 && made.w === 6 && made.row === 70, `the free place took ${boxOf(made)}`);
};
const scrolls = async (at) => {
  const { page } = at;
  await at.show(60, 12);
  for (const [col, row] of [[14, 55], [14, 65], [12, 60], [16, 60]]) {
    const was = await at.place();
    await at.drag(await at.cell(14, 60), await at.cell(col, row));
    await at.picker();
    const now = await at.place();
    expect(now.join() === was.join(), `a drag on the dots to ${col} ${row} scrolled from ${was} to ${now}`);
    await at.shut();
  }
  const still = (await at.place())[1];
  const two = [await at.cell(12, 62), await at.cell(15, 62)];
  await at.fingers('Start', two[0]);
  await at.fingers('Start', ...two);
  await at.slide(two, two.map(([x, y]) => [x, y - 120]), 12);
  await wait(60);
  const on = (await at.place())[1] - still;
  await at.fingers('End');
  await wait(800);
  expect(on > 40 && on < 135, `two fingers that go up 120 px scrolled ${on} px`);
  await at.calm('two fingers');
  const back = [await at.cell(12, 60), await at.cell(15, 60)];
  const before = (await at.place())[1];
  await at.fingers('Start', back[0]);
  await at.slide([back[0]], [[back[0][0], back[0][1] + 30]], 3);
  expect((await at.lit()) !== 'nothing', 'the first finger drew nothing');
  const now = back.map(([x, y]) => [x, y + 30]);
  await at.fingers('Start', ...now);
  await at.slide(now, now.map(([x, y]) => [x, y + 120]), 12);
  await wait(60);
  const up = before - (await at.place())[1];
  await at.fingers('End');
  await wait(600);
  expect(up > 40 && up < 135, `after a dropped area two fingers that go down 120 px scrolled ${up} px`);
  await at.calm('two fingers after a dropped area');
  if (at.engine !== 'chromium') return;
  for (const [what, x] of [['on a block', (await at.cell(4, 60))[0]], ['in the margin', 6]]) {
    await wait(700);
    const was = (await at.place())[1];
    await at.drag([x, at.height / 2 + 60], [x, at.height / 2 - 60]);
    await wait(600);
    expect((await at.place())[1] > was + 40, `one finger ${what} does not scroll`);
    await at.calm(`one finger ${what}`);
  }
  expect((await page.locator('#about-lifted').count()) === 0, 'a block is carried');
};
const edges = async (at) => {
  const { page, height } = at;
  for (const way of [1, -1]) {
    await at.show(way > 0 ? 50 : 100, 14);
    const was = (await at.place())[1];
    const start = await at.cell(14, way > 0 ? 52 : 98);
    await at.fingers('Start', start);
    const end = [(await at.cell(15, 50))[0], way > 0 ? height - 8 : 8];
    await at.slide([start], [end]);
    await until(async () => way * ((await at.place())[1] - was) > 150, `the page moves along at the ${way > 0 ? 'lower' : 'upper'} edge`);
    await at.slide([end], [[end[0], height / 2]]);
    await wait(100);
    const rest = (await at.place())[1];
    await wait(300);
    expect((await at.place())[1] === rest, 'the page goes on away from the edge');
    const { top, step } = await at.grid();
    const under = Math.floor((height / 2 - top) / step) + 1;
    const [col, row, w, h] = (await at.lit()).split(',').map(Number);
    const wanted = way > 0 ? [14, 52, 2, under - 51] : [14, under, 2, 99 - under];
    expect([col, row, w, h].join() === wanted.join(), `the area is ${[col, row, w, h]}, not ${wanted}`);
    await at.fingers('End');
    await at.picker();
    await at.shut();
  }
  await at.show(60, 14);
  const was = (await at.place())[1];
  await at.fingers('Start', [(await at.cell(14, 60))[0], height - 20]);
  await at.slide([[(await at.cell(14, 60))[0], height - 20]], [[(await at.cell(14, 60))[0], height - 90]]);
  await wait(400);
  expect((await at.place())[1] === was, 'a drag away from the edge scrolled');
  await at.fingers('End');
  await page.locator('#about-cell-picker').waitFor();
};
const assisted = async (at) => {
  const { page } = at;
  const cursor = page.locator('#about-cell-cursor');
  const spot = await cursor.getAttribute('data-cell');
  await cursor.evaluate((el) => el.click());
  await at.picker();
  expect((await at.lit()).startsWith(`${spot.replace(':', ',')},`), `a screen reader at ${spot} got ${await at.lit()}`);
  await at.shut();
  await cursor.focus();
  await page.keyboard.press('Enter');
  await at.picker();
  await at.shut();
  const box = await cursor.boundingBox();
  await at.tap(box.x + box.width / 2, box.y + box.height / 2);
  await at.calm('a tap on the focused dot');
  await at.drag([box.x + box.width / 2, box.y + box.height / 2], await at.cell(5, 9));
  await at.picker();
};
const mouse = async (at) => {
  const { page } = at;
  const start = await at.cell(5, 6);
  await page.mouse.click(...start);
  await at.picker();
  expect((await at.lit()) === `1,6,${COLS},3`, `a click lit ${await at.lit()}`);
  await at.shut();
  await page.mouse.move(...start);
  await page.mouse.down();
  await wait(HOLD_MS);
  expect((await at.lit()) === 'nothing', 'a held mouse lights something');
  await page.mouse.move(...(await at.cell(8, 7)), { steps: 5 });
  await page.mouse.up();
  const made = await at.pick('text');
  expect(boxOf(made) === '5,6,4,2', `a mouse made ${boxOf(made)}`);
};
const reach = (at) =>
  at.page.evaluate(() => {
    const grid = document.querySelector('#about-canvas').getBoundingClientRect();
    const { scrollHeight } = document.documentElement;
    const faded = [...document.querySelectorAll('#about-marks mask rect[fill-opacity]')].filter((el) => {
      const svg = el.closest('svg');
      const box = svg.getBoundingClientRect();
      const top = box.top + scrollY + ((Number(el.getAttribute('y')) - Number(svg.dataset.y)) * box.height) / Number(svg.dataset.h);
      return Number(el.getAttribute('fill-opacity')) < 1 && top < innerHeight - 1;
    });
    return { bottom: grid.bottom + scrollY, end: scrollHeight, over: scrollHeight - innerHeight, high: innerHeight, faded: faded.length, fills: document.querySelector('#about-editor[data-fills]') !== null };
  });
const covers = async (at, what) => {
  const { step } = await at.grid();
  const now = await reach(at);
  expect(now.bottom >= now.high - 0.5, `${what}: the dots end ${Math.round(now.high - now.bottom)} px over the edge`);
  expect(now.faded === 0, `${what}: ${now.faded} rows on the screen are faded`);
  if (at.blank) expect(now.fills && now.over < step + 1, `${what}: an empty page scrolls ${Math.round(now.over)} px`);
  if (now.fills) expect(now.end - now.bottom < 2, `${what}: ${Math.round(now.end - now.bottom)} px of nothing under the last row`);
};
const filled = async (at) => {
  const { page, api } = at;
  at.blank = at.blocks.length === 0;
  const seen = await page.evaluate(() => [...new Set(window.drawnRows)]);
  expect(seen.length === 1, `the grid was drawn with ${seen.length} heights while it opened`);
  await covers(at, 'open');
  await at.shot(`${at.height}-${at.blank ? 'empty' : 'blocks'}-${at.shape}`);
  if (at.blank && !at.desk) {
    const off = await page.evaluate(() => {
      const words = document.querySelector('#about-first-tap span').getBoundingClientRect();
      return words.top + words.height / 2 - (document.querySelector('#about-canvas').getBoundingClientRect().top + innerHeight) / 2;
    });
    expect(Math.abs(off) <= (await at.grid()).step / 2 + 1, `the words are ${Math.round(off)} px off the middle`);
  }
  await wait(900);
  expect(api.draft === null, 'opening wrote a draft');
  const { rows } = await at.grid();
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await wait(150);
  await at.add(...(await at.cell(3, rows)));
  const made = await at.pick('text');
  expect(made.row === rows, `a press in row ${rows} made ${boxOf(made)}`);
};
const leaves = async (at) => {
  await at.press('#about-done');
  await at.page.locator('#about-canvas').waitFor({ state: 'detached' });
  await wait(900);
  expect(at.api.draft === null, 'opening and leaving wrote a draft');
};
const steady = async (at) => {
  const { page, width, height } = at;
  at.blank = at.blocks.length === 0;
  const { rows } = await at.grid();
  for (const less of [60, 110, 400, 110, 0]) {
    await page.setViewportSize({ width, height: height - less });
    await wait(200);
    const now = (await at.grid()).rows;
    expect(now === rows, `${rows} rows became ${now} with ${less} px less height`);
  }
  await page.setViewportSize({ width: height, height: width });
  await page.locator('#about-more').waitFor({ state: 'detached' });
  await wait(300);
  const { bottom, high } = await reach(at);
  expect(bottom >= high - 0.5, 'turned: the dots end over the edge');
  await page.setViewportSize({ width, height });
  await page.locator('#about-more').waitFor();
  await wait(300);
  await covers(at, 'turned back');
  expect((await at.grid()).rows === rows, 'the turned phone has another count');
};
const enlarged = async (at) => {
  await at.zoom();
  at.blank = at.blocks.length === 0;
  await covers(at, 'zoomed in');
  await at.shot('full-zoomed');
  await at.zoom();
  await covers(at, 'zoomed out');
};
const taller = async (at) => {
  const { page, width, height } = at;
  at.blank = true;
  const { rows } = await at.grid();
  await at.tap(...(await at.cell(3, 2)));
  await at.picker();
  await page.setViewportSize({ width, height: height + 300 });
  await wait(250);
  expect((await at.grid()).rows === rows, 'the count changed under the open picker');
  await at.shut();
  await wait(100);
  expect((await at.grid()).rows > rows, 'a taller window has no more rows');
  await covers(at, 'taller');
  await page.setViewportSize({ width, height });
  await wait(250);
  await covers(at, 'as before');
};

const worked = async (at) => {
  const { page, api } = at;
  const { rows } = await at.grid();
  const mouse = async (from, to) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
    await page.mouse.move(...to, { steps: 4 });
    await page.mouse.up();
  };
  await mouse(await at.cell(2, rows - 3), await at.cell(5, rows - 2));
  const drawn = await at.pick('text');
  expect(boxOf(drawn) === `2,${rows - 3},4,2`, `a drag low on the screen made ${boxOf(drawn)}`);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await mouse(await at.cell(4, 2), await at.cell(12, rows - 2));
  await until(() => api.draft.blocks.find((b) => b.id === FEW[0].id).row === rows - 3, 'a block moved low on the screen');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('#about-cell-cursor').focus();
  for (let n = 0; n < 200; n += 1) {
    const at = await page.evaluate(() => document.activeElement.dataset.cell || '');
    if (at.endsWith(`:${rows}`)) break;
    await page.keyboard.press('ArrowDown');
  }
  await page.keyboard.press('Enter');
  const typed = await at.pick('text');
  expect(typed.row === rows, `the keyboard made ${boxOf(typed)}, not in row ${rows}`);
};

const HANDLES = ['w', 'h', 'left', 'top', 'wh', 'ne', 'sw', 'nw'].map((one) => `#about-resize-${one}`);
const wholeFrame = async (at) => {
  const { page, api } = at;
  await page.locator('#about-resize-left').waitFor();
  const wrong = await page.evaluate((handles) => {
    const ring = document.querySelector('#about-canvas [aria-pressed=true]');
    const scale = ring.getBoundingClientRect().width / ring.offsetWidth;
    const { outlineWidth, outlineOffset } = getComputedStyle(ring);
    const line = (parseFloat(outlineWidth) + parseFloat(outlineOffset)) * scale;
    return [['the frame', ring, line], ...handles.map((id) => [id, document.querySelector(id), 0])].flatMap(([name, el, more]) => {
      const box = el.getBoundingClientRect();
      const cuts = [];
      for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
        if (getComputedStyle(up).overflowX === 'visible') continue;
        const edge = up.getBoundingClientRect();
        const cut = Math.max(edge.left - (box.left - more), box.right + more - edge.right);
        if (cut > 0.1) cuts.push(`${name} is cut by ${cut.toFixed(1)} px`);
      }
      if (more) return cuts;
      const middle = box.top + box.height / 2;
      for (const x of [box.left + 1, box.right - 1]) if (document.elementFromPoint(x, middle) !== el) cuts.push(`${name} cannot be grabbed at ${Math.round(x)}`);
      return cuts;
    });
  }, HANDLES);
  expect(wrong.length === 0, wrong.join(', '));
  await at.shot(`${at.name.replace(/\W+/g, '-')}`);
  const still = async (what) => {
    const now = await page.evaluate(() => {
      const was = scrollX;
      scrollTo({ left: 10_000, behavior: 'instant' });
      const far = scrollX;
      scrollTo({ left: was, behavior: 'instant' });
      return [far, was, document.querySelector('#profile-page').scrollLeft];
    });
    expect(now.every((n) => n === 0), `${what}: the page moves sideways, ${now}`);
  };
  await still('at rest');
  const right = at.blocks[0].col > 1;
  const handle = await page.locator(right ? '#about-resize-w' : '#about-resize-left').boundingBox();
  const { step } = await at.grid();
  const x = right ? handle.x + handle.width - 1 : handle.x + 1;
  const y = handle.y + handle.height / 2;
  const out = right ? 1 : -1;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + out * 60, y, { steps: 4 });
  await still('pulled past the edge');
  await page.mouse.move(x - out * 2 * step, y, { steps: 6 });
  await page.mouse.up();
  await until(() => api.draft?.blocks[0].w === at.blocks[0].w - 2, 'the outer half of the handle sizes the block');
  const [bx, by] = await at.cell(right ? 12 : 4, 2);
  await page.mouse.move(bx, by);
  await page.mouse.down();
  await page.mouse.move(right ? at.width - 4 : 100, by, { steps: 8 });
  await still('carried past the edge');
  await page.mouse.up();
};

const DESKS = [[1440, 900], [1440, 1400]];
const PHONE = [[390, 844]];
const NARROW = { chromium: 768, webkit: process.platform === 'darwin' ? 768 : 774 };
const SIDES = [DESKS[0], [1000, 800], [768, 800]];
const EVERY = [...SIZES, ...DESKS, ...SIDES.slice(1)];
const sizeOn = ([width, height], engine) => [width === 768 ? NARROW[engine] : width, height];
const FEW = [block(1, 1, 1, 8, 3), block(2, 9, 1, 8, 3), block(3, 1, 4, 16, 2)];
const CASES = {
  ...Object.fromEntries(
    ['bubble', 'block', 'soft'].flatMap((shape) => [['first', 1], ['last', 9]].map(([where, col]) => [`frame: a block in the ${where} column, ${shape}`, { blocks: [block(1, col, 1, 8, 5)], shape, sizes: SIDES, run: wholeFrame }]))
  ),
  'full: an empty page': { blocks: [], sizes: EVERY, run: filled },
  'full: a page of three blocks': { blocks: FEW, sizes: EVERY, run: filled },
  'full: squares': { blocks: [], shape: 'block', sizes: [...PHONE, DESKS[0]], run: filled },
  'full: soft squares': { blocks: [], shape: 'soft', sizes: [...PHONE, DESKS[0]], run: filled },
  'full: the small grid': { blocks: [], cols: 8, sizes: [...PHONE, ...DESKS], run: filled },
  'full: the large grid': { blocks: [], cols: 32, sizes: [...PHONE, ...DESKS], run: filled },
  'full: large text': { blocks: FEW, text: 125, sizes: [...PHONE, DESKS[0]], run: filled },
  'full: zoomed in': { blocks: [], sizes: PHONE, run: enlarged },
  'full: zoomed in with blocks': { blocks: FEW, sizes: PHONE, run: enlarged },
  'full: bars, keyboard and a turn': { blocks: [], sizes: PHONE, run: steady },
  'full: bars, keyboard and a turn with blocks': { blocks: FEW, sizes: PHONE, run: steady },
  'full: a taller window': { blocks: [], sizes: [DESKS[0]], run: taller },
  'full: drag, move and keys low on the screen': { blocks: FEW, sizes: [DESKS[1]], run: worked },
  'full: opened and left': { blocks: FEW, sizes: [...PHONE, DESKS[0]], run: leaves },
  'an empty page': { blocks: [], run: empty },
  'an empty page in blocks': { blocks: [], shape: 'block', run: empty },
  'a quick drag': { blocks: [], run: quick },
  'a tap picks nothing': { blocks: stack(6), run: quiet },
  'a hold': { blocks: FEW.slice(0, 1), run: held },
  'a touch that is lost': { blocks: [], run: lost },
  'scrolling beside blocks': { blocks: stack(ROWS, 10), run: scrolls },
  'a drag at the edges of the screen': { blocks: stack(ROWS, 10), sizes: PHONE, run: edges },
  'a screen reader and keys': { blocks: FEW, sizes: PHONE, run: assisted },
  'a mouse': { blocks: [], sizes: [...PHONE, DESKS[0]], run: mouse },
  'every kind': { blocks: [], run: kinds },
  'the rows under the last block': { blocks: stack(40), run: spare },
  'zoomed in and out': { blocks: stack(40), run: zoomed },
  'the very last row of the page': { blocks: stack(ROWS - 1), run: toTheEnd },
  'a page of 160 rows with a free place': { blocks: stack(ROWS, 10), run: hole }
};

(async () => {
  const jobs = ENGINES.flatMap((engine) => EVERY.flatMap((size) => Object.entries(CASES).filter(([name, one]) => (one.sizes || SIZES).some((own) => own.join() === size.join()) && ONLY.test(`${sizeOn(size, engine).join('x')} ${name}`)).map(([name, one]) => ({ engine, size: sizeOn(size, engine), name, one }))));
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
          at = Object.assign(await open(browsers[engine], engine, size, { ...one, shape }), { shape, engine, name, blocks: one.blocks });
          await one.run(at);
          expect(at.errors.length === 0, `the page threw: ${at.errors[0]}`);
          console.log(`ok   ${engine} ${size.join('x')} ${name}`);
        } catch (err) {
          bad += 1;
          console.log(`FAIL ${engine} ${size.join('x')} ${name}: ${String(err.message).split('\n')[0]}${process.env.TRACE ? err.stack : ''}`);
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
