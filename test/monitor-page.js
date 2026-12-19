const { chromium } = require('playwright');
const crypto = require('crypto');

const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

const rewrite = (change) => async (route) => {
  try {
    const res = await route.fetch();
    const j = await res.json();
    change(j);
    await route.fulfill({ response: res, json: j });
  } catch {
    await route.abort().catch(() => {});
  }
};

async function signIn(context, MON) {
  const res = await (context.request || context).get(`${MON}/api/monitor/github/finish?code=pl-code&state=pl-state`, { maxRedirects: 0 });
  const value = ((res.headers()['set-cookie'] || '').match(/__Host-stats_gh=([^;]+)/) || [])[1];
  expect(value, `github sign-in set no session cookie (${res.status()})`);
  if (context.addCookies && !(await context.cookies(MON)).some((c) => c.name === '__Host-stats_gh')) await context.addCookies([{ name: '__Host-stats_gh', value, domain: new URL(MON).hostname, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
  return `__Host-stats_gh=${value}`;
}

async function signedIn(browser, MON, opts = {}) {
  const context = await browser.newContext(opts);
  await signIn(context, MON);
  return context;
}

async function loginGate(browser, MON) {
  const out = [];
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const asked = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) asked.push(`${r.method()} ${u.pathname}`); });
    try {
      await page.goto(`${MON}/#box=all&tab=host`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#login #gh-start', { timeout: 10000 });
      const rect = () => page.$eval('#gh-start', (b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(','); });
      const first = await rect();
      await page.waitForTimeout(6000);
      const later = await rect();
      expect(first === later, `the github button moved ${first} → ${later}`);
      expect(!asked.length, `before signing in the page asked ${asked.join(', ')}`);
      expect(!(await page.$('#app')), 'the dashboard is in the page before signing in');
      const fields = await page.$$eval('input, #user, #password, .or', (xs) => xs.length);
      expect(!fields, `the sign-in screen has ${fields} password or user fields`);
      const on = await page.evaluate(() => document.body.dataset.github === 'on');
      const note = await page.$eval('#gh-off', (e) => getComputedStyle(e).visibility);
      expect(on ? note === 'hidden' : note === 'visible', `github ${on ? 'on' : 'off'}, the not set up note is ${note}`);
      for (const path of ['/api/monitor', '/api/monitor/metrics?target=x&range=1h', '/api/monitor/timings?range=1h', '/api/monitor/architecture', '/api/monitor/me']) {
        const st = (await context.request.get(`${MON}${path}`)).status();
        expect(st === 401, `${path} answered ${st} without a session`);
      }
      for (const path of ['/api/monitor/login', '/api/monitor/account/password']) {
        const res = await context.request.post(`${MON}${path}`, { data: { user: 'pl-user', password: 'pl-pass', old: 'a', new: 'b', confirm: 'b' } });
        expect(res.status() === 404 && !res.headers()['set-cookie'], `${path} answered ${res.status()}`);
      }
      expect(!errors.length, `page errors: ${errors.join(' | ')}`);
      out.push(`${viewport.width}px github ${on ? 'on' : 'off'}, button ${later}`);
    } finally {
      await context.close();
    }
  }
  return `github button only, no password field, the old routes 404, data 401s: ${out.join('; ')}`;
}

