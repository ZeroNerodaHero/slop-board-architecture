const crypto = require('crypto');
const { fullChromium: chromium, webkit } = require('./browser');
const { startFake } = require('./monitor-fake');

const old = require('./monitor-page');

const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

let FAKE = null;
const aborted = [];

function guardBrowser(browser) {
  const make = browser.newContext.bind(browser);
  browser.newContext = async (opts = {}) => {
    const context = await make(opts);
    await context.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.protocol === 'data:' || u.protocol === 'blob:' || u.host === `127.0.0.1:${FAKE.port}`) return route.fallback();
      aborted.push(`${route.request().method()} ${u.origin}${u.pathname}`);
      return route.abort();
    });
    return context;
  };
  return browser;
}

async function open(browser, hash = '', opts = {}) {
  const context = await old.signedIn(browser, FAKE.url, { viewport: { width: 1280, height: 800 }, ...opts });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${FAKE.url}/${hash}`, { waitUntil: 'domcontentloaded' });
  return { context, page, errors };
}

const frames = (page, n = 2) => page.evaluate((k) => new Promise((done) => {
  const step = (i) => (i ? requestAnimationFrame(() => step(i - 1)) : done());
  step(k);
}), n);

async function polls(page, route, n, ms) {
  await FAKE.after(route, n, ms || 30000 + n * 31000);
  await page.waitForTimeout(60);
  await frames(page);
}

const OLD = ['machineRowAndSidebar', 'architectureEveryMachine', 'deploysTab', 'deploysThousand', 'cardsStayFixed', 'sensorsPanel', 'hoverLightsEvents', 'archZoomPan', 'pageSurvivesOddAnswers', 'modTab'];

const OLD_SETUP = { architectureEveryMachine: { replicas: false }, archZoomPan: { machines: 2 } };

const RANGES_EVERY = { '1h': 15000, '24h': 60000, '7d': 300000 };
const SUB = { childList: true, characterData: true, subtree: true };
const KIDS = { childList: true, subtree: true };

async function help(page) {
  await page.evaluate(() => {
    if (window.__watch) return;
    window.__m = {};
    window.__watch = (key, sel, cfg) => {
      const els = [...document.querySelectorAll(sel)];
      const rec = { n: 0, batches: 0, what: [], els: els.length };
      window.__m[key] = rec;
      const mo = new MutationObserver((ms) => {
        let hit = 0;
        for (const m of ms) {
          if (m.type === 'attributes') continue;
          const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
          if (t && t.closest && t.closest('.age[data-at]')) continue;
          hit += 1;
          if (rec.what.length < 4) rec.what.push(`${m.type} in ${t ? `${t.tagName.toLowerCase()}.${String(t.className).split(' ').join('.')}` : '?'}`);
        }
        if (hit) { rec.n += hit; rec.batches += 1; }
      });
      for (const e of els) mo.observe(e, cfg);
      return els.length;
    };
    window.__read = (key) => { const r = window.__m[key]; return r ? { n: r.n, batches: r.batches, what: r.what, els: r.els } : null; };
  });
}
const watch = (page, key, sel, cfg) => page.evaluate(([k, s, c]) => window.__watch(k, s, c), [key, sel, cfg]);
const read = (page, key) => page.evaluate((k) => window.__read(k), key);
const rect = (page, sel) => page.evaluate((s) => {
  const e = document.querySelector(s);
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100);
}, sel);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const settled = (page, sel) => page.waitForFunction((s) => {
  const e = document.querySelector(s);
  if (!e) return false;
  const x = Math.round(e.getBoundingClientRect().x * 100);
  const ok = window.__lastX === x;
  window.__lastX = x;
  return ok && !e.getAnimations({ subtree: true }).some((a) => a.playState === 'running');
}, sel, { polling: 'raf', timeout: 5000 });

function answered(page, re, n, ms = 50000) {
  return new Promise((done, fail) => {
    let k = 0;
    const timer = setTimeout(() => { page.off('requestfinished', on); fail(new Error(`no ${n} answers on ${re} in ${ms} ms`)); }, ms);
    const on = (r) => {
      if (!re.test(new URL(r.url()).pathname)) return;
      k += 1;
      if (k >= n) { clearTimeout(timer); page.off('requestfinished', on); done(); }
    };
    page.on('requestfinished', on);
  });
}

const TABS = [
  ['host', '#tab=host&box=hub', '.side tr.err', /^\/api\/monitor\/metrics$/],
  ['machines', '#tab=containers', '.fcard .fctr', /^\/api\/monitor\/machines$/],
  ['table', '#tab=containers&view=table', 'tr.ctr', /^\/api\/monitor\/metrics$/],
  ['arch', '#tab=containers&view=arch', 'svg.arch g.node', /^\/api\/monitor\/architecture$/],
  ['map', '#tab=containers&view=map', '.mapv .mtile.s-ok', /^\/api\/monitor\/architecture$/],
  ['endpoints', '#tab=endpoints', 'table.eps tr.ep', /^\/api\/monitor\/timings$/],
  ['calls', '#tab=calls', 'table.eps tr.ep', /^\/api\/monitor\/timings$/],
  ['deploys', '#tab=deploys', 'table.dps tr.pick', /^\/api\/monitor\/deploys$/],
  ['built', '#tab=built', '.bte', /^\/api\/monitor$/],
  ['mod', '#tab=mod', '#mod-allow tbody tr', /^\/api\/monitor\/mod$/],
  ['settings', '#tab=settings', '.setcard', /^\/api\/monitor\/slots$/],
];

async function noSwap(browser, clock) {
  FAKE.reset({ clock });
  const pages = await Promise.all(TABS.map(async ([name, hash, ready, route]) => {
    const o = await open(browser, hash);
    await o.page.waitForSelector(ready, { timeout: 20000 });
    await answered(o.page, /^\/api\/monitor$/, 1);
    await frames(o.page);
    await help(o.page);
    await watch(o.page, 'main', '#main', { childList: true });
    return { name, route, ...o };
  }));
  FAKE.newSample('metrics');
  FAKE.newSample('machines', { container: 'hub/api', cpu: 71.5 });
  FAKE.newSample('architecture', { node: 'hub/api', cpu: 71.5 });
  FAKE.setTimingN(9);
  FAKE.setModAllow(1);
  FAKE.rescan();
  const out = [];
  try {
    await Promise.all(pages.map(async (p) => {
      await Promise.all([answered(p.page, /^\/api\/monitor$/, 3), answered(p.page, p.route, 1)]);
      await frames(p.page, 3);
      const r = await read(p.page, 'main');
      out.push([p.name, r.n, p.errors.length]);
    }));
  } finally {
    await Promise.all(pages.map((p) => p.context.close()));
  }
  return out;
}

async function hostHoldsStill(browser) {
  const swaps = [];
  for (const clock of ['still', 'live']) for (const [name, n, errs] of await noSwap(browser, clock)) swaps.push(`${clock} ${name} ${n}${errs ? ` (${errs} page errors)` : ''}`);
  const bad = swaps.filter((s) => !/ 0$/.test(s));
  expect(!bad.length, `#main swapped its children: ${bad.join(', ')}`);

  FAKE.reset({ clock: 'live' });
  const { context, page, errors } = await open(browser, '#tab=host&box=hub');
  const notes = [];
  try {
    await page.waitForSelector('.side tr.err', { timeout: 20000 });
    await help(page);
    await page.click('.side tr.err >> nth=0');
    await page.focus('.side tr.err >> nth=0');
    await page.evaluate(() => {
      const row = document.querySelector('.side tr.err');
      const detail = row.nextElementSibling;
      const pre = detail.querySelector('pre');
      const r = document.createRange();
      r.setStart(pre.firstChild, 0);
      r.setEnd(pre.firstChild, 14);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      window.__ref = { row, detail, sel: getSelection().toString() };
    });
    const kept = () => page.evaluate(() => ({
      node: window.__ref.detail.isConnected,
      open: window.__ref.detail.isConnected && !window.__ref.detail.hidden,
      focus: document.activeElement === window.__ref.row,
      sel: getSelection().toString() === window.__ref.sel,
      rows: document.querySelectorAll('.side tr.err').length,
    }));
    const series = FAKE.after('/api/monitor/metrics', 1);
    FAKE.newSample('metrics');
    await polls(page, '/api/monitor', 3);
    await series;
    await frames(page);
    let k = await kept();
    expect(k.node, 'after three polls the open error report is a new node');
    expect(k.open, 'after three polls the error report closed');
    expect(k.focus, 'after three polls the error row lost focus');
    expect(k.sel, 'after three polls the text selection in the report changed');
    const rowsBefore = k.rows;
    FAKE.addError('hub');
    await polls(page, '/api/monitor', 1);
    k = await kept();
    expect(k.rows === rowsBefore + 1, `a new error made ${k.rows} rows from ${rowsBefore}`);
    expect(k.node && k.open && k.focus && k.sel, `a new error lost the open report ${JSON.stringify(k)}`);
    notes.push('report, focus and selection kept over 3 polls, a new sample and a new error');

    await page.focus('.mcard[data-box="hub"]');
    await page.evaluate(() => { window.__card = document.activeElement; });
    await polls(page, '/api/monitor', 1);
    expect(await page.evaluate(() => document.activeElement === window.__card), 'a poll took focus off the machine card');

    FAKE.setClock('still');
    await polls(page, '/api/monitor', 1);
    for (const name of ['hub', 'test-machine', 'eve-thinkpad-t490']) await watch(page, `card-${name}`, `.mcard[data-box="${name}"]`, SUB);
    await page.evaluate(() => { window.__tm = document.querySelector('.mcard[data-box="test-machine"]'); window.__tmText = window.__tm.textContent; });
    FAKE.setCpu('test-machine', 88.8);
    await polls(page, '/api/monitor', 1);
    const one = await page.evaluate(() => ({ same: document.querySelector('.mcard[data-box="test-machine"]') === window.__tm, changed: window.__tm.textContent !== window.__tmText }));
    expect(one.same, 'a cpu change replaced the machine card');
    expect(one.changed, 'a cpu change did not change the card text');
    for (const name of ['hub', 'eve-thinkpad-t490']) {
      const r = await read(page, `card-${name}`);
      expect(r.n === 0, `a cpu change on test-machine changed the ${name} card: ${r.what.join(', ')}`);
    }
    notes.push('one cpu change refills one card');

    await page.setViewportSize({ width: 390, height: 844 });
    await frames(page, 3);
    const top = await page.evaluate(() => { const h = document.querySelector('.hcharts'); h.scrollTop = 120; return h.scrollTop; });
    await polls(page, '/api/monitor', 2);
    const after = await page.evaluate(() => document.querySelector('.hcharts').scrollTop);
    expect(top > 0 && after === top, `the chart pane scrolled from ${top} to ${after} at 390`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    notes.push(`.hcharts stays at ${top}px on a phone`);
  } finally {
    await context.close();
  }
  return `no #main swap on ${TABS.length} tabs still and live; ${notes.join('; ')}`;
}

const previousTabbable = (page, sel) => page.evaluate((s) => {
  const all = [...document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')].filter((e) => e.tabIndex >= 0 && !e.disabled && e.getClientRects().length);
  const target = document.querySelector(s);
  const i = all.indexOf(target);
  if (i <= 0) return false;
  all[i - 1].focus();
  return true;
}, sel);

async function dragSelect(page, sel) {
  const line = await page.locator(sel).first().evaluate((e) => {
    const text = document.createRange();
    text.selectNodeContents(e);
    const r = [...text.getClientRects()].find((x) => x.width > 8);
    return { x: r.x, y: r.y + r.height / 2, width: r.width };
  });
  await page.mouse.move(line.x + 2, line.y);
  await page.mouse.down();
  await page.mouse.move(line.x + Math.min(line.width - 2, 60), line.y, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection().toString()), `the drag over ${sel} selected no text`);
}

async function errorRowsByKeyboard(browser) {
  const out = [];
  {
    const { context, page, errors } = await open(browser, '#tab=host&box=hub');
    try {
      await page.waitForSelector('.side tr.err', { timeout: 20000 });
      const exp = () => page.evaluate(() => {
        const r = document.querySelectorAll('.side tr.err')[1];
        return { aria: r.getAttribute('aria-expanded'), open: !r.nextElementSibling.hidden, focus: document.activeElement === r };
      });
      expect(await previousTabbable(page, '.side tr.err:nth-of-type(3)'), 'an error row takes no tab stop');
      await page.keyboard.press('Tab');
      expect((await exp()).focus, 'Tab did not reach the error row');
      await page.keyboard.press('Enter');
      let e = await exp();
      expect(e.open && e.aria === 'true' && e.focus, `Enter: ${JSON.stringify(e)}`);
      await page.keyboard.press(' ');
      e = await exp();
      expect(!e.open && e.aria === 'false' && e.focus, `Space: ${JSON.stringify(e)}`);
      await dragSelect(page, '.side tr.err:nth-of-type(3) td:last-child');
      e = await exp();
      expect(!e.open, 'a click that ended a text selection opened the report');
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push('error rows: tab stop, Enter and Space with aria-expanded and focus kept, a selecting drag does not toggle');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page, errors } = await open(browser, '#tab=deploys');
    try {
      await page.waitForSelector('table.dps tr.pick', { timeout: 20000 });
      const exp = () => page.evaluate(() => {
        const r = [...document.querySelectorAll('table.dps')[0].querySelectorAll('tr.pick')][1];
        const a = document.activeElement;
        const dr = document.querySelector('.dpdr');
        return { sel: r.getAttribute('aria-selected'), aria: r.hasAttribute('aria-expanded'), mark: r.classList.contains('open'), open: !!dr && dr.classList.contains('on'), inline: !!document.querySelector('table.dps .dpopen'), rowFocus: a === r, inDrawer: !!dr && dr.contains(a) };
      });
      expect(await previousTabbable(page, 'table.dps:first-of-type tr.pick:nth-of-type(2)'), 'a deploy row takes no tab stop');
      await page.keyboard.press('Tab');
      expect((await exp()).rowFocus, 'Tab did not reach the deploy row');
      await page.keyboard.press('Enter');
      let e = await exp();
      expect(e.open && e.mark && e.sel === 'true' && e.inDrawer && !e.aria && !e.inline, `deploy row Enter: ${JSON.stringify(e)}`);
      await page.keyboard.press('Escape');
      e = await exp();
      expect(!e.open && !e.mark && e.sel === 'false' && e.rowFocus, `deploy row Escape: ${JSON.stringify(e)}`);
      await page.keyboard.press(' ');
      e = await exp();
      expect(e.open && e.inDrawer, `deploy row Space: ${JSON.stringify(e)}`);
      await page.keyboard.press('Escape');
      await dragSelect(page, 'table.dps >> nth=0 >> tr.pick >> nth=1 >> td.dsub');
      e = await exp();
      expect(!e.open, 'a click that ended a text selection opened the deploy panel');
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push('deploy rows: a tab stop, Enter and Space open the panel, Escape returns focus, a selecting drag does not open');
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

const LONG_401 = "401: token refused. OPS_TOKENS here and OPS_TOKEN in that box's .env must match";
const LONG_404 = "404: that box has no OPS_TOKEN for its agent, or its Caddyfile predates /api/metrics";
const HOST_TITLES_BEFORE = 37;

async function statusSlotHolds(browser) {
  const out = [];
  for (const one of [false, true]) {
    FAKE.reset({ one });
    const { context, page, errors } = await open(browser, '#tab=host&box=hub');
    try {
      await page.waitForSelector('.side tr.err', { timeout: 20000 });
      await polls(page, '/api/monitor', 1);
      const parts = { bar: '.side .bar', grid: '.side .grid', events: '.side h3', error: '.side tr.err' };
      const measure = async () => Object.fromEntries(await Promise.all(Object.entries(parts).map(async ([k, s]) => [k, await rect(page, s)])));
      const base = await measure();
      const titles = await page.evaluate(() => document.querySelectorAll('#main [title]').length);
      if (!one) {
        out.push(`${titles} titles on host`);
        expect(titles <= HOST_TITLES_BEFORE, `the host tab has ${titles} [title], more than ${HOST_TITLES_BEFORE} before`);
      }
      const flips = [
        ['missed checks', { failures: 2, reason: 'timeout after 5s' }],
        ['host numbers', { metricsStatus: 'agent not answering' }],
        ['api', { apiReason: 'database slow' }],
        ['down', { status: 'down', reason: 'connection refused' }],
      ];
      for (const [what, s] of flips) {
        FAKE.setStatus('hub', s);
        await polls(page, '/api/monitor', 1);
        const now = await measure();
        const moved = Object.keys(parts).filter((k) => !same(now[k], base[k])).map((k) => `${k} ${JSON.stringify(base[k])}→${JSON.stringify(now[k])}`);
        expect(!moved.length, `${one ? 'one machine' : 'three machines'}, ${what}: ${moved.join(', ')}`);
        FAKE.clearStatus('hub');
        await polls(page, '/api/monitor', 1);
      }
      if (!one) {
        FAKE.setStatus('hub', { failures: 1, reason: LONG_404, metricsStatus: LONG_401 });
        await polls(page, '/api/monitor', 1);
        const slot = await page.evaluate(() => {
          const s = document.querySelector('.side .notices');
          return s ? { text: s.textContent, scrolls: s.scrollHeight > s.clientHeight } : null;
        });
        expect(slot, 'no notices area in the sidebar');
        const words = `${LONG_401} ${LONG_404}`.split(/\s+/);
        const lost = words.filter((w) => !slot.text.includes(w));
        expect(!lost.length, `the notices area lost ${lost.join(' ')}`);
        expect(slot.scrolls, 'two long notices do not scroll inside the notices area');
        const now = await measure();
        const shift = Object.keys(parts).filter((k) => !same(now[k], base[k]));
        expect(!shift.length, `two long notices moved ${shift.join(', ')}`);
      }
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${one ? 'one' : 'three'} machines: 0 px for missed checks, host numbers, api and down`);
    } finally {
      await context.close();
    }
  }
  return `${out.join('; ')}; two long notices scroll inside the area`;
}

async function containersHoldStill(browser) {
  const out = [];
  FAKE.reset({ clock: 'live' });
  {
    const { context, page, errors } = await open(browser, '#tab=containers');
    try {
      const api = '.fcard[data-box="hub"] .fctr[data-ctr="api"]';
      await page.waitForSelector(api, { timeout: 20000 });
      await polls(page, '/api/monitor/machines', 1);
      await help(page);
      await page.focus(api);
      await page.evaluate(() => { window.__old = document.querySelector('.fcard[data-box="hub"]'); window.__oldA = document.activeElement; });
      FAKE.newSample('machines', { container: 'hub/api', cpu: 77.7 });
      await polls(page, '/api/monitor/machines', 1);
      let r = await page.evaluate((s) => ({ gone: !window.__old.isConnected, focus: !!document.activeElement && document.activeElement.matches(s) && document.activeElement !== window.__oldA }), api);
      expect(r.gone, 'a new sample did not rebuild the hub card');
      expect(r.focus, 'a new sample lost the focused container');
      const dot = '.fcard[data-box="hub"] .fctr:nth-child(3) .hd';
      await page.hover(dot);
      await page.waitForSelector('#hint:not([hidden])', { timeout: 3000 });
      const ctr = await page.$eval(dot, (d) => { window.__dot = d; return d.closest('.fctr').dataset.ctr; });
      FAKE.newSample('machines', { container: 'hub/chat', cpu: 55.5 });
      await polls(page, '/api/monitor/machines', 1);
      r = await page.evaluate(() => {
        const a = document.querySelector('.hd.on, .hd.tip-open');
        return { gone: !window.__dot.isConnected, shown: !document.getElementById('hint').hidden, ctr: a && a.closest('.fctr') ? a.closest('.fctr').dataset.ctr : null, box: a && a.closest('.fcard') ? a.closest('.fcard').dataset.box : null };
      });
      expect(r.gone, 'a new sample did not rebuild the hinted row');
      expect(r.shown && r.ctr === ctr && r.box === 'hub', `the hint on ${ctr} moved to ${r.box}/${r.ctr} (shown ${r.shown})`);
      await page.mouse.move(5, 790);
      await watch(page, 'fleet', '.fleet', SUB);
      await polls(page, '/api/monitor/machines', 3);
      const m = await read(page, 'fleet');
      expect(m.n === 0, `with only the check clocks moving the cards changed: ${m.what.join(', ')}`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push('machines: focus and a hint stay on their row through a rebuilt card, no change between samples');
    } finally {
      await context.close();
    }
  }
  FAKE.reset({ clock: 'still' });
  {
    const { context, page, errors } = await open(browser, '#tab=containers&view=table');
    try {
      await page.waitForSelector('tr.ctr', { timeout: 20000 });
      await polls(page, '/api/monitor', 1);
      await help(page);
      await page.evaluate(() => { window.__split = document.querySelector('.split'); });
      await watch(page, 'split', '.split', SUB);
      await polls(page, '/api/monitor', 3);
      const m = await read(page, 'split');
      const kept = await page.evaluate(() => window.__split.isConnected);
      expect(kept && m.n === 0, `still: the table ${kept ? `changed: ${m.what.join(', ')}` : 'was replaced'}`);
      FAKE.setClock('live');
      await page.evaluate(() => {
        const r = [...document.querySelectorAll('tr.ctr')].find((x) => x.dataset.id === 'hub/api' || (x.children[0].textContent === 'hub' && x.children[1].firstChild.textContent === 'api'));
        r.focus();
        window.__row = r;
      });
      const series = FAKE.after('/api/monitor/metrics', 3);
      FAKE.newSample('metrics');
      await series;
      await polls(page, '/api/monitor', 4);
      const r = await page.evaluate(() => {
        const a = document.activeElement;
        return { gone: !window.__row.isConnected, focus: !!a && a.matches('tr.ctr') && a.dataset.id === 'hub/api' };
      });
      expect(r.gone, 'a series reload did not rebuild the table');
      expect(r.focus, 'a series reload lost the focused container row');
      const dot = 'tr.ctr[data-id="test-machine/chat"] .hd';
      await page.hover(dot);
      await page.waitForSelector('#hint:not([hidden])', { timeout: 3000 });
      const series2 = FAKE.after('/api/monitor/metrics', 3);
      FAKE.newSample('metrics');
      await series2;
      await polls(page, '/api/monitor', 1);
      const h = await page.evaluate(() => {
        const a = document.querySelector('.hd.on, .hd.tip-open');
        return { shown: !document.getElementById('hint').hidden, id: a && a.closest('tr.ctr') ? a.closest('tr.ctr').dataset.id : null };
      });
      expect(h.shown && h.id === 'test-machine/chat', `the hint on test-machine/chat moved to ${h.id} (shown ${h.shown})`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push('table: no change still, focus and hint kept on their row through a rebuild');
    } finally {
      await context.close();
    }
  }
  FAKE.reset({ clock: 'live' });
  {
    const { context, page, errors } = await open(browser, '#tab=containers&view=arch&node=hub%2Fapi');
    try {
      await page.waitForSelector('svg.arch g.node', { timeout: 20000 });
      await page.waitForSelector('.np-head', { timeout: 20000 });
      await page.click('.afbtn');
      await page.fill('.afq', 'a');
      const st = await page.evaluate(() => {
        const menu = document.querySelector('.afmenu'), list = document.querySelector('.aflist'), side = document.querySelector('.archv > .side');
        menu.scrollTop = 40;
        list.scrollTop = 30;
        side.scrollTop = 60;
        window.__graph = document.querySelector('svg.arch');
        window.__bar = document.querySelector('.afbar');
        return { menu: menu.scrollTop, list: list.scrollTop, side: side.scrollTop, q: document.querySelector('.afq').value, focus: document.activeElement.className };
      });
      FAKE.newSample('architecture', { node: 'hub/api', cpu: 66.6 });
      await polls(page, '/api/monitor/architecture', 1);
      const r = await page.evaluate(() => ({
        gone: !window.__graph.isConnected,
        bar: window.__bar.isConnected && document.querySelector('.afbar') === window.__bar,
        menu: document.querySelector('.afmenu').scrollTop, list: document.querySelector('.aflist').scrollTop, side: document.querySelector('.archv > .side').scrollTop,
        q: document.querySelector('.afq').value, focus: document.activeElement === document.querySelector('.afq'), open: !document.querySelector('.afmenu').hidden,
      }));
      expect(r.gone, 'a new sample did not redraw the graph');
      expect(r.bar, 'a new sample replaced the filter bar');
      expect(r.open && r.q === st.q && r.focus, `the filter menu lost its text or focus: ${JSON.stringify(r)}`);
      expect(r.menu === st.menu && r.list === st.list && r.side === st.side, `scroll moved: menu ${st.menu}→${r.menu}, list ${st.list}→${r.list}, side ${st.side}→${r.side}`);
      const chips = await page.$$eval('.afchip', (c) => c.length);
      await page.click('.afmenu [data-k="t"][data-v="data"]');
      const chips2 = await page.$$eval('.afchip', (c) => c.length);
      expect(chips2 === chips + 1, `a filter click made ${chips2} chips from ${chips}`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`architecture: menu text, focus and scroll (menu ${st.menu}, list ${st.list}, side ${st.side}) kept through a new graph`);
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

async function timingsRedrawOnChangeOnly(browser) {
  const out = [];
  const modRun = (async () => {
    const { context, page, errors } = await open(browser, '#tab=mod');
    try {
      await page.waitForSelector('#mod-allow tbody tr', { timeout: 20000 });
      await help(page);
      await watch(page, 'mod', '#mod tbody', KIDS);
      await polls(page, '/api/monitor/mod', 2);
      const m = await read(page, 'mod');
      expect(m.els > 0 && m.n === 0, `two mod fetches changed the tables: ${m.what.join(', ')}`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      return 'mod: two fetches, no change';
    } finally {
      await context.close();
    }
  })();
  const modPart = modRun.then((v) => ({ v }), (e) => ({ e }));
  const { context, page, errors } = await open(browser, '#tab=endpoints');
  try {
    await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
    const series = FAKE.after('/api/monitor/timings/series', 1);
    await page.click('table.eps tr.ep >> nth=0');
    await series;
    await page.waitForSelector('.drawer.on .dr-body canvas', { timeout: 10000 });
    await polls(page, '/api/monitor/timings', 1);
    await help(page);
    const sels = { tbody: 'table.eps tbody', strip: '.strip', drawer: '.drawer' };
    const all = async (tag) => { for (const [k, s] of Object.entries(sels)) await watch(page, `${tag}-${k}`, s, KIDS); };
    const counts = async (tag) => Object.fromEntries(await Promise.all(Object.keys(sels).map(async (k) => [k, await read(page, `${tag}-${k}`)])));
    await all('a');
    await polls(page, '/api/monitor/timings', 2);
    let c = await counts('a');
    const busy = Object.entries(c).filter(([, r]) => r.n).map(([k, r]) => `${k}: ${r.what.join(', ')}`);
    expect(!busy.length, `two same fetches changed ${busy.join('; ')}`);
    await all('b');
    FAKE.setTimingN(7);
    await polls(page, '/api/monitor/timings', 2);
    c = await counts('b');
    expect(c.tbody.batches === 1, `one changed n rebuilt the table ${c.tbody.batches} times over two fetches`);
    const before = await page.evaluate(() => document.querySelector('.drawer .dr-body canvas').toDataURL());
    await all('c');
    FAKE.shiftTimings(60);
    await polls(page, '/api/monitor/timings', 2);
    c = await counts('c');
    const busy2 = Object.entries(c).filter(([, r]) => r.n).map(([k, r]) => `${k}: ${r.what.join(', ')}`);
    expect(!busy2.length, `a 60 s later answer with the same rows changed ${busy2.join('; ')}`);
    const after = await page.evaluate(() => document.querySelector('.drawer .dr-body canvas').toDataURL());
    expect(after !== before, 'the drawer graph did not move its window a minute on');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    out.push('endpoints: two same fetches change nothing, one new n rebuilds once, a minute on moves only the drawer graphs');
  } finally {
    await context.close();
    await modPart;
  }
  const mod = await modPart;
  if (mod.e) throw mod.e;
  out.push(mod.v);
  return out.join('; ');
}

async function sampleHeader(context) {
  await context.addInitScript(() => {
    window.__hdr = [];
    const ids = ['status', 'signout', 'site', 'gh', 'me', 'q', 'ranges', 'box'];
    const t0 = performance.now();
    const tick = () => {
      const row = { t: Math.round(performance.now() - t0) };
      for (const id of ids) {
        const e = document.getElementById(id);
        if (!e) continue;
        const r = e.getBoundingClientRect();
        let vis = r.width > 0 && r.height > 0;
        for (let p = e; vis && p && p.nodeType === 1; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) vis = false; }
        row[id] = vis ? Math.round(r.x * 10) / 10 : null;
      }
      window.__hdr.push(row);
      if (performance.now() - t0 < 5000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function jumps(samples, ids) {
  const out = [];
  for (const id of ids) {
    const xs = samples.map((s) => s[id]).filter((x) => x !== null && x !== undefined);
    if (!xs.length) continue;
    const moved = [...new Set(xs)];
    if (moved.length > 1) out.push(`${id} ${moved.join('→')}`);
  }
  return out;
}

async function toolbarHolds(browser) {
  const out = [];
  for (const [me, slow] of [['github', '/api/monitor/me'], ['github', '/api/monitor'], ['readonly', '/api/monitor/me']]) {
    FAKE.reset({ me });
    FAKE.delay(slow, 300);
    const context = await old.signedIn(browser, FAKE.url, { viewport: { width: 1280, height: 800 } });
    await sampleHeader(context);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(`${FAKE.url}/#tab=host&box=hub`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.side tr.err', { timeout: 20000 });
      await page.waitForFunction(() => window.__hdr.length && window.__hdr[window.__hdr.length - 1].t > 4900, null, { timeout: 15000 });
      const s = await page.evaluate(() => window.__hdr);
      const j = jumps(s, ['status', 'signout', 'site', 'gh']);
      expect(!j.length, `${me}, ${slow} slow: the header moved ${j.join(', ')}`);
      const q = s.filter((x) => x.q !== null).length;
      expect(!q, `${me}: the search box showed on the host tab for ${q} frames`);
      const h = await page.evaluate(() => document.querySelector('header.top').getBoundingClientRect().height);
      expect(h === 40, `${me}: the header is ${h}px at 1280`);
      if (slow === '/api/monitor/me') {
        const views = [['host', '#views button[data-id="host"]'], ['containers', '#views button[data-id="containers"]'], ['table', 'button[aria-pressed]:has-text("table and graphs")'], ['arch', 'button[aria-pressed]:has-text("live graph")'], ['map', 'button[aria-pressed]:has-text("architecture")'], ['endpoints', '#views button[data-id="endpoints"]'], ['calls', '#views button[data-id="calls"]'], ['deploys', '#views button[data-id="deploys"]'], ['built', '#views button[data-id="built"]'], ['mod', '#views button[data-id="mod"]'], ['settings', '#views button[data-id="settings"]'], ['host again', '#views button[data-id="host"]']];
        const xs = [];
        for (const [name, sel] of views) {
          await page.click(sel);
          await frames(page, 3);
          const row = await page.evaluate(() => {
            const x = (id) => { const e = document.getElementById(id); const r = e.getBoundingClientRect(); return e.hidden || !r.width ? null : Math.round(r.x * 10) / 10; };
            return { site: x('site'), status: x('status'), gh: x('gh'), signout: x('signout'), ranges: x('ranges'), q: x('q'), h: document.querySelector('header.top').getBoundingClientRect().height };
          });
          xs.push([name, row]);
        }
        const moved = jump2(xs, ['site', 'status', 'gh', 'signout', 'ranges']);
        expect(!moved.length, `${me}: a tab switch moved ${moved.join(', ')}`);
        const wrap = xs.filter(([, r]) => r.h !== 40).map(([n, r]) => `${n} ${r.h}`);
        expect(!wrap.length, `${me}: the header is not one row on ${wrap.join(', ')}`);
      }
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${me} with ${slow} slow: still`);
    } finally {
      await context.close();
    }
  }
  FAKE.reset();
  const { context, page } = await open(browser, '#tab=host&box=hub', { viewport: { width: 390, height: 844 } });
  const phone = [];
  try {
    await page.waitForSelector('.side', { timeout: 20000 });
    for (const t of ['host', 'containers', 'endpoints', 'calls', 'deploys', 'built', 'mod', 'settings']) {
      await page.evaluate((id) => document.querySelector(`#views button[data-id="${id}"]`).click(), t);
      await frames(page, 3);
      phone.push(`${t} ${Math.round(await page.evaluate(() => document.querySelector('header.top').getBoundingClientRect().height))}`);
    }
  } finally {
    await context.close();
  }
  return `${out.join('; ')}; phone header px: ${phone.join(', ')}`;
}

function jump2(rows, ids) {
  const out = [];
  for (const id of ids) {
    const xs = [...new Set(rows.map(([, r]) => r[id]).filter((x) => x !== null))];
    if (xs.length > 1) out.push(`${id} ${rows.map(([n, r]) => `${n}:${r[id]}`).join(' ')}`);
  }
  return out;
}

async function countersHold(browser) {
  FAKE.reset({ manyRows: true });
  const out = [];
  const { context, page, errors } = await open(browser, '#tab=endpoints');
  try {
    await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
    const parts = async () => {
      const nav = await page.$$eval('.drawer .dr-nav button', (bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100); }));
      return { nav, title: await rect(page, '.drawer .dr-title') };
    };
    for (const i of [8, 98]) {
      let series = FAKE.after('/api/monitor/timings/series', 1);
      await page.evaluate((k) => document.querySelectorAll('table.eps tr.ep')[k].click(), i);
      await series;
      await page.waitForFunction((n) => (document.querySelector('.drawer .dr-nav span') || {}).textContent?.startsWith(`${n} of`), i + 1, { timeout: 5000 });
      await settled(page, '.drawer');
      const a = await parts();
      series = FAKE.after('/api/monitor/timings/series', 1);
      await page.keyboard.press('ArrowDown');
      await series;
      await page.waitForFunction((n) => (document.querySelector('.drawer .dr-nav span') || {}).textContent?.startsWith(`${n} of`), i + 2, { timeout: 5000 });
      await settled(page, '.drawer');
      const b = await parts();
      expect(same(a, b), `line ${i + 1} to ${i + 2} moved the drawer head: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
      out.push(`${i + 1}→${i + 2}: 0 px`);
    }
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
  } finally {
    await context.close();
  }
  {
    const { context: c2, page: p2 } = await open(browser, '#tab=mod');
    try {
      await p2.waitForSelector('#mod-q', { timeout: 20000 });
      const a = await rect(p2, '#mod-q');
      FAKE.setModBans(1);
      await polls(p2, '/api/monitor/mod', 1);
      await p2.waitForFunction(() => document.querySelectorAll('#mod-bans tbody tr[data-id]').length === 1, null, { timeout: 5000 });
      const b = await rect(p2, '#mod-q');
      expect(same(a, b), `the mod count going 2 to 1 moved the search box ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
      out.push('mod 2→1: 0 px');
    } finally {
      await c2.close();
    }
  }
  return out.join(', ');
}

const PHONES = [[375, 548], [390, 664], [667, 331]];

const since = (page, t0, ms) => page.waitForFunction(([a, b]) => performance.now() - a >= b, [t0, ms], { timeout: 10000 });

async function phoneDeploys(browser, width, height) {
  const { context, page, errors } = await open(browser, '#tab=deploys', { viewport: { width, height }, hasTouch: true, isMobile: true });
  await page.waitForSelector('.scard[data-slot="alpha"]', { timeout: 20000 });
  await polls(page, '/api/monitor', 1);
  return { context, page, errors };
}

async function interceptSubmits(page) {
  await page.evaluate(() => {
    window.__subs = [];
    addEventListener('submit', (e) => { window.__subs.push(e.target.id); e.preventDefault(); e.stopImmediatePropagation(); }, true);
  });
}

const subs = (page) => page.evaluate(() => window.__subs.slice());

async function goRect(page) {
  const out = await page.evaluate(() => {
    document.querySelector('.scard[data-slot="main"]').click();
    [...document.querySelectorAll('.spick-row')].find((r) => !r.disabled).click();
    const r = document.getElementById('slot-promote-go').getBoundingClientRect();
    document.getElementById('slot-promote').close();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  });
  await frames(page, 2);
  return out;
}

async function rowUnderSend(page) {
  const g = await goRect(page);
  for (const slot of ['main']) {
    await page.tap(`.scard[data-slot="${slot}"]`);
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    await frames(page, 2);
    const hit = await page.evaluate((q) => {
      const list = document.querySelector('.spick:popover-open .spick-list').getBoundingClientRect();
      for (const row of document.querySelectorAll('.spick:popover-open .spick-row')) {
        if (row.disabled) continue;
        const b = row.querySelector('.spick-btn').getBoundingClientRect();
        const x = b.left + b.width / 2, y = b.top + b.height / 2;
        if (y < list.top + 2 || y > list.bottom - 2 || y > innerHeight - 2) continue;
        if (x > q.left + 4 && x < q.right - 4 && y > q.top + 4 && y < q.bottom - 4) return { x, y, version: row.querySelector('.spick-rel').textContent };
      }
      return null;
    }, g);
    if (hit) return { ...hit, slot, kind: 'promote', dlg: 'slot-promote', go: 'slot-promote-go', rect: g };
    await page.keyboard.press('Escape');
    await frames(page, 2);
  }
  return null;
}

async function tapRow(page, hit) {
  if (!(await page.evaluate(() => !!document.querySelector('.spick:popover-open')))) {
    await page.tap(`.scard[data-slot="${hit.slot}"]`);
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    await frames(page, 2);
  }
  await page.touchscreen.tap(hit.x, hit.y);
  const t0 = await page.evaluate(() => performance.now());
  const state = await page.evaluate(([d, g, x, y]) => {
    const e = document.elementFromPoint(x, y);
    return { open: document.getElementById(d).open, under: e && e.closest('button') ? e.closest('button').id : '' };
  }, [hit.dlg, hit.go, hit.x, hit.y]);
  return { t0, ...state };
}

async function deployFlowStaysOnTheFake(browser) {
  const deploys = () => FAKE.posts.filter((p) => p.test === 'deployFlowStaysOnTheFake' && p.path === '/api/monitor/slots/deploy');
  const { context, page, errors } = await open(browser, '#tab=deploys');
  try {
    await page.waitForSelector('.scard[data-slot="alpha"]', { timeout: 20000 });
    await polls(page, '/api/monitor', 1);
    await page.click('.scard[data-slot="alpha"]');
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    await page.evaluate(() => { window.__pop = document.querySelector('.spick'); });
    await polls(page, '/api/monitor', 3);
    const kept = await page.evaluate(() => window.__pop.isConnected && window.__pop.matches(':popover-open'));
    expect(kept, 'an open picker did not survive three polls');
    const offered = await page.evaluate(() => [...document.querySelectorAll('.spick-row .spick-rel')].map((r) => r.textContent).join(','));
    expect(offered === 'v825,v824,v823,v806', `alpha offers ${offered}, want only the listed versions`);
    const quick = await page.evaluate(() => {
      const row = [...document.querySelectorAll('.spick-row')].find((r) => r.querySelector('.spick-rel').textContent === 'v824');
      if (!row) return 'no v824 row';
      if (row.querySelector('.spick-btn').textContent !== 'deploy to alpha') return `the row says ${row.querySelector('.spick-btn').textContent}`;
      return 'ok';
    });
    expect(quick === 'ok', quick);
    await page.keyboard.press('Escape');
    const same = await page.evaluate(() => {
      document.querySelector('.scard[data-slot="alpha"]').click();
      [...document.querySelectorAll('.spick-row')].find((r) => r.querySelector('.spick-rel').textContent === 'v824').click();
      return !!document.querySelector('.spick:popover-open');
    });
    await page.waitForTimeout(300);
    expect(same && !deploys().length, 'a row press in the same task as the opening one posted');
    await page.keyboard.press('Escape');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
  } finally {
    await context.close();
  }
  for (const [width, height] of PHONES) {
    const { context, page, errors } = await phoneDeploys(browser, width, height);
    try {
      const at = await page.evaluate(() => {
        for (const slot of ['alpha', 'beta', 'charlie']) {
          const box = document.querySelector(`.scard[data-slot="${slot}"]`);
          const b = box.getBoundingClientRect();
          box.click();
          const list = document.querySelector('.spick:popover-open .spick-list').getBoundingClientRect();
          const rows = [...document.querySelectorAll('.spick-row')].filter((x) => !x.disabled).map((x) => x.getBoundingClientRect());
          document.querySelector(`.scard[data-slot="${slot}"]`).click();
          for (let y = b.bottom - 4; y > b.top + 4; y -= 4) {
            const x = b.left + b.width / 2;
            if (y < innerHeight - 4 && y > list.top + 2 && y < list.bottom - 2 && rows.some((q) => y > q.top + 2 && y < q.bottom - 2 && x > q.left && x < q.right)) return { slot, x, y };
          }
        }
        return null;
      });
      if (!at) continue;
      const tag = `${width}x${height} ${at.slot}`;
      await frames(page, 2);
      await page.touchscreen.tap(at.x, at.y);
      const t0 = await page.evaluate(() => performance.now());
      expect(await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return !!(e && e.closest('.spick-row')); }, [at.x, at.y]), `${tag}: no version row came under the finger`);
      for (const ms of [0, 600, 1200]) {
        await since(page, t0, ms);
        await page.touchscreen.tap(at.x, at.y);
        await page.waitForTimeout(200);
        expect(!deploys().length && await page.evaluate(() => !!document.querySelector('.spick:popover-open')), `${tag}: a repeat tap at ${ms} ms deployed`);
      }
      await since(page, t0, 1700);
      const cdp = await context.newCDPSession(page);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      for (const [dx, dy] of [[60, 0], [-60, 0], [0, -40], [0, 40]]) {
        await touch('touchStart', at.x, at.y);
        for (let i = 1; i <= 5; i += 1) await touch('touchMove', at.x + (dx * i) / 5, at.y + (dy * i) / 5);
        await touch('touchEnd');
        await page.waitForTimeout(300);
        expect(!deploys().length && await page.evaluate(() => !!document.querySelector('.spick:popover-open')), `${tag}: a finger that slid ${dx},${dy} deployed`);
      }
      await page.waitForTimeout(700);
      const go = await page.evaluate(() => {
        const list = document.querySelector('.spick:popover-open .spick-list').getBoundingClientRect();
        const row = [...document.querySelectorAll('.spick-row')].find((x) => { const q = x.getBoundingClientRect(); return !x.disabled && q.top >= list.top - 1 && q.bottom <= Math.min(list.bottom, innerHeight) + 1; });
        const q = row.getBoundingClientRect();
        return { x: q.left + q.width / 2, y: q.top + q.height / 2, version: row.querySelector('.spick-rel').textContent };
      });
      const posted = FAKE.after('/api/monitor/slots/deploy', 1, 10000);
      await page.touchscreen.tap(go.x, go.y);
      await page.touchscreen.tap(go.x, go.y);
      const state = await page.evaluate((s) => [!!document.querySelector('.spick, dialog[open]'), document.activeElement.dataset.slot || '', document.querySelector(`.scard[data-slot="${s}"] .spill`).textContent], at.slot);
      expect(!state[0] && state[1] === at.slot && ['checking', 'deploying'].includes(state[2]), `${tag}: right after the tap ${state.join()}`);
      await posted;
      await page.waitForTimeout(300);
      expect(deploys().length === 1 && deploys()[0].keys.join(',') === 'slot,version', `${tag}: ${deploys().length} deploy posts, with ${deploys().map((p) => p.keys.join(',')).join(' and ')}`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      return `the picker offers only listed versions and survives 3 polls; ${tag}: repeat taps where the box was post nothing at 0, 600 and 1200 ms, a sliding finger posts nothing in four directions, a double tap on ${go.version} posts once and leaves focus on the box`;
    } finally {
      await context.close();
    }
  }
  throw new Error('no slot box lies under a version row on any phone');
}

async function betaSaysItFollowsMain(browser) {
  const seen = [];
  const cases = [
    [{}, 'follows main', false],
    [{ waiting_for_images: 'v699' }, 'v699 waiting for images', false],
    [{ status: 'failed v699 (runner refused)', version: 'v699', deploy: { version: 'v699', status: 'error', error: 'runner refused', at: '' }, error: 'runner refused', failed: true }, 'auto v699 failed', true],
    [{ on: false }, '', false],
  ];
  for (const [change, want, red] of cases) {
    FAKE.setFollow(change);
    const { context, page, errors } = await open(browser, '#tab=deploys');
    try {
      await page.waitForSelector('.scard[data-slot="beta"] .s-follow', { state: 'attached', timeout: 20000 });
      await frames(page);
      const r = await page.evaluate(() => {
        const card = (n) => document.querySelector(`.scard[data-slot="${n}"]`);
        const tag = card('beta').querySelector('.s-follow');
        const others = ['main', 'alpha', 'charlie'].filter((n) => card(n).querySelector('.s-follow'));
        const h = (n) => Math.round(card(n).querySelector('.s-head').getBoundingClientRect().height);
        return { text: tag.textContent, red: tag.classList.contains('down'), tip: tag.dataset.tip || '', others, beta: h('beta'), alpha: h('alpha') };
      });
      expect(r.text === want, `beta says "${r.text}", want "${want}"`);
      expect(r.red === red, `beta tag red ${r.red}, want ${red}`);
      expect(!red || r.tip === 'runner refused', `a failed tag tips "${r.tip}"`);
      expect(!r.others.length, `${r.others.join(', ')} also say they follow main`);
      expect(r.beta === r.alpha, `beta head is ${r.beta}px, alpha ${r.alpha}px`);
      expect(want.split(' ').filter(Boolean).length <= 8, 'tag over 8 words');
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      seen.push(want || 'off');
    } finally {
      await context.close();
    }
  }
  return `beta's tag reads ${seen.join(' / ')} and holds the head height; no other box has one`;
}

async function mainSaysItFollowsBeta(browser) {
  const seen = [];
  const off = { on: false, failed: false, error: '', held_version: '', held_reason: '', last: { action: '', version: '' } };
  const cases = [
    [{ on: true }, 'follows beta', false, ''],
    [{ on: true, held_version: 'v701', held_reason: '0004-drop-x.sql not additive' }, 'held v701: 0004-drop-x.sql not additive', false, ''],
    [{ on: true, failed: true, error: 'live health says v700', last: { action: 'rolled back', version: 'v701' } }, 'auto v701 rolled back', true, 'live health says v700'],
    [{ on: true, failed: true, error: 'runner refused', last: { action: 'failed', version: 'v701' } }, 'auto v701 failed', true, 'runner refused'],
    [{ on: false }, null, false, ''],
  ];
  for (const [change, want, red, tip] of cases) {
    FAKE.setLive({ ...off, ...change });
    const { context, page, errors } = await open(browser, '#tab=deploys');
    try {
      await page.waitForSelector('.scard[data-slot="beta"] .s-follow', { state: 'attached', timeout: 20000 });
      await frames(page);
      const r = await page.evaluate(() => {
        const card = (n) => document.querySelector(`.scard[data-slot="${n}"]`);
        const tag = card('main').querySelector('.s-follow');
        const h = (n) => Math.round(card(n).querySelector('.s-head').getBoundingClientRect().height);
        return { text: tag ? tag.textContent : null, red: !!tag && tag.classList.contains('down'), tip: tag ? tag.dataset.tip || '' : '', others: ['alpha', 'charlie'].filter((n) => card(n).querySelector('.s-follow')), main: h('main'), alpha: h('alpha') };
      });
      expect(r.text === want, `main says "${r.text}", want "${want}"`);
      expect(r.red === red, `main tag red ${r.red}, want ${red}`);
      expect(r.tip === tip, `main tag tips "${r.tip}", want "${tip}"`);
      expect(!r.others.length, `${r.others.join(', ')} also carry a tag`);
      expect(r.main === r.alpha, `main head is ${r.main}px, alpha ${r.alpha}px`);
      expect(!want || (want.split(' ').length <= 8 && want === want.toLowerCase()), `"${want}" is over 8 words or not lowercase`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      seen.push(want || 'off');
    } finally {
      await context.close();
    }
  }
  FAKE.setLive(off);
  return `main's tag reads ${seen.join(' / ')} and holds the head height`;
}

async function mainShowsItsTrain(browser) {
  const seen = [];
  const today = '2026-12-31T22:30:00Z';
  const train = { on: true, every_hours: 2, min_beta_minutes: 20, next_at: '2027-01-01T00:00:00Z', next_version: 'v825', changes: 12, waiting: 'leaves at 6:00 pm with v825', last: { at: '2026-12-31T20:00:00Z', version: 'v700', kind: 'train', from: 'v690' } };
  const none = { rows: [], picks: [], cards: [] };
  const marked = { rows: ['v824 beta'], picks: ['v825', 'v824', 'v823', 'v806'], cards: ['v824 beta'] };
  const cases = [
    [train, 'next train 6:00 pm · 12 changes', 'last train 2:00 pm · v700', marked],
    [{ ...train, changes: 1, last: { ...train.last, kind: 'hotfix' } }, 'next train 6:00 pm · 1 change', 'last hotfix 2:00 pm · v700', marked],
    [{ ...train, changes: 0, last: { at: '2026-12-31T04:15:00Z', version: 'v700', kind: 'rollback' } }, 'next train 6:00 pm · nothing new', 'last rollback 10:15 pm · dec 30 · v700', marked],
    [{ ...train, last: { ...train.last, kind: 'hand' } }, 'next train 6:00 pm · 12 changes', 'last by hand 2:00 pm · v700', marked],
    [{ ...train, on: false }, 'next train off', 'last train 2:00 pm · v700', none],
    [{ on: true }, 'next train — · nothing new', 'last train —', marked],
    [null, null, null, none],
  ];
  FAKE.setSlots((s) => ({ ...s, events: [{ id: 9, op: 'slot', slot: 'beta', version: 'v824', services: [], by: 'auto', at: FAKE.at(600), status: 'ok', error: '', duration_ms: 1000 }, { id: 8, op: 'slot', slot: 'alpha', version: 'v699', services: [], by: 'pl-amy', at: FAKE.at(900), status: 'ok', error: '', duration_ms: 1000 }] }));
  try {
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      for (const [live, next, last, marks] of cases) {
        FAKE.setTrain(live);
        const { context, page, errors } = await open(browser, '#tab=deploys', { viewport: { width, height } });
        try {
          await page.route('**/api/monitor', async (route) => {
            const res = await route.fetch();
            await route.fulfill({ response: res, json: { ...(await res.json()), now: today } });
          });
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.waitForSelector('table.dps tr.pick', { timeout: 20000 });
          await frames(page);
          const r = await page.evaluate(() => {
            const main = document.querySelector('.scard[data-slot="main"]');
            const text = (q) => { const e = main.querySelector(q); return e ? e.textContent : null; };
            const cut = [...main.querySelectorAll('.s-train > span > span')].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent);
            const waits = (sel, name) => [...document.querySelectorAll(sel)].filter((x) => x.textContent.includes('waits for train')).map(name);
            return {
              next: text('.s-next'), last: text('.s-last'), cut, others: document.querySelectorAll('.scard:not([data-slot="main"]) .s-train').length,
              rows: waits('table.dps.dense tr.pick', (x) => `${x.cells[0].textContent} ${x.cells[1].textContent}`),
              cards: waits('.tcard', (x) => `${x.querySelector('.rel').textContent} ${x.querySelector('.to').textContent.slice(2)}`),
              wide: document.documentElement.scrollWidth > window.innerWidth, high: main.scrollHeight > main.clientHeight,
            };
          });
          await page.click('.scard[data-slot="main"]');
          await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
          const picks = await page.evaluate(() => [...document.querySelectorAll('.spick-row')].filter((x) => x.querySelector('.spick-wait')).map((x) => x.querySelector('.spick-rel').textContent));
          const at = `at ${width}`;
          expect(r.next === next && r.last === last, `${at} main says "${r.next}" and "${r.last}", want "${next}" and "${last}"`);
          expect(!r.cut.length, `${at} cut off: ${r.cut.join(' | ')}`);
          expect(!r.others && !r.wide && !r.high, `${at} other boxes ${r.others}, page too wide ${r.wide}, box too full ${r.high}`);
          expect(r.rows.join() === marks.rows.join(), `${at} rows marked ${r.rows.join()}, want ${marks.rows.join()}`);
          expect(r.cards.join() === marks.cards.join(), `${at} timeline marked ${r.cards.join()}, want ${marks.cards.join()}`);
          expect(picks.join() === marks.picks.join(), `${at} versions marked ${picks.join()}, want ${marks.picks.join()}`);
          expect(!errors.length, `page errors: ${errors.join(' | ')}`);
        } finally {
          await context.close();
        }
      }
    }
    for (const [, next, last] of cases) seen.push(next ? `${next}, ${last}` : 'nothing');
  } finally {
    FAKE.setTrain(null);
    FAKE.setSlots(null);
  }
  return `main reads ${seen.join(' / ')}, on a computer and a phone`;
}

async function trainNewsKeepsTheBox(browser) {
  const train = { on: true, next_at: FAKE.at(-3600), changes: 2, waiting: 'nothing new', last: { at: FAKE.at(3600), version: 'v700', kind: 'train' } };
  FAKE.setTrain(train);
  const { context, page, errors } = await open(browser, '#tab=deploys', { viewport: { width: 390, height: 844 } });
  try {
    const boxes = () => page.evaluate(() => [...document.querySelectorAll('.scard, .dpbody')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(); }).join(' '));
    await page.waitForSelector('.s-train', { timeout: 20000 });
    await frames(page);
    const before = await boxes();
    FAKE.setTrain({ ...train, changes: 14, last: { ...train.last, kind: 'rollback' } });
    await page.waitForFunction(() => document.querySelector('.s-train').textContent.includes('14 changes'), null, { timeout: 45000 });
    await frames(page);
    expect(await boxes() === before, 'the boxes moved when the train news changed');
    await page.route('**/health', (route) => route.fulfill({ status: 502, body: '' }));
    await polls(page, '/api/monitor/slots', 1);
    expect(await boxes() === before, 'the boxes moved when the train could not be read');
    expect(await page.evaluate(() => document.querySelector('.s-train').textContent.includes('14 changes')), 'an unread train wiped the last one');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'new train news and a failed read move nothing';
  } finally {
    FAKE.setTrain(null);
    await context.close();
  }
}

