const browsers = require('./browser');
const { startFake } = require('./monitor-fake');

const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const METRICS = '/api/monitor/metrics';
const ZONES = ['outer shell side', 'board 1', 'board 2', 'zone_a', 'wireless_1', 'nvme', 'chipset_north'];
const BLUE = [79, 139, 255];
const HOLE = [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71];
const AWAY = [120, 140];
const SETTLE = 450;

let FAKE = null;
const expect = (cond, what) => { if (!cond) throw new Error(what); };
const near = (a, b, by) => Math.abs(a - b) <= by;

const packageAt = (ts) => 50 + ((ts / 15) % 8) * 0.5;
let zero = {};
function warm(out) {
  const all = out.t;
  zero[out.range] ??= all[0];
  const nth = (ts) => (ts - zero[out.range]) / out.bucket_secs;
  const gone = (k) => out.range === '1h' && k >= AWAY[0] && k < AWAY[1];
  const keep = all.map((_, k) => k).filter((k) => !gone(nth(all[k])));
  const pick = (v) => keep.map((k) => v[k]);
  const by = (fn) => pick(all.map((ts) => fn(nth(ts), ts)));
  out.t = pick(all);
  for (const k of Object.keys(out.host)) out.host[k] = pick(out.host[k]);
  for (const c of Object.values(out.containers)) for (const k of Object.keys(c)) c[k] = pick(c[k]);
  out.host.cpu_temp = by((k, ts) => (HOLE.includes(k) ? null : packageAt(ts)));
  out.host.core_temp = by((_, ts) => packageAt(ts) + 3.25);
  out.host.throttled = by((k) => (k % 50 === 7 ? 1 : 0));
  out.zones = Object.fromEntries(ZONES.map((name, i) => [name, by((k) => 30 + i * 2 + (k % 5) * 0.1)]));
  for (const [name, at] of [['net_ms', 8], ['rtt_ms', 16], ['server_ms', 3]]) out.host[name] = by((k) => at + (k % 6) * 0.2);
  out.host.cpu_mhz = by((k) => 1800 + (k % 9) * 100);
  out.latest.host.sensors = { cpu_temp: 54, core_temp: 57, cpu_mhz: 1900, cpu_mhz_max: 4000, throttles: 3, fans: [], zones: [] };
  out.latest.link = { rtt_ms: 16, server_ms: 3, lag_ms: 900 };
  return out;
}

