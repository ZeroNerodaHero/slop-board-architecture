const { chromium, webkit, devices } = require('./browser');
const { adminSite } = require('./admin-site');
let BASE = '';
const SHOTS = process.env.SHOTS;
const NOW = Date.now();
const SCREENS = [
  ['1440', { viewport: { width: 1440, height: 900 } }],
  ['390', { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } }]
];
const BOARD = { slug: 'kites', title: 'kites', description: 'things that fly on a string', belong: '', dont: '', note: '', hue: 210, slots: 150, bumpLimit: 300, postMax: 2000, strictSfw: false, autoArchive: true, siteModsOnly: false, category: 'outdoors', threads: 0, position: 0, archivedAt: null };
const PLACES = {
  'new board': { path: '/boards', id: 'board-hue', saved: { method: 'POST', path: 'boards-admin/boards' } },
  settings: { path: '/boards/kites', id: 'sheet-hue', saved: { method: 'PATCH', path: 'boards-admin/boards/kites' } }
};
const PRESETS = [0, 25, 45, 142, 189, 217, 271, 330];
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok ? '' : info}`);
};
const near = (a, b, by = 1) => Math.abs(a - b) <= by;

async function open(browser, screen, where) {
  const { defaultBrowserType, ...look } = screen;
  const context = await browser.newContext({ ...look, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const host = new URL(BASE).host;
  const sent = [];
  await context.route((url) => url.protocol.startsWith('http') && url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/\/api\//, (route) => {
    const ask = route.request();
    const path = new URL(ask.url()).pathname.replace('/api/', '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (path === 'me') return json({ user: 'pl-ann', github: null, editing: 'on', account: { username: 'pl-ann', admin: 'edit', stats: 'view' }, level: 'edit', manager: false });
    if (path === 'audit') return json({ rows: [], more: false });
    if (ask.method() !== 'GET') {
      sent.push({ method: ask.method(), path, body: ask.postDataJSON() });
      return ask.method() === 'POST' ? json({ slug: 'lanterns' }, 201) : route.fulfill({ status: 204 });
    }
    if (path === 'boards-admin/boards') return json({ boards: [BOARD] });
    return json({ rows: [], page: 0, more: false });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.sent = sent;
  page.faults = [];
  page.on('pageerror', (e) => page.faults.push(e.message));
  await page.goto(`${BASE}${PLACES[where].path}`, { waitUntil: 'domcontentloaded' });
  if (where === 'new board') {
    await page.click('#board-new');
    await page.fill('#board-slug', 'lanterns');
    await page.fill('#board-title', 'paper lanterns');
  } else {
    await page.waitForSelector('#board-sheet', { state: 'attached' });
    if (!(await page.locator('#sheet-hue').isVisible())) await page.click('#board-tab-settings');
  }
  await page.locator(`#${PLACES[where].id}`).scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return page;
}

const look = (page, id) =>
  page.evaluate((field) => {
    const button = document.getElementById(field);
    const bar = document.getElementById(`${field}-bar`);
    const pop = bar?.closest('[popover]');
    const box = (el) => el?.getBoundingClientRect().toJSON();
    const now = box(pop);
    const shown = Boolean(pop?.matches(':popover-open'));
    const inset = 3;
    const corners = shown ? [[now.left + inset, now.top + inset], [now.right - inset, now.top + inset], [now.left + inset, now.bottom - inset], [now.right - inset, now.bottom - inset]] : [];
    return {
      open: shown,
      pop: now,
      bar: box(bar),
      field: box(button),
      said: button?.innerText.trim(),
      color: button && getComputedStyle(button.lastElementChild).backgroundColor,
      hue: bar?.getAttribute('aria-valuenow'),
      number: document.getElementById(`${field}-number`)?.value,
      focus: document.activeElement?.id || document.activeElement?.dataset.preset || document.activeElement?.tagName,
      uncovered: corners.every(([x, y]) => pop.contains(document.elementFromPoint(x, y))),
      form: Boolean(document.querySelector('#board-form[open]')),
      title: document.getElementById('board-title')?.value
    };
  }, id);