async function emptyLogStillLists(browser) {
  const { context, page, errors } = await open(browser, '#tab=deploys');
  try {
    await page.waitForSelector('.scard[data-slot="main"]', { timeout: 20000 });
    await page.waitForFunction(() => document.querySelectorAll('table.dps tbody tr.pick').length === 3, null, { timeout: 10000 });
    const main = await page.evaluate(() => {
      const box = document.querySelector('.scard[data-slot="main"]');
      return [box.querySelector('.s-rel').textContent, box.querySelector('.s-meta .sha') ? box.querySelector('.s-meta .sha').textContent : ''];
    });
    expect(main[0] === 'unknown' && main[1] === 'aaaaaaa', `main reads ${main.join(' / ')}, want unknown over the live build aaaaaaa`);
    const rows = await page.evaluate(() => [...document.querySelectorAll('table.dps tbody tr.pick')].map((r) => `${r.cells[0].textContent} ${r.cells[1].textContent}`));
    expect(rows.join(',') === 'v823 beta,v806 alpha,v806 charlie', `table rows ${rows.join(',')}`);
    await page.click('.scard[data-slot="main"]');
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    const picks = await page.evaluate(() => [...document.querySelectorAll('.spick-row .spick-rel')].map((r) => r.textContent));
    expect(picks.join(',') === 'v825,v824,v823,v806', `promote lists ${picks.join(',')}`);
    await page.keyboard.press('Escape');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'with no main deploy log, main says unknown over its live build, promote lists the tags, the table lists the slot deploys';
  } finally {
    await context.close();
  }
}

async function promoteSays(page, version) {
  await page.click('.scard[data-slot="main"]');
  await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
  await page.evaluate((v) => [...document.querySelectorAll('.spick-row')].find((r) => r.querySelector('.spick-rel').textContent === v).click(), version);
  await page.waitForSelector('#slot-promote[open]', { timeout: 5000 });
  const out = await page.evaluate(() => {
    const p = document.getElementById('slot-promote-unknown');
    return { shown: getComputedStyle(p).visibility === 'visible', text: p.textContent, h: p.getBoundingClientRect().height };
  });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('slot-promote').open, null, { timeout: 5000 });
  return out;
}

