const { chromium, webkit, devices } = require('./browser');
const { adminSite } = require('./admin-site');
let BASE = '';
const SHOTS = process.env.SHOTS;
const OLD = process.env.OLD === '1';
const NOW = Date.now();
const SIZES = { one: [1600, 900, 1], two: [900, 900, 2], three: [1500, 1000, 3] };
const HUES = [18, 150, 205, 265, 330, 45, 180, 95, 300, 0];
const SCREENS = [
  ['1440', { viewport: { width: 1440, height: 900 } }],
  ['390', { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } }]
];
const ROWS = () => [
  { id: 'n1', slug: 'summer-fair', title: 'summer fair', body: 'the stands are up.\n\n- music from **six**\n- bring a friend', publishedAt: NOW - 3_600_000, actor: 'pl-ann', createdAt: NOW, images: Object.entries(SIZES).map(([id, [width, height]]) => ({ id, width, height, src: `/api/chat-images/${id}` })) },
  { id: 'n2', slug: 'plain', title: 'plain words', body: 'hi this is test', publishedAt: null, actor: 'pl-ann', createdAt: NOW, images: [] }
];
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok && !process.env.VERBOSE ? '' : info}`);
};
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
const svg = ([w, h, n]) => {
  const hue = HUES[n % HUES.length];
  const side = Math.min(w, h);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="hsl(${hue} 45% 32%)"/><circle cx="${w * 0.72}" cy="${h * 0.3}" r="${side * 0.16}" fill="hsl(${hue} 80% 74%)"/><path d="M0 ${h}V${h * 0.72}L${w * 0.3} ${h * 0.45}L${w * 0.55} ${h * 0.74}L${w * 0.75} ${h * 0.58}L${w} ${h * 0.8}V${h}Z" fill="hsl(${hue} 50% 18%)"/></svg>`;
};

