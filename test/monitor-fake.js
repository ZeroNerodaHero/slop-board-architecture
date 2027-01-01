const http = require('http');
const fs = require('fs');
const path = require('path');

const MAP = path.join(__dirname, '..', 'api', 'src', 'architecture.json');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const RANGES = { '1h': [3600, 15], '24h': [86400, 300], '7d': [604800, 3600] };
const TIMING_BUCKET = { '1h': 60, '24h': 900, '7d': 3600 };
const NAMES = ['hub', 'test-machine', 'eve-thinkpad-t490'];
const SHA = (c) => c.repeat(40);

const wave = (i, a, b, p = 17) => Math.round((a + (b - a) * (0.5 + 0.5 * Math.sin(i / p))) * 100) / 100;

function startFake(opts = {}) {
  const pagePath = opts.page || process.env.PAGE || path.join(__dirname, '..', 'api', 'src', 'monitor.html');
  const f = {
    port: 0,
    url: '',
    posts: [],
    unknown: [],
    counts: {},
    waiters: [],
    test: '',
  };

  function reset(o = {}) {
    const real = Date.now();
    let base = Math.floor(real / 60000) * 60000 + 20000;
    if (base > real) base -= 60000;
    f.base = o.baseNow ? real : base;
    f.clock = o.clock || 'still';
    f.me = o.me || 'github';
    f.delays = {};
    f.one = !!o.one;
    f.machines = o.machines || 3;
    f.replicas = o.replicas !== false;
    f.manyRows = !!o.manyRows;
    f.bigSite = !!o.bigSite;
    f.liveRuns = !!o.liveRuns;
    f.noLog = !!o.noLog;
    f.pagesVersion = o.pagesVersion || '';
    f.disk = o.disk || 'plain';
    f.rescans = 0;
    f.editDeploys = null;
    f.editSlots = null;
    f.editSeries = null;
    f.onPost = null;
    f.build = 'fakebuild';
    f.editBuilt = null;
    f.builtAfter = 12;
    f.tagged = false;
    f.versionsError = '';
    f.moreVersions = !!o.moreVersions;
    f.runsStop = 0;
    f.metricsDown = false;
    f.slotOn = {};
    f.live = { slot: 'main', on: false, status: '', version: '', from: '', at: '', error: '', failed: false, held_version: '', held_reason: '', last: { action: '', version: '', from: '', at: '', error: '', services: [] } };
    f.train = null;
    f.follow = { slot: 'beta', on: true, status: 'current v698', version: 'v698', at: '', failed: false, error: '', deploy: { version: 'v698', status: 'ok', error: '', at: '' }, waiting_for_images: '' };
    f.map = null;
    f.sample = { metrics: 0, machines: 0, architecture: 0 };
    f.cpu = { hub: 23.4, 'test-machine': 41.2, 'eve-thinkpad-t490': 12.8 };
    f.ctrCpu = {};
    f.nodeCpu = {};
    f.status = {};
    f.extraErrors = [];
    f.timingN = 0;
    f.timingShift = 0;
    f.modAllow = 2;
    f.modBans = 2;
  }
  reset();

  const nowMs = () => (f.clock === 'live' ? Date.now() : f.base);
  const iso = (ms) => new Date(ms).toISOString();
  const at = (secsAgo) => iso(f.base - secsAgo * 1000 - 500);
  const checkAt = () => iso(nowMs() - 2500);
  const names = () => NAMES.slice(0, f.one ? 1 : f.machines);
  const sampleAt = (kind) => iso(f.base - 5500 + f.sample[kind] * 15000);

  function containersOf(m, kind) {
    const hub = m === 'hub';
    const list = hub
      ? [['caddy', 'caddy', 'edge'], ['api', 'api', 'app'], ...(f.replicas ? [['api-2', 'api', 'app']] : []), ['chat', 'chat', 'app'], ['events', 'events', 'app'], ['pages', 'pages', 'edge'], ['voice', 'voice', 'media'], ['database', 'database', 'data'], ['redis', 'redis', 'data'], ['monitor', 'monitor', 'ops'], ['agent', 'agent', 'ops'], ['slot-alpha-api', 'api', 'app'], ['slot-beta-api', 'api', 'app']]
      : [['api', 'api', 'app'], ['chat', 'chat', 'app'], ['events', 'events', 'app'], ['agent', 'agent', 'ops'], ['video', 'video', 'media']];
    return list.map(([name, service, tag], i) => {
      const key = `${m}/${name}`;
      const cpu = (f.ctrCpu[key] ?? wave(i, 0.4, 9, 3));
      const c = {
        name, service, project: 'nodentity', image: `ghcr.io/x/nodentity-${service}:30302f9`, tag: '30302f9', state: 'running',
        health: name === 'caddy' ? null : 'healthy', up_since: at(86400 * 2 + i * 600), restarts: name === 'chat' ? 1 : 0,
        cpu_pct: kind === 'arch' ? (f.nodeCpu[key] ?? cpu) : cpu, mem_bytes: (64 + i * 16) * 1024 * 1024, mem_limit: name === 'redis' ? 512 * 1024 * 1024 : null, exit_code: null,
        rx_bps: 12000 + i * 900, tx_bps: 8000 + i * 700, read_bps: 1000 * i, write_bps: 2000, pids: 4 + i,
        networks: ['nodentity_default'], ports: name === 'caddy' ? [{ port: 443, proto: 'tcp', published: 443, loopback: false }] : [{ port: 3000 + i, proto: 'tcp' }],
        check: name === 'caddy' ? null : { interval_secs: 30, failing_streak: 0, runs: [0, 1, 2].map((k) => ({ at: at(20 + k * 30), exit: 0, ms: 12 + k, output: '' })) },
      };
      if (name === 'api') c.api = { from: hub ? 'monitor' : 'agent', path: '/api/health', every_secs: 15, runs: [0, 1, 2].map((k) => ({ at: f.liveRuns ? iso((f.runsStop || nowMs()) - 4500 - k * 15000) : at(4 + k * 15), ok: true, status: 200, ms: 9 + k })) };
      return c;
    });
  }

  function hostOf(m) {
    const i = NAMES.indexOf(m);
    return {
      hostname: m, cpus: 4 + i * 4, up_secs: 864000 + i * 1000, cpu_pct: f.cpu[m], steal_pct: 0.2, iowait_pct: 0.4,
      load1: 0.8 + i, load5: 0.7 + i, load15: 0.6 + i, mem_used: (3 + i) * 1024 ** 3, mem_total: 16 * 1024 ** 3, swap_used: 0, swap_total: 2 * 1024 ** 3,
      disk: [{ mount: '/', total: 200 * 1024 ** 3, avail: (120 - i * 10) * 1024 ** 3 }], net: { iface: 'eth0', rx_bps: 120000 + i * 1000, tx_bps: 90000 + i * 1000 },
      pressure: { cpu: 0.4, memory: 0, io: 0.1 },
    };
  }

  function errorsOf(m) {
    const base = [3, 2, 1].map((id) => ({ id, at: at(600 * id), machine: m, env: 'prod', kind: 'error', page: `/b/${id}`, phase: id === 2 ? 'render' : null, message: `cannot read thing ${id}`, build: 'ccccccc', ua: 'Mozilla/5.0', stack: `Error: cannot read thing ${id}\n    at f (app.js:1:${id})`, extra: { id } }));
    return [...f.extraErrors.filter((e) => e.machine === m), ...base];
  }

  function target(m) {
    const i = NAMES.indexOf(m);
    const s = f.status[m] || {};
    const status = s.status || 'up';
    return {
      name: m, url: `https://${m}.box.example:${4300 + i}`, status, since: at(86400 * (3 + i)), failures: s.failures || 0,
      checked_at: checkAt(), last_ok: status === 'down' ? at(300) : checkAt(), health_path: '/api/health', latency_ms: 12 + i, http_status: status === 'down' ? null : 200,
      reason: s.reason || null, fleet: m !== 'hub',
      health: { version: 'v700', build: 'ccccccc', env: 'prod', postgres: true, redis: true, debug_db: true, errors_dropped: 0, up_secs: 86400 + i, ...(s.apiReason ? { api_reason: s.apiReason } : {}) },
      uptime_24h: 100 - i * 0.01, uptime_7d: 99.98 - i * 0.01,
      hours: Array.from({ length: 24 }, (_, k) => ({ start: at(3600 * (k + 1)), checks: 240, failed: k === 5 && i === 0 ? 3 : 0 })),
      events: [
        { at: at(900), kind: 'build', text: 'build bbbbbbb → ccccccc', machine: m },
        { at: at(4000), kind: 'restart', text: 'chat restarted', machine: m },
        { at: at(9000), kind: 'up', text: `${m} up`, machine: m },
      ],
      errors: errorsOf(m), errors_status: null, errors_at: at(10), errors_from: m,
      metrics: { status: s.metricsStatus || null, checked_at: checkAt(), at: sampleAt('metrics'), host: hostOf(m), containers: containersOf(m).length, problems: [], site: f.bigSite ? { browsers: 12345 + i, named: 5, calls: 400, voice: 1234 } : { browsers: 12 + i, named: 5, calls: 1, voice: 2 } },
    };
  }

  function monitor() {
    return {
      now: iso(nowMs()),
      monitor: { build: f.build, up_secs: 86400, check_every_secs: 15, errors_every_secs: 60, metrics_every_secs: 15, down_after: 3, webhook: false, user: 'pl-user' },
      targets: names().map(target),
      probes: [
        { name: 'hub', url: 'https://hub.box.example/health', status: 'up', since: at(86400), failures: 0, checked_at: checkAt(), last_ok: checkAt(), latency_ms: 30, http_status: 200, reason: null, uptime_24h: 100, uptime_7d: 100, hours: [], recent: [{ at: at(4), ok: true, status: 200, ms: 30 }], events: [] },
        { name: 'status-page', url: 'https://status.box.example/', status: 'up', since: at(86400), failures: 0, checked_at: checkAt(), last_ok: checkAt(), latency_ms: 44, http_status: 200, reason: null, uptime_24h: 100, uptime_7d: 100, hours: [], recent: [{ at: at(4), ok: true, status: 200, ms: 44 }], events: [] },
      ],
    };
  }

  function series(m, range) {
    const [secs, bucket] = RANGES[range] || RANGES['1h'];
    const n = Math.floor(secs / bucket);
    const end = Math.floor(f.base / 1000 / bucket) * bucket + f.sample.metrics * 15;
    const t = Array.from({ length: n }, (_, k) => end - (n - 1 - k) * bucket);
    const col = (a, b, p) => t.map((_, k) => wave(k, a, b, p));
    const cs = containersOf(m);
    const containers = Object.fromEntries(cs.map((c, i) => [c.name, { cpu_pct: col(0.2, 6 + i, 5 + i), mem_bytes: col(c.mem_bytes * 0.8, c.mem_bytes, 9), rx_bps: col(1000, c.rx_bps, 7), tx_bps: col(1000, c.tx_bps, 8), read_bps: col(0, 3000, 6), write_bps: col(0, 4000, 7), pids: col(c.pids, c.pids + 2, 11) }]));
    return {
      t, host: { cpu_pct: col(5, 60, 13), steal_pct: col(0, 1, 9), iowait_pct: col(0, 2, 7), load1: col(0.2, 2, 15), mem_used: col(3e9, 5e9, 21), swap_used: col(0, 0, 3), disk_used: col(8e10, 8.1e10, 40), rx_bps: col(5e4, 2e5, 11), tx_bps: col(4e4, 1.5e5, 12), psi_cpu: col(0, 1, 6), psi_memory: col(0, 0.2, 6), psi_io: col(0, 0.5, 6) },
      containers, zones: {},
      target: m, range, bucket_secs: bucket, now: iso(nowMs()),
      latest: { at: sampleAt('metrics'), host: hostOf(m), containers: cs, problems: [] },
      status: (f.status[m] || {}).metricsStatus || null, checked_at: checkAt(), agent: { build: 'ccccccc', every_secs: 15, up_secs: 3600 },
    };
  }

  function machines() {
    return {
      now: iso(nowMs()),
      machines: names().map((m, i) => {
        const s = f.status[m] || {};
        const status = s.status || 'up';
        return {
          name: m, role: i === 0 ? 'hub' : 'node', ip: `10.66.0.${i + 1}`, priority: i === 0 ? 100 : 50 + i, trusted: i !== 2, fleet_state: i === 0 ? null : 'online',
          status, since: at(86400 * (3 + i)), last_ok: status === 'down' ? at(300) : checkAt(), checked_at: checkAt(), reason: s.reason || null,
          seen: sampleAt('machines'), agent_build: 'ccccccc', metrics_status: null,
          containers: containersOf(m, 'machines').map(({ name, service, project, tag, state, health, up_since, restarts, cpu_pct, mem_bytes, mem_limit, exit_code, check }) => ({ name, service, project, tag, state, health, up_since, restarts, cpu_pct, mem_bytes, mem_limit, exit_code, check })),
        };
      }),
    };
  }

  function architecture() {
    const ms = names();
    const a = sampleAt('architecture');
    const nodes = [];
    for (const m of ms) {
      for (const c of containersOf(m, 'arch')) {
        if (c.name.startsWith('slot-')) continue;
        nodes.push({
          id: `${m}/${c.name}`, map: { caddy: 'frontend', 'api-2': 'api', agent: m === 'hub' ? 'edge-agent' : 'agent' }[c.name] || c.name, name: c.name, machine: m, service: c.service, project: c.project, image: c.image, state: c.state, health: c.health, exit_code: null,
          tier: 2, description: null, networks: c.networks, ports: c.ports, cpu_pct: c.cpu_pct, mem_bytes: c.mem_bytes, mem_limit: c.mem_limit, rx_bps: c.rx_bps, tx_bps: c.tx_bps,
          restarts: c.restarts, up_since: c.up_since, outside: false, check: c.check, api: c.api || null, tag: ['caddy', 'pages'].includes(c.name) ? 'edge' : ['database', 'redis'].includes(c.name) ? 'data' : ['voice', 'video'].includes(c.name) ? 'media' : ['monitor', 'agent'].includes(c.name) ? 'ops' : 'app',
          role: null, instance: null, revision: '30302f9d3342e0a4c2bfe132a16473e9e2fb7346', release: 'v700', image_id: null, at: a,
        });
      }
    }
    nodes.push({ id: '(internet)', name: 'internet', tier: 0, description: null, outside: true });
    const e = (from, to, what, dir, cross = false) => ({ from, to, port: 3000, proto: 'tcp', what, via: 'map', dir, shared: true, over: ['nodentity_default'], cross });
    const edges = [e('(internet)', 'hub/caddy', 'https', 'in'), e('hub/caddy', 'hub/api', 'http', 'inter'), e('hub/caddy', 'hub/chat', 'http', 'inter'), e('hub/api', 'hub/database', 'sql', 'inter'), e('hub/api', 'hub/redis', 'redis', 'inter')];
    if (ms.length > 1) edges.push(e('hub/caddy', 'test-machine/api', 'http', 'inter', true), e('test-machine/api', 'hub/database', 'sql', 'inter', true));
    return {
      at: a, now: iso(nowMs()),
      host: { cpus: 4, mem_total: 16 * 1024 ** 3 },
      fleet: { controller: 'hub/agent', machine: 'hub', managed: ms, watched: [] },
      machines: ms.map((m, i) => ({ name: m, role: i === 0 ? 'hub' : 'node', status: { status: (f.status[m] || {}).status || 'up', reason: null, last_ok: checkAt(), metrics: null }, at: a, host: { cpus: 4 + i * 4, mem_total: 16 * 1024 ** 3 }, containers: nodes.filter((n) => n.machine === m).length })),
      nodes, edges, networks: [{ name: 'nodentity_default', members: nodes.filter((n) => !n.outside).map((n) => n.id) }],
    };
  }

  function timingRows() {
    const line = (target, kind, dir, method, name, src, n, sumMs, p99, extra = {}) => ({ target, key: `${src}|${kind}|${dir}|${method}|${name}`, kind, dir, method, name, src, n, rate: n / 3600, e4: 0, e5: 0, err: 0, mean: sumMs / n, p50: p99 / 3, p95: p99 / 1.5, p99, max: p99 * 2, sum_ms: sumMs, msgs: 0, bytes: 0, msgs_rate: 0, bytes_rate: 0, open: 0, open_peak: 0, ...extra });
    const rows = [];
    for (const t of names()) {
      rows.push(
        line(t, 'http', 'in', 'GET', '/api/health', 'api', 1200 + f.timingN, 600, 2),
        line(t, 'http', 'in', 'GET', '/api/users/{name}', 'api', 800, 9600, 60, { e4: 12 }),
        line(t, 'http', 'in', 'POST', '/api/errors', 'api', 40, 520, 30, { e5: 1 }),
        line(t, 'ws', 'in', 'GET', '/rt', 'events', 300, 2100, 25),
        line(t, 'session', 'in', 'ws', '/rt', 'events', 120, 3600000, 900000, { open: 14, msgs: 9000, bytes: 4e6, msgs_rate: 2.5, bytes_rate: 1100 }),
        line(t, 'session', 'out', 'ws', '/rt', 'events', 120, 3600000, 900000, { msgs: 40000, bytes: 9e6, msgs_rate: 11, bytes_rate: 2500 }),
        line(t, 'http', 'inter', 'GET', '/health', 'video', 240, 96, 1),
        line(t, 'db', 'inter', 'SELECT', 'users by name', 'api', 900, 1800, 9),
        line(t, 'redis', 'inter', 'GET', 'GET', 'chat', 4000, 400, 1),
      );
    }
    if (f.manyRows) for (let k = 0; k < 110; k += 1) rows.push(line('hub', 'http', 'in', 'GET', `/api/many/${String(k).padStart(3, '0')}`, 'api', 10 + k, 20 + k, 3));
    const sum = (target, kind, dir) => {
      const mine = rows.filter((r) => (target === null || r.target === target) && r.kind === kind && r.dir === dir);
      const n = mine.reduce((a, r) => a + r.n, 0);
      const s = mine.reduce((a, r) => a + r.sum_ms, 0);
      return { ...line(target, kind, dir, '', '', '', n, s, Math.max(...mine.map((r) => r.p99))), e4: mine.reduce((a, r) => a + r.e4, 0), e5: mine.reduce((a, r) => a + r.e5, 0) };
    };
    const totals = [];
    for (const t of [null, ...names()]) totals.push(sum(t, 'http', 'in'), sum(t, 'ws', 'in'), sum(t, 'http', 'inter'), sum(t, 'db', 'inter'), sum(t, 'redis', 'inter'));
    return { rows, totals };
  }

  const timingNow = () => nowMs() + f.timingShift * 1000;

  function timings(range) {
    const { rows, totals } = timingRows();
    return { range, bucket_secs: TIMING_BUCKET[range] || 60, now: iso(timingNow()), targets: names(), dropped: {}, line_cap: 2000, rows, totals };
  }

  function timingSeries(range) {
    const bucket = TIMING_BUCKET[range] || 60;
    const n = Math.floor((RANGES[range] || RANGES['1h'])[0] / bucket);
    const end = Math.floor(f.base / 1000 / bucket) * bucket;
    const t = Array.from({ length: n }, (_, k) => end - (n - 1 - k) * bucket);
    const col = (a, b, p) => t.map((_, k) => wave(k, a, b, p));
    return { t, bucket_secs: bucket, n: col(5, 40, 5), e4: col(0, 1, 9), e5: col(0, 0, 9), err: col(0, 0, 9), sum: col(50, 400, 6), p50: col(2, 6, 7), p95: col(5, 20, 8), p99: col(8, 40, 9), max: col(10, 80, 10), msgs: col(0, 0, 3), bytes: col(0, 0, 3), open: col(0, 0, 3), machines: timingMachines() };
  }

  function timingMachines() {
    const box = (target, n, inst) => ({ target, n, err: 0, sum_ms: n * 4, mean: 4, p99: 30, inst: inst.map(([src, k]) => ({ src, n: k, err: 0, sum_ms: k * 4, mean: 4, p99: 30 })) });
    if (f.one) return [box('hub', 900, [])];
    return [box('eve-thinkpad-t490', 1200, f.replicas ? [['api', 600], ['api-2', 400], ['api-3', 200]] : []), box('hub', 300, [])];
  }

  function timingErrors(range) {
    const rows = [0, 1, 2, 3].map((k) => ({ at: f.base - 500 - k * 300000, code: k === 3 ? 500 : 404, msg: k === 3 ? 'boom' : `no such user ${k}`, ms: 4 + k, machine: 'hub' }));
    return { rows, range, cap: 200, from: Math.floor((f.base - 3600000) / 1000), since: Math.floor((f.base - 3600000) / 1000), machine: 'hub' };
  }

  function deploys() {
    const deps = Array.from({ length: 12 }, (_, k) => {
      const id = 700 - k;
      const c = 'abcdef0123456789'[k % 16];
      return { id, release: `v${id}`, commit: SHA(c), subject: `change ${id} (#${900 + k})`, pr: 900 + k, deployed_by: 'pl-amy', build: c.repeat(7), deployed_at: at(3600 * 6 * (k + 1)) };
    });
    const pages = (m) => ({ current: 'aaaaaaa', ...(f.pagesVersion ? { version: f.pagesVersion } : {}), files: 70, bytes: 3_000_000, loose_files: 0, loose_bytes: 0, truncated: false, scanned_at: at(60 - f.rescans * 60), releases: [0, 1, 2].map((k) => ({ seq: 3 - k, build: 'abc'[k].repeat(7), published_at: at(3600 * 6 * (k + 1) + 60), listed: 30, present: 30, bytes: 1_200_000, new_files: 10, new_bytes: 400_000, current: k === 0 })) });
    const rel = (seq, build, ago, o = {}) => ({ seq, build, published_at: ago === null ? null : at(ago), listed: 30, present: 30, bytes: 1_200_000, new_files: 10, new_bytes: 400_000, current: false, ...o });
    const MIXED = {
      hub: [rel(4, 'aaaaaaa', 21660, { current: true }), rel(3, 'bbbbbbb', 43260), rel(2, 'ccccccc', 64860), rel(1, 'ddddddd', 86460), rel(0, 'previous', null, { listed: 4, present: 4, bytes: 10_000 })],
      'test-machine': [rel(5, 'aaaaaaa', 21660, { current: true }), rel(4, 'aaaaaaa', 21900, { new_files: 0 }), rel(2, 'bbbbbbb', 43260, { present: 28 })],
      'eve-thinkpad-t490': [rel(4, 'aaaaaaa', 21660, { current: true }), rel(3, '1a2b3c4', 32400, { present: 10 }), rel(2, '1a2b3c4', 32700), rel(1, 'bbbbbbb', 43260)],
    };
    const mixed = (m) => ({ current: 'aaaaaaa', files: 70, bytes: 3_000_000, loose_files: m === 'eve-thinkpad-t490' ? 2 : 0, loose_bytes: m === 'eve-thinkpad-t490' ? 5000 : 0, truncated: false, scanned_at: at(60 - f.rescans * 60), releases: MIXED[m] });
    const out = {
      from: 'hub', tried: [],
      log: { version: 3, count: f.noLog ? 0 : deps.length, keep: 1000, event_days: 7, deploys: f.noLog ? [] : deps, events: [{ hour: at(7200), build: 'bbbbbbb', kind: 'chunk_reload', n: 3 }] },
      machines: names().map((m, i) => ({ name: m, hub: i === 0, agent_build: 'ccccccc', pages: f.disk === 'mixed' ? mixed(m) : i < 2 ? pages(m) : null, reported: true })),
      versions: (f.tagged ? [826, 825, 824, 823] : f.moreVersions ? [825, 824, 823, 822, 821, 820, 819, 818, 817, 816, 815, 814] : [825, 824, 823, 806]).map((n, k) => ({ release: `v${n}`, commit: SHA((f.tagged ? 'bfed' : 'fedcba9876543')[k]), subject: `tagged ${n} (#${n + 100})`, pr: n + 100, deployed_at: at(3600 * (k + 1)) })),
      versions_at: at(f.versionsError ? 7200 : 120),
      versions_error: f.versionsError,
      now: iso(nowMs()),
    };
    return f.editDeploys ? f.editDeploys(out) : out;
  }

  const BUILT_MARK = 'pl-mark';
  function built(q) {
    const { titles, ...whole } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'api', 'src', 'monitor-built.json'), 'utf8'));
    void titles;
    const areas = ['boards', 'tests', 'about editor', 'chat', 'nodes', 'phone'];
    const merges = Array.from({ length: 60 }, (_, k) => ({ pr: 2000 - k, title: `${areas[k % areas.length]}: pl change number ${2000 - k}`, at: at(1800 * (k + 1)), version: k % 2 ? null : `v${1500 - k}` }));
    return { mark: BUILT_MARK, merges, merges_at: at(90), after: f.builtAfter, after_more: false, ...(q.get('have') === BUILT_MARK ? {} : { list: f.editBuilt ? f.editBuilt(whole) : whole }) };
  }

  function slots() {
    const out = baseSlots();
    return f.editSlots ? f.editSlots(out) : out;
  }

  function baseSlots() {
    if (f.noLog) {
      const sent = [['beta', 'v823', 2], ['alpha', 'v806', 3], ['charlie', 'v806', 4]];
      return {
        slots: ['main', 'alpha', 'beta', 'charlie'].map((slot) => {
          const s = sent.find((x) => x[0] === slot);
          return { slot, host: slot === 'main' ? 'nodentity.example' : `${slot}.box.example`, version: s ? s[1] : '', by: s ? 'token' : '', at: s ? at(3600 * s[2]) : '', failed: false };
        }),
        services: [],
        events: sent.map(([slot, version, h], k) => ({ id: 9 - k, op: 'slot', slot, version, services: ['frontend', 'backend'], by: 'token', at: at(3600 * h), status: 'ok', error: '', duration_ms: 60000 })),
      };
    }
    return {
      slots: [['main', 'v700'], ['alpha', 'v699'], ['beta', 'v698'], ['charlie', 'v697']].map(([slot, version], i) => ({ slot, host: slot === 'main' ? 'hub' : `${slot}.box.example`, version: f.slotOn[slot] || version, by: 'pl-amy', at: at(3600 * 6 * (i + 1)), failed: false })),
      services: ['api', 'chat', 'events', 'pages', 'voice'].map((service, i) => ({ service, ai: i % 2 === 0, promote: i !== 4, default_ai: i % 2 === 0, default_promote: i !== 4 })),
      events: [{ id: 4, op: 'deploy', slot: 'alpha', version: 'v699', services: ['api', 'chat'], by: 'pl-amy', at: at(3600 * 12), status: 'done', error: '', duration_ms: 41000 }],
      follow: f.follow,
      live: f.live,
    };
  }

  const ME = {
    github: { account: false, user: 'pl-gh', level: 'edit', github: { login: 'pl-gh', avatar_url: '/icon-32.png' }, editing: 'on', standalone: false },
    readonly: { account: false, user: 'pl-view', level: 'view', github: null, editing: 'off', standalone: false },
  };

  function mod(pathname, q) {
    const allow = [
      { id: 3, cidr: '203.0.113.7/32', user_id: null, user: null, note: 'office', added_by: 'pl-amy', added_at: at(3600) },
      { id: 4, cidr: null, user_id: '00000000-0000-0000-0000-000000000005', user: 'pl-bob', note: '', added_by: 'pl-amy', added_at: at(7200) },
    ].slice(0, f.modAllow);
    if (pathname === '/api/monitor/mod') return { allow: f.modAllow, ip_bans: 1, blocks: [{ kind: 'vpn', provider: 'pl-provider', day: 3, week: 9 }], level: 'edit', username: f.me === 'github' ? 'gh:pl-gh' : 'pl-amy' };
    if (pathname === '/api/monitor/mod/allow') return { rows: allow };
    if (pathname === '/api/monitor/mod/ip-bans') return { rows: [{ id: 11, group: 'pl-group', user_id: '00000000-0000-0000-0000-000000000006', user: 'pl-cy', net: 'a1b2c3d4', banned_at: at(600), expires_at: at(-86400), lifted_at: null, lifted_by: null, status: 'live' }, { id: 12, group: 'pl-other', user_id: '00000000-0000-0000-0000-000000000007', user: 'pl-dee', net: 'e5f6a7b8', banned_at: at(9000), expires_at: at(-80000), lifted_at: at(100), lifted_by: 'pl-amy', status: 'lifted' }].slice(0, f.modBans).filter((b) => !q.get('q') || b.group.includes(q.get('q'))), q: q.get('q') || null };
    if (pathname === '/api/monitor/mod/blocks') return { rows: [{ id: 21, at: at(60), kind: 'vpn', provider: 'pl-provider', route: 'signup', group: null, net: '0f0f0f0f', user_id: null, user: null }].filter((b) => !q.get('kind') || b.kind === q.get('kind')) };
    return null;
  }

  function answer(req, u) {
    const p = u.pathname;
    const q = u.searchParams;
    if (p === '/api/monitor') return monitor();
    if (p === '/api/monitor/metrics') {
      if (f.metricsDown) return [500, { error: 'metrics store down' }];
      if (!names().includes(q.get('target'))) return [404, { error: 'no such box' }];
      const out = series(q.get('target'), q.get('range') || '1h');
      return f.editSeries ? f.editSeries(out) : out;
    }
    if (p === '/api/monitor/machines') return machines();
    if (p === '/api/monitor/architecture') return architecture();
    if (p === '/api/monitor/architecture/map') return f.map || JSON.parse(fs.readFileSync(MAP, 'utf8'));
    if (p === '/api/monitor/timings') return timings(q.get('range') || '1h');
    if (p === '/api/monitor/timings/series') return timingSeries(q.get('range') || '1h');
    if (p === '/api/monitor/timings/errors') return timingErrors(q.get('range') || '1h');
    if (p === '/api/monitor/deploys') return deploys();
    if (p === '/api/monitor/slots') return slots();
    if (p === '/health') return { ok: true, build: f.build, ...(f.train ? { live_train: f.train } : {}) };
    if (p === '/api/monitor/built') return built(q);
    if (p === '/api/monitor/me') return ME[f.me] || ME.github;
    if (p.startsWith('/api/monitor/mod')) return mod(p, q);
    return null;
  }

  const WRITES = new Set(['/api/monitor/slots/deploy', '/api/monitor/slots/promote', '/api/monitor/slots/flags', '/api/monitor/mod/allow', '/api/monitor/mod/allow/me', '/api/monitor/logout']);
  const writeOk = (p) => WRITES.has(p) || /^\/api\/monitor\/mod\/(allow|ip-bans)\/\d+\/(remove|lift)$/.test(p);

  function count(p) {
    f.counts[p] = (f.counts[p] || 0) + 1;
    f.waiters = f.waiters.filter((w) => {
      if (w.path === p && f.counts[p] >= w.until) { w.done(); return false; }
      return true;
    });
  }

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(body);
    };
    if (req.method === 'GET' && p === '/') {
      send(200, fs.readFileSync(pagePath), 'text/html; charset=utf-8');
      return;
    }
    if (req.method === 'GET' && (p === '/icon.png' || p === '/icon-32.png')) { send(200, PNG, 'image/png'); return; }
    if (req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        let keys = [];
        let sent = {};
        try { sent = JSON.parse(raw || '{}'); } catch { sent = {}; }
        try { const j = JSON.parse(raw || '{}'); keys = j && typeof j === 'object' ? Object.keys(j).sort() : []; } catch { keys = ['(not json)']; }
        f.posts.push({ method: 'POST', path: p, keys, test: f.test });
        if (!writeOk(p)) { f.unknown.push(`POST ${p}`); send(404, JSON.stringify({ error: 'not found' })); return; }
        count(p);
        if (f.onPost && /\/slots\/(deploy|promote)$/.test(p)) {
          Promise.resolve(f.onPost(p, sent)).then((got) => (got ? send(got[0], typeof got[1] === 'string' ? got[1] : JSON.stringify(got[1])) : req.socket.destroy()));
          return;
        }
        if (p === '/api/monitor/logout') { res.writeHead(204); res.end(); return; }
        send(p.endsWith('/allow') ? 201 : 200, JSON.stringify({ ok: true, id: 9 }));
      });
      return;
    }
    if (req.method === 'GET' && p === '/api/monitor/github/start') { res.writeHead(204); res.end(); return; }
    if (req.method === 'GET' && p === '/api/monitor/github/finish') { res.writeHead(302, { location: '/', 'set-cookie': '__Host-stats_gh=fake-gh; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax' }); res.end(); return; }
    const body = req.method === 'GET' ? answer(req, u) : null;
    if (body === null) {
      f.unknown.push(`${req.method} ${p}`);
      send(404, JSON.stringify({ error: 'not found' }));
      return;
    }
    const [status, json] = Array.isArray(body) ? body : [200, body];
    const text = JSON.stringify(json);
    const wait = f.delays[p] || 0;
    const out = () => { send(status, text); count(p); };
    if (wait) setTimeout(out, wait); else out();
  });

  return new Promise((ok) => {
    server.listen(0, '127.0.0.1', () => {
      f.port = server.address().port;
      f.url = `http://127.0.0.1:${f.port}`;
      Object.assign(f, {
        reset,
        close: () => new Promise((done) => server.close(done)),
        answers: (p) => f.counts[p] || 0,
        after: (p, n, ms = 30000) => {
          const until = (f.counts[p] || 0) + n;
          return new Promise((done, fail) => {
            const timer = setTimeout(() => fail(new Error(`waited ${ms} ms for ${n} more answers on ${p}`)), ms);
            f.waiters.push({ path: p, until, done: () => { clearTimeout(timer); done(); } });
          });
        },
        setCpu: (m, v) => { f.cpu[m] = v; },
        addError: (m) => { const id = 100 + f.extraErrors.length; f.extraErrors.unshift({ id, at: iso(f.base + id * 1000), machine: m, env: 'prod', kind: 'error', page: `/new/${id}`, phase: null, message: `new error ${id}`, build: 'ccccccc', ua: 'Mozilla/5.0', stack: `Error: new ${id}`, extra: null }); },
        setStatus: (m, s) => { f.status[m] = { ...(f.status[m] || {}), ...s }; },
        clearStatus: (m) => { delete f.status[m]; },
        newSample: (kind, change = {}) => {
          f.sample[kind] += 1;
          if (change.container) f.ctrCpu[change.container] = change.cpu;
          if (change.node) f.nodeCpu[change.node] = change.cpu;
        },
        setTimingN: (n) => { f.timingN = n; },
        shiftTimings: (secs) => { f.timingShift += secs; },
        setModAllow: (n) => { f.modAllow = n; },
        setModBans: (n) => { f.modBans = n; },
        delay: (p, ms) => { f.delays[p] = ms; },
        setMe: (v) => { f.me = v; },
        rescan: () => { f.rescans += 1; },
        setDeploys: (fn) => { f.editDeploys = fn; },
        setBuilt: (fn) => { f.editBuilt = fn; },
        setSlots: (fn) => { f.editSlots = fn; },
        setSeries: (fn) => { f.editSeries = fn; },
        setPost: (fn) => { f.onPost = fn; },
        setBuild: (v) => { f.build = v; },
        at,
        oneMachine: (on) => { f.one = on; },
        setClock: (c) => { f.clock = c; },
        stopRuns: () => { f.runsStop = nowMs(); },
        setSlot: (slot, version) => { f.slotOn[slot] = version; },
        setFollow: (v) => { f.follow = { ...f.follow, ...v }; },
        setTrain: (v) => { f.train = v; },
        setLive: (v) => { f.live = { ...f.live, ...v }; },
        newTag: () => { f.tagged = true; },
        failVersions: (why) => { f.versionsError = why; },
        failMetrics: (on) => { f.metricsDown = on; },
      });
      ok(f);
    });
  });
}

module.exports = { startFake, NAMES };

if (require.main === module) {
  startFake().then((f) => console.log(`fake monitor on ${f.url}`));
}