async function mainVersionFromPages(browser) {
  const out = [];
  for (const pagesVersion of ['', 'v824']) {
    FAKE.reset({ noLog: true, pagesVersion });
    const { context, page, errors } = await open(browser, '#tab=deploys');
    try {
      await page.waitForSelector('.scard[data-slot="main"]', { timeout: 20000 });
      await polls(page, '/api/monitor', 1);
      const rel = await page.evaluate(() => document.querySelector('.scard[data-slot="main"] .s-rel').textContent);
      const said = await promoteSays(page, 'v823');
      if (pagesVersion) {
        expect(rel === 'v824', `main reads ${rel}, want v824 from its pages`);
        expect(!said.shown, 'the unknown line shows while main is known');
        const cur = await page.evaluate(async () => {
          document.querySelector('.scard[data-slot="main"]').click();
          await new Promise((r) => setTimeout(r, 300));
          const row = [...document.querySelectorAll('.spick-row')].find((r) => r.querySelector('.spick-rel').textContent === 'v824');
          const v = row ? row.disabled && row.classList.contains('cur') : false;
          document.querySelector('.spick').hidePopover();
          return v;
        });
        expect(cur, 'v824 is not marked current and disabled');
      } else {
        expect(rel === 'unknown', `main reads ${rel}, want unknown`);
        expect(said.shown && said.text.split(/\s+/).length <= 8, `unknown line ${said.shown ? 'shown' : 'hidden'}: ${said.text}`);
      }
      out.push(pagesVersion ? `pages on ${pagesVersion}: main says ${rel}, that row is current, no unknown line, ${said.h}px kept` : `no version: main says unknown, the promote confirm says "${said.text}" in ${said.h}px`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

async function pickerFollowsTheList(browser) {
  const { context, page, errors } = await open(browser, '#tab=deploys');
  try {
    await page.waitForSelector('.scard[data-slot="main"]', { timeout: 20000 });
    await polls(page, '/api/monitor', 1);
    await page.click('.scard[data-slot="main"]');
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    const foot = () => page.evaluate(() => {
      const f = document.querySelector('.spick-foot');
      return { text: f.textContent, warn: f.classList.contains('warn'), h: f.getBoundingClientRect().height, list: document.querySelector('.spick-list').getBoundingClientRect().height };
    });
    const first = await foot();
    expect(first.text === 'versions as of 2m ago' && !first.warn, `the foot says "${first.text}"${first.warn ? ' in warn' : ''}`);
    FAKE.newTag();
    await polls(page, '/api/monitor/deploys', 2);
    await page.waitForFunction(() => document.querySelector('.spick-row .spick-rel').textContent === 'v826', null, { timeout: 10000 });
    expect(await page.evaluate(() => document.querySelector('.spick').matches(':popover-open')), 'the picker closed');
    FAKE.failVersions('403');
    await polls(page, '/api/monitor/deploys', 2);
    await page.waitForFunction(() => document.querySelector('.spick-foot').classList.contains('warn'), null, { timeout: 10000 });
    const after = await foot();
    expect(after.text === 'github failed, versions as of 2h ago', `the failed foot says "${after.text}"`);
    expect(after.text.split(/\s+/).length <= 8, 'the foot is over 8 words');
    expect(after.h === first.h && after.list === first.list, `the picker moved: foot ${first.h} to ${after.h}, list ${first.list} to ${after.list}`);
    await page.keyboard.press('Escape');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `an open picker shows a new tag of a same-length list; its foot says "${first.text}", then "${after.text}" in warn at the same ${after.h}px`;
  } finally {
    await context.close();
  }
}

const deployPanel = (page) => page.evaluate(() => {
  const dr = document.querySelector('.dpdr');
  const a = document.activeElement;
  const q = (s) => (dr && dr.querySelector(s) ? dr.querySelector(s).textContent : '');
  return {
    on: !!dr && dr.classList.contains('on'),
    name: q('.dr-name'),
    sub: q('.dr-sub'),
    count: q('.dr-nav span'),
    text: dr ? dr.textContent : '',
    open: [...document.querySelectorAll('table.dps tr.pick.open')].map((r) => r.dataset.key),
    focus: dr && dr.contains(a) ? 'drawer' : a && a.dataset ? a.dataset.key || '' : '',
    hash: location.hash,
  };
});
const deployKey = (page, rel, to) => page.evaluate(([r, t]) => [...document.querySelectorAll('table.dps tbody tr.pick')].find((x) => x.cells[0].textContent === r && x.cells[1].textContent === t).dataset.key, [rel, to]);

async function deployRowsOpenAlone(browser) {
  const { context, page, errors } = await open(browser, '#tab=deploys');
  try {
    await page.waitForSelector('table.dps tbody tr.pick', { timeout: 20000 });
    await page.waitForFunction(() => document.querySelectorAll('table.dps tbody tr.pick').length === 3, null, { timeout: 10000 });
    const charlie = await deployKey(page, 'v806', 'charlie');
    const alpha = await deployKey(page, 'v806', 'alpha');
    await page.focus(`table.dps tr.pick[data-key="${charlie}"]`);
    await page.keyboard.press('Enter');
    await frames(page, 2);
    const c = await deployPanel(page);
    expect(c.on && c.name === 'v806' && c.sub.startsWith('to charlie'), `charlie panel: ${JSON.stringify(c)}`);
    expect(c.open.join(',') === charlie && c.focus === 'drawer', `open ${c.open.join(',')}, focus ${c.focus}`);
    expect(c.hash.includes(`row=${charlie}`), `hash ${c.hash}`);
    expect(await page.evaluate(() => document.querySelectorAll('table.dps .dpopen, table.dps tr[aria-expanded]').length === 0), 'an inline detail or aria-expanded is left');
    const served = await page.evaluate(() => [...document.querySelectorAll('table.dps tbody tr.pick')].map((r) => r.cells[7].textContent));
    expect(served.every((t) => t === '—'), `slot rows show served marks: ${served.join(',')}`);
    await page.click(`table.dps tr.pick[data-key="${alpha}"] td.dsub`);
    await frames(page, 2);
    const a = await deployPanel(page);
    expect(a.on && a.name === 'v806' && a.sub.startsWith('to alpha') && a.open.join(',') === alpha, `alpha panel: ${JSON.stringify(a)}`);
    expect(a.sub !== c.sub && a.text !== c.text, 'two v806 rows open the same panel');
    const inside = await page.evaluate(() => {
      const dr = document.querySelector('.dpdr');
      return {
        buttons: [...dr.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')).join(','),
        links: [...dr.querySelectorAll('a')].every((x) => x.href.startsWith('https://github.com/ZeroNerodaHero/')),
        forms: dr.querySelectorAll('form, input, select, textarea, dialog, [popover]').length,
      };
    });
    expect(inside.buttons === 'previous deploy,next deploy,close' && inside.links && !inside.forms, `the panel holds ${JSON.stringify(inside)}`);
    const before = FAKE.posts.length;
    for (const label of ['previous deploy', 'next deploy', 'next deploy', 'close']) {
      const b = await page.$(`.dpdr .dr-nav button[aria-label="${label}"]:not([disabled])`);
      if (b) await b.click();
      await frames(page, 2);
      expect(await page.evaluate(() => !document.querySelector('dialog[open], :popover-open')), `${label} opened a dialog`);
    }
    expect(FAKE.posts.length === before, 'the panel sent something');
    const shut = await deployPanel(page);
    expect(!shut.on && shut.focus && shut.focus !== 'drawer', `close left ${JSON.stringify(shut)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'two v806 slot rows open their own panels; no inline row, no served marks; the panel holds only its arrows and close, and sends nothing';
  } finally {
    await context.close();
  }
}

async function deployDrawerWalk(browser) {
  const { context, page, errors } = await open(browser, '#tab=deploys');
  try {
    await page.waitForFunction(() => document.querySelectorAll('table.dps tbody tr.pick').length === 12, null, { timeout: 20000 });
    await page.click('table.dps tbody tr.pick[data-key="m699"] td.dsub');
    await frames(page, 2);
    let s = await deployPanel(page);
    expect(s.on && s.name === 'v699' && s.count === '2 of 12' && s.focus === 'drawer', `v699: ${JSON.stringify(s)}`);
    expect(await page.evaluate(() => [...document.querySelectorAll('.dpdr .kv a')].some((a) => a.textContent === 'bbbbbbb' && a.dataset.tip === 'b'.repeat(40))), 'the commit is not a short link with the full hash in its hint');
    for (const want of ['commitbbbbbbb', '#901', 'change 699 (#901)', 'beforev698', 'buildbbbbbbb', 'pl-amy', 'to main']) expect(s.text.includes(want), `the v699 panel lacks ${want}: ${s.text}`);
    expect(s.hash.includes('row=m699'), `hash ${s.hash}`);
    await page.keyboard.press('ArrowDown');
    s = await deployPanel(page);
    expect(s.name === 'v698' && s.count === '3 of 12' && s.open.join(',') === 'm698' && s.focus === 'drawer', `ArrowDown: ${JSON.stringify(s)}`);
    await page.click('.dpdr button[aria-label="previous deploy"]');
    await page.keyboard.press('k');
    s = await deployPanel(page);
    expect(s.name === 'v700' && s.count === '1 of 12', `up twice: ${JSON.stringify(s)}`);
    expect(await page.evaluate(() => document.querySelector('.dpdr button[aria-label="previous deploy"]').disabled), 'the first row can still step up');
    await page.keyboard.press('Escape');
    s = await deployPanel(page);
    expect(!s.on && s.focus === 'm700' && !s.hash.includes('row='), `Escape: ${JSON.stringify(s)}`);
    await page.click('table.dps tbody tr.pick[data-key="m690"] td.dsub');
    await page.click('.dpdr button[aria-label="close"]');
    s = await deployPanel(page);
    expect(!s.on && s.focus === 'm690', `close: ${JSON.stringify(s)}`);
    await page.goto(`${FAKE.url}/#tab=deploys&row=m695`, { waitUntil: 'domcontentloaded' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.dpdr.on', { timeout: 20000 });
    s = await deployPanel(page);
    expect(s.name === 'v695' && s.count === '6 of 12' && s.open.join(',') === 'm695', `from the hash: ${JSON.stringify(s)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a row opens its facts, arrows and buttons step in table order with the count, Escape and close return focus, the hash reopens it';
  } finally {
    await context.close();
  }
}

const stripRects = (page) => page.evaluate(() => [...document.querySelectorAll('.slot-strip .scard')].map((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(','); }).join('|'));

async function deployDrawerHoldsStill(browser) {
  const { context, page, errors } = await open(browser, '#tab=deploys');
  try {
    await page.waitForFunction(() => document.querySelectorAll('table.dps tbody tr.pick').length === 12, null, { timeout: 20000 });
    await page.waitForTimeout(400);
    const strip = await stripRects(page);
    await page.evaluate(() => { window.__sec = document.querySelector('.dpsec'); window.__table = document.querySelector('table.dps'); });
    await page.click('table.dps tbody tr.pick[data-key="m699"] td.dsub');
    await page.waitForTimeout(300);
    const kept = await page.evaluate(() => ({ sec: window.__sec.isConnected && window.__sec === document.querySelector('.dpsec'), table: window.__table.isConnected }));
    expect(kept.sec && kept.table, `opening the panel rebuilt the tab: ${JSON.stringify(kept)}`);
    expect(await stripRects(page) === strip, 'opening the panel moved the slot boxes');
    await page.evaluate(() => { window.__dr = document.querySelector('.dpdr'); window.__head = document.querySelector('.dpdr .dr-head'); });
    await polls(page, '/api/monitor/deploys', 1);
    let r = await page.evaluate(() => ({ dr: window.__dr.isConnected && window.__dr.classList.contains('on'), head: window.__head.isConnected }));
    expect(r.dr && r.head, `an unchanged poll rebuilt the panel: ${JSON.stringify(r)}`);
    FAKE.setSlots((o) => ({ ...o, slots: o.slots.map((x) => (x.slot === 'charlie' ? { ...x, version: 'v699' } : x)) }));
    await polls(page, '/api/monitor/slots', 1, 40000);
    await page.waitForTimeout(200);
    r = await page.evaluate(() => ({ dr: window.__dr.isConnected && window.__dr === document.querySelector('.dpdr') && window.__dr.classList.contains('on'), text: window.__dr.textContent }));
    expect(r.dr && r.text.includes('alpha, charlie'), `a change did not update the same panel: ${JSON.stringify(r).slice(0, 300)}`);
    FAKE.setDeploys((o) => ({ ...o, log: { ...o.log, deploys: o.log.deploys.filter((d) => d.release !== 'v699') } }));
    await polls(page, '/api/monitor/deploys', 1);
    await page.waitForTimeout(200);
    const s = await deployPanel(page);
    expect(!s.on && !s.hash.includes('row='), `the panel stayed after its row left: ${JSON.stringify(s).slice(0, 300)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'opening keeps the tab and the slot boxes, the panel is the same node over polls, updates in place, closes when its row leaves';
  } finally {
    await context.close();
  }
}

const deployTable = (page) => page.evaluate(() => {
  const view = document.querySelector('.dpview:not([hidden])');
  const dr = document.querySelector('.dpdr').getBoundingClientRect();
  const q = (x) => Math.round(x * 100) / 100;
  const box = (e) => { const r = e.getBoundingClientRect(); return [q(r.x), q(r.y), q(r.width), q(r.height)].join(','); };
  const last = [...view.querySelectorAll('thead th')].filter((t) => t.offsetWidth).pop();
  return {
    at: [...view.querySelectorAll('thead th, tbody tr, tbody tr:first-child td, .tcard, h2')].map(box).join('|'),
    left: view.scrollLeft,
    top: view.scrollTop,
    wide: view.clientWidth,
    panel: dr.left,
    last: last ? last.getBoundingClientRect().right : 0,
    room: !!view.querySelector('.dproom'),
  };
});

async function panelOverTable(browser, viewport) {
  const { context, page, errors } = await open(browser, '#tab=deploys', { viewport });
  const at = `${browser.browserType().name()} ${viewport.width}x${viewport.height}`;
  const held = async (was, what) => {
    await page.waitForTimeout(300);
    const now = await deployTable(page);
    expect(now.at === was.at && now.wide === was.wide && now.left === was.left && now.top === was.top, `${at}: ${what} moved the table: ${JSON.stringify(was)} → ${JSON.stringify(now)}`);
    return now;
  };
  const reach = async (what) => {
    await page.evaluate(() => { document.querySelector('.dpview:not([hidden])').scrollLeft = 99999; });
    const r = await deployTable(page);
    expect(r.last <= r.panel - 6 && r.left > 0, `${at}: the last column of ${what} ends at ${r.last}, the panel begins at ${r.panel}`);
  };
  const drag = async (by) => {
    const g = await page.evaluate(() => { const r = document.querySelector('.dpdr .grip').getBoundingClientRect(); return [r.x + r.width / 2, r.y + 40]; });
    await page.mouse.move(g[0], g[1]);
    await page.mouse.down();
    await page.mouse.move(g[0] + by, g[1], { steps: 6 });
    await page.mouse.up();
  };
  const row = (key) => `table.dps tr.pick[data-key="${key}"] td:first-child`;
  try {
    await page.waitForFunction(() => document.querySelectorAll('table.dps tbody tr.pick').length === 12, null, { timeout: 20000 });
    await page.waitForTimeout(500);
    const closed = await deployTable(page);
    await page.click(row('m699'));
    await held(closed, 'opening');
    await page.keyboard.press('ArrowDown');
    await held(closed, 'a step');
    const before = (await deployTable(page)).panel;
    await drag(-90);
    const wider = await held(closed, 'a drag of the grip');
    expect(Math.abs(before - 90 - wider.panel) < 2, `${at}: the grip went from ${before} to ${wider.panel}`);
    await reach('deploys');
    const far = (await deployTable(page)).left;
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(100);
    expect((await deployTable(page)).left === far, `${at}: a step scrolled sideways`);
    FAKE.setDeploys((o) => ({ ...o, log: { ...o.log, deploys: o.log.deploys.map((d) => (d.release === 'v698' ? { ...d, subject: 'changed while open' } : d)) } }));
    await page.evaluate(() => { window.__sec = document.querySelector('.dpsec'); });
    await page.waitForFunction(() => window.__sec !== document.querySelector('.dpsec'), null, { timeout: 70000 });
    expect((await deployTable(page)).left === far, `${at}: a table drawn again lost its place at the side`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const back = await deployTable(page);
    expect(!back.room && back.left <= closed.last - closed.wide + 400 && (await page.evaluate(() => { const v = document.querySelector('.dpview:not([hidden])'); return v.scrollLeft <= v.firstElementChild.scrollWidth - v.clientWidth; })), `${at}: closing left ${JSON.stringify(back)}`);
    await page.evaluate(() => { const v = document.querySelector('.dpview:not([hidden])'); v.scrollLeft = 0; v.scrollTop = 99999; });
    const low = await deployTable(page);
    const key = await page.evaluate(() => [...document.querySelectorAll('table.dps tr.pick')].slice(-2)[0].dataset.key);
    await page.click(row(key));
    await held(low, 'opening at the end');
    await page.evaluate(() => { document.querySelector('.dpview:not([hidden])').scrollTop = 99999; });
    await held(low, 'the end of the list with the panel open');
    await page.keyboard.press('Escape');
    await held(low, 'closing at the end');

    await page.click('.dpside button[data-sub="timeline"]');
    await page.waitForTimeout(200);
    const line = await deployTable(page);
    await page.click('#dp-timeline .tcard[data-key="m699"]', { position: { x: 8, y: 8 } });
    await held(line, 'opening on the timeline');
    await page.keyboard.press('Escape');
    await held(line, 'closing on the timeline');

    await page.click('.dpside button[data-sub="builds"]');
    await page.waitForSelector('#dp-builds .bdep:not([disabled])', { timeout: 20000 });
    await page.waitForTimeout(300);
    const builds = await deployTable(page);
    await page.evaluate(() => { location.hash = '#tab=deploys&sub=builds&row=m699'; });
    await page.waitForSelector('.dpdr.on', { timeout: 5000 });
    await held(builds, 'the panel over builds');
    const spot = () => page.evaluate(() => {
      const b = document.querySelector('#dp-builds tr[data-build="bbbbbbb"] .bdep');
      const r = b.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, own: b.contains(hit), panel: !!hit && !!hit.closest('.dpdr') };
    });
    const under = await spot();
    expect(under.panel && !under.own, `${at}: a deploy button is drawn over the panel: ${JSON.stringify(under)}`);
    const pane = await page.evaluate(() => { const r = document.querySelector('.dpview:not([hidden])').getBoundingClientRect(); return [r.x + 30, r.y + 60]; });
    await page.mouse.move(pane[0], pane[1]);
    for (let i = 0; i < 12 && !(await spot()).own; i += 1) { await page.mouse.wheel(400, 0); await page.waitForTimeout(120); }
    const out = await spot();
    expect(out.own, `${at}: the wheel does not bring a deploy button out: ${JSON.stringify(out)}`);
    await page.waitForTimeout(600);
    await page.mouse.click(out.x, out.y);
    await page.waitForSelector('.bchoice:popover-open', { timeout: 5000 });
    expect((await deployPanel(page)).on, `${at}: the deploy choice closed the panel`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.bchoice'), null, { timeout: 5000 });
    await page.keyboard.press('Escape');
    await held(builds, 'closing over builds');
    expect(!errors.length, `${at}: page errors: ${errors.join(' | ')}`);
  } finally {
    await context.close();
  }
}

async function deployPanelOverTable(browser) {
  const sizes = [{ width: 1440, height: 560 }, { width: 1000, height: 560 }];
  const safari = guardBrowser(await webkit.launch());
  try {
    for (const b of [browser, safari]) {
      for (const size of sizes) {
        FAKE.reset({ me: 'github' });
        FAKE.setDeploys(tagged());
        await panelOverTable(b, size);
      }
    }
  } finally {
    await safari.close();
  }
  return 'in chromium and webkit, wide and narrow: opening, steps, a drag and closing leave every column and row in place, the last column comes out from under the panel, a deploy button of builds is pressed beside it';
}

async function deployDrawerWithTheRest(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github' });
  try {
    await page.click('.dpside button[data-sub="deploys"]');
    await page.click('.scard[data-slot="alpha"]');
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    await page.click('table.dps tbody tr.pick[data-key="m699"] td.dsub');
    await frames(page, 2);
    let s = await deployPanel(page);
    expect(s.on && s.name === 'v699' && await page.evaluate(() => !document.querySelector('.spick:popover-open')), 'opening the panel left the version picker open');
    await page.click('.dpside button[data-sub="builds"]');
    await frames(page, 2);
    s = await deployPanel(page);
    expect(!s.on && /[#&]sub=builds(&|$)/.test(await page.evaluate(() => location.hash)), 'the builds view kept the deploy panel open');
    await choiceOpen(page, 'bbbbbbb');
    await page.click('.dpside button[data-sub="timeline"]');
    await frames(page, 2);
    expect(await page.evaluate(() => !document.querySelector('.bchoice:popover-open')), 'leaving builds left the deploy choice open');
    await page.click('#dp-timeline .tcard[data-key="m698"]');
    await frames(page, 2);
    s = await deployPanel(page);
    expect(s.on && s.name === 'v698', 'a timeline row did not open its panel');
    await page.click('.dpside button[data-sub="deploys"]');
    await frames(page, 2);
    s = await deployPanel(page);
    expect(s.on && s.name === 'v698' && await page.evaluate(() => document.querySelector('table.dps tr.pick.open').dataset.key === 'm698'), 'the panel did not stay open from the timeline to the deploys view');
    await page.click('.scard[data-slot="main"]');
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    const above = (id) => page.evaluate((i) => { const d = document.getElementById(i); const r = d.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return d.open && d.contains(t); }, id);
    await page.evaluate(() => [...document.querySelectorAll('.spick-row')].find((r) => r.querySelector('.spick-rel').textContent === 'v824').click());
    await page.waitForFunction(() => document.getElementById('slot-promote').open, null, { timeout: 5000 });
    expect(await above('slot-promote'), 'the confirm is not above the panel');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('slot-promote').open, null, { timeout: 5000 });
    s = await deployPanel(page);
    expect(s.on && s.name === 'v698', `closing the confirm closed the panel: ${JSON.stringify(s).slice(0, 200)}`);
    await page.evaluate(() => { document.getElementById('note-text').textContent = 'saved'; document.getElementById('note').showModal(); });
    expect(await above('note'), 'the note is not above the panel');
    await page.keyboard.press('Escape');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'the panel closes the picker, builds closes the panel, leaving builds closes the choice, the panel carries from timeline to deploys, a confirm and a note open above it';
  } finally {
    await context.close();
  }
}

async function deployDrawerPhone(browser) {
  const { context, page, errors } = await open(browser, '#tab=deploys', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await page.waitForFunction(() => document.querySelectorAll('table.dps tbody tr.pick').length === 12, null, { timeout: 20000 });
    await page.waitForTimeout(400);
    const strip = await stripRects(page);
    await page.tap('table.dps tbody tr.pick[data-key="m699"] td:first-child');
    await page.waitForTimeout(300);
    let s = await deployPanel(page);
    expect(s.on && s.name === 'v699', `tap: ${JSON.stringify(s).slice(0, 200)}`);
    const box = await page.evaluate(() => {
      const r = document.querySelector('.dpdr').getBoundingClientRect();
      const c = document.querySelector('.dpdr button[aria-label="close"]').getBoundingClientRect();
      const st = document.querySelector('.dpdr .dr-stats');
      const rows = new Map();
      for (const t of st.children) { const b = t.getBoundingClientRect(); rows.set(Math.round(b.top), (rows.get(Math.round(b.top)) || 0) + b.width); }
      const w = st.getBoundingClientRect().width;
      const a = [...document.querySelectorAll('.dpdr .kv a')].find((x) => x.href.includes('/commit/'));
      return { l: Math.round(r.left), r: Math.round(r.right), b: Math.round(r.bottom), cr: c.right, blank: Math.max(0, ...[...rows.values()].map((x) => Math.round(w - x - 4))), sha: a.textContent, tip: a.dataset.tip || '' };
    });
    expect(box.l === 0 && box.r === 390 && box.b === 844 && box.cr <= 390, `the panel is not a full-width sheet: ${JSON.stringify(box)}`);
    expect(box.blank === 0, `the tiles leave ${box.blank} px blank`);
    expect(box.sha === 'bbbbbbb' && box.tip === 'b'.repeat(40), `commit shows ${box.sha}, hint ${box.tip}`);
    expect(await stripRects(page) === strip, 'the panel moved the slot boxes on a phone');
    await page.tap('.dpdr button[aria-label="next deploy"]');
    s = await deployPanel(page);
    expect(s.name === 'v698' && s.count === '3 of 12', `next on a phone: ${JSON.stringify(s).slice(0, 200)}`);
    await page.tap('.dpdr button[aria-label="close"]');
    await page.waitForTimeout(300);
    s = await deployPanel(page);
    expect(!s.on && s.focus === 'm698', `close on a phone: ${JSON.stringify(s).slice(0, 200)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    await page.goto(`${FAKE.url}/#tab=endpoints`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
    await page.tap('table.eps tr.ep >> nth=1');
    await page.waitForSelector('.drawer.on', { timeout: 10000 });
    await page.waitForTimeout(300);
    const ep = await page.evaluate(() => { const r = document.querySelector('.drawer.on').getBoundingClientRect(); return [r.left, r.right, r.bottom].map(Math.round).join(','); });
    expect(ep === '0,390,844', `the endpoints drawer on a phone spans ${ep}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'at 390x844 a tap opens a full-width sheet with no blank tile and a short commit, steps, closes back to the row, the slot boxes hold; endpoints gets the same sheet';
  } finally {
    await context.close();
  }
}

async function staleCheckTurnsStale(browser) {
  FAKE.reset({ clock: 'live', baseNow: true });
  const { context, page, errors } = await open(browser, '#tab=containers&view=table');
  try {
    const row = 'tr.ctr[data-id="hub/api"]';
    await page.waitForSelector(row, { timeout: 20000 });
    await page.click(`${row} td:nth-child(3)`);
    await frames(page);
    const read = () => page.evaluate((r) => {
      const tr = document.querySelector(r);
      const dot = tr.querySelectorAll('.hd')[1];
      const http = [...document.querySelectorAll('.ctitle .hrow')].find((x) => x.querySelector('b') && x.querySelector('b').textContent === 'http');
      const w = http && http.querySelector('.hhead > span:last-child');
      return { g: [...dot.classList].find((k) => k.startsWith('h-')), tip: dot.dataset.tip, word: w ? w.textContent : null, wordCls: w ? w.className : null };
    }, row);
    const before = await read();
    expect(before.g === 'h-ok' && before.word === 'ok', `a fresh http check reads ${JSON.stringify(before)}`);
    await page.evaluate((r) => { window.__row = document.querySelector(r); window.__name = window.__row.children[1]; }, row);
    await page.waitForFunction((r) => {
      const dot = document.querySelector(r).querySelectorAll('.hd')[1];
      return dot.classList.contains('h-warn');
    }, row, { timeout: 70000, polling: 500 });
    await frames(page);
    const after = await read();
    expect(after.g === 'h-warn' && /^stale/.test(after.tip), `the dot reads ${JSON.stringify(after)}`);
    expect(after.word === 'stale' && after.wordCls === 'ht-warn', `the detail reads ${after.word} (${after.wordCls})`);
    const kept = await page.evaluate((r) => document.querySelector(r) === window.__row && window.__name.isConnected, row);
    expect(kept, 'the row was rebuilt to show stale');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'an http check the monitor stops refreshing turns stale on the dot, its hint and the detail, in place';
  } finally {
    await context.close();
  }
}

const VIEWS = [
  ['host', '#tab=host&box=hub', '.side tr.err'],
  ['machines', '#tab=containers', '.fcard .fctr'],
  ['table', '#tab=containers&view=table', 'tr.ctr'],
  ['arch', '#tab=containers&view=arch&node=hub%2Fapi', '.np-head'],
  ['map', '#tab=containers&view=map&see=box%3Aapi', '.mapv .np-head'],
  ['endpoints', '#tab=endpoints', 'table.eps tr.ep'],
  ['calls', '#tab=calls', 'table.eps tr.ep'],
  ['deploys', '#tab=deploys', 'table.dps tr.pick'],
  ['built', '#tab=built', '.bte'],
  ['mod', '#tab=mod', '#mod-allow tbody tr'],
  ['settings', '#tab=settings', '.setcard'],
];

async function eachView(browser, fn, opts = {}) {
  const out = [];
  for (const [name, hash, ready] of VIEWS) {
    const { context, page, errors } = await open(browser, hash, opts);
    try {
      await page.waitForSelector(ready, { timeout: 20000 });
      await answered(page, /^\/api\/monitor$/, 1);
      await frames(page);
      if (name === 'endpoints') {
        const series = FAKE.after('/api/monitor/timings/series', 1);
        await page.click('table.eps tr.ep >> nth=0');
        await series;
        await page.waitForSelector('.drawer.on .dr-body canvas', { timeout: 10000 });
        await page.click('.drawer .fbar .seg button >> nth=1').catch(() => {});
        await frames(page);
      }
      out.push([name, await fn(page, name)]);
      expect(!errors.length, `${name}: page errors: ${errors.join(' | ')}`);
    } finally {
      await context.close();
    }
  }
  return out;
}

async function noTitlesAnywhere(browser) {
  FAKE.reset({ me: 'github' });
  const got = await eachView(browser, (page) => page.evaluate(() => [...document.querySelectorAll('[title], svg title')].map((e) => `${e.tagName.toLowerCase()}.${e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className}`)));
  const bad = got.filter(([, t]) => t.length).map(([n, t]) => `${n}: ${t.length} (${t.slice(0, 3).join(', ')})`);
  expect(!bad.length, `[title] left: ${bad.join('; ')}`);
  return `no [title] on ${got.length} views`;
}

async function hintsFollowHoverAndKeys(browser) {
  const out = [];
  const shown = (page) => page.evaluate(() => !document.getElementById('hint').hidden);
  FAKE.reset();
  {
    const { context, page, errors } = await open(browser, '#tab=endpoints');
    try {
      await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
      const sortBtn = 'table.eps th button >> nth=1';
      await page.hover(sortBtn);
      expect(await shown(page), 'hovering a sort head shows no hint');
      await page.mouse.move(5, 790);
      expect(!(await shown(page)), 'leaving the sort head left the hint up');
      await page.hover('.strip .allc');
      await page.mouse.down();
      await page.mouse.up();
      expect(!(await shown(page)), 'a click on a hinted button left the hint up');
      await page.mouse.move(5, 790);
      expect(!(await shown(page)), 'leaving after a click left the hint up');
      await page.focus('.strip .card[data-card="in|http"]');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await frames(page);
      await page.evaluate(() => document.querySelector('.strip .kfold').focus());
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      expect(await shown(page), 'keyboard focus on a hinted button shows no hint');
      expect(await previousTabbable(page, 'table.eps th button'), 'no tab stop before the sort heads');
      await page.keyboard.press('Tab');
      expect(await shown(page), 'Tab onto a sort head shows no hint');
      await page.keyboard.press('Enter');
      await frames(page, 3);
      expect(await page.evaluate(() => document.activeElement && document.activeElement.matches('table.eps th button')), 'sorting lost the focus on the sort head');
      expect(!(await shown(page)), 'the refocus after a sort brought the hint back');
      await page.click('.strip .card[data-card="in|http"]');
      await page.mouse.move(5, 790);
      expect(await page.getAttribute('.strip .card[data-card="in|http"]', 'aria-pressed') === 'true', 'a picked card lost its picked look');
      await page.hover('.strip .allc');
      await page.keyboard.press('Escape');
      expect(!(await shown(page)), 'Escape left the hint up');
      const series = FAKE.after('/api/monitor/timings/series', 1);
      await page.click('table.eps tr.ep >> nth=0');
      await series;
      await page.waitForSelector('.drawer.on', { timeout: 5000 });
      await page.hover('.drawer .dr-nav button >> nth=1');
      expect(await shown(page), 'no hint on the drawer button');
      await page.keyboard.press('Escape');
      await frames(page);
      expect(!(await shown(page)) && !(await page.$('.drawer.on')), 'one Escape did not close both the hint and the drawer');
      await page.click('.tbar .fbtn');
      await page.hover('.tbar .fbtn');
      await page.waitForSelector('.tbar .fmenu:not([hidden])', { timeout: 3000 });
      await page.focus('.tbar .fmenu .fitem');
      await page.hover('.tbar .fbtn');
      await page.keyboard.press('Escape');
      await frames(page);
      expect(await page.isHidden('.tbar .fmenu'), 'one Escape did not close the timings filter menu');
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push('hover, leave, click, focus and Escape on endpoints, drawer and filter menu');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page, errors } = await open(browser, '#tab=containers&view=arch');
    try {
      await page.waitForSelector('svg.arch g.node', { timeout: 20000 });
      await page.click('.afbtn');
      await page.hover('.afclear').catch(() => {});
      await page.hover('.afbtn');
      await page.keyboard.press('Escape');
      await frames(page);
      expect(await page.isHidden('.afmenu'), 'one Escape did not close the architecture filter menu');
      await page.click('.afbar .tags button >> nth=0');
      await page.mouse.move(5, 790);
      const chip = await page.evaluate(() => { const c = document.querySelector('.afchip'); const cs = getComputedStyle(c); return { b: cs.borderTopColor, c: cs.color }; });
      expect(chip.b === 'rgb(79, 139, 255)' && chip.c === 'rgb(79, 139, 255)', `a chosen chip reads ${JSON.stringify(chip)}`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push('arch menu Escape, chosen chip blue');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page, errors } = await open(browser, '#tab=calls');
    try {
      await page.waitForSelector('#box button', { timeout: 20000 });
      await page.focus('#box button');
      await page.keyboard.press('ArrowDown');
      await frames(page);
      expect(await page.getAttribute('#box button', 'aria-expanded') === 'true', 'the box picker did not open from the keyboard');
      expect(!(await shown(page)), 'opening the box picker from the keyboard left a hint up');
      await page.keyboard.press('Escape');
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    } finally {
      await context.close();
    }
  }
  {
    const { context, page, errors } = await open(browser, '#tab=deploys');
    try {
      await page.waitForSelector('.scard[data-slot="alpha"]', { timeout: 20000 });
      await page.click('.scard[data-slot="alpha"]');
      await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
      await page.evaluate(() => document.querySelector('table.dps th .tipped').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })));
      expect(await shown(page), 'no hint over the open picker');
      await page.keyboard.press('Escape');
      await frames(page);
      expect(!(await page.$('.spick:popover-open')), 'one Escape did not close the version picker');
      await page.evaluate(() => { const n = document.getElementById('note'); document.getElementById('note-text').textContent = 'x'; n.showModal(); });
      await page.evaluate(() => document.querySelector('table.dps th .tipped').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })));
      expect(await shown(page), 'no hint under the open dialog');
      await page.keyboard.press('Escape');
      await frames(page);
      expect(!(await page.evaluate(() => document.getElementById('note').open)), 'one Escape did not close a dialog');
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push('picker and dialog close on one Escape');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await open(browser, '#tab=containers&view=table');
    try {
      await page.waitForSelector('tr.ctr', { timeout: 20000 });
      const empties = await page.evaluate(() => [...document.querySelectorAll('[data-tip]')].filter((e) => !e.dataset.tip).length);
      expect(!empties, `${empties} elements carry an empty data-tip`);
      const cell = 'tr.ctr[data-id="hub/caddy"] td:nth-child(2)';
      await page.hover(cell);
      expect(await shown(page), 'a container name cell with an image shows no hint');
      await page.hover('tr.ctr[data-id="hub/api"] .hd >> nth=0');
      const id = 'hub/api';
      await polls(page, '/api/monitor', 1);
      const h = await page.evaluate(() => { const a = document.querySelector('.tip-open'); return { shown: !document.getElementById('hint').hidden, id: a && a.closest('tr.ctr') ? a.closest('tr.ctr').dataset.id : null }; });
      expect(h.shown && h.id === id, `a hint did not stay on its row across a poll: ${JSON.stringify(h)}`);
      out.push('no empty tips, a hint stays on its row across a poll');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await open(browser, '#tab=host&box=hub', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      await page.waitForSelector('.side tr.err', { timeout: 20000 });
      await page.tap('.side .surl');
      expect(await shown(page), 'a tap on a hinted label shows no hint');
      await page.tap('.side .bar i >> nth=23');
      expect(await shown(page), 'a tap on a hinted data cell shows no hint');
      await page.tap('.side h3 >> nth=0');
      expect(!(await shown(page)), 'a tap elsewhere left the hint up');
      const before = await page.evaluate(() => location.hash);
      await page.tap('.mrow .mcard[data-box="test-machine"]');
      await frames(page, 3);
      expect(!(await shown(page)), 'a tap on a hinted link left a hint');
      expect((await page.evaluate(() => location.hash)) !== before, 'a tap on the machine card did not pick it');
      out.push('touch: tap shows on labels and cells, hides elsewhere, a button tap only acts');
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

const DATA_WORD = /\d|^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec),?$|^[AP]M$|^[A-Z0-9_]+$|^\/|^https?:|^#|^@|^pl-|^v\d|hub|test-machine|eve-thinkpad|nodentity|^GET$|^POST$|^SELECT$|^CT\)?$|America\/Chicago|^\(CT\)$|KiB|MiB|GiB|Mbit|kbit|bit\/s|^[a-f0-9]{7,}$/;
async function copyIsShortAndLowercase(browser) {
  FAKE.reset({ me: 'readonly' });
  const got = await eachView(browser, (page) => page.evaluate(() => {
    const out = [];
    const skip = (e) => !!e.closest('td, pre, .mono, svg, .evlist, .dr-name, .spick-subj, .fmsg, .hout, .np-head .name, .name, .mname, .fn, #mod-summary b + span, .notices .no, .tnotes, .ksum, .s-rel, .s-meta, .s-foot, .kv span, .desc, .afnote, .spick-sub, .mapc, .mapv > .side p, .mapv > .side .links, .bte, .btday li');
    const walk = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const p = n.parentElement;
      if (!p || skip(p) || !p.getClientRects().length) continue;
      const t = n.textContent.trim();
      if (t) out.push(['text', t]);
    }
    for (const e of document.querySelectorAll('#app [aria-label], #app [data-tip], #app [placeholder], #hint')) {
      for (const k of ['aria-label', 'data-tip', 'placeholder']) if (e.getAttribute(k)) out.push([k, e.getAttribute(k)]);
    }
    return out;
  }));
  const bad = new Set();
  for (const [view, items] of got) {
    for (const [kind, text] of items) {
      for (const piece of text.split(/ · |\n|: /)) {
        const words = piece.split(/\s+/).filter(Boolean).filter((w) => !DATA_WORD.test(w));
        if (words.length > 8) bad.add(`${view} ${kind} long: "${piece}"`);
        const caps = words.filter((w) => /[A-Z]/.test(w) && !/^[A-Z0-9_./-]+$/.test(w));
        if (caps.length) bad.add(`${view} ${kind} caps: "${piece}"`);
      }
    }
  }
  const upper = await (async () => {
    const { context, page } = await open(browser, '#tab=host&box=hub');
    try {
      await page.waitForSelector('.side', { timeout: 20000 });
      return await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).textTransform === 'uppercase').length);
    } finally {
      await context.close();
    }
  })();
  expect(!upper, `${upper} elements still force capitals`);
  expect(!bad.size, [...bad].slice(0, 12).join(' | '));
  return `every fixed string on ${got.length} views is 8 words or fewer and lowercase`;
}

const BOX_GROUPS = '.views, .btnav, .mtiles, .dpside, .tl, .seg, .fmenu, .links, .card, th, .azoom, .scard-wrap, .spick, .setopts, .setnav, .agrp';
async function buttonsAreBoxed(browser) {
  FAKE.reset({ me: 'readonly' });
  const got = await eachView(browser, (page, name) => page.evaluate(([groups, view]) => {
    const loose = [...document.querySelectorAll('button')].filter((b) => !b.classList.contains('btn') && !b.closest(groups) && !b.matches('.setopt, .setitem')).map((b) => `${b.className || b.textContent}`);
    const rest = [];
    const want = view === 'calls' ? ['#box > button'] : view === 'machines' ? ['.fcard .btn.name'] : view === 'endpoints' ? ['button.grp-head', '.card .c-line button'] : view === 'arch' || view === 'map' ? ['.np-head .npx'] : [];
    for (const s of want) {
      const e = document.querySelector(s);
      if (!e) { rest.push(`${s} missing`); continue; }
      const cs = getComputedStyle(e);
      if (cs.borderTopWidth !== '1px' || cs.borderTopStyle !== 'solid' || cs.borderTopColor === 'rgba(0, 0, 0, 0)') rest.push(`${s} has no box at rest`);
    }
    const heights = [...new Set([...document.querySelectorAll('.btn')].filter((b) => b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden').map((b) => Math.round(b.getBoundingClientRect().height)))];
    return { loose, rest, heights };
  }, [BOX_GROUPS, name]));
  const sizes = [...new Set(got.flatMap(([, r]) => r.heights))].sort((a, b) => a - b);
  expect(sizes.every((h) => h === 20 || h === 26), `button heights ${sizes.join(', ')} px, want 20 and 26`);

  const bad = got.flatMap(([n, r]) => [...r.loose.map((x) => `${n}: loose button ${x}`), ...r.rest.map((x) => `${n}: ${x}`)]);
  expect(!bad.length, bad.slice(0, 10).join(' | '));
  const { context, page } = await open(browser, '#tab=deploys');
  try {
    await page.waitForSelector('#slot-promote-go', { state: 'attached', timeout: 20000 });
    const go = await page.evaluate(() => ['slot-promote-go'].map((id) => { const d = document.getElementById(id).closest('dialog'); d.showModal(); const cs = getComputedStyle(document.getElementById(id)); const r = [cs.color, cs.minWidth]; d.close(); return r; }));
    expect(go.every(([c, w]) => c === 'rgb(154, 163, 178)' && w === '84px'), `the confirms read ${JSON.stringify(go)}`);
  } finally {
    await context.close();
  }
  return 'every button is .btn or in its group; the picker, machine name, direction heads, 4xx/5xx and panel close are boxed; the confirms keep colour and 84 px';
}

async function smallLooks(browser) {
  const { context, page } = await open(browser, '#tab=deploys');
  try {
    await page.waitForSelector('table.dps tr.pick a', { timeout: 20000 });
    const rels = await page.$$eval('table.dps a[target="_blank"]', (as) => [...new Set(as.map((a) => a.rel))]);
    expect(rels.length === 1 && rels[0] === 'noopener noreferrer nofollow', `github links rel ${rels.join(' / ')}`);
    const before = await page.evaluate(() => getComputedStyle(document.querySelector('.drawer') || document.body, '::before').content);
    const mid = await page.evaluate(() => {
      const d = document.getElementById('slot-promote');
      d.showModal();
      const label = d.querySelector('label');
      const box = d.querySelector('#slot-promote-voice').getBoundingClientRect();
      const r = document.createRange();
      r.selectNodeContents(label);
      const t = r.getBoundingClientRect();
      const dr = d.getBoundingClientRect();
      d.close();
      return { mid: (box.left + t.right) / 2, centre: dr.left + dr.width / 2 };
    });
    expect(Math.abs(mid.mid - mid.centre) <= 1, `the include-voice tick sits ${Math.round(mid.mid - mid.centre)} px off centre`);
    void before;
  } finally {
    await context.close();
  }
  const { context: c2, page: p2 } = await open(browser, '#tab=endpoints');
  try {
    await p2.waitForSelector('.drawer', { state: 'attached', timeout: 20000 });
    const content = await p2.evaluate(() => getComputedStyle(document.querySelector('.drawer'), '::before').content);
    expect(content === 'none' || content === 'normal', `the drawer still draws a ::before (${content})`);
  } finally {
    await c2.close();
  }
  return 'github links noopener noreferrer nofollow, the drawer has no shadow strip, the voice tick is centred';
}

async function reviewAsksHold(browser) {
  const out = [];
  FAKE.reset({ bigSite: true });
  {
    const { context, page, errors } = await open(browser, '#tab=host&box=hub');
    try {
      await page.waitForSelector('.side .probe.one', { timeout: 20000 });
      await page.waitForFunction(() => !document.querySelector('header.top.wait'), null, { timeout: 5000 });
      const site = await page.evaluate(() => { const p = document.getElementById('site'); const d = p.querySelector('.sd'); return { cut: p.scrollWidth > p.clientWidth, dot: d.getBoundingClientRect().width }; });
      expect(site.dot === 7, `the site dot is ${site.dot}px wide${site.cut ? ' in a cut pill' : ''}`);
      const tip = await page.evaluate(() => { const l = document.querySelector('.side .probe.one > :last-child'); return l.dataset.tip || ''; });
      expect(/24h .* · checked .* ago/.test(tip), `the one-line probe's uptime has no full-text hint: "${tip}"`);
      out.push(`site dot ${site.dot}px${site.cut ? ' in a cut pill' : ''}, probe uptime hint`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    } finally {
      await context.close();
    }
  }
  FAKE.reset({ me: 'github' });
  for (const [hash, sel] of [['#tab=endpoints', '.strip .card.allc[aria-pressed="true"]'], ['#tab=settings', '.setfilters [aria-pressed="true"]']]) {
    const { context, page } = await open(browser, hash);
    try {
      await page.waitForSelector(sel, { timeout: 20000 });
      const c = await page.$eval(sel, (e) => [getComputedStyle(e).color, getComputedStyle(e).borderTopColor]);
      expect(c[0] === 'rgb(79, 139, 255)' && c[1] === 'rgb(79, 139, 255)', `${sel} reads ${c.join(' / ')}`);
    } finally {
      await context.close();
    }
  }
  out.push('picked chips blue border and text');
  for (const me of ['github', 'readonly']) {
    FAKE.reset({ me });
    const { context, page } = await open(browser, '#tab=host&box=hub', { viewport: { width: 390, height: 844 } });
    try {
      await page.waitForSelector('.side', { timeout: 20000 });
      await page.waitForFunction(() => !document.querySelector('header.top.wait'), null, { timeout: 5000 });
      const hs = [];
      for (const t of ['host', 'containers', 'endpoints', 'calls', 'deploys', 'built', 'mod', 'settings']) {
        await page.evaluate((id) => document.querySelector(`#views button[data-id="${id}"]`).click(), t);
        await frames(page, 3);
        hs.push(Math.round(await page.evaluate(() => document.querySelector('header.top').getBoundingClientRect().height)));
      }
      expect(new Set(hs).size === 1, `${me} phone header heights ${hs.join(', ')}`);
      out.push(`${me} phone header ${hs[0]}px on every tab`);
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

async function graphsSlideWithoutSamples(browser) {
  const out = [];
  FAKE.reset({ clock: 'live', baseNow: true });
  {
    const { context, page, errors } = await open(browser, '#tab=host&box=hub');
    try {
      const cv = '.host .charts > .tile:has(.label:text-is("cpu")) canvas';
      await page.waitForSelector(cv, { timeout: 20000 });
      await polls(page, '/api/monitor/metrics', 1, 40000);
      await frames(page, 3);
      const a = await page.$eval(cv, (c) => { window.__cv = c; return c.toDataURL(); });
      await polls(page, '/api/monitor/metrics', 2, 60000);
      await frames(page, 3);
      const b = await page.evaluate(() => ({ same: document.querySelector('.host .charts > .tile canvas') === window.__cv, url: window.__cv.toDataURL() }));
      expect(b.url !== a, 'with no new sample the host graph window stood still');
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push('host graphs slide with the clock and no new sample');
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

async function tickHintsMove(browser) {
  const out = [];
  FAKE.reset({ clock: 'live', baseNow: true });
  {
    const { context, page, errors } = await open(browser, '#tab=containers&view=table');
    try {
      const row = 'tr.ctr[data-id="hub/api"]';
      await page.waitForSelector(row, { timeout: 20000 });
      await page.click(`${row} td:nth-child(3)`);
      await frames(page);
      const tick = () => page.evaluate(() => { const i = document.querySelector('.ctitle .hruns i'); return i ? (i.getAttribute('data-tip') || i.getAttribute('title') || '') : ''; });
      const a = await tick();
      await polls(page, '/api/monitor', 3);
      const b = await tick();
      expect(a && b && a !== b, `a health tick hint stood still: "${a}" then "${b}"`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`tick hints move (${a.split(' · ')[0]} → ${b.split(' · ')[0]})`);
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

async function hashOnlyRedraws(browser) {
  const out = [];
  FAKE.reset();
  {
    const { context, page, errors } = await open(browser, '#tab=endpoints');
    try {
      await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
      await polls(page, '/api/monitor/timings', 1);
      const got = FAKE.after('/api/monitor/timings', 1);
      await page.evaluate(() => { location.hash = '#tab=endpoints&q=users'; });
      await got;
      await page.waitForTimeout(60);
      await frames(page, 3);
      const r = await page.evaluate(() => ({ q: document.querySelector('input.tq').value, rows: [...document.querySelectorAll('table.eps tr.ep')].map((x) => x.textContent) }));
      expect(r.q === 'users' && r.rows.length && r.rows.every((x) => x.includes('/api/users')), `a hash-only search drew q "${r.q}" and ${r.rows.length} rows`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push('a hash-only search redraws the table');
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

async function staleWaitsForTheCopy(browser) {
  const out = [];
  for (const range of ['24h', '7d']) {
    FAKE.reset({ clock: 'live', baseNow: true, liveRuns: true });
    const { context, page, errors } = await open(browser, `#tab=containers&view=table&range=${range}`);
    try {
      const dot = 'tr.ctr[data-id="hub/api"] .hd >> nth=1';
      await page.waitForSelector('tr.ctr[data-id="hub/api"]', { timeout: 20000 });
      await polls(page, '/api/monitor', 1);
      const g = () => page.$eval('tr.ctr[data-id="hub/api"]', (tr) => [...tr.querySelectorAll('.hd')[1].classList].find((k) => k.startsWith('h-')));
      const fetched = FAKE.answers('/api/monitor/metrics');
      const seen = [];
      for (let i = 0; i < 9; i += 1) {
        await polls(page, '/api/monitor', 1);
        seen.push(await g());
      }
      expect(FAKE.answers('/api/monitor/metrics') - fetched <= 3, `${range}: the series was fetched again while watching`);
      expect(seen.every((x) => x === 'h-ok'), `${range}: a healthy check read ${seen.join(', ')} between two series fetches`);
      FAKE.stopRuns();
      await polls(page, '/api/monitor', 8);
      const series = FAKE.after('/api/monitor/metrics', 3);
      await page.evaluate(() => { location.hash = `${location.hash}&q=a`; });
      await series;
      await frames(page, 3);
      const after = await g();
      expect(after === 'h-warn', `${range}: a check stopped 40 s ago reads ${after} after the next fetch`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${range}: ok over ${seen.length} polls, stale after the next fetch`);
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

async function sharedTimingStateRedraws(browser) {
  FAKE.reset();
  const { context, page, errors } = await open(browser, '#tab=endpoints');
  try {
    await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
    const series = FAKE.after('/api/monitor/timings/series', 1);
    await page.click('table.eps tr.ep >> nth=0');
    await series;
    await page.waitForSelector('.drawer.on .dr-body canvas', { timeout: 10000 });
    await page.click('#views button[data-id="calls"]');
    await page.waitForSelector('.strip .kfold', { timeout: 10000 });
    await page.click('.strip .kfold');
    await page.click('#views button[data-id="endpoints"]');
    await polls(page, '/api/monitor/timings', 1);
    await frames(page, 3);
    const folded = await page.evaluate(() => document.querySelector('.strip').classList.contains('folded'));
    expect(folded, 'endpoints still shows its kind cards unfolded after folding them on calls');
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.waitForTimeout(300);
    const fit = await page.evaluate(() => { const c = document.querySelector('.drawer.on .dr-body canvas'); return c ? Math.abs(c.width - Math.round(c.clientWidth * devicePixelRatio)) : -1; });
    expect(fit === 0, `after endpoints, calls, endpoints a resize left the drawer graph ${fit} px off its size`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a fold on calls shows on endpoints, and the drawer graphs follow a resize after a view switch';
  } finally {
    await context.close();
  }
}

async function openHintFollowsItsText(browser) {
  FAKE.reset({ clock: 'live', baseNow: true });
  const { context, page, errors } = await open(browser, '#tab=containers&view=table');
  try {
    const dot = 'tr.ctr[data-id="hub/api"] .hd >> nth=1';
    await page.waitForSelector('tr.ctr[data-id="hub/api"]', { timeout: 20000 });
    await page.hover(dot);
    await page.waitForSelector('#hint:not([hidden])', { timeout: 3000 });
    const a = await page.textContent('#hint');
    await polls(page, '/api/monitor', 2);
    const r = await page.evaluate(() => { const d = document.querySelectorAll('tr.ctr[data-id="hub/api"] .hd')[1]; return { tip: d.dataset.tip, hint: document.getElementById('hint').textContent, shown: !document.getElementById('hint').hidden }; });
    expect(r.tip !== a, 'the dot hint text did not move over two polls');
    expect(r.shown && r.hint.endsWith(r.tip), `the open bubble kept "${r.hint}" while its dot says "${r.tip}"`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'an open bubble follows its dot text';
  } finally {
    await context.close();
  }
}

const httpDot = 'tr.ctr[data-id="hub/api"]';
const dotGrade = (page) => page.$eval(httpDot, (tr) => [...tr.querySelectorAll('.hd')[1].classList].find((k) => k.startsWith('h-')));

async function staleOnReturn(browser) {
  FAKE.reset({ clock: 'live', baseNow: true, liveRuns: true });
  const results = await Promise.all(['1h', '24h', '7d'].map(async (range) => {
    const { context, page, errors } = await open(browser, `#tab=containers&view=table&range=${range}`);
    try {
      await page.waitForSelector(httpDot, { timeout: 20000 });
      await frames(page, 3);
      const first = await dotGrade(page);
      const away = RANGES_EVERY[range] + 45000;
      await page.click('#views button[data-id="endpoints"]');
      await page.waitForTimeout(away);
      const fetched = answered(page, /^\/api\/monitor\/metrics$/, 3);
      const back = await page.evaluate((sel) => {
        document.querySelector('#views button[data-id="containers"]').click();
        const tr = document.querySelector(sel);
        return [...tr.querySelectorAll('.hd')[1].classList].find((k) => k.startsWith('h-'));
      }, httpDot);
      await fetched;
      await frames(page, 3);
      const after = await dotGrade(page);
      await page.evaluate((sel) => {
        window.__hidden = true;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
        window.__seen = [];
        const d = document.querySelector(sel).querySelectorAll('.hd')[1];
        new MutationObserver(() => window.__seen.push([...d.classList].find((k) => k.startsWith('h-')))).observe(d, { attributes: true, attributeFilter: ['class'] });
      }, httpDot);
      await page.waitForTimeout(away);
      const again = answered(page, /^\/api\/monitor\/metrics$/, 3);
      await page.evaluate(() => { window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); });
      await again;
      await frames(page, 3);
      const seen = await page.evaluate(() => window.__seen);
      return { range, first, back, after, hidden: [...new Set(seen)], errors };
    } finally {
      await context.close();
    }
  }));
  const bad = results.filter((r) => r.first !== 'h-ok' || r.back !== 'h-ok' || r.after !== 'h-ok' || r.hidden.some((g) => g !== 'h-ok') || r.errors.length);
  expect(!bad.length, bad.map((r) => `${r.range}: first ${r.first}, on return ${r.back}, after the fetch ${r.after}, after a hidden tab ${r.hidden.join('/') || 'no redraw'}${r.errors.length ? `, errors ${r.errors.join(' | ')}` : ''}`).join('; '));
  return results.map((r) => `${r.range}: ok on return by tab and from a hidden tab`).join('; ');
}

async function staleWhileFetchFails(browser) {
  FAKE.reset({ clock: 'live', baseNow: true, liveRuns: true });
  const { context, page } = await open(browser, '#tab=containers&view=table');
  try {
    await page.waitForSelector(httpDot, { timeout: 20000 });
    FAKE.failMetrics(true);
    await page.waitForFunction((sel) => {
      const d = document.querySelector(sel).querySelectorAll('.hd')[1];
      return d.classList.contains('h-warn');
    }, httpDot, { timeout: 80000, polling: 500 });
    const note = await page.evaluate(() => document.querySelector('.split tbody').textContent);
    expect(/could not load the graphs/.test(note), 'no note that the graphs failed to load');
    return 'with the series fetch failing the age runs on and the check turns stale under the note';
  } finally {
    await context.close();
  }
}

async function hintStaysOnItsElement(browser) {
  FAKE.reset({ clock: 'live', baseNow: true });
  const { context, page, errors } = await open(browser, '#tab=host&box=hub');
  try {
    const up = '.side .probe.one > :last-child';
    await page.waitForSelector(up, { timeout: 20000 });
    await polls(page, '/api/monitor', 1);
    await page.focus(up);
    await page.evaluate((s) => document.querySelector(s).dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })), up);
    expect(await page.evaluate(() => !document.getElementById('hint').hidden), 'no hint on the uptime line');
    await page.evaluate((s) => { document.querySelector(s).dataset.tip = '24h 100.00% · checked 1m 0s ago'; }, up);
    await page.evaluate(() => { window.__head = document.querySelector('.side .shead'); });
    FAKE.setStatus('hub', { failures: 1, reason: 'timeout' });
    await polls(page, '/api/monitor', 1);
    const r = await page.evaluate(() => {
      const url = document.querySelector('.side .stop .surl');
      const shown = !document.getElementById('hint').hidden;
      const anchor = document.querySelector('.side .tip-open, .side .tipped.on');
      return { rebuilt: !window.__head.isConnected, shown, onUrl: !!anchor && anchor === url, focusUrl: document.activeElement === url, text: document.getElementById('hint').textContent };
    });
    expect(r.rebuilt, 'the status head was not rebuilt');
    expect(!r.onUrl && !r.focusUrl, `the hint or focus jumped to the url: "${r.text}"`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `a head rebuild ${r.shown ? 'keeps the hint on its line' : 'closes the hint'} and never moves it to the url`;
  } finally {
    await context.close();
  }
}

async function archPanelRunsFresh(browser) {
  FAKE.reset({ clock: 'live', baseNow: true, liveRuns: true });
  const { context, page, errors } = await open(browser, '#tab=containers&view=arch&node=hub%2Fapi');
  try {
    await page.waitForSelector('.np-head', { timeout: 20000 });
    const last = () => page.evaluate(() => {
      const row = [...document.querySelectorAll('.archv > .side .hrow')].find((x) => x.querySelector('b') && x.querySelector('b').textContent === 'http');
      const m = row && row.querySelector('.hsum').textContent.match(/last (\d+)s ago/);
      return m ? Number(m[1]) : null;
    });
    const a = await last();
    await page.evaluate(() => { window.__graph = document.querySelector('svg.arch'); });
    await polls(page, '/api/monitor/architecture', 2);
    await polls(page, '/api/monitor', 1);
    const b = await last();
    const kept = await page.evaluate(() => window.__graph.isConnected);
    expect(kept, 'the graph was rebuilt with no new sample');
    expect(a !== null && b !== null && b <= 25, `the panel's http check reads last ${b}s ago (was ${a}s) while the monitor checks every 15s`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `the panel's http run age stays current (${a}s then ${b}s) with no graph rebuild`;
  } finally {
    await context.close();
  }
}

const TOUCH_STATES = [
  ['host', '#tab=host&box=hub', '.side tr.err', null],
  ['machines', '#tab=containers', '.fcard .fctr', null],
  ['table', '#tab=containers&view=table', 'tr.ctr', null],
  ['arch', '#tab=containers&view=arch&node=hub%2Fapi', '.np-head', null],
  ['map', '#tab=containers&view=map', '.mapv .mtile', null],
  ['map box', '#tab=containers&view=map&see=box%3Aapi', '.mapv .np-head', null],
  ['map path', '#tab=containers&view=map&see=path%3Apost', '.mapv .np-head', null],
  ['arch menu', '#tab=containers&view=arch', '.afbtn', async (p) => { await p.click('.afbtn'); }],
  ['endpoints drawer', '#tab=endpoints', 'table.eps tr.ep', async (p) => { await p.evaluate(() => document.querySelector('table.eps tr.ep').click()); await p.waitForSelector('.drawer.on .dr-nav', { timeout: 10000 }); }],
  ['endpoints menu', '#tab=endpoints', '.tbar .fbtn', async (p) => { await p.click('.tbar .fbtn'); }],
  ['calls', '#tab=calls', 'table.eps tr.ep', null],
  ['deploys picker', '#tab=deploys', '.scard[data-slot="alpha"]', async (p) => { await p.click('.scard[data-slot="alpha"]'); await p.waitForSelector('.spick:popover-open'); }],
  ['promote confirm', '#tab=deploys', '.scard[data-slot="alpha"]', async (p) => { await p.evaluate(() => { document.getElementById('slot-promote-title').textContent = 'promote v695'; document.getElementById('slot-promote').showModal(); }); }],
  ['builds choice', '#tab=deploys&sub=builds', '#dp-builds .bdep:not(:disabled)', async (p) => { await p.waitForTimeout(600); const tap = () => p.evaluate(() => document.querySelector('#dp-builds tr[data-build="bbbbbbb"] .bdep').click()); await tap(); await p.waitForSelector('.bchoice:popover-open'); }, 'github', (d) => ({ ...d, log: { ...d.log, deploys: d.log.deploys.slice(0, 2), count: 2 } })],
  ['builds table', '#tab=deploys&sub=builds', '#dp-builds .bdep', null],
  ['note', '#tab=deploys', '.scard[data-slot="alpha"]', async (p) => { await p.evaluate(() => { document.getElementById('note-text').textContent = 'alpha is already on v699'; document.getElementById('note').showModal(); }); }],
  ['built', '#tab=built', '.bte', null],
  ['built found', '#tab=built&q=picture', '.bte', async (p) => { await p.click('.bte .bthb'); }],
  ['mod', '#tab=mod', '#mod-allow tbody tr', null],
  ['settings', '#tab=settings', '.setcard', null],
  ['deploys', '#tab=deploys', '.scard[data-slot="alpha"]', null],
  ['settings editing', '#tab=settings', '.setcard .setopt:not(:disabled)', null, 'github'],
];

async function touchTargetsKeepApart(browser) {
  FAKE.reset({ me: 'readonly' });
  const bad = [];
  for (const width of [390, 720]) {
    for (const [name, hash, ready, then, me, deploys] of TOUCH_STATES) {
      FAKE.setMe(me || 'readonly');
      FAKE.setDeploys(deploys || null);
      const { context, page } = await open(browser, hash, { viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
      try {
        await page.waitForSelector(ready, { timeout: 20000 });
        await page.waitForFunction(() => !document.querySelector('header.top.wait'), null, { timeout: 5000 });
        if (then) await then(page);
        await page.waitForTimeout(250);
        await frames(page, 3);
        const found = await page.evaluate(() => {
          const out = [];
          const CTL = 'button, a[href], input, select, textarea, label, [role="button"], [tabindex]:not([tabindex="-1"])';
          const top = [...document.querySelectorAll('dialog[open], .spick:popover-open')].pop() || document;
          const visible = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
          const layers = [...document.querySelectorAll('.fmenu:not([hidden]), .drawer.on, .picker ul:not([hidden])')].map((o) => ({ o, r: o.getBoundingClientRect() }));
          const under = (e) => { const r = e.getBoundingClientRect(); return layers.some(({ o, r: q }) => !o.contains(e) && r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom); };
          const ctls = [...top.querySelectorAll(CTL)].filter((e) => !e.disabled && visible(e) && !e.matches('svg *, svg') && !under(e));
          const own = (e) => e && e.closest && e.closest(CTL);
          const area = (e) => {
            const r = e.getBoundingClientRect();
            const a = getComputedStyle(e, '::after');
            if (!a || a.content === 'none' || a.content === 'normal' || a.position !== 'absolute') return null;
            const px = (v) => (v && v.endsWith('px') ? parseFloat(v) : null);
            const [l, t, rr, b] = [px(a.left), px(a.top), px(a.right), px(a.bottom)];
            if (a.transform && a.transform !== 'none') {
              const w = parseFloat(a.width), h = parseFloat(a.height);
              return { left: r.left + r.width / 2 - w / 2, right: r.left + r.width / 2 + w / 2, top: r.top + r.height / 2 - h / 2, bottom: r.top + r.height / 2 + h / 2 };
            }
            if (l === null || t === null || rr === null || b === null) return null;
            const bw = parseFloat(getComputedStyle(e).borderLeftWidth) || 0, bt = parseFloat(getComputedStyle(e).borderTopWidth) || 0;
            return { left: r.left + bw + l, top: r.top + bt + t, right: r.right - bw - rr, bottom: r.bottom - bt - b };
          };
          const label = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}.${String(e.className).split(' ').slice(0, 2).join('.')} "${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 18)}"`;
          const rects = ctls.map((e) => { const r = e.getBoundingClientRect(); const x = area(e); return { e, r, a: x || r, big: !!x }; });
          const meet = (x, y) => x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5;
          const clipped = (e, a) => {
            const v = { left: a.left, top: a.top, right: a.right, bottom: a.bottom };
            const free = (c) => c.matches('dialog[open], :popover-open') || getComputedStyle(c).position === 'fixed';
            for (let c = e; c && c !== document.body && !free(c); c = c.parentElement) {
              if (c === e) continue;
              const cs = getComputedStyle(c);
              if (!/(auto|scroll|hidden|clip)/.test(cs.overflowX + cs.overflowY)) continue;
              const q = c.getBoundingClientRect();
              v.left = Math.max(v.left, q.left); v.top = Math.max(v.top, q.top); v.right = Math.min(v.right, q.right); v.bottom = Math.min(v.bottom, q.bottom);
            }
            return v;
          };
          const cut = (e, x, y) => { const v = clipped(e, { left: 0, top: 0, right: innerWidth, bottom: innerHeight }); return x < v.left || x >= v.right || y < v.top || y >= v.bottom; };
          for (const { e, r } of rects) {
            for (const fx of [0.2, 0.5, 0.8]) for (const fy of [0.2, 0.5, 0.8]) {
              const x = r.left + r.width * fx, y = r.top + r.height * fy;
              if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight || cut(e, x, y)) continue;
              const hit = own(document.elementFromPoint(x, y));
              if (hit && hit !== e && !e.contains(hit) && !hit.contains(e) && rects.some((o) => o.e === hit)) { out.push(`${label(hit)} takes a tap inside ${label(e)}`); break; }
            }
          }
          for (const id of ['slot-promote-go']) {
            const g = document.getElementById(id);
            if (!g || !visible(g)) continue;
            const r = g.getBoundingClientRect();
            for (let d = 1; d <= 24; d += 2) for (const [x, y] of [[r.left + r.width / 2, r.top - d], [r.left + r.width / 2, r.bottom + d], [r.left - d, r.top + r.height / 2], [r.right + d, r.top + r.height / 2], [r.left - d, r.top - d], [r.right + d, r.top - d]]) {
              if (own(document.elementFromPoint(x, y)) === g) { out.push(`${id} takes a tap ${d}px outside its drawn box`); d = 99; break; }
            }
            const a = getComputedStyle(g, '::after').content;
            if (a !== 'none' && a !== 'normal') out.push(`${id} has an invisible area (${a})`);
          }
          for (let i = 0; i < rects.length; i += 1) for (let j = i + 1; j < rects.length; j += 1) {
            const A = rects[i], B = rects[j];
            if (A.e.contains(B.e) || B.e.contains(A.e)) continue;
            if (!A.big && !B.big) continue;
            if (meet(clipped(A.e, A.a), clipped(B.e, B.a))) out.push(`the areas of ${label(A.e)} and ${label(B.e)} overlap`);
          }
          for (const { e, r, a } of rects) {
            if (!e.classList.contains('btn') || e.closest('dialog') || (r.width >= 44 && r.height >= 44)) continue;
            const want = { left: r.left - Math.max(0, (44 - r.width) / 2), right: r.right + Math.max(0, (44 - r.width) / 2), top: r.top - Math.max(0, (44 - r.height) / 2), bottom: r.bottom + Math.max(0, (44 - r.height) / 2) };
            const crowded = rects.some((o) => o.e !== e && !o.e.contains(e) && !e.contains(o.e) && meet(want, o.big ? o.a : o.r));
            let c = e.parentElement;
            while (c && c !== document.body) { const cs = getComputedStyle(c); if (c.tagName === 'DIALOG' || /(auto|scroll|hidden)/.test(cs.overflowX + cs.overflowY)) break; c = c.parentElement; }
            const cr = c && c !== document.body ? c.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
            const inside = want.left >= cr.left && want.right <= cr.right && want.top >= cr.top && want.bottom <= cr.bottom;
            if (!crowded && inside && (a.right - a.left < 43.5 || a.bottom - a.top < 43.5)) out.push(`${label(e)} stands alone but its touch area is ${Math.round(a.right - a.left)}x${Math.round(a.bottom - a.top)}`);
          }
          for (const { e, a, big } of rects) {
            if (!big) continue;
            let c = e.parentElement;
            while (c && c !== document.body) { const cs = getComputedStyle(c); if (c.tagName === 'DIALOG' || /(auto|scroll|hidden)/.test(cs.overflowX + cs.overflowY)) break; c = c.parentElement; }
            if (!c || c === document.body) continue;
            const cr = c.getBoundingClientRect();
            const r = e.getBoundingClientRect();
            if (a.left < Math.min(r.left, cr.left) - 0.5 || a.right > Math.max(r.right, cr.right) + 0.5 || a.top < Math.min(r.top, cr.top) - 0.5 || a.bottom > Math.max(r.bottom, cr.bottom) + 0.5) out.push(`the area of ${label(e)} sticks out of ${c.tagName.toLowerCase()}.${String(c.className).split(' ')[0]}`);
          }
          return [...new Set(out)];
        });
        for (const f of found) bad.push(`${width} ${name}: ${f}`);
      } finally {
        await context.close();
      }
    }
  }
  expect(!bad.length, `${bad.length} problems: ${bad.slice(0, process.env.FULL ? 999 : 8).join(' | ')}`);
  return `no tap reaches the wrong control and no area overlaps on ${TOUCH_STATES.length} states at 390 and 720 px`;
}

async function hintsStayTrue(browser) {
  const out = [];
  const fails = [];
  const check = (c, m) => { if (!c) fails.push(m); };
  FAKE.reset();
  {
    const { context, page, errors } = await open(browser, '#tab=host&box=hub');
    try {
      await page.waitForSelector('.mcard[data-box="test-machine"]', { timeout: 20000 });
      await page.evaluate(() => document.querySelector('.mcard[data-box="test-machine"]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })));
      FAKE.setStatus('test-machine', { status: 'down', reason: 'connection refused' });
      await polls(page, '/api/monitor', 1);
      const r = await page.evaluate(() => { const a = document.querySelector('.mcard[data-box="test-machine"]'); return { tip: a.dataset.tip || '', desc: a.getAttribute('aria-description') || '', hint: document.getElementById('hint').textContent, pill: a.querySelector('.pill').textContent }; });
      check(r.pill === 'down' && / · down/.test(r.tip) && / · down/.test(r.desc), `a card that reads ${r.pill} has the hint "${r.tip}"`);
      check(r.hint.includes('down'), `the open card hint still says "${r.hint}"`);
      out.push('card hint follows the card');
      check(!errors.length, `page errors: ${errors.join(' | ')}`);
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await open(browser, '#tab=endpoints', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
      await page.tap('table.eps tr.ep >> nth=0 >> td[data-tip]');
      await page.waitForSelector('.drawer.on', { timeout: 10000 });
      await frames(page, 2);
      const r = await page.evaluate(() => ({ shown: !document.getElementById('hint').hidden, lost: !!document.querySelector('.tip-open') === false }));
      check(!r.shown, 'a tapped cell hint stays over the drawer after its row was redrawn');
      const close = await page.$eval('.drawer .dr-nav button[aria-label="close"]', (b) => b.dataset.tip || '');
      check(close === 'close (esc)', `the drawer close hint is "${close}"`);
      out.push('a local redraw drops the hint; close (esc)');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await open(browser, '#tab=endpoints');
    try {
      await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
      await page.fill('input.tq', 'users');
      await frames(page, 2);
      await page.evaluate(() => document.querySelector('.tbar .tnotes').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })));
      const a = await page.evaluate(() => [document.getElementById('hint').hidden, document.getElementById('hint').textContent, document.querySelector('.tbar .tnotes').textContent]);
      await page.fill('input.tq', 'health');
      await frames(page, 2);
      const b = await page.evaluate(() => [document.getElementById('hint').hidden, document.getElementById('hint').textContent, document.querySelector('.tbar .tnotes').textContent]);
      check(!a[0] && !b[0] && b[1] === b[2] && b[1] !== a[1], `the open notes hint did not follow its text: "${a[1]}" then "${b[1]}" for "${b[2]}"`);
      await page.fill('input.tq', '');
      await frames(page, 2);
      const c = await page.evaluate(() => [document.getElementById('hint').hidden, document.querySelector('.tbar .tnotes').textContent]);
      if (!c[1]) check(c[0], 'the notes hint stayed after its text emptied');
      out.push('an open hint follows tipOn');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await open(browser, '#tab=containers&view=arch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      await page.waitForSelector('svg.arch .ver', { timeout: 20000 });
      const wrapBox = await page.locator('.arch-wrap').boundingBox();
      await page.mouse.move(wrapBox.x + 4, wrapBox.y + 4);
      const shownAt = await page.evaluate(() => {
        const t = document.querySelector('svg.arch .ver[data-tip]');
        t.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
        return !document.getElementById('hint').hidden;
      });
      for (let i = 0; i < 4; i += 1) await page.mouse.wheel(18.5, 7.25);
      await frames(page, 3);
      const after = await page.evaluate(() => !document.getElementById('hint').hidden);
      check(shownAt && !after, `a pan left the hint where it was shown (shown ${shownAt}, after ${after})`);
      out.push('a pan drops the hint');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await open(browser, '#tab=host&box=hub');
    try {
      await page.waitForSelector('.host > .grip', { timeout: 20000 });
      await page.focus('.host > .grip');
      const a = await page.evaluate(() => !document.getElementById('hint').hidden);
      await page.keyboard.press('ArrowLeft');
      await frames(page, 2);
      const r = await page.evaluate(() => { const h = document.getElementById('hint'); const g = document.querySelector('.host > .grip').getBoundingClientRect(); const hr = h.getBoundingClientRect(); return { shown: !h.hidden, off: Math.abs((hr.left + 14) - (g.left + g.width / 2)) }; });
      check(!r.shown || r.off < 2, `a grip moved by keys left its hint ${Math.round(r.off)}px away`);
      out.push(`a keyed grip ${r.shown ? 'carries' : 'drops'} its hint (shown on focus ${a})`);
    } finally {
      await context.close();
    }
  }
  FAKE.reset();
  {
    const { context, page } = await open(browser, '#tab=endpoints');
    try {
      await page.waitForSelector('.strip .card[data-card="in|http"]', { timeout: 20000 });
      FAKE.delay('/api/monitor/timings', 4000);
      await page.click('#ranges button:has-text("7d")');
      await page.click('.strip .card[data-card="in|http"]');
      await frames(page, 2);
      const tips = await page.$$eval('.strip [data-tip]', (es) => es.map((e) => e.dataset.tip).filter((t) => /\b(in|over) (1h|24h|7d)\b|, (1h|24h|7d)\b/.test(t)));
      check(tips.length && tips.every((t) => !/7d/.test(t)), `card hints name the range not drawn: ${tips.slice(0, 3).join(' | ')}`);
      out.push('card hints name the range of their numbers');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await open(browser, '#tab=containers');
    try {
      await page.waitForSelector('.fcard .fctr', { timeout: 20000 });
      const names = await page.$$eval('.fcard .fctr', (as) => as.map((a) => a.getAttribute('aria-label') || a.textContent));
      const dup = names.filter((n, i) => names.indexOf(n) !== i);
      check(!dup.length, `${dup.length} container links share a name, e.g. "${dup[0]}"`);
      const api = await page.$eval('.fcard[data-box="test-machine"] .fctr[data-ctr="api"]', (a) => `${a.getAttribute('aria-label') || ''} ${a.getAttribute('aria-description') || ''}`);
      check(/test-machine/.test(api) && /running/.test(api) && /healthy/.test(api), `the api link on test-machine reads "${api}"`);
      out.push('container links name their machine and state');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await open(browser, '#tab=deploys');
    try {
      await page.waitForSelector('table.dps tr.pick', { timeout: 20000 });
      const r = await page.evaluate(() => {
        const t = document.querySelector('table.dps th .tipped');
        t.dataset.tip = `image sha256:${'ab12'.repeat(16)} · commit ${'c0ffee12'.repeat(5)}`;
        t.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
        const h = document.getElementById('hint');
        return { sw: h.scrollWidth, cw: h.clientWidth };
      });
      check(r.sw <= r.cw, `a long hex value runs ${r.sw - r.cw}px past the hint box`);
      out.push('long hex stays inside the hint box');
    } finally {
      await context.close();
    }
  }
  expect(!fails.length, fails.join(' | '));
  return out.join('; ');
}

async function staleAfterFailedLeave(browser) {
  FAKE.reset({ clock: 'live', baseNow: true, liveRuns: true });
  const { context, page, errors } = await open(browser, '#tab=containers&view=table');
  try {
    await page.waitForSelector(httpDot, { timeout: 20000 });
    FAKE.failMetrics(true);
    await page.waitForFunction(() => /could not load the graphs/.test(document.querySelector('.split tbody').textContent), null, { timeout: 30000 });
    await page.click('#views button[data-id="endpoints"]');
    FAKE.failMetrics(false);
    await page.waitForTimeout(RANGES_EVERY['1h'] + 45000);
    const back = await page.evaluate((sel) => {
      document.querySelector('#views button[data-id="containers"]').click();
      return [...document.querySelector(sel).querySelectorAll('.hd')[1].classList].find((k) => k.startsWith('h-'));
    }, httpDot);
    expect(back === 'h-ok', `a healthy check read ${back} on return after a failed fetch before leaving`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a failed fetch before leaving does not flash stale on return';
  } finally {
    await context.close();
  }
}

async function dialogsOpenOnSafeButton(browser) {
  const out = [];
  for (const width of [390, 1280]) {
    FAKE.reset();
    const sentBefore = FAKE.posts.length;
    const touch = width < 721 ? { hasTouch: true, isMobile: true } : {};
    const { context, page, errors } = await open(browser, '#tab=deploys', { viewport: { width, height: 844 }, ...touch });
    try {
      await page.waitForSelector('.scard[data-slot="alpha"]', { timeout: 20000 });
      await polls(page, '/api/monitor', 1);
      const pick = async (slot, version) => {
        await page.click(`.scard[data-slot="${slot}"]`);
        await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
        await page.evaluate((v) => [...document.querySelectorAll('.spick-row')].find((r) => r.querySelector('.spick-rel').textContent === v).click(), version);
      };
      const focus = () => page.evaluate(() => (document.activeElement ? document.activeElement.id : ''));
      for (const [slot, dlg, safe] of [['main', 'slot-promote', 'slot-promote-no']]) {
        await pick(slot, 'v824');
        await page.waitForSelector(`#${dlg}[open]`, { timeout: 5000 });
        const first = await focus();
        await page.keyboard.press('Enter');
        await frames(page, 2);
        const closed = await page.evaluate((d) => !document.getElementById(d).open, dlg);
        await pick(slot, 'v824');
        await page.waitForSelector(`#${dlg}[open]`, { timeout: 5000 });
        await page.waitForTimeout(600);
        const later = await focus();
        await page.keyboard.press('Escape');
        await page.waitForFunction((d) => !document.getElementById(d).open, dlg, { timeout: 5000 });
        expect(first === safe && later === safe, `${width}: ${dlg} opened with focus on #${first}, then #${later}, not #${safe}`);
        expect(closed, `${width}: Enter right after ${dlg} opened did not just close it`);
      }
      await page.click('.scard[data-slot="alpha"]');
      await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
      await page.waitForTimeout(650);
      FAKE.setSlot('alpha', 'v824');
      await page.evaluate(() => [...document.querySelectorAll('.spick-row')].find((r) => r.querySelector('.spick-rel').textContent === 'v824').click());
      await page.waitForFunction(() => document.querySelector('#says .say b') && document.querySelector('#says .say b').textContent === 'alpha is already on v824', null, { timeout: 10000 });
      const under = await page.evaluate(() => [!!document.querySelector('dialog[open], .spick'), document.getElementById('note').open, document.activeElement.dataset.slot || '']);
      expect(under.join() === 'false,false,alpha', `${width}: a refused deploy left ${under.join()}, want no dialog and focus on alpha`);
      await page.click('.scard[data-slot="charlie"]');
      await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
      await page.evaluate(() => {
        const row = [...document.querySelectorAll('.spick-row')].find((r) => r.querySelector('.spick-rel').textContent === 'v824');
        row.disabled = false;
        const list = [...document.querySelectorAll('.spick-row')];
        window.__row = list.indexOf(row);
      });
      FAKE.setSlot('charlie', 'v824');
      await polls(page, '/api/monitor/slots', 1, 40000);
      await page.waitForTimeout(600);
      await page.evaluate(() => { const row = document.querySelectorAll('.spick-row')[window.__row]; row.disabled = false; row.click(); });
      await page.waitForSelector('#note[open]', { timeout: 10000 });
      const said = await page.textContent('#note-text');
      const nfirst = await focus();
      await page.waitForTimeout(400);
      const nlater = await focus();
      expect(nfirst === 'note-ok' && nlater === 'note-ok', `${width}: the note "${said}" opened with focus on #${nfirst}, then #${nlater}`);
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.getElementById('note').open, null, { timeout: 5000 });
      await frames(page, 2);
      const back = await page.evaluate(() => document.activeElement.dataset.slot || '');
      expect(back === 'charlie', `${width}: after the note focus is on ${back || 'nothing'}`);
      const posts = FAKE.posts.slice(sentBefore).filter((p) => /\/slots\/(deploy|promote)$/.test(p.path)).length;
      expect(!posts, `${width}: ${posts} deploy or promote posts`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${width}: promote on cancel, note "${said}" on ok, Enter sends nothing`);
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

const readBuilds = (page) => page.evaluate(() => {
  const blk = document.querySelector('#dp-builds');
  if (!blk) return null;
  const t = blk.querySelector('table.dps');
  return {
    head: blk.querySelector('h2').textContent,
    heads: t ? [...t.querySelectorAll('thead th')].map((h) => h.textContent) : [],
    rows: t ? [...t.querySelectorAll('tbody tr')].map((r) => ({ build: r.dataset.build || '', cls: r.className, cells: [...r.children].map((c) => c.textContent), tips: [...r.children].map((c) => c.dataset.tip || ''), tab: r.hasAttribute('tabindex'), exp: r.hasAttribute('aria-expanded'), btns: r.querySelectorAll('.bdep').length })) : [],
    mach: t ? Object.fromEntries([...t.querySelectorAll('th.mach .tipped')].map((x) => [x.dataset.k, x.dataset.tip])) : {},
    tables: document.querySelectorAll('section.dpsec table.dps').length,
  };
});

async function buildsOneTable(browser) {
  const { context, page, errors } = await open(browser, '#tab=deploys&sub=builds');
  try {
    await page.waitForSelector('#dp-builds table.dps tbody tr', { timeout: 20000 });
    const b = await readBuilds(page);
    expect(b.tables === 2, `${b.tables} tables on the tab, want deploys and builds`);
    const want = ['build', 'release', 'published', 'size', 'hub', 'test-machine', 'eve-thinkpad-t490', 'reloads', 'stuck'];
    expect(want.every((h, i) => b.heads[i] === h), `heads read ${b.heads.join(', ')}`);
    const col = (n) => b.heads.indexOf(n);
    expect(b.rows.map((r) => r.build).join(',') === 'aaaaaaa,1a2b3c4,bbbbbbb,ccccccc,ddddddd,previous', `rows in order ${b.rows.map((r) => r.build).join(',')}`);
    const row = (k) => b.rows.find((r) => r.build === k);
    const machines = (k) => ['hub', 'test-machine', 'eve-thinkpad-t490'].map((m) => row(k).cells[col(m)]).join(' / ');
    expect(machines('aaaaaaa') === 'current / current ×2 / current', `aaaaaaa reads ${machines('aaaaaaa')}`);
    expect(machines('1a2b3c4') === '— / — / partial 10/30 ×2', `1a2b3c4 reads ${machines('1a2b3c4')}`);
    const mixedTip = row('1a2b3c4').tips[col('eve-thinkpad-t490')];
    expect(/^held twice · 10 of 30 files · .* · #3 [^·]* 10\/30 \(10 new\) · #2 [^·]*CT \(10 new\)$/.test(mixedTip), `a partial copy beside a whole one is hidden: ${mixedTip}`);
    expect(machines('bbbbbbb') === 'kept / partial 28/30 / kept', `bbbbbbb reads ${machines('bbbbbbb')}`);
    expect(b.rows.filter((r) => r.cls.split(' ').includes('cur')).map((r) => r.build).join(',') === 'aaaaaaa', 'the highlight is not on aaaaaaa alone');
    const rel = b.rows.map((r) => r.cells[col('release')]).join(',');
    expect(rel === 'v700,—,v699,v698,v697,—', `release cells ${rel}`);
    const reloads = b.rows.map((r) => r.cells[col('reloads')]).join('');
    expect(reloads === '··3···', `reloads ${reloads}`);
    const twice = row('aaaaaaa').tips[col('test-machine')];
    expect(/#5 /.test(twice) && /#4 /.test(twice) && twice.indexOf('#5') < twice.indexOf('#4'), `the held-twice hint reads ${twice}`);
    expect(/^held twice · /.test(twice), `the held-twice hint does not say held twice: ${twice}`);
    const part = row('bbbbbbb').tips[col('test-machine')];
    expect(/^28 of 30 files/.test(part), `the partial hint reads ${part}`);
    expect(!/CT,/.test(twice), `a comma follows CT in ${twice}`);
    expect(/2 loose/.test(b.mach['eve-thinkpad-t490'] || ''), `eve's head hint reads ${b.mach['eve-thinkpad-t490']}`);
    expect(row('previous').cells[0] === 'before retention', `the last row reads ${row('previous').cells[0]}`);
    expect(!b.rows.some((r) => r.tab || r.exp), 'a builds row opens');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    expect(!FAKE.posts.some((p) => p.test === 'buildsOneTable'), 'the test posted');
    return `one table: ${b.rows.length} builds, a column per machine, current ×2, partial 28/30 and missing marked, highlight only where live everywhere`;
  } finally {
    await context.close();
  }
}

async function buildsEdgeStates(browser) {
  const out = [];
  const look = async (setup, edit) => {
    FAKE.reset(setup);
    if (edit) FAKE.setDeploys(edit);
    const { context, page, errors } = await open(browser, '#tab=deploys&sub=builds');
    try {
      await page.waitForSelector('#dp-builds', { timeout: 20000 });
      await frames(page);
      const b = await readBuilds(page);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      return b;
    } finally {
      await context.close();
    }
  };
  let b = await look({});
  expect(!b.heads.includes('eve-thinkpad-t490') && b.heads.includes('hub') && b.heads.includes('test-machine'), `default heads ${b.heads.join(', ')}`);
  expect(/eve-thinkpad-t490: no pages reported by agent ccccccc/.test(b.head), `the head line reads ${b.head}`);
  out.push('a machine with no pages is named in the head');
  b = await look({ one: true });
  expect(b.heads.filter((h) => ['hub', 'test-machine', 'eve-thinkpad-t490'].includes(h)).join(',') === 'hub' && b.rows.length === 3, `one machine: ${b.heads.join(', ')} with ${b.rows.length} rows`);
  out.push('one machine, one column');
  b = await look({}, (d) => ({ ...d, machines: d.machines.map((m) => ({ ...m, pages: m.pages ? { ...m.pages, releases: [] } : null })) }));
  expect(b.rows.length === 1 && b.rows[0].cells[0] === 'no kept builds listed yet', `empty lists: ${b.rows.map((r) => r.cells.join(' ')).join(' / ')}`);
  out.push('empty lists say so');
  b = await look({}, (d) => ({ ...d, machines: d.machines.map((m, i) => ({ ...m, reported: i !== 0, pages: null })) }));
  expect(!b.heads.length && /hub: no agent report yet/.test(b.head), `no pages anywhere: ${b.head} with ${b.heads.length} heads`);
  out.push('no pages, no table');
  FAKE.reset({});
  FAKE.setDeploys((d) => ({ ...d, machines: [] }));
  const { context, page } = await open(browser, '#tab=deploys&sub=builds');
  try {
    await page.waitForSelector('#dp-builds', { timeout: 20000 });
    const txt = await page.$eval('#dp-builds', (e) => e.textContent);
    expect(/no machines listed/.test(txt) && !(await page.$('#dp-builds table')), `no machines: ${txt}`);
  } finally {
    await context.close();
  }
  out.push('no machines listed');
  return out.join(', ');
}

async function repeatTapCannotSend(browser) {
  const out = [];
  for (const [width, height] of PHONES) {
    const { context, page, errors } = await phoneDeploys(browser, width, height);
    try {
      await interceptSubmits(page);
      const hit = await rowUnderSend(page);
      expect(hit, `${width}x${height}: no picker row lies under a send button`);
      const tag = `${width}x${height} ${hit.slot} ${hit.version}`;
      const first = await tapRow(page, hit);
      expect(first.open && first.under === hit.go, `${tag}: the row tap did not open the sheet with #${hit.go} under the finger (${first.open}, #${first.under})`);
      for (const ms of [600, 1200]) {
        await since(page, first.t0, ms);
        await page.touchscreen.tap(hit.x, hit.y);
        await frames(page, 2);
        const s = await subs(page);
        const open = await page.evaluate((d) => document.getElementById(d).open, hit.dlg);
        expect(!s.length && open, `${tag}: a repeat tap on the same spot at ${ms} ms sent ${s.length} (${open ? 'open' : 'closed'})`);
      }
      const dx = hit.x - 40 > hit.rect.left + 4 ? -40 : 40;
      await page.touchscreen.tap(hit.x + dx, hit.y);
      await frames(page, 2);
      const moved = await subs(page);
      expect(moved.length === 1 && moved[0] === `${hit.dlg}-form`, `${tag}: a tap 40 px away sent ${moved.length}`);
      await page.keyboard.press('Escape');
      await page.waitForFunction((d) => !document.getElementById(d).open, hit.dlg, { timeout: 5000 });
      const again = await tapRow(page, hit);
      expect(again.open && again.under === hit.go, `${tag}: the second row tap did not open the sheet`);
      await since(page, again.t0, 1600);
      await page.touchscreen.tap(hit.x, hit.y);
      await frames(page, 2);
      const late = await subs(page);
      expect(late.length === 2, `${tag}: a same spot tap at 1600 ms sent ${late.length - 1}`);
      await page.keyboard.press('Escape');
      await page.waitForFunction((d) => !document.getElementById(d).open, hit.dlg, { timeout: 5000 });
      const keys = await tapRow(page, hit);
      expect(keys.open, `${tag}: the third row tap did not open the sheet`);
      await since(page, keys.t0, 600);
      await page.focus(`#${hit.go}`);
      await page.keyboard.press('Enter');
      await frames(page, 2);
      const keyed = await subs(page);
      expect(keyed.length === 3, `${tag}: Enter on send at 600 ms sent ${keyed.length - 2}`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${tag} ${hit.kind}: 600 and 1200 ms blocked, 40 px, 1600 ms and Enter at 600 ms send once`);
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

async function voiceSkipsDoubleTap(browser) {
  const out = [];
  for (const [width, height] of PHONES) {
    const { context, page, errors } = await phoneDeploys(browser, width, height);
    try {
      await interceptSubmits(page);
      const tag = `${width}x${height}`;
      for (const part of ['label', 'tick']) {
        await page.tap('.scard[data-slot="main"]');
        await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
        await frames(page, 2);
        const row = await page.evaluate(() => {
          const list = document.querySelector('.spick:popover-open .spick-list').getBoundingClientRect();
          const r = [...document.querySelectorAll('.spick:popover-open .spick-row')].find((x) => {
            const b = x.getBoundingClientRect();
            return !x.disabled && b.top + b.height / 2 > list.top && b.top + b.height / 2 < Math.min(list.bottom, innerHeight);
          });
          const b = r.getBoundingClientRect();
          return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
        });
        await page.touchscreen.tap(row.x, row.y);
        const t0 = await page.evaluate(() => performance.now());
        const at = await page.evaluate((p) => {
          const l = document.querySelector('#slot-promote label');
          const r = (p === 'tick' ? document.getElementById('slot-promote-voice') : l).getBoundingClientRect();
          return { x: p === 'tick' ? r.left + r.width / 2 : r.right - 12, y: r.top + r.height / 2 };
        }, part);
        await page.touchscreen.tap(at.x, at.y);
        const quick = await page.evaluate((a) => [performance.now() - a, document.getElementById('slot-promote-voice').checked], t0);
        expect(quick[0] < 500, `${tag}: the ${part} tap came ${Math.round(quick[0])} ms after open`);
        expect(!quick[1], `${tag}: a ${part} tap ${Math.round(quick[0])} ms after open ticked include voice`);
        await since(page, t0, 600);
        await page.touchscreen.tap(at.x, at.y);
        const later = await page.evaluate(() => document.getElementById('slot-promote-voice').checked);
        expect(later, `${tag}: a ${part} tap at 600 ms did not tick include voice`);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('slot-promote').open, null, { timeout: 5000 });
      }
      expect(!(await subs(page)).length, `${tag}: a voice tap sent the promote`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${tag}: label and tick ignore a tap inside 500 ms, take one at 600 ms`);
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

async function noteOverConfirmHolds(browser) {
  const out = [];
  for (const [width, height] of PHONES) {
    const { context, page, errors } = await phoneDeploys(browser, width, height);
    try {
      await interceptSubmits(page);
      const tag = `${width}x${height}`;
      await page.tap('.scard[data-slot="main"]');
      await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
      await page.evaluate(() => [...document.querySelectorAll('.spick:popover-open .spick-row')].find((r) => !r.disabled).click());
      await page.waitForSelector('#slot-promote[open]', { timeout: 5000 });
      await page.waitForTimeout(600);
      const at = await page.evaluate(() => {
        document.getElementById('note-text').textContent = 'saved';
        document.getElementById('note').showModal();
        const g = document.getElementById('slot-promote-go').getBoundingClientRect();
        const o = document.getElementById('note-ok').getBoundingClientRect();
        const x = g.left + g.width / 2;
        const y = (Math.max(g.top, o.top) + Math.min(g.bottom, o.bottom)) / 2;
        const top = document.elementFromPoint(x, y);
        return { x, y, ok: top && top.closest('button') ? top.closest('button').id : '', g: { left: g.left, right: g.right, top: g.top, bottom: g.bottom } };
      });
      expect(at.ok === 'note-ok', `${tag}: the note's ok is not over send (#${at.ok})`);
      await page.touchscreen.tap(at.x, at.y);
      const t0 = await page.evaluate(() => performance.now());
      const state = await page.evaluate(([x, y]) => {
        const e = document.elementFromPoint(x, y);
        return { note: document.getElementById('note').open, open: document.getElementById('slot-promote').open, under: e && e.closest('button') ? e.closest('button').id : '' };
      }, [at.x, at.y]);
      expect(!state.note && state.open && state.under === 'slot-promote-go', `${tag}: ok did not close the note onto send (${JSON.stringify(state)})`);
      for (const ms of [600, 1200]) {
        await since(page, t0, ms);
        await page.touchscreen.tap(at.x, at.y);
        await frames(page, 2);
        const s = await subs(page);
        expect(!s.length, `${tag}: a repeat tap where ok was sent the promote at ${ms} ms`);
      }
      const dx = at.x - 40 > at.g.left + 4 ? -40 : 40;
      await page.touchscreen.tap(at.x + dx, at.y);
      await frames(page, 2);
      const moved = await subs(page);
      expect(moved.length === 1, `${tag}: a tap 40 px from where ok was sent ${moved.length}`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${tag}: after ok, same spot at 600 and 1200 ms blocked, 40 px away sends`);
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

const rowBtn = (b) => `#dp-builds tr[data-build="${b}"] .bdep`;
const choiceRead = (page) => page.evaluate(() => [...document.querySelectorAll('.bchoice .fitem')].map((b) => ({ slot: b.dataset.slot, ver: b.dataset.version, shown: b.querySelector('.bver').textContent, word: b.querySelector('.bword').textContent, off: b.disabled, focus: document.activeElement === b })));
const choiceText = (es) => es.map((e) => `${e.slot} ${e.ver || '-'} ${e.word}${e.off ? ' (off)' : ''}`).join(' / ');
async function choiceOpen(page, build) {
  await page.waitForTimeout(600);
  await page.click(rowBtn(build));
  await page.waitForSelector('.bchoice:popover-open', { timeout: 5000 });
  await frames(page);
}
const tagged = (extra = []) => (d) => ({ ...d, versions: [...d.versions, ...[['v700', 'a'], ['v699', 'b'], ['v701', 'd'], ...extra].map(([release, c]) => ({ release, commit: c.repeat(40), subject: `tagged ${release}`, pr: null, deployed_at: d.now }))] });

async function choicePage(browser, setup, opts) {
  FAKE.reset(setup);
  if (!setup.untagged) FAKE.setDeploys(tagged(setup.extraTags || []));
  const o = await open(browser, '#tab=deploys&sub=builds', opts || { viewport: { width: 1280, height: 1400 } });
  await o.page.waitForSelector('#dp-builds .bdep', { timeout: 20000 });
  await o.page.waitForFunction(() => !document.querySelector('header.top.wait'), null, { timeout: 5000 });
  await o.page.waitForTimeout(300);
  return o;
}
const onlyGets = (asked) => asked.filter((r) => !r.startsWith('GET '));

async function deployChoiceDeploysAtOnce(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github', clock: 'live', baseNow: true });
  const run = fakeRuns({ hold: 1500 });
  const asked = [];
  page.on('request', (r) => asked.push(`${r.method()} ${new URL(r.url()).pathname}`));
  try {
    await page.waitForFunction((s) => !document.querySelector(s).disabled, rowBtn('bbbbbbb'), { timeout: 10000 });
    await choiceOpen(page, 'bbbbbbb');
    let es = await choiceRead(page);
    expect(choiceText(es) === 'alpha v699 current (off) / beta v699 deploy / charlie v699 deploy / main v699 roll back', `the choice reads ${choiceText(es)}`);
    const shown = es.map((e) => e.shown).join(' / ');
    expect(shown === 'v699 / v698 → v699 / v697 → v699 / v700 → v699', `the entries show ${shown}, want what each slot runs and what it would get`);
    const naming = await page.$eval('.bchoice .bchead', (h) => h.textContent);
    expect(/^bbbbbbb · v699 · /.test(naming) && (await page.$eval('#dp-builds tr[data-build="bbbbbbb"]', (r) => r.classList.contains('bopen'))), `the choice names ${naming}`);
    expect(es.find((e) => e.focus) && es.find((e) => e.focus).slot === 'beta', `focus is on ${(es.find((e) => e.focus) || {}).slot || 'nothing'}`);
    const quick = await page.evaluate(() => {
      document.querySelector('.bchoice .fitem[data-slot="beta"]').click();
      return !document.querySelector('.bchoice') || !!document.querySelector('dialog[open]');
    });
    expect(!quick && !run.posts.length, 'a press in the first 500 ms did something');
    await page.waitForTimeout(550);
    const same = await page.evaluate(() => {
      document.querySelector('.bchoice .fitem[data-slot="beta"]').click();
      return [!!document.querySelector('dialog[open], .bchoice'), document.activeElement.dataset.slot || '', document.querySelector('.scard[data-slot="beta"] .spill').textContent];
    });
    await frames(page);
    const back = await page.evaluate(() => (document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.slot : ''));
    expect(!same[0] && same[2] === 'checking' && back === 'beta', `beta did ${JSON.stringify(same)}, focus on ${back || 'nothing'}`);
    await saysNow(page, 'beta is on v699');
    expect(JSON.stringify(run.posts) === JSON.stringify([['deploy', 'beta', 'v699', undefined]]), `posted ${JSON.stringify(run.posts)}`);
    await choiceOpen(page, 'bbbbbbb');
    await page.waitForTimeout(550);
    await page.click('.bchoice .fitem[data-slot="main"]');
    await page.waitForSelector('#slot-promote[open]', { timeout: 5000 });
    const pr = await page.evaluate(() => [document.getElementById('slot-promote-title').textContent, document.getElementById('slot-promote-voice').checked, !!document.querySelector('.bchoice')]);
    expect(pr[0] === 'promote v699' && !pr[1] && !pr[2], `main opened ${JSON.stringify(pr)}`);
    await page.click('#slot-promote-no');
    await page.waitForFunction(() => !document.getElementById('slot-promote').open, null, { timeout: 5000 });
    expect(onlyGets(asked).join() === 'POST /api/monitor/slots/deploy', `the page sent ${onlyGets(asked).join(', ')}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a row names itself and opens alpha, beta, charlie, then main; a press inside 500 ms does nothing; beta deploys v699 at once, once, with focus on its box; main opens promote v699 with voice unticked';
  } finally {
    await context.close();
  }
}

async function deployChoiceDisabledStates(browser) {
  const out = [];
  let o = await choicePage(browser, { me: 'github', disk: 'mixed' });
  try {
    const { page } = o;
    const wrapTip = (b) => page.evaluate((k) => { const w = [...document.querySelectorAll('#dp-builds .bdepw')].find((x) => x.dataset.build === k); return [w.querySelector('.bdep').disabled, w.dataset.tip || '']; }, b);
    expect(JSON.stringify(await wrapTip('previous')) === '[true,"no image for this build"]', `previous: ${await wrapTip('previous')}`);
    await page.waitForTimeout(600);
    await page.$eval('#dp-builds tr[data-build="previous"] .bdep', (b) => b.click());
    await page.focus('#dp-builds tr[data-build="previous"] .bdepw');
    await page.keyboard.press('Enter');
    expect(!(await page.$('.bchoice')), 'a disabled button opened the choice');
    out.push('previous has no image');
    const reads = {};
    for (const b of ['aaaaaaa', '1a2b3c4', 'ccccccc', 'ddddddd']) {
      await choiceOpen(page, b);
      reads[b] = await choiceRead(page);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.bchoice'), null, { timeout: 3000 });
    }
    expect(choiceText(reads['1a2b3c4']).split(' / ').slice(0, 3).every((t) => / - no version for this build \(off\)$/.test(t)), `1a2b3c4: ${choiceText(reads['1a2b3c4'])}`);
    expect(choiceText(reads.ddddddd).split(' / ').slice(0, 3).every((t) => / - several versions for this build \(off\)$/.test(t)), `ddddddd: ${choiceText(reads.ddddddd)}`);
    expect(choiceText(reads.aaaaaaa) === 'alpha v700 deploy / beta v700 deploy / charlie v700 deploy / main v700 current (off)', `aaaaaaa: ${choiceText(reads.aaaaaaa)}`);
    out.push('no version, several versions, main current');
    await page.waitForTimeout(600);
    const clicked = await page.evaluate(async () => {
      document.querySelector('#dp-builds tr[data-build="1a2b3c4"] .bdep').click();
      await new Promise((r) => setTimeout(r, 600));
      const b = document.querySelector('.bchoice .fitem[data-slot="alpha"]');
      b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      return !!document.querySelector('dialog[open]');
    });
    expect(!clicked, 'a click on a disabled entry opened a dialog');
    await page.keyboard.press('Escape');
  } finally {
    await o.context.close();
  }
  const slotsAs = async (edit, build) => {
    o = await choicePage(browser, { me: 'github' });
    FAKE.setSlots(edit);
    try {
      await polls(o.page, '/api/monitor/slots', 1, 40000);
      await o.page.waitForTimeout(200);
      await o.page.waitForFunction((s) => document.querySelector(s) && !document.querySelector(s).disabled, rowBtn(build), { timeout: 5000 });
      await choiceOpen(o.page, build);
      return await choiceRead(o.page);
    } finally {
      await o.context.close();
    }
  };
  const on = (v) => (s) => ({ ...s, slots: s.slots.map((x) => (x.slot === 'beta' ? { ...x, ...v } : x)) });
  let es = await slotsAs(on({ version: 'a'.repeat(40) }), 'aaaaaaa');
  expect(es[1].word === 'current' && es[1].off, `beta on a 40-hex version reads ${choiceText(es)}`);
  es = await slotsAs(on({ version: '', running: true, asked: 'v690' }), 'aaaaaaa');
  expect(es[1].word === 'deploying' && es[1].off, `beta running reads ${choiceText(es)}`);
  for (const [k, word] of [['timed_out', 'timed out'], ['lost_track', 'lost track'], ['failed', 'failed']]) {
    es = await slotsAs(on({ version: '', [k]: true }), 'aaaaaaa');
    expect(es[1].word === 'deploy' && !es[1].off && es[1].shown === `${word} → v700`, `beta ${k} reads ${choiceText(es)} showing ${es[1].shown}`);
  }
  out.push('a slot on the hash is current, a running slot is deploying, failed states stay pressable and say deploy');
  FAKE.reset({ me: 'github' });
  FAKE.setSlots((s) => ({ ...s, slots: [] }));
  o = await open(browser, '#tab=deploys&sub=builds');
  try {
    await o.page.waitForSelector('#dp-builds .bdepw', { timeout: 20000 });
    await o.page.waitForTimeout(800);
    const t = await o.page.$eval('#dp-builds tr[data-build="aaaaaaa"] .bdepw', (w) => w.dataset.tip);
    expect(t === 'slot states not loaded', `with no slots the hint reads ${t}`);
  } finally {
    await o.context.close();
  }
  for (const me of ['readonly']) {
    FAKE.reset({ me });
    o = await open(browser, '#tab=deploys&sub=builds');
    try {
      await o.page.waitForSelector('#dp-builds .bdepw', { timeout: 20000 });
      await o.page.waitForTimeout(800);
      const tips = await o.page.$$eval('#dp-builds .bdepw', (ws) => ws.filter((w) => /^[0-9a-f]{7,40}$/.test(w.dataset.build)).map((w) => `${w.querySelector('.bdep').disabled} ${w.dataset.tip}`));
      expect(tips.length && tips.every((t) => t === 'true edit with github to deploy'), `as ${me}: ${tips.join(', ')}`);
    } finally {
      await o.context.close();
    }
  }
  out.push('only a github editor can open it');
  return out.join(', ');
}

async function deployChoiceKeyboard(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github', clock: 'live', baseNow: true });
  const run = fakeRuns({ hold: 300 });
  try {
    const focused = () => page.evaluate(() => { const a = document.activeElement; return a ? (a.dataset.slot || (a.classList.contains('bchoice') ? 'menu' : a.classList.contains('bdep') ? `btn ${a.closest('.bdepw').dataset.build}` : a.tagName.toLowerCase())) : ''; });
    await page.waitForTimeout(600);
    await page.focus(rowBtn('aaaaaaa'));
    await page.keyboard.press('Enter');
    await page.waitForSelector('.bchoice:popover-open', { timeout: 5000 });
    expect((await focused()) === 'alpha', `focus opens on ${await focused()}`);
    await page.keyboard.press('Enter');
    await frames(page);
    expect(!run.posts.length && !!(await page.$('.bchoice')), 'Enter inside 500 ms did something');
    for (const k of ['ArrowDown', 'ArrowDown', 'ArrowDown']) await page.keyboard.press(k);
    expect((await focused()) === 'charlie', `three downs land on ${await focused()}, want charlie (main is current on aaaaaaa)`);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Home');
    expect((await focused()) === 'alpha', `Home lands on ${await focused()}`);
    await page.keyboard.press('ArrowUp');
    expect((await focused()) === 'alpha', 'ArrowUp wrapped');
    await page.keyboard.press('End');
    expect((await focused()) === 'charlie', `End lands on ${await focused()}`);
    await page.waitForTimeout(550);
    for (let n = 0; n < 5; n += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await frames(page);
    expect((await focused()) === 'charlie' && !(await page.$('.spick, .bchoice, dialog[open]')), `after a held Enter focus is on ${await focused()}`);
    await saysNow(page, 'charlie is on v700');
    expect(JSON.stringify(run.posts) === JSON.stringify([['deploy', 'charlie', 'v700', undefined]]), `a held Enter posted ${JSON.stringify(run.posts)}`);
    FAKE.setSlots(null);
    await polls(page, '/api/monitor/slots', 1, 40000);
    await page.waitForTimeout(600);
    await page.focus(rowBtn('aaaaaaa'));
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await frames(page);
    const held = await page.evaluate(() => [!!document.querySelector('.bchoice:popover-open'), !!document.querySelector('dialog[open]')]);
    expect(held[0] && !held[1], `a held Enter on the row button left ${JSON.stringify(held)}, want the choice open once`);
    await page.keyboard.press('Escape');
    await frames(page);
    await page.focus(rowBtn('aaaaaaa'));
    await page.keyboard.press('Enter');
    await page.waitForSelector('.bchoice:popover-open', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await frames(page);
    expect(!(await page.$('.bchoice')) && (await focused()) === 'btn aaaaaaa', `Escape left focus on ${await focused()}`);
    expect((await page.$eval(rowBtn('aaaaaaa'), (b) => b.getAttribute('aria-expanded'))) === 'false', 'aria-expanded stayed true');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.bchoice:popover-open', { timeout: 5000 });
    await page.keyboard.press('Tab');
    await frames(page);
    expect(!(await page.$('.bchoice')), 'Tab left the choice open');
    await choiceOpen(page, 'aaaaaaa');
    await page.mouse.click(5, 790);
    await frames(page);
    expect(!(await page.$('.bchoice')), 'an outside click left the choice open');
    await choiceOpen(page, 'bbbbbbb');
    await page.click(rowBtn('aaaaaaa'));
    await frames(page);
    expect((await page.$$('.bchoice')).length === 1 && (await page.$eval('.bchoice', (m) => m.getAttribute('aria-label'))) === 'deploy aaaaaaa', 'a second row did not take over the choice');
    await page.keyboard.press('Escape');
    await page.click('.scard[data-slot="alpha"]');
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    await page.click(rowBtn('aaaaaaa'));
    await frames(page);
    expect(!(await page.$('.spick:popover-open')) && !(await page.$('.bchoice')), 'a row button with the picker open did more than close the picker');
    await choiceOpen(page, 'aaaaaaa');
    await page.click('.scard[data-slot="beta"]');
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    await frames(page);
    expect(!(await page.$('.bchoice')), 'a slot box left the choice open');
    await page.$eval('.dpsec .pane:not([hidden])', (p) => { p.scrollTop = 120; });
    FAKE.setSlots((s) => ({ ...s, slots: s.slots.map((x) => (x.slot === 'charlie' ? { ...x, version: 'v696' } : x)) }));
    await polls(page, '/api/monitor/slots', 1, 40000);
    await frames(page);
    await page.click(rowBtn('aaaaaaa'));
    await frames(page);
    await choiceOpen(page, 'aaaaaaa');
    await frames(page, 4);
    expect(!!(await page.$('.bchoice:popover-open')) && !(await page.$('.spick:popover-open')) && (await focused()) === 'alpha', `after a poll under the picker the choice is ${(await page.$('.bchoice:popover-open')) ? 'open' : 'gone'} with focus on ${await focused()}`);
    await page.keyboard.press('Escape');
    FAKE.setSlots(null);
    FAKE.setSlots((s) => ({ ...s, slots: s.slots.map((x) => ({ ...x, version: x.slot === 'main' ? x.version : '', running: x.slot !== 'main', asked: 'v690' })) }));
    await polls(page, '/api/monitor/slots', 1, 40000);
    await page.waitForTimeout(200);
    await choiceOpen(page, 'bbbbbbb');
    expect((await focused()) === 'menu', `with no slot pressable focus is on ${await focused()}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'Enter opens on the first slot, arrows skip and do not wrap, Enter inside 500 ms does nothing, a held Enter on charlie deploys once and leaves focus on its box, a held Enter opens the choice once, Escape and Tab close back to the button, outside clicks, other rows and slot boxes close it, a row button under an open picker only closes the picker, main never takes focus';
  } finally {
    await context.close();
  }
}

const VIEW_ACCOUNT = { account: true, user: 'pl-view', level: 'view', github: null, editing: 'off', standalone: false };

const tapsTaken = (page, scope) => page.evaluate((sel) => {
  const CTL = 'button, a[href], input, select, textarea, label, [role="button"], [tabindex]:not([tabindex="-1"])';
  const own = (e) => e && e.closest && e.closest(CTL);
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''} "${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 18)}"`;
  const out = [];
  for (const e of document.querySelector(sel).querySelectorAll(CTL)) {
    if (e.disabled || e.matches('svg *')) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || getComputedStyle(e).visibility === 'hidden') continue;
    probe: for (const fx of [0.2, 0.5, 0.8]) for (const fy of [0.05, 0.5, 0.95]) {
      const hit = own(document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy));
      if (hit && hit !== e && !e.contains(hit) && !hit.contains(e)) { out.push(`${name(hit)} takes a click inside ${name(e)}`); break probe; }
    }
  }
  return [...new Set(out)];
}, scope);

async function staleTouchAfterFailedLoad(browser) {
  const context = await old.signedIn(browser, FAKE.url, { viewport: { width: 320, height: 700 } });
  try {
    const page = await context.newPage();
    await page.route((u) => u.pathname === '/api/monitor/me', (r) => r.fulfill({ json: VIEW_ACCOUNT }));
    await page.route((u) => u.pathname === '/api/monitor', async (r) => { await new Promise((ok) => setTimeout(ok, 1200)); await r.fulfill({ status: 500, json: { error: 'down' } }); });
    await page.goto(`${FAKE.url}/#tab=host`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.querySelector('header.top.wait') && document.getElementById('gh-start'), null, { timeout: 20000 });
    await frames(page, 4);
    const bad = await tapsTaken(page, 'header.top');
    expect(!bad.length, `320 px, view account, first load failed: ${bad.join(' | ')}`);
    return '320 px with a view account and a failed first load: every header button takes its own clicks';
  } finally {
    await context.close();
  }
}

async function deployChoiceHoldsStill(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github' });
  try {
    await help(page);
    await choiceOpen(page, 'bbbbbbb');
    await page.evaluate(() => { window.__c = { menu: document.querySelector('.bchoice'), items: [...document.querySelectorAll('.bchoice .fitem')], table: document.querySelector('#dp-builds table'), main: document.querySelector('#main > *') }; });
    await page.waitForTimeout(550);
    await page.keyboard.press('ArrowDown');
    expect(await page.evaluate(() => document.activeElement.dataset.slot === 'charlie'), 'focus did not reach charlie');
    await page.keyboard.press('ArrowUp');
    FAKE.rescan();
    FAKE.setSlots((s) => ({ ...s, slots: s.slots.map((x) => (x.slot === 'beta' ? { ...x, version: '', running: true, asked: 'v699' } : x)) }));
    await polls(page, '/api/monitor/slots', 1, 40000);
    await polls(page, '/api/monitor/deploys', 1, 40000);
    await page.waitForTimeout(200);
    const r = await page.evaluate(() => {
      const c = window.__c;
      const items = [...document.querySelectorAll('.bchoice .fitem')];
      const beta = items.find((b) => b.dataset.slot === 'beta');
      return {
        menu: c.menu.isConnected && c.menu.matches(':popover-open') && document.querySelector('.bchoice') === c.menu,
        items: items.length === 4 && items.every((b, i) => b === c.items[i]),
        table: c.table.isConnected,
        main: document.querySelector('#main > *') === c.main,
        beta: `${beta.querySelector('.bword').textContent} ${beta.disabled}`,
        focus: document.activeElement === c.menu ? 'menu' : document.activeElement.dataset.slot || document.activeElement.tagName,
        box: document.querySelector('.scard[data-slot="beta"] .spill').textContent,
      };
    });
    expect(r.menu && r.items && r.table && r.main, `across polls: ${JSON.stringify(r)}`);
    expect(r.beta === 'deploying true' && r.focus === 'menu' && r.box === 'deploying', `beta went running: ${JSON.stringify(r)}`);
    await page.keyboard.press('Escape');
    await frames(page);
    expect(await page.evaluate(() => document.activeElement.matches('#dp-builds tr[data-build="bbbbbbb"] .bdep')), 'Escape did not return to the row button');
    await page.waitForTimeout(100);
    await page.evaluate(() => { window.__t = document.querySelector('#dp-builds table'); window.__s = document.querySelector('#dp-builds .bscan').textContent; });
    FAKE.rescan();
    await polls(page, '/api/monitor/deploys', 1, 40000);
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => ({
      same: document.querySelector('#dp-builds table') === window.__t,
      scan: document.querySelector('#dp-builds .bscan').textContent,
      was: window.__s,
      tip: document.querySelector('#dp-builds th.mach .tipped').dataset.tip,
      focus: document.activeElement.matches('#dp-builds tr[data-build="bbbbbbb"] .bdep'),
    }));
    expect(after.same && after.scan !== after.was && after.tip.endsWith(after.scan.replace(/^scanned /, '')) && after.focus, `after a rescan: ${JSON.stringify(after)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'an open choice keeps its nodes across polls and patches beta to deploying with focus on the menu; a rescan only moves the scan times';
  } finally {
    await context.close();
  }
}

async function deployChoicePhone(browser) {
  const out = [];
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  let o = await choicePage(browser, { me: 'github', clock: 'live', baseNow: true }, phone);
  const run = fakeRuns({ hold: 300 });
  try {
    const { page } = o;
    const m = await page.evaluate(() => {
      const pane = document.querySelector('.dpsec .pane:not([hidden])');
      const pr = pane.getBoundingClientRect();
      const heads = [...document.querySelectorAll('#dp-builds thead th')].filter((h) => getComputedStyle(h).display !== 'none').map((h) => h.textContent);
      const btns = [...document.querySelectorAll('#dp-builds .bdep')].map((b) => { const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, after: getComputedStyle(b, '::after').content, inside: r.right <= pr.right + 0.5 && r.left >= pr.left - 0.5 }; });
      return { heads, btns, left: pane.scrollLeft };
    });
    expect(m.heads.join(',') === 'build,release,hub,test-machine,', `visible heads ${m.heads.join(',')}`);
    expect(m.btns.every((b) => b.w >= 44 && b.h >= 44 && b.after === 'none' && b.inside), `row buttons ${JSON.stringify(m.btns)}`);
    out.push(`${m.btns.length} row buttons 44 px and on screen`);
    await page.$eval('#dp-builds', (e) => e.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(600);
    const box = await page.$eval(rowBtn('bbbbbbb'), (b) => { const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await page.touchscreen.tap(box[0], box[1]);
    await page.waitForTimeout(80);
    await page.touchscreen.tap(box[0], box[1]);
    await page.waitForTimeout(150);
    expect(!(await page.$('dialog[open]')) && !!(await page.$('.bchoice:popover-open')), 'two quick taps did not leave the choice open with no dialog');
    const g = await page.evaluate((sel) => {
      const menu = document.querySelector('.bchoice');
      const mr = menu.getBoundingClientRect();
      const br = document.querySelector(sel).getBoundingClientRect();
      const items = [...menu.querySelectorAll('.fitem')].map((b) => b.getBoundingClientRect());
      const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const bad = [];
      items.forEach((r, i) => { if (r.height < 44) bad.push(`entry ${i} is ${r.height} high`); items.slice(i + 1).forEach((q) => { if (meet(r, q)) bad.push('entries overlap'); }); });
      if (mr.left < 0 || mr.right > innerWidth || mr.top < 0 || mr.bottom > innerHeight) bad.push('the choice leaves the screen');
      if (meet(mr, br)) bad.push('the choice covers its button');
      if (menu.scrollWidth > menu.clientWidth) bad.push('an entry is cut');
      const sep = menu.querySelector('.bsep').getBoundingClientRect();
      const hit = document.elementFromPoint(sep.left + sep.width / 2, sep.top + sep.height / 2);
      if (hit && hit.closest('.fitem')) bad.push('the separator takes a tap');
      for (const e of [document.querySelector(sel), ...menu.querySelectorAll('.fitem')]) {
        const r = e.getBoundingClientRect();
        for (let x = r.left - 24; x <= r.right + 24; x += 4) for (let y = r.top - 24; y <= r.bottom + 24; y += 4) {
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
          const t = document.elementFromPoint(x, y);
          const own = t && (t === e || e.contains(t));
          const inside = x >= r.left && x < r.right && y >= r.top && y < r.bottom;
          if (own && !inside) { bad.push(`${e.textContent.trim().slice(0, 12)} takes a tap at ${Math.round(x - r.left)},${Math.round(y - r.top)} outside its box`); x = 1e9; break; }
        }
      }
      return bad;
    }, rowBtn('bbbbbbb'));
    expect(!g.length, g.join(' | '));
    out.push('the open choice sits off its button with 44 px entries and no hidden area');
    await page.waitForTimeout(550);
    const beta = await page.$eval('.bchoice .fitem[data-slot="beta"]', (b) => { const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await page.touchscreen.tap(beta[0], beta[1]);
    await page.touchscreen.tap(beta[0], beta[1]);
    await saysNow(page, 'beta is on v699');
    expect(JSON.stringify(run.posts) === JSON.stringify([['deploy', 'beta', 'v699', undefined]]), `a double tap posted ${JSON.stringify(run.posts)}`);
    out.push('a double tap after 550 ms deploys the right version once');
  } finally {
    await o.context.close();
  }
  o = await choicePage(browser, { me: 'readonly' }, phone);
  try {
    const { page } = o;
    await page.$eval('#dp-builds', (e) => e.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    const w = await page.$eval('#dp-builds tr[data-build="aaaaaaa"] .bdepw', (b) => { const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await page.touchscreen.tap(w[0], w[1]);
    await page.waitForTimeout(200);
    const hint = await page.evaluate(() => { const h = document.getElementById('hint'); return h.hidden ? '' : h.textContent; });
    expect(hint === 'edit with github to deploy' && !(await page.$('.bchoice')) && !(await page.$('dialog[open]')), `a tap on a disabled button shows ${hint || 'no hint'}`);
    out.push('a disabled button explains itself on tap');
  } finally {
    await o.context.close();
  }
  expect(FAKE.posts.filter((p) => p.test === 'deployChoicePhone').length === 1, 'the phone test posted more than once');
  return out.join(', ');
}

async function deployChoiceDataMoves(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github', clock: 'live', baseNow: true });
  const run = fakeRuns({ hold: 300 });
  try {
    await choiceOpen(page, 'bbbbbbb');
    await page.waitForTimeout(550);
    run.start('beta', 'v690');
    await polls(page, '/api/monitor/slots', 1, 40000);
    const quick = await page.evaluate(() => {
      document.querySelector('.bchoice .fitem[data-slot="charlie"]').click();
      return !document.querySelector('.bchoice');
    });
    expect(!quick, 'a press right after an in-place patch did something');
    await page.waitForTimeout(550);
    await page.click('.bchoice .fitem[data-slot="charlie"]');
    await saysNow(page, 'charlie waits for beta / keep this page open');
    expect(!run.posts.length, 'charlie was sent while beta ran');
    run.end();
    await saysNow(page, 'charlie is on v699');
    expect(JSON.stringify(run.posts) === JSON.stringify([['deploy', 'charlie', 'v699', undefined]]), `charlie posted ${JSON.stringify(run.posts)}`);
    await choiceOpen(page, 'ccccccc');
    FAKE.setDeploys((d0) => { const d = tagged()(d0); return { ...d, machines: d.machines.map((m) => ({ ...m, pages: m.pages ? { ...m.pages, releases: m.pages.releases.filter((r) => r.build !== 'ccccccc') } : null })) }; });
    await polls(page, '/api/monitor/deploys', 1, 40000);
    await page.waitForTimeout(200);
    const gone = await page.evaluate(() => [!!document.querySelector('.bchoice'), !!document.querySelector('#dp-builds tr[data-build="ccccccc"]'), !!document.querySelector('dialog[open]')]);
    expect(!gone[0] && !gone[1] && !gone[2], `after its build left the choice is ${JSON.stringify(gone)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a patch arms the choice again, a press after it waits its turn and sends the right version once, a build that leaves closes its choice';
  } finally {
    await context.close();
  }
}

async function buildsTwoHundred(browser) {
  FAKE.setDeploys((d) => ({ ...d, machines: d.machines.map((m, i) => (i === 0 ? { ...m, pages: { ...m.pages, releases: Array.from({ length: 200 }, (_, k) => ({ seq: 200 - k, build: (0x1000000 + k).toString(16).slice(1).padStart(7, '0'), published_at: FAKE.at(600 * (k + 1)), listed: 30, present: 30, bytes: 1000, new_files: 1, new_bytes: 10, current: k === 0 })) } } : m)) }));
  const { context, page, errors } = await open(browser, '#tab=deploys&sub=builds');
  try {
    const t0 = Date.now();
    await page.waitForSelector('#dp-builds tbody tr .bdep', { timeout: 20000 });
    const n = await page.$$eval('#dp-builds tbody tr', (rs) => rs.filter((r) => r.querySelector('.bdep')).length);
    expect(n >= 200, `${n} rows with a button, want 200 or more`);
    const pinned = await page.evaluate(() => {
      const pane = document.querySelector('.dpsec .pane:not([hidden])');
      const b = document.querySelector('#dp-builds tbody tr .bdep').getBoundingClientRect();
      return b.right <= pane.getBoundingClientRect().right + 0.5;
    });
    expect(pinned, 'the deploy button is off the pane');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `${n} rows drawn with a button each in ${Date.now() - t0} ms`;
  } finally {
    await context.close();
  }
}

async function deployChoiceAbove(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github' }, { viewport: { width: 1280, height: 420 } });
  try {
    await page.$eval('.dpsec .pane:not([hidden])', (p) => { p.scrollTop = p.scrollHeight; });
    await frames(page);
    const room = await page.$eval(rowBtn('ccccccc'), (b) => innerHeight - b.getBoundingClientRect().bottom);
    expect(room < 260, `the last row has ${room} px under it, too much to test opening above`);
    await choiceOpen(page, 'ccccccc');
    const r = await page.evaluate((sel) => {
      const m = document.querySelector('.bchoice');
      const b = document.querySelector(sel).getBoundingClientRect();
      return { order: [...m.children].map((c) => c.dataset.slot || c.className.split(' ')[0]).join(','), above: m.getBoundingClientRect().bottom <= b.top, focus: document.activeElement.dataset.slot || '' };
    }, rowBtn('ccccccc'));
    expect(r.order === 'main,bsep,charlie,beta,alpha,bchead' && r.above, `opened above: ${JSON.stringify(r)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'near the bottom the choice opens above, reversed, with main the far line and the row named next to the button';
  } finally {
    await context.close();
  }
}

async function deployChoiceCarriedVersion(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github', pagesVersion: 'v824' });
  try {
    await choiceOpen(page, 'aaaaaaa');
    const es = await choiceRead(page);
    expect(es.slice(0, 3).every((e) => e.ver === 'v824'), `the live build reads ${choiceText(es)}, want the version it carries`);
    await page.keyboard.press('Escape');
    await choiceOpen(page, 'bbbbbbb');
    const eb = await choiceRead(page);
    expect(eb.slice(0, 3).every((e) => e.ver === 'v699'), `a build with no carried version reads ${choiceText(eb)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'the live build offers the version it carries, other builds the one tag on their commit';
  } finally {
    await context.close();
  }
}

async function deployChoiceSendableOnly(browser) {
  const out = [];
  const read = async (edit, build) => {
    const o = await choicePage(browser, { me: 'github', untagged: true });
    try {
      if (edit) {
        FAKE.setDeploys(edit);
        await polls(o.page, '/api/monitor/deploys', 1, 40000);
        await o.page.waitForTimeout(200);
      }
      await choiceOpen(o.page, build);
      const es = await choiceRead(o.page);
      await o.page.keyboard.press('Escape');
      return es.slice(0, 3);
    } finally {
      await o.context.close();
    }
  };
  let es = await read(null, 'bbbbbbb');
  expect(es.every((e) => !e.ver && e.word === 'no version for this build' && e.off), `bbbbbbb, logged as v699 but untagged: ${choiceText(es)}`);
  es = await read((d) => ({ ...d, versions: [] }), 'bbbbbbb');
  expect(es.every((e) => !e.ver && e.word === 'no version for this build'), `with no tag list, v699 below the floor: ${choiceText(es)}`);
  out.push('a release the picker would not list is never offered');
  es = await read(null, 'ccccccc');
  expect(es.every((e) => e.ver === 'v806'), `ccccccc, tagged v806 and logged v698: ${choiceText(es)}`);
  out.push('a log-only name does not make a tagged build ambiguous');
  es = await read((d) => ({ ...d, versions: [...d.versions, { release: 'aaaaaaa', commit: 'a'.repeat(40), subject: 'hash', pr: null, deployed_at: d.now }] }), 'aaaaaaa');
  expect(es.every((e) => !e.ver && e.off), `a hash-shaped release: ${choiceText(es)}`);
  out.push('a hash-shaped release is never sent');
  expect(!FAKE.posts.some((p) => p.test === 'deployChoiceSendableOnly'), 'the test posted');
  return out.join(', ');
}

async function deployChoiceTabSwitch(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github' });
  try {
    await choiceOpen(page, 'bbbbbbb');
    await page.click('#views button[data-id="host"]');
    await page.waitForTimeout(300);
    await page.click('#views button[data-id="deploys"]');
    await page.waitForSelector('#dp-builds .bdep', { timeout: 10000 });
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => ({ open: document.querySelectorAll('#dp-builds tr.bopen').length, exp: [...document.querySelectorAll('#dp-builds .bdep')].filter((b) => b.getAttribute('aria-expanded') === 'true').length, menu: !!document.querySelector('.bchoice') }));
    expect(!r.open && !r.exp && !r.menu, `after a tab switch: ${JSON.stringify(r)}`);
    await choiceOpen(page, 'bbbbbbb');
    expect(!!(await page.$('.bchoice:popover-open')), 'the choice does not open again after a tab switch');
    await page.keyboard.press('Escape');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a tab switch with the choice open leaves no row marked open, and the choice opens again';
  } finally {
    await context.close();
  }
}

async function modTabGithub(browser) {
  FAKE.reset({ me: 'github' });
  const { context, page, errors } = await open(browser, '#tab=mod');
  try {
    await page.waitForSelector('#mod-allow tbody tr', { timeout: 20000 });
    const text = await page.textContent('#mod');
    expect(!text.includes('needs a stats account'), 'a github sign-in still reads needs a stats account');
    const before = FAKE.posts.length;
    await page.fill('#mod-entry', '198.51.100.0/24');
    await page.fill('#mod-note', 'office');
    await page.click('#mod-add-go');
    await page.waitForFunction(() => document.getElementById('mod-entry').value === '', null, { timeout: 5000 });
    const sent = FAKE.posts.slice(before).find((p) => p.path === '/api/monitor/mod/allow');
    expect(sent && sent.keys.join(',') === 'entry,note', `the add sent ${JSON.stringify(sent)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'github sign-in: mod tab loads, an add posts';
  } finally {
    await context.close();
  }
}

async function modTablesUntouched(browser) {
  const { context, page, errors } = await open(browser, '#tab=mod', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await page.waitForSelector('#mod-allow tbody tr td.act', { timeout: 20000 });
    const r = await page.$$eval('.modt td.act, .modt th.act', (cs) => cs.map((c) => { const s = getComputedStyle(c); return `${s.position} ${s.paddingLeft} ${s.backgroundColor}`; }));
    expect(r.length && r.every((x) => x === 'static 0px rgba(0, 0, 0, 0)'), `mod action cells: ${[...new Set(r)].join(' | ')}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `${r.length} mod action cells keep their own layout: not pinned, no padding, no background`;
  } finally {
    await context.close();
  }
}

async function deployChoiceRefusesAround(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github' });
  try {
    await choiceOpen(page, 'aaaaaaa');
    await page.waitForTimeout(550);
    const r = await page.evaluate(() => {
      const out = {};
      const press = (slot) => document.querySelector(`.bchoice .fitem[data-slot="${slot}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      const main = document.querySelector('.bchoice .fitem[data-slot="main"]');
      main.disabled = false;
      press('main');
      out.main = !!document.querySelector('dialog[open]');
      return out;
    });
    await page.keyboard.press('Escape');
    await choiceOpen(page, 'bbbbbbb');
    await page.waitForTimeout(550);
    Object.assign(r, await page.evaluate(() => {
      const out = {};
      const alpha = document.querySelector('.bchoice .fitem[data-slot="alpha"]');
      alpha.disabled = false;
      alpha.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      out.alpha = !!document.querySelector('dialog[open]');
      out.alphaOff = alpha.disabled;
      return out;
    }));
    await page.waitForTimeout(550);
    Object.assign(r, await page.evaluate(() => {
      document.getElementById('note-text').textContent = 'test';
      document.getElementById('note').showModal();
      document.querySelector('.bchoice .fitem[data-slot="beta"]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      const out = { underDialog: !document.querySelector('.bchoice') || document.querySelector('.scard[data-slot="beta"] .spill').textContent === 'checking' };
      document.getElementById('note').close();
      return out;
    }));
    await page.keyboard.press('Escape');
    await choiceOpen(page, 'ccccccc');
    await page.waitForTimeout(550);
    Object.assign(r, await page.evaluate(() => {
      document.getElementById('note-text').textContent = 'test';
      document.getElementById('note').showModal();
      document.querySelector('.bchoice .fitem[data-slot="main"]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      const out = { mainUnderDialog: document.getElementById('slot-promote').open };
      document.getElementById('note').close();
      return out;
    }));
    expect(!r.main && !r.alpha && r.alphaOff && !r.underDialog && !r.mainUnderDialog, `presses around the rules: ${JSON.stringify(r)}`);
    await page.keyboard.press('Escape');
    await frames(page);
    await page.evaluate(() => { document.getElementById('note-text').textContent = 'test'; document.getElementById('note').showModal(); });
    await page.evaluate(() => document.querySelector('#dp-builds tr[data-build="aaaaaaa"] .bdep').click());
    const opened = !!(await page.$('.bchoice'));
    await page.evaluate(() => document.getElementById('note').close());
    expect(!opened, 'the choice opened under a dialog');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    expect(!FAKE.posts.some((p) => p.test === 'deployChoiceRefusesAround'), 'the test posted');
    return 'main and a current entry with disabled removed open nothing, a slot entry, main and a row button do nothing under a dialog';
  } finally {
    await context.close();
  }
}

async function deployChoiceInView(browser) {
  const out = [];
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  let o = await choicePage(browser, { me: 'github', disk: 'mixed' }, phone);
  try {
    const { page } = o;
    const pinned = async () => page.evaluate(() => {
      const pr = document.querySelector('#dp-builds').getBoundingClientRect();
      return [...document.querySelectorAll('#dp-builds .bdep')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= pr.left - 0.5 && r.right <= pr.right + 0.5; });
    });
    const wide = await page.$eval('#dp-builds', (p) => p.scrollWidth > p.clientWidth && p.getBoundingClientRect().right <= innerWidth);
    expect(wide, 'three machines do not make the builds table scroll sideways inside the screen at 390 px');
    expect(await pinned(), 'a row button is off the pane at scroll left 0');
    await page.$eval('#dp-builds', (p) => { p.scrollLeft = p.scrollWidth; });
    await frames(page);
    expect(await pinned(), 'a row button is off the table at the far right');
    await page.$eval('#dp-builds', (p) => { p.scrollLeft = 0; });
    out.push('the deploy column stays on screen at scroll left 0 and at the far right');
  } finally {
    await o.context.close();
  }
  o = await choicePage(browser, { me: 'github' }, { viewport: { width: 1280, height: 800 } });
  try {
    const { page } = o;
    const gap = await page.evaluate(() => { const pane = document.querySelector('.dpsec .pane:not([hidden])'); const b = document.querySelector('#dp-builds tr[data-build="ccccccc"] .bdep'); pane.scrollTop = 0; return pane.getBoundingClientRect().bottom - b.getBoundingClientRect().bottom; });
    await page.setViewportSize({ width: 1280, height: Math.round(800 - gap - 10) });
    await frames(page, 3);
    await page.waitForTimeout(600);
    const before = await page.evaluate(() => { const pane = document.querySelector('.dpsec .pane:not([hidden])'); const b = document.querySelector('#dp-builds tr[data-build="ccccccc"] .bdep'); return b.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom; });
    const cut = gap;
    expect(before > 0, `the button is not cut by the pane (${before} px, ${cut})`);
    await page.evaluate(() => document.querySelector('#dp-builds tr[data-build="ccccccc"] .bdep').click());
    await frames(page);
    const r = await page.evaluate(() => { const pane = document.querySelector('.dpsec .pane:not([hidden])'); const b = document.querySelector('#dp-builds tr[data-build="ccccccc"] .bdep'); return [!!document.querySelector('.bchoice'), b.getBoundingClientRect().bottom <= pane.getBoundingClientRect().bottom + 0.5]; });
    expect(!r[0] && r[1], `a cut button: ${JSON.stringify(r)}, want no choice and the button scrolled into view`);
    await choiceOpen(page, 'ccccccc');
    expect(!!(await page.$('.bchoice:popover-open')), 'the choice did not open once the button was in view');
    await page.keyboard.press('Escape');
    out.push('a button cut by the pane scrolls into view instead of opening');
    await choiceOpen(page, 'aaaaaaa');
    const bg = await page.evaluate(() => { const tr = document.querySelector('#dp-builds tr[data-build="aaaaaaa"]'); return [getComputedStyle(tr.querySelector('td.act')).backgroundColor, getComputedStyle(tr.cells[0]).backgroundColor]; });
    expect(bg[0] === bg[1], `the open highlighted row's action cell is ${bg[0]}, its other cells ${bg[1]}`);
    out.push('an open highlighted row is one colour');
  } finally {
    await o.context.close();
  }
  return out.join(', ');
}

const mainLine = (es) => { const m = es.find((e) => e.slot === 'main'); return `${m.shown} ${m.word}${m.off ? ' (off)' : ''}`; };
const mainSlot = (v) => (s) => ({ ...s, slots: s.slots.map((x) => (x.slot === 'main' ? { ...x, version: '', at: FAKE.at(30), ...v } : x)) });

async function deployChoiceMainStates(browser) {
  const out = [];
  const read = async (setup, build, slots) => {
    const o = await choicePage(browser, { me: 'github', ...setup });
    try {
      if (slots) {
        FAKE.setSlots(slots);
        await polls(o.page, '/api/monitor/slots', 1, 40000);
        await o.page.waitForTimeout(200);
      }
      await choiceOpen(o.page, build);
      const es = await choiceRead(o.page);
      const focus = await o.page.evaluate(() => document.activeElement.dataset.slot || '');
      return { line: mainLine(es), focus, es };
    } finally {
      await o.context.close();
    }
  };
  let r = await read({}, 'ccccccc');
  expect(r.line === 'v700 → v806 promote' && r.focus !== 'main', `a newer build: ${r.line}, focus on ${r.focus}`);
  r = await read({}, 'bbbbbbb');
  expect(r.line === 'v700 → v699 roll back', `an older build: ${r.line}`);
  out.push('promote, and roll back for an older version');
  r = await read({}, 'aaaaaaa');
  expect(r.line === 'v700 current (off)', `main on that version: ${r.line}`);
  r = await read({}, 'aaaaaaa', mainSlot({ version: 'v690' }));
  expect(/current \(off\)$/.test(r.line), `the build live on every machine: ${r.line}`);
  out.push('current when main runs it or the build is live everywhere');
  r = await read({ extraTags: [['v850', '9']] }, 'bbbbbbb', mainSlot({ version: '9999999' }));
  expect(r.line === 'v850 → v699 roll back', `main on a hash that names v850, row v699: ${r.line}`);
  out.push('roll back read from the release main shows, even when main is on a hash');
  r = await read({ disk: 'mixed' }, '1a2b3c4');
  expect(/no version for this build \(off\)$/.test(r.line), `no version: ${r.line}`);
  r = await read({ disk: 'mixed' }, 'ddddddd');
  expect(/several versions for this build \(off\)$/.test(r.line), `several versions: ${r.line}`);
  out.push('no version and several versions');
  r = await read({}, 'ccccccc', mainSlot({ running: true, asked: 'v690' }));
  expect(/promoting \(off\)$/.test(r.line), `main running: ${r.line}`);
  for (const [k, word] of [['timed_out', 'timed out'], ['lost_track', 'lost track'], ['failed', 'failed']]) {
    r = await read({}, 'ccccccc', mainSlot({ [k]: true }));
    expect(r.line.endsWith(` ${word}`), `main ${k}: ${r.line}`);
    r = await read({}, 'aaaaaaa', mainSlot({ [k]: true }));
    expect(r.line.endsWith('current (off)'), `main ${k} on the build live everywhere: ${r.line}`);
  }
  out.push('promoting when the server runs one, failed states stay pressable, but current wins on the live build');
  r = await read({}, 'ccccccc', mainSlot({ version: 'v853+abc1234' }));
  expect(r.line === 'v853+abc1234 → v806 roll back', `a hand-deploy name: ${r.line}`);
  r = await read({}, 'ccccccc', mainSlot({ version: '1234567' }));
  expect(/ → v806 replace$/.test(r.line), `main on a hash with no tag: ${r.line}`);
  const tint = await (async () => {
    const o = await choicePage(browser, { me: 'github' });
    try {
      FAKE.setSlots(mainSlot({ version: '1234567' }));
      await polls(o.page, '/api/monitor/slots', 1, 40000);
      await choiceOpen(o.page, 'ccccccc');
      return await o.page.$eval('.bchoice .fitem[data-slot="main"] .bword', (w) => w.className);
    } finally {
      await o.context.close();
    }
  })();
  expect(/\bwarn\b/.test(tint), `replace is drawn ${tint}`);
  out.push('roll back reads hand-deploy names, replace in warn when main has no number');
  const held = await choicePage(browser, { me: 'github' });
  try {
    const { page } = held;
    const promotes = [];
    const parked = [];
    let hold = false;
    await page.route(/\/api\/monitor\/deploys/, (route) => { if (hold) parked.push(route); else route.fallback(); });
    await page.route('**/api/monitor/slots/promote', (route) => { promotes.push(route.request().method()); hold = true; route.fulfill({ status: 200, json: { ok: true } }); });
    await page.waitForTimeout(600);
    await page.click('.scard[data-slot="main"]');
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    await page.evaluate(() => [...document.querySelectorAll('.spick-row')].find((x) => x.querySelector('.spick-rel').textContent === 'v806').click());
    await page.waitForSelector('#slot-promote[open]', { timeout: 5000 });
    await page.waitForTimeout(700);
    await page.click('#slot-promote-go');
    await page.waitForFunction(() => !document.getElementById('slot-promote').open, null, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('.scard[data-slot="main"] .spill').textContent === 'promoting', null, { timeout: 10000 });
    await choiceOpen(page, 'ccccccc');
    const es = await choiceRead(page);
    expect(/promoting \(off\)$/.test(mainLine(es)) && promotes.length === 1 && parked.length >= 1, `while this page's promote finishes: ${mainLine(es)}, ${promotes.length} answered in the browser, ${parked.length} reloads held`);
    expect(!FAKE.posts.some((p) => /\/slots\/promote$/.test(p.path)), 'a promote post reached the fake');
    expect(!aborted.some((a) => /promote/.test(a)), 'a promote request left for another host');
    await page.keyboard.press('Escape');
    out.push('promoting while this page holds a promote, whose one post was answered by the in-browser stub and never reached the fake');
  } finally {
    await held.context.close();
  }
  expect(!FAKE.posts.some((p) => p.test === 'deployChoiceMainStates'), 'the test reached the fake with a post');
  return out.join(', ');
}

async function deployChoiceMainKeys(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github' });
  try {
    const focused = () => page.evaluate(() => document.activeElement.dataset.slot || (document.activeElement.classList.contains('bchoice') ? 'menu' : ''));
    await choiceOpen(page, 'ccccccc');
    expect((await focused()) === 'alpha', `opens on ${await focused()}`);
    await page.keyboard.press('End');
    expect((await focused()) === 'charlie', `End lands on ${await focused()}`);
    await page.keyboard.press('ArrowDown');
    expect((await focused()) === 'charlie', `one ArrowDown past charlie lands on ${await focused()}`);
    await page.keyboard.press('ArrowDown');
    expect((await focused()) === 'main', `a second ArrowDown lands on ${await focused()}`);
    await page.keyboard.press('ArrowDown');
    expect((await focused()) === 'main', 'ArrowDown wrapped off main');
    await page.keyboard.press('ArrowUp');
    expect((await focused()) === 'charlie', `ArrowUp from main lands on ${await focused()}`);
    await page.keyboard.press('Home');
    await page.keyboard.press('End');
    expect((await focused()) === 'charlie', 'End reached main');
    await page.keyboard.press('Escape');
    await choiceOpen(page, 'ccccccc');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await frames(page);
    expect(!(await page.$('dialog[open]')), 'Enter on main inside 500 ms opened the confirm');
    await page.waitForTimeout(550);
    await page.keyboard.press('Enter');
    await page.waitForSelector('#slot-promote[open]', { timeout: 5000 });
    expect((await page.textContent('#slot-promote-title')) === 'promote v806', 'Enter on main opened the wrong confirm');
    await page.click('#slot-promote-no');
    await page.waitForFunction(() => !document.getElementById('slot-promote').open, null, { timeout: 5000 });
    await choiceOpen(page, 'ccccccc');
    await page.waitForTimeout(550);
    const dbl = await page.evaluate(() => {
      document.querySelector('.bchoice .fitem[data-slot="main"]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
      return !!document.querySelector('dialog[open]');
    });
    expect(!dbl, 'a double click on main opened the confirm');
    await page.keyboard.press('Escape');
    FAKE.setSlots(mainSlot({ version: 'v806' }));
    await choiceOpen(page, 'ccccccc');
    const node = await page.evaluateHandle(() => document.querySelector('.bchoice .fitem[data-slot="main"]'));
    await polls(page, '/api/monitor/slots', 1, 40000);
    await page.waitForTimeout(200);
    const after = await page.evaluate((n) => [n.isConnected, n.disabled, n.querySelector('.bword').textContent], node);
    expect(after[0] && after[1] && after[2] === 'current', `main moved to v806 under the open choice: ${JSON.stringify(after)}`);
    await page.keyboard.press('Escape');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    expect(!FAKE.posts.some((p) => p.test === 'deployChoiceMainKeys'), 'the test posted');
    return 'main is never focused on open, Home and End skip it, two arrows past the last slot reach it, Enter follows the arm and opens promote v806, a double click does nothing, a poll that puts main on v806 turns the same node current';
  } finally {
    await context.close();
  }
}

async function deployChoiceMainPhone(browser) {
  const out = [];
  for (const [width, height] of [[390, 844], [375, 548]]) {
    FAKE.reset({ me: 'github' });
    FAKE.setDeploys((d0) => { const d = tagged()(d0); return { ...d, log: { ...d.log, deploys: d.log.deploys.slice(0, 1), count: 1 } }; });
    const { context, page, errors } = await open(browser, '#tab=deploys&sub=builds', { viewport: { width, height }, hasTouch: true, isMobile: true });
    try {
      await page.waitForSelector('#dp-builds .bdep:not(:disabled)', { timeout: 20000 });
      await page.waitForFunction(() => !document.querySelector('header.top.wait'), null, { timeout: 5000 });
      await interceptSubmits(page);
      await page.waitForTimeout(700);
      const sel = '#dp-builds tr[data-build="ccccccc"] .bdep';
      await page.$eval(sel, (b) => b.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(300);
      for (let k = 0; k < 3 && !(await page.$('.bchoice:popover-open')); k += 1) {
        const b = await page.$eval(sel, (x) => { const r = x.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
        await page.touchscreen.tap(b[0], b[1]);
        await page.waitForTimeout(650);
      }
      await page.waitForSelector('.bchoice:popover-open', { timeout: 5000 });
      const g = await page.evaluate((s) => {
        const menu = document.querySelector('.bchoice');
        const bad = [];
        const items = [...menu.querySelectorAll('.fitem')];
        const main = items.find((b) => b.dataset.slot === 'main');
        if (main.disabled) bad.push(`main is disabled: ${main.textContent}`);
        const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const mr = menu.getBoundingClientRect();
        if (mr.left < 0 || mr.right > innerWidth || mr.top < 0 || mr.bottom > innerHeight) bad.push('the choice leaves the screen');
        if (meet(mr, document.querySelector(s).getBoundingClientRect())) bad.push('the choice covers its button');
        for (const e of [document.querySelector(s), ...items]) {
          const r = e.getBoundingClientRect();
          if (e !== document.querySelector(s) && r.height < 44) bad.push(`${e.dataset.slot} is ${r.height} high`);
          for (let x = r.left - 24; x <= r.right + 24; x += 4) for (let y = r.top - 24; y <= r.bottom + 24; y += 4) {
            if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
            const t = document.elementFromPoint(x, y);
            const own = t && (t === e || e.contains(t));
            const inside = x >= r.left && x < r.right && y >= r.top && y < r.bottom;
            if (own && !inside) { bad.push(`${e.dataset.slot || 'button'} takes a tap ${Math.round(x - r.left)},${Math.round(y - r.top)} outside its box`); x = 1e9; break; }
          }
        }
        const r = main.getBoundingClientRect();
        return { bad, x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, sel);
      expect(!g.bad.length, `${width}x${height}: ${g.bad.join(' | ')}`);
      await page.touchscreen.tap(g.x, g.y);
      await page.waitForSelector('#slot-promote[open]', { timeout: 5000 });
      const t0 = await page.evaluate(() => performance.now());
      expect((await page.textContent('#slot-promote-title')) === 'promote v806', `${width}x${height}: main opened ${await page.textContent('#slot-promote-title')}`);
      const under = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? (e.id || (e.tagName === 'LABEL' || e.closest('label') ? 'LABEL' : e.className || e.tagName)) : ''; }, [g.x, g.y]);
      expect(!['slot-promote-go', 'slot-promote-voice', 'slot-promote-no'].includes(under) && under !== 'LABEL', `${width}x${height}: the tap on main lies on ${under} of the sheet`);
      await since(page, t0, 600);
      await page.touchscreen.tap(g.x, g.y);
      await since(page, t0, 1200);
      await page.touchscreen.tap(g.x, g.y);
      await page.waitForTimeout(300);
      const sent = await subs(page);
      expect(!sent.length, `${width}x${height}: taps on the spot that opened the confirm (${under}) submitted ${sent.join(',')}`);
      const still = await page.evaluate(() => document.getElementById('slot-promote').open);
      if (still) await page.click('#slot-promote-no');
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${width}x${height}: main enabled, no hidden tap area, promote v806 opens, repeat taps at 600 and 1200 ms on ${under} send nothing`);
    } finally {
      await context.close();
    }
  }
  expect(!FAKE.posts.some((p) => /\/slots\/(deploy|promote)$/.test(p.path) && p.test === 'deployChoiceMainPhone'), 'the phone test posted');
  return out.join('; ');
}

async function deployChoiceMainHeldArrow(browser) {
  const out = [];
  const focused = (page) => page.evaluate(() => document.activeElement.dataset.slot || (document.activeElement.classList.contains('bchoice') ? 'menu' : ''));
  const hold = async (page, key, n) => {
    for (let k = 0; k < n; k += 1) await page.keyboard.down(key);
    await page.keyboard.up(key);
  };
  let o = await choicePage(browser, { me: 'github' });
  try {
    const { page } = o;
    await choiceOpen(page, 'ccccccc');
    await hold(page, 'ArrowDown', 8);
    expect((await focused(page)) === 'charlie', `held ArrowDown below lands on ${await focused(page)}, want charlie`);
    await page.keyboard.press('ArrowDown');
    expect((await focused(page)) === 'charlie', `one press after the hold lands on ${await focused(page)}`);
    await page.keyboard.press('ArrowDown');
    expect((await focused(page)) === 'main', `two separate presses land on ${await focused(page)}, want main`);
    out.push('opened below, a held ArrowDown stops at charlie and two presses reach main');
  } finally {
    await o.context.close();
  }
  o = await choicePage(browser, { me: 'github' }, { viewport: { width: 1280, height: 420 } });
  try {
    const { page } = o;
    await page.$eval('.dpsec .pane:not([hidden])', (p) => { p.scrollTop = p.scrollHeight; });
    await frames(page);
    await choiceOpen(page, 'ccccccc');
    const above = await page.evaluate(() => document.querySelector('.bchoice').firstElementChild.dataset.slot === 'main');
    expect(above, 'the choice did not open above');
    await hold(page, 'ArrowUp', 8);
    expect((await focused(page)) === 'charlie', `held ArrowUp above lands on ${await focused(page)}, want charlie`);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    expect((await focused(page)) === 'main', `two separate presses above land on ${await focused(page)}, want main`);
    out.push('opened above, a held ArrowUp stops at charlie and two presses reach main');
  } finally {
    await o.context.close();
  }
  return out.join(', ');
}

async function deployChoiceMainEdge(browser) {
  const out = [];
  const focused = (page) => page.evaluate(() => document.activeElement.dataset.slot || (document.activeElement.classList.contains('bchoice') ? 'menu' : ''));
  const busy = (names) => (s) => ({ ...s, slots: s.slots.map((x) => (names.includes(x.slot) ? { ...x, version: '', running: true, asked: 'v690', at: FAKE.at(30) } : x)) });
  let o = await choicePage(browser, { me: 'github' });
  try {
    const { page } = o;
    FAKE.setSlots(busy(['alpha']));
    await polls(page, '/api/monitor/slots', 1, 40000);
    await choiceOpen(page, 'ccccccc');
    const states = choiceText(await choiceRead(page));
    expect(/^alpha v806 deploying \(off\) \/ beta v806 current \(off\) \/ charlie v806 deploy \/ main v806 promote$/.test(states), `the row reads ${states}, want only charlie open: alpha running, beta already on v698 whose commit is ccccccc`);
    expect((await focused(page)) === 'charlie', `with one slot open, focus starts on ${await focused(page)}`);
    for (const k of ['ArrowDown', 'ArrowUp', 'ArrowDown']) await page.keyboard.press(k);
    expect((await focused(page)) === 'charlie', `Down, Up, Down lands on ${await focused(page)}`);
    await page.keyboard.press('ArrowDown');
    expect((await focused(page)) === 'main', `a second Down right after lands on ${await focused(page)}`);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(1600);
    await page.keyboard.press('ArrowDown');
    expect((await focused(page)) === 'charlie', `a second Down after 1.6 s lands on ${await focused(page)}`);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    expect((await focused(page)) === 'charlie', `an arm cleared by Home still crossed: ${await focused(page)}`);
    out.push('with one slot open, Down Up Down, a late second Down and an arm cleared by another key all stay on charlie');
    await page.keyboard.press('Escape');
    FAKE.setSlots(busy(['alpha', 'charlie']));
    await polls(page, '/api/monitor/slots', 1, 40000);
    await choiceOpen(page, 'ccccccc');
    const none = choiceText(await choiceRead(page));
    expect(/^alpha v806 deploying \(off\) \/ beta v806 current \(off\) \/ charlie v806 deploying \(off\) \/ main v806 promote$/.test(none), `the row reads ${none}, want no slot open`);
    expect((await focused(page)) === 'menu', `with no slot open, focus starts on ${await focused(page)}`);
    for (let k = 0; k < 6; k += 1) await page.keyboard.down('ArrowDown');
    await page.keyboard.up('ArrowDown');
    expect((await focused(page)) === 'menu', `a held Down from the menu lands on ${await focused(page)}`);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    expect((await focused(page)) === 'main', `two presses from the menu land on ${await focused(page)}`);
    out.push('from the menu a held Down never reaches main, two presses do');
    await page.keyboard.press('Escape');
  } finally {
    await o.context.close();
  }
  return out.join(', ');
}

async function deployChoiceMainPhoneWalk(browser) {
  const out = [];
  for (const [width, height, high] of [[390, 844], [375, 548], [500, 548], [500, 667], [750, 800], [768, 1024], [900, 700], [375, 548, true], [500, 548, true], [500, 667, true]]) {
    FAKE.reset({ me: 'github' });
    FAKE.setDeploys((d0) => { const d = tagged()(d0); return { ...d, machines: d.machines.map((m, i) => (i === 0 ? { ...m, pages: { ...m.pages, releases: [...m.pages.releases, ...Array.from({ length: 16 }, (_, k) => ({ seq: -1 - k, build: `e${k.toString(16)}`.padEnd(7, '0'), published_at: FAKE.at(86400 * (2 + k)), listed: 30, present: 30, bytes: 1000, new_files: 1, new_bytes: 10, current: false }))] } } : m)) }; });
    const { context, page, errors } = await open(browser, '#tab=deploys&sub=builds', { viewport: { width, height }, hasTouch: true, isMobile: width < 768 });
    try {
      await page.waitForSelector('#dp-builds .bdep:not(:disabled)', { timeout: 20000 });
      await page.waitForFunction(() => !document.querySelector('header.top.wait'), null, { timeout: 5000 });
      if (high) await page.addStyleTag({ content: '.dpsec .slot-strip { display: none !important; }' });
      await page.waitForTimeout(700);
      const sel = '#dp-builds tr[data-build="ccccccc"] .bdep';
      const openAt = async (top) => {
        await page.evaluate(([s, t]) => {
          const pane = document.querySelector('.dpsec .pane:not([hidden])');
          pane.scrollTop += document.querySelector(s).getBoundingClientRect().top - t;
        }, [sel, top]);
        await frames(page, 3);
        return page.evaluate((s) => {
          const pane = document.querySelector('.dpsec .pane:not([hidden])');
          const b = document.querySelector(s);
          const r = b.getBoundingClientRect(), pr = pane.getBoundingClientRect();
          if (r.top < pr.top || r.bottom > Math.min(pr.bottom, innerHeight)) return null;
          b.click();
          return Math.round(r.bottom);
        }, sel);
      };
      const sheet = await (async () => {
        const at = await openAt(await page.$eval('.dpsec .pane:not([hidden])', (x) => x.getBoundingClientRect().top + 8));
        await page.waitForSelector('.bchoice:popover-open', { timeout: 5000 });
        await page.waitForTimeout(550);
        await page.evaluate(() => document.querySelector('.bchoice .fitem[data-slot="main"]').click());
        await page.waitForSelector('#slot-promote[open]', { timeout: 5000 });
        const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
        const got = await page.evaluate(() => { const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }; return { go: R(document.getElementById('slot-promote-go')), label: R(document.querySelector('#slot-promote label')), top: document.getElementById('slot-promote').getBoundingClientRect().top }; });
        await page.click('#slot-promote-no');
        await page.waitForFunction(() => !document.getElementById('slot-promote').open, null, { timeout: 5000 });
        return { ...got, at, box };
      })();
      const bad = [];
      let tried = 0, opened = 0;
      for (let top = 0; top <= height; top += 16) {
        await page.waitForTimeout(80);
        const b = await openAt(top);
        if (b === null) continue;
        tried += 1;
        await page.waitForTimeout(120);
        const m = await page.evaluate(() => { const e = document.querySelector('.bchoice:popover-open .fitem[data-slot="main"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, off: e.disabled }; });
        if (!m) { bad.push(`button bottom ${b}: the choice did not open`); continue; }
        opened += 1;
        const still = await page.evaluate((q) => { const x = document.querySelector(q).getBoundingClientRect(); const p = document.querySelector('.dpsec .pane:not([hidden])').getBoundingClientRect(); return x.top >= p.top - 0.5 && x.bottom <= Math.min(p.bottom, innerHeight) + 0.5; }, sel);
        if (!still) bad.push(`button bottom ${b}: the row left the pane`);
        const pts = [[(m.l + m.r) / 2, (m.t + m.b) / 2], [m.l + 1, m.t + 1], [m.r - 1, m.t + 1], [m.l + 1, m.b - 1], [m.r - 1, m.b - 1]];
        const inside = (q, [x, y]) => x >= q.l && x <= q.r && y >= q.t && y <= q.b;
        for (const pt of pts) {
          if (inside(sheet.go, pt)) { bad.push(`button bottom ${b}: main ${pt.map(Math.round)} on send`); break; }
          if (inside(sheet.label, pt)) { bad.push(`button bottom ${b}: main ${pt.map(Math.round)} on include voice`); break; }
        }
        await page.keyboard.press('Escape');
        await frames(page);
      }
      expect(tried >= 4 && opened === tried, `${width}x${height}${high ? ' high' : ''}: ${opened} of ${tried} positions opened`);
      expect(!bad.length, `${width}x${height}${high ? ' high' : ''}: ${bad.slice(0, 4).join(' | ')}`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${width}x${height}${high ? ' with the pane high' : ''}: ${opened} of ${tried} row positions opened, main never on send or include voice (sheet top ${Math.round(sheet.top)})`);
    } finally {
      await context.close();
    }
  }
  expect(!FAKE.posts.some((p) => /\/slots\/(deploy|promote)$/.test(p.path) && p.test === 'deployChoiceMainPhoneWalk'), 'the walk posted');
  return out.join('; ');
}

async function deployChoicePressComparesDrawn(browser) {
  const { context, page, errors } = await choicePage(browser, { me: 'github' });
  try {
    const out = [];
    for (const [slot, field, fake] of [['main', '.bver', 'v845 → v806'], ['main', '.bword', 'promote '], ['alpha', '.bver', 'v698 → v806'], ['charlie', '.bword', 'deploy ']]) {
      await choiceOpen(page, 'ccccccc');
      await page.waitForTimeout(550);
      const r = await page.evaluate(([sl, f, v]) => {
        const b = document.querySelector(`.bchoice .fitem[data-slot="${sl}"]`);
        const was = b.querySelector(f).textContent;
        b.querySelector(f).textContent = v;
        b.click();
        const opened = [...document.querySelectorAll('dialog[open]')].map((d) => d.id).join(',');
        const back = b.querySelector(f).textContent;
        b.click();
        return { opened, again: [...document.querySelectorAll('dialog[open]')].map((d) => d.id).join(','), restored: back === was };
      }, [slot, field, fake]);
      expect(!r.opened && !r.again && r.restored, `${slot} ${field} drawn as "${fake}": ${JSON.stringify(r)}`);
      await page.keyboard.press('Escape');
      out.push(`${slot} ${field}`);
    }
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    expect(!FAKE.posts.some((p) => p.test === 'deployChoicePressComparesDrawn'), 'the test posted');
    return `a press refuses, redraws and re-arms when the drawn ${out.join(', ')} differ from live`;
  } finally {
    await context.close();
  }
}

function fakeRuns({ hold = 1500 } = {}) {
  const run = { going: '', asked: '', on: {}, events: [], id: 100, posts: [], ends: [], hold };
  const event = (slot, version, op, status, error = '') => run.events.unshift({ id: (run.id += 1), op, slot, version, services: [], by: 'gh:pl-gh', at: new Date().toISOString(), status, error, duration_ms: 1000 });
  FAKE.setSlots((s) => ({
    ...s,
    slots: s.slots.map((x) => (run.going === x.slot ? { ...x, version: '', running: true, asked: run.asked, at: new Date().toISOString() } : run.on[x.slot] ? { ...x, version: run.on[x.slot], at: new Date().toISOString() } : x)),
    events: [...run.events, ...s.events],
  }));
  run.start = (slot, version, op = 'slot') => { run.going = slot; run.asked = version; event(slot, version, op, 'started'); };
  run.end = (status = 'ok', error = '') => {
    const slot = run.going;
    if (status === 'ok') run.on[slot] = run.asked;
    event(slot, run.asked, slot === 'main' ? 'promote' : 'slot', status, error);
    run.going = '';
  };
  run.busy = (slot, version) => event(slot, version, 'slot', 'busy', 'runner is busy with an earlier run');
  run.answer = async (path, sent) => {
    const slot = path.endsWith('promote') ? 'main' : sent.slot;
    run.start(slot, sent.version, slot === 'main' ? 'promote' : 'slot');
    await new Promise((ok) => { run.finish = ok; if (run.hold) setTimeout(ok, run.hold); });
    if (run.going) run.end();
    return [200, { ok: true, slot, version: sent.version }];
  };
  FAKE.setPost((path, sent) => { run.posts.push([path.split('/').pop(), sent.slot || 'main', sent.version, sent.voice]); return run.answer(path, sent); });
  return run;
}

const card = (page, slot) => page.evaluate((s) => {
  const c = document.querySelector(`.scard[data-slot="${s}"]`);
  const t = c.querySelector('.s-follow');
  return { word: c.querySelector('.spill').textContent, rel: c.querySelector('.s-rel').textContent, line: c.querySelector('.s-meta').textContent, tag: t ? t.textContent : '', h: Math.round(c.getBoundingClientRect().height) };
}, slot);
const cardSays = (page, slot, word, ms = 15000) => page.waitForFunction(([s, w]) => { const c = document.querySelector(`.scard[data-slot="${s}"] .spill`); return c && c.textContent === w; }, [slot, word], { timeout: ms });
const saysText = (page) => page.evaluate(() => [...document.querySelectorAll('#says .say')].map((b) => [...b.querySelectorAll('b, span')].map((x) => x.textContent).join(' / ')));
const saysNow = (page, text, ms = 20000) => page.waitForFunction((t) => [...document.querySelectorAll('#says .say')].some((b) => [...b.querySelectorAll('b, span')].map((x) => x.textContent).join(' / ') === t), text, { timeout: ms }).catch(async () => { throw new Error(`no note "${text}", there is "${(await saysText(page)).join('" and "')}"`); });

const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

async function askRun(page, slot, version) {
  await page.click(`.scard[data-slot="${slot}"]`);
  await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
  if (slot !== 'main') {
    await page.waitForTimeout(650);
    return;
  }
  await page.evaluate((v) => [...document.querySelectorAll('.spick-row')].find((r) => r.querySelector('.spick-rel').textContent === v).click(), version);
  await page.waitForSelector('#slot-promote[open]', { timeout: 5000 });
  await page.waitForTimeout(650);
}

const rowOf = (version) => `.spick-row:has(.spick-rel:text-is("${version}"))`;

async function pressRun(page, slot, version, name = '') {
  await askRun(page, slot, version);
  if (name) await shot(page, name);
  await page.click(rowOf(version));
  return page.evaluate((s) => ({ open: !!document.querySelector('dialog[open], .spick'), word: document.querySelector(`.scard[data-slot="${s}"] .spill`).textContent, focus: document.activeElement.dataset.slot || '' }), slot);
}

async function deployRunsBehind(browser) {
  const out = [];
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    FAKE.reset({ clock: 'live', baseNow: true });
    const run = fakeRuns({ hold: 0 });
    const { context, page, errors } = await open(browser, '#tab=deploys', { viewport: { width, height }, ...(width < 721 ? { hasTouch: true, isMobile: true } : {}) });
    try {
      await page.waitForSelector('.scard[data-slot="alpha"]', { timeout: 20000 });
      await polls(page, '/api/monitor/slots', 1);
      const before = await card(page, 'alpha');
      FAKE.delay('/api/monitor/slots', 900);
      const pressed = await pressRun(page, 'alpha', 'v824', `picker-${width}`);
      expect(!pressed.open && pressed.word === 'checking' && pressed.focus === 'alpha', `${width}: right after the press ${JSON.stringify(pressed)}`);
      const checking = await card(page, 'alpha');
      expect(checking.rel === before.rel && checking.line === 'v824 is next' && checking.h === before.h, `${width}: while checking ${JSON.stringify(checking)}, before ${JSON.stringify(before)}`);
      await shot(page, `checking-${width}`);
      await cardSays(page, 'alpha', 'deploying');
      FAKE.delay('/api/monitor/slots', 0);
      const going = await card(page, 'alpha');
      expect(going.rel === before.rel && going.line === 'v824 in progress' && going.h === before.h, `${width}: while deploying ${JSON.stringify(going)}`);
      await shot(page, `deploying-${width}`);
      expect(!(await page.evaluate(() => document.querySelector('dialog[open]'))), `${width}: a dialog stands in front of the page`);
      await page.click('.scard[data-slot="alpha"]');
      await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
      const rows = await page.evaluate(() => [...document.querySelectorAll('.spick-row')].map((r) => `${r.querySelector('.spick-rel').textContent} ${r.querySelector('.spick-btn').textContent}${r.disabled ? ' off' : ''}`));
      expect(rows[1] === 'v824 deploying off' && rows.every((r) => r.endsWith(' off')), `${width}: alpha's own list reads ${rows.join(', ')}`);
      await page.keyboard.press('Escape');
      await page.click('table.dps tr.pick >> nth=1');
      await page.waitForSelector('.drawer.on', { timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.drawer.on'), null, { timeout: 5000 });
      const second = await pressRun(page, 'charlie', 'v823');
      expect(!second.open, `${width}: something stayed open after the second press`);
      await saysNow(page, 'charlie waits for alpha / keep this page open');
      expect((await card(page, 'charlie')).word === 'waiting' && run.posts.length === 1, `${width}: charlie ${JSON.stringify(await card(page, 'charlie'))} with ${run.posts.length} posts`);
      await shot(page, `waiting-${width}`);
      run.finish();
      await saysNow(page, 'alpha is on v824');
      const done = await card(page, 'alpha');
      expect(done.rel === 'v824' && done.word !== 'deploying' && done.h === before.h, `${width}: after it ${JSON.stringify(done)}`);
      const box = await page.evaluate(() => { const r = document.querySelector('#says').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth; });
      expect(box, `${width}: the note runs off the screen`);
      await shot(page, `ended-${width}`);
      await cardSays(page, 'charlie', 'deploying');
      for (let i = 0; i < 100 && run.going !== 'charlie'; i += 1) await page.waitForTimeout(100);
      expect(run.going === 'charlie', `${width}: charlie was never sent`);
      run.finish();
      await saysNow(page, 'charlie is on v823');
      expect(JSON.stringify(run.posts) === JSON.stringify([['deploy', 'alpha', 'v824', undefined], ['deploy', 'charlie', 'v823', undefined]]), `${width}: posted ${JSON.stringify(run.posts)}`);
      await page.waitForFunction(() => !document.querySelector('#says .say'), null, { timeout: 15000 });
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${width}: one press deploys, alpha checks then deploys, the list, a row and a second slot work meanwhile, the second waits its turn, both end in a note that leaves`);
    } finally {
      await context.close();
    }
  }
  return out.join('; ');
}

async function deployFailsInWords(browser) {
  FAKE.reset({ clock: 'live', baseNow: true });
  const run = fakeRuns({ hold: 300 });
  const { context, page, errors } = await open(browser, '#tab=deploys');
  const good = run.answer;
  try {
    await page.waitForSelector('.scard[data-slot="alpha"]', { timeout: 20000 });
    await polls(page, '/api/monitor/slots', 1);
    run.answer = async (path, sent) => { run.start(sent.slot, sent.version); run.end('error', 'no space left'); return [503, { error: 'no space left' }]; };
    await pressRun(page, 'alpha', 'v824');
    await saysNow(page, 'v824 did not reach alpha / no space left');
    let c = await card(page, 'alpha');
    expect(c.rel === 'v699' && c.tag === 'v824 failed', `after a failure ${JSON.stringify(c)}`);
    await shot(page, 'failed-1280');
    await page.waitForTimeout(9500);
    expect((await saysText(page)).length === 1, 'the failure note left by itself');
    await page.click('#says .say .x');
    expect(!(await saysText(page)).length, 'the close button left the note');
    await page.reload();
    await page.waitForFunction(() => { const t = document.querySelector('.scard[data-slot="alpha"] .s-follow'); return t && t.textContent === 'v824 failed'; }, null, { timeout: 20000 });
    run.answer = async (path, sent) => { run.busy(sent.slot, sent.version); return [423, { error: 'runner is busy with an earlier run' }]; };
    await pressRun(page, 'alpha', 'v823');
    await saysNow(page, 'v823 did not reach alpha / another deploy is running, try again');
    c = await card(page, 'alpha');
    expect(c.tag === 'v823 failed', `after a refusal ${JSON.stringify(c)}`);
    run.answer = async () => [400, { error: 'version is not released' }];
    await pressRun(page, 'charlie', 'v823');
    await saysNow(page, 'v823 did not reach charlie / version is not released');
    expect((await card(page, 'charlie')).tag === 'v823 failed', 'a refusal the server does not record leaves no mark');
    run.answer = async () => [504, { error: 'timed out, may still finish' }];
    await pressRun(page, 'beta', 'v823');
    await saysNow(page, 'beta timed out, v823 may still finish');
    run.answer = good;
    await pressRun(page, 'alpha', 'v824');
    await cardSays(page, 'alpha', 'deploying');
    expect(!(await card(page, 'alpha')).tag, 'the failed mark stays through the next deploy');
    await saysNow(page, 'alpha is on v824');
    c = await card(page, 'alpha');
    expect(c.rel === 'v824' && !c.tag, `after the next deploy ${JSON.stringify(c)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a failure, a refusal and a timeout say so and stay until closed, the slot keeps its failed mark over a reload and loses it with the next deploy';
  } finally {
    await context.close();
  }
}

async function deployOutlivesTheLine(browser) {
  FAKE.reset({ clock: 'live', baseNow: true });
  const run = fakeRuns();
  const { context, page, errors } = await open(browser, '#tab=deploys');
  const asked = [];
  page.on('request', (q) => { if (/\/slots\/(deploy|promote)$/.test(q.url())) asked.push(q.postData()); });
  try {
    await page.waitForSelector('.scard[data-slot="alpha"]', { timeout: 20000 });
    await polls(page, '/api/monitor/slots', 1);
    run.answer = async (path, sent) => { run.start(sent.slot, sent.version); return null; };
    await pressRun(page, 'alpha', 'v824');
    await cardSays(page, 'alpha', 'deploying');
    FAKE.setBuild('nextbuild');
    await page.evaluate(() => { window.__same = true; });
    await page.waitForTimeout(7000);
    expect((await card(page, 'alpha')).word === 'deploying' && !(await saysText(page)).length, `a dropped line ended the watch: ${(await saysText(page)).join()}`);
    expect(await page.evaluate(() => window.__same === true), 'a new stats build reloaded the page in the middle of a deploy');
    FAKE.setBuild('fakebuild');
    run.end();
    await saysNow(page, 'alpha is on v824');
    run.answer = async (path, sent) => { run.start(sent.slot, sent.version); return [524, '<html>timeout</html>']; };
    await pressRun(page, 'alpha', 'v823');
    await cardSays(page, 'alpha', 'deploying');
    await page.waitForTimeout(3500);
    await page.reload();
    await cardSays(page, 'alpha', 'deploying', 20000);
    await page.click('.scard[data-slot="alpha"]');
    await page.waitForSelector('.spick:popover-open', { timeout: 5000 });
    expect(await page.evaluate(() => [...document.querySelectorAll('.spick-row')].every((r) => r.disabled)), 'after a reload the running slot can be sent again');
    await page.keyboard.press('Escape');
    run.end();
    await page.waitForFunction(() => document.querySelector('.scard[data-slot="alpha"] .s-rel').textContent === 'v823', null, { timeout: 12000 });
    run.answer = async () => null;
    await pressRun(page, 'charlie', 'v824');
    await saysNow(page, 'v824 did not reach charlie / it never started, try again', 30000);
    expect(asked.length === 3, `the page asked ${asked.length} times, want 3: ${asked.join(' ')}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a dropped line and a proxy timeout keep the slot on deploying until the server ends it, a reload shows it too, a new stats build waits, one that never started says so, and the page asks once for each' + ` (${asked.length} asked, ${run.posts.length} arrived)`;
  } finally {
    await context.close();
  }
}

async function deployNoteFollowsTheRecord(browser) {
  FAKE.reset({ clock: 'live', baseNow: true });
  const run = fakeRuns({ hold: 0 });
  const { context, page, errors } = await open(browser, '#tab=deploys');
  const asked = [];
  page.on('request', (q) => { if (/\/slots\/(deploy|promote)$/.test(q.url())) asked.push(q.postData()); });
  const going = async () => {
    for (let i = 0; i < 100 && !(run.going === 'alpha' && run.asked === 'v824'); i += 1) await page.waitForTimeout(100);
    expect(run.going === 'alpha' && run.asked === 'v824', 'the deploy never arrived');
    await page.waitForTimeout(300);
  };
  const spoken = () => page.evaluate(() => window.__spoken);
  const movedOn = 'v824 reached alpha, then alpha moved on';
  const follows = async (what) => {
    await saysNow(page, movedOn);
    const c = await card(page, 'alpha');
    expect(c.word === 'deploying' && c.line === 'v823 in progress', `${what}: the box reads ${JSON.stringify(c)}`);
    expect(!(await spoken()).includes('alpha is on v824'), `${what}: the page said ${(await spoken()).join(' and ')}`);
    run.end();
    await page.waitForFunction(() => document.querySelector('.scard[data-slot="alpha"] .s-rel').textContent === 'v823', null, { timeout: 15000 });
  };
  try {
    await page.waitForSelector('.scard[data-slot="alpha"]', { timeout: 20000 });
    await polls(page, '/api/monitor/slots', 1);
    await page.evaluate(() => {
      window.__spoken = [];
      new MutationObserver(() => { for (const b of document.querySelectorAll('#says .say b')) window.__spoken.push(b.textContent); }).observe(document.getElementById('says'), { childList: true, subtree: true, characterData: true });
    });
    run.answer = async (path, sent) => {
      run.start(sent.slot, sent.version);
      await new Promise((ok) => { run.finish = ok; });
      run.end();
      run.start('alpha', 'v823');
      return [200, { ok: true, slot: sent.slot, version: sent.version }];
    };
    await pressRun(page, 'alpha', 'v824');
    await cardSays(page, 'alpha', 'deploying');
    await going();
    run.finish();
    await follows('an answer');
    run.answer = async (path, sent) => { run.start(sent.slot, sent.version); return null; };
    await pressRun(page, 'alpha', 'v824');
    await cardSays(page, 'alpha', 'deploying');
    await going();
    run.end();
    run.start('alpha', 'v823');
    await follows('a dropped line');
    run.answer = async (path, sent) => {
      run.start(sent.slot, sent.version);
      await new Promise((ok) => { run.finish = ok; });
      run.end();
      run.going = 'alpha';
      return [200, { ok: true, slot: sent.slot, version: sent.version }];
    };
    await pressRun(page, 'alpha', 'v824');
    await cardSays(page, 'alpha', 'deploying');
    await going();
    const reads = polls(page, '/api/monitor/slots', 2);
    run.finish();
    await reads;
    await page.waitForTimeout(300);
    expect(!(await saysText(page)).length, `a record read just before the end gave "${(await saysText(page)).join()}"`);
    run.going = '';
    await saysNow(page, 'alpha is on v824');
    await page.hover('#says .say');
    run.start('alpha', 'v823');
    await saysNow(page, movedOn, 45000);
    expect((await saysText(page)).length === 1, `there are ${(await saysText(page)).length} notes`);
    run.end();
    await page.waitForFunction(() => document.querySelector('.scard[data-slot="alpha"] .s-rel').textContent === 'v823', null, { timeout: 45000 });
    expect((await saysText(page)).join() === movedOn, `the note changed again to "${(await saysText(page)).join()}"`);
    expect(asked.length === 3, `the page asked ${asked.length} times, want 3: ${asked.join(' ')}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'an answer and a dropped line both say the slot moved on while the box shows the later run, a torn read says nothing, and a note that stops being true is replaced once';
  } finally {
    await context.close();
  }
}

async function promoteRunsBehind(browser) {
  FAKE.reset({ clock: 'live', baseNow: true });
  const run = fakeRuns({ hold: 0 });
  const { context, page, errors } = await open(browser, '#tab=deploys');
  try {
    await page.waitForSelector('.scard[data-slot="main"]', { timeout: 20000 });
    await polls(page, '/api/monitor/slots', 1);
    await askRun(page, 'main', 'v824');
    await page.click('#slot-promote label');
    await page.click('#slot-promote-go');
    const now = await page.evaluate(() => [document.getElementById('slot-promote').open, document.querySelector('.scard[data-slot="main"] .spill').textContent]);
    expect(!now[0] && ['checking', 'promoting'].includes(now[1]), `right after the press ${now.join()}`);
    await cardSays(page, 'main', 'promoting');
    await shot(page, 'promoting-1280');
    for (let i = 0; i < 100 && run.going !== 'main'; i += 1) await page.waitForTimeout(100);
    expect(run.going === 'main', 'main was never sent');
    run.finish();
    await saysNow(page, 'main is on v824');
    expect((await card(page, 'main')).rel === 'v824', 'main does not show v824');
    expect(JSON.stringify(run.posts) === JSON.stringify([['promote', 'main', 'v824', true]]), `posted ${JSON.stringify(run.posts)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'one press shuts the question, main says promoting, voice goes along, one post, and a note ends it';
  } finally {
    await context.close();
  }
}

async function deployPressGuards(browser) {
  FAKE.reset({ clock: 'live', baseNow: true });
  const run = fakeRuns({ hold: 2500 });
  const { context, page, errors } = await open(browser, '#tab=deploys');
  try {
    await page.waitForSelector('.scard[data-slot="alpha"]', { timeout: 20000 });
    await polls(page, '/api/monitor/slots', 1);
    await askRun(page, 'alpha', 'v824');
    const at = await page.evaluate(() => { const r = [...document.querySelectorAll('.spick-row')].find((x) => x.querySelector('.spick-rel').textContent === 'v824').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const hash = await page.evaluate(() => location.hash);
    await page.mouse.dblclick(at.x, at.y);
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => [location.hash, !!document.querySelector('.spick, .bchoice, dialog[open]')]);
    expect(after[0] === hash && !after[1], `the second click of a double click hit the page behind: ${after.join()}`);
    await cardSays(page, 'alpha', 'deploying');
    await saysNow(page, 'alpha is on v824');
    expect(run.posts.length === 1, `a double click posted ${run.posts.length}`);
    await askRun(page, 'charlie', 'v823');
    await page.focus(rowOf('v823'));
    await page.keyboard.down('Enter');
    for (let i = 0; i < 4; i += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    const held = await page.evaluate(() => [!!document.querySelector('.spick, dialog[open]'), document.activeElement.dataset.slot || '']);
    expect(!held[0] && held[1] === 'charlie', `a held Enter left ${held.join()}`);
    await saysNow(page, 'charlie is on v823');
    expect(run.posts.length === 2, `a held Enter posted ${run.posts.length - 1}`);
    await askRun(page, 'beta', 'v824');
    await page.route('**/api/monitor/slots', (route) => route.fulfill({ status: 500, json: { error: 'down' } }));
    await page.click(rowOf('v824'));
    await saysNow(page, 'v824 did not reach beta / could not check beta, try again');
    expect((await card(page, 'beta')).tag === 'v824 failed' && run.posts.length === 2, `an unchecked slot was sent: ${JSON.stringify(run.posts)}`);
    await page.unroute('**/api/monitor/slots');
    await polls(page, '/api/monitor/slots', 1, 40000);
    const box = await page.evaluate(() => { const q = document.querySelector('.scard[data-slot="beta"]').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.bottom - 6 }; });
    await page.mouse.dblclick(box.x, box.y);
    await page.waitForTimeout(700);
    expect(run.posts.length === 2, 'a double click on the box deployed');
    if (await page.$('.spick')) await page.keyboard.press('Escape');
    await askRun(page, 'beta');
    await page.evaluate(() => {
      const list = document.querySelector('.spick-list');
      new MutationObserver((_, seen) => {
        if (list.querySelector('.spick-rel').textContent !== 'v826') return;
        seen.disconnect();
        list.querySelector('.spick-row:not(:disabled)').click();
        window.__kept = !!document.querySelector('.spick:popover-open');
      }).observe(list, { childList: true });
    });
    FAKE.newTag();
    await page.waitForFunction(() => window.__kept !== undefined, null, { timeout: 80000 });
    const kept = await page.evaluate(() => window.__kept);
    await page.waitForTimeout(300);
    expect(kept && run.posts.length === 2, 'a press right after the list moved deployed');
    await page.keyboard.press('Escape');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a double click and a held Enter send once and touch nothing behind, a slot that can not be checked is never sent, a double click on a box deploys nothing, a press right after the list moved deploys nothing';
  } finally {
    await context.close();
  }
}

const FROZEN = { slotInfo: '2654226d6e181d0e', runsAlready: 'b6c93e666ff5e89a', slotHealth: '014828837eb3de3f', slotRows: '8569459cd54b7a7b', slotStatus: '40d5af084d38ae2d', slotStrip: '4c1c392e1fff78b6', pickRows: 'c04376d9da14030f', placePicker: '58a437348a8092c0', openPicker: '6f789840d3a3b41f', closePicker: '6a11cc705e678cde', togglePicker: '4cbb06e3fdcf73a9', pickVersion: 'bd1466996b46a260', loadDeploys: 'fda303418bcb0bba', note: '988e143a855c4563', pressVersion: 'dfc25bd8aa77c6b4', deployTo: 'eb3f7b34532d0d03', openPromote: '8183030c1679e63c', sendJson: 'e74b0d95d2644c67' };

async function oneWayToSend() {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'api', 'src', 'monitor.html'), 'utf8');
  const n = (s) => src.split(s).length - 1;
  const want = [["sendJson('/api/monitor/slots/deploy'", 1], ["sendJson('/api/monitor/slots/promote'", 1], ['deployTo(', 2], ['openPromote(', 2], ['startRun(', 3], ['send()', 1], ['redeploy:', 0], ["redeploy'", 0], ['redeploy"', 0], ['pickVersion(', 3], ["pickVersion('main'", 0]];
  const bad = want.filter(([s, k]) => n(s) !== k).map(([s, k]) => `${s} ${n(s)} times, want ${k}`);
  const words = src.split("main's version unknown, may redeploy it").join('');
  if (/redeploy/i.test(words)) bad.push('redeploy appears outside the confirm wording');
  const page = src.slice(src.indexOf('const PREVIEW_SLOTS'), src.indexOf('function deployCell('));
  for (const k of ['deployTo(', 'openPromote(', 'startRun(', 'sendJson(', 'fetch(', 'showModal(', 'requestSubmit', '.submit(', 'dispatchEvent', 'armedAt', 'dp.busy[slot] =', 'dp.busy =', 'dp.picker =', 'closePicker(', 'openPicker(', 'togglePicker(']) if (page.includes(k)) bad.push(`the choice code calls ${k}`);
  for (const [name, h] of Object.entries(FROZEN)) {
    const m = new RegExp(`\\n  (async )?function ${name}\\(`).exec(src);
    const body = m ? src.slice(m.index + 1, src.indexOf('\n  }\n', m.index) + 4) : '';
    const got = require('crypto').createHash('sha256').update(body).digest('hex').slice(0, 16);
    if (got !== h) bad.push(`${name} changed (${got})`);
  }
  const press = src.slice(src.indexOf('function pressChoice('), src.indexOf('function openChoice('));
  if (!/pickVersion\(slot, now\.version\)/.test(press) || !/CHOICE_SLOTS\.find/.test(press) || !/const CHOICE_SLOTS = \[\.\.\.PREVIEW_SLOTS, 'main'\];/.test(src)) bad.push('the row press does not take its slot from the choice list');
  expect(!bad.length, bad.join(' | '));
  return `${want.map(([s, k]) => `${s} ×${k}`).join(', ')}, ${Object.keys(FROZEN).length} deploy, picker and confirm functions unchanged`;
}

async function drawerMeasuredAfterSlide(browser) {
  const { context, page } = await open(browser, '#tab=endpoints', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
    await page.waitForFunction(() => !document.querySelector('header.top.wait'), null, { timeout: 5000 });
    await page.waitForTimeout(250);
    await page.evaluate(() => document.querySelector('table.eps tr.ep').click());
    await page.waitForSelector('.drawer.on .dr-nav', { timeout: 10000 });
    await page.waitForTimeout(600);
    const read = () => page.evaluate(() => [...document.querySelectorAll('.drawer.on .btn.hit')].map((b) => { const cs = getComputedStyle(b); return `${b.getAttribute('aria-label') || b.textContent.trim().slice(0, 10)} ${['--hl', '--hr', '--ht', '--hb'].map((k) => cs.getPropertyValue(k)).join(' ')}`; }).join(' | '));
    const settled = await read();
    await page.evaluate(() => new Promise((ok) => { const fresh = document.createElement('i'); document.body.append(fresh); requestAnimationFrame(() => requestAnimationFrame(() => { fresh.remove(); ok(); })); }));
    await frames(page, 3);
    const again = await read();
    expect(settled === again, `the drawer's areas after the slide (${settled}) differ from a fresh measure (${again})`);
    return 'the drawer areas after the slide match a fresh measure';
  } finally {
    await context.close();
  }
}

async function gripDragDropsHint(browser) {
  const { context, page, errors } = await open(browser, '#tab=host&box=hub');
  try {
    await page.waitForSelector('.host > .grip', { timeout: 20000 });
    await page.waitForFunction(() => !document.querySelector('header.top.wait'), null, { timeout: 5000 });
    await frames(page, 2);
    const g = await page.evaluate(() => { const r = document.querySelector('.host > .grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.move(g.x, g.y);
    await page.waitForSelector('#hint:not([hidden])', { timeout: 5000 });
    await page.mouse.down();
    await page.mouse.move(g.x + 300, g.y);
    await frames(page, 2);
    const stop = await page.evaluate(() => { const r = document.querySelector('.host > .grip').getBoundingClientRect(); return r.left + r.width / 2; });
    await page.mouse.move(stop, g.y, { steps: 4 });
    await frames(page, 2);
    for (let i = 1; i <= 34; i += 1) {
      await page.mouse.move(stop - i * 3, g.y);
      await frames(page, 1);
    }
    await frames(page, 2);
    const mid = await page.evaluate(() => {
      const h = document.getElementById('hint');
      const r = document.querySelector('.host > .grip').getBoundingClientRect();
      const b = h.getBoundingClientRect();
      return { shown: !h.hidden, off: Math.round(Math.abs((b.left + b.width / 2) - (r.left + r.width / 2))) };
    });
    await page.mouse.up();
    expect(!mid.shown || mid.off <= 2, `a hint is shown ${mid.off} px from the grip during a mouse drag`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `a fast then slow mouse drag of the sidebar grip shows no hint (${mid.shown ? `${mid.off} px off` : 'hidden'})`;
  } finally {
    await context.close();
  }
}

async function escapedHintStaysShut(browser) {
  const { context, page, errors } = await open(browser, '#tab=containers');
  try {
    await page.waitForSelector('.fcard[data-box="hub"] span.tipped', { timeout: 20000 });
    await polls(page, '/api/monitor/machines', 1);
    const words = await page.evaluate(() => [...document.querySelectorAll('.fcard[data-box="hub"] span.tipped')].map((w) => w.textContent));
    expect(words.length > 1, `the hub card has ${words.length} dotted words`);
    await page.evaluate(() => document.querySelectorAll('.fcard[data-box="hub"] span.tipped')[1].focus());
    await page.waitForSelector('#hint:not([hidden])', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await frames(page, 2);
    expect(await page.evaluate(() => document.getElementById('hint').hidden), 'Escape did not close the hint');
    await page.evaluate(() => { window.__oldCard = document.querySelector('.fcard[data-box="hub"]'); });
    FAKE.newSample('machines', { container: 'hub/api', cpu: 77.7 });
    await polls(page, '/api/monitor/machines', 1);
    const r = await page.evaluate(() => ({ rebuilt: !window.__oldCard.isConnected, hidden: document.getElementById('hint').hidden, on: document.activeElement ? document.activeElement.textContent : '' }));
    expect(r.rebuilt, 'the card was not rebuilt by the new sample');
    expect(r.hidden, `the hint closed with Escape came back after a new sample (focus on "${r.on}")`);
    expect(r.on === words[1], `focus moved from "${words[1]}" to "${r.on}"`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `a hint closed with Escape stays shut through a rebuilt card, focus kept on "${words[1]}"`;
  } finally {
    await context.close();
  }
}

async function staleAfterLateFailure(browser) {
  FAKE.reset({ clock: 'live', baseNow: true, liveRuns: true });
  const { context, page, errors } = await open(browser, '#tab=containers&view=table');
  try {
    await page.waitForSelector(httpDot, { timeout: 20000 });
    let sent = null, failed = null;
    const inFlight = new Promise((ok) => { sent = ok; });
    const over = new Promise((ok) => { failed = ok; });
    await page.route((u) => u.pathname === '/api/monitor/metrics', async (r) => {
      sent();
      await new Promise((ok) => setTimeout(ok, 55000));
      await r.abort();
      failed();
    });
    await inFlight;
    await page.click('#views button[data-id="endpoints"]');
    await over;
    await page.unroute((u) => u.pathname === '/api/monitor/metrics');
    await page.waitForTimeout(300);
    const back = await page.evaluate((sel) => {
      document.querySelector('#views button[data-id="containers"]').click();
      return [...document.querySelector(sel).querySelectorAll('.hd')[1].classList].find((k) => k.startsWith('h-'));
    }, httpDot);
    expect(back === 'h-ok', `a healthy check read ${back} on return after a fetch that hung and failed while away`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a fetch that hangs 55 s and fails after leaving does not flash stale on return';
  } finally {
    await context.close();
  }
}

const MAP_FILE = require('../api/src/architecture.json');
const MAP_READY = '.mapv .mtile.s-ok';
const mapAt = (see = '') => `#tab=containers&view=map${see ? `&see=${encodeURIComponent(see)}` : ''}`;
const mapNow = (page) => page.evaluate(() => ({
  tiles: [...document.querySelectorAll('.mtile')].map((t) => t.dataset.id).sort(),
  arrows: [...document.querySelectorAll('.mline')].map((a) => a.dataset.id).sort(),
  hot: [...document.querySelectorAll('.mtile.hot')].map((t) => t.dataset.id).sort(),
  lit: [...document.querySelectorAll('.mline.hot')].map((a) => a.dataset.id).sort(),
  picked: [...document.querySelectorAll('.mtile.picked')].map((t) => t.dataset.id),
  steps: [...document.querySelectorAll('.mstep text')].map((t) => t.textContent),
  side: document.querySelector('.mapv > .side').textContent,
  see: new URLSearchParams(location.hash.slice(1)).get('see') || '',
}));
const sorted = (xs) => [...new Set(xs)].sort();

async function mapShowsEveryBoxAndArrow(browser) {
  const { context, page, errors } = await open(browser, mapAt());
  try {
    await page.waitForSelector(MAP_READY, { timeout: 20000 });
    const ids = Object.keys(MAP_FILE.services);
    const all = await mapNow(page);
    expect(same(all.tiles, sorted(ids)), `the tiles are not the file's boxes: ${all.tiles.length} of ${ids.length}`);
    expect(same(all.arrows, sorted(MAP_FILE.edges.map((e) => `${e.from}>${e.to}`))), 'the arrows are not the file\'s');
    expect(!all.lit.length && !all.hot.length, 'something is lit before a click');
    for (const s of MAP_FILE.slots) expect(all.side.includes(s.name) && all.side.includes(s.about), `the copy ${s.name} is not explained`);
    for (const id of ids) {
      const b = MAP_FILE.services[id], near = MAP_FILE.edges.filter((e) => e.from === id || e.to === id);
      await page.click(`.mtile[data-id="${id}"]`);
      const m = await mapNow(page);
      expect(same(m.picked, [id]) && m.see === `box:${id}`, `a click on ${id} picked ${m.picked}`);
      for (const w of [b.name, b.description, b.down, b.used.join(', '), ...near.map((e) => e.what)]) expect(m.side.includes(w), `${id} does not say "${w}"`);
      expect(same(m.lit, sorted(near.map((e) => `${e.from}>${e.to}`))), `${id} lit ${m.lit.length} arrows of ${near.length}`);
      expect(same(m.hot, sorted([id, ...near.flatMap((e) => [e.from, e.to])])), `${id} lit the wrong boxes`);
    }
    await page.click('.mapv .npx');
    expect((await mapNow(page)).see === '', 'the close button did not close');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `${ids.length} boxes say what they do, what breaks and what they talk to; ${MAP_FILE.edges.length} arrows drawn`;
  } finally {
    await context.close();
  }
}

async function mapArrowsAndPaths(browser) {
  const { context, page, errors } = await open(browser, mapAt());
  try {
    await page.waitForSelector(MAP_READY, { timeout: 20000 });
    const spot = await page.evaluate(() => {
      for (const g of document.querySelectorAll('.mline')) {
        const hit = g.querySelector('.mhit'), len = hit.getTotalLength(), m = hit.getScreenCTM();
        for (const f of [0.5, 0.4, 0.6, 0.3, 0.7]) {
          const p = hit.getPointAtLength(len * f).matrixTransform(m);
          if (document.elementFromPoint(p.x, p.y) === hit) return { id: g.dataset.id, x: p.x, y: p.y };
        }
      }
      return null;
    });
    expect(spot, 'no arrow can be clicked');
    await page.mouse.click(spot.x, spot.y);
    expect((await mapNow(page)).see === `arrow:${spot.id}`, `a click on the arrow ${spot.id} did not pick it`);
    await page.mouse.move(640, 20);
    await page.waitForFunction((id) => { const lit = document.querySelectorAll('.mline.hot'); return lit.length === 1 && lit[0].dataset.id === id; }, spot.id, { timeout: 5000 });
    for (const e of MAP_FILE.edges) {
      const id = `${e.from}>${e.to}`;
      await page.evaluate((h) => { location.hash = h; }, mapAt(`arrow:${id}`));
      await page.waitForFunction((w) => document.querySelector('.mapv > .side').textContent.includes(w), e.about, { timeout: 5000 });
      const m = await mapNow(page);
      expect(same(m.lit, [id]) && same(m.hot, sorted([e.from, e.to])), `the arrow ${id} lit ${m.lit}`);
      for (const w of [e.down, e.used.join(', ')]) expect(m.side.includes(w), `the arrow ${id} does not say "${w}"`);
    }
    for (const p of MAP_FILE.paths) {
      await page.click(`.mbar [data-path="${p.id}"]`);
      const m = await mapNow(page);
      const drawn = p.steps.map((s) => MAP_FILE.edges.some((e) => e.from === s.from && e.to === s.to) ? `${s.from}>${s.to}` : `${s.to}>${s.from}`);
      expect(same(m.lit, sorted(drawn)), `the path ${p.id} lit ${m.lit}`);
      expect(same(m.hot, sorted(p.steps.flatMap((s) => [s.from, s.to]))), `the path ${p.id} lit the wrong boxes`);
      expect(same(m.steps, p.steps.map((_, i) => String(i + 1))), `the path ${p.id} numbers ${m.steps}`);
      for (const s of p.steps) expect(m.side.includes(s.say), `the path ${p.id} does not say "${s.say}"`);
      const heads = await page.evaluate((d) => d.map(([from, id]) => { const w = document.querySelector(`.mline[data-id="${id}"] .mwire`); return w.hasAttribute(from ? 'marker-end' : 'marker-start'); }), p.steps.map((s, i) => [drawn[i].startsWith(`${s.from}>`), drawn[i]]));
      expect(heads.every(Boolean), `the path ${p.id} has an arrow pointing the wrong way`);
    }
    const last = MAP_FILE.paths[MAP_FILE.paths.length - 1];
    await page.click('.mapv .links.steps button >> nth=1');
    const dim = await page.evaluate(() => document.querySelectorAll('.mstep.dimmed').length);
    expect(dim === last.steps.length - 1, `one step picked dimmed ${dim} of ${last.steps.length - 1}`);
    await page.click(`.mbar [data-path="${last.id}"]`);
    const off = await mapNow(page);
    expect(!off.lit.length && !off.steps.length && off.see === '', 'a second click did not put the path out');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `an arrow opens by click, ${MAP_FILE.edges.length} arrows explain themselves, ${MAP_FILE.paths.length} paths light up in order`;
  } finally {
    await context.close();
  }
}

async function mapHoldsStill(browser) {
  FAKE.reset({ clock: 'live', machines: 2 });
  const { context, page, errors } = await open(browser, mapAt('box:api'));
  try {
    await page.waitForSelector(MAP_READY, { timeout: 20000 });
    await frames(page, 3);
    await help(page);
    await page.evaluate(() => { window.__shell = document.querySelector('.mapv'); window.__at = [...document.querySelectorAll('.mtile')].map((t) => { const r = t.getBoundingClientRect(); return `${r.x} ${r.y} ${r.width} ${r.height}`; }).join(); });
    await watch(page, 'map', '.mapv', SUB);
    FAKE.newSample('architecture', { node: 'hub/api', cpu: 71.5 });
    await polls(page, '/api/monitor/architecture', 1);
    const after = await page.evaluate(() => ({ same: document.querySelector('.mapv') === window.__shell, still: window.__at === [...document.querySelectorAll('.mtile')].map((t) => { const r = t.getBoundingClientRect(); return `${r.x} ${r.y} ${r.width} ${r.height}`; }).join() }));
    const r = await read(page, 'map');
    expect(after.same && after.still, 'a poll moved the map');
    expect(r.n === 0, `a poll changed the map: ${r.what.join(', ')}`);
    await page.click('.mapv .links button:has-text("on hub")');
    await page.waitForSelector('svg.arch g.node.pinned', { timeout: 10000 });
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a new sample moves and rewrites nothing; a running copy opens in the live graph';
  } finally {
    await context.close();
  }
}

async function mapSaysWhenChecked(browser) {
  const said = [];
  const n = Number(MAP_FILE.checked.version.slice(1));
  const cases = [
    [MAP_FILE, new RegExp(`^checked [a-z]{3} \\d+ at v${n}`), null],
    [{ ...MAP_FILE, checked: { on: '2020-01-02', version: 'v1' } }, /^checked jan 2 at v1( · \d+ versions? ago)?$/, true],
    [{ ...MAP_FILE, checked: {} }, /^never checked$/, true],
  ];
  for (const [map, want, old] of cases) {
    FAKE.reset({});
    FAKE.map = map;
    const { context, page } = await open(browser, mapAt());
    try {
      await page.waitForSelector('.mchecked:not(:empty)', { timeout: 20000 });
      const c = await page.evaluate(() => { const e = document.querySelector('.mchecked'); return { text: e.textContent, old: e.classList.contains('old') }; });
      expect(want.test(c.text), `it says "${c.text}"`);
      if (old !== null) expect(c.old === old, `"${c.text}" is ${c.old ? '' : 'not '}marked old`);
      said.push(c.text);
    } finally {
      await context.close();
    }
  }
  return said.join('; ');
}

async function mapSurvivesOddAnswers(browser) {
  const odd = [
    {},
    [200, []],
    { services: null, edges: 'x', places: [null], paths: [{}], slots: 3 },
    { places: [{ id: 'a', name: 'a' }], groups: null, services: { x: { place: 'a' }, y: null, z: 4 }, edges: [{ from: 'x', to: 'gone' }, null], paths: [{ id: 'p', name: 'p', steps: [{ from: 'x', to: 'gone' }] }], slots: [{ id: 's', boxes: ['gone'] }] },
  ];
  for (const [i, map] of odd.entries()) {
    FAKE.reset({});
    FAKE.map = map;
    const { context, page, errors } = await open(browser, mapAt('box:gone'));
    try {
      await page.waitForSelector('.mapv', { timeout: 20000 });
      for (const b of await page.$$('.mbar button, .mtile, .mapv .side .links button')) if (await b.isVisible()) await b.click();
      expect(!errors.length, `odd answer ${i}: ${errors.join(' | ')}`);
    } finally {
      await context.close();
    }
  }
  return `${odd.length} odd answers, no page error`;
}

async function mapFits(browser) {
  const notes = [];
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { context, page } = await open(browser, mapAt('box:redis'), { viewport: { width, height } });
    try {
      await page.waitForSelector(MAP_READY, { timeout: 20000 });
      await frames(page, 3);
      const look = () => page.evaluate(() => {
        const w = document.querySelector('.mapw').getBoundingClientRect(), t = document.querySelector('.mtile.picked').getBoundingClientRect();
        const cut = [...document.querySelectorAll('.mtile')].filter((e) => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight).map((e) => e.dataset.id);
        return { doc: document.documentElement.scrollWidth, wide: document.querySelector('.mapw').scrollWidth - document.querySelector('.mapw').clientWidth, seen: t.top >= w.top && t.bottom <= w.bottom, cut };
      });
      const l = await look();
      expect(l.doc <= width && l.wide <= 0, `at ${width} the page is ${l.doc} wide, the map ${l.wide} too wide`);
      expect(l.seen, `at ${width} the picked box is out of view`);
      expect(!l.cut.length, `at ${width} words are cut in ${l.cut.join(', ')}`);
      await page.click('.mapv .links button:has-text("main server")');
      notes.push(`${width}: no sideways scroll, the picked box in view`);
    } finally {
      await context.close();
    }
  }
  return notes.join('; ');
}

const BUILT_LIST = (whole) => ({
  ...whole,
  entries: [
    { id: 'pl-video', group: whole.groups[0].id, name: 'videos in posts', what: 'Put a clip on a thread.', where: 'any board, the new thread button', link: 'https://nodentity.xyz/', date: '2026-12-10', pr: 11, how: ['Up to 25 MB.', 'It is made smaller first.'], also: ['movie'] },
    { id: 'pl-face', group: whole.groups[0].id, name: 'your pfp', what: 'The picture beside your name.', where: 'settings, the profile tab', date: '2026-12-11', pr: 12, how: ['Drag to crop it.', 'Everyone sees the new one at once.'], also: ['avatar'] },
    { id: 'pl-call', group: whole.groups[1].id, name: 'calls with a friend', what: 'Talk to one person.', where: 'a DM, the phone button', date: '2026-12-12', how: ['It rings for a while.', 'Nobody else can join.'], also: [], state: 'half built', note: 'There is no camera yet.' },
    ...whole.groups.slice(2).map((g, k) => ({ id: `pl-${k}`, group: g.id, name: `filler ${k}`, what: 'Nothing of note.', where: 'nowhere', date: '2026-12-01', how: ['One.', 'Two.'], also: [] })),
  ],
  removed: [{ id: 'pl-old', name: 'trending line', what: 'A row of busy groups.', date: '2026-12-24', pr: 13, also: [] }],
  words: [['picture', 'image', 'photo']],
});
const builtNames = (page) => page.$$eval('#built .bte', (xs) => xs.map((x) => x.dataset.id));

async function builtSearch(browser) {
  FAKE.setBuilt(BUILT_LIST);
  const { context, page, errors } = await open(browser, '#tab=built');
  try {
    await page.waitForSelector('#built .bte', { timeout: 20000 });
    const said = await page.textContent('#built .btchk');
    expect(/^checked against v\d+ · 12 merges since$/.test(said), `the title says "${said}"`);
    const all = await builtNames(page);
    const first = await page.$eval('#built .btpane > :first-child', (x) => x.dataset.group);
    expect(first === 'lately' && all.at(-1) === 'pl-old', `the order is ${first} … ${all.at(-1)}`);
    for (const [ask, want] of [['VIDEO', 'pl-video'], ['how big can a movie be', 'pl-video'], ['25 mb', 'pl-video'], ['profile photo', 'pl-face'], ['cropping', 'pl-face'], ['avatr', 'pl-face'], ['calling a friend', 'pl-call'], ['half built', 'pl-call'], ['camera', 'pl-call'], ['trending', 'pl-old'], ['removed', 'pl-old']]) {
      await page.fill('#built-q', ask);
      const got = await builtNames(page);
      expect(got[0] === want, `"${ask}" found ${got.join(', ') || 'nothing'}`);
      expect(got.length < all.length, `"${ask}" hid nothing`);
    }
    await page.fill('#built-q', '25 mb');
    expect(await page.isVisible('#how-pl-video'), 'a match inside how it works stays closed');
    await page.fill('#built-q', 'pl change 2000');
    expect((await page.$$('#built [data-group="found-merges"] li')).length === 1, 'the search does not reach the merges');
    await page.fill('#built-q', 'zzzz qqqq');
    expect((await page.textContent('#built .btpane')).includes('nothing matches'), 'a search with no hit says nothing');
    expect(page.url().includes('q=zzzz'), 'the search is not in the address');
    await page.press('#built-q', 'Escape');
    expect((await builtNames(page)).length === all.length && !page.url().includes('q='), 'escape does not bring the list back');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `${all.length} lines, loose words, typos and other words find theirs`;
  } finally {
    await context.close();
  }
}

async function builtOpensAndHolds(browser) {
  FAKE.setBuilt(BUILT_LIST);
  const { context, page, errors } = await open(browser, '#tab=built&row=pl-call');
  try {
    await page.waitForSelector('#built .bte.lit', { timeout: 20000 });
    expect(await page.isVisible('#how-pl-call'), 'an address with a row leaves it closed');
    expect((await page.textContent('.bte[data-id="pl-call"]')).includes('There is no camera yet.'), 'a half built thing does not say so');
    expect(await page.isHidden('#how-pl-face'), 'another row is open');
    await page.click('.bte[data-id="pl-face"] .bthb');
    expect(await page.isVisible('#how-pl-face') && page.url().includes('row=pl-face'), 'how it works did not open');
    await help(page);
    await watch(page, 'built', '#built', SUB);
    await polls(page, '/api/monitor', 2);
    const got = await read(page, 'built');
    expect(!got.n, `the list was drawn again on a poll: ${got.what.join(', ')}`);
    await page.click('.bte[data-id="pl-face"] .bthb');
    expect(await page.isHidden('#how-pl-face'), 'how it works did not close');
    const lately = await page.$eval('#built .btpane [data-group="lately"]', (x) => ({ rows: x.querySelector('.btday').querySelectorAll('li').length, text: x.textContent }));
    expect(lately.rows > 0 && !/nodes: pl change|tests: pl change/.test(lately.text), 'work behind the scenes is in the open list');
    await page.click('#built [data-more^="inner"]');
    expect(/nodes: pl change|tests: pl change/.test(await page.textContent('#built .btpane [data-group="lately"]')), 'work behind the scenes cannot be shown');
    await page.click('#built .btnav button[data-group="removed"]');
    expect(await page.$eval('#built .btnav button.on', (b) => b.dataset.group) === 'removed', 'a press on a group does not mark it');
    const links = await page.$$eval('#built a', (as) => [...new Set(as.map((a) => `${a.target} ${a.rel}`))]);
    expect(links.length === 1 && links[0] === '_blank noopener noreferrer nofollow', `links: ${links.join(' / ')}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'a row opens from its address and by a press, polls leave the list alone, groups jump';
  } finally {
    await context.close();
  }
}

async function builtFits(browser) {
  const out = [];
  for (const [width, height] of [[1280, 800], [768, 900], [390, 844], [320, 640]]) {
    const { context, page, errors } = await open(browser, '#tab=built', { viewport: { width, height } });
    try {
      await page.waitForSelector('#built .bte', { timeout: 20000 });
      await page.evaluate(() => { for (const h of document.querySelectorAll('.bthow')) h.hidden = false; });
      const wide = await page.evaluate(() => {
        const pane = document.querySelector('#built .btpane');
        const edge = pane.getBoundingClientRect().right + 1;
        return { page: document.documentElement.scrollWidth - innerWidth, pane: pane.scrollWidth - pane.clientWidth, out: [...pane.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > edge).length, head: document.querySelector('header.top').getBoundingClientRect().height };
      });
      expect(wide.page <= 0 && wide.pane <= 0 && !wide.out, `${width}px: ${JSON.stringify(wide)}`);
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${width}px`);
    } finally {
      await context.close();
    }
  }
  return `the real list fits at ${out.join(', ')}`;
}

const WEB_PAGE = { status: 200, contentType: 'text/html', body: '<!doctype html><h1>sign in to this network</h1>' };
const RAW_WORDS = /Unexpected (token|end)|did not match|not valid JSON|JSON Parse|is not an object|Cannot read/i;

async function webPageReadsInWords(browser) {
  const { context, page, errors } = await open(browser, '#tab=host');
  const main = () => page.innerText('#main');
  const status = async () => (await page.getAttribute('#status', 'data-tip')) || '';
  const wrong = [];
  const look = async (where, text) => {
    const raw = text.split(/\n| · /).find((l) => RAW_WORDS.test(l));
    if (raw) wrong.push(`${where}: ${raw}`);
    return !!raw;
  };
  try {
    await page.waitForSelector('.mcard', { timeout: 20000 });
    const asked = new Set();
    let answer = WEB_PAGE;
    await context.route(/\/(api\/monitor|health)([/?]|$)/, (route) => {
      asked.add(new URL(route.request().url()).pathname);
      return route.fulfill(answer);
    });
    const tabs = [
      ['containers', '/api/monitor/machines'],
      ['endpoints', '/api/monitor/timings'],
      ['calls', '/api/monitor/timings'],
      ['deploys', '/api/monitor/deploys'],
      ['built', '/api/monitor/built'],
      ['mod', '/api/monitor/mod'],
    ];
    for (const [tab, route] of tabs) {
      await page.click(`#views button[data-id="${tab}"]`);
      for (let i = 0; i < 100 && !asked.has(route); i += 1) await page.waitForTimeout(50);
      expect(asked.has(route), `the ${tab} tab never asked ${route}`);
      await page.waitForFunction((t) => document.querySelector(`#views button[data-id="${t}"]`).getAttribute('aria-selected') === 'true' && /could not/.test(document.querySelector('#main').innerText), tab, { timeout: 3000 }).catch(() => 0);
      const text = await main();
      if (!(await look(tab, text)) && !text.includes('could not reach stats')) wrong.push(`${tab} does not say that stats was not reached`);
    }
    await look('the status dot', await status());
    for (const [name, next] of [['a web page', WEB_PAGE], ['nothing', { ...WEB_PAGE, body: '' }], ['null', { status: 200, contentType: 'application/json', body: 'null' }]]) {
      answer = next;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#status[data-tip*="could not load"]', { state: 'attached', timeout: 10000 });
      const text = await status();
      if (!text.includes('could not load: could not reach stats')) wrong.push(`a fresh load answered by ${name}: ${text}`);
    }
    expect(!wrong.length, `a web page as the answer prints ${wrong.join(' | ')}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `${tabs.length} tabs and a fresh load say it in plain words`;
  } finally {
    await context.close();
  }
}

async function webPageIsNoSave(browser) {
  const { context, page, errors } = await open(browser, '#tab=mod');
  const wrong = [];
  const told = async (what, words = 'could not reach stats') => {
    const note = await page.waitForSelector('#note[open]', { timeout: 3000 }).then(() => page.textContent('#note-text'), () => '');
    if (note !== words) wrong.push(`${what} says ${note ? `"${note}"` : 'nothing'}`);
    if (note) await page.click('#note-ok');
  };
  try {
    await page.waitForSelector('#mod-allow tbody tr button', { timeout: 20000 });
    let answer = WEB_PAGE;
    await context.route(/\/api\/monitor\//, (route) => (route.request().method() === 'POST' ? route.fulfill(answer) : route.fallback()));
    const again = FAKE.after('/api/monitor/mod/allow', 1, 15000).then(() => true, () => false);
    await page.fill('#mod-entry', '198.51.100.0/24');
    await page.click('#mod-add-go');
    await told('an add');
    if ((await page.inputValue('#mod-entry')) !== '198.51.100.0/24') wrong.push('the add emptied the form');
    if (!(await again)) wrong.push('the list is not read again after the add');
    answer = { status: 200, contentType: 'application/json', body: 'null' };
    await page.click('#mod-allow tbody tr button');
    await page.click('#ask-yes');
    await told('a remove');
    answer = WEB_PAGE;
    await page.click('#views button[data-id="settings"]');
    const sw = '.setcard .setopt:not(:disabled)';
    await page.waitForSelector(sw, { timeout: 10000 });
    const was = await page.getAttribute(sw, 'aria-pressed');
    await page.click(sw);
    await told('a permission', `${await page.textContent('.setcard .setname')}: could not reach stats`);
    if ((await page.getAttribute(sw, 'aria-pressed')) !== was) wrong.push('the permission looks saved');
    expect(!wrong.length, `a web page as the answer: ${wrong.join(', ')}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'an add, a remove and a permission answered by a web page are not taken as saved';
  } finally {
    await context.close();
  }
}

const NEW = [
  { name: 'builtSearch', fn: builtSearch },
  { name: 'builtOpensAndHolds', fn: builtOpensAndHolds },
  { name: 'builtFits', fn: builtFits },
  { name: 'hostHoldsStill', fn: hostHoldsStill },
  { name: 'errorRowsByKeyboard', fn: errorRowsByKeyboard },
  { name: 'statusSlotHolds', fn: statusSlotHolds },
  { name: 'containersHoldStill', fn: containersHoldStill },
  { name: 'timingsRedrawOnChangeOnly', fn: timingsRedrawOnChangeOnly },
  { name: 'toolbarHolds', fn: toolbarHolds },
  { name: 'countersHold', fn: countersHold },
  { name: 'staleCheckTurnsStale', fn: staleCheckTurnsStale },
  { name: 'staleWaitsForTheCopy', fn: staleWaitsForTheCopy },
  { name: 'staleOnReturn', fn: staleOnReturn },
  { name: 'staleWhileFetchFails', fn: staleWhileFetchFails },
  { name: 'hintStaysOnItsElement', fn: hintStaysOnItsElement },
  { name: 'sharedTimingStateRedraws', fn: sharedTimingStateRedraws },
  { name: 'openHintFollowsItsText', fn: openHintFollowsItsText },
  { name: 'graphsSlideWithoutSamples', fn: graphsSlideWithoutSamples },
  { name: 'tickHintsMove', fn: tickHintsMove },
  { name: 'hashOnlyRedraws', fn: hashOnlyRedraws },
  { name: 'reviewAsksHold', fn: reviewAsksHold },
  { name: 'emptyLogStillLists', fn: emptyLogStillLists, setup: { noLog: true } },
  { name: 'mainVersionFromPages', fn: mainVersionFromPages },
  { name: 'buildsOneTable', fn: buildsOneTable, setup: { disk: 'mixed' } },
  { name: 'buildsEdgeStates', fn: buildsEdgeStates },
  { name: 'betaSaysItFollowsMain', fn: betaSaysItFollowsMain },
  { name: 'mainSaysItFollowsBeta', fn: mainSaysItFollowsBeta },
  { name: 'mainShowsItsTrain', fn: mainShowsItsTrain },
  { name: 'trainNewsKeepsTheBox', fn: trainNewsKeepsTheBox },
  { name: 'pickerFollowsTheList', fn: pickerFollowsTheList },
  { name: 'deployRowsOpenAlone', fn: deployRowsOpenAlone, setup: { noLog: true } },
  { name: 'deployDrawerWalk', fn: deployDrawerWalk },
  { name: 'deployDrawerHoldsStill', fn: deployDrawerHoldsStill },
  { name: 'deployPanelOverTable', fn: deployPanelOverTable },
  { name: 'deployDrawerWithTheRest', fn: deployDrawerWithTheRest },
  { name: 'deployDrawerPhone', fn: deployDrawerPhone },
  { name: 'deployChoiceDeploysAtOnce', fn: deployChoiceDeploysAtOnce, writes: ['/api/monitor/slots/deploy'] },
  { name: 'deployChoiceDisabledStates', fn: deployChoiceDisabledStates },
  { name: 'deployChoiceKeyboard', fn: deployChoiceKeyboard, writes: ['/api/monitor/slots/deploy'] },
  { name: 'deployChoiceHoldsStill', fn: deployChoiceHoldsStill },
  { name: 'deployChoicePhone', fn: deployChoicePhone, writes: ['/api/monitor/slots/deploy'] },
  { name: 'deployChoiceDataMoves', fn: deployChoiceDataMoves, writes: ['/api/monitor/slots/deploy'] },
  { name: 'deployChoiceAbove', fn: deployChoiceAbove },
  { name: 'deployChoiceCarriedVersion', fn: deployChoiceCarriedVersion },
  { name: 'deployChoiceSendableOnly', fn: deployChoiceSendableOnly },
  { name: 'deployChoiceTabSwitch', fn: deployChoiceTabSwitch },
  { name: 'deployChoiceMainStates', fn: deployChoiceMainStates },
  { name: 'deployChoiceMainKeys', fn: deployChoiceMainKeys },
  { name: 'deployChoiceMainHeldArrow', fn: deployChoiceMainHeldArrow },
  { name: 'deployChoiceMainEdge', fn: deployChoiceMainEdge },
  { name: 'deployChoicePressComparesDrawn', fn: deployChoicePressComparesDrawn },
  { name: 'deployChoiceMainPhoneWalk', fn: deployChoiceMainPhoneWalk },
  { name: 'deployChoiceMainPhone', fn: deployChoiceMainPhone },
  { name: 'deployChoiceRefusesAround', fn: deployChoiceRefusesAround },
  { name: 'deployChoiceInView', fn: deployChoiceInView },
  { name: 'modTablesUntouched', fn: modTablesUntouched },
  { name: 'modTabGithub', fn: modTabGithub, writes: ['/api/monitor/mod/allow'] },
  { name: 'buildsTwoHundred', fn: buildsTwoHundred },
  { name: 'oneWayToSend', fn: oneWayToSend },
  { name: 'deployFlowStaysOnTheFake', fn: deployFlowStaysOnTheFake, writes: ['/api/monitor/slots/deploy'] },
  { name: 'deployRunsBehind', fn: deployRunsBehind, writes: ['/api/monitor/slots/deploy'] },
  { name: 'deployFailsInWords', fn: deployFailsInWords, writes: ['/api/monitor/slots/deploy'] },
  { name: 'deployOutlivesTheLine', fn: deployOutlivesTheLine, writes: ['/api/monitor/slots/deploy'] },
  { name: 'deployNoteFollowsTheRecord', fn: deployNoteFollowsTheRecord, writes: ['/api/monitor/slots/deploy'] },
  { name: 'promoteRunsBehind', fn: promoteRunsBehind, writes: ['/api/monitor/slots/promote'] },
  { name: 'deployPressGuards', fn: deployPressGuards, writes: ['/api/monitor/slots/deploy'] },
  { name: 'noTitlesAnywhere', fn: noTitlesAnywhere },
  { name: 'hintsFollowHoverAndKeys', fn: hintsFollowHoverAndKeys },
  { name: 'copyIsShortAndLowercase', fn: copyIsShortAndLowercase },
  { name: 'buttonsAreBoxed', fn: buttonsAreBoxed },
  { name: 'smallLooks', fn: smallLooks },
  { name: 'archPanelRunsFresh', fn: archPanelRunsFresh },
  { name: 'touchTargetsKeepApart', fn: touchTargetsKeepApart },
  { name: 'hintsStayTrue', fn: hintsStayTrue },
  { name: 'staleAfterFailedLeave', fn: staleAfterFailedLeave },
  { name: 'dialogsOpenOnSafeButton', fn: dialogsOpenOnSafeButton },
  { name: 'repeatTapCannotSend', fn: repeatTapCannotSend, setup: { moreVersions: true } },
  { name: 'voiceSkipsDoubleTap', fn: voiceSkipsDoubleTap },
  { name: 'noteOverConfirmHolds', fn: noteOverConfirmHolds },
  { name: 'staleTouchAfterFailedLoad', fn: staleTouchAfterFailedLoad },
  { name: 'drawerMeasuredAfterSlide', fn: drawerMeasuredAfterSlide },
  { name: 'gripDragDropsHint', fn: gripDragDropsHint },
  { name: 'escapedHintStaysShut', fn: escapedHintStaysShut },
  { name: 'staleAfterLateFailure', fn: staleAfterLateFailure },
  { name: 'mapShowsEveryBoxAndArrow', fn: mapShowsEveryBoxAndArrow, setup: { machines: 2 } },
  { name: 'mapArrowsAndPaths', fn: mapArrowsAndPaths, setup: { machines: 2 } },
  { name: 'mapHoldsStill', fn: mapHoldsStill, setup: { machines: 2 } },
  { name: 'mapSaysWhenChecked', fn: mapSaysWhenChecked, setup: { machines: 2 } },
  { name: 'mapSurvivesOddAnswers', fn: mapSurvivesOddAnswers },
  { name: 'mapFits', fn: mapFits, setup: { machines: 2 } },
  { name: 'webPageReadsInWords', fn: webPageReadsInWords },
  { name: 'webPageIsNoSave', fn: webPageIsNoSave },
];

async function main() {
  FAKE = await startFake();
  const only = (process.env.ONLY || '').split(',').filter(Boolean);
  const skip = (process.env.SKIP || '').split(',');
  const [part, parts] = (process.env.PART || '1/1').split('/').map(Number);
  let asked = 0;
  let browser;
  try {
    browser = guardBrowser(await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] }));
  } catch (e) {
    await FAKE.close();
    throw e;
  }
  const results = [];
  const ran = new Set();
  const run = async (name, fn, writes = [], setup = {}) => {
    if ((only.length && !only.includes(name)) || skip.includes(name)) return;
    asked += 1;
    if (asked % parts !== part % parts) return;
    ran.add(name);
    FAKE.reset(setup);
    FAKE.test = name;
    const before = FAKE.posts.length;
    let line;
    try {
      line = `PASS  ${name}: ${await fn(browser)}`;
    } catch (e) {
      line = `FAIL  ${name}: ${process.env.FULL ? e.stack : e.message.split('\n')[0]}`;
    }
    const stray = FAKE.posts.slice(before).filter((p) => !writes.includes(p.path));
    if (stray.length) line = `FAIL  ${name}: posted ${stray.map((p) => p.path).join(', ')}`;
    console.log(line);
    results.push(line);
  };
  try {
    for (const name of OLD) await run(name, (b) => old[name](b, FAKE.url), [], OLD_SETUP[name] || {});
    for (const t of NEW) await run(t.name, t.fn, t.writes || [], t.setup || {});
  } finally {
    await browser.close();
    await FAKE.close();
  }
  const deploysPosted = FAKE.posts.filter((p) => /\/slots\/(deploy|promote)$/.test(p.path));
  const end = [];
  if (aborted.length) end.push(`FAIL  requests to another host: ${[...new Set(aborted)].join(', ')}`);
  else end.push('PASS  no request left 127.0.0.1');
  if (ran.has('deployFlowStaysOnTheFake')) {
    const named = NEW.filter((t) => (t.writes || []).some((w) => /\/slots\/(deploy|promote)$/.test(w))).map((t) => t.name);
    const ok = deploysPosted.filter((p) => p.test === 'deployFlowStaysOnTheFake').length === 1 && deploysPosted.every((p) => named.includes(p.test));
    end.push(`${ok ? 'PASS' : 'FAIL'}  deploy and promote posts: ${deploysPosted.length}${deploysPosted.length ? `, ${deploysPosted.map((p) => `${p.path} [${p.keys.join(',')}] in ${p.test}`).join('; ')}` : ''}`);
  }
  if (FAKE.unknown.length) end.push(`note  unknown routes asked: ${[...new Set(FAKE.unknown)].join(', ')}`);
  for (const l of end) console.log(l);
  if ([...results, ...end].some((l) => l.startsWith('FAIL'))) process.exitCode = 1;
}

module.exports = { expect, open, frames, polls };

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
