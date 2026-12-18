const crypto = require('crypto');
const { chromium } = require('playwright');
const { startFake } = require('./monitor-fake');

process.env.STATS_USER = `pl-user-${crypto.randomBytes(4).toString('hex')}`;
process.env.STATS_PASSWORD = `pl-pass-${crypto.randomBytes(16).toString('hex')}`;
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
  ['endpoints', '#tab=endpoints', 'table.eps tr.ep', /^\/api\/monitor\/timings$/],
  ['calls', '#tab=calls', 'table.eps tr.ep', /^\/api\/monitor\/timings$/],
  ['deploys', '#tab=deploys', 'table.dps tr.pick', /^\/api\/monitor\/deploys$/],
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
  const box = await page.locator(sel).first().boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(box.width - 2, 60), y, { steps: 4 });
  await page.mouse.up();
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
        return { aria: r.getAttribute('aria-expanded'), open: !!(r.nextElementSibling && r.nextElementSibling.querySelector('.dpopen')), focus: !!a && a.matches('tr.pick') && a.children[0].textContent === r.children[0].textContent, rel: r.children[0].textContent };
      });
      expect(await previousTabbable(page, 'table.dps:first-of-type tr.pick:nth-of-type(2)'), 'a deploy row takes no tab stop');
      await page.keyboard.press('Tab');
      expect((await exp()).focus, 'Tab did not reach the deploy row');
      await page.keyboard.press('Enter');
      let e = await exp();
      expect(e.open && e.aria === 'true' && e.focus, `deploy row Enter: ${JSON.stringify(e)}`);
      await page.keyboard.press(' ');
      e = await exp();
      expect(!e.open && e.aria === 'false' && e.focus, `deploy row Space: ${JSON.stringify(e)}`);
      await dragSelect(page, 'table.dps >> nth=0 >> tr.pick >> nth=1 >> td.dsub');
      e = await exp();
      expect(!e.open, 'a click that ended a text selection opened the deploy row');
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push('deploy rows: the same');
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
  for (const [me, slow] of [['password', '/api/monitor/me'], ['password', '/api/monitor'], ['github', '/api/monitor/me'], ['readonly', '/api/monitor/me']]) {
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
        const views = [['host', '#views button[data-id="host"]'], ['containers', '#views button[data-id="containers"]'], ['table', 'button[aria-pressed]:has-text("table and graphs")'], ['arch', 'button[aria-pressed]:has-text("architecture")'], ['endpoints', '#views button[data-id="endpoints"]'], ['calls', '#views button[data-id="calls"]'], ['deploys', '#views button[data-id="deploys"]'], ['mod', '#views button[data-id="mod"]'], ['settings', '#views button[data-id="settings"]'], ['host again', '#views button[data-id="host"]']];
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
    for (const t of ['host', 'containers', 'endpoints', 'calls', 'deploys', 'mod', 'settings']) {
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

async function deployFlowStaysOnTheFake(browser) {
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
    const quick = await page.evaluate(() => {
      const row = [...document.querySelectorAll('.spick-row')].find((r) => r.querySelector('.spick-rel').textContent === 'v695');
      if (!row) return 'no v695 row';
      row.click();
      const d = document.getElementById('slot-deploy');
      if (!d.open) return 'the dialog did not open';
      window.__opened = performance.now();
      document.getElementById('slot-deploy-go').click();
      return 'ok';
    });
    expect(quick === 'ok', quick);
    await page.waitForTimeout(300);
    expect(!FAKE.posts.some((p) => p.path === '/api/monitor/slots/deploy'), 'a confirm click in the same task as the pick posted');
    await page.waitForFunction(() => performance.now() - window.__opened > 650, null, { timeout: 5000 });
    const posted = FAKE.after('/api/monitor/slots/deploy', 1, 10000);
    await page.click('#slot-deploy-go');
    await posted;
    await page.waitForFunction(() => !document.getElementById('slot-deploy').open, null, { timeout: 10000 });
    const n = FAKE.posts.filter((p) => p.path === '/api/monitor/slots/deploy').length;
    expect(n === 1, `${n} deploy posts`);
    const p = FAKE.posts.find((x) => x.path === '/api/monitor/slots/deploy');
    expect(p.keys.join(',') === 'slot,version', `the deploy post carried ${p.keys.join(',')}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return 'the picker survives 3 polls; a same-task confirm posts nothing; one click after 650 ms posts once, slot and version, to the fake';
  } finally {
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
  for (const me of ['github', 'password', 'readonly']) {
    FAKE.reset({ me });
    const { context, page } = await open(browser, '#tab=host&box=hub', { viewport: { width: 390, height: 844 } });
    try {
      await page.waitForSelector('.side', { timeout: 20000 });
      await page.waitForFunction(() => !document.querySelector('header.top.wait'), null, { timeout: 5000 });
      const hs = [];
      for (const t of ['host', 'containers', 'endpoints', 'calls', 'deploys', 'mod', 'settings']) {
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

const NEW = [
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
  { name: 'deployFlowStaysOnTheFake', fn: deployFlowStaysOnTheFake, writes: ['/api/monitor/slots/deploy'] },
];

async function main() {
  FAKE = await startFake();
  const only = (process.env.ONLY || '').split(',').filter(Boolean);
  const opts = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: process.env.BROWSER_CHANNEL || 'chrome' };
  let browser;
  try {
    browser = guardBrowser(await chromium.launch({ ...opts, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] }));
  } catch (e) {
    await FAKE.close();
    throw e;
  }
  const results = [];
  const run = async (name, fn, writes = [], setup = {}) => {
    if (only.length && !only.includes(name)) return;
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
  if (!only.length || only.includes('deployFlowStaysOnTheFake')) {
    const ok = deploysPosted.length === 1 && deploysPosted[0].test === 'deployFlowStaysOnTheFake';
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