const when = async (page, id, good) => {
  let now;
  for (let i = 0; i < 50; i++) {
    now = await look(page, id);
    if (good(now)) return now;
    await page.waitForTimeout(40);
  }
  return { ...now, late: true };
};
const shows = (hue) => (now) => now.open && now.said === String(hue) && now.number === String(hue) && now.hue === String(hue);
const settled = async (page, id, good) => {
  await when(page, id, good);
  await page.waitForTimeout(120);
  const now = await look(page, id);
  return { ...now, late: !good(now) };
};
const middle = (box) => [box.left + box.width / 2, box.top + box.height / 2];
const shot = async (page, at, what) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${at}-${what}.png`.replaceAll(' ', '-') });
};

async function works(browser, engine, width, screen, where) {
  const at = `${engine} ${width} ${where}`;
  const { id, saved } = PLACES[where];
  const page = await open(browser, screen, where);
  const say = (now) => JSON.stringify(now);
  const kept = (now) => where !== 'new board' || (now.form && now.title === 'paper lanterns');
  const shut = (now) => !now.open && kept(now);
  const press = () => page.click(`#${id}`);
  const inPlace = ({ open: shown, pop, field }) => shown && near(pop.left, Math.max(4, field.right - pop.width)) && (near(pop.top, field.bottom + 4) || near(pop.bottom, field.top - 4)) && pop.bottom <= page.viewportSize().height - 4;
  const opened = () => when(page, id, inPlace);

  await press();
  const first = await opened();
  check(`${at}: a press opens it, whole and over everything`, first.open && first.uncovered && first.pop.left >= 4 && first.pop.right <= page.viewportSize().width - 4 && first.pop.top >= 4 && first.pop.bottom <= page.viewportSize().height - 4, say(first));
  check(`${at}: it lies 4 px from the field, right edges in line`, inPlace(first), say(first));
  await shot(page, at, 'open');

  const green = await page.locator(`#${id}-presets [data-preset="142"]`).boundingBox();
  await page.mouse.click(green.x + green.width / 2, green.y + green.height / 2);
  const swatch = await settled(page, id, shows(142));
  check(`${at}: a swatch sets the color and it stays open`, !swatch.late && swatch.color !== first.color && kept(swatch), say(swatch));
  await shot(page, at, 'swatch');
  if (!swatch.open) {
    await page.context().close();
    return;
  }

  const [x, y] = middle(swatch.bar);
  await page.mouse.click(swatch.bar.left + swatch.bar.width / 4, y);
  const pressed = await settled(page, id, (now) => now.open && near(Number(now.hue), 90, 2));
  check(`${at}: a press on the bar sets it`, !pressed.late && shows(pressed.hue)(pressed), say(pressed));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(swatch.bar.left + swatch.bar.width * 0.8, y, { steps: 5 });
  const held = await settled(page, id, (now) => now.open && near(Number(now.hue), 288, 2));
  check(`${at}: a drag sets it on the way`, !held.late && shows(held.hue)(held), say(held));
  await page.mouse.move(swatch.bar.left + swatch.bar.width * 0.9, Math.min(swatch.pop.bottom + 60, page.viewportSize().height - 2), { steps: 5 });
  await page.mouse.up();
  const dragged = await settled(page, id, (now) => near(Number(now.hue), 324, 2));
  check(`${at}: a drag that ends outside closes nothing`, !dragged.late && shows(dragged.hue)(dragged) && kept(dragged), say(dragged));
  await shot(page, at, 'drag');

  await page.keyboard.press('ArrowLeft');
  const left = await settled(page, id, shows(Number(dragged.hue) - 1));
  check(`${at}: an arrow key moves it by one`, !left.late && left.focus === `${id}-bar`, say(left));
  await page.keyboard.press('Shift+ArrowRight');
  const shifted = await settled(page, id, shows(Number(dragged.hue) + 9));
  check(`${at}: with shift by ten`, !shifted.late, say(shifted));

  await page.click(`#${id}-number`);
  await page.fill(`#${id}-number`, '');
  await page.keyboard.type('77');
  const typed = await settled(page, id, shows(77));
  check(`${at}: a typed number sets it`, !typed.late && typed.focus === `${id}-number` && kept(typed), say(typed));

  await page.keyboard.press('Escape');
  const escaped = await settled(page, id, shut);
  check(`${at}: escape closes only the picker, the focus is back on the field`, !escaped.late && escaped.said === '77' && (engine === 'webkit' || escaped.focus === id), say(escaped));

  await press();
  await opened();
  await press();
  const again = await settled(page, id, shut);
  check(`${at}: a second press on the field closes it`, !again.late, say(again));

  await press();
  const wide = await opened();
  const beside = await page.evaluate(([pop, field]) => {
    const spots = [[pop.left + 20, field.top - 40], [pop.left + 20, pop.bottom + 30], [pop.left + 20, pop.top - 30], [pop.left + 20, field.bottom + 30]];
    const inside = ([a, b], box) => a >= box.left && a <= box.right && b >= box.top && b <= box.bottom;
    const room = document.querySelector('#board-form[open]') ?? document.querySelector('#board-sheet');
    return spots.find((spot) => !inside(spot, pop) && !inside(spot, field) && room.contains(document.elementFromPoint(...spot)) && !document.elementFromPoint(...spot).closest('button, label[for$="-hue"]'));
  }, [wide.pop, wide.field]);
  await page.mouse.click(...beside);
  const away = await settled(page, id, shut);
  check(`${at}: a press beside it closes only the picker`, !away.late, say(away));

  await page.focus(`#${id}`);
  await page.keyboard.press('Enter');
  await opened();
  const tab = engine === 'webkit' ? 'Alt+Tab' : 'Tab';
  const walked = [];
  for (let i = 0; i < 2 + PRESETS.length; i++) {
    await page.keyboard.press(tab);
    walked.push((await look(page, id)).focus);
  }
  check(`${at}: tab goes to the bar, the swatches and the number`, walked.join() === [`${id}-bar`, ...PRESETS, `${id}-number`].join(), walked.join());
  await page.keyboard.press('Escape');
  const back = await settled(page, id, shut);
  check(`${at}: and back to the field`, !back.late && back.focus === id, say(back));

  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width, height: 420 });
  for (const block of ['end', 'center', 'start']) {
    await page.evaluate(([field, to]) => document.getElementById(field).scrollIntoView({ block: to }), [id, block]);
    await press();
    const low = await opened();
    check(`${at}: whole in a low window, field at ${block}`, low.open && low.uncovered && low.pop.top >= 4 && low.pop.bottom <= 416, say(low));
    await page.locator(`#${id}-presets [data-preset="${block === 'center' ? 271 : 25}"]`).click();
    const set = await settled(page, id, shows(block === 'center' ? 271 : 25));
    check(`${at}: and a swatch works there, field at ${block}`, !set.late, say(set));
    if (block === 'center') {
      const word = await page.evaluate((field) => {
        const label = document.querySelector(`label[for="${field}"]`) ?? document.getElementById(field).closest('label').firstElementChild;
        const { left, top, height } = label.getBoundingClientRect();
        const spot = [left + 6, top + height / 2];
        return { spot, free: label.contains(document.elementFromPoint(...spot)) };
      }, id);
      await page.mouse.click(...word.spot);
      const named = await settled(page, id, shut);
      check(`${at}: a press on the word color closes it too`, word.free && !named.late, say({ word, ...named }));
      await page.waitForTimeout(100);
      await page.mouse.click(...word.spot);
      const anew = await opened();
      check(`${at}: and the next one opens it`, anew.open, say(anew));
    }
    await page.keyboard.press('Escape');
    await settled(page, id, shut);
  }
  await page.setViewportSize(size);

  await page.click(where === 'new board' ? '#board-form button[type="submit"]' : '#sheet-save');
  for (let i = 0; i < 50 && !page.sent.length; i++) await page.waitForTimeout(40);
  const [ask] = page.sent;
  check(`${at}: the picked color is what is sent`, page.sent.length === 1 && ask.method === saved.method && ask.path === saved.path && ask.body.hue === 25, JSON.stringify(page.sent));
  check(`${at}: no fault`, page.faults.length === 0, page.faults.join());
  await page.context().close();
}

(async () => {
  const site = await adminSite();
  BASE = site.url;
  for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) {
    if (process.env.ENGINE && process.env.ENGINE !== engine) continue;
    const browser = await type.launch();
    for (const [width, screen] of SCREENS) for (const where of Object.keys(PLACES)) await works(browser, engine, width, screen, where);
    await browser.close();
  }
  site.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