async function open(browser, hash = '', opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
  const away = [];
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.protocol === 'data:' || u.host === `127.0.0.1:${FAKE.port}`) return route.fallback();
    away.push(u.origin);
    return route.abort();
  });
  await context.addInitScript(() => {
    window.__drawn = { big: 0, small: 0 };
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function counted(...a) {
      window.__drawn[this.canvas.id === 'big-plot' ? 'big' : 'small'] += 1;
      return clear.apply(this, a);
    };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${FAKE.url}/${hash}`, { waitUntil: 'domcontentloaded' });
  return { context, page, errors, away };
}

const frames = (page, n = 2) => page.evaluate((k) => new Promise((done) => {
  const step = (i) => (i ? requestAnimationFrame(() => step(i - 1)) : done());
  step(k);
}), n);

const tile = (name) => `.charts .tile.press:has(.label:text-is("${name}")) canvas`;
const isOpen = (page) => page.$eval('#big', (d) => d.open);

async function ready(page, name = 'temp') {
  await page.waitForSelector(tile(name), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.charts .tile').length > 8, null, { timeout: 20000 });
  await frames(page, 3);
}

async function press(page, name = 'temp') {
  await page.click(tile(name));
  await page.waitForSelector('#big[open]');
  await frames(page);
}

const read = (page) => page.evaluate(() => {
  const plot = document.getElementById('big-plot');
  return {
    time: document.getElementById('big-time').textContent,
    part: document.getElementById('big-part').textContent,
    now: Number(plot.getAttribute('aria-valuenow')),
    max: Number(plot.getAttribute('aria-valuemax')),
    all: !document.getElementById('big-all').disabled,
    lines: Object.fromEntries([...document.querySelectorAll('#big-lines .bgl')].map((b) => [b.querySelector('span').textContent, b.querySelector('b').textContent])),
  };
});

const plotBox = (page) => page.$eval('#big-plot', (c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });

const inkAt = (page, rgb, from = 0, to = 1) => page.evaluate(([c, a, b]) => {
  const plot = document.getElementById('big-plot');
  const x0 = Math.floor(plot.width * a), w = Math.max(1, Math.floor(plot.width * (b - a)));
  const d = plot.getContext('2d').getImageData(x0, 0, w, plot.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && Math.abs(d[i] - c[0]) < 12 && Math.abs(d[i + 1] - c[1]) < 12 && Math.abs(d[i + 2] - c[2]) < 12) n += 1;
  return n;
}, [rgb, from, to]);

const sidePicture = (page) => page.evaluate(() => {
  const plot = document.getElementById('big-plot');
  return [...plot.getContext('2d').getImageData(0, 0, 30 * (window.devicePixelRatio || 1), plot.height).data].join(',');
});

async function focusedChart(page) {
  return page.evaluate(() => { const a = document.activeElement; const t = a && a.tagName === 'CANVAS' && a.closest('.tile'); return t ? t.querySelector('.label').textContent : a ? a.id || a.tagName : ''; });
}

async function opensAndCloses(page) {
  await ready(page);
  const names = await page.$$eval('.charts .tile.press .label', (xs) => xs.map((x) => x.textContent));
  expect(names.length === 10, `only ${names.join(', ')}`);
  for (const name of names) {
    expect(await page.$eval(tile(name), (c) => getComputedStyle(c).cursor) === 'pointer', `${name} does not say it can be pressed`);
    await press(page, name);
    const got = await page.evaluate(() => { const r = document.getElementById('big').getBoundingClientRect(); return { name: document.getElementById('big-name').firstChild.data, w: r.width / innerWidth, h: r.height / innerHeight, lines: document.querySelectorAll('#big-lines .bgl').length, shadow: getComputedStyle(document.getElementById('big')).boxShadow }; });
    expect(got.name === name && got.lines > 0, `${name} opened ${JSON.stringify(got)}`);
    expect(near(got.w, 0.9, 0.005) && near(got.h, 0.9, 0.005) && got.shadow === 'none', `${name}: ${JSON.stringify(got)}`);
    await page.keyboard.press('Escape');
    expect(!(await isOpen(page)), `Escape leaves ${name} open`);
    expect(await focusedChart(page) === name, `after ${name} the focus is on ${await focusedChart(page)}`);
  }
  await press(page);
  await page.click('#big-x');
  expect(!(await isOpen(page)) && await focusedChart(page) === 'temp', 'the close button');
  await press(page);
  await page.waitForTimeout(450);
  const r = await plotBox(page);
  await page.mouse.move(r.x + 200, r.y + 100);
  await page.mouse.down();
  await page.mouse.move(10, 300, { steps: 4 });
  await page.mouse.up();
  expect(await isOpen(page), 'a drag that ends on the dark part closes it');
  await page.mouse.click(10, 300);
  expect(!(await isOpen(page)) && await focusedChart(page) === 'temp', 'a press on the dark part');
  await page.focus(tile('load'));
  await page.keyboard.press('Enter');
  await frames(page);
  expect(await isOpen(page) && await page.$eval('#big-name', (h) => h.firstChild.data) === 'load', 'Enter does not open the chart');
  await page.keyboard.press('Escape');
  return `${names.length} tiles open at 90%, Escape, the button and the dark part close, focus returns`;
}

async function tinyChartsStay(page) {
  await page.waitForSelector('.ctrs tr.ctr canvas', { timeout: 20000 });
  await page.waitForSelector('.cstack .tile.press canvas');
  const row = page.locator('.ctrs tr.ctr').nth(3);
  const name = await row.getAttribute('data-id');
  expect(!(await row.locator('canvas').first().getAttribute('tabindex')), 'a tiny chart takes the focus');
  await row.locator('canvas').first().click();
  await frames(page);
  expect(!(await isOpen(page)), 'a tiny chart opens the window');
  expect(await page.$$eval('.ctrs tr.ctr.on', (xs) => xs.map((x) => x.dataset.id).join()) === name, 'a press on a tiny chart no longer picks its row');
  await page.click('.cstack .tile.press:has(.label:text-is("memory")) canvas');
  await frames(page);
  expect(await isOpen(page), 'the big chart of a container does not open');
  const got = await read(page);
  expect(/^\d+\.\d+ MiB$/.test(got.lines.memory), `memory reads ${got.lines.memory}`);
  expect(await page.$eval('#big-name', (h) => h.textContent) === `memory${name.split('/').reverse().join(' · ')}`, `it is named ${await page.$eval('#big-name', (h) => h.textContent)}`);
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForSelector('.cstack .tile.press canvas');
  await page.waitForTimeout(600);
  await page.click('.cstack .tile.press:has(.label:text-is("memory")) canvas');
  await frames(page);
  const who = await page.$eval('#big-name', (h) => h.textContent);
  FAKE.newSample('metrics', { container: 'hub/agent', cpu: 95 });
  await FAKE.after(METRICS, 4, 40000);
  await page.waitForTimeout(300);
  await frames(page);
  expect(await page.$eval('#big-name', (h) => h.textContent) === who && await isOpen(page), `a busier container took the place of ${who}`);
  expect(!/hub.*agent|agent.*hub/.test(who) && (await read(page)).time !== got.time, 'the new point did not come in');
  await page.keyboard.press('Escape');
  return 'tiny charts pick their row, the charts beside the table open';
}

async function readsExactly(page) {
  await ready(page);
  await press(page);
  const rest = await read(page);
  expect(/latest$/.test(rest.time) && rest.now === rest.max, `at rest it reads ${rest.time}`);
  const r = await plotBox(page);
  const places = () => page.$$eval('#big-lines .bgl, #big-lines .bgl b, #big-time', (xs) => xs.map((x) => { const q = x.getBoundingClientRect(); return [q.x, q.y, x.matches('.bgl, b') ? q.width : 0].map(Math.round).join(); }).join('|'));
  const first = await places();
  let blank = 0, marked = 0, last = -1;
  for (let k = 0; k <= 60; k += 1) {
    await page.mouse.move(r.x + 50 + ((r.w - 60) * k) / 60, r.y + 120 + (k % 7));
    await frames(page, 1);
    const got = await read(page);
    expect(got.now >= last, `the line went back from ${last} to ${got.now}`);
    last = got.now;
    expect(/\d:\d\d:\d\d/.test(got.time), `no seconds in ${got.time}`);
    const secs = Number(got.time.match(/:(\d\d)\D*$/)[1]) + 60 * Number(got.time.match(/:(\d\d):/)[1]);
    const want = packageAt(secs);
    if (got.lines.package === '—') blank += 1;
    else expect(got.lines.package === `${want.toFixed(1)}°C`, `${got.time} reads ${got.lines.package}, it is ${want}`);
    expect(got.lines['hottest core'] === `${(want + 3.25).toFixed(1)}°C`, `hottest core reads ${got.lines['hottest core']} at ${got.time}`);
    if (got.lines.throttled === 'yes') marked += 1;
    else expect(got.lines.throttled === 'no', `throttled reads ${got.lines.throttled}`);
    expect(await places() === first, `the values moved at ${got.time}`);
  }
  expect(blank > 0, 'no moment without a number was read');
  const cut = await page.$$eval('#big-lines .bgl, #big-lines .bgl *', (xs) => xs.filter((x) => x.scrollWidth > x.clientWidth + 1 && x.clientWidth).map((x) => x.textContent));
  expect(!cut.length, `cut off: ${cut.join(', ')}`);
  const names = Object.keys((await read(page)).lines);
  expect(names.length === ZONES.length + 3, names.join());
  await page.keyboard.press('Home');
  for (let k = 0; k < 7; k += 1) await page.keyboard.press('ArrowRight');
  await frames(page);
  expect((await read(page)).lines.throttled === 'yes', 'a marked moment does not say so');
  await page.mouse.move(r.x + 300, r.y - 30);
  await frames(page);
  expect(/latest$/.test((await read(page)).time), 'the line stays when the mouse leaves');
  return `61 places read right, ${blank} without a number, ${marked} marked on the way, nothing moves or is cut`;
}

async function gapsStay(page) {
  await ready(page);
  await press(page);
  const box = await plotBox(page);
  const x = async (k) => {
    await page.keyboard.press('Home');
    for (let i = 0; i < Math.floor(k / 10); i += 1) await page.keyboard.press('Shift+ArrowRight');
    for (let i = 0; i < k % 10; i += 1) await page.keyboard.press('ArrowRight');
    await frames(page);
    return page.evaluate(() => {
      const plot = document.getElementById('big-plot');
      const d = plot.getContext('2d').getImageData(0, 2, plot.width, 1).data;
      for (let i = 0; i < plot.width; i += 1) if (d[i * 4 + 3] > 200 && near(d[i * 4], 154) && near(d[i * 4 + 1], 163)) return i / plot.width;
      function near(a, b) { return Math.abs(a - b) < 6; }
      return -1;
    });
  };
  const a = await x(60), b = await x(71);
  expect(a > 0 && b > a, `the line was not found: ${a} ${b}`);
  expect((await read(page)).lines.package === '—', 'an unmeasured point has a number');
  const c = await x(119), d = await x(120);
  await page.click('#big-lines [data-line="hottest core"]');
  for (const z of ZONES) await page.click(`#big-lines [data-line="${z}"]`);
  await page.mouse.move(box.x + 10, box.y - 20);
  await page.evaluate(() => document.getElementById('big-plot').focus());
  await frames(page);
  expect(await inkAt(page, BLUE, a + 0.002, b - 0.002) === 0, 'a line is drawn over moments without a number');
  expect(d - c > 0.05, `the hole in the times is ${d - c} wide`);
  expect(await inkAt(page, BLUE, c + 0.004, d - 0.004) === 0, 'a line is drawn over a hole in the times');
  expect(await inkAt(page, BLUE) > 300, 'the line is gone everywhere');
  return 'no line over missing numbers or missing times';
}

async function zooms(page) {
  await ready(page);
  await press(page);
  const r = await plotBox(page);
  const at = { x: r.x + r.w * 0.3, y: r.y + 150 };
  await page.mouse.move(at.x, at.y);
  await frames(page);
  const before = await read(page);
  expect(before.part === 'last hour' && !before.all, `it opens on ${before.part}`);
  const drawn = await page.evaluate(() => window.__drawn.big);
  for (let k = 0; k < 40; k += 1) await page.mouse.wheel(0, -100);
  await page.waitForTimeout(100);
  await frames(page);
  const deep = await read(page);
  expect(near(deep.now, before.now, 1), `zooming moved the point under the mouse from ${before.now} to ${deep.now}`);
  expect(/\d:\d\d.* – \d+:\d\d/.test(deep.part) && deep.all, `zoomed in it says ${deep.part}`);
  expect(await page.evaluate(() => window.__drawn.big) > drawn, 'nothing was drawn');
  const seen = new Map();
  for (let x = at.x - 200; x <= at.x + 200; x += 2) {
    await page.mouse.move(x, at.y);
    await frames(page, 1);
    const k = (await read(page)).now;
    seen.set(k, (seen.get(k) || 0) + 2);
  }
  const keys = [...seen.keys()];
  const widths = [...seen.values()].slice(1, -1);
  expect(keys.every((k, i) => !i || k === keys[i - 1] + 1), `points were jumped over: ${keys.join()}`);
  expect(Math.min(...widths) >= 40, `a point has only ${Math.min(...widths)} px`);
  await page.mouse.move(at.x, at.y);
  await frames(page);
  const mid = await read(page);
  await page.mouse.down();
  await page.mouse.move(at.x + 300, at.y, { steps: 6 });
  await page.mouse.up();
  await frames(page);
  const dragged = await read(page);
  expect(dragged.part !== mid.part && near(dragged.now, mid.now, 1), `dragging: ${mid.part} ${mid.now} to ${dragged.part} ${dragged.now}`);
  await page.waitForTimeout(250);
  for (let k = 0; k < 5; k += 1) await page.mouse.wheel(60, 0);
  await page.waitForTimeout(100);
  await frames(page);
  const slid = await read(page);
  expect(slid.part !== dragged.part && slid.now > dragged.now, `scrolling sideways: ${dragged.part} to ${slid.part}`);
  await page.mouse.dblclick(at.x + 300, at.y);
  await frames(page);
  const whole = await read(page);
  expect(whole.part === 'last hour' && !whole.all, `a double press leaves ${whole.part}`);
  await page.waitForTimeout(250);
  for (let k = 0; k < 4; k += 1) await page.mouse.wheel(0, -100);
  await page.waitForTimeout(250);
  await frames(page);
  expect((await read(page)).all, 'the second zoom did nothing');
  await page.click('#big-all');
  await frames(page);
  expect((await read(page)).part === 'last hour', 'show all does not show all');
  await page.mouse.move(at.x, at.y);
  for (let k = 0; k < 4; k += 1) await page.mouse.wheel(0, -100);
  await page.waitForTimeout(100);
  for (let k = 0; k < 8; k += 1) await page.mouse.wheel(0, 100);
  await page.waitForTimeout(100);
  await frames(page);
  expect((await read(page)).part === 'last hour', 'scrolling out does not reach the whole range');
  return `down to ${Math.min(...widths)} px a point, ${deep.part}; drag, sideways, double press, show all`;
}

async function steps(page) {
  await ready(page);
  await press(page);
  const at = async (key) => { await page.keyboard.press(key); await frames(page); return (await read(page)).now; };
  const max = (await read(page)).max;
  expect(await at('ArrowLeft') === max - 1, 'left from the newest');
  expect(await at('Shift+ArrowLeft') === max - 11, 'shift left');
  expect(await at('ArrowRight') === max - 10, 'right');
  expect(await at('Shift+ArrowRight') === max, 'shift right');
  expect(await at('ArrowRight') === max, 'right at the end');
  expect(await at('Home') === 0, 'home');
  expect(await at('ArrowLeft') === 0, 'left at the start');
  expect(await at('End') === max, 'end');
  const r = await plotBox(page);
  await page.mouse.move(r.x + r.w * 0.5, r.y + 100);
  for (let k = 0; k < 30; k += 1) await page.mouse.wheel(0, -100);
  await page.waitForTimeout(100);
  await frames(page);
  const mid = (await read(page)).part;
  expect(await at('Home') === 0, 'home when zoomed');
  const start = (await read(page)).part;
  expect(start !== mid, 'the view does not follow the line');
  for (let k = 0; k < 5; k += 1) await at('Shift+ArrowRight');
  const on = await read(page);
  expect(on.now === 50 && on.part !== start, `the view stayed on ${on.part} at ${on.now}`);
  expect(await page.$eval('#big-plot', (c) => /package \d/.test(c.getAttribute('aria-valuetext'))), 'the values are not said');
  return `one, ten, first and last of ${max + 1}; the view follows`;
}

async function legend(page) {
  await ready(page);
  await press(page);
  await page.waitForTimeout(SETTLE);
  const many = await sidePicture(page);
  expect(await inkAt(page, BLUE) > 300, 'package is not drawn');
  await page.click('#big-lines [data-line="package"]');
  await frames(page);
  expect(await inkAt(page, BLUE) === 0, 'a hidden line is still drawn');
  expect(await page.$eval('#big-lines [data-line="package"]', (b) => b.getAttribute('aria-pressed')) === 'false', 'the button does not say so');
  await page.waitForTimeout(SETTLE);
  await page.click('#big-lines [data-line="package"]');
  for (const z of ['hottest core', ...ZONES]) await page.click(`#big-lines [data-line="${z}"]`);
  await frames(page);
  expect(await inkAt(page, BLUE) > 300, 'the line that is left is not drawn');
  expect(await sidePicture(page) !== many, 'the scale does not follow the lines shown');
  await page.focus('#big-lines [data-line="package"]');
  await page.keyboard.press('ArrowLeft');
  await frames(page);
  const got = await read(page);
  expect(got.now === got.max - 1 && await isOpen(page), 'the arrows stop working on a name');
  const red = [248, 81, 73];
  expect(await inkAt(page, red) > 20, 'the red marks are gone');
  await page.click('#big-lines .bgl:has-text("throttled")');
  await frames(page);
  expect(await inkAt(page, red) === 0, 'the red marks cannot be hidden');
  return 'a press hides and shows, the scale follows';
}

const lit = (page) => page.$$eval('#big-lines [data-line]', (xs) => xs.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.querySelector('span').textContent).join());
const middle = (page, line) => page.$eval(`#big-lines [data-line="${line}"]`, (b) => { const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });

async function onlyOne(page) {
  await ready(page);
  await press(page);
  await page.waitForTimeout(SETTLE);
  const every = await lit(page);
  const count = every.split(',').length;
  expect(count === ZONES.length + 3, `it starts with ${every}`);
  const r = await plotBox(page);
  await page.mouse.move(r.x + r.w * 0.4, r.y + 100);
  for (let k = 0; k < 5; k += 1) await page.mouse.wheel(0, -100);
  await page.waitForTimeout(100);
  await frames(page);
  const part = (await read(page)).part;
  expect(part !== 'last hour', 'it did not zoom');
  await page.evaluate(() => {
    window.__lit = [];
    document.getElementById('big-lines').addEventListener('click', () => window.__lit.push(document.querySelectorAll('#big-lines [aria-pressed="true"]').length));
  });
  const [x, y] = await middle(page, 'package');
  await page.mouse.move(x, y);
  await frames(page);
  const hint = () => page.$eval('#hint', (h) => ({ text: h.hidden ? '' : h.textContent, inside: !!h.closest('#big[open]') }));
  const said = await hint();
  expect(said.text === 'press to hide, double press for only this' && said.inside, `the hint: ${JSON.stringify(said)}`);
  await page.mouse.dblclick(x, y);
  await frames(page);
  expect(await lit(page) === 'package', `a double press leaves ${await lit(page)}`);
  expect((await page.evaluate(() => window.__lit)).join() === `${count - 1},1`, `after each press ${await page.evaluate(() => window.__lit)} are shown`);
  expect((await hint()).text === '' && !(await page.evaluate(() => window.getSelection().toString())), 'a press leaves the hint or selected text');
  expect(await inkAt(page, BLUE) > 100 && await inkAt(page, [188, 140, 255]) === 0 && await inkAt(page, [248, 81, 73]) === 0, 'the picture shows something else');
  expect((await read(page)).part === part, 'it moved the time');
  await page.click('#big-all');
  await frames(page);
  expect(await lit(page) === 'package' && (await read(page)).part === 'last hour', 'show all is about more than the time');
  FAKE.setSeries((out) => { const o = warm(out); o.zones.late = o.t.map(() => 41); return o; });
  await page.waitForSelector('#big-lines [data-line="late"]', { timeout: 40000 });
  await frames(page);
  expect(await lit(page) === 'package', `a line that turned up is shown: ${await lit(page)}`);
  await page.mouse.dblclick(...await middle(page, 'package'));
  await frames(page);
  const all = await lit(page);
  expect(all.split(',').length === count + 1, `the second double press leaves ${all}`);
  await page.waitForTimeout(SETTLE);
  await page.click('#big-lines [data-line="nvme"]');
  await page.waitForTimeout(SETTLE);
  expect(!(await lit(page)).includes('nvme') && (await lit(page)).split(',').length === count, 'a single press');
  await page.click('#big-lines [data-line="nvme"]');
  await frames(page);
  expect(await lit(page) === all, 'a later single press does not show it again');
  await page.click('#big-lines [data-line="zone_a"]', { modifiers: ['Shift'] });
  await frames(page);
  expect(await lit(page) === 'zone_a', `shift and a press leave ${await lit(page)}`);
  await page.focus('#big-lines [data-line="board 1"]');
  await page.keyboard.press('Shift+Enter');
  await frames(page);
  expect(await lit(page) === 'board 1', `shift and Enter leave ${await lit(page)}`);
  await page.keyboard.press('Shift+Enter');
  await frames(page);
  expect(await lit(page) === all, 'shift and Enter do not bring all back');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await frames(page);
  expect(await lit(page) === all, 'Enter twice is not hide and show');
  await page.mouse.dblclick(...await middle(page, 'package'));
  await frames(page);
  expect(await lit(page) === 'package', `a double press on all lines leaves ${await lit(page)}`);
  await page.waitForTimeout(SETTLE);
  await page.click('#big-lines [data-line="package"]');
  await frames(page);
  expect(await lit(page) === all, `one press on the only line leaves ${await lit(page) || 'no line'}`);
  await page.keyboard.press('Escape');
  await frames(page);
  expect(await page.$eval('#hint', (h) => h.hidden && h.parentElement === document.body), 'the hint stays in the closed window');
  return `${count} lines, a double press, shift and a press, shift and Enter leave one and bring all back; the time stays`;
}

