const playwright = require('./browser');
const { site } = require('./manage-mock');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const PRINT = process.env.PRINT === '1';
const OPEN = { chromium: { ignoreDefaultArgs: ['--hide-scrollbars'] } };
const WIDTHS = [768, 1280];
const HIGH = 1000;
const LOW = [700, 560, 420];
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#557"/></svg>';
const STILL_PX = 0.05;
const PANE = '#group-manage [role="tabpanel"]';
const FIT = `${PANE} > :last-child { max-height: 60px; overflow: hidden; }`;
const LONG = `${PANE} > :last-child::after { content: ''; display: block; height: 1500px; }`;
const TABS = ['about', 'channels', 'roles', 'emotes', 'members', 'requests', 'invites', 'timeouts', 'bans', 'automod'];
const FORMS = {
  'channels, #music open': ['channels', '#channel-open-music', '#channel-form'],
  'channels, a voice channel open': ['channels', '#channel-open-lounge', '#channel-form'],
  'roles, red open': ['roles', '#role-row-r1', '#role-form'],
  'roles, owner open': ['roles', '#role-row-owner', '#owner-role-form']
};
const expect = (ok, what) => {
  if (!ok) throw new Error(what);
};

function garden() {
  const at = site('private');
  at.slowly = 1;
  const { room, lists } = at;
  lists.timeouts[0].until += 5400;
  room.channels.push({ name: 'songs', uid: 'u3', can_delete: true, can_edit: true, about: '', cooldown: 0, hidden: false }, { name: 'lounge', uid: 'u4', kind: 'voice', can_delete: true, can_edit: true, about: '', hidden: false });
  Object.assign(room.roles[0], { name: 'red' });
  Object.assign(room.roles[1], { name: 'blue' });
  for (let i = 1; i < 4; i++) {
    lists.asks.push({ ...lists.asks[0], name: `asks${i}` });
    lists.invites.push({ ...lists.invites[0], code: `abc${i}`, url: `/join/abc${i}` });
    lists.emotes.push({ ...lists.emotes[0], id: `e${i + 1}`, name: `wave${i}` });
  }
  return at;
}

