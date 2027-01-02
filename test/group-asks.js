const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const SHOTS = process.env.SHOTS || '';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const near = (now, want, by, what) => {
  if (Math.abs(now - want) > by) throw new Error(`${what}: ${now}, not ${want}`);
};
const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const MEMBERS = ['ann', 'mira', 'otto'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const GROUP = {
  name: 'garden', slug: 'garden', title: 'garden', tag: 100, badge: 'grdn', color: '#3fb950', text_color: null, about: 'a place to talk', icon: null, banner: null, members: 3, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const paged = (items) => ({ items, next_cursor: null, total: items.length });

function site(at) {
  const answer = (p) => {
    const group = { ...GROUP, public: at.public };
    if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
    if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
    if (p === '/api/groups') return [group];
    if (p === '/api/explore') return { yours: [group], discover: [] };
    if (p === '/api/groups/garden') return { ...group, owner: true, owner_role: 'owner', perms: PERMS, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: MEMBERS, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
    if (p === '/api/groups/garden/messages') return { general: [] };
    if (p === '/api/groups/garden/members') return { members: MEMBERS, next: null };
    if (p === '/api/groups/garden/bans') return paged([{ name: 'rude1', avatar: null, reason: 'spam', banned_at: 1766000000, by: 'ann' }]);
    if (p === '/api/groups/garden/timeouts') return paged([]);
    if (p.endsWith('/pins')) return { pins: [] };
    if (p === '/api/notifications') return { settings: {}, items: [] };
    if (p === '/api/anon-requests') return { requests: [] };
    if (p === '/api/news' || p === '/api/feed') return { posts: [] };
    if (p === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: 1 };
    if (p === '/api/following' || p === '/api/dms') return [];
    return null;
  };
  return async (method, p, tell) => {
    if (p === '/api/groups/garden/join-requests') {
      at.loads += 1;
      const asks = [...at.asks];
      if (at.slow) await wait(at.slow);
      if (at.down) return [500, { error: 'server is down' }];
      return [200, asks.map((name) => ({ name, avatar: null, requested_at: 1, invite: null, kid: null, note: '', ip_banned: true, possible_alt: false }))];
    }
    const answered = p.match(/^\/api\/groups\/garden\/join-requests\/(\w+)\/(approve|deny)$/);
    if (answered && method === 'POST') {
      if (at.refuse) return [500, { error: 'server is down' }];
      if (!at.asks.includes(answered[1])) return [404, { error: 'no such request' }];
      at.asks = at.asks.filter((name) => name !== answered[1]);
      at.said.push(`${answered[2]} ${answered[1]}`);
      if (at.meanwhile) {
        at.asks.push(at.meanwhile);
        tell('join_request', at.meanwhile);
        tell('join_handled', answered[1]);
        await wait(60);
      }
      return [200, {}];
    }
    const body = answer(p);
    return [body ? 200 : 404, body];
  };
}

async function open(browser, phone, how) {
  const at = { public: true, asks: [], down: false, slow: 0, loads: 0, said: [], ...how };
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 850 } }), serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.shape', '"bubble"');
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name: 'light' }));
    window.flashes = [];
    new MutationObserver(() => {
      for (const id of ['manage-requests-empty', 'manage-requests-failed', 'bans-asks']) if (document.getElementById(id) && !window.flashes.includes(id)) window.flashes.push(id);
    }).observe(document, { childList: true, subtree: true });
  });
  const sockets = new Set();
  await context.routeWebSocket(/.*/, (socket) => {
    sockets.add(socket);
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const tell = (what, name) => {
    for (const socket of sockets) socket.send(JSON.stringify({ type: 'group', group: 'garden', what, name, approved: true }));
  };
  const respond = site(at);
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const [status, body] = await respond(route.request().method(), new URL(route.request().url()).pathname, tell);
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/groups/garden?manage`);
  await page.locator('#manage-tab-bans').waitFor();
  const press = (selector) => (phone ? page.locator(selector).tap() : page.locator(selector).click());
  return {
    at,
    page,
    context,
    press,
    tell,
    cut: async () => {
      const were = [...sockets];
      sockets.clear();
      for (const socket of were) await socket.close();
    },
    rows: () => page.locator('[data-request]').evaluateAll((all) => all.map((el) => el.dataset.request)),
    tabs: () => page.locator('[id^="manage-tab-"]').evaluateAll((all) => all.map((el) => el.id.slice(11))),
    seen: (selector) => page.locator(selector).waitFor(),
    gone: (selector) => page.locator(selector).waitFor({ state: 'detached' }),
    flashes: () => page.evaluate(() => window.flashes),
    turn: (open) => {
      at.public = open;
      for (const socket of sockets) socket.send(JSON.stringify({ type: 'group', group: 'garden', what: 'access', public: open }));
    },
    pane: (note) =>
      page.evaluate((note) => {
        const pane = document.querySelector('[role="tabpanel"]');
        const box = pane.getBoundingClientRect();
        const own = note && document.querySelector(note).getBoundingClientRect();
        const rows = pane.lastElementChild.getBoundingClientRect();
        return { x: rows.x + rows.width / 2, y: box.y + box.height / 2, noteX: own && own.x + own.width / 2, noteY: own && own.y + own.height / 2, over: pane.scrollHeight - pane.clientHeight };
      }, note),
    shot: (name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : undefined)
  };
}

const CASES = {
  'private, none: the words stand in the middle and nothing scrolls': [
    { public: false, slow: 300 },
    async (it, name) => {
      await it.press('#manage-tab-requests');
      await it.seen('#manage-requests-empty');
      same(await it.page.locator('#manage-requests-empty').innerText(), 'no requests', 'the words');
      const pane = await it.pane('#manage-requests-empty');
      near(pane.noteX, pane.x, 2, 'across');
      near(pane.noteY, pane.y, 4, 'up and down');
      same(pane.over, 0, 'px to scroll');
      same(await it.flashes(), ['manage-requests-empty'], 'what was drawn');
      await it.shot(`${name}-private-none`);
    }
  ],
  'private, one and several: rows stand at the top, and the last answer leaves the words': [
    { public: false, asks: ['juno', 'pell', 'wren'] },
    async (it) => {
      await it.press('#manage-tab-requests');
      await it.seen('#manage-requests');
      same(await it.page.locator('#manage-requests li').count(), 3, 'rows');
      for (const [name, how] of [['juno', 'approve'], ['pell', 'deny'], ['wren', 'approve']]) {
        await wait(600);
        await it.press(`#request-${how}-${name}`);
        await it.gone(`[data-request="${name}"]`);
      }
      await it.seen('#manage-requests-empty');
      same(it.at.said, ['approve juno', 'deny pell', 'approve wren'], 'answers');
    }
  ],
  'private, one: it is drawn alone': [
    { public: false, asks: ['juno'], slow: 300 },
    async (it) => {
      await it.press('#manage-tab-requests');
      await it.seen('[data-request="juno"]');
      same(await it.flashes(), [], 'notes drawn');
    }
  ],
  'private, failed: it says so, and trying again loads': [
    { public: false, down: true },
    async (it, name) => {
      await it.press('#manage-tab-requests');
      await it.seen('#manage-requests-failed');
      const pane = await it.pane('#manage-requests-failed');
      near(pane.noteX, pane.x, 2, 'across');
      same(pane.over, 0, 'px to scroll');
      same(await it.page.locator('#manage-requests-empty').count(), 0, 'says no requests');
      await it.shot(`${name}-private-failed`);
      it.at.down = false;
      it.at.asks = ['juno'];
      await it.press('#manage-requests-retry');
      await it.seen('[data-request="juno"]');
    }
  ],
  'public, none: no requests tab, and the bans tab has nothing new': [
    { slow: 300 },
    async (it, name) => {
      same((await it.tabs()).includes('requests'), false, 'a requests tab');
      await it.shot(`${name}-public-tabs`);
      await it.press('#manage-tab-bans');
      await it.seen('#ban-rude1');
      await wait(700);
      same((await it.tabs()).includes('requests'), false, 'a requests tab');
      same(await it.flashes(), [], 'what was drawn');
      same(await it.page.evaluate(() => document.querySelector('#ban-name').closest('form').previousElementSibling), null, 'above the form');
      await it.shot(`${name}-public-bans-none`);
    }
  ],
  'public, one: it stands over the ban form, and both answers work': [
    { asks: ['juno', 'pell'] },
    async (it, name) => {
      await wait(500);
      await it.press('#manage-tab-bans');
      await it.seen('#bans-asks [data-request="juno"]');
      await wait(600);
      await it.press('#request-deny-pell');
      await it.gone('[data-request="pell"]');
      same(await it.page.locator('#bans-asks-title').innerText(), 'asking to be let in', 'the heading');
      await it.shot(`${name}-public-bans-ask`);
      await wait(600);
      await it.press('#request-approve-juno');
      await it.gone('#bans-asks');
      same(it.at.said, ['deny pell', 'approve juno'], 'answers');
    }
  ],
  'public: an open bans tab never moves for a new ask, which shows when it is opened again, and answered rows go': [
    { public: true },
    async (it) => {
      const top = async () => Math.round((await it.page.locator('#ban-name').boundingBox()).y);
      const again = async () => {
        await it.press((await it.page.locator('#group-manage-back').count()) ? '#group-manage-back' : '#manage-tab-timeouts');
        await it.press('#manage-tab-bans');
      };
      await it.press('#manage-tab-bans');
      await it.seen('#ban-rude1');
      await wait(700);
      const bare = await top();
      it.at.asks = ['juno', 'pell'];
      it.tell('join_request', 'pell');
      await wait(1500);
      same([await it.rows(), await top()], [[], bare], 'rows, and where the ban form is, after a new ask');
      await again();
      await it.seen('#bans-asks [data-request="pell"]');
      await wait(1200);
      const full = await top();
      it.at.asks = ['juno', 'pell', 'wren'];
      it.tell('join_request', 'wren');
      await wait(1500);
      same([await it.rows(), await top()], [['juno', 'pell'], full], 'rows, and where the ban form is, after one more');
      it.at.asks = ['juno', 'wren'];
      it.tell('join_handled', 'pell');
      await it.gone('[data-request="pell"]');
      same(await it.rows(), ['juno'], 'rows');
    }
  ],
  'public, failed: the bans tab says so, and trying again clears it': [
    { down: true },
    async (it, name) => {
      await it.press('#manage-tab-bans');
      await it.seen('#bans-asks-failed');
      await it.shot(`${name}-public-bans-failed`);
      it.at.down = false;
      await it.press('#bans-asks-retry');
      await it.gone('#bans-asks');
    }
  ],
  'an ask that comes while another is answered is shown': [
    { public: false, asks: ['juno'] },
    async (it) => {
      await it.press('#manage-tab-requests');
      await it.seen('[data-request="juno"]');
      await wait(600);
      Object.assign(it.at, { slow: 300, meanwhile: 'pell' });
      await it.press('#request-approve-juno');
      await it.gone('[data-request="juno"]');
      await it.seen('[data-request="pell"]');
      await wait(1500);
      same(await it.rows(), ['pell'], 'rows');
    }
  ],
  'an open list hears a new ask and the answer of another owner, and a burst loads it twice': [
    { public: false },
    async (it) => {
      await it.press('#manage-tab-requests');
      await it.seen('#manage-requests-empty');
      it.at.asks = ['juno', 'pell'];
      it.tell('join_request', 'pell');
      await it.seen('[data-request="pell"]');
      await wait(1200);
      it.at.asks = ['pell'];
      it.tell('join_handled', 'juno');
      await it.gone('[data-request="juno"]');
      same(await it.rows(), ['pell'], 'rows');
      await wait(1200);
      const before = it.at.loads;
      for (let i = 0; i < 40; i += 1) it.tell('join_request', 'pell');
      await wait(1500);
      same(it.at.loads - before, 2, 'loads after 40 asks at once');
    }
  ],
  'an answer to an ask that is gone takes the row away, says so only on a phone, and one that failed keeps it': [
    { public: false, asks: ['juno', 'pell', 'wren'] },
    async (it) => {
      const phone = it.page.viewportSize().width < 768;
      const error = it.page.locator('#group-manage-error');
      const ok = it.page.locator('#group-manage-error-ok');
      const said = async (words) => {
        await error.getByText(words).waitFor();
        if (await ok.count()) await ok.tap();
      };
      const leaves = async (name) => {
        if (phone) await said('no such request');
        await it.gone(`[data-request="${name}"]`);
        await wait(600);
        if (!phone) same(await error.innerText(), '', `the line once the row of ${name} is gone`);
      };
      await it.press('#manage-tab-requests');
      await it.seen('[data-request="juno"]');
      it.at.asks = ['wren'];
      await wait(600);
      await it.press('#request-deny-juno');
      await leaves('juno');
      await it.press('#request-approve-pell');
      await leaves('pell');
      it.at.refuse = true;
      await it.press('#request-deny-wren');
      await said('server is down');
      if (!phone) same(await error.innerText(), 'wren not denied: server is down', 'the line of a row that stays');
      same([await it.rows(), it.at.said], [['wren'], []], 'rows and answers');
    }
  ],
  'an open list is loaded again when the lost connection returns': [
    { public: false, asks: ['juno'] },
    async (it) => {
      await it.press('#manage-tab-requests');
      await it.seen('[data-request="juno"]');
      await wait(1500);
      it.at.asks = ['pell'];
      await it.cut();
      await it.seen('[data-request="pell"]');
      same(await it.rows(), ['pell'], 'rows');
    }
  ],
  'a group that turns public shows its bans, and private again its bans too': [
    { public: false, asks: ['juno'] },
    async (it) => {
      await it.press('#manage-tab-requests');
      await it.seen('#manage-requests');
      it.turn(true);
      await it.seen('#manage-panel-bans #bans-asks [data-request="juno"]');
      same((await it.tabs()).includes('requests'), false, 'a requests tab');
      await it.press('#manage-tab-bans');
      it.turn(false);
      await it.gone('#bans-asks');
      await it.seen('#manage-panel-bans #ban-rude1');
      await it.press('#manage-tab-requests');
      await it.seen('#manage-panel-requests [data-request="juno"]');
    }
  ]
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES)
      .filter(([name]) => ONLY.test(name))
      .flatMap(([name, how]) => [true, false].map((phone) => [name, phone, how]));
    if (!jobs.length) failed += 1;
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, phone, [how, run]] = job;
          const at = `${engine}-${phone ? 390 : 1280}`;
          let it;
          try {
            it = await open(browser, phone, how);
            await run(it, at);
            console.log(`PASS  ${at}: ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${at}: ${name}: ${e.message.split('\n')[0]}`);
            if (SHOTS) await it?.page.screenshot({ path: `${SHOTS}/failed-${at}-${name.replace(/\W+/g, '-').slice(0, 40)}.png` });
          } finally {
            await it?.context.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