async function onlyOneByTap(page) {
  await page.waitForSelector(tile('temp'), { timeout: 20000 });
  await frames(page, 3);
  await page.locator(tile('temp')).scrollIntoViewIfNeeded();
  await page.tap(tile('temp'));
  await page.waitForSelector('#big[open]');
  await page.waitForTimeout(SETTLE);
  const every = await lit(page);
  const zoom = () => page.evaluate(() => [visualViewport.scale, visualViewport.offsetLeft, visualViewport.offsetTop, scrollX, scrollY].join());
  const was = await zoom();
  expect(await page.$eval('#big-lines', (e) => getComputedStyle(e).touchAction) === 'pan-y', 'a double tap on a name may zoom the page');
  const twice = async () => {
    const [x, y] = await middle(page, 'package');
    await Promise.all([page.touchscreen.tap(x, y), page.touchscreen.tap(x, y)]);
    await frames(page);
  };
  await twice();
  expect(await lit(page) === 'package', `a double tap leaves ${await lit(page)}`);
  await page.waitForTimeout(SETTLE);
  await twice();
  expect(await lit(page) === every, `the second double tap leaves ${await lit(page)}`);
  await page.waitForTimeout(SETTLE);
  await page.tap('#big-lines [data-line="package"]');
  await frames(page);
  expect(!(await lit(page)).includes('package'), 'one tap does not hide');
  expect(await zoom() === was && await page.$eval('#hint', (h) => h.hidden), `the page moved from ${was} to ${await zoom()}, or the hint is open`);
  return 'a double tap leaves one line and brings all back, the page does not zoom';
}