async function open(browser, width, { shape, size } = {}) {
  const at = garden();
  const context = await browser.newContext({ viewport: { width, height: HIGH }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(({ shape, size }) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    if (shape) localStorage.setItem('settings.shape', JSON.stringify(shape));
    if (size) localStorage.setItem('settings.textSize', JSON.stringify(size));
  }, { shape, size });
  await context.routeWebSocket(/.*/, (socket) => {
    at.sockets.add(socket);
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const { host } = new URL(BASE);
  await context.route((url) => url.host !== host, (route) => route.abort());
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const asked = route.request();
    if (asked.resourceType() === 'image') return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PICTURE });
    const [status, body] = await at.respond(asked.method(), new URL(asked.url()).pathname, asked.postDataJSON() ?? {});
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${BASE}/groups/garden?manage`);
  await page.locator('#manage-tab-about').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return { at, page, context };
}

const look = (page) =>
  page.evaluate(async (at) => {
    for (let i = 0; i < 3; i++) await new Promise((next) => requestAnimationFrame(next));
    const pane = document.querySelector(at);
    const { right } = pane.getBoundingClientRect();
    const parts = [...pane.querySelectorAll('*')].map((el) => [el, el.getBoundingClientRect()]).filter(([, box]) => box.width > 1);
    return {
      bar: pane.scrollHeight > pane.clientHeight,
      wide: pane.offsetWidth - pane.clientWidth,
      spare: right - Math.max(...[...pane.children].map((el) => el.getBoundingClientRect().right)),
      sideways: pane.scrollWidth - pane.clientWidth,
      parts: parts.map(([el, box]) => [(el.barPart ??= `${el.id || el.tagName.toLowerCase()} ${(window.barParts = (window.barParts ?? 0) + 1)}`), box.left, box.right])
    };
  }, PANE);

async function rests(page) {
  let was = '';
  for (let still = 0; still < 4; await page.waitForTimeout(100)) {
    const now = JSON.stringify((await look(page)).parts);
    still = now === was ? still + 1 : 0;
    was = now;
  }
}

function moved(was, now) {
  const older = new Map(was.parts.map(([name, ...edges]) => [name, edges]));
  const kept = now.parts.filter(([name]) => older.has(name));
  expect(kept.length > 5, `only ${kept.length} parts are still there`);
  let most = [0, ''];
  for (const [name, left, right] of kept) {
    const [wasLeft, wasRight] = older.get(name);
    const by = Math.max(Math.abs(left - wasLeft), Math.abs(right - wasRight));
    if (by > most[0]) most = [by, `${name} from ${wasLeft}..${wasRight} to ${left}..${right}`];
  }
  return most;
}

async function holds(it, name, width) {
  const { page } = it;
  const faults = [];
  const compare = (was, now, what) => {
    const [by, which] = moved(was, now);
    if (PRINT) console.log(`| ${it.engine} | ${name} | ${width} | ${what} | bar ${was.bar ? 'yes' : 'no'} to ${now.bar ? 'yes' : 'no'}, ${now.wide} px | spare ${was.spare} to ${now.spare} | ${by} px |`);
    if (by > STILL_PX) faults.push(`${what}: ${which}`);
    if (now.sideways > 0) faults.push(`${what}: the pane scrolls sideways`);
  };
  const high = await look(page);
  for (const height of LOW) {
    await page.setViewportSize({ width, height });
    compare(high, await look(page), `window ${HIGH} to ${height} high`);
  }
  await page.setViewportSize({ width, height: HIGH });
  compare(high, await look(page), `window back to ${HIGH} high`);
  const fit = await page.addStyleTag({ content: FIT });
  const short = await look(page);
  expect(!short.bar, 'a short page has a bar');
  compare(high, short, 'the page gets short');
  await fit.evaluate((style, text) => (style.textContent = text), LONG);
  const long = await look(page);
  expect(long.bar, 'a long page has no bar');
  compare(short, long, 'the bar comes');
  await fit.evaluate((style, text) => (style.textContent = text), FIT);
  compare(long, await look(page), 'the bar goes');
  await fit.evaluate((style) => style.remove());
  expect(faults.length === 0, faults.join('; '));
}

const CASES = {};
for (const tab of TABS) {
  CASES[tab] = async (it, width) => {
    await it.page.locator(`#manage-tab-${tab}`).click();
    await it.page.locator(`#manage-panel-${tab}`).waitFor();
    await rests(it.page);
    await holds(it, tab, width);
  };
}
for (const [name, [tab, row, form]] of Object.entries(FORMS)) {
  CASES[name] = async (it, width) => {
    await it.page.locator(`#manage-tab-${tab}`).click();
    await it.page.locator(row).click();
    await it.page.locator(form).waitFor();
    await rests(it.page);
    await holds(it, name, width);
  };
}
CASES['channels, #music open with a line'] = async (it, width) => {
  const { page, at } = it;
  await page.locator('#manage-tab-channels').click();
  await page.locator('#channel-open-music').click();
  await page.locator('#channel-name').fill('tunes');
  at.refuse = 9;
  const edges = () => page.evaluate(() => ['#channel-form', '#channel-name', '#channel-save', '#channel-cancel', '#manage-channels'].flatMap((id) => { const { left, right } = document.querySelector(id).getBoundingClientRect(); return [left, right]; }).join(' '));
  const before = await edges();
  await page.locator('#channel-save').click();
  await page.locator('#group-manage').getByText('not allowed').first().waitFor();
  const after = await edges();
  expect(before === after, `the line comes: ${before}, then ${after}`);
  await holds(it, 'channels, #music open with a line', width);
};

const LIST = ':has(> #manage-tabs)';
const list = (page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((next) => requestAnimationFrame(next));
    const tabs = document.querySelector('#manage-tabs');
    const pane = tabs.parentElement;
    const wide = pane.offsetWidth - pane.clientWidth;
    const end = pane.getBoundingClientRect().right - wide;
    const parts = [...pane.querySelectorAll('*')].map((el) => [el, el.getBoundingClientRect()]);
    return {
      bar: pane.scrollHeight > pane.clientHeight,
      wide,
      tabs: tabs.querySelectorAll('[role="tab"]').length,
      beside: parseFloat(getComputedStyle(tabs).paddingRight),
      down: pane.scrollTop,
      aside: pane.scrollLeft,
      cut: Math.max(0, ...[...pane.querySelectorAll('button')].map((el) => el.getBoundingClientRect().right - end)),
      parts: parts.map(([el, box], i) => [`${el.id || el.tagName.toLowerCase()} ${i}`, box.left, box.right])
    };
  });