async function pageSurvivesOddAnswers(browser, MON) {
  const context = await signedIn(browser, MON, { viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let flip = false;
  let loads = 0;
  page.on('load', () => { loads += 1; });
  await page.route(/\/api\/monitor$/, rewrite((j) => {
    if (flip) j.monitor.build = `${j.monitor.build}-next`;
  }));
  await page.route(/\/api\/monitor\/timings\?/, rewrite((j) => {
    const target = (j.rows[0] && j.rows[0].target) || 'local';
    j.rows = [
      ...j.rows,
      { target, key: 'odd', kind: 'http', method: 'GET', name: '/no-spark-no-percentiles', src: 'api', n: 3 },
      { target, kind: 'db', name: null, n: '7', p95: 'x', spark: null },
      { target, kind: 'redis', method: 'GET', name: 'GET', src: 'api', n: 1, spark: 'not a list', b: 5 },
      {},
      null,
    ];
    j.totals = [...(j.totals || []), { kind: 'http' }, null];
  }));
  await page.route(/\/api\/monitor\/architecture(\?|$)/, (route) => route.fulfill({ json: { at: new Date().toISOString(), machines: [{ name: 'm1' }, null, { role: 'hub' }, { name: 'm2', status: 'up', containers: 'x' }], nodes: [{ id: 'a', tag: 'nonsense' }, { id: 'm1/b', machine: 'm1', tag: 'data' }, { name: 'no id' }], edges: [{ from: 'a' }, { from: 'a', to: 'gone', what: 'x' }, { from: 'a', to: 'm1/b', cross: true }], networks: [{ name: 'n' }] } }));
  try {
    await page.goto(`${MON}/#tab=endpoints&q=no-spark`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
    const row = (await page.textContent('table.eps tr.ep')) || '';
    expect(/no-spark-no-percentiles/.test(row), `the odd row is not in the table: "${row}"`);
    const tabs = await page.$$eval('#views button', (bs) => bs.map((b) => b.textContent));
    expect(tabs.join('|') === 'host|containers|endpoints|calls|deploys|mod|settings', `the tabs read ${tabs.join(', ')}`);
    await page.click('#views button[data-id="calls"]');
    await page.waitForSelector('table.eps tr.ep', { timeout: 10000 });
    await page.click('#views button[data-id="containers"]');
    await page.goto(`${MON}/#tab=containers&view=arch`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('svg g.node', { timeout: 10000 });
    await page.goto(`${MON}/#tab=host`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.mcard, .target', { timeout: 10000 });
    await page.waitForTimeout(6000);
    const ok = await page.getAttribute('#status', 'data-ok');
    const said = (await page.getAttribute('#status', 'data-tip')) || '';
    expect(ok === 'true', `the status dot is not ok: "${said}"`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    const before = loads;
    flip = true;
    const until = Date.now() + 15000;
    while (loads === before && Date.now() < until) await page.waitForTimeout(250);
    expect(loads > before, 'a new monitor build did not reload the page');
    await page.waitForTimeout(6000);
    expect(loads === before + 1, `the page reloaded ${loads - before} times for one new build`);
    return 'missing spark and fields, a broken graph answer and a new build: the page keeps drawing, reloads once';
  } finally {
    await context.close();
  }
}

const SHA = (c) => c.repeat(40);
const DEPLOY_FIXTURE = {
  from: 'hub',
  tried: [],
  log: {
    event_days: 7,
    deploys: [
      { id: 9, release: 'v680', commit: SHA('c'), subject: 'pages: keep old builds (#750)', pr: 750, deployed_by: 'billy', build: 'ccccccc', deployed_at: '2026-12-10T15:30:00Z' },
      { id: 8, release: 'v679', commit: SHA('b'), subject: 'Merge pull request #748 from x/y', pr: 748, deployed_by: 'eve', build: 'bbbbbbb', deployed_at: '2026-07-04T03:05:00Z' },
      { id: 7, release: 'v678', commit: SHA('a'), subject: 'no pr here', pr: null, deployed_by: '', build: 'aaaaaaa', deployed_at: '2026-12-01T00:00:00Z' },
      { id: 6, release: 'v677', commit: 'not-hex', subject: '', pr: 'x', deployed_by: 'billy', build: '', deployed_at: 'garbage' },
      null,
      { id: 5 },
    ],
    events: [
      { hour: '2026-12-10T15:00:00Z', build: 'bbbbbbb', kind: 'chunk_reload', n: 5 },
      { hour: '2026-12-10T15:00:00Z', build: 'bbbbbbb', kind: 'chunk_stuck', n: 1 },
      { hour: '2026-12-10T14:00:00Z', build: 'bbbbbbb', kind: 'chunk_reload', n: 2 },
      { hour: '2026-12-10T14:00:00Z', build: 'zzzzzzz', kind: 'chunk_reload', n: 'x' },
      { build: 'bbbbbbb' },
    ],
  },
  machines: [
    {
      name: 'hub', hub: true, reported: true, agent_build: 'ccccccc',
      pages: {
        current: 'ccccccc', files: 70, bytes: 3_000_000, loose_files: 0, loose_bytes: 0, truncated: false, scanned_at: '2026-12-10T15:31:00Z',
        releases: [
          { seq: 3, build: 'ccccccc', published_at: '2026-12-10T15:29:00Z', listed: 30, present: 30, bytes: 1_200_000, new_files: 10, new_bytes: 400_000, current: true },
          { seq: 2, build: 'bbbbbbb', published_at: '2026-12-09T15:29:00Z', listed: 30, present: 30, bytes: 1_100_000, new_files: 12, new_bytes: 450_000, current: false },
          { seq: 1, build: 'aaaaaaa', published_at: '2026-12-01T00:00:00Z', listed: 30, present: 28, bytes: 900_000, new_files: 30, new_bytes: 900_000, current: false },
          { seq: 0, build: 'previous', published_at: null, listed: 4, present: 4, bytes: 10_000, new_files: 4, new_bytes: 10_000, current: false },
          null,
        ],
      },
    },
    {
      name: 'eve', hub: false, reported: true, agent_build: 'ccccccc',
      pages: { current: 'ccccccc', files: 40, bytes: 2_000_000, loose_files: 2, loose_bytes: 5000, truncated: false, scanned_at: '2026-12-10T15:31:00Z', releases: [{ seq: 2, build: 'ccccccc', published_at: '2026-12-10T15:29:00Z', listed: 30, present: 30, bytes: 1_200_000, new_files: 10, new_bytes: 400_000, current: true }] },
    },
    { name: 'old-box', hub: false, reported: true, agent_build: '0ld0ld0', pages: null },
  ],
  now: '2026-12-10T15:32:00Z',
};

async function deploysTab(browser, MON) {
  const context = await signedIn(browser, MON, { viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/\/api\/monitor\/deploys$/, (route) => route.fulfill({ json: DEPLOY_FIXTURE }));
  try {
    await page.goto(`${MON}/#tab=deploys`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('table.dps tbody tr td a', { timeout: 20000 });
    const tables = await page.$$eval('table.dps', (ts) => ts.map((t) => ({
      heads: [...t.querySelectorAll('thead th')].map((h) => h.textContent),
      rows: [...t.querySelectorAll('tbody tr')].map((r) => ({ cls: r.className, cells: [...r.children].map((c) => c.textContent), links: [...r.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]) })),
    })));
    expect(tables.length === 2, `${tables.length} tables: want deploys and builds on disk`);
    const [log, builds] = [tables[0], tables[1]];
    const col = (t, name) => t.heads.indexOf(name);
    expect(['release', 'commit', 'pr', 'deployed', 'by', 'build', 'served', 'hub', 'eve', 'rel', 'stk'].every((h) => log.heads.includes(h)), `the deploy table heads read ${log.heads.join(', ')}`);
    expect(!log.heads.includes('old-box'), 'a machine that reports no pages got a column');
    expect(log.rows.length === 4, `${log.rows.length} deploy rows, want 4 (a null and a row with no release dropped)`);
    const [v680, v679, v678, v677] = log.rows;
    expect(v680.cls.includes('cur') && v680.cells[col(log, 'served')] === 'current', `the newest deploy is not current: ${v680.cells.join(' | ')}`);
    const repo = 'https://github.com/ZeroNerodaHero/slop-stream-architecture';
    expect(JSON.stringify(v680.links) === JSON.stringify([['ccccccc', `${repo}/commit/${SHA('c')}`], ['#750', `${repo}/pull/750`]]), `v680 links ${JSON.stringify(v680.links)}`);
    expect(v680.cells[col(log, 'deployed')] === 'Dec 10, 09:30 CT', `15:30Z shows as ${v680.cells[col(log, 'deployed')]}, want Dec 10, 09:30 CT`);
    expect(v679.cells[col(log, 'deployed')] === 'Jul 3, 22:05 CT', `summer time shows as ${v679.cells[col(log, 'deployed')]}, want Jul 3, 22:05 CT`);
    expect(v679.cells[col(log, 'served')] === 'served' && v679.cells[col(log, 'hub')] === '✓' && v679.cells[col(log, 'eve')] === '·', `v679: ${v679.cells.join(' | ')}`);
    expect(v679.cells[col(log, 'rel')] === '7' && v679.cells[col(log, 'stk')] === '1', `v679 counts ${v679.cells[col(log, 'rel')]}/${v679.cells[col(log, 'stk')]}, want 7/1`);
    expect(/^28\/30/.test(v678.cells[col(log, 'hub')]) && v678.cells[col(log, 'by')] === '—' && v678.links.length === 1, `v678: ${v678.cells.join(' | ')}`);
    expect(!v677.links.length && v677.cells[col(log, 'deployed')] === '—' && v677.cells[col(log, 'served')] === '—', `a deploy with a bad commit and time: ${v677.cells.join(' | ')}`);
    const bc = (name) => builds.heads.indexOf(name);
    expect(bc('hub') > 0 && bc('eve') > bc('hub') && bc('old-box') < 0, `the builds heads read ${builds.heads.join(', ')}`);
    const [bc3, bb, ba, bprev] = builds.rows;
    expect(builds.rows.length === 4 && bc3.cls.includes('cur') && bc3.cells[0] === 'ccccccc' && bc3.cells[bc('hub')] === 'current' && bc3.cells[bc('eve')] === 'current', `builds row ccccccc: ${bc3 && bc3.cells.join(' | ')}`);
    expect(bb.cells[0] === 'bbbbbbb' && bb.cells[1] === 'v679' && bb.cells[bc('hub')] === 'kept' && bb.cells[bc('eve')] === '—' && bb.cells[bc('reloads')] === '7' && bb.cells[bc('stuck')] === '1', `builds row bbbbbbb: ${bb.cells.join(' | ')}`);
    expect(ba.cells[0] === 'aaaaaaa' && ba.cells[bc('hub')] === 'partial 28/30' && ba.cells[bc('eve')] === '—', `builds row aaaaaaa: ${ba.cells.join(' | ')}`);
    expect(bprev.cells[0] === 'before retention', `the last builds row reads ${bprev.cells[0]}`);
    const heads = await page.$$eval('.dpblk h2', (hs) => hs.map((h) => h.textContent));
    expect(heads.some((h) => /old-box.*no pages reported/.test(h)), `old-box says nothing about its missing pages: ${heads.join(' / ')}`);
    const eveTip = await page.$eval('#dp-builds th.mach .tipped[data-k="eve"]', (t) => t.dataset.tip);
    expect(/2 loose/.test(eveTip), `eve's loose files are not said: ${eveTip}`);
    const views = await page.$$eval('.dpside button[data-sub]', (bs) => bs.map((b) => `${b.dataset.sub} ${b.getAttribute('aria-selected')} ${b.querySelector('.n').textContent}`));
    expect(views.join(', ') === 'deploys true 4, builds false 4, timeline false 6', `the sidebar reads ${views.join(', ')}`);
    expect(await page.isHidden('#dp-builds') && await page.isHidden('#dp-timeline'), 'builds or timeline show on the deploys view');
    await page.click('.dpside button[data-sub="timeline"]');
    expect(/[#&]sub=timeline(&|$)/.test(await page.evaluate(() => location.hash)) && await page.isVisible('#dp-timeline') && await page.isHidden('table.dps >> nth=0'), 'the timeline does not take over the pane and the hash');
    const marks = await page.$$eval('#dp-timeline .mark.spike', (ms) => ms.map((m) => m.textContent));
    expect(marks.length === 2 && /^old page reloads5 reloadson v679 · bbbbbbbstuck 1/.test(marks[0]), `old page reload markers: ${marks.join(' / ')}`);
    const disk = await page.$$eval('#dp-timeline .mark:not(.spike)', (ms) => ms.map((m) => m.textContent));
    expect(disk.some((t) => /bbbbbbb.*hub kept/.test(t)) && disk.some((t) => /aaaaaaa.*hub 28\/30/.test(t)), `on disk marks: ${disk.join(' / ')}`);
    await page.click('#dp-timeline .tcard >> nth=1');
    expect(await page.evaluate(() => document.querySelector('.dpdr').classList.contains('on') && document.querySelector('#dp-timeline .tcard[aria-pressed="true"]') === document.querySelectorAll('#dp-timeline .tcard')[1]), 'a timeline card does not open its deploy');
    await page.click('.dpside button[data-sub="deploys"]');
    expect(await page.isHidden('#ranges'), 'the range buttons show on the deploys tab');
    await page.setViewportSize({ width: 420, height: 900 });
    const narrow = await page.$eval('table.dps', (t) => [...t.querySelectorAll('thead th')].filter((h) => getComputedStyle(h).display !== 'none').map((h) => h.textContent));
    expect(!narrow.includes('build') && narrow.includes('served') && narrow.includes('hub'), `at 420px the deploy table shows ${narrow.join(', ')}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `${log.rows.length} deploys, current marked, commit and pr linked, times in CT across daylight saving, served/pruned/partial per machine, ${builds.rows.length} builds in one table, a machine with no pages says why, a sidebar of deploys, builds and a timeline with old page reloads, narrow drops the build column`;
  } finally {
    await context.close();
  }
}

async function deploysThousand(browser, MON) {
  const context = await signedIn(browser, MON, { viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const hex = (n) => n.toString(16).padStart(7, '0');
  const deploys = Array.from({ length: 1000 }, (_, k) => {
    const id = 2000 - k;
    return { id, release: `v${id}`, commit: hex(id).repeat(6).slice(0, 40), subject: `change ${id} (#${id})`, pr: id, deployed_by: 'billy', build: k === 950 ? 'old0950' : hex(id), deployed_at: new Date(Date.UTC(2026, 11, 10) - k * 3600e3).toISOString() };
  });
  const asked = [];
  await page.route(/\/api\/monitor\/deploys(\?|$)/, (route) => {
    const u = new URL(route.request().url());
    asked.push(u.search);
    const have = u.searchParams.get('have');
    const log = { version: 3, count: 1000, keep: 1000, events: [], event_days: 7, ...(have === '3' ? { same: true } : { deploys }) };
    const pages = { current: hex(2000), files: 10, bytes: 1000, loose_files: 0, loose_bytes: 0, scanned_at: '2026-12-10T00:00:00Z', releases: [{ seq: 1, build: 'old0950', published_at: '2026-11-01T00:00:00Z', listed: 3, present: 3, bytes: 300, new_files: 3, new_bytes: 300, current: false }] };
    route.fulfill({ json: { from: 'hub', tried: [], log, machines: [{ name: 'hub', hub: true, reported: true, pages }], now: new Date().toISOString() } });
  });
  try {
    await page.goto(`${MON}/#tab=deploys`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('table.dps tbody tr td a', { timeout: 20000 });
    const rows = () => page.$$eval('table.dps', (ts) => ts[0].querySelectorAll('tbody tr').length);
    expect((await rows()) === 100, `${await rows()} rows before the toggle, want the newest 100`);
    expect((await page.textContent('.dpall')) === 'show all 1000', `the toggle reads ${await page.textContent('.dpall')}`);
    const tag = await page.evaluate(() => document.querySelectorAll('table.dps')[1].querySelector('tbody tr').children[1].textContent);
    expect(tag === 'v1050', `the build kept from deploy 951 maps to ${tag}, want v1050`);
    const t0 = Date.now();
    await page.click('.dpall');
    await page.waitForFunction(() => document.querySelectorAll('table.dps')[0].querySelectorAll('tbody tr').length === 1000, null, { timeout: 5000 });
    const ms = Date.now() - t0;
    expect((await page.textContent('.dpall')) === 'show newest 100', 'the toggle does not offer the newest 100 back');
    const last = await page.$eval('table.dps tbody tr:last-child', (r) => r.children[0].textContent);
    expect(last === 'v1001', `the last row is ${last}, want v1001`);
    await page.click('#views button[data-id="host"]');
    await page.click('#views button[data-id="deploys"]');
    await page.waitForFunction(() => document.querySelectorAll('table.dps').length > 0, null, { timeout: 5000 });
    await page.waitForTimeout(300);
    expect(asked.some((q) => q === '?have=3'), `the page never sent the version it has: ${asked.join(' ')}`);
    expect((await rows()) === 1000, `after a same answer the table has ${await rows()} rows`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `1000 deploys: the newest 100 first, all 1000 in ${ms} ms on the toggle, a build kept from deploy 951 maps to its tag, a same answer keeps the rows`;
  } finally {
    await context.close();
  }
}

const TIMING_FIXTURE = (() => {
  const line = (target, kind, dir, method, name, src, n, sumMs, p99, extra = {}) => ({ target, key: `${src}|${kind}|${dir}|${method}|${name}`, kind, dir, method, name, src, n, rate: n / 3600, e4: 0, e5: 0, err: 0, mean: sumMs / n, p50: p99 / 3, p95: p99 / 1.5, p99, max: p99 * 2, sum_ms: sumMs, msgs: 0, bytes: 0, msgs_rate: 0, bytes_rate: 0, open: 0, open_peak: 0, ...extra });
  const rows = [];
  for (const target of ['test-machine', 'eve-thinkpad-t490']) {
    rows.push(
      line(target, 'http', 'in', 'GET', '/api/health', 'api', 1200, 600, 2),
      line(target, 'http', 'in', 'GET', '/api/users/{name}', 'api', 800, 9600, 60, { e4: 12 }),
      line(target, 'http', 'in', 'POST', '/api/errors', 'api', 40, 520, 30, { e5: 1 }),
      line(target, 'ws', 'in', 'GET', '/rt', 'events', 300, 2100, 25),
      line(target, 'session', 'in', 'ws', '/rt', 'events', 120, 3600000, 900000, { open: 14, msgs: 9000, bytes: 4e6, msgs_rate: 2.5, bytes_rate: 1100 }),
      line(target, 'session', 'out', 'ws', '/rt', 'events', 120, 3600000, 900000, { msgs: 40000, bytes: 9e6, msgs_rate: 11, bytes_rate: 2500 }),
      line(target, 'http', 'inter', 'GET', '/health', 'video', 240, 96, 1),
    );
  }
  const sum = (target, kind, dir) => {
    const mine = rows.filter((r) => (target === null || r.target === target) && r.kind === kind && r.dir === dir);
    const n = mine.reduce((a, r) => a + r.n, 0);
    const sumMs = mine.reduce((a, r) => a + r.sum_ms, 0);
    return { ...line(target, kind, dir, '', '', '', n, sumMs, Math.max(...mine.map((r) => r.p99))), e4: mine.reduce((a, r) => a + r.e4, 0), e5: mine.reduce((a, r) => a + r.e5, 0) };
  };
  const totals = [];
  for (const target of [null, 'test-machine', 'eve-thinkpad-t490']) totals.push(sum(target, 'http', 'in'), sum(target, 'ws', 'in'), sum(target, 'http', 'inter'));
  return { rows, totals };
})();

async function timingsFixture(page) {
  await page.route(/\/api\/monitor\/timings\?/, (route) => {
    const range = new URL(route.request().url()).searchParams.get('range') || '1h';
    route.fulfill({ json: { range, now: new Date().toISOString(), rows: TIMING_FIXTURE.rows, totals: TIMING_FIXTURE.totals, dropped: {} } });
  });
}

async function cardsStayFixed(browser, MON) {
  const context = await signedIn(browser, MON, { viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await timingsFixture(page);
  const cards = () => page.$$eval('.strip .card[data-card]', (cs) => cs.map((c) => `${c.dataset.card}=${c.textContent}`));
  const pressed = () => page.$$eval('.strip .card[data-card][aria-pressed="true"]', (cs) => cs.map((c) => c.dataset.card));
  const tableRows = () => page.$$eval('table.eps tr.ep', (rs) => rs.map((r) => r.textContent));
  const search = async (q) => {
    await page.fill('input.tq', q);
    await page.waitForTimeout(150);
  };
  try {
    await page.goto(`${MON}/#tab=endpoints&box=all`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('table.eps tr.ep', { timeout: 20000 });
    const before = await cards();
    const ids = before.map((c) => c.split('=')[0]);
    expect(['in|http', 'in|ws', 'in|session-ws', 'out|session-ws', 'inter|http'].every((id) => ids.includes(id)), `the cards are ${ids.join(', ')}`);
    for (const q of ['few', 'health', 'users', 'video']) {
      await search(q);
      const now = await cards();
      expect(JSON.stringify(now) === JSON.stringify(before), `a search of "${q}" changed the cards: ${now.join(' / ')}`);
      expect(await page.isVisible('.strip'), `a search of "${q}" hid the card row`);
    }
    await search('few');
    expect(!(await tableRows()).length && /nothing matches/.test(await page.textContent('table.eps tbody')), 'a search with no match does not say nothing matches');
    await search('');
    const all = (await tableRows()).length;
    await page.click('.strip .card[data-card="in|http"]');
    expect(JSON.stringify(await pressed()) === '["in|http"]', `after a click the pressed cards are ${await pressed()}`);
    const httpRows = await tableRows();
    expect(httpRows.length === 6 && httpRows.every((r) => /\/api\//.test(r)), `the http card left ${httpRows.length} rows`);
    expect(JSON.stringify((await cards()).map((c) => c.split('=')[0])) === JSON.stringify(ids), 'a click moved the cards');
    await search('users');
    const both = await tableRows();
    expect(both.length === 2 && both.every((r) => r.includes('/api/users/{name}')), `the card and the search together left ${both.length} rows`);
    await search('rt');
    expect(!(await tableRows()).length && JSON.stringify(await pressed()) === '["in|http"]', 'a search outside the picked card did not leave an empty table with the card still picked');
    await search('');
    await page.click('.strip .card[data-card="in|http"]');
    expect(!(await pressed()).length && (await tableRows()).length === all, 'a second click did not clear the pick');
    await page.click('.strip .card[data-card="in|ws"]');
    await page.click('.strip .card[data-card="inter|http"]', { modifiers: ['Shift'] });
    expect(JSON.stringify((await pressed()).sort()) === JSON.stringify(['in|ws', 'inter|http'].sort()), `shift-click picked ${await pressed()}`);
    expect((await tableRows()).length === 4, `two cards left ${(await tableRows()).length} rows`);
    await page.click('.strip .allc');
    expect(!(await pressed()).length && (await tableRows()).length === all, '"all" did not clear the pick');
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `${ids.length} cards that no search hides, moves or recounts; a click picks and a second click or "all" clears; shift adds; the search and the card narrow the table together; "few" leaves the cards over nothing matches`;
  } finally {
    await context.close();
  }
}

const SENSORS = { cpu_temp: 88, cpu_from: 'coretemp Package id 0', core_temp: 91, fans: [{ name: 'thinkpad', value: 3100 }], battery: { pct: 84, status: 'charging', ac: true }, cpu_mhz: 2100, cpu_mhz_max: 4200, throttles: 12, throttled: 0 };

async function sensorsPanel(browser, MON) {
  const context = await signedIn(browser, MON, { viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let names = [];
  await page.route(/\/api\/monitor$/, rewrite((j) => {
    names = (j.targets || []).map((t) => t.name);
    for (const t of j.targets || []) {
      if (!t.metrics || !t.metrics.host) continue;
      if (t.name === names[0]) t.metrics.host.sensors = SENSORS;
      else delete t.metrics.host.sensors;
    }
  }));
  await page.route(/\/api\/monitor\/metrics\?/, async (route) => {
    const target = new URL(route.request().url()).searchParams.get('target');
    await rewrite((j) => {
      if (!j.latest || !j.latest.host) return;
      if (target !== names[0]) {
        delete j.latest.host.sensors;
        return;
      }
      const n = j.t.length;
      j.latest.host.sensors = SENSORS;
      j.host.cpu_temp = j.t.map((_, i) => 60 + (28 * i) / Math.max(1, n - 1));
      j.host.core_temp = j.host.cpu_temp.map((v) => v + 3);
      j.host.cpu_mhz = j.t.map(() => 2100);
      j.host.throttled = j.t.map((_, i) => (i === n - 1 ? 1 : 0));
      j.zones = { nvme: j.t.map(() => 41), acpitz: j.t.map(() => 50), gone: j.t.map(() => null) };
    })(route);
  });
  const tile = (label) => page.$eval(`.host .charts > .tile:has(.label:text-is("${label}"))`, (t) => ({
    value: t.querySelector('.value').textContent.replace(/\s+/g, ' ').trim(),
    hot: !!t.querySelector('.value .t-hot'),
    legend: [...t.querySelectorAll('.legend span')].map((s) => s.textContent),
    clipped: t.querySelector('.value').scrollWidth > t.querySelector('.value').clientWidth + 1,
    inside: [...t.children].every((c) => c.getBoundingClientRect().bottom <= t.getBoundingClientRect().bottom + 0.5),
  })).catch(() => null);
  try {
    await page.goto(`${MON}/#tab=host`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.mcard', { timeout: 20000 });
    await page.goto(`${MON}/#tab=host&box=${encodeURIComponent(names[0])}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.host .charts > .tile:has(.label:text-is("temp"))', { timeout: 20000 });
    const labels = await page.$$eval('.host .charts > .tile .label', (ls) => ls.map((l) => l.textContent));
    expect(labels.slice(0, 5).join('|') === 'cpu|load|temp|clock|memory', `the panels run ${labels.join(', ')}`);
    const temp = await tile('temp');
    expect(temp.value === '88°C · hottest core 91°C · fan 3100 rpm · battery 84% charging', `the temp header reads "${temp.value}"`);
    expect(temp.hot, 'an 88°C package is not red');
    expect(temp.legend.join('|') === 'package|hottest core|nvme|acpitz|throttled', `the temp legend reads ${temp.legend.join(', ')}`);
    const clock = await tile('clock');
    expect(clock.value === '2.10 GHz · 12 throttles', `the clock header reads "${clock.value}"`);
    const cols = await page.$eval('.host .charts', (g) => getComputedStyle(g).gridTemplateColumns.split(' ').length);
    expect(cols === 6, `the host grid has ${cols} columns at 1440`);
    for (const l of labels) {
      const t = await tile(l);
      expect(t && !t.clipped && t.inside, `the ${l} panel cuts its header or spills its legend`);
    }
    const card = await page.$eval(`.mcard[data-box="${names[0]}"]`, (c) => ({ text: c.querySelector('.mstats').textContent, full: !!c.querySelector('.mstats > span:last-child .meter i.full') }));
    expect(/temp 88°/.test(card.text) && card.full, `the box card reads "${card.text}"`);
    if (names[1]) {
      const other = await page.$eval(`.mcard[data-box="${names[1]}"]`, (c) => c.textContent);
      expect(!/temp/.test(other), `a box with no sensors shows a temp: "${other}"`);
      await page.goto(`${MON}/#tab=host&box=${encodeURIComponent(names[1])}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.host .charts > .tile:has(.label:text-is("cpu"))', { timeout: 20000 });
      await page.waitForTimeout(500);
      expect(!(await tile('temp')) && !(await tile('clock')), 'a box with no sensors shows a temp or clock panel');
    }
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `temp panel after load with the package red at 88°C, hottest core, fan and battery in the header, zones and throttles in the legend; a clock panel; a temp stat on the card; six half-size columns at 1440 with nothing cut${names[1] ? '; the box with no sensors shows neither' : ''}`;
  } finally {
    await context.close();
  }
}

async function machineRowAndSidebar(browser, MON) {
  const context = await signedIn(browser, MON, { viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const sideWidth = () => page.evaluate(() => Math.round(document.querySelector('.host > aside.side').getBoundingClientRect().width));
  const chartWidth = () => page.evaluate(() => { const c = document.querySelector('.host .tile canvas'); return c ? c.width : 0; });
  const saved = () => page.evaluate(() => localStorage.getItem('stats.sideWidth'));
  const cutValues = () => page.evaluate(() => [...document.querySelectorAll('.host .charts > .tile')].filter((tile) => {
    const v = tile.querySelector('.value');
    const right = tile.getBoundingClientRect().right;
    return v && (v.scrollWidth > v.clientWidth + 1 || [...v.querySelectorAll('.vp')].some((p) => p.getBoundingClientRect().right > right + 0.5));
  }).map((tile) => `${tile.querySelector('.label').textContent}: ${tile.querySelector('.value').textContent}`));
  const drag = async (dx) => {
    const g = await page.$('.host > .grip');
    const b = await g.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) await page.mouse.move(x + (dx * i) / 8, y);
    await page.mouse.up();
  };
  try {
    const state = await (await context.request.get(`${MON}/api/monitor`)).json();
    const names = state.targets.map((t) => t.name);
    expect(names.length > 0, 'the monitor watches no box');
    const many = names.length > 1;
    const hashBox = () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get('box');
    const selected = () => page.$$eval('.mrow .mcard.on', (as) => as.map((a) => a.dataset.box).join(','));
    const sideBox = () => page.evaluate(() => { const c = document.querySelector('.host aside.side [data-name]'); return c ? c.dataset.name : null; });

    await page.goto(MON, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.mrow .mcard', { timeout: 20000 });
    await page.waitForSelector('.host > .grip', { timeout: 20000 });
    const cards = await page.$$eval('.mrow .mcard[data-box]', (as) => as.map((a) => a.dataset.box));
    expect(cards.join(',') === names.join(','), `the row has ${cards.join(',')} for boxes ${names.join(',')}`);
    expect((await selected()) === names[0], `the first box is not the one selected: "${await selected()}"`);
    expect((await sideBox()) === names[0], `the sidebar shows ${await sideBox()}, not ${names[0]}`);
    expect(!(await page.$('#back')), 'there is still a back button');
    expect(!(await page.isVisible('#box')), 'the host tab shows the box picker beside the row');
    const rowTop = await page.$eval('.mrow', (r) => r.getBoundingClientRect().bottom);
    const hostTop = await page.$eval('.host', (h) => h.getBoundingClientRect().top);
    expect(rowTop <= hostTop, `the row (bottom ${rowTop}) is not above the host view (top ${hostTop})`);

    let pick = names[0];
    let containers = 'one box';
    if (many) {
      pick = (state.targets.find((t, i) => i > 0 && t.status === 'up') || state.targets[1]).name;
      await page.click(`.mrow .mcard[data-box="${pick}"]`);
      await page.waitForFunction((b) => document.querySelector('.mrow .mcard.on')?.dataset.box === b, pick, { timeout: 10000 });
      expect(hashBox() === pick, `selecting ${pick} gave ${page.url()}`);
      expect((await sideBox()) === pick, `selecting ${pick} shows ${await sideBox()} in the sidebar`);
      expect((await page.$$('.mrow .mcard')).length === names.length, 'selecting a box changed the row');
      await page.goBack();
      await page.waitForFunction((b) => document.querySelector('.mrow .mcard.on')?.dataset.box === b, names[0], { timeout: 10000 });
      await page.goForward();
      await page.waitForFunction((b) => document.querySelector('.mrow .mcard.on')?.dataset.box === b, pick, { timeout: 10000 });
      const last = names[names.length - 1];
      await page.goto(`${MON}/#box=${encodeURIComponent(last)}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction((b) => document.querySelector('.mrow .mcard.on')?.dataset.box === b, last, { timeout: 10000 });
      await page.click(`.mrow .mcard[data-box="${pick}"]`);
      await page.waitForFunction((b) => document.querySelector('.mrow .mcard.on')?.dataset.box === b, pick, { timeout: 10000 });

      const fleet = await (await context.request.get(`${MON}/api/monitor/machines`)).json();
      const want = (fleet.machines || []).map((m) => m.name).sort();
      await page.click('#views button[data-id="containers"]');
      await page.waitForSelector('.fleet .fcard', { timeout: 15000 });
      const shownCards = (await page.$$eval('.fleet .fcard[data-box]', (cs) => cs.map((c) => c.dataset.box))).sort();
      expect(shownCards.join(',') === want.join(','), `with ${pick} picked on the host tab, containers shows ${shownCards.join(',')} of ${want.join(',')}`);
      expect(!(await page.isVisible('#box')), 'the containers machines view shows a box picker');
      await page.click('button[aria-pressed]:has-text("table and graphs")');
      await page.waitForTimeout(500);
      expect(!(await page.isVisible('#box')), 'the containers table shows a box picker');
      await page.click('#views button[data-id="host"]');
      await page.waitForFunction((b) => document.querySelector('.mrow .mcard.on')?.dataset.box === b, pick, { timeout: 10000 });
      containers = `containers shows all ${want.length} machines with ${pick} picked`;
    }
    await page.waitForSelector('.host > .grip', { timeout: 10000 });

    const start = await sideWidth();
    expect(Math.abs(start - 360) <= 1, `the sidebar starts at ${start}px`);
    const tiles = await page.$$eval('.host .charts > .tile', (ts) => ts.length);
    const cut1 = await cutValues();
    expect(!cut1.length, `tile values cut off: ${cut1.join(' | ')}`);
    const wide = await chartWidth();
    await drag(-120);
    const grown = await sideWidth();
    expect(Math.abs(grown - 480) <= 2, `dragging 120px left made the sidebar ${grown}px`);
    if (wide) {
      await page.waitForTimeout(300);
      const narrow = await chartWidth();
      expect(narrow < wide, `the graphs did not redraw narrower: ${wide} to ${narrow}`);
    }
    await drag(-600);
    expect((await sideWidth()) === 600, `the sidebar went past 600px: ${await sideWidth()}`);
    await page.waitForTimeout(200);
    const cut2 = await cutValues();
    expect(!cut2.length, `tile values cut off beside a 600px sidebar: ${cut2.join(' | ')}`);
    await drag(500);
    expect((await sideWidth()) === 180, `the sidebar went under 180px: ${await sideWidth()}`);
    await drag(120);
    await drag(-120);
    const kept = await sideWidth();
    expect(Number(await saved()) === kept, `localStorage has ${await saved()} for a ${kept}px sidebar`);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.host > .grip', { timeout: 20000 });
    expect((await sideWidth()) === kept, `after a reload the sidebar is ${await sideWidth()}px, was ${kept}px`);
    await page.waitForTimeout(6000);
    expect((await sideWidth()) === kept, `a poll moved the sidebar to ${await sideWidth()}px`);

    await page.dblclick('.host > .grip');
    expect(Math.abs((await sideWidth()) - 360) <= 1, `double-click left the sidebar at ${await sideWidth()}px`);
    expect((await saved()) === null, `double-click left ${await saved()} in localStorage`);

    await page.setViewportSize({ width: 600, height: 900 });
    await page.waitForTimeout(200);
    expect(!(await page.isVisible('.host > .grip')), 'the grip shows on a narrow screen');
    expect(await page.isVisible('.mrow .mcard.on'), 'the row is gone on a narrow screen');
    const row = await page.$eval('.mrow', (r) => ({ sw: r.scrollWidth, cw: r.clientWidth, h: r.getBoundingClientRect().height }));
    expect(row.h < 120, `the row is ${row.h}px high on a narrow screen`);
    if (names.length >= 3) expect(row.sw > row.cw, `the row does not scroll sideways at 600px: ${JSON.stringify(row)}`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `a row of ${names.length} machine cards above the host view, ${tiles} tiles with no value cut off beside a 360 or 600px sidebar, ${many ? `select ${pick}, browser back and forward, #box= in the url, ${containers}, ` : ''}drag 360 to ${grown}px, clamped 180 to 600, reload keeps ${kept}px, double-click resets, no grip at 600px wide`;
  } finally {
    await context.close();
  }
}

async function architectureEveryMachine(browser, MON) {
  const context = await signedIn(browser, MON, { viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const hashOf = (k) => new URLSearchParams(new URL(page.url()).hash.slice(1)).get(k);
  const drawn = () => page.evaluate(() => {
    const svg = document.querySelector('svg.arch');
    const op = (g) => Number(getComputedStyle(g).opacity);
    return {
      filtered: svg.classList.contains('filtered'),
      heads: [...svg.querySelectorAll('g.ghead')].map((g) => g.dataset.group),
      roots: svg.querySelectorAll('g.node.root').length,
      ctl: svg.querySelectorAll('g.ctl').length,
      cards: svg.querySelectorAll('g.node[data-id]').length,
      ids: [...svg.querySelectorAll('g.node[data-id]:not(.rset), g.rset g.inst[data-id]')].map((g) => g.dataset.id),
      sets: [...svg.querySelectorAll('g.rset')].map((g) => ({ id: g.dataset.id, rows: [...g.querySelectorAll('g.inst')].map((r) => r.dataset.id) })),
      tagged: svg.querySelectorAll('g.node[data-id] rect.tg').length,
      cross: svg.querySelectorAll('g.edge.x-box').length,
      hit: [...svg.querySelectorAll('g.node[data-id].fm')].flatMap((g) => {
        if (!g.classList.contains('rset')) return [g.dataset.id];
        const marked = [...g.querySelectorAll('g.inst.im')];
        return (marked.length ? marked : [...g.querySelectorAll('g.inst')]).map((r) => r.dataset.id);
      }),
      dimmed: [...svg.querySelectorAll('g.node[data-id]:not(.fm)')].filter((g) => op(g) < 0.9).length,
      litEdges: [...svg.querySelectorAll('g.edge.fe')].filter((g) => op(g) > 0.9).length,
    };
  });
  const overlaps = () => page.evaluate(() => {
    const bs = [...document.querySelectorAll('svg.arch g.node')].map((g) => ({ id: g.dataset.id || g.dataset.group || 'fleet', r: g.querySelector('rect.box').getBoundingClientRect() }));
    const out = [];
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i].r, b = bs[j].r;
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`${bs[i].id} and ${bs[j].id}`);
    }
    return out;
  });
  try {
    const state = await (await context.request.get(`${MON}/api/monitor`)).json();
    const g = await (await context.request.get(`${MON}/api/monitor/architecture`)).json();
    const names = state.targets.map((t) => t.name);
    expect(g.machines.map((m) => m.name).sort().join(',') === [...names].sort().join(','), `the graph has machines ${g.machines.map((m) => m.name).join(',')} for boxes ${names.join(',')}`);
    const containers = g.nodes.filter((n) => !n.outside && !n.remote);
    const setKey = (n) => `${n.machine || ''}/${n.project || ''}/${n.role || n.service.replace(/-([2-8])$/, '')}`;
    const bySet = new Map();
    for (const n of containers.filter((c) => c.service)) bySet.set(setKey(n), [...(bySet.get(setKey(n)) || []), n.id]);
    const wantSets = [...bySet].filter(([, ids]) => ids.length > 1).map(([k, ids]) => ({ id: `set:${k}`, ids }));
    const folds = wantSets.reduce((a, r) => a + r.ids.length - 1, 0);
    const endOf = new Map(wantSets.flatMap((r) => r.ids.map((id) => [id, r.id])));
    const end = (id) => endOf.get(id) || id;
    expect(containers.every((n) => n.machine && n.id === `${n.machine}/${n.name}` && n.tag), 'a container without its machine, a machine-prefixed id or a tag');

    await page.goto(`${MON}/#tab=containers&view=arch`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('svg.arch g.node', { timeout: 20000 });
    await page.waitForTimeout(500);
    expect(!(await page.isVisible('#box')), 'the architecture shows a box picker');
    let d = await drawn();
    const machineHeads = d.heads.filter((k) => k.startsWith('m:')).map((k) => k.slice(2));
    expect(machineHeads.join(',') === g.machines.map((m) => m.name).join(','), `machine groups ${machineHeads.join(',')} for machines ${g.machines.map((m) => m.name).join(',')}`);
    expect(d.roots === 1, `${d.roots} fleet roots`);
    const outsideHeads = d.heads.filter((k) => k === 'o:').length;
    expect(outsideHeads === (g.nodes.some((n) => n.remote || (n.outside && !n.machine)) ? 1 : 0), `${outsideHeads} outside groups`);
    expect(d.ctl === d.heads.length - outsideHeads + d.cards, `${d.ctl} control edges for ${d.heads.length - outsideHeads} groups under fleet and ${d.cards} cards`);
    expect(d.ids.length === g.nodes.length, `${d.ids.length} nodes drawn of ${g.nodes.length}`);
    const setsDrawn = d.sets.map((r) => `${r.id}=${r.rows.slice().sort().join('+')}`).sort().join(',');
    const setsWanted = wantSets.map((r) => `${r.id}=${r.ids.slice().sort().join('+')}`).sort().join(',');
    expect(setsDrawn === setsWanted, `replica cards ${setsDrawn || 'none'}, want ${setsWanted || 'none'}`);
    expect(d.cards === g.nodes.length - folds, `${d.cards} cards for ${g.nodes.length} nodes in ${wantSets.length} replica sets`);
    const clash = await overlaps();
    expect(!clash.length, `boxes overlap grouped by machine: ${clash.join('; ')}`);
    expect(!d.filtered && d.dimmed === 0, `with no filter ${d.dimmed} nodes are dimmed`);
    expect(d.tagged === g.nodes.filter((n) => !n.outside).length - folds, `${d.tagged} cards carry a tag stripe`);
    const crossing = new Set(g.edges.filter((e) => e.cross && end(e.from) !== end(e.to)).map((e) => `${end(e.from)}|${end(e.to)}|${e.what}`)).size;
    expect(d.cross === crossing, `${d.cross} dashed edges drawn for ${crossing} across machines`);

    const tag = containers[0] ? containers[0].tag : null;
    let filtered = 'no containers to filter';
    if (tag) {
      await page.click(`.afbar .tags button[data-tag="${tag}"]`);
      d = await drawn();
      const want = g.nodes.filter((n) => !n.outside && (['edge', 'app', 'data', 'media', 'ops'].includes(n.tag) ? n.tag : 'other') === tag).map((n) => n.id).sort();
      expect(d.filtered && d.hit.sort().join(',') === want.join(','), `tag ${tag} lit ${d.hit.join(',')}, want ${want.join(',')}`);
      expect(d.ids.length === g.nodes.length, 'the filter removed nodes instead of dimming them');
      expect(d.dimmed === g.nodes.length - want.length || d.dimmed > 0, `tag ${tag} dimmed ${d.dimmed}`);
      expect(hashOf('at') === tag, `the hash has at=${hashOf('at')}`);

      const machine = containers[containers.length - 1].machine;
      await page.click('.afbtn');
      await page.click(`.afmenu [data-k="m"][data-v="${machine}"]`);
      d = await drawn();
      const both = g.nodes.filter((n) => want.includes(n.id) && n.machine === machine).map((n) => n.id).sort();
      expect(d.hit.sort().join(',') === both.join(','), `tag ${tag} on ${machine} lit ${d.hit.join(',')}, want ${both.join(',')}`);
      expect(hashOf('am') === machine, `the hash has am=${hashOf('am')}`);

      const other = containers.find((n) => !both.includes(n.id));
      if (other) {
        await page.fill('.afq', other.name);
        await page.click(`.afmenu [data-k="c"][data-v="${other.id}"]`);
        d = await drawn();
        expect(d.hit.includes(other.id) && d.hit.length === both.length + 1, `adding ${other.id} lit ${d.hit.join(',')}`);
        expect(hashOf('ac') === other.id, `the hash has ac=${hashOf('ac')}`);
      }
      await page.keyboard.press('Escape');
      expect(await page.isHidden('.afmenu'), 'Escape left the filter menu open');
      const lit = d.hit.slice().sort().join(',');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('svg.arch.filtered g.node.fm', { timeout: 20000 });
      d = await drawn();
      expect(d.hit.sort().join(',') === lit, `after a reload the filter lit ${d.hit.join(',')}, was ${lit}`);
      const chips = await page.$$eval('.afchip', (cs) => cs.length);
      expect(chips === (other ? 3 : 2), `${chips} chips for the filter`);
      await page.click('.agrp button[data-group="feature"]');
      await page.waitForSelector('svg.arch g.ghead[data-group^="f:"]', { timeout: 10000 });
      d = await drawn();
      expect(d.hit.sort().join(',') === lit, `grouped by feature the filter lit ${d.hit.join(',')}, was ${lit}`);
      expect(d.ids.length === g.nodes.length, `grouped by feature ${d.ids.length} nodes drawn of ${g.nodes.length}`);
      expect(hashOf('group') === 'feature' && hashOf('at') === tag, `the hash after grouping by feature: ${page.url()}`);
      await page.click('.agrp button[data-group="machine"]');
      await page.waitForSelector('svg.arch g.ghead[data-group^="m:"]', { timeout: 10000 });
      expect(!hashOf('group') && hashOf('at') === tag, `the hash after grouping by machine again: ${page.url()}`);
      await page.click('.afclear');
      d = await drawn();
      expect(!d.filtered && !d.hit.length && d.dimmed === 0, 'clear left the graph filtered');
      expect(!hashOf('at') && !hashOf('am') && !hashOf('ac'), `clear left the hash ${page.url()}`);
      filtered = `tag ${tag}, then ${machine}${other ? `, plus ${other.id}` : ''}: lit and dimmed, kept in the hash and over a reload, clear resets`;
    }

    let tree = 'no containers to group';
    const host = containers[0] && g.machines.find((m) => m.name === containers[0].machine);
    if (host) {
      const members = g.nodes.filter((n) => n.machine === host.name).length;
      await page.click(`svg.arch g.ghead[data-group="m:${host.name}"]`);
      await page.waitForSelector(`svg.arch g.ghead.folded[data-group="m:${host.name}"]`, { timeout: 10000 });
      d = await drawn();
      expect(d.ids.length === g.nodes.length - members, `folding ${host.name} left ${d.ids.length} nodes of ${g.nodes.length}, ${members} on it`);
      expect(hashOf('fold') === `m:${host.name}`, `the hash after folding: ${page.url()}`);
      await page.click(`svg.arch g.ghead[data-group="m:${host.name}"]`);
      await page.waitForSelector(`svg.arch g.ghead:not(.folded)[data-group="m:${host.name}"]`, { timeout: 10000 });
      expect((await drawn()).ids.length === g.nodes.length && !hashOf('fold'), 'unfolding did not bring the containers back');

      await page.goto(`${MON}/#tab=containers&view=arch&group=feature`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('svg.arch g.ghead[data-group^="f:"]', { timeout: 20000 });
      d = await drawn();
      const tags = [...new Set(g.nodes.filter((n) => !n.remote && !(n.outside && !n.machine)).map((n) => (['edge', 'app', 'data', 'media', 'ops'].includes(n.tag) ? n.tag : 'other')))];
      const fheads = d.heads.filter((k) => k.startsWith('f:')).map((k) => k.slice(2));
      expect(fheads.sort().join(',') === tags.sort().join(','), `feature groups ${fheads.join(',')} for tags ${tags.join(',')}`);
      expect(d.ids.length === g.nodes.length && d.roots === 1, `grouped by feature from the url: ${d.ids.length} nodes, ${d.roots} roots`);
      const labels = await page.evaluate((cs) => cs.filter((c) => { const e = document.querySelector(`svg.arch g.node[data-id="${CSS.escape(c.id)}"]`) || (document.querySelector(`svg.arch g.inst[data-id="${CSS.escape(c.id)}"]`) || { closest: () => null }).closest('g.rset'); return !e || !e.textContent.includes(c.machine.slice(0, 10)); }).map((c) => c.id), containers.map((c) => ({ id: c.id, machine: c.machine })));
      expect(!labels.length, `grouped by feature, no machine on ${labels.join(', ')}`);
      const clash2 = await overlaps();
      expect(!clash2.length, `boxes overlap grouped by feature: ${clash2.join('; ')}`);
      expect(await page.getAttribute('.agrp button[data-group="feature"]', 'aria-pressed') === 'true', 'the feature button is not pressed');
      tree = `fleet over ${machineHeads.length} machines, ${host.name} folds and unfolds, by feature ${fheads.length} groups from the url with each container's machine`;
    }

    const shaOf = (n) => (n.revision || (/^[0-9a-f]{7,40}$/.test(String(n.image || '').split('/').pop().split(':')[1] || '') ? String(n.image).split(':').pop() : '')).slice(0, 7);
    const keyOf = (n) => n.role || String(n.service || n.name).replace(/-([2-8])$/, '');
    const runs = containers.filter((n) => n.state === 'running' && shaOf(n));
    const newest = new Map();
    for (const n of runs) {
      const rel = n.release ? Number(n.release.slice(1)) : -1;
      const had = newest.get(keyOf(n));
      if (!had || rel > had.rel) newest.set(keyOf(n), { rel, sha: shaOf(n) });
    }
    const wantOld = runs.filter((n) => n.release && runs.some((m) => keyOf(m) === keyOf(n) && m.release) && shaOf(n) !== newest.get(keyOf(n)).sha).map((n) => n.id).sort();
    const vers = await page.evaluate(() => ({
      shown: [...document.querySelectorAll('svg.arch .ver')].map((t) => (t.closest('g.inst[data-id]') || t.closest('g.node[data-id]')).dataset.id),
      old: [...document.querySelectorAll('svg.arch .ver.vold')].map((t) => (t.closest('g.inst[data-id]') || t.closest('g.node[data-id]')).dataset.id).sort(),
      dotAfter: [...document.querySelectorAll('svg.arch .ver')].filter((t) => {
        const v = t.getBoundingClientRect();
        const box = t.closest('g.inst[data-id]') || t.closest('g.node[data-id]');
        return ![...box.querySelectorAll('rect.hd')].some((d) => { const r = d.getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - (v.top + v.bottom) / 2) < 5 && r.right <= v.left && v.left - r.right < 8; });
      }).map((t) => (t.closest('g.inst[data-id]') || t.closest('g.node[data-id]')).dataset.id),
    }));
    expect(!vers.dotAfter.length, `no status dot just before the version on ${vers.dotAfter.join(', ')}`);
    expect(containers.every((n) => vers.shown.includes(n.id)), `no version on ${containers.filter((n) => !vers.shown.includes(n.id)).map((n) => n.id).join(', ')}`);
    if (runs.some((n) => n.release)) expect(vers.old.join(',') === wantOld.join(','), `outdated in red ${vers.old.join(',') || 'none'}, want ${wantOld.join(',') || 'none'}`);

    let replicas = 'no replicas to collapse';
    if (wantSets.length) {
      const r = wantSets[0], second = r.ids[1];
      await page.goto(`${MON}/#tab=containers&view=arch&ac=${encodeURIComponent(second)}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('svg.arch.filtered g.rset.fm', { timeout: 20000 });
      const marked = await page.$$eval('svg.arch g.rset g.inst.im', (rs) => rs.map((x) => x.dataset.id));
      expect(marked.join(',') === second, `filtering ${second} marked rows ${marked.join(',') || 'none'}`);
      const row = `svg.arch g.rset[data-id="${r.id}"] g.inst[data-id="${second}"]`;
      await page.hover(row);
      const tip = await page.textContent('.arch-wrap .tip b');
      const want = g.nodes.find((n) => n.id === second).name;
      expect(tip === want, `hovering the row tips ${tip}, want ${want}`);
      await page.click(row);
      await page.waitForSelector('.np-head .name', { timeout: 5000 });
      const named = await page.textContent('.np-head .name');
      expect(named === want, `clicking the row opened ${named}, want ${want}`);
      const pinnedRow = await page.$eval(row, (x) => x.classList.contains('ipin'));
      const pinnedCard = await page.$eval(`svg.arch g.rset[data-id="${r.id}"]`, (x) => x.classList.contains('pinned'));
      expect(pinnedRow && pinnedCard, 'the clicked row and its card are not marked pinned');
      const card = `svg.arch g.rset[data-id="${r.id}"]`;
      const order = await page.$$eval(`${card} g.inst`, (rs) => rs.map((x) => x.dataset.id));
      const k = order.length;
      const nameOf = (id) => g.nodes.find((n) => n.id === id).name;
      const onPanel = async (id, how) => {
        await page.waitForFunction((n) => (document.querySelector('.np-head .name') || {}).textContent === n, nameOf(id), { timeout: 5000 }).catch(() => {});
        const s = await page.evaluate((c) => ({
          name: (document.querySelector('.np-head .name') || {}).textContent,
          of: (document.querySelector('.np-switch .of') || {}).textContent,
          chips: [...document.querySelectorAll('.np-switch .chips button')].map((b) => `${b.textContent}${b.classList.contains('on') ? '*' : ''}`).join(' '),
          rows: [...document.querySelectorAll(`${c} g.inst.ipin`)].map((x) => x.dataset.id).join(','),
        }), card);
        const i = order.indexOf(id);
        expect(s.name === nameOf(id), `${how}: the panel shows ${s.name}, want ${nameOf(id)}`);
        expect(s.of === `#${i + 1} of ${k}`, `${how}: the switcher says ${s.of}, want #${i + 1} of ${k}`);
        expect(s.chips === order.map((_, j) => `#${j + 1}${j === i ? '*' : ''}`).join(' '), `${how}: the chips are ${s.chips}`);
        expect(s.rows === id, `${how}: rows marked ${s.rows || 'none'}, want ${id}`);
        expect(hashOf('node') === id, `${how}: the hash has node ${hashOf('node')}, want ${id}`);
      };
      await onPanel(second, 'clicking a row');
      await page.keyboard.press('ArrowRight');
      await onPanel(order[(order.indexOf(second) + 1) % k], 'arrow right');
      await page.click('.np-switch button[aria-label="previous instance"]');
      await onPanel(second, 'the ‹ button');
      await page.click('.np-switch .chips button >> nth=0');
      await onPanel(order[0], 'the #1 chip');
      await page.keyboard.press('ArrowLeft');
      await onPanel(order[k - 1], 'arrow left from #1');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector(`${card} g.inst.ipin`, { timeout: 20000 });
      await onPanel(order[k - 1], 'after a reload');
      await page.click(`${card} text.nm`);
      await page.waitForFunction(() => !document.querySelector('.np-head'), null, { timeout: 5000 });
      expect(!hashOf('node'), `clicking the open card's header left node ${hashOf('node')} in the hash`);
      await page.click(`${card} text.nm`);
      await onPanel(order[0], 'clicking the header');
      await page.click(`${card} text.sub`, { position: { x: 2, y: 2 } });
      await page.waitForFunction(() => !document.querySelector('.np-head'), null, { timeout: 5000 });
      await page.click(`${card} rect.box`, { position: { x: 60, y: 36 } });
      await onPanel(order[0], 'clicking the card body');
      const single = containers.find((n) => !endOf.has(n.id));
      if (single) {
        await page.click(`svg.arch g.node[data-id="${single.id}"]`);
        await page.waitForFunction((n) => (document.querySelector('.np-head .name') || {}).textContent === n, single.name, { timeout: 5000 });
        expect(!(await page.$('.np-switch')), `${single.name} on its own shows an instance switcher`);
        expect(hashOf('node') === single.id, `the hash has node ${hashOf('node')} for ${single.id}`);
        await page.keyboard.press('ArrowRight');
        expect((await page.textContent('.np-head .name')) === single.name, 'an arrow moved off a container with no instances');
      }
      await page.goto(`${MON}/#tab=containers&view=arch`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('svg.arch g.rset', { timeout: 20000 });
      await page.waitForTimeout(300);
      const clash3 = await overlaps();
      expect(!clash3.length, `boxes overlap with replica cards: ${clash3.join('; ')}`);
      replicas = `${wantSets.map((x) => `${x.id} ×${x.ids.length}`).join(', ')} in one card each, a filtered instance marks its row, hover tips it, a click on the card opens #1 and on a row that instance, ‹ › chips and arrows switch instance, the open one is kept in the hash`;
    }

    await page.setViewportSize({ width: 600, height: 900 });
    const h = await page.evaluate(() => document.querySelector('.arch-wrap').getBoundingClientRect().height);
    expect(h > 300, `the graph is ${h}px high on a narrow screen`);
    expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `${g.machines.length} machine groups, ${g.nodes.length} nodes, ${crossing} edges across machines, no picker; ${filtered}, the same in either grouping; ${tree}; ${replicas}; a version after its status dot on all ${containers.length}, ${vers.old.length} outdated in red; ${Math.round(h)}px of graph at 600px wide`;
  } finally {
    await context.close();
  }
}

function archFleet(j) {
  const ms = (j.machines || []).map((m) => m.name);
  if (!ms.length) return;
  const at = j.now || new Date().toISOString();
  const node = (machine, name, tag, extra = {}) => ({
    id: `${machine}/${name}`, name, machine, service: name.replace(/-\d$/, ''), project: 'nodentity', image: `ghcr.io/x/nodentity-${name}:30302f9`, state: 'running', health: 'healthy',
    tier: 2, networks: ['nodentity_default'], ports: [], cpu_pct: 3, mem_bytes: 2 ** 27, rx_bps: 1e4, tx_bps: 1e4, restarts: 0, up_since: at, outside: false,
    tag, revision: '30302f9d3342e0a4c2bfe132a16473e9e2fb7346', release: 'v750', at, ...extra,
  });
  const names = [['caddy', 'edge'], ['api', 'app'], ['chat', 'app'], ['events', 'app'], ['home', 'app'], ['pages', 'edge'], ['video', 'media'], ['voice', 'media'], ['database', 'data'], ['redis', 'data'], ['fleet', 'ops'], ['agent', 'ops']];
  j.nodes = ms.flatMap((m, i) => names.slice(0, i ? 7 : names.length).map(([n, t]) => node(m, n, t)));
  j.edges = [{ from: `${ms[0]}/caddy`, to: `${ms[0]}/api`, what: 'http', dir: 'inter', shared: true }];
  j.networks = [{ name: 'nodentity_default', members: j.nodes.map((n) => n.id) }];
  j.fleet = { controller: `${ms[0]}/fleet`, machine: ms[0], managed: ms, watched: [] };
  for (const m of j.machines) m.containers = j.nodes.filter((n) => n.machine === m.name).length;
}

async function archZoomPan(browser, MON) {
  const context = await signedIn(browser, MON, { viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/\/api\/monitor\/architecture/, rewrite(archFleet));
  const view = () => page.evaluate(() => {
    const svg = document.querySelector('.arch-wrap > svg.tree');
    const w = document.querySelector('.arch-wrap').getBoundingClientRect();
    const rs = [...svg.querySelectorAll('g.node rect.box')].map((r) => r.getBoundingClientRect());
    return {
      vb: svg.getAttribute('viewBox').split(' ').map(Number),
      zoom: Number(document.querySelector('.azoom .zr').textContent.replace('%', '')),
      inside: rs.every((r) => r.left >= w.left - 1 && r.right <= w.right + 1 && r.top >= w.top - 1 && r.bottom <= w.bottom + 1),
      pinned: document.querySelectorAll('svg.arch .pinned').length,
    };
  });
  const centre = async (sel) => { const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  try {
    await page.goto(`${MON}/#tab=containers&view=arch`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('svg.arch g.node[data-id]', { timeout: 20000 });
    await page.waitForTimeout(600);
    const fit = await view();
    expect(fit.inside, 'the first view does not fit the whole tree');
    const card = 'svg.arch g.node[data-id$="/caddy"]';
    const [cx, cy] = await centre(card);
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -100);
    await page.waitForTimeout(300);
    const zoomed = await view();
    const [nx, ny] = await centre(card);
    expect(zoomed.zoom > fit.zoom, `a wheel notch up left the zoom at ${zoomed.zoom}% from ${fit.zoom}%`);
    expect(Math.abs(nx - cx) < 3 && Math.abs(ny - cy) < 3, `the card under the cursor moved from ${cx},${cy} to ${nx},${ny}`);
    for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -100);
    await page.waitForTimeout(400);
    expect((await view()).zoom === 300, `zoom is not held at 300%: ${(await view()).zoom}%`);
    for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 100);
    await page.waitForTimeout(400);
    expect((await view()).zoom === 25, `zoom is not held at 25%: ${(await view()).zoom}%`);
    await page.click('.azoom button[aria-label="fit the whole tree"]');
    await page.click('.azoom button[aria-label="zoom in"]');
    await page.click('.azoom button[aria-label="zoom in"]');
    await page.waitForTimeout(150);
    const before = await view();
    const [px, py] = await centre(card);
    await page.mouse.move(px, py);
    await page.mouse.down();
    await page.mouse.move(px + 120, py + 60, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const panned = await view();
    const dx = (before.vb[0] - panned.vb[0]) * (panned.zoom / 100), dy = (before.vb[1] - panned.vb[1]) * (panned.zoom / 100);
    expect(Math.abs(dx - 120) < 4 && Math.abs(dy - 60) < 4, `a 120,60 drag moved the view ${dx},${dy}`);
    expect(panned.pinned === 0 && !page.url().includes('node='), 'a drag that started on a card opened it');
    await page.mouse.move(px, py);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(px - 120, py - 60, { steps: 6 });
    await page.mouse.up({ button: 'middle' });
    await page.waitForTimeout(250);
    const mid = await view();
    const mx = (mid.vb[0] - panned.vb[0]) * (mid.zoom / 100), my = (mid.vb[1] - panned.vb[1]) * (mid.zoom / 100);
    expect(Math.abs(mx - 120) < 4 && Math.abs(my - 60) < 4, `a 120,60 middle drag moved the view ${mx},${my}`);
    expect(mid.pinned === 0 && !page.url().includes('node='), 'a middle drag on a card opened it');
    const [qx, qy] = await centre(card);
    await page.mouse.move(qx, qy);
    await page.mouse.down();
    await page.mouse.move(qx + 2, qy + 1);
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect((await view()).pinned === 1 && page.url().includes('node='), 'a click with a 2px wiggle did not open the card');
    await page.mouse.move(qx, qy);
    await page.mouse.wheel(18.5, 7.25);
    await page.waitForTimeout(150);
    const pad = await view();
    expect(pad.zoom === mid.zoom && Math.abs(pad.vb[0] - mid.vb[0] - 18.5 / (pad.zoom / 100)) < 0.5, `a two finger scroll did not pan: ${JSON.stringify(pad.vb)}`);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -10);
    await page.keyboard.up('Control');
    await page.waitForTimeout(150);
    expect((await view()).zoom > pad.zoom, 'a pinch did not zoom');
    const w = await page.locator('.arch-wrap').boundingBox();
    const empty = await page.evaluate(({ x, y, w, h }) => {
      for (let i = 0; i < 400; i++) {
        const px = x + 10 + Math.random() * (w - 20), py = y + 10 + Math.random() * (h - 60);
        const t = document.elementFromPoint(px, py);
        if (t && (t.matches('svg.tree') || t.classList.contains('arch-wrap'))) return [px, py];
      }
      return null;
    }, { x: w.x, y: w.y, w: w.width, h: w.height });
    expect(empty, 'no empty space in the tree to double-click');
    const z0 = (await view()).zoom;
    await page.mouse.dblclick(empty[0], empty[1]);
    await page.waitForTimeout(150);
    const z1 = (await view()).zoom;
    expect(Math.abs(z1 - Math.min(300, z0 * 1.25)) <= 1, `a double-click went from ${z0}% to ${z1}%`);
    await page.locator('.arch-wrap').focus();
    await page.keyboard.press('-');
    await page.waitForTimeout(100);
    expect((await view()).zoom < z1, 'the - key did not zoom out');
    await page.keyboard.press('0');
    await page.waitForTimeout(150);
    expect((await view()).inside, '0 did not fit the whole tree');
    await page.keyboard.press('+');
    await page.waitForTimeout(150);
    const kept = await view();
    await page.click('.agrp button[data-group="feature"]');
    await page.waitForSelector('svg.arch g.ghead[data-group^="f:"]', { timeout: 10000 });
    await page.waitForTimeout(400);
    expect((await view()).zoom === kept.zoom, `switching group-by changed the zoom to ${(await view()).zoom}% from ${kept.zoom}%`);
    await page.click('.agrp button[data-group="machine"]');
    await page.waitForSelector('svg.arch g.ghead[data-group^="m:"]', { timeout: 10000 });
    await page.waitForTimeout(400);
    const back = await view();
    await page.waitForTimeout(4000);
    const later = await view();
    expect(later.zoom === back.zoom && later.vb.join() === back.vb.join(), `a refresh moved the view: ${back.vb.join()} then ${later.vb.join()}`);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const tx = empty[0], ty = empty[1];
    await touch('touchStart', [[tx, ty]]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[tx + i * 10, ty + i * 5]]);
    await touch('touchEnd', []);
    await page.waitForTimeout(200);
    const swiped = await view();
    const sx = (later.vb[0] - swiped.vb[0]) * (swiped.zoom / 100), sy = (later.vb[1] - swiped.vb[1]) * (swiped.zoom / 100);
    expect(swiped.zoom === later.zoom && Math.abs(sx - 60) < 4 && Math.abs(sy - 30) < 4, `a 60,30 one finger drag moved the view ${sx},${sy}`);
    const ox = w.x + w.width / 2, oy = w.y + w.height / 2;
    await touch('touchStart', [[ox - 60, oy], [ox + 60, oy]]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[ox - 60 + i * 5, oy], [ox + 60 - i * 5, oy]]);
    await touch('touchEnd', []);
    await page.waitForTimeout(200);
    const pinched = await view();
    expect(Math.abs(pinched.zoom / swiped.zoom - 0.5) < 0.02, `a half pinch zoomed from ${swiped.zoom}% to ${pinched.zoom}%`);
    expect(!errors.length, `page errors: ${errors.join('; ')}`);
    return `fits on first load at ${fit.zoom}%, the wheel zooms around the cursor between 25% and 300%, a drag pans and a 2px click still opens a card, a middle drag pans, a two finger scroll pans, a pinch zooms, one finger pans and two pinch on touch, double-click and + - 0 step, group-by and refreshes keep the view`;
  } finally {
    await context.close();
  }
}

async function hoverLightsEvents(browser, MON) {
  const context = await signedIn(browser, MON, { viewport: { width: 1440, height: 700 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let box = null;
  await page.route(/\/api\/monitor$/, rewrite((j) => {
    const t = (j.targets || []).find((x) => x.metrics && x.metrics.host);
    if (!t) return;
    box = t.name;
    const now = Date.parse(j.now);
    const at = (secs) => new Date(now - secs * 1000).toISOString();
    t.events = [
      { at: at(600), kind: 'build', text: 'build a → b', machine: t.name },
      { at: at(1200), kind: 'cpu-hot', text: 'cpu 91°C for 2 min', machine: t.name },
      { at: at(1230), kind: 'restart', text: 'api restarted', machine: t.name },
      { at: at(2400), kind: 'down', text: 'down: 502 from caddy', machine: t.name },
      ...Array.from({ length: 26 }, (_, i) => ({ at: at(7200 + i * 600), kind: 'restart', text: `old restart ${i}`, machine: t.name })),
    ];
  }));
  const hover = async (label, secsAgo) => {
    const tile = page.locator(`.host .charts > .tile:has(.label:text-is("${label}")) canvas`);
    const b = await tile.boundingBox();
    const x = b.x + ((3600 - secsAgo) / 3600) * b.width;
    await page.mouse.move(x - 2, b.y + b.height / 2);
    await page.mouse.move(x, b.y + b.height / 2, { steps: 2 });
    await page.waitForTimeout(500);
    return page.evaluate(() => ({
      lit: [...document.querySelectorAll('.host .side ul.evlist li.lit')].map((li) => li.lastChild.textContent),
      seen: [...document.querySelectorAll('.host .side ul.evlist li.lit')].every((li) => {
        const s = li.closest('.side').getBoundingClientRect(), r = li.getBoundingClientRect();
        return r.top >= s.top - 1 && r.bottom <= s.bottom + 1;
      }),
      page: document.scrollingElement.scrollTop,
      charts: document.querySelector('.host .hcharts').scrollTop,
    }));
  };
  try {
    await page.goto(`${MON}/#tab=host`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.mcard', { timeout: 20000 });
    expect(box, 'no box with host numbers to hover');
    await page.goto(`${MON}/#tab=host&box=${encodeURIComponent(box)}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.host .charts > .tile:has(.label:text-is("cpu")) canvas', { timeout: 20000 });
    await page.waitForSelector('.host .side ul.evlist li', { timeout: 20000 });
    await page.waitForTimeout(800);
    const far = await hover('cpu', 2400);
    expect(far.lit.join('|') === 'down: 502 from caddy', `a hover 40 minutes back lights ${JSON.stringify(far.lit)}`);
    const near = await hover('memory', 1215);
    expect(near.lit.join('|') === 'cpu 91°C for 2 min|api restarted', `a hover 20 minutes back lights ${JSON.stringify(near.lit)}`);
    expect(near.seen, 'the lit events are not scrolled into view in the sidebar');
    expect(near.page === 0 && near.charts === 0, `the hover scrolled the page (${near.page}) or the graphs (${near.charts})`);
    const none = await hover('load', 1800);
    expect(none.lit.length === 0, `a hover with no event within a minute lights ${JSON.stringify(none.lit)}`);
    await hover('cpu', 600);
    await page.mouse.move(700, 10);
    await page.waitForTimeout(300);
    const left = await page.$$eval('.host .side ul.evlist li.lit', (ls) => ls.length);
    expect(left === 0, `${left} events stay lit after the mouse leaves the graph`);
    expect(!errors.length, `page errors: ${errors.join('; ')}`);
    return 'a hover on a graph lights the events within a minute, scrolls only the sidebar, and clears on leave';
  } finally {
    await context.close();
  }
}

function modMocks(page, level) {
  const sent = [];
  const now = Date.now();
  const at = (secs) => new Date(now - secs * 1000).toISOString();
  const allow = [
    { id: 3, cidr: '203.0.113.7/32', user_id: null, user: null, note: 'office', added_by: 'pl-amy', added_at: at(3600) },
    { id: 4, cidr: null, user_id: '00000000-0000-0000-0000-000000000005', user: 'pl-bob', note: '', added_by: 'pl-amy', added_at: at(7200) },
  ];
  const bans = [
    { id: 11, group: 'pl-group', user_id: '00000000-0000-0000-0000-000000000006', user: 'pl-cy', net: 'a1b2c3d4', banned_at: at(600), expires_at: at(-86400), lifted_at: null, lifted_by: null, status: 'live' },
    { id: 12, group: 'pl-other', user_id: '00000000-0000-0000-0000-000000000007', user: 'pl-dee', net: 'e5f6a7b8', banned_at: at(9000), expires_at: at(-80000), lifted_at: at(100), lifted_by: 'pl-amy', status: 'lifted' },
  ];
  const blocks = [
    { id: 21, at: at(60), kind: 'vpn', provider: 'pl-provider', route: 'signup', group: null, net: '0f0f0f0f', user_id: null, user: null },
    { id: 22, at: at(120), kind: 'group_ip_ban', provider: null, route: 'join', group: 'pl-group', net: 'a1b2c3d4', user_id: '00000000-0000-0000-0000-000000000008', user: 'pl-eli' },
  ];
  return page.route(/\/api\/monitor\/mod(\/|\?|$)/, async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (req.method() === 'POST') {
      sent.push({ path: u.pathname, body: req.postDataJSON() });
      if (u.pathname.endsWith('/lift')) return route.fulfill({ status: 409, json: { error: 'already lifted' } });
      return route.fulfill({ status: u.pathname.endsWith('/allow') ? 201 : 200, json: { id: 9 } });
    }
    sent.push({ path: `${u.pathname}${u.search}` });
    if (u.pathname === '/api/monitor/mod') return route.fulfill({ json: { allow: 2, ip_bans: 1, blocks: [{ kind: 'vpn', provider: 'pl-provider', day: 3, week: 9 }, { kind: 'group_ip_ban', provider: null, day: 1, week: 2 }], level, username: 'pl-amy' } });
    if (u.pathname === '/api/monitor/mod/allow') return route.fulfill({ json: { rows: allow } });
    if (u.pathname === '/api/monitor/mod/ip-bans') {
      const q = u.searchParams.get('q') || '';
      return route.fulfill({ json: { rows: bans.filter((b) => !q || b.group.includes(q) || b.net.startsWith(q)), q: q || null } });
    }
    if (u.pathname === '/api/monitor/mod/blocks') {
      const kind = u.searchParams.get('kind');
      return route.fulfill({ json: { rows: blocks.filter((b) => !kind || b.kind === kind) } });
    }
    return route.fulfill({ status: 404, json: { error: 'not found' } });
  }).then(() => sent);
}

async function modTab(browser, MON) {
  const context = await signedIn(browser, MON, { viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const sent = await modMocks(page, 'edit');
  const top = (sel) => page.$eval(sel, (e) => Math.round(e.getBoundingClientRect().top));
  try {
    await page.goto(`${MON}/#tab=mod`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#mod-allow tbody tr[data-id="3"]', { timeout: 20000 });
    expect(await page.isHidden('#ranges'), 'the range buttons show on the mod tab');
    const tiles = await page.$$eval('#mod-summary .grid > div', (ds) => ds.map((d) => d.textContent));
    expect(tiles.join('|') === 'whitelist2|live ip bans1|vpn blocks 24h3|vpn blocks 7d9', `the summary reads ${tiles.join(', ')}`);
    const entries = await page.$$eval('#mod-allow tbody tr', (rs) => rs.map((r) => r.children[0].textContent));
    expect(entries.join('|') === '203.0.113.7|@pl-bob', `the whitelist reads ${entries.join(', ')}`);
    const banRow = await page.$eval('#mod-bans tbody tr[data-id="11"]', (r) => [...r.children].map((c) => c.textContent));
    expect(banRow[0] === 'pl-group' && banRow[1] === '@pl-cy' && banRow[2] === 'a1b2c3d4' && banRow[5] === 'live' && banRow[6] === 'lift', `the ban row reads ${banRow.join(', ')}`);
    expect(!(await page.$('#mod-bans tbody tr[data-id="12"] button')), 'a lifted ban has a lift button');
    expect((await page.$$('#mod-blocks tbody tr')).length === 2, 'the blocks table is not two rows');
    expect(!(await page.$('#mod [title]')), 'the mod tab uses title= instead of the page tooltips');
    expect((await page.getAttribute('#mod-entry', 'placeholder')) === 'ip' && (await page.getAttribute('#mod-note', 'placeholder')) === 'note', 'the add form placeholders are not one word');
    const copy = await page.$$eval('#mod h2, #mod th, #mod button, #mod .empty, #mod .grid b', (es) => es.map((e) => e.textContent).join('|'));
    expect(copy === copy.toLowerCase(), `the mod tab has upper case copy: ${copy}`);

    const bansAt = await top('#mod-bans');
    await page.click('#mod-add-go');
    expect((await page.getAttribute('#mod-entry', 'aria-invalid')) === 'true', 'an empty add is not marked invalid');
    expect(!sent.some((s) => s.body), 'an empty add was sent');
    await page.fill('#mod-entry', '198.51.100.0/24');
    await page.fill('#mod-note', 'office');
    await page.click('#mod-add-go');
    await page.waitForFunction(() => document.getElementById('mod-entry').value === '', null, { timeout: 5000 });
    const added = sent.find((s) => s.path === '/api/monitor/mod/allow' && s.body);
    expect(added && added.body.entry === '198.51.100.0/24' && added.body.note === 'office', `the add sent ${JSON.stringify(added)}`);
    await page.click('#mod-allow-me');
    await page.waitForTimeout(400);
    expect(sent.some((s) => s.path === '/api/monitor/mod/allow/me'), 'allow my ip did not post');

    await page.click('#mod-allow tbody tr[data-id="3"] button');
    await page.waitForSelector('#ask[open]', { timeout: 5000 });
    expect((await page.textContent('#ask-text')) === 'remove 203.0.113.7?', `the confirm reads ${await page.textContent('#ask-text')}`);
    expect((await top('#mod-bans')) === bansAt, 'the confirm moved the page');
    expect(!sent.some((s) => s.path.endsWith('/remove')), 'remove went out before the confirm');
    await page.click('#ask-no');
    await page.waitForSelector('#ask:not([open])', { state: 'attached', timeout: 5000 });
    expect(!sent.some((s) => s.path.endsWith('/remove')), 'cancel removed it');
    await page.click('#mod-allow tbody tr[data-id="3"] button');
    await page.click('#ask-yes');
    await page.waitForSelector('#ask:not([open])', { state: 'attached', timeout: 5000 });
    expect(sent.some((s) => s.path === '/api/monitor/mod/allow/3/remove'), 'the confirmed remove did not post');

    await page.click('#mod-bans tbody tr[data-id="11"] button');
    await page.waitForSelector('#ask[open]', { timeout: 5000 });
    await page.click('#ask-yes');
    await page.waitForSelector('#note[open]', { timeout: 5000 });
    expect((await page.textContent('#note-text')) === 'already lifted', `the refusal reads ${await page.textContent('#note-text')}`);
    expect((await top('#mod-bans')) === bansAt, 'the refusal moved the page');
    await page.click('#note-ok');

    await page.fill('#mod-q', 'a1b2');
    await page.waitForFunction(() => document.querySelectorAll('#mod-bans tbody tr[data-id]').length === 1, null, { timeout: 5000 });
    expect(sent.some((s) => s.path === '/api/monitor/mod/ip-bans?q=a1b2'), 'the search did not ask with q');
    expect((await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'mod-q', 'the search box lost focus on refresh');
    await page.click('#mod-blocks .seg[aria-label="kind"] button[data-value="vpn"]');
    await page.waitForFunction(() => document.querySelectorAll('#mod-blocks tbody tr').length === 1, null, { timeout: 5000 });
    expect(sent.some((s) => s.path === '/api/monitor/mod/blocks?since=7d&kind=vpn'), 'the kind pick did not ask with kind');
    expect(!errors.length, `page errors: ${errors.join('; ')}`);
  } finally {
    await context.close();
  }

  const viewer = await signedIn(browser, MON, { viewport: { width: 1440, height: 900 } });
  const vp = await viewer.newPage();
  await modMocks(vp, 'view');
  try {
    await vp.goto(`${MON}/#tab=mod`, { waitUntil: 'domcontentloaded' });
    await vp.waitForSelector('#mod-allow tbody tr[data-id="3"]', { timeout: 20000 });
    expect(!(await vp.$('#mod-add')), 'view sees the add form');
    expect(!(await vp.$('#mod button.dangerb')), 'view sees remove or lift');
    expect((await vp.$$('#mod-blocks tbody tr')).length === 2, 'view does not see the blocks');
  } finally {
    await viewer.close();
  }
  return 'the mod tab shows the summary, whitelist, ip bans and blocks; edit adds, removes and lifts through a confirm and a notice without moving the page, search and filters ask admin; view is read-only';
}

module.exports = { modTab, pageSurvivesOddAnswers, loginGate, machineRowAndSidebar, architectureEveryMachine, deploysTab, deploysThousand, cardsStayFixed, sensorsPanel, hoverLightsEvents, archZoomPan, timingsFixture, signIn, signedIn };

if (require.main === module) {
  (async () => {
    const MON = process.env.MONITOR_URL || 'http://127.0.0.1:3002';
    const opts = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: process.env.BROWSER_CHANNEL || 'chrome' };
    const browser = await chromium.launch({ ...opts, headless: true });
    try {
      for (const t of [loginGate, machineRowAndSidebar, deploysTab, deploysThousand, cardsStayFixed, sensorsPanel, hoverLightsEvents, archZoomPan, pageSurvivesOddAnswers, modTab]) {
        try {
          console.log(`PASS  ${await t(browser, MON)}`);
        } catch (e) {
          console.log(`FAIL  ${t.name}: ${e.message}`);
          process.exitCode = 1;
        }
      }
    } finally {
      await browser.close();
    }
  })();
}