async function ranges(page) {
  await ready(page);
  await press(page);
  await page.click('#big-ranges button:text-is("24h")');
  await page.waitForFunction(() => document.getElementById('big-part').textContent === 'last 24 hours' && document.getElementById('big-none').hidden && !/—/.test(document.getElementById('big-time').textContent), null, { timeout: 15000 });
  const got = await read(page);
  expect(got.max === 287, `24h has ${got.max + 1} points, 288 were sent`);
  expect(/^\w+ \d+\D+\d+:\d\d \w+ · latest$/.test(got.time), `24h reads ${got.time}`);
  expect(page.url().includes('range=24h') && await page.$eval('#ranges button[aria-pressed="true"]', (b) => b.textContent) === '24h', 'the page has another range');
  expect(await page.$eval('#big-ranges button[aria-pressed="true"]', (b) => b.textContent) === '24h', 'the button is not marked');
  FAKE.failMetrics(true);
  await page.click('#big-ranges button:text-is("7d")');
  await page.waitForFunction(() => document.getElementById('big-none').textContent === 'could not load, trying again' && !document.getElementById('big-none').hidden, null, { timeout: 15000 });
  FAKE.failMetrics(false);
  await page.waitForFunction(() => document.getElementById('big-none').hidden && document.getElementById('big-part').textContent === 'last 7 days', null, { timeout: 20000 });
  await page.keyboard.press('Escape');
  await frames(page);
  expect(await focusedChart(page) === 'temp', `after a new range the focus is on ${await focusedChart(page)}`);
  return 'the same choice as the page, a failed load says so and heals';
}