async function open(browser, screen, more = {}) {
  const { defaultBrowserType, ...look } = screen;
  const context = await browser.newContext({ ...look, ...more, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const host = new URL(BASE).host;
  const sent = [];
  const api = { sent, uploads: 0, gate: null, refuse: null, save: null, instead: null };
  await context.route((url) => url.protocol.startsWith('http') && url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/\/api\//, async (route) => {
    const ask = route.request();
    const path = new URL(ask.url()).pathname.replace('/api/', '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (path === 'me') return json({ user: 'pl-ann', github: null, editing: 'on', account: { username: 'pl-ann', admin: 'edit', stats: 'view' }, level: 'edit', manager: false });
    if (path === 'audit') return json({ rows: [], more: false });
    if (path === 'boards-admin/boards') return json({ boards: [] });
    if (path === 'boards-admin/news' && ask.method() === 'GET') return json({ rows: ROWS(), page: 0, more: false });
    const shown = /^boards-admin\/news-images\/(.+)$/.exec(path)?.[1];
    if (shown) return SIZES[shown] ? route.fulfill({ contentType: 'image/svg+xml', body: svg(SIZES[shown]) }) : json({ error: 'no such picture' }, 404);
    if (path === 'boards-admin/news-images') {
      const at = ++api.uploads;
      await api.gate;
      const why = api.refuse;
      if (why) return json({ error: why }, 422);
      const bytes = ask.postDataBuffer();
      const real = bytes && bytes.length > 24 && bytes.toString('latin1', 1, 4) === 'PNG';
      return json({ id: `up-${at}`, width: real ? bytes.readUInt32BE(16) : 4, height: real ? bytes.readUInt32BE(20) : 3 }, 201);
    }
    if (path.startsWith('boards-admin/news')) {
      sent.push({ method: ask.method(), path, body: ask.postDataJSON() });
      if (api.instead) return route.fulfill(api.instead);
      return api.save ? json({ error: api.save }, 409) : ask.method() === 'POST' ? json({ id: 'n3', slug: 'x' }, 201) : route.fulfill({ status: 204 });
    }
    return json({ rows: [], page: 0, more: false });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.api = api;
  page.faults = [];
  page.on('pageerror', (e) => page.faults.push(e.message));
  await page.goto(`${BASE}/news`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#news-new');
  return page;
}

const draw = async (page, shapes) => {
  const all = await page.evaluate(
    (list) =>
      list.map(([w, h, hue]) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
        const to = canvas.getContext('2d');
        to.fillStyle = `hsl(${hue} 45% 40%)`;
        to.fillRect(0, 0, w, h);
        to.fillStyle = `hsl(${hue} 80% 74%)`;
        to.beginPath();
        to.arc(w * 0.7, h * 0.35, Math.min(w, h) * 0.16, 0, 7);
        to.fill();
        return canvas.toDataURL('image/png').split(',')[1];
      }),
    shapes
  );
  return all.map((base64, i) => ({ name: `drawn-${i}.png`, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') }));
};
const look = (page) =>
  page.evaluate(() => {
    const box = (id) => document.querySelector(id)?.getBoundingClientRect().toJSON();
    const save = document.querySelector('#news-form button[type="submit"]');
    return {
      modal: box('#news-form'),
      title: box('#news-title'),
      body: box('#news-body'),
      shown: box('#news-preview'),
      images: box('#news-images'),
      add: box('#news-images-add'),
      publish: box('#news-publish'),
      save: save.getBoundingClientRect().toJSON(),
      ready: !save.disabled,
      tiles: [...document.querySelectorAll('#news-images [data-reorder-item]')].map((el) => ({ key: el.dataset.reorderItem, state: el.dataset.state, text: el.innerText, ...el.getBoundingClientRect().toJSON() })),
      drawn: [...document.querySelectorAll('#news-preview [data-news-pictures] img')].map((img) => img.getAttribute('src')),
      wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      error: document.querySelector('#news-error')?.innerText ?? '',
      focus: document.activeElement?.getAttribute('aria-label')
    };
  });
const when = async (page, good) => {
  let now;
  for (let i = 0; i < 100; i++) {
    now = await look(page);
    if (good(now)) return now;
    await page.waitForTimeout(40);
  }
  return { ...now, late: true };
};
const drawn = (page) => page.waitForFunction(() => [...document.querySelectorAll('#news-form img')].every((img) => img.complete && img.naturalWidth));
const keys = (now) => now.tiles.map((one) => one.key).join();
const settled = (count) => (now) => now.tiles.length === count && now.tiles.every((one) => one.state === 'kept');
const say = (now) => JSON.stringify({ keys: keys(now), states: now.tiles.map((one) => one.state).join(), ready: now.ready, error: now.error, focus: now.focus });

async function arranged(browser, at, screen, phone) {
  const page = await open(browser, screen);
  check(`${at}: the list says how many images a news has`, (await page.locator('#news li').first().locator('[aria-label="3 images"]').count()) === 1 && (await page.locator('#news li').nth(1).locator('[role="img"]').count()) === 0);
  await page.click('#news-edit-n1');
  const now = await when(page, settled(3));
  check(`${at}: images stand under both parts, over the full width`, now.images.top > Math.max(now.body.bottom, now.shown.bottom) && near(now.images.left, now.title.left) && near(now.images.right, now.title.right), JSON.stringify([now.images, now.body, now.shown]));
  const [a, b, c] = now.tiles;
  check(`${at}: two beside each other and one below`, near(a.top, b.top) && near(a.height, b.height) && near(b.left - a.right, 6) && near(c.left, a.left) && near(c.top - a.bottom, 6), JSON.stringify(now.tiles));
  check(`${at}: the + comes after the last one`, near(now.add.top, c.top) ? now.add.left > c.right : now.add.top >= c.bottom, JSON.stringify([now.add, c]));
  check(`${at}: publish stands in the bottom row, at the left`, near(now.publish.left, now.title.left, 80) && (phone ? now.publish.bottom <= now.save.top : Math.abs(now.publish.top + now.publish.height / 2 - now.save.top - now.save.height / 2) < 2), JSON.stringify([now.publish, now.save]));
  check(`${at}: the bottom row is in the window`, now.save.bottom <= page.viewportSize().height && now.modal.bottom - now.save.bottom <= 24 && now.wide <= 0, JSON.stringify([now.modal, now.save, now.wide]));
  check(`${at}: the preview shows them`, now.drawn.length === 3, now.drawn.join());
  check(`${at}: nothing changed, nothing to save`, !now.ready);
  if (SHOTS) {
    await drawn(page);
    await page.screenshot({ path: `${SHOTS}/admin-${at.replace(' ', '-')}.png` });
  }
  if (phone) {
    const sizes = await page.$$eval('#news-images [data-reorder-item] button', (all) => all.map((one) => [one.offsetWidth, one.offsetHeight]));
    check(`${at}: the buttons of a tile are big enough for a finger`, sizes.every(([w, h]) => w >= 36 && h >= 44), JSON.stringify(sizes));
  }
  await page.locator('#news-images-add').scrollIntoViewIfNeeded();
  const end = await look(page);
  check(`${at}: the + can be reached above the bottom row`, end.add.bottom <= Math.min(end.publish.top, end.save.top) + 1 && near(end.save.top, now.save.top, 0.5), JSON.stringify([end.add, end.publish]));
  if (SHOTS && phone) await page.screenshot({ path: `${SHOTS}/admin-images-${at.replace(' ', '-')}.png` });
  await page.fill('#news-title', 'summer fair again');
  await page.click('#news-form button[type="submit"]');
  await page.waitForSelector('#news-form', { state: 'detached' });
  check(`${at}: an edit of the words sends no pictures`, JSON.stringify(page.api.sent.at(-1)) === JSON.stringify({ method: 'PATCH', path: 'boards-admin/news/n1', body: { title: 'summer fair again' } }), JSON.stringify(page.api.sent));
  check(`${at}: no fault`, page.faults.length === 0, page.faults.join());
  await page.context().close();
}

async function adding(browser, at, screen) {
  const page = await open(browser, screen);
  const { api } = page;
  await page.click('#news-new');
  await page.waitForSelector('#news-images-add');
  const files = await draw(page, [[1600, 900, 210], [800, 1000, 30], [600, 600, 120]]);
  let release;
  api.gate = new Promise((done) => (release = done));
  await page.fill('#news-title', 'with pictures');
  await page.setInputFiles('#news-images-file', files.slice(0, 2));
  const going = await when(page, (now) => now.tiles.length === 2 && now.drawn.length === 2 && now.tiles[0].width / now.tiles[0].height > 1.5);
  check(`${at}: both go up at once, in the preview already`, !going.late && going.tiles.every((one) => one.state === 'going') && (await page.locator('#news-images [role="progressbar"]').count()) === 2, say(going));
  check(`${at}: save waits for them`, !going.ready);
  release();
  const there = await when(page, (now) => settled(2)(now) && now.ready);
  check(`${at}: then it can be saved`, !there.late, say(there));
  api.refuse = 'image was refused';
  await page.setInputFiles('#news-images-file', files.slice(2));
  const bad = await when(page, (now) => now.tiles[2]?.state === 'failed');
  check(`${at}: a refused one says why, the rest stays`, !bad.late && bad.tiles[2].text.includes('image was refused') && !bad.ready && bad.tiles.length === 3 && (await page.inputValue('#news-title')) === 'with pictures', say(bad));
  const fits = await page.$$eval('[data-state="failed"]', ([tile]) => {
    const out = tile.getBoundingClientRect();
    return [...tile.querySelectorAll('button, [role="alert"]')].every((one) => {
      const box = one.getBoundingClientRect();
      return box.left >= out.left && box.right <= out.right && box.top >= out.top && box.bottom <= out.bottom;
    });
  });
  check(`${at}: its words and buttons fit in the tile`, fits);
  if (SHOTS) {
    await page.locator('#news-images').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/admin-failed-${at.replace(' ', '-')}.png` });
  }
  api.refuse = null;
  await page.getByRole('button', { name: 'try image 3 again' }).click();
  const again = await when(page, (now) => settled(3)(now) && now.ready);
  check(`${at}: try again sends it again`, !again.late && api.uploads === 4, `${say(again)} ${api.uploads}`);
  await page.getByRole('button', { name: 'remove image 2', exact: true }).click();
  const two = await when(page, (now) => now.tiles.length === 2 && now.focus === 'remove image 2');
  check(`${at}: × takes one out and the focus stays close`, !two.late, say(two));
  api.save = 'news exists';
  const before = await look(page);
  await page.click('#news-form button[type="submit"]');
  const told = await when(page, (now) => now.error === 'news exists');
  check(`${at}: an error takes no room of its own`, !told.late && JSON.stringify([told.modal, told.save, told.publish]) === JSON.stringify([before.modal, before.save, before.publish]), JSON.stringify([before.modal, told.modal, before.publish, told.publish]));
  api.save = null;
  await page.click('#news-form button[type="submit"]');
  await page.waitForSelector('#news-form', { state: 'detached' });
  const { body } = api.sent.at(-1);
  check(`${at}: a new news is sent with its pictures in order`, body.title === 'with pictures' && body.images.length === 2 && body.images.every((id) => /^up-\d$/.test(id)), JSON.stringify(body));
  check(`${at}: no fault while adding`, page.faults.length === 0, page.faults.join());
  await page.context().close();
}

async function dropping(browser, at, screen) {
  const page = await open(browser, screen);
  await page.click('#news-edit-n2');
  await page.waitForSelector('#news-images-add');
  const give = (kind, count, text) =>
    page.evaluate(
      async ([event, many, words]) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 40, height: 30 });
        canvas.getContext('2d').fillRect(0, 0, 20, 30);
        const blob = await new Promise((done) => canvas.toBlob(done));
        const data = new DataTransfer();
        for (let i = 0; i < many; i++) data.items.add(new File([blob], `${i}.png`, { type: 'image/png' }));
        if (words) data.setData('text/plain', words);
        const field = document.querySelector('#news-body');
        const e = new Event(event, { bubbles: true, cancelable: true });
        Object.defineProperty(e, event === 'paste' ? 'clipboardData' : 'dataTransfer', { value: data });
        field.dispatchEvent(e);
        return e.defaultPrevented;
      },
      [kind, count, text]
    );
  check(`${at}: files over the window may be dropped`, await give('dragover', 1));
  await give('drop', 2);
  const dropped = await when(page, settled(2));
  check(`${at}: dropped files are added`, !dropped.late && dropped.ready, say(dropped));
  await give('paste', 1);
  const pasted = await when(page, settled(3));
  check(`${at}: a pasted one too`, !pasted.late, say(pasted));
  const words = await give('paste', 1, 'some words');
  await page.waitForTimeout(200);
  check(`${at}: pasted words stay words`, !words && (await look(page)).tiles.length === 3);
  await give('drop', 9);
  const full = await when(page, settled(10));
  check(`${at}: ten at most, and it says so`, !full.late && !full.add && full.error === '10 images at most', say(full));
  await page.getByRole('button', { name: 'remove image 10', exact: true }).click();
  const room = await when(page, (now) => now.tiles.length === 9 && now.add);
  check(`${at}: with room again the + is back`, !room.late && room.error === '', say(room));
  await page.context().close();
}

async function ordering(browser, at, screen, phone) {
  const page = await open(browser, screen);
  await page.click('#news-edit-n1');
  await when(page, settled(3));
  const grip = (n) => page.getByRole('button', { name: `move image ${n}`, exact: true });
  await grip(1).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  const moved = await when(page, (now) => keys(now) === 'two,one,three');
  check(`${at}: an arrow key moves a tile, the focus stays on it`, !moved.late && moved.focus === 'move image 1', say(moved));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  const placed = await when(page, (now) => keys(now) === 'two,three,one' && now.ready);
  check(`${at}: and space puts it down`, !placed.late, say(placed));
  await grip(1).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  const back = await when(page, (now) => keys(now) === 'two,three,one');
  check(`${at}: escape puts it back, the window stays`, !back.late && (await page.locator('#news-form[open]').count()) === 1, say(back));
  await grip(3).scrollIntoViewIfNeeded();
  const from = await grip(3).boundingBox();
  const [to] = (await look(page)).tiles;
  const start = [from.x + from.width / 2, from.y + from.height / 2];
  const aim = [to.left + 30, to.top + 30];
  if (phone && at.startsWith('chromium')) {
    const finger = await page.context().newCDPSession(page);
    const touch = (type, [x, y]) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart', start);
    for (let i = 1; i <= 10; i++) await touch('touchMove', start.map((v, k) => v + ((aim[k] - v) * i) / 10));
    await touch('touchEnd', aim);
  } else {
    await page.mouse.move(...start);
    await page.mouse.down();
    await page.mouse.move(...start.map((v, k) => (v + aim[k]) / 2), { steps: 4 });
    await page.mouse.move(...aim, { steps: 4 });
    await page.mouse.up();
  }
  const dragged = await when(page, (now) => keys(now) === 'one,two,three');
  check(`${at}: a drag moves the last to the front`, !dragged.late && !dragged.ready, say(dragged));
  await grip(2).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');
  await when(page, (now) => keys(now) === 'two,one,three');
  await page.click('#news-form button[type="submit"]');
  await page.waitForSelector('#news-form', { state: 'detached' });
  check(`${at}: the new order is what is sent`, JSON.stringify(page.api.sent.at(-1)?.body) === JSON.stringify({ images: ['two', 'one', 'three'] }), JSON.stringify(page.api.sent));
  check(`${at}: no fault while ordering`, page.faults.length === 0, page.faults.join());
  await page.context().close();
}

async function unstored(browser, at, screen) {
  const answers = { 'a web page': { status: 200, contentType: 'text/html', body: '<!doctype html><title>wi-fi</title><h1>sign in</h1>' }, nothing: { status: 200, body: '' } };
  for (const [from, press] of [['an edit', '#news-edit-n2'], ['a new news', '#news-new']]) {
    for (const [what, instead] of Object.entries(answers)) {
      const page = await open(browser, screen);
      await page.click(press);
      await page.fill('#news-title', 'words to keep');
      const before = await look(page);
      page.api.instead = instead;
      await page.click('#news-form button[type="submit"]');
      await page.waitForFunction(() => !document.querySelector('#news-form[open]') || document.querySelector('#news-error').innerText);
      const stays = (await page.locator('#news-form[open]').count()) === 1;
      check(`${at}: ${from} answered by ${what} keeps the window open`, stays && (await page.inputValue('#news-title')) === 'words to keep', 'the window closed as saved');
      if (stays) {
        const told = await when(page, (now) => now.ready);
        check(`${at}: ${from} answered by ${what} says so, nothing moves`, told.error === 'admin is not answering' && JSON.stringify([told.modal, told.save]) === JSON.stringify([before.modal, before.save]), say(told));
        page.api.instead = null;
        await page.click('#news-form button[type="submit"]');
        await page.waitForSelector('#news-form', { state: 'detached' });
      }
      check(`${at}: no fault after ${from} answered by ${what}`, page.faults.length === 0, page.faults.join());
      await page.context().close();
    }
  }
}

async function low(browser, at) {
  const page = await open(browser, { viewport: { width: 1440, height: 520 } });
  await page.click('#news-edit-n1');
  const now = await when(page, settled(3));
  await page.locator('#news-images-add').scrollIntoViewIfNeeded();
  const end = await look(page);
  check(`${at}: in a low window the middle scrolls, the bottom row stays`, now.save.bottom <= 520 && near(end.save.top, now.save.top, 0.5) && end.add.bottom <= end.save.top + 1 && end.title.top < now.title.top, JSON.stringify([now.save, end.save, end.add]));
  if (SHOTS) await drawn(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/admin-low-${at.replace(' ', '-')}.png` });
  await page.context().close();
}

async function before(browser, at, screen) {
  const page = await open(browser, screen);
  await page.click('#news-edit-n1');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/admin-before-${at.replace(' ', '-')}.png` });
  await page.context().close();
}

(async () => {
  const site = await adminSite();
  BASE = site.url;
  for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) {
    if (process.env.ENGINE && process.env.ENGINE !== engine) continue;
    const browser = await type.launch();
    for (const [width, screen] of SCREENS) {
      const at = `${engine} ${width}`;
      if (OLD) {
        await before(browser, at, screen);
        continue;
      }
      const phone = width === '390';
      await arranged(browser, at, screen, phone);
      await adding(browser, at, screen);
      await ordering(browser, at, screen, phone);
      if (!phone) await dropping(browser, at, screen);
      await unstored(browser, at, screen);
    }
    if (!OLD) await low(browser, engine);
    await browser.close();
  }
  site.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