const LISTS = {
  'the list of tabs, bubble': { shape: 'bubble' },
  'the list of tabs, soft': { shape: 'soft' },
  'the list of tabs, block': { shape: 'block' },
  'the list of tabs, text size 80': { size: 80 },
  'the list of tabs, text size 125': { size: 125 },
  'the list of tabs, scrolled down before the window gets low': { scrolled: true },
  'the list of tabs, a bar of 15 px': { bar: 15 },
  'the list of tabs, a bar of 15 px at text size 80': { bar: 15, size: 80 }
};
for (const [name, { size = 100, scrolled, bar = 6 }] of Object.entries(LISTS)) {
  CASES[name] = async ({ page, engine }, width) => {
    if (bar !== 6) await page.addStyleTag({ content: `${LIST}::-webkit-scrollbar { width: ${bar}px; }` });
    const none = await page.addStyleTag({ content: `${LIST} { overflow: hidden !important; }` });
    const free = await list(page);
    await none.evaluate((style) => style.remove());
    expect(free.wide === 0, `the list has a bar of ${free.wide} px when it cannot scroll`);
    expect(free.tabs === TABS.length, `the list has ${free.tabs} tabs`);
    const faults = [];
    const compare = (now, what) => {
      const [by, which] = moved(free, now);
      const given = Math.max(0, now.wide - now.beside);
      if (PRINT) console.log(`| ${engine} | ${name} | ${width} | ${what} | bar ${now.bar ? 'yes' : 'no'}, ${now.wide} px | moved ${by.toFixed(2)} px | covered ${now.cut.toFixed(2)} px | down ${now.down} px |`);
      if (by > given + STILL_PX) faults.push(`${what}: ${which}`);
      if (now.cut > STILL_PX) faults.push(`${what}: the bar covers ${now.cut} px of a tab`);
      if (now.aside !== 0) faults.push(`${what}: the list went ${now.aside} px aside`);
    };
    const high = await list(page);
    expect(high.bar === size > 100, `the list has ${high.bar ? 'a' : 'no'} bar at ${HIGH} high`);
    compare(high, `${HIGH} high`);
    for (const height of scrolled ? LOW.slice(1) : LOW) {
      await page.setViewportSize({ width, height });
      const low = await list(page);
      if (height === LOW.at(-1)) expect(low.bar, `the list has no bar at ${height} high`);
      if (low.bar) expect(low.wide === bar, `the bar is ${low.wide} px wide`);
      if (scrolled) expect(low.down > 0 || height !== LOW.at(-1), 'the list is not scrolled down');
      compare(low, `${height} high`);
      if (scrolled) await page.locator(LIST).evaluate((pane) => pane.scrollTo(0, pane.scrollHeight));
    }
    if (!scrolled) {
      await page.locator('#manage-tab-about').focus();
      await page.keyboard.press('End');
      await page.keyboard.press('Tab');
      await page.locator('#room-delete-ask').focus();
      compare(await list(page), 'the last button has the focus');
    }
    await page.setViewportSize({ width, height: HIGH });
    compare(await list(page), `back to ${HIGH} high`);
    expect(faults.length === 0, faults.join('; '));
  };
}

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch(OPEN[engine]);
    try {
      const jobs = Object.entries(CASES)
        .filter(([name]) => ONLY.test(name))
        .flatMap(([name, run]) => WIDTHS.map((width) => [name, width, run]));
      if (!jobs.length) failed += 1;
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, width, run] = job;
            let it;
            try {
              it = { ...(await open(browser, width, LISTS[name])), engine };
              await run(it, width);
              console.log(`PASS  ${engine}-${width}: ${name}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${engine}-${width}: ${name}: ${e.message.split('\n')[0]}`);
            } finally {
              await it?.context.close();
            }
          }
        })
      );
    } finally {
      await browser.close();
    }
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