async function live(page) {
  await ready(page);
  await press(page);
  const sample = async () => {
    FAKE.newSample('metrics');
    await FAKE.after(METRICS, 1, 40000);
    await page.waitForTimeout(150);
    await frames(page);
  };
  const was = await read(page);
  await sample();
  const moved = await read(page);
  expect(moved.time !== was.time && /latest$/.test(moved.time), `a new point did not come in: ${was.time}, ${moved.time}`);
  const r = await plotBox(page);
  await page.mouse.move(r.x + r.w * 0.02 + 60, r.y + 90);
  for (let k = 0; k < 30; k += 1) await page.mouse.wheel(0, -100);
  await page.waitForTimeout(100);
  await page.keyboard.press('Home');
  await frames(page);
  const held = await read(page);
  const pic = () => page.$eval('#big-plot', (c) => c.toDataURL());
  const shot = await pic();
  await sample();
  await sample();
  const still = await read(page);
  expect(still.time === held.time && still.part === held.part && JSON.stringify(still.lines) === JSON.stringify(held.lines), `held at ${held.time} in ${held.part}, now ${still.time} in ${still.part}`);
  expect(await pic() === shot, 'the held picture changed');
  expect(still.max === held.max + 2, `it has ${still.max + 1} points, ${held.max + 3} were kept`);
  await page.keyboard.press('End');
  await frames(page);
  const end = await read(page);
  expect(end.now === end.max && end.time !== was.time, 'End does not reach the new point');
  await page.keyboard.press('Escape');
  await frames(page);
  expect(await focusedChart(page) === 'temp', `the focus is on ${await focusedChart(page)}`);
  await sample();
  expect(await focusedChart(page) === 'temp', `a new point takes the focus to ${await focusedChart(page)}`);
  return 'points come in at rest, a held point and view stay, the focus survives';
}

async function costsNothing(page) {
  await ready(page);
  const big = () => page.evaluate(() => window.__drawn.big);
  await page.waitForTimeout(6000);
  expect(await big() === 0, 'it draws before it was opened');
  await press(page);
  const r = await plotBox(page);
  await page.mouse.move(r.x + 300, r.y + 100);
  await frames(page);
  const start = await big();
  const polls = FAKE.after('/api/monitor', 2, 30000);
  await polls;
  await page.waitForTimeout(300);
  expect(await big() - start <= 1, `${await big() - start} pictures while nothing changed`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  const end = await big();
  FAKE.newSample('metrics');
  await FAKE.after(METRICS, 1, 40000);
  await page.mouse.move(r.x + 200, r.y + 120);
  await page.waitForTimeout(300);
  expect(await big() === end, 'it draws while it is closed');
  expect(await page.$eval('#big-plot', (c) => c.width) === 0, 'the closed window keeps its picture');
  return 'no picture without a change, none while closed';
}

async function drawer(page) {
  await page.waitForSelector('#main tr[data-id], #main tbody tr', { timeout: 20000 });
  await page.click('tr:has-text("/api/users/{name}")');
  await page.waitForSelector('.drawer.on .tile.press canvas');
  await page.waitForTimeout(400);
  const names = await page.$$eval('.drawer.on .tile.press .label', (xs) => xs.map((x) => x.textContent));
  for (const name of names) {
    await page.click(`.drawer.on .tile.press:has(.label:text-is("${name}")) canvas`);
    await frames(page);
    expect(await isOpen(page) && await page.$eval('#big-name', (h) => h.firstChild.data) === name, `${name} does not open`);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    expect(!(await isOpen(page)) && await page.$('.drawer.on'), `Escape on ${name} closes the drawer too`);
  }
  await page.click('.drawer.on .tile.press canvas >> nth=0');
  await frames(page);
  const got = await read(page);
  expect(/^\d+(\.\d+)?$/.test(got.lines.count), `the count reads ${got.lines.count}`);
  await page.click('#big-ranges button:text-is("24h")');
  await page.waitForFunction(() => /15 minutes/.test(document.getElementById('big-name').textContent), null, { timeout: 15000 });
  expect((await read(page)).max === 95, 'the drawer chart does not follow the range');
  await page.goBack().catch(() => {});
  return `${names.length} charts of a call open, the drawer stays`;
}

async function phone(page, engine, context) {
  await page.waitForSelector(tile('temp'), { timeout: 20000 });
  await frames(page, 3);
  await page.locator(tile('temp')).scrollIntoViewIfNeeded();
  await page.tap(tile('temp'));
  await page.waitForSelector('#big[open]');
  await frames(page);
  const fit = await page.evaluate(() => {
    const d = document.getElementById('big'), r = d.getBoundingClientRect();
    return { box: [r.x, r.y, r.width - innerWidth, r.height - innerHeight].map(Math.round).join(), wide: d.scrollWidth - d.clientWidth, plot: document.getElementById('big-plot').clientHeight, small: [...d.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 42).length, cut: [...d.querySelectorAll('.bgl b, .bgl span, #big-time, #big-part')].filter((x) => x.scrollWidth > x.clientWidth + 1 && x.clientWidth).map((x) => x.textContent) };
  });
  expect(fit.box === '0,0,0,0' && fit.wide <= 0 && fit.plot > 200 && !fit.small && !fit.cut.length, JSON.stringify(fit));
  const r = await plotBox(page);
  let touch;
  if (engine === 'chromium') {
    const cdp = await context.newCDPSession(page);
    touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type: `touch${type}`, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  } else {
    let down = [];
    await page.evaluate(() => { Element.prototype.setPointerCapture = () => {}; });
    const send = (type, id, [x, y]) => page.evaluate(([t, i, cx, cy]) => document.getElementById('big-plot').dispatchEvent(new PointerEvent(t, { pointerId: 40 + i, pointerType: 'touch', clientX: cx, clientY: cy, bubbles: true, cancelable: true })), [type, id, x, y]);
    touch = async (type, pts) => {
      if (type === 'Start') { for (let i = down.length; i < pts.length; i += 1) await send('pointerdown', i, pts[i]); down = pts; }
      if (type === 'Move') { for (let i = 0; i < pts.length; i += 1) await send('pointermove', i, pts[i]); down = pts; }
      if (type === 'End') { for (let i = down.length - 1; i >= pts.length; i -= 1) await send('pointerup', i, down[i]); down = pts; }
    };
  }
  const y = r.y + r.h / 2;
  const back = () => page.$$eval('.hcharts, html, body', (xs) => xs.map((x) => x.scrollTop).join());
  const behind = await back();
  await touch('Start', [[r.x + 100, y]]);
  await frames(page);
  const a = await read(page);
  for (let k = 1; k <= 10; k += 1) await touch('Move', [[r.x + 100 + k * 15, y + k * 6]]);
  await frames(page);
  const b = await read(page);
  await touch('End', []);
  await frames(page);
  expect(b.now > a.now && (await read(page)).now === b.now && !/latest/.test(b.time), `a finger moved from ${a.now} to ${b.now}, then ${(await read(page)).now}`);
  await touch('Start', [[r.x + 170, y]]);
  await touch('Start', [[r.x + 170, y], [r.x + 210, y]]);
  for (let k = 1; k <= 10; k += 1) await touch('Move', [[r.x + 170 - k * 10, y], [r.x + 210 + k * 10, y]]);
  await frames(page);
  const z = await read(page);
  await touch('End', []);
  expect(z.all && z.part !== 'last hour', `two fingers leave ${z.part}`);
  expect(await back() === behind, 'the page behind scrolled');
  await page.waitForTimeout(400);
  for (let k = 0; k < 2; k += 1) { await touch('Start', [[r.x + 180, y]]); await touch('End', []); }
  await frames(page);
  expect((await read(page)).part === 'last hour', 'a double tap does not show the whole range');
  await page.tap('#big-x');
  expect(!(await isOpen(page)), 'the close button');
  return `fills the screen, a finger reads, two fingers zoom to ${z.part}, a double tap shows all`;
}

const CASES = [
  ['opensAndCloses', opensAndCloses],
  ['tinyChartsStay', tinyChartsStay, { hash: '#tab=containers&view=table' }],
  ['readsExactly', readsExactly],
  ['gapsStay', gapsStay],
  ['zooms', zooms],
  ['steps', steps],
  ['legend', legend],
  ['onlyOne', onlyOne],
  ['onlyOneByTap', onlyOneByTap, { opts: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } }],
  ['ranges', ranges],
  ['live', live],
  ['costsNothing', costsNothing],
  ['drawer', drawer, { hash: '#tab=endpoints' }],
  ['phone', phone, { opts: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } }],
];

async function main() {
  FAKE = await startFake();
  let bad = 0;
  try {
    for (const engine of ENGINES) {
      const browser = await browsers[engine].launch();
      try {
        for (const [name, fn, { hash = '', opts = {} } = {}] of CASES) {
          if (ONLY.length && !ONLY.includes(name)) continue;
          FAKE.reset();
          zero = {};
          FAKE.setSeries(warm);
          const { context, page, errors, away } = await open(browser, hash, opts);
          try {
            const said = await fn(page, engine, context);
            const wrong = errors.filter((e) => name !== 'ranges' || !/500/.test(e));
            expect(!wrong.length, `page errors: ${wrong.join(' | ')}`);
            expect(!away.length, `asked ${away.join(', ')}`);
            console.log(`PASS  ${engine} ${name}: ${said}`);
          } catch (e) {
            bad += 1;
            console.log(`FAIL  ${engine} ${name}: ${process.env.FULL ? e.stack : e.message.split('\n')[0]}`);
          } finally {
            await context.close();
          }
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    await FAKE.close();
  }
  if (bad) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
